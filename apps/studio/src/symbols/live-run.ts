import { count } from "../overview/format";
import type {
  OverviewBucket,
  OverviewHistory,
  OverviewMetrics,
  OverviewRun,
} from "../overview/types";
import type { PlaybackRun, PlaybackShortage } from "../playback";
import { bucketLabels } from "../targets/payout-labels";
import type { SubmittedSymbolRun } from "./client";
import { parseFraction } from "./exact";
import { inspectSymbolModel, rawAwardForKey } from "./model";
import type { SymbolMetrics } from "./types";

function ratio(value: string): number;
function ratio(value: string | null): number | null;
function ratio(value: string | null) {
  if (value === null) return null;
  const { numerator, denominator } = parseFraction(value);
  return Number(numerator) / Number(denominator);
}

function metrics(summary: SymbolMetrics): OverviewMetrics {
  const { count, rtpPercent, hitPercent, variance } = summary;
  return {
    count,
    rtpPercent: ratio(rtpPercent),
    hitPercent: ratio(hitPercent),
    volatility: variance === null ? null : Math.sqrt(ratio(variance)),
  };
}

function quotasFor(run: SubmittedSymbolRun["run"]) {
  const counts = new Map(run.plan.quotas.map(({ key, count }) => [key, count]));
  return run.keys.map((key) => counts.get(key) ?? 0);
}

function payoutGroups(units: readonly number[], stakeUnits: number) {
  const edges = [1, 2, 5, 10, 20, 50, 100].map((edge) => edge * stakeUnits);
  const buckets = bucketLabels.map((): number[] => []);
  for (const [index, amount] of units.entries()) {
    const edge = edges.findIndex((upper) => amount < upper);
    const group = amount === 0 ? 0 : edge < 0 ? edges.length + 1 : edge + 1;
    buckets[group]!.push(index);
  }
  return buckets.flatMap((indices, index) =>
    indices.length ? [{ label: bucketLabels[index]!, buckets: indices }] : [],
  );
}

type SymbolPlayback = PlaybackRun & {
  exactPayouts: NonNullable<PlaybackRun["exactPayouts"]>;
};

export function symbolPlayback({
  spec,
  run,
  drawKeyIndices,
}: SubmittedSymbolRun): SymbolPlayback {
  const facts = inspectSymbolModel(spec.model);
  const stakeUnits = 100 * facts.stakes;
  // Validation bounds a single grid to at most 64 awards of 100,000,000
  // hundredths. Even 500,000 such draws sum to an exact JS integer.
  const units = run.keys.map((key) =>
    Number(rawAwardForKey(key, facts, "/keys")),
  );
  const labels = run.keys.map((key) => key.replace(/\/1$/u, "") + "×");
  const quotas = quotasFor(run);
  const forecastKeys = new Set(run.plan.forecast.entries.map(({ key }) => key));
  const unseen = run.keys.map((key) => !forecastKeys.has(key));
  const detailOrder = run.keys
    .map((_, index) => index)
    .sort((a, b) => Number(quotas[b]! > 0) - Number(quotas[a]! > 0));
  return {
    bucketIndices: drawKeyIndices,
    bucketLabels: labels,
    payouts: units.map((award) => award / stakeUnits),
    quotas,
    targetRtp: spec.rtpMicros / 1_000_000,
    startingSeed: spec.seed,
    exactPayouts: {
      units,
      stakeUnits,
      labels,
      fillAt: run.keyFillAt,
      unseen,
      detailOrder,
      groups: payoutGroups(units, stakeUnits),
    },
  };
}

export function symbolShortage(
  result: SubmittedSymbolRun,
): PlaybackShortage | undefined {
  const missing = result.spec.poolSize - result.run.retained.count;
  if (missing === 0) return undefined;
  return {
    missing,
    deficits: quotasFor(result.run).flatMap((quota, bucket) => {
      const remaining = quota - result.run.retained.counts[bucket]!;
      return remaining > 0 ? [{ bucket, missing: remaining }] : [];
    }),
  };
}

export function symbolOverview(
  id: string,
  { spec, run, drawKeyIndices, shuffledSeedIds }: SubmittedSymbolRun,
  playback: SymbolPlayback,
  editedSeeds?: readonly number[],
): { run: OverviewRun; history: OverviewHistory } {
  const { units, stakeUnits, labels, groups, unseen, detailOrder } =
    playback.exactPayouts;
  const exactReturns = run.keys.map((key, index): OverviewBucket => ({
    id: key,
    label: labels[index]!,
    payout: playback.payouts[index]!,
    quota: playback.quotas[index]!,
    candidateCount: run.candidates.counts[index]!,
    retainedCount: run.retained.counts[index]!,
    unseen: unseen[index]!,
  }));
  const buckets = groups.map(({ label, buckets }): OverviewBucket => {
    let quota = 0;
    let candidateCount = 0;
    let retainedCount = 0;
    let retainedUnits = 0;
    for (const bucket of buckets) {
      const row = exactReturns[bucket]!;
      quota += row.quota;
      candidateCount += row.candidateCount;
      retainedCount += row.retainedCount;
      retainedUnits += units[bucket]! * row.retainedCount;
    }
    return {
      id: run.keys[
        buckets.find((key) => run.candidates.counts[key]! > 0) ?? buckets[0]!
      ]!,
      label,
      payout: exactReturns[buckets[0]!]!.payout,
      quota,
      candidateCount,
      retainedCount,
      retainedPayout: retainedUnits / stakeUnits,
    };
  });
  return {
    run: {
      id,
      label: `${count(spec.budget)} draws`,
      seed: spec.seed,
      quotaMode:
        spec.quotas.mode === "explicit" ? "Explicit quotas" : "Fitted quotas",
      budget: spec.budget,
      poolSize: spec.poolSize,
      estimatedDraws: BigInt(run.plan.estimatedDraws),
      lastFillAt: run.lastFillAt,
      candidates: metrics(run.candidates),
      retained: metrics(run.retained),
      buckets,
      exactReturns: detailOrder.map((index) => exactReturns[index]!),
      targets: {
        rtpPercent: playback.targetRtp,
        hitPercent: spec.hitMicros / 1_000_000,
        volatility: Math.sqrt(ratio(run.plan.targetVariance)),
        volatilityProfile:
          spec.volatility.charAt(0).toUpperCase() + spec.volatility.slice(1),
      },
      checks: run.checks,
    },
    history: {
      stakeUnits,
      candidatePayouts: Array.from(drawKeyIndices, (index) => units[index]!),
      shuffledRetainedPayouts: Array.from(
        editedSeeds ?? shuffledSeedIds,
        (seed) => units[drawKeyIndices[seed - spec.seed]!]!,
      ),
    },
  };
}
