import { describe, expect, it } from "vitest";
import {
  buildAllocationLedger,
  classifyPayout,
  diversityShortfalls,
  type AllocationShare,
  type LinesAllocationInput,
} from "./lines-allocation";

const x = 1_000_000n;
const fraction = (numerator: bigint, denominator = 1n) => ({
  numerator,
  denominator,
});
const flexible = (numerator: bigint, denominator = 1n) => ({
  kind: "flexible" as const,
  value: fraction(numerator, denominator),
});
const locked = (numerator: bigint, denominator = 1n) => ({
  kind: "locked" as const,
  value: fraction(numerator, denominator),
});
const range = (
  lower: bigint,
  upper: bigint,
  share: AllocationShare = flexible(1n),
) => ({
  lower,
  upper,
  share,
  remainder: { share: flexible(1n) },
  exacts: [],
});

// Positive intervals from the published six-range example with a 5,000× test cap.
const positiveRanges = [
  [1n, x, 1500n, 2n, 5n],
  [x, 5n * x, 1700n, 2n, 1n],
  [5n * x, 20n * x, 250n, 10n, 1n],
  [20n * x, 100n * x, 45n, 40n, 1n],
  [100n * x, 5000n * x, 5n, 260n, 1n],
] as const;

describe("Lines allocation ledger", () => {
  it("reproduces the six published ranges at exactly 96% RTP", () => {
    const ledger = buildAllocationLedger({
      cap: 5000n * x,
      zero: { share: flexible(65n, 100n) },
      ranges: positiveRanges.map(([lower, upper, share, mean, divisor]) => ({
        ...range(lower, upper, flexible(share, 10000n)),
        remainder: { share: flexible(1n), mean: fraction(mean, divisor) },
      })),
    });

    expect(ledger).toMatchObject({
      mean: fraction(24n, 25n),
      contribution: fraction(24n, 25n),
      unresolved: fraction(0n),
      zero: { probability: fraction(13n, 20n), contribution: fraction(0n) },
    });
    expect(ledger.ranges.map(({ contribution }) => contribution)).toEqual([
      fraction(3n, 50n),
      fraction(17n, 50n),
      fraction(1n, 4n),
      fraction(9n, 50n),
      fraction(13n, 100n),
    ]);
  });

  it("routes boundaries and carves an exact key out of the range remainder", () => {
    const ledger = buildAllocationLedger({
      cap: 5n * x,
      zero: { share: locked(1n, 2n) },
      ranges: [
        range(1n, x, flexible(0n)),
        {
          ...range(x, 5n * x),
          exacts: [{ payout: 2n * x, share: locked(1n, 4n) }],
          remainder: { share: flexible(1n), mean: fraction(3n) },
        },
      ],
    });

    expect(classifyPayout(ledger, 0n)).toMatchObject({ kind: "zero" });
    expect(classifyPayout(ledger, x - 1n)).toMatchObject({
      kind: "remainder",
      lower: 1n,
    });
    expect(classifyPayout(ledger, x)).toMatchObject({
      kind: "remainder",
      lower: x,
    });
    expect(classifyPayout(ledger, 2n * x)).toMatchObject({
      kind: "exact",
      probability: fraction(1n, 8n),
      contribution: fraction(1n, 4n),
    });
    expect(classifyPayout(ledger, 5n * x)).toMatchObject({
      kind: "remainder",
      probability: fraction(3n, 8n),
    });
    expect(() => classifyPayout(ledger, 5n * x + 1n)).toThrow();
    expect(ledger.contribution).toEqual(fraction(11n, 8n));
  });

  it("allocates after locks in proportion to flexible siblings without rounding", () => {
    const ledger = buildAllocationLedger({
      cap: 5n * x,
      zero: { share: locked(3n, 7n) },
      ranges: [
        {
          ...range(1n, x, flexible(1n, 7n)),
          exacts: [
            { payout: 250_000n, share: locked(1n, 6n) },
            { payout: 500_000n, share: flexible(1n, 4n) },
          ],
          remainder: { share: flexible(1n, 2n) },
        },
        range(x, 5n * x, flexible(2n, 7n)),
      ],
    });
    expect(ledger.ranges).toMatchObject([
      {
        probability: fraction(4n, 21n),
        exacts: [
          { probability: fraction(2n, 63n) },
          { probability: fraction(10n, 189n) },
        ],
        remainder: { probability: fraction(20n, 189n) },
      },
      { probability: fraction(8n, 21n) },
    ]);
  });

  it("leaves pinned 100% intact and gives zero-mass buckets no mean", () => {
    const ledger = buildAllocationLedger({
      cap: x,
      zero: { share: locked(1n) },
      ranges: [range(1n, x)],
    });
    expect(ledger).toMatchObject({
      unresolved: fraction(0n),
      zero: { probability: fraction(1n), mean: fraction(0n) },
      ranges: [
        {
          probability: fraction(0n),
          mean: null,
          contribution: fraction(0n),
        },
      ],
    });
  });

  it("allows a zero cap with only the zero leaf", () => {
    const ledger = buildAllocationLedger({
      cap: 0n,
      zero: { share: flexible(1n) },
      ranges: [],
    });
    expect(ledger).toMatchObject({
      mean: fraction(0n),
      unresolved: fraction(0n),
    });
    expect(classifyPayout(ledger, 0n)).toEqual(ledger.zero);
    expect(() => classifyPayout(ledger, 1n)).toThrow(RangeError);
  });

  it("keeps missing basis visible at both the root and the range", () => {
    const ledger = buildAllocationLedger({
      cap: x,
      zero: { share: locked(1n, 4n) },
      ranges: [
        {
          ...range(1n, x, locked(1n, 2n)),
          remainder: { share: flexible(0n) },
          exacts: [{ payout: x, share: locked(1n, 2n) }],
        },
      ],
    });
    expect(ledger).toMatchObject({
      unallocated: fraction(1n, 4n),
      unresolved: fraction(1n, 2n),
      mean: null,
      contribution: null,
      ranges: [{ unallocated: fraction(1n, 4n), contribution: null }],
    });
  });

  it("infers the only remaining payout after carving out both endpoints", () => {
    const ledger = buildAllocationLedger({
      cap: 3n,
      zero: { share: flexible(0n) },
      ranges: [
        {
          ...range(1n, 3n),
          exacts: [1n, 3n].map((payout) => ({ payout, share: flexible(0n) })),
        },
      ],
    });
    expect(ledger.contribution).toEqual(fraction(1n, 500000n));
  });

  it("rejects unknown requirements instead of dropping them", () => {
    const minima = { grids: 1, distinctSeed: 5 };
    const counts = { grids: 1, distinctSeeds: 0, patterns: 0, experiences: 0 };
    expect(() => diversityShortfalls(minima, counts, "verified")).toThrow(
      RangeError,
    );
    expect(() =>
      buildAllocationLedger({
        cap: 0n,
        zero: { share: flexible(1n), minima },
        ranges: [],
      }),
    ).toThrow(RangeError);
  });

  it("protects shared bucket probabilities from mutation", () => {
    const ledger = buildAllocationLedger({
      cap: 0n,
      zero: { share: flexible(1n) },
      ranges: [],
    });
    expect(Object.isFrozen(classifyPayout(ledger, 0n).probability)).toBe(true);
  });

  it("keeps an unknown positive-mass mean out of the contribution", () => {
    const ledger = buildAllocationLedger({
      cap: x,
      zero: { share: flexible(0n) },
      ranges: [range(1n, x)],
    });
    expect(ledger).toMatchObject({
      unresolved: fraction(0n),
      contribution: null,
      ranges: [{ remainder: { probability: fraction(1n), mean: null } }],
    });
  });

  it("leaves residual unresolved when exact keys exhaust the range", () => {
    const ledger = buildAllocationLedger({
      cap: 2n,
      zero: { share: flexible(0n) },
      ranges: [
        range(1n, 2n, flexible(0n)),
        { ...range(2n, 2n), exacts: [{ payout: 2n, share: locked(1n, 4n) }] },
      ],
    });
    expect(ledger.ranges).toMatchObject([
      { probability: fraction(0n) },
      {
        unallocated: fraction(3n, 4n),
        remainder: { probability: fraction(0n) },
      },
    ]);
    expect(classifyPayout(ledger, 2n)).toMatchObject({
      kind: "exact",
      mean: fraction(1n, 500_000n),
    });
  });

  it("validates the prior share of an exhausted remainder", () => {
    expect(() =>
      buildAllocationLedger({
        cap: 1n,
        zero: { share: flexible(0n) },
        ranges: [
          {
            ...range(1n, 1n),
            exacts: [{ payout: 1n, share: locked(1n) }],
            remainder: { share: flexible(1n, 0n) },
          },
        ],
      }),
    ).toThrow(RangeError);
  });

  it.each([
    ["no positive ranges", []],
    ["overlapping endpoints", [range(1n, 4n), range(3n, 5n)]],
    ["an uncovered payout", [range(1n, 3n), range(4n, 5n)]],
    ["an empty non-final interval", [range(1n, 1n), range(1n, 5n)]],
    [
      "duplicate exact keys",
      [
        {
          ...range(1n, 5n),
          exacts: [
            { payout: 2n, share: flexible(1n) },
            { payout: 2n, share: flexible(1n) },
          ],
        },
      ],
    ],
    [
      "an exact key on the next interval",
      [
        { ...range(1n, 3n), exacts: [{ payout: 3n, share: flexible(1n) }] },
        range(3n, 5n),
      ],
    ],
    ["excess locked shares", [range(1n, 5n, locked(1n))]],
    [
      "a positive lock on an empty remainder",
      [
        {
          ...range(1n, 5n),
          exacts: [1n, 2n, 3n, 4n, 5n].map((payout) => ({
            payout,
            share: flexible(1n),
          })),
          remainder: { share: locked(1n, 2n) },
        },
      ],
    ],
    [
      "an impossible mean after a carveout",
      [
        {
          ...range(1n, 5n),
          exacts: [{ payout: 1n, share: flexible(1n) }],
          remainder: { share: flexible(1n), mean: fraction(1n, x) },
        },
      ],
    ],
    ["a negative share", [range(1n, 5n, flexible(-1n))]],
    ["a zero denominator", [range(1n, 5n, flexible(1n, 0n))]],
  ] as const)("rejects %s", (_reason, ranges) => {
    expect(() =>
      buildAllocationLedger({
        cap: 5n,
        zero: { share: locked(1n, 4n) },
        ranges,
      }),
    ).toThrow(RangeError);
  });

  it("stores typed minima independently and allows only seed shortfalls in Development", () => {
    const minima = { distinctSeeds: 10, grids: 3, patterns: 2, experiences: 4 };
    const ledger = buildAllocationLedger({
      cap: x,
      zero: { share: flexible(0n) },
      ranges: [{ ...range(1n, x), minima }],
    });
    expect(ledger.ranges).toMatchObject([
      { minima, probability: fraction(1n) },
    ]);
    const observed = {
      distinctSeeds: 7,
      grids: 1,
      patterns: 1,
      experiences: 1,
    };
    expect(diversityShortfalls(minima, observed, "development")).toEqual([
      { kind: "distinctSeeds", required: 10, observed: 7, blocking: false },
      { kind: "grids", required: 3, observed: 1, blocking: true },
      { kind: "patterns", required: 2, observed: 1, blocking: true },
      { kind: "experiences", required: 4, observed: 1, blocking: true },
    ]);
    expect(diversityShortfalls(minima, observed, "verified")[0]).toMatchObject({
      kind: "distinctSeeds",
      blocking: true,
    });
    expect(diversityShortfalls(minima, minima, "verified")).toEqual([]);
    expect(() =>
      buildAllocationLedger({
        cap: x,
        zero: { share: flexible(1n), minima: { patterns: 1.5 } },
        ranges: [range(1n, x)],
      }),
    ).toThrow(RangeError);
  });

  it("normalizes exact and remainder RTP contributions by alternate wager cost while keeping payouts and means in 1× base multiples", () => {
    const buyWager = 100n * x;
    const anteWager = 1_250_000n;

    // 100× Buy Bonus: 50% at 40× base + 50% at 152× base => E[payout] = 96× base => 96% RTP!
    const buyInput: LinesAllocationInput = {
      cap: 500n * x,
      zero: { share: locked(0n) },
      ranges: [
        {
          lower: 1n,
          upper: 100n * x,
          share: flexible(1n, 2n),
          exacts: [{ payout: 40n * x, share: flexible(1n) }],
          remainder: { share: flexible(0n) },
        },
        {
          lower: 100n * x,
          upper: 500n * x,
          share: flexible(1n, 2n),
          exacts: [{ payout: 152n * x, share: flexible(1n) }],
          remainder: { share: flexible(0n) },
        },
      ],
    };
    const buyLedger = buildAllocationLedger(buyInput, buyWager);
    expect(buyLedger.wager).toBe(buyWager);
    expect(buyLedger.contribution).toEqual(fraction(24n, 25n)); // exact 96% RTP
    expect(buyLedger.mean).toEqual(fraction(96n, 1n)); // 96× base-wager multiple
    expect(buyLedger.ranges[0]?.exacts[0]?.payout).toBe(40n * x);
    expect(buyLedger.ranges[0]?.exacts[0]?.mean).toEqual(fraction(40n, 1n));
    expect(buyLedger.ranges[0]?.exacts[0]?.contribution).toEqual(
      fraction(1n, 5n),
    ); // 0.5 * 40 / 100 = 20%
    expect(buyLedger.ranges[1]?.exacts[0]?.contribution).toEqual(
      fraction(19n, 25n),
    ); // 0.5 * 152 / 100 = 76%

    // 1.25× Ante Bet with remainder mean in 1× base-wager multiples:
    // 50% at 0×, 50% in [1×, 5×] with remainder mean 2.4× base => E[payout]/1.25 = (0.5 * 2.4) / 1.25 = 96% RTP!
    const anteLedger = buildAllocationLedger(
      {
        cap: 5n * x,
        zero: { share: locked(1n, 2n) },
        ranges: [
          {
            lower: 1n,
            upper: 5n * x,
            share: flexible(1n),
            exacts: [],
            remainder: { share: flexible(1n), mean: fraction(12n, 5n) },
          },
        ],
      },
      anteWager,
    );
    expect(anteLedger.wager).toBe(anteWager);
    expect(anteLedger.contribution).toEqual(fraction(24n, 25n));
    expect(anteLedger.ranges[0]?.remainder.mean).toEqual(fraction(12n, 5n));
    expect(() => buildAllocationLedger(buyInput, 0n)).toThrow(RangeError);
  });
});
