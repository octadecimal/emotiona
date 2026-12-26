import { describe, expect, it } from "vitest";
import { wagerUnits } from "../model/live-mix-starter";
import { chooseAwards, rarestFirst } from "./award-search";
import type { AwardGoal, AwardGroup } from "./award-search";

const units = (multiple: number) => BigInt(Math.round(multiple * 1e6));

const award = (chance: number, rest: Partial<AwardGroup> = {}): AwardGroup => ({
  initial: wagerUnits,
  step: units(0.1),
  min: units(0.1),
  max: units(1000),
  locked: false,
  hasPreferred: false,
  coeff: chance,
  ...rest,
});

/** Each award wins alone, as often as its coefficient says. */
const goal = (
  groups: readonly AwardGroup[],
  planned: readonly number[],
  rtp: number,
  rest: Partial<AwardGoal> = {},
): AwardGoal => ({
  groups,
  edges: groups.slice(1).map((_, index) => [index, index + 1] as const),
  rows: [],
  patterns: groups.map(({ coeff }, index) => ({
    groups: [index],
    chance: coeff,
  })),
  planned: planned.map((payout) => ({ payout: units(payout), chance: 0.01 })),
  clip: null,
  rtp,
  sigma: null,
  ...rest,
});

const multiples = (values: readonly bigint[]) =>
  values.map((value) => Number(value) / 1e6);

describe("starting from the plan", () => {
  it("puts large payouts on rare awards, as far as the RTP goes", () => {
    const groups = [
      award(0.2, { locked: true }),
      award(0.1),
      award(0.01),
      award(0.002),
    ];
    // 300× takes 0.6 of the RTP. Then 100× no longer fits, nor does 2×.
    const start = rarestFirst(goal(groups, [2, 5, 100, 300], 0.9));
    expect(multiples(start)).toEqual([1, 0.1, 5, 300]);
  });
});

describe("choosing awards", () => {
  it("pays the planned payouts and the RTP from awards that did neither", () => {
    const groups = [award(0.2), award(0.05), award(0.01)];
    const { values, missing } = chooseAwards(goal(groups, [2, 25], 0.96), [
      units(0.7),
      units(6.4),
      units(31.7),
    ]);
    expect(missing).toEqual([]);
    const paid = multiples(values);
    expect(paid).toEqual(expect.arrayContaining([2, 25]));
    const [low = 0, middle = 0, high = 0] = paid;
    expect(0.2 * low + 0.05 * middle + 0.01 * high).toBeCloseTo(0.96, 4);
    expect(low <= middle && middle <= high).toBe(true);
  });

  it("counts awards that win together", () => {
    // Only the two together make 7×, because both stop at 5×.
    const limits = { max: units(5) };
    const groups = [award(0.1, limits), award(0.1, limits)];
    const { values, missing } = chooseAwards(
      goal(groups, [7], 0.7, {
        patterns: [{ groups: [0, 1], chance: 0.1 }],
      }),
      [units(1), units(5)],
    );
    expect(missing).toEqual([]);
    expect(multiples(values).reduce((sum, value) => sum + value, 0)).toBe(7);
  });

  it("keeps locks, limits and steps, and says what stays out of reach", () => {
    const groups = [
      award(0.2, { locked: true, initial: units(1.3) }),
      award(0.05, { min: units(4), max: units(8) }),
      award(0.01, { step: units(5), min: units(5) }),
    ];
    const { values, missing } = chooseAwards(goal(groups, [2, 12, 25], 0.8), [
      units(1.3),
      units(6),
      units(23),
    ]);
    const [locked = 0, limited = 0, stepped = 0] = multiples(values);
    expect(locked).toBe(1.3);
    expect(limited).toBeGreaterThanOrEqual(4);
    expect(limited).toBeLessThanOrEqual(8);
    expect(stepped % 5).toBe(0);
    expect(multiples(missing)).toEqual([2, 12]);
  });

  it("takes a round past the maximum win as the maximum win", () => {
    const groups = [award(0.01, { locked: true, initial: units(80) })];
    const pay = (clip: bigint | null) =>
      chooseAwards(goal(groups, [50], 0.5, { clip }), [units(80)]).missing;
    expect(pay(units(50))).toEqual([]);
    expect(pay(null)).toEqual([units(50)]);
  });
});
