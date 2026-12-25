import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { createDraftRuns, DraftRunsProvider, useOwnRun } from "./draft-runs";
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
  requestHistory: vi.fn(),
}));

vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  requireGenerationOwner: reads.requireGenerationOwner,
  readGenerationJob: reads.readGenerationJob,
  readGenerationInput: reads.readGenerationInput,
  readGenerationResult: reads.readGenerationResult,
  readGenerationKeptSeeds: reads.readGenerationKeptSeeds,
}));

vi.mock("./history", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./history")>()),
  requestHistory: reads.requestHistory,
}));

const run = {
  id: "c".repeat(32),
  inputDigest: "1".repeat(64),
  resultDigest: "2".repeat(64),
};
const hashes = { snapshotHash: "a".repeat(64), runHash: "b".repeat(64) };
const one = { numerator: "1", denominator: "1" };
const zero = { numerator: "0", denominator: "1" };

it.each([
  { pick: false, selected: run.id },
  { pick: true, selected: undefined },
])(
  "recovers a result linked after opening unless the member chose (chose: $pick)",
  async ({ pick, selected }) => {
    const history = mockMatchingRun();
    reads.requestHistory.mockResolvedValue(history(null));
    const runs = createDraftRuns();
    await runs.track(run.id, () => Promise.resolve());
    const settled: (boolean | undefined)[] = [];
    const resolve = () => Promise.resolve(matchingIdentity);
    const { result } = renderHook(
      () => {
        const selection = useGenerationSelection();
        settled.push(selection?.settled);
        return selection;
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <DraftRunsProvider value={runs}>
            <GenerationSelectionProvider
              owner="reopening"
              draftScopeKey="draft"
              savedGameId={gameA}
              resolveCurrentDraft={resolve}
            >
              {children}
            </GenerationSelectionProvider>
          </DraftRunsProvider>
        ),
      },
    );
    await waitFor(() => expect(result.current?.recoveryStatus).toBe("none"));
    if (pick) act(() => result.current?.select(null));

    settled.length = 0;
    reads.requestHistory.mockResolvedValue(history(gameA));
    await act(async () => {
      runs.claim("reopening", gameA, () =>
        Promise.resolve(new Map([[run.id, "linked" as const]])),
      );
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(result.current?.historyRuns?.[0]?.gameId).toBe(gameA),
    );
    await waitFor(() => expect(result.current?.current?.id).toBe(selected));
    // Going back to unsettled would replace the view the member is using.
    expect(settled).not.toContain(false);
  },
);

it("reads history again once runs are linked and keeps the selection", async () => {
  reads.readGenerationKeptSeeds.mockRejectedValue(new Error("unavailable"));
  reads.requestHistory.mockResolvedValue({ runs: [] });
  const runs = createDraftRuns();
  await runs.track(run.id, () => Promise.resolve());
  const unresolved = () => Promise.resolve(null);
  const { result } = renderHook(() => useGenerationSelection(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <DraftRunsProvider value={runs}>
        <GenerationSelectionProvider
          owner="reopening"
          draftScopeKey="draft"
          resolveCurrentDraft={unresolved}
        >
          {children}
        </GenerationSelectionProvider>
      </DraftRunsProvider>
    ),
  });
  act(() => result.current?.select(run));
  await waitFor(() => expect(result.current?.current?.id).toBe(run.id));
  const before = reads.requestHistory.mock.calls.length;
  act(() => {
    runs.claim("reopening", "game", () =>
      Promise.resolve(new Map([[run.id, "linked" as const]])),
    );
  });
  await waitFor(() =>
    expect(reads.requestHistory).toHaveBeenCalledTimes(before + 1),
  );
  expect(result.current?.current?.id).toBe(run.id);
});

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
  expect(result.current?.current).toMatchObject({
    ...run,
    seedBudget: 4,
    retained: 1,
  });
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

const gameA = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";

const matchingIdentity = {
  mathHash: hashes.snapshotHash,
  payoutPlan: JSON.stringify([
    "0",
    ["1", "1"],
    ["1", "1"],
    [JSON.stringify(["17000000", ["1", "1"], [0, 0, 0, 0]])],
    [],
  ]),
};

/** A stored result that matches the draft, and history that links it or not. */
function mockMatchingRun() {
  const plan = {
    cap: "0",
    hitRate: one,
    rtp: one,
    exacts: [{ payout: "17000000", probability: one, minima: {} }],
    ranges: [],
  };
  reads.readGenerationInput.mockResolvedValue({
    digest: run.inputDigest,
    data: { driver: "lines-generation-v1", ...hashes, seedBudget: 4, plan },
  });
  reads.readGenerationKeptSeeds.mockRejectedValue(new Error("unavailable"));
  const history = (gameId: string | null) => ({
    runs: [
      {
        id: run.id,
        createdAt: 1700000000,
        available: true,
        bookmarked: false,
        state: "succeeded",
        bytes: 100,
        cursor: 4,
        seeds: 4,
        expires: 1900000000,
        math: hashes.snapshotHash,
        input: run.inputDigest,
        result: run.resultDigest,
        gameId,
        revisionGameId: null,
        revisionId: null,
        associatedGameId: gameId,
        associationConflict: false,
        target: null,
        plan: null,
        source: null,
        failure: null,
        sweep: null,
      },
    ],
    bytes: 100,
    reserved: 0,
    quota: 1000,
    total: 10000,
    hours: 24,
  });
  return history;
}

it("clears active selection when switching drafts and auto-recovers a matching saved-game run", async () => {
  const gameB = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
  reads.requestHistory.mockResolvedValue(mockMatchingRun()(gameA));

  let scope = "draft-a";
  let savedId: string | undefined = gameA;
  let resolve = vi.fn(() => Promise.resolve(matchingIdentity));

  const { result, rerender } = renderHook(() => useGenerationSelection(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <GenerationSelectionProvider
        owner="reopening"
        draftScopeKey={scope}
        savedGameId={savedId}
        resolveCurrentDraft={resolve}
      >
        {children}
      </GenerationSelectionProvider>
    ),
  });

  await waitFor(() => expect(result.current?.settled).toBe(true));
  expect(result.current?.current?.id).toBe(run.id);
  expect(result.current?.recoveryStatus).toBe("matched");

  // Re-rendering the same draft scope (e.g. on autosave or stage switch) must not re-run recovery.
  const callsAfterOpen = reads.requestHistory.mock.calls.length;
  resolve = vi.fn(() => Promise.resolve(matchingIdentity));
  act(() => {
    rerender();
  });
  expect(reads.requestHistory.mock.calls.length).toBe(callsAfterOpen);

  // Switch to game B which has no associated runs: selection clears immediately and settles to none.
  scope = "draft-b";
  savedId = gameB;
  act(() => {
    rerender();
  });
  expect(result.current?.current).toBeNull();
  await waitFor(() => expect(result.current?.settled).toBe(true));
  expect(result.current?.current).toBeNull();
  expect(result.current?.recoveryStatus).toBe("none");
});

/** Answers each history request only when the test says so. */
function heldHistory() {
  const answers: {
    resolve: (history: unknown) => void;
    reject: (error: Error) => void;
  }[] = [];
  reads.requestHistory.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        answers.push({ resolve, reject });
      }),
  );
  return answers;
}

/** Selects runs on a draft and records every link it rendered. */
function renderLinks(runs = createDraftRuns(), savedGameId?: string) {
  const links: unknown[] = [];
  const unresolved = () => Promise.resolve(null);
  const open = { scope: "draft", savedGameId };
  const view = renderHook(
    () => {
      const selection = useGenerationSelection();
      const own = useOwnRun(selection?.current?.id);
      if (selection?.current) links.push(own ? "own" : selection.runLink);
      return selection;
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <DraftRunsProvider value={runs}>
          <GenerationSelectionProvider
            owner="reopening"
            draftScopeKey={open.scope}
            savedGameId={open.savedGameId}
            resolveCurrentDraft={unresolved}
          >
            {children}
          </GenerationSelectionProvider>
        </DraftRunsProvider>
      ),
    },
  );
  return { ...view, links, open };
}

it.each([
  ["this game", gameA],
  ["no game", null],
])(
  "loads the link of a selected run with no row, which is %s",
  async (_label, gameId) => {
    const history = mockMatchingRun();
    const answers = heldHistory();
    const { result, links } = renderLinks();
    act(() => result.current?.select(run));
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(reads.requestHistory).toHaveBeenCalledWith(expect.anything(), {
      quiet: true,
    });
    await waitFor(() => expect(result.current?.report).not.toBeNull());
    expect(new Set(links)).toEqual(new Set(["loading"]));
    await act(async () => {
      answers[0]?.resolve(history(gameId));
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current?.runLink).toEqual({ gameId }));
    expect(links).not.toContain("unknown");
    expect(reads.requestHistory).toHaveBeenCalledTimes(1);
  },
);

it.each(["fails", "ends without the run"] as const)(
  "says the link is unknown only once its one load %s",
  async (end) => {
    mockMatchingRun();
    const answers = heldHistory();
    const { result, links } = renderLinks();
    act(() => result.current?.select(run));
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(links).not.toContain("unknown");
    await act(async () => {
      if (end === "fails") answers[0]?.reject(new Error("offline"));
      else answers[0]?.resolve({ runs: [] });
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current?.runLink).toBe("unknown"));
    act(() => result.current?.select(null));
    act(() => result.current?.select(run));
    expect(result.current?.runLink).toBe("unknown");
    expect(reads.requestHistory).toHaveBeenCalledTimes(1);
  },
);

it("keeps a known link when a quiet reload leaves the run out or fails", async () => {
  const history = mockMatchingRun();
  reads.requestHistory.mockResolvedValue(history(gameA));
  const { result } = renderLinks();
  act(() => result.current?.select(run));
  await waitFor(() =>
    expect(result.current?.runLink).toEqual({ gameId: gameA }),
  );
  reads.requestHistory.mockResolvedValue({ runs: [] });
  act(() => result.current?.refreshHistory?.());
  await waitFor(() => expect(result.current?.historyRuns).toEqual([]));
  expect(result.current?.runLink).toEqual({ gameId: gameA });
  reads.requestHistory.mockRejectedValue(new Error("offline"));
  await act(async () => {
    result.current?.refreshHistory?.();
    await Promise.resolve();
  });
  expect(result.current?.runLink).toEqual({ gameId: gameA });
});

it("asks history about the draft's own run only after the server refuses it", async () => {
  mockMatchingRun();
  const answers = heldHistory();
  const runs = createDraftRuns();
  await runs.track(run.id, () => Promise.resolve());
  const { result, links } = renderLinks(runs);
  act(() => result.current?.select(run));
  await waitFor(() => expect(result.current?.report).not.toBeNull());
  expect(answers).toHaveLength(0);
  links.length = 0;
  await act(async () => {
    runs.claim("reopening", gameA, () =>
      Promise.resolve(new Map([[run.id, "refused" as const]])),
    );
    await Promise.resolve();
  });
  await waitFor(() => expect(answers).toHaveLength(1));
  expect(result.current?.runLink).toBe("loading");
  expect(links).not.toContain("unknown");
});

it.each(["arrives late", "fails"] as const)(
  "keeps its own run through a first save while the history load %s",
  async (end) => {
    const history = mockMatchingRun();
    const answers = heldHistory();
    const runs = createDraftRuns();
    await runs.track(run.id, () => Promise.resolve());
    const { result, rerender, links, open } = renderLinks(runs);
    act(() => result.current?.select(run));
    await waitFor(() => expect(result.current?.report).not.toBeNull());
    open.savedGameId = gameA;
    rerender();
    await act(async () => {
      runs.claim("reopening", gameA, () =>
        Promise.resolve(new Map([[run.id, "linked" as const]])),
      );
      await Promise.resolve();
    });
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => {
      if (end === "fails") answers[0]?.reject(new Error("offline"));
      else answers[0]?.resolve(history(gameA));
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(result.current?.runLink).toEqual(
        end === "fails" ? "unknown" : { gameId: gameA },
      ),
    );
    expect(new Set(links)).toEqual(new Set(["own"]));
  },
);

it.each(["arrives late", "fails"] as const)(
  "checks a new search on a saved game until its history load %s",
  async (end) => {
    const history = mockMatchingRun();
    const answers = heldHistory();
    const { result, links } = renderLinks(createDraftRuns(), gameA);
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => {
      answers[0]?.resolve({ runs: [] });
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current?.settled).toBe(true));
    act(() => result.current?.select(run));
    await waitFor(() => expect(answers).toHaveLength(2));
    await waitFor(() => expect(result.current?.report).not.toBeNull());
    expect(new Set(links)).toEqual(new Set(["loading"]));
    await act(async () => {
      if (end === "fails") answers[1]?.reject(new Error("offline"));
      else answers[1]?.resolve(history(gameA));
      await Promise.resolve();
    });
    const link = end === "fails" ? "unknown" : { gameId: gameA };
    await waitFor(() => expect(result.current?.runLink).toEqual(link));
    expect(new Set(links)).toEqual(new Set(["loading", link]));
  },
);

it("looks for a run's link again in the next draft", async () => {
  const history = mockMatchingRun();
  const answers = heldHistory();
  const { result, rerender, links, open } = renderLinks();
  act(() => result.current?.select(run));
  await waitFor(() => expect(answers).toHaveLength(1));
  await act(async () => {
    answers[0]?.reject(new Error("offline"));
    await Promise.resolve();
  });
  await waitFor(() => expect(result.current?.runLink).toBe("unknown"));
  open.scope = "another draft";
  rerender();
  links.length = 0;
  act(() => result.current?.select(run));
  await waitFor(() => expect(answers).toHaveLength(2));
  expect(new Set(links)).toEqual(new Set(["loading"]));
  await act(async () => {
    answers[1]?.resolve(history(gameA));
    await Promise.resolve();
  });
  await waitFor(() =>
    expect(result.current?.runLink).toEqual({ gameId: gameA }),
  );
});

it("forgets a link to a game that was deleted", async () => {
  const history = mockMatchingRun();
  reads.requestHistory.mockResolvedValue(history(gameA));
  const runs = createDraftRuns();
  const { result } = renderLinks(runs);
  act(() => result.current?.select(run));
  await waitFor(() =>
    expect(result.current?.runLink).toEqual({ gameId: gameA }),
  );
  act(() => runs.gameDeleted(gameA));
  expect(result.current?.runLink).toBe("unknown");
});

it("marks the frozen draft unreadable when the selected run fails its checks", async () => {
  mockMatchingRun();
  reads.requestHistory.mockResolvedValue({ runs: [] });
  reads.readGenerationInput.mockRejectedValue(new Error("offline"));
  const { result } = renderLinks();
  act(() => result.current?.select(run));
  expect(result.current?.frozen).toBeUndefined();
  await waitFor(() => expect(result.current?.frozen).toBeNull());
});
