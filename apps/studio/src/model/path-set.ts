import {
  defaultDimensions,
  maxComposedLines,
  type GridDimensions,
} from "../round-contract/composed";
import {
  isActive,
  isFullLayout,
  type Layout,
} from "../round-contract/topology";
import { activeLines } from "./lines-draft";
import type { DraftLine } from "./lines-draft";
import { orchardLines } from "./lines-starter";

const morePresetRows = [
  [0, 0, 1, 2, 2],
  [2, 2, 1, 0, 0],
  [1, 0, 1, 2, 1],
  [1, 2, 1, 0, 1],
  [0, 1, 0, 1, 0],
  [2, 1, 2, 1, 2],
  [0, 1, 1, 1, 0],
  [2, 1, 1, 1, 2],
  [1, 0, 0, 0, 1],
  [1, 2, 2, 2, 1],
  [0, 0, 1, 0, 0],
  [2, 2, 1, 2, 2],
  [0, 2, 0, 2, 0],
  [2, 0, 2, 0, 2],
  [0, 1, 2, 2, 2],
];

function isClassicFullGrid(
  dimensions: GridDimensions,
  layout?: Layout,
): boolean {
  return (
    dimensions.reels === defaultDimensions.reels &&
    dimensions.rows === defaultDimensions.rows &&
    isFullLayout(layout, dimensions)
  );
}

export function activeRowsByReel(
  dimensions: GridDimensions = defaultDimensions,
  layout?: Layout,
): number[][] {
  return Array.from({ length: dimensions.reels }, (_, reel) => {
    const height = layout
      ? Math.min(dimensions.rows, layout.heights[reel] ?? dimensions.rows)
      : dimensions.rows;
    const rows: number[] = [];
    for (let row = 0; row < height; row++) {
      if (!layout || isActive(layout, [reel, row])) rows.push(row);
    }
    return rows.length > 0 ? rows : [0];
  });
}

function snapRow(activeRows: readonly number[], target: number): number {
  let best = activeRows[0] ?? 0;
  let bestDistance = Math.abs(best - target);
  for (const row of activeRows) {
    const distance = Math.abs(row - target);
    if (distance < bestDistance) {
      best = row;
      bestDistance = distance;
    }
  }
  return best;
}

export function possiblePathCount(
  dimensions: GridDimensions = defaultDimensions,
  layout?: Layout,
): number {
  return activeRowsByReel(dimensions, layout).reduce(
    (product, rows) => product * rows.length,
    1,
  );
}

export function maxLineSetCount(
  dimensions: GridDimensions = defaultDimensions,
  layout?: Layout,
): number {
  return Math.min(possiblePathCount(dimensions, layout), maxComposedLines);
}

export function mirrorPath(
  rows: readonly number[],
  dimensions: GridDimensions = defaultDimensions,
  layout?: Layout,
): number[] {
  const activeRows = activeRowsByReel(dimensions, layout);
  return rows.map((row, reel) =>
    snapRow(activeRows[reel] ?? [0], dimensions.rows - 1 - row),
  );
}

export function pathCoverage(
  lines: readonly DraftLine[],
  dimensions: GridDimensions = defaultDimensions,
): number[] {
  const coverage = Array.from(
    { length: dimensions.reels * dimensions.rows },
    () => 0,
  );
  for (const line of activeLines(lines)) {
    for (let reel = 0; reel < dimensions.reels; reel++) {
      const row = line.rows[reel];
      if (row !== undefined && row >= 0 && row < dimensions.rows) {
        const cell = row * dimensions.reels + reel;
        coverage[cell] = (coverage[cell] ?? 0) + 1;
      }
    }
  }
  return coverage;
}

export function newPathId(lines: readonly DraftLine[]): string {
  const ids = new Set(lines.map(({ id }) => id));
  let number = 1;
  while (ids.has(`line-${number}`)) number++;
  return `line-${number}`;
}

function presetCandidates(
  dimensions: GridDimensions,
  layout?: Layout,
): number[][] {
  if (isClassicFullGrid(dimensions, layout)) {
    return [
      ...orchardLines.lines.map(({ rows }) => [...rows]),
      ...morePresetRows.map((rows) => [...rows]),
    ];
  }
  const { reels, rows } = dimensions;
  const activeRows = activeRowsByReel(dimensions, layout);
  const bottom = rows - 1;
  const mid = Math.floor(bottom / 2);
  const raw: number[][] = [];

  // 1. Horizontals (center, top, bottom, then remaining rows).
  const horizontalOrder: number[] = [];
  if (rows >= 3) {
    horizontalOrder.push(mid, 0, bottom);
    for (let r = 1; r < bottom; r++) {
      if (r !== mid) horizontalOrder.push(r);
    }
  } else {
    for (let r = 0; r < rows; r++) horizontalOrder.push(r);
  }
  for (const r of horizontalOrder) {
    raw.push(Array.from({ length: reels }, () => r));
  }

  // 2. V (valley) and inverted-V (peak).
  if (reels >= 3 && rows >= 2) {
    const valley = Array.from({ length: reels }, (_, reel) => {
      const t = 1 - Math.abs((2 * reel) / (reels - 1) - 1);
      return Math.round(t * bottom);
    });
    const peak = valley.map((row) => bottom - row);
    raw.push(valley, peak);
  }

  // 3. Diagonals (descending and ascending).
  if (reels >= 2 && rows >= 2) {
    const down = Array.from({ length: reels }, (_, reel) =>
      Math.round((reel / (reels - 1)) * bottom),
    );
    const up = down.map((row) => bottom - row);
    raw.push(down, up);
  }

  // 4. Scaled zig-zags, steps, arches, and bowls.
  if (reels >= 2 && rows >= 2) {
    const half = Math.floor(reels / 2);
    const zigHigh = Array.from({ length: reels }, (_, reel) =>
      reel % 2 === 0 ? 0 : Math.min(1, bottom),
    );
    const zigLow = Array.from({ length: reels }, (_, reel) =>
      reel % 2 === 0 ? bottom : Math.max(0, bottom - 1),
    );
    const zigFull = Array.from({ length: reels }, (_, reel) =>
      reel % 2 === 0 ? 0 : bottom,
    );
    const zagFull = Array.from({ length: reels }, (_, reel) =>
      reel % 2 === 0 ? bottom : 0,
    );
    const bowl = Array.from({ length: reels }, (_, reel) =>
      reel === 0 || reel === reels - 1 ? 0 : bottom,
    );
    const arch = Array.from({ length: reels }, (_, reel) =>
      reel === 0 || reel === reels - 1 ? bottom : 0,
    );
    const midBowl = Array.from({ length: reels }, (_, reel) =>
      reel === 0 || reel === reels - 1 ? 0 : mid,
    );
    const midArch = Array.from({ length: reels }, (_, reel) =>
      reel === 0 || reel === reels - 1 ? bottom : mid,
    );
    const stepDown = Array.from({ length: reels }, (_, reel) =>
      reel < half ? 0 : reel === half && rows >= 3 ? mid : bottom,
    );
    const stepUp = Array.from({ length: reels }, (_, reel) =>
      reel < half ? bottom : reel === half && rows >= 3 ? mid : 0,
    );
    const waveA = Array.from({ length: reels }, (_, reel) =>
      Math.max(0, Math.min(bottom, mid + (reel % 2 === 0 ? -1 : 1))),
    );
    const waveB = Array.from({ length: reels }, (_, reel) =>
      Math.max(0, Math.min(bottom, mid + (reel % 2 === 0 ? 1 : -1))),
    );
    raw.push(
      stepDown,
      stepUp,
      waveA,
      waveB,
      zigHigh,
      zigLow,
      midBowl,
      midArch,
      bowl,
      arch,
      zigFull,
      zagFull,
    );
  }

  const seen = new Set<string>();
  const result: number[][] = [];
  for (const candidate of raw) {
    const snapped = candidate.map((row, reel) =>
      snapRow(activeRows[reel] ?? [0], row),
    );
    const key = snapped.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(snapped);
  }
  return result;
}

function firstUnusedByOdometer(
  activeRows: readonly (readonly number[])[],
  used: ReadonlySet<string>,
): number[] | undefined {
  const reels = activeRows.length;
  const indices = Array.from({ length: reels }, () => 0);
  while (true) {
    const candidate = indices.map((idx, reel) => activeRows[reel]?.[idx] ?? 0);
    if (!used.has(candidate.join(","))) return candidate;
    let carry = reels - 1;
    while (carry >= 0) {
      const nextIdx = (indices[carry] ?? 0) + 1;
      if (nextIdx < (activeRows[carry]?.length ?? 0)) {
        indices[carry] = nextIdx;
        break;
      }
      indices[carry] = 0;
      carry -= 1;
    }
    if (carry < 0) return undefined;
  }
}

interface SearchNode {
  readonly f: number;
  readonly g: number;
  readonly reel: number;
  readonly rows: readonly number[];
}

function compareNodes(a: SearchNode, b: SearchNode): number {
  if (a.f !== b.f) return a.f - b.f;
  const len = Math.min(a.rows.length, b.rows.length);
  for (let i = 0; i < len; i++) {
    const diff = (a.rows[i] ?? 0) - (b.rows[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return a.rows.length - b.rows.length;
}

class MinHeap {
  private readonly items: SearchNode[] = [];

  get size(): number {
    return this.items.length;
  }

  push(node: SearchNode): void {
    const items = this.items;
    items.push(node);
    let idx = items.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (compareNodes(items[idx]!, items[parent]!) >= 0) break;
      const tmp = items[parent]!;
      items[parent] = items[idx]!;
      items[idx] = tmp;
      idx = parent;
    }
  }

  pop(): SearchNode | undefined {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0]!;
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let idx = 0;
      const n = items.length;
      while (true) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < n && compareNodes(items[left]!, items[smallest]!) < 0) {
          smallest = left;
        }
        if (right < n && compareNodes(items[right]!, items[smallest]!) < 0) {
          smallest = right;
        }
        if (smallest === idx) break;
        const tmp = items[smallest]!;
        items[smallest] = items[idx]!;
        items[idx] = tmp;
        idx = smallest;
      }
    }
    return top;
  }
}

function bestUnusedPath(
  activeRows: readonly (readonly number[])[],
  coverage: readonly number[],
  reels: number,
  used: ReadonlySet<string>,
): number[] | undefined {
  // Exact backward DP suffix cost on the (reels × rows) DAG.
  const minSuffix: number[][] = Array.from({ length: reels }, (_, reel) =>
    Array.from({ length: activeRows[reel]?.length ?? 0 }, () => 0),
  );
  for (let reel = reels - 2; reel >= 0; reel--) {
    const curr = activeRows[reel] ?? [];
    const next = activeRows[reel + 1] ?? [];
    const nextSuffix = minSuffix[reel + 1] ?? [];
    const currSuffix = minSuffix[reel]!;
    for (let i = 0; i < curr.length; i++) {
      const row = curr[i]!;
      let best = Infinity;
      for (let j = 0; j < next.length; j++) {
        const nextRow = next[j]!;
        const cost =
          4 * (coverage[nextRow * reels + (reel + 1)] ?? 0) +
          Math.abs(nextRow - row) +
          (nextSuffix[j] ?? 0);
        if (cost < best) best = cost;
      }
      currSuffix[i] = best;
    }
  }

  const heap = new MinHeap();
  const firstReel = activeRows[0] ?? [];
  for (let i = 0; i < firstReel.length; i++) {
    const row = firstReel[i]!;
    const g = 4 * (coverage[row * reels] ?? 0);
    heap.push({
      f: g + (minSuffix[0]?.[i] ?? 0),
      g,
      reel: 0,
      rows: [row],
    });
  }

  const maxExpansions = 4096;
  let expansions = 0;
  while (heap.size > 0 && expansions < maxExpansions) {
    const node = heap.pop()!;
    expansions += 1;
    if (node.reel === reels - 1) {
      if (!used.has(node.rows.join(","))) return [...node.rows];
      continue;
    }
    const nextReel = node.reel + 1;
    const prevRow = node.rows[node.reel]!;
    const nextChoices = activeRows[nextReel] ?? [];
    const nextSuffix = minSuffix[nextReel] ?? [];
    for (let j = 0; j < nextChoices.length; j++) {
      const nextRow = nextChoices[j]!;
      const g =
        node.g +
        4 * (coverage[nextRow * reels + nextReel] ?? 0) +
        Math.abs(nextRow - prevRow);
      heap.push({
        f: g + (nextSuffix[j] ?? 0),
        g,
        reel: nextReel,
        rows: [...node.rows, nextRow],
      });
    }
  }

  return firstUnusedByOdometer(activeRows, used);
}

export function unusedPath(
  lines: readonly DraftLine[],
  dimensions: GridDimensions = defaultDimensions,
  layout?: Layout,
): number[] | undefined {
  const used = new Set(lines.map(({ rows }) => rows.join(",")));
  for (const candidate of presetCandidates(dimensions, layout)) {
    if (!used.has(candidate.join(","))) return candidate;
  }
  return firstUnusedByOdometer(activeRowsByReel(dimensions, layout), used);
}

export function pathPreset(
  count: 5 | 10 | 20,
  dimensions: GridDimensions = defaultDimensions,
  layout?: Layout,
): DraftLine[] {
  if (isClassicFullGrid(dimensions, layout)) {
    return [
      ...orchardLines.lines,
      ...morePresetRows.map((rows, index) => ({
        id: `line-${index + 1}`,
        rows,
      })),
    ].slice(0, count);
  }
  const target = Math.min(count, maxLineSetCount(dimensions, layout));
  const candidates = presetCandidates(dimensions, layout).slice(0, target);
  const lines: DraftLine[] = candidates.map((rows, index) => ({
    id: `line-${index + 1}`,
    rows,
  }));
  if (lines.length < target) {
    const activeRows = activeRowsByReel(dimensions, layout);
    const used = new Set(lines.map(({ rows }) => rows.join(",")));
    const coverage = pathCoverage(lines, dimensions);
    while (lines.length < target) {
      const rows = bestUnusedPath(activeRows, coverage, dimensions.reels, used);
      if (!rows) break;
      used.add(rows.join(","));
      for (let reel = 0; reel < dimensions.reels; reel++) {
        const cell = (rows[reel] ?? 0) * dimensions.reels + reel;
        coverage[cell] = (coverage[cell] ?? 0) + 1;
      }
      lines.push({ id: `line-${lines.length + 1}`, rows });
    }
  }
  return lines;
}

export function generatePaths(
  count: number,
  dimensions: GridDimensions = defaultDimensions,
  layout?: Layout,
): DraftLine[] {
  const limit = maxLineSetCount(dimensions, layout);
  if (!Number.isInteger(count) || count < 1 || count > limit)
    throw new Error(`Enter a whole number from 1 to ${limit}.`);
  const classic = isClassicFullGrid(dimensions, layout);
  const lines = pathPreset(5, dimensions, layout).slice(0, count);
  const used = new Set(lines.map(({ rows }) => rows.join(",")));
  const usedIds = new Set(lines.map(({ id }) => id));
  const coverage = pathCoverage(lines, dimensions);
  const activeRows = activeRowsByReel(dimensions, layout);
  let nextSeq = classic ? 1 : lines.length + 1;

  while (lines.length < count) {
    const rows = bestUnusedPath(activeRows, coverage, dimensions.reels, used);
    if (!rows) throw new Error("There are no distinct paths left.");
    used.add(rows.join(","));
    for (let reel = 0; reel < dimensions.reels; reel++) {
      const cell = (rows[reel] ?? 0) * dimensions.reels + reel;
      coverage[cell] = (coverage[cell] ?? 0) + 1;
    }
    while (usedIds.has(`line-${nextSeq}`)) nextSeq += 1;
    const id = `line-${nextSeq++}`;
    usedIds.add(id);
    lines.push({ id, rows });
  }
  return lines;
}
