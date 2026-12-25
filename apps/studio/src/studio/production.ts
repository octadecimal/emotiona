import { createElement, Fragment } from "react";
import { generateActionState } from "../generation/actions";
import { resolveActiveTargets } from "../model/active-targets";
import { analyzeActions, analyzeActionState } from "../model/analyze-actions";
import { analyzeView } from "../model/analyze-view";
import type { AnalyzeView } from "../model/analyze-view";
import { exportChrome, exportView } from "../model/export-view";
import type { ExportView } from "../model/export-view";
import { buildAllocationLedger } from "../model/lines-allocation";
import { gameView } from "../model/lines-game-view";
import type { GameView } from "../model/lines-game-view";
import { mixHitRate } from "../model/live-mix";
import { percent, targetView } from "../model/live-mix-display";
import type { TargetView } from "../model/live-mix-display";
import {
  optimizeActions,
  optimizeActionState,
} from "../fit/optimize-action-state";
import { targetsEvidence } from "../targets/evidence";
import { LiveMix } from "../targets/live-mix-view";
import { TargetTools } from "../targets/tools";
import { FeasibilityChip } from "../targets/feasibility-chip";
import {
  feasibilityLabel,
  feasibilityRecord,
  runFeasibilityCheck,
} from "../targets/feasibility-state";
import { decodeLinesDraft, draftDimensions } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { LinesInspector } from "./lines-inspector";
import { onDemand } from "./on-demand";
import { ReelScrollMode } from "../editor/reel-scroll-mode";
import { ShellArrowIcon } from "./shell/icons";
import { canResetTheme, resetTheme } from "../editor/theme-kit-panel";
import {
  minimalLines,
  orchardLines,
  orchardQuick,
} from "../model/lines-starter";
import {
  effectiveModeId,
  enabledModes,
  resolveModeDraft,
} from "../model/mode-overrides";
import {
  payRowIssues,
  paysPerLine,
  paytableAttentionLabel,
} from "../model/paytable-model";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { pocketFreeSpins, pocketLines } from "../model/pocket-lines";
import type {
  StageAction,
  StudioEditor,
  StudioRegistry,
} from "../model/registry";
import {
  cascadeTemple,
  prismClusters,
  solarWays,
  vaultHoldSpin,
} from "../model/showcase-starters";
import { SymbolGlyph, SymbolThemeScope } from "../stage-kit/symbol-glyph";
import { selectGameView } from "../editor/select-game-view";
import { LinesPreview, SymbolsLibrary } from "../editor/symbols-library";

const symbolsEditor = {
  requires: ["lines-symbols"],
  // Decoding rejects a game that does not resolve, so a commit is the proof.
  evidence: () => ({ done: true, detail: "Done: the game is valid" }),
  View: onDemand(async () => {
    await import("../editor/game-sections.css");
    return SymbolsLibrary;
  }),
  actions: ({ draft, available, openStage }) => {
    const view = gameView(draft).get();
    if (!available.includes("targets")) return;
    let secondary: StageAction | undefined;
    if (view === "Paylines") {
      secondary = {
        label: "Test in Win rules",
        desktopOnly: true,
        onClick: () => selectGameView(draft, "Win Rules"),
      };
    } else if (view === "Theme") {
      secondary = {
        label: "Reset to Studio Slate",
        desktopOnly: true,
        disabled: !canResetTheme(draft.revision.get().value.themeKit),
        onClick: () => resetTheme(draft),
      };
    }
    return {
      primary: {
        label: "Continue to Targets",
        icon: createElement(ShellArrowIcon),
        onClick: () => openStage("targets"),
      },
      ...(secondary && { secondary: [secondary] }),
      accessory: ({ phone, disabled }) => {
        if (phone || view !== "Reels") return null;
        const { value } = draft.revision.get();
        const { draft: active } = resolveModeDraft(
          value,
          effectiveModeId(value, draft.mode.get()),
        );
        return active.source === "independent"
          ? null
          : createElement(ReelScrollMode, { draft, disabled });
      },
    };
  },
  sections: {
    navLabel: "Game views",
    navRole: "group",
    items: [
      { id: "Overview", label: "Overview", tourId: "game-tab-overview" },
      { id: "Symbols", label: "Symbols", tourId: "game-tab-symbols" },
      { id: "Reels", label: "Reels", tourId: "game-tab-reels" },
      { id: "Paytable", label: "Paytable", tourId: "game-tab-paytable" },
      { id: "Paylines", label: "Paylines", tourId: "game-tab-paylines" },
      { id: "Win Rules", label: "Win rules", tourId: "game-tab-win-rules" },
      { id: "Features", label: "Features", tourId: "game-tab-features" },
      { id: "Theme", label: "Theme", tourId: "game-tab-theme" },
    ],
    read: (draft) => gameView(draft),
    select: (draft, id) => selectGameView(draft, id as GameView),
  },
} satisfies StudioEditor<LinesDraft>;

const targetsEditor = {
  requires: ["lines-targets"],
  evidence: targetsEvidence,
  View: LiveMix,
  actionState: feasibilityRecord,
  heading: (draft) => ({
    status: createElement(FeasibilityChip, { draft }),
  }),
  actions: (props) => {
    const { draft, available, openStage } = props;
    if (!available.includes("generate")) {
      return undefined;
    }
    const feasibility: StageAction | undefined =
      targetView(draft).get() === "mix"
        ? {
            label: feasibilityLabel(draft.revision.get().value),
            disabled: Boolean(feasibilityRecord(draft).get().running),
            onClick: () => runFeasibilityCheck(draft),
          }
        : undefined;
    return {
      primary: {
        label: "Continue to Generate",
        icon: createElement(ShellArrowIcon),
        onClick: () => openStage("generate"),
      },
      accessory: ({ phone, disabled }) =>
        createElement(
          Fragment,
          null,
          createElement(TargetTools, { ...props, phone, disabled }),
          createElement(
            "span",
            { className: "studio-shell-action-status" },
            createElement(FeasibilityChip, { draft }),
          ),
        ),
      ...(feasibility ? { palette: [feasibility] } : {}),
    };
  },
  sections: {
    navLabel: "Target views",
    navRole: "group",
    items: [
      { id: "mix", label: "Payout mix" },
      {
        id: "features",
        label: "Feature contributions",
        tourId: "targets-feature-tab",
      },
    ],
    read: (draft) => targetView(draft),
    select: (draft, id) => {
      if (!draft.pending.get()) targetView(draft).set(id as TargetView);
    },
  },
} satisfies StudioEditor<LinesDraft>;

const optimizeEditor = {
  ...optimizeActions,
  requires: ["lines-optimizer"],
  View: onDemand(async () => (await import("../optimize/fit-view")).FitView),
} satisfies StudioEditor<LinesDraft>;

const generateEditor = {
  actionState: generateActionState,
  actions: ({ draft }) => generateActionState(draft).get()?.actions,
  requires: ["lines-generation"],
  View: onDemand(async () => (await import("../generation/generate")).Generate),
} satisfies StudioEditor<LinesDraft>;

const analyzeEditor = {
  actionState: analyzeActionState,
  actions: analyzeActions,
  heading: (draft) => {
    const view = analyzeView(draft).get();
    const badge =
      view === "Parameter Sweep"
        ? "Exploration only"
        : analyzeActionState(draft).get().presentation?.[view]?.badge;
    return badge ? { badge } : undefined;
  },
  requires: ["lines-analysis"],
  View: onDemand(async () => (await import("../analysis/analyze")).Analyze),
  sections: {
    navLabel: "Analysis views",
    navRole: "navigation",
    defaultUnlockedId: "Parameter Sweep",
    items: [
      {
        id: "Overview",
        label: "Overview",
        group: "Results",
        tourId: "analyze-nav-overview",
        requiresResult: true,
      },
      {
        id: "Distribution",
        label: "Distribution",
        group: "Results",
        tourId: "analyze-nav-distribution",
        requiresResult: true,
      },
      {
        id: "Sessions",
        label: "Sessions",
        group: "Results",
        tourId: "analyze-nav-sessions",
        requiresResult: true,
      },
      {
        id: "Symbols & Lines",
        label: "Symbols & lines",
        group: "Breakdowns",
        tourId: "analyze-nav-symbols-lines",
        requiresResult: true,
      },
      {
        id: "Features",
        label: "Features",
        group: "Breakdowns",
        tourId: "analyze-nav-features",
        requiresResult: true,
      },
      {
        id: "Pool Diversity",
        label: "Pool diversity",
        group: "Breakdowns",
        tourId: "analyze-nav-pool-diversity",
        requiresResult: true,
      },
      {
        id: "Convergence",
        label: "Convergence",
        group: "Experiments",
        tourId: "analyze-nav-convergence",
        requiresResult: true,
      },
      {
        id: "Compare Runs",
        label: "Compare runs",
        group: "Experiments",
        tourId: "analyze-nav-compare-runs",
      },
      {
        id: "Parameter Sweep",
        label: "Parameter sweep",
        group: "Experiments",
        tourId: "analyze-nav-parameter-sweep",
      },
    ],
    read: (draft) => analyzeView(draft),
    select: (draft, id, options) => {
      if (options?.automatic || !draft.pending.get()) {
        analyzeView(draft).set(id as AnalyzeView);
      }
    },
  },
} satisfies StudioEditor<LinesDraft>;

const exportEditor = {
  requires: ["lines-export"],
  View: onDemand(async () => (await import("../export/export")).Export),
  actionState: exportChrome,
  actions: ({ draft }) => exportChrome(draft).get()?.actions,
  sections: {
    navLabel: "Export views",
    navRole: "navigation",
    defaultUnlockedId: "Readiness",
    items: [
      {
        id: "Readiness",
        label: "Readiness",
        tourId: "export-tab-readiness",
      },
      {
        id: "Package",
        label: "Package",
        tourId: "export-tab-package",
        requiresResult: true,
      },
      {
        id: "PAR sheet",
        label: "PAR sheet",
        tourId: "export-tab-par-sheet",
      },
      {
        id: "Round replay",
        label: "Round replay",
        tourId: "export-tab-replay",
        requiresResult: true,
      },
    ],
    read: (draft) => exportView(draft),
    select: (draft, id, options) => {
      if (options?.automatic || !draft.pending.get()) {
        exportView(draft).set(id as ExportView);
      }
    },
  },
} satisfies StudioEditor<LinesDraft>;

/** The stops a template tile shows: row by row, five reels by three stops. */
function reelPreview(draft: LinesDraft) {
  const symbols = new Map(draft.symbols.map((symbol) => [symbol.id, symbol]));
  return [0, 1, 2].flatMap((stop) =>
    draft.strips.slice(0, 5).flatMap((strip) => {
      const symbol = symbols.get(strip[stop] ?? "");
      return symbol ? [{ icon: symbol.icon, color: symbol.color }] : [];
    }),
  );
}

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
  blankSource: {
    id: "minimal",
    name: "Untitled game",
    label: "Start Minimal game",
    description: "5×3 Lines with six symbols, one payline and no features.",
    kind: "template",
    input: () => minimalLines,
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
      preview: reelPreview(orchardLines),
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
      preview: reelPreview(orchardFreeSpins),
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
      preview: reelPreview(pocketLines),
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
      preview: reelPreview(pocketFreeSpins),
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
      preview: reelPreview(solarWays),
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
      preview: reelPreview(cascadeTemple),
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
      preview: reelPreview(prismClusters),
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
      preview: reelPreview(vaultHoldSpin),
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
  jumpSymbols(draft) {
    const { value } = draft.revision.get();
    return resolveModeDraft(
      value,
      effectiveModeId(value, draft.mode.get()),
    ).draft.symbols.map((symbol) => ({
      id: symbol.id,
      name: symbol.name,
      icon: createElement(SymbolGlyph, { symbol }),
    }));
  },
  footerSummary(draft) {
    const active = resolveActiveTargets(draft.revision.get().value);
    const ledger = buildAllocationLedger(active.mix, active.wager);
    return {
      targetRtp: percent(ledger.contribution),
      hitRate: percent(mixHitRate(ledger)),
    };
  },
  stageAttention(draft, stage) {
    if (stage !== "game" || gameView(draft).get() !== "Paytable") return;
    const value = draft.revision.get().value;
    const { draft: effective } = resolveModeDraft(
      value,
      effectiveModeId(value, draft.mode.get()),
    );
    const count = payRowIssues(effective).size;
    if (count) return paytableAttentionLabel(count);
  },
  stageSubtitle(draft, source, stage) {
    if (stage === "generate") return generateActionState(draft).get()?.subtitle;
    if (stage === "analyze") {
      const view = analyzeView(draft).get();
      const subtitle =
        analyzeActionState(draft).get().presentation?.[view]?.subtitle;
      if (subtitle) return subtitle;
      if (view === "Overview")
        return "The retained pool against natural play and your plan.";
      if (view === "Distribution")
        return "Every exact payout in the retained pool, grouped by range.";
      if (view === "Symbols & Lines")
        return "Which symbol and line each credit went to.";
      if (view === "Features") return "How much of the return each mode pays.";
      if (view === "Pool Diversity")
        return "How varied the retained rounds are.";
      if (view === "Sessions")
        return "What 100 short sessions might look like.";
      if (view === "Convergence") return "How fast the average return settles.";
      if (view === "Compare Runs")
        return "The selected run against another saved result.";
      if (view === "Parameter Sweep")
        return "One parameter varies; the plan and seed stream stay fixed.";
    }
    if (stage === "export") {
      const chrome = exportChrome(draft).get();
      if (chrome) return chrome.subtitle;
    }
    if (stage === "optimize") return optimizeActionState(draft).get()?.subtitle;
    const value = draft.revision.get().value;
    if (stage === "game" && gameView(draft).get() === "Reels") {
      const { draft: active } = resolveModeDraft(
        value,
        effectiveModeId(value, draft.mode.get()),
      );
      if (active.source !== "independent") {
        const first = active.strips[0]?.length;
        const lengths = active.strips.every((strip) => strip.length === first)
          ? `${first} stops each`
          : "mixed lengths";
        return `${active.strips.length} reels · ${lengths} · cyclic`;
      }
    }
    // The Game summary and the library header say what these would.
    const view = gameView(draft).get();
    if (stage === "game" && (view === "Overview" || view === "Symbols")) {
      return "";
    }
    const dims = draftDimensions(value);
    if (stage === "game" && gameView(draft).get() === "Paytable") {
      const { draft: effective } = resolveModeDraft(
        value,
        effectiveModeId(value, draft.mode.get()),
      );
      return paysPerLine(effective)
        ? "Pays per line as a multiple of the base wager."
        : "Pays as a multiple of the base wager.";
    }
    const featureParts: string[] = [];
    if (value.freeSpins) {
      const sym = value.symbols.find((s) => s.id === value.freeSpins?.symbolId);
      featureParts.push(sym ? `${sym.name} Free Spins` : "Free Spins");
    }
    if (value.holdSpin) featureParts.push("Hold & Spin");
    const grid = `${dims.reels}×${dims.rows}`;
    const features =
      featureParts.length > 0 ? ` with ${featureParts.join(" & ")}` : "";
    return `${source.name} · ${grid}${features}`;
  },
};
