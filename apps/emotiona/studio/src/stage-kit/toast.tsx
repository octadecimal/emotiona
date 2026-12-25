import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { StudioDraft } from "../model/draft";
import { CloseIcon } from "./icons";
import { StatusIcon } from "./status-row";
import type { StatusValue } from "./status-row";

export interface ToastAction {
  readonly label: string;
  readonly onClick: () => void;
}

export interface ToastInput {
  readonly message: string;
  readonly status?: StatusValue | undefined;
  readonly action?: ToastAction | undefined;
  readonly durationMs?: number | undefined;
}

interface ActiveToast {
  readonly id: number;
  readonly message: string;
  readonly status: StatusValue;
  readonly action: ToastAction | undefined;
  readonly durationMs: number;
}

const DEFAULT_DURATION_MS = 6000;

let nextToastId = 1;
let currentToast: ActiveToast | null = null;
let remainingMs = 0;
let startedAt: number | null = null;
let dismissTimer: number | null = null;
let pauseCount = 0;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) listener();
}

function clearDismissTimer() {
  if (dismissTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(dismissTimer);
  }
  dismissTimer = null;
}

function startDismissTimer() {
  clearDismissTimer();
  if (
    typeof window === "undefined" ||
    !currentToast ||
    pauseCount > 0 ||
    currentToast.durationMs <= 0 ||
    !Number.isFinite(currentToast.durationMs)
  ) {
    return;
  }
  const id = currentToast.id;
  const wait = Math.max(0, remainingMs);
  startedAt = Date.now();
  dismissTimer = window.setTimeout(() => {
    dismissTimer = null;
    startedAt = null;
    remainingMs = 0;
    dismissToast(id);
  }, wait);
}

function adjustPause(paused: boolean) {
  if (paused) {
    pauseCount += 1;
    if (pauseCount === 1 && startedAt !== null) {
      remainingMs = Math.max(0, remainingMs - (Date.now() - startedAt));
      startedAt = null;
      clearDismissTimer();
    }
    return;
  }
  if (pauseCount === 0) return;
  pauseCount -= 1;
  if (pauseCount === 0) {
    startDismissTimer();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ActiveToast | null {
  return currentToast;
}

/** Shows a single toast, replacing any existing one. Returns its id. */
export function showToast(input: ToastInput): number {
  clearDismissTimer();
  const id = nextToastId++;
  const durationMs = input.durationMs ?? DEFAULT_DURATION_MS;
  currentToast = {
    id,
    message: input.message,
    status: input.status ?? "passed",
    action: input.action,
    durationMs,
  };
  remainingMs = durationMs;
  startedAt = null;
  pauseCount = 0;
  startDismissTimer();
  notify();
  return id;
}

/** A request that failed after its surface closed. It stays until dismissed. */
export function showUnfinished(action: string, reason: string) {
  showToast({
    status: "attention",
    message: `${action} didn’t finish. ${reason}`,
    durationMs: 0,
  });
}

/** Offers Undo only for the revision created by the completed edit. */
export function showDraftEditToast<Draft>(
  draft: StudioDraft<Draft>,
  before: ReturnType<StudioDraft<Draft>["revision"]["get"]>,
  message: string,
) {
  const applied = draft.revision.get();
  if (before === applied) return;
  const history = draft.history.get();
  showToast({
    message,
    action: {
      label: "Undo",
      onClick: () => {
        if (
          !draft.pending.get() &&
          draft.revision.get() === applied &&
          draft.history.get() === history
        )
          draft.undo();
      },
    },
  });
}

/** Dismisses the active toast, or only if its id matches. */
export function dismissToast(id?: number): void {
  if (!currentToast) return;
  if (id !== undefined && currentToast.id !== id) return;
  clearDismissTimer();
  currentToast = null;
  remainingMs = 0;
  startedAt = null;
  pauseCount = 0;
  notify();
}

/** Resets toast state between tests. */
export function resetToasts(): void {
  clearDismissTimer();
  currentToast = null;
  remainingMs = 0;
  startedAt = null;
  pauseCount = 0;
  notify();
}

export function Toast({
  message,
  status = "passed",
  action,
  onDismiss,
  onPauseChange,
  className,
}: {
  readonly message: string;
  readonly status?: StatusValue | undefined;
  readonly action?: ToastAction | undefined;
  readonly onDismiss: () => void;
  readonly onPauseChange?: ((paused: boolean) => void) | undefined;
  readonly className?: string | undefined;
}) {
  return (
    <div
      className={className ? `ui-toast ${className}` : "ui-toast"}
      data-toast=""
      onMouseEnter={() => onPauseChange?.(true)}
      onMouseLeave={() => onPauseChange?.(false)}
      onFocus={() => onPauseChange?.(true)}
      onBlur={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          onPauseChange?.(false);
        }
      }}
    >
      <StatusIcon status={status} />
      <span className="ui-toast-message">{message}</span>
      {action && (
        <button
          type="button"
          className="button button-secondary"
          onClick={() => {
            action.onClick();
            onDismiss();
          }}
        >
          {action.label}
        </button>
      )}
      <button
        type="button"
        className="button button-icon"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={onDismiss}
      >
        <CloseIcon />
      </button>
    </div>
  );
}

export function ToastHost({
  className,
}: {
  readonly className?: string | undefined;
}) {
  const active = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const pausedByHostRef = useRef(false);

  const handlePauseChange = useCallback((paused: boolean) => {
    if (paused === pausedByHostRef.current) return;
    pausedByHostRef.current = paused;
    adjustPause(paused);
  }, []);

  useEffect(() => {
    pausedByHostRef.current = false;
    return () => {
      if (pausedByHostRef.current) {
        pausedByHostRef.current = false;
        adjustPause(false);
      }
    };
  }, [active?.id]);

  return (
    <div
      className={className ? `ui-toast-host ${className}` : "ui-toast-host"}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-toast-host=""
    >
      {active && (
        <Toast
          key={active.id}
          message={active.message}
          status={active.status}
          action={active.action}
          onDismiss={() => dismissToast(active.id)}
          onPauseChange={handlePauseChange}
        />
      )}
    </div>
  );
}
