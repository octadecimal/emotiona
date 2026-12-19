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

// Every base symbol uses policy: "Auto" (never "Bounded").
// `blank` is count-locked to 0 on all 5 base reels via `reelConstraints`, and
// `coin` carries no base line awards so Hold & Spin triggers cleanly.
const vaultSymbols = buildSymbols([
  {
    id: "key",
    name: "Vault Key",
    icon: "🔑",
    color: "#e4c26f",
    tier: "Low",
    groups: ["Vault"],
    weight: 28,
    clustering: 15,
  },
  {
    id: "shield",
    name: "Vault Crest",
    icon: "🛡️",
    color: "#7bb5f7",
    tier: "Low",
    groups: ["Vault"],
    weight: 24,
    clustering: 18,
  },
  {
    id: "vault",
    name: "Safe Dial",
    icon: "⚙️",
    color: "#97d4c8",
    tier: "Medium",
    groups: ["Vault"],
    weight: 18,
    clustering: 22,
  },
  {
    id: "diamond",
    name: "Vault Diamond",
    icon: "💎",
    color: "#65d5fc",
    tier: "High",
    groups: ["Vault", "Top pays"],
    weight: 12,
    clustering: 28,
  },
  {
    id: "crown",
    name: "Vault Crown",
    icon: "👑",
    color: "#f7cb57",
    tier: "Premium",
    groups: ["Vault", "Top pays"],
    weight: 8,
    clustering: 30,
  },
  {
    id: "coin",
    name: "Gold Coin",
    icon: "🪙",
    color: "#ffd15c",
    tier: "High",
    groups: ["Bonus"],
    weight: 8,
    clustering: 10,
  },
  {
    id: "blank",
    name: "Vault Slot",
    icon: "▫️",
    color: "#627084",
    tier: "Low",
    groups: ["Filler"],
    weight: 2,
    clustering: 0,
  },
]);

const vaultBaseAwardSchedule: Readonly<
  Record<string, readonly [string, string, string]>
> = {
  key: ["0.5", "1", "1.5"],
  shield: ["1", "1.5", "2"],
  vault: ["2", "2.5", "3"],
  diamond: ["2", "3", "4"],
  crown: ["2", "3.5", "5"],
};

// Base 12-stop cyclic strips (zero `blank`, 1 `coin` per reel => ~10.35% Hold & Spin trigger).
const vaultBaseStrips: readonly (readonly string[])[] = [
  [
    "key",
    "shield",
    "vault",
    "crown",
    "key",
    "shield",
    "coin",
    "vault",
    "key",
    "diamond",
    "shield",
    "key",
  ],
  [
    "shield",
    "vault",
    "diamond",
    "key",
    "vault",
    "shield",
    "key",
    "coin",
    "crown",
    "vault",
    "key",
    "shield",
  ],
  [
    "key",
    "vault",
    "shield",
    "vault",
    "coin",
    "diamond",
    "key",
    "shield",
    "vault",
    "key",
    "shield",
    "crown",
  ],
  [
    "shield",
    "vault",
    "key",
    "crown",
    "shield",
    "key",
    "vault",
    "shield",
    "coin",
    "diamond",
    "key",
    "vault",
  ],
  [
    "key",
    "diamond",
    "shield",
    "vault",
    "key",
    "coin",
    "shield",
    "crown",
    "vault",
    "key",
    "vault",
    "shield",
  ],
];

// Targets sum to 100% probability, 35% hit rate, exact 96.00% RTP (24/25):
// - 0x:   65.0% ->  0.00% RTP, floor 40
// - 0.5x: 12.0% ->  6.00% RTP, floor 8
// - 1x:    8.0% ->  8.00% RTP, floor 8
// - 2x:    8.5% -> 17.00% RTP, floor 8
// - 10x:   6.5% -> 65.00% RTP, floor 6
// Total retainedOutcomesFloor = 70 <= 512.
const vaultHoldSpinTargets: LinesAllocationInput = {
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
 * 5x3 Lines + Hold & Spin showcase starter featuring carried trigger coins,
 * 3-spin reset counter, full-grid bonus, empty Hold & Spin paytable override,
 * independent coin/filler Hold & Spin weights with base symbols zeroed,
 * base reel `blank` count locks at 0, and atomic feature-scoped coin locking.
 */
export const vaultHoldSpin: LinesDraft = {
  targets: vaultHoldSpinTargets,
  symbols: vaultSymbols,
  reelConstraints: [0, 1, 2, 3, 4].map((reel) => ({
    reel,
    counts: [{ symbolId: "blank", count: 0 }],
  })),
  strips: vaultBaseStrips,
  lines: fiveLines,
  awards: buildLineAwards(vaultBaseAwardSchedule),
  winRules: classicWinRules,
  autoHoldSpinWinRules: true,
  holdSpin: {
    modeId: "hold-spin",
    priority: 50,
    symbolId: "coin",
    entryThreshold: 3,
    initialSpins: 3,
    carryTriggerHolds: true,
    fullGridBonus: "10000000",
    initialMultiplier: 1,
    multiplierIncrement: 0,
  },
  modeOverrides: {
    "hold-spin": {
      paytable: {
        awards: [],
      },
      reels: {
        source: "independent",
        strips: vaultBaseStrips,
        cellWeights: [
          ["key", 0],
          ["shield", 0],
          ["vault", 0],
          ["diamond", 0],
          ["crown", 0],
          ["coin", 6],
          ["blank", 44],
        ],
        reelWeights: [],
        lockedStops: [],
        reelConstraints: [],
      },
      gridEffects: {
        repeat: "none",
        limit: 0,
        actions: [
          {
            id: "lock-coins",
            kind: "lock",
            select: { kind: "symbol", id: "coin" },
            values: [
              ["1000000", 5],
              ["2000000", 3],
              ["5000000", 1],
            ],
            scope: "feature",
          },
        ],
      },
    },
  },
};
