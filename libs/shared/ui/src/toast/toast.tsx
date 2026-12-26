import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { ComponentPropsWithRef } from "react";
import { Button, IconButton } from "../button/index.ts";
import { Status } from "../status/index.ts";
import type { StatusValue } from "../status/index.ts";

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
  dismissToast();
}

export function Toast({
  message,
  status = "passed",
  action,
  onDismiss,
  onPauseChange,
  className,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  ...props
}: ComponentPropsWithRef<"div"> & {
  readonly message: string;
  readonly status?: StatusValue | undefined;
  readonly action?: ToastAction | undefined;
  readonly onDismiss: () => void;
  readonly onPauseChange?: ((paused: boolean) => void) | undefined;
}) {
  const hovered = useRef(false);
  const focused = useRef(false);

  return (
    <div
      {...props}
      className={className ? `ui-toast ${className}` : "ui-toast"}
      data-toast=""
      onMouseEnter={(event) => {
        hovered.current = true;
        onPauseChange?.(true);
        onMouseEnter?.(event);
      }}
      onMouseLeave={(event) => {
        hovered.current = false;
        onPauseChange?.(focused.current);
        onMouseLeave?.(event);
      }}
      onFocus={(event) => {
        focused.current = true;
        onPauseChange?.(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          focused.current = false;
          onPauseChange?.(hovered.current);
        }
        onBlur?.(event);
      }}
    >
      <Status status={status} />
      <span className="ui-toast-message">{message}</span>
      {action && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            action.onClick();
            onDismiss();
          }}
        >
          {action.label}
        </Button>
      )}
      <IconButton
        type="button"
        label="Dismiss"
        title="Dismiss"
        onClick={onDismiss}
      >
        <svg
          viewBox="0 0 24 24"
          width="19"
          height="19"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </IconButton>
    </div>
  );
}

export function ToastHost({
  className,
  ...props
}: ComponentPropsWithRef<"div">) {
  const active = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const id = active?.id;
  const pausedByHostRef = useRef<number | undefined>(undefined);

  const handlePauseChange = useCallback(
    (paused: boolean) => {
      if (id === undefined || currentToast?.id !== id) return;
      const wasPaused = pausedByHostRef.current === id;
      if (paused === wasPaused) return;
      pausedByHostRef.current = paused ? id : undefined;
      adjustPause(paused);
    },
    [id],
  );

  useEffect(() => () => handlePauseChange(false), [handlePauseChange]);

  return (
    <div
      {...props}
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
