import { reportUnauthenticated } from "../auth/client";
import {
  digestPattern,
  generationRecord,
  generationStates,
  isCount,
  jobIdPattern,
  sweepParameterKinds,
} from "./client";

const uuidV4Pattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function requireId(value: unknown) {
  if (typeof value !== "string" || !uuidV4Pattern.test(value))
    throw new Error("Invalid saved game or revision.");
  return value;
}

function requireNumber(value: unknown) {
  if (!isCount(value)) throw new Error("Invalid history response.");
  return value;
}

function digest(value: unknown) {
  if (typeof value !== "string" || !digestPattern.test(value))
    throw new Error("Invalid artifact digest.");
  return value;
}

function runId(value: unknown) {
  if (typeof value !== "string" || !jobIdPattern.test(value))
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
  const sweep = generationRecord(value);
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
  const wire = generationRecord(value);
  const provenance =
    wire.provenance === null ? {} : generationRecord(wire.provenance);
  const revision =
    provenance.revision == null ? null : generationRecord(provenance.revision);
  const math = digest(wire.snapshotHash);
  const sweep = readSweepProvenance(provenance.sweep, math);
  if (
    typeof wire.available !== "boolean" ||
    typeof wire.bookmarked !== "boolean"
  )
    throw new Error("Invalid run availability.");
  const state = generationStates.find((state) => state === wire.state);
  if (!state) throw new Error("Invalid run history state.");

  const gameId = !("gameId" in wire)
    ? undefined
    : wire.gameId === null
      ? null
      : requireId(wire.gameId);
  const revisionGameId = revision && requireId(revision.gameId);
  const revisionId = revision && requireId(revision.revisionId);
  const conflict =
    gameId != null && revisionGameId !== null && gameId !== revisionGameId;
  if (wire.failure !== null && typeof wire.failure !== "string")
    throw new Error("Invalid run history failure.");

  return {
    id: runId(wire.id),
    createdAt: requireNumber(wire.createdAt),
    available: wire.available,
    bookmarked: wire.bookmarked,
    state,
    bytes: requireNumber(wire.bytes),
    cursor: requireNumber(wire.cursor),
    seeds: requireNumber(wire.seedCount),
    expires: wire.expiresAt === null ? null : requireNumber(wire.expiresAt),
    math,
    input: wire.inputDigest === null ? null : digest(wire.inputDigest),
    result: wire.resultDigest === null ? null : digest(wire.resultDigest),
    gameId,
    revisionGameId,
    revisionId,
    associatedGameId: conflict ? null : (gameId ?? null),
    associationConflict: conflict,
    target:
      provenance.targetHash == null ? null : digest(provenance.targetHash),
    plan: provenance.planHash == null ? null : digest(provenance.planHash),
    source: provenance.sourceJob == null ? null : runId(provenance.sourceJob),
    failure: wire.failure,
    sweep,
  };
}

export type HistoryRun = ReturnType<typeof readRun>;

export function readHistory(data: unknown) {
  const wire = generationRecord(data);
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

export type GenerationHistory = ReturnType<typeof readHistory>;

let loads = 0;

export async function requestHistory(
  signal: AbortSignal,
  options?: { readonly quiet?: boolean },
) {
  const response = await fetch("/api/generation/history", {
    signal,
    cache: "no-store",
  });
  if (response.status === 401 && !options?.quiet) reportUnauthenticated();
  if (!response.ok) throw new Error("Run history is unavailable.");
  const received = Date.now();
  const server = Date.parse(response.headers.get("date") ?? "");
  const data: unknown = await response.json();
  return {
    ...readHistory(data),
    /** Server time minus browser time, or null without a usable header. */
    clockOffset: Number.isNaN(server) ? null : server - received,
    /** Changes with every server response, not with local updates. */
    load: ++loads,
  };
}

export class RunKeepError extends Error {
  constructor(
    readonly status: number,
    /** Already said elsewhere, so the run's own line stays quiet. */
    readonly reported = false,
  ) {
    super("This result could not be updated.");
  }
}

export async function setRunKept(owner: string, id: string, keep: boolean) {
  const response = await fetch(`/api/generation/history/${id}/bookmark`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ owner, keep }),
  });
  if (response.status === 401) reportUnauthenticated();
  if (!response.ok) throw new RunKeepError(response.status);
}
