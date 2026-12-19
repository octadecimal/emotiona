import { signal } from "./draft";
import type { StudioDraft, StudioSelection } from "./draft";
import { stopId } from "./reel-edits";
import type { StopEdit } from "./reel-edits";
import type { LinesDraft, ReelStop } from "./lines-draft";
import { effectiveModeId, resolveModeDraft } from "./mode-overrides";

function activeReelDraft(draft: StudioDraft<LinesDraft>): LinesDraft {
  const { value } = draft.revision.get();
  return resolveModeDraft(value, effectiveModeId(value, draft.mode.get()))
    .draft;
}

export function wrap(stop: number, length: number) {
  return ((stop % length) + length) % length;
}

export function stopSelection(position: ReelStop): StudioSelection {
  return { kind: "reel-stop", id: stopId(position) };
}

export function selectedStop(
  value: LinesDraft,
  selection: StudioSelection | null,
) {
  if (
    value.source === "independent" ||
    selection?.kind !== "reel-stop" ||
    !/^\d+:\d+$/u.test(selection.id)
  )
    return;
  const [reel, stop] = selection.id.split(":").map(Number);
  if (
    reel !== undefined &&
    stop !== undefined &&
    value.strips[reel]?.[stop] !== undefined
  )
    return { reel, stop };
}

interface StopTool {
  readonly action: StopEdit;
  readonly from: ReelStop;
  readonly revision: number;
}

type Draft = StudioDraft<LinesDraft>;

function createReelViewing(draft: Draft) {
  // Stop positions are session view state. Only the edit actions touch history.
  const initial = activeReelDraft(draft);
  const centers = signal<readonly number[]>(
    initial.strips.map((strip) => wrap(1, strip.length)),
  );
  const activeReel = signal(0);
  const linked = signal(true);
  const tool = signal<StopTool | null>(null);
  let lengths = initial.strips.map((strip) => strip.length);

  function syncToActiveMode() {
    tool.set(null);
    const active = activeReelDraft(draft);
    const nextLengths = active.strips.map((strip) => strip.length);
    if (
      nextLengths.length !== lengths.length ||
      nextLengths.some((length, index) => length !== lengths[index])
    ) {
      centers.set(
        nextLengths.map((length, index) =>
          wrap(centers.get()[index] ?? 1, length),
        ),
      );
      lengths = nextLengths;
    }
    if (activeReel.get() >= active.strips.length) {
      activeReel.set(Math.max(0, active.strips.length - 1));
    }
    const selection = draft.selection.get();
    if (selection?.kind === "reel-stop" && !selectedStop(active, selection)) {
      draft.select(null);
    }
  }

  draft.revision.subscribe(syncToActiveMode);
  draft.mode.subscribe(syncToActiveMode);

  return {
    centers,
    activeReel,
    linked,
    tool,
    shift(reel: number, delta: number) {
      if (!delta) return;
      const { strips } = activeReelDraft(draft);
      const current = centers.get();
      centers.set(
        strips.map((strip, index) =>
          wrap(
            (current[index] ?? 1) +
              (linked.get() || index === reel ? delta : 0),
            strip.length,
          ),
        ),
      );
    },
  };
}

const views = new WeakMap<Draft, ReturnType<typeof createReelViewing>>();

export function reelViewing(draft: Draft) {
  const existing = views.get(draft);
  if (existing) return existing;
  const view = createReelViewing(draft);
  views.set(draft, view);
  return view;
}

export function findOnReel(draft: Draft, symbol: string) {
  const value = activeReelDraft(draft);
  if (value.source === "independent") return;
  const view = reelViewing(draft);
  const { strips } = value;
  const active = view.activeReel.get();
  const selected = selectedStop(value, draft.selection.get());
  const current =
    selected && strips[selected.reel]?.[selected.stop] === symbol
      ? selected
      : undefined;
  const start = current?.reel ?? active;

  // Visit the rest of the selected strip, then the bank, then its prefix.
  const origin = current
    ? current.stop + 1
    : wrap(view.centers.get()[start] ?? 1, strips[start]?.length ?? 1);
  for (let index = 0; index <= strips.length; index += 1) {
    const reel = wrap(start + index, strips.length);
    const strip = strips[reel];
    if (!strip) continue;
    let stop = strip.indexOf(symbol, index === 0 ? origin : 0);
    // Returning from another editor prefers the active reel, even across its seam.
    if (!current && index === 0 && stop < 0) stop = strip.indexOf(symbol);
    if (stop < 0 || (index === strips.length && stop >= origin)) continue;
    const center = view.centers.get()[reel] ?? 1;
    view.activeReel.set(reel);
    view.shift(reel, wrap(stop - center, strip.length));
    return stopSelection({ reel, stop });
  }
}
