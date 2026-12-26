import { Button, IconButton } from "@slotbench/ui/button";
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
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  RefObject,
} from "react";
import { createPortal } from "react-dom";
import { EVENTS, Joyride } from "react-joyride";
import type { Step, TooltipRenderProps } from "react-joyride";
import { analyzeView } from "../model/analyze-view";
import { exportView } from "../model/export-view";
import { useGenerationSelection } from "../runs/selection";
import { useReducedMotion } from "../preferences/motion";
import {
  signal,
  useStudioValue,
  type StudioDraft,
  type StudioSelection,
} from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { gameView } from "../model/lines-game-view";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import type { PlaytestLaunchOptions, Stage } from "../model/registry";
import { compileTour, type CompiledStep } from "./catalog";
import { tourName } from "./menu";
import { ensureTourSandboxRun } from "./sandbox-run";
import type {
  TourEvent,
  TourGenerationSnapshot,
  TourLaunchId,
  TourStepContext,
} from "../stage-kit/signals";
import {
  INITIAL_VIRTUAL_CURSOR,
  runDemoChoreography,
  runExitClick,
  TourVirtualCursor,
  type VirtualCursorState,
} from "./virtual-cursor";
import "./tour.css";

export interface TourControllerProps<Draft> {
  readonly launchId: TourLaunchId;
  readonly covered?: boolean | undefined;
  readonly draft: StudioDraft<Draft>;
  readonly canonicalDraft?: (() => Draft) | undefined;
  readonly stage: Stage | undefined;
  readonly setStage: (stage: Stage) => void;
  readonly sandboxRootRef: RefObject<HTMLElement | null>;
  readonly sheetDock: HTMLElement | null;
  readonly stickyHeight: number;
  readonly setPinToolbar: (pinned: boolean) => void;
  readonly onLaunchChange: (nextLaunchId: TourLaunchId) => void;
  readonly onEnd: () => void;
  readonly hasPersonalGame?: boolean | undefined;
  readonly openPlaytest?:
    ((options?: PlaytestLaunchOptions) => void) | undefined;
  readonly onPlaytestSandbox?: (() => void) | undefined;
  readonly onKeepSandbox?: (() => void) | undefined;
  readonly onReturnToWelcome?: (() => void) | undefined;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const INNER_RADIX_LAYER_SELECTOR =
  '[data-radix-popper-content-wrapper], [role="dialog"][data-state="open"]:not([data-tour-card])';

const TARGET_WAIT_TIMEOUT_MS = 2500;
const LOADING_REVEAL_DELAY_MS = 150;
const DEFAULT_AUTOPLAY_MS = 6900;

export function isElementVisibleInTour(element: HTMLElement): boolean {
  if (!element.isConnected) return false;
  if (element === document.body || element === document.documentElement) {
    return true;
  }
  let node: HTMLElement | null = element;
  while (node && node !== document.body) {
    if (
      node.hidden ||
      node.hasAttribute("hidden") ||
      node.hasAttribute("inert") ||
      node.inert
    ) {
      return false;
    }
    const style = window.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
    node = node.parentElement;
  }
  return true;
}

export function resolveTourTarget(
  root: HTMLElement | null,
  selector: string,
  sheetDock?: HTMLElement | null,
): HTMLElement | null {
  if (selector === "body") return document.body;
  const containers: HTMLElement[] = [];
  const sheetDialog =
    sheetDock?.closest<HTMLElement>('[role="dialog"]') ?? sheetDock ?? null;
  if (sheetDialog) containers.push(sheetDialog);
  if (root && root !== sheetDialog) containers.push(root);
  for (const container of containers) {
    const matches = container.querySelectorAll<HTMLElement>(selector);
    for (const match of matches) {
      if (isElementVisibleInTour(match)) return match;
    }
  }
  return null;
}

function sheetSpotlightTarget(dialog: HTMLElement, step: CompiledStep["step"]) {
  const target = resolveTourTarget(dialog, step.target);
  if (target) return target === document.body ? null : target;

  // A phone inspector can cover the catalog anchor. Spotlight only a
  // single unambiguous demo click, without redirecting the demo itself.
  const clicks = step.demoActions?.filter((action) => action.type === "click");
  if (clicks?.length !== 1 || !clicks[0] || clicks[0].when) return null;
  const matches = Array.from(
    dialog.querySelectorAll<HTMLElement>(clicks[0].selector),
  ).filter(isElementVisibleInTour);
  return matches.length === 1 ? matches[0] : null;
}

function focusSpotlightTarget(
  root: HTMLElement | null,
  selector: string,
  sheetDock: HTMLElement | null,
): boolean {
  const target = resolveTourTarget(root, selector, sheetDock);
  if (!target) return false;
  const candidate = target.matches(FOCUSABLE_SELECTOR)
    ? target
    : target.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
  const node =
    candidate && isElementVisibleInTour(candidate) ? candidate : target;
  if (node.tabIndex < 0 && !node.matches(FOCUSABLE_SELECTOR)) {
    node.setAttribute("tabindex", "-1");
  }
  node.focus({ preventScroll: false });
  return true;
}

function waitForTourTarget(
  rootRef: RefObject<HTMLElement | null>,
  selector: string,
  sheetDockRef: RefObject<HTMLElement | null>,
  abortSignal: AbortSignal,
): Promise<void> {
  if (
    abortSignal.aborted ||
    sheetDockRef.current !== null ||
    resolveTourTarget(rootRef.current, selector, sheetDockRef.current) !== null
  ) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const started = performance.now();
    let frame = 0;

    function cleanup() {
      cancelAnimationFrame(frame);
      abortSignal.removeEventListener("abort", onAbort);
    }

    function onAbort() {
      cleanup();
      resolve();
    }

    function check() {
      if (abortSignal.aborted) {
        cleanup();
        resolve();
        return;
      }
      if (
        sheetDockRef.current !== null ||
        resolveTourTarget(rootRef.current, selector, sheetDockRef.current) !==
          null
      ) {
        cleanup();
        resolve();
        return;
      }
      if (performance.now() - started >= TARGET_WAIT_TIMEOUT_MS) {
        cleanup();
        reject(
          new Error("Could not find the highlighted control for this step."),
        );
        return;
      }
      frame = requestAnimationFrame(check);
    }

    abortSignal.addEventListener("abort", onAbort, { once: true });
    frame = requestAnimationFrame(check);
  });
}

function matchesMedia(query: string): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia(query).matches;
}

interface TourCardContextValue {
  readonly compiled: CompiledStep;
  readonly isCompleted: boolean;
  readonly isAtEnd: boolean;
  readonly isOffTrack: boolean;
  readonly canGoBack: boolean;
  readonly docked: boolean;
  readonly autoPlaySupported: boolean;
  readonly autoPlayActive: boolean;
  readonly phone: boolean;
  readonly sandboxRootRef: RefObject<HTMLElement | null>;
  readonly progress: number;
  readonly total: number;
  readonly onToggleAutoPlay?: (() => void) | undefined;
  readonly onBack: () => void;
  readonly onNext: () => void;
  readonly onSkipStep: () => void;
  readonly onTryAgain: () => void;
  readonly onGoToControl: () => void;
  readonly onReturnToStep: () => void;
  readonly onContinue: () => void;
  readonly onEnd: () => void;
  readonly hasPersonalGame: boolean;
  readonly onSwitchToFull?: (() => void) | undefined;
  readonly onPlaytestSandbox?: (() => void) | undefined;
  readonly onKeepSandbox?: (() => void) | undefined;
  readonly onReturnToWelcome?: (() => void) | undefined;
}

const TourCardContext = createContext<TourCardContextValue | null>(null);

interface TourCardProps extends TourCardContextValue {
  readonly tooltipProps?: TooltipRenderProps["tooltipProps"] | undefined;
  readonly floating?: boolean | undefined;
}

interface ConfettiPiece {
  readonly id: number;
  readonly color: string;
  readonly dx: string;
  readonly peakY: string;
  readonly fallY: string;
  readonly rot: string;
  readonly delay: string;
  readonly duration: string;
  readonly width: string;
  readonly height: string;
}

const CONFETTI_COLORS = [
  "var(--color-action)",
  "var(--color-bucket-4)",
  "var(--color-bucket-2)",
  "var(--color-bucket-1)",
  "var(--color-foreground)",
] as const;

const CONFETTI_PIECES: readonly ConfettiPiece[] = Array.from(
  { length: 34 },
  (_, index) => {
    const spread = index / 33 - 0.5;
    const jitter = ((index * 37) % 19) - 9;
    const dx = Math.round(spread * 580 + jitter * 4);
    const peakY = -Math.round(70 + ((index * 53) % 120));
    const fallY = Math.round(180 + ((index * 41) % 160));
    const rot = `${(index % 2 === 0 ? 1 : -1) * (240 + ((index * 71) % 360))}deg`;
    const delay = `${(index * 29) % 260}ms`;
    const duration = `${1850 + ((index * 67) % 650)}ms`;
    const isRibbon = index % 3 !== 0;
    return {
      id: index,
      color:
        CONFETTI_COLORS[index % CONFETTI_COLORS.length] ??
        "var(--color-action)",
      dx: `${dx}px`,
      peakY: `${peakY}px`,
      fallY: `${fallY}px`,
      rot,
      delay,
      duration,
      width: isRibbon ? "6px" : "7px",
      height: isRibbon ? "13px" : "7px",
    };
  },
);

function TourConfettiBurst() {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="tour-v1-confetti-layer"
      aria-hidden="true"
      data-tour-confetti="active"
    >
      {CONFETTI_PIECES.map((piece) => (
        <span
          key={piece.id}
          className="tour-v1-confetti-piece"
          style={
            {
              backgroundColor: piece.color,
              width: piece.width,
              height: piece.height,
              animationDelay: piece.delay,
              animationDuration: piece.duration,
              "--confetti-dx": piece.dx,
              "--confetti-peak-y": piece.peakY,
              "--confetti-fall-y": piece.fallY,
              "--confetti-rot": piece.rot,
            } as CSSProperties
          }
        />
      ))}
    </div>,
    document.body,
  );
}

function TourCard({
  compiled,
  isCompleted,
  isAtEnd,
  isOffTrack,
  canGoBack,
  docked,
  autoPlaySupported,
  autoPlayActive,
  phone,
  sandboxRootRef,
  progress,
  total,
  onToggleAutoPlay,
  floating,
  tooltipProps,
  onBack,
  onNext,
  onSkipStep,
  onTryAgain,
  onGoToControl,
  onReturnToStep,
  onContinue,
  onEnd,
  hasPersonalGame,
  onSwitchToFull,
  onPlaytestSandbox,
  onKeepSandbox,
  onReturnToWelcome,
}: TourCardProps) {
  const titleId = useId();
  const bodyId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { step, remainingSeconds } = compiled;
  const isAction = step.kind === "action";
  const isStayAction = isAction && step.autoAdvance === false;
  const isQuickWrapup = step.id === "tour-quick-complete-wrapup";
  const isWrapup =
    (step.id === "tour-complete-wrapup" || isQuickWrapup) &&
    Boolean(
      onPlaytestSandbox || onKeepSandbox || onReturnToWelcome || onSwitchToFull,
    );
  const showContinue =
    isAtEnd &&
    compiled.isLeafEnd &&
    !compiled.isFinalLeaf &&
    compiled.nextLaunchId !== null &&
    compiled.nextLabel !== null &&
    (!isAction || isCompleted);

  useLayoutEffect(() => {
    if (docked) return;
    headingRef.current?.focus({ preventScroll: true });
  }, [compiled.key, docked]);

  // Joyride positions the desktop tooltip. The phone card instead replaces
  // the dock, so its measured height determines the usable scroll area.
  useLayoutEffect(() => {
    if (!phone || docked || isWrapup) return;
    const card = headingRef.current?.closest("[data-tour-card]");
    if (!card) return;
    const root = document.documentElement;
    function align() {
      if (!card) return;
      root.style.setProperty(
        "--tour-height",
        `${card.getBoundingClientRect().height}px`,
      );
      if (floating) return;
      const target = resolveTourTarget(sandboxRootRef.current, step.target);
      if (!target || target === document.body) return;
      const available =
        card.getBoundingClientRect().top -
        parseFloat(getComputedStyle(root).scrollPaddingTop) -
        16;
      target.scrollIntoView?.({
        block: step.phoneTargetAtEnd
          ? "end"
          : target.getBoundingClientRect().height > available
            ? "start"
            : "center",
        inline: "nearest",
        behavior: "instant",
      });
    }
    align();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(align);
    observer?.observe(card);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--tour-height");
    };
  }, [phone, docked, floating, isWrapup, sandboxRootRef, step]);

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (document.querySelector(INNER_RADIX_LAYER_SELECTOR)) return;
    event.preventDefault();
    event.stopPropagation();
    onEnd();
  }

  return (
    <div
      {...tooltipProps}
      role="dialog"
      aria-modal={docked ? false : (tooltipProps?.["aria-modal"] ?? false)}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      data-tour-card="active"
      data-tour-step={step.id}
      data-tour-kind={step.kind}
      data-tour-docked={docked ? "true" : undefined}
      data-tour-floating={floating ? "true" : undefined}
      className={`ui-body tour-v1-card${docked ? " tour-v1-card-docked" : ""}${floating ? " tour-v1-card-floating" : ""}`}
      onKeyDown={handleKeyDown}
    >
      <div className="tour-v1-header">
        <span className="ui-eyebrow tour-v1-breadcrumb">
          {compiled.breadcrumb}
        </span>
        {remainingSeconds !== undefined && (
          <span className="ui-label tour-v1-time">
            {remainingSeconds >= 60
              ? `about ${Math.round(remainingSeconds / 60)} min left`
              : `~${remainingSeconds}s left`}
          </span>
        )}
        {autoPlaySupported && !isWrapup && !isOffTrack && onToggleAutoPlay && (
          <IconButton
            type="button"
            variant="secondary"
            className="tour-v1-playback-btn"
            label={
              autoPlayActive ? "Pause tour autoplay" : "Resume tour autoplay"
            }
            aria-pressed={autoPlayActive}

            onClick={onToggleAutoPlay}
          >
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path
                d={autoPlayActive ? "M8 5v14M16 5v14" : "M7 4l12 8-12 8z"}
              />
            </svg>
          </IconButton>
        )}
        {isAction && isCompleted && (
          <span className="tour-v1-badge" role="status">
            Completed ✓
          </span>
        )}
        {isAction && !isCompleted && !isOffTrack && (
          <span className="tour-v1-badge tour-v1-badge-action">Your turn</span>
        )}
      </div>

      {!isWrapup && (
        <div
          className="tour-v1-progress"
          role="progressbar"
          aria-label="Tour progress"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={total}
        >
          <div style={{ width: `${(100 * progress) / total}%` }} />
        </div>
      )}
      <div className="tour-v1-copy">
        <h2
          id={titleId}
          ref={headingRef}
          tabIndex={-1}
          className="ui-heading tour-v1-title"
        >
          {step.title}
        </h2>
        <p id={bodyId} className="tour-v1-body">
          {step.body}
        </p>
      </div>

      {isStayAction && isCompleted && !isOffTrack && (
        <p className="tour-v1-keep-exploring" role="status">
          Keep exploring this control, or click{" "}
          {isAtEnd
            ? showContinue
              ? `Continue to ${compiled.nextLabel}`
              : "Done"
            : "Next"}{" "}
          when you’re ready.
        </p>
      )}

      {isWrapup && (
        <div
          className="tour-v1-wrapup-choices"
          role="group"
          aria-label="Choose where to go next"
        >
          {isQuickWrapup && <TourConfettiBurst />}
          {!isQuickWrapup && onSwitchToFull && (
            <Button
              type="button"
              variant="primary"
              className="tour-v1-btn tour-v1-btn-primary tour-v1-wrapup-btn"
              onClick={onSwitchToFull}
            >
              Take the full tour (~10m)
            </Button>
          )}
          {isQuickWrapup && onPlaytestSandbox && (
            <Button
              type="button"
              variant="primary"
              className="tour-v1-btn tour-v1-btn-primary tour-v1-wrapup-btn"
              onClick={onPlaytestSandbox}
            >
              Playtest this pool
            </Button>
          )}
          {onKeepSandbox && (
            <Button
              type="button"
              variant={isQuickWrapup ? "secondary" : "primary"}
              className={`tour-v1-btn ${isQuickWrapup ? "tour-v1-btn-secondary" : "tour-v1-btn-primary"} tour-v1-wrapup-btn`}
              onClick={onKeepSandbox}
            >
              {isQuickWrapup ? "Explore sandbox" : "Explore demo sandbox"}
            </Button>
          )}
          {hasPersonalGame && (
            <Button
              type="button"
              variant="secondary"
              className="tour-v1-btn tour-v1-btn-secondary tour-v1-wrapup-btn"
              onClick={onEnd}
            >
              Return to my game
            </Button>
          )}
          {onReturnToWelcome && (
            <Button
              type="button"
              variant={hasPersonalGame ? "quiet" : "secondary"}
              className={`tour-v1-btn ${hasPersonalGame ? "tour-v1-btn-quiet" : "tour-v1-btn-secondary"} tour-v1-wrapup-btn`}
              onClick={onReturnToWelcome}
            >
              Back to Studio home
            </Button>
          )}
        </div>
      )}

      {isOffTrack && (
        <div className="tour-v1-offtrack" role="status">
          <span>You navigated away from this step.</span>
          <Button
            type="button"
            variant="primary"
            className="tour-v1-btn tour-v1-btn-primary"
            onClick={onReturnToStep}
          >
            Return to step
          </Button>
        </div>
      )}

      <div className="tour-v1-actions">
        {!isWrapup && (
          <Button
            type="button"
            className="tour-v1-btn tour-v1-btn-quiet"
            onClick={onEnd}
          >
            End tour
          </Button>
        )}

        <div className="tour-v1-actions-end">
          {canGoBack && (
            <Button
              type="button"
              variant="secondary"
              className="tour-v1-btn tour-v1-btn-secondary"
              onClick={onBack}
            >
              Back
            </Button>
          )}

          {isAction && !isCompleted && (
            <>
              {!isOffTrack && (
                <Button
                  type="button"
                  variant="secondary"
                  className="tour-v1-btn tour-v1-btn-secondary"
                  onClick={onGoToControl}
                >
                  Go to control
                </Button>
              )}
              <Button
                type="button"
                className="tour-v1-btn tour-v1-btn-quiet"
                onClick={onSkipStep}
              >
                Skip step
              </Button>
            </>
          )}

          {isAction && isCompleted && !isStayAction && (
            <Button
              type="button"
              variant="secondary"
              className="tour-v1-btn tour-v1-btn-secondary"
              onClick={onTryAgain}
            >
              Try again
            </Button>
          )}

          {!isWrapup && (!isAction || isCompleted) && (
            <Button
              type="button"
              variant={showContinue || isOffTrack ? "secondary" : "primary"}
              className={
                showContinue || isOffTrack
                  ? "tour-v1-btn tour-v1-btn-secondary"
                  : "tour-v1-btn tour-v1-btn-primary"
              }
              onClick={isAtEnd ? onEnd : onNext}
            >
              {isAtEnd ? (
                "Done"
              ) : step.kind === "intro" ? (
                "Start tour"
              ) : (
                <>
                  Next{" "}
                  <svg
                    aria-hidden="true"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M5 12h14m-6-6 6 6-6 6" />
                  </svg>
                </>
              )}
            </Button>
          )}

          {showContinue && compiled.nextLabel && (
            <Button
              type="button"
              variant={isOffTrack ? "secondary" : "primary"}
              className={
                isOffTrack ? "tour-v1-btn" : "tour-v1-btn tour-v1-btn-primary"
              }
              onClick={onContinue}
            >
              Continue to {compiled.nextLabel}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function TourTooltipBridge({ tooltipProps }: TooltipRenderProps) {
  const context = useContext(TourCardContext);
  if (!context) return null;
  return <TourCard {...context} tooltipProps={tooltipProps} />;
}

interface TourStatusCardProps {
  readonly name: string;
  readonly status: "preparing" | "error";
  readonly message: string;
  readonly canGoBack: boolean;
  readonly docked: boolean;
  readonly onRetry?: (() => void) | undefined;
  readonly onSkipToTargets?: (() => void) | undefined;
  readonly onBack?: (() => void) | undefined;
  readonly onEnd: () => void;
}

function TourStatusCard({
  name,
  status,
  message,
  canGoBack,
  docked,
  onRetry,
  onSkipToTargets,
  onBack,
  onEnd,
}: TourStatusCardProps) {
  const [visible, setVisible] = useState(status === "error");

  useEffect(() => {
    if (status === "error") {
      setVisible(true);
      return;
    }
    setVisible(false);
    const timer = window.setTimeout(() => {
      setVisible(true);
    }, LOADING_REVEAL_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [status, message]);

  if (!visible) return null;

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (document.querySelector(INNER_RADIX_LAYER_SELECTOR)) return;
    event.preventDefault();
    event.stopPropagation();
    onEnd();
  }

  const card = (
    <div
      role="dialog"
      aria-label={name}
      data-tour-card="status"
      data-tour-status={status}
      data-tour-docked={docked ? "true" : undefined}
      tabIndex={-1}
      className={`ui-body tour-v1-card tour-v1-status-card${docked ? " tour-v1-card-docked" : ""}`}
      onKeyDown={handleKeyDown}
    >
      <div className="tour-v1-header">
        <span className="ui-eyebrow tour-v1-breadcrumb">
          {status === "error" ? `${name} paused` : name}
        </span>
      </div>
      <p className="tour-v1-body">{message}</p>
      <div className="tour-v1-actions">
        <Button
          type="button"
          className="tour-v1-btn tour-v1-btn-quiet"
          onClick={onEnd}
        >
          End tour
        </Button>
        <div className="tour-v1-actions-end">
          {canGoBack && onBack && (
            <Button
              type="button"
              variant="secondary"
              className="tour-v1-btn tour-v1-btn-secondary"
              onClick={onBack}
            >
              Back
            </Button>
          )}
          {status === "error" && onSkipToTargets && (
            <Button
              type="button"
              variant="secondary"
              className="tour-v1-btn tour-v1-btn-secondary"
              onClick={onSkipToTargets}
            >
              Skip to Targets
            </Button>
          )}
          {status === "error" && onRetry && (
            <Button
              type="button"
              variant="primary"
              className="tour-v1-btn tour-v1-btn-primary"
              onClick={onRetry}
            >
              Retry
            </Button>
          )}
        </div>
      </div>
    </div>
  );

  if (docked) return card;

  return <div className="tour-v1-backdrop">{card}</div>;
}

interface Visit {
  readonly index: number;
  readonly attempt: number;
}

type PrepState =
  | {
      readonly status: "preparing";
      readonly visitKey: string;
      readonly message?: string | undefined;
    }
  | { readonly status: "ready"; readonly visitKey: string }
  | {
      readonly status: "error";
      readonly visitKey: string;
      readonly message: string;
    };

function TourSession<Draft>({
  launchId,
  covered = false,
  draft,
  canonicalDraft,
  stage,
  setStage,
  sandboxRootRef,
  sheetDock,
  stickyHeight,
  setPinToolbar,
  onLaunchChange,
  onEnd,
  hasPersonalGame = false,
  openPlaytest,
  onPlaytestSandbox,
  onKeepSandbox,
  onReturnToWelcome,
}: TourControllerProps<Draft>) {
  const generationSelection = useGenerationSelection();
  const compiledSteps = useMemo(() => compileTour(launchId), [launchId]);
  const [visit, setVisit] = useState<Visit>({ index: 0, attempt: 0 });
  const [completedSteps, setCompletedSteps] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [announcement, setAnnouncement] = useState("");
  const [phone, setPhone] = useState(() => matchesMedia("(max-width: 640px)"));
  const reduceMotion = useReducedMotion();
  const supportsAutoPlay = launchId === "quick";
  const [autoPlay, setAutoPlay] = useState(
    () => supportsAutoPlay && !reduceMotion,
  );
  const [autoPlayEpoch, setAutoPlayEpoch] = useState(0);
  const [exitingVisitKey, setExitingVisitKey] = useState<string | null>(null);

  useEffect(() => {
    if (reduceMotion) setAutoPlay(false);
  }, [reduceMotion]);

  const virtualCursorSignalRef =
    useRef<ReturnType<typeof signal<VirtualCursorState>>>(null);
  if (virtualCursorSignalRef.current === null) {
    virtualCursorSignalRef.current = signal<VirtualCursorState>(
      INITIAL_VIRTUAL_CURSOR,
    );
  }
  const virtualCursorSignal = virtualCursorSignalRef.current;
  const syntheticDepthRef = useRef(0);

  const stageSignalRef =
    useRef<ReturnType<typeof signal<Stage | undefined>>>(null);
  if (stageSignalRef.current === null) {
    stageSignalRef.current = signal<Stage | undefined>(stage);
  }
  const generationSnapshot = useMemo<TourGenerationSnapshot | null>(
    () =>
      generationSelection
        ? {
            owner: generationSelection.owner,
            current: generationSelection.current,
            report: generationSelection.report,
            saved: generationSelection.saved,
          }
        : null,
    [generationSelection],
  );
  const generationSignalRef =
    useRef<ReturnType<typeof signal<TourGenerationSnapshot | null>>>(null);
  if (generationSignalRef.current === null) {
    generationSignalRef.current = signal<TourGenerationSnapshot | null>(
      generationSnapshot,
    );
  }
  const stageRef = useRef(stage);
  const sheetDockRef = useRef(sheetDock);
  const setStageRef = useRef(setStage);
  const generationRef = useRef(generationSnapshot);
  const generationSelectionRef = useRef(generationSelection);
  const completedStepsRef = useRef(completedSteps);
  const abortRef = useRef<AbortController | null>(null);
  const skipInFlightRef = useRef(false);

  const linesDraft = draft as unknown as StudioDraft<LinesDraft>;
  const activeGameView = useStudioValue(gameView(linesDraft));
  const activeAnalyzeView = useStudioValue(analyzeView(draft));
  const activeExportView = useStudioValue(exportView(draft));

  const current = compiledSteps[visit.index];
  const visitKey = `${launchId}:${visit.index}:${visit.attempt}`;

  const [prepState, setPrepState] = useState<PrepState>({
    status: "preparing",
    visitKey,
    message: current?.step.entry?.requiresRun
      ? "Preparing the tour game…"
      : current?.step.preparingMessage,
  });

  useLayoutEffect(() => {
    stageRef.current = stage;
    stageSignalRef.current?.set(stage);
  }, [stage]);

  useLayoutEffect(() => {
    generationRef.current = generationSnapshot;
    generationSelectionRef.current = generationSelection;
    generationSignalRef.current?.set(generationSnapshot);
  }, [generationSelection, generationSnapshot]);

  useLayoutEffect(() => {
    sheetDockRef.current = sheetDock;
  }, [sheetDock]);

  useLayoutEffect(() => {
    setStageRef.current = setStage;
  }, [setStage]);

  useLayoutEffect(() => {
    completedStepsRef.current = completedSteps;
  }, [completedSteps]);

  const closeSheet = useEffectEvent((signal?: AbortSignal): Promise<void> => {
    const dock = sheetDockRef.current;
    if (!dock || signal?.aborted) return Promise.resolve();
    const dialog = dock.closest<HTMLElement>('[role="dialog"]') ?? dock;
    const closeButton = dialog.querySelector<HTMLButtonElement>(
      'button[data-tour="inspector-done"], button[aria-label="Close draft menu"], button[aria-label="Close menu"]',
    );
    if (!closeButton || closeButton.disabled) return Promise.resolve();
    closeButton.click();
    return new Promise((resolve) => {
      const started = performance.now();
      let frame = 0;
      const done = () => {
        cancelAnimationFrame(frame);
        signal?.removeEventListener("abort", done);
        resolve();
      };
      const check = () => {
        if (
          signal?.aborted ||
          sheetDockRef.current === null ||
          performance.now() - started >= 600
        ) {
          done();
          return;
        }
        frame = requestAnimationFrame(check);
      };
      signal?.addEventListener("abort", done, { once: true });
      frame = requestAnimationFrame(check);
    });
  });

  const buildStepContext = useEffectEvent(
    (stepKey?: string): TourStepContext => {
      const stageSig = stageSignalRef.current;
      const genSig = generationSignalRef.current;
      if (!stageSig || !genSig) {
        throw new Error("Tour stage signal is not initialized.");
      }
      return {
        draft,
        stage: () => stageRef.current,
        stageSignal: stageSig,
        setStage: (nextStage: Stage) => setStageRef.current(nextStage),
        inspect: (selected: StudioSelection) => {
          draft.select(selected);
        },
        sandboxRoot: () => sandboxRootRef.current,
        sheetDock: () => sheetDockRef.current,
        closeSheet,
        resolveTarget: (selector: string) =>
          resolveTourTarget(
            sandboxRootRef.current,
            selector,
            sheetDockRef.current,
          ),
        openPlaytest,
        generation: () => generationRef.current,
        generationSignal: genSig,
        ...(stepKey !== undefined
          ? { isCompleted: completedStepsRef.current.has(stepKey) }
          : {}),
      };
    },
  );

  const applyStepEntry = useEffectEvent((compiled: CompiledStep) => {
    const { entry } = compiled.step;
    if (!entry) return;
    if (entry.resetCanonicalDraft && draft.dirty.get()) {
      draft.discardPending();
      const canonical = canonicalDraft
        ? canonicalDraft()
        : (orchardFreeSpins as unknown as Draft);
      draft.edit("Reset tour sandbox to canonical fixture", () => canonical);
      draft.markSaved(draft.revision.get().value);
    }
    if (stageRef.current !== entry.stage) {
      setStageRef.current(entry.stage);
    }
    if (entry.gameView !== undefined) {
      gameView(linesDraft).set(entry.gameView);
    }
    if (entry.analyzeView !== undefined) {
      analyzeView(draft).set(entry.analyzeView);
    }
    if (entry.exportView !== undefined) {
      exportView(draft).set(entry.exportView);
    }
  });

  // Pin mobile bottom toolbar when active step requests it.
  useEffect(() => {
    setPinToolbar(Boolean(current?.step.pinToolbar));
    return () => {
      setPinToolbar(false);
    };
  }, [current?.step.pinToolbar, setPinToolbar]);

  // Run async `before` preparation outside Joyride timeouts.
  const prepareVisit = useEffectEvent(
    async (
      compiled: CompiledStep,
      targetVisitKey: string,
      controller: AbortController,
    ) => {
      try {
        if (compiled.step.entry?.requiresRun) {
          const selection = generationSelectionRef.current;
          if (!selection) {
            throw new Error(
              "No generation workspace is available for this tour step.",
            );
          }
          setPrepState({
            status: "preparing",
            visitKey: targetVisitKey,
            message: "Preparing the tour game…",
          });
          try {
            await ensureTourSandboxRun(
              selection.owner,
              selection,
              controller.signal,
            );
          } catch (error) {
            const canContinue =
              compiled.step.entry.fallbackOnRunError &&
              !(error instanceof DOMException && error.name === "AbortError");
            if (!canContinue) throw error;
          }
          if (controller.signal.aborted) return;
          if (compiled.step.preparingMessage) {
            setPrepState({
              status: "preparing",
              visitKey: targetVisitKey,
              message: compiled.step.preparingMessage,
            });
          }
        }
        applyStepEntry(compiled);
        if (controller.signal.aborted) return;
        const ctx = buildStepContext(compiled.key);
        await compiled.step.before?.(ctx, controller.signal);
        if (controller.signal.aborted) return;
        const alignAboveDock = phone && compiled.step.phoneTargetAtEnd;
        if (alignAboveDock || !completedStepsRef.current.has(compiled.key)) {
          await waitForTourTarget(
            sandboxRootRef,
            compiled.step.target,
            sheetDockRef,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          const target = ctx.resolveTarget(compiled.step.target);
          if (alignAboveDock) {
            // Root scroll padding includes the dock, stage bar and safe area.
            // Align the whole control before Joyride measures its spotlight.
            target?.scrollIntoView?.({
              block: "end",
              inline: "nearest",
              behavior: "instant",
            });
          } else if (target?.parentElement?.classList.contains("ui-strip")) {
            // The strip follows the selected section, which can leave the
            // next tour control offscreen when returning to a step.
            target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
          }
        }
        setPrepState({ status: "ready", visitKey: targetVisitKey });
      } catch (error) {
        if (controller.signal.aborted) return;
        setPrepState({
          status: "error",
          visitKey: targetVisitKey,
          message:
            error instanceof Error && error.message
              ? error.message
              : "Could not prepare this tour step.",
        });
      }
    },
  );

  useEffect(() => {
    abortRef.current?.abort();
    if (!current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setPrepState({
      status: "preparing",
      visitKey,
      message: current.step.entry?.requiresRun
        ? "Preparing the tour game…"
        : current.step.preparingMessage,
    });
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        void prepareVisit(current, visitKey, controller);
      }
    });
    return () => {
      controller.abort();
    };
  }, [current, visitKey]);

  // Abort any in-flight preparation on unmount.
  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const isReady =
    prepState.status === "ready" && prepState.visitKey === visitKey;
  const isStepCompleted =
    current !== undefined && completedSteps.has(current.key);
  const isAtEnd = visit.index >= compiledSteps.length - 1;

  const expectedEntry = current?.step.entry;
  const isOffTrack =
    isReady &&
    exitingVisitKey !== visitKey &&
    expectedEntry !== undefined &&
    (stage !== expectedEntry.stage ||
      (expectedEntry.gameView !== undefined &&
        stage === "game" &&
        activeGameView !== expectedEntry.gameView) ||
      (expectedEntry.analyzeView !== undefined &&
        stage === "analyze" &&
        activeAnalyzeView !== expectedEntry.analyzeView) ||
      (expectedEntry.exportView !== undefined &&
        stage === "export" &&
        activeExportView !== expectedEntry.exportView));

  const markCompleted = useEffectEvent((stepKey: string) => {
    if (!completedStepsRef.current.has(stepKey)) {
      const next = new Set(completedStepsRef.current);
      next.add(stepKey);
      completedStepsRef.current = next;
      setCompletedSteps(next);
    }
    setAnnouncement("Step completed.");
  });

  const completeAndAdvance = useEffectEvent(
    (stepKey: string, index: number) => {
      markCompleted(stepKey);
      if (index + 1 < compiledSteps.length) {
        setVisit({ index: index + 1, attempt: 0 });
      }
    },
  );

  // Edge-triggered action listener subscribing ONLY to the active step's dependencies.
  const isWaitingForAction =
    isReady &&
    current !== undefined &&
    current.step.kind === "action" &&
    !isStepCompleted;

  useEffect(() => {
    if (!isWaitingForAction || !current) return;
    const ctx = buildStepContext();
    const baseline = current.step.captureBaseline?.(ctx);
    let settled = false;

    function handleChange(event?: TourEvent) {
      if (settled || skipInFlightRef.current || !current) return;
      if (!current.step.isSatisfied?.(ctx, baseline, event ?? null)) return;
      settled = true;
      if (current.step.autoAdvance === false) {
        markCompleted(current.key);
      } else {
        completeAndAdvance(current.key, visit.index);
      }
    }

    const unsubscribe = current.step.subscribe?.(ctx, handleChange);
    return () => {
      settled = true;
      unsubscribe?.();
    };
  }, [current, isWaitingForAction, visit.attempt, visit.index]);

  // Re-measure spotlights on resize and layout transitionend.
  const hasVisibleTarget =
    isReady &&
    current !== undefined &&
    resolveTourTarget(
      sandboxRootRef.current,
      current.step.target,
      sheetDock,
    ) !== null;
  const detachedCompleted = isReady && isStepCompleted && !hasVisibleTarget;
  const isExitingStep = exitingVisitKey === visitKey;
  const joyrideActive =
    isReady &&
    sheetDock === null &&
    !isOffTrack &&
    !detachedCompleted &&
    !isExitingStep &&
    current !== undefined;

  useEffect(() => {
    let frame = 0;

    function syncViewport() {
      setPhone(matchesMedia("(max-width: 640px)"));
    }

    function handleTransitionEnd(event: TransitionEvent) {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.closest("[data-tour-card]") ||
          target.closest("#react-joyride-portal"))
      ) {
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        window.dispatchEvent(new Event("resize"));
      });
    }

    window.addEventListener("resize", syncViewport);
    const root = sandboxRootRef.current;
    let resizeObserver: ResizeObserver | null = null;
    let lastHeight = root?.scrollHeight ?? 0;
    if (joyrideActive && root) {
      root.addEventListener("transitionend", handleTransitionEnd, true);
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => {
          const nextHeight = root.scrollHeight;
          if (nextHeight === lastHeight) return;
          lastHeight = nextHeight;
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => {
            window.dispatchEvent(new Event("resize"));
          });
        });
        resizeObserver.observe(root);
      }
    }

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", syncViewport);
      root?.removeEventListener("transitionend", handleTransitionEnd, true);
      resizeObserver?.disconnect();
    };
  }, [joyrideActive, sandboxRootRef]);

  // Highlight targets rendered inside an open phone sheet
  // where Joyride's overlay is intentionally unmounted.
  const dockedTargetActive =
    isReady &&
    sheetDock !== null &&
    !isOffTrack &&
    current !== undefined &&
    current.step.kind !== "intro" &&
    !isStepCompleted;

  useEffect(() => {
    if (!dockedTargetActive || !current || !sheetDock) return;
    const sheetDialog =
      sheetDock.closest<HTMLElement>('[role="dialog"]') ?? sheetDock;
    const target = sheetSpotlightTarget(sheetDialog, current.step);
    if (!target) return;
    target.setAttribute("data-tour-target-active", current.step.kind);
    target.scrollIntoView?.({
      block: "center",
      inline: "nearest",
      behavior: "instant",
    });
    return () => {
      target.removeAttribute("data-tour-target-active");
    };
  }, [current, dockedTargetActive, sheetDock]);

  const ring =
    current?.step.kind === "action"
      ? isStepCompleted
        ? "completed"
        : "action"
      : "explain";

  const joyrideSteps = useMemo<Step[]>(
    () =>
      compiledSteps.map((compiled) => ({
        id: compiled.key,
        target: () =>
          resolveTourTarget(
            sandboxRootRef.current,
            compiled.step.target,
            sheetDockRef.current,
          ),
        title: compiled.step.title,
        content: compiled.step.body,
        placement:
          compiled.step.placement ??
          (compiled.step.kind === "intro" ? "center" : "bottom"),
        isFixed: Boolean(compiled.step.isFixed),
        blockTargetInteraction:
          compiled.step.kind !== "action" &&
          !compiled.step.allowTargetInteraction,
        disableFocusTrap:
          compiled.step.kind === "action" ||
          Boolean(compiled.step.allowTargetInteraction),
      })),
    [compiledSteps, sandboxRootRef],
  );

  function discardPendingIfNeeded() {
    if (draft.pending.get()) {
      draft.discardPending();
    }
  }

  function handleEnd() {
    abortRef.current?.abort();
    setExitingVisitKey(null);
    virtualCursorSignal.set(INITIAL_VIRTUAL_CURSOR);
    discardPendingIfNeeded();
    setPinToolbar(false);
    onEnd();
  }

  function handleBack() {
    if (visit.index <= 0) return;
    setAutoPlay(false);
    setExitingVisitKey(null);
    virtualCursorSignal.set(INITIAL_VIRTUAL_CURSOR);
    discardPendingIfNeeded();
    setVisit({ index: visit.index - 1, attempt: 0 });
  }

  function handleNext() {
    setExitingVisitKey(null);
    virtualCursorSignal.set(INITIAL_VIRTUAL_CURSOR);
    if (isAtEnd) {
      handleEnd();
      return;
    }
    setVisit({ index: visit.index + 1, attempt: 0 });
  }

  function handleToggleAutoPlay() {
    setExitingVisitKey(null);
    setAutoPlay((prev) => {
      const next = !prev;
      if (next) {
        setAutoPlayEpoch((epoch) => epoch + 1);
      } else {
        virtualCursorSignal.set(INITIAL_VIRTUAL_CURSOR);
      }
      return next;
    });
  }

  function handleTryAgain() {
    if (!current) return;
    discardPendingIfNeeded();
    const nextCompleted = new Set(completedStepsRef.current);
    nextCompleted.delete(current.key);
    completedStepsRef.current = nextCompleted;
    setCompletedSteps(nextCompleted);
    setVisit((previous) => ({
      index: previous.index,
      attempt: previous.attempt + 1,
    }));
  }

  function handleSkipStep() {
    if (!current || skipInFlightRef.current) return;
    skipInFlightRef.current = true;
    const stepKey = current.key;
    const stepIndex = visit.index;
    const targetVisitKey = visitKey;
    void Promise.resolve(current.step.performSkip?.(buildStepContext())).then(
      () => {
        skipInFlightRef.current = false;
        completeAndAdvance(stepKey, stepIndex);
      },
      (error: unknown) => {
        skipInFlightRef.current = false;
        setPrepState({
          status: "error",
          visitKey: targetVisitKey,
          message:
            error instanceof Error && error.message
              ? error.message
              : "Could not skip this step automatically.",
        });
      },
    );
  }

  function handleGoToControl() {
    if (!current) return;
    const dock = sheetDockRef.current;
    const target = resolveTourTarget(
      sandboxRootRef.current,
      current.step.target,
      dock,
    );
    if (dock) {
      const sheetDialog = dock.closest<HTMLElement>('[role="dialog"]') ?? dock;
      if (!target || !sheetDialog.contains(target)) {
        void closeSheet().then(() => {
          requestAnimationFrame(() => {
            focusSpotlightTarget(
              sandboxRootRef.current,
              current.step.target,
              sheetDockRef.current,
            );
          });
        });
        return;
      }
    }
    focusSpotlightTarget(sandboxRootRef.current, current.step.target, dock);
  }

  function handleReturnToStep() {
    if (!current) return;
    applyStepEntry(current);
    setVisit((previous) => ({
      index: previous.index,
      attempt: previous.attempt + 1,
    }));
  }

  function handleRetry() {
    setVisit((previous) => ({
      index: previous.index,
      attempt: previous.attempt + 1,
    }));
  }

  function handleContinue() {
    if (!current?.nextLaunchId) {
      handleEnd();
      return;
    }
    discardPendingIfNeeded();
    onLaunchChange(current.nextLaunchId);
  }

  const stepCanAutoAdvance =
    supportsAutoPlay &&
    isReady &&
    !isOffTrack &&
    !isAtEnd &&
    current !== undefined &&
    (current.step.kind !== "action" ||
      (current.step.demoActions !== undefined &&
        current.step.demoActions.length > 0));

  const autoPlayDurationMs = current?.step.autoPlayMs ?? DEFAULT_AUTOPLAY_MS;
  const autoPlayRunning = !covered && autoPlay && stepCanAutoAdvance;

  const advanceFromAutoPlay = useEffectEvent((fromIndex: number) => {
    setExitingVisitKey(null);
    const prev = virtualCursorSignal.get();
    virtualCursorSignal.set(
      prev.visible ? { ...prev, pressing: false } : INITIAL_VIRTUAL_CURSOR,
    );
    if (fromIndex + 1 < compiledSteps.length) {
      setVisit({ index: fromIndex + 1, attempt: 0 });
    }
  });

  // Pause autoplay automatically if the user directly clicks inside the workspace.
  useEffect(() => {
    if (!autoPlayRunning) return;
    const root = sandboxRootRef.current;
    const dock = sheetDock;
    const targets = [root, dock].filter(
      (node): node is HTMLElement => node !== null,
    );
    if (targets.length === 0) return;

    function handleManualPointerDown(event: PointerEvent) {
      if (!event.isTrusted || syntheticDepthRef.current > 0) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("[data-tour-card]")) {
        return;
      }
      setAutoPlay(false);
      virtualCursorSignal.set(INITIAL_VIRTUAL_CURSOR);
    }

    for (const node of targets) {
      node.addEventListener("pointerdown", handleManualPointerDown, true);
    }
    return () => {
      for (const node of targets) {
        node.removeEventListener("pointerdown", handleManualPointerDown, true);
      }
    };
  }, [autoPlayRunning, sandboxRootRef, sheetDock, virtualCursorSignal]);

  // Drive step autoplay timer + Virtual Mouse choreography for Quick Tour.
  useEffect(() => {
    if (!autoPlayRunning || !current) {
      virtualCursorSignal.set(INITIAL_VIRTUAL_CURSOR);
      return;
    }

    const controller = new AbortController();
    const { signal: abortSignal } = controller;
    const stepIndex = visit.index;
    const activeVisitKey = visitKey;
    const demoActions = current.step.demoActions;
    const exitClick = current.step.exitClick;
    let advancing = false;

    const preExitMs = exitClick
      ? Math.max(0, autoPlayDurationMs - 900)
      : autoPlayDurationMs;

    const timerPromise = new Promise<void>((resolve) => {
      const onAbort = () => {
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(() => {
        abortSignal.removeEventListener("abort", onAbort);
        resolve();
      }, preExitMs);
      abortSignal.addEventListener("abort", onAbort, { once: true });
    });

    const driver = {
      getState: () => virtualCursorSignal.get(),
      update: (updater: (prev: VirtualCursorState) => VirtualCursorState) => {
        virtualCursorSignal.set(updater(virtualCursorSignal.get()));
      },
      runSynthetic: (fn: () => void) => {
        syntheticDepthRef.current += 1;
        try {
          fn();
        } finally {
          syntheticDepthRef.current -= 1;
        }
      },
      reduceMotion,
    };

    const demoPromise =
      demoActions && demoActions.length > 0
        ? runDemoChoreography(
            demoActions,
            buildStepContext(),
            driver,
            abortSignal,
          )
        : Promise.resolve();

    void Promise.all([timerPromise, demoPromise]).then(async () => {
      if (abortSignal.aborted) return;
      if (exitClick) {
        setExitingVisitKey(activeVisitKey);
        await runExitClick(exitClick, buildStepContext(), driver, abortSignal);
        if (abortSignal.aborted) return;
      }
      advancing = true;
      advanceFromAutoPlay(stepIndex);
    });

    return () => {
      controller.abort();
      if (!advancing) {
        virtualCursorSignal.set(INITIAL_VIRTUAL_CURSOR);
      }
    };
  }, [
    autoPlayDurationMs,
    autoPlayEpoch,
    autoPlayRunning,
    current,
    reduceMotion,
    virtualCursorSignal,
    visit.index,
    visitKey,
  ]);

  if (covered) return null;

  if (!current) {
    const unavailable = (
      <TourStatusCard
        name={tourName(launchId)}
        status="error"
        message="This tour section is not available yet."
        canGoBack={false}
        docked={sheetDock !== null}
        onEnd={handleEnd}
      />
    );
    return sheetDock ? createPortal(unavailable, sheetDock) : unavailable;
  }

  const cardContextValue: TourCardContextValue = {
    compiled: current,
    isCompleted: isStepCompleted,
    isAtEnd,
    isOffTrack,
    canGoBack: visit.index > 0,
    docked: sheetDock !== null,
    autoPlaySupported: stepCanAutoAdvance,
    autoPlayActive: autoPlayRunning,
    phone,
    sandboxRootRef,
    progress: visit.index + 1,
    total: launchId === "quick" ? current.leafStepCount : compiledSteps.length,
    onToggleAutoPlay: stepCanAutoAdvance ? handleToggleAutoPlay : undefined,
    onBack: handleBack,
    onNext: handleNext,
    onSkipStep: handleSkipStep,
    onTryAgain: handleTryAgain,
    onGoToControl: handleGoToControl,
    onReturnToStep: handleReturnToStep,
    onContinue: handleContinue,
    onEnd: handleEnd,
    hasPersonalGame,
    onSwitchToFull:
      launchId === "quick"
        ? () => {
            abortRef.current?.abort();
            discardPendingIfNeeded();
            setPinToolbar(false);
            onLaunchChange("full");
          }
        : undefined,
    onPlaytestSandbox: onPlaytestSandbox
      ? () => {
          abortRef.current?.abort();
          discardPendingIfNeeded();
          setPinToolbar(false);
          onPlaytestSandbox();
        }
      : undefined,
    onKeepSandbox: onKeepSandbox
      ? () => {
          abortRef.current?.abort();
          discardPendingIfNeeded();
          setPinToolbar(false);
          onKeepSandbox();
        }
      : undefined,
    onReturnToWelcome: onReturnToWelcome
      ? () => {
          abortRef.current?.abort();
          discardPendingIfNeeded();
          setPinToolbar(false);
          onReturnToWelcome();
        }
      : undefined,
  };

  if (prepState.visitKey !== visitKey || prepState.status === "preparing") {
    const preparingMessage =
      (prepState.visitKey === visitKey && prepState.status === "preparing"
        ? prepState.message
        : undefined) ??
      (current.step.entry?.requiresRun
        ? "Preparing the tour game…"
        : current.step.preparingMessage) ??
      "Preparing tour step…";
    const loadingCard = (
      <TourStatusCard
        name={tourName(launchId)}
        status="preparing"
        message={preparingMessage}
        canGoBack={visit.index > 0}
        docked={sheetDock !== null}
        onBack={handleBack}
        onEnd={handleEnd}
      />
    );
    return (
      <>
        <div className="tour-v1-sr-only" role="status" aria-live="polite">
          {announcement}
        </div>
        {sheetDock ? createPortal(loadingCard, sheetDock) : loadingCard}
        {!reduceMotion && (
          <TourVirtualCursor cursorSignal={virtualCursorSignal} />
        )}
      </>
    );
  }

  if (prepState.status === "error") {
    const errorCard = (
      <TourStatusCard
        name={tourName(launchId)}
        status="error"
        message={prepState.message}
        canGoBack={visit.index > 0}
        docked={sheetDock !== null}
        onRetry={handleRetry}
        onSkipToTargets={
          launchId === "quick" && visit.index === 0 && !isAtEnd
            ? handleNext
            : undefined
        }
        onBack={handleBack}
        onEnd={handleEnd}
      />
    );
    return (
      <>
        <div className="tour-v1-sr-only" role="status" aria-live="polite">
          {announcement}
        </div>
        {sheetDock ? createPortal(errorCard, sheetDock) : errorCard}
      </>
    );
  }

  // While the Virtual Mouse is gliding to and clicking the next sub-tab or
  // header nav button, unmount Joyride cleanly so the previous card never
  // detaches or jumps near the cursor before the next step mounts.
  if (isExitingStep) {
    return (
      <>
        <div className="tour-v1-sr-only" role="status" aria-live="polite">
          {announcement}
        </div>
        {!reduceMotion && (
          <TourVirtualCursor cursorSignal={virtualCursorSignal} />
        )}
      </>
    );
  }

  // When a phone modal Radix Dialog sheet is open, dock TourCard inside it
  // instead of mounting Joyride's overlay/tooltip outside the focus trap.
  if (sheetDock !== null) {
    return (
      <>
        <div className="tour-v1-sr-only" role="status" aria-live="polite">
          {announcement}
        </div>
        {createPortal(<TourCard {...cardContextValue} />, sheetDock)}
        {!reduceMotion && (
          <TourVirtualCursor cursorSignal={virtualCursorSignal} />
        )}
      </>
    );
  }

  if (isOffTrack || detachedCompleted) {
    return (
      <>
        <div className="tour-v1-sr-only" role="status" aria-live="polite">
          {announcement}
        </div>
        <div className="tour-v1-floating-shell">
          <TourCard {...cardContextValue} floating />
        </div>
      </>
    );
  }

  return (
    <>
      <div className="tour-v1-sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
      <TourCardContext.Provider value={cardContextValue}>
        <Joyride
          continuous
          run={joyrideActive}
          scrollToFirstStep
          stepIndex={visit.index}
          steps={joyrideSteps}
          tooltipComponent={TourTooltipBridge}
          options={{
            arrowBase: 16,
            arrowColor: "var(--color-card)",
            arrowSize: 8,
            dismissKeyAction: false,
            offset: 16,
            overlayClickAction: false,
            overlayColor: "var(--color-tour-scrim)",
            scrollDuration: reduceMotion ? 0 : 280,
            scrollOffset: stickyHeight + 16,
            skipBeacon: true,
            skipScroll: phone || reduceMotion,
            spotlightPadding: 6,
            spotlightRadius: 12,
            targetWaitTimeout: TARGET_WAIT_TIMEOUT_MS,
            zIndex: 150,
          }}
          floatingOptions={{
            strategy: "fixed",
            hideArrow: phone,
            flipOptions: {
              crossAxis: true,
              fallbackStrategy: "bestFit",
              fallbackPlacements: phone
                ? ["top", "bottom"]
                : ["right", "left", "top", "bottom"],
              padding: {
                top: stickyHeight + 16,
                right: 16,
                bottom: 16,
                left: 16,
              },
            },
            shiftOptions: {
              boundary: [],
              rootBoundary: "viewport",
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
            spotlight: {
              className: `tour-v1-spotlight-ring tour-v1-spotlight-${ring}`,
              stroke: "var(--color-foreground)",
              strokeWidth: 2,
            },
            arrow: {
              filter: "drop-shadow(0 0 1px var(--color-line-strong))",
            },
            tooltip: {
              width: phone ? "100vw" : "340px",
              padding: 0,
              backgroundColor: "transparent",
              ...(reduceMotion ? { transition: "none" } : {}),
            },
          }}
          onEvent={(event) => {
            if (
              event.type === EVENTS.ERROR ||
              event.type === EVENTS.TARGET_NOT_FOUND
            ) {
              if (isStepCompleted || exitingVisitKey === visitKey) return;
              setPrepState({
                status: "error",
                visitKey,
                message:
                  event.error?.message ||
                  "Could not locate the highlighted control for this step.",
              });
            }
          }}
        />
      </TourCardContext.Provider>
      {!reduceMotion && (
        <TourVirtualCursor cursorSignal={virtualCursorSignal} />
      )}
    </>
  );
}

export function TourController<Draft>(props: TourControllerProps<Draft>) {
  return <TourSession key={props.launchId} {...props} />;
}
