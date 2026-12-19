import { defaultDimensions } from "../round-contract/composed";
import type { GridDimensions } from "../round-contract/composed";
import { activeCells, fullLayoutFor } from "../round-contract/topology";
import type { Layout } from "../round-contract/topology";

export interface DraftDimensionShape {
  readonly dimensions?: GridDimensions;
  readonly winRules?: { readonly layout?: Layout };
}

export function draftDimensions(
  draft: Pick<DraftDimensionShape, "dimensions">,
): GridDimensions {
  return draft.dimensions ?? defaultDimensions;
}

export function isDefaultDimensions(dimensions: GridDimensions): boolean {
  return (
    dimensions.reels === defaultDimensions.reels &&
    dimensions.rows === defaultDimensions.rows
  );
}

export function sameDimensions(
  left: GridDimensions,
  right: GridDimensions,
): boolean {
  return left.reels === right.reels && left.rows === right.rows;
}

export function draftLayout(draft: DraftDimensionShape): Layout {
  return draft.winRules?.layout ?? fullLayoutFor(draftDimensions(draft));
}

export function reelHeightFor(
  draft: DraftDimensionShape,
  reel: number,
): number {
  const dimensions = draftDimensions(draft);
  return draft.winRules?.layout?.heights[reel] ?? dimensions.rows;
}

export function draftReelHeights(draft: DraftDimensionShape): number[] {
  const dimensions = draftDimensions(draft);
  if (draft.winRules?.layout) {
    return [...draft.winRules.layout.heights];
  }
  return Array.from({ length: dimensions.reels }, () => dimensions.rows);
}

export function draftActiveCellCount(draft: DraftDimensionShape): number {
  if (draft.winRules?.layout) {
    return activeCells(draft.winRules.layout).length;
  }
  const dimensions = draftDimensions(draft);
  return dimensions.reels * dimensions.rows;
}
