import { openReelDraft } from "./draft";
import type { ReelRunSpec } from "./wire";

export function createReelStarter() {
  const spec: ReelRunSpec = {
    versions: { api: 3, engine: 3, estimator: 1, fitter: 1 },
    model: {
      columns: 5,
      rows: 3,
      strips: Array.from({ length: 5 }, () => [0, 0, 1, 1, 0, 1]),
      symbols: [
        {
          id: "A",
          name: "Cherry",
          art: "cherry",
          tiers: [
            { count: 3, award: 300 },
            { count: 4, award: 600 },
            { count: 5, award: 1200 },
          ],
        },
        {
          id: "B",
          name: "Lemon",
          art: "lemon",
          tiers: [
            { count: 3, award: 150 },
            { count: 4, award: 300 },
            { count: 5, award: 600 },
          ],
        },
      ],
      rules: {
        mode: "lines",
        direction: "both",
        paths: Array.from({ length: 3 }, (_, row) =>
          Array.from({ length: 5 }, () => row),
        ),
      },
    },
    seed: 0,
    budget: 8,
    poolSize: 4,
    rtpMicros: 100_000_000,
    hitMicros: 50_000_000,
    volatility: "medium",
    quotas: { mode: "fitted" },
  };
  return openReelDraft(spec);
}
