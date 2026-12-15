import { binaryProbability } from "./payout-decimals";
import { PAYOUTS } from "./service";
import type { Bucket, ByBucket, Metrics, RunSpec } from "./service";

const MAX_DRAW_ESTIMATE = 18_446_744_073_709_551_615n;

export const BUCKETS = [
  0, 1, 2, 3, 4, 5, 6, 7, 8,
] as const satisfies ByBucket<Bucket>;

export function bucketValues<T>(read: (bucket: Bucket) => T): ByBucket<T> {
  return Object.freeze(BUCKETS.map(read)) as unknown as ByBucket<T>;
}

export type SupplyProjection =
  | {
      readonly status: "estimated";
      readonly estimatedDraws: string;
      readonly limitingBucket: Bucket;
    }
  | {
      readonly status: "unsupplied" | "overflow";
      readonly estimatedDraws: null;
      readonly limitingBucket: Bucket;
    }
  | {
      readonly status: "unavailable";
      readonly estimatedDraws: null;
      readonly limitingBucket: null;
    };

export function projectSupply(
  probabilities: ByBucket<number> | null,
  counts: ByBucket<number> | null,
): SupplyProjection {
  if (!probabilities || !counts) {
    return {
      status: "unavailable",
      estimatedDraws: null,
      limitingBucket: null,
    };
  }
  let largestRatio = 0;
  let limitingBucket: Bucket = 0;
  for (const bucket of BUCKETS) {
    const quota = counts[bucket];
    if (quota === 0) continue;
    const probability = probabilities[bucket];
    if (probability === 0) {
      return {
        status: "unsupplied",
        estimatedDraws: null,
        limitingBucket: bucket,
      };
    }
    const ratio = quota / probability;
    if (ratio > largestRatio) {
      largestRatio = ratio;
      limitingBucket = bucket;
    }
  }
  const rounded = Math.ceil(largestRatio);
  if (!Number.isFinite(rounded) || BigInt(rounded) > MAX_DRAW_ESTIMATE) {
    return { status: "overflow", estimatedDraws: null, limitingBucket };
  }
  if (rounded === 0) {
    return {
      status: "unavailable",
      estimatedDraws: null,
      limitingBucket: null,
    };
  }
  return {
    status: "estimated",
    estimatedDraws: BigInt(rounded).toString(),
    limitingBucket,
  };
}

export function expectedCandidateRtp(odds: ByBucket<bigint>): number {
  const weightedHalfStakes = odds.reduce(
    (total, probability, bucket) =>
      total + probability * BigInt(2 * (PAYOUTS[bucket] ?? 0)),
    0n,
  );
  return 50 * binaryProbability(weightedHalfStakes);
}

type RetainedTarget = "rtp" | "hitRate" | "volatility";

export interface RetainedProjection extends Metrics {
  readonly targetSigma: number | null;
  readonly misses: readonly RetainedTarget[];
}

export function projectRetained(
  spec: RunSpec,
  counts: ByBucket<number>,
  targetSigma: number | null,
): RetainedProjection {
  let count = 0;
  let twicePayout = 0;
  let squaredHalfStakes = 0;
  for (const bucket of BUCKETS) {
    const quota = counts[bucket];
    const halfStakes = 2 * PAYOUTS[bucket];
    count += quota;
    twicePayout += quota * halfStakes;
    squaredHalfStakes += quota * halfStakes ** 2;
  }
  const mean = count > 0 ? twicePayout / (2 * count) : 0;
  const rtpPercent = count > 0 ? (50 * twicePayout) / count : null;
  const hitPercent = count > 0 ? (100 * (count - counts[0])) / count : null;
  const sigma =
    count > 0
      ? Math.sqrt(Math.max(0, squaredHalfStakes / (4 * count) - mean * mean))
      : null;
  const misses: RetainedTarget[] = [];
  function check(
    metric: RetainedTarget,
    value: number | null,
    target: number | null,
    tolerance: number,
  ) {
    if (
      target !== null &&
      (value === null ||
        value < target - tolerance ||
        value > target + tolerance)
    ) {
      misses.push(metric);
    }
  }
  check("rtp", rtpPercent, spec.rtpPercent, 0.1);
  check("hitRate", hitPercent, spec.hitPercent, 0.1);
  check("volatility", sigma, targetSigma, 0.05);
  return {
    counts,
    count,
    twicePayout,
    rtpPercent,
    hitPercent,
    sigma,
    targetSigma,
    misses,
  };
}
