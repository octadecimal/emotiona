import { useEffect, useState } from "react";
import { fetchAccount, reportUnauthenticated } from "../auth/client";
import { maxArtifactBytes } from "../generation/client";
import { readRecord } from "../games/client";
import { resolveLines } from "../round-contract/resolution";
import type { LinesDraft } from "./lines-draft";
import { multiplier } from "./paytable-model";
import {
  requireId,
  requireNumber,
  requireText,
  revisionDefinition,
} from "./revision-client";

function digest(value: unknown) {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/u.test(value))
    throw new Error("Invalid artifact digest.");
  return value;
}

function runId(value: unknown) {
  if (typeof value !== "string" || !/^[0-9a-f]{32}$/u.test(value))
    throw new Error("Invalid generation run ID.");
  return value;
}

function readRun(value: unknown) {
  const wire = readRecord(value);
  const provenance =
    wire.provenance === null ? {} : readRecord(wire.provenance);
  const revision =
    provenance.revision == null ? null : readRecord(provenance.revision);
  const sweep = provenance.sweep == null ? null : readRecord(provenance.sweep);
  const awardUnits = sweep && requireText(sweep.awardUnits);
  if (
    awardUnits !== null &&
    (!/^[1-9][0-9]{0,19}$/u.test(awardUnits) ||
      BigInt(awardUnits) > (1n << 64n) - 1n)
  )
    throw new Error("Invalid swept award.");
  const sweepPoint = sweep && requireNumber(sweep.point);
  const sweepMath = sweep && digest(sweep.sourceMathHash);
  if (
    sweepPoint !== null &&
    (sweepPoint > 2 || (sweepPoint === 1 && sweepMath !== wire.snapshotHash))
  )
    throw new Error("Invalid sweep point provenance.");
  if (
    typeof wire.available !== "boolean" ||
    typeof wire.bookmarked !== "boolean"
  )
    throw new Error("Invalid run availability.");
  return {
    id: runId(wire.id),
    available: wire.available,
    bookmarked: wire.bookmarked,
    state: requireText(wire.state),
    bytes: requireNumber(wire.bytes),
    cursor: requireNumber(wire.cursor),
    seeds: requireNumber(wire.seedCount),
    expires: wire.expiresAt === null ? null : requireNumber(wire.expiresAt),
    math: digest(wire.snapshotHash),
    input: wire.inputDigest === null ? null : digest(wire.inputDigest),
    result: wire.resultDigest === null ? null : digest(wire.resultDigest),
    gameId: revision && requireId(revision.gameId),
    revisionId: revision && requireId(revision.revisionId),
    target:
      provenance.targetHash == null ? null : digest(provenance.targetHash),
    plan: provenance.planHash == null ? null : digest(provenance.planHash),
    source: provenance.sourceJob == null ? null : runId(provenance.sourceJob),
    failure: wire.failure === null ? null : requireText(wire.failure),
    sweep:
      sweep && awardUnits && sweepMath && sweepPoint !== null
        ? {
            id: runId(sweep.studyId),
            math: sweepMath,
            symbol: requireText(sweep.symbolId),
            count: requireNumber(sweep.matchCount),
            index: sweepPoint,
            award: multiplier(BigInt(awardUnits)),
            payoutOnly: sweep.payoutOnly === true,
          }
        : null,
  };
}

async function requestHistory(signal: AbortSignal) {
  const response = await fetch("/api/generation/history", {
    signal,
    cache: "no-store",
  });
  if (response.status === 401) reportUnauthenticated();
  if (!response.ok) throw new Error("Run history is unavailable.");
  const data: unknown = await response.json();
  const wire = readRecord(data);
  if (!Array.isArray(wire.runs) || wire.runs.length > 320)
    throw new Error("Invalid run history.");
  return {
    runs: wire.runs.map(readRun),
    bytes: requireNumber(wire.measuredBytes),
    reserved: requireNumber(wire.reservedBytes),
    quota: requireNumber(wire.ownerQuotaBytes),
    total: requireNumber(wire.installationQuotaBytes),
    hours: requireNumber(wire.retentionSeconds) / 3600,
  };
}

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
  run: ReturnType<typeof readRun>,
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
  const [error, setError] = useState("");
  const [active, setActive] = useState<string>();
  const [selectionRequest, setSelectionRequest] = useState<AbortController>();
  useEffect(() => () => selectionRequest?.abort(), [selectionRequest, owner]);
  useEffect(() => {
    const abort = new AbortController();
    void requestHistory(abort.signal).then(setHistory, () => {
      if (!abort.signal.aborted) setError("Run history could not be loaded.");
    });
    return () => abort.abort();
  }, [refresh]);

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

  async function bookmark(id: string, keep: boolean) {
    setError("");
    setActive(id);
    try {
      const response = await fetch(`/api/generation/history/${id}/bookmark`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ owner, keep }),
      });
      if (response.status === 401) reportUnauthenticated();
      if (!response.ok)
        throw new Error(
          "This result could not be updated. Refresh for current availability.",
        );
      setRefresh((value) => value + 1);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Bookmark failed.");
    } finally {
      setActive(undefined);
    }
  }

  async function select(run: ReturnType<typeof readRun>) {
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

  const runs =
    history?.runs.filter(
      (run) => run.gameId === null || run.gameId === gameId,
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
          <p>Unbookmarked results expire after {history.hours} hours.</p>
          <p>History keeps the latest 256 expired summaries per account.</p>
          {!runs.some((run) => run.gameId === gameId) && (
            <p>No generation runs for this draft yet.</p>
          )}
          <ul className="studio-run-history">
            {runs.map((run) => (
              <li key={run.id}>
                <details>
                  <summary>
                    {run.gameId === null
                      ? "Account run · no saved game · "
                      : ""}
                    {run.id.slice(0, 8)} · {run.state} · {run.cursor}/
                    {run.seeds} seeds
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
                  <p>
                    {bytes.format(run.bytes)} retained
                    {run.bookmarked
                      ? " · bookmarked"
                      : run.expires === null
                        ? ""
                        : ` · expires ${new Date(run.expires * 1000).toLocaleString()}`}
                  </p>
                  {run.result && run.available && (
                    <button
                      type="button"
                      disabled={active !== undefined}
                      onClick={() => void bookmark(run.id, !run.bookmarked)}
                    >
                      {run.bookmarked ? "Remove bookmark" : "Bookmark result"}
                    </button>
                  )}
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
                          {run.sweep.id} · point {run.sweep.index + 1}/3
                        </dd>
                        <dt>Award</dt>
                        <dd>
                          {run.sweep.symbol} · {run.sweep.count} matches ·{" "}
                          {run.sweep.award}×
                        </dd>
                        <dt>
                          {run.sweep.index === 1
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
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
