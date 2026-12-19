import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetPreferences, updatePreferences } from "../preferences/store";
import { FeatureShowcaseHero, SHOWCASE_SLIDES } from "./feature-showcase";
import type {
  ShowcasePlaybackSnapshot,
  ShowcaseTourStageId,
} from "./feature-showcase";

const originalMatchMedia = Object.getOwnPropertyDescriptor(
  window,
  "matchMedia",
);
const originalHidden = Object.getOwnPropertyDescriptor(
  Document.prototype,
  "hidden",
);

function setReducedMotion(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockReturnValue({
      matches,
      media: "(prefers-reduced-motion: reduce)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
}

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
}

function dispatchPointer(
  element: Element,
  type: "pointerenter" | "pointerleave",
  pointerType: "mouse" | "touch",
) {
  const reactEvent = type === "pointerenter" ? "pointerOver" : "pointerOut";
  fireEvent[reactEvent](element, { pointerType });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetPreferences();
  localStorage.clear();
  if (originalMatchMedia) {
    Object.defineProperty(window, "matchMedia", originalMatchMedia);
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
  if (originalHidden) {
    Object.defineProperty(Document.prototype, "hidden", originalHidden);
  } else {
    Reflect.deleteProperty(document, "hidden");
  }
});

describe("FeatureShowcaseHero", () => {
  it("renders Slide 01 initially, auto-advances every 6000ms, and contains zero em dashes", () => {
    vi.useFakeTimers();
    setReducedMotion(false);

    const { container } = render(
      <FeatureShowcaseHero surface="welcome">
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );

    const panel = screen.getByRole("tabpanel");
    expect(panel).toHaveTextContent(SHOWCASE_SLIDES[0]!.title);
    expect(panel).toHaveAttribute("aria-live", "off");
    expect(container.querySelector(".showcase-deck-stage")).toHaveAttribute(
      "aria-hidden",
      "true",
    );

    // Ensure carousel landmark is scoped strictly to .showcase-deck-column.
    const carousel = screen.getByRole("region", {
      name: "Emotiona Studio feature highlights",
    });
    expect(carousel).toHaveClass("showcase-deck-column");
    expect(carousel).not.toContainElement(
      screen.getByRole("heading", { level: 1 }),
    );

    // Zero em dashes in all rendered text across all 5 slides.
    expect(container.textContent).not.toContain("\u2014");
    for (const slide of SHOWCASE_SLIDES) {
      expect(slide.title).not.toContain("\u2014");
      expect(slide.description).not.toContain("\u2014");
      expect(slide.cardTag).not.toContain("\u2014");
      expect(slide.cardPill).not.toContain("\u2014");
    }

    act(() => {
      vi.advanceTimersByTime(5999);
    });
    expect(panel).toHaveTextContent(SHOWCASE_SLIDES[0]!.title);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(panel).toHaveTextContent(SHOWCASE_SLIDES[1]!.title);
    expect(panel).toHaveAttribute("aria-live", "off");
  });

  it("does not pause auto-cycle when a sibling heading or input in the left slot is focused", () => {
    vi.useFakeTimers();
    setReducedMotion(false);

    const { container } = render(
      <FeatureShowcaseHero surface="sign-in">
        <h1 tabIndex={-1}>Sign in to Emotiona Studio</h1>
        <input aria-label="Username" />
      </FeatureShowcaseHero>,
    );

    const heading = screen.getByRole("heading", { level: 1 });
    const input = screen.getByLabelText("Username");

    act(() => {
      heading.focus();
    });
    expect(container.querySelector(".showcase-deck-column")).toHaveAttribute(
      "data-paused",
      "false",
    );

    act(() => {
      input.focus();
      vi.advanceTimersByTime(6000);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[1]!.title,
    );
  });

  it("pauses on mouse hover and resumes with exact remaining duration, ignoring touch pointers", () => {
    vi.useFakeTimers();
    setReducedMotion(false);

    const { container } = render(
      <FeatureShowcaseHero surface="welcome">
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );

    const deck = container.querySelector(".showcase-deck-column")!;
    const rail = container.querySelector(".showcase-stage-rail")!;

    // Touch pointerenter must not pause.
    act(() => {
      dispatchPointer(deck, "pointerenter", "touch");
    });
    expect(deck).toHaveAttribute("data-paused", "false");

    // Advance 2500ms then hover with mouse.
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    act(() => {
      dispatchPointer(deck, "pointerenter", "mouse");
    });
    expect(deck).toHaveAttribute("data-paused", "true");
    expect(rail).toHaveAttribute("data-paused", "true");

    // Stay hovered for 10s: must not advance.
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[0]!.title,
    );

    // Leave with mouse: remaining duration is 3500ms.
    act(() => {
      dispatchPointer(deck, "pointerleave", "mouse");
    });
    act(() => {
      vi.advanceTimersByTime(3499);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[0]!.title,
    );

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[1]!.title,
    );
  });

  it("pauses on :focus-visible inside deck/rail and clears immediately on mouse click after keyboard nav", () => {
    vi.useFakeTimers();
    setReducedMotion(false);

    let focusVisibleMode = false;
    const origMatches = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "matches",
    )?.value as ((this: Element, selector: string) => boolean) | undefined;
    vi.spyOn(HTMLElement.prototype, "matches").mockImplementation(function (
      this: HTMLElement,
      selector: string,
    ) {
      if (selector === ":focus-visible") return focusVisibleMode;
      return origMatches ? origMatches.call(this, selector) : false;
    });

    const { container } = render(
      <FeatureShowcaseHero surface="welcome">
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );

    const deck = container.querySelector(".showcase-deck-column")!;
    const tab0 = screen.getByRole("tab", { name: /Reels/i });
    const nextBtn = screen.getByRole("button", { name: "Next feature" });

    // Keyboard focus pauses.
    focusVisibleMode = true;
    act(() => {
      fireEvent.focus(tab0);
    });
    expect(deck).toHaveAttribute("data-paused", "true");

    act(() => {
      vi.advanceTimersByTime(8000);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[0]!.title,
    );

    // Mouse click on another control in showcase (focus-visible is false) clears focus pause immediately.
    focusVisibleMode = false;
    act(() => {
      fireEvent.focus(nextBtn);
      fireEvent.click(nextBtn);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[1]!.title,
    );
    expect(deck).toHaveAttribute("data-paused", "false");

    // Auto-cycle continues from slide 1 to slide 2 after 6000ms.
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[2]!.title,
    );

    // Leaving focus to outside element clears keyboard pause too.
    focusVisibleMode = true;
    act(() => {
      fireEvent.focus(tab0);
    });
    expect(deck).toHaveAttribute("data-paused", "true");

    const heading = screen.getByRole("heading", { level: 1 });
    act(() => {
      fireEvent.blur(tab0, { relatedTarget: heading });
    });
    expect(deck).toHaveAttribute("data-paused", "false");
  });

  it("toggles explicit Pause/Play with aria-pressed and freezes timer and data-paused", () => {
    vi.useFakeTimers();
    setReducedMotion(false);

    const { container } = render(
      <FeatureShowcaseHero surface="welcome">
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );

    const pauseBtn = screen.getByRole("button", {
      name: "Pause feature showcase",
    });
    const deck = container.querySelector(".showcase-deck-column")!;
    const rail = container.querySelector(".showcase-stage-rail")!;

    expect(pauseBtn).toHaveAttribute("aria-pressed", "false");
    expect(pauseBtn).toHaveTextContent("⏸");

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    act(() => {
      fireEvent.click(pauseBtn);
    });
    expect(pauseBtn).toHaveAttribute("aria-pressed", "true");
    expect(pauseBtn).toHaveTextContent("▶");
    expect(deck).toHaveAttribute("data-paused", "true");
    expect(rail).toHaveAttribute("data-paused", "true");

    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[0]!.title,
    );

    act(() => {
      fireEvent.click(pauseBtn);
    });
    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(pauseBtn).toHaveAttribute("aria-pressed", "false");
    expect(deck).toHaveAttribute("data-paused", "false");
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[0]!.title,
    );

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[1]!.title,
    );
  });

  it("pauses when document.hidden is true and resumes preserving remaining ms", () => {
    vi.useFakeTimers();
    setReducedMotion(false);
    setDocumentHidden(false);

    render(
      <FeatureShowcaseHero surface="welcome">
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    act(() => {
      setDocumentHidden(true);
      document.dispatchEvent(new Event("visibilitychange"));
    });

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[0]!.title,
    );

    act(() => {
      setDocumentHidden(false);
      document.dispatchEvent(new Event("visibilitychange"));
    });
    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[0]!.title,
    );

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[1]!.title,
    );
  });

  it("advances on active card click and selects peeking card data-pos=1 directly", () => {
    vi.useFakeTimers();
    setReducedMotion(false);

    const { container } = render(
      <FeatureShowcaseHero surface="welcome">
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );

    const card0 = container.querySelector('.showcase-card[data-index="0"]')!;
    const card2 = container.querySelector('.showcase-card[data-index="2"]')!;

    // Clicking active card (0) advances to slide 1.
    act(() => {
      fireEvent.click(card0);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[1]!.title,
    );
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-live", "polite");
    expect(card2).toHaveAttribute("data-pos", "1");

    // Clicking peeking card data-pos="1" (card 2) selects slide 2 directly.
    act(() => {
      fireEvent.click(card2);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[2]!.title,
    );
    expect(card2).toHaveAttribute("data-pos", "0");
  });

  it("restores initialSnapshot with negative animationDelay and resets delay on next transition", () => {
    vi.useFakeTimers();
    setReducedMotion(false);

    const snapshotRef = createRef<(() => ShowcasePlaybackSnapshot) | null>();

    const { container } = render(
      <FeatureShowcaseHero
        surface="welcome"
        initialSnapshot={{ activeSlide: 2, elapsedMs: 2400, userPaused: false }}
        snapshotRef={snapshotRef}
      >
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );

    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[2]!.title,
    );

    const activeTab = screen.getByRole("tab", { name: /Genetic/i });
    const fill = activeTab.querySelector<HTMLElement>(".showcase-tab-fill")!;
    expect(fill).toHaveClass("running");
    expect(fill.style.animationDelay).toBe("-2400ms");

    // Snapshot reflects restored offset + elapsed time.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(snapshotRef.current?.()).toEqual({
      activeSlide: 2,
      elapsedMs: 3400,
      userPaused: false,
    });

    // Advances to slide 3 after remaining 2600ms (total 3600ms from mount).
    act(() => {
      vi.advanceTimersByTime(2600);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[3]!.title,
    );
    const nextTab = container.querySelector<HTMLElement>(
      '.showcase-stage-tab[aria-selected="true"] .showcase-tab-fill',
    )!;
    expect(nextTab.style.animationDelay).toBe("");
  });

  it("supports roving-tabindex keyboard navigation and links tabs to tabpanel via useId", () => {
    vi.useFakeTimers();
    setReducedMotion(false);

    render(
      <FeatureShowcaseHero surface="welcome">
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );

    const tabs = screen.getAllByRole("tab");
    const panel = screen.getByRole("tabpanel");
    expect(tabs).toHaveLength(5);
    expect(tabs[0]).toHaveAttribute("tabindex", "0");
    expect(tabs[1]).toHaveAttribute("tabindex", "-1");
    expect(tabs[0]).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAttribute("aria-labelledby", tabs[0]!.id);

    act(() => {
      tabs[0]!.focus();
      fireEvent.keyDown(tabs[0]!, { key: "ArrowRight" });
    });
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(tabs[1]).toHaveAttribute("tabindex", "0");
    expect(tabs[0]).toHaveAttribute("tabindex", "-1");
    expect(document.activeElement).toBe(tabs[1]);
    expect(panel).toHaveAttribute("aria-labelledby", tabs[1]!.id);

    act(() => {
      fireEvent.keyDown(tabs[1]!, { key: "End" });
    });
    expect(tabs[4]).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(tabs[4]);

    act(() => {
      fireEvent.keyDown(tabs[4]!, { key: "ArrowRight" });
    });
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");

    act(() => {
      fireEvent.keyDown(tabs[0]!, { key: "ArrowLeft" });
    });
    expect(tabs[4]).toHaveAttribute("aria-selected", "true");

    act(() => {
      fireEvent.keyDown(tabs[4]!, { key: "Home" });
    });
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
  });

  it("wires Start tour here button to each slide tourId and omits it when onTourStage is unset", () => {
    vi.useFakeTimers();
    setReducedMotion(false);

    const onTourStage = vi.fn<(id: ShowcaseTourStageId) => void>();
    const { rerender } = render(
      <FeatureShowcaseHero surface="welcome" onTourStage={onTourStage}>
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );

    const tabs = screen.getAllByRole("tab");
    const expectedIds: ShowcaseTourStageId[] = [
      "game",
      "targets",
      "optimize",
      "generate",
      "export",
    ];

    for (let i = 0; i < expectedIds.length; i += 1) {
      act(() => {
        fireEvent.click(tabs[i]!);
      });
      const tourBtn = screen.getByRole("button", { name: /Start tour here/i });
      expect(tourBtn).toHaveAttribute("data-tour-stage", expectedIds[i]);
      act(() => {
        fireEvent.click(tourBtn);
      });
      expect(onTourStage).toHaveBeenLastCalledWith(expectedIds[i]);
    }

    rerender(
      <FeatureShowcaseHero surface="sign-in">
        <h1>Sign in to Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );
    expect(
      screen.queryByRole("button", { name: /Start tour here/i }),
    ).toBeNull();
  });

  it("holds statically under prefers-reduced-motion: reduce (default Slide 01 or restored handoff slide) with manual switching", () => {
    vi.useFakeTimers();
    setReducedMotion(true);

    const { unmount } = render(
      <FeatureShowcaseHero surface="welcome">
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );

    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[0]!.title,
    );
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[0]!.title,
    );

    // Manual switching still works under reduced motion.
    act(() => {
      fireEvent.click(screen.getByRole("tab", { name: /Export/i }));
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[4]!.title,
    );
    unmount();

    // Restored handoff slide stays held under reduced motion.
    render(
      <FeatureShowcaseHero
        surface="welcome"
        initialSnapshot={{ activeSlide: 3, elapsedMs: 1800, userPaused: false }}
      >
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[3]!.title,
    );
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[3]!.title,
    );
  });

  it("keeps the left slot isolated from carousel ticks and pause toggles", () => {
    vi.useFakeTimers();
    setReducedMotion(false);
    let leftRenders = 0;

    function LeftProbe() {
      leftRenders += 1;
      return <h1>Emotiona Studio</h1>;
    }

    render(
      <FeatureShowcaseHero surface="welcome">
        <LeftProbe />
      </FeatureShowcaseHero>,
    );
    expect(leftRenders).toBe(1);

    act(() => {
      vi.advanceTimersByTime(12_000);
      fireEvent.click(
        screen.getByRole("button", { name: "Pause feature showcase" }),
      );
    });
    expect(leftRenders).toBe(1);
  });

  it("renders animated visual hooks across all five carousel cards while keeping locked genes fixed", () => {
    setReducedMotion(false);

    const { container } = render(
      <FeatureShowcaseHero surface="welcome">
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );

    // Slide 01 (Reels): three winning diamond cells animate.
    expect(
      container.querySelectorAll(".showcase-reels .cell.win"),
    ).toHaveLength(3);

    // Slide 02 (Targets): paired opposing bars animate.
    expect(
      container.querySelectorAll(
        ".showcase-t-fill.nudge-up, .showcase-t-fill.rebalance",
      ),
    ).toHaveLength(2);

    // Slide 03 (Genetic): flowing helix track, mutating unlocked genes (never locked), and sparkline.
    expect(container.querySelector(".showcase-helix-track")).not.toBeNull();
    expect(container.querySelector(".showcase-ga-spark-line")).not.toBeNull();
    expect(container.querySelector(".showcase-ga-spark-dot")).not.toBeNull();
    const mutatingGenes = container.querySelectorAll(".showcase-gene.mutating");
    expect(mutatingGenes.length).toBeGreaterThanOrEqual(8);
    expect(
      container.querySelectorAll(".showcase-gene.locked.mutating"),
    ).toHaveLength(0);
    expect(container.querySelectorAll(".showcase-gene.locked")).toHaveLength(6);

    // Slide 04 (Generate): five filling vessels and multiple scanning seed cells.
    expect(container.querySelectorAll(".showcase-vessel .liquid")).toHaveLength(
      5,
    );
    expect(
      container.querySelectorAll(
        ".showcase-sm-cell.scan, .showcase-sm-cell.rare-scan",
      ).length,
    ).toBeGreaterThanOrEqual(6);

    // Slide 05 (Export): staggered verification rows with reveal checkmarks and static replay strip.
    expect(container.querySelectorAll(".showcase-chk")).toHaveLength(3);
    expect(container.querySelectorAll(".showcase-chk-badge")).toHaveLength(3);
    expect(container.querySelectorAll(".showcase-chk-mark")).toHaveLength(3);
    expect(container.querySelectorAll(".showcase-rp-step")).toHaveLength(4);
    expect(container.querySelectorAll(".showcase-rp-arr")).toHaveLength(3);
  });

  it("honors global motion: reduced and motion: full preference overrides over OS matchMedia", () => {
    vi.useFakeTimers();

    // OS is normal (not reduced), but preference is "reduced" -> stays static on Slide 01.
    setReducedMotion(false);
    updatePreferences({ motion: "reduced" });
    const first = render(
      <FeatureShowcaseHero surface="welcome">
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[0]!.title,
    );
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[0]!.title,
    );
    first.unmount();

    // OS is reduced, but preference is "full" -> auto-advances normally.
    setReducedMotion(true);
    updatePreferences({ motion: "full" });
    render(
      <FeatureShowcaseHero surface="welcome">
        <h1>Emotiona Studio</h1>
      </FeatureShowcaseHero>,
    );
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[0]!.title,
    );
    act(() => {
      vi.advanceTimersByTime(6_100);
    });
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      SHOWCASE_SLIDES[1]!.title,
    );
  });
});
