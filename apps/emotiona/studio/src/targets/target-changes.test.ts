import { describe, expect, it } from "vitest";
import type { LinesAllocationInput } from "../model/lines-allocation";
import {
  buildVolatilityMix,
  detectVolatilityProfile,
} from "../model/volatility-profiles";
import {
  fraction,
  type AllocationFraction,
} from "../round-contract/allocation-fraction";
import { profileMix, rtpMix } from "./target-changes";

const wager = 1_000_000n;
const percent = (value: bigint) => fraction(value, 100n);

/**
 * A Low game as Studio saved it when Low still planned 0.75×. Its two smallest
 * payouts shared their range evenly, and those payouts' mean set how much an
 * RTP other than 96% moved between ranges.
 */
function earlierLow(rtp: bigint): LinesAllocationInput {
  const low = buildVolatilityMix("low", percent(96n));
  // A point of RTP moves between ranges of mean 0.625× and 7.5×.
  const moved = 16n * (rtp - 96n);
  const mass = (basis: bigint, change: bigint) =>
    fraction(basis * 11n + change * 10n, 110_000n);
  return {
    ...low,
    ranges: low.ranges.map((range, index) => {
      if (index === 2)
        return {
          ...range,
          share: { ...range.share, value: mass(400n, moved) },
        };
      if (index !== 0) return range;
      return {
        ...range,
        share: { ...range.share, value: mass(1600n, -moved) },
        exacts: range.exacts.map((exact, place) => ({
          ...exact,
          payout: place === 0 ? 500_000n : 750_000n,
          share: { ...exact.share, value: fraction(1n, 2n) },
        })),
      };
    }),
  };
}

const current = (mix: LinesAllocationInput, rtp: AllocationFraction) => ({
  mix,
  wager,
  naturalLimit: false,
  contribution: rtp,
  activeProfile: detectVolatilityProfile(mix),
});

describe("a game saved when Low planned 0.75×", () => {
  it.each([92, 94, 96, 98])("still counts as Low at %i%% RTP", (rtp) => {
    expect(detectVolatilityProfile(earlierLow(BigInt(rtp)))).toBe("low");
  });

  it("doesn't count as Low once a payout is changed", () => {
    const mix = earlierLow(96n);
    const [first, ...rest] = mix.ranges;
    if (!first) throw new Error("No range.");
    const exacts = first.exacts.map((exact) => ({
      ...exact,
      payout: exact.payout === 750_000n ? 800_000n : exact.payout,
    }));
    expect(
      detectVolatilityProfile({
        ...mix,
        ranges: [{ ...first, exacts }, ...rest],
      }),
    ).toBeNull();
  });

  it("gets today's Low with another RTP", () => {
    const change = rtpMix(current(earlierLow(96n), percent(96n)), percent(94n));
    expect(change).toEqual(buildVolatilityMix("low", percent(94n)));
  });

  it("gets today's Low when Low is picked again", () => {
    const change = profileMix(current(earlierLow(96n), percent(96n)), "low");
    expect(change?.mix).toEqual(buildVolatilityMix("low", percent(96n)));
  });

  it("leaves today's Low alone when it is picked again", () => {
    const low = buildVolatilityMix("low", percent(96n));
    expect(profileMix(current(low, percent(96n)), "low")).toBeNull();
  });
});
