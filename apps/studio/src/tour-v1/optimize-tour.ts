import type { StudioDraft } from "../studio-preview/draft";
import { fitSession } from "../studio-preview/fit-session";
import { fitBlockReason } from "../studio-preview/fit-settings";
import { distributionSymbols } from "../studio-preview/fit-variants";
import type { LinesDraft } from "../studio-preview/lines-draft";
import {
  emitTourEvent,
  subscribeTourEvent,
  type TourStepContext,
  type TourStepDef,
} from "./signals";

function asLinesDraft(ctx: TourStepContext): StudioDraft<LinesDraft> {
  return ctx.draft as unknown as StudioDraft<LinesDraft>;
}

function ensureValidOptimizeScope(draft: StudioDraft<LinesDraft>): void {
  const session = fitSession(draft);
  const current = draft.revision.get().value;
  if (!fitBlockReason(current, session.scope.get())) return;
  const featureSymbols = distributionSymbols(current, true);
  const preferred =
    featureSymbols.find((symbol) => symbol.id === "bell") ?? featureSymbols[0];
  if (preferred) {
    session.setScope({
      kind: "distribution",
      feature: true,
      symbolId: preferred.id,
    });
  }
}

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
        performance.now() - started >= 1500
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

async function waitForFitReport(
  draft: StudioDraft<LinesDraft>,
  signal: AbortSignal,
): Promise<void> {
  const session = fitSession(draft);
  const initial = session.state.get();
  if (initial.kind === "report") return;
  if (initial.kind === "error") {
    throw new Error(initial.message);
  }
  if (initial.kind === "cancelled") {
    throw new Error("The candidate comparison was cancelled.");
  }

  await new Promise<void>((resolve, reject) => {
    const check = () => {
      if (signal.aborted) {
        cleanup();
        resolve();
        return;
      }
      const next = session.state.get();
      if (next.kind === "report") {
        cleanup();
        resolve();
      } else if (next.kind === "error") {
        cleanup();
        reject(new Error(next.message));
      } else if (next.kind === "cancelled") {
        cleanup();
        reject(new Error("The candidate comparison was cancelled."));
      }
    };
    const onAbort = () => {
      cleanup();
      resolve();
    };
    const unsubscribe = session.state.subscribe(check);
    const cleanup = () => {
      unsubscribe();
      signal.removeEventListener("abort", onAbort);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    check();
  });
}

async function waitForCandidatePreview(
  draft: StudioDraft<LinesDraft>,
  signal: AbortSignal,
): Promise<void> {
  const session = fitSession(draft);
  const initial = session.state.get();
  if (initial.kind !== "report") {
    throw new Error("Run a candidate comparison before applying a candidate.");
  }
  if (initial.preview) return;
  if (initial.problem) throw new Error(initial.problem);

  await new Promise<void>((resolve, reject) => {
    const check = () => {
      if (signal.aborted) {
        cleanup();
        resolve();
        return;
      }
      const next = session.state.get();
      if (next.kind !== "report") {
        cleanup();
        reject(new Error("The candidate comparison is no longer active."));
        return;
      }
      if (next.preview) {
        cleanup();
        resolve();
      } else if (next.problem) {
        cleanup();
        reject(new Error(next.problem));
      }
    };
    const onAbort = () => {
      cleanup();
      resolve();
    };
    const unsubscribe = session.state.subscribe(check);
    const cleanup = () => {
      unsubscribe();
      signal.removeEventListener("abort", onAbort);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    check();
  });
}

interface PriorityBaseline {
  readonly mode: string;
  readonly preset: string;
  readonly weights: string;
}

function capturePriority(draft: StudioDraft<LinesDraft>): PriorityBaseline {
  const current = fitSession(draft).priority.get();
  return {
    mode: current.mode,
    preset: current.preset,
    weights: JSON.stringify(current.weights),
  };
}

function isPriorityBaseline(value: unknown): value is PriorityBaseline {
  return (
    typeof value === "object" &&
    value !== null &&
    "preset" in value &&
    "mode" in value &&
    "weights" in value
  );
}

export const optimizeSteps: readonly TourStepDef[] = [
  {
    id: "optimize-intro",
    kind: "explain",
    target: '[data-tour="optimize-card"]',
    title: "Optional parameter fitting",
    body: "Optimize tests small parameter changes against your targets before you run a full generation search. For Free Spins games, Studio fits Free Spins cell weights while keeping every locked symbol, stop, and paytable rule protected.",
    entry: { stage: "optimize" },
    before: async (ctx, signal) => {
      ensureValidOptimizeScope(asLinesDraft(ctx));
      await ctx.closeSheet?.(signal);
    },
  },
  {
    id: "optimize-priority",
    kind: "action",
    target: '[data-tour="optimize-priority"]',
    title: "Choose a ranking priority",
    body: "Pick another priority preset (such as Hit rate accuracy or Fewer edits) or switch to Advanced weights in Search settings to tell Optimize how to rank candidates.",
    entry: { stage: "optimize" },
    before: async (ctx, signal) => {
      ensureValidOptimizeScope(asLinesDraft(ctx));
      if (!ctx.resolveTarget('[data-tour="optimize-priority"]')) {
        ctx.resolveTarget('[data-tour="optimize-priorities-trigger"]')?.click();
      }
      await waitForSelector(ctx, '[data-tour="optimize-priority"]', signal);
    },
    captureBaseline: (ctx) => capturePriority(asLinesDraft(ctx)),
    subscribe: (ctx, onChange) =>
      fitSession(asLinesDraft(ctx)).priority.subscribe(onChange),
    isSatisfied: (ctx, baseline) => {
      const next = capturePriority(asLinesDraft(ctx));
      if (!isPriorityBaseline(baseline)) return true;
      return (
        next.preset !== baseline.preset ||
        next.mode !== baseline.mode ||
        next.weights !== baseline.weights
      );
    },
    performSkip: (ctx) => {
      const session = fitSession(asLinesDraft(ctx));
      const nextPreset =
        session.priority.get().preset === "hit" ? "edits" : "hit";
      session.setPreset(nextPreset);
    },
  },
  {
    id: "optimize-run",
    kind: "action",
    target: '[data-tour="optimize-run"]',
    title: "Run an ephemeral comparison",
    body: "Click Compare fits (or Run comparison) to evaluate candidate cell weights on the server. Tour searches are ephemeral and never clutter your saved history.",
    entry: { stage: "optimize" },
    before: async (ctx, signal) => {
      ensureValidOptimizeScope(asLinesDraft(ctx));
      if (!ctx.resolveTarget('[data-tour="optimize-run"]')) {
        await ctx.closeSheet?.(signal);
      }
      await waitForSelector(ctx, '[data-tour="optimize-run"]', signal);
    },
    captureBaseline: (ctx) => {
      const current = fitSession(asLinesDraft(ctx)).state.get();
      return current.kind === "report" ? current.comparison : null;
    },
    subscribe: (ctx, onChange) =>
      fitSession(asLinesDraft(ctx)).state.subscribe(onChange),
    isSatisfied: (ctx, baseline) => {
      const current = fitSession(asLinesDraft(ctx)).state.get();
      if (current.kind === "running") return true;
      if (current.kind === "report" && current.comparison !== baseline) {
        return true;
      }
      return false;
    },
    performSkip: (ctx) => {
      const session = fitSession(asLinesDraft(ctx));
      const current = session.state.get();
      if (current.kind === "running" || current.kind === "report") return;
      const runButton = ctx.resolveTarget('[data-tour="optimize-run"]');
      if (runButton) {
        runButton.click();
      }
    },
  },
  {
    id: "optimize-select-candidate",
    kind: "action",
    target: '[data-tour="optimize-candidates"]',
    title: "Inspect a ranked candidate",
    body: "Click any ranked candidate row to trace its convergence curve above and inspect its exact before → after diffs in the right-rail Inspector.",
    preparingMessage: "Running ephemeral candidate comparison…",
    entry: { stage: "optimize" },
    before: async (ctx, signal) => {
      const linesDraft = asLinesDraft(ctx);
      ensureValidOptimizeScope(linesDraft);
      const session = fitSession(linesDraft);
      if (session.state.get().kind === "idle") {
        await ctx.closeSheet?.(signal);
        ctx.resolveTarget('[data-tour="optimize-run"]')?.click();
      }
      await waitForFitReport(linesDraft, signal);
      if (signal.aborted) return;
      await ctx.closeSheet?.(signal);
      await waitForSelector(ctx, '[data-tour="optimize-candidates"]', signal);
    },
    captureBaseline: (ctx) => {
      const current = fitSession(asLinesDraft(ctx)).state.get();
      return current.kind === "report" ? current.selected : undefined;
    },
    subscribe: (ctx, onChange) => {
      const unsubState = fitSession(asLinesDraft(ctx)).state.subscribe(
        onChange,
      );
      const unsubEvent = subscribeTourEvent((event) => {
        if (event.type === "optimize:candidate") onChange(event);
      });
      return () => {
        unsubState();
        unsubEvent();
      };
    },
    isSatisfied: (ctx, baseline, lastEvent) => {
      if (lastEvent?.type === "optimize:candidate") return true;
      const current = fitSession(asLinesDraft(ctx)).state.get();
      return (
        current.kind === "report" &&
        current.selected !== undefined &&
        current.selected !== baseline
      );
    },
    performSkip: (ctx) => {
      const rows = Array.from(
        ctx
          .resolveTarget('[data-tour="optimize-candidates"]')
          ?.querySelectorAll<HTMLButtonElement>(
            "button.studio-fit-row-trigger",
          ) ?? [],
      );
      const targetRow = rows[1] ?? rows[0];
      if (targetRow) {
        targetRow.click();
        return;
      }
      const session = fitSession(asLinesDraft(ctx));
      const current = session.state.get();
      if (current.kind === "report") {
        const candidate =
          current.ranking[1]?.candidate ?? current.ranking[0]?.candidate;
        if (candidate) {
          session.select(candidate);
          emitTourEvent({ type: "optimize:candidate" });
        }
      }
    },
  },
  {
    id: "optimize-apply",
    kind: "action",
    target: '[data-tour="optimize-apply"]',
    title: "Apply the candidate to the draft",
    body: "Click Apply candidate to adopt these diffs in your sandbox draft. Notice the Undo fit button stays available in the card footer whenever you want to revert in one click.",
    entry: { stage: "optimize" },
    before: async (ctx, signal) => {
      const linesDraft = asLinesDraft(ctx);
      await waitForFitReport(linesDraft, signal);
      if (signal.aborted) return;
      await waitForCandidatePreview(linesDraft, signal);
      if (signal.aborted) return;
      if (!ctx.resolveTarget('[data-tour="optimize-apply"]')) {
        const firstRow = ctx
          .resolveTarget('[data-tour="optimize-candidates"]')
          ?.querySelector<HTMLButtonElement>("button.studio-fit-row-trigger");
        firstRow?.click();
      }
      await waitForSelector(ctx, '[data-tour="optimize-apply"]', signal);
    },
    captureBaseline: (ctx) =>
      fitSession(asLinesDraft(ctx)).appliedRevision.get(),
    subscribe: (ctx, onChange) =>
      fitSession(asLinesDraft(ctx)).appliedRevision.subscribe(onChange),
    isSatisfied: (ctx, baseline) => {
      const applied = fitSession(asLinesDraft(ctx)).appliedRevision.get();
      return (
        applied !== undefined &&
        applied === ctx.draft.revision.get() &&
        applied !== baseline
      );
    },
    performSkip: async (ctx) => {
      const linesDraft = asLinesDraft(ctx);
      const button = ctx.resolveTarget('[data-tour="optimize-apply"]');
      if (button && !(button as HTMLButtonElement).disabled) {
        button.click();
      } else {
        await fitSession(linesDraft).apply();
      }
      const session = fitSession(linesDraft);
      if (session.appliedRevision.get() === linesDraft.revision.get()) return;
      await new Promise<void>((resolve) => {
        const timeout = window.setTimeout(() => {
          unsubscribe();
          resolve();
        }, 2500);
        const unsubscribe = session.appliedRevision.subscribe(() => {
          if (session.appliedRevision.get() === linesDraft.revision.get()) {
            window.clearTimeout(timeout);
            unsubscribe();
            resolve();
          }
        });
      });
    },
  },
];
