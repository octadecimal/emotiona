import type { LinesDraft, ReelStop } from "./lines-draft";
import { assertReelConstraints, maxReelLength } from "./reel-constraints";

export type StopEdit = "swap" | "move" | "copy";

type StopChange =
  | { kind: "replace"; symbolId: string }
  | { kind: "insert"; side: "above" | "below" }
  | { kind: "remove" };

export function changeStop(
  value: LinesDraft,
  position: ReelStop,
  change: StopChange,
): LinesDraft {
  const { reel, stop } = position;
  const strip = value.strips[reel];
  const symbol = strip?.[stop];
  if (!strip || symbol === undefined)
    throw new Error("Choose a stop on an existing reel.");
  if (change.kind !== "insert" && isLocked(value, position))
    throw new Error("Unlock the stop before changing it.");

  const next = [...strip];
  let lockedStops = value.lockedStops;
  if (change.kind === "replace") {
    if (symbol === change.symbolId) return value;
    if (
      !value.symbols.some(
        ({ id, enabled }) => enabled && id === change.symbolId,
      )
    )
      throw new Error("Choose an enabled symbol.");
    next[stop] = change.symbolId;
  } else {
    const inserting = change.kind === "insert";
    const index = inserting && change.side === "below" ? stop + 1 : stop;
    if (inserting) {
      if (strip.length >= maxReelLength)
        throw new Error(`A reel can hold at most ${maxReelLength} stops.`);
      next.splice(index, 0, symbol);
    } else {
      if (strip.length === 1)
        throw new Error("A reel needs at least one stop.");
      next.splice(index, 1);
    }
    lockedStops = lockedStops?.map((lock) =>
      lock.reel === reel && lock.stop >= index
        ? { reel, stop: lock.stop + (inserting ? 1 : -1) }
        : lock,
    );
  }
  const result = {
    ...value,
    strips: value.strips.map((item, index) => (index === reel ? next : item)),
    ...(lockedStops !== undefined && { lockedStops }),
  };
  assertReelConstraints(result);
  return result;
}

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
