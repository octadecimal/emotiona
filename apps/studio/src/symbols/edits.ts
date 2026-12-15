import type { Swap, SwapResult } from "../targets/service";
import type { SubmittedSymbolRun } from "./client";
import { requireContract } from "./errors";
import { parseFraction } from "./exact";
import { decodePackedBytes } from "./results";
import type { SymbolModel, WeightedSymbol } from "./types";
import {
  MAX_SYMBOL_RESPONSE_BYTES,
  parseSymbolJson,
  readSymbolShape,
} from "./wire";

type Cell = readonly [row: number, column: number];
type Edge = "left" | "right";

interface Award {
  readonly symbolId: string;
  readonly count: number;
  readonly tierCount: number;
  readonly award: number;
  readonly cells: readonly Cell[];
}

export type SymbolDetailAward = Award &
  ({ readonly path: number; readonly edge: Edge } | { readonly path?: never });

export interface SymbolDetail {
  readonly seed: number;
  readonly cells: readonly string[];
  readonly awards: readonly SymbolDetailAward[];
  readonly stakes: number;
  readonly key: string;
}

function component(
  symbol: WeightedSymbol,
  cells: readonly Cell[],
): Award | undefined {
  const tier = [...symbol.tiers]
    .reverse()
    .find(({ count }) => count <= cells.length);
  return (
    tier && {
      symbolId: symbol.id,
      count: cells.length,
      tierCount: tier.count,
      award: tier.award,
      cells,
    }
  );
}

// Check evidence against the returned grid and the immutable model. The
// submitted trace independently pins the return for this exact seed.
function expectedAwards(
  model: SymbolModel,
  grid: readonly string[],
): SymbolDetailAward[] {
  const { columns, rules } = model;
  const symbols = new Map(model.symbols.map((symbol) => [symbol.id, symbol]));
  if (rules.mode === "any") {
    const matches = new Map<string, Cell[]>();
    grid.forEach((id, index) => {
      const cells = matches.get(id) ?? [];
      cells.push([Math.floor(index / columns), index % columns]);
      matches.set(id, cells);
    });
    return Array.from(matches.keys())
      .sort()
      .flatMap((id) => {
        const award = component(symbols.get(id)!, matches.get(id)!);
        return award ? [award] : [];
      });
  }
  return rules.paths.flatMap((rows, path) => {
    const cells = rows.map((row, column): Cell => [row, column]);
    const match = (ordered: readonly Cell[], edge: Edge) => {
      const idAt = ([row, column]: Cell) => grid[row * columns + column]!;
      const id = idAt(ordered[0]!);
      const stop = ordered.findIndex((cell) => idAt(cell) !== id);
      const award = component(
        symbols.get(id)!,
        ordered.slice(0, stop < 0 ? ordered.length : stop),
      );
      return award && { ...award, path, edge };
    };
    const left = rules.direction !== "right" ? match(cells, "left") : undefined;
    const right =
      rules.direction !== "left"
        ? match([...cells].reverse(), "right")
        : undefined;
    const winner =
      left && right
        ? right.count > left.count ||
          (right.count === left.count && right.award > left.award)
          ? right
          : left
        : (left ?? right);
    return winner ? [winner] : [];
  });
}

function responseJson(raw: string | Uint8Array): unknown {
  return parseSymbolJson(
    raw,
    MAX_SYMBOL_RESPONSE_BYTES,
    false,
    "response_too_large",
  );
}

export function decodeSymbolDetail(
  raw: string | Uint8Array,
  submitted: SubmittedSymbolRun,
  seed: number,
): SymbolDetail {
  const detail = readSymbolShape("Detail", responseJson(raw));
  const { spec, run, drawKeyIndices } = submitted;
  const { model } = spec;
  const index = drawKeyIndices[seed - spec.seed];
  requireContract(
    detail.seed === seed && index !== undefined,
    "/seed",
    "Expected the requested draw.",
  );
  const stakes = model.rules.mode === "lines" ? model.rules.paths.length : 1;
  requireContract(
    detail.stakes === stakes,
    "/stakes",
    "Stake count does not match the active rules.",
  );
  const ids = new Set(model.symbols.map(({ id }) => id));
  requireContract(
    detail.cells.length === model.rows * model.columns &&
      detail.cells.every((id) => ids.has(id)),
    "/cells",
    "Expected one known symbol ID per grid cell.",
  );
  const expected = expectedAwards(model, detail.cells);
  requireContract(
    detail.awards.length === expected.length,
    "/awards",
    "The grid has different winning components.",
  );
  detail.awards.forEach((award, index) => {
    const win = expected[index]!;
    requireContract(
      award.symbolId === win.symbolId &&
        award.count === win.count &&
        award.tierCount === win.tierCount &&
        award.award === win.award &&
        award.path === win.path &&
        (award.path === undefined ||
          (win.path !== undefined && award.edge === win.edge)) &&
        award.cells.length === win.cells.length &&
        award.cells.every(
          ([row, column], cell) =>
            row === win.cells[cell]![0] && column === win.cells[cell]![1],
        ),
      `/awards/${index}`,
      "Winning evidence does not match the active rules and grid.",
    );
  });
  const { numerator, denominator } = parseFraction(detail.key, "/key");
  const total = detail.awards.reduce((sum, award) => sum + award.award, 0);
  requireContract(
    detail.key === run.keys[index] &&
      numerator * BigInt(100 * stakes) === BigInt(total) * denominator,
    "/key",
    "The exact payout must match both the awards and the draw trace.",
  );
  return detail;
}

export function decodeSymbolSwap(
  raw: string | Uint8Array,
  submitted: SubmittedSymbolRun,
  swaps: readonly Swap[],
): SwapResult {
  return verifySymbolSwap(
    readSymbolShape("SwapResult", responseJson(raw)),
    submitted,
    swaps,
  );
}

export function verifySymbolSwap(
  result: { readonly shuffledSeeds: string; readonly fingerprint: string },
  submitted: SubmittedSymbolRun,
  swaps: readonly Swap[],
): SwapResult {
  const edit = symbolSwapOrder(submitted, swaps, result.fingerprint);
  const order = edit.shuffledSeeds;
  const data = decodePackedBytes(
    result.shuffledSeeds,
    order.length * 4,
    "/shuffledSeeds",
  );
  requireContract(
    order.every((seed, slot) => seed === data.getUint32(slot * 4)),
    "/shuffledSeeds",
    "Edited seed IDs must preserve the slots of the ordered swaps.",
  );
  return edit;
}

export function symbolSwapOrder(
  submitted: Pick<SubmittedSymbolRun, "drawKeyIndices" | "shuffledSeedIds"> & {
    readonly spec: { readonly seed: number };
  },
  swaps: readonly Swap[],
  fingerprint: string,
): SwapResult {
  const order = Array.from(submitted.shuffledSeedIds);
  if (swaps.length > 0) {
    const slots = new Map(order.map((seed, slot) => [seed, slot]));
    const key = (seed: number) =>
      submitted.drawKeyIndices[seed - submitted.spec.seed];
    swaps.forEach(({ retainedSeed, replacementSeed }, index) => {
      const slot = slots.get(retainedSeed);
      const replacement = key(replacementSeed);
      requireContract(
        slot !== undefined &&
          !slots.has(replacementSeed) &&
          replacement !== undefined &&
          key(retainedSeed) === replacement,
        `/swaps/${index}`,
        "Choose a retained seed and a discarded draw with the same exact payout.",
      );
      slots.delete(retainedSeed);
      slots.set(replacementSeed, slot);
      order[slot] = replacementSeed;
    });
  }
  return Object.freeze({
    shuffledSeeds: Object.freeze(order),
    fingerprint,
  });
}
