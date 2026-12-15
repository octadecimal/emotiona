import * as AlertDialog from "@radix-ui/react-alert-dialog";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ACTIONS, EVENTS, Joyride, STATUS } from "react-joyride";
import type { Step, TooltipRenderProps } from "react-joyride";
import type { RefObject } from "react";
import { useStudioNavigation } from "../studio-navigation";
import type { PayoutDraft } from "../targets/payout-draft";
import { PlannedMixExercise } from "./PlannedMixExercise";
import type { ExerciseControls } from "./PlannedMixExercise";
import {
  cardGap,
  placeTourTarget,
  spotlightPadding,
  targetGap,
} from "./position";

const stops = [
  {
    view: "Midnight Valley",
    title: "Meet Midnight Valley",
    text: "This guided sample has its own runs. Your Studio workspace stays as you left it.",
    next: "Review the mix",
    target: ".workspace-frame",
  },
  {
    view: "Targets",
    title: "Review the planned mix",
    text: "Raise the odds to 0.031% to see how many draws you save. The sample resets the odds when you leave this step.",
    next: "Generate the pool",
    target: "[data-tour='planned-mix']",
  },
  {
    view: "Playback",
    title: "Watch the curves separate",
    text: "Once the zero-payout quota fills, later zeroes still count toward candidate RTP. Keeping fewer of them lifts retained RTP.",
    next: "See the last fill",
    target: ".playback-chart",
  },
  {
    view: "Playback",
    title: "All quotas fill",
    text: "The final quota fills at draw 208,421. The generator still evaluates all 500,000 draws, discarding the rest.",
    next: "View distribution",
    target: "[data-tour='playback-milestone']",
  },
  {
    view: "Overview",
    title: "Compare the distributions",
    text: "Violet shows all candidates and mint shows retained seeds. Both use their own total. The log scale keeps rare payouts readable.",
    next: "Inspect the 100×+ bucket",
    target: ".overview-distribution",
  },
  {
    view: "Buckets",
    title: "Follow seed 50,430",
    text: "This seed paid 150× and was kept. Replay it to return to its original position at draw 2,140.",
    next: "Replay draw",
    target: "tr:has([data-tour-replay='50430'])",
  },
  {
    view: "Targets",
    title: "Try a tighter budget",
    text: "Keep the same starting seed, targets and quotas. Try retaining 100,000 seeds with only 110,000 draws.",
    next: "Generate with 110,000 draws",
    target: "[data-tour='budget']",
  },
  {
    view: "Overview",
    title: "See where the pool falls short",
    text: "The run kept 94,558 seeds, leaving 5,442 missing across seven buckets. Try changing the odds to supply those payouts.",
    next: "Start experiment",
    target: "[data-tour-action='experiment']",
  },
  {
    view: "Optimize",
    title: "Watch the search evolve",
    text: "Over 32 generations, the strongest models pass their odds to new variants. The mint line tracks the best estimated supply efficiency.",
    next: "Inspect best",
    target: ".optimize-chart",
  },
  {
    view: "Optimize",
    title: "Examine generation 32",
    text: "The best model estimates 100,348 draws. It supplies more positive payouts while keeping the quotas, seed and budget fixed.",
    next: "Generate variant",
    target: ".optimize-odds",
  },
  {
    view: "Playback",
    title: "Measure the new fill point",
    text: "The changed odds filled all quotas at draw 101,960. The run still samples all 110,000 draws.",
    next: "Compare with the tight run",
    target: "[data-tour='playback-milestone']",
  },
  {
    view: "Compare",
    title: "Compare the two tight runs",
    text: "Candidate RTP rose from 74.01% to 108.72%. The same quotas brought retained RTP to 96.00% with a full pool.",
    next: "Review checks",
    target: ".compare-summary > :first-child",
  },
  {
    view: "Checks",
    title: "Check the pool and export",
    text: "This pool passed all five checks. Export pool JSON to save the inputs and retained seeds, or open that file to verify the run by replaying it.",
    next: "Finish",
    target: ".checks-header",
  },
] as const;

const replayStop = {
  view: "Playback",
  title: "Replay draw 2,140",
  text: "Playback returns to seed 50,430 in draw order. Its payout and retained status come from the original run.",
  next: "Tighten budget",
  target: "[data-tour='replayed-seed']",
};

const TooltipContext = createContext<{
  shown: boolean;
  exercise: PayoutDraft | null;
  controls: RefObject<ExerciseControls | null>;
  card: RefObject<HTMLDivElement | null>;
  stickyHeight: number;
} | null>(null);

function GuidedTooltip({
  index,
  size,
  step,
  tooltipProps,
  skipProps,
  backProps,
  primaryProps,
}: TooltipRenderProps) {
  const context = useContext(TooltipContext);
  const shown = context?.shown ?? false;
  const exercise = index === 1 ? context?.exercise : null;
  const title = useId();
  const text = useId();
  const primary = useRef<HTMLButtonElement>(null);
  const view =
    step.title === replayStop.title ? replayStop.view : stops[index]?.view;
  useLayoutEffect(() => {
    if (shown) primary.current?.focus({ preventScroll: true });
  }, [index, step.title, shown]);
  return (
    <div
      {...tooltipProps}
      ref={context?.card}
      className="tour-card"
      aria-labelledby={title}
      aria-describedby={text}
      style={{
        visibility: shown ? "visible" : "hidden",
        maxHeight: `calc(100dvh - ${(context?.stickyHeight ?? 0) + 32}px)`,
      }}
    >
      <div className="tour-card-header">
        <span>
          <span aria-hidden="true">✧ </span>
          {view}
        </span>
        <span>
          {index + 1} of {size}
        </span>
      </div>
      <div className="tour-progress" aria-hidden="true">
        {stops.map(({ title }, item) => (
          <span key={title} data-reached={item <= index} />
        ))}
      </div>
      <h2 id={title}>{step.title}</h2>
      <p id={text}>{step.content}</p>
      {context && exercise && shown && (
        <PlannedMixExercise original={exercise} controls={context.controls} />
      )}
      <div
        className="tour-card-actions"
        onClickCapture={() => context?.controls.current?.discard()}
      >
        <button {...skipProps} type="button" className="button button-quiet">
          Skip tour
        </button>
        {index > 0 && (
          <button {...backProps} type="button" className="button button-quiet">
            Back
          </button>
        )}
        {/* Keep Joyride's Tab trap and let the layout effect own initial focus. */}
        <button
          {...primaryProps}
          data-action={undefined}
          type="button"
          ref={primary}
          className="button button-primary"
        >
          {primaryProps.title}
        </button>
      </div>
    </div>
  );
}

interface GuideProps {
  readonly exercise: PayoutDraft | null;
  readonly prepare: (
    index: number,
    replaying: boolean,
    signal: AbortSignal,
    selector: string,
  ) => Promise<void>;
  readonly ready: (index: number) => void;
  readonly target: (selector: string) => HTMLElement | null;
  readonly onSkip: () => void;
  readonly onFinish: () => void;
}

export function Guide({
  exercise,
  prepare,
  ready,
  target,
  onSkip,
  onFinish,
}: GuideProps) {
  const { stickyHeight } = useStudioNavigation();
  const [index, setIndex] = useState(0);
  const [replaying, setReplaying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [phone, setPhone] = useState(
    () => matchMedia("(max-width: 640px)").matches,
  );
  const [reduce] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const pending = useRef<AbortController | null>(null);
  const readyFrame = useRef(0);
  const retryButton = useRef<HTMLButtonElement>(null);
  const controls = useRef<ExerciseControls>(null);
  const card = useRef<HTMLDivElement>(null);
  const currentStop = replaying && index === 5 ? replayStop : stops[index];

  useEffect(
    () => () => {
      pending.current?.abort();
      cancelAnimationFrame(readyFrame.current);
    },
    [],
  );

  useEffect(() => {
    function dismiss(event: KeyboardEvent) {
      if (event.key === "Tab" && !shown && !error) event.preventDefault();
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (controls.current?.closeSlider()) return;
      controls.current?.discard();
      onSkip();
    }
    document.addEventListener("keydown", dismiss, true);
    return () => document.removeEventListener("keydown", dismiss, true);
  }, [error, onSkip, shown]);

  useLayoutEffect(() => {
    if (!shown || !currentStop) return;
    const selector = currentStop.target;
    let frame = 0;
    function place() {
      const item = target(selector);
      const narrow = matchMedia("(max-width: 640px)").matches;
      setPhone(narrow);
      if (item) {
        const cardHeight = narrow
          ? card.current?.getBoundingClientRect().height
          : 0;
        placeTourTarget(item, stickyHeight, cardHeight);
      }
    }
    function resize() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    }
    if (reduce) resize();
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      cancelAnimationFrame(frame);
    };
  }, [currentStop, reduce, shown, stickyHeight, target]);

  const shiftOptions = {
    padding: { top: stickyHeight + 16, right: 16, bottom: 16, left: 16 },
    crossAxis: true,
  };

  const steps: Step[] = stops.map((stop, stepIndex) => {
    const detail = replaying && stepIndex === 5 ? replayStop : stop;
    return {
      target: () => target(detail.target),
      placement: phone ? "bottom" : stepIndex === 1 ? "left" : "right",
      title: detail.title,
      content: detail.text,
      locale: { next: detail.next, last: detail.next, skip: "Skip tour" },
      before: async () => {
        pending.current?.abort();
        cancelAnimationFrame(readyFrame.current);
        const controller = new AbortController();
        pending.current = controller;
        await prepare(
          stepIndex,
          replaying && stepIndex === 5,
          controller.signal,
          detail.target,
        );
      },
    };
  });

  if (error) {
    return (
      <AlertDialog.Root open>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="tour-wait">
            <AlertDialog.Content
              className="tour-card"
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                retryButton.current?.focus({ preventScroll: true });
              }}
              onCloseAutoFocus={(event) => event.preventDefault()}
            >
              <AlertDialog.Title className="sr-only">
                Guided tour paused
              </AlertDialog.Title>
              <AlertDialog.Description>{error}</AlertDialog.Description>
              <div className="tour-card-actions">
                <AlertDialog.Cancel asChild>
                  <button
                    className="button button-quiet"
                    type="button"
                    onClick={onSkip}
                  >
                    Skip tour
                  </button>
                </AlertDialog.Cancel>
                <AlertDialog.Action asChild>
                  <button
                    className="button button-primary"
                    ref={retryButton}
                    type="button"
                    onClick={() => {
                      setError(null);
                      setAttempt((current) => current + 1);
                    }}
                  >
                    Retry step
                  </button>
                </AlertDialog.Action>
              </div>
            </AlertDialog.Content>
          </AlertDialog.Overlay>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    );
  }

  return (
    <TooltipContext.Provider
      value={{ shown, exercise, controls, card, stickyHeight }}
    >
      <Joyride
        key={`${replaying}:${attempt}`}
        continuous
        run
        scrollToFirstStep
        stepIndex={index}
        steps={steps}
        tooltipComponent={GuidedTooltip}
        options={{
          arrowColor: "#253746",
          arrowSize: 7,
          blockTargetInteraction: true,
          beforeTimeout: 0,
          dismissKeyAction: false,
          offset: cardGap,
          overlayClickAction: false,
          overlayColor: "rgba(6, 10, 17, .68)",
          scrollDuration: reduce ? 0 : 360,
          scrollOffset: stickyHeight + targetGap,
          skipScroll: reduce,
          skipBeacon: true,
          spotlightPadding,
          spotlightRadius: 10,
          zIndex: 150,
        }}
        floatingOptions={{ strategy: "fixed", shiftOptions }}
        styles={{
          tooltip: { width: "min(364px, calc(100vw - 32px))", padding: 0 },
        }}
        onEvent={(event) => {
          if (event.status === STATUS.SKIPPED) onSkip();
          else if (event.type === EVENTS.STEP_AFTER) {
            setShown(false);
            if (event.action === ACTIONS.NEXT && event.index === 12) onFinish();
            else if (
              event.action === ACTIONS.NEXT &&
              event.index === 5 &&
              !replaying
            )
              setReplaying(true);
            else if (
              event.action === ACTIONS.NEXT ||
              event.action === ACTIONS.PREV
            ) {
              setReplaying(false);
              setIndex(event.index + (event.action === ACTIONS.PREV ? -1 : 1));
            }
          } else if (event.type === EVENTS.TOOLTIP) {
            setShown(true);
            readyFrame.current = requestAnimationFrame(() =>
              ready(event.index),
            );
          } else if (
            event.type === EVENTS.ERROR ||
            event.type === EVENTS.TARGET_NOT_FOUND
          ) {
            if (!pending.current?.signal.aborted)
              setError(
                event.error?.message || "The sample did not open this step.",
              );
          }
        }}
      />
    </TooltipContext.Provider>
  );
}
