import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GenerationJob } from "../runs/client";
import { buildSeedTimeline, hasOutcomeTimeline } from "./discovery-timeline";
import { useLiveGeneration } from "./live-run";
import type { LiveGeneration } from "../runs/live-state";

const clientMocks = vi.hoisted(() => ({
  requireGenerationOwner: vi.fn(),
  readGenerationJob: vi.fn(),
  readGenerationInput: vi.fn(),
  readGenerationProgress: vi.fn(),
  readGenerationResult: vi.fn(),
  readGenerationKeptSeeds: vi.fn(),
  changeGenerationJob: vi.fn(),
}));

vi.mock("../runs/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../runs/client")>();
  return {
    ...actual,
    requireGenerationOwner: clientMocks.requireGenerationOwner,
    readGenerationJob: clientMocks.readGenerationJob,
    readGenerationInput: clientMocks.readGenerationInput,
    readGenerationProgress: clientMocks.readGenerationProgress,
    readGenerationResult: clientMocks.readGenerationResult,
    readGenerationKeptSeeds: clientMocks.readGenerationKeptSeeds,
    changeGenerationJob: clientMocks.changeGenerationJob,
  };
});

const jobId = "6aa92ea3d0d8bded6a90d518905a153c";
const inputDigest = "1".repeat(64);
const resultDigest = "2".repeat(64);
const snapshotHash = "a".repeat(64);
const runHash = "b".repeat(64);
const one = { numerator: "1", denominator: "1" };
const zero = { numerator: "0", denominator: "1" };

const live: LiveGeneration = {
  id: jobId,
  seconds: 60,
  inputDigest,
};

function makeJob(overrides: Partial<GenerationJob> = {}): GenerationJob {
  return {
    id: jobId,
    state: "running",
    cursor: 10_000,
    seedCount: 10_000,
    inputDigest,
    snapshotHash,
    expiresAt: null,
    failure: null,
    roundsPerSecond: 12_500,
    ...overrides,
  };
}

const inputArtifact = {
  digest: inputDigest,
  data: {
    driver: "lines-generation-v1",
    snapshotHash,
    runHash,
    seedBudget: 10_000,
  },
};

const recentSeeds = [
  { ordinal: 9999, payout: "0", kept: false, reason: "saturated" },
];

const slimProgressPayload = {
  version: 1,
  driver: "lines-generation-v1",
  snapshotHash,
  sourceJob: null,
  settings: {
    seedBudget: 10_000,
    maxRetained: 2048,
    retentionPolicy: "per-bucket",
  },
  allocation: { exacts: [], ranges: [] },
  pool: {
    searched: 10_000,
    seedBudget: 10_000,
    runHash,
    saturated: true,
    buckets: [
      {
        payout: "0",
        probability: one,
        retentionCap: 2,
        saturated: true,
        diversity: { distinctSeeds: 2, grids: 2, patterns: 1, experiences: 2 },
      },
    ],
    shortfalls: [],
    missingProbability: zero,
    assignedRtp: zero,
    recentSeeds,
  },
};

const terminalResultPayload = {
  ...slimProgressPayload,
  pool: {
    ...slimProgressPayload.pool,
    buckets: [
      {
        ...slimProgressPayload.pool.buckets[0],
        outcomes: [
          { ordinal: 0, seed: [0, 0, 0, 1] },
          { ordinal: 4, seed: [0, 0, 0, 5] },
        ],
      },
    ],
  },
};

describe("useLiveGeneration terminal result frame delivery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    clientMocks.requireGenerationOwner.mockResolvedValue(undefined);
    clientMocks.readGenerationInput.mockResolvedValue(inputArtifact);
    clientMocks.readGenerationKeptSeeds.mockRejectedValue(
      new Error("unavailable"),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("appends the terminal /result frame with outcomes even when slim /progress already reached final searched with recentSeeds", async () => {
    clientMocks.readGenerationJob
      .mockResolvedValueOnce(makeJob({ state: "running", expiresAt: null }))
      .mockResolvedValueOnce(
        makeJob({ state: "succeeded", expiresAt: 1_900_000_000 }),
      );
    clientMocks.readGenerationProgress.mockResolvedValueOnce({
      digest: "3".repeat(64),
      data: slimProgressPayload,
    });
    clientMocks.readGenerationResult.mockResolvedValueOnce({
      digest: resultDigest,
      data: terminalResultPayload,
    });

    const onSaved = vi.fn();
    const { result, unmount } = renderHook(() =>
      useLiveGeneration(live, "generation-saturation-desktop", onSaved),
    );

    // First poll reads slim /progress at 10,000 / 10,000 without outcomes.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.frames).toHaveLength(1);
    expect(hasOutcomeTimeline(result.current.frames[0]!.report)).toBe(false);

    // Second poll sees terminal job and reads /result with the same searched count.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });

    expect(result.current.settled).toBe(true);
    expect(result.current.frames).toHaveLength(2);
    const terminalReport = result.current.frames.at(-1)!.report;
    expect(hasOutcomeTimeline(terminalReport)).toBe(true);
    const timeline = buildSeedTimeline(terminalReport);
    expect(timeline).not.toBeNull();
    expect(timeline!.fillMilestones).toEqual([{ draw: 5, groupIds: ["0"] }]);
    expect(onSaved).toHaveBeenCalledWith({
      id: jobId,
      inputDigest,
      resultDigest,
    });
    unmount();
  });

  it.each(["available", "unavailable"])(
    "delivers the result at once while its award splits are %s",
    async (splits) => {
      const seed = (ordinal: number, seedTag: string) => ({
        ordinal,
        seedTag,
        payout: "0",
        split: { base: "0", feature: "0" },
      });
      let resolveKept!: (value: { digest: string; data: unknown }) => void;
      let rejectKept!: (error: Error) => void;
      clientMocks.readGenerationKeptSeeds.mockReturnValueOnce(
        new Promise((resolve, reject) => {
          resolveKept = resolve;
          rejectKept = reject;
        }),
      );
      clientMocks.readGenerationJob.mockResolvedValueOnce(
        makeJob({ state: "succeeded", expiresAt: 1_900_000_000 }),
      );
      clientMocks.readGenerationResult.mockResolvedValueOnce({
        digest: resultDigest,
        data: terminalResultPayload,
      });
      const { result, unmount } = renderHook(() =>
        useLiveGeneration(live, "generation-kept-splits", vi.fn()),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      const latest = () =>
        result.current.frames.at(-1)?.report.groups[0]?.buckets[0]?.latestKept;
      const listed = [
        { ordinal: 4, seedTag: "00000005", payout: 0n },
        { ordinal: 0, seedTag: "00000001", payout: 0n },
      ];
      expect(result.current.settled).toBe(true);
      expect(latest()).toEqual(listed);

      await act(async () => {
        if (splits === "available")
          resolveKept({
            digest: "4".repeat(64),
            data: {
              version: 1,
              resultDigest,
              buckets: [
                {
                  payout: "0",
                  latestKept: [seed(4, "00000005"), seed(0, "00000001")],
                },
              ],
            },
          });
        else rejectKept(new Error("unavailable"));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(latest()).toEqual(
        splits === "available"
          ? listed.map((item) => ({
              ...item,
              split: { base: 0n, feature: 0n },
            }))
          : listed,
      );
      expect(result.current.frames).toHaveLength(1);
      expect(result.current.issue).toBe("");
      expect(clientMocks.readGenerationKeptSeeds).toHaveBeenCalledTimes(1);
      unmount();
    },
  );

  it("delivers the queued pendingTerminal /result frame when slim /progress finishes after the job completes", async () => {
    let resolveProgress!: (value: { digest: string; data: unknown }) => void;
    const progressPromise = new Promise<{ digest: string; data: unknown }>(
      (resolve) => {
        resolveProgress = resolve;
      },
    );

    clientMocks.readGenerationJob
      .mockResolvedValueOnce(makeJob({ state: "running", expiresAt: null }))
      .mockResolvedValueOnce(
        makeJob({ state: "succeeded", expiresAt: 1_900_000_000 }),
      );
    clientMocks.readGenerationProgress.mockReturnValueOnce(progressPromise);
    clientMocks.readGenerationResult.mockResolvedValueOnce({
      digest: resultDigest,
      data: terminalResultPayload,
    });

    const onSaved = vi.fn();
    const { result, unmount } = renderHook(() =>
      useLiveGeneration(live, "generation-saturation-desktop", onSaved),
    );

    // Poll 1 starts reading /progress (still in flight).
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.frames).toHaveLength(0);

    // Poll 2 sees terminal job while /progress is still reading -> queues pendingTerminal.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });
    expect(result.current.settled).toBe(false);

    // Resolving slim /progress at 10,000 triggers queued terminal /result observe.
    await act(async () => {
      resolveProgress({
        digest: "3".repeat(64),
        data: slimProgressPayload,
      });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(result.current.settled).toBe(true);
    expect(result.current.frames).toHaveLength(2);
    const terminalReport = result.current.frames.at(-1)!.report;
    expect(hasOutcomeTimeline(terminalReport)).toBe(true);
    expect(buildSeedTimeline(terminalReport)!.fillMilestones).toEqual([
      { draw: 5, groupIds: ["0"] },
    ]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    unmount();
  });
});
