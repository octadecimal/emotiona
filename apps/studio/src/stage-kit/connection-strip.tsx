import { useEffect, useSyncExternalStore } from "react";
import { StatusIcon } from "./status-row";

export interface ConnectionSnapshot {
  readonly lost: boolean;
  readonly checking: boolean;
}

const CONNECTION_MESSAGE =
  "Studio lost its connection. Edits are kept in this browser.";
const HEALTH_PATH = "/api/health";

let state: ConnectionSnapshot = { lost: false, checking: false };
const listeners = new Set<() => void>();

let observerCount = 0;
let originalFetch: typeof window.fetch | null = null;
let wrappedFetch: typeof window.fetch | null = null;

function update(next: ConnectionSnapshot) {
  if (state.lost === next.lost && state.checking === next.checking) return;
  state = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ConnectionSnapshot {
  return state;
}

function isAbortError(
  error: unknown,
  input: RequestInfo | URL,
  init?: RequestInit,
): boolean {
  if (init?.signal?.aborted) return true;
  if (typeof Request !== "undefined" && input instanceof Request) {
    if (input.signal.aborted) return true;
  }
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function sameOriginApiPath(input: RequestInfo | URL): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const url = new URL(raw, window.location.href);
    if (url.origin !== window.location.origin) return null;
    if (!url.pathname.startsWith("/api/")) return null;
    return url.pathname;
  } catch {
    return null;
  }
}

export function reportConnectionLost(): void {
  update({ lost: true, checking: state.checking });
}

export function reportConnectionRestored(): void {
  update({ lost: false, checking: false });
}

export function resetConnectionState(): void {
  state = { lost: false, checking: false };
  for (const listener of [...listeners]) listener();
}

function currentWindowFetch(): typeof window.fetch | undefined {
  const value: unknown = Reflect.get(window, "fetch");
  return typeof value === "function"
    ? (value as typeof window.fetch)
    : undefined;
}

export async function retryConnection(): Promise<boolean> {
  if (state.checking) return false;
  update({ lost: state.lost, checking: true });
  try {
    const currentFetch = currentWindowFetch();
    const fetchFn =
      originalFetch && currentFetch === wrappedFetch
        ? originalFetch
        : currentFetch;
    if (!fetchFn) {
      update({ lost: state.lost, checking: false });
      return false;
    }
    const response = await fetchFn.call(window, HEALTH_PATH, {
      method: "GET",
      cache: "no-store",
    });
    if (response.ok) {
      update({ lost: false, checking: false });
      return true;
    }
    update({ lost: state.lost, checking: false });
    return false;
  } catch {
    update({ lost: state.lost, checking: false });
    return false;
  }
}

export function useConnectionStatus(): ConnectionSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function handleOffline() {
  reportConnectionLost();
}

function handleOnline() {
  if (state.lost) void retryConnection();
}

function attachObserver() {
  if (typeof window === "undefined") return;
  observerCount += 1;
  if (observerCount > 1) return;

  const baseFetch = currentWindowFetch();
  if (baseFetch) {
    originalFetch = baseFetch;
    wrappedFetch = async function observedFetch(
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      const apiPath = sameOriginApiPath(input);
      if (!apiPath) return baseFetch.call(window, input, init);
      try {
        const response = await baseFetch.call(window, input, init);
        if (apiPath !== HEALTH_PATH || response.ok) {
          reportConnectionRestored();
        }
        return response;
      } catch (error) {
        if (!isAbortError(error, input, init)) {
          reportConnectionLost();
        }
        throw error;
      }
    };
    window.fetch = wrappedFetch;
  }

  window.addEventListener("offline", handleOffline);
  window.addEventListener("online", handleOnline);
}

function detachObserver() {
  if (typeof window === "undefined") return;
  observerCount = Math.max(0, observerCount - 1);
  if (observerCount > 0) return;

  window.removeEventListener("offline", handleOffline);
  window.removeEventListener("online", handleOnline);
  const currentFetch = currentWindowFetch();
  if (originalFetch && currentFetch === wrappedFetch) {
    window.fetch = originalFetch;
  }
  originalFetch = null;
  wrappedFetch = null;
}

export function ConnectionStrip({
  onRetry,
  className,
}: {
  readonly onRetry?: (() => void) | undefined;
  readonly className?: string | undefined;
}) {
  const { lost, checking } = useConnectionStatus();

  useEffect(() => {
    attachObserver();
    return () => detachObserver();
  }, []);

  return (
    <div aria-live="polite" aria-atomic="true" data-connection-host="">
      {lost && (
        <div
          className={
            className
              ? `ui-connection-strip ${className}`
              : "ui-connection-strip"
          }
          role="region"
          aria-label="Connection status"
          data-connection-strip=""
        >
          <StatusIcon status="attention" />
          <span className="ui-connection-strip-copy">{CONNECTION_MESSAGE}</span>
          <button
            type="button"
            className="button button-secondary"
            disabled={checking}
            aria-busy={checking || undefined}
            onClick={() => {
              onRetry?.();
              void retryConnection();
            }}
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
}
