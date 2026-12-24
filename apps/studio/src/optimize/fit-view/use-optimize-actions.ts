import { createElement, useLayoutEffect } from "react";
import type {
  EditorProps,
  StageAction,
  StageActions,
  StageHeading,
} from "../../model/registry";
import type { LinesDraft } from "../../model/lines-draft";
import { optimizeActionState } from "../../fit/optimize-action-state";
import { RepeatIcon } from "../../stage-kit/icons";
import type { FitSession } from "./policy";

export function useOptimizeActions({
  draft,
  available,
  openStage,
  actions,
  startRun,
  canStart,
  canApply,
  applying,
  candidate,
  applied,
  running,
  untilTarget,
  stopping,
  isLattice,
  subtitle,
  sheetApply,
  openTuning,
  badge,
}: Pick<EditorProps<LinesDraft>, "draft" | "available" | "openStage"> & {
  actions: FitSession;
  startRun: () => void;
  canStart: boolean;
  canApply: boolean;
  applying: boolean;
  candidate: string | undefined;
  applied: boolean;
  running: boolean;
  untilTarget: boolean;
  stopping: boolean;
  isLattice: boolean;
  subtitle: string;
  sheetApply: boolean;
  openTuning: () => void;
  badge: Pick<StageHeading, "badge" | "badgeTone" | "badgeLive" | "badgeTitle">;
}) {
  const generate = available.includes("generate");
  useLayoutEffect(() => {
    const state = optimizeActionState(draft);
    const canSkipCandidate = Boolean(candidate && generate && !applied);
    const run: StageAction = {
      label:
        candidate || applied
          ? "Run again"
          : isLattice
            ? "Run step search"
            : "Run optimization",
      quiet: canSkipCandidate,
      ...(canSkipCandidate && {
        iconPosition: "start",
        icon: createElement(RepeatIcon),
      }),
      onClick: startRun,
      disabled: !canStart,
      tourId: "optimize-run",
    };
    const next: StageAction = {
      label: applied ? "Continue to Generate" : "Skip to Generate",
      onClick: () => openStage("generate"),
      disabled: applying,
    };
    const cancel = { label: "Cancel", onClick: actions.cancel };
    let slot: StageActions;
    if (running) {
      slot = untilTarget
        ? {
            running: true,
            primary: {
              label: stopping ? "Verifying…" : "Stop & verify",
              onClick: actions.stop,
              disabled: stopping,
            },
            secondary: [cancel],
          }
        : { running: true, primary: cancel };
    } else if (applied) {
      slot = generate ? { primary: next, secondary: [run] } : { primary: run };
    } else if (candidate) {
      slot = {
        primary: {
          label: applying ? "Applying…" : "Apply " + candidate,
          ...(!sheetApply && { tourId: "optimize-apply" }),
          disabled: !canApply,
          onClick: () => void actions.apply(),
        },
        running: sheetApply,
        secondary: generate ? [run, next] : [run],
      };
    } else {
      slot = { primary: run, ...(generate && { secondary: [next] as const }) };
    }
    state.set({
      actions: slot,
      subtitle,
      heading: {
        ...badge,
        inspectorAction: {
          label: "Tuning",
          tourId: "optimize-priorities-trigger",
          onClick: openTuning,
        },
      },
    });
    return () => state.set(undefined);
  }, [
    draft,
    generate,
    openStage,
    actions,
    startRun,
    canStart,
    canApply,
    applying,
    candidate,
    applied,
    running,
    untilTarget,
    stopping,
    isLattice,
    subtitle,
    sheetApply,
    openTuning,
    badge,
  ]);
}
