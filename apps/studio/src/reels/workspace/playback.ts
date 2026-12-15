import { playbackRun } from "../../games/run-catalog";
import type { PlaybackRun } from "../../playback";
import { parseFraction } from "../../symbols/exact";
import { symbolPlayback } from "../../symbols/live-run";
import { bucketLabels } from "../../targets/payout-labels";
import { stakeCount } from "../draft/score-reels";
import type { HistoryRun } from "./comparison";

export function historyPlayback(entry: HistoryRun): PlaybackRun {
  if (entry.apiVersion === 1) return playbackRun(entry.spec, entry.run);
  if (entry.apiVersion === 2) return symbolPlayback(entry.submitted);

  const { spec, run, drawKeyIndices } = entry.submitted;
  const stakeUnits = stakeCount(spec.model) * 100;
  const units = run.keys.map((key) => {
    const { numerator, denominator } = parseFraction(key);
    return Number((numerator * BigInt(stakeUnits)) / denominator);
  });
  const payouts = units.map((amount) => amount / stakeUnits);
  const quotasByKey = new Map(
    run.plan.quotas.map(({ key, count }) => [key, count]),
  );
  const quotas = run.keys.map((key) => quotasByKey.get(key) ?? 0);
  const labels = run.keys.map((key) => key.replace(/\/1$/u, "") + "×");
  const groups = bucketLabels.map((label) => ({
    label,
    buckets: [] as number[],
  }));
  const upperBounds = [1, 2, 5, 10, 20, 50, 100].map(
    (edge) => edge * stakeUnits,
  );
  for (const [index, amount] of units.entries()) {
    const upper = upperBounds.findIndex((bound) => amount < bound);
    const bucket =
      amount === 0 ? 0 : upper < 0 ? upperBounds.length + 1 : upper + 1;
    groups[bucket]!.buckets.push(index);
  }
  return {
    bucketIndices: drawKeyIndices,
    bucketLabels: labels,
    payouts,
    quotas,
    targetRtp: spec.rtpMicros / 1_000_000,
    startingSeed: spec.seed,
    exactPayouts: {
      units,
      stakeUnits,
      labels,
      fillAt: run.keyFillAt,
      unseen: run.keys.map((key) => !quotasByKey.has(key)),
      detailOrder: run.keys
        .map((_, index) => index)
        .sort((a, b) => Number(quotas[b]! > 0) - Number(quotas[a]! > 0)),
      groups: groups.filter(({ buckets }) => buckets.length > 0),
    },
  };
}
