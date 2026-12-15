import { SYMBOL_PAYLINE_BOUNDS } from "./model";
import type { SymbolDraft } from "./draft";
import { createPaylineDraft } from "./paylines";

export function createSymbolStarter(): SymbolDraft {
  const symbols = [
    ["a", "Cherry", "cherry"],
    ["b", "Lemon", "lemon"],
    ["c", "Plum", "plum"],
    ["d", "Bell", "bell"],
    ["e", "Star", "star"],
    ["f", "Diamond", "diamond"],
  ] as const;

  return {
    mode: "lines",
    paylines: {
      ...createPaylineDraft({ columns: 5, rows: 3 }, SYMBOL_PAYLINE_BOUNDS),
      direction: "both",
    },
    symbols: symbols.map(([id, name, art]) => ({
      id,
      name,
      art,
      weight: "10",
      tiers: {
        lines: [
          [3, 20],
          [4, 40],
          [5, 80],
        ].map(([count, award]) => ({
          id: `${id}-lines-${count}`,
          count: String(count),
          award: String(award),
        })),
        "any-pays": [
          [5, 2],
          [6, 4],
          [7, 8],
        ].map(([count, award]) => ({
          id: `${id}-any-${count}`,
          count: String(count),
          award: String(award),
        })),
      },
    })),
    seed: "48291",
    budget: "500000",
    poolSize: "100000",
    rtp: "96",
    hitRate: "30",
    volatility: "low",
    quotas: { mode: "fitted" },
  };
}
