import type { StudioDraft } from "../model/draft";
import { fitSession } from "../fit/fit-session";
import type { LinesDraft } from "../model/lines-draft";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import type { Stage } from "../model/registry";
import { targetView } from "../model/live-mix-display";
import {
  ensureGeneticTourConfig,
  waitForGeneticCandidatePreview,
  waitForGeneticReport,
} from "./optimize-tour";
import { isTourBootstrapRun } from "./sandbox-run";
import {
  emitTourEvent,
  subscribeTourEvent,
  type TourStepContext,
  type TourStepDef,
} from "../stage-kit/signals";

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

/**
 * Runs a sample unless its result already shows. Analyze cancels a request when
 * its effects restart, as they do while the view first opens, so a Run button
 * that becomes ready again without a result gets one more click.
 */
async function showSample(
  ctx: TourStepContext,
  run: string,
  result: string,
  signal: AbortSignal,
): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const ready = await waitForSelector(
      ctx,
      `${result}, ${run}:not(:disabled)`,
      signal,
    );
    if (signal.aborted || ctx.resolveTarget(result) !== null) return;
    ready?.click();
    // The button disables itself once the click has rendered.
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  await waitForSelector(ctx, result, signal);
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

interface QuickGenerateState {
  /** Runs saved before the tour's own search, such as the cold-open run. */
  readonly preGenerateIds: ReadonlySet<string>;
  inFlightJobId: string | null;
}

const quickGenerateStates = new WeakMap<
  StudioDraft<unknown>,
  QuickGenerateState
>();
let stopTrackingSearch: (() => void) | undefined;

/**
 * The search state of this sandbox draft, created on first use and kept when a
 * visitor goes Back, so a running or finished search is never submitted twice.
 * Restarting the tour makes a new draft and so a new state.
 */
function quickGenerateState(ctx: TourStepContext): QuickGenerateState {
  const existing = quickGenerateStates.get(ctx.draft);
  if (existing) return existing;
  const state: QuickGenerateState = {
    preGenerateIds: new Set(ctx.generation?.()?.saved.map(({ id }) => id)),
    inFlightJobId: null,
  };
  quickGenerateStates.set(ctx.draft, state);
  // The search can end while another step is showing, so this outlives the step.
  stopTrackingSearch?.();
  stopTrackingSearch = subscribeTourEvent((event) => {
    if (event.type === "generate:started") {
      state.inFlightJobId = event.jobId;
    } else if (
      (event.type === "generate:completed" &&
        event.runId === state.inFlightJobId) ||
      (event.type === "generate:failed" && event.jobId === state.inFlightJobId)
    ) {
      state.inFlightJobId = null;
    }
  });
  return state;
}

function hasGeneratedRun(ctx: TourStepContext): boolean {
  const { preGenerateIds } = quickGenerateState(ctx);
  return (ctx.generation?.()?.saved ?? []).some(
    ({ id }) => !preGenerateIds.has(id) && !isTourBootstrapRun(id),
  );
}

async function waitForGeneratedRun(
  ctx: TourStepContext,
  state: QuickGenerateState,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted || hasGeneratedRun(ctx)) return;

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timeout);
      unsubSignal?.();
      unsubEvent();
      signal.removeEventListener("abort", finish);
    };
    const finish = () => {
      cleanup();
      resolve();
    };
    const fail = (message: string) => {
      cleanup();
      state.inFlightJobId = null;
      reject(new Error(message));
    };
    const timeout = window.setTimeout(() => {
      fail("The Standard search did not finish in time. Retry to continue.");
    }, 60_000);
    const unsubSignal = ctx.generationSignal?.subscribe(() => {
      if (hasGeneratedRun(ctx)) finish();
    });
    let waitingFor = state.inFlightJobId;
    const unsubEvent = subscribeTourEvent((event) => {
      if (event.type === "generate:started") {
        waitingFor = event.jobId;
      } else if (
        event.type === "generate:completed" &&
        !state.preGenerateIds.has(event.runId)
      ) {
        finish();
      } else if (
        event.type === "generate:failed" &&
        (waitingFor === null || event.jobId === waitingFor)
      ) {
        fail("The Standard search did not finish. Retry to run it again.");
      }
    });
    signal.addEventListener("abort", finish, { once: true });
  });
}

/** Starts the 10,000-seed search unless one is running or done, then waits for it. */
async function ensureGeneratedRun(
  ctx: TourStepContext,
  signal: AbortSignal,
): Promise<void> {
  const state = quickGenerateState(ctx);
  if (signal.aborted || hasGeneratedRun(ctx)) return;
  if (state.inFlightJobId === null) {
    await openRunConsole(ctx, '[data-tour="generate-start"]', signal);
    if (signal.aborted) return;
  }
  const startButton = ctx.resolveTarget('[data-tour="generate-start"]');
  if (state.inFlightJobId === null && !hasGeneratedRun(ctx) && !startButton) {
    throw new Error("The Standard search could not start. Retry to continue.");
  }
  const generated = waitForGeneratedRun(ctx, state, signal);
  // A disabled button means the search is being submitted already.
  if (
    state.inFlightJobId === null &&
    !hasGeneratedRun(ctx) &&
    startButton instanceof HTMLButtonElement &&
    !startButton.disabled
  ) {
    startButton.click();
  }
  await generated;
}

export const quickTourEntries: readonly QuickTourStepEntry[] = [
  {
    stage: "export",
    stageLabel: "Export · Playtest",
    remainingSeconds: 124,
    step: {
      id: "quick-export-playtest",
      kind: "explain",
      target: '[data-tour="playtest-cabinet"]',
      placement: "bottom",
      title: "Spin a verified pool live",
      body: "Watch Auto 50 run live on a frozen 96% RTP pool. Next, see how Emotiona engineers every odd from scratch.",
      allowTargetInteraction: true,
      autoPlayMs: 6500,
      pinToolbar: true,
      preparingMessage: "Opening live Playtest cabinet…",
      entry: {
        stage: "export",
        exportView: "Package",
        requiresRun: true,
        fallbackOnRunError: true,
      },
      before: async (ctx, signal) => {
        if (ctx.openPlaytest) {
          // Same batch as the step's stage change, so the shell keeps it open.
          ctx.openPlaytest({ fromStage: "export", source: "final" });
        } else if (
          ctx.resolveTarget('[data-tour="playtest-cabinet"]') === null
        ) {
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
        { type: "wait", ms: 500 },
        {
          type: "click",
          selector: '[data-tour="playtest-auto-menu"]',
          when: (ctx) =>
            Boolean(
              ctx.resolveTarget(
                '[data-tour="playtest-auto-menu"][aria-expanded="false"]',
              ),
            ),
          moveMs: 240,
          afterMs: 160,
        },
        {
          type: "click",
          selector: '[data-tour="playtest-auto-50"]',
          moveMs: 460,
          afterMs: 4200,
        },
      ],
      exitClick: {
        selector: '[data-tour="stage-targets"]',
      },
    },
  },
  {
    stage: "targets",
    stageLabel: "Targets · Payout mix",
    remainingSeconds: 117,
    step: {
      id: "quick-targets-mix",
      kind: "explain",
      target: '[data-tour="targets-mix"]',
      title: "Balance exact payout targets",
      body: "Watch the Share of RTP and Share of rounds bars update as the mix rebalances at 96% RTP.",
      allowTargetInteraction: true,
      autoPlayMs: 7800,
      entry: { stage: "targets" },
      before: async (ctx, signal) => {
        targetView(asLinesDraft(ctx)).set("mix");
        await ctx.closeSheet?.(signal);
        await waitForSelector(ctx, '[data-tour="targets-mix"]', signal, 5_000);
      },
      demoActions: [
        { type: "wait", ms: 500 },
        {
          type: "click",
          selector: '[data-tour="targets-row-3"]',
          moveMs: 400,
          hoverMs: 90,
          afterMs: 240,
        },
        {
          type: "click",
          selector: '[data-tour="targets-lock-button"]',
          moveMs: 380,
          hoverMs: 90,
          afterMs: 200,
        },
        {
          type: "click",
          selector:
            '[data-tour="targets-inspector-controls"] [aria-label="Edit quantity"] button:nth-child(2)',
          moveMs: 340,
          hoverMs: 90,
          afterMs: 220,
        },
        {
          type: "slider",
          selector:
            '[data-tour="targets-inspector-controls"] input[type="range"]',
          delta: -20,
          moveMs: 380,
          dragMs: 820,
          afterMs: 400,
        },
        {
          type: "slider",
          selector:
            '[data-tour="targets-inspector-controls"] input[type="range"]',
          delta: 23,
          moveMs: 240,
          dragMs: 820,
          afterMs: 400,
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
    remainingSeconds: 109,
    step: {
      id: "quick-targets-features",
      kind: "explain",
      target: '[data-tour="targets-features-card"]',
      title: "Base game vs. Free Spins RTP",
      body: "Set Free Spins cadence and average award to split RTP live between Free Spins and the base game.",
      allowTargetInteraction: true,
      autoPlayMs: 6500,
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
        { type: "wait", ms: 600 },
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
          afterMs: 950,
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
    remainingSeconds: 103,
    step: {
      id: "quick-optimize-evolve",
      kind: "explain",
      target: '[data-tour="optimize-card"]',
      placement: "right",
      title: "Evolve math with a Genetic Algorithm",
      body: "Watch Rust co-evolve unlocked symbols, paytable awards, and reels live toward your targets.",
      allowTargetInteraction: true,
      autoPlayMs: 7500,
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
    remainingSeconds: 95,
    step: {
      id: "quick-optimize-champions",
      kind: "explain",
      target: '[data-tour="optimize-candidates"]',
      placement: "top",
      title: "Compare holdout-verified champions",
      body: "Top finalists are re-scored on 8,192 fresh rounds. Click champions to inspect diffs and 95% intervals.",
      allowTargetInteraction: true,
      autoPlayMs: 5200,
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
        { type: "wait", ms: 750 },
        {
          type: "click",
          selector: '[data-tour="optimize-candidates"] button[data-rank="2"]',
          moveMs: 460,
          afterMs: 1350,
        },
        {
          type: "click",
          selector: '[data-tour="optimize-candidates"] button[data-rank="1"]',
          moveMs: 420,
          afterMs: 1250,
        },
      ],
    },
  },
  {
    stage: "optimize",
    stageLabel: "Optimize · Apply",
    remainingSeconds: 90,
    step: {
      id: "quick-optimize-apply",
      kind: "explain",
      target: '[data-tour="optimize-genome"]',
      placement: "top",
      title: "Apply verified champion in one edit",
      body: "Adopt every verified parameter change as a single undoable revision, ready for seed generation.",
      allowTargetInteraction: true,
      autoPlayMs: 4800,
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
        // On phones the open candidate sheet hides the genome behind it.
        await waitForSelector(
          ctx,
          '[data-tour="optimize-genome"], [data-tour="optimize-apply"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 900 },
        {
          type: "click",
          selector: '[data-tour="optimize-apply"]',
          moveMs: 480,
          afterMs: 1400,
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
    remainingSeconds: 85,
    step: {
      id: "quick-generate-start",
      kind: "explain",
      target: '[data-tour="generate-start"]',
      placement: "left",
      title: "Run a 10,000-seed Rust search",
      body: "Freeze your game and targets into a deterministic snapshot, then stream live seed discovery.",
      allowTargetInteraction: true,
      autoPlayMs: 3300,
      entry: { stage: "generate", resetCanonicalDraft: true },
      before: async (ctx, signal) => {
        const state = quickGenerateState(ctx);
        await openRunConsole(ctx, '[data-tour="generate-start"]', signal);
        if (
          state.inFlightJobId !== null &&
          ctx.resolveTarget('[data-tour="generate-start"]') === null
        ) {
          // Phones show the Run console again only once the search has ended.
          await waitForGeneratedRun(ctx, state, signal);
          await openRunConsole(ctx, '[data-tour="generate-start"]', signal);
        }
        await waitForSelector(
          ctx,
          '[data-tour="generate-start"]',
          signal,
          5_000,
        );
      },
      demoActions: [
        { type: "wait", ms: 1000 },
        {
          type: "click",
          selector: '[data-tour="generate-start"]',
          when: (ctx) =>
            !hasGeneratedRun(ctx) &&
            quickGenerateState(ctx).inFlightJobId === null,
          moveMs: 500,
          afterMs: 450,
        },
      ],
    },
  },
  {
    stage: "generate",
    stageLabel: "Generate · Discovery",
    remainingSeconds: 82,
    step: {
      id: "quick-generate-discovery",
      kind: "explain",
      target: '[data-tour="generate-discovery"]',
      placement: "right",
      title: "Watch payout vessels saturate live",
      body: "Every spin streams through the 48-cell seed matrix into its payout vessel with pool diversity fitting.",
      allowTargetInteraction: true,
      // Matches the 1× replay in discovery.tsx, so vessels finish filling first.
      autoPlayMs: 14_500,
      preparingMessage: "Running 10,000-seed Standard search…",
      entry: { stage: "generate" },
      before: async (ctx, signal) => {
        await ensureGeneratedRun(ctx, signal);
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
    remainingSeconds: 67,
    step: {
      id: "quick-generate-vessels",
      kind: "explain",
      target: '[data-tour="generate-vessels"]',
      placement: "bottom",
      title: "Inspect filled payout vessels",
      body: "Click any vessel to inspect retained seeds, exact payouts, and saturation caps in the Bucket inspector.",
      allowTargetInteraction: true,
      autoPlayMs: 4800,
      pinToolbar: true,
      preparingMessage: "Running 10,000-seed Standard search…",
      entry: { stage: "generate" },
      before: async (ctx, signal) => {
        await ensureGeneratedRun(ctx, signal);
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
        // Each milestone pauses the replay, so it can end about 1s after Step 8.
        { type: "wait", ms: 1400 },
        {
          type: "click",
          selector: '[data-tour="generate-vessels"] button:nth-of-type(2)',
          moveMs: 440,
          afterMs: 550,
        },
        {
          type: "click",
          selector: '[data-tour="generate-vessels"] button:nth-of-type(4)',
          moveMs: 400,
          afterMs: 550,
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
    stageLabel: "Analyze · Sessions",
    remainingSeconds: 63,
    step: {
      id: "quick-analyze-sessions",
      kind: "explain",
      target: '[data-tour="analyze-sessions-stage"]',
      placement: "bottom",
      title: "Replay 100 simulated sessions",
      body: "Scrub round by round through simulated player sessions to inspect streaks, drawdowns, and net curves.",
      allowTargetInteraction: true,
      autoPlayMs: 5200,
      preparingMessage: "Running simulated sessions…",
      entry: { stage: "analyze", analyzeView: "Sessions", requiresRun: true },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await showSample(
          ctx,
          '[data-tour="analyze-sessions-run"]',
          '[data-tour="analyze-sessions-controls"]',
          signal,
        );
      },
      demoActions: [
        { type: "wait", ms: 650 },
        {
          type: "slider",
          selector:
            '[data-tour="analyze-sessions-controls"] input[type="range"]',
          delta: 12,
          moveMs: 440,
          dragMs: 820,
          afterMs: 500,
        },
        {
          type: "slider",
          selector:
            '[data-tour="analyze-sessions-controls"] input[type="range"]',
          delta: -5,
          moveMs: 250,
          dragMs: 540,
          afterMs: 560,
        },
      ],
      exitClick: {
        selector: '[data-tour="analyze-nav-distribution"]',
      },
    },
  },
  {
    stage: "analyze",
    stageLabel: "Analyze · Distribution",
    remainingSeconds: 57,
    step: {
      id: "quick-analyze-distribution",
      kind: "explain",
      target: '[data-tour="analyze-distribution-chart"]',
      placement: "bottom",
      title: "Compare Chance, RTP & Variance",
      body: "Switch between hit Chance, RTP share, and Variance to inspect how each payout band shapes volatility.",
      allowTargetInteraction: true,
      autoPlayMs: 5500,
      entry: {
        stage: "analyze",
        analyzeView: "Distribution",
        requiresRun: true,
      },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="analyze-distribution-chart"]',
          signal,
        );
        await waitForSelector(
          ctx,
          '[data-tour="analyze-metric-switch"]',
          signal,
        );
      },
      demoActions: [
        { type: "wait", ms: 600 },
        {
          type: "click",
          selector: '[data-tour="analyze-metric-switch"] button:nth-child(1)',
          moveMs: 420,
          afterMs: 620,
        },
        {
          type: "click",
          selector: '[data-tour="analyze-metric-switch"] button:nth-child(3)',
          moveMs: 380,
          afterMs: 620,
        },
        {
          type: "click",
          selector: '[data-tour="analyze-metric-switch"] button:nth-child(2)',
          moveMs: 380,
          afterMs: 400,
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
    remainingSeconds: 52,
    step: {
      id: "quick-analyze-breakdowns",
      kind: "explain",
      target: '[data-tour="analyze-breakdown-symbols"]',
      title: "Symbol & payline attribution",
      body: "Every credit traces to its paying symbol and line. Switch to Paylines for the 5×3 contribution heatmap.",
      allowTargetInteraction: true,
      autoPlayMs: 5800,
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
        { type: "wait", ms: 750 },
        {
          type: "click",
          selector:
            '[data-tour="analyze-breakdown-symbols"] button.analysis-arow',
          moveMs: 460,
          afterMs: 950,
        },
        {
          type: "click",
          selector: '[data-tour="analyze-breakdown-paylines-tab"]',
          moveMs: 440,
          afterMs: 1350,
        },
      ],
      exitClick: {
        selector: '[data-tour="analyze-nav-overview"]',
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
      autoPlayMs: 5200,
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
        { type: "wait", ms: 700 },
        {
          type: "click",
          selector: '[data-tour="analyze-range-2"]',
          moveMs: 460,
          afterMs: 950,
        },
        {
          type: "click",
          selector: '[data-tour="analyze-range-3"]',
          moveMs: 420,
          afterMs: 950,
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
    remainingSeconds: 41,
    step: {
      id: "quick-analyze-convergence",
      kind: "explain",
      target: '[data-tour="analyze-convergence-panels"]',
      placement: "bottom",
      title: "Track RTP convergence",
      body: "Plot cumulative RTP across seeded checkpoints inside a 95% confidence band against your target.",
      allowTargetInteraction: true,
      autoPlayMs: 4500,
      pinToolbar: true,
      preparingMessage: "Running convergence sample…",
      entry: {
        stage: "analyze",
        analyzeView: "Convergence",
        requiresRun: true,
      },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await showSample(
          ctx,
          '[data-tour="analyze-convergence-run"]',
          '[data-tour="analyze-convergence"]',
          signal,
        );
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
    remainingSeconds: 36,
    step: {
      id: "quick-export-readiness",
      kind: "explain",
      target: '[data-tour="export-checks"]',
      placement: "right",
      title: "Verify every math & replay gate",
      body: "Export checks exact payout mix, RTP bounds, diversity minima, and cryptographic replay hashes.",
      allowTargetInteraction: true,
      autoPlayMs: 5200,
      preparingMessage: "Checking frozen run evidence…",
      entry: { stage: "export", exportView: "Readiness", requiresRun: true },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(ctx, '[data-tour="export-checks"]', signal);
      },
      demoActions: [
        { type: "wait", ms: 700 },
        {
          type: "click",
          selector:
            '[data-tour="export-checks"] details:nth-of-type(1) summary',
          moveMs: 460,
          afterMs: 920,
        },
        {
          type: "click",
          selector:
            '[data-tour="export-checks"] details:nth-of-type(2) summary',
          moveMs: 420,
          afterMs: 950,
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
    remainingSeconds: 31,
    step: {
      id: "quick-export-package",
      kind: "explain",
      target: '[data-tour="export-package-files"]',
      placement: "right",
      title: "Preview frozen package files",
      body: "Inspect serialized JSON files and optional math reports right in Studio before you download the package.",
      allowTargetInteraction: true,
      autoPlayMs: 4000,
      pinToolbar: true,
      preparingMessage: "Checking frozen run evidence…",
      entry: { stage: "export", exportView: "Package", requiresRun: true },
      before: async (ctx, signal) => {
        if (ctx.resolveTarget('[data-tour="playtest-cabinet"]')) {
          ctx.resolveTarget('[data-tour="stage-export"]')?.click();
        }
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="export-package-files"]',
          signal,
        );
      },
      demoActions: [
        { type: "wait", ms: 550 },
        {
          type: "click",
          selector: '[data-tour="export-package-files"] button:nth-of-type(2)',
          moveMs: 420,
          afterMs: 1100,
        },
      ],
      exitClick: {
        selector: '[data-tour="stage-game"]',
        closeSheetFirst: true,
      },
    },
  },
  {
    stage: "game",
    stageLabel: "Game · Symbols",
    remainingSeconds: 27,
    step: {
      id: "quick-game-symbols",
      kind: "explain",
      target: '[data-tour="symbols-card"]',
      title: "Symbol weights & live mix",
      body: "Each row compares rarity, clustering, and 5-hit pay. Watch the mix bar rebalance live as weights move.",
      allowTargetInteraction: true,
      autoPlayMs: 4800,
      entry: { stage: "game", gameView: "Symbols" },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(ctx, '[data-tour="symbols-card"]', signal, 5_000);
      },
      demoActions: [
        { type: "wait", ms: 650 },
        {
          type: "click",
          selector: '[data-tour="symbol-row-star"]',
          moveMs: 440,
          afterMs: 320,
          fallback: (ctx) => ctx.inspect({ kind: "symbol", id: "star" }),
        },
        {
          type: "slider",
          selector: '[data-tour="symbol-weight-slider"]',
          delta: 26,
          moveMs: 440,
          dragMs: 860,
          afterMs: 600,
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
    remainingSeconds: 22,
    step: {
      id: "quick-game-reels",
      kind: "explain",
      target: '[data-tour="reels-workspace"]',
      title: "Cyclic reel strips",
      body: "The outline marks the visible window. Each strip loops from its last numbered stop back to stop 1. Scrub stops freely without altering your draft.",
      allowTargetInteraction: true,
      autoPlayMs: 4400,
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
        { type: "wait", ms: 650 },
        {
          type: "click-sequence",
          selector:
            '[data-tour="reels-scrubber"] button[aria-label="Next center stop"]',
          times: 3,
          intervalMs: 420,
          moveMs: 440,
          afterMs: 560,
        },
      ],
      exitClick: {
        selector: '[data-tour="game-tab-paylines"]',
      },
    },
  },
  {
    stage: "game",
    stageLabel: "Game · Paylines",
    remainingSeconds: 18,
    step: {
      id: "quick-game-paylines-draw",
      kind: "explain",
      target: '[data-tour="paylines-editor"]',
      title: "Add & draw custom paylines",
      body: "Add a new line and click cells across reels to sketch custom winning paths directly on the board.",
      allowTargetInteraction: true,
      autoPlayMs: 6400,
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
        { type: "wait", ms: 400 },
        {
          type: "click",
          selector: '[data-tour="paylines-add-line"]',
          moveMs: 400,
          hoverMs: 90,
          afterMs: 320,
        },
        {
          type: "click",
          selector:
            '[data-tour="paylines-board"] button[aria-label^="Reel 1, row 3"]',
          moveMs: 320,
          hoverMs: 60,
          afterMs: 150,
        },
        {
          type: "click",
          selector:
            '[data-tour="paylines-board"] button[aria-label^="Reel 2, row 2"]',
          moveMs: 320,
          hoverMs: 60,
          afterMs: 150,
        },
        {
          type: "click",
          selector:
            '[data-tour="paylines-board"] button[aria-label^="Reel 3, row 3"]',
          moveMs: 320,
          hoverMs: 60,
          afterMs: 150,
        },
        {
          type: "click",
          selector:
            '[data-tour="paylines-board"] button[aria-label^="Reel 4, row 2"]',
          moveMs: 320,
          hoverMs: 60,
          afterMs: 150,
        },
        {
          type: "click",
          selector:
            '[data-tour="paylines-board"] button[aria-label^="Reel 5, row 3"]',
          moveMs: 320,
          hoverMs: 60,
          afterMs: 360,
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
    remainingSeconds: 12,
    step: {
      id: "quick-game-win-rules",
      kind: "explain",
      target: '[data-tour="win-rules-workspace"]',
      placement: "right",
      title: "Paint symbols to test wins",
      body: "Pick a symbol brush and paint across the test grid to verify new wins and exact round awards live.",
      allowTargetInteraction: true,
      autoPlayMs: 6600,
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
        { type: "wait", ms: 500 },
        {
          type: "click",
          selector:
            '[data-tour="win-rules-workspace"] button[aria-label="Paint Seven"]',
          moveMs: 400,
          hoverMs: 90,
          afterMs: 220,
        },
        {
          type: "click",
          selector:
            '[data-tour="win-rules-grid"] button[aria-label^="Reel 1, row 1"]',
          moveMs: 340,
          hoverMs: 70,
          afterMs: 150,
        },
        {
          type: "click",
          selector:
            '[data-tour="win-rules-grid"] button[aria-label^="Reel 2, row 1"]',
          moveMs: 300,
          hoverMs: 70,
          afterMs: 150,
        },
        {
          type: "click",
          selector:
            '[data-tour="win-rules-grid"] button[aria-label^="Reel 3, row 1"]',
          moveMs: 300,
          hoverMs: 70,
          afterMs: 150,
        },
        {
          type: "click",
          selector:
            '[data-tour="win-rules-grid"] button[aria-label^="Reel 4, row 1"]',
          moveMs: 300,
          hoverMs: 70,
          afterMs: 150,
        },
        {
          type: "click",
          selector:
            '[data-tour="win-rules-grid"] button[aria-label^="Reel 5, row 1"]',
          moveMs: 300,
          hoverMs: 70,
          afterMs: 600,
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
    remainingSeconds: 5,
    step: {
      id: "quick-game-features-flow",
      kind: "explain",
      target: '[data-tour="features-workspace"]',
      title: "Interactive Free Spins flow",
      body: "Explore the live flow graph from scatter entry through multiplier boosts and retriggers.",
      allowTargetInteraction: true,
      autoPlayMs: 5000,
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
        { type: "wait", ms: 650 },
        {
          type: "click",
          selector: '[data-tour="features-flow"] button[data-node="entry"]',
          moveMs: 420,
          afterMs: 600,
        },
        {
          type: "click",
          selector: '[data-tour="features-flow"] button[data-node="credit"]',
          moveMs: 380,
          afterMs: 600,
        },
        {
          type: "click",
          selector: '[data-tour="features-flow"] button[data-node="retrigger"]',
          moveMs: 380,
          afterMs: 600,
        },
      ],
    },
  },
];
