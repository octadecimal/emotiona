import type { LinesDraft, ReelStop } from "./lines-draft";
import { assertReelConstraints } from "./reel-constraints";

export type StopEdit = "swap" | "move" | "copy";

export function stopId({ reel, stop }: ReelStop) {
  return `${reel}:${stop}`;
}

export function isLocked(value: LinesDraft, position: ReelStop) {
  return (
    value.lockedStops?.some((lock) => stopId(lock) === stopId(position)) ??
    false
  );
}

export function toggleStopLock(
  value: LinesDraft,
  position: ReelStop,
): LinesDraft {
  const locked = value.lockedStops ?? [];
  return {
    ...value,
    lockedStops: isLocked(value, position)
      ? locked.filter((lock) => stopId(lock) !== stopId(position))
      : [...locked, position],
  };
}

export function editStops(
  value: LinesDraft,
  action: StopEdit,
  from: ReelStop,
  to: ReelStop,
): LinesDraft {
  const source = value.strips[from.reel]?.[from.stop];
  const destination = value.strips[to.reel]?.[to.stop];
  if (source === undefined || destination === undefined)
    throw new Error("Choose a stop on an existing reel.");
  if (stopId(from) === stopId(to)) return value;
  if (action !== "copy" && from.reel !== to.reel)
    throw new Error(`Choose a second stop on reel ${from.reel + 1}.`);

  if (action === "move") {
    const start = Math.min(from.stop, to.stop);
    const end = Math.max(from.stop, to.stop);
    if (
      value.lockedStops?.some(
        ({ reel, stop }) => reel === from.reel && stop >= start && stop <= end,
      )
    )
      throw new Error("Unlock the stops in this move first.");
  } else if (
    isLocked(value, to) ||
    (action === "swap" && isLocked(value, from))
  ) {
    throw new Error("Unlock the stops being changed first.");
  }

  const strip = value.strips[to.reel];
  if (!strip) return value;
  const next = [...strip];
  switch (action) {
    case "move":
      next.splice(from.stop, 1);
      next.splice(to.stop, 0, source);
      break;
    case "swap":
      next[from.stop] = destination;
      next[to.stop] = source;
      break;
    case "copy":
      next[to.stop] = source;
      break;
  }
  if (next.every((id, index) => id === strip[index])) return value;
  const result = {
    ...value,
    strips: value.strips.map((item, index) =>
      index === to.reel ? next : item,
    ),
  };
  assertReelConstraints(result);
  return result;
}
