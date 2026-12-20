import { resolveActiveTargets } from "../model/active-targets";
import { buildAllocationLedger } from "../model/lines-allocation";
import { mixHitRate } from "../model/live-mix";
import { percent } from "../model/live-mix-display";
import { LiveMix } from "../targets/live-mix-view";
import { decodeLinesDraft } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { LinesInspector } from "./lines-inspector";
import { onDemand } from "./on-demand";
import { orchardLines, orchardQuick } from "../model/lines-starter";
import { enabledModes } from "../model/mode-overrides";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { pocketFreeSpins, pocketLines } from "../model/pocket-lines";
import type { StudioEditor, StudioRegistry } from "../model/registry";
import {
  cascadeTemple,
  prismClusters,
  solarWays,
  vaultHoldSpin,
} from "../model/showcase-starters";
import { SymbolThemeScope } from "../stage-kit/symbol-glyph";
import { LinesPreview, SymbolsLibrary } from "../editor/symbols-library";

const symbolsEditor = {
  requires: ["lines-symbols"],
  View: SymbolsLibrary,
} satisfies StudioEditor<LinesDraft>;

const targetsEditor = {
  requires: ["lines-targets"],
  View: LiveMix,
} satisfies StudioEditor<LinesDraft>;

const optimizeEditor = {
  requires: ["lines-optimizer"],
  View: onDemand(async () => (await import("../optimize/fit-view")).FitView),
} satisfies StudioEditor<LinesDraft>;

const generateEditor = {
  requires: ["lines-generation"],
  View: onDemand(async () => (await import("../generation/generate")).Generate),
} satisfies StudioEditor<LinesDraft>;

const analyzeEditor = {
  requires: ["lines-analysis"],
  View: onDemand(async () => (await import("../analysis/analyze")).Analyze),
} satisfies StudioEditor<LinesDraft>;

const exportEditor = {
  requires: ["lines-export"],
  View: onDemand(async () => (await import("../export/export")).Export),
} satisfies StudioEditor<LinesDraft>;

export const studioRegistry: StudioRegistry<LinesDraft> = {
  capabilities: new Set([
    ...symbolsEditor.requires,
    ...targetsEditor.requires,
    ...optimizeEditor.requires,
    ...generateEditor.requires,
    ...analyzeEditor.requires,
    ...exportEditor.requires,
  ]),
  decode: decodeLinesDraft,
  modes: enabledModes,
  contextualHelp: true,
  tourSource: {
    id: "tour-orchard-free-spins",
    name: "Orchard Free Spins",
    label: "Take the tour",
    description:
      "Walk through Orchard Free Spins in an isolated interactive tour sandbox.",
    kind: "template",
    input: () => orchardFreeSpins,
  },
  sources: [
    {
      id: "orchard-quick",
      name: "Orchard Lines",
      label: "Quick start",
      description: "Open Orchard Lines in Targets to explore the payout mix.",
      kind: "quick",
      input: () => orchardQuick,
    },
    {
      id: "orchard-lines",
      name: "Orchard Lines",
      label: "Start 5×3 Lines",
      description: "5×3 Lines with six symbols and five paylines.",
      badge: "Lines",
      category: "classic",
      kind: "template",
      input: () => orchardLines,
    },
    {
      id: "orchard-free-spins",
      name: "Orchard Free Spins",
      label: "Start Orchard Free Spins",
      description: "5×3 Lines with Star Free Spins and retriggers.",
      badge: "Free Spins",
      category: "classic",
      kind: "template",
      input: () => orchardFreeSpins,
    },
    {
      id: "pocket-lines",
      name: "Pocket Lines",
      label: "Start Pocket Lines",
      description: "Small two-symbol Lines game with exact payouts.",
      badge: "Exact Lines",
      category: "classic",
      kind: "template",
      input: () => pocketLines,
    },
    {
      id: "pocket-free-spins",
      name: "Pocket Free Spins",
      label: "Start Pocket Free Spins",
      description: "Compact Free Spins round from generation to export.",
      badge: "Exact FS",
      category: "classic",
      kind: "template",
      input: () => pocketFreeSpins,
    },
    {
      id: "solar-ways",
      name: "Solar 243 Ways",
      label: "Start 243 Ways",
      description: "243 Ways with 2× wilds and Sticky-Wild Free Spins.",
      badge: "243 Ways",
      category: "showcase",
      kind: "template",
      input: () => solarWays,
    },
    {
      id: "cascade-temple",
      name: "Cascade Temple",
      label: "Start Cascade Free Spins",
      description:
        "Tumble cascades, escalating FS multiplier & boosted strips.",
      badge: "Cascades + FS",
      category: "showcase",
      kind: "template",
      input: () => cascadeTemple,
    },
    {
      id: "prism-clusters",
      name: "Prism Clusters",
      label: "Start Cluster & Effects",
      description: "Orthogonal clusters with Mystery, Coin Collect & cascades.",
      badge: "Clusters",
      category: "showcase",
      kind: "template",
      input: () => prismClusters,
    },
    {
      id: "vault-hold-spin",
      name: "Vault Hold & Spin",
      label: "Start Hold & Spin",
      description: "Carried trigger coins, 3-spin resets & full-grid bonus.",
      badge: "Hold & Spin",
      category: "showcase",
      kind: "template",
      input: () => vaultHoldSpin,
    },
  ],
  editors: {
    game: symbolsEditor,
    targets: targetsEditor,
    optimize: optimizeEditor,
    generate: generateEditor,
    analyze: analyzeEditor,
    export: exportEditor,
  },
  panels: { inspector: LinesInspector, preview: LinesPreview },
  panelCapabilities: {
    preview: symbolsEditor.requires,
  },
  playtest: onDemand(
    async () => (await import("../playtest/playtest-view")).PlaytestView,
  ),
  DraftScope: SymbolThemeScope,
  footerSummary(draft) {
    const active = resolveActiveTargets(draft.revision.get().value);
    const ledger = buildAllocationLedger(active.mix, active.wager);
    return {
      targetRtp: percent(ledger.contribution),
      hitRate: percent(mixHitRate(ledger)),
    };
  },
};
