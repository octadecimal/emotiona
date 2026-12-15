import type { ReelRunSpec } from "../../reels/draft/wire";
import { applyReelEdit } from "../../reels/editor/reel-edits";

export const gameId = "ab0e0000-0000-4000-8000-000000000009";
export const exampleSeed = 48_365;
export const originalStrips = [
  ["C", "L", "C", "L"],
  ["C", "C", "L", "L"],
  ["C", "C", "L", "L"],
];
export const reorderedStrips = applyReelEdit(originalStrips, 2, {
  type: "move",
  reel: 0,
  index: 2,
  to: 1,
});
const symbols = [
  { id: "C", name: "Cherry", art: "cherry", tiers: [{ count: 3, award: 100 }] },
  { id: "L", name: "Lemon", art: "lemon", tiers: [] },
] satisfies ReelRunSpec["model"]["symbols"];

function model(strips: typeof reorderedStrips): ReelRunSpec["model"] {
  return {
    columns: 3,
    rows: 2,
    strips: strips.map((strip) =>
      strip.map((id) => symbols.findIndex((symbol) => symbol.id === id)),
    ),
    symbols,
    rules: { mode: "any" },
  };
}

export const sourceSpec = {
  versions: { api: 3, engine: 3, estimator: 1, fitter: 1 },
  model: model(reorderedStrips),
  seed: 48_362,
  budget: 30,
  poolSize: 4,
  rtpMicros: 100_000_000,
  hitMicros: 100_000_000,
  volatility: "medium",
  quotas: { mode: "fitted" },
} satisfies ReelRunSpec;

export const originalForecastInput = {
  versions: sourceSpec.versions,
  model: model(originalStrips),
};
