import type { StudioDraft, StudioSelection } from "../model/draft";
import { weightRange, type LinesDraft } from "../model/lines-draft";
import { paySelection } from "../editor/paytable";
import { editPay, readPayCell } from "../model/paytable-model";
import { reelViewing } from "../model/reel-viewing";
import {
  emitTourEvent,
  subscribeTourEvent,
  type TourStepContext,
  type TourStepDef,
} from "../stage-kit/signals";

interface SelectionBaseline {
  readonly ref: StudioSelection | null;
}

interface RevisionBaseline {
  readonly revisionId: number;
}

interface ReelsInspectBaseline {
  readonly selectionRef: StudioSelection | null;
  readonly activeReel: number;
}

interface WinRulesBaseline {
  readonly revisionId: number;
  readonly selectionRef: StudioSelection | null;
}

function asLinesDraft(ctx: TourStepContext): StudioDraft<LinesDraft> {
  return ctx.draft as unknown as StudioDraft<LinesDraft>;
}

function isSelectionBaseline(value: unknown): value is SelectionBaseline {
  return typeof value === "object" && value !== null && "ref" in value;
}

function isRevisionBaseline(value: unknown): value is RevisionBaseline {
  return typeof value === "object" && value !== null && "revisionId" in value;
}

function isReelsInspectBaseline(value: unknown): value is ReelsInspectBaseline {
  return (
    typeof value === "object" &&
    value !== null &&
    "selectionRef" in value &&
    "activeReel" in value
  );
}

function isWinRulesBaseline(value: unknown): value is WinRulesBaseline {
  return (
    typeof value === "object" &&
    value !== null &&
    "revisionId" in value &&
    "selectionRef" in value
  );
}

export const gameSymbolsSteps: readonly TourStepDef[] = [
  {
    id: "game-symbols-intro",
    kind: "explain",
    target: '[data-tour="symbols-list"]',
    title: "Review the symbol library",
    body: "Each row compares a symbol's rarity weight, reel clustering, and 5-hit paytable award alongside the proportional mix bar above.",
    entry: { stage: "game", gameView: "Symbols" },
  },
  {
    id: "game-symbols-select",
    kind: "action",
    target: '[data-tour="symbols-list"]',
    title: "Inspect a featured symbol",
    body: "Click any symbol row (such as Star) to open its Weight and Clustering controls in the right-rail Inspector (or the Panels sheet on narrow screens).",
    entry: { stage: "game", gameView: "Symbols" },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
    },
    captureBaseline: (ctx): SelectionBaseline => ({
      ref: ctx.draft.selection.get(),
    }),
    subscribe: (ctx, onChange) => ctx.draft.selection.subscribe(onChange),
    isSatisfied: (ctx, baseline) => {
      const next = ctx.draft.selection.get();
      if (next?.kind !== "symbol") return false;
      if (!isSelectionBaseline(baseline)) return true;
      return next !== baseline.ref;
    },
    performSkip: (ctx) => {
      const target =
        ctx.resolveTarget('[data-tour="symbol-row-star"]') ??
        ctx.resolveTarget('[data-tour="symbols-list"] button');
      if (target) {
        target.click();
        return;
      }
      ctx.inspect({ kind: "symbol", id: "star" });
    },
  },
  {
    id: "game-symbols-adjust-slider",
    kind: "action",
    target: '[data-tour="symbol-inspector-sliders"]',
    title: "Nudge Weight or Clustering",
    body: "Move the Weight or Clustering slider in the Inspector to adjust how often or tightly this symbol lands. Nudging a slider also locks that setting for future fits.",
    autoAdvance: false,
    entry: { stage: "game", gameView: "Symbols" },
    before: (ctx) => {
      if (
        ctx.resolveTarget('[data-tour="symbol-inspector-sliders"]') !== null
      ) {
        return;
      }
      const selected = ctx.draft.selection.get();
      ctx.inspect(
        selected?.kind === "symbol" ? selected : { kind: "symbol", id: "star" },
      );
    },
    captureBaseline: (ctx): RevisionBaseline => ({
      revisionId: ctx.draft.revision.get().id,
    }),
    subscribe: (ctx, onChange) => ctx.draft.revision.subscribe(onChange),
    isSatisfied: (ctx, baseline) => {
      if (!isRevisionBaseline(baseline)) return false;
      return ctx.draft.revision.get().id !== baseline.revisionId;
    },
    performSkip: (ctx) => {
      const draft = asLinesDraft(ctx);
      const selected = draft.selection.get();
      const targetId = selected?.kind === "symbol" ? selected.id : "star";
      const currentValue = draft.revision.get().value;
      const symbol =
        currentValue.symbols.find((item) => item.id === targetId) ??
        currentValue.symbols[0];
      if (!symbol) return;
      const nextWeight =
        symbol.weight.value < weightRange.max
          ? symbol.weight.value + 1
          : symbol.weight.value - 1;
      draft.edit(`Adjust ${symbol.name} weight`, (value) => ({
        ...value,
        symbols: value.symbols.map((item) =>
          item.id === symbol.id
            ? {
                ...item,
                weight: {
                  ...item.weight,
                  value: nextWeight,
                  policy: "Locked" as const,
                },
              }
            : item,
        ),
      }));
    },
  },
];

export const gameReelsSteps: readonly TourStepDef[] = [
  {
    id: "game-reels-intro",
    kind: "explain",
    target: '[data-tour="reels-bank"]',
    title: "Read cyclic reel strips and seams",
    body: "Each column shows a cyclic strip centered on the visible 3-row window. The amber bar marks stop 1, the wrap seam where the strip loops.",
    entry: { stage: "game", gameView: "Reels" },
  },
  {
    id: "game-reels-scrub",
    phoneTargetAtEnd: true,
    kind: "action",
    target: '[data-tour="reels-scrubber"]',
    title: "Scrub or step a reel strip",
    body: "Use the ↑ / ↓ buttons or the Center stop slider to roll the viewport along the strip. Scrubbing is view-only and never mutates your draft.",
    autoAdvance: false,
    entry: { stage: "game", gameView: "Reels" },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
    },
    captureBaseline: () => null,
    subscribe: (_ctx, onChange) =>
      subscribeTourEvent((event) => {
        if (event.type === "reels:scrub") {
          onChange(event);
        }
      }),
    isSatisfied: (_ctx, _baseline, lastEvent) =>
      lastEvent?.type === "reels:scrub",
    performSkip: (ctx) => {
      const nextStopButton = ctx.resolveTarget(
        '[data-tour="reels-scrubber"] button[aria-label="Next center stop"]',
      );
      if (nextStopButton) {
        nextStopButton.click();
        return;
      }
      const anyButton = ctx.resolveTarget(
        '[data-tour="reels-scrubber"] button',
      );
      if (anyButton) {
        anyButton.click();
        return;
      }
      emitTourEvent({ type: "reels:scrub" });
    },
  },
  {
    id: "game-reels-inspect-stop",
    kind: "action",
    target: '[data-tour="reels-bank"]',
    title: "Inspect a stop or reel header",
    body: "Click any stop or reel header (R1–R5) to inspect strip length, rebuild-from-weights controls, per-stop lock/swap tools, and direct Fit this reel or Fit arrangement shortcuts in the Inspector.",
    autoAdvance: false,
    entry: { stage: "game", gameView: "Reels" },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
    },
    captureBaseline: (ctx): ReelsInspectBaseline => ({
      selectionRef: ctx.draft.selection.get(),
      activeReel: reelViewing(asLinesDraft(ctx)).activeReel.get(),
    }),
    subscribe: (ctx, onChange) => {
      const unsubSelection = ctx.draft.selection.subscribe(() => onChange());
      const unsubReel = reelViewing(asLinesDraft(ctx)).activeReel.subscribe(
        () => onChange(),
      );
      const unsubEvent = subscribeTourEvent((event) => {
        if (event.type === "reels:inspect") {
          onChange(event);
        }
      });
      return () => {
        unsubSelection();
        unsubReel();
        unsubEvent();
      };
    },
    isSatisfied: (ctx, baseline, lastEvent) => {
      if (lastEvent?.type === "reels:inspect") return true;
      if (!isReelsInspectBaseline(baseline)) return false;
      const nextSelection = ctx.draft.selection.get();
      if (nextSelection !== baseline.selectionRef && nextSelection !== null) {
        return true;
      }
      return (
        reelViewing(asLinesDraft(ctx)).activeReel.get() !== baseline.activeReel
      );
    },
    performSkip: (ctx) => {
      const stopButton =
        ctx.resolveTarget('[data-tour="reels-stop"]') ??
        ctx.resolveTarget('[data-tour="reels-header-0"]');
      if (stopButton) {
        stopButton.click();
        return;
      }
      ctx.inspect({ kind: "reel-stop", id: "0:0" });
    },
  },
];

export const gamePaytableSteps: readonly TourStepDef[] = [
  {
    id: "game-paytable-intro",
    kind: "explain",
    target: '[data-tour="paytable-matrix"]',
    title: "Explore the paytable matrix",
    body: "Compare award multipliers across enabled symbols. Select a cell to preview Gentle, Standard, and Steep row suggestions in the Inspector.",
    entry: { stage: "game", gameView: "Paytable" },
  },
  {
    id: "game-paytable-select-cell",
    kind: "action",
    target: '[data-tour="paytable-matrix"]',
    title: "Select an award cell",
    body: "Click any award cell in the matrix to open its multiplier, optimizer policy, lock controls, and the Fit this paytable row shortcut in the Inspector.",
    entry: { stage: "game", gameView: "Paytable" },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
    },
    captureBaseline: (ctx): SelectionBaseline => ({
      ref: ctx.draft.selection.get(),
    }),
    subscribe: (ctx, onChange) => ctx.draft.selection.subscribe(onChange),
    isSatisfied: (ctx, baseline) => {
      const next = ctx.draft.selection.get();
      if (next?.kind !== "paytable") return false;
      if (!isSelectionBaseline(baseline)) return true;
      return next !== baseline.ref;
    },
    performSkip: (ctx) => {
      const cell = ctx.resolveTarget('[data-tour="paytable-cell"]');
      if (cell) {
        cell.click();
        return;
      }
      ctx.inspect({ kind: "paytable", id: "cherry:5" });
    },
  },
  {
    id: "game-paytable-edit-award",
    kind: "action",
    target: '[data-tour="paytable-inspector"]',
    title: "Edit or lock an award",
    body: "Turn on Lock, enter the award, then choose Apply & lock. To leave the draft unchanged, choose Cancel edit.",
    autoAdvance: false,
    entry: { stage: "game", gameView: "Paytable" },
    before: (ctx) => {
      if (ctx.resolveTarget('[data-tour="paytable-inspector"]') !== null) {
        return;
      }
      const selected = ctx.draft.selection.get();
      ctx.inspect(
        selected?.kind === "paytable"
          ? selected
          : { kind: "paytable", id: "cherry:5" },
      );
    },
    captureBaseline: (ctx): RevisionBaseline => ({
      revisionId: ctx.draft.revision.get().id,
    }),
    subscribe: (ctx, onChange) => ctx.draft.revision.subscribe(onChange),
    isSatisfied: (ctx, baseline) => {
      if (!isRevisionBaseline(baseline)) return false;
      return ctx.draft.revision.get().id !== baseline.revisionId;
    },
    performSkip: (ctx) => {
      const draft = asLinesDraft(ctx);
      const currentValue = draft.revision.get().value;
      const parsed = paySelection(draft.selection.get());
      const fallbackSymbol =
        currentValue.symbols.find((symbol) => symbol.enabled)?.id ?? "cherry";
      const cell = parsed ?? { symbolId: fallbackSymbol, count: 5 };
      const current = readPayCell(currentValue, cell);
      const basis =
        current.amount ?? current.rule?.previous ?? current.increment;
      const nextPolicy = current.policy === "Locked" ? "Auto" : "Locked";
      draft.edit(
        `${nextPolicy === "Locked" ? "Lock" : "Unlock"} ${cell.symbolId} · ${cell.count} matches`,
        (value) =>
          editPay(value, cell, {
            policy: nextPolicy,
            increment: current.rule?.increment ?? "",
            amount: basis,
            min: current.rule?.min ?? basis,
            max: current.rule?.max ?? basis,
            preference: current.rule?.ratio ? "ratio" : "amount",
            independent: current.rule?.independent === true,
          }),
      );
      draft.undo();
    },
  },
];

export const gamePaylinesSteps: readonly TourStepDef[] = [
  {
    id: "game-paylines-intro",
    kind: "explain",
    target: '[data-tour="paylines-board"]',
    title: "Visualize payline paths and coverage",
    body: "The board traces the active payline across all five reels alongside the Coverage heatmap in the Inspector. Click any cell to reshape a path.",
    entry: { stage: "game", gameView: "Paylines" },
  },
  {
    id: "game-paylines-toggle-overlay",
    kind: "action",
    target: '[data-tour="paylines-editor"]',
    title: "Toggle the All overlay or a payline",
    body: "Click All to overlay every enabled payline on the grid at once, or switch to Coverage / toggle a line below to compare how often each cell pays.",
    autoAdvance: false,
    entry: { stage: "game", gameView: "Paylines" },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
    },
    captureBaseline: (ctx): RevisionBaseline => ({
      revisionId: ctx.draft.revision.get().id,
    }),
    subscribe: (ctx, onChange) => {
      const unsubEvent = subscribeTourEvent((event) => {
        if (event.type === "paylines:overlay") {
          onChange(event);
        }
      });
      const unsubRevision = ctx.draft.revision.subscribe(() => onChange());
      return () => {
        unsubEvent();
        unsubRevision();
      };
    },
    isSatisfied: (ctx, baseline, lastEvent) => {
      if (lastEvent?.type === "paylines:overlay") return true;
      if (!isRevisionBaseline(baseline)) return false;
      return ctx.draft.revision.get().id !== baseline.revisionId;
    },
    performSkip: (ctx) => {
      const toggle = ctx.resolveTarget('[data-tour="paylines-overlay-toggle"]');
      if (toggle) {
        toggle.click();
        return;
      }
      emitTourEvent({ type: "paylines:overlay" });
    },
  },
];

export const gameWinRulesSteps: readonly TourStepDef[] = [
  {
    id: "game-win-rules-intro",
    kind: "explain",
    target: '[data-tour="win-rules-grid"]',
    title: "Test rules on a manual scenario grid",
    body: "Paint any symbol layout onto this Test grid to verify accepted and rejected wins and check total round payout before generating seeds.",
    entry: { stage: "game", gameView: "Win Rules" },
  },
  {
    id: "game-win-rules-interact",
    kind: "action",
    target: '[data-tour="win-rules-workspace"]',
    title: "Click a rule card or paint a cell",
    body: "Select a rule card to inspect its direction, minimum match, and custom Ways, Clusters, or Scatter awards (which can also co-evolve in Optimize), or paint a cell on the Test grid above to recalculate wins.",
    autoAdvance: false,
    entry: { stage: "game", gameView: "Win Rules" },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
    },
    captureBaseline: (ctx): WinRulesBaseline => ({
      revisionId: ctx.draft.revision.get().id,
      selectionRef: ctx.draft.selection.get(),
    }),
    subscribe: (ctx, onChange) => {
      const unsubEvent = subscribeTourEvent((event) => {
        if (event.type === "win-rules:interact") {
          onChange(event);
        }
      });
      const unsubSelection = ctx.draft.selection.subscribe(() => onChange());
      const unsubRevision = ctx.draft.revision.subscribe(() => onChange());
      return () => {
        unsubEvent();
        unsubSelection();
        unsubRevision();
      };
    },
    isSatisfied: (ctx, baseline, lastEvent) => {
      if (lastEvent?.type === "win-rules:interact") return true;
      if (!isWinRulesBaseline(baseline)) return false;
      return (
        ctx.draft.revision.get().id !== baseline.revisionId ||
        ctx.draft.selection.get() !== baseline.selectionRef
      );
    },
    performSkip: (ctx) => {
      const card = ctx.resolveTarget('[data-tour="win-rules-cards"] button');
      if (card) {
        card.click();
        return;
      }
      emitTourEvent({ type: "win-rules:interact" });
    },
  },
];

export const gameFeaturesSteps: readonly TourStepDef[] = [
  {
    id: "game-features-intro",
    kind: "explain",
    target: '[data-tour="features-flow"]',
    title: "Map the Free Spins flow",
    body: "This diagram shows how 3+ Star scatters launch Free Spins, step up the win multiplier, and retrigger. Select any node to tune its option pills in the Inspector, or co-evolve Free Spins rules and Grid Effects weights in Optimize.",
    allowTargetInteraction: true,
    entry: { stage: "game", gameView: "Features" },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      if (ctx.resolveTarget('[data-tour="features-flow"]') !== null) return;
      ctx.resolveTarget('[data-tour="features-flow-tab"]')?.click();
    },
  },
  {
    id: "game-features-open-test",
    kind: "action",
    target: '[data-tour="features-test-tab"]',
    title: "Open the Feature Test view",
    body: "Click Test to switch into the immediate Free Spins sample replay and seeded round tester.",
    entry: { stage: "game", gameView: "Features" },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
    },
    captureBaseline: () => null,
    subscribe: (_ctx, onChange) =>
      subscribeTourEvent((event) => {
        if (event.type === "features:test-open") {
          onChange(event);
        }
      }),
    isSatisfied: (_ctx, _baseline, lastEvent) =>
      lastEvent?.type === "features:test-open",
    performSkip: (ctx) => {
      const testTab = ctx.resolveTarget('[data-tour="features-test-tab"]');
      if (testTab) {
        testTab.click();
        return;
      }
      emitTourEvent({ type: "features:test-open" });
    },
  },
  {
    id: "game-features-step-replay",
    kind: "action",
    target: '[data-tour="features-test-panel"]',
    title: "Step through a Free Spins round",
    body: "Click Step → (or Play / Run seeded round below) to watch the 5×3 grid, win multiplier, and remaining free spins advance spin by spin.",
    autoAdvance: false,
    entry: { stage: "game", gameView: "Features" },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
      if (ctx.resolveTarget('[data-tour="features-test-panel"]') !== null) {
        return;
      }
      ctx.resolveTarget('[data-tour="features-test-tab"]')?.click();
    },
    captureBaseline: () => null,
    subscribe: (_ctx, onChange) =>
      subscribeTourEvent((event) => {
        if (event.type === "features:test-step") {
          onChange(event);
        }
      }),
    isSatisfied: (_ctx, _baseline, lastEvent) =>
      lastEvent?.type === "features:test-step",
    performSkip: (ctx) => {
      const stepButton =
        ctx.resolveTarget('[data-tour="features-test-step"]') ??
        ctx.resolveTarget('[data-tour="features-test-run"]');
      if (stepButton) {
        stepButton.click();
        return;
      }
      emitTourEvent({ type: "features:test-step" });
    },
  },
];
