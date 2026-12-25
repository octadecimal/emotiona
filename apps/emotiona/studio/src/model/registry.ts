import type { ComponentType, ReactNode } from "react";
import type { StudioDraft, StudioSelection } from "./draft";

export const stages = {
  game: "Game",
  targets: "Targets",
  optimize: "Optimize",
  generate: "Generate",
  analyze: "Analyze",
  export: "Export",
};

export const panels = {
  inspector: "Inspector",
  preview: "Preview",
  math: "Math",
  issues: "Issues",
  jobs: "Jobs",
};

export type Stage = keyof typeof stages;
export type Panel = keyof typeof panels;

export const stageOrder: readonly Stage[] = [
  "game",
  "targets",
  "optimize",
  "generate",
  "analyze",
  "export",
];

export const panelOrder: readonly Panel[] = [
  "inspector",
  "preview",
  "math",
  "issues",
  "jobs",
];

export type PlaytestPreferredSource = "natural-draft" | "natural" | "final";

export interface PlaytestLaunchOptions {
  readonly fromStage?: Stage | undefined;
  readonly source?: PlaytestPreferredSource | undefined;
}

export interface PlaytestWorkspaceProps<Draft> {
  /** Playtest owns its two tabs inside the shell's column or phone sheet. */
  readonly shell?: {
    readonly phone: boolean;
    readonly inspector: HTMLElement | null;
    readonly openInspector: () => void;
    readonly closeInspector: () => void;
  };
  readonly shortcutsSuspended?: boolean;
  readonly draft: StudioDraft<Draft>;
  readonly source: StudioSource;
  readonly returnStage: Stage | undefined;
  readonly launchOptions: PlaytestLaunchOptions | null;
  readonly onClose: () => void;
  readonly openStage: (stage: Stage) => void;
}

/** `review` means the game menu opened for the user to decide. */
export type DraftSaveOutcome = "saved" | "failed" | "review";
export type DraftBlockerKind = "conflict" | "archived" | "deleted" | "pending";

export interface EditorProps<Draft> {
  readonly draft: StudioDraft<Draft>;
  readonly stage: Stage | undefined;
  readonly available: readonly Stage[];
  readonly inspect: (selected: StudioSelection) => void;
  readonly openStage: (stage: Stage) => void;
  readonly openPlaytest?: (options?: PlaytestLaunchOptions) => void;
  readonly gameTitle?: string;
  readonly draftSave?: {
    readonly reason: string;
    readonly neverSaved: boolean;
    readonly disabled: boolean;
    readonly save: () => Promise<DraftSaveOutcome>;
  };
  /** Why the draft cannot be saved as it stands, and where to resolve it. */
  readonly draftBlocker?: {
    readonly kind: DraftBlockerKind;
    readonly reason: string;
    readonly open: () => void;
  };
  /** True when the shell renders this stage's section navigation in the rail/strip. */
  readonly shellSections?: boolean;
}

export interface StudioStageSection {
  readonly id: string;
  readonly label: string;
  readonly group?: string | undefined;
  readonly tourId?: string | undefined;
  readonly requiresResult?: boolean | undefined;
}

export interface StudioStageSections<Draft> {
  readonly items: readonly StudioStageSection[];
  readonly navLabel: string;
  readonly navRole?: "group" | "navigation" | undefined;
  readonly defaultUnlockedId?: string | undefined;
  readonly read: (draft: StudioDraft<Draft>) => {
    readonly get: () => string;
    readonly subscribe: (listener: () => void) => () => void;
  };
  readonly select: (
    draft: StudioDraft<Draft>,
    id: string,
    options?: { readonly automatic?: boolean },
  ) => void;
}

/** Code that loads when it is first needed. */
export interface OnDemand<Value> {
  /**
   * Callers share a load in progress. A failed one is forgotten, so the next
   * call tries again.
   */
  readonly load: () => Promise<Value>;
  readonly loaded: () => Value | undefined;
}

export type StudioView<Props> =
  ComponentType<Props> | OnDemand<ComponentType<Props>>;

export function isOnDemand<Props>(
  view: StudioView<Props>,
): view is OnDemand<ComponentType<Props>> {
  return "load" in view;
}

export interface StageAction {
  readonly quiet?: boolean;
  readonly iconPosition?: "start";
  readonly label: string;
  readonly desktopOnly?: boolean;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly icon?: ReactNode;
  readonly tourId?: string;
  /** Stays enabled while an edit is pending, to lead back to it. */
  readonly whilePending?: boolean;
  readonly describedBy?: string;
}

export interface StageActions {
  readonly primary: StageAction;
  readonly secondary?: readonly [StageAction, StageAction?];
  readonly palette?: readonly StageAction[];
  readonly accessory?: (props: {
    readonly phone: boolean;
    readonly disabled: boolean;
  }) => ReactNode;
  readonly running?: boolean;
}

export interface StageHeading {
  readonly badge?: string;
  readonly badgeTone?: "good" | "attention";
  readonly badgeLive?: boolean;
  readonly badgeTitle?: string;
  readonly inspectorAction?: StageAction;
  /** One status chip. Narrow headers show it in place of the subtitle. */
  readonly status?: ReactNode;
}

/** What Studio can prove about a stage's own output in the committed draft. */
export interface StageEvidence {
  readonly done: boolean;
  /** At most three words, shown beside the stage name in the open rail. */
  readonly note?: string;
  readonly tone?: "attention";
  /** The tooltip and the stage button's description. */
  readonly detail: string;
}

export interface StudioEditor<Draft> {
  /**
   * Read only for a committed revision, and shown once the member has moved
   * past the stage. A stage without it never earns a tick this way.
   */
  readonly evidence?: (draft: StudioDraft<Draft>) => StageEvidence;
  /** Identifies the active section's own buffer, whose recovery actions need the shell. */
  readonly ownsPendingEdit?: (draft: StudioDraft<Draft>) => boolean;
  readonly heading?: (draft: StudioDraft<Draft>) => StageHeading | undefined;
  readonly scrollWorkspace?: boolean;
  /** Stable per-draft source for actions and subtitles that change between edits. */
  readonly actionState?: (draft: StudioDraft<Draft>) => {
    readonly get: () => unknown;
    readonly subscribe: (listener: () => void) => () => void;
  };
  readonly actions?: (props: EditorProps<Draft>) => StageActions | undefined;
  readonly requires: readonly string[];
  readonly View: StudioView<EditorProps<Draft>>;
  readonly sections?: StudioStageSections<Draft> | undefined;
}

export interface StudioSource {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly description?: string;
  readonly badge?: string;
  readonly category?: "classic" | "showcase";
  /** The first three stops of five reels, row by row, drawn on Home. */
  readonly preview?: readonly {
    readonly icon: string;
    readonly color: string;
  }[];
  readonly kind: "quick" | "template" | "custom";
  readonly input: () => unknown;
}

export interface StudioFooterSummary {
  readonly targetRtp?: string;
  readonly hitRate?: string;
}

export interface StudioRegistry<Draft> {
  // The host supplies capabilities from trusted registration or authorized
  // service state. Route parameters and local preferences never grant access.
  readonly capabilities: ReadonlySet<string>;
  readonly decode: (input: unknown) => Draft;
  readonly modes: (draft: Draft) => readonly { id: string; label: string }[];
  readonly sources: readonly StudioSource[];
  /** Dedicated sandbox-only source used by the interactive guided tour (absent from `sources`). */
  readonly tourSource?: StudioSource;
  /** Offered only in the New game chooser (absent from `sources`). */
  readonly blankSource?: StudioSource;
  readonly contextualHelp?: boolean;
  readonly editors: Readonly<Partial<Record<Stage, StudioEditor<Draft>>>>;
  readonly panels: Readonly<
    Partial<Record<Panel, ComponentType<EditorProps<Draft>>>>
  >;
  readonly panelCapabilities?: Readonly<
    Partial<Record<Panel, readonly string[]>>
  >;
  readonly playtest?: StudioView<PlaytestWorkspaceProps<Draft>>;
  /** Wraps the whole workspace, including phone sheets, with draft-wide context. */
  readonly DraftScope?: ComponentType<{
    readonly draft: StudioDraft<Draft>;
    readonly children: ReactNode;
  }>;
  readonly issueCount?: (draft: StudioDraft<Draft>) => number;
  readonly jumpSymbols?: (draft: StudioDraft<Draft>) => readonly {
    readonly id: string;
    readonly name: string;
    readonly icon?: ReactNode;
  }[];
  readonly footerSummary?: (
    draft: StudioDraft<Draft>,
  ) => StudioFooterSummary | undefined;
  readonly stageSubtitle?: (
    draft: StudioDraft<Draft>,
    source: StudioSource,
    stage: Stage,
  ) => string | undefined;
  readonly stageAttention?: (
    draft: StudioDraft<Draft>,
    stage: Stage,
  ) => string | undefined;
}

export function readStage(input: string | null): Stage | undefined {
  return stageOrder.find((stage) => stage === input);
}

export function availableStages<Draft>(
  registry: StudioRegistry<Draft>,
): Stage[] {
  return stageOrder.filter((stage) =>
    registry.editors[stage]?.requires.every((capability) =>
      registry.capabilities.has(capability),
    ),
  );
}

export function landingStage(
  available: readonly Stage[],
  kind: StudioSource["kind"],
  requested?: Stage,
  remembered?: Stage,
): Stage | undefined {
  const startingStage: Stage = kind === "quick" ? "targets" : "game";
  return (
    [requested, remembered, startingStage].find(
      (stage) => stage !== undefined && available.includes(stage),
    ) ?? available[0]
  );
}
