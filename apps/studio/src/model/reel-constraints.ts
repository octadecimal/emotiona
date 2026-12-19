import { linesLimits } from "../round-contract/resolution-json";
import type { LinesDraft } from "./lines-draft";

export const maxReelLength = linesLimits.stops;

interface CountLock {
  readonly symbolId: string;
  readonly count: number;
}

export interface ReelConstraints {
  readonly reel: number;
  readonly min?: number;
  readonly max?: number;
  readonly fixed?: number;
  readonly counts: readonly CountLock[];
}

type ReelData = Pick<LinesDraft, "reelConstraints" | "strips" | "symbols">;

export function reelConstraints(
  value: LinesDraft,
  reel: number,
): ReelConstraints {
  return (
    value.reelConstraints?.find((rule) => rule.reel === reel) ?? {
      reel,
      counts: [],
    }
  );
}

export function countStops(strip: readonly string[], symbolId: string) {
  return strip.filter((id) => id === symbolId).length;
}

function assertLength(
  length: number,
  { reel, min = 1, max = maxReelLength, fixed }: ReelConstraints,
) {
  if (!(
    validInteger(min, 1, maxReelLength) && validInteger(max, min, maxReelLength)
  ))
    throw new Error(
      `Reel ${reel + 1} needs valid minimum and maximum lengths in order.`,
    );
  if (fixed !== undefined && fixed !== length)
    throw new Error(
      `Reel ${reel + 1} is fixed at ${fixed} stops. Unlock its length first.`,
    );
  if (!validInteger(length, min, max))
    throw new Error(
      `Reel ${reel + 1} needs a whole number of stops from ${min} to ${max}.`,
    );
}

function lockedCountError(
  value: ReelData,
  reel: number,
  { symbolId, count }: CountLock,
) {
  const name =
    value.symbols.find((symbol) => symbol.id === symbolId)?.name ?? symbolId;
  return new Error(
    `Unlock the ${name} count on reel ${reel + 1} first (${count} locked).`,
  );
}

export function assertReelConstraints(value: ReelData) {
  for (const rules of value.reelConstraints ?? []) {
    const { reel, counts } = rules;
    const strip = value.strips[reel];
    if (!strip)
      throw new Error("Choose an existing reel for these constraints.");
    assertLength(strip.length, rules);
    for (const lock of counts) {
      const { symbolId, count } = lock;
      if (
        !value.symbols.some(
          (symbol) => symbol.id === symbolId && symbol.enabled,
        ) ||
        countStops(strip, symbolId) !== count
      )
        throw lockedCountError(value, reel, lock);
    }
  }
}

export function assertSymbolRemapCounts(
  value: ReelData,
  from: string,
  to: string,
) {
  for (const { reel, counts } of value.reelConstraints ?? []) {
    const lock = counts.find(
      ({ symbolId }) =>
        symbolId === from ||
        (symbolId === to && value.strips[reel]?.includes(from)),
    );
    if (lock) throw lockedCountError(value, reel, lock);
  }
}

function validInteger(
  input: unknown,
  min: number,
  max: number,
): input is number {
  return (
    typeof input === "number" &&
    Number.isInteger(input) &&
    input >= min &&
    input <= max
  );
}

function record(input: unknown): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    throw new Error("Expected a reel constraint object.");
  return input as Record<string, unknown>;
}

export function decodeReelConstraints(
  input: unknown,
  value: Pick<ReelData, "strips" | "symbols">,
): readonly ReelConstraints[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > value.strips.length)
    throw new Error("Enter at most one set of constraints per reel.");
  const rules = Array.from(input, (entry): ReelConstraints => {
    const { reel, min, max, fixed, counts } = record(entry);
    if (!validInteger(reel, 0, value.strips.length - 1))
      throw new Error("Choose an existing reel for these constraints.");
    for (const bound of [min, max, fixed]) {
      if (bound !== undefined && !validInteger(bound, 1, maxReelLength))
        throw new Error(
          `Reel ${reel + 1} length constraints must be whole numbers from 1 to ${maxReelLength}.`,
        );
    }
    if (!Array.isArray(counts) || counts.length > value.symbols.length)
      throw new Error(
        `Reel ${reel + 1} needs at most one count lock per symbol.`,
      );
    const locks = Array.from(counts, (entry): CountLock => {
      const { symbolId, count } = record(entry);
      if (
        typeof symbolId !== "string" ||
        !validInteger(count, 0, maxReelLength)
      )
        throw new Error(`Reel ${reel + 1} has an invalid symbol count lock.`);
      return { symbolId, count };
    });
    if (new Set(locks.map(({ symbolId }) => symbolId)).size !== locks.length)
      throw new Error(`Reel ${reel + 1} count locks must use unique symbols.`);
    return {
      reel,
      counts: locks,
      ...(typeof min === "number" && { min }),
      ...(typeof max === "number" && { max }),
      ...(typeof fixed === "number" && { fixed }),
    };
  });
  if (new Set(rules.map(({ reel }) => reel)).size !== rules.length)
    throw new Error("Reel constraints must use unique reels.");
  assertReelConstraints({ ...value, reelConstraints: rules });
  return rules;
}

export function setReelConstraints(
  value: LinesDraft,
  rules: ReelConstraints,
): LinesDraft {
  const current = reelConstraints(value, rules.reel);
  if (
    current.min === rules.min &&
    current.max === rules.max &&
    current.fixed === rules.fixed &&
    (current.counts === rules.counts ||
      (!current.counts.length && !rules.counts.length))
  )
    return value;
  const remaining =
    value.reelConstraints?.filter(({ reel }) => reel !== rules.reel) ?? [];
  const { min, max, fixed, counts } = rules;
  const next = {
    ...value,
    reelConstraints:
      min !== undefined ||
      max !== undefined ||
      fixed !== undefined ||
      counts.length
        ? [...remaining, rules]
        : remaining,
  };
  assertReelConstraints(next);
  return next;
}

export function resizeReels(
  value: LinesDraft,
  lengths: ReadonlyMap<number, number>,
  fill: string,
): LinesDraft {
  let changed = false;
  const strips = Array.from(value.strips);
  for (const [reel, length] of lengths) {
    const strip = value.strips[reel];
    if (!strip) throw new Error("Choose an existing reel to resize.");
    if (length === strip.length) continue;
    assertLength(length, reelConstraints(value, reel));
    const lock = value.lockedStops?.find(
      (position) => position.reel === reel && position.stop >= length,
    );
    if (lock)
      throw new Error(
        `Unlock reel ${reel + 1}, stop ${lock.stop + 1} before trimming it.`,
      );
    if (length < strip.length) {
      strips[reel] = strip.slice(0, length);
    } else {
      if (!value.symbols.some(({ id, enabled }) => enabled && id === fill))
        throw new Error("Choose an enabled symbol for new stops.");
      strips[reel] = [
        ...strip,
        ...Array.from({ length: length - strip.length }, () => fill),
      ];
    }
    changed = true;
  }
  if (!changed) return value;
  const next = { ...value, strips };
  assertReelConstraints(next);
  return next;
}
