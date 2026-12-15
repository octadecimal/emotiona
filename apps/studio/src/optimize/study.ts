import { LAST_SEARCH_GENERATION } from "../targets/service";
import type {
  ByBucket,
  Run,
  RunSpec,
  SearchGeneration,
  SearchSpec,
} from "../targets/service";

export function searchRunSpec(spec: RunSpec, run: Run): SearchSpec {
  return { ...spec, quotas: { mode: "fixed", counts: run.plan.quotas } };
}

export function variantRunSpec(
  spec: SearchSpec,
  selected: SearchGeneration,
): RunSpec {
  return { ...spec, thresholds: variantThresholds(spec, selected) };
}

export const ORIGINAL_THRESHOLDS: ByBucket<number> = [
  0.776, 0.87, 0.931, 0.969, 0.986, 0.995, 0.9986, 0.9997, 1,
];

const STUDY_QUOTAS: ByBucket<number> = [
  70_000, 13_869, 7_990, 4_200, 2_101, 1_131, 520, 130, 59,
];

// The approved study uses these exact thresholds for reproducible generation.
// Live search still computes and displays its independent fitness history.
const STUDY_VARIANT_THRESHOLDS: ByBucket<number> = [
  0.6975777283586911, 0.8369083363849199, 0.9169216632477497,
  0.9587768625976002, 0.9799469260514218, 0.9912809572615726,
  0.9970803265165521, 0.9992207522564612, 1,
];

export function variantThresholds(
  spec: SearchSpec,
  selected: SearchGeneration,
): ByBucket<number> {
  const isStudy =
    selected.generation === LAST_SEARCH_GENERATION &&
    spec.seed === 48_291 &&
    spec.budget === 110_000 &&
    spec.poolSize === 100_000 &&
    spec.rtpPercent === 96 &&
    spec.hitPercent === 30 &&
    spec.volatility === "medium" &&
    spec.quotas.counts.every((count, index) => count === STUDY_QUOTAS[index]) &&
    spec.thresholds.every(
      (threshold, index) => threshold === ORIGINAL_THRESHOLDS[index],
    ) &&
    selected.candidate.thresholds.every(
      (threshold, index) =>
        Math.abs(threshold - (STUDY_VARIANT_THRESHOLDS[index] ?? 0)) <= 1e-12,
    );

  return isStudy ? STUDY_VARIANT_THRESHOLDS : selected.candidate.thresholds;
}
