export const SHOWCASE_HANDOFF_KEY = "emotiona:showcase:handoff";
export const SHOWCASE_HANDOFF_TTL_MS = 15_000;
export const SHOWCASE_SLIDE_COUNT = 5;
export const DEFAULT_SHOWCASE_CYCLE_MS = 6000;

export interface ShowcasePlaybackSnapshot {
  readonly activeSlide: number;
  readonly elapsedMs: number;
  readonly userPaused: boolean;
}

interface StoredShowcaseHandoff extends ShowcasePlaybackSnapshot {
  readonly savedAt: number;
}

function normalizeCycleMs(cycleMs: number | undefined): number {
  if (cycleMs === undefined || !Number.isFinite(cycleMs) || cycleMs < 2) {
    return DEFAULT_SHOWCASE_CYCLE_MS;
  }
  return Math.floor(cycleMs);
}

export function clampShowcaseSnapshot(
  snapshot: ShowcasePlaybackSnapshot,
  cycleMs: number = DEFAULT_SHOWCASE_CYCLE_MS,
): ShowcasePlaybackSnapshot {
  const safeCycle = normalizeCycleMs(cycleMs);
  const rawSlide = Number.isFinite(snapshot.activeSlide)
    ? Math.trunc(snapshot.activeSlide)
    : 0;
  const activeSlide = Math.min(SHOWCASE_SLIDE_COUNT - 1, Math.max(0, rawSlide));
  const rawElapsed = Number.isFinite(snapshot.elapsedMs)
    ? Math.round(snapshot.elapsedMs)
    : 0;
  const elapsedMs = Math.min(safeCycle - 1, Math.max(0, rawElapsed));
  return {
    activeSlide,
    elapsedMs,
    userPaused: Boolean(snapshot.userPaused),
  };
}

export function saveShowcaseHandoff(
  snapshot: ShowcasePlaybackSnapshot | null | undefined,
  options?: {
    readonly cycleMs?: number | undefined;
    readonly now?: number | undefined;
  },
): boolean {
  if (!snapshot) return false;
  const clamped = clampShowcaseSnapshot(snapshot, options?.cycleMs);
  const savedAt =
    options?.now !== undefined && Number.isFinite(options.now)
      ? options.now
      : Date.now();
  const payload: StoredShowcaseHandoff = {
    ...clamped,
    savedAt,
  };
  try {
    sessionStorage.setItem(SHOWCASE_HANDOFF_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function peekShowcaseHandoff(options?: {
  readonly cycleMs?: number | undefined;
  readonly now?: number | undefined;
  readonly ttlMs?: number | undefined;
}): ShowcasePlaybackSnapshot | null {
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(SHOWCASE_HANDOFF_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const activeSlide = record["activeSlide"];
  const elapsedMs = record["elapsedMs"];
  const savedAt = record["savedAt"];
  const userPaused = record["userPaused"];

  if (
    typeof activeSlide !== "number" ||
    !Number.isFinite(activeSlide) ||
    typeof elapsedMs !== "number" ||
    !Number.isFinite(elapsedMs) ||
    typeof savedAt !== "number" ||
    !Number.isFinite(savedAt) ||
    typeof userPaused !== "boolean"
  ) {
    return null;
  }

  const now =
    options?.now !== undefined && Number.isFinite(options.now)
      ? options.now
      : Date.now();
  const ttlMs =
    options?.ttlMs !== undefined &&
    Number.isFinite(options.ttlMs) &&
    options.ttlMs >= 0
      ? options.ttlMs
      : SHOWCASE_HANDOFF_TTL_MS;

  const age = now - savedAt;
  if (age < 0 || age > ttlMs) {
    return null;
  }

  return clampShowcaseSnapshot(
    { activeSlide, elapsedMs, userPaused },
    options?.cycleMs,
  );
}

export function clearShowcaseHandoff(): void {
  try {
    sessionStorage.removeItem(SHOWCASE_HANDOFF_KEY);
  } catch {
    // Ignore blocked browser storage.
  }
}

const HANDOFF_ORIGIN = "http://emotiona.local";

export function isWelcomeHandoffDestination(dest: string): boolean {
  if (!dest || !dest.startsWith("/") || dest.startsWith("//")) {
    return false;
  }
  try {
    const url = new URL(dest, HANDOFF_ORIGIN);
    if (url.origin !== HANDOFF_ORIGIN) return false;
    if (url.pathname !== "/") return false;
    if (url.searchParams.has("studio-preview")) return false;
    if (url.searchParams.has("studio-draft")) return false;
    return true;
  } catch {
    return false;
  }
}
