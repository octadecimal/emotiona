import type { Stage } from "../model/registry";
import type { TourLaunchId, TourLeafId } from "../stage-kit/signals";

export interface TourMenuLeaf {
  readonly id: TourLeafId;
  readonly label: string;
  readonly available: boolean;
}

export interface TourMenuStage {
  readonly id: Stage;
  readonly label: string;
  readonly available: boolean;
  /** The only tour of a stage that has no subsections. */
  readonly directLeaf?: TourMenuLeaf | undefined;
  readonly children: readonly TourMenuLeaf[];
}

// The Tour popover shows this before the tour itself has loaded, so this file must
// not import the steps.
export const tourMenu: readonly TourMenuStage[] = [
  {
    id: "game",
    label: "Game",
    available: true,
    children: [
      { id: "game:overview", label: "Overview", available: true },
      { id: "game:symbols", label: "Symbols", available: true },
      { id: "game:reels", label: "Reels", available: true },
      { id: "game:paytable", label: "Paytable", available: true },
      { id: "game:paylines", label: "Paylines", available: true },
      { id: "game:win-rules", label: "Win rules", available: true },
      { id: "game:features", label: "Features", available: true },
    ],
  },
  {
    id: "targets",
    label: "Targets",
    available: true,
    directLeaf: { id: "targets:overview", label: "Targets", available: true },
    children: [],
  },
  {
    id: "optimize",
    label: "Optimize",
    available: true,
    directLeaf: { id: "optimize:overview", label: "Optimize", available: true },
    children: [],
  },
  {
    id: "generate",
    label: "Generate",
    available: true,
    directLeaf: { id: "generate:overview", label: "Generate", available: true },
    children: [],
  },
  {
    id: "analyze",
    label: "Analyze",
    available: true,
    children: [
      { id: "analyze:results", label: "Results", available: true },
      { id: "analyze:breakdowns", label: "Breakdowns", available: true },
      { id: "analyze:experiments", label: "Experiments", available: true },
    ],
  },
  {
    id: "export",
    label: "Export",
    available: true,
    children: [
      { id: "export:readiness", label: "Readiness", available: true },
      { id: "export:package", label: "Package", available: true },
      { id: "export:replay", label: "Round replay", available: true },
    ],
  },
];

// Registry section IDs that have a tour of their own, or share one.
const sectionTours: Partial<
  Record<Stage, Readonly<Record<string, TourLeafId>>>
> = {
  game: {
    Overview: "game:overview",
    Symbols: "game:symbols",
    Reels: "game:reels",
    Paytable: "game:paytable",
    Paylines: "game:paylines",
    "Win Rules": "game:win-rules",
    Features: "game:features",
  },
  analyze: {
    Overview: "analyze:results",
    Distribution: "analyze:results",
    Sessions: "analyze:results",
    "Symbols & Lines": "analyze:breakdowns",
    Features: "analyze:breakdowns",
    "Pool Diversity": "analyze:breakdowns",
    Convergence: "analyze:experiments",
    "Compare Runs": "analyze:experiments",
    "Parameter Sweep": "analyze:experiments",
  },
  export: {
    Readiness: "export:readiness",
    Package: "export:package",
    "Round replay": "export:replay",
  },
};

/** The tour for the section on screen, or for its stage where it has none. */
export function sectionTour(
  stage: Stage,
  sectionId: string | undefined,
): TourLaunchId {
  return sectionTours[stage]?.[sectionId ?? ""] ?? stage;
}

/** The visible name of a running tour: section tours are named by section. */
export function tourName(launchId: TourLaunchId): string {
  if (launchId === "quick") return "Live tour";
  if (launchId === "full") return "Full tour";
  const section = tourMenu
    .flatMap((stage) => [
      stage,
      ...(stage.directLeaf ? [stage.directLeaf] : []),
      ...stage.children,
    ])
    .find((node) => node.id === launchId);
  return section ? `${section.label} tour` : "Tour";
}
