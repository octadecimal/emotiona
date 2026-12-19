import { expect, test } from "vitest";
import { fraction } from "../round-contract/allocation-fraction";
import { feasibilityPlan } from "./feasibility-client";
import { buildAllocationLedger } from "../model/lines-allocation";

test("serializes exact unconditional shares and keeps range remainders separate", () => {
  const ledger = buildAllocationLedger({
    cap: 7_000_000n,
    zero: { share: { kind: "locked", value: fraction(7n, 10n) } },
    ranges: [
      {
        lower: 1n,
        upper: 5_000_000n,
        share: { kind: "locked", value: fraction(0n) },
        exacts: [],
        remainder: { share: { kind: "flexible", value: fraction(1n) } },
      },
      {
        lower: 5_000_000n,
        upper: 7_000_000n,
        share: { kind: "locked", value: fraction(3n, 10n) },
        minima: { grids: 2 },
        exacts: [
          {
            payout: 5_000_000n,
            share: { kind: "locked", value: fraction(1n, 3n) },
            minima: { distinctSeeds: 3 },
          },
        ],
        remainder: {
          share: { kind: "flexible", value: fraction(1n) },
          mean: fraction(6n),
          minima: { patterns: 1 },
        },
      },
    ],
  });
  expect(feasibilityPlan(ledger)).toEqual({
    cap: "7000000",
    hitRate: { numerator: "3", denominator: "10" },
    rtp: { numerator: "17", denominator: "10" },
    exacts: [
      {
        payout: "0",
        probability: { numerator: "7", denominator: "10" },
        minima: {},
      },
      {
        payout: "5000000",
        probability: { numerator: "1", denominator: "10" },
        minima: { distinctSeeds: 3 },
      },
    ],
    ranges: [
      {
        lower: "1",
        upper: "4999999",
        probability: { numerator: "0", denominator: "1" },
        mean: null,
        minima: {},
        rangeMinima: {},
      },
      {
        lower: "5000000",
        upper: "7000000",
        probability: { numerator: "1", denominator: "5" },
        mean: { numerator: "6", denominator: "1" },
        minima: { patterns: 1 },
        rangeMinima: { grids: 2 },
      },
    ],
  });
});
