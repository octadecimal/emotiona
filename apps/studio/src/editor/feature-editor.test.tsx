import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { resolveLines } from "../round-contract/resolution";
import { fullLayout } from "../round-contract/topology";
import { classicWinRules } from "../round-contract/win-rules";
import { createStudioDraft } from "../model/draft";
import { FeatureEditor, WagerModesPanel } from "./feature-editor";
import { WAGER_MODES_UI_ENABLED } from "../model/wager-modes";
import { StudioHost } from "../studio/host";
import {
  StageInspectorHostProvider,
  StageInspectorPortalHosts,
  StageInspectorScopeProvider,
  useStageInspectorHost,
} from "../stage-kit/inspector-slot";
import {
  changeSymbolParticipation,
  decodeLinesDraft,
  defaultHoldSpinGridEffects,
  holdSpinModeId,
  linesAuthoringJson,
  linesMode,
  resizeDraftDimensions,
  withoutFreeSpins,
  withoutGridEffects,
  withoutHoldSpin,
} from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { enabledModes } from "../model/mode-overrides";
import { preserveFeatureTrigger } from "../library/feature-trigger";
import { orchardLines } from "../model/lines-starter";
import { studioRegistry } from "../studio/production";
import { phoneMediaQuery } from "../stage-kit/sticky-chrome";

const originalMatchMedia = Object.getOwnPropertyDescriptor(
  window,
  "matchMedia",
);

afterEach(() => {
  if (originalMatchMedia) {
    Object.defineProperty(window, "matchMedia", originalMatchMedia);
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
});

function stubPhoneViewport(isPhone: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query === phoneMediaQuery ? isPhone : false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

it("portals Properties into the right rail, edits via option pills and custom values with undo/redo, and syncs numbered Rules", async () => {
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer="features-unit" />);

  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Features" }));
  await user.click(screen.getByRole("button", { name: "Enable Free Spins" }));

  const flow = screen.getByRole("group", { name: "Feature flow" });
  expect(flow.querySelector("svg")).not.toBeNull();
  expect(flow).toHaveTextContent("3+ Stars");
  expect(flow).toHaveTextContent("Free Spins");
  expect(flow).toHaveTextContent("Retrigger +3");

  // Properties live in the single right-rail <aside>, not inline in the card.
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  expect(
    inspector.getByRole("heading", { name: "Entry trigger" }),
  ).toBeVisible();

  // Instant option pill edit commits cleanly and supports single-step undo/redo.
  const spinsGroup = inspector.getByRole("radiogroup", {
    name: "Free spins awarded presets",
  });
  const twoSpins = within(spinsGroup).getByRole("radio", { name: "2" });
  const fiveSpins = within(spinsGroup).getByRole("radio", { name: "5" });
  twoSpins.focus();
  await user.keyboard("{ArrowRight}");
  expect(fiveSpins).toHaveFocus();
  expect(fiveSpins).toBeChecked();
  expect(flow).toHaveTextContent("5 spins");

  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(flow).toHaveTextContent("2 spins");
  expect(twoSpins).toBeChecked();
  await user.click(screen.getByRole("button", { name: "Redo" }));
  expect(flow).toHaveTextContent("5 spins");
  expect(fiveSpins).toBeChecked();

  // Non-preset valid values remain editable via Custom values and auto-open.
  await user.click(inspector.getByText("Custom values"));
  const thresholdInput = inspector.getByLabelText("Entry threshold");
  await user.clear(thresholdInput);
  await user.type(thresholdInput, "15");
  await user.click(
    inspector.getByRole("button", { name: "Apply custom values" }),
  );
  expect(flow).toHaveTextContent("15+ Stars");
  expect(inspector.getByLabelText("Entry threshold")).toHaveValue(15);

  // Switch to Rules tab: clickable 01-05 numbered cards synchronized with inspector.
  const flowTab = screen.getByRole("tab", { name: "Flow" });
  flowTab.focus();
  await user.keyboard("{ArrowLeft}");
  const testTab = screen.getByRole("tab", { name: "Test", selected: true });
  expect(testTab).toHaveFocus();
  await user.keyboard("{ArrowRight}{ArrowRight}");
  const rulesTab = screen.getByRole("tab", { name: "Rules", selected: true });
  const rulesPanel = screen.getByRole("tabpanel", { name: "Rules" });
  expect(rulesTab).toHaveFocus();
  expect(rulesTab).toHaveAttribute("aria-controls", rulesPanel.id);
  expect(rulesPanel).toHaveAttribute("aria-labelledby", rulesTab.id);
  const rulesList = screen.getByRole("list", { name: "Ordered feature rules" });
  const ruleButtons = within(rulesList).getAllByRole("button");
  expect(ruleButtons).toHaveLength(5);
  expect(ruleButtons[0]).toHaveAttribute("aria-pressed", "true");
  expect(ruleButtons[0]).toHaveTextContent("Entry trigger");

  await user.click(
    within(rulesList).getByRole("button", { name: /Win multiplier/ }),
  );
  expect(
    inspector.getByRole("heading", { name: "Win multiplier" }),
  ).toBeVisible();
  const incGroup = inspector.getByRole("radiogroup", {
    name: "Increase by presets",
  });
  await user.click(within(incGroup).getByRole("radio", { name: "2×" }));
  expect(
    within(rulesList).getByRole("button", { name: /Win multiplier/ }),
  ).toHaveTextContent("+2×");
});

it("opens immediate 5×3 Test replay and steps without opening the phone modal sheet", async () => {
  stubPhoneViewport(true);
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer="features-phone" />);

  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Features" }));
  await user.click(screen.getByRole("button", { name: "Enable Free Spins" }));

  // Explicit flow node tap opens the phone modal inspector sheet.
  const flow = screen.getByRole("group", { name: "Feature flow" });
  await user.click(within(flow).getByRole("button", { name: /^Retrigger/ }));
  const sheet = screen.getByRole("dialog", { name: "Inspector" });
  expect(
    within(sheet).getByRole("heading", { name: "Retrigger" }),
  ).toBeVisible();
  await user.click(within(sheet).getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("dialog", { name: "Inspector" })).toBeNull();

  // Test round CTA opens immediate 5×3 replay.
  await user.click(screen.getByRole("button", { name: "Test round →" }));
  const replay = screen.getByRole("region", {
    name: "Free Spins sample replay",
  });
  expect(replay).toHaveTextContent("Paid spin");
  expect(replay).toHaveTextContent("Spin award");
  expect(replay).toHaveTextContent("Multiplier");
  expect(replay).toHaveTextContent("Round total");

  // Stepping updates replay state without opening the phone modal sheet.
  await user.click(within(replay).getByRole("button", { name: "Step →" }));
  expect(replay).toHaveTextContent("Free spin 1");
  expect(screen.queryByRole("dialog", { name: "Inspector" })).toBeNull();
  await user.click(within(replay).getByRole("button", { name: "← Back" }));
  expect(replay).toHaveTextContent("Paid spin");
  expect(screen.queryByRole("dialog", { name: "Inspector" })).toBeNull();
});

it("composes Free Spins + Topology Ways + Base Cascades + Free Spins Sticky Holds + disabled null override and resolves valid Evaluator 8", async () => {
  const waysWinRules = {
    ...classicWinRules,
    layout: {
      heights: [3, 3, 2, 3, 3],
      inactive: [] as [number, number][],
    },
    wilds: [{ symbolId: "diamond", ownPay: false, excludes: ["star"] }],
    rules: [
      {
        id: "ways-main",
        kind: "ways" as const,
        direction: "left-to-right" as const,
        minimum: 3,
        priority: 0,
        exclusive: false,
        overlap: true,
        within: "sum" as const,
        symbols: ["cherry", "lemon", "bell", "diamond"],
        awards: [
          { count: 3, amount: "1000000" },
          { count: 4, amount: "2000000" },
          { count: 5, amount: "5000000" },
        ],
      },
    ],
  };

  // 1. Composed: Topology Ways + Free Spins (accumulated, cascade-stepped multiplier with resetPerSpin & multiplyCoins)
  //    + Base Cascades + Free Spins Sticky Wilds (repeat: "none", scope: "feature", omitted refill)
  const stickyComposed = decodeLinesDraft({
    ...orchardLines,
    winRules: waysWinRules,
    freeSpins: {
      modeId: "free-spins",
      symbolId: "star",
      entryThreshold: 3,
      retriggerThreshold: 3,
      initialSpins: 5,
      retriggerSpins: 3,
      initialMultiplier: 1,
      multiplierIncrement: 2,
      timing: "accumulated",
      stepOn: "cascade",
      resetPerSpin: true,
      multiplyCoins: true,
    },
    gridEffects: {
      repeat: "cascade",
      limit: 3,
      refill: orchardLines.symbols.map(({ id }) => [id, 1]),
      actions: [
        {
          id: "base-collect",
          kind: "collect",
          select: { kind: "symbol", id: "bell" },
          values: [
            ["1000000", 3],
            ["2000000", 1],
          ],
        },
      ],
    },
    modeOverrides: {
      "free-spins": {
        gridEffects: {
          repeat: "none",
          limit: 0,
          actions: [
            {
              id: "sticky-wild",
              kind: "hold",
              select: { kind: "symbol", id: "diamond" },
              scope: "feature",
            },
          ],
        },
      },
    },
  });

  const stickyJson = linesAuthoringJson(stickyComposed);
  const stickyParsed = JSON.parse(stickyJson) as {
    evaluatorVersion: number;
    layout: { heights: number[] };
    winRules: Record<string, unknown>;
    features: {
      trigger: { timing: string };
      behavior: {
        multiplier: {
          stepOn: string;
          resetPerSpin: boolean;
          multiplyCoins: boolean;
        };
      };
    }[];
    modes: { id: string; gridEffects?: Record<string, unknown> | null }[];
  };
  expect(stickyParsed.evaluatorVersion).toBe(8);
  expect(stickyParsed.layout.heights).toEqual([3, 3, 2, 3, 3]);
  expect("layout" in stickyParsed.winRules).toBe(false);
  expect(stickyParsed.features[0]?.trigger.timing).toBe("accumulated");
  expect(stickyParsed.features[0]?.behavior.multiplier).toMatchObject({
    stepOn: "cascade",
    resetPerSpin: true,
    multiplyCoins: true,
  });
  expect(stickyParsed.modes[1]?.gridEffects).toMatchObject({
    repeat: "none",
    limit: 0,
    actions: [{ id: "sticky-wild", kind: "hold", scope: "feature" }],
  });
  expect("refill" in (stickyParsed.modes[1]?.gridEffects ?? {})).toBe(false);

  const resolvedSticky = await resolveLines(stickyJson);
  expect(resolvedSticky.snapshot.evaluatorVersion).toBe(8);
  expect(resolvedSticky.composed?.features).toHaveLength(1);
  expect(resolvedSticky.composed?.base.gridEffects?.repeat).toBe("cascade");
  expect(
    resolvedSticky.composed?.featureModes[0]?.gridEffects?.actions[0],
  ).toMatchObject({ kind: "hold", scope: "feature" });

  // 2. Composed with Free Spins Grid Effects explicitly disabled (null) + settled timing
  const disabledFsGrid = decodeLinesDraft({
    ...stickyComposed,
    freeSpins: {
      ...stickyComposed.freeSpins!,
      timing: "settled",
      stepOn: "spin",
      resetPerSpin: false,
    },
    modeOverrides: {
      "free-spins": {
        gridEffects: null,
      },
    },
  });
  const disabledJson = linesAuthoringJson(disabledFsGrid);
  const resolvedDisabled = await resolveLines(disabledJson);
  expect(resolvedDisabled.composed?.base.gridEffects?.repeat).toBe("cascade");
  expect(resolvedDisabled.composed?.featureModes[0]?.gridEffects).toBeNull();

  // 3. Rejects settled timing when a base collect/remove action targets the trigger symbol.
  expect(() =>
    decodeLinesDraft({
      ...orchardLines,
      winRules: { ...classicWinRules, layout: fullLayout },
      freeSpins: {
        modeId: "free-spins",
        symbolId: "star",
        entryThreshold: 3,
        retriggerThreshold: 3,
        initialSpins: 3,
        retriggerSpins: 2,
        initialMultiplier: 1,
        multiplierIncrement: 1,
        timing: "settled",
      },
      gridEffects: {
        repeat: "cascade",
        limit: 2,
        refill: orchardLines.symbols.map(({ id }) => [id, 1]),
        actions: [
          {
            id: "collect-star",
            kind: "collect",
            select: { kind: "symbol", id: "star" },
            values: [["1000000", 1]],
          },
        ],
      },
    }),
  ).toThrow(/Settled trigger timing conflicts/u);

  // 4. Rejects spin-stepped multiplier with resetPerSpin: true.
  expect(() =>
    decodeLinesDraft({
      ...orchardLines,
      winRules: classicWinRules,
      freeSpins: {
        modeId: "free-spins",
        symbolId: "star",
        entryThreshold: 3,
        retriggerThreshold: 3,
        initialSpins: 3,
        retriggerSpins: 2,
        initialMultiplier: 1,
        multiplierIncrement: 1,
        stepOn: "spin",
        resetPerSpin: true,
      },
    }),
  ).toThrow(/cannot reset per spin/u);

  // 5. Ownership transfer: disabling Free Spins while Grid Effects remain preserves Win Rules.
  const bothAuto = decodeLinesDraft({
    ...orchardLines,
    winRules: classicWinRules,
    autoFreeSpinsWinRules: true,
    freeSpins: {
      modeId: "free-spins",
      symbolId: "star",
      entryThreshold: 3,
      retriggerThreshold: 3,
      initialSpins: 2,
      retriggerSpins: 3,
      initialMultiplier: 1,
      multiplierIncrement: 1,
    },
    gridEffects: {
      repeat: "cascade",
      limit: 2,
      refill: orchardLines.symbols.map(({ id }) => [id, 1]),
      actions: [],
    },
  });
  const onlyGrid = decodeLinesDraft(withoutFreeSpins(bothAuto));
  expect(onlyGrid.freeSpins).toBeUndefined();
  expect(onlyGrid.gridEffects?.repeat).toBe("cascade");
  expect(onlyGrid.autoGridEffectsWinRules).toBe(true);
  const backToClassic = decodeLinesDraft(withoutGridEffects(onlyGrid));
  expect(backToClassic.winRules).toBeUndefined();
});

it("composes Grid Effects with Free Spins in UI, exposes v8 timing/multiplier controls, and deep-links straight into Free Spins mode", async () => {
  const user = userEvent.setup();
  render(
    <StudioHost registry={studioRegistry} viewer="features-composable-ui" />,
  );

  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Features" }));
  await user.click(screen.getByRole("button", { name: "Enable Free Spins" }));

  // Enable Base Grid Effects alongside Free Spins inside the unified Features tab.
  const gridCard = screen.getByRole("region", {
    name: "Per-mode Grid effects",
  });
  await user.click(
    within(gridCard).getByRole("button", { name: "Enable Grid effects" }),
  );
  expect(within(gridCard).getByLabelText("Repeat behavior")).toBeVisible();

  // Switch Per-mode Grid effects to Free Spins -> Override in Free Spins -> Sticky across Free Spins.
  await user.click(
    within(
      within(gridCard).getByRole("group", { name: "Grid effects mode" }),
    ).getByRole("button", { name: "Free Spins" }),
  );
  await user.click(
    within(gridCard).getByRole("button", { name: "Override in Free Spins" }),
  );
  expect(within(gridCard).getByLabelText("Hold duration")).toBeVisible();
  await user.selectOptions(
    within(gridCard).getByLabelText("Hold duration"),
    "feature",
  );
  await user.click(
    within(gridCard).getByRole("button", { name: "Apply action" }),
  );
  expect(gridCard).toHaveTextContent("Sticky across Free Spins");

  // Disable Grid Effects in Free Spins explicitly (null), then revert to Inherit.
  await user.click(
    within(gridCard).getByRole("button", { name: "Disable in Free Spins" }),
  );
  expect(gridCard).toHaveTextContent(/explicitly disabled during Free Spins/i);

  // Configure v8 trigger timing & cascade multiplier controls in right-rail Inspector.
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  const timingGroup = inspector.getByRole("radiogroup", {
    name: "Trigger timing presets",
  });
  await user.click(
    within(timingGroup).getByRole("radio", { name: "Accumulated" }),
  );
  expect(
    within(timingGroup).getByRole("radio", { name: "Accumulated" }),
  ).toHaveAttribute("aria-checked", "true");

  const flow = screen.getByRole("group", { name: "Feature flow" });
  await user.click(
    within(flow).getByRole("button", { name: /Win multiplier/i }),
  );
  const stepOnGroup = inspector.getByRole("group", {
    name: "Step multiplier on",
  });
  await user.click(
    within(stepOnGroup).getByRole("button", { name: "Each cascade" }),
  );
  expect(
    inspector.getByLabelText("Reset multiplier each free spin"),
  ).toBeVisible();
  await user.click(inspector.getByLabelText("Reset multiplier each free spin"));
  await user.click(inspector.getByLabelText("Multiply collected coins"));
  expect(inspector.getByLabelText("Multiply collected coins")).toBeChecked();

  // Mode-switching deep links switch active Game mode to "free-spins" and open the target tab.
  const modeSelect = screen.getByRole("combobox", { name: "Game mode" });
  expect(modeSelect).toHaveValue("base");
  await user.click(within(flow).getByRole("button", { name: /^Free Spins/ }));
  await user.click(inspector.getByRole("button", { name: "Edit Paytable ↗" }));
  expect(modeSelect).toHaveValue("free-spins");
  expect(
    screen.getByRole("region", { name: "Free Spins inheritance" }),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Features" }));
  await user.selectOptions(modeSelect, "base");
  await user.click(
    within(screen.getByRole("group", { name: "Feature flow" })).getByRole(
      "button",
      { name: /^Free Spins/ },
    ),
  );
  await user.click(inspector.getByRole("button", { name: "Edit Reels ↗" }));
  expect(modeSelect).toHaveValue("free-spins");

  await user.click(screen.getByRole("button", { name: "Features" }));
  await user.selectOptions(modeSelect, "base");
  await user.click(
    within(screen.getByRole("group", { name: "Feature flow" })).getByRole(
      "button",
      { name: /^Free Spins/ },
    ),
  );
  await user.click(inspector.getByRole("button", { name: "Edit Win Rules ↗" }));
  expect(modeSelect).toHaveValue("free-spins");
});

it("validates Hold & Spin draft rules, lock invariants, carryTriggerHolds+accumulated guard, simultaneous sibling priority ordering, and cross-mode safety", async () => {
  // 1. Hold & Spin + Free Spins simultaneous sibling features with explicit priorities
  const composed = decodeLinesDraft({
    ...orchardLines,
    winRules: classicWinRules,
    autoHoldSpinWinRules: true,
    freeSpins: {
      modeId: "free-spins",
      priority: 100,
      symbolId: "star",
      entryThreshold: 3,
      retriggerThreshold: 3,
      initialSpins: 5,
      retriggerSpins: 3,
      initialMultiplier: 1,
      multiplierIncrement: 1,
    },
    holdSpin: {
      modeId: holdSpinModeId,
      priority: 50,
      symbolId: "bell",
      entryThreshold: 3,
      timing: "initial",
      initialSpins: 3,
      carryTriggerHolds: true,
      fullGridBonus: "100000000",
      initialMultiplier: 1,
      multiplierIncrement: 1,
      stepOn: "spin",
      resetPerSpin: false,
      multiplyCoins: true,
    },
    modeOverrides: {
      [holdSpinModeId]: {
        gridEffects: defaultHoldSpinGridEffects("bell"),
      },
    },
  });

  // Mode selector registers Base, Free Spins, and Hold & Spin
  expect(enabledModes(composed).map((m) => m.id)).toEqual([
    "base",
    "free-spins",
    "hold-spin",
  ]);

  // Emitted Evaluator 8 JSON orders features by priority (100 before 50) and resolves cleanly
  const json = linesAuthoringJson(composed);
  const parsed = JSON.parse(json) as {
    evaluatorVersion: number;
    features: {
      modeId: string;
      priority: number;
      behavior: {
        kind: string;
        carryTriggerHolds?: boolean;
        fullGridBonus?: string;
        multiplier: { multiplyCoins: boolean };
      };
    }[];
  };
  expect(parsed.evaluatorVersion).toBe(8);
  expect(parsed.features.map((f) => [f.modeId, f.priority])).toEqual([
    ["free-spins", 100],
    ["hold-spin", 50],
  ]);
  expect(parsed.features[1]?.behavior).toMatchObject({
    kind: "reset",
    carryTriggerHolds: true,
    fullGridBonus: "100000000",
    multiplier: { multiplyCoins: true },
  });
  const resolved = await resolveLines(json);
  expect(resolved.snapshot.evaluatorVersion).toBe(8);
  expect(resolved.composed?.features).toHaveLength(2);

  // Reversing priority puts Hold & Spin first
  const hsFirst = decodeLinesDraft({
    ...composed,
    holdSpin: { ...composed.holdSpin!, priority: 200 },
  });
  const hsFirstParsed = JSON.parse(linesAuthoringJson(hsFirst)) as {
    features: { modeId: string; priority: number }[];
  };
  expect(hsFirstParsed.features.map((f) => f.modeId)).toEqual([
    "hold-spin",
    "free-spins",
  ]);

  // 2. Rejects carryTriggerHolds: true under accumulated trigger timing
  expect(() =>
    decodeLinesDraft({
      ...composed,
      holdSpin: {
        ...composed.holdSpin!,
        timing: "accumulated",
        carryTriggerHolds: true,
      },
    }),
  ).toThrow(/carry trigger holds.*accumulated/iu);

  // 3. Rejects missing lock action or mismatched lock symbol on Hold & Spin
  expect(() =>
    decodeLinesDraft({
      ...composed,
      modeOverrides: {
        [holdSpinModeId]: {
          gridEffects: { repeat: "none", limit: 0, actions: [] },
        },
      },
    }),
  ).toThrow(/\[hold-spin · gridEffects\]/u);
  expect(() =>
    decodeLinesDraft({
      ...composed,
      modeOverrides: {
        [holdSpinModeId]: {
          gridEffects: defaultHoldSpinGridEffects("cherry"),
        },
      },
    }),
  ).toThrow(/\[hold-spin · gridEffects\]/u);

  // 4. Cross-mode safety: removing Hold & Spin trigger symbol or making it unreachable fails clearly
  expect(() =>
    changeSymbolParticipation(composed, "bell", "disable", "cherry"),
  ).toThrow(/Hold & Spin trigger symbol/iu);
  expect(() =>
    preserveFeatureTrigger(composed, {
      ...composed,
      strips: composed.strips.map((strip) =>
        strip.map((sym) => (sym === "bell" ? "cherry" : sym)),
      ),
    }),
  ).toThrow(/Hold & Spin entry trigger/iu);

  // 5. Ownership transfer when disabling Hold & Spin and Free Spins
  const withoutHs = decodeLinesDraft(withoutHoldSpin(composed));
  expect(withoutHs.holdSpin).toBeUndefined();
  expect(withoutHs.freeSpins).toBeDefined();
  expect(withoutHs.autoFreeSpinsWinRules).toBe(true);
  expect(enabledModes(withoutHs).map((m) => m.id)).toEqual([
    "base",
    "free-spins",
  ]);
  const baseOnly = decodeLinesDraft(withoutFreeSpins(withoutHs));
  expect(baseOnly.winRules).toBeUndefined();
});

it("authors Hold & Spin alongside Free Spins in UI with sibling priority ordering, Lock editor, and hold-spin deep links", async () => {
  const user = userEvent.setup();
  render(
    <StudioHost registry={studioRegistry} viewer="features-hold-spin-ui" />,
  );

  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Features" }));
  await user.click(screen.getByRole("button", { name: "Enable Hold & Spin" }));

  // Single Hold & Spin flow renders with default Lock action and Hold & Spin in Mode Selector
  const modeSelect = screen.getByRole("combobox", { name: "Game mode" });
  expect(modeSelect).toHaveValue("base");
  expect(
    within(modeSelect).getByRole("option", { name: "Hold & Spin" }),
  ).toBeInTheDocument();
  const flow = screen.getByRole("group", { name: "Feature flow" });
  expect(flow).toHaveTextContent("Hold & Spin");
  expect(flow).toHaveTextContent("Lock resets to 3");

  // Per-mode Grid effects shows Hold & Spin Lock weighted coins action
  const gridCard = screen.getByRole("region", {
    name: "Per-mode Grid effects",
  });
  expect(gridCard).toHaveTextContent("Lock weighted coins (Hold & Spin)");

  // Removing the only Lock action is rejected cleanly with inline alert while keeping draft valid
  await user.click(
    within(gridCard).getByRole("button", { name: "Remove action 1" }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent(/Lock action/i);
  expect(gridCard).toHaveTextContent("Lock weighted coins (Hold & Spin)");

  // Enable Free Spins alongside Hold & Spin -> simultaneous sibling flow graph!
  await user.click(screen.getByRole("button", { name: "Enable Free Spins" }));
  const siblingFlow = screen.getByRole("group", { name: "Feature flow" });
  const fsBranch = siblingFlow.querySelector('[data-sibling="free-spins"]');
  const hsBranch = siblingFlow.querySelector('[data-sibling="hold-spin"]');
  expect(fsBranch).toHaveAttribute("data-rank", "1");
  expect(hsBranch).toHaveAttribute("data-rank", "2");

  // Raise Hold & Spin priority above Free Spins -> ranks swap live!
  await user.click(
    within(siblingFlow).getByRole("button", { name: /3\+ Bells/i }),
  );
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  const priorityInput = inspector.getByLabelText(
    "Trigger priority (higher runs first)",
  );
  await user.clear(priorityInput);
  await user.type(priorityInput, "150");
  expect(
    siblingFlow.querySelector('[data-sibling="hold-spin"]'),
  ).toHaveAttribute("data-rank", "1");
  expect(
    siblingFlow.querySelector('[data-sibling="free-spins"]'),
  ).toHaveAttribute("data-rank", "2");

  // Accumulated timing is disabled while Carry trigger coins is enabled
  const hsTiming = inspector.getByRole("radiogroup", {
    name: "Hold & Spin trigger timing presets",
  });
  expect(
    within(hsTiming).getByRole("radio", { name: "Accumulated" }),
  ).toBeDisabled();

  // Set Full-grid bonus and verify deep link straight into Hold & Spin Paytable mode
  await user.click(
    within(siblingFlow).getByRole("button", { name: /Bonus & mult/i }),
  );
  const bonusGroup = inspector.getByRole("group", {
    name: "Full-grid bonus presets",
  });
  await user.click(within(bonusGroup).getByRole("button", { name: "100×" }));
  expect(siblingFlow).toHaveTextContent("Full grid +100×");

  await user.click(
    within(siblingFlow).getByRole("button", { name: /^Hold & Spin/ }),
  );
  await user.click(inspector.getByRole("button", { name: "Edit Paytable ↗" }));
  expect(modeSelect).toHaveValue("hold-spin");
  expect(
    screen.getByRole("region", { name: "Hold & Spin inheritance" }),
  ).toBeVisible();
});

it("restores the exact Free Spins-only mathHash after enabling and disabling Hold & Spin", async () => {
  const base = decodeLinesDraft(orchardLines);
  const fsOnly = decodeLinesDraft({
    ...base,
    winRules: { ...classicWinRules, layout: fullLayout },
    autoFreeSpinsWinRules: true,
    freeSpins: {
      modeId: "free-spins",
      symbolId: "star",
      entryThreshold: 3,
      initialSpins: 5,
      retriggerThreshold: 3,
      retriggerSpins: 3,
      initialMultiplier: 2,
      multiplierIncrement: 1,
    },
  });
  const beforeHash = (await resolveLines(linesAuthoringJson(fsOnly))).mathHash;

  // Simulate enableHoldSpin adding priority: 100 to freeSpins alongside holdSpin + modeOverrides.
  const withHs = decodeLinesDraft({
    ...fsOnly,
    freeSpins: { ...fsOnly.freeSpins!, priority: 100 },
    holdSpin: {
      modeId: holdSpinModeId,
      priority: 50,
      symbolId: "bell",
      entryThreshold: 3,
      initialSpins: 3,
      carryTriggerHolds: true,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    modeOverrides: {
      [holdSpinModeId]: {
        gridEffects: defaultHoldSpinGridEffects("bell"),
      },
    },
  });
  const withHsHash = (await resolveLines(linesAuthoringJson(withHs))).mathHash;
  expect(withHsHash).not.toBe(beforeHash);

  const restored = decodeLinesDraft(withoutHoldSpin(withHs));
  expect(restored.holdSpin).toBeUndefined();
  expect(restored.freeSpins?.priority).toBeUndefined();
  const afterHash = (await resolveLines(linesAuthoringJson(restored))).mathHash;
  expect(afterHash).toBe(beforeHash);
});

const noop = () => undefined;

function FeatureEditorHarness({ initial }: { initial: LinesDraft }) {
  const [draft] = useState(() =>
    createStudioDraft(initial, decodeLinesDraft, linesMode.id),
  );
  const { store, setStageHost } = useStageInspectorHost(noop, noop);
  return (
    <StageInspectorHostProvider store={store}>
      <StageInspectorScopeProvider
        stageId="game"
        active
        openInspector={noop}
        closeInspector={noop}
      >
        <FeatureEditor draft={draft} />
      </StageInspectorScopeProvider>
      <aside aria-label="Inspector">
        <StageInspectorPortalHosts
          stages={["game"]}
          activeStage="game"
          available
          setStageHost={setStageHost}
        />
      </aside>
    </StageInspectorHostProvider>
  );
}

it("allows Free Spins and Hold & Spin thresholds above 15 on 7×7 grids and scales sample replay", async () => {
  const user = userEvent.setup();
  const base7x7 = resizeDraftDimensions(decodeLinesDraft(orchardLines), {
    reels: 7,
    rows: 7,
  });

  render(<FeatureEditorHarness initial={base7x7} />);
  await user.click(screen.getByRole("button", { name: "Enable Free Spins" }));

  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  await user.click(inspector.getByText("Custom values"));
  const entryInput = inspector.getByLabelText("Entry threshold");
  expect(entryInput).toHaveAttribute("max", "49");
  await user.clear(entryInput);
  await user.type(entryInput, "20");
  await user.click(
    inspector.getByRole("button", { name: "Apply custom values" }),
  );
  expect(screen.getByRole("group", { name: "Feature flow" })).toHaveTextContent(
    "20+ Stars",
  );

  // Switch to Test tab: 20 is available in paid trigger pills and renders a dense 7×7 sample grid.
  await user.click(screen.getByRole("tab", { name: "Test" }));
  const triggerPills = inspector.getByRole("radiogroup", {
    name: "Stars on paid spin presets",
  });
  await user.click(within(triggerPills).getByRole("radio", { name: "20" }));
  const sampleGrid = screen.getByRole("img", {
    name: "7 by 7 sample grid, 20 Stars",
  });
  expect(sampleGrid).toHaveAttribute("data-dense", "true");
  expect(sampleGrid.style.getPropertyValue("--grid-reels")).toBe("7");
  expect(sampleGrid.querySelectorAll(".studio-feature-tile")).toHaveLength(49);

  // Enable Hold & Spin on the same 7×7 draft and confirm custom entry threshold up to 49.
  await user.click(screen.getByRole("tab", { name: "Flow" }));
  await user.click(screen.getByRole("button", { name: "Enable Hold & Spin" }));
  const hsEntryNode = within(
    screen.getByRole("group", { name: "Feature flow" }),
  ).getByRole("button", { name: /Bells/i });
  await user.click(hsEntryNode);
  await user.click(inspector.getByText("Custom values"));
  const hsEntryInput = inspector.getByLabelText("Entry threshold");
  expect(hsEntryInput).toHaveAttribute("max", "49");
  await user.clear(hsEntryInput);
  await user.type(hsEntryInput, "24");
  await user.click(
    inspector.getByRole("button", { name: "Apply custom values" }),
  );
  expect(screen.getByRole("group", { name: "Feature flow" })).toHaveTextContent(
    "24+ Bells",
  );
});

it("caps Free Spins thresholds to active cells on staggered layouts", async () => {
  const user = userEvent.setup();
  const staggered = resizeDraftDimensions(
    decodeLinesDraft(orchardLines),
    { reels: 5, rows: 5 },
    { heights: [3, 4, 5, 4, 3], inactive: [] },
  );

  render(<FeatureEditorHarness initial={staggered} />);
  await user.click(screen.getByRole("button", { name: "Enable Free Spins" }));

  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  await user.click(inspector.getByText("Custom values"));
  expect(inspector.getByLabelText("Entry threshold")).toHaveAttribute(
    "max",
    "19",
  );
});

it("authors Ante Bet and Buy Bonus in WagerModesPanel with boost, deep link, and Max RTP cap warning and mounts in FeatureEditor under WAGER_MODES_UI_ENABLED=true", async () => {
  expect(WAGER_MODES_UI_ENABLED).toBe(true);
  const user = userEvent.setup();

  // FeatureEditor mounts WagerModesPanel when WAGER_MODES_UI_ENABLED is true
  const initialBase = decodeLinesDraft(orchardLines);
  const { unmount } = render(<FeatureEditorHarness initial={initialBase} />);
  expect(screen.getByRole("region", { name: "Wager modes" })).toBeVisible();
  unmount();

  // Direct test of WagerModesPanel with no features enabled shows Buy Bonus hint
  const draftNoFeatures = createStudioDraft(
    initialBase,
    decodeLinesDraft,
    linesMode.id,
  );
  function WagerHarness({
    draft,
    onEditAnteReels,
  }: {
    draft: ReturnType<typeof createStudioDraft<LinesDraft>>;
    onEditAnteReels?: (id: string) => void;
  }) {
    const [, setTick] = useState(0);
    return (
      <WagerModesPanel
        value={draft.revision.get().value}
        edit={(label, change) => {
          draft.edit(label, change);
          setTick((t) => t + 1);
        }}
        {...(onEditAnteReels && { onEditAnteReels })}
      />
    );
  }
  const emptyView = render(<WagerHarness draft={draftNoFeatures} />);
  expect(
    screen.getByText(
      /Enable Free Spins or Hold & Spin above to configure Buy Bonus modes/u,
    ),
  ).toBeVisible();
  emptyView.unmount();

  // Direct test of WagerModesPanel on a draft with Free Spins and 50× cap (so 100× Buy Bonus triggers Max RTP warning!)
  const withFsLowCap = decodeLinesDraft({
    ...orchardLines,
    winRules: classicWinRules,
    freeSpins: {
      modeId: "free-spins",
      symbolId: "star",
      entryThreshold: 3,
      retriggerThreshold: 3,
      initialSpins: 5,
      retriggerSpins: 3,
      initialMultiplier: 1,
      multiplierIncrement: 1,
    },
    targets: {
      cap: 50_000_000n,
      zero: {
        share: { kind: "locked", value: { numerator: 3n, denominator: 4n } },
        minima: { distinctSeeds: 10 },
      },
      ranges: [
        {
          lower: 1n,
          upper: 50_000_000n,
          share: {
            kind: "flexible",
            value: { numerator: 1n, denominator: 4n },
          },
          minima: { distinctSeeds: 10 },
          exacts: [
            {
              payout: 3_840_000n,
              share: {
                kind: "flexible",
                value: { numerator: 1n, denominator: 1n },
              },
            },
          ],
          remainder: {
            share: {
              kind: "flexible",
              value: { numerator: 0n, denominator: 1n },
            },
          },
        },
      ],
    },
  });
  const draft = createStudioDraft(withFsLowCap, decodeLinesDraft, linesMode.id);
  const deepLinkCalls: string[] = [];

  render(
    <WagerHarness
      draft={draft}
      onEditAnteReels={(id) => deepLinkCalls.push(id)}
    />,
  );

  // Enable Ante Bet, switch preset to 1.5×, set custom cost 1.75×, boost trigger symbol (single undoable), click deep link
  await user.click(screen.getByRole("switch", { name: "Ante Bet" }));
  const antePresets = screen.getByRole("group", {
    name: "Ante Bet cost presets",
  });
  await user.click(within(antePresets).getByRole("button", { name: "1.5×" }));
  expect(draft.revision.get().value.wagerModes?.[0]?.cost).toBe("1500000");

  const anteCustom = screen.getByLabelText("Ante Bet custom cost");
  await user.clear(anteCustom);
  await user.type(anteCustom, "1.75");
  await user.click(screen.getByRole("button", { name: "Apply cost" }));
  expect(draft.revision.get().value.wagerModes?.[0]?.cost).toBe("1750000");

  const revBeforeBoost = draft.history.get().position;
  await user.click(
    screen.getByRole("button", { name: "Boost trigger symbol" }),
  );
  expect(draft.history.get().position).toBe(revBeforeBoost + 1);
  expect(
    draft.revision.get().value.modeOverrides?.["ante-bet"]?.reels,
  ).toBeDefined();

  await user.click(screen.getByRole("button", { name: "Edit Ante Reels ↗" }));
  expect(deepLinkCalls).toEqual(["ante-bet"]);

  // Enable Buy Free Spins (defaults to 100×) -> 50× cap / 100× cost = 50.0% Max RTP warning!
  await user.click(screen.getByRole("switch", { name: "Buy Free Spins" }));
  const buyCard = screen
    .getByText("Direct Free Spins · 5 spins")
    .closest("[data-buy-feature]") as HTMLElement;
  expect(buyCard).toHaveTextContent("Max RTP: 50.0%");
  expect(buyCard.querySelector('[data-warning="true"]')).not.toBeNull();
});
