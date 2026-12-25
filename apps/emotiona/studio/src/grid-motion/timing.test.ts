import { describe, expect, it } from "vitest";
import {
  cascadeChainFactor,
  cellDropDurationMs,
  computeCascadeTiming,
  effectStepWaitMs,
  initialDropDurationMs,
  initialDropWaitMs,
  scaledMotionMs,
} from "./index";

describe("cascadeChainFactor", () => {
  it("keeps the first two chains at full pace", () => {
    expect(cascadeChainFactor(0)).toBe(1);
    expect(cascadeChainFactor(1)).toBe(1);
    expect(cascadeChainFactor(2)).toBe(1);
  });

  it("tightens by 0.84 per chain from chain 3", () => {
    expect(cascadeChainFactor(3)).toBeCloseTo(0.84, 10);
    expect(cascadeChainFactor(4)).toBeCloseTo(0.7056, 10);
    expect(cascadeChainFactor(5)).toBeCloseTo(0.592704, 10);
  });

  it("floors at 0.56 for long chains", () => {
    // 0.84^4 = 0.4979 < 0.56.
    expect(cascadeChainFactor(6)).toBe(0.56);
    expect(cascadeChainFactor(12)).toBe(0.56);
  });
});

describe("scaledMotionMs", () => {
  it("scales by chain factor and divides by any positive speed", () => {
    expect(scaledMotionMs(320, 1, 1)).toBe(320);
    expect(scaledMotionMs(320, 1, 0.5)).toBe(640);
    expect(scaledMotionMs(320, 1, 2)).toBe(160);
    expect(scaledMotionMs(320, 1, 4)).toBe(80);
    // 320 * 0.84 / 2 = 134.4
    expect(scaledMotionMs(320, 3, 2)).toBe(134);
  });

  it("is zero for instant speeds", () => {
    for (const speed of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(scaledMotionMs(320, 1, speed)).toBe(0);
    }
  });

  it("clamps to maxDurationMs when provided", () => {
    expect(scaledMotionMs(320, 1, 1, 100)).toBe(100);
    expect(scaledMotionMs(320, 1, 4, 100)).toBe(80);
  });
});

describe("computeCascadeTiming", () => {
  it("matches cascade-motion@1 at 1x on a standard 5-reel grid", () => {
    expect(computeCascadeTiming(1, 5, false, 1)).toEqual({
      chainIndex: 1,
      factor: 1,
      highlightMs: 320,
      clearMs: 185,
      dropBaseMs: 230,
      dropWaitMs: 420, // 330 + 5 * 18
      staggerMs: 32,
    });
  });

  it("uses the dense stagger", () => {
    expect(computeCascadeTiming(1, 6, true, 1).staggerMs).toBe(22);
    expect(computeCascadeTiming(1, 6, true, 1).dropWaitMs).toBe(438);
  });

  it("accelerates chain 3 and halves at 2x", () => {
    expect(computeCascadeTiming(3, 5, false, 2)).toEqual({
      chainIndex: 3,
      factor: 0.84,
      highlightMs: 134, // 320 * 0.84 / 2 = 134.4
      clearMs: 78, // 185 * 0.84 / 2 = 77.7
      dropBaseMs: 97, // 230 * 0.84 / 2 = 96.6
      dropWaitMs: 176, // 420 * 0.84 / 2 = 176.4
      staggerMs: 13, // 32 * 0.84 / 2 = 13.44
    });
  });

  it("zeroes every duration when instant", () => {
    const timing = computeCascadeTiming(4, 8, true, 0);
    expect([
      timing.highlightMs,
      timing.clearMs,
      timing.dropBaseMs,
      timing.dropWaitMs,
      timing.staggerMs,
    ]).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("cell and stage durations", () => {
  it("scales the drop duration with distance, capped at five rows", () => {
    expect(cellDropDurationMs(0, 1, 1)).toBe(254); // treated as one row
    expect(cellDropDurationMs(1, 1, 1)).toBe(254);
    expect(cellDropDurationMs(3, 1, 1)).toBe(302);
    expect(cellDropDurationMs(5, 1, 1)).toBe(350);
    expect(cellDropDurationMs(8, 1, 1)).toBe(350);
    expect(cellDropDurationMs(3, 1, 2)).toBe(151);
    expect(cellDropDurationMs(3, 1, 1, 200)).toBe(200);
    expect(cellDropDurationMs(3, 1, 0)).toBe(0);
  });

  it("times the initial full-column drop", () => {
    expect(initialDropDurationMs(3, 1)).toBe(294); // 240 + 3 * 18
    expect(initialDropDurationMs(3, 2)).toBe(147);
    expect(initialDropDurationMs(8, 1, 300)).toBe(300);
    expect(initialDropDurationMs(3, 0)).toBe(0);
  });

  it("waits at least 290 + reels * 24 and until the last column lands", () => {
    // 5x3: max(410, 4 * 32 + 294 = 422)
    expect(initialDropWaitMs(5, 3, false, 1)).toBe(422);
    // 3x1: max(362, 2 * 32 + 258 = 322)
    expect(initialDropWaitMs(3, 1, false, 1)).toBe(362);
    // 8x8 dense: max(482, 7 * 22 + 384 = 538)
    expect(initialDropWaitMs(8, 8, true, 1)).toBe(538);
    expect(initialDropWaitMs(5, 3, false, 2)).toBe(211);
    expect(initialDropWaitMs(5, 3, false, 0)).toBe(0);
  });

  it("waits 520ms per grid effect step at 1x", () => {
    expect(effectStepWaitMs(1)).toBe(520);
    expect(effectStepWaitMs(2)).toBe(260);
    expect(effectStepWaitMs(1, 400)).toBe(400);
    expect(effectStepWaitMs(0)).toBe(0);
  });
});
