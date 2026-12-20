import { createContext, useContext } from "react";
import type { Placement } from "react-joyride";
import type { AnalyzeView } from "../model/analyze-view";
import type { ExportView } from "../model/export-view";
import type { GenerationReport } from "../runs/report";
import type { SavedGenerationRun } from "../runs/selection";
import type { StudioDraft, StudioSelection } from "../model/draft";
import type { GameView } from "../model/lines-game-view";
import type { PlaytestLaunchOptions, Stage } from "../model/registry";

export type TourLeafId =
  | "game:overview"
  | "game:symbols"
  | "game:reels"
  | "game:paytable"
  | "game:paylines"
  | "game:win-rules"
  | "game:features"
  | "targets:overview"
  | "optimize:overview"
  | "generate:overview"
  | "analyze:results"
  | "analyze:breakdowns"
  | "analyze:experiments"
  | "export:readiness"
  | "export:package"
  | "export:replay";

export type TourLaunchId = "quick" | "full" | Stage | TourLeafId;

export type TourEvent =
  | { readonly type: "overview:shuffle" }
  | { readonly type: "reels:scrub" }
  | { readonly type: "reels:inspect" }
  | { readonly type: "paylines:overlay" }
  | { readonly type: "win-rules:interact" }
  | { readonly type: "features:test-open" }
  | { readonly type: "features:test-step" }
  | { readonly type: "optimize:candidate" }
  | { readonly type: "optimize:replay" }
  | { readonly type: "generate:started"; readonly jobId: string }
  | { readonly type: "generate:completed"; readonly runId: string }
  | { readonly type: "generate:failed"; readonly jobId: string }
  | { readonly type: "generate:vessel" }
  | { readonly type: "generate:weights" }
  | { readonly type: "generate:saved-select"; readonly runId: string }
  | { readonly type: "generate:replay" }
  | { readonly type: "analyze:metric" }
  | { readonly type: "analyze:session-scrub" }
  | { readonly type: "export:check-expand" }
  | { readonly type: "export:package-card" }
  | { readonly type: "export:replay-step" };

export interface TourHostContextValue {
  readonly active: boolean;
  /** A tour is loading behind the screen the member started it from. */
  readonly loading: boolean;
  readonly launchId: TourLaunchId | null;
  readonly startTour: (
    launchId: TourLaunchId,
    launcher?: HTMLElement | null,
  ) => void;
  readonly endTour: () => void;
  readonly setSheetDock: (element: HTMLElement | null) => void;
  readonly stickyHeight: number;
  readonly setStickyHeight: (height: number) => void;
  readonly pinToolbar: boolean;
  readonly setPinToolbar: (pinned: boolean) => void;
}

export interface TourStepEntry {
  readonly stage: Stage;
  readonly gameView?: GameView | undefined;
  readonly analyzeView?: AnalyzeView | undefined;
  readonly exportView?: ExportView | undefined;
  readonly requiresRun?: boolean | undefined;
  /**
   * With `requiresRun`, opens the step without a run when preparing one fails,
   * instead of stopping the tour on an error card.
   */
  readonly fallbackOnRunError?: boolean | undefined;
  readonly resetCanonicalDraft?: boolean | undefined;
}

export interface TourReadableSignal<T> {
  readonly get: () => T;
  readonly subscribe: (listener: () => void) => () => void;
}

export interface TourGenerationSnapshot {
  readonly owner: string;
  readonly current: SavedGenerationRun | null;
  readonly report: GenerationReport | null;
  readonly saved: readonly SavedGenerationRun[];
}

export interface TourStepContext {
  readonly draft: StudioDraft<unknown>;
  readonly stage: () => Stage | undefined;
  readonly stageSignal: TourReadableSignal<Stage | undefined>;
  readonly setStage: (stage: Stage) => void;
  readonly inspect: (selected: StudioSelection) => void;
  readonly sandboxRoot: () => HTMLElement | null;
  readonly sheetDock: () => HTMLElement | null;
  readonly closeSheet?: ((signal?: AbortSignal) => Promise<void>) | undefined;
  readonly resolveTarget: (selector: string) => HTMLElement | null;
  readonly openPlaytest?:
    ((options?: PlaytestLaunchOptions) => void) | undefined;
  readonly generation?: (() => TourGenerationSnapshot | null) | undefined;
  readonly generationSignal?:
    TourReadableSignal<TourGenerationSnapshot | null> | undefined;
  readonly isCompleted?: boolean | undefined;
}

export type TourStepKind = "intro" | "explain" | "action";

export type TourDemoAction =
  | {
      readonly type: "wait";
      readonly ms: number;
    }
  | {
      readonly type: "click";
      readonly selector: string;
      /** Skips the click when it returns false as the action begins. */
      readonly when?: ((ctx: TourStepContext) => boolean) | undefined;
      readonly moveMs?: number | undefined;
      readonly hoverMs?: number | undefined;
      readonly afterMs?: number | undefined;
      readonly fallback?: ((ctx: TourStepContext) => void) | undefined;
    }
  | {
      readonly type: "click-sequence";
      readonly selector: string;
      readonly times: number;
      readonly intervalMs?: number | undefined;
      readonly moveMs?: number | undefined;
      readonly hoverMs?: number | undefined;
      readonly afterMs?: number | undefined;
    }
  | {
      readonly type: "slider";
      readonly selector: string;
      readonly delta: number;
      readonly moveMs?: number | undefined;
      readonly dragMs?: number | undefined;
      readonly afterMs?: number | undefined;
    }
  | {
      readonly type: "type";
      readonly selector: string;
      readonly value: string;
      readonly moveMs?: number | undefined;
      readonly keyDelayMs?: number | undefined;
      readonly afterMs?: number | undefined;
    }
  | {
      readonly type: "custom";
      readonly run: (
        ctx: TourStepContext,
        signal: AbortSignal,
      ) => Promise<void> | void;
      readonly afterMs?: number | undefined;
    };

export interface TourExitClick {
  readonly selector: string;
  readonly closeSheetFirst?: boolean | undefined;
  readonly moveMs?: number | undefined;
}

export interface TourStepDef {
  readonly id: string;
  readonly kind: TourStepKind;
  readonly target: string;
  readonly title: string;
  readonly body: string;
  readonly preparingMessage?: string | undefined;
  readonly placement?: Placement | "auto" | "center" | undefined;
  readonly isFixed?: boolean | undefined;
  readonly pinToolbar?: boolean | undefined;
  /** Align the entire control above the phone dock with the card above it. */
  readonly phoneTargetAtEnd?: boolean | undefined;
  /**
   * Minimum dwell time in milliseconds when autoplay is active.
   */
  readonly autoPlayMs?: number | undefined;
  /**
   * Optional sequence of virtual-mouse interactions played while autoplay is
   * active on this step.
   */
  readonly demoActions?: readonly TourDemoAction[] | undefined;
  /**
   * Optional navigation button clicked by the virtual mouse right before
   * advancing to the next step (e.g. a Game sub-tab or top-header stage tab).
   */
  readonly exitClick?: TourExitClick | undefined;
  /**
   * For action steps: whether satisfying the action advances automatically to
   * the next step. Defaults to `true`. Set `false` on repeatable or continuous
   * controls (sliders, scrubbers, toggles, multi-item inspectors) so the user
   * sees `Completed ✓` + `Next` and can keep interacting until ready.
   */
  readonly autoAdvance?: boolean | undefined;
  /**
   * Allows pointer interaction inside the spotlighted target even on explain
   * steps (action steps always allow target interaction).
   */
  readonly allowTargetInteraction?: boolean | undefined;
  readonly entry?: TourStepEntry | undefined;
  readonly before?:
    | ((ctx: TourStepContext, signal: AbortSignal) => Promise<void> | void)
    | undefined;
  readonly captureBaseline?: ((ctx: TourStepContext) => unknown) | undefined;
  readonly subscribe?:
    | ((
        ctx: TourStepContext,
        onChange: (event?: TourEvent) => void,
      ) => () => void)
    | undefined;
  readonly isSatisfied?:
    | ((
        ctx: TourStepContext,
        baseline: unknown,
        lastEvent: TourEvent | null,
      ) => boolean)
    | undefined;
  readonly performSkip?:
    ((ctx: TourStepContext) => Promise<void> | void) | undefined;
}

const listeners = new Set<(event: TourEvent) => void>();

export function emitTourEvent(event: TourEvent): void {
  for (const listener of [...listeners]) {
    listener(event);
  }
}

export function subscribeTourEvent(
  listener: (event: TourEvent) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const TourHostContext = createContext<TourHostContextValue | null>(null);

export function useTourHost(): TourHostContextValue | null {
  return useContext(TourHostContext);
}
