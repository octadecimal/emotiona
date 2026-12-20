import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) listener();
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
  const id = nextToastId++;
  currentToast = {
    id,
    message: input.message,
    status: input.status ?? "passed",
    action: input.action,
    durationMs: input.durationMs ?? DEFAULT_DURATION_MS,
  };
  notify();
  return id;
}

/** Dismisses the active toast, or only if its id matches. */
export function dismissToast(id?: number): void {
  if (!currentToast) return;
  if (id !== undefined && currentToast.id !== id) return;
  currentToast = null;
  notify();
}

/** Resets toast state between tests. */
export function resetToasts(): void {
  currentToast = null;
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
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(0);
  const activeIdRef = useRef<number | null>(null);

  useEffect(() => {
    setPaused(false);
    activeIdRef.current = active ? active.id : null;
    remainingRef.current = active ? active.durationMs : 0;
  }, [active]);

  useEffect(() => {
    if (
      !active ||
      active.durationMs <= 0 ||
      !Number.isFinite(active.durationMs)
    )
      return;
    if (paused) return;
    if (activeIdRef.current !== active.id) {
      activeIdRef.current = active.id;
      remainingRef.current = active.durationMs;
    }
    const wait = Math.max(0, remainingRef.current);
    const startedAt = Date.now();
    const id = active.id;
    const timer = window.setTimeout(() => {
      dismissToast(id);
    }, wait);
    return () => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - startedAt;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    };
  }, [active, paused]);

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
          onPauseChange={setPaused}
        />
      )}
    </div>
  );
}
