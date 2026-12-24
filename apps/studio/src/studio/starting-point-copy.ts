import type { StudioSource } from "../model/registry";

const templateCopy: Readonly<
  Record<string, readonly [string, string, string]>
> = {
  "orchard-lines": ["5×3 Lines", "Lines", "Six symbols and five paylines."],
  "orchard-free-spins": [
    "Orchard Free Spins",
    "Free Spins",
    "Star Free Spins with retriggers.",
  ],
  "pocket-lines": ["Pocket Lines", "Exact", "Two symbols, exact payouts."],
  "pocket-free-spins": [
    "Pocket Free Spins",
    "Exact",
    "Compact round, generation to export.",
  ],
  "solar-ways": ["243 Ways", "Ways", "2× wilds and Sticky-Wild Free Spins."],
  "cascade-temple": [
    "Cascade Free Spins",
    "Cascades",
    "Tumbles with an escalating multiplier.",
  ],
  "prism-clusters": [
    "Cluster & Effects",
    "Clusters",
    "Mystery, Coin Collect and cascades.",
  ],
  "vault-hold-spin": [
    "Hold & Spin",
    "Hold & Spin",
    "Carried coins and 3-spin resets.",
  ],
  minimal: ["Minimal game", "Lines", "Six symbols, one payline, no features."],
};

/** The title, kind and one-line description shown for a starting point. */
export function startingPointCopy(source: StudioSource) {
  return (
    templateCopy[source.id] ?? [source.label, source.badge, source.description]
  );
}
