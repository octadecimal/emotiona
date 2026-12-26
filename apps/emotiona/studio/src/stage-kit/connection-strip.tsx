import { Button } from "@slotbench/ui/button";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { StatusIcon } from "@slotbench/ui/status";

export interface ConnectionSnapshot {
  readonly lost: boolean;
  readonly checking: boolean;
}

const CONNECTION_MESSAGE =
  "Studio lost its connection. Edits are kept in this browser.";
const HEALTH_PATH = "/api/health";
const STRIP_OFFSET_VAR = "--studio-connection-strip-offset";
const STRIP_OFFSET_GAP_PX = 12;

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

/** Proxy and Cloudflare edge statuses that indicate the upstream server is unreachable. */
function isUnreachableStatus(status: number): boolean {
  return status === 502 || status === 504 || (status >= 520 && status <= 524);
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
  if (typeof document !== "undefined") {
    document.documentElement.style.removeProperty(STRIP_OFFSET_VAR);
  }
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
        if (isUnreachableStatus(response.status)) {
          reportConnectionLost();
        } else if (apiPath !== HEALTH_PATH || response.ok) {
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

/** Installs the shared `/api/*` fetch and `online`/`offline` observer while mounted. */
export function useConnectionObserver(active = true): void {
  useEffect(() => {
    if (!active) return;
    attachObserver();
    return () => detachObserver();
  }, [active]);
}

export function ConnectionStrip({
  onRetry,
  className,
  hostClassName,
}: {
  readonly onRetry?: (() => void) | undefined;
  readonly className?: string | undefined;
  readonly hostClassName?: string | undefined;
}) {
  const { lost, checking } = useConnectionStatus();
  const stripRef = useRef<HTMLDivElement>(null);

  useConnectionObserver(true);

  useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (!lost) {
      root.style.removeProperty(STRIP_OFFSET_VAR);
      return;
    }
    const element = stripRef.current;
    if (!element) return;
    const syncOffset = () => {
      const height = Math.ceil(element.getBoundingClientRect().height);
      if (height > 0) {
        root.style.setProperty(
          STRIP_OFFSET_VAR,
          `${height + STRIP_OFFSET_GAP_PX}px`,
        );
      }
    };
    syncOffset();
    if (typeof ResizeObserver === "undefined") {
      return () => {
        root.style.removeProperty(STRIP_OFFSET_VAR);
      };
    }
    const observer = new ResizeObserver(syncOffset);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty(STRIP_OFFSET_VAR);
    };
  }, [lost]);

  return (
    <div
      className={
        hostClassName
          ? `ui-connection-host ${hostClassName}`
          : "ui-connection-host"
      }
      aria-live="polite"
      aria-atomic="true"
      data-connection-host=""
    >
      {lost && (
        <div
          ref={stripRef}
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
          <Button
            type="button"
            variant="secondary"
            disabled={checking}
            aria-busy={checking || undefined}
            onClick={() => {
              onRetry?.();
              void retryConnection();
            }}
          >
            Retry
          </Button>
        </div>
      )}
    </div>
  );
}
