import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as readRun from "../runs/natural-evidence";
import type { GenerationReport } from "../runs/report";
import { resetPreferences, updatePreferences } from "../preferences/store";
import type { SavedGenerationRun } from "../runs/selection";
import { readPlayback } from "../round-player/source";
import { createStudioDraft } from "../model/draft";
import {
  decodeLinesDraft,
  linesAuthoringJson,
  linesMode,
  type LinesDraft,
} from "../model/lines-draft";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import type { StudioSource } from "../model/registry";
import * as playtestClient from "./client";
import type { PlaytestRound } from "./client";
import { PlaytestView } from "./playtest-view";

const mockSelection = {
  owner: "tester",
  storage: "memory" as const,
  current: null as SavedGenerationRun | null,
  report: null as GenerationReport | null,
  saved: [] as readonly SavedGenerationRun[],
  select: vi.fn(),
  remember: vi.fn(),
};

vi.mock("../runs/selection", () => ({
  useGenerationSelection: () => mockSelection,
}));

const MOCK_HASH = "a".repeat(64);
const INPUT_DIGEST = "c".repeat(64);
const RESULT_DIGEST = "d".repeat(64);
const RUN_ID = "8f2a9c10deadbeef0123456789abcdef";

vi.mock("../round-contract/resolution", async () => {
  const actual = await vi.importActual<
    typeof import("../round-contract/resolution")
  >("../round-contract/resolution");
  return {
    ...actual,
    resolveLines: vi.fn(() =>
      Promise.resolve({
        mathHash: MOCK_HASH,
        winRules: undefined,
      }),
    ),
  };
});

const originalMatchMedia = Object.getOwnPropertyDescriptor(
  window,
  "matchMedia",
);

function mockReducedMotion() {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      media: query,
      matches: query.includes("prefers-reduced-motion"),
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: () => true,
    }),
  });
}

function makeDraft(): LinesDraft {
  return decodeLinesDraft(orchardFreeSpins);
}

const orchardSource: StudioSource = {
  id: "orchard-free-spins",
  name: "Orchard Free Spins",
  label: "Orchard Free Spins",
  kind: "template",
  input: () => orchardFreeSpins,
};

function makeRun(): SavedGenerationRun {
  return {
    id: RUN_ID,
    inputDigest: INPUT_DIGEST,
    resultDigest: RESULT_DIGEST,
  };
}

function makeCompleteReport(): GenerationReport {
  const entries = [
    { payout: 0n, probability: 65 },
    { payout: 500_000n, probability: 12 },
    { payout: 1_000_000n, probability: 8 },
    { payout: 2_000_000n, probability: 8.5 },
    { payout: 10_000_000n, probability: 6.5 },
  ];
  return {
    snapshotHash: MOCK_HASH,
    runHash: "e".repeat(64),
    sourceJob: null,
    retentionPolicy: "per-bucket",
    saturated: false,
    searched: 512,
    unclassifiedAttempts: 0,
    maximumReturn: undefined,
    seedBudget: 512,
    maxRetained: 512,
    retained: 120,
    missingKeys: 0,
    missingProbability: 0,
    assignedRtp: 96,
    shortfalls: [],
    groups: entries.map((entry, rangeSlot) => ({
      id: entry.payout.toString(),
      rangeSlot,
      name: `${entry.payout}`,
      minimum: 1,
      retained: 20,
      covered: 1,
      chance: entry.probability,
      retentionCap: 100,
      saturatedCount: 0,
      saturated: false,
      buckets: [
        {
          payout: entry.payout,
          probability: entry.probability,
          diversity: {
            distinctSeeds: 20,
            grids: 20,
            patterns: 2,
            experiences: 2,
          },
          retentionCap: 100,
          saturated: false,
        },
      ],
    })),
  };
}

function makeSeed(byte: number): number[] {
  return Array.from({ length: 32 }, (_, offset) => (byte + offset) & 0xff);
}

function makeSimpleRound(
  index: number,
  payout: bigint,
  options?: {
    readonly weighted?: boolean;
    readonly feature?: boolean;
  },
): PlaytestRound {
  const seed = makeSeed(0x20 + index);
  const seedTag = seed
    .slice(0, 4)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const columns = [
    ["cherry", "lemon", "bell"],
    ["lemon", "bell", "cherry"],
    ["bell", "diamond", "seven"],
    ["cherry", "seven", "lemon"],
    ["seven", "cherry", "bell"],
  ];
  const events: Record<string, unknown>[] = [];
  let running = 0n;
  const push = (
    modePath: string[],
    payload: Record<string, unknown>,
    delta = 0n,
  ) => {
    running += delta;
    events.push({
      sequence: events.length,
      modePath,
      delta: delta.toString(),
      runningTotal: running.toString(),
      payload,
    });
  };

  push(["base"], { kind: "round-started" });
  push(["base"], { kind: "spin-started" });
  if (options?.feature) {
    for (let reel = 0; reel < 5; reel++) {
      push(["base"], {
        kind: "drawn",
        id: `reel-${reel}`,
        bound: 16,
        value: 0,
        rejected: 0,
      });
    }
    push(["base"], {
      kind: "grid-revealed",
      stops: [0, 0, 0, 0, 0],
      columns: [
        ["star", "lemon", "cherry"],
        ["cherry", "bell", "lemon"],
        ["star", "diamond", "cherry"],
        ["bell", "cherry", "star"],
        ["lemon", "seven", "cherry"],
      ],
    });
    push(["base"], { kind: "win-rules-evaluated", candidates: [] });
    push(["base", "free-spins"], { kind: "feature-entered" });
    push(["base", "free-spins"], {
      kind: "variable-set",
      scope: "feature",
      id: "spins-remaining",
      previous: null,
      value: { type: "counter", value: 2 },
    });
    push(["base", "free-spins"], {
      kind: "variable-set",
      scope: "feature",
      id: "next-multiplier",
      previous: null,
      value: { type: "counter", value: 2 },
    });
    push(["base", "free-spins"], {
      kind: "variable-set",
      scope: "feature",
      id: "spins-remaining",
      previous: { type: "counter", value: 2 },
      value: { type: "counter", value: 1 },
    });
    push(["base", "free-spins"], { kind: "spin-started" });
    for (let reel = 0; reel < 5; reel++) {
      push(["base", "free-spins"], {
        kind: "drawn",
        id: `reel-${reel}`,
        bound: 16,
        value: 0,
        rejected: 0,
      });
    }
    const subReveal = events.length;
    push(["base", "free-spins"], {
      kind: "grid-revealed",
      stops: [0, 0, 0, 0, 0],
      columns: [
        ["seven", "seven", "cherry"],
        ["seven", "seven", "lemon"],
        ["seven", "seven", "bell"],
        ["seven", "seven", "cherry"],
        ["seven", "seven", "lemon"],
      ],
    });
    push(["base", "free-spins"], {
      kind: "win-rules-evaluated",
      candidates: [
        {
          id: `spin-${subReveal}.win-0`,
          ruleId: "lines",
          lineId: "middle",
          symbolId: "seven",
          positions: [
            [0, 1],
            [1, 1],
            [2, 1],
            [3, 1],
            [4, 1],
          ],
          base: "6000000",
          bonuses: [],
          multiplier: "1",
          amount: "6000000",
          disposition: "accepted",
        },
      ],
    });
    push(["base", "free-spins"], {
      kind: "variable-set",
      scope: "spin",
      id: "current-multiplier",
      previous: null,
      value: { type: "counter", value: 2 },
    });
    push(
      ["base", "free-spins"],
      {
        kind: "award-applied",
        id: `spin-${subReveal}.win-0`,
        requested: "12000000",
      },
      payout,
    );
    push(["base", "free-spins"], {
      kind: "round-completed",
      reason: "hard-cap",
    });
  } else {
    push(["base"], { kind: "grid-revealed", stops: [0, 0, 0, 0, 0], columns });
    if (payout > 0n) {
      push(
        ["base"],
        { kind: "award-applied", id: "middle", requested: payout.toString() },
        payout,
      );
    }
    push(["base"], { kind: "round-completed", reason: "finished" });
  }

  const playback = readPlayback({
    kind: options?.weighted ? "weighted" : "natural",
    protocol: "seeded-v1",
    round: {
      version: 1,
      streamVersion: 1,
      evaluatorVersion: options?.feature ? 5 : 1,
      snapshotId: MOCK_HASH,
      seed,
      wager: "1000000",
      rules: { stepLimit: 4096, cap: "10000000" },
      total: payout.toString(),
      events,
    },
  });

  return {
    index,
    seedTag,
    payout,
    featureEntries: options?.feature ? 1 : 0,
    snapshotId: MOCK_HASH,
    seed,
    playback,
    ...(options?.weighted
      ? {
          poolOutcome: {
            ordinal: 12 + index,
            payout,
            bucketProbability: { numerator: 65n, denominator: 1000n },
          },
        }
      : {}),
  };
}

afterEach(() => {
  window.localStorage.clear();
  resetPreferences();
  mockSelection.current = null;
  mockSelection.report = null;
  vi.restoreAllMocks();
  if (originalMatchMedia) {
    Object.defineProperty(window, "matchMedia", originalMatchMedia);
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
});

describe("PlaytestTelemetryRail and SpinInspector integration", () => {
  it("updates bankroll, KPIs, Final Pool convergence markers, and opens Spin Inspector from ribbon, SVG dot, and Inspect events chip", async () => {
    mockReducedMotion();
    mockSelection.current = makeRun();
    mockSelection.report = makeCompleteReport();
    vi.spyOn(readRun, "readNaturalEvidence").mockRejectedValue(
      new Error("not needed in final"),
    );

    const scripted: PlaytestRound[] = [
      makeSimpleRound(0, 0n, { weighted: true }),
      makeSimpleRound(1, 2_000_000n, { weighted: true }),
      makeSimpleRound(2, 10_000_000n, { weighted: true, feature: true }),
    ];

    vi.spyOn(playtestClient, "fetchJobPlaytest").mockResolvedValue({
      version: 1,
      source: "final",
      inputDigest: INPUT_DIGEST,
      resultDigest: RESULT_DIGEST,
      sessionSeed: "1".repeat(64),
      startIndex: 0,
      rounds: scripted,
    });

    const draft = createStudioDraft(
      makeDraft(),
      decodeLinesDraft,
      linesMode.id,
    );

    render(
      <PlaytestView
        draft={draft}
        source={orchardSource}
        returnStage="analyze"
        launchOptions={{ fromStage: "analyze" }}
        onClose={vi.fn()}
        openStage={vi.fn()}
      />,
    );

    const rail = screen.getByRole("complementary", {
      name: "Playtest session telemetry",
    });

    // Final Pool expected reference is rendered immediately (96.0% RTP, 35.0% hit, 5 gold markers)
    expect(within(rail).getByText("Expected 96.0%")).toBeInTheDocument();
    expect(within(rail).getByText("Expected 35.0% hit")).toBeInTheDocument();
    expect(rail.querySelectorAll(".pt-conv-expected")).toHaveLength(5);

    // Inspect Spin is disabled before the first spin
    expect(within(rail).getByRole("tab", { name: "This spin" })).toBeDisabled();

    // Run Auto 10 (pauses on spin #3 feature entry because Stop on Feature is checked)
    fireEvent.click(screen.getByRole("button", { name: "Auto 10" }));
    await waitFor(() => {
      expect(
        screen.getByText(/Auto-Spin paused on Feature entry/i),
      ).toBeInTheDocument();
    });

    // Exact bankroll: 100 - 3 + (0 + 2 + 10) = 109x, Net +9x, Max DD 1x
    expect(within(rail).getByText("109×")).toBeInTheDocument();
    expect(within(rail).getByText("+9×")).toBeInTheDocument();
    expect(within(rail).getByTestId("pt-max-drawdown")).toHaveTextContent("1×");
    expect(within(rail).getByText("1 (1 in 3.0)")).toBeInTheDocument();
    expect(within(rail).getByText("Best round: 10×")).toBeInTheDocument();

    // Recent Spins ribbon has 3 pills: 0, 2x, ★10x
    const ribbon = within(rail).getByLabelText("Recent spins");
    const pills = within(ribbon).getAllByRole("button");
    expect(pills).toHaveLength(3);
    expect(pills[2]).toHaveTextContent("10×");

    // Clicking the feature pill opens Spin Inspector with pool bucket provenance & variable scopes
    fireEvent.click(pills[2]!);
    expect(
      within(rail).getByRole("tab", { name: "This spin", selected: true }),
    ).toBeInTheDocument();
    expect(within(rail).getByText("Spin #3")).toBeInTheDocument();
    expect(within(rail).getByText(/Pool #14/i)).toBeInTheDocument();

    // Click the spin-level variable event to verify variable scope projection (RoundPlayer semantics)
    const eventList = within(rail).getByRole("list", {
      name: "Seeded round events",
    });
    const varEvent = within(eventList).getByRole("button", {
      name: /State change · current-multiplier/i,
    });
    fireEvent.click(varEvent);
    const detail = within(rail).getByLabelText("Selected event state");
    expect(within(detail).getByText(/feature state/i)).toBeInTheDocument();
    expect(within(detail).getByText(/spins-remaining/i)).toBeInTheDocument();
    expect(within(detail).getByText(/spin state/i)).toBeInTheDocument();
    expect(within(detail).getByText(/current-multiplier/i)).toBeInTheDocument();

    // Return to live session
    fireEvent.click(
      within(rail).getByRole("button", { name: "← Back to live session" }),
    );
    expect(
      within(rail).getByRole("tab", { name: "Session", selected: true }),
    ).toBeInTheDocument();

    // Clicking the gold SVG dot for Spin #2 jumps straight to Spin Inspector for Spin #2
    const spin2Dot = within(rail).getByRole("button", {
      name: /Inspect spin #2 \(2×\)/i,
    });
    fireEvent.click(spin2Dot);
    expect(within(rail).getByText("Spin #2")).toBeInTheDocument();

    // Back to session, then click cabinet "Inspect events" chip to inspect latest (Spin #3)
    fireEvent.click(
      within(rail).getByRole("button", { name: "← Back to live session" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Inspect events" }));
    expect(within(rail).getByText("Spin #3")).toBeInTheDocument();

    // Changing starting bankroll resets session and returns rail to Session Feel
    fireEvent.click(within(rail).getByRole("tab", { name: /^Session$/u }));
    fireEvent.change(
      within(rail).getByRole("combobox", { name: "Starting bankroll" }),
      { target: { value: "250" } },
    );
    expect(
      within(rail).getByText("250×", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(within(rail).getByText("No spins yet")).toBeInTheDocument();
  });

  it("re-formats idle and settled cabinet, bankroll, ribbon, and convergence bands live when display preferences change", async () => {
    mockReducedMotion();
    mockSelection.current = makeRun();
    mockSelection.report = makeCompleteReport();
    vi.spyOn(readRun, "readNaturalEvidence").mockRejectedValue(
      new Error("not needed in final"),
    );
    vi.spyOn(playtestClient, "fetchJobPlaytest").mockResolvedValue({
      version: 1,
      source: "final",
      inputDigest: INPUT_DIGEST,
      resultDigest: RESULT_DIGEST,
      sessionSeed: "1".repeat(64),
      startIndex: 0,
      rounds: [makeSimpleRound(0, 2_500_000n, { weighted: true })],
    });
    const draftValue = makeDraft();
    const draft = createStudioDraft(draftValue, decodeLinesDraft, linesMode.id);
    const authoringBefore = linesAuthoringJson(draftValue);

    render(
      <PlaytestView
        draft={draft}
        source={orchardSource}
        returnStage="analyze"
        launchOptions={{ fromStage: "analyze" }}
        onClose={vi.fn()}
        openStage={vi.fn()}
      />,
    );
    const rail = screen.getByRole("complementary", {
      name: "Playtest session telemetry",
    });
    const cabinetText = () =>
      document.querySelector(".pt-cabinet")?.textContent ?? "";

    // Idle cabinet: default multiplier text, then currency without a spin.
    expect(screen.getByText("Ready · 1× wager per paid round")).toBeVisible();
    act(() => {
      updatePreferences({
        display: { unitMode: "currency", currency: "EUR", baseStake: 2 },
      });
    });
    expect(
      screen.getByText("Ready · €2.00 wager per paid round"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Spin · €2\.00/u }),
    ).toBeInTheDocument();
    expect(
      within(rail).getByText("€200.00", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(
      within(rail).getByRole("option", { name: "€100.00" }),
    ).toBeInTheDocument();
    const bands = [...rail.querySelectorAll(".pt-conv-col > span")].map(
      (node) => node.textContent,
    );
    expect(bands[0]).toBe("€0.00");
    expect(bands.at(-1)).toMatch(/^€[\d,.]+\+$/u);

    // Back to multipliers and spin once.
    act(() => {
      updatePreferences({ display: { unitMode: "multiplier" } });
    });
    expect(
      screen.getByRole("button", { name: /^Spin · 1×/u }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Spin · 1×/u }));
    await waitFor(() => {
      expect(cabinetText()).toContain("+2.5×");
    });
    expect(
      within(rail).getByText("101.5×", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(
      within(rail).getByText("+1.5×", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(
      within(within(rail).getByLabelText("Recent spins")).getByRole("button"),
    ).toHaveTextContent("2.5×");

    // Settled cabinet and telemetry re-format live, without a new spin.
    act(() => {
      updatePreferences({
        display: { unitMode: "currency", currency: "EUR", precision: "high" },
      });
    });
    expect(cabinetText()).toContain("+€5.0000");
    expect(cabinetText()).not.toContain("2.5×");
    expect(
      within(rail).getByText("€203.0000", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(
      within(rail).getByText("+€3.0000", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(
      within(within(rail).getByLabelText("Recent spins")).getByRole("button"),
    ).toHaveTextContent("€5.0000");
    const kpi = rail.querySelector(".pt-kpi strong")?.textContent ?? "";
    expect(kpi).toMatch(/^\d+\.\d{4}%$/u);

    // Display preferences never touch the canonical draft.
    expect(linesAuthoringJson(draft.revision.get().value)).toBe(
      authoringBefore,
    );
  });

  it("honestly labels unavailable Natural expected markers without inventing estimates", async () => {
    mockReducedMotion();
    const draft = createStudioDraft(
      makeDraft(),
      decodeLinesDraft,
      linesMode.id,
    );

    vi.spyOn(playtestClient, "fetchNaturalPlaytest").mockResolvedValue({
      version: 1,
      source: "natural-draft",
      snapshotId: MOCK_HASH,
      sessionSeed: "2".repeat(64),
      startIndex: 0,
      rounds: [makeSimpleRound(0, 500_000n)],
    });

    render(
      <PlaytestView
        draft={draft}
        source={orchardSource}
        returnStage="game"
        launchOptions={{ fromStage: "game" }}
        onClose={vi.fn()}
        openStage={vi.fn()}
      />,
    );

    const rail = screen.getByRole("complementary", {
      name: "Playtest session telemetry",
    });

    expect(
      within(rail).getByText("Natural expected unavailable"),
    ).toBeInTheDocument();
    expect(within(rail).getByText("Natural expected n/a")).toBeInTheDocument();
    expect(rail.querySelectorAll(".pt-conv-expected")).toHaveLength(0);

    // Spin once: 0.5x partial return counts as Hit (>0x) and Dry (<1x), not Profit (>1x)
    fireEvent.click(screen.getByRole("button", { name: /Spin · 1×/i }));
    await waitFor(() => {
      expect(screen.getByText(/Spin #1 settled/i)).toBeInTheDocument();
    });
    expect(within(rail).getByText("50.0%")).toBeInTheDocument();
    expect(within(rail).getByText("Hit rate").parentElement).toHaveTextContent(
      "100.0%",
    );
    expect(
      within(rail).getByText("Profit rate").parentElement,
    ).toHaveTextContent("0.0%");
    expect(within(rail).getByText("1 now · 1 max")).toBeInTheDocument();
  });
});
