import { describe, expect, it } from "vitest";
import { createPlaybackHistory } from "./history";
import type { PlaybackRun } from "./history";

// Draws 1 and 2 are both retained. The 2× quota fills at 2, and draw 3
// discards a 2× payout. The 0× quota fills at 4, before two trailing discards.
const run = {
  startingSeed: 100,
  targetRtp: 200 / 3,
  payouts: Object.freeze([0, 2]),
  quotas: Object.freeze([2, 1]),
  bucketIndices: Object.freeze([0, 1, 1, 0, 1, 0]),
} satisfies PlaybackRun;

describe("playback history", () => {
  it("uses only the selected draw prefix for coincidence, divergence and pool completion", () => {
    const history = createPlaybackHistory(run);

    expect(history.snapshot(2)).toMatchObject({
      candidateRtp: 100,
      retainedRtp: 100,
      retained: 2,
      discarded: 0,
      buckets: [1, 1],
      outcome: "pending",
    });
    expect(history.snapshot(3)).toMatchObject({
      candidateRtp: 400 / 3,
      retainedRtp: 100,
      retained: 2,
      discarded: 1,
      buckets: [1, 1],
      outcome: "pending",
    });
    expect(history.snapshot(4)).toMatchObject({
      candidateRtp: 100,
      retainedRtp: 200 / 3,
      retained: 3,
      discarded: 1,
      buckets: [2, 1],
      outcome: "complete",
    });
    expect(history.snapshot(6)).toMatchObject({
      candidateRtp: 100,
      retainedRtp: 200 / 3,
      retained: 3,
      discarded: 3,
      buckets: [2, 1],
      outcome: "complete",
    });
    expect(history.snapshot(1)).toMatchObject({
      candidateRtp: 0,
      retainedRtp: 0,
      retained: 1,
      discarded: 0,
      buckets: [1, 0],
      outcome: "pending",
    });
  });

  it("reveals a shortage only when all available draws are shown", () => {
    const history = createPlaybackHistory({
      ...run,
      bucketIndices: [0, 1],
      quotas: [3, 2],
    });

    expect(history.snapshot(1)).toMatchObject({
      outcome: "pending",
      buckets: [1, 0],
    });
    expect(history.snapshot(2)).toMatchObject({
      outcome: "short",
      buckets: [1, 1],
      retained: 2,
    });
    expect(history.snapshot(0)).toMatchObject({
      outcome: "pending",
      candidateRtp: null,
      retainedRtp: null,
      buckets: [0, 0],
    });
  });

  it("tracks fill, divergence and budget in draw order and keeps the latest seed decisions", () => {
    const history = createPlaybackHistory(run);
    expect(history.events).toEqual([
      { draw: 2, kind: "bucket-fill", bucket: 1 },
      { draw: 3, kind: "divergence" },
      { draw: 4, kind: "bucket-fill", bucket: 0 },
      { draw: 4, kind: "pool-fill" },
      { draw: 6, kind: "budget" },
    ]);
    expect(history.latestSeeds(4)).toEqual([
      { draw: 1, seed: 100, bucket: 0, kept: true },
      { draw: 2, seed: 101, bucket: 1, kept: true },
      { draw: 3, seed: 102, bucket: 1, kept: false },
      { draw: 4, seed: 103, bucket: 0, kept: true },
    ]);
  });

  it("keeps an exact 500,000-draw cursor while bounding the displayed chart and latest seeds", () => {
    const indices = new Uint8Array(500_000);
    indices[499_998] = 1;
    const history = createPlaybackHistory({
      ...run,
      bucketIndices: indices,
      quotas: [1, 1],
    });

    expect(history.snapshot(499_998)).toMatchObject({
      retained: 1,
      discarded: 499_997,
      buckets: [1, 0],
      outcome: "pending",
    });
    expect(history.snapshot(499_999)).toMatchObject({
      retained: 2,
      discarded: 499_997,
      buckets: [1, 1],
      outcome: "complete",
    });
    expect(history.series(499_999).length).toBeLessThan(250);
    expect(history.series(499_999).at(-1)).toEqual({
      draw: 499_999,
      candidateRtp: 200 / 499_999,
      retainedRtp: 100,
    });
    const seeds = history.latestSeeds(500_000);
    expect(seeds).toHaveLength(48);
    expect(seeds[0]?.draw).toBe(499_953);
    expect(seeds.at(-1)).toEqual({
      draw: 500_000,
      seed: 500_099,
      bucket: 0,
      kept: false,
    });
    expect(indices[499_998]).toBe(1);
    expect(indices[499_999]).toBe(0);
  });

  it("keeps zero-quota draws out of the retained pool", () => {
    const history = createPlaybackHistory({
      ...run,
      bucketIndices: [0, 1],
      quotas: [0, 1],
    });

    expect(history.snapshot(1)).toMatchObject({
      candidateRtp: 0,
      retainedRtp: null,
      buckets: [0, 0],
      outcome: "pending",
    });
    expect(history.firstFill).toEqual({
      draw: 2,
      kind: "bucket-fill",
      bucket: 1,
    });
    expect(history.snapshot(2)).toMatchObject({
      retainedRtp: 200,
      outcome: "complete",
    });
  });
});
