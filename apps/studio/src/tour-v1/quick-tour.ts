import type { StudioDraft } from "../studio-preview/draft";
import { fitSession } from "../studio-preview/fit-session";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { orchardFreeSpins } from "../studio-preview/orchard-free-spins";
import type { Stage } from "../studio-preview/registry";
import { targetSelection, targetView } from "../targets/live-mix-display";
import {
  ensureGeneticTourConfig,
  waitForGeneticCandidatePreview,
  waitForGeneticReport,
} from "./optimize-tour";
import {
  emitTourEvent,
  subscribeTourEvent,
  type TourStepContext,
  type TourStepDef,
} from "./signals";

function asLinesDraft(ctx: TourStepContext): StudioDraft<LinesDraft> {
  return ctx.draft as unknown as StudioDraft<LinesDraft>;
}

const detunedQuickTourAwards: Readonly<
  Record<string, readonly [string, string, string]>
> = {
  cherry: ["0.2", "0.4", "0.6"],
  lemon: ["0.3", "0.6", "0.9"],
  bell: ["0.6", "1", "1.4"],
  star: ["0.4", "0.7", "1"],
  diamond: ["0.8", "1.2", "1.6"],
  seven: ["1", "1.5", "2"],
};

function prepareQuickTourGeneticBaseline(draft: StudioDraft<LinesDraft>): void {
  const session = fitSession(draft);
  const currentState = session.geneticState.get();
  if (currentState.kind === "running" || currentState.kind === "report") return;
  draft.edit("Prepare Quick Tour optimization baseline", () => ({
    ...orchardFreeSpins,
    awards: orchardFreeSpins.awards.map((award) => {
      const detuned = detunedQuickTourAwards[award.symbolId];
      const multiplier = detuned?.[award.count - 3] ?? award.multiplier;
      return { ...award, multiplier };
    }),
    ...(orchardFreeSpins.freeSpins && {
      freeSpins: {
        ...orchardFreeSpins.freeSpins,
        initialMultiplier: 1,
      },
    }),
  }));
}

export interface QuickTourStepEntry {
  readonly stage: Stage;
  readonly stageLabel: string;
  readonly remainingSeconds: number;
  readonly step: TourStepDef;
}

async function waitForSelector(
  ctx: TourStepContext,
  selector: string,
  signal: AbortSignal,
  timeoutMs = 15_000,
): Promise<HTMLElement | null> {
  const existing = ctx.resolveTarget(selector);
  if (signal.aborted || existing !== null) return existing;
  return new Promise((resolve) => {
    const started = performance.now();
    let frame = 0;
    const finish = (found: HTMLElement | null) => {
      cancelAnimationFrame(frame);
      signal.removeEventListener("abort", onAbort);
      resolve(found);
    };
    const onAbort = () => finish(null);
    const check = () => {
      if (signal.aborted) {
        finish(null);
        return;
      }
      const match = ctx.resolveTarget(selector);
      if (match !== null) {
        finish(match);
        return;
      }
      if (performance.now() - started >= timeoutMs) {
        finish(null);
        return;
      }
      frame = requestAnimationFrame(check);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    frame = requestAnimationFrame(check);
  });
}

async function openRunConsole(
  ctx: TourStepContext,
  desiredSelector: string,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted || ctx.resolveTarget(desiredSelector) !== null) return;
  await waitForSelector(
    ctx,
    `${desiredSelector}, [data-tour="generate-run-tab"], [aria-label="Live search"] button[title="Budget & new search"]`,
    signal,
    5_000,
  );
  if (signal.aborted || ctx.resolveTarget(desiredSelector) !== null) return;
  const runTab = ctx.resolveTarget('[data-tour="generate-run-tab"]');
  if (runTab) {
    if (runTab.getAttribute("aria-pressed") !== "true") {
      runTab.click();
    }
    await waitForSelector(ctx, desiredSelector, signal, 5_000);
    return;
  }
  const budgetBtn = ctx.resolveTarget(
    '[aria-label="Live search"] button[title="Budget & new search"]',
  );
  if (budgetBtn) {
    budgetBtn.click();
    await waitForSelector(ctx, desiredSelector, signal, 5_000);
  }
}

async function waitForSavedGeneration(
  ctx: TourStepContext,
  signal: AbortSignal,
): Promise<void> {
  const hasSaved = () => (ctx.generation?.()?.saved.length ?? 0) > 0;
  if (signal.aborted || hasSaved()) return;

  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(
        new Error(
          "The Standard search did not finish in time. Retry to continue.",
        ),
      );
    }, 60_000);

    const check = () => {
      if (signal.aborted) {
        cleanup();
        resolve();
        return;
      }
      if (hasSaved()) {
        cleanup();
        resolve();
      }
    };

    const onAbort = () => {
      cleanup();
      resolve();
    };

    const unsubSignal = ctx.generationSignal?.subscribe(check);
    const unsubEvent = subscribeTourEvent((event) => {
      if (event.type === "generate:completed") {
        cleanup();
        resolve();
      }
    });
    const cleanup = () => {
      window.clearTimeout(timeout);
      unsubSignal?.();
      unsubEvent();
      signal.removeEventListener("abort", onAbort);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    check();
  });
}

export const quickTourEntries: readonly QuickTourStepEntry[] = [
  {
    stage: "game",
    stageLabel: "Game · Overview",
    remainingSeconds: 180,
    step: {
      id: "quick-game-overview",
      kind: "explain",
      target: '[data-tour="overview-card"]',
      title: "Live 5×3 slot preview",
      body: "Orchard Free Spins runs live in an isolated sandbox. Watch Shuffle pull fresh reel draws.",
      allowTargetInteraction: true,
      autoPlayMs: 4800,
      entry: { stage: "game", gameView: "Overview" },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="overview-card"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 850 },
        {
          type: "click-sequence",
          selector: '[data-tour="overview-shuffle"]',
          times: 2,
          intervalMs: 820,
          moveMs: 500,
          afterMs: 650,
        },
      ],
      exitClick: {
        selector: '[data-tour="game-tab-symbols"]',
      },
    },
  },
  {
    stage: "game",
    stageLabel: "Game · Symbols",
    remainingSeconds: 175,
    step: {
      id: "quick-game-symbols",
      kind: "explain",
      target: '[data-tour="symbols-card"]',
      title: "Symbol weights & live mix",
      body: "Each row compares rarity, clustering, and 5-hit pay. Watch the mix bar rebalance live as weights move.",
      allowTargetInteraction: true,
      autoPlayMs: 5800,
      entry: { stage: "game", gameView: "Symbols" },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(ctx, '[data-tour="symbols-card"]', signal, 5_000);
      },
      demoActions: [
        { type: "wait", ms: 800 },
        {
          type: "click",
          selector: '[data-tour="symbol-row-star"]',
          moveMs: 460,
          afterMs: 360,
          fallback: (ctx) => ctx.inspect({ kind: "symbol", id: "star" }),
        },
        {
          type: "slider",
          selector: '[data-tour="symbol-weight-slider"]',
          delta: 26,
          moveMs: 460,
          dragMs: 900,
          afterMs: 650,
        },
        {
          type: "click",
          selector: '[data-tour="symbol-row-diamond"]',
          moveMs: 460,
          afterMs: 360,
          fallback: (ctx) => ctx.inspect({ kind: "symbol", id: "diamond" }),
        },
      ],
    },
  },
  {
    stage: "game",
    stageLabel: "Game · Symbols",
    remainingSeconds: 169,
    step: {
      id: "quick-game-symbol-tuning",
      kind: "explain",
      target: '[data-tour="symbol-inspector-sliders"]',
      title: "Tune & lock another symbol",
      body: "Drag a second symbol's Weight slider to shift target shares again and lock it for future fits.",
      allowTargetInteraction: true,
      autoPlayMs: 4500,
      entry: { stage: "game", gameView: "Symbols" },
      before: async (ctx, signal) => {
        const selected = ctx.draft.selection.get();
        if (
          selected?.kind !== "symbol" ||
          selected.id !== "diamond" ||
          ctx.resolveTarget('[data-tour="symbol-inspector-sliders"]') === null
        ) {
          const row = ctx.resolveTarget('[data-tour="symbol-row-diamond"]');
          if (row) {
            row.click();
          } else {
            ctx.inspect({ kind: "symbol", id: "diamond" });
          }
        }
        await waitForSelector(
          ctx,
          '[data-tour="symbol-inspector-sliders"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 750 },
        {
          type: "slider",
          selector: '[data-tour="symbol-weight-slider"]',
          delta: 28,
          moveMs: 460,
          dragMs: 920,
          afterMs: 800,
        },
      ],
      exitClick: {
        selector: '[data-tour="game-tab-reels"]',
        closeSheetFirst: true,
      },
    },
  },
  {
    stage: "game",
    stageLabel: "Game · Reels",
    remainingSeconds: 165,
    step: {
      id: "quick-game-reels",
      kind: "explain",
      target: '[data-tour="reels-workspace"]',
      title: "Cyclic reel strips",
      body: "Each column loops at its amber stop-1 seam. Scrub stops freely without altering your draft.",
      allowTargetInteraction: true,
      autoPlayMs: 5000,
      entry: { stage: "game", gameView: "Reels" },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="reels-workspace"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 800 },
        {
          type: "click-sequence",
          selector:
            '[data-tour="reels-scrubber"] button[aria-label="Next center stop"]',
          times: 3,
          intervalMs: 480,
          moveMs: 480,
          afterMs: 650,
        },
      ],
      exitClick: {
        selector: '[data-tour="game-tab-paytable"]',
      },
    },
  },
  {
    stage: "game",
    stageLabel: "Game · Paytable",
    remainingSeconds: 160,
    step: {
      id: "quick-game-paytable",
      kind: "explain",
      target: '[data-tour="paytable-matrix"]',
      title: "Compare symbol payouts",
      body: "Scan 3-, 4-, and 5-match multipliers across every symbol. Click cells to inspect each award.",
      allowTargetInteraction: true,
      autoPlayMs: 5300,
      entry: { stage: "game", gameView: "Paytable" },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="paytable-matrix"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 750 },
        {
          type: "click",
          selector:
            '[data-tour="paytable-matrix"] button[aria-label^="Seven, 5 matches"]',
          moveMs: 460,
          afterMs: 580,
        },
        {
          type: "click",
          selector:
            '[data-tour="paytable-matrix"] button[aria-label^="Bell, 5 matches"]',
          moveMs: 400,
          afterMs: 580,
        },
        {
          type: "click",
          selector:
            '[data-tour="paytable-matrix"] button[aria-label^="Cherry, 5 matches"]',
          moveMs: 400,
          afterMs: 560,
        },
      ],
    },
  },
  {
    stage: "game",
    stageLabel: "Game · Paytable",
    remainingSeconds: 154,
    step: {
      id: "quick-game-paytable-edit",
      kind: "explain",
      target: '[data-tour="paytable-inspector"]',
      placement: "bottom",
      title: "Lock an exact 5-match award",
      body: "Enter a custom multiplier for Cherry's 5-match payout and lock it right into the matrix.",
      allowTargetInteraction: true,
      autoPlayMs: 5800,
      entry: { stage: "game", gameView: "Paytable" },
      before: async (ctx, signal) => {
        const selected = ctx.draft.selection.get();
        if (
          selected?.kind !== "paytable" ||
          selected.id !== "cherry:5" ||
          ctx.resolveTarget('[data-tour="paytable-inspector"]') === null
        ) {
          const cell = ctx.resolveTarget(
            '[data-tour="paytable-matrix"] button[aria-label^="Cherry, 5 matches"]',
          );
          if (cell) {
            cell.click();
          } else {
            ctx.inspect({ kind: "paytable", id: "cherry:5" });
          }
        }
        await waitForSelector(
          ctx,
          '[data-tour="paytable-inspector"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 700 },
        {
          type: "click",
          selector: '[data-tour="paytable-enter-exact"]',
          moveMs: 440,
          afterMs: 360,
        },
        {
          type: "type",
          selector: '[data-tour="paytable-amount-input"]',
          value: "2.5",
          moveMs: 420,
          keyDelayMs: 100,
          afterMs: 360,
        },
        {
          type: "click",
          selector: '[data-tour="paytable-apply"]',
          moveMs: 420,
          afterMs: 750,
        },
      ],
      exitClick: {
        selector: '[data-tour="game-tab-paylines"]',
        closeSheetFirst: true,
      },
    },
  },
  {
    stage: "game",
    stageLabel: "Game · Paylines",
    remainingSeconds: 148,
    step: {
      id: "quick-game-paylines",
      kind: "explain",
      target: '[data-tour="paylines-editor"]',
      title: "Animated paylines & coverage",
      body: "Switch between base lines to trace paths live or inspect cell coverage across the grid.",
      allowTargetInteraction: true,
      autoPlayMs: 6100,
      entry: { stage: "game", gameView: "Paylines" },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="paylines-editor"]',
          signal,
          5_000,
        );
        const selectedButton = ctx.resolveTarget(
          '[data-tour="paylines-editor"] [aria-label="Path overlay"] button',
        );
        if (
          selectedButton &&
          selectedButton.getAttribute("aria-pressed") !== "true"
        ) {
          selectedButton.click();
        }
      },
      demoActions: [
        { type: "wait", ms: 700 },
        {
          type: "click",
          selector: '[aria-label="Base lines"] button[aria-label^="Line 1 "]',
          moveMs: 440,
          afterMs: 620,
        },
        {
          type: "click",
          selector: '[aria-label="Base lines"] button[aria-label^="Line 5 "]',
          moveMs: 400,
          afterMs: 680,
        },
        {
          type: "click",
          selector: '[data-tour="paylines-coverage-toggle"]',
          moveMs: 420,
          afterMs: 850,
        },
      ],
      exitClick: {
        selector:
          '[data-tour="paylines-editor"] [aria-label="Path overlay"] button:nth-child(1)',
      },
    },
  },
  {
    stage: "game",
    stageLabel: "Game · Paylines",
    remainingSeconds: 142,
    step: {
      id: "quick-game-paylines-draw",
      kind: "explain",
      target: '[data-tour="paylines-editor"]',
      title: "Add & draw custom paylines",
      body: "Add a new line and click cells across reels to sketch custom winning paths directly on the board.",
      allowTargetInteraction: true,
      autoPlayMs: 7800,
      entry: { stage: "game", gameView: "Paylines" },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="paylines-editor"]',
          signal,
          5_000,
        );
        const selectedButton = ctx.resolveTarget(
          '[data-tour="paylines-editor"] [aria-label="Path overlay"] button',
        );
        if (
          selectedButton &&
          selectedButton.getAttribute("aria-pressed") !== "true"
        ) {
          selectedButton.click();
        }
      },
      demoActions: [
        { type: "wait", ms: 600 },
        {
          type: "click",
          selector: '[data-tour="paylines-add-line"]',
          moveMs: 420,
          hoverMs: 90,
          afterMs: 400,
        },
        {
          type: "click",
          selector:
            '[data-tour="paylines-board"] button[aria-label^="Reel 1, row 3"]',
          moveMs: 360,
          hoverMs: 70,
          afterMs: 220,
        },
        {
          type: "click",
          selector:
            '[data-tour="paylines-board"] button[aria-label^="Reel 2, row 2"]',
          moveMs: 320,
          hoverMs: 70,
          afterMs: 220,
        },
        {
          type: "click",
          selector:
            '[data-tour="paylines-board"] button[aria-label^="Reel 3, row 3"]',
          moveMs: 320,
          hoverMs: 70,
          afterMs: 220,
        },
        {
          type: "click",
          selector:
            '[data-tour="paylines-board"] button[aria-label^="Reel 4, row 2"]',
          moveMs: 320,
          hoverMs: 70,
          afterMs: 220,
        },
        {
          type: "click",
          selector:
            '[data-tour="paylines-board"] button[aria-label^="Reel 5, row 3"]',
          moveMs: 320,
          hoverMs: 70,
          afterMs: 800,
        },
      ],
      exitClick: {
        selector: '[data-tour="game-tab-win-rules"]',
      },
    },
  },
  {
    stage: "game",
    stageLabel: "Game · Win Rules",
    remainingSeconds: 134,
    step: {
      id: "quick-game-win-rules",
      kind: "explain",
      target: '[data-tour="win-rules-workspace"]',
      placement: "right",
      title: "Paint symbols to test wins",
      body: "Pick a symbol brush and paint across the test grid to verify new wins and exact round awards live.",
      allowTargetInteraction: true,
      autoPlayMs: 8100,
      entry: { stage: "game", gameView: "Win Rules" },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="win-rules-workspace"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 650 },
        {
          type: "click",
          selector:
            '[data-tour="win-rules-workspace"] button[aria-label="Paint Seven"]',
          moveMs: 420,
          hoverMs: 100,
          afterMs: 280,
        },
        {
          type: "click",
          selector:
            '[data-tour="win-rules-grid"] button[aria-label^="Reel 1, row 1"]',
          moveMs: 380,
          hoverMs: 80,
          afterMs: 240,
        },
        {
          type: "click",
          selector:
            '[data-tour="win-rules-grid"] button[aria-label^="Reel 2, row 1"]',
          moveMs: 320,
          hoverMs: 80,
          afterMs: 240,
        },
        {
          type: "click",
          selector:
            '[data-tour="win-rules-grid"] button[aria-label^="Reel 3, row 1"]',
          moveMs: 320,
          hoverMs: 80,
          afterMs: 300,
        },
        {
          type: "click",
          selector:
            '[data-tour="win-rules-grid"] button[aria-label^="Reel 4, row 1"]',
          moveMs: 320,
          hoverMs: 80,
          afterMs: 300,
        },
        {
          type: "click",
          selector:
            '[data-tour="win-rules-grid"] button[aria-label^="Reel 5, row 1"]',
          moveMs: 320,
          hoverMs: 80,
          afterMs: 950,
        },
      ],
      exitClick: {
        selector: '[data-tour="game-tab-features"]',
      },
    },
  },
  {
    stage: "game",
    stageLabel: "Game · Features",
    remainingSeconds: 126,
    step: {
      id: "quick-game-features-flow",
      kind: "explain",
      target: '[data-tour="features-workspace"]',
      title: "Interactive Free Spins flow",
      body: "Explore the live flow graph from scatter entry through multiplier boosts and retriggers.",
      allowTargetInteraction: true,
      autoPlayMs: 6400,
      entry: { stage: "game", gameView: "Features" },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="features-workspace"]',
          signal,
          5_000,
        );
        const flowTab = ctx.resolveTarget('[data-tour="features-flow-tab"]');
        if (flowTab && flowTab.getAttribute("aria-pressed") !== "true") {
          flowTab.click();
        }
      },
      demoActions: [
        { type: "wait", ms: 750 },
        {
          type: "click",
          selector: '[data-tour="features-flow"] button[data-node="entry"]',
          moveMs: 440,
          afterMs: 700,
        },
        {
          type: "click",
          selector: '[data-tour="features-flow"] button[data-node="credit"]',
          moveMs: 400,
          afterMs: 700,
        },
        {
          type: "click",
          selector: '[data-tour="features-flow"] button[data-node="retrigger"]',
          moveMs: 400,
          afterMs: 700,
        },
      ],
      exitClick: {
        selector: '[data-tour="features-rules-tab"]',
      },
    },
  },
  {
    stage: "game",
    stageLabel: "Game · Features",
    remainingSeconds: 120,
    step: {
      id: "quick-game-features-rules",
      kind: "explain",
      target: '[data-tour="features-inspector"]',
      placement: "bottom",
      title: "Ordered rules & Inspector",
      body: "Select each rule in execution order to tune spin counts, multipliers, and retriggers live.",
      allowTargetInteraction: true,
      autoPlayMs: 7200,
      pinToolbar: true,
      entry: { stage: "game", gameView: "Features" },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="features-workspace"]',
          signal,
          5_000,
        );
        const rulesTab = ctx.resolveTarget('[data-tour="features-rules-tab"]');
        if (rulesTab && rulesTab.getAttribute("aria-pressed") !== "true") {
          rulesTab.click();
        }
        const entryRule = await waitForSelector(
          ctx,
          '[data-tour="features-workspace"] button[data-rule="entry"]',
          signal,
          5_000,
        );
        if (signal.aborted) return;
        if (ctx.resolveTarget('[data-tour="features-inspector"]') === null) {
          entryRule?.click();
        }
        await waitForSelector(
          ctx,
          '[data-tour="features-inspector"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 650 },
        {
          type: "click",
          selector:
            '[data-tour="features-workspace"] button[data-rule="entry"]',
          moveMs: 420,
          hoverMs: 110,
          afterMs: 560,
        },
        {
          type: "click",
          selector:
            '[data-tour="features-workspace"] button[data-rule="credit"]',
          moveMs: 360,
          hoverMs: 110,
          afterMs: 560,
        },
        {
          type: "click",
          selector:
            '[data-tour="features-workspace"] button[data-rule="retrigger"]',
          moveMs: 360,
          hoverMs: 110,
          afterMs: 480,
        },
        {
          type: "click",
          selector:
            '[data-tour="features-inspector"] [aria-label="Extra spins presets"] button[aria-pressed="false"]',
          moveMs: 440,
          hoverMs: 110,
          afterMs: 680,
        },
      ],
      exitClick: {
        selector: '[data-tour="stage-targets"]',
        closeSheetFirst: true,
      },
    },
  },
  {
    stage: "targets",
    stageLabel: "Targets · Payout mix",
    remainingSeconds: 113,
    step: {
      id: "quick-targets-mix",
      kind: "explain",
      target: '[data-tour="targets-mix"]',
      title: "Balance exact payout targets",
      body: "Watch the RTP contribution and Round probability bars sweep and auto-balance live at exact 96% RTP.",
      allowTargetInteraction: true,
      autoPlayMs: 8400,
      entry: { stage: "targets" },
      before: async (ctx, signal) => {
        targetView(asLinesDraft(ctx)).set("mix");
        await ctx.closeSheet?.(signal);
        await waitForSelector(ctx, '[data-tour="targets-mix"]', signal, 5_000);
      },
      demoActions: [
        { type: "wait", ms: 650 },
        {
          type: "click",
          selector: '[data-tour="targets-row-3"]',
          moveMs: 440,
          hoverMs: 110,
          afterMs: 320,
        },
        {
          type: "click",
          selector: '[data-tour="targets-lock-button"]',
          moveMs: 420,
          hoverMs: 110,
          afterMs: 260,
        },
        {
          type: "click",
          selector:
            '[data-tour="targets-inspector-controls"] [aria-label="Edit quantity"] button:nth-child(2)',
          moveMs: 360,
          hoverMs: 110,
          afterMs: 280,
        },
        {
          type: "slider",
          selector:
            '[data-tour="targets-inspector-controls"] input[type="range"]',
          delta: -20,
          moveMs: 420,
          dragMs: 920,
          afterMs: 560,
        },
        {
          type: "slider",
          selector:
            '[data-tour="targets-inspector-controls"] input[type="range"]',
          delta: 23,
          moveMs: 260,
          dragMs: 920,
          afterMs: 700,
        },
      ],
    },
  },
  {
    stage: "targets",
    stageLabel: "Targets · Inspector",
    remainingSeconds: 104,
    step: {
      id: "quick-targets-inspector",
      kind: "explain",
      target: '[data-tour="targets-inspector-shell"]',
      placement: "left",
      title: "Lock ranges & pin exact shares",
      body: "Lock any bucket so its RTP share stays pinned while unlocked ranges absorb downstream edits.",
      allowTargetInteraction: true,
      autoPlayMs: 6500,
      entry: { stage: "targets" },
      before: async (ctx, signal) => {
        targetView(asLinesDraft(ctx)).set("mix");
        if (
          ctx.resolveTarget('[data-tour="targets-inspector-shell"]') === null
        ) {
          const row =
            ctx.resolveTarget('[data-tour="targets-row-3"]') ??
            ctx.resolveTarget('[data-tour="targets-row-1"]');
          if (row) {
            row.click();
          } else {
            ctx.inspect(targetSelection({ range: 3 }));
          }
        }
        await waitForSelector(
          ctx,
          '[data-tour="targets-inspector-shell"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 650 },
        {
          type: "click",
          selector: '[data-tour="targets-lock-button"]',
          moveMs: 420,
          hoverMs: 110,
          afterMs: 580,
        },
        {
          type: "click",
          selector: '[data-tour="targets-row-1"]',
          moveMs: 420,
          hoverMs: 110,
          afterMs: 380,
        },
        {
          type: "slider",
          selector:
            '[data-tour="targets-inspector-controls"] input[type="range"]',
          delta: -6,
          moveMs: 420,
          dragMs: 760,
          afterMs: 700,
        },
      ],
      exitClick: {
        selector: '[data-tour="targets-feature-tab"]',
        closeSheetFirst: true,
      },
    },
  },
  {
    stage: "targets",
    stageLabel: "Targets · Features",
    remainingSeconds: 98,
    step: {
      id: "quick-targets-features",
      kind: "explain",
      target: '[data-tour="targets-features-card"]',
      title: "Base game vs. Free Spins RTP",
      body: "Set Free Spins cadence and average award to split RTP live between Free Spins and the base game.",
      allowTargetInteraction: true,
      autoPlayMs: 10_000,
      pinToolbar: true,
      entry: { stage: "targets" },
      before: async (ctx, signal) => {
        targetView(asLinesDraft(ctx)).set("features");
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="targets-features-card"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 800 },
        {
          type: "click",
          selector:
            '[data-tour="targets-features-card"] .studio-mix-table button:nth-child(2)',
          moveMs: 440,
          hoverMs: 100,
          afterMs: 320,
        },
        {
          type: "type",
          selector: '[data-tour="targets-feature-frequency"]',
          value: "10",
          moveMs: 420,
          keyDelayMs: 105,
          afterMs: 260,
        },
        {
          type: "type",
          selector: '[data-tour="targets-feature-mean"]',
          value: "3",
          moveMs: 360,
          keyDelayMs: 105,
          afterMs: 280,
        },
        {
          type: "click",
          selector: '[data-tour="targets-feature-apply"]',
          moveMs: 380,
          hoverMs: 100,
          afterMs: 1250,
        },
        {
          type: "type",
          selector: '[data-tour="targets-feature-mean"]',
          value: "4",
          moveMs: 360,
          keyDelayMs: 105,
          afterMs: 280,
        },
        {
          type: "click",
          selector: '[data-tour="targets-feature-apply"]',
          moveMs: 380,
          hoverMs: 100,
          afterMs: 1250,
        },
      ],
      exitClick: {
        selector: '[data-tour="stage-optimize"]',
        closeSheetFirst: true,
      },
    },
  },
  {
    stage: "optimize",
    stageLabel: "Optimize · Genetic",
    remainingSeconds: 88,
    step: {
      id: "quick-optimize-evolve",
      kind: "explain",
      target: '[data-tour="optimize-card"]',
      placement: "right",
      title: "Evolve math with a Genetic Algorithm",
      body: "Watch Rust co-evolve unlocked symbols, paytable awards, and reels live toward your targets.",
      allowTargetInteraction: true,
      autoPlayMs: 8000,
      entry: { stage: "optimize" },
      before: async (ctx, signal) => {
        const linesDraft = asLinesDraft(ctx);
        prepareQuickTourGeneticBaseline(linesDraft);
        ensureGeneticTourConfig(linesDraft);
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="optimize-card"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 750 },
        {
          type: "click",
          selector: '[data-tour="optimize-run"]',
          moveMs: 480,
          afterMs: 300,
        },
        {
          type: "custom",
          run: async (ctx, signal) => {
            await waitForGeneticReport(asLinesDraft(ctx), signal);
          },
          afterMs: 950,
        },
      ],
    },
  },
  {
    stage: "optimize",
    stageLabel: "Optimize · Champions",
    remainingSeconds: 80,
    step: {
      id: "quick-optimize-champions",
      kind: "explain",
      target: '[data-tour="optimize-candidates"]',
      placement: "top",
      title: "Compare holdout-verified champions",
      body: "Top finalists are re-scored on 8,192 fresh rounds. Click champions to inspect diffs and 95% intervals.",
      allowTargetInteraction: true,
      autoPlayMs: 5800,
      preparingMessage: "Evolving population and verifying holdout finalists…",
      entry: { stage: "optimize" },
      before: async (ctx, signal) => {
        const linesDraft = asLinesDraft(ctx);
        prepareQuickTourGeneticBaseline(linesDraft);
        ensureGeneticTourConfig(linesDraft);
        const session = fitSession(linesDraft);
        if (session.geneticState.get().kind === "idle") {
          await ctx.closeSheet?.(signal);
          ctx.resolveTarget('[data-tour="optimize-run"]')?.click();
        }
        await waitForGeneticReport(linesDraft, signal);
        if (signal.aborted) return;
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="optimize-candidates"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 900 },
        {
          type: "click",
          selector: '[data-tour="optimize-candidates"] button[data-rank="2"]',
          moveMs: 480,
          afterMs: 1450,
        },
        {
          type: "click",
          selector: '[data-tour="optimize-candidates"] button[data-rank="1"]',
          moveMs: 440,
          afterMs: 1350,
        },
      ],
    },
  },
  {
    stage: "optimize",
    stageLabel: "Optimize · Apply",
    remainingSeconds: 74,
    step: {
      id: "quick-optimize-apply",
      kind: "explain",
      target: '[data-tour="optimize-genome"]',
      placement: "top",
      title: "Apply verified champion in one edit",
      body: "Adopt every verified parameter change as a single undoable revision, ready for seed generation.",
      allowTargetInteraction: true,
      autoPlayMs: 5200,
      pinToolbar: true,
      preparingMessage: "Verifying champion canonical hash…",
      entry: { stage: "optimize" },
      before: async (ctx, signal) => {
        const linesDraft = asLinesDraft(ctx);
        prepareQuickTourGeneticBaseline(linesDraft);
        ensureGeneticTourConfig(linesDraft);
        const session = fitSession(linesDraft);
        if (session.geneticState.get().kind === "idle") {
          ctx.resolveTarget('[data-tour="optimize-run"]')?.click();
        }
        await waitForGeneticReport(linesDraft, signal);
        if (signal.aborted) return;
        await waitForGeneticCandidatePreview(linesDraft, signal);
        if (signal.aborted) return;
        if (!ctx.resolveTarget('[data-tour="optimize-apply"]')) {
          ctx
            .resolveTarget(
              '[data-tour="optimize-candidates"] button[data-rank="1"]',
            )
            ?.click();
        }
        await waitForSelector(
          ctx,
          '[data-tour="optimize-genome"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 1050 },
        {
          type: "click",
          selector: '[data-tour="optimize-apply"]',
          moveMs: 480,
          afterMs: 1500,
        },
      ],
      exitClick: {
        selector: '[data-tour="stage-generate"]',
        closeSheetFirst: true,
      },
    },
  },
  {
    stage: "generate",
    stageLabel: "Generate · Search",
    remainingSeconds: 69,
    step: {
      id: "quick-generate-start",
      kind: "explain",
      target: '[data-tour="generate-start"]',
      placement: "left",
      title: "Run a 10,000-seed Rust search",
      body: "Freeze your game and targets into a deterministic snapshot, then stream live seed discovery.",
      allowTargetInteraction: true,
      autoPlayMs: 3500,
      entry: { stage: "generate", resetCanonicalDraft: true },
      before: async (ctx, signal) => {
        await openRunConsole(ctx, '[data-tour="generate-start"]', signal);
        await waitForSelector(
          ctx,
          '[data-tour="generate-start"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 1200 },
        {
          type: "click",
          selector: '[data-tour="generate-start"]',
          moveMs: 500,
          afterMs: 450,
        },
      ],
    },
  },
  {
    stage: "generate",
    stageLabel: "Generate · Discovery",
    remainingSeconds: 65,
    step: {
      id: "quick-generate-discovery",
      kind: "explain",
      target: '[data-tour="generate-discovery"]',
      placement: "right",
      title: "Watch payout vessels saturate live",
      body: "Every spin streams through the 48-cell seed matrix into its payout vessel with pool diversity fitting.",
      allowTargetInteraction: true,
      autoPlayMs: 14_200,
      preparingMessage: "Running 10,000-seed Standard search…",
      entry: { stage: "generate" },
      before: async (ctx, signal) => {
        if ((ctx.generation?.()?.saved.length ?? 0) === 0) {
          const startButton = ctx.resolveTarget('[data-tour="generate-start"]');
          if (startButton && !(startButton as HTMLButtonElement).disabled) {
            startButton.click();
          }
        }
        await waitForSavedGeneration(ctx, signal);
        if (signal.aborted) return;
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="generate-discovery"]',
          signal,
          5_000,
        );
        if (signal.aborted) return;
        await new Promise<void>((resolve) => {
          const frame = requestAnimationFrame(() => {
            window.setTimeout(resolve, 0);
          });
          signal.addEventListener(
            "abort",
            () => {
              cancelAnimationFrame(frame);
              resolve();
            },
            { once: true },
          );
        });
        if (signal.aborted) return;
        emitTourEvent({ type: "generate:replay" });
      },
      demoActions: [{ type: "wait", ms: 1500 }],
    },
  },
  {
    stage: "generate",
    stageLabel: "Generate · Vessels",
    remainingSeconds: 51,
    step: {
      id: "quick-generate-vessels",
      kind: "explain",
      target: '[data-tour="generate-vessels"]',
      placement: "bottom",
      title: "Inspect filled payout vessels",
      body: "Click any vessel to inspect retained seeds, exact payouts, and saturation caps in the Bucket inspector.",
      allowTargetInteraction: true,
      autoPlayMs: 5400,
      pinToolbar: true,
      preparingMessage: "Running 10,000-seed Standard search…",
      entry: { stage: "generate" },
      before: async (ctx, signal) => {
        if ((ctx.generation?.()?.saved.length ?? 0) === 0) {
          const startButton = ctx.resolveTarget('[data-tour="generate-start"]');
          if (startButton && !(startButton as HTMLButtonElement).disabled) {
            startButton.click();
          }
        }
        await waitForSavedGeneration(ctx, signal);
        if (signal.aborted) return;
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="generate-vessels"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 700 },
        {
          type: "click",
          selector: '[data-tour="generate-vessels"] button:nth-of-type(2)',
          moveMs: 460,
          afterMs: 900,
        },
        {
          type: "click",
          selector: '[data-tour="generate-vessels"] button:nth-of-type(4)',
          moveMs: 420,
          afterMs: 900,
        },
      ],
      exitClick: {
        selector: '[data-tour="stage-analyze"]',
        closeSheetFirst: true,
      },
    },
  },
  {
    stage: "analyze",
    stageLabel: "Analyze · Overview",
    remainingSeconds: 46,
    step: {
      id: "quick-analyze-overview",
      kind: "explain",
      target: '[data-tour="analyze-overview-panels"]',
      placement: "bottom",
      title: "Exact rational run statistics",
      body: "Compare Natural odds, Planned targets, and Final pools with exact RTP, hit rate, and percentiles.",
      allowTargetInteraction: true,
      autoPlayMs: 6200,
      preparingMessage: "Loading generated run statistics…",
      entry: { stage: "analyze", analyzeView: "Overview", requiresRun: true },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="analyze-overview-panels"]',
          signal,
        );
      },
      demoActions: [
        { type: "wait", ms: 850 },
        {
          type: "click",
          selector:
            ".analysis-bars-chart button.analysis-bar-col:nth-of-type(3)",
          moveMs: 480,
          afterMs: 1150,
        },
        {
          type: "click",
          selector:
            ".analysis-bars-chart button.analysis-bar-col:nth-of-type(4)",
          moveMs: 440,
          afterMs: 1150,
        },
      ],
      exitClick: {
        selector: '[data-tour="analyze-nav-distribution"]',
        closeSheetFirst: true,
      },
    },
  },
  {
    stage: "analyze",
    stageLabel: "Analyze · Distribution",
    remainingSeconds: 40,
    step: {
      id: "quick-analyze-distribution",
      kind: "explain",
      target: ".analysis-explorer",
      placement: "bottom",
      title: "Compare Chance, RTP & Variance",
      body: "Switch between hit Chance, RTP share, and Variance to inspect how each payout band shapes volatility.",
      allowTargetInteraction: true,
      autoPlayMs: 6400,
      entry: {
        stage: "analyze",
        analyzeView: "Distribution",
        requiresRun: true,
      },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(ctx, ".analysis-explorer", signal);
        await waitForSelector(
          ctx,
          '[data-tour="analyze-metric-switch"]',
          signal,
        );
      },
      demoActions: [
        { type: "wait", ms: 700 },
        {
          type: "click",
          selector: '[data-tour="analyze-metric-switch"] button:nth-child(1)',
          moveMs: 440,
          afterMs: 780,
        },
        {
          type: "click",
          selector: '[data-tour="analyze-metric-switch"] button:nth-child(3)',
          moveMs: 400,
          afterMs: 780,
        },
        {
          type: "click",
          selector: '[data-tour="analyze-metric-switch"] button:nth-child(2)',
          moveMs: 400,
          afterMs: 680,
        },
      ],
      exitClick: {
        selector: '[data-tour="analyze-nav-sessions"]',
      },
    },
  },
  {
    stage: "analyze",
    stageLabel: "Analyze · Sessions",
    remainingSeconds: 33,
    step: {
      id: "quick-analyze-sessions",
      kind: "explain",
      target: '[data-tour="analyze-sessions-stage"]',
      placement: "bottom",
      title: "Replay 100 simulated sessions",
      body: "Scrub round by round through simulated player sessions to inspect streaks, drawdowns, and net curves.",
      allowTargetInteraction: true,
      autoPlayMs: 5600,
      preparingMessage: "Running simulated sessions…",
      entry: { stage: "analyze", analyzeView: "Sessions", requiresRun: true },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        if (!ctx.resolveTarget('[data-tour="analyze-sessions-controls"]')) {
          const runButton = (await waitForSelector(
            ctx,
            '[data-tour="analyze-sessions-run"]',
            signal,
          )) as HTMLButtonElement | null;
          if (signal.aborted) return;
          if (runButton && !runButton.disabled) {
            runButton.click();
          }
        }
        await waitForSelector(
          ctx,
          '[data-tour="analyze-sessions-controls"]',
          signal,
        );
      },
      demoActions: [
        { type: "wait", ms: 700 },
        {
          type: "slider",
          selector:
            '[data-tour="analyze-sessions-controls"] input[type="range"]',
          delta: 12,
          moveMs: 460,
          dragMs: 880,
          afterMs: 560,
        },
        {
          type: "slider",
          selector:
            '[data-tour="analyze-sessions-controls"] input[type="range"]',
          delta: -5,
          moveMs: 260,
          dragMs: 580,
          afterMs: 620,
        },
      ],
      exitClick: {
        selector: '[data-tour="analyze-nav-symbols-lines"]',
      },
    },
  },
  {
    stage: "analyze",
    stageLabel: "Analyze · Breakdowns",
    remainingSeconds: 28,
    step: {
      id: "quick-analyze-breakdowns",
      kind: "explain",
      target: '[data-tour="analyze-breakdown-symbols"]',
      title: "Symbol & payline attribution",
      body: "Every credit traces to its paying symbol and line. Switch to Paylines for the 5×3 contribution heatmap.",
      allowTargetInteraction: true,
      autoPlayMs: 6600,
      preparingMessage: "Reconciling recorded rounds…",
      entry: {
        stage: "analyze",
        analyzeView: "Symbols & Lines",
        requiresRun: true,
      },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="analyze-breakdown-symbols"]',
          signal,
        );
        const symbolsToggle = ctx.resolveTarget(
          '[data-tour="analyze-breakdown-symbols"] button',
        );
        if (
          symbolsToggle &&
          symbolsToggle.textContent?.trim() === "Symbols" &&
          symbolsToggle.getAttribute("aria-pressed") !== "true"
        ) {
          symbolsToggle.click();
        }
      },
      demoActions: [
        { type: "wait", ms: 850 },
        {
          type: "click",
          selector:
            '[data-tour="analyze-breakdown-symbols"] button.analysis-arow',
          moveMs: 480,
          afterMs: 1100,
        },
        {
          type: "click",
          selector: '[data-tour="analyze-breakdown-paylines-tab"]',
          moveMs: 460,
          afterMs: 1550,
        },
      ],
      exitClick: {
        selector: '[data-tour="analyze-nav-convergence"]',
        closeSheetFirst: true,
      },
    },
  },
  {
    stage: "analyze",
    stageLabel: "Analyze · Convergence",
    remainingSeconds: 21,
    step: {
      id: "quick-analyze-convergence",
      kind: "explain",
      target: '[data-tour="analyze-convergence-panels"]',
      placement: "bottom",
      title: "Track RTP convergence",
      body: "Plot cumulative RTP across seeded checkpoints inside a 95% confidence band against your target.",
      allowTargetInteraction: true,
      autoPlayMs: 5000,
      pinToolbar: true,
      preparingMessage: "Running convergence sample…",
      entry: {
        stage: "analyze",
        analyzeView: "Convergence",
        requiresRun: true,
      },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        if (!ctx.resolveTarget('[data-tour="analyze-convergence"]')) {
          const runButton = (await waitForSelector(
            ctx,
            '[data-tour="analyze-convergence-run"]',
            signal,
          )) as HTMLButtonElement | null;
          if (signal.aborted) return;
          if (runButton && !runButton.disabled) {
            runButton.click();
          }
        }
        await waitForSelector(ctx, '[data-tour="analyze-convergence"]', signal);
      },
      demoActions: [{ type: "wait", ms: 1500 }],
      exitClick: {
        selector: '[data-tour="stage-export"]',
        closeSheetFirst: true,
      },
    },
  },
  {
    stage: "export",
    stageLabel: "Export · Readiness",
    remainingSeconds: 16,
    step: {
      id: "quick-export-readiness",
      kind: "explain",
      target: '[data-tour="export-checks"]',
      placement: "right",
      title: "Verify every math & replay gate",
      body: "Export checks exact payout mix, RTP bounds, diversity minima, and cryptographic replay hashes.",
      allowTargetInteraction: true,
      autoPlayMs: 6000,
      preparingMessage: "Checking frozen run evidence…",
      entry: { stage: "export", exportView: "Readiness", requiresRun: true },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(ctx, '[data-tour="export-checks"]', signal);
      },
      demoActions: [
        { type: "wait", ms: 850 },
        {
          type: "click",
          selector:
            '[data-tour="export-checks"] details:nth-of-type(1) summary',
          moveMs: 480,
          afterMs: 1100,
        },
        {
          type: "click",
          selector:
            '[data-tour="export-checks"] details:nth-of-type(2) summary',
          moveMs: 440,
          afterMs: 1150,
        },
      ],
      exitClick: {
        selector: '[data-tour="export-tab-package"]',
      },
    },
  },
  {
    stage: "export",
    stageLabel: "Export · Package",
    remainingSeconds: 11,
    step: {
      id: "quick-export-package",
      kind: "explain",
      target: '[data-tour="export-package-files"]',
      placement: "right",
      title: "Preview frozen package files",
      body: "Inspect serialized JSON files and optional math reports right in Studio before jumping into live Playtest.",
      allowTargetInteraction: true,
      autoPlayMs: 4200,
      preparingMessage: "Checking frozen run evidence…",
      entry: { stage: "export", exportView: "Package", requiresRun: true },
      before: async (ctx, signal) => {
        ctx.resolveTarget('[data-tour="playtest-back"]')?.click();
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="export-package-files"]',
          signal,
        );
      },
      demoActions: [
        { type: "wait", ms: 650 },
        {
          type: "click",
          selector: '[data-tour="export-package-files"] button:nth-of-type(2)',
          moveMs: 440,
          afterMs: 1150,
        },
      ],
      exitClick: {
        selector: '[data-tour="export-playtest-run"]',
        closeSheetFirst: true,
      },
    },
  },
  {
    stage: "export",
    stageLabel: "Export · Playtest",
    remainingSeconds: 6,
    step: {
      id: "quick-export-playtest",
      kind: "explain",
      target: '[data-tour="playtest-cabinet"]',
      placement: "bottom",
      title: "Playtest your frozen pool live",
      body: "Kick off Auto 50 directly against your verified final pool and watch real payouts and telemetry stream in.",
      allowTargetInteraction: true,
      autoPlayMs: 6500,
      preparingMessage: "Opening live Playtest cabinet…",
      entry: { stage: "export", exportView: "Package", requiresRun: true },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        if (ctx.resolveTarget('[data-tour="playtest-cabinet"]') === null) {
          const playtestButton = await waitForSelector(
            ctx,
            '[data-tour="export-playtest-run"]',
            signal,
            10_000,
          );
          if (signal.aborted) return;
          playtestButton?.click();
        }
        await waitForSelector(
          ctx,
          '[data-tour="playtest-cabinet"]',
          signal,
          10_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 650 },
        {
          type: "click",
          selector: '[data-tour="playtest-auto-50"]',
          moveMs: 480,
          afterMs: 4800,
        },
      ],
    },
  },
];
