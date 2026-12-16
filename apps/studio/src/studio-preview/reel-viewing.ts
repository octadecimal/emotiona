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
    draft.revision.get().value.strips.map((strip) => wrap(1, strip.length)),
  );
  const activeReel = signal(0);
  const linked = signal(true);
  const tool = signal<StopTool | null>(null);
  let lengths = draft.revision.get().value.strips.map((strip) => strip.length);

  draft.revision.subscribe(() => {
    tool.set(null);
    const nextLengths = draft.revision
      .get()
      .value.strips.map((strip) => strip.length);
    if (nextLengths.some((length, index) => length !== lengths[index])) {
      centers.set(
        nextLengths.map((length, index) =>
          wrap(centers.get()[index] ?? 1, length),
        ),
      );
      lengths = nextLengths;
    }
  });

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
  const value = draft.revision.get().value;
  const { strips } = value;
  const active = view.activeReel.get();
  const selected = selectedStop(value, draft.selection.get());
  const current =
    selected && strips[selected.reel]?.[selected.stop] === symbol
      ? selected
      : undefined;
  const start = current?.reel ?? active;

  function seek(reel: number, skip?: number) {
    const strip = strips[reel];
    if (!strip) return;
    const center = wrap(view.centers.get()[reel] ?? 1, strip.length);
    const origin = skip ?? center;
    for (
      let step = skip === undefined ? 0 : 1;
      step < strip.length;
      step += 1
    ) {
      const stop = wrap(origin + step, strip.length);
      if (strip[stop] !== symbol) continue;
      view.activeReel.set(reel);
      view.shift(reel, wrap(stop - center, strip.length));
      return stopSelection({ reel, stop });
    }
  }

  for (let index = 0; index < strips.length; index += 1) {
    const reel = wrap(start + index, strips.length);
    const match = seek(reel, index === 0 ? current?.stop : undefined);
    if (match) return match;
  }
  if (current) return stopSelection(current);
}
