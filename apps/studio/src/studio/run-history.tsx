import { useEffect, useState } from "react";
import { fetchAccount, reportUnauthenticated } from "../auth/client";
import { maxArtifactBytes } from "../runs/client";
import { readRecord } from "../games/client";
import { resolveLines } from "../round-contract/resolution";
import type { LinesDraft } from "../model/lines-draft";
import { modeLabel } from "../model/mode-overrides";
import { revisionDefinition } from "../games/revision-client";
import { requestHistory, setRunKept } from "../runs/history";
import type { HistoryRun } from "../runs/history";
import {
  createRunClock,
  keepable,
  RunExpiryTerm,
  RunKeep,
  useExpiryRefresh,
  type KeepRun,
} from "../runs/run-keep";
import { useGenerationSelection } from "../runs/selection";
import { useLinkedRuns } from "../runs/draft-runs";
import { formatRunLabels } from "../runs/run-label";

const bytes = new Intl.NumberFormat(undefined, { style: "unit", unit: "byte" });

export interface HistoryRunSelection {
  id: string;
  inputDigest: string;
  resultDigest: string;
}

export interface RunHistoryProps {
  owner: string;
  draft: LinesDraft;
  gameId: string;
  onVerifiedRun?: (run: HistoryRunSelection) => void;
}

async function verifyArtifact(
  run: HistoryRun,
  kind: "input" | "result",
  expected: string,
  signal: AbortSignal,
) {
  const response = await fetch(`/api/generation/jobs/${run.id}/${kind}`, {
    signal,
    cache: "no-store",
  });
  if (response.status === 401 && !signal.aborted) reportUnauthenticated();
  if (!response.ok || response.headers.get("etag") !== `"${expected}"`)
    throw new Error("Run evidence has changed or expired. Refresh history.");
  const body = await response.arrayBuffer();
  if (body.byteLength > maxArtifactBytes)
    throw new Error("Run evidence exceeds the storage quota.");
  const hash = await crypto.subtle.digest("SHA-256", body);
  const actual = Array.from(new Uint8Array(hash), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
  const decoded: unknown = JSON.parse(new TextDecoder().decode(body));
  const artifact = readRecord(decoded);
  if (
    actual !== expected ||
    artifact.driver !== "lines-generation-v1" ||
    artifact.snapshotHash !== run.math
  )
    throw new Error("Run evidence failed verification.");
}

const noRuns: readonly HistoryRun[] = [];

export function RunHistory({
  owner,
  draft,
  gameId,
  onVerifiedRun,
}: RunHistoryProps) {
  const [history, setHistory] =
    useState<Awaited<ReturnType<typeof requestHistory>>>();
  const [identity, setIdentity] =
    useState<Awaited<ReturnType<typeof resolveLines>>>();
  const [refresh, setRefresh] = useState(0);
  const linkedRuns = useLinkedRuns();
  const selection = useGenerationSelection();
  const shared = selection?.owner === owner ? selection : null;
  const keepCount = shared?.keepCount ?? 0;
  const [clock] = useState(createRunClock);
  const reload = () => setRefresh((value) => value + 1);
  useExpiryRefresh(
    history?.runs ?? noRuns,
    history?.clockOffset ?? null,
    reload,
  );
  const keepHere: KeepRun = async (id, keep) => {
    await setRunKept(owner, id, keep);
    reload();
  };
  const keep =
    selection?.storage === "memory" ? undefined : (shared?.keepRun ?? keepHere);
  const [error, setError] = useState("");
  const [active, setActive] = useState<string>();
  const [selectionRequest, setSelectionRequest] = useState<AbortController>();
  useEffect(() => () => selectionRequest?.abort(), [selectionRequest, owner]);
  useEffect(() => {
    const abort = new AbortController();
    const failure = "Run history could not be loaded.";
    void requestHistory(abort.signal).then(
      (next) => {
        setHistory(next);
        setError((error) => (error === failure ? "" : error));
      },
      () => {
        if (!abort.signal.aborted) setError(failure);
      },
    );
    return () => abort.abort();
  }, [owner, refresh, linkedRuns, keepCount]);

  useEffect(() => {
    let active = true;
    void revisionDefinition(draft)
      .then(resolveLines)
      .then(
        (result) => {
          if (active) setIdentity(result);
        },
        () => {
          if (active) setIdentity(undefined);
        },
      );
    return () => {
      active = false;
    };
  }, [draft]);

  async function select(run: HistoryRun) {
    if (
      !onVerifiedRun ||
      !run.available ||
      !run.input ||
      !run.result ||
      !["succeeded", "failed"].includes(run.state)
    )
      return;
    const request = new AbortController();
    setSelectionRequest(request);
    setActive(run.id);
    setError("");
    try {
      await Promise.all([
        verifyArtifact(run, "input", run.input, request.signal),
        verifyArtifact(run, "result", run.result, request.signal),
      ]);
      const latest = (await requestHistory(request.signal)).runs.find(
        ({ id }) => id === run.id,
      );
      const account = await fetchAccount(request.signal);
      if (request.signal.aborted) return;
      if (account?.username !== owner)
        throw new Error("Sign back in as the owner to select this run.");
      if (
        !latest?.available ||
        latest.input !== run.input ||
        latest.result !== run.result
      )
        throw new Error(
          "Run evidence has changed or expired. Refresh history.",
        );
      onVerifiedRun({
        id: run.id,
        inputDigest: run.input,
        resultDigest: run.result,
      });
    } catch (error) {
      if (!request.signal.aborted)
        setError(
          error instanceof Error
            ? error.message
            : "Run evidence is unavailable.",
        );
    } finally {
      if (!request.signal.aborted) setActive(undefined);
    }
  }

  const isLinked = (run: HistoryRun) => run.associatedGameId === gameId;
  const runs =
    history?.runs.filter(
      (run) =>
        isLinked(run) ||
        (run.associatedGameId === null &&
          (run.revisionGameId === null || run.revisionGameId === gameId)),
    ) ?? [];
  return (
    <section aria-label="Run history">
      <h2>Run history</h2>
      <button
        type="button"
        onClick={() => {
          setError("");
          setRefresh((value) => value + 1);
        }}
      >
        Refresh run history
      </button>
      {error && <p role="alert">{error}</p>}
      {history && (
        <>
          <p>
            {bytes.format(history.bytes)} measured ·{" "}
            {bytes.format(history.reserved)} reserved
          </p>
          <p>
            Quotas · {bytes.format(history.quota)} per account ·{" "}
            {bytes.format(history.total)} installation
          </p>
          <p>
            Results expire {history.hours} hours after a search ends unless you
            keep them.
          </p>
          <p>History keeps the latest 256 expired summaries per account.</p>
          {!runs.some(isLinked) && (
            <p>No generation runs for this draft yet.</p>
          )}
          <ul className="studio-run-history">
            {(() => {
              const runLabels = formatRunLabels(
                runs.map((run) => ({
                  id: run.id,
                  createdAt: run.createdAt,
                  seedBudget: run.seeds,
                  state: run.state,
                  available: run.available,
                })),
              );
              return runs.map((run) => (
                <li key={run.id}>
                  <details>
                    <summary>
                      {isLinked(run) ? "This game · " : "Account run · "}
                      {runLabels.get(run.id) ?? run.id.slice(0, 8)} ·{" "}
                      {run.cursor}/{run.seeds} seeds
                    </summary>
                    <p>
                      {!run.available
                        ? "Evidence expired. The summary is available. Verified replay and export are unavailable."
                        : run.result
                          ? "Result available"
                          : "Result pending or unavailable"}
                    </p>
                    <p>
                      {!identity
                        ? "Current draft identity unavailable"
                        : identity.mathHash !== run.math
                          ? "Stale · the mathematical snapshot or execution versions changed."
                          : run.target === null
                            ? "Math matches. This run has no saved target identity."
                            : identity.targetHash !== run.target
                              ? "Stale · the target identity differs."
                              : "Math and target identities match."}
                    </p>
                    <p>{bytes.format(run.bytes)} retained</p>
                    {onVerifiedRun &&
                      run.input &&
                      run.result &&
                      run.available && (
                        <button
                          type="button"
                          disabled={active !== undefined}
                          onClick={() => void select(run)}
                        >
                          Select verified run
                        </button>
                      )}
                    <dl>
                      {keepable(run) && run.expires !== null && (
                        <RunExpiryTerm
                          run={{ ...run, expires: run.expires }}
                          clock={clock}
                          clockOffset={history.clockOffset}
                        />
                      )}
                      <dt>Run ID</dt>
                      <dd>{run.id}</dd>
                      <dt>Snapshot</dt>
                      <dd>{run.math}</dd>
                      {run.revisionId && (
                        <>
                          <dt>Revision</dt>
                          <dd>{run.revisionId}</dd>
                        </>
                      )}
                      {run.plan && (
                        <>
                          <dt>Plan</dt>
                          <dd>{run.plan}</dd>
                        </>
                      )}
                      {run.target && (
                        <>
                          <dt>Target</dt>
                          <dd>{run.target}</dd>
                        </>
                      )}
                      {run.source && (
                        <>
                          <dt>Source run</dt>
                          <dd>{run.source}</dd>
                        </>
                      )}
                      {run.sweep && (
                        <>
                          <dt>Parameter sweep</dt>
                          <dd>
                            {run.sweep.id} · point {run.sweep.index + 1}/
                            {run.sweep.pointCount}
                          </dd>
                          <dt>Parameter</dt>
                          <dd>
                            {run.sweep.parameterLabel}
                            {run.sweep.modeId !== "game" &&
                              ` · ${modeLabel(draft, run.sweep.modeId)}`}
                            {" · "}
                            {run.sweep.valueLabel}
                          </dd>
                          <dt>
                            {run.sweep.index === run.sweep.centerPoint
                              ? "Verified center snapshot"
                              : "Client-reported source snapshot"}
                          </dt>
                          <dd>{run.sweep.math}</dd>
                          {run.sweep.payoutOnly && (
                            <>
                              <dt>Study scope</dt>
                              <dd>Payout targets only</dd>
                            </>
                          )}
                        </>
                      )}
                      {run.failure && (
                        <>
                          <dt>Outcome</dt>
                          <dd>{run.failure}</dd>
                        </>
                      )}
                    </dl>
                  </details>
                  <RunKeep
                    run={run}
                    label={runLabels.get(run.id) ?? run.id.slice(0, 8)}
                    clock={clock}
                    clockOffset={history.clockOffset}
                    keep={keep}
                    onGone={() => {
                      reload();
                      shared?.refreshHistory?.();
                    }}
                    load={history.load}
                  />
                </li>
              ));
            })()}
          </ul>
        </>
      )}
    </section>
  );
}
