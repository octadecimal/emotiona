import { describe, expect, it } from "vitest";
import { fraction } from "./allocation-fraction";
import { buildAllocationLedger } from "./lines-allocation";
import type { LinesAllocationInput } from "./lines-allocation";
import { checkedMix, editMix, lockMix, mixHitRate } from "./live-mix";
import { decodeMix } from "./live-mix-draft";
import { share, starterMix, wagerUnits, zero } from "./live-mix-starter";
import type { TargetRequest } from "./round-target-intent";
import { orchardFreeSpins } from "../studio-preview/orchard-free-spins";
import { pocketLines } from "../studio-preview/pocket-lines";
import {
  assertCapFeasible,
  buildDefaultWagerMix,
  buildVolatilityMix,
  detectVolatilityProfile,
  MAX_TARGET_RTP,
  MIN_TARGET_RTP,
  mixVolatilitySigma,
  parseTargetRtpPercent,
  rescaleMixRtp,
  TARGET_RTP_PRESETS,
  VOLATILITY_PROFILES,
} from "./volatility-profiles";
import type { VolatilityProfileId } from "./volatility-profiles";

const PROFILE_IDS: readonly VolatilityProfileId[] = [
  "low",
  "medium",
  "high",
  "extreme",
];

const TEST_RTPS = [
  fraction(92n, 100n),
  fraction(94n, 100n),
  fraction(96n, 100n),
  fraction(98n, 100n),
  fraction(9525n, 10_000n), // 95.25%
] as const;

describe("volatility profiles", () => {
  it("exports the four canonical profiles and 92%–98% RTP presets", () => {
    expect(VOLATILITY_PROFILES.map((p) => p.id)).toEqual([
      "low",
      "medium",
      "high",
      "extreme",
    ]);
    expect(VOLATILITY_PROFILES.map((p) => p.hitRate)).toEqual([
      fraction(44n, 100n),
      fraction(35n, 100n),
      fraction(25n, 100n),
      fraction(16n, 100n),
    ]);
    expect(TARGET_RTP_PRESETS).toEqual([92, 94, 96, 98]);
    expect(MIN_TARGET_RTP).toEqual(fraction(92n, 100n));
    expect(MAX_TARGET_RTP).toEqual(fraction(98n, 100n));
  });

  it("matches Studio's canonical starterMix for Medium at 96% RTP and 5000× cap", () => {
    const built = buildVolatilityMix("medium", fraction(96n, 100n), {
      cap: 5000n * wagerUnits,
    });
    expect(built).toEqual(starterMix);
    expect(detectVolatilityProfile(starterMix)).toBe("medium");
  });

  it("conserves exact BigInt probability, hit rate, and RTP for all 4 profiles across 92%–98% including custom decimals", () => {
    for (const rtp of TEST_RTPS) {
      const sigmas: number[] = [];
      for (const profile of VOLATILITY_PROFILES) {
        const mix = buildVolatilityMix(profile.id, rtp);
        expect(() => checkedMix(mix)).not.toThrow();
        expect(() => decodeMix(mix)).not.toThrow();

        const ledger = buildAllocationLedger(mix);
        expect(ledger.unresolved).toEqual(fraction(0n));
        expect(ledger.contribution).toEqual(rtp);
        expect(mixHitRate(ledger)).toEqual(profile.hitRate);
        expect(mix.zero.share.kind).toBe("locked");
        for (const range of ledger.ranges) {
          expect(range.remainder.probability).toEqual(fraction(0n));
        }

        expect(detectVolatilityProfile(mix)).toBe(profile.id);

        const sigma = mixVolatilitySigma(ledger);
        expect(sigma).not.toBeNull();
        expect(Number.isFinite(sigma)).toBe(true);
        sigmas.push(sigma!);
      }

      // Strictly increasing σ: Low < Medium < High < Extreme
      expect(sigmas[0]!).toBeLessThan(sigmas[1]!);
      expect(sigmas[1]!).toBeLessThan(sigmas[2]!);
      expect(sigmas[2]!).toBeLessThan(sigmas[3]!);
    }
  });

  it("computes exact theoretical volatility σ matching independent derivation and returns null on remainder or unresolved mixes", () => {
    // Independent derivation for starterMix:
    // E[X] = 0.96, E[X^2] = 16.482 => Var = 15.5604 => σ = sqrt(15.5604)
    const starterLedger = buildAllocationLedger(starterMix);
    const sigma = mixVolatilitySigma(starterLedger);
    expect(sigma).not.toBeNull();
    expect(sigma!).toBeCloseTo(Math.sqrt(15.5604), 10);

    // Remainder-bearing mix must return null (never approximate lower bound as exact σ)
    const withRemainder: LinesAllocationInput = {
      cap: 10n * wagerUnits,
      zero: { share: share(fraction(65n, 100n), "locked") },
      ranges: [
        {
          lower: 1n,
          upper: 10n * wagerUnits,
          share: share(fraction(35n, 100n)),
          exacts: [{ payout: wagerUnits, share: share(fraction(5n, 10n)) }],
          remainder: {
            share: share(fraction(5n, 10n)),
            mean: fraction(4485714n, 1_000_000n),
          },
        },
      ],
    };
    const remainderLedger = buildAllocationLedger(withRemainder);
    expect(
      remainderLedger.ranges[0]?.remainder.probability.numerator,
    ).toBeGreaterThan(0n);
    expect(mixVolatilitySigma(remainderLedger)).toBeNull();

    // Unresolved mix (all flexible shares zero with locked < 100%) must return null
    const unresolved: LinesAllocationInput = {
      cap: 10n * wagerUnits,
      zero: { share: share(fraction(65n, 100n), "locked") },
      ranges: [
        {
          lower: 1n,
          upper: 10n * wagerUnits,
          share: share(zero),
          exacts: [{ payout: 2n * wagerUnits, share: share(fraction(1n)) }],
          remainder: { share: share(zero) },
        },
      ],
    };
    const unresolvedLedger = buildAllocationLedger(unresolved);
    expect(unresolvedLedger.unresolved.numerator).toBeGreaterThan(0n);
    expect(mixVolatilitySigma(unresolvedLedger)).toBeNull();
  });

  it("adapts cleanly for low-cap and mid-cap drafts (8×–5000×) while maintaining strict σ ordering", () => {
    const caps = [
      pocketLines.targets.cap, // 8×
      orchardFreeSpins.targets.cap, // 10×
      15n * wagerUnits,
      50n * wagerUnits,
      100n * wagerUnits,
      250n * wagerUnits,
      499n * wagerUnits,
      500n * wagerUnits,
      5000n * wagerUnits,
    ];
    for (const cap of caps) {
      for (const rtp of [
        fraction(92n, 100n),
        fraction(96n, 100n),
        fraction(98n, 100n),
      ]) {
        const sigmas: number[] = [];
        for (const id of PROFILE_IDS) {
          const mix = buildVolatilityMix(id, rtp, { cap });
          const ledger = buildAllocationLedger(mix);
          expect(ledger.cap).toBe(cap);
          expect(ledger.unresolved).toEqual(fraction(0n));
          expect(ledger.contribution).toEqual(rtp);
          expect(mixHitRate(ledger)).toEqual(
            VOLATILITY_PROFILES.find((p) => p.id === id)!.hitRate,
          );
          expect(detectVolatilityProfile(mix)).toBe(id);

          const sigma = mixVolatilitySigma(ledger);
          expect(sigma).not.toBeNull();
          sigmas.push(sigma!);
        }
        expect(sigmas[0]!).toBeLessThan(sigmas[1]!);
        expect(sigmas[1]!).toBeLessThan(sigmas[2]!);
        expect(sigmas[2]!).toBeLessThan(sigmas[3]!);
      }
    }
  });

  it("enforces exact cap feasibility and names the minimum required cap when infeasible", () => {
    // Extreme 16% at 98% RTP requires cap >= 98 / 16 = 6.125×
    expect(() =>
      buildVolatilityMix("extreme", fraction(98n, 100n), {
        cap: 5n * wagerUnits,
      }),
    ).toThrow(/6\.125×/u);

    expect(() =>
      buildVolatilityMix("extreme", fraction(98n, 100n), {
        cap: 6_124_999n,
      }),
    ).toThrow(/6\.125×/u);

    // Exact boundary cap = 6.125× is feasible and puts 100% of hit mass at 6.125×
    const boundary = buildVolatilityMix("extreme", fraction(98n, 100n), {
      cap: 6_125_000n,
    });
    const boundaryLedger = buildAllocationLedger(boundary);
    expect(boundaryLedger.contribution).toEqual(fraction(98n, 100n));
    expect(mixHitRate(boundaryLedger)).toEqual(fraction(16n, 100n));
    expect(boundaryLedger.unresolved).toEqual(fraction(0n));
    const expectedBoundarySigma = Math.sqrt(0.16 * 6.125 * 6.125 - 0.98 * 0.98);
    expect(mixVolatilitySigma(boundaryLedger)!).toBeCloseTo(
      expectedBoundarySigma,
      10,
    );
  });

  it("rejects out-of-range Target RTP values and parses valid decimal percentages", () => {
    expect(() => buildVolatilityMix("medium", fraction(91n, 100n))).toThrow(
      /92%.*98%/u,
    );
    expect(() => buildVolatilityMix("medium", fraction(99n, 100n))).toThrow(
      /92%.*98%/u,
    );
    expect(parseTargetRtpPercent("95.25")).toEqual(fraction(9525n, 10_000n));
    expect(() => parseTargetRtpPercent("91.99")).toThrow(/92%.*98%/u);
    expect(() => parseTargetRtpPercent("98.01")).toThrow(/92%.*98%/u);
  });

  it("preserves existing roundTargets unchanged and rejects when an explicit = bonus constraint exceeds Target RTP", () => {
    const validRoundTargets: readonly TargetRequest[] = [
      {
        label: "1/150 entry chance · 37.5× average",
        constraints: [
          { metric: "visits", relation: "=", value: fraction(1n, 150n) },
          { metric: "bonus", relation: "=", value: fraction(25n, 100n) },
        ],
      },
    ];
    const built = buildVolatilityMix("high", fraction(94n, 100n), {
      cap: 5000n * wagerUnits,
      roundTargets: validRoundTargets,
    });
    expect(built.roundTargets).toEqual(validRoundTargets);

    const tooLargeBonus: readonly TargetRequest[] = [
      {
        label: "Excessive feature bonus",
        constraints: [
          { metric: "bonus", relation: "=", value: fraction(95n, 100n) },
        ],
      },
    ];
    expect(() =>
      buildVolatilityMix("medium", fraction(92n, 100n), {
        cap: 5000n * wagerUnits,
        roundTargets: tooLargeBonus,
      }),
    ).toThrow(/bonus|feature/iu);

    const baseWithTooLargeBonus: LinesAllocationInput = {
      ...starterMix,
      roundTargets: tooLargeBonus,
    };
    expect(() =>
      rescaleMixRtp(baseWithTooLargeBonus, fraction(94n, 100n)),
    ).toThrow(/bonus|feature/iu);
    expect(
      rescaleMixRtp(baseWithTooLargeBonus, fraction(96n, 100n)).roundTargets,
    ).toEqual(tooLargeBonus);
  });

  it("detects custom mixes as null while recognizing canonical profiles", () => {
    expect(detectVolatilityProfile(orchardFreeSpins.targets)).toBeNull();
    const edited = editMix(
      starterMix,
      { range: 1, payout: 2n * wagerUnits },
      "chance",
      fraction(8n, 100n),
    );
    expect(detectVolatilityProfile(edited)).toBeNull();
  });

  it("rescales Target RTP on custom mixes while preserving hit rate, locks, seeds, and roundTargets", () => {
    const roundTargets: readonly TargetRequest[] = [
      {
        label: "Feature target",
        constraints: [
          { metric: "bonus", relation: "=", value: fraction(20n, 100n) },
        ],
      },
    ];
    const custom: LinesAllocationInput = {
      ...editMix(
        starterMix,
        { range: 1, payout: 2n * wagerUnits },
        "chance",
        fraction(8n, 100n),
      ),
      roundTargets,
    };
    const customLedger = buildAllocationLedger(custom);
    expect(detectVolatilityProfile(custom)).toBeNull();

    const down = rescaleMixRtp(custom, fraction(92n, 100n));
    const downLedger = buildAllocationLedger(down);
    expect(downLedger.unresolved).toEqual(fraction(0n));
    expect(downLedger.contribution).toEqual(fraction(92n, 100n));
    expect(mixHitRate(downLedger)).toEqual(mixHitRate(customLedger));
    // Locked top range (range 4) stays locked at exact prior probability
    expect(downLedger.ranges[4]?.probability).toEqual(
      customLedger.ranges[4]?.probability,
    );
    expect(down.ranges[4]?.share.kind).toBe("locked");
    expect(down.roundTargets).toEqual(roundTargets);
    expect(down.ranges[1]?.minima?.distinctSeeds).toBe(72);

    const up = rescaleMixRtp(custom, fraction(98n, 100n));
    const upLedger = buildAllocationLedger(up);
    expect(upLedger.unresolved).toEqual(fraction(0n));
    expect(upLedger.contribution).toEqual(fraction(98n, 100n));
    expect(mixHitRate(upLedger)).toEqual(mixHitRate(customLedger));
    expect(upLedger.ranges[4]?.probability).toEqual(
      customLedger.ranges[4]?.probability,
    );
  });

  it("throws an actionable RangeError when locks prevent rescaleMixRtp from reaching the requested RTP", () => {
    // Lock all positive ranges (range 4 is already locked in starterMix)
    const allLocked = [0, 1, 2, 3].reduce(
      (mix, range) => lockMix(mix, { range }),
      starterMix,
    );
    expect(() => rescaleMixRtp(allLocked, fraction(94n, 100n))).toThrow(
      /Unlock/u,
    );

    // Lock the high-mean ranges (2 and 3; 4 is already locked), leaving only ranges 0 (0.4x) and 1 (2.0x)
    // Max reachable RTP with remaining mass 32% all in range 1 (2.0x) = 64% + locked(56%) = 120% (feasible up),
    // but if we lock range 0, 1, 2 (leaving only range 3 at 25x), only 1 flexible range remains so RTP is pinned!
    const singleFlexible = [0, 1, 2].reduce(
      (mix, range) => lockMix(mix, { range }),
      starterMix,
    );
    expect(() => rescaleMixRtp(singleFlexible, fraction(98n, 100n))).toThrow(
      /Unlock/u,
    );
    expect(() => rescaleMixRtp(singleFlexible, fraction(92n, 100n))).toThrow(
      /Unlock/u,
    );
  });

  it("enforces exact cap * hitRate >= targetRtp * wager and rejects 50× cap on 100× Buy Bonus at 96% RTP", () => {
    const buyWager = 100n * wagerUnits;
    const lowCap = 50n * wagerUnits;
    const rtp96 = fraction(96n, 100n);

    expect(() =>
      assertCapFeasible(lowCap, fraction(1n, 1n), rtp96, "Buy Bonus", buyWager),
    ).toThrow(/requires a payout cap of at least 96× \(active cap is 50×\)/u);

    expect(() => buildDefaultWagerMix(lowCap, buyWager, rtp96)).toThrow(
      /requires a payout cap of at least .* \(active cap is 50×\)/u,
    );

    expect(() =>
      buildVolatilityMix("medium", rtp96, { cap: lowCap, wager: buyWager }),
    ).toThrow(/requires a payout cap of at least .* \(active cap is 50×\)/u);

    // Skipped under NaturalLimit
    expect(() =>
      assertCapFeasible(
        lowCap,
        fraction(1n, 1n),
        rtp96,
        "Buy Bonus",
        buyWager,
        true,
      ),
    ).not.toThrow();
  });

  it("builds valid cost-scaled Buy Bonus and Ante Bet mixes with exact RTP, rescaling, and return-on-wager sigma", () => {
    const buyWager = 100n * wagerUnits;
    const anteWager = 1_250_000n;
    const cap = 5000n * wagerUnits;
    const rtp96 = fraction(96n, 100n);

    const buyMix = buildDefaultWagerMix(cap, buyWager, rtp96);
    const buyLedger = buildAllocationLedger(buyMix, buyWager);
    expect(buyLedger.wager).toBe(buyWager);
    expect(buyLedger.unresolved).toEqual(fraction(0n));
    expect(buyLedger.contribution).toEqual(rtp96);
    expect(mixHitRate(buyLedger)).toEqual(fraction(95n, 100n));
    const buySigma = mixVolatilitySigma(buyLedger);
    expect(buySigma).not.toBeNull();
    expect(buySigma!).toBeGreaterThan(0);

    // Rescale Buy Bonus mix to 94% RTP preserving exact hit rate and wager normalization
    const buy94 = rescaleMixRtp(buyMix, fraction(94n, 100n), buyWager);
    const buy94Ledger = buildAllocationLedger(buy94, buyWager);
    expect(buy94Ledger.contribution).toEqual(fraction(94n, 100n));
    expect(mixHitRate(buy94Ledger)).toEqual(fraction(95n, 100n));

    // Edit Buy Bonus mix by chance and preserve 96% RTP
    const editedBuy = editMix(
      buyMix,
      { range: 1 },
      "chance",
      fraction(25n, 100n),
      buyWager,
    );
    expect(buildAllocationLedger(editedBuy, buyWager).contribution).toEqual(
      rtp96,
    );

    // Ante Bet 1.25× cost-scaled default mix
    const anteMix = buildDefaultWagerMix(cap, anteWager, rtp96);
    const anteLedger = buildAllocationLedger(anteMix, anteWager);
    expect(anteLedger.contribution).toEqual(rtp96);
    expect(mixVolatilitySigma(anteLedger)).not.toBeNull();
  });

  it("asks for seeds only from payout ranges that carry probability", () => {
    const rtp96 = fraction(96n, 100n);
    for (const cost of [5n, 20n, 80n, 100n, 500n]) {
      const wager = cost * wagerUnits;
      const mixes = [
        buildDefaultWagerMix(5000n * wagerUnits, wager, rtp96),
        ...PROFILE_IDS.map((id) =>
          buildVolatilityMix(id, rtp96, { cap: 5000n * wagerUnits, wager }),
        ),
      ];
      for (const mix of mixes) {
        for (const { probability, minima } of buildAllocationLedger(mix, wager)
          .ranges) {
          // The service rejects a seed minimum on an unreachable range.
          expect((minima.distinctSeeds ?? 0) > 0).toBe(
            probability.numerator > 0n,
          );
        }
      }
    }
  });
});
