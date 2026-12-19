import { analyzeView, type AnalyzeView } from "../analysis/view";
import { exportView, type ExportView } from "../export/export";
import type { StudioDraft } from "../studio-preview/draft";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { gameView } from "../studio-preview/lines-game-view";
import type { Stage } from "../studio-preview/registry";
import {
  analyzeBreakdownsSteps,
  analyzeExperimentsSteps,
  analyzeResultsSteps,
} from "./analyze-tours";
import {
  exportPackageSteps,
  exportReadinessSteps,
  exportReplaySteps,
} from "./export-tours";
import { gameOverviewSteps } from "./game-overview-tour";
import {
  gameFeaturesSteps,
  gamePaylinesSteps,
  gamePaytableSteps,
  gameReelsSteps,
  gameSymbolsSteps,
  gameWinRulesSteps,
} from "./game-tours";
import { generateSteps } from "./generate-tour";
import { optimizeSteps } from "./optimize-tour";
import { quickTourEntries } from "./quick-tour";
import { targetsSteps } from "./targets-tour";
import type {
  TourLaunchId,
  TourLeafId,
  TourStepContext,
  TourStepDef,
  TourStepEntry,
} from "./signals";

export type {
  TourLaunchId,
  TourLeafId,
  TourStepContext,
  TourStepDef,
  TourStepEntry,
} from "./signals";

export interface TourLeafNode {
  readonly id: TourLeafId;
  readonly stage: Stage;
  readonly label: string;
  readonly available: boolean;
  readonly entry: TourStepEntry;
  readonly steps: readonly TourStepDef[];
}

export interface TourStageNode {
  readonly id: Stage;
  readonly label: string;
  readonly available: boolean;
  readonly directLeaf?: TourLeafNode | undefined;
  readonly children: readonly TourLeafNode[];
}

export interface CompiledStep {
  readonly key: string;
  readonly step: TourStepDef;
  readonly launchId: TourLaunchId;
  readonly stage: Stage | null;
  readonly stageLabel: string | null;
  readonly stageIndex: number;
  readonly stageCount: number;
  readonly leafId: TourLeafId | null;
  readonly leafLabel: string | null;
  readonly stepIndexInLeaf: number;
  readonly leafStepCount: number;
  readonly breadcrumb: string;
  readonly isBridge: boolean;
  readonly isLeafEnd: boolean;
  readonly isFinalLeaf: boolean;
  readonly nextLaunchId: TourLaunchId | null;
  readonly nextLabel: string | null;
}

export const tourCatalog: readonly TourStageNode[] = [
  {
    id: "game",
    label: "Game",
    available: true,
    children: [
      {
        id: "game:overview",
        stage: "game",
        label: "Overview",
        available: true,
        entry: { stage: "game", gameView: "Overview" },
        steps: gameOverviewSteps,
      },
      {
        id: "game:symbols",
        stage: "game",
        label: "Symbols",
        available: true,
        entry: { stage: "game", gameView: "Symbols" },
        steps: gameSymbolsSteps,
      },
      {
        id: "game:reels",
        stage: "game",
        label: "Reels",
        available: true,
        entry: { stage: "game", gameView: "Reels" },
        steps: gameReelsSteps,
      },
      {
        id: "game:paytable",
        stage: "game",
        label: "Paytable",
        available: true,
        entry: { stage: "game", gameView: "Paytable" },
        steps: gamePaytableSteps,
      },
      {
        id: "game:paylines",
        stage: "game",
        label: "Paylines",
        available: true,
        entry: { stage: "game", gameView: "Paylines" },
        steps: gamePaylinesSteps,
      },
      {
        id: "game:win-rules",
        stage: "game",
        label: "Win Rules",
        available: true,
        entry: { stage: "game", gameView: "Win Rules" },
        steps: gameWinRulesSteps,
      },
      {
        id: "game:features",
        stage: "game",
        label: "Features",
        available: true,
        entry: { stage: "game", gameView: "Features" },
        steps: gameFeaturesSteps,
      },
    ],
  },
  {
    id: "targets",
    label: "Targets",
    available: true,
    directLeaf: {
      id: "targets:overview",
      stage: "targets",
      label: "Targets",
      available: true,
      entry: { stage: "targets" },
      steps: targetsSteps,
    },
    children: [],
  },
  {
    id: "optimize",
    label: "Optimize",
    available: true,
    directLeaf: {
      id: "optimize:overview",
      stage: "optimize",
      label: "Optimize",
      available: true,
      entry: { stage: "optimize" },
      steps: optimizeSteps,
    },
    children: [],
  },
  {
    id: "generate",
    label: "Generate",
    available: true,
    directLeaf: {
      id: "generate:overview",
      stage: "generate",
      label: "Generate",
      available: true,
      entry: { stage: "generate", resetCanonicalDraft: true },
      steps: generateSteps,
    },
    children: [],
  },
  {
    id: "analyze",
    label: "Analyze",
    available: true,
    children: [
      {
        id: "analyze:results",
        stage: "analyze",
        label: "Results",
        available: true,
        entry: { stage: "analyze", analyzeView: "Overview", requiresRun: true },
        steps: analyzeResultsSteps,
      },
      {
        id: "analyze:breakdowns",
        stage: "analyze",
        label: "Breakdowns",
        available: true,
        entry: {
          stage: "analyze",
          analyzeView: "Symbols & Lines",
          requiresRun: true,
        },
        steps: analyzeBreakdownsSteps,
      },
      {
        id: "analyze:experiments",
        stage: "analyze",
        label: "Experiments",
        available: true,
        entry: {
          stage: "analyze",
          analyzeView: "Convergence",
          requiresRun: true,
        },
        steps: analyzeExperimentsSteps,
      },
    ],
  },
  {
    id: "export",
    label: "Export",
    available: true,
    children: [
      {
        id: "export:readiness",
        stage: "export",
        label: "Readiness",
        available: true,
        entry: { stage: "export", exportView: "Readiness", requiresRun: true },
        steps: exportReadinessSteps,
      },
      {
        id: "export:package",
        stage: "export",
        label: "Package",
        available: true,
        entry: { stage: "export", exportView: "Package", requiresRun: true },
        steps: exportPackageSteps,
      },
      {
        id: "export:replay",
        stage: "export",
        label: "Round replay",
        available: true,
        entry: {
          stage: "export",
          exportView: "Round replay",
          requiresRun: true,
        },
        steps: exportReplaySteps,
      },
    ],
  },
];

interface IndexedLeaf {
  readonly stageNode: TourStageNode;
  readonly stageNumber: number;
  readonly leaf: TourLeafNode;
}

function stageLeaves(stageNode: TourStageNode): readonly TourLeafNode[] {
  if (stageNode.children.length > 0) return stageNode.children;
  return stageNode.directLeaf ? [stageNode.directLeaf] : [];
}

function isLeafRunnable(stageNode: TourStageNode, leaf: TourLeafNode): boolean {
  return stageNode.available && leaf.available && leaf.steps.length > 0;
}

function listAvailableLeaves(
  catalog: readonly TourStageNode[],
): readonly IndexedLeaf[] {
  const result: IndexedLeaf[] = [];
  for (let index = 0; index < catalog.length; index += 1) {
    const stageNode = catalog[index];
    if (!stageNode) continue;
    for (const leaf of stageLeaves(stageNode)) {
      if (isLeafRunnable(stageNode, leaf)) {
        result.push({ stageNode, stageNumber: index + 1, leaf });
      }
    }
  }
  return result;
}

function formatLeafPath(stageNode: TourStageNode, leaf: TourLeafNode): string {
  if (stageNode.directLeaf?.id === leaf.id || stageNode.label === leaf.label) {
    return stageNode.label;
  }
  return `${stageNode.label} › ${leaf.label}`;
}

function nextLaunchForLeaf(entry: IndexedLeaf): TourLaunchId {
  if (entry.stageNode.directLeaf?.id === entry.leaf.id) {
    return entry.stageNode.id;
  }
  return entry.leaf.id;
}

function asLinesDraft(ctx: TourStepContext): StudioDraft<LinesDraft> {
  return ctx.draft as unknown as StudioDraft<LinesDraft>;
}

const analyzeNavSelectors: Readonly<Record<AnalyzeView, string>> = {
  Overview: '[data-tour="analyze-nav-overview"]',
  Distribution: '[data-tour="analyze-nav-distribution"]',
  Sessions: '[data-tour="analyze-nav-sessions"]',
  "Symbols & Lines": '[data-tour="analyze-nav-symbols-lines"]',
  Features: '[data-tour="analyze-nav-features"]',
  "Pool Diversity": '[data-tour="analyze-nav-pool-diversity"]',
  Convergence: '[data-tour="analyze-nav-convergence"]',
  "Compare Runs": '[data-tour="analyze-nav-compare-runs"]',
  "Parameter Sweep": '[data-tour="analyze-nav-parameter-sweep"]',
};

const exportTabSelectors: Readonly<Record<ExportView, string>> = {
  Readiness: '[data-tour="export-tab-readiness"]',
  Package: '[data-tour="export-tab-package"]',
  "PAR sheet": '[data-tour="export-tab-par-sheet"]',
  "Round replay": '[data-tour="export-tab-replay"]',
};

function subtabSelector(leaf: TourLeafNode): string {
  if (leaf.stage === "game" && leaf.id.startsWith("game:")) {
    return `[data-tour="game-tab-${leaf.id.slice("game:".length)}"]`;
  }
  if (leaf.stage === "analyze" && leaf.entry.analyzeView) {
    return analyzeNavSelectors[leaf.entry.analyzeView];
  }
  if (leaf.stage === "export" && leaf.entry.exportView) {
    return exportTabSelectors[leaf.entry.exportView];
  }
  return `[data-tour="subtab-${leaf.id}"]`;
}

async function waitForBridgeSelector(
  ctx: TourStepContext,
  selector: string,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted || ctx.resolveTarget(selector) !== null) return;
  await new Promise<void>((resolve) => {
    const started = performance.now();
    let frame = 0;
    const finish = () => {
      cancelAnimationFrame(frame);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const check = () => {
      if (
        signal.aborted ||
        ctx.resolveTarget(selector) !== null ||
        performance.now() - started >= 15_000
      ) {
        finish();
        return;
      }
      frame = requestAnimationFrame(check);
    };
    signal.addEventListener("abort", finish, { once: true });
    frame = requestAnimationFrame(check);
  });
}

function createSubtabBridgeStep(
  stageNode: TourStageNode,
  prevLeaf: TourLeafNode,
  nextLeaf: TourLeafNode,
): TourStepDef {
  const prevEntry =
    prevLeaf.steps[prevLeaf.steps.length - 1]?.entry ?? prevLeaf.entry;
  const targetGameView = nextLeaf.entry.gameView;
  const targetAnalyzeView = nextLeaf.entry.analyzeView;
  const targetExportView = nextLeaf.entry.exportView;
  const selector = subtabSelector(nextLeaf);
  const body = targetAnalyzeView
    ? `Click ${targetAnalyzeView} in the ${nextLeaf.label} navigation group to continue through ${stageNode.label}.`
    : `Click the ${nextLeaf.label} tab to continue through ${stageNode.label}.`;

  return {
    id: `bridge-subtab-${prevLeaf.id}-to-${nextLeaf.id}`,
    kind: "action",
    target: selector,
    title: `Open ${nextLeaf.label}`,
    body,
    entry: prevEntry,
    before: async (ctx: TourStepContext, signal: AbortSignal) => {
      await ctx.closeSheet?.(signal);
      await waitForBridgeSelector(ctx, selector, signal);
    },
    captureBaseline: (ctx) => {
      if (targetGameView) return gameView(asLinesDraft(ctx)).get();
      if (targetAnalyzeView) return analyzeView(ctx.draft).get();
      if (targetExportView) return exportView(ctx.draft).get();
      return null;
    },
    subscribe: (ctx, onChange) => {
      if (targetGameView) {
        return gameView(asLinesDraft(ctx)).subscribe(onChange);
      }
      if (targetAnalyzeView) {
        return analyzeView(ctx.draft).subscribe(onChange);
      }
      if (targetExportView) {
        return exportView(ctx.draft).subscribe(onChange);
      }
      return () => undefined;
    },
    isSatisfied: (ctx, baseline) => {
      if (targetGameView) {
        const current = gameView(asLinesDraft(ctx)).get();
        return current === targetGameView && current !== baseline;
      }
      if (targetAnalyzeView) {
        const current = analyzeView(ctx.draft).get();
        return current === targetAnalyzeView && current !== baseline;
      }
      if (targetExportView) {
        const current = exportView(ctx.draft).get();
        return current === targetExportView && current !== baseline;
      }
      return false;
    },
    performSkip: (ctx) => {
      const button = ctx.resolveTarget(selector);
      if (button) {
        button.click();
        return;
      }
      if (targetGameView) {
        gameView(asLinesDraft(ctx)).set(targetGameView);
      } else if (targetAnalyzeView) {
        analyzeView(ctx.draft).set(targetAnalyzeView);
      } else if (targetExportView) {
        exportView(ctx.draft).set(targetExportView);
      }
    },
  };
}

function createStageBridgeStep(
  prevLeaf: TourLeafNode,
  nextStage: TourStageNode,
): TourStepDef {
  const prevEntry =
    prevLeaf.steps[prevLeaf.steps.length - 1]?.entry ?? prevLeaf.entry;
  const selector = `[data-tour="stage-${nextStage.id}"]`;
  return {
    id: `bridge-stage-${prevLeaf.stage}-to-${nextStage.id}`,
    kind: "action",
    target: selector,
    title: `Move to ${nextStage.label}`,
    body: `Click ${nextStage.label} in the navigation bar to continue to the next stage.`,
    isFixed: true,
    pinToolbar: true,
    entry: prevEntry,
    before: async (ctx, signal) => {
      await ctx.closeSheet?.(signal);
    },
    captureBaseline: (ctx) => ctx.stage(),
    subscribe: (ctx, onChange) => ctx.stageSignal.subscribe(onChange),
    isSatisfied: (ctx, baseline) =>
      ctx.stage() === nextStage.id && baseline !== nextStage.id,
    performSkip: (ctx) => {
      const button = ctx.resolveTarget(selector);
      if (button) {
        button.click();
        return;
      }
      ctx.setStage(nextStage.id);
    },
  };
}

export function isTourLaunchAvailable(
  launchId: TourLaunchId,
  catalogOverride?: readonly TourStageNode[],
): boolean {
  const catalog = catalogOverride ?? tourCatalog;
  const available = listAvailableLeaves(catalog);
  if (launchId === "quick") {
    return quickTourEntries.length > 0 && available.length > 0;
  }
  if (launchId === "full") {
    return available.length > 0;
  }
  return available.some(
    (item) => item.stageNode.id === launchId || item.leaf.id === launchId,
  );
}

export function compileTour(
  launchId: TourLaunchId,
  catalogOverride?: readonly TourStageNode[],
): readonly CompiledStep[] {
  const catalog = catalogOverride ?? tourCatalog;
  const allAvailable = listAvailableLeaves(catalog);
  if (allAvailable.length === 0) return [];

  const stageCount = catalog.length;

  if (launchId === "quick") {
    const total = quickTourEntries.length;
    const quickCompiled: CompiledStep[] = quickTourEntries.map((item, idx) => {
      const stageIdx = catalog.findIndex((node) => node.id === item.stage);
      const stepNumber = idx + 1;
      const isLast = stepNumber === total;
      return {
        key: `quick:${item.step.id}`,
        step: item.step,
        launchId,
        stage: item.stage,
        stageLabel: item.stageLabel,
        stageIndex: stageIdx >= 0 ? stageIdx + 1 : stepNumber,
        stageCount,
        leafId: null,
        leafLabel: item.stageLabel,
        stepIndexInLeaf: stepNumber,
        leafStepCount: total,
        breadcrumb: `Quick tour · Step ${stepNumber} of ${total} · ~${item.remainingSeconds}s left`,
        isBridge: false,
        isLeafEnd: isLast,
        isFinalLeaf: isLast,
        nextLaunchId: null,
        nextLabel: null,
      };
    });

    const finalEntry = quickTourEntries[total - 1]?.step.entry;
    const wrapupEntry: TourStepEntry = {
      stage: finalEntry?.stage ?? "export",
      ...(finalEntry?.gameView ? { gameView: finalEntry.gameView } : {}),
      ...(finalEntry?.analyzeView
        ? { analyzeView: finalEntry.analyzeView }
        : {}),
      ...(finalEntry?.exportView ? { exportView: finalEntry.exportView } : {}),
    };

    quickCompiled.push({
      key: "quick:wrapup",
      step: {
        id: "tour-quick-complete-wrapup",
        kind: "intro",
        target: "body",
        placement: "center",
        title: "Thanks for watching!",
        body: "You just spun a verified pool and saw how Emotiona engineers it from exact payout targets, Rust genetic optimization, and 10,000-seed generation to analytics, export readiness, and reel authoring. Jump back into Playtest, explore the sandbox, or head back to Welcome.",
        entry: wrapupEntry,
        before: async (ctx, signal) => {
          await ctx.closeSheet?.(signal);
        },
      },
      launchId,
      stage: null,
      stageLabel: null,
      stageIndex: stageCount,
      stageCount,
      leafId: null,
      leafLabel: null,
      stepIndexInLeaf: 0,
      leafStepCount: 0,
      breadcrumb: "Quick tour · Complete",
      isBridge: false,
      isLeafEnd: false,
      isFinalLeaf: true,
      nextLaunchId: null,
      nextLabel: null,
    });

    return quickCompiled;
  }

  const selected =
    launchId === "full"
      ? allAvailable
      : allAvailable.filter(
          (item) => item.stageNode.id === launchId || item.leaf.id === launchId,
        );

  if (selected.length === 0) return [];

  const compiled: CompiledStep[] = [];
  const firstSelected = selected[0];

  if (launchId === "full" && firstSelected) {
    compiled.push({
      key: "full:intro",
      step: {
        id: "tour-welcome-intro",
        kind: "intro",
        target: "body",
        placement: "center",
        title: "Welcome to the Studio guided tour",
        body: "Learn Studio 1.x directly on the live workspace inside an isolated Orchard Free Spins sandbox. Your personal drafts, saved history, and browser storage stay untouched.",
        entry: firstSelected.leaf.entry,
      },
      launchId,
      stage: null,
      stageLabel: null,
      stageIndex: 0,
      stageCount,
      leafId: null,
      leafLabel: null,
      stepIndexInLeaf: 0,
      leafStepCount: 0,
      breadcrumb: "Guided tour · Welcome",
      isBridge: false,
      isLeafEnd: false,
      isFinalLeaf: false,
      nextLaunchId: null,
      nextLabel: null,
    });
  }

  for (let i = 0; i < selected.length; i += 1) {
    const current = selected[i];
    if (!current) continue;
    const { stageNode, stageNumber, leaf } = current;

    if (i > 0) {
      const previous = selected[i - 1];
      if (previous) {
        if (previous.stageNode.id === stageNode.id) {
          const bridgeStep = createSubtabBridgeStep(
            stageNode,
            previous.leaf,
            leaf,
          );
          const breadcrumb =
            launchId === "full"
              ? `${stageNumber} of ${stageCount} · ${stageNode.label} · Next: ${leaf.label}`
              : `${stageNode.label} · Next: ${leaf.label}`;
          compiled.push({
            key: `${launchId}:${bridgeStep.id}`,
            step: bridgeStep,
            launchId,
            stage: stageNode.id,
            stageLabel: stageNode.label,
            stageIndex: stageNumber,
            stageCount,
            leafId: previous.leaf.id,
            leafLabel: previous.leaf.label,
            stepIndexInLeaf: 0,
            leafStepCount: 0,
            breadcrumb,
            isBridge: true,
            isLeafEnd: false,
            isFinalLeaf: false,
            nextLaunchId: null,
            nextLabel: null,
          });
        } else if (launchId === "full") {
          const bridgeStep = createStageBridgeStep(previous.leaf, stageNode);
          compiled.push({
            key: `${launchId}:${bridgeStep.id}`,
            step: bridgeStep,
            launchId,
            stage: previous.stageNode.id,
            stageLabel: previous.stageNode.label,
            stageIndex: previous.stageNumber,
            stageCount,
            leafId: previous.leaf.id,
            leafLabel: previous.leaf.label,
            stepIndexInLeaf: 0,
            leafStepCount: 0,
            breadcrumb: `${previous.stageNumber} of ${stageCount} · ${previous.stageNode.label} → ${stageNode.label}`,
            isBridge: true,
            isLeafEnd: false,
            isFinalLeaf: false,
            nextLaunchId: null,
            nextLabel: null,
          });
        }
      }
    }

    const overallIndex = allAvailable.findIndex(
      (item) => item.leaf.id === leaf.id,
    );
    const nextOverall =
      overallIndex >= 0 ? allAvailable[overallIndex + 1] : undefined;
    const isFinalLeaf = nextOverall === undefined;
    const leafPath = formatLeafPath(stageNode, leaf);
    const leafStepCount = leaf.steps.length;

    for (let stepIdx = 0; stepIdx < leafStepCount; stepIdx += 1) {
      const step = leaf.steps[stepIdx];
      if (!step) continue;
      const stepNumber = stepIdx + 1;
      const isLeafEnd = stepIdx === leafStepCount - 1;
      const breadcrumb =
        launchId === "full"
          ? `${stageNumber} of ${stageCount} · ${leafPath} · ${stepNumber} of ${leafStepCount}`
          : `${leafPath} · ${stepNumber} of ${leafStepCount}`;
      const stepWithEntry: TourStepDef = step.entry
        ? step
        : { ...step, entry: leaf.entry };

      compiled.push({
        key: `${launchId}:${leaf.id}:${step.id}`,
        step: stepWithEntry,
        launchId,
        stage: stageNode.id,
        stageLabel: stageNode.label,
        stageIndex: stageNumber,
        stageCount,
        leafId: leaf.id,
        leafLabel: leaf.label,
        stepIndexInLeaf: stepNumber,
        leafStepCount,
        breadcrumb,
        isBridge: false,
        isLeafEnd,
        isFinalLeaf,
        nextLaunchId:
          isLeafEnd && nextOverall ? nextLaunchForLeaf(nextOverall) : null,
        nextLabel:
          isLeafEnd && nextOverall
            ? formatLeafPath(nextOverall.stageNode, nextOverall.leaf)
            : null,
      });
    }
  }

  const lastSelected = selected[selected.length - 1];
  if (launchId === "full" && lastSelected) {
    const finalEntry =
      lastSelected.leaf.steps[lastSelected.leaf.steps.length - 1]?.entry ??
      lastSelected.leaf.entry;
    const wrapupEntry: TourStepEntry = {
      stage: finalEntry.stage,
      ...(finalEntry.gameView ? { gameView: finalEntry.gameView } : {}),
      ...(finalEntry.analyzeView
        ? { analyzeView: finalEntry.analyzeView }
        : {}),
      ...(finalEntry.exportView ? { exportView: finalEntry.exportView } : {}),
    };
    compiled.push({
      key: "full:wrapup",
      step: {
        id: "tour-complete-wrapup",
        kind: "intro",
        target: "body",
        placement: "center",
        title: "You’ve completed the Studio guided tour",
        body: "You walked end-to-end through Game, Targets, Optimize, Generate, Analyze, and Export inside an isolated Orchard Free Spins sandbox. Choose where you’d like to go next, or reopen any section anytime from the ? Help menu.",
        entry: wrapupEntry,
        before: async (ctx, signal) => {
          await ctx.closeSheet?.(signal);
        },
      },
      launchId,
      stage: null,
      stageLabel: null,
      stageIndex: stageCount,
      stageCount,
      leafId: null,
      leafLabel: null,
      stepIndexInLeaf: 0,
      leafStepCount: 0,
      breadcrumb: "Guided tour · Complete",
      isBridge: false,
      isLeafEnd: false,
      isFinalLeaf: true,
      nextLaunchId: null,
      nextLabel: null,
    });
  }

  return compiled;
}
