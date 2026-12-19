import { act, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ensureMotionAttributeSync,
  isReducedMotion,
  resetMotionSyncForTests,
  syncMotionAttribute,
  useReducedMotion,
  useSyncMotionAttribute,
} from "./motion";
import { updatePreferences } from "./store";

interface FakeMatchMediaController {
  setMatches: (next: boolean) => void;
}

function stubMatchMedia(
  initialMatches: boolean,
  options?: { readonly legacyOnly?: boolean },
): FakeMatchMediaController {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mql = {
    get matches() {
      return matches;
    },
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    ...(options?.legacyOnly
      ? {
          addListener: vi.fn((cb: (event: MediaQueryListEvent) => void) => {
            listeners.add(cb);
          }),
          removeListener: vi.fn((cb: (event: MediaQueryListEvent) => void) => {
            listeners.delete(cb);
          }),
        }
      : {
          addEventListener: vi.fn(
            (_type: string, cb: (event: MediaQueryListEvent) => void) => {
              listeners.add(cb);
            },
          ),
          removeEventListener: vi.fn(
            (_type: string, cb: (event: MediaQueryListEvent) => void) => {
              listeners.delete(cb);
            },
          ),
        }),
    dispatchEvent: vi.fn(() => true),
  };

  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => mql),
  );

  return {
    setMatches(next: boolean) {
      matches = next;
      const event = {
        matches: next,
        media: mql.media,
      } as MediaQueryListEvent;
      for (const listener of listeners) {
        listener(event);
      }
    },
  };
}

describe("reduced motion preferences", () => {
  afterEach(() => {
    resetMotionSyncForTests();
    window.localStorage.clear();
    delete document.documentElement.dataset.motionPreference;
    delete document.documentElement.dataset.reducedMotion;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("resolves System, Reduced, and Full motion preferences against matchMedia", () => {
    const media = stubMatchMedia(false);
    expect(isReducedMotion()).toBe(false);

    media.setMatches(true);
    expect(isReducedMotion()).toBe(true);

    updatePreferences({ motion: "full" });
    expect(isReducedMotion()).toBe(false);

    media.setMatches(false);
    updatePreferences({ motion: "reduced" });
    expect(isReducedMotion()).toBe(true);

    updatePreferences({ motion: "system" });
    expect(isReducedMotion()).toBe(false);
  });

  it("syncs root dataset attributes across preference updates and OS media changes", () => {
    const media = stubMatchMedia(false);
    ensureMotionAttributeSync();

    expect(document.documentElement.dataset.motionPreference).toBe("system");
    expect(document.documentElement.dataset.reducedMotion).toBe("false");

    media.setMatches(true);
    expect(document.documentElement.dataset.motionPreference).toBe("system");
    expect(document.documentElement.dataset.reducedMotion).toBe("true");

    updatePreferences({ motion: "full" });
    expect(document.documentElement.dataset.motionPreference).toBe("full");
    expect(document.documentElement.dataset.reducedMotion).toBe("false");

    updatePreferences({ motion: "reduced" });
    expect(document.documentElement.dataset.motionPreference).toBe("reduced");
    expect(document.documentElement.dataset.reducedMotion).toBe("true");

    // Manual sync returns resolved value.
    expect(syncMotionAttribute()).toBe(true);
  });

  it("reacts inside useReducedMotion and useSyncMotionAttribute including legacy addListener fallback", () => {
    const media = stubMatchMedia(false, { legacyOnly: true });

    function Probe() {
      const reduced = useReducedMotion();
      useSyncMotionAttribute();
      return createElement("span", { "data-testid": "probe" }, String(reduced));
    }

    const view = render(createElement(Probe));
    expect(view.getByTestId("probe").textContent).toBe("false");
    expect(document.documentElement.dataset.reducedMotion).toBe("false");

    act(() => {
      media.setMatches(true);
    });
    expect(view.getByTestId("probe").textContent).toBe("true");
    expect(document.documentElement.dataset.reducedMotion).toBe("true");

    act(() => {
      updatePreferences({ motion: "full" });
    });
    expect(view.getByTestId("probe").textContent).toBe("false");
    expect(document.documentElement.dataset.motionPreference).toBe("full");
    expect(document.documentElement.dataset.reducedMotion).toBe("false");

    act(() => {
      updatePreferences({ motion: "reduced" });
    });
    expect(view.getByTestId("probe").textContent).toBe("true");
    expect(document.documentElement.dataset.motionPreference).toBe("reduced");
    expect(document.documentElement.dataset.reducedMotion).toBe("true");
  });
});
