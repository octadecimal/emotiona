import * as AlertDialog from "@radix-ui/react-alert-dialog";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ACTIONS, EVENTS, Joyride, STATUS } from "react-joyride";
import type { Step, TooltipRenderProps } from "react-joyride";
import type { ReactNode, RefObject } from "react";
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
import type { SceneCard, TourScene } from "./scene";

interface Section<Id extends string> {
  readonly label: string;
  readonly cards: readonly SceneCard<Id>[];
}

function guideSteps<Id extends string>(sections: readonly Section<Id>[]) {
  return sections.flatMap(({ label, cards }) =>
    cards.flatMap((card, cardIndex) =>
      card.targets.map((selector, targetIndex) => ({
        id: card.id,
        label,
        selector,
        targetIndex,
        cardIndex,
        cards,
        detail: card.details?.[targetIndex] ?? card,
      })),
    ),
  );
}

const TooltipContext = createContext<{
  shown: boolean;
  current: ReturnType<typeof guideSteps>[number] | undefined;
  exercise: PayoutDraft | null;
  extra: ReactNode;
  controls: RefObject<ExerciseControls | null>;
  card: RefObject<HTMLDivElement | null>;
  stickyHeight: number;
} | null>(null);

function GuidedTooltip({
  index,
  step,
  tooltipProps,
  skipProps,
  backProps,
  primaryProps,
}: TooltipRenderProps) {
  const context = useContext(TooltipContext);
  const shown = context?.shown ?? false;
  const current = context?.current;
  const exercise = context?.exercise;
  const title = useId();
  const text = useId();
  const primary = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (shown) primary.current?.focus({ preventScroll: true });
  }, [index, shown]);

  return (
    <div
      {...tooltipProps}
      ref={context?.card}
      className="tour-card"
      data-tour-stop={current?.id}
      data-tour-target={current?.targetIndex}
      aria-labelledby={title}
      aria-describedby={text}
      style={{
        visibility: shown ? "visible" : "hidden",
        maxHeight: `calc(100dvh - ${(context?.stickyHeight ?? 0) + 32}px)`,
      }}
    >
      {current && (
        <>
          <div className="tour-card-header">
            <span>
              <span aria-hidden="true">✧ </span>
              {current.label}
            </span>
            <span>
              {current.cardIndex + 1} of {current.cards.length}
            </span>
          </div>
          <div className="tour-progress" aria-hidden="true">
            {current.cards.map(({ id }, item) => (
              <span key={id} data-reached={item <= current.cardIndex} />
            ))}
          </div>
        </>
      )}
      <h2 id={title}>{step.title}</h2>
      <p id={text}>{step.content}</p>
      {context && exercise && shown && (
        <PlannedMixExercise original={exercise} controls={context.controls} />
      )}
      {shown && context?.extra}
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

interface GuideProps<Id extends string> {
  readonly sections: readonly Section<Id>[];
  readonly scene: TourScene<Id>;
  readonly exercise: PayoutDraft | null;
  readonly extra?: (id: Id, targetIndex: number) => ReactNode;
  readonly ready?: (id: Id, targetIndex: number) => void;
  readonly onSkip: () => void;
  readonly onFinish: () => void;
}

export function Guide<Id extends string>({
  sections,
  scene,
  exercise,
  extra,
  ready,
  onSkip,
  onFinish,
}: GuideProps<Id>) {
  const { stickyHeight } = useStudioNavigation();
  const [index, setIndex] = useState(0);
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
  const sceneRef = useRef(scene);
  const sequence = useMemo(() => guideSteps(sections), [sections]);
  const current = sequence[index];

  useLayoutEffect(() => {
    sceneRef.current = scene;
  }, [scene]);

  useLayoutEffect(
    () => () => {
      pending.current?.abort();
      cancelAnimationFrame(readyFrame.current);
      sceneRef.current.exit();
    },
    [],
  );

  function leave() {
    pending.current?.abort();
    cancelAnimationFrame(readyFrame.current);
    scene.exit();
  }

  function skip() {
    leave();
    onSkip();
  }

  useEffect(() => {
    function dismiss(event: KeyboardEvent) {
      if (event.key === "Tab" && !shown && !error) event.preventDefault();
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (controls.current?.closeSlider()) return;
      controls.current?.discard();
      pending.current?.abort();
      cancelAnimationFrame(readyFrame.current);
      scene.exit();
      onSkip();
    }
    document.addEventListener("keydown", dismiss, true);
    return () => document.removeEventListener("keydown", dismiss, true);
  }, [error, onSkip, scene, shown]);

  useLayoutEffect(() => {
    if (!shown || !current) return;
    const selector = current.selector;
    let frame = 0;
    function place() {
      const item = scene.root()?.querySelector<HTMLElement>(selector);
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
  }, [current, reduce, shown, stickyHeight, scene]);

  const shiftOptions = {
    padding: { top: stickyHeight + 16, right: 16, bottom: 16, left: 16 },
    crossAxis: true,
  };

  const steps: Step[] = sequence.map(
    ({ id, targetIndex, detail, selector }) => ({
      target: () => scene.root()?.querySelector<HTMLElement>(selector) ?? null,
      placement:
        phone || !detail.view || detail.view === "Compare" ? "bottom" : "right",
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
        await scene.prepare(id, targetIndex, controller.signal, retry);
        controller.signal.throwIfAborted();
        if (reduce) {
          const item = scene.root()?.querySelector<HTMLElement>(selector);
          if (item) placeTourTarget(item, stickyHeight);
        }
      },
    }),
  );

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
                    onClick={skip}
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
                      setAttempt((value) => value + 1);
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
        current,
        exercise,
        extra: current && extra?.(current.id, current.targetIndex),
        controls,
        card,
        stickyHeight,
      }}
    >
      <Joyride
        key={attempt}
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
          if (event.status === STATUS.SKIPPED) skip();
          else if (event.type === EVENTS.STEP_AFTER) {
            if (event.action !== ACTIONS.NEXT && event.action !== ACTIONS.PREV)
              return;

            setShown(false);
            const next = event.index + (event.action === ACTIONS.PREV ? -1 : 1);
            const entry = sequence[next];
            if (!entry) {
              leave();
              onFinish();
            } else {
              if (entry.id !== current?.id) leave();
              setIndex(next);
            }
          } else if (event.type === EVENTS.TOOLTIP) {
            setShown(true);
            if (current && ready)
              readyFrame.current = requestAnimationFrame(() => {
                if (!pending.current?.signal.aborted)
                  ready(current.id, current.targetIndex);
              });
          } else if (
            event.type === EVENTS.ERROR ||
            event.type === EVENTS.TARGET_NOT_FOUND
          ) {
            if (!pending.current?.signal.aborted) {
              setShown(false);
              setError(
                event.error?.message || "The sample did not open this step.",
              );
            }
          }
        }}
      />
    </TooltipContext.Provider>
  );
}
