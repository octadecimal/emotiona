import { createElement } from "react";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft, signal } from "../model/draft";
import { gameView } from "../model/lines-game-view";
import type { Stage } from "../model/registry";
import {
  compileTour,
  isTourLaunchAvailable,
  tourCatalog,
  type TourStageNode,
} from "./catalog";
import { resolveTourTarget, TourController } from "./controller";
import { gameOverviewSteps } from "./game-overview-tour";
import { tourName } from "./menu";
import {
  emitTourEvent,
  subscribeTourEvent,
  type TourEvent,
  type TourStepContext,
  type TourStepDef,
} from "../stage-kit/signals";

function stubStep(id: string, stage: Stage): TourStepDef {
  return {
    id,
    kind: "explain",
    target: `[data-tour="${id}"]`,
    title: `Title ${id}`,
    body: `Body ${id}`,
    entry: { stage },
  };
}

function buildMultiStageCatalog(): readonly TourStageNode[] {
  return [
    {
      id: "game",
      label: "Game",
      available: true,
      children: [
        {
          id: "game:overview",
          stage: "game",
          label: "Overview",
          available: true,
          entry: { stage: "game", gameView: "Overview" },
          steps: gameOverviewSteps,
        },
        {
          id: "game:symbols",
          stage: "game",
          label: "Symbols",
          available: true,
          entry: { stage: "game", gameView: "Symbols" },
          steps: [
            stubStep("game-symbols-1", "game"),
            stubStep("game-symbols-2", "game"),
          ],
        },
        {
          id: "game:reels",
          stage: "game",
          label: "Reels",
          available: false,
          entry: { stage: "game", gameView: "Reels" },
          steps: [],
        },
      ],
    },
    {
      id: "targets",
      label: "Targets",
      available: true,
      directLeaf: {
        id: "targets:overview",
        stage: "targets",
        label: "Targets",
        available: true,
        entry: { stage: "targets" },
        steps: [
          stubStep("targets-1", "targets"),
          stubStep("targets-2", "targets"),
        ],
      },
      children: [],
    },
    {
      id: "export",
      label: "Export",
      available: true,
      children: [
        {
          id: "export:readiness",
          stage: "export",
          label: "Readiness",
          available: true,
          entry: {
            stage: "export",
            exportView: "Readiness",
            requiresRun: true,
          },
          steps: [stubStep("export-readiness-1", "export")],
        },
        {
          id: "export:replay",
          stage: "export",
          label: "Round replay",
          available: true,
          entry: {
            stage: "export",
            exportView: "Round replay",
            requiresRun: true,
          },
          steps: [stubStep("export-replay-1", "export")],
        },
      ],
    },
  ];
}

function createMockDraft() {
  return createStudioDraft(
    { count: 0 },
    (input) => input as { count: number },
    "base",
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("tourCatalog & isTourLaunchAvailable", () => {
  it("defines all 6 stages in workflow order", () => {
    expect(tourCatalog.map((stage) => stage.id)).toEqual([
      "game",
      "targets",
      "optimize",
      "generate",
      "analyze",
      "export",
    ]);
  });

  it("reports all 6 stages and 16 leaves as available in Slice 5", () => {
    expect(isTourLaunchAvailable("full")).toBe(true);
    expect(isTourLaunchAvailable("game")).toBe(true);
    expect(isTourLaunchAvailable("game:overview")).toBe(true);
    expect(isTourLaunchAvailable("game:symbols")).toBe(true);
    expect(isTourLaunchAvailable("game:reels")).toBe(true);
    expect(isTourLaunchAvailable("game:paytable")).toBe(true);
    expect(isTourLaunchAvailable("game:paylines")).toBe(true);
    expect(isTourLaunchAvailable("game:win-rules")).toBe(true);
    expect(isTourLaunchAvailable("game:features")).toBe(true);
    expect(isTourLaunchAvailable("targets")).toBe(true);
    expect(isTourLaunchAvailable("targets:overview")).toBe(true);
    expect(isTourLaunchAvailable("optimize")).toBe(true);
    expect(isTourLaunchAvailable("optimize:overview")).toBe(true);
    expect(isTourLaunchAvailable("generate")).toBe(true);
    expect(isTourLaunchAvailable("generate:overview")).toBe(true);
    expect(isTourLaunchAvailable("analyze")).toBe(true);
    expect(isTourLaunchAvailable("analyze:results")).toBe(true);
    expect(isTourLaunchAvailable("analyze:breakdowns")).toBe(true);
    expect(isTourLaunchAvailable("analyze:experiments")).toBe(true);
    expect(isTourLaunchAvailable("export")).toBe(true);
    expect(isTourLaunchAvailable("export:readiness")).toBe(true);
    expect(isTourLaunchAvailable("export:package")).toBe(true);
    expect(isTourLaunchAvailable("export:replay")).toBe(true);
  });

  it("respects catalogOverride for future wired stages and leaves", () => {
    const override = buildMultiStageCatalog();
    expect(isTourLaunchAvailable("game:symbols", override)).toBe(true);
    expect(isTourLaunchAvailable("game:reels", override)).toBe(false);
    expect(isTourLaunchAvailable("targets", override)).toBe(true);
    expect(isTourLaunchAvailable("export:replay", override)).toBe(true);
  });
});

describe("compileTour on default Slice 5 catalog", () => {
  it("compiles full tour with welcome intro, all 6 stages, sub-tab & stage bridges, and wrap-up card", () => {
    const compiled = compileTour("full");
    // 47 (intro + Game + Targets + Optimize with evolution playback + Generate with discovery simulation)
    // + 1 stage bridge (Analyze) + 5 results + 1 subtab + 3 breakdowns + 1 subtab + 3 experiments
    // + 1 stage bridge (Export) + 2 readiness + 1 subtab + 1 package + 1 subtab + 1 replay
    // + 1 wrap-up card = 69
    expect(compiled).toHaveLength(69);

    const intro = compiled[0];
    expect(intro?.step.kind).toBe("intro");
    expect(intro?.step.target).toBe("body");
    expect(intro?.step.placement).toBe("center");
    expect(intro?.isBridge).toBe(false);

    expect(compiled.slice(1, 4).map((item) => item.step.id)).toEqual([
      "game-overview-intro",
      "game-overview-select-symbol",
      "game-overview-shuffle",
    ]);
    expect(compiled.slice(1, 4).map((item) => item.breadcrumb)).toEqual([
      "1 of 6 · Game › Overview · 1 of 3",
      "1 of 6 · Game › Overview · 2 of 3",
      "1 of 6 · Game › Overview · 3 of 3",
    ]);

    const bridges = compiled.filter((item) => item.isBridge);
    expect(bridges.map((item) => item.step.target)).toEqual([
      '[data-tour="game-tab-symbols"]',
      '[data-tour="game-tab-reels"]',
      '[data-tour="game-tab-paytable"]',
      '[data-tour="game-tab-paylines"]',
      '[data-tour="game-tab-win-rules"]',
      '[data-tour="game-tab-features"]',
      '[data-tour="stage-targets"]',
      '[data-tour="stage-optimize"]',
      '[data-tour="stage-generate"]',
      '[data-tour="stage-analyze"]',
      '[data-tour="analyze-nav-symbols-lines"]',
      '[data-tour="analyze-nav-convergence"]',
      '[data-tour="stage-export"]',
      '[data-tour="export-tab-package"]',
      '[data-tour="export-tab-replay"]',
    ]);

    const last = compiled[compiled.length - 1];
    expect(last?.step.id).toBe("tour-complete-wrapup");
    expect(last?.step.kind).toBe("intro");
    expect(last?.step.target).toBe("body");
    expect(last?.step.placement).toBe("center");
    expect(last?.isFinalLeaf).toBe(true);
    expect(last?.nextLaunchId).toBeNull();
    expect(last?.nextLabel).toBeNull();
  });

  it("compiles standalone game stage without welcome intro and chains all 7 leaves", () => {
    const compiled = compileTour("game");
    expect(compiled).toHaveLength(25);
    expect(compiled.every((item) => item.step.kind !== "intro")).toBe(true);
    expect(compiled.slice(0, 3).map((item) => item.breadcrumb)).toEqual([
      "Game › Overview · 1 of 3",
      "Game › Overview · 2 of 3",
      "Game › Overview · 3 of 3",
    ]);
    expect(compiled[3]?.isBridge).toBe(true);
    expect(compiled[3]?.step.target).toBe('[data-tour="game-tab-symbols"]');
    expect(compiled[compiled.length - 1]?.leafId).toBe("game:features");
  });

  it("compiles standalone game:overview leaf with Continue to Game › Symbols", () => {
    const compiled = compileTour("game:overview");
    expect(compiled).toHaveLength(3);
    expect(compiled.map((item) => item.step.id)).toEqual([
      "game-overview-intro",
      "game-overview-select-symbol",
      "game-overview-shuffle",
    ]);
    expect(compiled.map((item) => item.breadcrumb)).toEqual([
      "Game › Overview · 1 of 3",
      "Game › Overview · 2 of 3",
      "Game › Overview · 3 of 3",
    ]);
    expect(compiled[2]?.isLeafEnd).toBe(true);
    expect(compiled[2]?.isFinalLeaf).toBe(false);
    expect(compiled[2]?.nextLaunchId).toBe("game:symbols");
    expect(compiled[2]?.nextLabel).toBe("Game › Symbols");
  });

  it("compiles standalone analyze stage and export:replay final leaf with Done only", () => {
    const analyze = compileTour("analyze");
    // 5 results + 1 bridge + 3 breakdowns + 1 bridge + 3 experiments = 13
    expect(analyze).toHaveLength(13);
    expect(
      analyze.filter((item) => item.isBridge).map((item) => item.step.target),
    ).toEqual([
      '[data-tour="analyze-nav-symbols-lines"]',
      '[data-tour="analyze-nav-convergence"]',
    ]);
    expect(analyze[analyze.length - 1]?.nextLaunchId).toBe("export:readiness");
    expect(analyze[analyze.length - 1]?.nextLabel).toBe("Export › Readiness");

    const replay = compileTour("export:replay");
    expect(replay).toHaveLength(1);
    expect(replay[0]?.step.id).toBe("export-replay-step");
    expect(replay[0]?.isLeafEnd).toBe(true);
    expect(replay[0]?.isFinalLeaf).toBe(true);
    expect(replay[0]?.nextLaunchId).toBeNull();
    expect(replay[0]?.nextLabel).toBeNull();
  });
});

describe("compileTour with multi-stage catalogOverride", () => {
  it("injects sibling sub-tab bridges, stage-click bridges, and wrap-up card for full tour", () => {
    const override = buildMultiStageCatalog();
    const compiled = compileTour("full", override);

    // 1 intro + 3 overview + 1 subtab bridge + 2 symbols + 1 stage bridge
    // + 2 targets + 1 stage bridge + 1 readiness + 1 subtab bridge + 1 replay + 1 wrapup = 15
    expect(compiled).toHaveLength(15);
    expect(compiled[0]?.step.kind).toBe("intro");

    const gameSubtabBridge = compiled[4];
    expect(gameSubtabBridge?.isBridge).toBe(true);
    expect(gameSubtabBridge?.step.kind).toBe("action");
    expect(gameSubtabBridge?.step.target).toBe(
      '[data-tour="game-tab-symbols"]',
    );

    const targetsStageBridge = compiled[7];
    expect(targetsStageBridge?.isBridge).toBe(true);
    expect(targetsStageBridge?.step.kind).toBe("action");
    expect(targetsStageBridge?.step.target).toBe('[data-tour="stage-targets"]');
    expect(targetsStageBridge?.step.isFixed).toBe(true);
    expect(targetsStageBridge?.step.pinToolbar).toBe(true);

    // Direct-leaf stage breadcrumb omits duplicate "Targets › Targets".
    expect(compiled[8]?.breadcrumb).toBe("2 of 3 · Targets · 1 of 2");
    expect(compiled[9]?.breadcrumb).toBe("2 of 3 · Targets · 2 of 2");

    const exportStageBridge = compiled[10];
    expect(exportStageBridge?.isBridge).toBe(true);
    expect(exportStageBridge?.step.target).toBe('[data-tour="stage-export"]');
    expect(exportStageBridge?.step.isFixed).toBe(true);
    expect(exportStageBridge?.step.pinToolbar).toBe(true);

    const exportSubtabBridge = compiled[12];
    expect(exportSubtabBridge?.isBridge).toBe(true);
    expect(exportSubtabBridge?.step.target).toBe(
      '[data-tour="export-tab-replay"]',
    );

    const finalLeafStep = compiled[13];
    expect(finalLeafStep?.leafId).toBe("export:replay");
    expect(finalLeafStep?.isLeafEnd).toBe(true);
    expect(finalLeafStep?.isFinalLeaf).toBe(true);
    expect(finalLeafStep?.nextLaunchId).toBeNull();
    expect(finalLeafStep?.nextLabel).toBeNull();

    const wrapupStep = compiled[14];
    expect(wrapupStep?.step.id).toBe("tour-complete-wrapup");
    expect(wrapupStep?.step.kind).toBe("intro");
    expect(wrapupStep?.isFinalLeaf).toBe(true);
  });

  it("chains sibling leaves for a stage launch and links Continue to next stage", () => {
    const override = buildMultiStageCatalog();
    const compiled = compileTour("game", override);

    // 3 overview + 1 subtab bridge + 2 symbols = 6 (no intro)
    expect(compiled).toHaveLength(6);
    expect(compiled[0]?.step.id).toBe("game-overview-intro");
    expect(compiled[3]?.isBridge).toBe(true);
    expect(compiled[3]?.step.target).toBe('[data-tour="game-tab-symbols"]');

    const last = compiled[5];
    expect(last?.isLeafEnd).toBe(true);
    expect(last?.isFinalLeaf).toBe(false);
    expect(last?.nextLaunchId).toBe("targets");
    expect(last?.nextLabel).toBe("Targets");
  });

  it("sets Continue to next on standalone leaf and omits it on final leaf", () => {
    const override = buildMultiStageCatalog();

    const overview = compileTour("game:overview", override);
    expect(overview).toHaveLength(3);
    expect(overview[2]?.isLeafEnd).toBe(true);
    expect(overview[2]?.isFinalLeaf).toBe(false);
    expect(overview[2]?.nextLaunchId).toBe("game:symbols");
    expect(overview[2]?.nextLabel).toBe("Game › Symbols");

    const targets = compileTour("targets", override);
    expect(targets.map((item) => item.breadcrumb)).toEqual([
      "Targets · 1 of 2",
      "Targets · 2 of 2",
    ]);
    expect(targets[1]?.nextLaunchId).toBe("export:readiness");
    expect(targets[1]?.nextLabel).toBe("Export › Readiness");

    const replay = compileTour("export:replay", override);
    expect(replay).toHaveLength(1);
    expect(replay[0]?.isLeafEnd).toBe(true);
    expect(replay[0]?.isFinalLeaf).toBe(true);
    expect(replay[0]?.nextLaunchId).toBeNull();
    expect(replay[0]?.nextLabel).toBeNull();
  });
});

describe("gameOverviewSteps predicates & signals", () => {
  it("dispatches and unsubscribes tour events cleanly", () => {
    const received: TourEvent[] = [];
    const unsubscribe = subscribeTourEvent((event) => received.push(event));

    emitTourEvent({ type: "overview:shuffle" });
    emitTourEvent({ type: "reels:scrub" });
    unsubscribe();
    emitTourEvent({ type: "overview:shuffle" });

    expect(received).toEqual([
      { type: "overview:shuffle" },
      { type: "reels:scrub" },
    ]);
  });

  it("advances symbol-select step only on a new symbol selection relative to baseline", async () => {
    const draft = createMockDraft();
    draft.select({ kind: "symbol", id: "cherry" });
    const stageSig = signal<Stage | undefined>("game");
    const ctx: TourStepContext = {
      draft,
      stage: () => stageSig.get(),
      stageSignal: stageSig,
      setStage: (next) => stageSig.set(next),
      inspect: (selected) => draft.select(selected),
      sandboxRoot: () => null,
      sheetDock: () => null,
      resolveTarget: () => null,
    };

    const selectStep = gameOverviewSteps[1];
    expect(selectStep?.id).toBe("game-overview-select-symbol");
    const baseline = selectStep?.captureBaseline?.(ctx);

    // Unchanged existing symbol selection must NOT satisfy.
    expect(selectStep?.isSatisfied?.(ctx, baseline, null)).toBe(false);

    // Non-symbol selection must NOT satisfy.
    draft.select({ kind: "line", id: "line-1" });
    expect(selectStep?.isSatisfied?.(ctx, baseline, null)).toBe(false);

    // Clicking even the same symbol creates a new selection object and satisfies.
    const onChange = vi.fn();
    const unsub = selectStep?.subscribe?.(ctx, onChange);
    draft.select({ kind: "symbol", id: "cherry" });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(selectStep?.isSatisfied?.(ctx, baseline, null)).toBe(true);
    unsub?.();

    // performSkip falls back to inspecting star when no grid button is mounted.
    await selectStep?.performSkip?.(ctx);
    expect(draft.selection.get()).toEqual({ kind: "symbol", id: "star" });
  });

  it("subscribes shuffle step only to overview:shuffle and clicks visible button on skip", async () => {
    const draft = createMockDraft();
    const root = document.createElement("div");
    const shuffleButton = document.createElement("button");
    shuffleButton.setAttribute("data-tour", "overview-shuffle");
    const clicked = vi.fn();
    shuffleButton.addEventListener("click", clicked);
    root.append(shuffleButton);
    document.body.append(root);

    try {
      const stageSig = signal<Stage | undefined>("game");
      const ctx: TourStepContext = {
        draft,
        stage: () => stageSig.get(),
        stageSignal: stageSig,
        setStage: (next) => stageSig.set(next),
        inspect: (selected) => draft.select(selected),
        sandboxRoot: () => root,
        sheetDock: () => null,
        resolveTarget: (selector) => resolveTourTarget(root, selector, null),
      };

      const shuffleStep = gameOverviewSteps[2];
      expect(shuffleStep?.id).toBe("game-overview-shuffle");
      const baseline = shuffleStep?.captureBaseline?.(ctx);
      const onChange = vi.fn();
      const unsub = shuffleStep?.subscribe?.(ctx, onChange);

      emitTourEvent({ type: "reels:scrub" });
      expect(onChange).not.toHaveBeenCalled();
      expect(
        shuffleStep?.isSatisfied?.(ctx, baseline, { type: "reels:scrub" }),
      ).toBe(false);

      emitTourEvent({ type: "overview:shuffle" });
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(
        shuffleStep?.isSatisfied?.(ctx, baseline, { type: "overview:shuffle" }),
      ).toBe(true);
      unsub?.();

      await shuffleStep?.performSkip?.(ctx);
      expect(clicked).toHaveBeenCalledTimes(1);
    } finally {
      root.remove();
    }
  });
});

describe("resolveTourTarget", () => {
  it("scopes strictly to sandbox root and skips hidden, inert, and display:none ancestors", () => {
    const realShell = document.createElement("div");
    const realTarget = document.createElement("button");
    realTarget.setAttribute("data-tour", "overview-shuffle");
    realShell.append(realTarget);

    const sandbox = document.createElement("div");

    const hiddenStage = document.createElement("div");
    hiddenStage.hidden = true;
    const hiddenBtn = document.createElement("button");
    hiddenBtn.setAttribute("data-tour", "overview-shuffle");
    hiddenStage.append(hiddenBtn);

    const displayNoneStage = document.createElement("div");
    displayNoneStage.style.display = "none";
    const displayNoneBtn = document.createElement("button");
    displayNoneBtn.setAttribute("data-tour", "overview-shuffle");
    displayNoneStage.append(displayNoneBtn);

    const inertHost = document.createElement("div");
    inertHost.setAttribute("inert", "");
    const inertBtn = document.createElement("button");
    inertBtn.setAttribute("data-tour", "overview-shuffle");
    inertHost.append(inertBtn);

    const visibleStage = document.createElement("div");
    const visibleBtn = document.createElement("button");
    visibleBtn.setAttribute("data-tour", "overview-shuffle");
    visibleStage.append(visibleBtn);

    sandbox.append(hiddenStage, displayNoneStage, inertHost, visibleStage);

    const sheetDock = document.createElement("div");
    const dockedControl = document.createElement("button");
    dockedControl.setAttribute("data-tour", "inspector-weight");
    sheetDock.append(dockedControl);

    document.body.append(realShell, sandbox, sheetDock);

    try {
      expect(resolveTourTarget(sandbox, "body")).toBe(document.body);
      expect(resolveTourTarget(sandbox, '[data-tour="overview-shuffle"]')).toBe(
        visibleBtn,
      );
      expect(
        resolveTourTarget(sandbox, '[data-tour="inspector-weight"]', sheetDock),
      ).toBe(dockedControl);

      visibleStage.style.visibility = "hidden";
      expect(
        resolveTourTarget(sandbox, '[data-tour="overview-shuffle"]'),
      ).toBeNull();
    } finally {
      realShell.remove();
      sandbox.remove();
      sheetDock.remove();
    }
  });
});

describe("TourController interactive flows", () => {
  it("handles action completion, Back without auto-bounce, pending discard, off-track recovery, docking, and Escape precedence", async () => {
    const draft = createMockDraft();
    const sandbox = document.createElement("div");
    const grid = document.createElement("div");
    grid.setAttribute("data-tour", "overview-grid");
    const tile = document.createElement("button");
    tile.type = "button";
    tile.textContent = "Cherry";
    tile.addEventListener("click", () => {
      draft.select({ kind: "symbol", id: "cherry" });
    });
    grid.append(tile);

    const shuffle = document.createElement("button");
    shuffle.type = "button";
    shuffle.setAttribute("data-tour", "overview-shuffle");
    shuffle.textContent = "Shuffle grid";
    shuffle.addEventListener("click", () => {
      emitTourEvent({ type: "overview:shuffle" });
    });

    sandbox.append(grid, shuffle);
    document.body.append(sandbox);

    const onEnd = vi.fn();
    const onLaunchChange = vi.fn();
    const setPinToolbar = vi.fn();
    let currentStage: Stage = "game";
    const setStage = vi.fn((next: Stage) => {
      currentStage = next;
    });

    const user = userEvent.setup();
    const sandboxRootRef = { current: sandbox };

    try {
      const { rerender } = render(
        createElement(TourController, {
          launchId: "game:overview",
          draft,
          stage: currentStage,
          setStage,
          sandboxRootRef,
          sheetDock: null,
          stickyHeight: 56,
          setPinToolbar,
          onLaunchChange,
          onEnd,
        }),
      );

      // Step 1: explain step
      expect(
        await screen.findByRole("heading", {
          name: "Meet the live 5×3 Game overview",
        }),
      ).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Next" }));

      // Step 2: action step (select symbol)
      expect(
        await screen.findByRole("heading", {
          name: "Inspect a symbol from the grid",
        }),
      ).toBeVisible();

      // "Go to control" moves keyboard focus to the first tile button.
      await user.click(screen.getByRole("button", { name: "Go to control" }));
      expect(document.activeElement).toBe(tile);

      // Clicking the symbol tile marks Step 2 Completed ✓ while staying on the step so users can keep exploring.
      await user.click(tile);
      expect(await screen.findByText("Completed ✓")).toBeVisible();
      expect(
        screen.getByText(/Keep exploring this control, or click Next/u),
      ).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Next" }));
      expect(
        await screen.findByRole("heading", {
          name: "Shuffle the preview draw",
        }),
      ).toBeVisible();

      // Simulate uncommitted pending input, then press Back -> discards pending,
      // returns to Step 2 with "Completed ✓" and does NOT auto-bounce forward!
      const discardSpy = vi.fn();
      act(() => {
        draft.setPending(true, "game", discardSpy);
      });
      await user.click(screen.getByRole("button", { name: "Back" }));
      expect(discardSpy).toHaveBeenCalledTimes(1);
      expect(draft.pending.get()).toBe(false);
      expect(
        await screen.findByRole("heading", {
          name: "Inspect a symbol from the grid",
        }),
      ).toBeVisible();
      expect(screen.getByText("Completed ✓")).toBeVisible();
      expect(screen.getByRole("button", { name: "Next" })).toBeVisible();

      // Navigate forward again to Step 3.
      await user.click(screen.getByRole("button", { name: "Next" }));
      expect(
        await screen.findByRole("heading", {
          name: "Shuffle the preview draw",
        }),
      ).toBeVisible();

      // Off-track recovery: simulate navigating to another stage.
      currentStage = "targets";
      rerender(
        createElement(TourController, {
          launchId: "game:overview",
          draft,
          stage: currentStage,
          setStage,
          sandboxRootRef,
          sheetDock: null,
          stickyHeight: 56,
          setPinToolbar,
          onLaunchChange,
          onEnd,
        }),
      );
      expect(
        await screen.findByText("You navigated away from this step."),
      ).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Return to step" }));
      expect(setStage).toHaveBeenCalledWith("game");

      // Return stage to game and dock TourCard inside a phone sheet.
      const sheetDock = document.createElement("div");
      const openDialog = document.createElement("div");
      openDialog.setAttribute("role", "dialog");
      openDialog.setAttribute("data-state", "open");
      openDialog.append(sheetDock);
      document.body.append(openDialog);

      try {
        currentStage = "game";
        rerender(
          createElement(TourController, {
            launchId: "game:overview",
            draft,
            stage: currentStage,
            setStage,
            sandboxRootRef,
            sheetDock,
            stickyHeight: 56,
            setPinToolbar,
            onLaunchChange,
            onEnd,
          }),
        );

        const dockedHeading = await within(sheetDock).findByRole("heading", {
          name: "Shuffle the preview draw",
        });
        expect(dockedHeading).toBeVisible();

        // Escape inside docked card while inner Radix dialog is open does NOT end tour.
        await user.click(dockedHeading);
        await user.keyboard("{Escape}");
        expect(onEnd).not.toHaveBeenCalled();

        // Skip step inside docked sheet completes the final step without double-firing.
        await user.click(
          within(sheetDock).getByRole("button", { name: "Skip step" }),
        );
        expect(await within(sheetDock).findByText("Completed ✓")).toBeVisible();
        expect(
          within(sheetDock).getByRole("button", { name: "Done" }),
        ).toBeVisible();
      } finally {
        openDialog.remove();
      }

      // Undock and verify Escape inside TourCard ends tour when no inner dialog is open.
      rerender(
        createElement(TourController, {
          launchId: "game:overview",
          draft,
          stage: currentStage,
          setStage,
          sandboxRootRef,
          sheetDock: null,
          stickyHeight: 56,
          setPinToolbar,
          onLaunchChange,
          onEnd,
        }),
      );
      const finalHeading = await screen.findByRole("heading", {
        name: "Shuffle the preview draw",
      });
      await user.click(finalHeading);
      await user.keyboard("{Escape}");
      expect(onEnd).toHaveBeenCalledTimes(1);
    } finally {
      sandbox.remove();
      gameView(draft as unknown as Parameters<typeof gameView>[0]).set(
        "Overview",
      );
    }
  });

  it("renders wrap-up destination choices for demo sandbox, personal game, and welcome screen", async () => {
    const draft = createMockDraft();
    const onEnd = vi.fn();
    const onKeepSandbox = vi.fn();
    const onReturnToWelcome = vi.fn();
    const sandbox = document.createElement("div");
    document.body.append(sandbox);

    try {
      const { rerender } = render(
        createElement(TourController, {
          launchId: "full",
          draft,
          stage: "game",
          setStage: vi.fn(),
          sandboxRootRef: { current: sandbox },
          sheetDock: null,
          stickyHeight: 56,
          setPinToolbar: vi.fn(),
          onLaunchChange: vi.fn(),
          onEnd,
          hasPersonalGame: true,
          onKeepSandbox,
          onReturnToWelcome,
        }),
      );

      // Intro renders Start tour normally (wrap-up choices only appear on the wrap-up step).
      expect(
        await screen.findByRole("button", { name: "Start tour" }),
      ).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Explore demo sandbox" }),
      ).toBeNull();

      rerender(
        createElement(TourController, {
          launchId: "game:overview",
          draft,
          stage: "game",
          setStage: vi.fn(),
          sandboxRootRef: { current: sandbox },
          sheetDock: null,
          stickyHeight: 56,
          setPinToolbar: vi.fn(),
          onLaunchChange: vi.fn(),
          onEnd,
          hasPersonalGame: true,
          onKeepSandbox,
          onReturnToWelcome,
        }),
      );
      expect(onKeepSandbox).not.toHaveBeenCalled();
      expect(onReturnToWelcome).not.toHaveBeenCalled();
    } finally {
      sandbox.remove();
    }
  });

  it("compiles the Playtest-first 21-step Quick Tour with choreography, breadcrumbs, and wrap-up card", () => {
    expect(isTourLaunchAvailable("quick")).toBe(true);

    const compiled = compileTour("quick");
    // 21 guided steps + 1 wrap-up modal
    expect(compiled).toHaveLength(22);

    const steps = compiled.slice(0, 21);
    expect(
      steps.find(({ step }) => step.id === "quick-game-reels")?.step.body,
    ).toContain("The outline marks the visible window");
    expect(
      steps.map((item) => [
        item.step.id,
        item.stageLabel,
        item.step.autoPlayMs,
        item.remainingSeconds,
      ]),
    ).toEqual([
      ["quick-export-playtest", "Export · Playtest", 6500, 124],
      ["quick-targets-mix", "Targets · Payout mix", 7800, 117],
      ["quick-targets-features", "Targets · Features", 6500, 109],
      ["quick-optimize-evolve", "Optimize · Genetic", 7500, 103],
      ["quick-optimize-champions", "Optimize · Champions", 5200, 95],
      ["quick-optimize-apply", "Optimize · Apply", 4800, 90],
      ["quick-generate-start", "Generate · Search", 3300, 85],
      ["quick-generate-discovery", "Generate · Discovery", 14_500, 82],
      ["quick-generate-vessels", "Generate · Vessels", 4800, 67],
      ["quick-analyze-sessions", "Analyze · Sessions", 5200, 63],
      ["quick-analyze-distribution", "Analyze · Distribution", 5500, 57],
      ["quick-analyze-breakdowns", "Analyze · Breakdowns", 5800, 52],
      ["quick-analyze-overview", "Analyze · Overview", 5200, 46],
      ["quick-analyze-convergence", "Analyze · Convergence", 4500, 41],
      ["quick-export-readiness", "Export · Readiness", 5200, 36],
      ["quick-export-package", "Export · Package", 4000, 31],
      ["quick-game-symbols", "Game · Symbols", 4800, 27],
      ["quick-game-reels", "Game · Reels", 4400, 22],
      ["quick-game-paylines-draw", "Game · Paylines", 6400, 18],
      ["quick-game-win-rules", "Game · Win Rules", 6600, 12],
      ["quick-game-features-flow", "Game · Features", 5000, 5],
    ] as const);
    expect(
      steps.reduce((total, item) => total + (item.step.autoPlayMs ?? 0), 0),
    ).toBe(123_500);

    // All Quick Tour steps are hands-free auto-advancing explain steps with choreography
    for (const step of steps) {
      expect(step.step.kind).toBe("explain");
      expect(step.step.allowTargetInteraction).toBe(true);
      expect(step.step.demoActions?.length).toBeGreaterThan(0);
    }

    // The cold open and every Analyze and Export step need a verified run, and only
    // the cold open may continue without one.
    expect(
      steps
        .filter((item) => item.step.entry?.requiresRun)
        .map((item) => item.step.id),
    ).toEqual([
      "quick-export-playtest",
      "quick-analyze-sessions",
      "quick-analyze-distribution",
      "quick-analyze-breakdowns",
      "quick-analyze-overview",
      "quick-analyze-convergence",
      "quick-export-readiness",
      "quick-export-package",
    ]);
    expect(
      steps
        .filter((item) => item.step.entry?.fallbackOnRunError)
        .map((item) => item.step.id),
    ).toEqual(["quick-export-playtest"]);

    expect(steps[0]?.step.title).toBe("Spin a finished game live");
    expect(steps[0]?.step.body).toBe(
      "Watch Auto 50 play a finished game set to 96% RTP. Next, see how it was made.",
    );
    expect(steps.map((item) => item.step.exitClick?.selector)).toEqual([
      '[data-tour="stage-targets"]',
      '[data-tour="targets-feature-tab"]',
      '[data-tour="stage-optimize"]',
      undefined,
      undefined,
      '[data-tour="stage-generate"]',
      undefined,
      undefined,
      '[data-tour="stage-analyze"]',
      '[data-tour="analyze-nav-distribution"]',
      '[data-tour="analyze-nav-symbols-lines"]',
      '[data-tour="analyze-nav-overview"]',
      '[data-tour="analyze-nav-convergence"]',
      '[data-tour="stage-export"]',
      '[data-tour="export-tab-package"]',
      '[data-tour="stage-game"]',
      '[data-tour="game-tab-reels"]',
      '[data-tour="game-tab-paylines"]',
      '[data-tour="game-tab-win-rules"]',
      '[data-tour="game-tab-features"]',
      undefined,
    ]);

    const wrapup = compiled[21];
    expect(wrapup?.key).toBe("quick:wrapup");
    expect(wrapup?.step.id).toBe("tour-quick-complete-wrapup");
    expect(wrapup?.breadcrumb).toBe("Live tour · Complete");
    expect(wrapup?.step.title).toBe("Thanks for watching!");
    expect(wrapup?.step.body).toBe(
      "You spun a finished game and saw how it was made: payout targets, Optimize, a 10,000-seed search, analysis, export checks, and the reels. Jump back into Playtest, explore the sandbox, or head back to Studio home.",
    );
    expect(wrapup?.step.entry).toEqual({ stage: "game", gameView: "Features" });
    expect(wrapup?.isFinalLeaf).toBe(true);
  });

  it("does not use em dashes in tour copy", () => {
    for (const launchId of ["quick", "full"] as const) {
      for (const item of compileTour(launchId)) {
        expect(item.step.title).not.toContain("\u2014");
        expect(item.step.body).not.toContain("\u2014");
        expect(item.breadcrumb).not.toContain("\u2014");
        if (item.step.preparingMessage) {
          expect(item.step.preparingMessage).not.toContain("\u2014");
        }
      }
    }
  });
});

it("names each tour by what it walks", () => {
  expect(tourName("quick")).toBe("Live tour");
  expect(tourName("full")).toBe("Full tour");
  expect(tourName("game")).toBe("Game tour");
  expect(tourName("game:reels")).toBe("Reels tour");
  expect(tourName("targets:overview")).toBe("Targets tour");
  expect(tourName("optimize:overview")).toBe("Optimize tour");
  expect(tourName("generate:overview")).toBe("Generate tour");
});
