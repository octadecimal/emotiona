import { useLayoutEffect, useRef } from "react";
import { signal, type StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import type { StageActions } from "../model/registry";
import type { CommandStripProps } from "./discovery/command-strip";

type Header = { readonly actions: StageActions; readonly subtitle: string };
type Draft = StudioDraft<LinesDraft>;
const states = new WeakMap<
  Draft,
  ReturnType<typeof signal<Header | undefined>>
>();

export function generateActionState(draft: Draft) {
  let state = states.get(draft);
  if (!state) {
    state = signal<Header | undefined>(undefined);
    states.set(draft, state);
  }
  return state;
}

// Keep job callbacks current without refreshing the shell on each progress sample.
export function GenerateHeader({
  draft,
  command,
  phone,
  preset,
  reviewPayoutOnly = false,
  stale = false,
  payoutOnly = false,
  active,
}: {
  draft: Draft;
  command: Omit<CommandStripProps, "progressPct">;
  phone: boolean;
  preset: string;
  reviewPayoutOnly?: boolean;
  /** The finished result on screen is earlier than the draft, or may be. */
  stale?: boolean;
  /** Complete-round targets withhold Search again. */
  payoutOnly?: boolean;
  active: boolean;
}) {
  const callbacks = useRef(command);
  useLayoutEffect(() => {
    callbacks.current = command;
  });
  const state = generateActionState(draft);
  const pause = Boolean(command.onPauseJob);
  const resume = Boolean(command.onResumeJob);
  const start = Boolean(command.onStartDefault);
  const searchAgain = Boolean(command.onSearchAgain);
  const analyze = Boolean(command.onAnalyze);
  const budget = Boolean(command.onOpenBudget);
  const disabled = Boolean(command.jobActionsDisabled);
  const blocked = Boolean(command.startDisabled);
  const count = command.cursor?.budget;
  const subtitle = phone
    ? preset
    : `${preset} budget · ${count?.toLocaleString() ?? "—"} seeds${command.jobIdShort ? " · plan frozen for this run" : ""}`;
  useLayoutEffect(() => {
    if (!active) return;
    const settings = {
      label: "Budget",
      tourId: "generate-open-budget",
      onClick: () => callbacks.current.onOpenBudget?.(),
      icon: (
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      ),
    };
    const next = {
      label: "Analyze result",
      disabled: !analyze,
      onClick: () => callbacks.current.onAnalyze?.(),
      icon: (
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M4 12h16m-7-7 7 7-7 7" />
        </svg>
      ),
    };
    const control = {
      label: (pause ? "Pause" : "Resume") + (phone ? " search" : ""),
      disabled,
      onClick: () =>
        pause
          ? callbacks.current.onPauseJob?.()
          : callbacks.current.onResumeJob?.(),
      icon: (
        <svg
          aria-hidden="true"
          className="generation-control-icon"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d={pause ? "M8 5v14M16 5v14" : "M7 4v16l13-8z"} />
        </svg>
      ),
    };
    const again = {
      label: "Search again",
      disabled: blocked,
      onClick: () => callbacks.current.onSearchAgain?.(),
    };
    const review = {
      label: "Review payout-only launch",
      onClick: settings.onClick,
    };
    // An earlier result offers a new search first, and Analyze second.
    const fresh = !stale
      ? undefined
      : payoutOnly
        ? review
        : searchAgain
          ? again
          : undefined;
    const rest = [
      ...(analyze ? [next] : []),
      ...(budget && fresh !== review ? [settings] : []),
    ];
    const [first, second] = rest;
    const actions: StageActions =
      pause || resume
        ? phone
          ? { running: true, primary: control }
          : { running: true, secondary: [settings, control], primary: next }
        : fresh
          ? {
              primary: fresh,
              ...(!phone && first
                ? {
                    secondary: second
                      ? ([first, second] as const)
                      : ([first] as const),
                  }
                : {}),
            }
          : start || analyze
            ? {
                primary: start
                  ? {
                      label: "Start search",
                      ...(!phone && { tourId: "generate-start" }),
                      disabled: blocked,
                      onClick: () => callbacks.current.onStartDefault?.(),
                    }
                  : next,
                ...(!phone && analyze && searchAgain && budget
                  ? { secondary: [again, settings] as const }
                  : !phone && analyze && searchAgain
                    ? { secondary: [again] as const }
                    : !phone && budget
                      ? { secondary: [settings] as const }
                      : {}),
              }
            : phone && reviewPayoutOnly && budget
              ? { primary: review }
              : { running: true, primary: budget && !phone ? settings : next };
    state.set({ actions, subtitle });
    return () => state.set(undefined);
  }, [
    state,
    active,
    phone,
    pause,
    resume,
    start,
    searchAgain,
    analyze,
    budget,
    disabled,
    blocked,
    reviewPayoutOnly,
    stale,
    payoutOnly,
    subtitle,
  ]);
  return null;
}
