import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  GenerationSelectionProvider,
  useGenerationSelection,
} from "./selection";

const reads = vi.hoisted(() => ({
  requireGenerationOwner: vi.fn(),
  readGenerationJob: vi.fn(),
  readGenerationInput: vi.fn(),
  readGenerationResult: vi.fn(),
  readGenerationKeptSeeds: vi.fn(),
}));

vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...reads,
}));

const run = {
  id: "c".repeat(32),
  inputDigest: "1".repeat(64),
  resultDigest: "2".repeat(64),
};
const hashes = { snapshotHash: "a".repeat(64), runHash: "b".repeat(64) };
const one = { numerator: "1", denominator: "1" };
const zero = { numerator: "0", denominator: "1" };

function Provider({ children }: { children: ReactNode }) {
  return (
    <GenerationSelectionProvider owner="reopening">
      {children}
    </GenerationSelectionProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem(
    "emotiona:generation-results:reopening",
    JSON.stringify({ runs: [run], selected: run.id }),
  );
  reads.readGenerationJob.mockResolvedValue({
    id: run.id,
    state: "succeeded",
    cursor: 4,
    seedCount: 4,
    inputDigest: run.inputDigest,
    snapshotHash: hashes.snapshotHash,
    expiresAt: 1_900_000_000,
    failure: null,
  });
  reads.readGenerationInput.mockResolvedValue({
    digest: run.inputDigest,
    data: { driver: "lines-generation-v1", ...hashes, seedBudget: 4 },
  });
  reads.readGenerationResult.mockResolvedValue({
    digest: run.resultDigest,
    data: {
      version: 1,
      driver: "lines-generation-v1",
      snapshotHash: hashes.snapshotHash,
      sourceJob: null,
      settings: { seedBudget: 4, maxRetained: 4 },
      allocation: { exacts: [], ranges: [] },
      pool: {
        searched: 4,
        seedBudget: 4,
        runHash: hashes.runHash,
        buckets: [
          {
            payout: "17000000",
            probability: one,
            diversity: {
              distinctSeeds: 1,
              grids: 1,
              patterns: 1,
              experiences: 1,
            },
            outcomes: [{ ordinal: 3, seed: [0, 0, 0, 1] }],
          },
        ],
        shortfalls: [],
        missingProbability: zero,
        assignedRtp: one,
      },
    },
  });
});

it("reopens a saved result with the award split of its kept seeds", async () => {
  reads.readGenerationKeptSeeds.mockResolvedValue({
    digest: "3".repeat(64),
    data: {
      version: 1,
      resultDigest: run.resultDigest,
      buckets: [
        {
          payout: "17000000",
          latestKept: [
            {
              ordinal: 3,
              seedTag: "00000001",
              payout: "17000000",
              split: { base: "2000000", feature: "15000000" },
            },
          ],
        },
      ],
    },
  });
  const { result } = renderHook(() => useGenerationSelection(), {
    wrapper: Provider,
  });
  await waitFor(() =>
    expect(result.current?.report?.groups[0]?.buckets[0]?.latestKept).toEqual([
      {
        ordinal: 3,
        seedTag: "00000001",
        payout: 17_000_000n,
        split: { base: 2_000_000n, feature: 15_000_000n },
      },
    ]),
  );
  expect(result.current?.current).toEqual(run);
  expect(reads.readGenerationKeptSeeds).toHaveBeenCalledTimes(1);
});

it("reopens a saved result whose splits cannot be read", async () => {
  reads.readGenerationKeptSeeds.mockRejectedValue(new Error("unavailable"));
  const { result } = renderHook(() => useGenerationSelection(), {
    wrapper: Provider,
  });
  await waitFor(() =>
    expect(reads.readGenerationKeptSeeds).toHaveBeenCalledTimes(1),
  );
  expect(result.current?.report?.groups[0]?.buckets[0]?.latestKept).toEqual([
    { ordinal: 3, seedTag: "00000001", payout: 17_000_000n },
  ]);
});
