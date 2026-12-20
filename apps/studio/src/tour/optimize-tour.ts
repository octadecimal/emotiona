import type { StudioDraft } from "../model/draft";
import { fitSession } from "../fit/fit-session";
import { defaultGeneticScope, geneticPresets } from "../fit/fit-settings";
import type { LinesDraft } from "../model/lines-draft";
import {
  emitTourEvent,
  subscribeTourEvent,
  type TourStepContext,
  type TourStepDef,
} from "../stage-kit/signals";

function asLinesDraft(ctx: TourStepContext): StudioDraft<LinesDraft> {
  return ctx.draft as unknown as StudioDraft<LinesDraft>;
}

export function ensureGeneticTourConfig(draft: StudioDraft<LinesDraft>): void {
  const session = fitSession(draft);
  const currentState = session.geneticState.get();
  if (currentState.kind === "running" || currentState.kind === "report") return;
  const currentDraft = draft.revision.get().value;
  if (session.strategy.get() !== "genetic") {
    session.setStrategy("genetic");
  }
  const expectedScope = defaultGeneticScope(currentDraft);
  const activeScope = session.geneticScope.get();
  if (
    activeScope.awards !== expectedScope.awards ||
    activeScope.reelCounts !== expectedScope.reelCounts ||
    activeScope.baseWeights !== expectedScope.baseWeights ||
    activeScope.featureWeights !== expectedScope.featureWeights ||
    activeScope.stripArrangement !== expectedScope.stripArrangement ||
    Boolean(activeScope.ruleAwards) !== Boolean(expectedScope.ruleAwards) ||
    Boolean(activeScope.gridRefillWeights) !==
      Boolean(expectedScope.gridRefillWeights) ||
    Boolean(activeScope.gridCollectWeights) !==
      Boolean(expectedScope.gridCollectWeights) ||
    Boolean(activeScope.freeSpinsRules) !==
      Boolean(expectedScope.freeSpinsRules) ||
    activeScope.paytableSymbolId !== expectedScope.paytableSymbolId ||
    activeScope.reel !== expectedScope.reel ||
    activeScope.requiredPayout !== expectedScope.requiredPayout
  ) {
    session.setGeneticScope(expectedScope);
  }
  if (session.geneticConfig.get().preset !== "quick") {
    session.setGeneticConfig(geneticPresets.quick);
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
        performance.now() - started >= 2500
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

export async function waitForGeneticReport(
  draft: StudioDraft<LinesDraft>,
  signal: AbortSignal,
): Promise<void> {
  const session = fitSession(draft);
  const initial = session.geneticState.get();
  if (initial.kind === "report") return;
  if (initial.kind === "error") {
    throw new Error(initial.message);
  }
  if (initial.kind === "cancelled") {
    throw new Error("The genetic evolution was cancelled.");
  }

  await new Promise<void>((resolve, reject) => {
    const check = () => {
      if (signal.aborted) {
        cleanup();
        resolve();
        return;
      }
      const next = session.geneticState.get();
      if (next.kind === "report") {
        cleanup();
        resolve();
      } else if (next.kind === "error") {
        cleanup();
        reject(new Error(next.message));
      } else if (next.kind === "cancelled") {
        cleanup();
        reject(new Error("The genetic evolution was cancelled."));
      }
    };
    const onAbort = () => {
      cleanup();
      resolve();
    };
    const unsubscribe = session.geneticState.subscribe(check);
    const cleanup = () => {
      unsubscribe();
      signal.removeEventListener("abort", onAbort);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    check();
  });
}

async function waitForGeneticCandidatePreview(
  draft: StudioDraft<LinesDraft>,
  signal: AbortSignal,
): Promise<void> {
  const session = fitSession(draft);
  const initial = session.geneticState.get();
  if (initial.kind !== "report") {
    throw new Error(
      "Run genetic evolution before applying a holdout-verified champion.",
    );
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
      const next = session.geneticState.get();
      if (next.kind !== "report") {
        cleanup();
        reject(new Error("The genetic evolution report is no longer active."));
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
    const unsubscribe = session.geneticState.subscribe(check);
    const cleanup = () => {
      unsubscribe();
      signal.removeEventListener("abort", onAbort);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    check();
  });
}

export async function prepareChampionApply(
  ctx: TourStepContext,
  signal: AbortSignal,
): Promise<void> {
  await waitForGeneticCandidatePreview(asLinesDraft(ctx), signal);
  if (signal.aborted) return;
  const apply = ctx.resolveTarget('[data-tour="optimize-apply"]');
  if (apply && !apply.closest(".studio-shell-dock")) return;

  // The phone dock sits behind the tour card. Open the selected champion
  // so the sheet owns both the Apply button and the tour's spotlight.
  ctx
    .resolveTarget(
      '[data-tour="optimize-candidates"] button[aria-pressed="true"]',
    )
    ?.click();
  await waitForSelector(
    ctx,
    apply
      ? '.studio-inspector-sheet [data-tour="optimize-apply"]'
      : '[data-tour="optimize-apply"]',
    signal,
  );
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
    title: "Co-evolve real-game math with Holdout Verification",
    body: "Optimize runs a deterministic Rust Genetic Algorithm across unlocked paytable awards, reel counts, Free Spins weights and rules, non-line Win Rules, and Grid Effects under any Maximum Return policy, then verifies finalists on fresh holdout rounds before enabling Apply.",
    allowTargetInteraction: true,
    entry: { stage: "optimize" },
    before: async (ctx, signal) => {
      ensureGeneticTourConfig(asLinesDraft(ctx));
      await ctx.closeSheet?.(signal);
    },
  },
  {
    id: "optimize-priority",
    kind: "action",
    target: '[data-tour="optimize-priority"]',
    title: "Choose an evolution priority",
    body: "Pick a priority goal (such as Prioritize hit rate or Prioritize fewer edits) or expand Advanced weights to guide selection and holdout ranking. In Tuning above, you can also toggle gene layers (including opt-in Free Spins rules) or switch to Lattice (BFS).",
    placement: "left",
    autoAdvance: false,
    entry: { stage: "optimize" },
    before: async (ctx, signal) => {
      ensureGeneticTourConfig(asLinesDraft(ctx));
      if (!ctx.resolveTarget('[data-tour="optimize-priority"]')) {
        ctx.resolveTarget('[data-tour="optimize-priorities-trigger"]')?.click();
      }
      await waitForSelector(ctx, '[data-tour="optimize-priority"]', signal);
      ctx
        .resolveTarget('[data-tour="optimize-priority"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
    title: "Run an ephemeral evolution",
    body: "Click Run evolution to stream live generations on the Population Swarm, Fitness Ribbon, and Champion Genome, then verify finalists on independent holdout rounds. Tour runs are ephemeral and never clutter saved history.",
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
        await waitForSelector(ctx, '[data-tour="optimize-run"]', signal);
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
  {
    id: "optimize-simulation",
    kind: "explain",
    target: '[data-tour="optimize-card"]',
    title: "Watch and scrub the evolution playback",
    body: "Watch the Population Swarm converge on your targets while the Fitness Ribbon marks breakthrough generations and the Champion Genome updates live. Use the playback bar to pause, change speed, toggle chimes, or scrub any breakthrough diamond.",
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
        await waitForSelector(ctx, '[data-tour="optimize-run"]', signal);
        ctx.resolveTarget('[data-tour="optimize-run"]')?.click();
      }
      await waitForGeneticReport(linesDraft, signal);
      if (signal.aborted) return;
      await ctx.closeSheet?.(signal);
      await waitForSelector(ctx, '[data-tour="optimize-card"]', signal);
      if (signal.aborted) return;
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
      if (signal.aborted) return;
      emitTourEvent({ type: "optimize:replay" });
    },
  },
  {
    id: "optimize-select-candidate",
    kind: "action",
    target: '[data-tour="optimize-candidates"]',
    title: "Inspect a holdout-verified champion",
    body: "Click any holdout-verified champion row to inspect its 95% RTP and Hit intervals, policy diagnostics, multi-layer diffs across awards, reels, and Free Spins, and verified canonical hash in the Inspector.",
    autoAdvance: false,
    preparingMessage: "Evolving population and verifying holdout finalists…",
    entry: { stage: "optimize" },
    before: async (ctx, signal) => {
      const linesDraft = asLinesDraft(ctx);
      ensureGeneticTourConfig(linesDraft);
      const session = fitSession(linesDraft);
      const kind = session.geneticState.get().kind;
      if (kind === "idle" || kind === "stale" || kind === "cancelled") {
        await ctx.closeSheet?.(signal);
        await waitForSelector(ctx, '[data-tour="optimize-run"]', signal);
        ctx.resolveTarget('[data-tour="optimize-run"]')?.click();
      }
      await waitForGeneticReport(linesDraft, signal);
      if (signal.aborted) return;
      await ctx.closeSheet?.(signal);
      await waitForSelector(ctx, '[data-tour="optimize-candidates"]', signal);
    },
    captureBaseline: (ctx) => {
      const current = fitSession(asLinesDraft(ctx)).geneticState.get();
      return current.kind === "report" ? current.selected : undefined;
    },
    subscribe: (ctx, onChange) => {
      const unsubState = fitSession(asLinesDraft(ctx)).geneticState.subscribe(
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
      const current = fitSession(asLinesDraft(ctx)).geneticState.get();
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
      const current = session.geneticState.get();
      if (current.kind === "report") {
        const candidate =
          current.ranking[1]?.candidate ?? current.ranking[0]?.candidate;
        if (candidate) {
          session.selectGenetic(candidate);
          emitTourEvent({ type: "optimize:candidate" });
        }
      }
    },
  },
  {
    id: "optimize-apply",
    kind: "action",
    target: '[data-tour="optimize-apply"]',
    title: "Apply the verified champion",
    body: "Click Apply Champion to adopt all verified multi-layer edits in one undoable revision. Notice Undo fit stays ready in the command strip, and Generate resets to the canonical tour draft automatically.",
    placement: "left",
    autoAdvance: false,
    entry: { stage: "optimize" },
    before: async (ctx, signal) => {
      const linesDraft = asLinesDraft(ctx);
      await waitForGeneticReport(linesDraft, signal);
      if (signal.aborted) return;
      await prepareChampionApply(ctx, signal);
      if (signal.aborted) return;
      ctx
        .resolveTarget('[data-tour="optimize-apply"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
