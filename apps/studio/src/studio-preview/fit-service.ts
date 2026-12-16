import { reportUnauthenticated } from "../auth/client";
import type { CandidateEdits } from "./fit-candidate";
import type { FitSettings } from "./fit-settings";

const endpoint = "/api/generation/jobs";
const driver = "lines-optimizer-v1";
const reasons = [
  "no-adjustable-parameters",
  "space-exhausted",
  "iteration-limit",
  "time-limit",
] as const;

function invalid(): never {
  throw new Error("The fitting service returned invalid evidence.");
}

function record(value: unknown) {
  if (typeof value !== "object" || !value || Array.isArray(value))
    return invalid();
  return value as Record<string, unknown>;
}

function choice<const T extends string>(value: unknown, options: readonly T[]) {
  return options.find((option) => option === value) ?? invalid();
}

function integer(value: unknown, min: number, max: number) {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : invalid();
}

function string(value: unknown, pattern: RegExp) {
  return typeof value === "string" && pattern.test(value) ? value : invalid();
}

function hash(value: unknown) {
  return string(value, /^[0-9a-f]{64}$/u);
}

function list<T>(value: unknown, max: number, read: (item: unknown) => T) {
  return Array.isArray(value) && value.length <= max
    ? Array.from(value, read)
    : invalid();
}

function units(value: unknown) {
  return string(value, /^(0|[1-9]\d{0,23})$/u);
}

function metrics(value: unknown, rounds: number, cap: bigint) {
  const wire = record(value);
  const totalUnits = units(wire.totalUnits);
  if (wire.rounds !== rounds || BigInt(totalUnits) > cap * BigInt(rounds))
    return invalid();
  return {
    rounds,
    totalUnits,
    hits: integer(wire.hits, 0, rounds),
    distinctPayouts: integer(wire.distinctPayouts, 1, rounds),
  };
}

export type FitMetrics = ReturnType<typeof metrics>;

export function compareFitDistance(
  a: FitMetrics,
  b: FitMetrics,
  { targetRtp, targetHitPpm }: FitSettings,
) {
  // Match the optimizer's score for trials on the same stops. Snapshot hashes
  // break ranking ties without making either trial closer to the targets.
  if (targetRtp !== null) {
    const gap = ({ totalUnits, rounds }: FitMetrics) => {
      const difference =
        BigInt(totalUnits) - BigInt(targetRtp) * BigInt(rounds);
      return difference < 0n ? -difference : difference;
    };
    const difference = gap(a) - gap(b);
    if (difference !== 0n) return difference < 0n ? -1 : 1;
  }
  const hitGap = ({ hits, rounds }: FitMetrics) =>
    Math.abs(hits * 1_000_000 - rounds * targetHitPpm);
  return Math.sign(hitGap(a) - hitGap(b));
}

function edits(value: unknown): CandidateEdits {
  const wire = record(value);
  const symbol = (value: unknown) => string(value, /^[A-Za-z0-9_.-]{1,64}$/u);
  return {
    awards: list(wire.awards, 32, (item) => {
      const { symbolId, count, amount } = record(item);
      return {
        symbolId: symbol(symbolId),
        count: integer(count, 1, 5),
        amount: units(amount),
      };
    }),
    counts: list(wire.counts, 32, (item) => {
      const { reel, symbolId, count } = record(item);
      return {
        reel: integer(reel, 0, 4),
        symbolId: symbol(symbolId),
        count: integer(count, 0, 4096),
      };
    }),
  };
}

export function decodeFitReport(
  input: unknown,
  expected: { mathHash: string; targetHash: string; settings: FitSettings },
  status: { cursor: number; seedCount: number; failure: unknown },
) {
  const { settings } = expected;
  const wire = record(input);
  const stopReason = choice(wire.stopReason, reasons);
  if (
    wire.version !== 1 ||
    wire.driver !== driver ||
    wire.snapshotHash !== expected.mathHash ||
    wire.targetHash !== expected.targetHash ||
    wire.iterationBudget !== settings.iterations ||
    wire.maxSeconds !== settings.maxSeconds ||
    wire.pointsInBudget !== status.seedCount ||
    wire.iterationsEvaluated !== status.cursor ||
    (stopReason === "time-limit") !== (status.failure === "time_limit")
  )
    return invalid();

  const method = choice(wire.method, ["sampled", "exact"]);
  const rounds = integer(
    wire.roundsPerCandidate,
    1,
    method === "exact" ? 1024 : settings.samples,
  );
  const cap = BigInt(settings.cap);
  const ranked = list(wire.ranked, status.cursor, (item) => {
    const row = record(item);
    return {
      iteration: integer(row.iteration, 0, status.cursor - 1),
      snapshotHash: hash(row.snapshotHash),
      edits: edits(row.edits),
      metrics: metrics(row.metrics, rounds, cap),
    };
  });
  const byIteration = new Map(ranked.map((row) => [row.iteration, row]));
  if (
    byIteration.size !== ranked.length ||
    (wire.baselineMetrics === null) !== (status.cursor === 0)
  )
    return invalid();
  const convergence = list(wire.convergence, ranked.length, (item) => {
    const point = record(item);
    const iteration = integer(point.afterIteration, 0, status.cursor - 1);
    const candidate = byIteration.get(iteration);
    if (!candidate || candidate.snapshotHash !== point.snapshotHash)
      return invalid();
    return candidate;
  });
  const rejections = Object.entries(record(wire.rejections)).map(
    ([reason, count]) => ({
      reason: choice(reason, [
        "award-order",
        "reel-count-bounds",
        "invalid-snapshot",
        "rtp-bounds",
        "hit-bounds",
        "incomplete-natural-evidence",
        "required-payout-missing",
        "required-payout-unobserved",
      ]),
      count: integer(count, 1, status.cursor),
    }),
  );
  if (
    ranked.length +
      rejections.reduce((sum, rejection) => sum + rejection.count, 0) !==
    status.cursor
  )
    return invalid();
  return {
    method,
    rounds,
    ranked,
    convergence,
    rejections,
    stopReason,
    baseline:
      wire.baselineMetrics === null
        ? null
        : metrics(wire.baselineMetrics, rounds, cap),
    iterationsEvaluated: status.cursor,
    pointsInBudget: status.seedCount,
  };
}

export type FitReport = ReturnType<typeof decodeFitReport>;
export type FitCandidate = FitReport["ranked"][number];

interface Request {
  id: string;
  owner: string;
  authoring: string;
  mathHash: string;
  targetHash: string;
  settings: FitSettings;
}

async function json(path: string, body?: string) {
  const response = await fetch(endpoint + path, {
    signal: AbortSignal.timeout(8_000),
    ...(body !== undefined && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    }),
  });
  if (response.status === 401) reportUnauthenticated();
  if (
    response.status === 404 ||
    response.status === 405 ||
    response.status === 503
  )
    throw new Error(
      "The fitting service is unavailable. Try again when generation jobs are available.",
    );
  if (response.status === 429)
    throw new Error("The fitting service is busy. Try again shortly.");
  if (!response.ok)
    throw new Error(
      response.status === 400
        ? "The fitting service rejected this source or search scope."
        : "The fitting service could not complete this request.",
    );
  const value: unknown = await response.json();
  return value;
}

function readStatus(value: unknown, request: Request) {
  const wire = record(value);
  if (wire.id !== request.id || wire.snapshotHash !== request.mathHash)
    return invalid();
  const seedCount = integer(wire.seedCount, 1, request.settings.iterations);
  return {
    state: choice(wire.state, [
      "queued",
      "running",
      "succeeded",
      "failed",
      "cancelled",
    ]),
    failure: wire.failure,
    seedCount,
    cursor: integer(wire.cursor, 0, seedCount),
  };
}

export async function cancelFit({ id, owner }: Pick<Request, "id" | "owner">) {
  await json(`/${id}/cancel`, JSON.stringify({ owner }));
}

export async function runFit(
  request: Request,
  active: () => boolean,
  progress: (status: { cursor: number; seedCount: number }) => void,
) {
  const { id, owner, authoring, settings } = request;
  // Inline validated authoring JSON so its exact decimal strings reach the resolver.
  const body = `{"version":1,"driver":"${driver}","id":${JSON.stringify(id)},"owner":${JSON.stringify(owner)},"settings":${JSON.stringify(settings)},"draft":${authoring}}`;
  const deadline = Date.now() + (settings.maxSeconds + 25) * 1_000;
  let status = readStatus(await json("", body), request);
  while (active()) {
    progress(status);
    if (status.state === "cancelled") return { kind: "cancelled" } as const;
    if (
      status.state === "succeeded" ||
      (status.state === "failed" && status.failure === "time_limit")
    ) {
      const report = decodeFitReport(
        await json(`/${id}/result`),
        request,
        status,
      );
      return { kind: "report", report } as const;
    }
    if (status.state === "failed")
      throw new Error("The fitting job failed. Run a new comparison to retry.");
    if (Date.now() >= deadline)
      throw new Error(
        "The fitting service stopped reporting progress. Run a new comparison to retry.",
      );
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (!active()) break;
    status = readStatus(await json(`/${id}`), request);
  }
  return { kind: "cancelled" } as const;
}
