import { multiplier } from "../targets/live-mix-display";
import { readMaximumReturnStats } from "../round-contract/maximum-return";
import {
  digestPattern,
  generationRecord,
  invalidGeneration,
  isCount,
  jobIdPattern,
  legacyMaxSeedBudget,
  maxRetainedSeeds,
  maxSeedBudget,
} from "./client";
import type { GenerationJob, RetentionPolicy } from "./client";

type Variety = {
  distinctSeeds: number;
  grids: number;
  patterns: number;
  experiences: number;
};

function variety(value: unknown): Variety {
  const { distinctSeeds, grids, patterns, experiences } =
    generationRecord(value);
  if (
    !isCount(distinctSeeds) ||
    !isCount(grids) ||
    !isCount(patterns) ||
    !isCount(experiences)
  )
    invalidGeneration();
  return { distinctSeeds, grids, patterns, experiences };
}

function list(value: unknown, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) invalidGeneration();
  return value;
}

function amount(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,20}$/u.test(value))
    invalidGeneration();
  return BigInt(value);
}

function ratio(value: unknown) {
  const { numerator, denominator } = generationRecord(value);
  const digits = /^\d{1,301031}$/u;
  if (
    typeof numerator !== "string" ||
    !digits.test(numerator) ||
    typeof denominator !== "string" ||
    !digits.test(denominator)
  )
    invalidGeneration();
  const divisor = BigInt(denominator);
  if (divisor === 0n) invalidGeneration();
  return Number((BigInt(numerator) * 100_000_000n) / divisor) / 1_000_000;
}

function hash(value: unknown) {
  if (typeof value !== "string" || !digestPattern.test(value))
    invalidGeneration();
  return value;
}

function bucket(
  value: unknown,
  {
    perBucket,
    maxRetained,
    requireOutcomes,
  }: { perBucket: boolean; maxRetained: number; requireOutcomes: boolean },
) {
  const raw = generationRecord(value);
  const payout = amount(raw.payout);
  const probability = ratio(raw.probability);
  const diversity = variety(raw.diversity);
  let retentionCap: number | undefined;
  let saturated = false;
  if (perBucket) {
    if (!isCount(raw.retentionCap, maxRetained) || raw.retentionCap === 0)
      invalidGeneration();
    if (raw.saturated !== undefined && typeof raw.saturated !== "boolean")
      invalidGeneration();
    retentionCap = raw.retentionCap;
    saturated = raw.saturated === true;
    if (
      diversity.distinctSeeds > retentionCap ||
      saturated !== (diversity.distinctSeeds === retentionCap)
    )
      invalidGeneration();
  } else if (raw.retentionCap !== undefined || raw.saturated !== undefined) {
    invalidGeneration();
  }
  // Studio displays counts only. Consumers needing fingerprints read the artifact.
  if (requireOutcomes || !perBucket) {
    if (
      !Array.isArray(raw.outcomes) ||
      raw.outcomes.length !== diversity.distinctSeeds
    )
      invalidGeneration();
  } else if (
    raw.outcomes !== undefined ||
    raw.patternSharePerSeed !== undefined ||
    raw.seedShares !== undefined
  ) {
    invalidGeneration();
  }
  return { payout, probability, diversity, retentionCap, saturated };
}

function shortfall(value: unknown) {
  const { scope, lower, upper, required, actual } = generationRecord(value);
  if (scope !== "exact" && scope !== "remainder" && scope !== "whole-range")
    invalidGeneration();
  return {
    scope,
    lower: amount(lower),
    upper: amount(upper),
    required: variety(required),
    actual: variety(actual),
  };
}

function allocationRange(value: unknown) {
  const { lower, upper, rangeMinima } = generationRecord(
    generationRecord(value).target,
  );
  return {
    lower: amount(lower),
    upper: amount(upper),
    minimum: variety(rangeMinima).distinctSeeds,
  };
}

function groupBuckets(
  buckets: readonly Bucket[],
  ranges: readonly ReturnType<typeof allocationRange>[],
  exacts: ReadonlyMap<bigint, number>,
) {
  const grouped = new Map<
    bigint,
    { lower: bigint; upper: bigint; minimum: number; buckets: Bucket[] }
  >();
  for (const item of buckets) {
    const range = ranges.find(
      ({ lower, upper }) => lower <= item.payout && item.payout <= upper,
    );
    const bounds = range ?? {
      lower: item.payout,
      upper: item.payout,
      minimum: exacts.get(item.payout) ?? 0,
    };
    const current = grouped.get(bounds.lower);
    if (current) current.buckets.push(item);
    else grouped.set(bounds.lower, { ...bounds, buckets: [item] });
  }
  return Array.from(grouped.values(), ({ lower, upper, minimum, buckets }) => {
    const retained = buckets.reduce(
      (sum, bucket) => sum + bucket.diversity.distinctSeeds,
      0,
    );
    const covered = buckets.filter(
      ({ diversity }) => diversity.distinctSeeds > 0,
    ).length;
    const retentionCap =
      buckets.length > 0 &&
      buckets.every((item) => item.retentionCap !== undefined)
        ? buckets.reduce((sum, item) => sum + (item.retentionCap ?? 0), 0)
        : undefined;
    const saturatedCount = buckets.filter((item) => item.saturated).length;
    const saturated =
      retentionCap !== undefined &&
      buckets.length > 0 &&
      saturatedCount === buckets.length;
    return {
      id: lower.toString(),
      name: payoutRange(lower, upper),
      minimum,
      retained,
      covered,
      chance: buckets.reduce((sum, item) => sum + item.probability, 0),
      retentionCap,
      saturatedCount,
      saturated,
      buckets,
    };
  });
}

type Bucket = ReturnType<typeof bucket>;

export function payoutRange(lower: bigint, upper: bigint) {
  if (upper === 0n) return "No win";
  if (lower === 1n && upper === 999_999n) return "Below 1×";
  if ((upper + 1n) % 1_000_000n === 0n)
    return `${multiplier(lower)} to <${multiplier(upper + 1n)}`;
  return lower === upper
    ? multiplier(lower)
    : `${multiplier(lower)} to ${multiplier(upper)}`;
}

export type GenerationReport = ReturnType<typeof decodeGenerationReport>;

function decodeReport(
  value: unknown,
  { requireOutcomes }: { requireOutcomes: boolean },
) {
  const raw = generationRecord(value);
  const {
    version,
    driver,
    snapshotHash,
    settings,
    pool,
    allocation,
    sourceJob,
  } = raw;
  if (
    version !== 1 ||
    driver !== "lines-generation-v1" ||
    (sourceJob !== null &&
      (typeof sourceJob !== "string" || !jobIdPattern.test(sourceJob)))
  )
    invalidGeneration();
  const {
    searched,
    unclassifiedAttempts = 0,
    seedBudget,
    buckets,
    missingProbability,
    assignedRtp,
    shortfalls,
    runHash,
    saturated: poolSaturated,
    maximumReturn: maximumReturnWire,
  } = generationRecord(pool);
  const {
    maxRetained,
    seedBudget: settingsSeedBudget,
    retentionPolicy: rawPolicy,
  } = generationRecord(settings);
  if (
    rawPolicy !== undefined &&
    rawPolicy !== "per-bucket" &&
    rawPolicy !== "global-limit"
  )
    invalidGeneration();
  const retentionPolicy: RetentionPolicy =
    rawPolicy === "per-bucket" ? "per-bucket" : "global-limit";
  const perBucket = retentionPolicy === "per-bucket";
  if (
    !requireOutcomes &&
    perBucket &&
    (raw.weightPins !== undefined || raw.diversityFits !== undefined)
  )
    invalidGeneration();
  const seedCeiling = perBucket ? maxSeedBudget : legacyMaxSeedBudget;
  const retainedCeiling = perBucket ? maxRetainedSeeds : legacyMaxSeedBudget;
  if (
    !isCount(seedBudget, seedCeiling) ||
    seedBudget === 0 ||
    settingsSeedBudget !== seedBudget ||
    !isCount(searched, seedBudget) ||
    !isCount(unclassifiedAttempts, searched) ||
    !isCount(maxRetained, Math.min(retainedCeiling, seedBudget)) ||
    maxRetained === 0
  )
    invalidGeneration();
  if (perBucket) {
    if (poolSaturated !== undefined && typeof poolSaturated !== "boolean")
      invalidGeneration();
  } else if (poolSaturated !== undefined) {
    invalidGeneration();
  }
  const exacts = list(buckets, 1024).map((item) =>
    bucket(item, { perBucket, maxRetained, requireOutcomes }),
  );
  const saturated = poolSaturated === true;
  if (
    perBucket &&
    saturated !== (exacts.length > 0 && exacts.every((item) => item.saturated))
  )
    invalidGeneration();
  const frozen = generationRecord(allocation);
  const complete = searched - unclassifiedAttempts;
  const maximumReturn =
    maximumReturnWire === undefined
      ? undefined
      : readMaximumReturnStats(
          maximumReturnWire,
          complete,
          amount(generationRecord(frozen.identity).cap),
        );
  const minima = new Map(
    list(frozen.exacts, 1024).map((value) => {
      const key = generationRecord(value);
      return [amount(key.payout), variety(key.minima).distinctSeeds];
    }),
  );
  const retained = exacts.reduce(
    (sum, item) => sum + item.diversity.distinctSeeds,
    0,
  );
  if (
    retained > maxRetained ||
    retained > complete - (maximumReturn?.excluded ?? 0)
  )
    invalidGeneration();
  return {
    snapshotHash: hash(snapshotHash),
    runHash: hash(runHash),
    sourceJob,
    retentionPolicy,
    saturated,
    searched,
    unclassifiedAttempts,
    maximumReturn,
    seedBudget,
    maxRetained,
    retained,
    missingKeys: exacts.filter(({ diversity }) => diversity.distinctSeeds === 0)
      .length,
    missingProbability: ratio(missingProbability),
    assignedRtp: ratio(assignedRtp),
    shortfalls: list(shortfalls, 1536).map(shortfall),
    groups: groupBuckets(
      exacts,
      list(frozen.ranges, 256).map(allocationRange),
      minima,
    ),
  };
}

export function decodeGenerationReport(value: unknown) {
  return decodeReport(value, { requireOutcomes: true });
}

export function decodeGenerationProgress(value: unknown) {
  return decodeReport(value, { requireOutcomes: false });
}

export function generationRunHash(value: unknown, job: GenerationJob) {
  const { driver, snapshotHash, runHash, seedBudget } = generationRecord(value);
  if (
    driver !== "lines-generation-v1" ||
    snapshotHash !== job.snapshotHash ||
    seedBudget !== job.seedCount
  )
    invalidGeneration();
  return hash(runHash);
}

function verifyJobReport(
  report: GenerationReport,
  job: GenerationJob,
  runHash: string,
) {
  if (
    report.snapshotHash !== job.snapshotHash ||
    report.runHash !== runHash ||
    report.seedBudget !== job.seedCount ||
    report.searched < job.cursor ||
    (job.expiresAt && report.searched !== job.cursor)
  )
    invalidGeneration();
  return report;
}

export function jobReport(value: unknown, job: GenerationJob, runHash: string) {
  return verifyJobReport(decodeGenerationReport(value), job, runHash);
}

export function jobProgressReport(
  value: unknown,
  job: GenerationJob,
  runHash: string,
) {
  return verifyJobReport(decodeGenerationProgress(value), job, runHash);
}
