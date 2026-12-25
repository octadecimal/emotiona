import { useEffect, useRef, useState } from "react";
import { fetchAccount, reportUnauthenticated } from "../auth/client";
import { maxArtifactBytes } from "../runs/client";
import { readRecord } from "../games/client";
import { resolveLines } from "../round-contract/resolution";
import type { LinesDraft } from "../model/lines-draft";
import { modeLabel } from "../model/mode-overrides";
import { revisionDefinition } from "../games/revision-client";
import { requestHistory, RunKeepError, setRunKept } from "../runs/history";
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
import { useClosed } from "../stage-kit/dismissal";
import { Skeleton } from "../stage-kit/skeleton";
import { showUnfinished } from "../stage-kit/toast";

const count = new Intl.NumberFormat("en-US");
const tenths = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

/** A size in KiB or MiB to one decimal, as [figure, unit]. */
function size(bytes: number): [string, string] {
  return bytes < 1024 * 1024
    ? [tenths.format(bytes / 1024), "KiB"]
    : [tenths.format(bytes / (1024 * 1024)), "MiB"];
}

function reservedSummary(reserved: number, quota: number) {
  const [used, usedUnit] = size(reserved);
  const [limit, unit] = size(quota);
  return `${used}${usedUnit === unit ? "" : ` ${usedUnit}`} of ${limit} ${unit} reserved`;
}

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
  /** Reports a request that a closing view would abandon. */
  onBusyChange?: ((busy: boolean) => void) | undefined;
}

const loadFailure =
  "Run history could not be loaded. Check your connection, then refresh.";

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
  onBusyChange,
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
  const [keeping, setKeeping] = useState(0);
  const keepRequest =
    selection?.storage === "memory" ? undefined : (shared?.keepRun ?? keepHere);
  const closed = useClosed();
  const keep: KeepRun | undefined =
    keepRequest &&
    (async (id, kept) => {
      setKeeping((value) => value + 1);
      try {
        await keepRequest(id, kept);
      } catch (error) {
        // The list closed, so a line in it would never be seen.
        if (closed())
          showUnfinished(
            `${kept ? "Keeping" : "Releasing"} the result`,
            kept && error instanceof RunKeepError && error.status === 404
              ? "This result has already expired."
              : "Try again.",
          );
        throw error;
      } finally {
        setKeeping((value) => value - 1);
      }
    });
  const [error, setError] = useState("");
  const [active, setActive] = useState<string>();
  const [selecting, setSelecting] = useState<{
    owner: string;
    request: AbortController;
  }>();
  // Closing the list leaves a verification running, so it can report a failure.
  useEffect(() => {
    if (selecting && selecting.owner !== owner) selecting.request.abort();
  }, [selecting, owner]);
  const busy = keeping > 0 || active !== undefined;
  const reportBusy = useRef(onBusyChange);
  reportBusy.current = onBusyChange;
  useEffect(() => {
    reportBusy.current?.(busy);
    return () => reportBusy.current?.(false);
  }, [busy]);
  useEffect(() => {
    const abort = new AbortController();
    void requestHistory(abort.signal).then(
      (next) => {
        setHistory(next);
        setError((error) => (error === loadFailure ? "" : error));
      },
      () => {
        if (!abort.signal.aborted) setError(loadFailure);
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
    setSelecting({ owner, request });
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
      // Nothing is selected from a list the member has left.
      if (closed()) return;
      onVerifiedRun({
        id: run.id,
        inputDigest: run.input,
        resultDigest: run.result,
      });
    } catch (error) {
      if (request.signal.aborted) return;
      const reason =
        error instanceof Error ? error.message : "Run evidence is unavailable.";
      if (closed()) showUnfinished("Verifying the run", reason);
      else setError(reason);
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
  const match = (run: HistoryRun) =>
    !run.available
      ? "Replay and export are unavailable"
      : !identity
        ? "Draft match unknown"
        : identity.mathHash !== run.math
          ? "Math changed"
          : run.target === null
            ? "Math matches, no saved targets"
            : identity.targetHash !== run.target
              ? "Targets changed"
              : "Matches this draft";
  const runLabels = formatRunLabels(
    runs.map((run) => ({
      id: run.id,
      createdAt: run.createdAt,
      seedBudget: run.seeds,
      state: run.state,
      available: run.available,
    })),
  );
  return (
    <section aria-label="Run history" className="studio-runs">
      <div className="studio-runs-head">
        <p className="ui-label">
          {history &&
            `Results expire ${history.hours} hours after a search ends unless you keep them.`}
        </p>
        <button
          type="button"
          className="button button-secondary"
          aria-label="Refresh run history"
          disabled={!history && !error}
          onClick={() => {
            setError("");
            setRefresh((value) => value + 1);
          }}
        >
          Refresh
        </button>
      </div>
      {error && (
        <p role="alert" className="studio-runs-error">
          {error}
        </p>
      )}
      {!history && !error && (
        <Skeleton rows={3} label="Loading run history" showIcon={false} />
      )}
      {history && (
        <>
          {!runs.some(isLinked) && (
            <p className="ui-label">No generation runs for this draft yet.</p>
          )}
          {runs.length > 0 && (
            <ul className="studio-run-history">
              {runs.map((run) => (
                <li key={run.id}>
                  <details>
                    <summary>
                      <span>{runLabels.get(run.id) ?? run.id.slice(0, 8)}</span>
                      <span className="ui-chip">
                        {!run.available
                          ? "Expired"
                          : isLinked(run)
                            ? "This game"
                            : "Account run"}
                      </span>
                    </summary>
                    <div className="studio-run-details">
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
                      <p>{count.format(run.bytes)} bytes retained</p>
                      {onVerifiedRun &&
                        run.input &&
                        run.result &&
                        run.available && (
                          <button
                            type="button"
                            className="button button-secondary"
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
                    </div>
                  </details>
                  <p className="ui-label studio-run-meta">
                    {count.format(run.cursor)}/{count.format(run.seeds)} seeds ·{" "}
                    {match(run)}
                  </p>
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
              ))}
            </ul>
          )}
          <details className="studio-runs-storage">
            <summary>
              Storage details{" "}
              <span className="ui-label">
                · {reservedSummary(history.reserved, history.quota)}
              </span>
            </summary>
            <dl>
              {(
                [
                  [
                    "Reserved",
                    history.reserved,
                    ". Counts toward your limit and includes space held for running searches.",
                  ],
                  ["Stored", history.bytes, ""],
                  ["Your limit", history.quota, ""],
                  ["Limit for everyone here", history.total, ""],
                ] as const
              ).map(([term, value, note]) => (
                <div key={term}>
                  <dt>{term}</dt>
                  <dd>{size(value).join(" ")}</dd>
                  <p className="ui-label">
                    {count.format(value)} bytes{note}
                  </p>
                </div>
              ))}
            </dl>
            <p className="ui-label">
              Kept results still count. Release one to free its space when it
              expires. History keeps the latest 256 expired summaries.
            </p>
          </details>
        </>
      )}
    </section>
  );
}
