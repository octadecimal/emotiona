import { act, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDisplayFormatters } from "./format";
import {
  acquirePreferencesSandbox,
  getPreferences,
  isPreferencesSandboxActive,
  parseStudioPreferences,
  resetPreferences,
  subscribePreferences,
  toggleStageSoundCategory,
  updatePreferences,
  usePreference,
} from "./store";
import {
  DEFAULT_STUDIO_PREFERENCES,
  MAX_BASE_STAKE,
  MIN_BASE_STAKE,
  STUDIO_PREFERENCES_STORAGE_KEY,
  STUDIO_PREFERENCES_VERSION,
} from "./types";

describe("preferences store", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  describe("parseStudioPreferences", () => {
    it("returns defaults for null, primitives, arrays, and wrong schema versions", () => {
      expect(parseStudioPreferences(null)).toEqual(DEFAULT_STUDIO_PREFERENCES);
      expect(parseStudioPreferences(undefined)).toEqual(
        DEFAULT_STUDIO_PREFERENCES,
      );
      expect(parseStudioPreferences("invalid")).toEqual(
        DEFAULT_STUDIO_PREFERENCES,
      );
      expect(parseStudioPreferences(42)).toEqual(DEFAULT_STUDIO_PREFERENCES);
      expect(parseStudioPreferences([])).toEqual(DEFAULT_STUDIO_PREFERENCES);
      expect(
        parseStudioPreferences({
          version: 99,
          motion: "reduced",
        }),
      ).toEqual(DEFAULT_STUDIO_PREFERENCES);
      expect(
        parseStudioPreferences({
          motion: "reduced",
        }),
      ).toEqual(DEFAULT_STUDIO_PREFERENCES);
    });

    it("clamps out-of-range volume and baseStake and falls back on invalid fields", () => {
      const high = parseStudioPreferences({
        version: STUDIO_PREFERENCES_VERSION,
        sound: {
          enabled: false,
          volume: 1.75,
          categories: {
            playtest: false,
            generation: "yes",
            optimization: true,
          },
        },
        motion: "reduced",
        layoutWidth: "centered",
        display: {
          unitMode: "currency",
          currency: "EUR",
          baseStake: 50_000,
          precision: "high",
        },
      });
      expect(high).toEqual({
        version: 1,
        sound: {
          enabled: false,
          volume: 1,
          categories: {
            playtest: false,
            generation: true,
            optimization: true,
          },
        },
        motion: "reduced",
        layoutWidth: "centered",
        display: {
          unitMode: "currency",
          currency: "EUR",
          baseStake: 10_000,
          precision: "high",
        },
      });

      const low = parseStudioPreferences({
        version: STUDIO_PREFERENCES_VERSION,
        sound: {
          enabled: "nope",
          volume: -0.5,
          categories: null,
        },
        motion: "turbo",
        layoutWidth: "narrow",
        display: {
          unitMode: "gold",
          currency: "BTC",
          baseStake: 0,
          precision: "ultra",
        },
      });
      expect(low).toEqual({
        version: 1,
        sound: {
          enabled: true,
          volume: 0,
          categories: {
            playtest: true,
            generation: true,
            optimization: false,
          },
        },
        motion: "system",
        layoutWidth: "wide",
        display: {
          unitMode: "multiplier",
          currency: "USD",
          baseStake: 1,
          precision: "standard",
        },
      });

      const nonFinite = parseStudioPreferences({
        version: STUDIO_PREFERENCES_VERSION,
        sound: { volume: Number.NaN },
        display: { baseStake: Number.POSITIVE_INFINITY },
      });
      expect(nonFinite.sound.volume).toBe(
        DEFAULT_STUDIO_PREFERENCES.sound.volume,
      );
      expect(nonFinite.display.baseStake).toBe(
        DEFAULT_STUDIO_PREFERENCES.display.baseStake,
      );

      const negativeStake = parseStudioPreferences({
        version: STUDIO_PREFERENCES_VERSION,
        display: { baseStake: -25 },
      });
      expect(negativeStake.display.baseStake).toBe(1);

      const subMicroStake = parseStudioPreferences({
        version: STUDIO_PREFERENCES_VERSION,
        display: { baseStake: 1e-7 },
      });
      expect(subMicroStake.display.baseStake).toBe(MIN_BASE_STAKE);

      const hugeStake = parseStudioPreferences({
        version: STUDIO_PREFERENCES_VERSION,
        display: { baseStake: 1e305 },
      });
      expect(hugeStake.display.baseStake).toBe(MAX_BASE_STAKE);
    });
  });

  describe("storage persistence and test-safe reconciliation", () => {
    it("falls back to defaults on malformed JSON without writing back on read", () => {
      window.localStorage.setItem(STUDIO_PREFERENCES_STORAGE_KEY, "{broken");
      const setItemSpy = vi.spyOn(Storage.prototype, "setItem");

      expect(getPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);
      expect(setItemSpy).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY)).toBe(
        "{broken",
      );
    });

    it("returns referentially stable snapshots when storage is unchanged and reconciles after localStorage.clear() or removeItem()", () => {
      updatePreferences({ motion: "reduced", layoutWidth: "centered" });
      const first = getPreferences();
      const second = getPreferences();
      expect(first).toBe(second);
      expect(first.motion).toBe("reduced");
      expect(first.layoutWidth).toBe("centered");

      window.localStorage.clear();
      const afterClear = getPreferences();
      expect(afterClear).toEqual(DEFAULT_STUDIO_PREFERENCES);
      expect(afterClear).not.toBe(first);

      updatePreferences({ display: { currency: "JPY", baseStake: 100 } });
      expect(getPreferences().display.currency).toBe("JPY");

      window.localStorage.removeItem(STUDIO_PREFERENCES_STORAGE_KEY);
      expect(getPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);
    });

    it("supports functional updaters, partial patches, and resetPreferences", () => {
      updatePreferences((current) => ({
        sound: {
          volume: current.sound.volume - 0.2,
          categories: { optimization: true },
        },
      }));
      expect(getPreferences().sound.volume).toBeCloseTo(0.5);
      expect(getPreferences().sound.categories).toEqual({
        playtest: true,
        generation: true,
        optimization: true,
      });

      const persisted = JSON.parse(
        window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY) ?? "null",
      ) as unknown;
      expect(persisted).toEqual(getPreferences());

      resetPreferences();
      expect(getPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);
      expect(
        window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY),
      ).toBeNull();
    });
  });

  describe("cross-tab storage synchronization", () => {
    it("updates state and notifies subscribers on storage events for the preferences key and clear events", () => {
      const listener = vi.fn();
      const unsubscribe = subscribePreferences(listener);

      const incoming = {
        ...DEFAULT_STUDIO_PREFERENCES,
        motion: "full" as const,
        layoutWidth: "centered" as const,
      };
      const raw = JSON.stringify(incoming);
      window.localStorage.setItem(STUDIO_PREFERENCES_STORAGE_KEY, raw);
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: STUDIO_PREFERENCES_STORAGE_KEY,
          newValue: raw,
        }),
      );

      expect(getPreferences()).toEqual(incoming);
      expect(listener).toHaveBeenCalledTimes(1);

      // Unrelated keys do not notify.
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "other:key",
          newValue: "123",
        }),
      );
      expect(listener).toHaveBeenCalledTimes(1);

      // StorageEvent with key === null represents storage.clear().
      window.localStorage.clear();
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
      expect(getPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);
      expect(listener).toHaveBeenCalledTimes(2);

      // Events from sessionStorage are ignored.
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: STUDIO_PREFERENCES_STORAGE_KEY,
          newValue: raw,
          storageArea: window.sessionStorage,
        }),
      );
      expect(getPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);
      expect(listener).toHaveBeenCalledTimes(2);

      // A StorageEvent followed by localStorage.clear() always reconciles back to defaults.
      window.localStorage.setItem(STUDIO_PREFERENCES_STORAGE_KEY, raw);
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: STUDIO_PREFERENCES_STORAGE_KEY,
          newValue: raw,
          storageArea: window.localStorage,
        }),
      );
      expect(getPreferences()).toEqual(incoming);
      window.localStorage.clear();
      expect(getPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);

      // Synthetic StorageEvent without a matching localStorage write never leaves stale cached state.
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: STUDIO_PREFERENCES_STORAGE_KEY,
          newValue: raw,
        }),
      );
      window.localStorage.clear();
      expect(getPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);

      unsubscribe();
    });
  });

  describe("ref-counted Live Tour sandbox isolation", () => {
    it("blocks all localStorage writes and cross-tab overwrites across overlapping leases, restores persisted state on final release, and is double-release safe", () => {
      updatePreferences({
        motion: "full",
        sound: { enabled: true, volume: 0.4 },
      });
      const beforeRaw = window.localStorage.getItem(
        STUDIO_PREFERENCES_STORAGE_KEY,
      );
      expect(beforeRaw).not.toBeNull();

      const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
      const removeItemSpy = vi.spyOn(Storage.prototype, "removeItem");
      const listener = vi.fn();
      const unsubscribe = subscribePreferences(listener);

      expect(isPreferencesSandboxActive()).toBe(false);

      const releaseFirst = acquirePreferencesSandbox();
      expect(isPreferencesSandboxActive()).toBe(true);
      const releaseSecond = acquirePreferencesSandbox();
      expect(isPreferencesSandboxActive()).toBe(true);

      updatePreferences({
        motion: "reduced",
        layoutWidth: "centered",
        sound: { enabled: false },
      });
      expect(getPreferences().motion).toBe("reduced");
      expect(getPreferences().sound.enabled).toBe(false);
      expect(setItemSpy).not.toHaveBeenCalled();
      expect(removeItemSpy).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY)).toBe(
        beforeRaw,
      );

      // Resetting inside sandbox never touches localStorage.
      resetPreferences();
      expect(getPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);
      expect(removeItemSpy).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY)).toBe(
        beforeRaw,
      );

      // Cross-tab storage events are ignored while sandbox is active.
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: STUDIO_PREFERENCES_STORAGE_KEY,
          newValue: JSON.stringify({
            ...DEFAULT_STUDIO_PREFERENCES,
            layoutWidth: "centered",
          }),
        }),
      );
      expect(getPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);

      // Releasing the first lease keeps sandbox active because the second is still held.
      releaseFirst();
      expect(isPreferencesSandboxActive()).toBe(true);
      expect(getPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);

      // Double-releasing the first handle is idempotent and must NOT drop the second lease.
      releaseFirst();
      expect(isPreferencesSandboxActive()).toBe(true);
      expect(getPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);

      // Releasing the final lease restores persisted preferences and notifies listeners.
      const callsBeforeRestore = listener.mock.calls.length;
      releaseSecond();
      expect(isPreferencesSandboxActive()).toBe(false);
      expect(getPreferences().motion).toBe("full");
      expect(getPreferences().sound.volume).toBe(0.4);
      expect(listener.mock.calls.length).toBe(callsBeforeRestore + 1);

      // Double-releasing the final handle is safe.
      releaseSecond();
      expect(isPreferencesSandboxActive()).toBe(false);

      unsubscribe();
    });
  });

  describe("toggleStageSoundCategory", () => {
    it("turns off only the target category when effectively audible, and unmutes master + bumps 0 volume when off", () => {
      // Initially enabled=true, volume=0.7, playtest=true, optimization=false.
      expect(toggleStageSoundCategory("playtest")).toBe(false);
      expect(getPreferences().sound).toEqual({
        enabled: true,
        volume: 0.7,
        categories: {
          playtest: false,
          generation: true,
          optimization: false,
        },
      });

      // Mute master and zero volume, then click optimization bell ON.
      updatePreferences({ sound: { enabled: false, volume: 0 } });
      expect(toggleStageSoundCategory("optimization")).toBe(true);
      expect(getPreferences().sound).toEqual({
        enabled: true,
        volume: 0.7,
        categories: {
          playtest: false,
          generation: true,
          optimization: true,
        },
      });

      // Keep non-zero custom volume intact when unmuting via bell.
      updatePreferences({ sound: { enabled: false, volume: 0.35 } });
      expect(toggleStageSoundCategory("generation")).toBe(true);
      expect(getPreferences().sound.enabled).toBe(true);
      expect(getPreferences().sound.volume).toBe(0.35);
      expect(getPreferences().sound.categories.generation).toBe(true);

      // When master is enabled and category is true, volume=0 is treated as silent; one toggle restores 0.7 volume.
      updatePreferences({
        sound: { enabled: true, volume: 0, categories: { playtest: true } },
      });
      expect(toggleStageSoundCategory("playtest")).toBe(true);
      expect(getPreferences().sound.enabled).toBe(true);
      expect(getPreferences().sound.volume).toBe(
        DEFAULT_STUDIO_PREFERENCES.sound.volume,
      );
      expect(getPreferences().sound.categories.playtest).toBe(true);
    });
  });

  describe("usePreference", () => {
    it("avoids re-rendering subscribed components when unrelated preference slices change", () => {
      let layoutRenders = 0;
      let soundRenders = 0;

      function LayoutSubscriber() {
        layoutRenders += 1;
        const width = usePreference((p) => p.layoutWidth);
        return createElement("span", { "data-testid": "layout" }, width);
      }

      function SoundSummarySubscriber() {
        soundRenders += 1;
        const summary = usePreference(
          (p) => ({ enabled: p.sound.enabled, volume: p.sound.volume }),
          (a, b) => a.enabled === b.enabled && a.volume === b.volume,
        );
        return createElement(
          "span",
          { "data-testid": "sound" },
          `${summary.enabled}:${summary.volume}`,
        );
      }

      const view = render(
        createElement(
          "div",
          null,
          createElement(LayoutSubscriber),
          createElement(SoundSummarySubscriber),
        ),
      );
      expect(layoutRenders).toBe(1);
      expect(soundRenders).toBe(1);
      expect(view.getByTestId("layout").textContent).toBe("wide");
      expect(view.getByTestId("sound").textContent).toBe("true:0.7");

      act(() => {
        updatePreferences({ motion: "reduced" });
      });
      expect(layoutRenders).toBe(1);
      expect(soundRenders).toBe(1);

      act(() => {
        updatePreferences({ layoutWidth: "centered" });
      });
      expect(layoutRenders).toBe(2);
      expect(soundRenders).toBe(1);
      expect(view.getByTestId("layout").textContent).toBe("centered");

      act(() => {
        updatePreferences({ sound: { volume: 0.5 } });
      });
      expect(layoutRenders).toBe(2);
      expect(soundRenders).toBe(2);
      expect(view.getByTestId("sound").textContent).toBe("true:0.5");
    });

    it("memoizes useDisplayFormatters on display fields without re-rendering on sound or motion changes", () => {
      let renders = 0;
      const seenRefs: unknown[] = [];

      function FormatterProbe() {
        renders += 1;
        const formatters = useDisplayFormatters();
        seenRefs.push(formatters);
        return createElement(
          "span",
          { "data-testid": "payout" },
          formatters.formatPayout(2_500_000n),
        );
      }

      const view = render(createElement(FormatterProbe));
      expect(renders).toBe(1);
      expect(view.getByTestId("payout").textContent).toBe("2.5×");

      act(() => {
        updatePreferences({ sound: { enabled: false }, motion: "reduced" });
      });
      expect(renders).toBe(1);

      act(() => {
        updatePreferences({
          display: { unitMode: "currency", currency: "EUR", baseStake: 2 },
        });
      });
      expect(renders).toBe(2);
      expect(view.getByTestId("payout").textContent).toBe("€5.00");
      expect(seenRefs[0]).not.toBe(seenRefs[1]);
    });
  });
});
