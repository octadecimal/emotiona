import { expect, test } from "vitest";
import { buildAllocationLedger } from "./lines-allocation";
import { starterMix } from "./live-mix-starter";
import { maxAssistedSeeds, selectRetainedSeeds } from "./round-run-evidence";

function bucket(payout: string, ordinals: number[]) {
  return {
    payout,
    outcomes: ordinals.map((index) => ({
      payout,
      seed: Array.from({ length: 32 }, (_, byte) => (byte === 31 ? index : 0)),
    })),
  };
}

test("replays rare payout buckets before spending the bounded budget on common variants", () => {
  const ledger = buildAllocationLedger(starterMix);
  const sample = selectRetainedSeeds(
    {
      pool: {
        buckets: [
          bucket(
            "200000",
            Array.from({ length: 40 }, (_, index) => index),
          ),
          bucket("100000000", [42]),
          bucket("4999000000", [44]),
        ],
      },
    },
    ledger,
  );
  expect(sample.eligibleCount).toBe(41);
  expect(sample.seeds).toHaveLength(maxAssistedSeeds);
  expect(sample.seeds.slice(0, 2).map(({ payout }) => payout)).toEqual([
    200_000n,
    100_000_000n,
  ]);
  expect(sample.seeds.some(({ seed }) => seed.endsWith("2c"))).toBe(false);
});

test("rejects duplicated retained seed identities across payout buckets", () => {
  expect(() =>
    selectRetainedSeeds(
      { pool: { buckets: [bucket("200000", [1]), bucket("100000000", [1])] } },
      buildAllocationLedger(starterMix),
    ),
  ).toThrow("invalid generation evidence");
});
