import {
  fraction,
  lessThan,
  product,
  quotient,
  sum,
  type AllocationFraction,
} from "../targets/allocation-fraction";

export const wager = 1_000_000n;
const zero = fraction(0n);
const one = fraction(1n);

export interface WeightedReturn {
  readonly payout: bigint;
  readonly probability: AllocationFraction;
}

export const ranges = [
  { label: "0×", lower: 0n },
  { label: "<1×", lower: 1n },
  { label: "1–5×", lower: wager },
  { label: "5–20×", lower: 5n * wager },
  { label: "20–100×", lower: 20n * wager },
  { label: "100×+", lower: 100n * wager },
];

function subtract(a: AllocationFraction, b: AllocationFraction) {
  return fraction(
    a.numerator * b.denominator - b.numerator * a.denominator,
    a.denominator * b.denominator,
  );
}

export function approximate({ numerator, denominator }: AllocationFraction) {
  // Scale both integers before Number conversion to avoid Infinity / Infinity.
  const digits = (value: bigint) => {
    const decimal = value.toString();
    const leading = decimal.slice(0, 16);
    return [Number(leading), decimal.length - leading.length] as const;
  };
  const [n, nPower] = digits(numerator);
  const [d, dPower] = digits(denominator);
  return (n / d) * 10 ** (nPower - dPower);
}

function chance(rows: readonly WeightedReturn[]) {
  return rows.reduce((total, row) => sum(total, row.probability), zero);
}

function rawMoment(rows: readonly WeightedReturn[], power: bigint) {
  return rows.reduce(
    (total, row) =>
      sum(
        total,
        product(row.probability, fraction(row.payout ** power, wager ** power)),
      ),
    zero,
  );
}

function quantiles(rows: readonly WeightedReturn[]) {
  const thresholds = [
    fraction(1n, 2n),
    fraction(95n, 100n),
    fraction(99n, 100n),
  ];
  let cumulative = zero;
  const unsatisfied = [...thresholds];
  const result: bigint[] = [];
  for (const row of rows) {
    cumulative = sum(cumulative, row.probability);
    let next = unsatisfied[0];
    while (next && !lessThan(cumulative, next)) {
      result.push(row.payout);
      unsatisfied.shift();
      next = unsatisfied[0];
    }
    if (!next) break;
  }
  return result;
}

export function contribution(
  rows: readonly WeightedReturn[],
  mean: AllocationFraction | null,
  variance: AllocationFraction | null,
) {
  const probability = chance(rows);
  const rtp = rawMoment(rows, 1n);
  const within =
    mean === null
      ? null
      : rows.reduce((total, row) => {
          const residual =
            row.payout * mean.denominator - mean.numerator * wager;
          const squared = fraction(
            residual ** 2n,
            (wager * mean.denominator) ** 2n,
          );
          return sum(total, product(row.probability, squared));
        }, zero);
  return {
    probability,
    rtp,
    mean: probability.numerator === 0n ? null : quotient(rtp, probability),
    varianceShare:
      within === null || !variance?.numerator
        ? null
        : quotient(within, variance),
  };
}

function skewness(
  rows: readonly WeightedReturn[],
  mean: AllocationFraction,
  standardDeviation: number,
) {
  const [numerator, denominator] = rows.reduce(
    ([n, d], row) => {
      const residual = row.payout * mean.denominator - mean.numerator * wager;
      const magnitude = fraction(
        (residual < 0n ? -residual : residual) ** 3n,
        (wager * mean.denominator) ** 3n,
      );
      const { numerator, denominator } = product(row.probability, magnitude);
      const common =
        n * denominator + (residual < 0n ? -numerator : numerator) * d;
      const reduced = fraction(common < 0n ? -common : common, d * denominator);
      return [
        common < 0n ? -reduced.numerator : reduced.numerator,
        reduced.denominator,
      ] as const;
    },
    [0n, 1n] as readonly [bigint, bigint],
  );
  const centralMoment = approximate(
    fraction(numerator < 0n ? -numerator : numerator, denominator),
  );
  return (
    (numerator < 0n ? -centralMoment : centralMoment) / standardDeviation ** 3
  );
}

export function summarize(weights: readonly WeightedReturn[], cap: bigint) {
  const rows = weights
    .filter((row) => row.probability.numerator > 0n)
    .sort((a, b) => (a.payout < b.payout ? -1 : a.payout > b.payout ? 1 : 0));
  const coverage = chance(rows);
  const complete = coverage.numerator === coverage.denominator;
  const rtp = rawMoment(rows, 1n);
  const mean = complete ? rtp : null;
  const variance =
    mean === null ? null : subtract(rawMoment(rows, 2n), product(mean, mean));
  const standardDeviation =
    variance === null ? null : Math.sqrt(approximate(variance));
  const hit = chance(rows.filter((row) => row.payout > 0n));
  const profit = chance(rows.filter((row) => row.payout > wager));
  const breakEven = chance(rows.filter((row) => row.payout === wager));
  return {
    coverage,
    missing: subtract(one, coverage),
    rtp,
    mean,
    variance,
    standardDeviation,
    coefficientOfVariation:
      standardDeviation !== null && mean?.numerator
        ? standardDeviation / approximate(mean)
        : null,
    skew:
      standardDeviation && mean
        ? skewness(rows, mean, standardDeviation)
        : null,
    hit,
    profit,
    breakEven,
    partialReturn: subtract(subtract(hit, profit), breakEven),
    maximum: rows.at(-1)?.payout ?? null,
    capFrequency: chance(rows.filter((row) => row.payout === cap)),
    quantiles: complete ? quantiles(rows) : null,
    ranges: ranges.map((range, index) => {
      const upper = ranges[index + 1]?.lower;
      const returns = rows.filter(
        (row) =>
          row.payout >= range.lower &&
          (upper === undefined || row.payout < upper),
      );
      return {
        ...contribution(returns, mean, variance),
        returns: returns.map((row) => ({
          payout: row.payout,
          ...contribution([row], mean, variance),
        })),
      };
    }),
  };
}

export type ReturnSummary = ReturnType<typeof summarize>;
