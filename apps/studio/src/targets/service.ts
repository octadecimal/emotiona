export const PAYOUTS = [0, 0.5, 1.5, 3, 7, 14, 32, 65, 150] as const;
export const MAX_COUNT = 500_000;
export const MAX_SEED = 4_294_967_295;
export const MAX_GAME_TITLE_UNITS = 512;
export const MAX_REPLAY_BYTES = 8_388_608;
const MAX_BUNDLE_SWAPS = 1_000;
const MAX_REQUEST_BYTES = 65_536;
const MAX_ESTIMATE = 18_446_744_073_709_551_615n;
const encoder = new TextEncoder();

export const VOLATILITIES = ["low", "medium", "high"] as const;
export type Volatility = (typeof VOLATILITIES)[number];
export type Bucket = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type ByBucket<T> = readonly [T, T, T, T, T, T, T, T, T];

export type QuotaSpec =
  | { readonly mode: "fitted" }
  | { readonly mode: "fixed"; readonly counts: ByBucket<number> };

export interface RunSpec {
  readonly seed: number;
  readonly budget: number;
  readonly poolSize: number;
  readonly rtpPercent: number;
  readonly hitPercent: number;
  readonly volatility: Volatility;
  readonly quotas: QuotaSpec;
  readonly thresholds: ByBucket<number>;
}

export interface Plan {
  readonly quotas: ByBucket<number>;
  readonly targetSigma: number;
  readonly keepPercent: number | null;
  readonly estimatedDraws: string;
  readonly limitingBucket: Bucket;
  readonly rtpContributionPoints: ByBucket<number>;
}

export interface Metrics {
  readonly counts: ByBucket<number>;
  readonly count: number;
  readonly twicePayout: number;
  readonly rtpPercent: number | null;
  readonly hitPercent: number | null;
  readonly sigma: number | null;
}

export interface Checks {
  readonly rtp: boolean;
  readonly hitRate: boolean;
  readonly volatility: boolean;
  readonly poolSize: boolean;
  readonly quotas: boolean;
}

export interface Run {
  readonly plan: Plan;
  readonly candidates: Metrics;
  readonly retained: Metrics;
  readonly checks: Checks;
  readonly shuffledSeeds: readonly number[];
  readonly drawBuckets: readonly Bucket[];
  readonly bucketFillAt: ByBucket<number | null>;
  readonly lastFillAt: number | null;
}

export const LAST_SEARCH_GENERATION = 32;

export type SearchSpec = RunSpec & {
  readonly quotas: Extract<QuotaSpec, { mode: "fixed" }>;
};

export interface SearchCandidate {
  readonly score: number;
  readonly estimatedDraws: string;
  readonly limitingBucket: Bucket;
  readonly thresholds: ByBucket<number>;
}

export interface SearchGeneration {
  readonly generation: number;
  readonly candidate: SearchCandidate;
}

export interface OddsSearch {
  readonly generations: readonly SearchGeneration[];
  readonly selected: SearchGeneration;
  readonly proportional: SearchCandidate;
}

export interface Swap {
  readonly retainedSeed: number;
  readonly replacementSeed: number;
}

export interface SwapResult {
  readonly shuffledSeeds: readonly number[];
  readonly fingerprint: string;
}

export interface CompareRunInput {
  readonly gameId: string;
  readonly spec: RunSpec;
  readonly swaps: readonly Swap[];
}

interface RunSupply {
  readonly estimatedDraws: string;
  readonly lastFillAt: number | null;
  readonly shortage: number;
  readonly candidateSupply: ByBucket<number>;
}

export interface MetricsDelta {
  readonly counts: ByBucket<number>;
  readonly count: number;
  readonly twicePayout: number;
  readonly rtpPp: number | null;
  readonly hitPp: number | null;
  readonly sigma: number | null;
}

export interface RunComparison {
  readonly active: RunSupply;
  readonly baseline: RunSupply;
  readonly candidates: MetricsDelta;
  readonly retained: MetricsDelta;
  readonly sharedSeedCount: number;
  readonly sharedSeedPercent: number | null;
}

export interface ReplaySource {
  readonly gameId: string;
  readonly title: string;
  readonly spec: RunSpec;
  readonly swaps: readonly Swap[];
  readonly run: Run;
  readonly edit?: SwapResult | undefined;
}

export interface ReplayedRun extends ReplaySource {
  readonly edit: SwapResult;
}

export interface VerifiedReplay extends ReplayedRun {
  readonly bundle: Bundle;
}

export interface Bundle extends SwapResult {
  readonly schemaVersion: 1;
  readonly engineVersion: 1;
  readonly kind: "pool" | "diagnostic";
  readonly gameId: string;
  readonly title: string;
  readonly spec: RunSpec;
  readonly swaps: readonly Swap[];
  readonly checks: Checks;
}

export function bundleKind(checks: Checks): Bundle["kind"] {
  return Object.values(checks).every(Boolean) ? "pool" : "diagnostic";
}

export function validGameTitle(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_GAME_TITLE_UNITS &&
    !/[\uD800-\uDFFF]/u.test(value)
  );
}

export function validGameId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === 36 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      value,
    )
  );
}

const errorStatuses = {
  malformed_json: 400,
  unsupported_api_version: 404,
  request_too_large: 413,
  unsupported_media_type: 415,
  unauthenticated: 401,
  forbidden_origin: 403,
  invalid_run_spec: 422,
  invalid_swap: 422,
  mismatched_game_ids: 422,
  bundle_mismatch: 422,
  unsupported_bundle_version: 422,
  empty_pool: 422,
  invalid_thresholds: 422,
  seed_range_overflow: 422,
  invalid_quota_total: 422,
  infeasible_targets: 422,
  unsupplied_quota: 422,
  budget_below_pool: 422,
  estimate_overflow: 422,
  response_too_large: 500,
  internal_error: 500,
  service_busy: 503,
} as const;

export type ServiceErrorCode = keyof typeof errorStatuses;
interface ErrorDetails {
  readonly message: string;
  readonly path: string | null;
}

export type ServiceErrorDetails =
  | (ErrorDetails & {
      readonly code: "unsupplied_quota";
      readonly bucket: Bucket;
    })
  | (ErrorDetails & {
      readonly code: Exclude<ServiceErrorCode, "unsupplied_quota">;
    });

export class RunSpecError extends Error {
  constructor(
    message: string,
    readonly path: string,
  ) {
    super(message);
  }
}

export class ServiceError extends Error {
  constructor(
    readonly status: number,
    readonly details: ServiceErrorDetails,
  ) {
    super(details.message);
  }
}

export class InvalidResponseError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export class ServiceNetworkError extends Error {
  constructor(cause: unknown) {
    super("The calculation request failed. Check the connection and retry.", {
      cause,
    });
  }
}

type BoundaryFailure = (message: string) => never;

function invalid(message: string): never {
  throw new InvalidResponseError(message);
}

function inputError(path: string): BoundaryFailure {
  return (message): never => {
    throw new RunSpecError(message, path);
  };
}

function record(
  value: unknown,
  fail: BoundaryFailure,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return fail("Expected an object.");
  }
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
  fail: BoundaryFailure = invalid,
): void {
  const actual = Object.keys(value);
  if (
    actual.length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key))
  ) {
    fail("Unexpected or missing object fields.");
  }
}

function inRange(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === "number" &&
    value >= min &&
    value <= max &&
    Number.isFinite(value)
  );
}

function numericInput(
  value: unknown,
  path: string,
  label: string,
  min: number,
  max: number,
  integer = false,
): number {
  if (!inRange(value, min, max) || (integer && !Number.isInteger(value))) {
    const kind = integer ? "a whole number" : "a number";
    return inputError(path)(
      `Set ${label} to ${kind} from ${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}.`,
    );
  }
  return value;
}

function readNumber(
  value: unknown,
  min: number,
  max: number,
  integer = false,
): number {
  if (!inRange(value, min, max) || (integer && !Number.isInteger(value))) {
    return invalid("A response number is out of range.");
  }
  return value;
}

function readCount(value: unknown): number {
  return readNumber(value, 0, MAX_COUNT, true);
}

function readEstimate(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[1-9][0-9]{0,19}$/u.test(value) ||
    BigInt(value) > MAX_ESTIMATE
  ) {
    return invalid("Expected a canonical unsigned 64-bit draw estimate.");
  }
  return value;
}

function readBucket(value: unknown): Bucket {
  return readNumber(value, 0, PAYOUTS.length - 1, true) as Bucket;
}

function readNullable(
  value: unknown,
  min: number,
  max: number,
  integer = false,
): number | null {
  return value === null ? null : readNumber(value, min, max, integer);
}

function readBoolean(value: unknown): boolean {
  return typeof value === "boolean"
    ? value
    : invalid("Expected a response boolean.");
}

function readBuckets<T>(
  value: unknown,
  read: (value: unknown) => T,
  fail: BoundaryFailure = invalid,
): ByBucket<T> {
  if (!Array.isArray(value) || value.length !== PAYOUTS.length) {
    return fail("Expected one value for each of the nine payout buckets.");
  }
  return PAYOUTS.map((_, index) =>
    read(value[index]),
  ) as unknown as ByBucket<T>;
}

function filledBuckets<T>(value: T): [T, T, T, T, T, T, T, T, T] {
  return [value, value, value, value, value, value, value, value, value];
}

function equalArrays<T>(left: readonly T[], right: readonly T[]): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function total(counts: ByBucket<number>): number {
  return counts.reduce((sum, count) => sum + count, 0);
}

function isVolatility(value: unknown): value is Volatility {
  return value === "low" || value === "medium" || value === "high";
}

export function parseRunSpec(value: unknown): RunSpec {
  const fail = inputError("");
  const spec = record(value, fail);
  exactKeys(
    spec,
    [
      "seed",
      "budget",
      "poolSize",
      "rtpPercent",
      "hitPercent",
      "volatility",
      "quotas",
      "thresholds",
    ],
    fail,
  );
  const seed = numericInput(
    spec.seed,
    "/seed",
    "starting seed",
    0,
    MAX_SEED,
    true,
  );
  const budget = numericInput(
    spec.budget,
    "/budget",
    "candidate budget",
    0,
    MAX_COUNT,
    true,
  );
  const poolSize = numericInput(
    spec.poolSize,
    "/poolSize",
    "retained pool size",
    1,
    MAX_COUNT,
    true,
  );
  const rtpPercent = numericInput(
    spec.rtpPercent,
    "/rtpPercent",
    "RTP",
    0,
    15_000,
  );
  const hitPercent = numericInput(
    spec.hitPercent,
    "/hitPercent",
    "hit rate",
    0,
    100,
  );
  if (!isVolatility(spec.volatility)) {
    return inputError("/volatility")(
      "Choose a low, medium or high volatility profile.",
    );
  }
  if (budget > 0 && seed + budget - 1 > MAX_SEED) {
    return inputError("/seed")(
      "Lower the starting seed or candidate budget so the last seed fits in the allowed range.",
    );
  }

  const quotaError = inputError("/quotas");
  const rawQuotas = record(spec.quotas, quotaError);
  let quotas: QuotaSpec;
  switch (rawQuotas.mode) {
    case "fitted":
      exactKeys(rawQuotas, ["mode"], quotaError);
      quotas = { mode: "fitted" };
      break;
    case "fixed": {
      exactKeys(rawQuotas, ["mode", "counts"], quotaError);
      const countError = inputError("/quotas/counts");
      const counts = readBuckets(
        rawQuotas.counts,
        (count) =>
          numericInput(
            count,
            "/quotas/counts",
            "each quota",
            0,
            MAX_COUNT,
            true,
          ),
        countError,
      );
      if (total(counts) !== poolSize) {
        return countError(
          "Adjust the explicit quotas so their total matches the retained pool size.",
        );
      }
      quotas = { mode: "fixed", counts };
      break;
    }
    default:
      return quotaError("Choose fitted or explicit quotas.");
  }

  const thresholdError = inputError("/thresholds");
  const thresholds = readBuckets(
    spec.thresholds,
    (threshold) =>
      numericInput(threshold, "/thresholds", "each cumulative threshold", 0, 1),
    thresholdError,
  );
  if (
    thresholds[8] !== 1 ||
    thresholds.some((value, index) => value < (thresholds[index - 1] ?? 0))
  ) {
    return thresholdError(
      "Use nondecreasing cumulative thresholds ending at 1.",
    );
  }

  return {
    seed,
    budget,
    poolSize,
    rtpPercent,
    hitPercent,
    volatility: spec.volatility,
    quotas,
    thresholds,
  };
}

export function serializeRunSpec(spec: unknown): string {
  return serializeValidatedSpec(parseRunSpec(spec));
}

function serializeValidatedSpec(spec: RunSpec): string {
  const body = JSON.stringify(spec);
  if (encoder.encode(body).byteLength > MAX_REQUEST_BYTES) {
    return inputError("")("Send only the run inputs within the 64 KiB limit.");
  }
  return body;
}

function moments(counts: ByBucket<number>, count: number) {
  let twicePayout = 0;
  let squaredHalfStakes = 0;
  for (const [index, payout] of PAYOUTS.entries()) {
    const halfStakes = payout * 2;
    const bucketCount = counts[index] ?? 0;
    twicePayout += bucketCount * halfStakes;
    squaredHalfStakes += bucketCount * halfStakes ** 2;
  }
  const mean = count > 0 ? twicePayout / (2 * count) : 0;
  return {
    twicePayout,
    sigma:
      count > 0
        ? Math.sqrt(Math.max(0, squaredHalfStakes / (4 * count) - mean * mean))
        : null,
  };
}

function sameMetric(value: number | null, expected: number | null): boolean {
  return (
    value === expected ||
    (value !== null &&
      expected !== null &&
      Math.abs(value - expected) <= 4 * Number.EPSILON * Math.abs(expected))
  );
}

export function decodePlan(body: unknown, spec: RunSpec): Plan {
  const plan = record(body, invalid);
  exactKeys(plan, [
    "quotas",
    "targetSigma",
    "keepPercent",
    "estimatedDraws",
    "limitingBucket",
    "rtpContributionPoints",
  ]);
  const quotas = readBuckets(plan.quotas, readCount);
  const targetSigma = readNumber(plan.targetSigma, 0, 75);
  const keepPercent = readNullable(plan.keepPercent, 0, 100 * MAX_COUNT);
  const limitingBucket = readBucket(plan.limitingBucket);
  const rtpContributionPoints = readBuckets(
    plan.rtpContributionPoints,
    (value) => readNumber(value, 0, 15_000),
  );
  const estimatedDraws = readEstimate(plan.estimatedDraws);

  if (total(quotas) !== spec.poolSize)
    return invalid("Planned quotas must total the requested pool size.");
  if (
    spec.quotas.mode === "fixed" &&
    !equalArrays(quotas, spec.quotas.counts)
  ) {
    return invalid("The plan changed the explicit quotas.");
  }
  if (spec.quotas.mode === "fitted") {
    const requestedHits = (spec.hitPercent * spec.poolSize) / 100;
    // A subtraction preserves values immediately below a half-integer.
    const floor = Math.floor(requestedHits);
    const hits = floor + Number(requestedHits - floor >= 0.5);
    if (
      spec.poolSize - quotas[0] !== hits ||
      !sameMetric(targetSigma, moments(quotas, spec.poolSize).sigma)
    ) {
      return invalid("Fitted quotas, hit count and volatility disagree.");
    }
  }
  const expectedKeep =
    spec.budget === 0 ? null : (100 * spec.poolSize) / spec.budget;
  if (!sameMetric(keepPercent, expectedKeep))
    return invalid("The keep percentage disagrees with pool size and budget.");

  // Check the published supply calculation without fitting or generating any outcomes.
  let largestRatio = 0;
  let largestBucket = 0;
  for (const [index, quota] of quotas.entries()) {
    const payout = PAYOUTS[index] ?? 0;
    const expectedContribution = (100 * (quota * payout)) / spec.poolSize;
    if (
      !sameMetric(rtpContributionPoints[index] ?? null, expectedContribution)
    ) {
      return invalid("The plan's RTP contributions disagree with its quotas.");
    }
    if (quota === 0) continue;
    const probability =
      (spec.thresholds[index] ?? 0) - (spec.thresholds[index - 1] ?? 0);
    if (probability <= 0)
      return invalid("The plan includes a quota with no supply.");
    const ratio = quota / probability;
    if (ratio > largestRatio) {
      largestRatio = ratio;
      largestBucket = index;
    }
  }
  if (
    limitingBucket !== largestBucket ||
    !Number.isFinite(largestRatio) ||
    BigInt(Math.ceil(largestRatio)) !== BigInt(estimatedDraws)
  ) {
    return invalid(
      "The draw estimate or limiting bucket disagrees with the supplied quotas and thresholds.",
    );
  }

  return {
    quotas,
    targetSigma,
    keepPercent,
    estimatedDraws,
    limitingBucket,
    rtpContributionPoints,
  };
}

function decodeMetrics(body: unknown, traceCounts: ByBucket<number>): Metrics {
  const metrics = record(body, invalid);
  exactKeys(metrics, [
    "counts",
    "count",
    "twicePayout",
    "rtpPercent",
    "hitPercent",
    "sigma",
  ]);
  const counts = readBuckets(metrics.counts, readCount);
  const count = readCount(metrics.count);
  const twicePayout = readNumber(metrics.twicePayout, 0, 150_000_000, true);
  const rtpPercent = readNullable(metrics.rtpPercent, 0, 15_000);
  const hitPercent = readNullable(metrics.hitPercent, 0, 100);
  const sigma = readNullable(metrics.sigma, 0, 75);
  const expected = moments(traceCounts, count);
  if (
    !equalArrays(counts, traceCounts) ||
    count !== total(traceCounts) ||
    twicePayout !== expected.twicePayout ||
    !sameMetric(rtpPercent, count === 0 ? null : (50 * twicePayout) / count) ||
    !sameMetric(
      hitPercent,
      count === 0 ? null : (100 * (count - counts[0])) / count,
    ) ||
    !sameMetric(sigma, expected.sigma)
  ) {
    return invalid("Run metrics disagree with the draw trace.");
  }
  return { counts, count, twicePayout, rtpPercent, hitPercent, sigma };
}

function within(
  value: number | null,
  target: number,
  tolerance: number,
): boolean {
  return (
    value !== null && value >= target - tolerance && value <= target + tolerance
  );
}

export function decodeRun(body: unknown, spec: RunSpec): Run {
  const run = record(body, invalid);
  exactKeys(run, [
    "plan",
    "candidates",
    "retained",
    "checks",
    "shuffledSeeds",
    "drawBuckets",
    "bucketFillAt",
    "lastFillAt",
  ]);
  const plan = decodePlan(run.plan, spec);
  const { drawBuckets: rawDraws, shuffledSeeds: rawSeeds } = run;
  if (
    !Array.isArray(rawDraws) ||
    rawDraws.length !== spec.budget ||
    !Array.isArray(rawSeeds) ||
    rawSeeds.length > Math.min(spec.budget, spec.poolSize)
  ) {
    return invalid(
      "Run array lengths disagree with the draw budget or pool size.",
    );
  }
  const candidateCounts = filledBuckets(0);
  const retainedCounts = filledBuckets(0);
  const fillPositions = filledBuckets<number | null>(null);
  const retainedOffsets = new Uint8Array(spec.budget);
  const drawBuckets: Bucket[] = [];

  // The trace establishes membership and fill positions. The Rust service supplies
  // the draw buckets and sampling order, which the client leaves intact.
  for (let index = 0; index < rawDraws.length; index++) {
    const bucket = readBucket(rawDraws[index]);
    const lower = spec.thresholds[bucket - 1] ?? 0;
    if (spec.thresholds[bucket] === lower)
      return invalid("The trace includes a bucket with no supply.");
    drawBuckets.push(bucket);
    candidateCounts[bucket]++;
    if (retainedCounts[bucket] < plan.quotas[bucket]) {
      retainedOffsets[index] = 1;
      retainedCounts[bucket]++;
      if (retainedCounts[bucket] === plan.quotas[bucket])
        fillPositions[bucket] = index + 1;
    }
  }

  const candidates = decodeMetrics(run.candidates, candidateCounts);
  const retained = decodeMetrics(run.retained, retainedCounts);
  if (rawSeeds.length !== retained.count)
    return invalid("The sampling order must list all retained seeds.");
  const shuffledSeeds: number[] = [];
  for (const rawSeed of rawSeeds) {
    const seed = readNumber(rawSeed, 0, MAX_SEED, true);
    const offset = seed - spec.seed;
    if (retainedOffsets[offset] !== 1)
      return invalid("Sampling order contains an unretained or repeated seed.");
    retainedOffsets[offset] = 0;
    shuffledSeeds.push(seed);
  }

  const bucketFillAt = readBuckets(run.bucketFillAt, (position) =>
    readNullable(position, 1, spec.budget, true),
  );
  const lastFillAt = readNullable(run.lastFillAt, 1, spec.budget, true);
  const quotasMet = equalArrays(retainedCounts, plan.quotas);
  const expectedLastFill = quotasMet
    ? Math.max(...fillPositions.map((position) => position ?? 0))
    : null;
  if (
    !equalArrays(bucketFillAt, fillPositions) ||
    lastFillAt !== expectedLastFill
  ) {
    return invalid("Reported fill positions disagree with the draw trace.");
  }

  const checks = decodeChecks(run.checks);
  if (
    checks.rtp !== within(retained.rtpPercent, spec.rtpPercent, 0.1) ||
    checks.hitRate !== within(retained.hitPercent, spec.hitPercent, 0.1) ||
    checks.volatility !== within(retained.sigma, plan.targetSigma, 0.05) ||
    checks.poolSize !== (retained.count === spec.poolSize) ||
    checks.quotas !== quotasMet
  ) {
    return invalid(
      "Reported checks disagree with the retained metrics or quotas.",
    );
  }
  return {
    plan,
    candidates,
    retained,
    checks,
    shuffledSeeds,
    drawBuckets,
    bucketFillAt,
    lastFillAt,
  };
}

function decodeSearchCandidate(body: unknown): SearchCandidate {
  const candidate = record(body, invalid);
  exactKeys(candidate, [
    "score",
    "estimatedDraws",
    "limitingBucket",
    "thresholds",
  ]);
  const thresholds = readBuckets(candidate.thresholds, (value) =>
    readNumber(value, 0, 1),
  );
  if (
    thresholds[8] !== 1 ||
    thresholds.some((value, index) => value < (thresholds[index - 1] ?? 0))
  ) {
    return invalid("Search thresholds must be nondecreasing and end at 1.");
  }
  return {
    score: readNumber(
      candidate.score,
      Number.MIN_VALUE,
      1 + 4 * Number.EPSILON,
    ),
    estimatedDraws: readEstimate(candidate.estimatedDraws),
    limitingBucket: readBucket(candidate.limitingBucket),
    thresholds,
  };
}

function validateSearchCandidate(
  candidate: SearchCandidate,
  spec: SearchSpec,
): void {
  const draws = spec.poolSize / candidate.score;
  const drawTolerance = 4 * Number.EPSILON * draws;
  const estimate = BigInt(candidate.estimatedDraws);
  if (
    !Number.isFinite(draws) ||
    (candidate.score === 1 && estimate !== BigInt(spec.poolSize)) ||
    estimate < BigInt(Math.ceil(draws - drawTolerance)) ||
    estimate > BigInt(Math.ceil(draws + drawTolerance)) ||
    spec.quotas.counts[candidate.limitingBucket] === 0
  ) {
    return invalid("Search score, draw estimate and limiting bucket disagree.");
  }

  for (const [bucket, quota] of spec.quotas.counts.entries()) {
    const threshold = candidate.thresholds[bucket] ?? 0;
    const probability = threshold - (candidate.thresholds[bucket - 1] ?? 0);
    const original =
      (spec.thresholds[bucket] ?? 0) - (spec.thresholds[bucket - 1] ?? 0);
    if (
      (probability === 0) !== (original === 0) ||
      (quota > 0 && probability === 0)
    ) {
      return invalid("Search thresholds changed which buckets can be drawn.");
    }
    if (quota === 0) continue;
    const bucketScore = (spec.poolSize * probability) / quota;
    // The core scores normalized probabilities before accumulating thresholds.
    // Allow binary64 roundoff when subtracting their adjacent cumulative values.
    const tolerance = (8 * Number.EPSILON * threshold * spec.poolSize) / quota;
    if (
      candidate.score > bucketScore + tolerance ||
      (bucket === candidate.limitingBucket &&
        Math.abs(candidate.score - bucketScore) > tolerance)
    ) {
      return invalid("Search odds disagree with the score or limiting bucket.");
    }
  }
}

function decodeSearchGeneration(
  body: unknown,
  expected: number,
): SearchGeneration {
  const generation = record(body, invalid);
  exactKeys(generation, ["generation", "candidate"]);
  if (generation.generation !== expected)
    return invalid("Search generations are out of order.");
  return {
    generation: expected,
    candidate: decodeSearchCandidate(generation.candidate),
  };
}

function decodeSearch(body: unknown, spec: SearchSpec): OddsSearch {
  const search = record(body, invalid);
  exactKeys(search, ["generations", "selected", "proportional"]);
  const rawHistory = search.generations;
  if (
    !Array.isArray(rawHistory) ||
    rawHistory.length !== LAST_SEARCH_GENERATION + 1
  ) {
    return invalid("Expected best odds for every search generation.");
  }
  const generations = Array.from(rawHistory, (raw: unknown, index) =>
    decodeSearchGeneration(raw, index),
  );
  for (const { generation, candidate } of generations) {
    validateSearchCandidate(candidate, spec);
    const previous = generations[generation - 1]?.candidate;
    if (
      previous &&
      (candidate.score < previous.score ||
        BigInt(candidate.estimatedDraws) > BigInt(previous.estimatedDraws))
    ) {
      return invalid("Best odds worsened between search generations.");
    }
  }

  const baseline = generations[0]?.candidate;
  const final = generations[LAST_SEARCH_GENERATION]?.candidate;
  const selected = decodeSearchGeneration(
    search.selected,
    LAST_SEARCH_GENERATION,
  );
  if (
    !baseline ||
    !equalArrays(baseline.thresholds, spec.thresholds) ||
    !final ||
    selected.candidate.score !== final.score ||
    selected.candidate.estimatedDraws !== final.estimatedDraws ||
    selected.candidate.limitingBucket !== final.limitingBucket ||
    !equalArrays(selected.candidate.thresholds, final.thresholds)
  ) {
    return invalid(
      "Search baseline or final selection disagrees with the history.",
    );
  }

  const proportional = decodeSearchCandidate(search.proportional);
  let cumulative = 0;
  const expectedProportional = spec.quotas.counts.map((quota) => {
    cumulative += quota;
    return cumulative / spec.poolSize;
  });
  if (
    proportional.score !== 1 ||
    proportional.estimatedDraws !== String(spec.poolSize) ||
    proportional.limitingBucket !==
      spec.quotas.counts.findIndex((count) => count > 0) ||
    !equalArrays(proportional.thresholds, expectedProportional)
  ) {
    return invalid("The proportional odds disagree with the quotas.");
  }
  return { generations, selected, proportional };
}

export function decodeChecks(value: unknown): Checks {
  const checks = record(value, invalid);
  exactKeys(checks, ["rtp", "hitRate", "volatility", "poolSize", "quotas"]);
  return {
    rtp: readBoolean(checks.rtp),
    hitRate: readBoolean(checks.hitRate),
    volatility: readBoolean(checks.volatility),
    poolSize: readBoolean(checks.poolSize),
    quotas: readBoolean(checks.quotas),
  };
}

export function readFingerprint(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length !== 64 ||
    !/^[0-9a-f]{64}$/u.test(value)
  )
    return invalid("Expected a lowercase SHA-256 fingerprint.");
  return value;
}

function readReplayInputs(value: Record<string, unknown>) {
  const { gameId, title, swaps } = value;
  if (!validGameId(gameId) || !validGameTitle(title)) {
    return invalid("Invalid Emotiona game identity or title.");
  }
  return {
    gameId,
    title,
    spec: parseRunSpec(value.spec),
    swaps: decodeSwaps(swaps),
  };
}

export function decodeSwaps(swaps: unknown): readonly Swap[] {
  if (!Array.isArray(swaps) || swaps.length > MAX_BUNDLE_SWAPS)
    return invalid("Invalid Emotiona swap list.");
  return swaps.map((value: unknown): Swap => {
    const pair = record(value, invalid);
    exactKeys(pair, ["retainedSeed", "replacementSeed"]);
    return {
      retainedSeed: readNumber(pair.retainedSeed, 0, MAX_SEED, true),
      replacementSeed: readNumber(pair.replacementSeed, 0, MAX_SEED, true),
    };
  });
}

export function decodeBundle(body: unknown): Bundle {
  const bundle = record(body, invalid);
  exactKeys(bundle, [
    "schemaVersion",
    "engineVersion",
    "kind",
    "gameId",
    "title",
    "spec",
    "swaps",
    "fingerprint",
    "shuffledSeeds",
    "checks",
  ]);
  if (bundle.schemaVersion !== 1 || bundle.engineVersion !== 1)
    return invalid("Unsupported Emotiona schema or engine version.");
  const inputs = readReplayInputs(bundle);
  const checks = decodeChecks(bundle.checks);
  const kind = bundleKind(checks);
  const rawSeeds = bundle.shuffledSeeds;
  if (
    bundle.kind !== kind ||
    !Array.isArray(rawSeeds) ||
    rawSeeds.length > Math.min(inputs.spec.budget, inputs.spec.poolSize)
  )
    return invalid("Invalid Emotiona bundle kind or sampling order.");
  return {
    schemaVersion: 1,
    engineVersion: 1,
    kind,
    ...inputs,
    fingerprint: readFingerprint(bundle.fingerprint),
    shuffledSeeds: rawSeeds.map((seed: unknown) =>
      readNumber(seed, 0, MAX_SEED, true),
    ),
    checks,
  };
}

function checkBundle(
  bundle: Bundle,
  source: ReplaySource,
  order: readonly number[],
) {
  if (
    bundle.gameId !== source.gameId ||
    bundle.title !== source.title ||
    serializeRunSpec(bundle.spec) !== serializeRunSpec(source.spec) ||
    JSON.stringify(bundle.swaps) !== JSON.stringify(source.swaps) ||
    JSON.stringify(bundle.checks) !== JSON.stringify(source.run.checks) ||
    (source.edit && bundle.fingerprint !== source.edit.fingerprint) ||
    !equalArrays(bundle.shuffledSeeds, order)
  ) {
    return invalid("The bundle does not match the verified run.");
  }
}

function isErrorCode(value: unknown): value is ServiceErrorCode {
  return typeof value === "string" && Object.hasOwn(errorStatuses, value);
}

export function decodeServiceError(
  status: number,
  body: unknown,
): ServiceError {
  const wrapper = record(body, invalid);
  exactKeys(wrapper, ["error"]);
  const details = record(wrapper.error, invalid);
  const { code, message, path } = details;
  if (
    !isErrorCode(code) ||
    errorStatuses[code] !== status ||
    typeof message !== "string" ||
    message.trim() === "" ||
    (path !== null &&
      (typeof path !== "string" || !/^(?:\/(?:[^~/]|~[01])*)*$/u.test(path)))
  ) {
    return invalid("The service returned an invalid error response.");
  }
  if (code === "unsupplied_quota") {
    exactKeys(details, ["code", "message", "path", "bucket"]);
    return new ServiceError(status, {
      code,
      message,
      path,
      bucket: readBucket(details.bucket),
    });
  }
  exactKeys(details, ["code", "message", "path"]);
  return new ServiceError(status, { code, message, path });
}

export type ServicePath =
  | "/api/v1/plan"
  | "/api/v1/runs"
  | "/api/v1/search"
  | "/api/v1/swaps"
  | "/api/v1/compare"
  | "/api/v1/export"
  | "/api/v1/replay";

export type ServiceTransport = (
  path: ServicePath,
  body: string,
  signal: AbortSignal,
) => Promise<Response>;

async function responseText(
  response: Response,
  signal: AbortSignal,
): Promise<string> {
  const mediaType = response.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (mediaType !== "application/json")
    return invalid("Expected an application/json response.");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const cancelRead = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancelRead, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > MAX_REPLAY_BYTES)
        return invalid("The service response exceeds 8 MiB.");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    signal.removeEventListener("abort", cancelRead);
    cancelRead();
    reader.releaseLock();
  }
}

export function createServiceClient(transport: ServiceTransport) {
  async function request<T>(
    path: ServicePath,
    serialized: string,
    signal: AbortSignal,
    decode: (body: unknown) => T,
  ): Promise<T> {
    signal.throwIfAborted();
    let response: Response;
    try {
      response = await transport(path, serialized, signal);
    } catch (error) {
      signal.throwIfAborted();
      throw new ServiceNetworkError(error);
    }

    signal.throwIfAborted();
    let body: unknown;
    try {
      body = JSON.parse(await responseText(response, signal));
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof InvalidResponseError) throw error;
      return invalid("The service response must contain valid UTF-8 JSON.");
    }
    signal.throwIfAborted();
    if (response.status !== 200)
      throw decodeServiceError(response.status, body);
    return decode(body);
  }

  function replayJson(
    raw: string,
    signal: AbortSignal,
  ): Promise<VerifiedReplay> {
    if (encoder.encode(raw).byteLength > MAX_REPLAY_BYTES)
      throw new RunSpecError(
        "Open an Emotiona JSON file of at most 8 MiB.",
        "",
      );
    return request("/api/v1/replay", raw, signal, (body) => {
      const response = record(body, invalid);
      exactKeys(response, [
        "gameId",
        "title",
        "spec",
        "swaps",
        "fingerprint",
        "run",
      ]);
      const inputs = readReplayInputs(response);
      const run = decodeRun(response.run, inputs.spec);
      const shuffledSeeds = swappedOrder(inputs.spec, run, inputs.swaps);
      const edit = {
        shuffledSeeds,
        fingerprint: readFingerprint(response.fingerprint),
      };
      const replayed = { ...inputs, run, edit };
      const bundle = decodeBundle(JSON.parse(raw) as unknown);
      checkBundle(bundle, replayed, shuffledSeeds);
      return { ...replayed, bundle };
    });
  }

  async function readRun<T>(
    path: "/api/v1/plan" | "/api/v1/runs" | "/api/v1/search",
    spec: RunSpec,
    signal: AbortSignal,
    decode: (body: unknown, spec: RunSpec) => T,
  ) {
    signal.throwIfAborted();
    const validatedSpec = parseRunSpec(spec);
    return request(
      path,
      serializeValidatedSpec(validatedSpec),
      signal,
      (body) => decode(body, validatedSpec),
    );
  }

  return {
    plan: (spec: RunSpec, signal: AbortSignal) =>
      readRun("/api/v1/plan", spec, signal, decodePlan),
    generate: (spec: RunSpec, signal: AbortSignal) =>
      readRun("/api/v1/runs", spec, signal, decodeRun),
    search: (spec: SearchSpec, signal: AbortSignal) =>
      readRun("/api/v1/search", spec, signal, (body, validatedSpec) => {
        if (validatedSpec.quotas.mode !== "fixed") {
          return invalid("Search requires the source run's planned quotas.");
        }
        return decodeSearch(body, {
          ...validatedSpec,
          quotas: validatedSpec.quotas,
        });
      }),
    compare(
      this: void,
      active: CompareRunInput,
      baseline: CompareRunInput,
      results: { readonly active: Run; readonly baseline: Run },
      signal: AbortSignal,
    ) {
      signal.throwIfAborted();
      const serializeRun = (input: CompareRunInput, side: string) => {
        if (!validGameId(input.gameId)) {
          throw new RunSpecError(
            "Choose a run with a game ID.",
            `/${side}/gameId`,
          );
        }
        const swaps = input.swaps.map(
          ({ retainedSeed, replacementSeed }, index) => [
            numericInput(
              retainedSeed,
              `/${side}/swaps/${index}/0`,
              "retained seed",
              0,
              MAX_SEED,
              true,
            ),
            numericInput(
              replacementSeed,
              `/${side}/swaps/${index}/1`,
              "replacement seed",
              0,
              MAX_SEED,
              true,
            ),
          ],
        );
        return { gameId: input.gameId, spec: parseRunSpec(input.spec), swaps };
      };
      const serialized = JSON.stringify({
        active: serializeRun(active, "active"),
        baseline: serializeRun(baseline, "baseline"),
      });
      if (encoder.encode(serialized).byteLength > MAX_REQUEST_BYTES) {
        throw new RunSpecError("The comparison request exceeds 64 KiB.", "");
      }
      return request("/api/v1/compare", serialized, signal, (body) =>
        decodeComparison(body, results.active, results.baseline),
      );
    },
    async exportBundle(
      source: ReplaySource,
      signal: AbortSignal,
    ): Promise<Bundle> {
      const { gameId, title, spec, swaps } = readReplayInputs({ ...source });
      const serialized = JSON.stringify({ gameId, title, spec, swaps });
      if (encoder.encode(serialized).byteLength > MAX_REQUEST_BYTES)
        throw new RunSpecError("The export request exceeds 64 KiB.", "/swaps");
      return request("/api/v1/export", serialized, signal, (body) => {
        const bundle = decodeBundle(body);
        checkBundle(
          bundle,
          source,
          source.edit?.shuffledSeeds ?? source.run.shuffledSeeds,
        );
        return bundle;
      });
    },
    async replayFile(file: Blob, signal: AbortSignal): Promise<VerifiedReplay> {
      signal.throwIfAborted();
      if (file.size > MAX_REPLAY_BYTES)
        throw new RunSpecError(
          "Open an Emotiona JSON file of at most 8 MiB.",
          "",
        );
      let raw: string;
      try {
        // Preserve the file text, including a BOM if present, for Rust's strict decoder.
        raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
          await file.arrayBuffer(),
        );
      } catch {
        signal.throwIfAborted();
        throw new RunSpecError(
          "Open an Emotiona JSON file encoded as UTF-8.",
          "",
        );
      }
      return replayJson(raw, signal);
    },
    replayJson,
    async swap(
      spec: RunSpec,
      original: Run,
      swaps: readonly Swap[],
      signal: AbortSignal,
    ) {
      signal.throwIfAborted();
      if (swaps.length > MAX_BUNDLE_SWAPS)
        throw new RunSpecError(
          "A run can record at most 1,000 swaps. Undo a swap before making another.",
          "/swaps",
        );
      const validatedSpec = parseRunSpec(spec);
      const pairs = swaps.map(({ retainedSeed, replacementSeed }) => ({
        retainedSeed,
        replacementSeed,
      }));
      const serialized = JSON.stringify({ spec: validatedSpec, swaps: pairs });
      if (encoder.encode(serialized).byteLength > MAX_REQUEST_BYTES) {
        throw new RunSpecError("The swap request exceeds 64 KiB.", "/swaps");
      }
      const expected = swappedOrder(validatedSpec, original, pairs);
      return request(
        "/api/v1/swaps",
        serialized,
        signal,
        (body): SwapResult => {
          const result = record(body, invalid);
          exactKeys(result, ["shuffledSeeds", "fingerprint"]);
          const fingerprint = readFingerprint(result.fingerprint);
          const { shuffledSeeds } = result;
          if (
            !Array.isArray(shuffledSeeds) ||
            shuffledSeeds.length !== expected.length ||
            expected.some((seed, slot) => seed !== shuffledSeeds[slot])
          ) {
            return invalid(
              "The service returned an unexpected sampling order.",
            );
          }
          return { shuffledSeeds: expected, fingerprint };
        },
      );
    },
  };
}

function decodeComparison(
  body: unknown,
  active: Run,
  baseline: Run,
): RunComparison {
  const comparison = record(body, invalid);
  exactKeys(comparison, [
    "active",
    "baseline",
    "candidates",
    "retained",
    "sharedSeedCount",
    "sharedSeedPercent",
  ]);
  const sharedSeedCount = readNumber(
    comparison.sharedSeedCount,
    0,
    Math.min(active.retained.count, baseline.retained.count),
    true,
  );
  const sharedSeedPercent = readNullable(comparison.sharedSeedPercent, 0, 100);
  const expectedShare =
    active.retained.count === 0
      ? null
      : (100 * sharedSeedCount) / active.retained.count;
  if (!sameMetric(sharedSeedPercent, expectedShare)) {
    return invalid(
      "The shared seed percentage disagrees with the active retained count.",
    );
  }
  return {
    active: decodeSupply(comparison.active, active),
    baseline: decodeSupply(comparison.baseline, baseline),
    candidates: decodeMetricsDelta(
      comparison.candidates,
      active.candidates,
      baseline.candidates,
    ),
    retained: decodeMetricsDelta(
      comparison.retained,
      active.retained,
      baseline.retained,
    ),
    sharedSeedCount,
    sharedSeedPercent,
  };
}

function decodeSupply(body: unknown, run: Run): RunSupply {
  const supply = record(body, invalid);
  exactKeys(supply, [
    "estimatedDraws",
    "lastFillAt",
    "shortage",
    "candidateSupply",
  ]);
  const estimatedDraws = readEstimate(supply.estimatedDraws);
  const lastFillAt = readNullable(
    supply.lastFillAt,
    1,
    run.candidates.count,
    true,
  );
  const shortage = readCount(supply.shortage);
  const candidateSupply = readBuckets(supply.candidateSupply, (value) =>
    readNumber(value, -MAX_COUNT, MAX_COUNT, true),
  );
  if (
    estimatedDraws !== run.plan.estimatedDraws ||
    lastFillAt !== run.lastFillAt ||
    shortage !== total(run.plan.quotas) - run.retained.count ||
    !candidateSupply.every(
      (value, index) =>
        value === run.candidates.counts[index]! - run.plan.quotas[index]!,
    )
  )
    return invalid("The comparison supply disagrees with the completed run.");
  return { estimatedDraws, lastFillAt, shortage, candidateSupply };
}

function decodeMetricsDelta(
  body: unknown,
  active: Metrics,
  baseline: Metrics,
): MetricsDelta {
  const metrics = record(body, invalid);
  exactKeys(metrics, [
    "counts",
    "count",
    "twicePayout",
    "rtpPp",
    "hitPp",
    "sigma",
  ]);
  const counts = readBuckets(metrics.counts, (value) =>
    readNumber(value, -MAX_COUNT, MAX_COUNT, true),
  );
  const count = readNumber(metrics.count, -MAX_COUNT, MAX_COUNT, true);
  const twicePayout = readNumber(
    metrics.twicePayout,
    -150_000_000,
    150_000_000,
    true,
  );
  const rtpPp = readNullable(metrics.rtpPp, -15_000, 15_000);
  const hitPp = readNullable(metrics.hitPp, -100, 100);
  const sigma = readNullable(metrics.sigma, -75, 75);
  const delta = (left: number | null, right: number | null) =>
    left === null || right === null ? null : left - right;
  if (
    count !== active.count - baseline.count ||
    twicePayout !== active.twicePayout - baseline.twicePayout ||
    !counts.every(
      (value, index) =>
        value === active.counts[index]! - baseline.counts[index]!,
    ) ||
    !sameMetric(rtpPp, delta(active.rtpPercent, baseline.rtpPercent)) ||
    !sameMetric(hitPp, delta(active.hitPercent, baseline.hitPercent)) ||
    !sameMetric(sigma, delta(active.sigma, baseline.sigma))
  )
    return invalid("The comparison changes disagree with the completed runs.");
  return { counts, count, twicePayout, rtpPp, hitPp, sigma };
}

export function swappedOrder(
  spec: RunSpec,
  original: Run,
  swaps: readonly Swap[],
) {
  if (swaps.length === 0) return original.shuffledSeeds;
  const order = [...original.shuffledSeeds];
  const slots = new Map(order.map((seed, slot) => [seed, slot]));
  for (const [index, { retainedSeed, replacementSeed }] of swaps.entries()) {
    const slot = slots.get(retainedSeed);
    const bucket = original.drawBuckets[replacementSeed - spec.seed];
    if (
      slot === undefined ||
      slots.has(replacementSeed) ||
      bucket === undefined ||
      bucket !== original.drawBuckets[retainedSeed - spec.seed]
    ) {
      throw new RunSpecError(
        "Choose a retained seed and a discarded seed from the same payout bucket.",
        `/swaps/${index}`,
      );
    }
    slots.delete(retainedSeed);
    slots.set(replacementSeed, slot);
    order[slot] = replacementSeed;
  }
  return order;
}
