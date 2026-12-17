import type { StudioDraft } from "../studio-preview/draft";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { gameView } from "../studio-preview/lines-game-view";
import type { Stage } from "../studio-preview/registry";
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
    available: false,
    children: [
      {
        id: "analyze:results",
        stage: "analyze",
        label: "Results",
        available: false,
        entry: { stage: "analyze", analyzeView: "Results", requiresRun: true },
        steps: [],
      },
      {
        id: "analyze:breakdowns",
        stage: "analyze",
        label: "Breakdowns",
        available: false,
        entry: {
          stage: "analyze",
          analyzeView: "Breakdowns",
          requiresRun: true,
        },
        steps: [],
      },
      {
        id: "analyze:experiments",
        stage: "analyze",
        label: "Experiments",
        available: false,
        entry: {
          stage: "analyze",
          analyzeView: "Experiments",
          requiresRun: true,
        },
        steps: [],
      },
    ],
  },
  {
    id: "export",
    label: "Export",
    available: false,
    children: [
      {
        id: "export:readiness",
        stage: "export",
        label: "Readiness",
        available: false,
        entry: { stage: "export", exportView: "Readiness", requiresRun: true },
        steps: [],
      },
      {
        id: "export:package",
        stage: "export",
        label: "Package",
        available: false,
        entry: { stage: "export", exportView: "Package", requiresRun: true },
        steps: [],
      },
      {
        id: "export:replay",
        stage: "export",
        label: "Round replay",
        available: false,
        entry: {
          stage: "export",
          exportView: "Round replay",
          requiresRun: true,
        },
        steps: [],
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

function subtabSelector(leaf: TourLeafNode): string {
  if (leaf.stage === "game" && leaf.id.startsWith("game:")) {
    return `[data-tour="game-tab-${leaf.id.slice("game:".length)}"]`;
  }
  return `[data-tour="subtab-${leaf.id}"]`;
}

function createSubtabBridgeStep(
  stageNode: TourStageNode,
  prevLeaf: TourLeafNode,
  nextLeaf: TourLeafNode,
): TourStepDef {
  const targetView = nextLeaf.entry.gameView;
  const selector = subtabSelector(nextLeaf);
  return {
    id: `bridge-subtab-${prevLeaf.id}-to-${nextLeaf.id}`,
    kind: "action",
    target: selector,
    title: `Open ${nextLeaf.label}`,
    body: `Click the ${nextLeaf.label} tab to continue through ${stageNode.label}.`,
    entry: prevLeaf.entry,
    captureBaseline: (ctx) =>
      targetView ? gameView(asLinesDraft(ctx)).get() : null,
    subscribe: (ctx, onChange) => {
      if (!targetView) return () => undefined;
      return gameView(asLinesDraft(ctx)).subscribe(onChange);
    },
    isSatisfied: (ctx, baseline) => {
      if (!targetView) return false;
      const current = gameView(asLinesDraft(ctx)).get();
      return current === targetView && current !== baseline;
    },
    performSkip: (ctx) => {
      const button = ctx.resolveTarget(selector);
      if (button) {
        button.click();
        return;
      }
      if (targetView) {
        gameView(asLinesDraft(ctx)).set(targetView);
      }
    },
  };
}

function createStageBridgeStep(
  prevLeaf: TourLeafNode,
  nextStage: TourStageNode,
): TourStepDef {
  const selector = `[data-tour="stage-${nextStage.id}"]`;
  return {
    id: `bridge-stage-${prevLeaf.stage}-to-${nextStage.id}`,
    kind: "action",
    target: selector,
    title: `Move to ${nextStage.label}`,
    body: `Click ${nextStage.label} in the navigation bar to continue to the next stage.`,
    isFixed: true,
    pinToolbar: true,
    entry: prevLeaf.entry,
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

  return compiled;
}
