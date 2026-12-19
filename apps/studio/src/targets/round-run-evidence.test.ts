import { expect, test } from "vitest";
import { buildAllocationLedger } from "../model/lines-allocation";
import { fraction } from "../round-contract/allocation-fraction";
import { share, starterMix } from "../model/live-mix-starter";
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

test("prioritizes an above-range retained return under the natural limit", () => {
  const ledger = buildAllocationLedger(starterMix);
  const above = ledger.cap + 1n;
  const result = {
    pool: { buckets: [bucket("200000", [0]), bucket(above.toString(), [1])] },
  };
  expect(() => selectRetainedSeeds(result, ledger)).toThrow(
    "invalid generation evidence",
  );
  expect(
    selectRetainedSeeds(result, ledger, true).seeds.map(({ payout }) => payout),
  ).toEqual([above, 200_000n]);
});

test("distinguishes a positive payout omitted by the replay limit from one absent in the retained pool", () => {
  const payouts = Array.from({ length: 34 }, (_, index) => BigInt(index + 1));
  const ledger = buildAllocationLedger({
    cap: 100n,
    zero: { share: share(fraction(0n), "locked") },
    ranges: [
      {
        lower: 1n,
        upper: 100n,
        share: share(fraction(1n), "locked"),
        exacts: payouts.map((payout) => ({
          payout,
          share: share(fraction(1n)),
        })),
        remainder: { share: share(fraction(0n)) },
      },
    ],
  });
  const sample = selectRetainedSeeds(
    {
      pool: {
        buckets: payouts
          .slice(0, 33)
          .map((payout, index) => bucket(String(payout), [index])),
      },
    },
    ledger,
  );
  expect(sample.seeds.map(({ payout }) => payout)).toEqual(
    payouts.slice(0, 32),
  );
  expect(sample.eligibleCount).toBe(33);
  expect(sample.omittedScopes).toEqual(["0.000033×"]);
});
