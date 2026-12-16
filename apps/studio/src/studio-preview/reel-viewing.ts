import { signal } from "./draft";
import type { StudioDraft, StudioSelection } from "./draft";
import { stopId } from "./reel-edits";
import type { StopEdit } from "./reel-edits";
import type { LinesDraft, ReelStop } from "./lines-draft";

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
  if (selection?.kind !== "reel-stop" || !/^\d+:\d+$/u.test(selection.id))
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
  const centers = signal<readonly number[]>(
    draft.revision.get().value.strips.map(() => 1),
  );
  const activeReel = signal(0);
  const linked = signal(true);
  const tool = signal<StopTool | null>(null);

  return {
    centers,
    activeReel,
    linked,
    tool,
    shift(reel: number, delta: number) {
      if (!delta) return;
      const { strips } = draft.revision.get().value;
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
  const view = reelViewing(draft);
  const { strips } = draft.revision.get().value;
  const active = view.activeReel.get();
  const reel = !strips[active]?.includes(symbol)
    ? strips.findIndex((strip) => strip.includes(symbol))
    : active;
  const strip = strips[reel];
  if (!strip?.includes(symbol)) return;

  const center = wrap(view.centers.get()[reel] ?? 1, strip.length);
  for (let delta = 1; delta <= strip.length; delta += 1) {
    const stop = wrap(center + delta, strip.length);
    if (strip[stop] === symbol) {
      view.activeReel.set(reel);
      view.shift(reel, delta === strip.length ? 0 : delta);
      return stopSelection({ reel, stop });
    }
  }
}
