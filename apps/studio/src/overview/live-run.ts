import { PAYOUTS } from "../targets/service";
import type { Metrics, Run, RunSpec } from "../targets/service";
import { bucketLabels } from "../targets/targets-sheet";
import { count } from "./format";
import type { OverviewHistory, OverviewMetrics, OverviewRun } from "./types";

function overviewMetrics(metrics: Metrics): OverviewMetrics {
  return {
    count: metrics.count,
    rtpPercent: metrics.rtpPercent,
    hitPercent: metrics.hitPercent,
    volatility: metrics.sigma,
  };
}

export function liveOverview(
  id: string,
  spec: RunSpec,
  result: Run,
): { run: OverviewRun; history: OverviewHistory } {
  return {
    run: {
      id,
      label: `${count(spec.budget)} draws`,
      seed: spec.seed,
      quotaMode:
        spec.quotas.mode === "fixed" ? "Explicit quotas" : "Fitted quotas",
      budget: spec.budget,
      poolSize: spec.poolSize,
      estimatedDraws: BigInt(result.plan.estimatedDraws),
      lastFillAt: result.lastFillAt,
      candidates: overviewMetrics(result.candidates),
      retained: overviewMetrics(result.retained),
      buckets: PAYOUTS.map((payout, index) => ({
        id: String(index),
        label: bucketLabels[index]!,
        payout,
        quota: result.plan.quotas[index]!,
        candidateCount: result.candidates.counts[index]!,
        retainedCount: result.retained.counts[index]!,
      })),
      targets: {
        rtpPercent: spec.rtpPercent,
        hitPercent: spec.hitPercent,
        volatility: result.plan.targetSigma,
        volatilityProfile: `${spec.volatility.charAt(0).toUpperCase()}${spec.volatility.slice(1)}`,
      },
      checks: result.checks,
    },
    history: {
      candidatePayouts: result.drawBuckets.map((bucket) => PAYOUTS[bucket]),
      shuffledRetainedPayouts: result.shuffledSeeds.map(
        (seed) => PAYOUTS[result.drawBuckets[seed - spec.seed]!],
      ),
    },
  };
}
