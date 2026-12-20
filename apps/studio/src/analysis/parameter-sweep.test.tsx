import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GenerationSelectionProvider } from "../runs/selection";
import { classicWinRules } from "../round-contract/win-rules";
import { createStudioDraft, signal, useStudioValue } from "../model/draft";
import {
  StageInspectorHostProvider,
  StageInspectorPortalHosts,
  StageInspectorScopeProvider,
  useStageInspectorHost,
} from "../stage-kit/inspector-slot";
import {
  decodeLinesDraft,
  defaultHoldSpinGridEffects,
  type LinesDraft,
} from "../model/lines-draft";
import { analyzeActionState } from "../model/analyze-actions";
import { orchardLines } from "../model/lines-starter";
import { resolveModeDraft } from "../model/mode-overrides";

vi.mock("../runs/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../runs/client")>();
  return {
    ...actual,
    requireGenerationOwner: vi.fn(() => Promise.resolve(undefined)),
  };
});

vi.mock("./sweep-jobs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./sweep-jobs")>();
  return {
    ...actual,
    runSweepPoint: vi.fn(),
  };
});

import {
  finalFeatureEntryValue,
  ParameterSweep,
  ParameterSweepInspector,
  resolveFeatureContext,
  type ParameterSweepInspectorState,
} from "./parameter-sweep";
import { sweepParameters } from "./sweep";
import { runSweepPoint, type PointResult } from "./sweep-jobs";

const OWNER = "tester";
const noop = () => {};

function evaluator8DualFeatureDraft(): LinesDraft {
  return decodeLinesDraft({
    ...orchardLines,
    winRules: {
      ...classicWinRules,
      rules: [
        ...classicWinRules.rules,
        {
          id: "scatter-bonus",
          kind: "scatter",
          direction: "left-to-right",
          minimum: 3,
          priority: 10,
          exclusive: false,
          overlap: true,
          within: "highest",
          symbols: ["star"],
          awards: [{ count: 3, amount: "2000000" }],
        },
      ],
    },
    freeSpins: {
      modeId: "free-spins",
      symbolId: "star",
      entryThreshold: 3,
      retriggerThreshold: 3,
      initialSpins: 8,
      retriggerSpins: 4,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    holdSpin: {
      modeId: "hold-spin",
      priority: 50,
      symbolId: "diamond",
      entryThreshold: 4,
      initialSpins: 3,
      carryTriggerHolds: true,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    gridEffects: {
      repeat: "cascade",
      limit: 3,
      refill: [
        ["cherry", 10],
        ["lemon", 11],
        ["star", 3],
      ],
      actions: [
        {
          id: "clear-win",
          kind: "remove",
          select: { kind: "symbol", id: "cherry" },
        },
      ],
    },
    modeOverrides: {
      "hold-spin": {
        gridEffects: defaultHoldSpinGridEffects("diamond"),
      },
    },
  });
}

function singleFeatureDraft(): LinesDraft {
  return decodeLinesDraft({
    ...orchardLines,
    winRules: classicWinRules,
    freeSpins: {
      modeId: "free-spins",
      symbolId: "star",
      entryThreshold: 3,
      retriggerThreshold: 3,
      initialSpins: 8,
      retriggerSpins: 4,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
  });
}

function SweepAction({
  draft,
}: {
  draft: ReturnType<typeof createStudioDraft<LinesDraft>>;
}) {
  const { views } = useStudioValue(analyzeActionState(draft));
  const action = views?.["Parameter Sweep"]?.primary;
  return (
    action && (
      <button type="button" disabled={action.disabled} onClick={action.onClick}>
        {action.label}
      </button>
    )
  );
}

function SweepHarness({
  draft,
  onState,
  onOpenInspector = noop,
}: {
  draft: ReturnType<typeof createStudioDraft<LinesDraft>>;
  onState?: (state: ParameterSweepInspectorState) => void;
  onOpenInspector?: () => void;
}) {
  const host = useStageInspectorHost(noop, noop);
  return (
    <GenerationSelectionProvider owner={OWNER} storage="memory">
      <StageInspectorHostProvider store={host.store}>
        <StageInspectorScopeProvider
          stageId="analyze"
          active
          openInspector={onOpenInspector}
          closeInspector={noop}
        >
          <SweepAction draft={draft} />
          <ParameterSweep
            draft={draft}
            owner={OWNER}
            {...(onState ? { onInspectorStateChange: onState } : {})}
          />
        </StageInspectorScopeProvider>
        <StageInspectorPortalHosts
          stages={["analyze"]}
          activeStage="analyze"
          available
          setStageHost={host.setStageHost}
        />
      </StageInspectorHostProvider>
    </GenerationSelectionProvider>
  );
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("ParameterSweep workbench UI", () => {
  it.each([false, true])(
    "preserves the result setup after edits and a mode switch (phone: %s)",
    async (phone) => {
      vi.stubGlobal("matchMedia", () => ({
        matches: phone,
        addEventListener: noop,
        removeEventListener: noop,
      }));
      const user = userEvent.setup();
      const draft = createStudioDraft(
        evaluator8DualFeatureDraft(),
        decodeLinesDraft,
        "base",
      );
      vi.mocked(runSweepPoint).mockImplementation(({ point }) =>
        Promise.resolve({
          ...point,
          status: "succeeded",
          resultDigest: "d".repeat(64),
        }),
      );
      render(<SweepHarness draft={draft} />);
      const parameter = screen.getByRole("combobox", { name: "Parameter" });
      await user.selectOptions(parameter, "free-spins:multiplierIncrement");
      await user.click(screen.getByRole("button", { name: "Run sweep" }));
      await screen.findByText("Sweep finished.");
      if (phone) await user.click(screen.getByRole("button", { name: "Edit" }));
      await user.clear(screen.getByRole("textbox", { name: /Upper bound/u }));
      await user.type(
        screen.getByRole("textbox", { name: /Upper bound/u }),
        "2",
      );
      expect(
        screen.getByRole("group", { name: "Displayed sweep" }),
      ).toHaveTextContent("0× to 1×");
      await user.selectOptions(parameter, "grid-effects:limit");
      await user.selectOptions(
        screen.getByRole("combobox", { name: "Mode" }),
        "free-spins",
      );
      await user.click(screen.getByRole("button", { name: "Done editing" }));
      expect(
        screen.getByRole("group", { name: "Displayed sweep" }),
      ).toHaveTextContent("Free Spins · Multiplier increment");
      expect(
        screen.getByRole("group", { name: "Next sweep" }),
      ).toHaveTextContent("Grid Effects · Cascade limit");
      expect(
        screen.getByRole("group", { name: "Next sweep" }),
      ).toHaveTextContent("Free Spins");
      await user.click(screen.getByRole("button", { name: "Run next sweep" }));
      await waitFor(() =>
        expect(screen.getByRole("table")).toHaveTextContent(
          "Grid Effects · Cascade limit",
        ),
      );
    },
  );

  it("shows rejected point evidence and refusal outside disclosures", async () => {
    const user = userEvent.setup();
    const draft = createStudioDraft(
      evaluator8DualFeatureDraft(),
      decodeLinesDraft,
      "base",
    );
    vi.mocked(runSweepPoint).mockImplementation(({ point, index }) =>
      Promise.resolve(
        index === 1
          ? {
              ...point,
              status: "rejected",
              issue: "The payout plan is infeasible.",
            }
          : { ...point, status: "succeeded" },
      ),
    );
    render(<SweepHarness draft={draft} />);
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Parameter" }),
      "grid-effects:limit",
    );

    await user.click(
      within(screen.getByRole("group", { name: "Points" })).getByRole(
        "button",
        { name: "3" },
      ),
    );
    await user.click(screen.getByRole("button", { name: "Run sweep" }));
    await screen.findByText("Sweep finished.");
    const point = screen.getByRole("button", { name: /^Center /u });
    const row = point.closest("tr")!;
    expect(
      within(row).getByText("The payout plan is infeasible."),
    ).toBeVisible();
    await user.click(point);
    expect(screen.getByText("This point was rejected.")).toBeVisible();
  });

  it("places the initial form before the sweep explanation", () => {
    const draft = createStudioDraft(
      evaluator8DualFeatureDraft(),
      decodeLinesDraft,
      "base",
    );
    render(<SweepHarness draft={draft} />);
    expect(
      screen
        .getByRole("group", { name: "Sweep settings" })
        .compareDocumentPosition(
          screen.getByText("See what one setting does"),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("groups parameters by family, hides Mode on base-only drafts, auto-fills bounds, and shows mode override badges on Evaluator 8 drafts", async () => {
    const user = userEvent.setup();
    const baseDraft = createStudioDraft(
      decodeLinesDraft(orchardLines),
      decodeLinesDraft,
      "base",
    );
    const { unmount } = render(<SweepHarness draft={baseDraft} />);

    // Base-only draft hides Mode selector
    expect(screen.queryByRole("combobox", { name: "Mode" })).toBeNull();
    const baseSelect = screen.getByRole("combobox", { name: "Parameter" });
    expect(baseSelect.querySelectorAll("optgroup")).toHaveLength(2);
    expect(
      Array.from(baseSelect.querySelectorAll("optgroup")).map((g) => g.label),
    ).toEqual(["Paytable & Win Rules", "Weights & Reels"]);

    // Selecting a parameter auto-fills default lower and upper bounds
    const cherryParam = sweepParameters(baseDraft.revision.get().value).find(
      (p) => p.kind === "paytable-award" && p.symbolId === "cherry",
    )!;
    await user.selectOptions(baseSelect, cherryParam.key);
    expect(screen.getByRole("textbox", { name: /Lower bound/i })).toHaveValue(
      cherryParam.defaultLower,
    );
    expect(screen.getByRole("textbox", { name: /Upper bound/i })).toHaveValue(
      cherryParam.defaultUpper,
    );
    unmount();

    // Multi-feature Evaluator 8 draft shows Mode selector and all 5 parameter families
    const e8Draft = createStudioDraft(
      evaluator8DualFeatureDraft(),
      decodeLinesDraft,
      "base",
    );
    render(<SweepHarness draft={e8Draft} />);
    const modeSelect = screen.getByRole("combobox", { name: "Mode" });
    expect(modeSelect).toHaveValue("base");

    const paramSelect = screen.getByRole("combobox", { name: "Parameter" });
    expect(
      Array.from(paramSelect.querySelectorAll("optgroup")).map((g) => g.label),
    ).toEqual([
      "Paytable & Win Rules",
      "Weights & Reels",
      "Free Spins",
      "Hold & Spin",
      "Grid Effects",
    ]);

    // Switching Mode to Free Spins syncs draft.mode and displays override badge for inherited paytable
    await user.selectOptions(modeSelect, "free-spins");
    expect(e8Draft.mode.get()).toBe("free-spins");

    const fsPaytableParam = sweepParameters(
      e8Draft.revision.get().value,
      "free-spins",
    ).find((p) => p.kind === "paytable-award")!;
    await user.selectOptions(paramSelect, fsPaytableParam.key);
    expect(
      screen.getByText("Sweeps Free Spins override only; Base stays unchanged"),
    ).toBeVisible();
  });

  it("shows deduplication notice, seed cost, CRN note, and timeout notice in preview", async () => {
    const user = userEvent.setup();
    const e8Draft = createStudioDraft(
      evaluator8DualFeatureDraft(),
      decodeLinesDraft,
      "base",
    );
    render(<SweepHarness draft={e8Draft} />);

    const paramSelect = screen.getByRole("combobox", { name: "Parameter" });
    await user.selectOptions(paramSelect, "free-spins:multiplierIncrement");
    await user.click(
      within(screen.getByRole("group", { name: "Points" })).getByRole(
        "button",
        { name: "7" },
      ),
    );
    const lowerInput = screen.getByRole("textbox", { name: /Lower bound/i });
    const upperInput = screen.getByRole("textbox", { name: /Upper bound/i });
    await user.clear(lowerInput);
    await user.type(lowerInput, "0");
    await user.clear(upperInput);
    await user.type(upperInput, "2");

    expect(
      screen.getByText(/Requested 7 points; bounds yield 3 distinct values/i),
    ).toBeVisible();
    expect(
      within(screen.getByRole("list", { name: "Sweep values" }))
        .getAllByRole("listitem")
        .map((point) => point.querySelector("span")?.textContent),
    ).toEqual(["+0×", "+1×", "+2×"]);
    expect(screen.getByText(/192 search seeds across 3 jobs/i)).toBeVisible();
    expect(
      screen.getByText(/Common Random Numbers sample per completed point/i),
    ).toBeVisible();
    expect(screen.getByText(/two minutes per active point/i)).toBeVisible();
  });

  it("renders sensitivity chart with 95% CI band, metric & source toggles, comparison table, and right-rail inspector deltas", async () => {
    const user = userEvent.setup();
    const e8Draft = createStudioDraft(
      evaluator8DualFeatureDraft(),
      decodeLinesDraft,
      "base",
    );
    const resultsByIndex: readonly PointResult[] = [
      {
        value: "0",
        valueLabel: "+0×",
        status: "succeeded",
        id: "1".repeat(32),
        cursor: 64,
        math: "a".repeat(64),
        inputDigest: "b".repeat(64),
        resultDigest: "c".repeat(64),
        assignedRtp: 96,
        coverage: 100,
        finalHitRate: 28,
        finalVolatility: 2.1,
        finalFeatures: [
          {
            path: ["base", "free-spins"],
            entryProbability: 6,
            visitsPerRound: 0.07,
          },
          {
            path: ["base", "hold-spin"],
            entryProbability: 4,
            visitsPerRound: 0.04,
          },
        ],
        naturalSource: "sampled",
        naturalSampleRounds: 1000,
        naturalRtp: 92.5,
        naturalRtpHalfWidth: 2.4,
        naturalHitRate: 30,
        naturalVolatility: 1.9,
        naturalFeatureEntryRate: 9.5,
      },
      {
        value: "1",
        valueLabel: "+1×",
        status: "succeeded",
        id: "2".repeat(32),
        cursor: 64,
        math: "d".repeat(64),
        inputDigest: "e".repeat(64),
        resultDigest: "f".repeat(64),
        assignedRtp: 96,
        coverage: 100,
        finalHitRate: 28.5,
        finalVolatility: 2.6,
        finalFeatures: [
          {
            path: ["base", "free-spins"],
            entryProbability: 7.5,
            visitsPerRound: 0.09,
          },
          {
            path: ["base", "hold-spin"],
            entryProbability: 4,
            visitsPerRound: 0.04,
          },
        ],
        naturalSource: "sampled",
        naturalSampleRounds: 1000,
        naturalRtp: 98.5,
        naturalRtpHalfWidth: 3.1,
        naturalHitRate: 31,
        naturalVolatility: 2.4,
        naturalFeatureEntryRate: 11,
      },
      {
        value: "2",
        valueLabel: "+2×",
        status: "succeeded",
        id: "3".repeat(32),
        cursor: 64,
        math: "7".repeat(64),
        inputDigest: "8".repeat(64),
        resultDigest: "9".repeat(64),
        assignedRtp: 96,
        coverage: 100,
        finalHitRate: 29,
        finalVolatility: 3.2,
        finalFeatures: [
          {
            path: ["base", "free-spins"],
            entryProbability: 9,
            visitsPerRound: 0.11,
          },
          {
            path: ["base", "hold-spin"],
            entryProbability: 4,
            visitsPerRound: 0.04,
          },
        ],
        naturalSource: "sampled",
        naturalSampleRounds: 1000,
        naturalRtp: 105,
        naturalRtpHalfWidth: 4.0,
        naturalHitRate: 30,
        rtpTargetDelta: 0,
        naturalVolatility: 2.9,
        naturalFeatureEntryRate: 12.5,
      },
    ];
    vi.mocked(runSweepPoint).mockImplementation(({ index }) =>
      Promise.resolve(resultsByIndex[index]!),
    );

    let latestInspectorState: ParameterSweepInspectorState | null = null;
    render(
      <SweepHarness
        draft={e8Draft}
        onState={(state) => {
          latestInspectorState = state;
        }}
      />,
    );

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Parameter" }),
      "free-spins:multiplierIncrement",
    );
    const upperInput = screen.getByRole("textbox", { name: /Upper bound/i });
    await user.clear(upperInput);
    await user.type(upperInput, "2");
    await user.click(screen.getByRole("button", { name: "Run sweep" }));

    await expect(screen.findByText("Sweep finished.")).resolves.toBeVisible();

    // Natural RTP sampled badge + 95% CI polygon band in SVG
    const metricGroup = screen.getByRole("group", {
      name: "Sweep chart metric",
    });
    expect(
      within(metricGroup).getByRole("button", {
        name: "RTP",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector("polygon.sweep-chart-band")).not.toBeNull();

    // Sensitivity comparison table lists all points and selects on click
    const table = screen.getByRole("table", { name: "Sensitivity comparison" });
    expect(within(table).getAllByRole("row")).toHaveLength(4); // header + 3 points
    const upper = within(table).getByRole("button", {
      name: "Upper +2×",
    });
    await user.click(upper);
    expect(upper).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByText("Sweep evidence", { exact: true }));
    await user.click(
      screen.getByRole("button", { name: "More sweep metrics" }),
    );
    const additionalMetrics = screen.getByRole("dialog", {
      name: "Additional sweep metrics",
    });

    // Switch to Volatility (SD): shows Natural/Final source toggle & × wager unit
    await user.click(
      within(additionalMetrics).getByRole("button", {
        name: "Volatility",
      }),
    );
    expect(
      screen.getByRole("group", {
        name: "Natural Volatility SD (sampled) by value",
      }),
    ).toBeVisible();
    const sourceGroup = screen.getByRole("group", { name: "Metric source" });
    expect(
      within(sourceGroup).getByRole("button", { name: "Natural" }),
    ).toHaveAttribute("aria-pressed", "true");
    // Natural volatility: Upper 2.9× vs Center 1.9× = +1×
    expect(screen.getByText(/\+1× vs Center/i)).toBeVisible();

    await user.click(
      within(sourceGroup).getByRole("button", { name: "Final" }),
    );
    // Final volatility: Upper 3.2× vs Center 2.1× = +1.1×
    expect(screen.getByText(/\+1\.1× vs Center/i)).toBeVisible();

    // Switch to Feature Entry while sweeping free-spins parameter on dual-feature game:
    // Natural shows Any-feature entry (sampled); Final plots Free Spins entry only (NOT 9% + 4% = 13%)
    await user.click(
      screen.getByRole("button", { name: "More sweep metrics" }),
    );
    await user.click(screen.getByRole("button", { name: "Feature entry" }));
    expect(screen.getByText(/Free Spins entry \(Final\)\s+9%/i)).toBeVisible();
    expect(screen.queryByText(/13%/u)).toBeNull();

    // Verify right-rail ParameterSweepInspector renders individual per-feature rows & deltas
    expect(latestInspectorState).not.toBeNull();
    const { container } = render(
      <ParameterSweepInspector
        state={latestInspectorState}
        draft={e8Draft.revision.get().value}
        onOpenCompare={noop}
      />,
    );
    expect(within(container).getByText("Free Spins")).toBeVisible();
    expect(within(container).getByText("Game-level")).toBeVisible();
    await user.click(within(container).getByText("Point evidence"));
    const anyFeatureRow = within(container)
      .getByText(/Any-feature entry/i)
      .closest(".analysis-kv-row");
    expect(anyFeatureRow).toHaveTextContent("12.5% (+3 pp)");
    const fsRow = within(container)
      .getByText("Final · base / free-spins")
      .closest(".analysis-kv-row");
    expect(fsRow).toHaveTextContent("9% (+3 pp)");
    const hsRow = within(container)
      .getByText("Final · base / hold-spin")
      .closest(".analysis-kv-row");
    expect(hsRow).toHaveTextContent("4% no change");
    const natRtpRow = within(container)
      .getByText(/Natural RTP/i)
      .closest(".analysis-kv-row");
    expect(natRtpRow).toHaveTextContent("+12.5 pts105.0%");
    expect(natRtpRow?.querySelector("strong")).toHaveAttribute(
      "title",
      "105% ± 4 pp",
    );
    expect(
      within(container).getByText("on target", { exact: true }),
    ).toBeVisible();
    const hitRow = within(container)
      .getByText("Natural hit rate", { exact: true })
      .closest(".analysis-kv-row");
    expect(hitRow).toHaveTextContent("no change30.0%");
    const natVolRow = within(container)
      .getByText(/Natural volatility \(SD\)/i)
      .closest(".analysis-kv-row");
    expect(natVolRow).toHaveTextContent("2.9× (+1×)");
  });

  it("adopts a child-mode inherited sweep point into an isolated override in one undoable edit", async () => {
    const user = userEvent.setup();
    const e8Draft = createStudioDraft(
      evaluator8DualFeatureDraft(),
      decodeLinesDraft,
      "free-spins",
    );
    const originalBase = e8Draft.revision.get().value.awards;

    vi.mocked(runSweepPoint).mockImplementation(({ point, index }) =>
      Promise.resolve({
        value: point.value,
        valueLabel: point.valueLabel,
        status: "succeeded",
        id: `${index}`.repeat(32),
        cursor: 64,
        math: "a".repeat(64),
        inputDigest: "b".repeat(64),
        resultDigest: "c".repeat(64),
        assignedRtp: 96,
        coverage: 100,
        finalHitRate: 25,
      }),
    );

    render(<SweepHarness draft={e8Draft} />);
    const fsPaytable = sweepParameters(
      e8Draft.revision.get().value,
      "free-spins",
    ).find((p) => p.kind === "paytable-award" && p.symbolId === "cherry")!;

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Parameter" }),
      fsPaytable.key,
    );
    await user.click(screen.getByRole("button", { name: "Run sweep" }));

    await waitFor(() =>
      expect(screen.getByText("Sweep finished.")).toBeVisible(),
    );

    await user.click(
      within(
        screen.getByRole("table", { name: "Sensitivity comparison" }),
      ).getByRole("button", { name: /^Upper /u }),
    );
    const adoptBtn = screen.getByRole("button", {
      name: `Adopt ${fsPaytable.defaultUpper}×`,
    });
    await user.click(adoptBtn);

    // Base awards stayed untouched; Free Spins now overrides paytable
    expect(e8Draft.revision.get().value.awards).toEqual(originalBase);
    expect(
      resolveModeDraft(e8Draft.revision.get().value, "free-spins").overridden
        .paytable,
    ).toBe(true);

    // Single Undo reverts cleanly back to inherited state
    e8Draft.undo();
    expect(
      resolveModeDraft(e8Draft.revision.get().value, "free-spins").overridden
        .paytable,
    ).toBe(false);
  });

  it("invalidates stale preview and resyncs bounds when draft.mode changes externally", async () => {
    const user = userEvent.setup();
    const baseDraft = evaluator8DualFeatureDraft();
    const draftWithFsGridOverride = decodeLinesDraft({
      ...baseDraft,
      modeOverrides: {
        ...baseDraft.modeOverrides,
        "free-spins": {
          gridEffects: {
            ...baseDraft.gridEffects!,
            limit: 6,
          },
        },
      },
    });
    const e8Draft = createStudioDraft(
      draftWithFsGridOverride,
      decodeLinesDraft,
      "base",
    );
    render(<SweepHarness draft={e8Draft} />);

    const baseParam = sweepParameters(
      e8Draft.revision.get().value,
      "base",
    ).find((p) => p.key === "grid-effects:limit")!;
    const fsParam = sweepParameters(
      e8Draft.revision.get().value,
      "free-spins",
    ).find((p) => p.key === "grid-effects:limit")!;
    expect(fsParam.defaultUpper).not.toBe(baseParam.defaultUpper);

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Parameter" }),
      "grid-effects:limit",
    );
    expect(screen.getByText(/search seeds across/u)).toBeVisible();

    // External top-bar mode switch via draft.setMode(...)
    act(() => {
      e8Draft.setMode("free-spins");
    });

    await waitFor(() =>
      expect(screen.getByText(/search seeds across/u)).toBeVisible(),
    );
    expect(screen.getByRole("combobox", { name: "Mode" })).toHaveValue(
      "free-spins",
    );
    expect(screen.getByRole("textbox", { name: /Lower bound/i })).toHaveValue(
      fsParam.defaultLower,
    );
    expect(screen.getByRole("textbox", { name: /Upper bound/i })).toHaveValue(
      fsParam.defaultUpper,
    );
  });

  it("disables Feature Entry chart metric on dual-feature non-feature sweeps when /sample fails while keeping per-feature inspector rows", async () => {
    const user = userEvent.setup();
    const e8Draft = createStudioDraft(
      evaluator8DualFeatureDraft(),
      decodeLinesDraft,
      "base",
    );
    vi.mocked(runSweepPoint).mockImplementation(({ point, index }) =>
      Promise.resolve({
        value: point.value,
        valueLabel: point.valueLabel,
        status: "succeeded",
        id: `${index}`.repeat(32),
        cursor: 64,
        math: "a".repeat(64),
        inputDigest: "b".repeat(64),
        resultDigest: "c".repeat(64),
        assignedRtp: 96,
        coverage: 100,
        finalHitRate: 25 + index,
        finalFeatures: [
          {
            path: ["base", "free-spins"],
            entryProbability: 6 + index,
            visitsPerRound: 0.08,
          },
          {
            path: ["base", "hold-spin"],
            entryProbability: 3,
            visitsPerRound: 0.03,
          },
        ],
        naturalSampleIssue: "Natural sampling budget exceeded.",
      }),
    );

    let latestInspectorState: ParameterSweepInspectorState | null = null;
    render(
      <SweepHarness
        draft={e8Draft}
        onState={(state) => {
          latestInspectorState = state;
        }}
      />,
    );

    const paytableParam = sweepParameters(
      e8Draft.revision.get().value,
      "base",
    ).find((p) => p.kind === "paytable-award")!;
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Parameter" }),
      paytableParam.key,
    );
    await user.click(screen.getByRole("button", { name: "Run sweep" }));

    await waitFor(() =>
      expect(screen.getByText("Sweep finished.")).toBeVisible(),
    );

    // Feature Entry chart button must be disabled because neither Natural nor Final can be plotted
    await user.click(screen.getByText("Sweep evidence", { exact: true }));
    await user.click(
      screen.getByRole("button", { name: "More sweep metrics" }),
    );
    const additionalMetrics = screen.getByRole("dialog", {
      name: "Additional sweep metrics",
    });
    expect(
      within(additionalMetrics).getByRole("button", { name: "Feature entry" }),
    ).toBeDisabled();
    const chart = screen.getByRole("group", {
      name: "Final RTP by value",
    });
    expect(within(chart).getAllByRole("button")).toHaveLength(2);

    // Right-rail inspector still displays individual per-feature rows
    expect(latestInspectorState).not.toBeNull();
    const { container } = render(
      <ParameterSweepInspector
        state={latestInspectorState}
        draft={e8Draft.revision.get().value}
        onOpenCompare={noop}
      />,
    );
    await user.click(within(container).getByText("Point evidence"));
    expect(
      within(container).getByText("Final · base / free-spins"),
    ).toBeVisible();
    expect(
      within(container).getByText("Final · base / hold-spin"),
    ).toBeVisible();
  });

  it("renders 0% and signed delta in ParameterSweepInspector when a broken-down point omits a 0-entry feature path", () => {
    const draft = evaluator8DualFeatureDraft();
    const centerPoint: PointResult = {
      value: "0",
      valueLabel: "+0×",
      status: "succeeded",
      assignedRtp: 96,
      coverage: 100,
      finalFeatures: [
        {
          path: ["base", "free-spins"],
          entryProbability: 6,
          visitsPerRound: 0.07,
        },
      ],
    };
    const zeroFeaturePoint: PointResult = {
      value: "1",
      valueLabel: "+1×",
      status: "succeeded",
      assignedRtp: 96,
      coverage: 100,
      finalFeatures: [],
    };
    const missingBreakdownPoint: PointResult = {
      value: "2",
      valueLabel: "+2×",
      status: "succeeded",
      assignedRtp: 96,
      coverage: 100,
      breakdownIssue: "Unavailable",
    };
    const baseState: ParameterSweepInspectorState = {
      parameterLabel: "Free Spins · Entry threshold",
      parameterFamily: "free-spins",
      parameterKind: "free-spins",
      modeId: "game",
      modeLabel: "Game-level",
      willOverrideSection: false,
      symbolId: "star",
      currentLabel: "3 symbols",
      increment: "1",
      unit: "symbols",
      pointCount: 3,
      budget: 64,
      rows: [centerPoint, zeroFeaturePoint, missingBreakdownPoint],
      centerIndex: 0,
      inspectedIndex: 1,
      metric: "finalRtp",
      metricSource: "final",
      isMultiFeature: true,
      hasFeatures: true,
    };

    const { container, rerender } = render(
      <ParameterSweepInspector
        state={baseState}
        draft={draft}
        onOpenCompare={noop}
      />,
    );
    const droppedRow = within(container)
      .getByText("Final · base / free-spins")
      .closest(".analysis-kv-row");
    expect(droppedRow).toHaveTextContent("0% (−6 pp)");

    // When breakdown is missing (finalFeatures === undefined), renders — with no delta
    rerender(
      <ParameterSweepInspector
        state={{ ...baseState, inspectedIndex: 2 }}
        draft={draft}
        onOpenCompare={noop}
      />,
    );
    const unavailableRow = within(container)
      .getByText("Final · base / free-spins")
      .closest(".analysis-kv-row");
    expect(unavailableRow).toHaveTextContent("Final · base / free-spins—");

    // When center dropped to 0% and inspected has 4%, renders 4% (+4 pp)
    rerender(
      <ParameterSweepInspector
        state={{
          ...baseState,
          rows: [
            zeroFeaturePoint,
            {
              ...centerPoint,
              finalFeatures: [
                {
                  path: ["base", "free-spins"],
                  entryProbability: 4,
                  visitsPerRound: 0.05,
                },
              ],
            },
          ],
          centerIndex: 0,
          inspectedIndex: 1,
        }}
        draft={draft}
        onOpenCompare={noop}
      />,
    );
    const gainedRow = within(container)
      .getByText("Final · base / free-spins")
      .closest(".analysis-kv-row");
    expect(gainedRow).toHaveTextContent("4% (+4 pp)");
  });
});

describe("Decision 3 Feature Entry exactness rules", () => {
  it("compares single-feature Final directly against sampled Natural", () => {
    const draft = singleFeatureDraft();
    const param = sweepParameters(draft).find(
      (p) => p.kind === "paytable-award",
    )!;
    const rows: PointResult[] = [
      {
        value: "1",
        status: "succeeded",
        naturalFeatureEntryRate: 8,
        finalFeatures: [
          {
            path: ["base", "free-spins"],
            entryProbability: 7.5,
            visitsPerRound: 0.09,
          },
        ],
      },
    ];
    const ctx = resolveFeatureContext(draft, param, rows);
    expect(ctx.isMultiFeature).toBe(false);
    expect(ctx.hasNaturalFeatureRate).toBe(true);
    expect(ctx.hasPlottableFinalFeatureRate).toBe(true);
    expect(
      finalFeatureEntryValue(
        rows[0]!,
        ctx.isMultiFeature,
        ctx.scopedFeatureModeId,
      ),
    ).toBe(7.5);
  });

  it("never sums marginal feature probabilities on multi-feature games when sweeping non-feature parameters", () => {
    const draft = evaluator8DualFeatureDraft();
    const paytableParam = sweepParameters(draft).find(
      (p) => p.kind === "paytable-award",
    )!;
    const rows: PointResult[] = [
      {
        value: "1",
        status: "succeeded",
        naturalFeatureEntryRate: 13.2,
        finalFeatures: [
          {
            path: ["base", "free-spins"],
            entryProbability: 10,
            visitsPerRound: 0.12,
          },
          {
            path: ["base", "hold-spin"],
            entryProbability: 4,
            visitsPerRound: 0.04,
          },
        ],
      },
    ];
    const ctx = resolveFeatureContext(draft, paytableParam, rows);
    expect(ctx.isMultiFeature).toBe(true);
    expect(ctx.scopedFeatureModeId).toBeNull();
    expect(ctx.hasNaturalFeatureRate).toBe(true);
    expect(ctx.hasPlottableFinalFeatureRate).toBe(false);
    expect(
      finalFeatureEntryValue(
        rows[0]!,
        ctx.isMultiFeature,
        ctx.scopedFeatureModeId,
      ),
    ).toBeUndefined();

    // Sweeping Hold & Spin scopes Final strictly to hold-spin (4%), never summing 10 + 4
    const holdSpinParam = sweepParameters(draft).find(
      (p) => p.kind === "hold-spin",
    )!;
    const hsCtx = resolveFeatureContext(draft, holdSpinParam, rows);
    expect(hsCtx.isMultiFeature).toBe(true);
    expect(hsCtx.scopedFeatureModeId).toBe("hold-spin");
    expect(hsCtx.hasPlottableFinalFeatureRate).toBe(true);
    expect(
      finalFeatureEntryValue(
        rows[0]!,
        hsCtx.isMultiFeature,
        hsCtx.scopedFeatureModeId,
      ),
    ).toBe(4);
  });
});

it.each(["running point selection", "reproduction progress"] as const)(
  "shows %s in the sweep workbench",
  async (scenario) => {
    const draft = createStudioDraft(
      evaluator8DualFeatureDraft(),
      decodeLinesDraft,
      "base",
    );
    const pointResult = (point: {
      value: string;
      valueLabel: string;
    }): PointResult => ({
      ...point,
      status: "succeeded",
      cursor: 64,
      id: "1".repeat(32),
      inputDigest: "a".repeat(64),
      resultDigest: "b".repeat(64),
      naturalRtp: 96,
    });
    vi.mocked(runSweepPoint).mockImplementation(({ point }) =>
      Promise.resolve(pointResult(point)),
    );
    const user = userEvent.setup();
    const inspectorState = signal<ParameterSweepInspectorState | null>(null);
    const onOpenInspector = vi.fn();
    function Inspector() {
      const state = useStudioValue(inspectorState);
      return (
        <ParameterSweepInspector
          state={state}
          draft={draft.revision.get().value}
          onOpenCompare={noop}
        />
      );
    }
    render(
      <>
        <SweepHarness
          draft={draft}
          onState={inspectorState.set}
          onOpenInspector={onOpenInspector}
        />
        <Inspector />
      </>,
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Parameter" }),
      "grid-effects:limit",
    );
    if (scenario === "running point selection") {
      let finishPoint: (() => void) | undefined;
      vi.mocked(runSweepPoint).mockImplementation(
        ({ point, index, publish }) => {
          const completed = pointResult(point);
          if (index !== 1) return Promise.resolve(completed);
          publish({ ...completed, status: "running", cursor: 25 });
          return new Promise((resolve) => {
            finishPoint = () => resolve(completed);
          });
        },
      );
      await user.click(screen.getByRole("button", { name: "Run sweep" }));
      const table = within(
        screen.getByRole("table", { name: "Sensitivity comparison" }),
      );
      const lower = table.getByRole("button", { name: /^Lower/u });
      const active = table.getByRole("button", { name: /^Point 2/u });
      try {
        await screen.findByText("Point 2 of 5");
        await waitFor(() =>
          expect(active).toHaveAttribute("aria-pressed", "true"),
        );
        expect(active.closest("tr")).toHaveAttribute("data-selected", "true");
        expect(lower).toHaveAttribute("aria-pressed", "false");
        expect(inspectorState.get()?.inspectedIndex).toBe(1);
        const chart = within(
          screen.getByRole("group", { name: /Natural RTP.*by value/u }),
        );
        expect(
          chart.getByRole("button", { pressed: true }),
        ).toHaveAccessibleName(
          `Inspect ${inspectorState.get()?.rows[1]?.valueLabel}`,
        );
        await user.click(screen.getByText("Sweep evidence", { exact: true }));
        const slider = screen.getByRole<HTMLInputElement>("slider", {
          name: "Inspect sweep point",
        });
        expect(slider).toHaveValue("1");
        expect(slider).toHaveAttribute(
          "aria-valuetext",
          expect.stringMatching(/^Point 2/u),
        );
        expect(
          screen.getByRole("button", { name: "Inspecting" }).closest("li"),
        ).toHaveTextContent("Point 2");
        fireEvent.change(slider, { target: { value: "0" } });
        expect(lower).toHaveAttribute("aria-pressed", "true");
        expect(lower.closest("tr")).toHaveAttribute("data-selected", "true");
        expect(active).toHaveAttribute("aria-pressed", "false");
        expect(inspectorState.get()?.inspectedIndex).toBe(0);
        expect(slider).toHaveAttribute(
          "aria-valuetext",
          expect.stringMatching(/^Lower/u),
        );
        expect(
          screen.getByRole("button", { name: "Inspecting" }).closest("li"),
        ).toHaveTextContent("Lower");
        expect(
          chart.getByRole("button", { pressed: true }),
        ).toHaveAccessibleName(
          `Inspect ${inspectorState.get()?.rows[0]?.valueLabel}`,
        );
        expect(onOpenInspector).not.toHaveBeenCalled();
      } finally {
        await act(() => {
          finishPoint?.();
          return Promise.resolve();
        });
      }
      await screen.findByText("Sweep finished.");
      expect(lower).toHaveAttribute("aria-pressed", "true");
      return;
    }
    await user.click(screen.getByRole("button", { name: "Run sweep" }));
    await screen.findByText("Sweep finished.");
    const tabs = screen.getByRole("group", { name: "Sweep inspector" });
    await user.click(within(tabs).getByRole("button", { name: "Sweep" }));

    let publishProgress: ((result: PointResult) => void) | undefined;
    let finish: (() => void) | undefined;
    vi.mocked(runSweepPoint).mockImplementation(
      ({ point, publish }) =>
        new Promise((resolve) => {
          publishProgress = publish;
          finish = () => resolve(pointResult(point));
        }),
    );
    await user.click(screen.getByRole("button", { name: /^Reproduce/u }));
    const progress = screen.getByRole("progressbar");
    try {
      expect(progress).toHaveAttribute("max", "64");
      expect(progress).toHaveAttribute("value", "0");
      await waitFor(() => expect(publishProgress).toBeTypeOf("function"));
      act(() =>
        publishProgress?.({
          value: "3",
          valueLabel: "3 repeats",
          status: "running",
          cursor: 17,
        }),
      );
      expect(progress).toHaveAttribute("value", "17");
    } finally {
      await act(() => {
        finish?.();
        return Promise.resolve();
      });
    }
    expect(screen.queryByRole("progressbar")).toBeNull();
  },
);
