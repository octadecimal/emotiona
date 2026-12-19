import { useEffect, useState } from "react";
import { fetchAccount, reportUnauthenticated } from "../auth/client";
import { maxArtifactBytes, sweepParameterKinds } from "../runs/client";
import { readRecord } from "../games/client";
import { resolveLines } from "../round-contract/resolution";
import type { LinesDraft } from "../model/lines-draft";
import { modeLabel } from "../model/mode-overrides";
import {
  requireId,
  requireNumber,
  requireText,
  revisionDefinition,
} from "../games/revision-client";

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

const sweepKeyPattern = /^[A-Za-z0-9_.:/-]{1,128}$/u;
const sweepModePattern = /^[A-Za-z0-9_.-]{1,64}$/u;
const controlCharPattern = /\p{Cc}/u;
const utf8Encoder = new TextEncoder();
const allowedSweepKeys = new Set([
  "studyId",
  "sourceMathHash",
  "parameterKind",
  "parameterKey",
  "parameterLabel",
  "modeId",
  "point",
  "pointCount",
  "centerPoint",
  "valueLabel",
  "payoutOnly",
]);

function requireSweepLabel(value: unknown, maxChars: number, maxBytes: number) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.trim() !== value ||
    Array.from(value).length > maxChars ||
    utf8Encoder.encode(value).byteLength > maxBytes ||
    controlCharPattern.test(value)
  )
    throw new Error("Invalid sweep point provenance.");
  return value;
}

function readSweepProvenance(value: unknown, snapshotHash: string) {
  if (value == null) return null;
  const sweep = readRecord(value);
  // Pre-generalization historical rows lack the parameterKind discriminator;
  // degrade to null so existing accounts with archived/live legacy sweeps still load.
  if (!("parameterKind" in sweep)) return null;
  for (const key of Object.keys(sweep)) {
    if (!allowedSweepKeys.has(key))
      throw new Error("Invalid sweep point provenance.");
  }
  const parameterKind = sweepParameterKinds.find(
    (kind) => kind === sweep.parameterKind,
  );
  if (!parameterKind) throw new Error("Invalid sweep point provenance.");
  const id = runId(sweep.studyId);
  const math = digest(sweep.sourceMathHash);
  const parameterKey = sweep.parameterKey;
  if (typeof parameterKey !== "string" || !sweepKeyPattern.test(parameterKey))
    throw new Error("Invalid sweep point provenance.");
  const parameterLabel = requireSweepLabel(sweep.parameterLabel, 160, 512);
  const modeId = sweep.modeId;
  if (typeof modeId !== "string" || !sweepModePattern.test(modeId))
    throw new Error("Invalid sweep point provenance.");
  const pointCount = requireNumber(sweep.pointCount);
  const index = requireNumber(sweep.point);
  const centerPoint = requireNumber(sweep.centerPoint);
  const valueLabel = requireSweepLabel(sweep.valueLabel, 64, 192);
  if (sweep.payoutOnly !== undefined && typeof sweep.payoutOnly !== "boolean")
    throw new Error("Invalid sweep point provenance.");
  if (
    pointCount < 2 ||
    pointCount > 10 ||
    index >= pointCount ||
    centerPoint >= pointCount ||
    (index === centerPoint && math !== snapshotHash)
  )
    throw new Error("Invalid sweep point provenance.");
  return {
    id,
    math,
    parameterKind,
    parameterKey,
    parameterLabel,
    modeId,
    index,
    pointCount,
    centerPoint,
    valueLabel,
    payoutOnly: sweep.payoutOnly === true,
  };
}

function readRun(value: unknown) {
  const wire = readRecord(value);
  const provenance =
    wire.provenance === null ? {} : readRecord(wire.provenance);
  const revision =
    provenance.revision == null ? null : readRecord(provenance.revision);
  const math = digest(wire.snapshotHash);
  const sweep = readSweepProvenance(provenance.sweep, math);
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
    math,
    input: wire.inputDigest === null ? null : digest(wire.inputDigest),
    result: wire.resultDigest === null ? null : digest(wire.resultDigest),
    gameId: revision && requireId(revision.gameId),
    revisionId: revision && requireId(revision.revisionId),
    target:
      provenance.targetHash == null ? null : digest(provenance.targetHash),
    plan: provenance.planHash == null ? null : digest(provenance.planHash),
    source: provenance.sourceJob == null ? null : runId(provenance.sourceJob),
    failure: wire.failure === null ? null : requireText(wire.failure),
    sweep,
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
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
