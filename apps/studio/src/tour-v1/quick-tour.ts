import type { StudioDraft } from "../studio-preview/draft";
import { fitSession } from "../studio-preview/fit-session";
import type { LinesDraft } from "../studio-preview/lines-draft";
import type { Stage } from "../studio-preview/registry";
import { ensureGeneticTourConfig, waitForGeneticReport } from "./optimize-tour";
import {
  emitTourEvent,
  subscribeTourEvent,
  type TourStepContext,
  type TourStepDef,
} from "./signals";

function asLinesDraft(ctx: TourStepContext): StudioDraft<LinesDraft> {
  return ctx.draft as unknown as StudioDraft<LinesDraft>;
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
    stageLabel: "Game",
    remainingSeconds: 50,
    step: {
      id: "quick-game-overview",
      kind: "explain",
      target: '[data-tour="overview-grid"]',
      title: "Author real slot math visually",
      body: "You’re looking at Orchard Free Spins in an isolated sandbox: a live 5×3 slot with multi-tier symbols, cyclic reel strips, paylines, and Star-triggered Free Spins. Click any tile to inspect it, or press Next.",
      allowTargetInteraction: true,
      entry: { stage: "game", gameView: "Overview" },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="overview-grid"]',
          signal,
          5_000,
        );
      },
    },
  },
  {
    stage: "targets",
    stageLabel: "Targets",
    remainingSeconds: 44,
    step: {
      id: "quick-targets",
      kind: "explain",
      target: '[data-tour="targets-mix"]',
      title: "Balance exact payout targets",
      body: "Set target RTP, hit rate, payout-bucket shares, and maximum return policy here. A shared Rust math contract checks feasibility live in exact integer units so downstream runs stay mathematically grounded.",
      allowTargetInteraction: true,
      entry: { stage: "targets" },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(ctx, '[data-tour="targets-mix"]', signal, 5_000);
      },
    },
  },
  {
    stage: "optimize",
    stageLabel: "Optimize",
    remainingSeconds: 38,
    step: {
      id: "quick-optimize-start",
      kind: "action",
      target: '[data-tour="optimize-run"]',
      title: "Start a live genetic evolution",
      body: "Click Run evolution to run an ephemeral Rust Genetic Algorithm across unlocked paytable awards, reel counts, and Free Spins weights, then verify finalists on fresh holdout rounds.",
      entry: { stage: "optimize" },
      before: async (ctx, signal) => {
        const linesDraft = asLinesDraft(ctx);
        const session = fitSession(linesDraft);
        if (!ctx.isCompleted && session.geneticState.get().kind === "report") {
          session.setGeneticConfig(session.geneticConfig.get());
        }
        ensureGeneticTourConfig(linesDraft);
        await ctx.closeSheet?.(signal);
        if (!ctx.isCompleted) {
          await waitForSelector(
            ctx,
            '[data-tour="optimize-run"]',
            signal,
            5_000,
          );
        }
      },
      captureBaseline: (ctx) => {
        const current = fitSession(asLinesDraft(ctx)).geneticState.get();
        return current.kind === "report" ? current.comparison : null;
      },
      subscribe: (ctx, onChange) =>
        fitSession(asLinesDraft(ctx)).geneticState.subscribe(onChange),
      isSatisfied: (ctx, baseline) => {
        const current = fitSession(asLinesDraft(ctx)).geneticState.get();
        if (current.kind === "running") return true;
        if (current.kind === "report" && current.comparison !== baseline) {
          return true;
        }
        return false;
      },
      performSkip: (ctx) => {
        const session = fitSession(asLinesDraft(ctx));
        const current = session.geneticState.get();
        if (current.kind === "running" || current.kind === "report") return;
        const runButton = ctx.resolveTarget('[data-tour="optimize-run"]');
        if (runButton) {
          runButton.click();
        }
      },
    },
  },
  {
    stage: "optimize",
    stageLabel: "Optimize",
    remainingSeconds: 32,
    step: {
      id: "quick-optimize-evolution",
      kind: "explain",
      target: '[data-tour="optimize-card"]',
      title: "Watch populations evolve and verify live",
      body: "Watch the Population Swarm, Fitness Ribbon, and Champion Genome converge live, with holdout-verified finalists, 95% confidence intervals, and support for real-game rules and all Maximum Return policies. Scrub breakthroughs or replay anytime.",
      allowTargetInteraction: true,
      preparingMessage: "Evolving population and verifying holdout finalists…",
      entry: { stage: "optimize" },
      before: async (ctx, signal) => {
        const linesDraft = asLinesDraft(ctx);
        ensureGeneticTourConfig(linesDraft);
        const session = fitSession(linesDraft);
        const kind = session.geneticState.get().kind;
        if (kind === "idle" || kind === "stale" || kind === "cancelled") {
          await ctx.closeSheet?.(signal);
          await waitForSelector(
            ctx,
            '[data-tour="optimize-run"]',
            signal,
            5_000,
          );
          ctx.resolveTarget('[data-tour="optimize-run"]')?.click();
        }
        await waitForGeneticReport(linesDraft, signal);
        if (signal.aborted) return;
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="optimize-card"]',
          signal,
          5_000,
        );
        if (signal.aborted) return;
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => resolve());
        });
        if (signal.aborted) return;
        emitTourEvent({ type: "optimize:replay" });
      },
    },
  },
  {
    stage: "generate",
    stageLabel: "Generate",
    remainingSeconds: 25,
    step: {
      id: "quick-generate-start",
      kind: "action",
      target: '[data-tour="generate-start"]',
      title: "Start a live Rust seed search",
      body: "Click Start search to run an ephemeral 10,000-seed Standard search against the Rust backend, then watch every payout vessel fill in real time.",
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
      captureBaseline: (ctx) => ctx.generation?.()?.saved.length ?? 0,
      subscribe: (ctx, onChange) => {
        const unsubEvent = subscribeTourEvent((event) => {
          if (
            event.type === "generate:started" ||
            event.type === "generate:completed"
          ) {
            onChange(event);
          }
        });
        const unsubGen = ctx.generationSignal?.subscribe(() => onChange());
        return () => {
          unsubEvent();
          unsubGen?.();
        };
      },
      isSatisfied: (ctx, baseline, lastEvent) => {
        if (
          lastEvent?.type === "generate:started" ||
          lastEvent?.type === "generate:completed"
        ) {
          return true;
        }
        const savedCount = ctx.generation?.()?.saved.length ?? 0;
        return typeof baseline === "number" && savedCount > baseline;
      },
      performSkip: (ctx) => {
        if ((ctx.generation?.()?.saved.length ?? 0) > 0) return;
        const startButton = ctx.resolveTarget('[data-tour="generate-start"]');
        if (startButton) {
          startButton.click();
          return;
        }
        emitTourEvent({ type: "generate:started", jobId: "tour-skip" });
      },
    },
  },
  {
    stage: "generate",
    stageLabel: "Generate",
    remainingSeconds: 19,
    step: {
      id: "quick-generate-discovery",
      kind: "explain",
      target: '[data-tour="generate-discovery"]',
      title: "Watch payout vessels saturate live",
      body: "Every spin is deterministically seeded, sorted into its payout vessel, and streamed through the 48-cell decision matrix, with pause/resume checkpoints and pool diversity fitting. Scrub or replay anytime.",
      allowTargetInteraction: true,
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
          requestAnimationFrame(() => resolve());
        });
        if (signal.aborted) return;
        emitTourEvent({ type: "generate:replay" });
      },
    },
  },
  {
    stage: "analyze",
    stageLabel: "Analyze",
    remainingSeconds: 13,
    step: {
      id: "quick-analyze",
      kind: "action",
      target: '[data-tour="analyze-metric-switch"]',
      title: "Compare Chance, RTP, and Variance",
      body: "Switch to Chance or Variance to see how each payout band shifts between hit frequency, return share, and volatility, computed in exact rational math from your run.",
      autoAdvance: false,
      entry: {
        stage: "analyze",
        analyzeView: "Distribution",
        requiresRun: true,
      },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="analyze-metric-switch"]',
          signal,
        );
      },
      captureBaseline: () => null,
      subscribe: (_ctx, onChange) =>
        subscribeTourEvent((event) => {
          if (event.type === "analyze:metric") onChange(event);
        }),
      isSatisfied: (_ctx, _baseline, lastEvent) =>
        lastEvent?.type === "analyze:metric",
      performSkip: (ctx) => {
        const container = ctx.resolveTarget(
          '[data-tour="analyze-metric-switch"]',
        );
        const nextButton =
          container?.querySelector<HTMLButtonElement>(
            'button[aria-pressed="false"]',
          ) ?? container?.querySelector<HTMLButtonElement>("button");
        if (nextButton) {
          nextButton.click();
          return;
        }
        emitTourEvent({ type: "analyze:metric" });
      },
    },
  },
  {
    stage: "export",
    stageLabel: "Export",
    remainingSeconds: 8,
    step: {
      id: "quick-export-readiness",
      kind: "explain",
      target: '[data-tour="export-readiness-card"]',
      title: "Verify every math and replay gate",
      body: "Before packaging, Export verifies exact payout mix, RTP and hit-rate bounds, diversity minima, and deterministic replay integrity against cryptographic trace hashes.",
      allowTargetInteraction: true,
      preparingMessage: "Checking frozen run evidence…",
      entry: { stage: "export", exportView: "Readiness", requiresRun: true },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(
          ctx,
          '[data-tour="export-readiness-card"]',
          signal,
        );
      },
    },
  },
  {
    stage: "export",
    stageLabel: "Export",
    remainingSeconds: 4,
    step: {
      id: "quick-export-replay",
      kind: "explain",
      target: '[data-tour="export-replay-board"]',
      title: "Replay any recorded round step-by-step",
      body: "Every exported round replays deterministically from its frozen package. Click Next → on the board to step through a recorded Free Spins round, or press Next to continue.",
      allowTargetInteraction: true,
      preparingMessage: "Loading deterministic replay…",
      entry: { stage: "export", exportView: "Round replay", requiresRun: true },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(ctx, '[data-tour="export-replay-board"]', signal);
        const nextButton = (await waitForSelector(
          ctx,
          '[data-tour="export-replay-next"]',
          signal,
        )) as HTMLButtonElement | null;
        if (signal.aborted) return;
        if (nextButton?.disabled) {
          const board = ctx.resolveTarget('[data-tour="export-replay-board"]');
          const restart = Array.from(
            board?.querySelectorAll<HTMLButtonElement>("button") ?? [],
          ).find((button) => button.textContent?.trim() === "Restart");
          if (restart && !restart.disabled) {
            restart.click();
          }
        }
      },
    },
  },
  {
    stage: "analyze",
    stageLabel: "Analyze",
    remainingSeconds: 2,
    step: {
      id: "quick-generated-stats",
      kind: "explain",
      target: '[data-tour="analyze-overview"]',
      title: "Review generated run statistics",
      body: "Analyze summarizes the verified pool’s Final RTP, Hit rate, and standard deviation alongside exact payout ranges and percentile bounds, ready for your own experiments.",
      allowTargetInteraction: true,
      preparingMessage: "Loading generated run statistics…",
      entry: { stage: "analyze", analyzeView: "Overview", requiresRun: true },
      before: async (ctx, signal) => {
        await ctx.closeSheet?.(signal);
        await waitForSelector(ctx, '[data-tour="analyze-overview"]', signal);
      },
    },
  },
];
