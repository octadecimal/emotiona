import { useRef, useSyncExternalStore } from "react";
import {
  CURRENCY_CODES,
  DEFAULT_STUDIO_PREFERENCES,
  LAYOUT_WIDTH_PREFERENCES,
  MAX_BASE_STAKE,
  METRIC_PRECISIONS,
  MIN_BASE_STAKE,
  MOTION_PREFERENCES,
  PAYOUT_UNIT_MODES,
  STUDIO_PREFERENCES_STORAGE_KEY,
  STUDIO_PREFERENCES_VERSION,
  type DisplayPreferences,
  type SoundCategory,
  type SoundCategoryMap,
  type SoundPreferences,
  type StudioPreferences,
  type StudioPreferencesPatch,
  type StudioPreferencesUpdater,
} from "./types";

type PreferencesListener = () => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  for (const candidate of allowed) {
    if (value === candidate) return candidate;
  }
  return fallback;
}

function parseBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function parseVolume(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

function parseBaseStake(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.min(MAX_BASE_STAKE, Math.max(MIN_BASE_STAKE, value));
}

function parseSoundCategories(raw: unknown): SoundCategoryMap {
  const defaults = DEFAULT_STUDIO_PREFERENCES.sound.categories;
  if (!isRecord(raw)) return defaults;
  return Object.freeze({
    playtest: parseBoolean(raw.playtest, defaults.playtest),
    generation: parseBoolean(raw.generation, defaults.generation),
    optimization: parseBoolean(raw.optimization, defaults.optimization),
  });
}

function parseSound(raw: unknown): SoundPreferences {
  const defaults = DEFAULT_STUDIO_PREFERENCES.sound;
  if (!isRecord(raw)) return defaults;
  return Object.freeze({
    enabled: parseBoolean(raw.enabled, defaults.enabled),
    volume: parseVolume(raw.volume, defaults.volume),
    categories: parseSoundCategories(raw.categories),
  });
}

function parseDisplay(raw: unknown): DisplayPreferences {
  const defaults = DEFAULT_STUDIO_PREFERENCES.display;
  if (!isRecord(raw)) return defaults;
  return Object.freeze({
    unitMode: parseEnum(raw.unitMode, PAYOUT_UNIT_MODES, defaults.unitMode),
    currency: parseEnum(raw.currency, CURRENCY_CODES, defaults.currency),
    baseStake: parseBaseStake(raw.baseStake, defaults.baseStake),
    precision: parseEnum(raw.precision, METRIC_PRECISIONS, defaults.precision),
  });
}

function preferencesEqual(a: StudioPreferences, b: StudioPreferences): boolean {
  return (
    a.version === b.version &&
    a.sound.enabled === b.sound.enabled &&
    a.sound.volume === b.sound.volume &&
    a.sound.categories.playtest === b.sound.categories.playtest &&
    a.sound.categories.generation === b.sound.categories.generation &&
    a.sound.categories.optimization === b.sound.categories.optimization &&
    a.motion === b.motion &&
    a.layoutWidth === b.layoutWidth &&
    a.display.unitMode === b.display.unitMode &&
    a.display.currency === b.display.currency &&
    a.display.baseStake === b.display.baseStake &&
    a.display.precision === b.display.precision
  );
}

export function parseStudioPreferences(raw: unknown): StudioPreferences {
  if (!isRecord(raw) || raw.version !== STUDIO_PREFERENCES_VERSION) {
    return DEFAULT_STUDIO_PREFERENCES;
  }
  const parsed: StudioPreferences = Object.freeze({
    version: STUDIO_PREFERENCES_VERSION,
    sound: parseSound(raw.sound),
    motion: parseEnum(
      raw.motion,
      MOTION_PREFERENCES,
      DEFAULT_STUDIO_PREFERENCES.motion,
    ),
    layoutWidth: parseEnum(
      raw.layoutWidth,
      LAYOUT_WIDTH_PREFERENCES,
      DEFAULT_STUDIO_PREFERENCES.layoutWidth,
    ),
    display: parseDisplay(raw.display),
  });
  return preferencesEqual(parsed, DEFAULT_STUDIO_PREFERENCES)
    ? DEFAULT_STUDIO_PREFERENCES
    : parsed;
}

function parseRawStorageString(raw: string | null): StudioPreferences {
  if (raw === null) return DEFAULT_STUDIO_PREFERENCES;
  try {
    return parseStudioPreferences(JSON.parse(raw) as unknown);
  } catch {
    return DEFAULT_STUDIO_PREFERENCES;
  }
}

function readStorageRaw(): {
  readonly available: boolean;
  readonly value: string | null;
} {
  if (typeof window === "undefined") {
    return { available: false, value: null };
  }
  try {
    return {
      available: true,
      value: window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY),
    };
  } catch {
    return { available: false, value: null };
  }
}

function writeStorageRaw(serialized: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(STUDIO_PREFERENCES_STORAGE_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}

function removeStorageRaw(): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.removeItem(STUDIO_PREFERENCES_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

let cachedPersisted: StudioPreferences = DEFAULT_STUDIO_PREFERENCES;
let lastRawStorageValue: string | null = null;
let initialized = false;
let sandboxRefCount = 0;
let sandboxSnapshot: StudioPreferences | null = null;
let storageListenerAttached = false;
const listeners = new Set<PreferencesListener>();

function notifyListeners(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

function reconcilePersistedFromStorage(): StudioPreferences {
  const storage = readStorageRaw();
  if (!storage.available) {
    return cachedPersisted;
  }
  if (initialized && storage.value === lastRawStorageValue) {
    return cachedPersisted;
  }
  initialized = true;
  lastRawStorageValue = storage.value;
  const parsed = parseRawStorageString(storage.value);
  if (!preferencesEqual(cachedPersisted, parsed)) {
    cachedPersisted = parsed;
  }
  return cachedPersisted;
}

function handleStorageEvent(event: StorageEvent): void {
  if (sandboxRefCount > 0) return;
  if (event.storageArea && event.storageArea !== window.localStorage) {
    return;
  }
  if (event.key !== null && event.key !== STUDIO_PREFERENCES_STORAGE_KEY) {
    return;
  }
  const storage = readStorageRaw();
  const rawValue = storage.available
    ? storage.value
    : event.key === null
      ? null
      : event.newValue;
  const next = parseRawStorageString(rawValue);
  initialized = true;
  lastRawStorageValue = rawValue;
  if (!preferencesEqual(cachedPersisted, next)) {
    cachedPersisted = next;
    notifyListeners();
  }
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") return;
  storageListenerAttached = true;
  window.addEventListener("storage", handleStorageEvent);
}

function mergePatch(
  current: StudioPreferences,
  patch: StudioPreferences | StudioPreferencesPatch,
): StudioPreferences {
  const nextSoundCategories: SoundCategoryMap = {
    playtest:
      patch.sound?.categories?.playtest ?? current.sound.categories.playtest,
    generation:
      patch.sound?.categories?.generation ??
      current.sound.categories.generation,
    optimization:
      patch.sound?.categories?.optimization ??
      current.sound.categories.optimization,
  };
  const candidate: StudioPreferences = {
    version: STUDIO_PREFERENCES_VERSION,
    sound: {
      enabled: patch.sound?.enabled ?? current.sound.enabled,
      volume: patch.sound?.volume ?? current.sound.volume,
      categories: nextSoundCategories,
    },
    motion: patch.motion ?? current.motion,
    layoutWidth: patch.layoutWidth ?? current.layoutWidth,
    display: {
      unitMode: patch.display?.unitMode ?? current.display.unitMode,
      currency: patch.display?.currency ?? current.display.currency,
      baseStake: patch.display?.baseStake ?? current.display.baseStake,
      precision: patch.display?.precision ?? current.display.precision,
    },
  };
  return parseStudioPreferences(candidate);
}

export function getPreferences(): StudioPreferences {
  ensureStorageListener();
  if (sandboxRefCount > 0 && sandboxSnapshot !== null) {
    return sandboxSnapshot;
  }
  return reconcilePersistedFromStorage();
}

export function updatePreferences(
  updaterOrPatch: StudioPreferencesUpdater,
): StudioPreferences {
  const current = getPreferences();
  const patch =
    typeof updaterOrPatch === "function"
      ? updaterOrPatch(current)
      : updaterOrPatch;
  const next = mergePatch(current, patch);
  if (preferencesEqual(current, next)) {
    return current;
  }
  if (sandboxRefCount > 0) {
    sandboxSnapshot = next;
    notifyListeners();
    return next;
  }
  cachedPersisted = next;
  initialized = true;
  const serialized = JSON.stringify(next);
  if (writeStorageRaw(serialized)) {
    lastRawStorageValue = serialized;
  }
  notifyListeners();
  return next;
}

export function resetPreferences(): StudioPreferences {
  const current = getPreferences();
  if (sandboxRefCount > 0) {
    if (preferencesEqual(current, DEFAULT_STUDIO_PREFERENCES)) {
      return current;
    }
    sandboxSnapshot = DEFAULT_STUDIO_PREFERENCES;
    notifyListeners();
    return DEFAULT_STUDIO_PREFERENCES;
  }
  const changed = !preferencesEqual(current, DEFAULT_STUDIO_PREFERENCES);
  cachedPersisted = DEFAULT_STUDIO_PREFERENCES;
  initialized = true;
  if (removeStorageRaw()) {
    lastRawStorageValue = null;
  }
  if (changed) {
    notifyListeners();
  }
  return DEFAULT_STUDIO_PREFERENCES;
}

export function subscribePreferences(
  listener: PreferencesListener,
): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isPreferencesSandboxActive(): boolean {
  return sandboxRefCount > 0;
}

export function acquirePreferencesSandbox(): () => void {
  ensureStorageListener();
  if (sandboxRefCount === 0) {
    sandboxSnapshot = reconcilePersistedFromStorage();
  }
  sandboxRefCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    sandboxRefCount = Math.max(0, sandboxRefCount - 1);
    if (sandboxRefCount === 0) {
      const previous = sandboxSnapshot;
      sandboxSnapshot = null;
      const restored = reconcilePersistedFromStorage();
      if (previous === null || !preferencesEqual(previous, restored)) {
        notifyListeners();
      }
    }
  };
}

export function toggleStageSoundCategory(category: SoundCategory): boolean {
  const current = getPreferences();
  const effectivelyAudible =
    current.sound.enabled &&
    current.sound.volume > 0 &&
    current.sound.categories[category];
  if (effectivelyAudible) {
    updatePreferences({
      sound: {
        categories: {
          [category]: false,
        },
      },
    });
    return false;
  }
  updatePreferences({
    sound: {
      enabled: true,
      volume:
        current.sound.volume <= 0
          ? DEFAULT_STUDIO_PREFERENCES.sound.volume
          : current.sound.volume,
      categories: {
        [category]: true,
      },
    },
  });
  return true;
}

export function usePreference<T>(
  selector: (preferences: StudioPreferences) => T,
  isEqual: (previous: T, next: T) => boolean = Object.is,
): T {
  const selectionRef = useRef<
    | { readonly hasValue: false }
    | { readonly hasValue: true; readonly value: T }
  >({ hasValue: false });

  const getSnapshot = (): T => {
    const next = selector(getPreferences());
    const previous = selectionRef.current;
    if (previous.hasValue && isEqual(previous.value, next)) {
      return previous.value;
    }
    selectionRef.current = { hasValue: true, value: next };
    return next;
  };

  const getServerSnapshot = (): T => selector(DEFAULT_STUDIO_PREFERENCES);

  return useSyncExternalStore(
    subscribePreferences,
    getSnapshot,
    getServerSnapshot,
  );
}
