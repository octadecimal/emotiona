// Redraws a reel to exact counts. Every symbol's count is worked out first, so
// a chat goal gets the stops it names, keeps what is locked and drops no symbol
// from the reel.

import type { LinesDraft, LinesSymbol } from "../model/lines-draft";
import {
  countStops,
  reelConstraints,
  resizeReels,
} from "../model/reel-constraints";
import { regenerateReel, reelWeightRows } from "../model/reel-weighting";
import { maxCellWeight } from "../round-contract/independent";

/** A refusal in words meant for the person. */
export class Refused extends Error {}

export const hasLockedWeight = (symbol: LinesSymbol) =>
  symbol.weight.policy === "Locked";

/** The counts this reply's goals have set, by reel and then symbol. */
export type HeldCounts = ReadonlyMap<number, ReadonlyMap<string, number>>;

interface Asked {
  readonly symbol: LinesSymbol;
  readonly stops: number;
}

function listed(items: readonly string[]) {
  const last = items.at(-1) ?? "";
  return items.length < 2
    ? last
    : `${items.slice(0, -1).join(", ")} and ${last}`;
}

/** What a reel holds now, and which of it may not move. */
function reelState(
  draft: LinesDraft,
  reel: number,
  held: HeldCounts,
  except?: string,
) {
  const strip = draft.strips[reel] ?? [];
  const enabled = draft.symbols.filter((symbol) => symbol.enabled);
  const current = new Map(enabled.map(({ id }) => [id, countStops(strip, id)]));
  const pinned = new Map<string, number>();
  for (const lock of draft.lockedStops ?? []) {
    const id = lock.reel === reel ? strip[lock.stop] : undefined;
    if (id !== undefined) pinned.set(id, (pinned.get(id) ?? 0) + 1);
  }
  const fixed = new Map<string, number>();
  const alsoAsked: string[] = [];
  for (const [id, count] of held.get(reel) ?? []) {
    const name = enabled.find((symbol) => symbol.id === id)?.name;
    if (id === except || name === undefined) continue;
    fixed.set(id, count);
    alsoAsked.push(name);
  }
  const countLocked: string[] = [];
  for (const { symbolId, count } of reelConstraints(draft, reel).counts) {
    if (symbolId === except || fixed.has(symbolId)) continue;
    fixed.set(symbolId, count);
    const name = enabled.find(({ id }) => id === symbolId)?.name;
    if (name !== undefined) countLocked.push(name);
  }
  const weightLocked: string[] = [];
  for (const symbol of enabled)
    if (
      symbol.id !== except &&
      hasLockedWeight(symbol) &&
      !fixed.has(symbol.id)
    ) {
      fixed.set(symbol.id, current.get(symbol.id) ?? 0);
      weightLocked.push(symbol.name);
    }
  // Every other symbol on the reel keeps a stop, and its locked stops.
  const free = enabled
    .map(({ id }) => id)
    .filter(
      (id) => id !== except && !fixed.has(id) && (current.get(id) ?? 0) > 0,
    );
  const minimum = (id: string) => Math.max(1, pinned.get(id) ?? 0);
  const locks = [
    ...(countLocked.length > 0
      ? [`the ${listed(countLocked)} count${countLocked.length > 1 ? "s" : ""}`]
      : []),
    ...(weightLocked.length > 0
      ? [
          `the ${listed(weightLocked)} weight${weightLocked.length > 1 ? "s" : ""}`,
        ]
      : []),
    ...(free.some((id) => pinned.has(id)) ? [`stops on reel ${reel + 1}`] : []),
  ];
  return {
    current,
    pinned,
    fixed,
    free,
    minimum,
    unlock:
      (alsoAsked.length > 0
        ? ` That includes the stops you also asked for of ${listed(alsoAsked)}.`
        : "") + (locks.length > 0 ? ` Unlock ${listed(locks)} first.` : ""),
    taken:
      [...fixed.values()].reduce((sum, count) => sum + count, 0) +
      free.reduce((sum, id) => sum + minimum(id), 0),
  };
}

/** How few and how many stops a symbol could have on a reel. */
export function stopRoom(
  draft: LinesDraft,
  reel: number,
  symbol: LinesSymbol,
  held: HeldCounts,
) {
  const { current, pinned, free, taken, unlock } = reelState(
    draft,
    reel,
    held,
    symbol.id,
  );
  const now = current.get(symbol.id) ?? 0;
  if (free.length === 0) return { min: now, max: now, unlock };
  return {
    min: pinned.get(symbol.id) ?? 0,
    max: (draft.strips[reel]?.length ?? 0) - taken,
    unlock,
  };
}

/** Every enabled symbol's count on the finished reel. */
function countsFor(
  draft: LinesDraft,
  reel: number,
  length: number,
  asked: Asked | undefined,
  held: HeldCounts,
) {
  const state = reelState(draft, reel, held, asked?.symbol.id);
  const { current, pinned, fixed, free, minimum, unlock } = state;
  if (asked && asked.stops < (pinned.get(asked.symbol.id) ?? 0))
    throw new Refused(
      `Unlock stops on reel ${reel + 1} first. ${asked.symbol.name} has ${pinned.get(asked.symbol.id)} locked there.`,
    );
  const rest = length - state.taken - (asked?.stops ?? 0);
  if (rest < 0)
    throw new Refused(
      `Reel ${reel + 1} can't hold those counts and keep at least one stop of every other symbol on it.${unlock}`,
    );
  if (rest > 0 && free.length === 0)
    throw new Refused(
      `Reel ${reel + 1} has no other symbol that can take the spare stops.${unlock}`,
    );
  const counts = new Map(
    draft.symbols
      .filter((symbol) => symbol.enabled)
      .map(({ id }) => [id, fixed.get(id) ?? 0]),
  );
  if (asked) counts.set(asked.symbol.id, asked.stops);
  for (const id of free) counts.set(id, minimum(id));
  // They share what is left as they shared the reel before.
  const share = rest + totalOf(free, minimum);
  const weight = totalOf(free, (id) => current.get(id) ?? 0);
  for (let spare = rest; spare > 0; spare--) {
    const behind = (id: string) =>
      (current.get(id) ?? 0) * share - (counts.get(id) ?? 0) * weight;
    const next = free.reduce((best, id) =>
      behind(id) > behind(best) ? id : best,
    );
    counts.set(next, (counts.get(next) ?? 0) + 1);
  }
  return counts;
}

function totalOf(ids: readonly string[], value: (id: string) => number) {
  return ids.reduce((sum, id) => sum + value(id), 0);
}

/** Draws the reel with each count locked, and checks that it has them. */
function draw(
  draft: LinesDraft,
  reel: number,
  counts: ReadonlyMap<string, number>,
): LinesDraft {
  const scale = Math.min(1, maxCellWeight / Math.max(1, ...counts.values()));
  const rows = reelWeightRows(draft, reel).map((row) => {
    const symbol = draft.symbols.find(({ id }) => id === row.symbolId);
    if (symbol && hasLockedWeight(symbol)) return row;
    const count = counts.get(row.symbolId) ?? 0;
    return { ...row, weight: count && Math.max(1, Math.round(count * scale)) };
  });
  const locked: LinesDraft = {
    ...draft,
    reelConstraints: [
      ...(draft.reelConstraints ?? []).filter((entry) => entry.reel !== reel),
      {
        ...reelConstraints(draft, reel),
        counts: [...counts].map(([symbolId, count]) => ({ symbolId, count })),
      },
    ],
  };
  const undrawable = new Refused(
    `Reel ${reel + 1} can't be drawn with those counts. Relax its position locks or its separation, stack and visible limits first.`,
  );
  let drawn: LinesDraft;
  try {
    drawn = regenerateReel(locked, reel, rows);
  } catch {
    throw undrawable;
  }
  const strip = drawn.strips[reel] ?? [];
  if ([...counts].some(([id, count]) => countStops(strip, id) !== count))
    throw undrawable;
  return drawn;
}

/**
 * A reel at this length, with the asked symbol on exactly so many stops, or the
 * first reason it can't be.
 */
export function redrawReel(
  draft: LinesDraft,
  reel: number,
  length: number,
  held: HeldCounts,
  asked?: Asked,
): LinesDraft {
  const strip = draft.strips[reel] ?? [];
  const resizing = length !== strip.length;
  if (
    !resizing &&
    (!asked || countStops(strip, asked.symbol.id) === asked.stops)
  )
    return draft;
  const earlier = asked && held.get(reel)?.get(asked.symbol.id);
  if (earlier !== undefined && earlier !== asked?.stops)
    throw new Refused(
      `Two of these goals set ${asked?.symbol.name} on reel ${reel + 1} differently. Ask for one of them.`,
    );
  if (
    asked &&
    reelConstraints(draft, reel).counts.some(
      ({ symbolId }) => symbolId === asked.symbol.id,
    )
  )
    throw new Refused(
      `Unlock the ${asked.symbol.name} count on reel ${reel + 1} first.`,
    );
  if (asked && asked.stops > length)
    throw new Refused(`Reel ${reel + 1} has only ${length} stops.`);
  const constraints = draft.reelConstraints ?? [];
  let sized = draft;
  if (resizing) {
    // The counts are set below, so only the length rules apply to resizing.
    sized = resizeReels(
      {
        ...draft,
        reelConstraints: constraints.map((entry) =>
          entry.reel === reel ? { ...entry, counts: [] } : entry,
        ),
      },
      new Map([[reel, length]]),
      draft.symbols.find((symbol) => symbol.enabled)?.id ?? "",
    );
    sized = { ...sized, reelConstraints: constraints };
  }
  const counts = countsFor(draft, reel, length, asked, held);
  return { ...draw(sized, reel, counts), reelConstraints: constraints };
}
