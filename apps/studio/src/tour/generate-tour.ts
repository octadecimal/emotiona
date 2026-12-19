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
): Promise<void> {
  if (signal.aborted || ctx.resolveTarget(selector) !== null) return;
  await new Promise<void>((resolve) => {
    const started = performance.now();
    let frame = 0;
    const finish = () => {
      cancelAnimationFrame(frame);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const check = () => {
      if (
        signal.aborted ||
        ctx.resolveTarget(selector) !== null ||
        performance.now() - started >= 5000
      ) {
        finish();
        return;
      }
      frame = requestAnimationFrame(check);
    };
    signal.addEventListener("abort", finish, { once: true });
    frame = requestAnimationFrame(check);
  });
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

async function waitForSelectedGeneration(
  ctx: TourStepContext,
  signal: AbortSignal,
): Promise<void> {
  const hasSelected = () => {
    const snapshot = ctx.generation?.();
    return Boolean(snapshot?.current && snapshot.report);
  };
  if (signal.aborted || hasSelected()) return;

  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("The saved search result could not be verified."));
    }, 10_000);

    const check = () => {
      if (signal.aborted || hasSelected()) {
        cleanup();
        resolve();
      }
    };

    const onAbort = () => {
      cleanup();
      resolve();
    };

    const unsubSignal = ctx.generationSignal?.subscribe(check);
    const cleanup = () => {
      window.clearTimeout(timeout);
      unsubSignal?.();
      signal.removeEventListener("abort", onAbort);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    check();
  });
}

const BUDGET_BTN_SELECTOR =
  '[aria-label="Live search"] button[title="Budget & new search"]';

async function openRunConsole(
  ctx: TourStepContext,
  desiredSelector: string,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted || ctx.resolveTarget(desiredSelector) !== null) return;
  const findReadyControl = () =>
    ctx.resolveTarget(desiredSelector) ??
    ctx.resolveTarget('[data-tour="generate-run-tab"]') ??
    ctx.sandboxRoot()?.querySelector<HTMLButtonElement>(BUDGET_BTN_SELECTOR) ??
    null;

  if (!findReadyControl()) {
    await new Promise<void>((resolve) => {
      const deadline = Date.now() + 5000;
      let timerId: number | null = null;
      const finish = () => {
        if (timerId !== null) window.clearTimeout(timerId);
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const poll = () => {
        if (
          signal.aborted ||
          findReadyControl() !== null ||
          Date.now() >= deadline
        ) {
          finish();
          return;
        }
        timerId = window.setTimeout(poll, 30);
      };
      signal.addEventListener("abort", finish, { once: true });
      poll();
    });
  }

  if (signal.aborted || ctx.resolveTarget(desiredSelector) !== null) return;
  const runTab = ctx.resolveTarget('[data-tour="generate-run-tab"]');
  if (runTab) {
    if (runTab.getAttribute("aria-pressed") !== "true") {
      runTab.click();
    }
    await waitForSelector(ctx, desiredSelector, signal);
    return;
  }
  const budgetBtn = ctx
    .sandboxRoot()
    ?.querySelector<HTMLButtonElement>(BUDGET_BTN_SELECTOR);
  if (budgetBtn) {
    budgetBtn.click();
    await waitForSelector(ctx, desiredSelector, signal);
  }
}

export const generateSteps: readonly TourStepDef[] = [
  {
    id: "generate-intro",
    kind: "explain",
    target: '[data-tour="generate-budget"]',
    title: "Frozen snapshots and Standard budgets",
    body: "Generate freezes your game and targets into an immutable search snapshot with Pause/Resume checkpoints. For this walkthrough, any earlier sandbox tweaks are reset to canonical Orchard Free Spins so the 10,000-seed Standard preset fills every payout vessel cleanly.",
    entry: { stage: "generate", resetCanonicalDraft: true },
    before: async (ctx, signal) => {
      await openRunConsole(ctx, '[data-tour="generate-budget"]', signal);
    },
  },
  {
    id: "generate-start",
    kind: "action",
    target: '[data-tour="generate-start"]',
    title: "Start a deterministic Standard search",
    body: "Click Start search to run an ephemeral 10,000-seed Standard job with a pinned tour seed. The tour waits for completion on this stage so polling never stalls before moving on.",
    entry: { stage: "generate", resetCanonicalDraft: true },
    before: async (ctx, signal) => {
      await openRunConsole(ctx, '[data-tour="generate-start"]', signal);
      await waitForSelector(ctx, '[data-tour="generate-start"]', signal);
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
  {
    id: "generate-simulation",
    kind: "explain",
    target: '[data-tour="generate-discovery"]',
    title: "Watch and replay the discovery simulation",
    body: "Watch the simulation fill each payout vessel and stream seed decisions live. Use the playback bar to pause, change speed, scrub, or click ↺ Replay anytime.",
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
      await waitForSelector(ctx, '[data-tour="generate-discovery"]', signal);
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
  },
  {
    id: "generate-vessels",
    kind: "action",
    target: '[data-tour="generate-vessels"]',
    title: "Inspect a filled payout vessel",
    body: "Click any payout vessel to open the Bucket inspector and review retained seeds, exact payouts, and saturation caps.",
    autoAdvance: false,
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
      await waitForSelector(ctx, '[data-tour="generate-vessels"]', signal);
    },
    captureBaseline: () => null,
    subscribe: (_ctx, onChange) =>
      subscribeTourEvent((event) => {
        if (event.type === "generate:vessel") onChange(event);
      }),
    isSatisfied: (_ctx, _baseline, lastEvent) =>
      lastEvent?.type === "generate:vessel",
    performSkip: (ctx) => {
      const buttons = Array.from(
        ctx
          .resolveTarget('[data-tour="generate-vessels"]')
          ?.querySelectorAll<HTMLButtonElement>("button") ?? [],
      );
      const target = buttons[1] ?? buttons[0];
      if (target) {
        target.click();
        return;
      }
      emitTourEvent({ type: "generate:vessel" });
    },
  },
  {
    id: "generate-saved-results",
    kind: "action",
    target: '[data-tour="generate-saved-results"]',
    title: "Select the completed run",
    body: "Click the completed Result button in Saved results to verify and activate this run, carrying it directly into Pattern Weights, Analyze, and Export.",
    entry: { stage: "generate" },
    before: async (ctx, signal) => {
      await waitForSavedGeneration(ctx, signal);
      if (signal.aborted) return;
      await openRunConsole(
        ctx,
        '[data-tour="generate-saved-results"] button',
        signal,
      );
      await waitForSelector(
        ctx,
        '[data-tour="generate-saved-results"] button',
        signal,
      );
    },
    captureBaseline: (ctx) => ctx.generation?.()?.current?.id ?? null,
    subscribe: (ctx, onChange) => {
      const unsubEvent = subscribeTourEvent((event) => {
        if (event.type === "generate:saved-select") onChange(event);
      });
      const unsubGen = ctx.generationSignal?.subscribe(() => onChange());
      return () => {
        unsubEvent();
        unsubGen?.();
      };
    },
    isSatisfied: (ctx, baseline, lastEvent) => {
      if (lastEvent?.type === "generate:saved-select") return true;
      const snapshot = ctx.generation?.();
      return Boolean(
        snapshot?.current &&
        snapshot.report &&
        snapshot.current.id !== baseline,
      );
    },
    performSkip: async (ctx) => {
      const resultButton = ctx
        .resolveTarget('[data-tour="generate-saved-results"]')
        ?.querySelector<HTMLButtonElement>("ul.generation-saved button");
      if (resultButton) {
        resultButton.click();
        const controller = new AbortController();
        await waitForSelectedGeneration(ctx, controller.signal);
        return;
      }
      emitTourEvent({ type: "generate:saved-select", runId: "tour-skip" });
    },
  },
  {
    id: "generate-weights",
    kind: "action",
    target: '[data-tour="generate-weights-toggle"]',
    title: "Open Pattern Weights",
    body: "Click Weights to open the Pattern Weights panel and explore how win patterns inside a payout bucket can be rebalanced with color sliders.",
    entry: { stage: "generate" },
    before: async (ctx, signal) => {
      await waitForSavedGeneration(ctx, signal);
      if (signal.aborted) return;
      if (!ctx.generation?.()?.current) {
        await openRunConsole(
          ctx,
          '[data-tour="generate-saved-results"] ul.generation-saved button',
          signal,
        );
        const resultButton = ctx
          .resolveTarget('[data-tour="generate-saved-results"]')
          ?.querySelector<HTMLButtonElement>("ul.generation-saved button");
        resultButton?.click();
      }
      await waitForSelectedGeneration(ctx, signal);
      if (signal.aborted) return;
      await openRunConsole(
        ctx,
        '[data-tour="generate-weights-toggle"]',
        signal,
      );
      await waitForSelector(
        ctx,
        '[data-tour="generate-weights-toggle"]',
        signal,
      );
    },
    captureBaseline: () => null,
    subscribe: (_ctx, onChange) =>
      subscribeTourEvent((event) => {
        if (event.type === "generate:weights") onChange(event);
      }),
    isSatisfied: (_ctx, _baseline, lastEvent) =>
      lastEvent?.type === "generate:weights",
    performSkip: (ctx) => {
      const button = ctx.resolveTarget('[data-tour="generate-weights-toggle"]');
      if (button) {
        button.click();
        return;
      }
      emitTourEvent({ type: "generate:weights" });
    },
  },
  {
    id: "generate-weights-explain",
    kind: "explain",
    target: '[data-tour="generate-weight-inspector"]',
    title: "Refine variety without altering payout math",
    body: "Pattern Weights let you shape which visual win patterns appear when an exact payout lands while keeping its total probability and RTP locked. Your selected run is now ready for Analyze and Export.",
    allowTargetInteraction: true,
    entry: { stage: "generate" },
    before: async (ctx, signal) => {
      await openRunConsole(
        ctx,
        '[data-tour="generate-weights-toggle"]',
        signal,
      );
      const toggle = ctx.resolveTarget('[data-tour="generate-weights-toggle"]');
      if (
        !ctx.resolveTarget('[data-tour="generate-weight-inspector"]') &&
        toggle?.getAttribute("aria-expanded") !== "true"
      ) {
        toggle?.click();
      }
      await waitForSelector(
        ctx,
        '[data-tour="generate-weight-inspector"]',
        signal,
      );
    },
  },
];
