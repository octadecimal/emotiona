import { describe, expect, it } from "vitest";
import { fraction } from "../round-contract/allocation-fraction";
import { priorityLossBar, weightedFitLoss } from "./fit-ranking";
import type { FitLosses, FitWeights } from "./fit-ranking";

describe("priorityLossBar", () => {
  it("stays strictly monotonic with weightedFitLoss even when per-goal losses diverge", () => {
    const weights: FitWeights = { rtp: 50, hit: 50, edits: 0, diversity: 0 };
    const candidateA: FitLosses = {
      rtp: fraction(9n, 10n),
      hit: fraction(9n, 10n),
      edits: fraction(0n),
      diversity: fraction(0n),
    };
    const candidateB: FitLosses = {
      rtp: fraction(0n),
      hit: fraction(2n),
      edits: fraction(0n),
      diversity: fraction(0n),
    };

    const lossA = weightedFitLoss(candidateA, weights);
    const lossB = weightedFitLoss(candidateB, weights);
    expect(lossA).not.toBeNull();
    expect(lossB).not.toBeNull();
    if (!lossA || !lossB) return;

    const barA = priorityLossBar(lossA, candidateA, weights);
    const barB = priorityLossBar(lossB, candidateB, weights);

    // Candidate A has lower weighted loss (0.9 vs 1.0), so its bar must be longer.
    expect(barA.totalPercent).toBeGreaterThan(barB.totalPercent);
    const sumA = barA.segments.reduce((sum, seg) => sum + seg.percent, 0);
    const sumB = barB.segments.reduce((sum, seg) => sum + seg.percent, 0);
    expect(sumA).toBeCloseTo(barA.totalPercent, 6);
    expect(sumB).toBeCloseTo(barB.totalPercent, 6);
  });

  it("fills 100% at zero weighted loss and omits zero-weight or null goals", () => {
    const weights: FitWeights = { rtp: 60, hit: 40, edits: 0, diversity: 0 };
    const zeroLosses: FitLosses = {
      rtp: null,
      hit: fraction(0n),
      edits: fraction(1n),
      diversity: fraction(1n),
    };
    const loss = weightedFitLoss(zeroLosses, weights);
    expect(loss).not.toBeNull();
    if (!loss) return;

    const bar = priorityLossBar(loss, zeroLosses, weights);
    expect(bar.totalPercent).toBe(100);
    expect(bar.segments).toEqual([
      { key: "rtp", percent: 0 },
      { key: "hit", percent: 100 },
      { key: "edits", percent: 0 },
      { key: "diversity", percent: 0 },
    ]);
  });
});
