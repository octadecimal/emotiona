import { maxCellWeight } from "../round-contract/independent";
import { reelHeightFor } from "./grid-dimensions";
import type { LinesDraft } from "./lines-draft";
import { maxReelLength, reelConstraints } from "./reel-constraints";

export interface ReelWeight {
  readonly symbolId: string;
  readonly weight: number;
  readonly minSeparation: number;
  readonly maxStack: number;
  readonly maxVisible: number;
}

export interface ReelWeighting {
  readonly reel: number;
  readonly rows: readonly ReelWeight[];
}

const maxSearchWork = 2_000_000;

function unrestrictedArrangementFor(reelHeight = 3) {
  return {
    minSeparation: 0,
    maxStack: maxReelLength,
    maxVisible: reelHeight,
  };
}

export function hasArrangementLimits(row: ReelWeight, reelHeight = 3) {
  return (
    row.minSeparation > 0 ||
    row.maxStack < maxReelLength ||
    row.maxVisible < reelHeight
  );
}

export function clearArrangementLimits(
  value: LinesDraft,
  reel: number,
): LinesDraft {
  if (!value.reelWeights) return value;
  const unrestricted = unrestrictedArrangementFor(reelHeightFor(value, reel));
  return {
    ...value,
    reelWeights: value.reelWeights.map((entry) =>
      entry.reel === reel
        ? {
            ...entry,
            rows: entry.rows.map((row) => ({
              ...row,
              ...unrestricted,
            })),
          }
        : entry,
    ),
  };
}

export function reelWeightRows(value: LinesDraft, reel: number): ReelWeight[] {
  const saved = value.reelWeights?.find((entry) => entry.reel === reel)?.rows;
  const unrestricted = unrestrictedArrangementFor(reelHeightFor(value, reel));
  return value.symbols
    .filter(({ enabled }) => enabled)
    .map(
      (symbol) =>
        saved?.find(({ symbolId }) => symbolId === symbol.id) ?? {
          symbolId: symbol.id,
          weight: symbol.weight.value,
          ...unrestricted,
        },
    );
}

function integer(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

function object(input: unknown): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    throw new Error("Expected reel frequency settings.");
  return input as Record<string, unknown>;
}

function readRows(
  input: unknown,
  value: Pick<LinesDraft, "symbols">,
  reelHeight: number,
) {
  if (!Array.isArray(input) || input.length > value.symbols.length)
    throw new Error("Choose at most one frequency setting per symbol.");
  const seen = new Set<string>();
  return Array.from(input, (item): ReelWeight => {
    const { symbolId, weight, minSeparation, maxStack, maxVisible } =
      object(item);
    if (
      typeof symbolId !== "string" ||
      seen.has(symbolId) ||
      !value.symbols.some(({ id, enabled }) => id === symbolId && enabled) ||
      !integer(weight, 0, maxCellWeight) ||
      !integer(minSeparation, 0, maxReelLength - 1) ||
      !integer(maxStack, 1, maxReelLength) ||
      !integer(maxVisible, 0, reelHeight)
    )
      throw new Error(
        "Enter valid weights, separation, stack and visible limits.",
      );
    seen.add(symbolId);
    return { symbolId, weight, minSeparation, maxStack, maxVisible };
  });
}

export function decodeReelWeights(
  input: unknown,
  value: Pick<LinesDraft, "symbols" | "strips"> &
    Partial<Pick<LinesDraft, "dimensions" | "winRules">>,
  reelHeights?: readonly number[],
) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > value.strips.length)
    throw new Error("Choose at most one set of frequencies per reel.");
  const seen = new Set<number>();
  const rules = Array.from(input, (item): ReelWeighting => {
    const { reel, rows } = object(item);
    if (!integer(reel, 0, value.strips.length - 1) || seen.has(reel))
      throw new Error(
        "Choose a unique existing reel for each set of frequencies.",
      );
    seen.add(reel);
    const reelHeight = reelHeights?.[reel] ?? reelHeightFor(value, reel);
    return { reel, rows: readRows(rows, value, reelHeight) };
  });
  for (const { reel, rows } of rules) {
    const strip = value.strips[reel] ?? [];
    const reelHeight = reelHeights?.[reel] ?? reelHeightFor(value, reel);
    const bySymbol = new Map(rows.map((row) => [row.symbolId, row]));
    if (
      strip.some((id, stop) => {
        const rule = bySymbol.get(id);
        return rule && !fitsAt(strip, stop, rule, reelHeight);
      })
    )
      throw new Error(
        `Reel ${reel + 1} violates an applied cyclic separation, stack or visible limit.`,
      );
  }
  return rules;
}

export function stripSatisfiesReelWeight(
  strip: readonly string[],
  rule: ReelWeight,
  reelHeight = 3,
): boolean {
  return strip.every(
    (id, stop) => id !== rule.symbolId || fitsAt(strip, stop, rule, reelHeight),
  );
}

function fitsAt(
  strip: readonly (string | undefined)[],
  stop: number,
  { symbolId, minSeparation, maxStack, maxVisible }: ReelWeight,
  reelHeight = 3,
  spend?: () => void,
) {
  const size = strip.length;
  const matches = (index: number) => {
    spend?.();
    return strip[((index % size) + size) % size] === symbolId;
  };
  for (let distance = 1; distance <= minSeparation; distance++) {
    if (
      distance >= size ||
      matches(stop - distance) ||
      matches(stop + distance)
    )
      return false;
  }
  if (maxStack < size) {
    let stack = 1;
    for (const direction of [-1, 1]) {
      let distance = 1;
      while (matches(stop + direction * distance)) {
        if (++stack > maxStack) return false;
        distance++;
      }
    }
  }
  if (maxVisible < reelHeight) {
    for (let first = stop - (reelHeight - 1); first <= stop; first++) {
      // A short strip can repeat a stop within the same visible window.
      let visible = 0;
      for (let offset = 0; offset < reelHeight; offset++) {
        if (matches(first + offset)) visible++;
      }
      if (visible > maxVisible) return false;
    }
  }
  return true;
}

function allocate(
  length: number,
  rows: readonly ReelWeight[],
  locked: ReadonlyMap<string, number>,
  pinned: ReadonlyMap<string, number>,
  reelHeight: number,
) {
  const totalWeight = rows.reduce((sum, row) => sum + row.weight, 0);
  if (!totalWeight)
    throw new Error("Enter at least one positive relative weight.");
  const shares = rows.map((rule) => {
    const { symbolId, weight, minSeparation, maxStack, maxVisible } = rule;
    const minimum = pinned.get(symbolId) ?? 0;
    const exact = locked.get(symbolId);
    const maximum = Math.min(
      Math.floor((length * maxVisible) / reelHeight),
      Math.floor(length / (minSeparation + 1)),
      maxStack < length
        ? Math.floor((length * maxStack) / (maxStack + 1))
        : length,
    );
    if (
      minimum > maximum ||
      (exact !== undefined && (exact < minimum || exact > maximum))
    )
      throw new Error(
        `Infeasible count for ${symbolId}: its locks exceed its cyclic limits.`,
      );
    return {
      rule,
      count: exact ?? minimum,
      maximum: exact ?? (weight === 0 ? minimum : maximum),
    };
  });
  let remaining = length - shares.reduce((sum, share) => sum + share.count, 0);
  while (remaining > 0) {
    let next: (typeof shares)[number] | undefined;
    let largest = -Infinity;
    for (const share of shares) {
      const deficit = share.rule.weight * length - share.count * totalWeight;
      if (share.count < share.maximum && deficit > largest) {
        next = share;
        largest = deficit;
      }
    }
    if (!next)
      throw new Error(
        "Infeasible counts: locks, cyclic limits and positive weights cannot fill the reel.",
      );
    next.count++;
    remaining--;
  }
  return shares;
}

export function regenerateReel(
  value: LinesDraft,
  reel: number,
  input: readonly ReelWeight[],
): LinesDraft {
  const previous = value.strips[reel];
  if (!previous) throw new Error("Choose an existing reel.");
  const reelHeight = reelHeightFor(value, reel);
  const rows = readRows(input, value, reelHeight).sort((left, right) =>
    left.symbolId < right.symbolId ? -1 : 1,
  );
  if (rows.length !== value.symbols.filter(({ enabled }) => enabled).length)
    throw new Error("Enter frequencies for every enabled symbol.");
  const locks = new Set(
    value.lockedStops
      ?.filter((lock) => lock.reel === reel)
      .map(({ stop }) => stop),
  );
  const pinned = new Map<string, number>();
  const strip = previous.map((id, stop) => {
    if (!locks.has(stop)) return undefined;
    pinned.set(id, (pinned.get(id) ?? 0) + 1);
    return id;
  });
  const countLocks = new Map(
    reelConstraints(value, reel).counts.map(({ symbolId, count }) => [
      symbolId,
      count,
    ]),
  );
  const shares = allocate(strip.length, rows, countLocks, pinned, reelHeight);
  const available = shares.map(({ rule, count }) => ({
    // A stack cannot exceed the total number of stops allocated to the symbol.
    rule: count <= rule.maxStack ? { ...rule, maxStack: maxReelLength } : rule,
    count: count - (pinned.get(rule.symbolId) ?? 0),
  }));
  const impossible = `Reel ${reel + 1} has no cyclic arrangement for these counts, position locks and limits.`;
  for (const [stop, id] of strip.entries()) {
    const candidate = available.find(({ rule }) => rule.symbolId === id);
    if (candidate && !fitsAt(strip, stop, candidate.rule, reelHeight))
      throw new Error(impossible);
  }
  // Keep existing symbols where they fit. Search only unlocked positions
  // and undo a tentative placement before trying another symbol.
  const slots = previous.flatMap((id, stop) => {
    if (locks.has(stop)) return [];
    const candidates = [...available].sort(
      (left, right) =>
        Number(right.rule.symbolId === id) -
          Number(left.rule.symbolId === id) || right.count - left.count,
    );
    return [
      {
        stop,
        candidates,
        next: 0,
        placed: undefined as (typeof available)[number] | undefined,
      },
    ];
  });
  let work = 0;
  // Charge both candidate bookkeeping and each stop examined by fitsAt.
  function spend(cost = 1) {
    work += cost;
    if (work > maxSearchWork)
      throw new Error(
        `Reel ${reel + 1} arrangement search reached its work limit. Feasibility is unresolved. Try relaxing a limit or lock.`,
      );
  }

  let depth = 0;
  while (depth >= 0 && depth < slots.length) {
    const slot = slots[depth];
    if (!slot) break;
    if (slot.placed) {
      slot.placed.count++;
      slot.placed = undefined;
      strip[slot.stop] = undefined;
    }
    const candidate = slot.candidates[slot.next++];
    if (!candidate) {
      slot.next = 0;
      depth--;
      continue;
    }
    if (candidate.count === 0) {
      spend();
      continue;
    }
    spend(16);
    strip[slot.stop] = candidate.rule.symbolId;
    if (!fitsAt(strip, slot.stop, candidate.rule, reelHeight, spend)) {
      strip[slot.stop] = undefined;
      continue;
    }
    candidate.count--;
    slot.placed = candidate;
    depth++;
  }
  if (depth < 0) throw new Error(impossible);
  return {
    ...value,
    strips: value.strips.map((old, index) =>
      index === reel ? strip.map((id) => id ?? "") : old,
    ),
    reelWeights: [
      ...(value.reelWeights ?? []).filter((entry) => entry.reel !== reel),
      { reel, rows },
    ],
  };
}
