import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clampShowcaseSnapshot,
  clearShowcaseHandoff,
  isWelcomeHandoffDestination,
  peekShowcaseHandoff,
  saveShowcaseHandoff,
  SHOWCASE_HANDOFF_KEY,
  SHOWCASE_HANDOFF_TTL_MS,
} from "./handoff";

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("showcase handoff helpers", () => {
  it("clamps activeSlide and elapsedMs to valid bounds", () => {
    expect(
      clampShowcaseSnapshot({
        activeSlide: -3,
        elapsedMs: -50,
        userPaused: false,
      }),
    ).toEqual({ activeSlide: 0, elapsedMs: 0, userPaused: false });

    expect(
      clampShowcaseSnapshot({
        activeSlide: 99,
        elapsedMs: 9999,
        userPaused: true,
      }),
    ).toEqual({ activeSlide: 4, elapsedMs: 5999, userPaused: true });

    expect(
      clampShowcaseSnapshot(
        { activeSlide: 2.9, elapsedMs: 3500.4, userPaused: false },
        4000,
      ),
    ).toEqual({ activeSlide: 2, elapsedMs: 3500, userPaused: false });

    expect(
      clampShowcaseSnapshot({
        activeSlide: Number.NaN,
        elapsedMs: Number.POSITIVE_INFINITY,
        userPaused: false,
      }),
    ).toEqual({ activeSlide: 0, elapsedMs: 0, userPaused: false });
  });

  it("saves, peeks non-destructively, and clears without adding wall-clock drift", () => {
    const saved = saveShowcaseHandoff(
      { activeSlide: 2, elapsedMs: 2450, userPaused: false },
      { now: 100_000 },
    );
    expect(saved).toBe(true);

    // Peek 4 seconds later: elapsedMs must stay exact (2450), not 6450.
    const first = peekShowcaseHandoff({ now: 104_000 });
    expect(first).toEqual({
      activeSlide: 2,
      elapsedMs: 2450,
      userPaused: false,
    });

    // Peeking is non-destructive so StrictMode double-renders read the same value.
    const second = peekShowcaseHandoff({ now: 104_500 });
    expect(second).toEqual({
      activeSlide: 2,
      elapsedMs: 2450,
      userPaused: false,
    });

    clearShowcaseHandoff();
    expect(sessionStorage.getItem(SHOWCASE_HANDOFF_KEY)).toBeNull();
    expect(peekShowcaseHandoff({ now: 104_600 })).toBeNull();
  });

  it("enforces the 15-second TTL and rejects malformed or future payloads", () => {
    saveShowcaseHandoff(
      { activeSlide: 3, elapsedMs: 1200, userPaused: true },
      { now: 50_000 },
    );

    expect(
      peekShowcaseHandoff({ now: 50_000 + SHOWCASE_HANDOFF_TTL_MS }),
    ).toEqual({ activeSlide: 3, elapsedMs: 1200, userPaused: true });

    expect(
      peekShowcaseHandoff({ now: 50_000 + SHOWCASE_HANDOFF_TTL_MS + 1 }),
    ).toBeNull();

    expect(peekShowcaseHandoff({ now: 49_999 })).toBeNull();

    sessionStorage.setItem(SHOWCASE_HANDOFF_KEY, "not-json");
    expect(peekShowcaseHandoff({ now: 50_000 })).toBeNull();

    sessionStorage.setItem(
      SHOWCASE_HANDOFF_KEY,
      JSON.stringify({
        activeSlide: "1",
        elapsedMs: 0,
        savedAt: 50_000,
        userPaused: false,
      }),
    );
    expect(peekShowcaseHandoff({ now: 50_000 })).toBeNull();
  });

  it("handles null snapshots and blocked sessionStorage gracefully", () => {
    expect(saveShowcaseHandoff(null)).toBe(false);
    expect(saveShowcaseHandoff(undefined)).toBe(false);

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });

    expect(
      saveShowcaseHandoff({
        activeSlide: 1,
        elapsedMs: 500,
        userPaused: false,
      }),
    ).toBe(false);
    expect(peekShowcaseHandoff()).toBeNull();
    expect(() => clearShowcaseHandoff()).not.toThrow();
  });

  it("identifies Welcome handoff destinations while rejecting deep links and external URLs", () => {
    expect(isWelcomeHandoffDestination("/")).toBe(true);
    expect(isWelcomeHandoffDestination("/#top")).toBe(true);
    expect(isWelcomeHandoffDestination("/?from=login")).toBe(true);

    expect(isWelcomeHandoffDestination("/?studio-preview=game")).toBe(false);
    expect(isWelcomeHandoffDestination("/?studio-draft=abc123")).toBe(false);
    expect(
      isWelcomeHandoffDestination(
        "/?studio-draft=abc123&studio-preview=targets",
      ),
    ).toBe(false);
    expect(isWelcomeHandoffDestination("/account")).toBe(false);
    expect(isWelcomeHandoffDestination("/sign-in")).toBe(false);
    expect(isWelcomeHandoffDestination("https://emotiona.app/")).toBe(false);
    expect(isWelcomeHandoffDestination("//evil.example/")).toBe(false);
    expect(isWelcomeHandoffDestination("")).toBe(false);
  });
});
