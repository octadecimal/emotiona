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

export const exportReadinessSteps: readonly TourStepDef[] = [
  {
    id: "export-readiness-intro",
    kind: "explain",
    target: '[data-tour="export-readiness-card"]',
    title: "Review Export readiness and settings",
    body: "Export verifies your frozen run’s payout mix, RTP, hit rate, diversity minima, and deterministic replay before packaging. In the right-rail Export settings panel, you can choose Verified vs. Development packages and optional Math report or Replay evidence supplements.",
    allowTargetInteraction: true,
    preparingMessage: "Checking frozen run evidence…",
    entry: { stage: "export", exportView: "Readiness", requiresRun: true },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      await waitForSelector(ctx, '[data-tour="export-readiness-card"]', signal);
    },
  },
  {
    id: "export-readiness-check",
    kind: "action",
    target: '[data-tour="export-checks"]',
    title: "Expand a verification check",
    body: "Click any check in the Verification card (such as Exact payout mix or Deterministic replay) to inspect its measured vs. required evidence.",
    autoAdvance: false,
    entry: { stage: "export", exportView: "Readiness", requiresRun: true },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      await waitForSelector(ctx, '[data-tour="export-checks"]', signal);
    },
    captureBaseline: () => null,
    subscribe: (_ctx, onChange) =>
      subscribeTourEvent((event) => {
        if (event.type === "export:check-expand") onChange(event);
      }),
    isSatisfied: (_ctx, _baseline, lastEvent) =>
      lastEvent?.type === "export:check-expand",
    performSkip: (ctx) => {
      const container = ctx.resolveTarget('[data-tour="export-checks"]');
      const detailsList = Array.from(
        container?.querySelectorAll<HTMLDetailsElement>("details") ?? [],
      );
      const closed = detailsList.find((item) => !item.open);
      const target = closed ?? detailsList[0];
      if (target) {
        if (target.open) {
          target.open = false;
        }
        const summary = target.querySelector<HTMLElement>("summary");
        if (summary) {
          summary.click();
          if (!target.open) {
            target.open = true;
            emitTourEvent({ type: "export:check-expand" });
          }
          return;
        }
      }
      emitTourEvent({ type: "export:check-expand" });
    },
  },
];

export const exportPackageSteps: readonly TourStepDef[] = [
  {
    id: "export-package-card",
    kind: "action",
    target: '[data-tour="export-package-files"]',
    title: "Inspect a package file preview",
    body: "Click any { } package file card (such as definition.json or math-report.json) to inspect its live JSON preview and optional supplements right in Studio without triggering a download.",
    autoAdvance: false,
    preparingMessage: "Checking frozen run evidence…",
    entry: { stage: "export", exportView: "Package", requiresRun: true },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      await waitForSelector(ctx, '[data-tour="export-package-files"]', signal);
    },
    captureBaseline: () => null,
    subscribe: (_ctx, onChange) =>
      subscribeTourEvent((event) => {
        if (event.type === "export:package-card") onChange(event);
      }),
    isSatisfied: (_ctx, _baseline, lastEvent) =>
      lastEvent?.type === "export:package-card",
    performSkip: (ctx) => {
      const container = ctx.resolveTarget('[data-tour="export-package-files"]');
      const button =
        container?.querySelector<HTMLButtonElement>(
          'button[aria-pressed="false"]',
        ) ?? container?.querySelector<HTMLButtonElement>("button");
      if (button) {
        button.click();
        return;
      }
      emitTourEvent({ type: "export:package-card" });
    },
  },
];

export const exportReplaySteps: readonly TourStepDef[] = [
  {
    id: "export-replay-step",
    kind: "action",
    target: '[data-tour="export-replay-board"]',
    title: "Step through a recorded Free Spins round",
    body: "Click Next → (or drag the event scrubber) to advance through this recorded Free Spins round event by event on the 5×3 SVG symbol grid and inspect the exact wire payload in the right-rail Event inspector.",
    autoAdvance: false,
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
    captureBaseline: () => null,
    subscribe: (_ctx, onChange) =>
      subscribeTourEvent((event) => {
        if (event.type === "export:replay-step") onChange(event);
      }),
    isSatisfied: (_ctx, _baseline, lastEvent) =>
      lastEvent?.type === "export:replay-step",
    performSkip: (ctx) => {
      const nextButton = ctx.resolveTarget(
        '[data-tour="export-replay-next"]',
      ) as HTMLButtonElement | null;
      if (nextButton && !nextButton.disabled) {
        nextButton.click();
        return;
      }
      emitTourEvent({ type: "export:replay-step" });
    },
  },
];
