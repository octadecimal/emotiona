import {
  fraction,
  product,
  quotient,
  sum,
  type AllocationFraction,
} from "../round-contract/allocation-fraction";
import type { LinesAllocationLedger } from "./lines-allocation";
import { multiplier } from "./live-mix-display";
import { solveRoundWeights, type Relation } from "./round-weight-solver";

const wager = 1_000_000n;
const zero = fraction(0n);
const one = fraction(1n);

export const compositions = {
  none: "No credited wins",
  base: "Base wins only",
  bonus: "Free Spins wins only",
  mixed: "Base and Free Spins wins",
};

type Composition = keyof typeof compositions;

export interface TargetRound {
  seed: string;
  base: bigint;
  bonus: bigint;
  visits: number;
  extensions: number;
  pattern: string;
  patternLabel?: string;
  tags: readonly string[];
}

type RoundMetric =
  | "chance"
  | "payout"
  | "base"
  | "bonus"
  | "visits"
  | "extensions"
  | "secondMoment";

interface RoundScope {
  lower?: bigint;
  upper?: bigint;
  exclude?: readonly bigint[];
  composition?: Composition;
  pattern?: string;
  tags?: readonly string[];
}

export interface RoundTargetConstraint {
  scope?: RoundScope;
  metric: RoundMetric;
  relation: Relation;
  value: AllocationFraction;
}

function composition(round: TargetRound): Composition {
  if (round.base > 0n) return round.bonus > 0n ? "mixed" : "base";
  return round.bonus > 0n ? "bonus" : "none";
}

export function matchesPayout(payout: bigint, scope: RoundScope = {}) {
  return (
    (scope.lower === undefined || payout >= scope.lower) &&
    (scope.upper === undefined || payout <= scope.upper) &&
    !scope.exclude?.includes(payout)
  );
}

export function payoutScopeLabel(scope: RoundScope | undefined) {
  if (scope?.lower === undefined || scope.upper === undefined) return;
  const lower = multiplier(scope.lower);
  return scope.exclude
    ? lower + "–" + multiplier(scope.upper) + " range remainder"
    : lower;
}

export function matchesRound(round: TargetRound, scope: RoundScope = {}) {
  return (
    matchesPayout(round.base + round.bonus, scope) &&
    (scope.composition === undefined ||
      scope.composition === composition(round)) &&
    (scope.pattern === undefined || scope.pattern === round.pattern) &&
    (!scope.tags || scope.tags.every((tag) => round.tags.includes(tag)))
  );
}

function metricValue(
  round: TargetRound,
  metric: RoundMetric,
  wagerCost: bigint = wager,
): AllocationFraction {
  const payout = round.base + round.bonus;
  switch (metric) {
    case "chance":
      return one;
    case "payout":
      return fraction(payout, wagerCost);
    case "base":
    case "bonus":
      return fraction(round[metric], wagerCost);
    case "visits":
    case "extensions":
      return fraction(BigInt(round[metric]));
    case "secondMoment":
      return fraction(payout ** 2n, wagerCost ** 2n);
  }
}

export function mixConstraints(
  ledger: LinesAllocationLedger,
): RoundTargetConstraint[] {
  const exacts = [
    ledger.zero,
    ...ledger.ranges.flatMap((range) => range.exacts),
  ];
  const exactConstraints = exacts.map(
    ({ probability, ...bucket }): RoundTargetConstraint => {
      const payout = "payout" in bucket ? bucket.payout : 0n;
      return {
        scope: { lower: payout, upper: payout },
        metric: "chance",
        relation: "=",
        value: probability,
      };
    },
  );
  return [
    ...exactConstraints,
    ...ledger.ranges.flatMap(
      ({ remainder, exacts }): RoundTargetConstraint[] => {
        const scope = {
          lower: remainder.lower,
          upper: remainder.includesUpper
            ? remainder.upper
            : remainder.upper - 1n,
          exclude: exacts.map(({ payout }) => payout),
        };
        const chance: RoundTargetConstraint = {
          scope,
          metric: "chance",
          relation: "=",
          value: remainder.probability,
        };
        return remainder.contribution
          ? [
              chance,
              {
                scope,
                metric: "payout",
                relation: "=",
                value: remainder.contribution,
              },
            ]
          : [chance];
      },
    ),
  ];
}

export function reconcileRoundTargets(
  rounds: readonly TargetRound[],
  constraints: readonly RoundTargetConstraint[],
  wagerCost: bigint = wager,
) {
  return solveRoundWeights(rounds.length, [
    { coefficients: rounds.map(() => one), relation: "=", value: one },
    ...constraints.map(({ scope, metric, relation, value }) => ({
      coefficients: rounds.map((round) =>
        matchesRound(round, scope)
          ? metricValue(round, metric, wagerCost)
          : zero,
      ),
      relation,
      value,
    })),
  ]);
}

export function equalRoundWeights(rounds: readonly TargetRound[]) {
  return rounds.map(() => fraction(1n, BigInt(rounds.length)));
}

type WeightedRound = { round: TargetRound; weight: AllocationFraction };

function groupRounds<Key>(
  rows: readonly WeightedRound[],
  keyOf: (row: WeightedRound) => Key,
) {
  const groups = new Map<Key, WeightedRound[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

function total(
  rows: readonly WeightedRound[],
  metric: RoundMetric,
  wagerCost: bigint,
) {
  return rows.reduce(
    (value, { round, weight }) =>
      sum(value, product(weight, metricValue(round, metric, wagerCost))),
    zero,
  );
}

function metrics(rows: readonly WeightedRound[], wagerCost: bigint) {
  const chance = total(rows, "chance", wagerCost);
  const payout = total(rows, "payout", wagerCost);
  return {
    chance,
    payout,
    mean: chance.numerator > 0n ? quotient(payout, chance) : null,
  };
}

export function partitionRounds(
  rounds: readonly TargetRound[],
  weights: readonly AllocationFraction[],
  wagerCost: bigint = wager,
) {
  const rows = rounds.map((round, index) => ({
    round,
    weight: weights[index] ?? zero,
  }));
  const visits = total(rows, "visits", wagerCost);
  const bonus = total(rows, "bonus", wagerCost);
  const { payout } = metrics(rows, wagerCost);
  const secondMoment = total(rows, "secondMoment", wagerCost);
  const squaredMean = product(payout, payout);
  const payouts = [
    ...groupRounds(rows, ({ round }) => round.base + round.bonus),
  ]
    .sort(([a], [b]) => (a < b ? -1 : Number(a > b)))
    .map(([amount, group]) => ({
      amount,
      ...metrics(group, wagerCost),
      compositions: [
        ...groupRounds(group, ({ round }) => composition(round)),
      ].map(([composition, group]) => ({
        composition,
        ...metrics(group, wagerCost),
        patterns: [...groupRounds(group, ({ round }) => round.pattern)]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([pattern, group]) => ({
            pattern,
            label: group[0]?.round.patternLabel ?? pattern,
            ...metrics(group, wagerCost),
            seeds: group.map(({ round }) => round),
          })),
      })),
    }));
  return {
    visits,
    extensions: total(rows, "extensions", wagerCost),
    base: total(rows, "base", wagerCost),
    bonus,
    bonusMean: visits.numerator > 0n ? quotient(bonus, visits) : null,
    payout,
    variance: fraction(
      secondMoment.numerator * squaredMean.denominator -
        squaredMean.numerator * secondMoment.denominator,
      secondMoment.denominator * squaredMean.denominator,
    ),
    payouts,
  };
}
