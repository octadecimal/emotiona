import { analyzeView } from "../model/analyze-view";
import {
  emitTourEvent,
  subscribeTourEvent,
  type TourStepContext,
  type TourStepDef,
} from "../stage-kit/signals";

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

function setRangeValue(input: HTMLInputElement, nextValue: number): void {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  );
  descriptor?.set?.call(input, String(nextValue));
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

export const analyzeResultsSteps: readonly TourStepDef[] = [
  {
    id: "analyze-results-overview",
    kind: "explain",
    target: '[data-tour="analyze-overview"]',
    title: "Inspect Overview KPIs and the Range Inspector",
    body: "Analyze evaluates your verified run’s exact rational math, comparing Planned targets with the Final weighted pool, and with Natural odds when Studio can enumerate them. Click any payout range bar to inspect exact awards in the right-rail Range inspector.",
    allowTargetInteraction: true,
    entry: { stage: "analyze", analyzeView: "Overview", requiresRun: true },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      await waitForSelector(ctx, '[data-tour="analyze-overview"]', signal);
    },
  },
  {
    id: "analyze-results-distribution",
    kind: "action",
    target: '[data-tour="analyze-nav-distribution"]',
    title: "Open Distribution",
    body: "Click Distribution in the Results navigation group to expand every payout range into its exact award rows.",
    entry: { stage: "analyze", analyzeView: "Overview", requiresRun: true },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      await waitForSelector(
        ctx,
        '[data-tour="analyze-nav-distribution"]',
        signal,
      );
    },
    captureBaseline: (ctx) => analyzeView(ctx.draft).get(),
    subscribe: (ctx, onChange) => analyzeView(ctx.draft).subscribe(onChange),
    isSatisfied: (ctx, baseline) =>
      analyzeView(ctx.draft).get() === "Distribution" &&
      baseline !== "Distribution",
    performSkip: (ctx) => {
      const button = ctx.resolveTarget(
        '[data-tour="analyze-nav-distribution"]',
      );
      if (button) {
        button.click();
        return;
      }
      analyzeView(ctx.draft).set("Distribution");
    },
  },
  {
    id: "analyze-results-metric",
    kind: "action",
    target: '[data-tour="analyze-metric-switch"]',
    title: "Switch between Chance, RTP, and Variance",
    body: "Toggle Chance, RTP, or Variance in the metric switcher to compare how each payout band contributes to hit frequency, return points, and volatility.",
    autoAdvance: false,
    entry: { stage: "analyze", analyzeView: "Distribution", requiresRun: true },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      await waitForSelector(ctx, '[data-tour="analyze-metric-switch"]', signal);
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
  {
    id: "analyze-results-sessions",
    kind: "action",
    target: '[data-tour="analyze-nav-sessions"]',
    title: "Open Sessions",
    body: "Click Sessions to simulate 100 independent player sessions and inspect drawdowns, streaks, and ending balances.",
    entry: { stage: "analyze", analyzeView: "Distribution", requiresRun: true },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      await waitForSelector(ctx, '[data-tour="analyze-nav-sessions"]', signal);
    },
    captureBaseline: (ctx) => analyzeView(ctx.draft).get(),
    subscribe: (ctx, onChange) => analyzeView(ctx.draft).subscribe(onChange),
    isSatisfied: (ctx, baseline) =>
      analyzeView(ctx.draft).get() === "Sessions" && baseline !== "Sessions",
    performSkip: (ctx) => {
      const button = ctx.resolveTarget('[data-tour="analyze-nav-sessions"]');
      if (button) {
        button.click();
        return;
      }
      analyzeView(ctx.draft).set("Sessions");
    },
  },
  {
    id: "analyze-results-session-scrub",
    phoneTargetAtEnd: true,
    kind: "action",
    target: '[data-tour="analyze-sessions-controls"]',
    title: "Scrub through a simulated session",
    body: "Drag the replay slider to scrub round by round through the simulated session and watch the net return curve and Session replay inspector update.",
    autoAdvance: false,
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
    captureBaseline: () => null,
    subscribe: (_ctx, onChange) =>
      subscribeTourEvent((event) => {
        if (event.type === "analyze:session-scrub") onChange(event);
      }),
    isSatisfied: (_ctx, _baseline, lastEvent) =>
      lastEvent?.type === "analyze:session-scrub",
    performSkip: (ctx) => {
      const controls = ctx.resolveTarget(
        '[data-tour="analyze-sessions-controls"]',
      );
      const slider = controls?.querySelector<HTMLInputElement>(
        'input[type="range"]',
      );
      if (slider) {
        const current = Number(slider.value);
        const min = Number(slider.min || "1");
        const max = Number(slider.max || "25");
        const next = current > min ? current - 1 : Math.min(max, current + 1);
        setRangeValue(slider, next);
        return;
      }
      emitTourEvent({ type: "analyze:session-scrub" });
    },
  },
];

export const analyzeBreakdownsSteps: readonly TourStepDef[] = [
  {
    id: "analyze-breakdowns-symbols",
    kind: "explain",
    target: '[data-tour="analyze-breakdown-symbols"]',
    title: "Explore Symbols & Lines attribution",
    body: "Symbols & Lines assigns every credit exclusively to its paying symbol and payline. Toggle between Symbols for stacked RTP bars and Paylines for the 5×3 contribution heatmap, or filter to a single exact payout.",
    allowTargetInteraction: true,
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
    },
  },
  {
    id: "analyze-breakdowns-features-nav",
    kind: "action",
    target: '[data-tour="analyze-nav-features"]',
    title: "Open Features breakdown",
    body: "Click Features in the Breakdowns group to compare base-game RTP against Free Spins entry rates, visits per round, and retrigger share.",
    entry: {
      stage: "analyze",
      analyzeView: "Symbols & Lines",
      requiresRun: true,
    },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      await waitForSelector(ctx, '[data-tour="analyze-nav-features"]', signal);
    },
    captureBaseline: (ctx) => analyzeView(ctx.draft).get(),
    subscribe: (ctx, onChange) => analyzeView(ctx.draft).subscribe(onChange),
    isSatisfied: (ctx, baseline) =>
      analyzeView(ctx.draft).get() === "Features" && baseline !== "Features",
    performSkip: (ctx) => {
      const button = ctx.resolveTarget('[data-tour="analyze-nav-features"]');
      if (button) {
        button.click();
        return;
      }
      analyzeView(ctx.draft).set("Features");
    },
  },
  {
    id: "analyze-breakdowns-features",
    kind: "explain",
    target: '[data-tour="analyze-breakdown-features"]',
    title: "Inspect Features and Pool Diversity",
    body: "Features breaks down Base game vs. Free Spins RTP and entry rates across your final weighted pool. Right below it in navigation, Pool Diversity measures distinct grids, win patterns, and player experiences inside each payout range.",
    allowTargetInteraction: true,
    entry: { stage: "analyze", analyzeView: "Features", requiresRun: true },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      await waitForSelector(
        ctx,
        '[data-tour="analyze-breakdown-features"]',
        signal,
      );
    },
  },
];

export const analyzeExperimentsSteps: readonly TourStepDef[] = [
  {
    id: "analyze-experiments-convergence",
    kind: "explain",
    target: '[data-tour="analyze-convergence"]',
    title: "Track RTP convergence and confidence intervals",
    body: "Convergence plots cumulative RTP across seeded round checkpoints alongside a shaded 95% confidence band and the known target reference, showing how quickly observed play stabilizes.",
    allowTargetInteraction: true,
    preparingMessage: "Running convergence sample…",
    entry: { stage: "analyze", analyzeView: "Convergence", requiresRun: true },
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
  },
  {
    id: "analyze-experiments-sweep-nav",
    kind: "action",
    target: '[data-tour="analyze-nav-parameter-sweep"]',
    title: "Open Parameter Sweep",
    body: "Click Parameter Sweep in the Experiments group to see how Studio tests live draft edits against frozen runs.",
    entry: { stage: "analyze", analyzeView: "Convergence", requiresRun: true },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      await waitForSelector(
        ctx,
        '[data-tour="analyze-nav-parameter-sweep"]',
        signal,
      );
    },
    captureBaseline: (ctx) => analyzeView(ctx.draft).get(),
    subscribe: (ctx, onChange) => analyzeView(ctx.draft).subscribe(onChange),
    isSatisfied: (ctx, baseline) =>
      analyzeView(ctx.draft).get() === "Parameter Sweep" &&
      baseline !== "Parameter Sweep",
    performSkip: (ctx) => {
      const button = ctx.resolveTarget(
        '[data-tour="analyze-nav-parameter-sweep"]',
      );
      if (button) {
        button.click();
        return;
      }
      analyzeView(ctx.draft).set("Parameter Sweep");
    },
  },
  {
    id: "analyze-experiments-sweep",
    kind: "explain",
    target: '[data-tour="analyze-parameter-sweep"]',
    title: "Test unlocked awards with Parameter Sweep",
    body: "Parameter Sweep evaluates any unlocked paytable award at lower, current, and upper values on a shared seed stream so you can test draft edits before committing to a new frozen run. Use Compare Runs right above it whenever you want to diff two retained runs side by side.",
    allowTargetInteraction: true,
    entry: {
      stage: "analyze",
      analyzeView: "Parameter Sweep",
      requiresRun: true,
    },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      await waitForSelector(
        ctx,
        '[data-tour="analyze-parameter-sweep"]',
        signal,
      );
    },
  },
];
