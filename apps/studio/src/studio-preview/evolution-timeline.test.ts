import { describe, expect, it, vi } from "vitest";
import {
  buildEvolutionTimeline,
  EVOLUTION_SPEEDS,
  formatSpeedLabel,
  interpolateSwarmPoints,
  playBreakthroughChime,
  playHoldoutVerifiedChime,
  stepDurationMs,
} from "./evolution-timeline";
import * as chime from "../playback/success-chime";
import type { GeneticGenerationSnapshot } from "./fit-service";

function makeGen(
  generation: number,
  bestLossPpm: number,
  isBreakthrough: boolean,
  awardAmount: string,
): GeneticGenerationSnapshot {
  const hash = generation.toString(16).padStart(64, "a");
  return {
    generation,
    bestSnapshotHash: hash,
    bestLoss: { numerator: String(bestLossPpm), denominator: "1000000" },
    bestLossPpm,
    medianLossPpm: bestLossPpm + 80_000,
    p25LossPpm: bestLossPpm + 40_000,
    p75LossPpm: bestLossPpm + 140_000,
    worstLossPpm: bestLossPpm + 240_000,
    bestMetrics: {
      rounds: 512,
      hits: 170 + generation,
      totalUnits: String((480 + generation * 2) * 1_000_000),
      distinctPayouts: 16,
    },
    bestEdits: {
      awards: [{ symbolId: "cherry", count: 3, amount: awardAmount }],
      counts: [],
      baseWeights: [],
      featureWeights: [],
      stripArrangements: [],
    },
    isBreakthrough,
    population: [
      {
        snapshotHash: hash,
        rtpPpm: 940_000 + generation * 3_000,
        hitPpm: 330_000 + generation * 2_000,
        lossPpm: bestLossPpm,
        editCount: 1,
        distinctPayouts: 16,
        origin: generation === 0 ? "baseline" : "crossover",
        parentRtpPpm: 935_000,
        parentHitPpm: 325_000,
      },
    ],
    rejectedCount: generation === 0 ? 0 : 2,
    rejections: generation === 0 ? [] : [{ reason: "award-order", count: 2 }],
    uniqueEvaluated: 1 + generation * 12,
    totalEvaluated: 1 + generation * 16,
  };
}

describe("evolution-timeline", () => {
  it("builds frames, breakthrough diamonds, operator counts, and gene mutation flashes", () => {
    const timeline = buildEvolutionTimeline(
      [
        makeGen(0, 400_000, false, "500000"),
        makeGen(1, 320_000, true, "600000"),
        makeGen(2, 318_000, false, "600000"),
        makeGen(3, 210_000, true, "700000"),
      ],
      { targetRtpPct: 96, targetHitPct: 35, totalGenerations: 24 },
    );

    expect(timeline.frames).toHaveLength(4);
    expect(timeline.breakthroughGenerations).toEqual([1, 3]);
    expect(timeline.frames[1]?.breakthroughIndex).toBe(0);
    expect(timeline.frames[3]?.breakthroughIndex).toBe(1);
    expect(timeline.frames[1]?.flashedGenes.get("aw:cherry:3")).toBe("c");
    expect(timeline.frames[2]?.flashedGenes.size).toBe(0);
    expect(timeline.frames[1]?.operatorCounts.crossover).toBe(1);
  });

  it("interpolates swarm coordinates smoothly and snaps immediately under reduced motion", () => {
    const timeline = buildEvolutionTimeline(
      [makeGen(1, 300_000, true, "600000")],
      { targetRtpPct: 96, targetHitPct: 35 },
    );
    const frame = timeline.frames[0];
    expect(frame).toBeDefined();
    if (!frame) return;

    const mid = interpolateSwarmPoints(frame, 0.5, false)[0];
    expect(mid?.rtpPct).toBeGreaterThan(93.5);
    expect(mid?.rtpPct).toBeLessThan(94.3);

    const reduced = interpolateSwarmPoints(frame, 0.1, true)[0];
    expect(reduced?.rtpPct).toBeCloseTo(94.3, 4);
  });

  it("respects opt-in chime flag and plays ascending breakthrough / holdout fifth chimes", () => {
    const spy = vi
      .spyOn(chime, "playBucketChime")
      .mockImplementation(() => undefined);
    try {
      playBreakthroughChime(2, false);
      playHoldoutVerifiedChime(false);
      expect(spy).not.toHaveBeenCalled();

      playBreakthroughChime(0, true);
      expect(spy).toHaveBeenCalledWith(523.25, 0, {
        gain: 0.06,
        duration: 0.42,
      });

      spy.mockClear();
      playHoldoutVerifiedChime(true);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy.mock.calls[0]?.[0]).toBe(523.25);
      expect(spy.mock.calls[1]?.[0]).toBe(783.99);
    } finally {
      spy.mockRestore();
    }
  });

  it("formats speed labels and computes instant duration for Max", () => {
    expect(EVOLUTION_SPEEDS.map(formatSpeedLabel)).toEqual([
      "0.5×",
      "1×",
      "2×",
      "4×",
      "Max",
    ]);
    expect(stepDurationMs(Number.POSITIVE_INFINITY)).toBe(0);
    expect(stepDurationMs(1)).toBe(420);
    expect(stepDurationMs(4)).toBe(105);
  });
});
