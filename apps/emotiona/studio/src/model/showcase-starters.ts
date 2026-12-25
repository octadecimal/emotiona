import type { LinesDraft } from "./lines-draft";
import { cascadeTemple } from "./starters/cascade-temple";
import { prismClusters } from "./starters/prism-clusters";
import { solarWays } from "./starters/solar-ways";
import { vaultHoldSpin } from "./starters/vault-hold-spin";

export { cascadeTemple, prismClusters, solarWays, vaultHoldSpin };

export type ShowcaseStarterId =
  "solar-ways" | "cascade-temple" | "prism-clusters" | "vault-hold-spin";

export const showcaseStarters: Readonly<Record<ShowcaseStarterId, LinesDraft>> =
  {
    "solar-ways": solarWays,
    "cascade-temple": cascadeTemple,
    "prism-clusters": prismClusters,
    "vault-hold-spin": vaultHoldSpin,
  };
