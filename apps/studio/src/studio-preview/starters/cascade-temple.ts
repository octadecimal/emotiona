import { classicWinRules } from "../../round-contract/win-rules";
import { fraction } from "../../targets/allocation-fraction";
import { share, wagerUnits } from "../../targets/live-mix-starter";
import type { LinesAllocationInput } from "../../targets/lines-allocation";
import type { LinesDraft } from "../lines-draft";
import {
  buildLineAwards,
  buildSymbols,
  fiveLines,
  plannedRange,
} from "./shared";

const templeSymbols = buildSymbols([
  {
    id: "leaf",
    name: "Jade Leaf",
    icon: "🌿",
    color: "#64d48c",
    tier: "Low",
    groups: ["Temple"],
    weight: 28,
    clustering: 18,
  },
  {
    id: "scroll",
    name: "Relic Scroll",
    icon: "📜",
    color: "#e4c789",
    tier: "Low",
    groups: ["Temple"],
    weight: 24,
    clustering: 18,
  },
  {
    id: "chalice",
    name: "Gold Goblet",
    icon: "🏆",
    color: "#f5be58",
    tier: "Medium",
    groups: ["Temple"],
    weight: 18,
    clustering: 22,
  },
  {
    id: "trident",
    name: "Sun Trident",
    icon: "🔱",
    color: "#58d4e8",
    tier: "High",
    groups: ["Temple", "Top pays"],
    weight: 12,
    clustering: 28,
  },
  {
    id: "scarab",
    name: "Relic Orb",
    icon: "🔮",
    color: "#be94ff",
    tier: "High",
    groups: ["Scatter"],
    weight: 8,
    clustering: 12,
  },
  {
    id: "idol",
    name: "Temple Mask",
    icon: "🎭",
    color: "#ff8774",
    tier: "Premium",
    groups: ["Temple", "Top pays"],
    weight: 10,
    clustering: 30,
  },
]);

const baseAwardSchedule: Readonly<
  Record<string, readonly [string, string, string]>
> = {
  leaf: ["0.5", "1", "1.5"],
  scroll: ["1", "1.5", "2"],
  chalice: ["2", "2.5", "3"],
  trident: ["2", "3", "4"],
  scarab: ["1", "1.5", "2"],
  idol: ["2", "3.5", "5"],
};

const freeSpinsAwardSchedule: Readonly<
  Record<string, readonly [string, string, string]>
> = {
  leaf: ["1", "2", "3"],
  scroll: ["1", "2", "3.5"],
  chalice: ["2", "3.5", "5"],
  trident: ["3", "5", "8"],
  scarab: ["2", "3", "5"],
  idol: ["4", "6", "10"],
};

const templeBaseStrips: readonly (readonly string[])[] = [
  [
    "leaf",
    "scroll",
    "chalice",
    "idol",
    "leaf",
    "scroll",
    "scarab",
    "chalice",
    "leaf",
    "trident",
    "scroll",
    "leaf",
  ],
  [
    "scroll",
    "chalice",
    "trident",
    "leaf",
    "leaf",
    "scroll",
    "leaf",
    "scarab",
    "idol",
    "chalice",
    "leaf",
    "scroll",
  ],
  [
    "leaf",
    "chalice",
    "scroll",
    "chalice",
    "scarab",
    "trident",
    "leaf",
    "scroll",
    "chalice",
    "leaf",
    "scroll",
    "idol",
  ],
  [
    "scroll",
    "chalice",
    "leaf",
    "idol",
    "scroll",
    "leaf",
    "chalice",
    "scroll",
    "scarab",
    "trident",
    "leaf",
    "chalice",
  ],
  [
    "leaf",
    "trident",
    "scroll",
    "chalice",
    "leaf",
    "scarab",
    "scroll",
    "idol",
    "chalice",
    "leaf",
    "chalice",
    "scroll",
  ],
];

// Richer cyclic strips for Free Spins: higher concentration of mid/high symbols
// to drive multi-step cascades and step the progressive cascade multiplier.
const templeFreeSpinsStrips: readonly (readonly string[])[] = [
  [
    "chalice",
    "trident",
    "idol",
    "leaf",
    "chalice",
    "trident",
    "scroll",
    "idol",
    "chalice",
    "scarab",
    "trident",
    "leaf",
  ],
  [
    "trident",
    "chalice",
    "idol",
    "chalice",
    "scroll",
    "trident",
    "idol",
    "leaf",
    "chalice",
    "trident",
    "scarab",
    "chalice",
  ],
  [
    "chalice",
    "idol",
    "trident",
    "leaf",
    "chalice",
    "idol",
    "trident",
    "scroll",
    "chalice",
    "trident",
    "idol",
    "scarab",
  ],
  [
    "trident",
    "idol",
    "chalice",
    "scroll",
    "trident",
    "chalice",
    "idol",
    "leaf",
    "scarab",
    "chalice",
    "trident",
    "idol",
  ],
  [
    "chalice",
    "trident",
    "leaf",
    "idol",
    "chalice",
    "trident",
    "idol",
    "scarab",
    "chalice",
    "scroll",
    "trident",
    "chalice",
  ],
];

// Targets sum to 100% probability, 35% hit rate, exact 96.00% RTP (24/25):
// - 0x:   65.0% ->  0.00% RTP, floor 40
// - 0.5x: 12.0% ->  6.00% RTP, floor 8
// - 1x:    8.0% ->  8.00% RTP, floor 8
// - 2x:    8.5% -> 17.00% RTP, floor 8
// - 10x:   6.5% -> 65.00% RTP, floor 6
// Total retainedOutcomesFloor = 70 <= 512.
const cascadeTempleTargets: LinesAllocationInput = {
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
 * 5x3 Lines + Tumble Cascades showcase starter with accumulated-scatter Free
 * Spins (`scarab`), a progressive non-resetting cascade multiplier (`stepOn: "cascade"`,
 * `resetPerSpin: false`), and per-mode overrides for richer cyclic strips and a
 * boosted Free Spins paytable.
 */
export const cascadeTemple: LinesDraft = {
  targets: cascadeTempleTargets,
  symbols: templeSymbols,
  strips: templeBaseStrips,
  lines: fiveLines,
  awards: buildLineAwards(baseAwardSchedule),
  winRules: classicWinRules,
  autoFreeSpinsWinRules: true,
  gridEffects: {
    repeat: "cascade",
    limit: 4,
    refill: [
      ["chalice", 4],
      ["idol", 2],
      ["leaf", 6],
      ["scarab", 2],
      ["scroll", 5],
      ["trident", 3],
    ],
    actions: [],
  },
  freeSpins: {
    modeId: "free-spins",
    symbolId: "scarab",
    entryThreshold: 3,
    retriggerThreshold: 3,
    initialSpins: 5,
    retriggerSpins: 2,
    initialMultiplier: 1,
    multiplierIncrement: 1,
    timing: "accumulated",
    stepOn: "cascade",
  },
  modeOverrides: {
    "free-spins": {
      reels: {
        source: "cyclic",
        strips: templeFreeSpinsStrips,
        cellWeights: [],
        reelWeights: [],
        lockedStops: [],
        reelConstraints: [],
      },
      paytable: {
        awards: buildLineAwards(freeSpinsAwardSchedule),
      },
    },
  },
};
