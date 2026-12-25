import { expect, test } from "vitest";
import { fraction } from "../round-contract/allocation-fraction";
import {
  mixConstraints,
  partitionRounds,
  reconcileRoundTargets,
} from "./round-partitions";
import type { TargetRound } from "./round-partitions";
import { buildAllocationLedger } from "./lines-allocation";

const rounds: TargetRound[] = [
  {
    seed: "0",
    base: 0n,
    bonus: 0n,
    visits: 0,
    extensions: 0,
    pattern: "No credited wins",
    tags: [],
  },
  {
    seed: "1",
    base: 2_000_000n,
    bonus: 37_500_000n,
    visits: 1,
    extensions: 1,
    pattern: "Base Star → Free Spins A",
    tags: ["star", "a"],
  },
];

test("reconciles one visit per 150 rounds at 37.5× with mixed wins and one extension", () => {
  const result = reconcileRoundTargets(rounds, [
    { metric: "visits", relation: "=", value: fraction(1n, 150n) },
    { metric: "bonus", relation: "=", value: fraction(1n, 4n) },
    { metric: "extensions", relation: "=", value: fraction(1n, 150n) },
    { metric: "payout", relation: "=", value: fraction(79n, 300n) },
    { metric: "secondMoment", relation: "=", value: fraction(6241n, 600n) },
    {
      scope: { lower: 39_500_000n },
      metric: "chance",
      relation: ">=",
      value: fraction(1n, 150n),
    },
  ]);
  expect(result).toEqual({
    kind: "feasible",
    weights: [fraction(149n, 150n), fraction(1n, 150n)],
  });
  if (result.kind !== "feasible") throw new Error("Expected a feasible mix");
  const partition = partitionRounds(rounds, result.weights);
  expect(partition.bonus).toEqual(fraction(1n, 4n));
  expect(partition.bonusMean).toEqual(fraction(75n, 2n));
  expect(partition.base).toEqual(fraction(1n, 75n));
  expect(
    partition.payouts.map(({ compositions }) =>
      compositions.map(({ composition }) => composition),
    ),
  ).toEqual([["none"], ["mixed"]]);
  expect(partition.payouts[1]?.compositions[0]?.patterns[0]?.seeds).toEqual([
    rounds[1],
  ]);
});

test("rejects intersecting chance, contribution and pattern targets even when each is individually possible", () => {
  const constraints = [
    { metric: "bonus", relation: "=", value: fraction(1n, 4n) },
    {
      scope: { tags: ["a", "star"] },
      metric: "chance",
      relation: ">=",
      value: fraction(1n, 20n),
    },
  ] as const;
  for (const constraint of constraints) {
    expect(reconcileRoundTargets(rounds, [constraint]).kind).toBe("feasible");
  }
  expect(reconcileRoundTargets(rounds, constraints).kind).toBe("infeasible");
});

test("does not show a conditional mean for zero mass", () => {
  const partition = partitionRounds(rounds, [fraction(1n), fraction(0n)]);
  expect(partition.bonusMean).toBeNull();
  expect(partition.payouts[1]?.mean).toBeNull();
});

test("reconciles the active mix's zero, exact leaf and range remainder without counting the exact twice", () => {
  const ledger = buildAllocationLedger({
    cap: 50_000_000n,
    zero: { share: { kind: "locked", value: fraction(1n, 2n) } },
    ranges: [
      {
        lower: 1n,
        upper: 50_000_000n,
        share: { kind: "locked", value: fraction(1n, 2n) },
        exacts: [
          {
            payout: 39_500_000n,
            share: { kind: "locked", value: fraction(1n, 3n) },
          },
        ],
        remainder: {
          share: { kind: "locked", value: fraction(2n, 3n) },
          mean: fraction(2n),
        },
      },
    ],
  });
  const baseOnly: TargetRound = {
    seed: "2",
    base: 2_000_000n,
    bonus: 0n,
    visits: 0,
    extensions: 0,
    pattern: "Base Star",
    tags: ["star"],
  };
  const result = reconcileRoundTargets(
    [...rounds, baseOnly],
    mixConstraints(ledger),
  );
  expect(result).toEqual({
    kind: "feasible",
    weights: [fraction(1n, 2n), fraction(1n, 6n), fraction(1n, 3n)],
  });
  expect(reconcileRoundTargets(rounds, mixConstraints(ledger)).kind).toBe(
    "infeasible",
  );
});
