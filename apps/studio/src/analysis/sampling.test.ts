import { expect, it } from "vitest";
import { checkpoints, describeSession, describeSessions } from "./sampling";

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
