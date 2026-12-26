import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as resolutionModule from "../round-contract/resolution";
import { resolveLines } from "../round-contract/resolution";
import {
  activeLines,
  decodeLinesDraft,
  linesAuthoringJson,
  resizeDraftDimensions,
} from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import {
  StageInspectorHostProvider,
  StageInspectorScopeProvider,
  useStageInspectorHost,
} from "../stage-kit/inspector-slot";
import * as breakdownModule from "./breakdown";
import type { Breakdown } from "./breakdown";
import {
  BreakdownInspector,
  BreakdownView,
  type BreakdownInspectorState,
  type BreakdownSelectionState,
} from "./breakdown-view";
import { decodeAnalysis } from "./evidence";

const identity = { inputDigest: "a".repeat(64), resultDigest: "b".repeat(64) };
const snapshotHash = "c".repeat(64);
const planHash = "d".repeat(64);
const runHash = "e".repeat(64);
const cap = "4000000";
const one = { numerator: "1", denominator: "1" };
const zero = { numerator: "0", denominator: "1" };
const four = { numerator: "4", denominator: "1" };

function makeAnalysis(mathHash = snapshotHash) {
  return decodeAnalysis(
    identity,
    {
      digest: identity.inputDigest,
      data: {
        driver: "lines-generation-v1",
        snapshotHash: mathHash,
        planHash,
        runHash,
        seedBudget: 5,
        maxRetained: 5,
        plan: { cap },
      },
    },
    {
      digest: identity.resultDigest,
      data: {
        version: 1,
        driver: "lines-generation-v1",
        snapshotHash: mathHash,
        allocation: {
          version: 1,
          identity: { mathHash, cap },
          exacts: [{ payout: cap, probability: one }],
          rtp: four,
          hitRate: one,
        },
        pool: {
          planHash,
          runHash,
          searched: 5,
          seedBudget: 5,
          buckets: [
            {
              payout: cap,
              probability: one,
              conditionalShare: one,
              missingStatus: null,
              outcomes: [{ payout: cap, ordinal: 2 }],
            },
          ],
          assignedRtp: four,
          assignedHitRate: one,
          missingProbability: zero,
          shortfalls: [],
        },
      },
    },
    {
      version: 1,
      ...identity,
      snapshotHash: mathHash,
      cap,
      distribution: {
        method: "enumerated",
        combinations: "4",
        counts: { "0": 3, [cap]: 1 },
        uncappedMaximum: "6000000",
      },
    },
  );
}

const analysis = makeAnalysis();

const selection = { owner: "test", run: { id: "f".repeat(32), ...identity } };

function makeBreakdown(lineId: string): Breakdown {
  const rtp = { numerator: 2n, denominator: 5n };
  const event = { ordinal: 2, sequence: 2 };
  return {
    coverage: { numerator: 1n, denominator: 1n },
    missing: { numerator: 0n, denominator: 1n },
    unexamined: { numerator: 0n, denominator: 1n },
    unexaminedRtp: { numerator: 0n, denominator: 1n },
    creditedRtp: rtp,
    seeds: 1,
    grids: 1,
    patterns: 1,
    awards: [
      {
        mode: ["base"],
        rule: null,
        line: lineId,
        symbol: "cherry",
        rtp,
        events: [event],
      },
    ],
    tags: [],
    features: [],
    experiences: [
      {
        fingerprint: "f".repeat(64),
        chance: { numerator: 1n, denominator: 1n },
        events: [event],
      },
    ],
  };
}

const noop = () => undefined;

function InspectorScope({ children }: { children: React.ReactNode }) {
  const { store } = useStageInspectorHost(noop, noop);
  return (
    <StageInspectorHostProvider store={store}>
      <StageInspectorScopeProvider
        stageId="analyze"
        active
        openInspector={noop}
        closeInspector={noop}
      >
        {children}
      </StageInspectorScopeProvider>
    </StageInspectorHostProvider>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("keeps feature selection by path and shows the exact fraction for a rounded rate", async () => {
  const report = makeBreakdown("middle");
  const rate = { numerator: 1n, denominator: 250n };
  const feature = {
    path: ["base", "free-spins"],
    entryProbability: rate,
    visitsPerRound: rate,
    retriggersPerRound: rate,
    resetsPerRound: { numerator: 0n, denominator: 1n },
    rtp: report.creditedRtp,
    entries: [],
    retriggers: [],
    resets: [],
  };
  const hold = { ...feature, path: ["base", "hold-spin"] };
  vi.spyOn(breakdownModule, "loadBreakdown").mockImplementation(
    (_selection, _analysis, payout) =>
      Promise.resolve({
        ...report,
        features: payout ? [hold] : [feature, hold],
      }),
  );
  function Harness() {
    const [payout, setPayout] = useState("");
    const [inspector, setInspector] = useState<BreakdownInspectorState | null>(
      null,
    );
    const [selected, setSelected] = useState<BreakdownSelectionState>({
      dimension: "symbols",
      selectedSymbol: null,
      selectedLine: null,
      selectedFeature: null,
      selectedPoolRange: 0,
      reference: undefined,
    });
    return (
      <InspectorScope>
        <BreakdownView
          view="Features"
          analysis={analysis}
          selection={selection}
          draft={undefined}
          payout={payout}
          selectPayout={setPayout}
          breakdownSelection={selected}
          onBreakdownSelectionChange={setSelected}
          onInspectorStateChange={setInspector}
        />
        <BreakdownInspector
          state={inspector}
          analysis={analysis}
          selection={selection}
          draft={undefined}
          onDimensionChange={noop}
          onClearEvent={noop}
          onOpenCompare={noop}
          onInspectPayouts={noop}
        />
      </InspectorScope>
    );
  }
  render(<Harness />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: /^Free Spins/u }));
  expect(
    await screen.findByRole("heading", { name: "Free Spins" }),
  ).toBeVisible();
  const exact = within(
    screen.getByText("Retriggers per round").parentElement!,
  ).getByLabelText("0.00, rounded from a nonzero value, exact fraction");
  exact.focus();
  await user.keyboard("{Enter}");
  expect(within(exact.parentElement!).getByText("1/250")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Breakdown payout"), {
    target: { value: cap },
  });
  expect(
    await screen.findByRole("heading", { name: "Base game" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: /^Hold & Spin/u })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

describe("BreakdownView variable-dimension heatmap and EventInspector recorded grid", () => {
  it("renders a 6×4 PaylineHeatmap with 6-reel payline matching, dynamic viewBox, and dense attribute", async () => {
    const draft6x4 = resizeDraftDimensions(decodeLinesDraft(orchardLines), {
      reels: 6,
      rows: 4,
    });
    const firstLine = activeLines(draft6x4.lines)[0]!;
    const report = makeBreakdown(firstLine.id);
    vi.spyOn(breakdownModule, "loadBreakdown").mockResolvedValue(report);

    const breakdownSelection: BreakdownSelectionState = {
      dimension: "paylines",
      selectedSymbol: null,
      selectedLine: firstLine.id,
      selectedFeature: null,
      selectedPoolRange: 0,
      reference: undefined,
    };

    render(
      <InspectorScope>
        <BreakdownView
          view="Symbols & Lines"
          analysis={analysis}
          selection={selection}
          draft={draft6x4}
          payout=""
          selectPayout={() => undefined}
          breakdownSelection={breakdownSelection}
          onBreakdownSelectionChange={() => undefined}
          onInspectorStateChange={() => undefined}
        />
      </InspectorScope>,
    );

    expect(
      await screen.findByRole("button", { name: /^Awards$/u }),
    ).toBeInTheDocument();

    const heatmap = await screen.findByRole("img", {
      name: "6 by 4 payline contribution heatmap",
    });
    expect(heatmap).toHaveAttribute("data-dense", "true");
    expect(heatmap.style.getPropertyValue("--grid-reels")).toBe("6");
    expect(heatmap.style.getPropertyValue("--grid-rows")).toBe("4");
    expect(heatmap.querySelectorAll(".analysis-linegrid-cell")).toHaveLength(
      24,
    );
    const svg = heatmap.querySelector("svg.analysis-linegrid-svg");
    expect(svg).toHaveAttribute("viewBox", "0 0 600 400");
    expect(
      screen.getByText("Each position adds up the lines that cross it."),
    ).toBeInTheDocument();

    const inspectorState: BreakdownInspectorState = {
      view: "Symbols & Lines",
      payout: "",
      report,
      selection: breakdownSelection,
    };
    render(
      <BreakdownInspector
        state={inspectorState}
        analysis={analysis}
        selection={selection}
        draft={draft6x4}
        onDimensionChange={() => undefined}
        onClearEvent={() => undefined}
        onOpenCompare={() => undefined}
        onInspectPayouts={() => undefined}
      />,
    );
    expect(screen.getByText("Rows, reel 1 to 6")).toBeInTheDocument();
  });

  it("renders inactive staggered layout cells in both PaylineHeatmap and EventInspector recorded grid", async () => {
    const staggered = resizeDraftDimensions(
      decodeLinesDraft(orchardLines),
      { reels: 5, rows: 5 },
      { heights: [3, 4, 5, 4, 3], inactive: [[2, 0]] },
    );
    const { mathHash } = await resolveLines(linesAuthoringJson(staggered));
    const staggeredAnalysis = makeAnalysis(mathHash);
    const firstLine = activeLines(staggered.lines)[0]!;
    const report = makeBreakdown(firstLine.id);
    vi.spyOn(breakdownModule, "loadBreakdown").mockResolvedValue(report);
    vi.spyOn(breakdownModule, "readRecordedRound").mockResolvedValue([
      {
        sequence: 0,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: { kind: "round-started", dimensions: { reels: 5, rows: 5 } },
      },
      {
        sequence: 1,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: { kind: "spin-started" },
      },
      {
        sequence: 2,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: {
          kind: "grid-revealed",
          stops: [0, 0, 0, 0, 0],
          columns: [
            ["cherry", "lemon", "bell", null, null],
            ["lemon", "bell", "cherry", "diamond", null],
            [null, "bell", null, "cherry", "seven"],
            ["diamond", "cherry", "lemon", "bell", null],
            ["seven", "lemon", "cherry", null, null],
          ],
        },
      },
    ]);

    const breakdownSelection: BreakdownSelectionState = {
      dimension: "paylines",
      selectedSymbol: null,
      selectedLine: firstLine.id,
      selectedFeature: null,
      selectedPoolRange: 0,
      reference: { ordinal: 2, sequence: 2 },
    };

    render(
      <InspectorScope>
        <BreakdownView
          view="Symbols & Lines"
          analysis={staggeredAnalysis}
          selection={selection}
          draft={staggered}
          payout=""
          selectPayout={() => undefined}
          breakdownSelection={breakdownSelection}
          onBreakdownSelectionChange={() => undefined}
          onInspectorStateChange={() => undefined}
        />
        <BreakdownInspector
          state={{
            view: "Symbols & Lines",
            payout: "",
            report,
            selection: breakdownSelection,
          }}
          analysis={staggeredAnalysis}
          selection={selection}
          draft={staggered}
          onDimensionChange={() => undefined}
          onClearEvent={() => undefined}
          onOpenCompare={() => undefined}
          onInspectPayouts={() => undefined}
        />
      </InspectorScope>,
    );

    const heatmap = await screen.findByRole("img", {
      name: "5 by 5 payline contribution heatmap",
    });
    // 25 cells - 18 active ([3,4,5,4,3] minus [2,0]) = 7 inactive slots
    expect(heatmap.querySelectorAll('[data-inactive="true"]')).toHaveLength(7);

    const eventTable = await waitFor(() =>
      screen.getByRole("table", { name: "Recorded grid" }),
    );
    expect(eventTable).toHaveAttribute("data-dense", "true");
    expect(eventTable.closest(".analysis-event-grid-wrap")).not.toBeNull();

    // 7 inactive layout slots vs 1 active empty cell ([2,2])
    await waitFor(() => {
      const inactiveCells = within(eventTable).getAllByRole("cell", {
        name: "Inactive cell",
      });
      expect(inactiveCells).toHaveLength(7);
      for (const cell of inactiveCells) {
        expect(cell).toHaveClass("is-inactive");
        expect(cell).toHaveAttribute("data-inactive", "true");
      }
    });

    const activeEmptyCells = eventTable.querySelectorAll('[data-empty="true"]');
    expect(activeEmptyCells).toHaveLength(1);
    expect(activeEmptyCells[0]).toHaveTextContent("—");
  });

  it("omits live draft layout masking in EventInspector when the live draft diverges from the inspected run", async () => {
    const staggered = resizeDraftDimensions(
      decodeLinesDraft(orchardLines),
      { reels: 5, rows: 5 },
      { heights: [3, 4, 5, 4, 3], inactive: [[2, 0]] },
    );
    const firstLine = activeLines(staggered.lines)[0]!;
    const report = makeBreakdown(firstLine.id);
    // `analysis` uses synthetic snapshotHash ("c".repeat(64)), diverging from `staggered`.
    vi.spyOn(breakdownModule, "readRecordedRound").mockResolvedValue([
      {
        sequence: 0,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: { kind: "round-started", dimensions: { reels: 5, rows: 5 } },
      },
      {
        sequence: 1,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: { kind: "spin-started" },
      },
      {
        sequence: 2,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: {
          kind: "grid-transformed",
          action: "lock-coins",
          operation: "lock",
          drawSequences: [],
          positions: [
            [0, 4],
            [1, 4],
          ],
          held: [
            [0, 4],
            [1, 4],
          ],
          before: [
            ["cherry", "lemon", "bell", "diamond", null],
            ["lemon", "bell", "cherry", "diamond", "coin"],
            [null, "bell", "lemon", "cherry", "seven"],
            ["diamond", "cherry", "lemon", "bell", "seven"],
            ["seven", "lemon", "cherry", "bell", "lemon"],
          ],
          after: [
            ["cherry", "lemon", "bell", "diamond", null],
            ["lemon", "bell", "cherry", "diamond", "coin"],
            [null, "bell", "lemon", "cherry", "seven"],
            ["diamond", "cherry", "lemon", "bell", "seven"],
            ["seven", "lemon", "cherry", "bell", "lemon"],
          ],
          lockedValues: [
            [[0, 4], 5_000_000n],
            [[1, 4], 2_000_000n],
          ],
          collected: 0n,
        },
      },
    ]);

    const breakdownSelection: BreakdownSelectionState = {
      dimension: "paylines",
      selectedSymbol: null,
      selectedLine: firstLine.id,
      selectedFeature: null,
      selectedPoolRange: 0,
      reference: { ordinal: 2, sequence: 2 },
    };

    const resolveSpy = vi.spyOn(resolutionModule, "resolveLines");
    render(
      <BreakdownInspector
        state={{
          view: "Symbols & Lines",
          payout: "",
          report,
          selection: breakdownSelection,
        }}
        analysis={analysis}
        selection={selection}
        draft={staggered}
        onDimensionChange={() => undefined}
        onClearEvent={() => undefined}
        onOpenCompare={() => undefined}
        onInspectPayouts={() => undefined}
      />,
    );

    const eventTable = await waitFor(() =>
      screen.getByRole("table", { name: "Recorded grid" }),
    );
    // Wait for BreakdownInspector's own resolveLines check to settle, then verify zero cells are masked.
    await waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(1));
    await act(async () => {
      await resolveSpy.mock.results[0]?.value;
    });
    expect(eventTable.querySelectorAll('[data-inactive="true"]')).toHaveLength(
      0,
    );
    expect(
      within(eventTable).getByRole("cell", { name: "Coin 5×" }),
    ).toBeInTheDocument();
    expect(
      within(eventTable).getByRole("cell", { name: "Coin 2×" }),
    ).toBeInTheDocument();
    // Active empty cell [2, 0] and locked-only null cell [0, 4] both stay unmasked.
    expect(eventTable.querySelectorAll('[data-empty="true"]')).toHaveLength(2);
    // Recorded non-null symbol at [0, 3] (inactive in live staggered draft) is preserved.
    const row3Cells = within(eventTable).getAllByRole("row")[3]!.children;
    expect(row3Cells[0]).toHaveAccessibleName("Diamond");
  });

  it("never masks recorded non-null symbols or locked values at inactive coordinates in EventInspector", async () => {
    const staggered = resizeDraftDimensions(
      decodeLinesDraft(orchardLines),
      { reels: 5, rows: 5 },
      { heights: [3, 4, 5, 4, 3], inactive: [[2, 0]] },
    );
    const { mathHash } = await resolveLines(linesAuthoringJson(staggered));
    const matchingAnalysis = makeAnalysis(mathHash);
    const firstLine = activeLines(staggered.lines)[0]!;
    const report = makeBreakdown(firstLine.id);

    vi.spyOn(breakdownModule, "readRecordedRound").mockResolvedValue([
      {
        sequence: 0,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: { kind: "round-started", dimensions: { reels: 5, rows: 5 } },
      },
      {
        sequence: 1,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: { kind: "spin-started" },
      },
      {
        sequence: 2,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: {
          kind: "grid-transformed",
          action: "lock-coins",
          operation: "lock",
          drawSequences: [],
          positions: [[0, 4]],
          held: [[0, 4]],
          before: [
            ["cherry", "lemon", "bell", "diamond", null],
            ["lemon", "bell", "cherry", "diamond", null],
            [null, "bell", "lemon", "cherry", "seven"],
            ["diamond", "cherry", "lemon", "bell", null],
            ["seven", "lemon", "cherry", null, null],
          ],
          after: [
            ["cherry", "lemon", "bell", "diamond", null],
            ["lemon", "bell", "cherry", "diamond", null],
            [null, "bell", "lemon", "cherry", "seven"],
            ["diamond", "cherry", "lemon", "bell", null],
            ["seven", "lemon", "cherry", null, null],
          ],
          lockedValues: [[[0, 4], 5_000_000n]],
          collected: 0n,
        },
      },
    ]);

    const breakdownSelection: BreakdownSelectionState = {
      dimension: "paylines",
      selectedSymbol: null,
      selectedLine: firstLine.id,
      selectedFeature: null,
      selectedPoolRange: 0,
      reference: { ordinal: 2, sequence: 2 },
    };

    render(
      <BreakdownInspector
        state={{
          view: "Symbols & Lines",
          payout: "",
          report,
          selection: breakdownSelection,
        }}
        analysis={matchingAnalysis}
        selection={selection}
        draft={staggered}
        onDimensionChange={() => undefined}
        onClearEvent={() => undefined}
        onOpenCompare={() => undefined}
        onInspectPayouts={() => undefined}
      />,
    );

    const eventTable = await waitFor(() =>
      screen.getByRole("table", { name: "Recorded grid" }),
    );
    // 7 layout-inactive coordinates minus [0,3] (non-null "diamond") and [0,4] (locked 5×) = 5 inactive cells.
    await waitFor(() => {
      expect(
        within(eventTable).getAllByRole("cell", { name: "Inactive cell" }),
      ).toHaveLength(5);
    });
    const rows = within(eventTable).getAllByRole("row");
    expect(rows[3]!.children[0]).toHaveAccessibleName("Diamond");
    expect(rows[3]!.children[0]).not.toHaveAttribute("data-inactive");
    expect(rows[4]!.children[0]).toHaveAccessibleName("Coin 5×");
    expect(rows[4]!.children[0]).not.toHaveAttribute("data-inactive");
  });

  it("does not apply layout masking when recorded grid column count differs from layout.heights.length", async () => {
    const staggered = resizeDraftDimensions(
      decodeLinesDraft(orchardLines),
      { reels: 5, rows: 5 },
      { heights: [3, 4, 5, 4, 3], inactive: [[2, 0]] },
    );
    const { mathHash } = await resolveLines(linesAuthoringJson(staggered));
    const matchingAnalysis = makeAnalysis(mathHash);
    const firstLine = activeLines(staggered.lines)[0]!;
    const report = makeBreakdown(firstLine.id);

    vi.spyOn(breakdownModule, "readRecordedRound").mockResolvedValue([
      {
        sequence: 0,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: { kind: "round-started", dimensions: { reels: 6, rows: 5 } },
      },
      {
        sequence: 1,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: { kind: "spin-started" },
      },
      {
        sequence: 2,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: {
          kind: "grid-revealed",
          stops: [0, 0, 0, 0, 0, 0],
          columns: [
            ["cherry", "lemon", "bell", null, null],
            ["lemon", "bell", "cherry", "diamond", null],
            [null, "bell", "lemon", "cherry", "seven"],
            ["diamond", "cherry", "lemon", "bell", null],
            ["seven", "lemon", "cherry", null, null],
            ["cherry", "bell", "lemon", "diamond", null],
          ],
        },
      },
    ]);

    const breakdownSelection: BreakdownSelectionState = {
      dimension: "paylines",
      selectedSymbol: null,
      selectedLine: firstLine.id,
      selectedFeature: null,
      selectedPoolRange: 0,
      reference: { ordinal: 2, sequence: 2 },
    };

    const resolveSpy = vi.spyOn(resolutionModule, "resolveLines");
    render(
      <BreakdownInspector
        state={{
          view: "Symbols & Lines",
          payout: "",
          report,
          selection: breakdownSelection,
        }}
        analysis={matchingAnalysis}
        selection={selection}
        draft={staggered}
        onDimensionChange={() => undefined}
        onClearEvent={() => undefined}
        onOpenCompare={() => undefined}
        onInspectPayouts={() => undefined}
      />,
    );

    const eventTable = await waitFor(() =>
      screen.getByRole("table", { name: "Recorded grid" }),
    );
    // Wait for BreakdownInspector to forward the matching 5-reel layout before asserting colCount guard.
    await waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(1));
    await act(async () => {
      await resolveSpy.mock.results[0]?.value;
    });
    expect(eventTable.querySelectorAll('[data-inactive="true"]')).toHaveLength(
      0,
    );
    expect(eventTable.querySelectorAll('[data-empty="true"]')).toHaveLength(8);
  });

  it("does not apply layout masking when layout reel heights exceed the recorded grid row count", async () => {
    const staggered = resizeDraftDimensions(
      decodeLinesDraft(orchardLines),
      { reels: 5, rows: 5 },
      { heights: [3, 4, 5, 4, 3], inactive: [[2, 0]] },
    );
    const { mathHash } = await resolveLines(linesAuthoringJson(staggered));
    const matchingAnalysis = makeAnalysis(mathHash);
    const firstLine = activeLines(staggered.lines)[0]!;
    const report = makeBreakdown(firstLine.id);

    vi.spyOn(breakdownModule, "readRecordedRound").mockResolvedValue([
      {
        sequence: 0,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: { kind: "round-started", dimensions: { reels: 5, rows: 3 } },
      },
      {
        sequence: 1,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: { kind: "spin-started" },
      },
      {
        sequence: 2,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: {
          kind: "grid-revealed",
          stops: [0, 0, 0, 0, 0],
          columns: [
            ["cherry", "lemon", "bell"],
            ["lemon", "bell", "cherry"],
            [null, "bell", "lemon"],
            ["diamond", "cherry", "lemon"],
            ["seven", "lemon", "cherry"],
          ],
        },
      },
    ]);

    const breakdownSelection: BreakdownSelectionState = {
      dimension: "paylines",
      selectedSymbol: null,
      selectedLine: firstLine.id,
      selectedFeature: null,
      selectedPoolRange: 0,
      reference: { ordinal: 2, sequence: 2 },
    };

    const resolveSpy = vi.spyOn(resolutionModule, "resolveLines");
    render(
      <BreakdownInspector
        state={{
          view: "Symbols & Lines",
          payout: "",
          report,
          selection: breakdownSelection,
        }}
        analysis={matchingAnalysis}
        selection={selection}
        draft={staggered}
        onDimensionChange={() => undefined}
        onClearEvent={() => undefined}
        onOpenCompare={() => undefined}
        onInspectPayouts={() => undefined}
      />,
    );

    const eventTable = await waitFor(() =>
      screen.getByRole("table", { name: "Recorded grid" }),
    );
    // Wait for BreakdownInspector to forward the matching 5×5 staggered layout before asserting row-bounds guard.
    await waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(1));
    await act(async () => {
      await resolveSpy.mock.results[0]?.value;
    });
    expect(eventTable.querySelectorAll('[data-inactive="true"]')).toHaveLength(
      0,
    );
    const row0Cells = within(eventTable).getAllByRole("row")[0]!.children;
    expect(row0Cells[2]).toHaveAttribute("data-empty", "true");
    expect(row0Cells[2]).not.toHaveAttribute("data-inactive");
    expect(eventTable.querySelectorAll('[data-empty="true"]')).toHaveLength(1);
  });
});

const sharedLine = "Figures count all paid rounds.";
const rounded = { numerator: 1n, denominator: 250n };

function renderBreakdown(
  view: "Symbols & Lines" | "Features" | "Pool Diversity",
  selection_: Partial<BreakdownSelectionState> = {},
  payout = "",
) {
  function Harness() {
    const [inspector, setInspector] = useState<BreakdownInspectorState | null>(
      null,
    );
    const [selected, setSelected] = useState<BreakdownSelectionState>({
      dimension: "symbols",
      selectedSymbol: null,
      selectedLine: null,
      selectedFeature: null,
      selectedPoolRange: 0,
      reference: undefined,
      ...selection_,
    });
    return (
      <InspectorScope>
        <BreakdownView
          view={view}
          analysis={analysis}
          selection={selection}
          draft={decodeLinesDraft(orchardLines)}
          payout={payout}
          selectPayout={noop}
          breakdownSelection={selected}
          onBreakdownSelectionChange={setSelected}
          onInspectorStateChange={setInspector}
        />
        <aside aria-label="Inspector">
          <BreakdownInspector
            state={inspector}
            analysis={analysis}
            selection={selection}
            draft={decodeLinesDraft(orchardLines)}
            onDimensionChange={noop}
            onClearEvent={noop}
            onOpenCompare={noop}
            onInspectPayouts={noop}
          />
        </aside>
      </InspectorScope>
    );
  }
  render(<Harness />);
  return screen.getByRole("region", { name: view });
}

/** The footer of the view's last panel. */
async function lastFooter(stage: HTMLElement) {
  await waitFor(() =>
    expect(stage.querySelector(".breakdown-skeleton, .ui-skeleton")).toBeNull(),
  );
  return stage.lastElementChild?.querySelector(":scope > .ui-panel-footer");
}

const featureReport = () => {
  const report = makeBreakdown("middle");
  return {
    ...report,
    features: [
      {
        path: ["base", "free-spins"],
        entryProbability: rounded,
        visitsPerRound: rounded,
        retriggersPerRound: rounded,
        resetsPerRound: { numerator: 0n, denominator: 1n },
        rtp: report.creditedRtp,
        entries: [],
        retriggers: [],
        resets: [],
      },
    ],
  };
};

it.each([
  {
    name: "symbols",
    view: "Symbols & Lines",
    selected: {},
    note: "Each credit is assigned once",
  },
  {
    name: "paylines",
    view: "Symbols & Lines",
    selected: { dimension: "paylines" },
    note: "Each position adds up the lines that cross it.",
  },
  {
    name: "awards",
    view: "Symbols & Lines",
    selected: { dimension: "awards" },
    note: "",
  },
  {
    name: "features",
    view: "Features",
    selected: {},
    note: "Entry rate counts each paid round once.",
  },
  {
    name: "no features",
    view: "Features",
    selected: {},
    note: "Entry rate counts each paid round once.",
    empty: true,
  },
  {
    name: "no line awards",
    view: "Symbols & Lines",
    selected: { dimension: "paylines" },
    note: "",
    empty: true,
  },
  {
    name: "pool ranges",
    view: "Pool Diversity",
    selected: {},
    note: "Different seeds can reveal the same grids.",
  },
  {
    name: "experiences",
    view: "Pool Diversity",
    selected: { poolView: "experiences" },
    note: "Different seeds can reveal the same grids.",
  },
  {
    name: "natural play without a payout",
    view: "Pool Diversity",
    selected: { poolView: "natural" },
    note: "",
  },
] as const)(
  "ends $name in a panel footer with its notes",
  async ({ name, view, selected, note, ...rest }) => {
    vi.spyOn(breakdownModule, "loadBreakdown").mockResolvedValue(
      name === "features"
        ? featureReport()
        : "empty" in rest
          ? { ...makeBreakdown("middle"), awards: [] }
          : makeBreakdown("middle"),
    );
    const stage = renderBreakdown(view, selected);
    // The loading panel's footer holds the shared line too, so wait for both.
    await waitFor(async () => {
      const found = await lastFooter(stage);
      expect(found).toHaveTextContent(sharedLine);
      expect(found).toHaveTextContent(note || sharedLine);
    });
    expect(stage.querySelector(".breakdown-footnote")).toBeNull();
  },
);

it("holds the shared line in a loading panel and leaves an error panel without a footer", async () => {
  vi.spyOn(breakdownModule, "loadBreakdown").mockReturnValue(
    new Promise(() => {}),
  );
  const stage = renderBreakdown("Features");
  expect(
    stage.lastElementChild?.querySelector(":scope > .ui-panel-footer"),
  ).toHaveTextContent(sharedLine);
  vi.spyOn(breakdownModule, "loadBreakdown").mockRejectedValue(
    new Error("No breakdown."),
  );
  cleanup();
  const failed = renderBreakdown("Features");
  await within(failed).findByText("Could not read this breakdown");
  expect(failed.querySelector(".ui-panel-footer")).toBeNull();
});

it.each([
  { matching: 0, name: "none match" },
  { matching: 82, name: "draws match" },
])(
  "splits Natural play into its own panels when $name",
  async ({ matching }) => {
    vi.spyOn(breakdownModule, "loadBreakdown").mockResolvedValue(
      makeBreakdown("middle"),
    );
    vi.spyOn(breakdownModule, "loadComparison").mockResolvedValue({
      repeat: { observed: matching ? 4100 : null, current: 3300 },
      matching,
      attempted: 1024,
      minimumMatches: 30,
      rows: matching
        ? [
            {
              family: "multiline",
              label: "multiline",
              observed: 10,
              current: 1,
            },
          ]
        : [],
      evaluatorUnclassified: 0,
      ledgerTruncated: 0,
      unallocatable: 0,
      retainedTruncated: 0,
    } as unknown as Awaited<ReturnType<typeof breakdownModule.loadComparison>>);
    const stage = renderBreakdown(
      "Pool Diversity",
      { poolView: "natural" },
      cap,
    );
    const user = userEvent.setup();
    const before = await screen.findByRole("button", {
      name: "Compare natural draws",
    });
    expect(await lastFooter(stage)).toHaveTextContent(sharedLine);
    await user.click(before);
    await within(stage).findByText("Natural matches");
    const figures = stage.querySelector(".breakdown-natural-figures")!;
    const footer = figures.querySelector(".ui-panel-footer");
    expect(footer).toHaveTextContent(
      "The first two figures are the chance that two draws show the same experience within this payout. Natural figures are estimates.",
    );
    expect(figures).not.toHaveClass("breakdown-panel");
    if (matching) {
      expect(footer).not.toHaveTextContent(sharedLine);
      const last = await lastFooter(stage);
      expect(last).toHaveTextContent(
        "The characteristics overlap, so they do not add up.",
      );
      expect(last).toHaveTextContent(sharedLine);
    } else {
      expect(footer).toHaveTextContent(sharedLine);
      expect(stage).not.toHaveTextContent("characteristics overlap");
    }
  },
);

it("opens an exact fraction and an identifier by mouse, Enter and Space", async () => {
  vi.spyOn(breakdownModule, "loadBreakdown").mockResolvedValue(featureReport());
  renderBreakdown("Features", {
    selectedFeature: JSON.stringify(["base", "free-spins"]),
  });
  const user = userEvent.setup();
  const inspector = screen.getByRole("complementary", { name: "Inspector" });
  const toggle = await within(inspector).findByRole("button", {
    name: "Free Spins, identifier",
  });
  expect(within(inspector).queryByText("base › free-spins")).toBeNull();
  await user.click(toggle);
  expect(within(inspector).getByText("base › free-spins")).toBeVisible();
  toggle.focus();
  await user.keyboard("{Enter}");
  expect(within(inspector).queryByText("base › free-spins")).toBeNull();
  await user.keyboard(" ");
  expect(within(inspector).getByText("base › free-spins")).toBeVisible();

  const exact = within(inspector).getAllByRole("button", {
    name: "0.00, rounded from a nonzero value, exact fraction",
  })[0]!;
  // The figure is text beside its button, on one line with it.
  expect(exact.parentElement).toHaveClass("breakdown-exact");
  expect(exact.parentElement).toHaveTextContent(/^0\.00\*$/u);
  await user.click(exact);
  expect(within(exact.parentElement!).getByText("1/250")).toBeVisible();
  exact.focus();
  await user.keyboard("{Enter}");
  expect(within(exact.parentElement!).queryByText("1/250")).toBeNull();
  await user.keyboard(" ");
  expect(within(exact.parentElement!).getByText("1/250")).toBeVisible();
});
