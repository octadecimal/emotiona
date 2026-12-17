import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createStudioDraft,
  signal,
  type StudioDraft,
} from "../studio-preview/draft";
import {
  decodeLinesDraft,
  type LinesDraft,
} from "../studio-preview/lines-draft";
import { orchardFreeSpins } from "../studio-preview/orchard-free-spins";
import { reelViewing } from "../studio-preview/reel-viewing";
import type { Stage } from "../studio-preview/registry";
import { resolveTourTarget } from "./controller";
import {
  gameFeaturesSteps,
  gamePaylinesSteps,
  gamePaytableSteps,
  gameReelsSteps,
  gameSymbolsSteps,
  gameWinRulesSteps,
} from "./game-tours";
import { emitTourEvent, type TourStepContext } from "./signals";

function createOrchardContext(root: HTMLElement | null = null): {
  draft: StudioDraft<LinesDraft>;
  ctx: TourStepContext;
  inspectSpy: ReturnType<typeof vi.fn>;
} {
  const draft = createStudioDraft(orchardFreeSpins, decodeLinesDraft, "base");
  const stageSig = signal<Stage | undefined>("game");
  const inspectSpy = vi.fn((selected: Parameters<typeof draft.select>[0]) => {
    draft.select(selected);
  });
  const ctx: TourStepContext = {
    draft,
    stage: () => stageSig.get(),
    stageSignal: stageSig,
    setStage: (next) => stageSig.set(next),
    inspect: inspectSpy,
    sandboxRoot: () => root,
    sheetDock: () => null,
    resolveTarget: (selector) => resolveTourTarget(root, selector, null),
  };
  return { draft, ctx, inspectSpy };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("gameSymbolsSteps", () => {
  it("declares Symbols entry contracts, edge-triggered selection/revision predicates, and valid skips", async () => {
    expect(gameSymbolsSteps).toHaveLength(3);
    for (const step of gameSymbolsSteps) {
      expect(step.entry).toEqual({ stage: "game", gameView: "Symbols" });
    }

    const { draft, ctx } = createOrchardContext();

    // Step 2: select a symbol row (edge-triggered)
    const selectStep = gameSymbolsSteps[1];
    expect(selectStep?.id).toBe("game-symbols-select");
    draft.select({ kind: "symbol", id: "cherry" });
    const selectBaseline = selectStep?.captureBaseline?.(ctx);
    expect(selectStep?.isSatisfied?.(ctx, selectBaseline, null)).toBe(false);

    draft.select({ kind: "paytable", id: "cherry:5" });
    expect(selectStep?.isSatisfied?.(ctx, selectBaseline, null)).toBe(false);

    const onSelectChange = vi.fn();
    const unsubSelect = selectStep?.subscribe?.(ctx, onSelectChange);
    draft.select({ kind: "symbol", id: "star" });
    expect(onSelectChange).toHaveBeenCalledTimes(1);
    expect(selectStep?.isSatisfied?.(ctx, selectBaseline, null)).toBe(true);
    unsubSelect?.();

    // performSkip clicks visible star row when mounted
    const root = document.createElement("div");
    const starRow = document.createElement("button");
    starRow.setAttribute("data-tour", "symbol-row-star");
    const starClick = vi.fn();
    starRow.addEventListener("click", starClick);
    root.append(starRow);
    document.body.append(root);
    try {
      const mounted = createOrchardContext(root);
      await selectStep?.performSkip?.(mounted.ctx);
      expect(starClick).toHaveBeenCalledTimes(1);
    } finally {
      root.remove();
    }

    // Step 3: nudge weight or clustering slider
    const sliderStep = gameSymbolsSteps[2];
    expect(sliderStep?.id).toBe("game-symbols-adjust-slider");
    const abort = new AbortController();
    draft.select(null);
    await sliderStep?.before?.(ctx, abort.signal);
    expect(draft.selection.get()).toEqual({ kind: "symbol", id: "star" });

    const revBaseline = sliderStep?.captureBaseline?.(ctx);
    expect(sliderStep?.isSatisfied?.(ctx, revBaseline, null)).toBe(false);

    const onRevChange = vi.fn();
    const unsubRev = sliderStep?.subscribe?.(ctx, onRevChange);
    await sliderStep?.performSkip?.(ctx);
    expect(onRevChange).toHaveBeenCalledTimes(1);
    expect(sliderStep?.isSatisfied?.(ctx, revBaseline, null)).toBe(true);
    unsubRev?.();

    // Draft remains valid after performSkip weight nudge.
    expect(() => decodeLinesDraft(draft.revision.get().value)).not.toThrow();
  });
});

describe("gameReelsSteps", () => {
  it("declares Reels entry contracts, subscribes to reels:scrub and stop/header inspection, and handles skips", async () => {
    expect(gameReelsSteps).toHaveLength(3);
    for (const step of gameReelsSteps) {
      expect(step.entry).toEqual({ stage: "game", gameView: "Reels" });
    }

    const root = document.createElement("div");
    const scrubber = document.createElement("div");
    scrubber.setAttribute("data-tour", "reels-scrubber");
    const nextBtn = document.createElement("button");
    nextBtn.setAttribute("aria-label", "Next center stop");
    const nextClick = vi.fn(() => emitTourEvent({ type: "reels:scrub" }));
    nextBtn.addEventListener("click", nextClick);
    scrubber.append(nextBtn);

    const stopBtn = document.createElement("button");
    stopBtn.setAttribute("data-tour", "reels-stop");
    const stopClick = vi.fn();
    stopBtn.addEventListener("click", stopClick);
    root.append(scrubber, stopBtn);
    document.body.append(root);

    try {
      const { draft, ctx } = createOrchardContext(root);

      // Step 2: scrub view-only
      const scrubStep = gameReelsSteps[1];
      expect(scrubStep?.id).toBe("game-reels-scrub");
      const scrubBaseline = scrubStep?.captureBaseline?.(ctx);
      const onScrub = vi.fn();
      const unsubScrub = scrubStep?.subscribe?.(ctx, onScrub);

      emitTourEvent({ type: "overview:shuffle" });
      expect(onScrub).not.toHaveBeenCalled();
      expect(
        scrubStep?.isSatisfied?.(ctx, scrubBaseline, {
          type: "overview:shuffle",
        }),
      ).toBe(false);

      await scrubStep?.performSkip?.(ctx);
      expect(nextClick).toHaveBeenCalledTimes(1);
      expect(onScrub).toHaveBeenCalledTimes(1);
      expect(
        scrubStep?.isSatisfied?.(ctx, scrubBaseline, { type: "reels:scrub" }),
      ).toBe(true);
      unsubScrub?.();

      // Step 3: inspect stop or reel header
      const inspectStep = gameReelsSteps[2];
      expect(inspectStep?.id).toBe("game-reels-inspect-stop");
      const inspectBaseline = inspectStep?.captureBaseline?.(ctx);
      expect(inspectStep?.isSatisfied?.(ctx, inspectBaseline, null)).toBe(
        false,
      );

      const onInspect = vi.fn();
      const unsubInspect = inspectStep?.subscribe?.(ctx, onInspect);
      reelViewing(draft).activeReel.set(1);
      expect(onInspect).toHaveBeenCalledTimes(1);
      expect(inspectStep?.isSatisfied?.(ctx, inspectBaseline, null)).toBe(true);

      // Selecting a reel stop also satisfies relative to a fresh baseline.
      const freshBaseline = inspectStep?.captureBaseline?.(ctx);
      expect(inspectStep?.isSatisfied?.(ctx, freshBaseline, null)).toBe(false);
      draft.select({ kind: "reel-stop", id: "1:2" });
      expect(inspectStep?.isSatisfied?.(ctx, freshBaseline, null)).toBe(true);
      unsubInspect?.();

      await inspectStep?.performSkip?.(ctx);
      expect(stopClick).toHaveBeenCalledTimes(1);
    } finally {
      root.remove();
    }
  });
});

describe("gamePaytableSteps", () => {
  it("declares Paytable entry contracts, advances on paytable selection and revision, and keeps draft clean on skip", async () => {
    expect(gamePaytableSteps).toHaveLength(3);
    for (const step of gamePaytableSteps) {
      expect(step.entry).toEqual({ stage: "game", gameView: "Paytable" });
    }

    const { draft, ctx } = createOrchardContext();

    // Step 2: click award cell
    const selectStep = gamePaytableSteps[1];
    expect(selectStep?.id).toBe("game-paytable-select-cell");
    const selectBaseline = selectStep?.captureBaseline?.(ctx);
    expect(selectStep?.isSatisfied?.(ctx, selectBaseline, null)).toBe(false);

    draft.select({ kind: "symbol", id: "cherry" });
    expect(selectStep?.isSatisfied?.(ctx, selectBaseline, null)).toBe(false);

    const onSelect = vi.fn();
    const unsubSelect = selectStep?.subscribe?.(ctx, onSelect);
    draft.select({ kind: "paytable", id: "cherry:5" });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(selectStep?.isSatisfied?.(ctx, selectBaseline, null)).toBe(true);
    unsubSelect?.();

    // Step 3: edit or lock award and undo cleanly on skip
    const editStep = gamePaytableSteps[2];
    expect(editStep?.id).toBe("game-paytable-edit-award");
    const beforeValue = draft.revision.get().value;
    const revBaseline = editStep?.captureBaseline?.(ctx);
    expect(editStep?.isSatisfied?.(ctx, revBaseline, null)).toBe(false);

    const onRevision = vi.fn();
    const unsubRevision = editStep?.subscribe?.(ctx, onRevision);
    await editStep?.performSkip?.(ctx);
    // Edit + Undo fires revision changes and restores original draft cleanly.
    expect(onRevision).toHaveBeenCalled();
    expect(draft.revision.get().value).toEqual(beforeValue);
    expect(draft.history.get().position).toBe(0);
    unsubRevision?.();

    // Direct manual edit satisfies isSatisfied relative to baseline.
    const manualBaseline = editStep?.captureBaseline?.(ctx);
    draft.edit("Lock cherry 5", (value) => ({
      ...value,
      paytable: {
        increment: "0.1",
        rules: [{ symbolId: "cherry", count: 5, policy: "Locked" as const }],
      },
    }));
    expect(editStep?.isSatisfied?.(ctx, manualBaseline, null)).toBe(true);
    draft.undo();
    expect(draft.revision.get().value).toEqual(beforeValue);
  });
});

describe("gamePaylinesSteps", () => {
  it("declares Paylines entry contracts and satisfies on paylines:overlay event or draft edit", async () => {
    expect(gamePaylinesSteps).toHaveLength(2);
    for (const step of gamePaylinesSteps) {
      expect(step.entry).toEqual({ stage: "game", gameView: "Paylines" });
    }

    const root = document.createElement("div");
    const toggle = document.createElement("button");
    toggle.setAttribute("data-tour", "paylines-overlay-toggle");
    const toggleClick = vi.fn(() =>
      emitTourEvent({ type: "paylines:overlay" }),
    );
    toggle.addEventListener("click", toggleClick);
    root.append(toggle);
    document.body.append(root);

    try {
      const { ctx } = createOrchardContext(root);
      const toggleStep = gamePaylinesSteps[1];
      expect(toggleStep?.id).toBe("game-paylines-toggle-overlay");
      const baseline = toggleStep?.captureBaseline?.(ctx);
      expect(toggleStep?.isSatisfied?.(ctx, baseline, null)).toBe(false);

      const onChange = vi.fn();
      const unsub = toggleStep?.subscribe?.(ctx, onChange);

      emitTourEvent({ type: "reels:scrub" });
      expect(onChange).not.toHaveBeenCalled();

      await toggleStep?.performSkip?.(ctx);
      expect(toggleClick).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(
        toggleStep?.isSatisfied?.(ctx, baseline, { type: "paylines:overlay" }),
      ).toBe(true);
      unsub?.();
    } finally {
      root.remove();
    }
  });
});

describe("gameWinRulesSteps", () => {
  it("declares Win Rules entry contracts and satisfies on rule card click or grid paint", async () => {
    expect(gameWinRulesSteps).toHaveLength(2);
    for (const step of gameWinRulesSteps) {
      expect(step.entry).toEqual({ stage: "game", gameView: "Win Rules" });
    }

    const root = document.createElement("div");
    const cards = document.createElement("div");
    cards.setAttribute("data-tour", "win-rules-cards");
    const ruleBtn = document.createElement("button");
    const cardClick = vi.fn(() =>
      emitTourEvent({ type: "win-rules:interact" }),
    );
    ruleBtn.addEventListener("click", cardClick);
    cards.append(ruleBtn);
    root.append(cards);
    document.body.append(root);

    try {
      const { ctx } = createOrchardContext(root);
      const interactStep = gameWinRulesSteps[1];
      expect(interactStep?.id).toBe("game-win-rules-interact");
      const baseline = interactStep?.captureBaseline?.(ctx);
      expect(interactStep?.isSatisfied?.(ctx, baseline, null)).toBe(false);

      const onChange = vi.fn();
      const unsub = interactStep?.subscribe?.(ctx, onChange);

      await interactStep?.performSkip?.(ctx);
      expect(cardClick).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(
        interactStep?.isSatisfied?.(ctx, baseline, {
          type: "win-rules:interact",
        }),
      ).toBe(true);
      unsub?.();
    } finally {
      root.remove();
    }
  });
});

describe("gameFeaturesSteps", () => {
  it("declares Features entry contracts, opens Test tab, and steps through Free Spins replay", async () => {
    expect(gameFeaturesSteps).toHaveLength(3);
    for (const step of gameFeaturesSteps) {
      expect(step.entry).toEqual({ stage: "game", gameView: "Features" });
    }

    const root = document.createElement("div");
    const flowTab = document.createElement("button");
    flowTab.setAttribute("data-tour", "features-flow-tab");
    const flowClick = vi.fn();
    flowTab.addEventListener("click", flowClick);

    const testTab = document.createElement("button");
    testTab.setAttribute("data-tour", "features-test-tab");
    const testClick = vi.fn(() =>
      emitTourEvent({ type: "features:test-open" }),
    );
    testTab.addEventListener("click", testClick);

    const stepBtn = document.createElement("button");
    stepBtn.setAttribute("data-tour", "features-test-step");
    const stepClick = vi.fn(() =>
      emitTourEvent({ type: "features:test-step" }),
    );
    stepBtn.addEventListener("click", stepClick);

    root.append(flowTab, testTab, stepBtn);
    document.body.append(root);

    try {
      const { ctx } = createOrchardContext(root);

      // Step 1 before clicks Flow tab if features-flow isn't currently mounted.
      const introStep = gameFeaturesSteps[0];
      await introStep?.before?.(ctx, new AbortController().signal);
      expect(flowClick).toHaveBeenCalledTimes(1);

      // Step 2: open Test view
      const openTestStep = gameFeaturesSteps[1];
      expect(openTestStep?.id).toBe("game-features-open-test");
      const onOpenTest = vi.fn();
      const unsubOpen = openTestStep?.subscribe?.(ctx, onOpenTest);
      expect(openTestStep?.isSatisfied?.(ctx, null, null)).toBe(false);

      await openTestStep?.performSkip?.(ctx);
      expect(testClick).toHaveBeenCalledTimes(1);
      expect(onOpenTest).toHaveBeenCalledTimes(1);
      expect(
        openTestStep?.isSatisfied?.(ctx, null, { type: "features:test-open" }),
      ).toBe(true);
      unsubOpen?.();

      // Step 3: step through replay
      const stepReplay = gameFeaturesSteps[2];
      expect(stepReplay?.id).toBe("game-features-step-replay");
      const onStep = vi.fn();
      const unsubStep = stepReplay?.subscribe?.(ctx, onStep);
      expect(stepReplay?.isSatisfied?.(ctx, null, null)).toBe(false);

      await stepReplay?.performSkip?.(ctx);
      expect(stepClick).toHaveBeenCalledTimes(1);
      expect(onStep).toHaveBeenCalledTimes(1);
      expect(
        stepReplay?.isSatisfied?.(ctx, null, { type: "features:test-step" }),
      ).toBe(true);
      unsubStep?.();
    } finally {
      root.remove();
    }
  });
});
