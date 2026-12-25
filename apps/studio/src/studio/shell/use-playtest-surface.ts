import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { StudioDraft } from "../../model/draft";
import type {
  PlaytestLaunchOptions,
  Stage,
  StudioRegistry,
} from "../../model/registry";
import type { Dispatch, SetStateAction } from "react";

export interface StudioShellHandle {
  readonly holdsPendingSheet: () => boolean;
  readonly openPlaytest: (options?: PlaytestLaunchOptions) => void;
  /** Signs out, or asks first if the draft has edits. */
  readonly requestSignOut: (returnFocus?: HTMLElement | null) => void;
  readonly closeSignOut: () => void;
  /** Clears the way for a stage or section that Back or Forward reached. */
  readonly showEntry: () => void;
  readonly focusHeading: () => void;
}

interface PlaytestState {
  readonly visited: boolean;
  readonly open: boolean;
  readonly launch: PlaytestLaunchOptions | null;
  readonly returnStage: Stage | undefined;
  /** Playtest covers this stage only, and closes when another one is shown. */
  readonly openedForStage: Stage | undefined;
}

export const closedPlaytest: PlaytestState = {
  visited: false,
  open: false,
  launch: null,
  returnStage: undefined,
  openedForStage: undefined,
};

export function usePlaytestSurfaceState<Draft>(
  registry: StudioRegistry<Draft>,
) {
  const [playtestState, setPlaytestState] =
    useState<PlaytestState>(closedPlaytest);
  const playtestOpen = Boolean(registry.playtest && playtestState.open);
  const playtestReturnScrollRef = useRef<number | null>(null);
  const wasPlaytestOpenRef = useRef(false);
  return {
    playtestState,
    setPlaytestState,
    playtestOpen,
    playtestReturnScrollRef,
    wasPlaytestOpenRef,
  };
}

export function usePlaytestSurface<Draft>({
  draft,
  registry,
  stage,
  onOpenPlaytest,
  setDraftMenuOpen,
  setPreferencesOpen,
  setPhoneSheetOpen,
  playtestState,
  setPlaytestState,
  playtestReturnScrollRef,
}: {
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  stage: Stage | undefined;
  onOpenPlaytest: (() => void) | undefined;
  setDraftMenuOpen: Dispatch<SetStateAction<boolean>>;
  setPreferencesOpen: Dispatch<SetStateAction<boolean>>;
  setPhoneSheetOpen: Dispatch<SetStateAction<boolean>>;
  playtestState: PlaytestState;
  setPlaytestState: Dispatch<SetStateAction<PlaytestState>>;
  playtestReturnScrollRef: RefObject<number | null>;
}) {
  const openPlaytest = useCallback(
    (options?: PlaytestLaunchOptions) => {
      if (!registry.playtest || draft.pending.get()) return;
      onOpenPlaytest?.();
      draft.finishEdit();
      setDraftMenuOpen(false);
      setPhoneSheetOpen(false);
      setPreferencesOpen(false);
      setPlaytestState((previous) => {
        if (!previous.open) {
          playtestReturnScrollRef.current = window.scrollY;
        }
        const openedForStage = options?.fromStage ?? stage;
        return {
          visited: true,
          open: true,
          launch: options ?? null,
          returnStage: openedForStage,
          openedForStage,
        };
      });
    },
    [draft, onOpenPlaytest, registry.playtest, stage],
  );
  // The host can change the stage without openStage. Comparing with the stage
  // Playtest was opened for keeps it open when both change in one batch.
  useLayoutEffect(() => {
    if (!playtestState.open || playtestState.openedForStage === stage) return;
    playtestReturnScrollRef.current = null;
    setPlaytestState((previous) => ({ ...previous, open: false }));
  }, [playtestState, stage]);
  const closePlaytest = useCallback(() => {
    setPreferencesOpen(false);
    setPlaytestState((previous) =>
      previous.open ? { ...previous, open: false } : previous,
    );
  }, []);
  return { openPlaytest, closePlaytest };
}
