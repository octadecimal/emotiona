import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia?.(QUERY);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

export function verifierPrefersReducedMotion(): boolean {
  return window.matchMedia?.(QUERY).matches ?? false;
}

export function useVerifierReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, verifierPrefersReducedMotion);
}
