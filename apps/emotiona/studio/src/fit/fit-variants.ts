import { maxCellWeight } from "../round-contract/independent";
import { reelHeightFor } from "../model/grid-dimensions";
import type { LinesDraft } from "../model/lines-draft";
import {
  featureIndependentWeights,
  withFeatureIndependentWeights,
} from "../model/mode-overrides";
import {
  assertReelConstraints,
  countStops,
  reelConstraints,
} from "../model/reel-constraints";
import { cellWeightRows } from "../model/reel-source";
import {
  decodeReelWeights,
  hasArrangementLimits,
} from "../model/reel-weighting";

export type VariantScope = (
  | { kind: "arrangement"; reel: number }
  | { kind: "distribution"; feature: boolean; symbolId: string }
) & { requiredPayout?: string };

export interface StripPatch {
  readonly length: number;
  readonly stops: readonly (readonly [number, string])[];
}

export function applyStripPatch(
  draft: LinesDraft,
  reel: number,
  patch: StripPatch,
) {
  return applyStrip(draft, reel, patch);
}

export function stripArrangementSpec(draft: LinesDraft, reel: number) {
  const original = draft.strips[reel];
  if (!original) throw new Error("Choose an existing reel.");
  const length = original.length;
  const bounds = reelConstraints(draft, reel);
  const minLength = bounds.fixed ?? bounds.min ?? length;
  const maxLength = bounds.fixed ?? bounds.max ?? length;
  const reelHeight = reelHeightFor(draft, reel);
  const limits =
    draft.reelWeights
      ?.find((entry) => entry.reel === reel)
      ?.rows.filter((row) => hasArrangementLimits(row, reelHeight))
      .map(({ symbolId, minSeparation, maxStack, maxVisible }) => ({
        symbolId,
        minSeparation,
        maxStack,
        maxVisible,
      })) ?? [];
  const fixedCounts = draft.symbols.filter(
    ({ id, enabled, weight }) =>
      enabled &&
      (weight.policy === "Locked" ||
        bounds.counts.some(({ symbolId }) => id === symbolId)),
  );
  const fillSymbols = draft.symbols
    .filter((symbol) => symbol.enabled && !fixedCounts.includes(symbol))
    .map(({ id }) => id);
  return {
    reel,
    minLength,
    maxLength,
    limits,
    fillSymbols,
  };
}

export function weightGeneSpec(draft: LinesDraft, feature: boolean) {
  const original = feature
    ? featureIndependentWeights(draft)
    : cellWeightRows(draft);
  if (!original) return undefined;
  const baseline = [...original]
    .sort(([a], [b]) => (a < b ? -1 : Number(a !== b)))
    .map(([id, value]): [string, number] => [id, value]);
  const bounds: { symbolId: string; min: number; max: number }[] = [];
  for (const symbol of distributionSymbols(draft, feature)) {
    const current = baseline.find(([id]) => id === symbol.id)?.[1];
    if (current === undefined) continue;
    const { weight } = symbol;
    const min = weight.policy === "Bounded" ? weight.min : 0;
    const max = weight.policy === "Bounded" ? weight.max : maxCellWeight;
    if (current < min || current > max)
      throw new Error("Bring the current cell weight within its fit bounds.");
    if (min < max) bounds.push({ symbolId: symbol.id, min, max });
  }
  bounds.sort((a, b) =>
    a.symbolId < b.symbolId ? -1 : Number(a.symbolId !== b.symbolId),
  );
  return bounds.length ? { baseline, bounds } : undefined;
}

function applyStrip(draft: LinesDraft, reel: number, patch: StripPatch) {
  const original = draft.strips[reel];
  if (!original) throw new Error("Choose an existing reel.");
  const strip = Array.from(
    { length: patch.length },
    (_, stop) => original[stop] ?? "",
  );
  for (const [stop, symbol] of patch.stops) strip[stop] = symbol;
  if (
    draft.lockedStops?.some(
      (lock) => lock.reel === reel && strip[lock.stop] !== original[lock.stop],
    )
  )
    throw new Error("The candidate moves a locked stop.");
  return {
    ...draft,
    strips: draft.strips.map((old, index) => (index === reel ? strip : old)),
  };
}

export function distributionSymbols(draft: LinesDraft, feature: boolean) {
  const rows = feature
    ? featureIndependentWeights(draft)
    : cellWeightRows(draft);
  return draft.symbols.filter(
    ({ id, enabled, weight }) =>
      enabled &&
      weight.policy !== "Locked" &&
      rows?.some(([symbol]) => id === symbol),
  );
}

function weightVariants(
  draft: LinesDraft,
  scope: Extract<VariantScope, { kind: "distribution" }>,
) {
  const { feature, symbolId } = scope;
  const original = feature
    ? featureIndependentWeights(draft)
    : cellWeightRows(draft);
  const symbol = distributionSymbols(draft, feature).find(
    ({ id }) => id === symbolId,
  );
  const current = original?.find(([id]) => id === symbolId)?.[1];
  if (!original || !symbol || current === undefined)
    throw new Error("Choose an unlocked distribution weight.");
  const { weight } = symbol;
  const min = weight.policy === "Bounded" ? weight.min : 0;
  const max = weight.policy === "Bounded" ? weight.max : maxCellWeight;
  if (current < min || current > max)
    throw new Error("Bring the current cell weight within its fit bounds.");
  const hasOther = original.some(([id, value]) => id !== symbolId && value > 0);
  const values = Array.from({ length: max - min + 1 }, (_, i) => min + i)
    .filter((value) => value !== current && (hasOther || value > 0))
    .sort((a, b) => Math.abs(a - current) - Math.abs(b - current));
  const weights = [...original].sort(([a], [b]) =>
    a < b ? -1 : Number(a !== b),
  );
  return {
    kind: "weights",
    feature,
    symbolId,
    min,
    max,
    weights,
    values,
  } as const;
}

function stripVariants(draft: LinesDraft, reel: number, seed: number[]) {
  const original = draft.strips[reel];
  if (!original) throw new Error("Choose an existing reel.");
  const length = original.length;
  const bounds = reelConstraints(draft, reel);
  const min = bounds.fixed ?? bounds.min ?? length;
  const max = bounds.fixed ?? bounds.max ?? length;
  const locked = new Set(
    draft.lockedStops
      ?.filter((lock) => lock.reel === reel)
      .map(({ stop }) => stop),
  );
  const slots = original.flatMap((_, stop) => (locked.has(stop) ? [] : [stop]));
  const reelHeight = reelHeightFor(draft, reel);
  const limits =
    draft.reelWeights
      ?.find((entry) => entry.reel === reel)
      ?.rows.filter((row) => hasArrangementLimits(row, reelHeight))
      .map(({ symbolId, minSeparation, maxStack, maxVisible }) => ({
        symbolId,
        minSeparation,
        maxStack,
        maxVisible,
      })) ?? [];
  const fixedCounts = draft.symbols.filter(
    ({ id, enabled, weight }) =>
      enabled &&
      (weight.policy === "Locked" ||
        bounds.counts.some(({ symbolId }) => id === symbolId)),
  );
  const fills = draft.symbols.filter(
    (symbol) => symbol.enabled && !fixedCounts.includes(symbol),
  );
  const patches: StripPatch[] = [];
  const seen = new Set<string>();
  function add(patch: StripPatch) {
    if (patches.length === 63 || patch.length < min || patch.length > max)
      return;
    const key = JSON.stringify(patch);
    if (seen.has(key)) return;
    seen.add(key);
    try {
      const next = applyStrip(draft, reel, patch);
      const strip = next.strips[reel] ?? [];
      if (
        fixedCounts.some(
          ({ id }) => countStops(strip, id) !== countStops(original ?? [], id),
        )
      )
        return;
      // Use the same checks as the configuration editor before submitting a trial.
      decodeReelWeights(next.reelWeights, next);
      assertReelConstraints(next);
      patches.push(patch);
    } catch {
      // Locks or cyclic limits can rule out a local move.
    }
  }

  for (let distance = 1; distance <= 8; distance++) {
    add({ length: length - distance, stops: [] });
    for (const { id } of fills) {
      if (length + distance > max) break;
      add({
        length: length + distance,
        stops: Array.from({ length: distance }, (_, i) => [length + i, id]),
      });
      if (patches.length >= 16) break;
    }
    if (patches.length >= 16) break;
  }

  function swap(left: number, right: number) {
    const a = original?.[left];
    const b = original?.[right];
    if (
      a === undefined ||
      b === undefined ||
      a === b ||
      locked.has(left) ||
      locked.has(right)
    )
      return;
    if (left > right) {
      swap(right, left);
      return;
    }
    add({
      length,
      stops: [
        [left, b],
        [right, a],
      ],
    });
  }

  // Join or split same-symbol neighbors by swapping the following stop with
  // an occurrence (or non-occurrence) of the anchor symbol.
  const offset = ((seed[0] ?? 0) * 256 + (seed[1] ?? 0)) % length;
  for (
    let index = 0;
    index < Math.min(length, 128) && patches.length < 40;
    index++
  ) {
    const anchor = (offset + index) % length;
    const adjacent = (anchor + 1) % length;
    if (locked.has(adjacent)) continue;
    const joined = original[anchor] === original[adjacent];
    const partner = slots.find(
      (stop) =>
        stop !== anchor &&
        stop !== adjacent &&
        (original[stop] === original[anchor]) !== joined,
    );
    if (partner !== undefined) swap(adjacent, partner);
  }
  for (let gap = 1, attempts = 0; gap < slots.length && attempts < 256; gap++) {
    for (
      let index = 0;
      index < slots.length && attempts < 256 && patches.length < 63;
      index++, attempts++
    ) {
      const left = slots[(offset + index) % slots.length];
      const right = slots[(offset + index + gap) % slots.length];
      if (left !== undefined && right !== undefined) swap(left, right);
    }
    if (patches.length === 63) break;
  }
  return { kind: "strip", reel, min, max, limits, patches } as const;
}

export function fitVariants(
  draft: LinesDraft,
  scope: VariantScope,
  seed: number[],
) {
  return scope.kind === "arrangement"
    ? stripVariants(draft, scope.reel, seed)
    : weightVariants(draft, scope);
}

export type FitVariants = ReturnType<typeof fitVariants>;

export function variantDraft(
  draft: LinesDraft,
  variants: FitVariants,
  iteration: number,
) {
  if (variants.kind === "strip") {
    const patch = variants.patches[iteration - 1];
    if (!patch)
      throw new Error("The candidate is outside the frozen reel search.");
    return applyStrip(draft, variants.reel, patch);
  }
  const value = variants.values[iteration - 1];
  if (value === undefined)
    throw new Error("The candidate is outside the frozen distribution search.");
  const original = variants.feature
    ? featureIndependentWeights(draft)
    : cellWeightRows(draft);
  const weights = original?.map(
    ([id, weight]) => [id, id === variants.symbolId ? value : weight] as const,
  );
  if (!weights)
    throw new Error("The selected distribution has no weight override.");
  return variants.feature
    ? withFeatureIndependentWeights(draft, weights)
    : { ...draft, cellWeights: weights };
}
