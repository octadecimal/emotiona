import { classicWinRules } from "../round-contract/win-rules";
import { fraction } from "../round-contract/allocation-fraction";
import { share, wagerUnits, zero } from "./live-mix-starter";
import type {
  LinesAllocationInput,
  PayoutRangeInput,
} from "./lines-allocation";
import type { LinesDraft } from "./lines-draft";
import { orchardLines } from "./lines-starter";

const awardSchedule: Readonly<
  Record<string, readonly [string, string, string]>
> = {
  cherry: ["0.5", "1", "1.5"],
  lemon: ["1", "1.5", "2"],
  bell: ["2", "2.5", "3"],
  star: ["1", "1.5", "2"],
  diamond: ["2", "2.5", "3"],
  seven: ["2", "3", "3.5"],
};

function plannedRange(
  lower: bigint,
  upper: bigint,
  pays: readonly (readonly [bigint, bigint])[],
  distinctSeeds: number,
  locked = false,
): PayoutRangeInput {
  const mass = pays.reduce((total, [, weight]) => total + weight, 0n);
  return {
    lower,
    upper,
    share: share(fraction(mass, 10_000n), locked ? "locked" : "flexible"),
    minima: { distinctSeeds },
    exacts: pays.map(([payout, weight]) => ({
      payout,
      share: share(fraction(weight, mass)),
    })),
    remainder: { share: share(zero) },
  };
}

// Multi-spin Free Spins uses seeded feasibility (`NaturalSupport::Seeded`) even
// under `enumerationLimit: 10_000`, because total round payouts span variable
// spin chains. Authoring explicit exact targets (`remainder: 0`) ensures
// freezing never blocks on 64-seed evidence while every positive bucket stays
// well above 4% natural probability for 512/512 per-bucket Preview generation.
//
// Targets sum to 100% probability, 35% hit rate, and exact 96.00% RTP:
// - 0x:   65.0% (no win)                       ->  0.00% RTP, floor 40
// - 0.5x: 12.0% (small line wins)              ->  6.00% RTP, floor 8
// - 1x:    8.0% (even-money line/combo wins)   ->  8.00% RTP, floor 8
// - 2x:    8.5% (mid-tier line/feature wins)   -> 17.00% RTP, floor 8
// - 10x:   6.5% (Free Spins-only cap tier)     -> 65.00% RTP, floor 6
// Total retainedOutcomesFloor = 70 <= 512.
const orchardFreeSpinsTargets: LinesAllocationInput = {
  cap: 10n * wagerUnits,
  zero: {
    share: share(fraction(65n, 100n), "locked"),
    minima: { distinctSeeds: 40 },
  },
  ranges: [
    plannedRange(1n, wagerUnits, [[500_000n, 1200n]], 8),
    plannedRange(wagerUnits, 2n * wagerUnits, [[wagerUnits, 800n]], 8),
    plannedRange(
      2n * wagerUnits,
      5n * wagerUnits,
      [[2n * wagerUnits, 850n]],
      8,
    ),
    plannedRange(
      5n * wagerUnits,
      10n * wagerUnits,
      [[10n * wagerUnits, 650n]],
      6,
      true,
    ),
  ],
};

/**
 * Deterministic 24-byte seed prefix pinned by the Studio 1.x tour sandbox so
 * every guided walkthrough reproduces identical Preview runs and replays.
 */
export const orchardFreeSpinsTourSeedPrefix: readonly number[] = [
  0x4f, 0x72, 0x63, 0x68, 0x61, 0x72, 0x64, 0x46, 0x72, 0x65, 0x65, 0x53, 0x70,
  0x69, 0x6e, 0x73, 0x54, 0x6f, 0x75, 0x72, 0x56, 0x31, 0x00, 0x01,
];

/**
 * Compact 5x3 Lines + Free Spins fixture tuned for 512/512 per-bucket Preview
 * generation and Verified export readiness. Each 12-stop cyclic base strip
 * carries one Star scatter (exact 106/1024 ≈ 10.35% Free Spins trigger rate)
 * and spaces Diamond and Seven six stops apart so single base spins stay well
 * below the 10x Free Spins-only tier.
 */
const orchardFreeSpinsStrips: readonly (readonly string[])[] = [
  [
    "cherry",
    "lemon",
    "bell",
    "seven",
    "cherry",
    "lemon",
    "star",
    "bell",
    "cherry",
    "diamond",
    "lemon",
    "cherry",
  ],
  [
    "lemon",
    "bell",
    "diamond",
    "cherry",
    "bell",
    "lemon",
    "cherry",
    "star",
    "seven",
    "bell",
    "cherry",
    "lemon",
  ],
  [
    "cherry",
    "bell",
    "lemon",
    "bell",
    "star",
    "diamond",
    "cherry",
    "lemon",
    "bell",
    "cherry",
    "lemon",
    "seven",
  ],
  [
    "lemon",
    "bell",
    "cherry",
    "seven",
    "lemon",
    "cherry",
    "bell",
    "lemon",
    "star",
    "diamond",
    "cherry",
    "bell",
  ],
  [
    "cherry",
    "diamond",
    "lemon",
    "bell",
    "cherry",
    "star",
    "lemon",
    "seven",
    "bell",
    "cherry",
    "bell",
    "lemon",
  ],
];

export const orchardFreeSpins: LinesDraft = {
  targets: orchardFreeSpinsTargets,
  // Star is the Free Spins scatter and pays level with Lemon, so it sits below
  // Diamond; a High tier contradicts Bell's higher five-match award.
  symbols: orchardLines.symbols.map((symbol) =>
    symbol.id === "star" ? { ...symbol, tier: "Medium" } : symbol,
  ),
  strips: orchardFreeSpinsStrips,
  lines: orchardLines.lines,
  awards: orchardLines.symbols.flatMap(({ id }) => {
    const pays = awardSchedule[id];
    if (!pays) return [];
    return pays.map((multiplier, index) => ({
      symbolId: id,
      count: index + 3,
      multiplier,
    }));
  }),
  winRules: classicWinRules,
  autoFreeSpinsWinRules: true,
  freeSpins: {
    modeId: "free-spins",
    symbolId: "star",
    entryThreshold: 3,
    retriggerThreshold: 3,
    initialSpins: 4,
    retriggerSpins: 2,
    initialMultiplier: 3,
    multiplierIncrement: 1,
  },
  modeOverrides: {
    "free-spins": {
      reels: {
        source: "independent",
        strips: orchardFreeSpinsStrips,
        cellWeights: [
          ["cherry", 16],
          ["lemon", 12],
          ["bell", 40],
          ["star", 4],
          ["diamond", 16],
          ["seven", 12],
        ],
        reelWeights: [],
        lockedStops: [],
        reelConstraints: [],
      },
    },
  },
};
