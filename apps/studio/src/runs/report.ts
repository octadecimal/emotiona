import { multiplier } from "../model/live-mix-display";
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
  readGenerationKeptSeeds,
} from "./client";
import type { GenerationJob, RetentionPolicy } from "./client";

export type SeedDecisionReason =
  "kept" | "saturated" | "unweighted" | "unclassified";

export type SeedDecision = {
  ordinal: number;
  payout: bigint | null;
  kept: boolean;
  reason: SeedDecisionReason;
};

export type RetainedMatch = {
  ordinal: number;
  seedTag: string;
};

/** Where a kept payout was credited. The parts sum to the payout. */
export type AwardSplit = { base: bigint; feature: bigint };

export type KeptSeed = RetainedMatch & {
  payout: bigint;
  /** Absent until it is read, and for a server that does not report it. */
  split?: AwardSplit;
};

const maxLatestKept = 8;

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

function seedDecision(value: unknown, searched: number): SeedDecision {
  const { ordinal, payout, kept, reason } = generationRecord(value);
  if (
    !isCount(ordinal, Math.max(0, searched - 1)) ||
    typeof kept !== "boolean" ||
    (reason !== "kept" &&
      reason !== "saturated" &&
      reason !== "unweighted" &&
      reason !== "unclassified")
  )
    invalidGeneration();
  return {
    ordinal,
    payout: payout === undefined ? null : amount(payout),
    kept,
    reason,
  };
}

function retainedMatch(
  entry: unknown,
  seedBudget: number,
): RetainedMatch | null {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry))
    return null;
  const { ordinal, seed } = entry as Record<string, unknown>;
  if (!isCount(ordinal, Math.max(0, seedBudget - 1))) return null;
  let seedTag = ordinal.toString();
  if (
    Array.isArray(seed) &&
    seed.length >= 4 &&
    seed.slice(0, 4).every((byte) => isCount(byte, 255))
  ) {
    seedTag = (seed.slice(0, 4) as number[])
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }
  return { ordinal, seedTag };
}

function awardSplit(value: unknown, payout: bigint): AwardSplit {
  const raw = generationRecord(value);
  const split = { base: amount(raw.base), feature: amount(raw.feature) };
  if (split.base + split.feature !== payout) invalidGeneration();
  return split;
}

/** The newest kept seeds of one payout, newest first. */
function latestKeptSeeds(
  value: unknown,
  payout: bigint,
  distinctSeeds: number,
  searched: number,
): KeptSeed[] {
  let before = searched;
  const seeds = list(value, maxLatestKept).map((entry): KeptSeed => {
    const raw = generationRecord(entry);
    const { ordinal, seedTag } = raw;
    if (
      !isCount(ordinal, before - 1) ||
      typeof seedTag !== "string" ||
      !/^[0-9a-f]{8}$/u.test(seedTag) ||
      amount(raw.payout) !== payout
    )
      invalidGeneration();
    before = ordinal;
    return {
      ordinal,
      seedTag,
      payout,
      ...(raw.split === undefined
        ? {}
        : { split: awardSplit(raw.split, payout) }),
    };
  });
  if (seeds.length !== Math.min(maxLatestKept, distinctSeeds))
    invalidGeneration();
  return seeds;
}

function bucket(
  value: unknown,
  {
    perBucket,
    maxRetained,
    requireOutcomes,
    seedBudget,
    searched,
  }: {
    perBucket: boolean;
    maxRetained: number;
    requireOutcomes: boolean;
    seedBudget: number;
    searched: number;
  },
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
  let outcomes: RetainedMatch[] | undefined;
  if (requireOutcomes || !perBucket) {
    if (
      (requireOutcomes && raw.latestKept !== undefined) ||
      !Array.isArray(raw.outcomes) ||
      raw.outcomes.length !== diversity.distinctSeeds
    )
      invalidGeneration();
    const parsed: RetainedMatch[] = [];
    let valid = true;
    for (const item of raw.outcomes) {
      const match = retainedMatch(item, seedBudget);
      if (!match) {
        valid = false;
        break;
      }
      parsed.push(match);
    }
    if (valid) outcomes = parsed;
  } else if (
    raw.outcomes !== undefined ||
    raw.patternSharePerSeed !== undefined ||
    raw.seedShares !== undefined
  ) {
    invalidGeneration();
  }
  // A result lists every kept seed but no splits, so read its newest seeds here
  // and add the splits with `withKeptSplits`.
  const latestKept =
    raw.latestKept === undefined
      ? outcomes
          ?.slice(-maxLatestKept)
          .reverse()
          .map((match): KeptSeed => ({ ...match, payout }))
      : latestKeptSeeds(
          raw.latestKept,
          payout,
          diversity.distinctSeeds,
          searched,
        );
  return {
    payout,
    probability,
    diversity,
    retentionCap,
    saturated,
    ...(outcomes ? { outcomes } : {}),
    ...(latestKept?.length ? { latestKept } : {}),
  };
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

function allocationRange(value: unknown, index: number) {
  const { target, allocatedKeys } = generationRecord(value);
  const { lower, upper, rangeMinima } = generationRecord(target);
  return {
    rangeSlot: index + 1,
    lower: amount(lower),
    upper: amount(upper),
    minimum: variety(rangeMinima).distinctSeeds,
    ...(allocatedKeys === undefined
      ? {}
      : { remainderPayouts: list(allocatedKeys, 1024).map(amount) }),
  };
}

function groupBuckets(
  buckets: readonly Bucket[],
  ranges: readonly ReturnType<typeof allocationRange>[],
  exacts: ReadonlyMap<bigint, number>,
) {
  const grouped = new Map<
    bigint,
    ReturnType<typeof allocationRange> & { buckets: Bucket[] }
  >();
  // Empty ranges still own their ledger slots. Standalone exacts follow the ranges.
  let standaloneSlot = ranges.length;
  for (const item of buckets) {
    const range = ranges.find(
      ({ lower, upper }) => lower <= item.payout && item.payout <= upper,
    );
    const bounds = range ?? {
      rangeSlot: item.payout === 0n ? 0 : ++standaloneSlot,
      lower: item.payout,
      upper: item.payout,
      minimum: exacts.get(item.payout) ?? 0,
    };
    const current = grouped.get(bounds.lower);
    if (current) current.buckets.push(item);
    else grouped.set(bounds.lower, { ...bounds, buckets: [item] });
  }
  return Array.from(grouped.values(), (group) => {
    const { rangeSlot, lower, upper, minimum, buckets } = group;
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
    const retainedOutcomes =
      buckets.length > 0 && buckets.every((item) => item.outcomes !== undefined)
        ? buckets
            .flatMap((item) => item.outcomes ?? [])
            .sort((left, right) => left.ordinal - right.ordinal)
        : undefined;
    return {
      id: lower.toString(),
      rangeSlot,
      name: payoutRange(lower, upper),
      minimum,
      retained,
      covered,
      chance: buckets.reduce((sum, item) => sum + item.probability, 0),
      retentionCap,
      saturatedCount,
      saturated,
      buckets,
      ...(group.remainderPayouts === undefined
        ? {}
        : { remainderPayouts: group.remainderPayouts }),
      ...(retainedOutcomes ? { retainedOutcomes } : {}),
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
    recentSeeds: recentSeedsWire,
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
    bucket(item, {
      perBucket,
      maxRetained,
      requireOutcomes,
      seedBudget,
      searched,
    }),
  );
  const recentSeeds =
    recentSeedsWire === undefined
      ? undefined
      : list(recentSeedsWire, 48).map((entry) => seedDecision(entry, searched));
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
    ...(recentSeeds ? { recentSeeds } : {}),
  };
}

export function decodeGenerationReport(value: unknown) {
  return decodeReport(value, { requireOutcomes: true });
}

export function decodeGenerationProgress(value: unknown) {
  return decodeReport(value, { requireOutcomes: false });
}

export function lacksKeptSplits(report: GenerationReport) {
  return report.groups.some(({ buckets }) =>
    buckets.some(({ latestKept }) => latestKept?.some(({ split }) => !split)),
  );
}

/**
 * Add a kept-seeds document, which must list exactly the report's own seeds. The
 * server lists only payouts that have kept seeds, each once.
 */
export function withKeptSplits(
  report: GenerationReport,
  value: unknown,
  resultDigest: string,
): GenerationReport {
  const raw = generationRecord(value);
  if (raw.version !== 1 || raw.resultDigest !== resultDigest)
    invalidGeneration();
  const listed = new Map<bigint, unknown>();
  for (const value of list(raw.buckets, 1024)) {
    const bucket = generationRecord(value);
    const payout = amount(bucket.payout);
    if (listed.has(payout)) invalidGeneration();
    listed.set(payout, bucket.latestKept);
  }
  const groups = report.groups.map((group) => ({
    ...group,
    buckets: group.buckets.map((item) => {
      if (!item.latestKept) return item;
      const latestKept = latestKeptSeeds(
        listed.get(item.payout),
        item.payout,
        item.diversity.distinctSeeds,
        report.searched,
      );
      listed.delete(item.payout);
      if (
        latestKept.some(({ ordinal, seedTag, split }, index) => {
          const own = item.latestKept?.[index];
          return !split || ordinal !== own?.ordinal || seedTag !== own.seedTag;
        })
      )
        invalidGeneration();
      return { ...item, latestKept };
    }),
  }));
  if (listed.size > 0) invalidGeneration();
  return { ...report, groups };
}

export async function readKeptSplits(
  report: GenerationReport,
  run: { id: string; resultDigest: string },
  signal: AbortSignal,
) {
  const { data } = await readGenerationKeptSeeds(run.id, signal);
  return withKeptSplits(report, data, run.resultDigest);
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
