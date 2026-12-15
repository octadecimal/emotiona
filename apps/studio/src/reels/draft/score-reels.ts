import { formatFraction, fraction } from "../../symbols/exact";
import type { ReelModel } from "./wire";

export interface AwardComponent {
  readonly symbol: number;
  readonly count: number;
  readonly threshold: number;
  readonly award: number;
  readonly path?: number;
  readonly edge?: "left" | "right";
}

function getAward(model: ReelModel, symbol: number, count: number) {
  let tier: ReelModel["symbols"][number]["tiers"][number] | undefined;
  for (const candidate of model.symbols[symbol]?.tiers ?? []) {
    if (candidate.count > count) break;
    tier = candidate;
  }
  if (!tier) return undefined;
  return { symbol, count, threshold: tier.count, award: tier.award };
}

export function countAwards(
  model: ReelModel,
  counts: readonly number[],
): AwardComponent[] {
  return counts.flatMap(
    (count, symbol) => getAward(model, symbol, count) ?? [],
  );
}

export function scoreReels(
  model: ReelModel,
  grid: readonly (readonly number[])[],
): AwardComponent[] {
  const { rules, symbols } = model;
  if (rules.mode === "any") {
    const counts = symbols.map(() => 0);
    for (const reel of grid)
      for (const symbol of reel) counts[symbol] = (counts[symbol] ?? 0) + 1;
    return countAwards(model, counts);
  }
  const run = (cells: readonly number[], end: "left" | "right") => {
    const step = end === "left" ? 1 : -1;
    let index = end === "left" ? 0 : cells.length - 1;
    const symbol = cells[index];
    if (symbol === undefined) return undefined;
    let count = 0;
    while (cells[index] === symbol) {
      count++;
      index += step;
    }
    const tier = getAward(model, symbol, count);
    return tier && { ...tier, edge: end };
  };
  return rules.paths.flatMap((rows, path) => {
    const cells = rows.map((row, reel) => grid[reel]?.[row] ?? -1);
    const left = rules.direction !== "right" ? run(cells, "left") : undefined;
    const right = rules.direction !== "left" ? run(cells, "right") : undefined;
    const winner =
      !left ||
      (right &&
        (right.count > left.count ||
          (right.count === left.count && right.award > left.award)))
        ? right
        : left;
    return winner ? [{ ...winner, path }] : [];
  });
}

export const totalAward = (awards: readonly AwardComponent[]) =>
  awards.reduce((sum, { award }) => sum + award, 0);
export const stakeCount = (model: ReelModel) =>
  model.rules.mode === "lines" ? model.rules.paths.length : 1;
export const returnKey = (award: number, stakes: number) =>
  formatFraction(fraction(BigInt(award), BigInt(100 * stakes)));

export function visibleReels(model: ReelModel, stops: readonly number[]) {
  return model.strips.map((strip, reel) =>
    Array.from(
      { length: model.rows },
      (_, row) => strip[((stops[reel] ?? 0) + row) % strip.length] ?? -1,
    ),
  );
}
