import { boundedInteger, formatFraction, fraction } from "./exact";
import type { SymbolModelFacts } from "./model";
import type { SymbolModel, SymbolTier } from "./types";

function awardTable(tiers: readonly SymbolTier[], maximum: number): bigint[] {
  let nextTier = 0;
  let award = 0n;
  return Array.from({ length: maximum + 1 }, (_, count) => {
    const tier = tiers[nextTier];
    if (tier?.count === count) {
      award = BigInt(tier.award);
      nextTier++;
    }
    return award;
  });
}

function gapMass(
  gap: number,
  left: bigint,
  right: bigint,
  same: boolean,
  total: bigint,
): bigint {
  if (gap === 0) return same ? 0n : 1n;
  if (gap === 1) return total - left - (same ? 0n : right);
  return (total - left) * (total - right) * total ** BigInt(gap - 2);
}

/** Verify the independent marginal without enumerating grids or sampling seeds. */
export function marginalRtp(
  model: SymbolModel,
  facts: SymbolModelFacts,
): string {
  const total = BigInt(facts.weightSum);
  const { rules } = model;
  let numerator = 0n;
  if (rules.mode === "any") {
    const cells = facts.cells;
    for (const symbol of model.symbols) {
      const weight = BigInt(symbol.weight);
      const awards = awardTable(symbol.tiers, cells);
      let placements = 1n;
      for (let count = 0; count <= cells; count++) {
        numerator +=
          (awards[count] ?? 0n) *
          placements *
          weight ** BigInt(count) *
          (total - weight) ** BigInt(cells - count);
        placements = (placements * BigInt(cells - count)) / BigInt(count + 1);
      }
    }
    return formatFraction(
      fraction(
        boundedInteger(numerator, "/expectedRtp", 768),
        total ** BigInt(cells),
      ),
    );
  }

  // Each path has the same marginal distribution. Overlap affects the
  // histogram, while linearity and one stake per path preserve this mean.
  const columns = model.columns;
  const symbols = model.symbols.map(({ id, weight, tiers }) => ({
    id,
    weight: BigInt(weight),
    awards: awardTable(tiers, columns),
  }));
  for (const left of symbols) {
    numerator += (left.awards[columns] ?? 0n) * left.weight ** BigInt(columns);
    for (const right of symbols) {
      for (let a = 1; a < columns; a++) {
        for (let b = 1; b <= columns - a; b++) {
          const leftAward = left.awards[a] ?? 0n;
          const rightAward = right.awards[b] ?? 0n;
          let winner: bigint;
          if (rules.direction === "left" || rightAward === 0n) {
            winner = rules.direction === "right" ? rightAward : leftAward;
          } else if (rules.direction === "right" || leftAward === 0n) {
            winner = rightAward;
          } else {
            winner =
              a > b || (a === b && leftAward >= rightAward)
                ? leftAward
                : rightAward;
          }
          if (winner === 0n) continue;
          numerator +=
            winner *
            left.weight ** BigInt(a) *
            right.weight ** BigInt(b) *
            gapMass(
              columns - a - b,
              left.weight,
              right.weight,
              left.id === right.id,
              total,
            );
        }
      }
    }
  }
  return formatFraction(
    fraction(
      boundedInteger(numerator, "/expectedRtp", 768),
      total ** BigInt(columns),
    ),
  );
}
