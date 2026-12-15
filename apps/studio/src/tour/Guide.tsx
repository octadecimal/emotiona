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
import type { PlaybackMilestone } from "../playback/Playback";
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

interface StopCard {
  readonly view: string;
  readonly title: string;
  readonly text: string;
  readonly next: string;
  readonly target: string;
  readonly placement?: Step["placement"];
}

interface StopDefinition extends StopCard {
  readonly id: string;
  readonly exercise?: boolean;
  readonly replay?: StopCard;
  readonly milestone?: PlaybackMilestone;
  readonly search?: "hold" | "best";
}

const stops = [
  {
    id: "welcome",
    view: "Midnight Valley",
    title: "Meet Midnight Valley",
    text: "How often should a slot machine pay, and how much? Emotiona helps game designers build a set of spin results to match. Let’s explore a sample. Your work stays safe.",
    next: "See the plan",
    target: ".workspace-frame",
  },
  {
    id: "plan",
    view: "Targets",
    title: "Plan the payouts",
    text: "Our sample needs a pool of 100,000 spin results with set counts for each payout. Imagine we need two that pay triple. An extra 7× payout can’t replace a missing 3×.",
    next: "Build the pool",
    target: "[data-tour='planned-mix']",
    placement: "left",
  },
  {
    id: "first-fill",
    view: "Playback",
    title: "Can we waste fewer spins?",
    text: "Each draw gives us one possible spin. We keep it if we still need that payout. By draw 208,421 the pool was full and we’d thrown away more spins than we’d kept. The run continued to all 500,000 draws.",
    next: "Try 110,000 draws",
    target: "[data-tour='playback-milestone']",
    milestone: "fill",
  },
  {
    id: "shortfall",
    view: "Overview",
    title: "See what’s missing",
    text: "We’re missing 5,442 results. In this sample the 2–5× range pays 3×. We kept 4,154 of the 4,200 we planned, so 46 are missing. What if we keep the plan and change the odds, the chance of drawing each payout?",
    next: "Find better odds",
    target: ".overview-shortfall",
  },
  {
    id: "search",
    view: "Optimize",
    title: "Find better odds",
    text: "Without drawing any spins, Emotiona estimates which odds could fill the pool in fewer draws. Each round it mixes promising sets of odds and makes a few random changes. That’s a genetic algorithm.",
    next: "See what it found",
    target: ".optimize-chart",
    search: "hold",
  },
  {
    id: "estimate",
    view: "Optimize",
    title: "The best estimate",
    text: "A new set might inherit the 3× odds from one set and the 7× odds from another. The best estimate after 32 rounds is 100,348 draws. We still need to test it.",
    next: "Test the new odds",
    target: ".optimize-metrics > :first-child",
    search: "best",
  },
  {
    id: "new-fill",
    view: "Playback",
    title: "The new odds fill the pool",
    text: "The new odds gave us more of the missing payouts. This time the pool filled at draw 101,960. We kept drawing until the same 110,000-draw limit.",
    next: "Compare the runs",
    target: "[data-tour='playback-milestone']",
    milestone: "fill",
  },
  {
    id: "compare",
    view: "Compare",
    title: "Draws to fill the pool fell from 208,421 to 101,960",
    text: "In the same 110,000 draws, we went from 5,442 empty spots to a full pool. The designer can replay the exact mix they planned. We drew more big payouts, so the average paid back rose from 74.01% to 108.72% across all draws, even discarded spins. The planned payouts stayed the same.",
    next: "Explore the details",
    target: ".compare-summary > :first-child",
    placement: "bottom",
  },
  {
    id: "exercise",
    view: "Targets",
    title: "Back to the original plan",
    text: "Return to player (RTP) is the average share of credits paid back. Try 0.031% if you like. It resets when you leave.",
    next: "Rewind the first run",
    target: "[data-tour='planned-mix'] h2",
    placement: "left",
    exercise: true,
  },
  {
    id: "divergence",
    view: "Playback",
    title: "See what we kept",
    text: "At draw 149,259, Raw (candidate RTP) counts all draws and Kept (retained RTP) counts the results we kept. Once there are enough zero payouts, further zeroes count only toward Raw.",
    next: "View distribution",
    target: ".playback-chart",
    milestone: "divergence",
  },
  {
    id: "distribution",
    view: "Overview",
    title: "Compare the distributions",
    text: "Violet shows all draws and mint shows the results we kept. Each uses its own total. The scale gives rare payouts enough room to be seen.",
    next: "Inspect the 100×+ bucket",
    target: ".overview-distribution",
  },
  {
    id: "bucket",
    view: "Buckets",
    title: "Follow seed 50,430",
    text: "A seed is a number that recreates a result with the same settings. We kept seed 50,430, which paid 150×. Replay it at draw 2,140.",
    next: "Replay draw",
    target: "tr:has([data-tour-replay='50430'])",
    replay: {
      view: "Playback",
      title: "Replay draw 2,140",
      text: "Playback returns to seed 50,430 in draw order. Its payout and kept status come from the original run.",
      next: "Check the new pool",
      target: "[data-tour='replayed-seed']",
    },
  },
  {
    id: "checks",
    view: "Checks",
    title: "Check the new pool",
    text: "All five checks passed. After Finish, use Run to revisit a result or export this pool and reopen it to check it again.",
    next: "Finish",
    target: ".checks-header",
  },
] as const satisfies readonly StopDefinition[];

export type TourStop = StopDefinition & {
  readonly id: (typeof stops)[number]["id"];
};

const TooltipContext = createContext<{
  shown: boolean;
  detail: StopCard | undefined;
  stop: TourStop | undefined;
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
  const exercise = context?.stop?.exercise ? context.exercise : null;
  const title = useId();
  const text = useId();
  const primary = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (shown) primary.current?.focus({ preventScroll: true });
  }, [index, context?.detail, shown]);
  return (
    <div
      {...tooltipProps}
      ref={context?.card}
      className="tour-card"
      data-tour-stop={context?.stop?.id}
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
          {context?.detail?.view}
        </span>
        <span>
          {index + 1} of {size}
        </span>
      </div>
      <div className="tour-progress" aria-hidden="true">
        {stops.map(({ id }, item) => (
          <span key={id} data-reached={item <= index} />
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
    stop: TourStop,
    replaying: boolean,
    signal: AbortSignal,
    selector: string,
    retrying: boolean,
  ) => Promise<void>;
  readonly ready: (stop: TourStop) => void;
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
  const retrying = useRef(false);
  const readyFrame = useRef(0);
  const retryButton = useRef<HTMLButtonElement>(null);
  const controls = useRef<ExerciseControls>(null);
  const card = useRef<HTMLDivElement>(null);
  const currentStop: TourStop | undefined = stops[index];
  const currentCard = (replaying && currentStop?.replay) || currentStop;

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
    if (!shown || !currentCard) return;
    const selector = currentCard.target;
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
  }, [currentCard, reduce, shown, stickyHeight, target]);

  const shiftOptions = {
    padding: { top: stickyHeight + 16, right: 16, bottom: 16, left: 16 },
    crossAxis: true,
  };

  const steps: Step[] = stops.map((stop: TourStop) => {
    const replay = replaying ? stop.replay : undefined;
    const detail = replay ?? stop;
    return {
      target: () => target(detail.target),
      placement: phone ? "bottom" : (detail.placement ?? "right"),
      title: detail.title,
      content: detail.text,
      locale: { next: detail.next, last: detail.next, skip: "Skip tour" },
      before: async () => {
        pending.current?.abort();
        cancelAnimationFrame(readyFrame.current);
        const controller = new AbortController();
        pending.current = controller;
        const retry = retrying.current;
        retrying.current = false;
        await prepare(
          stop,
          Boolean(replay),
          controller.signal,
          detail.target,
          retry,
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
                      retrying.current = true;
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
      value={{
        shown,
        detail: currentCard,
        stop: currentStop,
        exercise,
        controls,
        card,
        stickyHeight,
      }}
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
            if (
              event.action === ACTIONS.NEXT &&
              event.index === stops.length - 1
            )
              onFinish();
            else if (
              event.action === ACTIONS.NEXT &&
              currentStop?.replay &&
              !replaying
            )
              setReplaying(true);
            else if (event.action === ACTIONS.PREV && replaying)
              setReplaying(false);
            else if (
              event.action === ACTIONS.NEXT ||
              event.action === ACTIONS.PREV
            ) {
              setReplaying(false);
              setIndex(event.index + (event.action === ACTIONS.PREV ? -1 : 1));
            }
          } else if (event.type === EVENTS.TOOLTIP) {
            setShown(true);
            if (currentStop)
              readyFrame.current = requestAnimationFrame(() =>
                ready(currentStop),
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
