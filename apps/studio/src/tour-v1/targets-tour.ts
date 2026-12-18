import type { StudioDraft, StudioSelection } from "../studio-preview/draft";
import type { LinesDraft } from "../studio-preview/lines-draft";
import {
  selectedTarget,
  targetSelection,
  targetView,
} from "../targets/live-mix-display";
import type { TourStepContext, TourStepDef } from "./signals";

interface SelectionBaseline {
  readonly ref: StudioSelection | null;
}

interface RevisionBaseline {
  readonly id: number;
}

function asLinesDraft(ctx: TourStepContext): StudioDraft<LinesDraft> {
  return ctx.draft as unknown as StudioDraft<LinesDraft>;
}

function isSelectionBaseline(value: unknown): value is SelectionBaseline {
  return typeof value === "object" && value !== null && "ref" in value;
}

function isRevisionBaseline(value: unknown): value is RevisionBaseline {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "number"
  );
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

export const targetsSteps: readonly TourStepDef[] = [
  {
    id: "targets-intro",
    kind: "explain",
    target: '[data-tour="targets-mix"]',
    title: "Plan your payout mix and RTP",
    body: "The KPI strip summarizes planned RTP (96%), hit share (35%), and minimum unique seeds. Below it, the Round probability bar shows how often players land each band while the RTP contribution bar shows where the return comes from.",
    entry: { stage: "targets" },
    before: async (ctx, signal) => {
      targetView(asLinesDraft(ctx)).set("mix");
      await ctx.closeSheet?.(signal);
    },
  },
  {
    id: "targets-select-row",
    kind: "action",
    target: '[data-tour="targets-table"]',
    title: "Select a winning payout range",
    body: "Click any winning payout range row (for example 1× to <2× or 2× to <5×) to inspect its chance, RTP share, and lock controls.",
    entry: { stage: "targets" },
    before: async (ctx, signal) => {
      targetView(asLinesDraft(ctx)).set("mix");
      await ctx.closeSheet?.(signal);
    },
    captureBaseline: (ctx): SelectionBaseline => ({
      ref: ctx.draft.selection.get(),
    }),
    subscribe: (ctx, onChange) => ctx.draft.selection.subscribe(onChange),
    isSatisfied: (ctx, baseline) => {
      const next = ctx.draft.selection.get();
      const target = selectedTarget(next);
      if (!target || target.range < 0) return false;
      if (!isSelectionBaseline(baseline)) return true;
      return next !== baseline.ref;
    },
    performSkip: (ctx) => {
      const row =
        ctx.resolveTarget('[data-tour="targets-row-1"]') ??
        ctx.resolveTarget('[data-tour="targets-row-0"]');
      if (row) {
        row.click();
        return;
      }
      ctx.inspect(targetSelection({ range: 1 }));
    },
  },
  {
    id: "targets-edit-share",
    kind: "action",
    target: '[data-tour="targets-inspector-controls"]',
    title: "Adjust share or lock a range",
    body: "Nudge the chance slider or click Lock range chance in the Inspector. Studio auto-balances unlocked ranges immediately to preserve your exact 96% RTP and 35% hit rate.",
    autoAdvance: false,
    entry: { stage: "targets" },
    before: async (ctx, signal) => {
      targetView(asLinesDraft(ctx)).set("mix");
      const current = selectedTarget(ctx.draft.selection.get());
      if (!current || current.range < 0) {
        const row =
          ctx.resolveTarget('[data-tour="targets-row-1"]') ??
          ctx.resolveTarget('[data-tour="targets-row-0"]');
        if (row) {
          row.click();
        } else {
          ctx.inspect(targetSelection({ range: 1 }));
        }
      } else if (
        !ctx.resolveTarget('[data-tour="targets-inspector-controls"]')
      ) {
        const row =
          ctx.resolveTarget(`[data-tour="targets-row-${current.range}"]`) ??
          ctx.resolveTarget('[data-tour="targets-row-1"]');
        row?.click();
      }
      await waitForSelector(
        ctx,
        '[data-tour="targets-inspector-controls"]',
        signal,
      );
    },
    captureBaseline: (ctx): RevisionBaseline => ({
      id: ctx.draft.revision.get().id,
    }),
    subscribe: (ctx, onChange) => ctx.draft.revision.subscribe(onChange),
    isSatisfied: (ctx, baseline) => {
      if (ctx.draft.pending.get()) return false;
      const currentId = ctx.draft.revision.get().id;
      if (!isRevisionBaseline(baseline)) return true;
      return currentId !== baseline.id;
    },
    performSkip: (ctx) => {
      const lockButton = ctx.resolveTarget('[data-tour="targets-lock-button"]');
      if (lockButton) {
        lockButton.click();
        return;
      }
      const range = selectedTarget(ctx.draft.selection.get())?.range ?? 1;
      const linesDraft = asLinesDraft(ctx);
      linesDraft.edit("Toggle tour range lock", (value) => ({
        ...value,
        targets: {
          ...value.targets,
          ranges: value.targets.ranges.map((item, index) =>
            index === range
              ? {
                  ...item,
                  share: {
                    ...item.share,
                    kind: item.share.kind === "locked" ? "flexible" : "locked",
                  },
                }
              : item,
          ),
        },
      }));
    },
  },
  {
    id: "targets-feature-tab",
    kind: "action",
    target: '[data-tour="targets-feature-tab"]',
    title: "Switch to Feature contributions",
    body: "Click Feature contributions to see how Free Spins and the base game share your overall RTP target.",
    entry: { stage: "targets" },
    before: async (ctx, signal) => {
      targetView(asLinesDraft(ctx)).set("mix");
      await ctx.closeSheet?.(signal);
    },
    captureBaseline: (ctx) => targetView(asLinesDraft(ctx)).get(),
    subscribe: (ctx, onChange) =>
      targetView(asLinesDraft(ctx)).subscribe(onChange),
    isSatisfied: (ctx, baseline) =>
      targetView(asLinesDraft(ctx)).get() === "features" &&
      baseline !== "features",
    performSkip: (ctx) => {
      const tab = ctx.resolveTarget('[data-tour="targets-feature-tab"]');
      if (tab) {
        tab.click();
        return;
      }
      targetView(asLinesDraft(ctx)).set("features");
    },
  },
  {
    id: "targets-features-explain",
    kind: "explain",
    target: '[data-tour="targets-features-card"]',
    title: "Feature split, feasibility, and max return",
    body: "Feature contributions let you pin Free Spins RTP while the base game absorbs changes. Back on Payout mix, Maximum return policies (Hard stop, Capped continuation, Natural limit, or Pool exclusion) and Feasibility checks work end-to-end across Optimize and Generate.",
    entry: { stage: "targets" },
    before: async (ctx, signal) => {
      targetView(asLinesDraft(ctx)).set("features");
      await ctx.closeSheet?.(signal);
    },
  },
];
