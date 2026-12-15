import * as AlertDialog from "@radix-ui/react-alert-dialog";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { EVENTS, Joyride } from "react-joyride";
import type { Step, TooltipRenderProps } from "react-joyride";
import { useStudioNavigation } from "../studio-navigation";
import type { TourLaunch } from "./catalog";
import type { ExerciseControls } from "./PlannedMixExercise";
import {
  cardGap,
  placeTourTarget,
  spotlightPadding,
  targetGap,
} from "./position";
import type { SceneCard, TourAttempt, TourScene } from "./scene";

interface Section<Id extends string> {
  readonly id: Exclude<TourLaunch, "full">;
  readonly label: string;
  readonly cards: readonly SceneCard<Id>[];
}

function guideSteps<Id extends string>(sections: readonly Section<Id>[]) {
  return sections.flatMap(({ id: section, label, cards }, sectionIndex) => {
    const prompts = cards.flatMap((card) =>
      card.targets.map((selector, targetIndex) => ({
        key: `${card.id}:${targetIndex}`,
        id: card.id,
        section,
        sectionIndex,
        label,
        selector,
        targetIndex,
        detail: card.details?.[targetIndex] ?? card,
      })),
    );
    return prompts.map((prompt, index) => ({
      ...prompt,
      number: index + 1,
      total: prompts.length,
    }));
  });
}

type Prompt = ReturnType<typeof guideSteps>[number];
type Outcome = { readonly message: string; readonly example: boolean };
export type VisitResult = Outcome & Pick<Prompt, "key" | "section" | "label">;
type Operation = "prepare" | "retry" | "skip";
type FailureKind = "exercise" | "setup";
type Visit = {
  readonly index: number;
  readonly boundary: number;
  readonly operation: Operation;
};

const TooltipContext = createContext<{
  shown: boolean;
  prompt: Prompt;
  sectionCount: number;
  card: RefObject<HTMLDivElement | null>;
  exercise: boolean;
  extra: ReactNode;
  evidence: Outcome | undefined;
  stickyHeight: number;
  onBack: (() => void) | undefined;
  onContinue: (() => void) | undefined;
  onNext: (() => void) | undefined;
  onRetry: (() => void) | undefined;
  onSkipExercise: (() => void) | undefined;
  onSkip: () => void;
  nextLabel: string;
} | null>(null);

function GuidedTooltip({ step, tooltipProps }: TooltipRenderProps) {
  const context = useContext(TooltipContext);
  const title = useId();
  const text = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const primary = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (!context?.shown) return;
    if (!context.exercise) {
      primary.current?.focus({ preventScroll: true });
      return;
    }
    const element = context.card.current;
    if (!element) return;
    const observer = new MutationObserver(moveFocus);
    function moveFocus() {
      const target = element?.querySelector<HTMLElement>(
        "[data-tour-focus]:not([disabled]):not([aria-disabled='true'])",
      );
      if (!target) return;
      observer.disconnect();
      if (
        document.activeElement === heading.current ||
        document.activeElement === document.body
      ) {
        target.focus({ preventScroll: true });
      }
    }
    heading.current?.focus({ preventScroll: true });
    observer.observe(element, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-tour-focus", "disabled", "aria-disabled"],
    });
    moveFocus();
    return () => observer.disconnect();
  }, [context?.card, context?.exercise, context?.prompt.key, context?.shown]);

  if (!context) return null;
  const { prompt, evidence } = context;
  return (
    <div
      {...tooltipProps}
      ref={context.card}
      className="tour-card"
      data-tour-stop={prompt.id}
      data-tour-target={prompt.targetIndex}
      aria-labelledby={title}
      aria-describedby={text}
      style={
        {
          visibility: context.shown ? "visible" : "hidden",
          "--tour-sticky-height": `${context.stickyHeight}px`,
        } as CSSProperties
      }
    >
      <div className="tour-card-header">
        <span>
          Section {prompt.sectionIndex + 1} of {context.sectionCount} ·{" "}
          {prompt.label}
        </span>
        <span>
          {prompt.number} of {prompt.total}
        </span>
      </div>
      <div
        className="tour-progress"
        role="progressbar"
        aria-label="Section progress"
        aria-valuemin={0}
        aria-valuemax={prompt.total}
        aria-valuenow={prompt.number}
      >
        {Array.from({ length: prompt.total }, (_, index) => (
          <span key={index} data-reached={index < prompt.number} />
        ))}
      </div>
      <h2 id={title} ref={heading} tabIndex={-1}>
        {step.title}
      </h2>
      <p id={text}>{step.content}</p>
      {context.shown && context.extra}
      {evidence && (
        <p className="tour-evidence">
          {evidence.example && <strong>Example. </strong>}
          {evidence.message}
        </p>
      )}
      <div className="tour-card-actions">
        <button
          type="button"
          className="button button-quiet"
          onClick={context.onSkip}
        >
          Skip tour
        </button>
        {context.onBack && (
          <button
            type="button"
            className="button button-quiet"
            onClick={context.onBack}
          >
            Back
          </button>
        )}
        {context.onSkipExercise && (
          <button
            type="button"
            className="button button-quiet"
            onClick={context.onSkipExercise}
          >
            Skip this exercise
          </button>
        )}
        {context.onRetry && (
          <button
            type="button"
            className="button button-secondary"
            onClick={context.onRetry}
          >
            Try again
          </button>
        )}
        {context.onNext && (
          <button
            ref={primary}
            type="button"
            className={
              context.onContinue
                ? "button button-secondary"
                : "button button-primary"
            }
            onClick={context.onNext}
          >
            {context.nextLabel}
          </button>
        )}
        {context.onContinue && (
          <button
            type="button"
            className="button button-primary"
            onClick={context.onContinue}
          >
            Continue to next section
          </button>
        )}
      </div>
    </div>
  );
}

interface GuideProps<Id extends string> {
  readonly launch: TourLaunch;
  readonly sections: readonly Section<Id>[];
  readonly scene: TourScene<Id>;
  readonly extra?: (
    id: Id,
    targetIndex: number,
    attempt: TourAttempt,
    controls: RefObject<ExerciseControls | null>,
    history: readonly VisitResult[],
  ) => ReactNode;
  readonly onSkip: () => void;
  readonly onFinish: () => void;
}

export function Guide<Id extends string>({
  launch,
  sections,
  scene,
  extra,
  onSkip,
  onFinish,
}: GuideProps<Id>) {
  const { stickyHeight } = useStudioNavigation();
  const sequence = useMemo(() => guideSteps(sections), [sections]);
  const [visit, setVisit] = useState<Visit>(() => {
    const start = Math.max(
      0,
      sequence.findIndex(({ section }) => section === launch),
    );
    return { index: start, boundary: start, operation: "prepare" };
  });
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, Outcome>>(
    () => new Map(),
  );
  const history = useMemo(
    () =>
      sequence.flatMap(({ key, section, label }) => {
        const outcome = outcomes.get(key);
        return outcome ? [{ key, section, label, ...outcome }] : [];
      }),
    [sequence, outcomes],
  );
  const [ready, setReady] = useState<{ visit: Visit; attempt: TourAttempt }>();
  const [shown, setShown] = useState<Visit>();
  const [error, setError] = useState<{
    visit: Visit;
    message: string;
    kind: FailureKind;
  }>();
  const [announcement, setAnnouncement] = useState("");
  const [phone, setPhone] = useState(
    () => matchMedia("(max-width: 640px)").matches,
  );
  const [reduce] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const pending = useRef<AbortController | null>(null);
  const controls = useRef<ExerciseControls>(null);
  const card = useRef<HTMLDivElement>(null);
  const sceneRef = useRef(scene);
  const current = sequence[visit.index];
  const next = sequence[visit.index + 1];
  const previous = sequence[visit.index - 1];
  const outcome = current && outcomes.get(current.key);
  const evidence = outcome ?? (previous && outcomes.get(previous.key));
  const sectionEnd =
    !next || (launch !== "full" && next.section !== current?.section);
  const attempt = ready?.visit === visit ? ready.attempt : undefined;
  const visible = shown === visit;
  const failure = error?.visit === visit ? error : undefined;
  const isExercise = Boolean(current?.detail.exercise && !outcome);
  const canGoBack = visit.index > visit.boundary;

  useLayoutEffect(() => {
    sceneRef.current = scene;
  }, [scene]);

  useLayoutEffect(
    () => () => {
      if (!pending.current || pending.current.signal.aborted) return;
      pending.current.abort();
      controls.current?.discard();
      sceneRef.current.exit();
    },
    [],
  );

  function abandonAttempt() {
    pending.current?.abort();
    controls.current?.discard();
    sceneRef.current.exit();
  }

  function navigate(
    index: number,
    operation: Operation = "prepare",
    boundary = visit.boundary,
  ) {
    abandonAttempt();
    setVisit({ index, operation, boundary });
  }

  function leave() {
    abandonAttempt();
    onSkip();
  }

  function record(message: string, example: boolean) {
    if (!current) return;
    setOutcomes((history) =>
      new Map(history).set(current.key, { message, example }),
    );
    setAnnouncement(example ? `Example. ${message}` : message);
    navigate(sectionEnd ? visit.index : visit.index + 1);
  }

  function recordFailure(reason: unknown, kind: FailureKind = "setup") {
    abandonAttempt();
    setError({
      visit,
      kind,
      message:
        reason instanceof Error && reason.message
          ? reason.message
          : "The sample did not open this step.",
    });
  }

  const process = useEffectEvent(async (controller: AbortController) => {
    if (!current) return;
    const { signal } = controller;
    function live() {
      return !signal.aborted && pending.current === controller;
    }
    try {
      if (visit.operation === "skip") {
        const result = await scene.skip?.(
          current.id,
          current.targetIndex,
          signal,
        );
        if (live()) record(result ?? "This exercise was skipped.", true);
        return;
      }
      await scene.prepare(
        current.id,
        current.targetIndex,
        signal,
        visit.operation === "retry",
        outcome?.message,
      );
      if (!live()) return;
      if (reduce) {
        const target = sceneRef.current
          .root()
          ?.querySelector<HTMLElement>(current.selector);
        if (target) placeTourTarget(target, stickyHeight);
      }
      const handle: TourAttempt = {
        signal,
        outcome: outcome?.message,
        complete(message) {
          if (live() && isExercise) record(message, false);
        },
        fail(reason) {
          if (live()) recordFailure(reason, isExercise ? "exercise" : "setup");
        },
      };
      setReady({ visit, attempt: handle });
    } catch (reason) {
      if (live()) recordFailure(reason);
    }
  });

  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    // Let React finish committing the previous prompt before preparing the next view.
    queueMicrotask(() => {
      if (!controller.signal.aborted) void process(controller);
    });
    return () => controller.abort();
  }, [visit]);

  const dismiss = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (
      event.target instanceof HTMLSelectElement &&
      event.target.matches(":open")
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    if (controls.current?.closeSlider()) return;
    const chooser = card.current?.querySelector<HTMLButtonElement>(
      "button[aria-expanded='true'][aria-controls]",
    );
    if (chooser) {
      chooser.click();
      chooser.focus({ preventScroll: true });
      return;
    }
    leave();
  });

  useEffect(() => {
    function onDismiss(event: KeyboardEvent) {
      dismiss(event);
    }
    document.addEventListener("keydown", onDismiss, true);
    return () => document.removeEventListener("keydown", onDismiss, true);
  }, []);

  useLayoutEffect(() => {
    if (!visible || !current) return;
    let frame = 0;
    const { selector } = current;
    function resize() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const target = sceneRef.current
          .root()
          ?.querySelector<HTMLElement>(selector);
        const narrow = matchMedia("(max-width: 640px)").matches;
        setPhone(narrow);
        if (target)
          placeTourTarget(
            target,
            stickyHeight,
            narrow ? card.current?.getBoundingClientRect().height : 0,
          );
      });
    }
    if (phone || reduce) resize();
    const observer =
      phone && card.current && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(resize)
        : undefined;
    if (observer && card.current) observer.observe(card.current);
    window.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      cancelAnimationFrame(frame);
    };
  }, [current, phone, reduce, stickyHeight, visible]);

  const steps: Step[] = sequence.map(({ detail, selector }) => ({
    target: () =>
      sceneRef.current.root()?.querySelector<HTMLElement>(selector) ?? null,
    placement:
      phone || !detail.view || detail.view === "Compare" ? "bottom" : "right",
    title: detail.title,
    content: detail.text,
  }));

  function tryAgain() {
    const dependent = new Set(
      sequence
        .slice(visit.index)
        .filter(({ section }) => section === current?.section)
        .map(({ key }) => key),
    );
    setOutcomes(
      (history) => new Map([...history].filter(([key]) => !dependent.has(key))),
    );
    setAnnouncement("");
    navigate(visit.index, "retry");
  }

  function goForward() {
    if (!sectionEnd) {
      navigate(visit.index + 1);
    } else if (launch === "full") {
      abandonAttempt();
      onFinish();
    } else {
      leave();
    }
  }

  const goBack = canGoBack ? () => navigate(visit.index - 1) : undefined;
  const skipExercise = isExercise
    ? () => navigate(visit.index, "skip")
    : undefined;
  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
      {!failure && current && attempt ? (
        <TooltipContext.Provider
          value={{
            shown: visible,
            prompt: current,
            exercise: isExercise,
            sectionCount: sections.length,
            extra:
              visible &&
              extra?.(
                current.id,
                current.targetIndex,
                attempt,
                controls,
                history,
              ),
            evidence,
            card,
            stickyHeight,
            onBack: goBack,
            onContinue:
              !isExercise && sectionEnd && next
                ? () => navigate(visit.index + 1, "prepare", visit.index + 1)
                : undefined,
            onNext: isExercise ? undefined : goForward,
            onRetry: outcome ? tryAgain : undefined,
            onSkipExercise: skipExercise,
            onSkip: leave,
            nextLabel:
              sectionEnd && launch !== "full"
                ? "Finish"
                : outcome
                  ? "Next"
                  : current.detail.next,
          }}
        >
          <Joyride
            continuous
            run
            scrollToFirstStep
            stepIndex={visit.index}
            steps={steps}
            tooltipComponent={GuidedTooltip}
            options={{
              arrowColor: "#253746",
              arrowSize: 7,
              blockTargetInteraction: true,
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
            floatingOptions={{
              strategy: "fixed",
              shiftOptions: {
                padding: {
                  top: stickyHeight + 16,
                  right: 16,
                  bottom: 16,
                  left: 16,
                },
                crossAxis: true,
              },
            }}
            styles={{
              tooltip: {
                width: "min(364px, calc(100vw - 32px))",
                padding: 0,
                ...(reduce && { transition: "none" }),
              },
            }}
            onEvent={(event) => {
              if (attempt.signal.aborted) return;
              if (event.type === EVENTS.TOOLTIP) {
                setShown(visit);
              } else if (
                event.type === EVENTS.ERROR ||
                event.type === EVENTS.TARGET_NOT_FOUND
              ) {
                recordFailure(
                  event.error ??
                    new Error("The sample did not open this step."),
                );
              }
            }}
          />
        </TooltipContext.Provider>
      ) : (
        <LoadingPrompt
          error={failure?.message}
          onSkip={leave}
          onBack={failure?.kind === "exercise" ? goBack : undefined}
          onSkipExercise={
            failure?.kind === "exercise" ? skipExercise : undefined
          }
          onRetry={() =>
            navigate(visit.index, visit.operation === "skip" ? "skip" : "retry")
          }
        />
      )}
    </>
  );
}

function LoadingPrompt({
  error,
  onSkip,
  onBack,
  onSkipExercise,
  onRetry,
}: {
  error: string | undefined;
  onSkip: () => void;
  onBack: (() => void) | undefined;
  onSkipExercise: (() => void) | undefined;
  onRetry: () => void;
}) {
  const focus = useRef<HTMLButtonElement>(null);
  const [showMessage, setShowMessage] = useState(false);
  useEffect(() => {
    if (error) return;
    const timer = window.setTimeout(() => setShowMessage(true), 200);
    return () => window.clearTimeout(timer);
  }, [error]);
  return (
    <AlertDialog.Root open>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="tour-wait">
          <AlertDialog.Content
            key={error ? "error" : "loading"}
            className={
              error || showMessage ? "tour-card" : "tour-loading-brief"
            }
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              focus.current?.focus({ preventScroll: true });
            }}
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <AlertDialog.Title className="sr-only">
              {error ? "Guided tour paused" : "Preparing guided tour"}
            </AlertDialog.Title>
            <AlertDialog.Description
              className={error || showMessage ? undefined : "sr-only"}
            >
              {error ?? "Preparing the sample…"}
            </AlertDialog.Description>
            <div className="tour-card-actions">
              <AlertDialog.Cancel asChild>
                <button
                  className="button button-quiet"
                  type="button"
                  ref={error ? undefined : focus}
                  onClick={onSkip}
                >
                  Skip tour
                </button>
              </AlertDialog.Cancel>
              {onBack && (
                <button
                  className="button button-quiet"
                  type="button"
                  onClick={onBack}
                >
                  Back
                </button>
              )}
              {onSkipExercise && (
                <button
                  className="button button-quiet"
                  type="button"
                  onClick={onSkipExercise}
                >
                  Skip this exercise
                </button>
              )}
              {error && (
                <AlertDialog.Action asChild>
                  <button
                    className="button button-primary"
                    ref={focus}
                    type="button"
                    onClick={onRetry}
                  >
                    Retry step
                  </button>
                </AlertDialog.Action>
              )}
            </div>
          </AlertDialog.Content>
        </AlertDialog.Overlay>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
