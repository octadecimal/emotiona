import { array, ensure, id, index } from "./wire";

export const independentEvaluatorVersion = 3;
export const maxCellWeight = 60;

export function readIndependentWeights(input: unknown) {
  const weights = array(input, (item) => {
    ensure(Array.isArray(item) && item.length === 2, "invalid cell weight");
    const symbol = id(item[0]);
    const weight = index(item[1]);
    return [symbol, weight] as const;
  });
  ensure(weights.length <= 128, "invalid independent weights");
  return weights;
}

function gcd(left: number, right: number): number {
  return right === 0 ? left : gcd(right, left % right);
}

export function normalizeIndependentWeights(
  weights: ReturnType<typeof readIndependentWeights>,
  symbols: readonly string[],
) {
  ensure(
    weights.length > 0 &&
      new Set(weights.map(([id]) => id)).size === weights.length &&
      weights.every(
        ([id, weight]) =>
          weight > 0 && weight <= maxCellWeight && symbols.includes(id),
      ),
    "invalid independent weights",
  );
  const divisor = weights.reduce(
    (gcdSoFar, [, weight]) => gcd(gcdSoFar, weight),
    0,
  );
  return weights
    .map(([id, weight]) => [id, weight / divisor] as const)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
}
