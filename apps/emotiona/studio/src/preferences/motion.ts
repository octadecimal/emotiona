import { useEffect, useSyncExternalStore } from "react";
import { getPreferences, subscribePreferences } from "./store";
import type { MotionPreference } from "./types";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

interface LegacyMediaQueryList {
  readonly addListener?: (
    listener: (event: MediaQueryListEvent) => void,
  ) => void;
  readonly removeListener?: (
    listener: (event: MediaQueryListEvent) => void,
  ) => void;
}

function getSystemReducedMotion(): boolean {
  try {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return false;
    }
    return window.matchMedia(REDUCED_MOTION_QUERY).matches;
  } catch {
    return false;
  }
}

function resolveReducedMotion(
  preference: MotionPreference,
  systemReduced: boolean,
): boolean {
  if (preference === "reduced") return true;
  if (preference === "full") return false;
  return systemReduced;
}

function subscribeSystemReducedMotion(listener: () => void): () => void {
  try {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return () => undefined;
    }
    const mediaQuery = window.matchMedia(REDUCED_MOTION_QUERY);
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", listener);
      return () => {
        mediaQuery.removeEventListener("change", listener);
      };
    }
    const legacy = mediaQuery as unknown as LegacyMediaQueryList;
    if (typeof legacy.addListener === "function") {
      legacy.addListener(listener);
      return () => {
        legacy.removeListener?.(listener);
      };
    }
    return () => undefined;
  } catch {
    return () => undefined;
  }
}

export function isReducedMotion(): boolean {
  const preference = getPreferences().motion;
  if (preference === "reduced") return true;
  if (preference === "full") return false;
  return getSystemReducedMotion();
}

export function syncMotionAttribute(): boolean {
  const preference = getPreferences().motion;
  const reduced = resolveReducedMotion(
    preference,
    preference === "system" ? getSystemReducedMotion() : false,
  );
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.dataset.motionPreference = preference;
    document.documentElement.dataset.reducedMotion = reduced ? "true" : "false";
  }
  return reduced;
}

let motionSyncUnsubscribe: (() => void) | null = null;
let syncedMatchMediaRef: unknown = undefined;

export function ensureMotionAttributeSync(): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }
  const currentMatchMedia: unknown = Reflect.get(window, "matchMedia");
  if (motionSyncUnsubscribe && syncedMatchMediaRef !== currentMatchMedia) {
    motionSyncUnsubscribe();
    motionSyncUnsubscribe = null;
  }
  if (!motionSyncUnsubscribe) {
    syncedMatchMediaRef = currentMatchMedia;
    const onChange = () => {
      syncMotionAttribute();
    };
    const unsubscribePrefs = subscribePreferences(onChange);
    const unsubscribeMedia = subscribeSystemReducedMotion(onChange);
    motionSyncUnsubscribe = () => {
      unsubscribePrefs();
      unsubscribeMedia();
    };
  }
  syncMotionAttribute();
  return () => {
    // Singleton stays active across callers; use resetMotionSyncForTests in tests.
  };
}

export function resetMotionSyncForTests(): void {
  motionSyncUnsubscribe?.();
  motionSyncUnsubscribe = null;
  syncedMatchMediaRef = undefined;
}

function subscribeReducedMotion(listener: () => void): () => void {
  const unsubscribePrefs = subscribePreferences(listener);
  const unsubscribeMedia = subscribeSystemReducedMotion(listener);
  return () => {
    unsubscribePrefs();
    unsubscribeMedia();
  };
}

export function useReducedMotion(): boolean {
  const reduced = useSyncExternalStore(
    subscribeReducedMotion,
    isReducedMotion,
    () => false,
  );
  useEffect(() => {
    ensureMotionAttributeSync();
  }, []);
  return reduced;
}

export function useSyncMotionAttribute(): boolean {
  const reduced = useReducedMotion();
  useEffect(() => {
    ensureMotionAttributeSync();
    syncMotionAttribute();
  }, [reduced]);
  return reduced;
}
