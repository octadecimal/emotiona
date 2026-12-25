import { expect, it } from "vitest";
import {
  checkpoints,
  describeSession,
  describeSessions,
  readSampleDraw,
} from "./sampling";

const draws = [0, 4, 0, 0.5, 1, 0, 5, 0].map((award, index) => ({
  payout: BigInt(award * 1_000_000),
  featureEntries: index === 1 ? 2 : 0,
}));

it("keeps the original round sequence and measures drawdown from its high-water mark", () => {
  const session = describeSession(draws, 1);
  expect(session.path).toEqual([
    0n,
    -1_000_000n,
    2_000_000n,
    1_000_000n,
    500_000n,
    500_000n,
    -500_000n,
    3_500_000n,
    2_500_000n,
  ]);
  expect(session).toMatchObject({
    net: 2_500_000n,
    drawdown: 2_500_000n,
    longestLoss: 2,
    longestWin: 1,
    largest: 5_000_000n,
    featureRounds: 1,
    featureEntries: 2,
    total: 10_500_000n,
  });
  expect(session.draws).toEqual(draws);
});

it("ranks sessions by exact ending return with stable ties", () => {
  const sessions = describeSessions(draws, 2);
  expect(sessions.ranked.map(({ id }) => id)).toEqual([2, 3, 1, 4]);
  expect(sessions.ahead).toBe(2);
  expect(sessions.total).toBe(10_500_000n);
  expect(
    describeSessions(draws, 1)
      .ranked.slice(0, 4)
      .map(({ id }) => id),
  ).toEqual([1, 3, 6, 8]);
});

it("uses cumulative observations and unbiased sample variance in the RTP standard error", () => {
  const sample = [0n, 2_000_000n, 0n, 2_000_000n].map((payout) => ({
    payout,
    featureEntries: 0,
  }));
  const [first, last] = checkpoints(sample, [2, 4]);
  expect(first).toMatchObject({ rounds: 2, mean: 1, standardError: 1 });
  expect(last?.mean).toBe(1);
  expect(last?.standardError).toBeCloseTo(Math.sqrt(1 / 3));
  expect(last?.halfWidth).toBeCloseTo(1.96 * Math.sqrt(1 / 3));
  expect(checkpoints(sample.slice(0, 1), [1])[0]?.halfWidth).toBeNull();
  expect(checkpoints([sample[0]!, sample[0]!], [2])[0]?.halfWidth).toBeNull();
});

it("retains small variance when both awards are near the amount limit", () => {
  const sample = [(1n << 64n) - 2n, (1n << 64n) - 1n].map((payout) => ({
    payout,
    featureEntries: 0,
  }));
  expect(checkpoints(sample, [2])[0]?.standardError).toBe(0.0000005);
});

it("keeps wide natural observations and only accepts narrow eligible weighted draws", () => {
  const exact = 2n * ((1n << 64n) - 1n);
  const wide = exact.toString();
  const cap = 5_000_000n;
  const policy = { version: 1, kind: "pool-exclusion" } as const;
  const execution = { cap, policy };
  const draw = {
    payout: wide,
    featureEntries: 0,
    maximumReturn: {
      policy,
      rawAward: wide,
      creditedAward: wide,
      poolEligible: false,
    },
  };
  const natural = readSampleDraw(draw, "natural", execution);
  expect(natural).toMatchObject({
    payout: exact,
    maximumReturn: { rawAward: exact, poolEligible: false },
  });
  expect(describeSession([natural], 1).largest).toBe(exact);
  expect(() => readSampleDraw(draw, "final", execution)).toThrow();
  expect(() =>
    readSampleDraw(draw, "natural", { cap, policy: undefined }),
  ).toThrow();
  expect(() =>
    readSampleDraw({ payout: "0", featureEntries: 0 }, "natural", execution),
  ).toThrow();
  expect(() =>
    readSampleDraw(
      {
        ...draw,
        maximumReturn: {
          ...draw.maximumReturn,
          policy: { ...policy, kind: "natural-limit" },
        },
      },
      "natural",
      execution,
    ),
  ).toThrow();

  const capped = { version: 1, kind: "capped-continuation" } as const;
  expect(
    readSampleDraw(
      {
        ...draw,
        payout: cap.toString(),
        maximumReturn: {
          ...draw.maximumReturn,
          policy: capped,
          poolEligible: true,
          creditedAward: cap.toString(),
        },
      },
      "final",
      { cap, policy: capped },
    ),
  ).toMatchObject({
    payout: cap,
    maximumReturn: { rawAward: exact, creditedAward: cap, poolEligible: true },
  });
});

it("normalizes session bankroll deltas, streaks, and checkpoint RTP against alternate wager cost", () => {
  const buyWager = 100_000_000n;
  const draws = [
    { payout: 50_000_000n, featureEntries: 1 }, // -50× (loss < 100×)
    { payout: 150_000_000n, featureEntries: 1 }, // +50× (profit > 100×)
    { payout: 100_000_000n, featureEntries: 1 }, // 0× (break-even = 100×)
    { payout: 84_000_000n, featureEntries: 1 }, // -16× (loss < 100×)
  ];
  const session = describeSession(draws, 1, buyWager);
  expect(session.path).toEqual([0n, -50_000_000n, 0n, 0n, -16_000_000n]);
  expect(session.net).toBe(-16_000_000n);
  expect(session.total).toBe(384_000_000n);
  expect(session.drawdown).toBe(50_000_000n);
  expect(session.longestLoss).toBe(1);
  expect(session.longestWin).toBe(1);

  const summary = describeSessions(draws, 2, buyWager);
  expect(summary.total).toBe(384_000_000n);
  expect(summary.ahead).toBe(0);

  const points = checkpoints(draws, [2, 4], buyWager);
  expect(points[0]?.mean).toBeCloseTo(1.0, 10);
  expect(points[1]?.mean).toBeCloseTo(0.96, 10);
});
