import { ORIGINAL_THRESHOLDS } from "../../optimize/study";
import type { RunSpec } from "../../targets/service";
import { SYMBOL_VERSIONS } from "../../symbols/types";
import type { SymbolRunSpec } from "../../symbols/types";

export const gameId = "ab0e0000-0000-4000-8000-000000000006";

// A small version of the Crossing Lines study. The browser regression verifies
// the captured results through the shipped API without relying on a saved game.
export const sourceSpec = {
  versions: SYMBOL_VERSIONS,
  seed: 48_291,
  budget: 100,
  poolSize: 20,
  rtpMicros: 330_000_000,
  hitMicros: 30_000_000,
  volatility: "low",
  quotas: { mode: "fitted" },
  model: {
    columns: 3,
    rows: 2,
    rules: {
      mode: "lines",
      direction: "both",
      paths: [
        [1, 0, 0],
        [1, 1, 1],
      ],
    },
    symbols: ["Cherry", "Lemon", "Plum", "Bell", "Star", "Diamond"].map(
      (name, index) => ({
        id: String.fromCharCode(97 + index),
        name,
        art: name.toLowerCase(),
        weight: 10,
        tiers: [{ count: 3, award: index === 0 ? 2400 : 2000 }],
      }),
    ),
  },
} satisfies SymbolRunSpec;

export const anyPaysSpec: SymbolRunSpec = {
  ...sourceSpec,
  model: { ...sourceSpec.model, rules: { mode: "any" } },
};

export const fixedSpec = {
  seed: sourceSpec.seed,
  budget: sourceSpec.budget,
  poolSize: sourceSpec.poolSize,
  rtpPercent: 330,
  hitPercent: 30,
  volatility: sourceSpec.volatility,
  quotas: { mode: "fitted" },
  thresholds: ORIGINAL_THRESHOLDS,
} satisfies RunSpec;

export const exampleSeed = 48_362;
