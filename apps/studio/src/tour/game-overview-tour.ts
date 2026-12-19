import type { StudioSelection } from "../model/draft";
import {
  emitTourEvent,
  subscribeTourEvent,
  type TourStepDef,
} from "../stage-kit/signals";

interface SelectionBaseline {
  readonly ref: StudioSelection | null;
}

function isSelectionBaseline(value: unknown): value is SelectionBaseline {
  return typeof value === "object" && value !== null && "ref" in value;
}

export const gameOverviewSteps: readonly TourStepDef[] = [
  {
    id: "game-overview-intro",
    kind: "explain",
    target: '[data-tour="overview-grid"]',
    title: "Meet the live 5×3 Game overview",
    body: "This grid previews Orchard Free Spins: six symbols across five paylines, plus Star scatters that trigger Free Spins. Every stage in this tour runs on a temporary sandbox copy so your own drafts stay untouched.",
    entry: { stage: "game", gameView: "Overview" },
  },
  {
    id: "game-overview-select-symbol",
    kind: "action",
    target: '[data-tour="overview-grid"]',
    title: "Inspect a symbol from the grid",
    body: "Click any symbol tile on the 5×3 grid to open its details in the right-rail Inspector (or the Panels sheet on narrow screens).",
    autoAdvance: false,
    entry: { stage: "game", gameView: "Overview" },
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
      const button = ctx.resolveTarget('[data-tour="overview-grid"] button');
      if (button) {
        button.click();
        return;
      }
      ctx.inspect({ kind: "symbol", id: "star" });
    },
  },
  {
    id: "game-overview-shuffle",
    kind: "action",
    target: '[data-tour="overview-shuffle"]',
    title: "Shuffle the preview draw",
    body: "Click Shuffle grid to step through another deterministic stop draw from the current reel strips without modifying your draft.",
    autoAdvance: false,
    entry: { stage: "game", gameView: "Overview" },
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
    },
    captureBaseline: () => null,
    subscribe: (_ctx, onChange) =>
      subscribeTourEvent((event) => {
        if (event.type === "overview:shuffle") {
          onChange(event);
        }
      }),
    isSatisfied: (_ctx, _baseline, lastEvent) =>
      lastEvent?.type === "overview:shuffle",
    performSkip: (ctx) => {
      const button = ctx.resolveTarget('[data-tour="overview-shuffle"]');
      if (button) {
        button.click();
        return;
      }
      emitTourEvent({ type: "overview:shuffle" });
    },
  },
];
