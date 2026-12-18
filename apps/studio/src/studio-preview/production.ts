import { Analyze } from "../analysis/analyze";
import { Export } from "../export/export";
import { Generate } from "../generation/generate";
import { PlaytestView } from "../playtest/playtest-view";
import { buildAllocationLedger } from "../targets/lines-allocation";
import { mixHitRate } from "../targets/live-mix";
import { percent } from "../targets/live-mix-display";
import { LiveMix } from "../targets/live-mix-view";
import { FitView } from "./fit-view";
import { decodeLinesDraft } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { LinesInspector } from "./lines-inspector";
import { orchardLines, orchardQuick } from "./lines-starter";
import { enabledModes } from "./mode-overrides";
import { orchardFreeSpins } from "./orchard-free-spins";
import { pocketFreeSpins, pocketLines } from "./pocket-lines";
import type { StudioEditor, StudioRegistry } from "./registry";
import { LinesPreview, SymbolsLibrary } from "./symbols-library";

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
  View: FitView,
} satisfies StudioEditor<LinesDraft>;

const generateEditor = {
  requires: ["lines-generation"],
  View: Generate,
} satisfies StudioEditor<LinesDraft>;

const analyzeEditor = {
  requires: ["lines-analysis"],
  View: Analyze,
} satisfies StudioEditor<LinesDraft>;

const exportEditor = {
  requires: ["lines-export"],
  View: Export,
} satisfies StudioEditor<LinesDraft>;

export const studioPreviewRegistry: StudioRegistry<LinesDraft> = {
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
      description: "Edit Orchard Lines with six symbols and five paylines.",
      kind: "template",
      input: () => orchardLines,
    },
    {
      id: "orchard-free-spins",
      name: "Orchard Free Spins",
      label: "Start Orchard Free Spins",
      description:
        "Explore a 5×3 Lines game with Star Free Spins, retriggers, and Preview targets.",
      kind: "template",
      input: () => orchardFreeSpins,
    },
    {
      id: "pocket-lines",
      name: "Pocket Lines",
      label: "Start Pocket Lines",
      description: "Generate a small two-symbol game with exact payouts.",
      kind: "template",
      input: () => pocketLines,
    },
    {
      id: "pocket-free-spins",
      name: "Pocket Free Spins",
      label: "Start Pocket Free Spins",
      description:
        "Follow a Free Spins round from generation to verified export.",
      kind: "template",
      input: () => pocketFreeSpins,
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
  playtest: PlaytestView,
  footerSummary(draft) {
    const ledger = buildAllocationLedger(draft.revision.get().value.targets);
    return {
      targetRtp: percent(ledger.contribution),
      hitRate: percent(mixHitRate(ledger)),
    };
  },
};
