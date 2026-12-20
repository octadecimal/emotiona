import {
  act,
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
