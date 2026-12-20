import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import { StudioHost } from "./host";
import { ConfirmDialog } from "../stage-kit/confirm-dialog";
import { StageInspector, useStageInspector } from "../stage-kit/inspector-slot";
import { decodeLinesDraft } from "../model/lines-draft";
import { LinesInspector } from "./lines-inspector";
import { orchardLines } from "../model/lines-starter";
import { studioRegistry } from "./production";
import type {
  EditorProps,
  StudioRegistry,
  StudioSource,
} from "../model/registry";
import { StudioShell, useReportDraftConflict } from "./shell";
import {
  phoneMediaQuery,
  wideToggleMediaQuery,
} from "../stage-kit/sticky-chrome";
import {
  STUDIO_PREFERENCES_STORAGE_KEY,
  resetPreferences,
} from "../preferences";

const source: StudioSource = {
  id: "status-test",
  name: "Status test",
  label: "Start status test",
  kind: "custom",
  input: () => 1,
};

const registry: StudioRegistry<number> = {
  capabilities: new Set(),
  decode: Number,
  modes: () => [],
  sources: [source],
  editors: {},
  panels: {},
};

const originalMatchMedia = Object.getOwnPropertyDescriptor(
  window,
  "matchMedia",
);
const originalVisualViewport = window.visualViewport;
const originalOffsetHeight = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "offsetHeight",
);
const originalScrollHeight = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "scrollHeight",
);
const originalInnerHeight = Object.getOwnPropertyDescriptor(
  window,
  "innerHeight",
);
const originalInnerWidth = Object.getOwnPropertyDescriptor(
  window,
  "innerWidth",
);

afterEach(() => {
  if (originalMatchMedia) {
    Object.defineProperty(window, "matchMedia", originalMatchMedia);
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
  Object.defineProperty(window, "visualViewport", {
    value: originalVisualViewport,
    configurable: true,
    writable: true,
  });
  if (originalOffsetHeight) {
    Object.defineProperty(
      HTMLElement.prototype,
      "offsetHeight",
      originalOffsetHeight,
    );
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
  }
  if (originalScrollHeight) {
    Object.defineProperty(
      HTMLElement.prototype,
      "scrollHeight",
      originalScrollHeight,
    );
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
  }
  if (originalInnerHeight) {
    Object.defineProperty(window, "innerHeight", originalInnerHeight);
  }
  if (originalInnerWidth) {
    Object.defineProperty(window, "innerWidth", originalInnerWidth);
  }
  Object.defineProperty(window, "scrollY", {
    value: 0,
    configurable: true,
    writable: true,
  });
  window.localStorage.removeItem(STUDIO_PREFERENCES_STORAGE_KEY);
  resetPreferences();
  vi.restoreAllMocks();
});

function createMediaController(initialPhone: boolean) {
  let matches = initialPhone;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      media: query,
      get matches() {
        return query === phoneMediaQuery ? matches : false;
      },
      onchange: null,
      addEventListener: (
        type: string,
        listener: (event: MediaQueryListEvent) => void,
      ) => {
        if (type === "change") listeners.add(listener);
      },
      removeEventListener: (
        type: string,
        listener: (event: MediaQueryListEvent) => void,
      ) => {
        if (type === "change") listeners.delete(listener);
      },
      addListener: (listener: (event: MediaQueryListEvent) => void) => {
        listeners.add(listener);
      },
      removeListener: (listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener);
      },
      dispatchEvent: () => true,
    }),
  });
  return {
    setPhone(next: boolean) {
      matches = next;
      const event = {
        matches: next,
        media: phoneMediaQuery,
      } as MediaQueryListEvent;
      act(() => {
        for (const listener of listeners) listener(event);
      });
    },
  };
}

function mockChromeHeights(heights: { expanded: number; condensed: number }) {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      if (this.classList.contains("studio-preview-chrome")) {
        return this.dataset["condensed"] === "true"
          ? heights.condensed
          : heights.expanded;
      }
      return 0;
    },
  });
}

function setDocumentMetrics({
  innerWidth,
  innerHeight,
  scrollHeight,
}: {
  innerWidth?: number;
  innerHeight?: number;
  scrollHeight?: number;
}) {
  if (innerWidth !== undefined) {
    Object.defineProperty(window, "innerWidth", {
      value: innerWidth,
      configurable: true,
      writable: true,
    });
  }
  if (innerHeight !== undefined) {
    Object.defineProperty(window, "innerHeight", {
      value: innerHeight,
      configurable: true,
      writable: true,
    });
  }
  if (scrollHeight !== undefined) {
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this === document.documentElement ? scrollHeight : 0;
      },
    });
  }
}

function scrollTo(y: number) {
  act(() => {
    Object.defineProperty(window, "scrollY", {
      value: y,
      configurable: true,
      writable: true,
    });
    window.dispatchEvent(new Event("scroll"));
  });
}

function shell(visible: boolean): ReactElement {
  return (
    <StudioShell
      available={[]}
      draft={createStudioDraft(1, Number, "base")}
      registry={registry}
      source={source}
      modes={[]}
      stage={undefined}
      visible={visible}
      onStage={() => undefined}
      exitButton={null}
    />
  );
}

it("reports save state, outdated estimates and unapplied input independently", () => {
  const draft = createStudioDraft(1, Number, "base");
  draft.recordEstimate(draft.revision.get());
  render(
    <StudioShell
      available={[]}
      draft={draft}
      registry={registry}
      source={source}
      modes={[]}
      stage={undefined}
      visible
      onStage={() => undefined}
      exitButton={null}
      saved
    />,
  );

  act(() => draft.edit("Change test draft", () => 2));
  expect(screen.getByText("Unsaved changes")).toBeVisible();
  expect(screen.getByText("Estimates stale")).toBeVisible();

  act(() => draft.markSaved(draft.revision.get().value));
  expect(screen.queryByText("Unsaved changes")).toBeNull();
  expect(screen.getByText("All changes saved")).toBeVisible();
  expect(screen.getByText("Estimates stale")).toBeVisible();

  act(() => draft.setPending(true, "game"));
  expect(screen.getByText("Unapplied inspector changes")).toBeVisible();
  expect(screen.getByText("Applied changes saved")).toBeVisible();
  expect(screen.getByText("Estimates stale")).toBeVisible();

  act(() => draft.discardPending());
  expect(screen.queryByText("Unapplied inspector changes")).toBeNull();
  expect(screen.getByText("All changes saved")).toBeVisible();

  act(() => draft.recordEstimate(draft.revision.get()));
  expect(screen.queryByText("Estimates stale")).toBeNull();
  expect(screen.getByText("All changes saved")).toBeVisible();
});

describe("sticky chrome thresholds and measurements", () => {
  it("condenses the sticky chrome with fallback hysteresis when chrome heights are zero", () => {
    scrollTo(0);
    const { container } = render(shell(true));
    const chrome = container.querySelector(".studio-preview-chrome");
    expect(chrome).toHaveAttribute("data-condensed", "false");
    scrollTo(24);
    expect(chrome).toHaveAttribute("data-condensed", "false");
    scrollTo(25);
    expect(chrome).toHaveAttribute("data-condensed", "true");
    scrollTo(10);
    expect(chrome).toHaveAttribute("data-condensed", "true");
    scrollTo(3);
    expect(chrome).toHaveAttribute("data-condensed", "false");
    scrollTo(0);
  });

  it("derives condense and expand thresholds from lost chrome height with no empty band on scroll-up", () => {
    // Desktop loses 60px (104px -> 44px): condenses past 72px, expands at 60px.
    mockChromeHeights({ expanded: 104, condensed: 44 });
    scrollTo(0);
    const { container } = render(shell(true));
    const slot = container.querySelector<HTMLDivElement>(
      ".studio-preview-chrome-slot",
    );
    const chrome = container.querySelector(".studio-preview-chrome");
    expect(slot?.style.height).toBe("104px");
    expect(chrome).toHaveAttribute("data-condensed", "false");

    scrollTo(72);
    expect(chrome).toHaveAttribute("data-condensed", "false");
    scrollTo(73);
    expect(chrome).toHaveAttribute("data-condensed", "true");

    // Scrolling back up stays condensed at 61px (no empty band) and expands at 60px.
    scrollTo(61);
    expect(chrome).toHaveAttribute("data-condensed", "true");
    scrollTo(60);
    expect(chrome).toHaveAttribute("data-condensed", "false");
    expect(slot?.style.height).toBe("104px");
  });

  it("measures expanded height safely when mounted already scrolled and re-measures on resize while condensed", () => {
    const heights = { expanded: 104, condensed: 44 };
    mockChromeHeights(heights);
    Object.defineProperty(window, "scrollY", {
      value: 200,
      configurable: true,
      writable: true,
    });
    const { container } = render(shell(true));
    const slot = container.querySelector<HTMLDivElement>(
      ".studio-preview-chrome-slot",
    );
    const chrome = container.querySelector(".studio-preview-chrome");
    expect(slot?.style.height).toBe("104px");
    expect(chrome).toHaveAttribute("data-condensed", "true");
    expect(
      document.documentElement.style.getPropertyValue(
        "--studio-preview-sticky-height",
      ),
    ).toBe("44px");

    // Simulate rotating / resizing to a narrower breakpoint while still condensed.
    heights.expanded = 60;
    heights.condensed = 44;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(slot?.style.height).toBe("60px");
    expect(chrome).toHaveAttribute("data-condensed", "true");

    // Thresholds updated for 16px loss (expand at 16px instead of old 60px).
    scrollTo(40);
    expect(chrome).toHaveAttribute("data-condensed", "true");
    scrollTo(16);
    expect(chrome).toHaveAttribute("data-condensed", "false");
  });

  it("flushes layout on the restored condensed state before re-enabling transitions", () => {
    const reads: {
      measuring: string | undefined;
      condensed: string | undefined;
    }[] = [];
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains("studio-preview-chrome")) {
          reads.push({
            measuring: this.dataset["measuring"],
            condensed: this.dataset["condensed"],
          });
          return this.dataset["condensed"] === "true" ? 44 : 98;
        }
        return 0;
      },
    });
    scrollTo(0);
    const { container } = render(shell(true));
    const chrome = container.querySelector<HTMLElement>(
      ".studio-preview-chrome",
    );
    expect(chrome?.dataset["measuring"]).toBeUndefined();
    // Probe expanded ("false"), condensed ("true"), then flush restored ("false")
    // while data-measuring="true" is still active.
    expect(reads.slice(0, 3)).toEqual([
      { measuring: "true", condensed: "false" },
      { measuring: "true", condensed: "true" },
      { measuring: "true", condensed: "false" },
    ]);
  });

  it("publishes sticky height and scroll-padding only while visible", () => {
    const media = createMediaController(false);
    scrollTo(0);
    const root = document.documentElement;
    const { rerender, unmount } = render(shell(true));
    expect(
      root.style.getPropertyValue("--studio-preview-sticky-height"),
    ).toMatch(/^\d+(\.\d+)?px$/u);
    expect(root.style.scrollPaddingTop).toContain(
      "--studio-preview-sticky-height",
    );
    expect(root.style.scrollPaddingBottom).toBe("");

    media.setPhone(true);
    expect(root.style.scrollPaddingBottom).toContain("safe-area-inset-bottom");

    rerender(shell(false));
    expect(root.style.getPropertyValue("--studio-preview-sticky-height")).toBe(
      "",
    );
    expect(root.style.scrollPaddingTop).toBe("");
    expect(root.style.scrollPaddingBottom).toBe("");

    rerender(shell(true));
    expect(
      root.style.getPropertyValue("--studio-preview-sticky-height"),
    ).not.toBe("");
    expect(root.style.scrollPaddingBottom).toContain("safe-area-inset-bottom");

    unmount();
    expect(root.style.getPropertyValue("--studio-preview-sticky-height")).toBe(
      "",
    );
    expect(root.style.scrollPaddingTop).toBe("");
    expect(root.style.scrollPaddingBottom).toBe("");
  });
});

describe("phone stage toolbar retraction, keyboard avoidance and disabled stage names", () => {
  it("hides the phone toolbar on scroll down and returns on scroll up, page end, and toolbar focusin", () => {
    createMediaController(true);
    setDocumentMetrics({
      innerWidth: 390,
      innerHeight: 640,
      scrollHeight: 2000,
    });
    render(
      <StudioShell
        available={["game", "targets"]}
        draft={createStudioDraft(1, Number, "base")}
        registry={registry}
        source={source}
        modes={[]}
        stage="targets"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );
    const toolbar = screen.getByRole("navigation", { name: "Studio stages" });
    expect(toolbar).toHaveAttribute("data-hidden", "false");
    expect(
      screen.getByRole("button", { name: /Optimize.*Unavailable/u }),
    ).toBeDisabled();

    // Scroll down past 80px hides toolbar.
    scrollTo(200);
    expect(toolbar).toHaveAttribute("data-hidden", "true");

    // Scroll up returns toolbar.
    scrollTo(150);
    expect(toolbar).toHaveAttribute("data-hidden", "false");

    // Scroll down again, then reach page end -> returns toolbar.
    scrollTo(400);
    expect(toolbar).toHaveAttribute("data-hidden", "true");
    scrollTo(1360);
    expect(toolbar).toHaveAttribute("data-hidden", "false");

    // Hide on scroll down, then focus into toolbar -> returns toolbar.
    scrollTo(300);
    scrollTo(500);
    expect(toolbar).toHaveAttribute("data-hidden", "true");
    const gameButton = screen.getByRole("button", { name: "Game" });
    act(() => {
      gameButton.focus();
      fireEvent.focusIn(gameButton);
    });
    expect(toolbar).toHaveAttribute("data-hidden", "false");
  });

  it("hides the phone toolbar when visualViewport shrinks for the keyboard and reveals it on toolbar focus", () => {
    createMediaController(true);
    setDocumentMetrics({
      innerWidth: 390,
      innerHeight: 800,
      scrollHeight: 2000,
    });
    const vvTarget = new EventTarget();
    let vvHeight = 800;
    const mockVisualViewport = Object.defineProperties(vvTarget, {
      height: {
        get: () => vvHeight,
        configurable: true,
      },
      width: { value: 390, configurable: true },
      offsetLeft: { value: 0, configurable: true },
      offsetTop: { value: 0, configurable: true },
      pageLeft: { value: 0, configurable: true },
      pageTop: { value: 0, configurable: true },
      scale: { value: 1, configurable: true },
      onresize: { value: null, configurable: true, writable: true },
      onscroll: { value: null, configurable: true, writable: true },
    });
    Object.defineProperty(window, "visualViewport", {
      value: mockVisualViewport,
      configurable: true,
      writable: true,
    });

    render(
      <StudioShell
        available={["game", "targets"]}
        draft={createStudioDraft(1, Number, "base")}
        registry={registry}
        source={source}
        modes={[]}
        stage="targets"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );
    const toolbar = screen.getByRole("navigation", { name: "Studio stages" });
    expect(toolbar).toHaveAttribute("data-hidden", "false");

    // Keyboard opens -> visualViewport height drops by 340px.
    act(() => {
      vvHeight = 460;
      vvTarget.dispatchEvent(new Event("resize"));
    });
    expect(toolbar).toHaveAttribute("data-hidden", "true");

    // Tabbing into the toolbar reveals it even while the keyboard is open.
    const targetsButton = screen.getByRole("button", { name: "Targets" });
    act(() => {
      targetsButton.focus();
      fireEvent.focusIn(targetsButton);
    });
    expect(toolbar).toHaveAttribute("data-hidden", "false");

    // Leaving toolbar while keyboard is still open hides it again.
    act(() => {
      fireEvent.focusOut(targetsButton, { relatedTarget: document.body });
    });
    expect(toolbar).toHaveAttribute("data-hidden", "true");

    // Keyboard closes -> visualViewport returns.
    act(() => {
      vvHeight = 800;
      vvTarget.dispatchEvent(new Event("resize"));
    });
    expect(toolbar).toHaveAttribute("data-hidden", "false");
  });

  it("does not misclassify pinch-zoom as an open keyboard, while still hiding on a real scaled height drop", () => {
    createMediaController(true);
    setDocumentMetrics({
      innerWidth: 390,
      innerHeight: 844,
      scrollHeight: 2400,
    });
    const vvTarget = new EventTarget();
    let vvHeight = 844;
    let vvScale = 1;
    const mockVisualViewport = Object.defineProperties(vvTarget, {
      height: { get: () => vvHeight, configurable: true },
      scale: { get: () => vvScale, configurable: true },
      width: { value: 390, configurable: true },
      offsetLeft: { value: 0, configurable: true },
      offsetTop: { value: 0, configurable: true },
      pageLeft: { value: 0, configurable: true },
      pageTop: { value: 0, configurable: true },
      onresize: { value: null, configurable: true, writable: true },
      onscroll: { value: null, configurable: true, writable: true },
    });
    Object.defineProperty(window, "visualViewport", {
      value: mockVisualViewport,
      configurable: true,
      writable: true,
    });

    render(
      <StudioShell
        available={["game", "targets"]}
        draft={createStudioDraft(1, Number, "base")}
        registry={registry}
        source={source}
        modes={[]}
        stage="targets"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );
    const toolbar = screen.getByRole("navigation", { name: "Studio stages" });

    // Pinch-zoom to 1.5x shrinks visualViewport.height without a keyboard.
    act(() => {
      vvScale = 1.5;
      vvHeight = 844 / 1.5;
      vvTarget.dispatchEvent(new Event("resize"));
    });
    expect(toolbar).toHaveAttribute("data-hidden", "false");

    // Scrolling down hides, scrolling up and page end still return the toolbar while zoomed.
    scrollTo(300);
    expect(toolbar).toHaveAttribute("data-hidden", "true");
    scrollTo(240);
    expect(toolbar).toHaveAttribute("data-hidden", "false");
    scrollTo(400);
    expect(toolbar).toHaveAttribute("data-hidden", "true");
    scrollTo(1556);
    expect(toolbar).toHaveAttribute("data-hidden", "false");

    // A genuine keyboard drop while zoomed (vv.height * scale drops >= 120px) still hides it.
    act(() => {
      vvHeight = 500 / 1.5;
      vvTarget.dispatchEvent(new Event("resize"));
    });
    expect(toolbar).toHaveAttribute("data-hidden", "true");
  });

  it("falls back to editable-control focus when visualViewport is unavailable", () => {
    createMediaController(true);
    Object.defineProperty(window, "visualViewport", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    const editorRegistry: StudioRegistry<number> = {
      ...registry,
      capabilities: new Set(["game"]),
      editors: {
        game: {
          requires: ["game"],
          View: () => <input aria-label="Target RTP" defaultValue="96" />,
        },
      },
    };
    render(
      <StudioShell
        available={["game"]}
        draft={createStudioDraft(1, Number, "base")}
        registry={editorRegistry}
        source={source}
        modes={[]}
        stage="game"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );
    const toolbar = screen.getByRole("navigation", { name: "Studio stages" });
    const input = screen.getByRole("textbox", { name: "Target RTP" });
    act(() => {
      input.focus();
      fireEvent.focusIn(input);
    });
    expect(toolbar).toHaveAttribute("data-hidden", "true");
    act(() => {
      fireEvent.focusOut(input, { relatedTarget: document.body });
    });
    expect(toolbar).toHaveAttribute("data-hidden", "false");
  });
});

describe("reactive <= 640px breakpoint transitions", () => {
  const fullRegistry: StudioRegistry<number> = {
    capabilities: new Set(["game", "targets"]),
    decode: Number,
    modes: () => [],
    sources: [source],
    editors: {
      game: { requires: ["game"], View: () => <p>Game body</p> },
      targets: { requires: ["targets"], View: () => <p>Targets body</p> },
    },
    panels: {
      inspector: () => <p>Inspector body</p>,
      math: () => <p>Math body</p>,
    },
  };

  it("closes an inline panel on desktop->phone, opens an active sheet panel inline on phone->desktop, and closes list-only sheets", async () => {
    const user = userEvent.setup();
    const media = createMediaController(false);
    render(
      <StudioShell
        available={["game", "targets"]}
        draft={createStudioDraft(1, Number, "base")}
        registry={fullRegistry}
        source={source}
        modes={[]}
        stage="game"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );

    // Desktop starts with Inspector open inline.
    expect(
      screen.getByRole("complementary", { name: "Inspector" }),
    ).toBeVisible();

    // Crossing desktop -> phone closes inline panel without springing a modal.
    media.setPhone(true);
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    // Open Panels sheet (list-only) and cross phone -> desktop: closes sheet, no inline panel.
    await user.click(screen.getByRole("button", { name: "Panels" }));
    expect(screen.getByRole("dialog", { name: "Panels" })).toBeVisible();
    const main = screen.getByRole("main", { hidden: true });
    expect(main).toHaveAttribute("inert");

    media.setPhone(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(main).not.toHaveAttribute("inert");

    // Cross back to phone, open Math inside sheet, then cross phone -> desktop: opens Math inline.
    media.setPhone(true);
    await user.click(screen.getByRole("button", { name: "Panels" }));
    await user.click(screen.getByRole("button", { name: "Math" }));
    expect(screen.getByRole("dialog", { name: "Math" })).toBeVisible();

    media.setPhone(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(main).not.toHaveAttribute("inert");
    expect(screen.getByRole("complementary", { name: "Math" })).toBeVisible();
  });

  it("preserves focus on the matching visible stage button when crossing the 640px breakpoint", () => {
    const media = createMediaController(false);
    render(
      <StudioShell
        available={["game", "targets"]}
        draft={createStudioDraft(1, Number, "base")}
        registry={fullRegistry}
        source={source}
        modes={[]}
        stage="game"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );

    const desktopTargets = screen.getByRole("button", { name: "Targets" });
    act(() => desktopTargets.focus());
    expect(desktopTargets).toHaveFocus();

    media.setPhone(true);
    const phoneTargets = screen.getByRole("button", { name: "Targets" });
    expect(phoneTargets).not.toBe(desktopTargets);
    expect(phoneTargets).toHaveFocus();

    media.setPhone(false);
    const restoredDesktopTargets = screen.getByRole("button", {
      name: "Targets",
    });
    expect(restoredDesktopTargets).toHaveFocus();
  });

  it("clears inline-panel pending state instead of stranding the user when crossing desktop to phone", async () => {
    const user = userEvent.setup();
    const media = createMediaController(false);
    const draft = createStudioDraft(1, Number, "base");
    draft.edit("Initial change", () => 2);
    const discarded = vi.fn();
    const pendingRegistry: StudioRegistry<number> = {
      ...fullRegistry,
      panels: {
        inspector: ({ draft: panelDraft }) => (
          <button
            type="button"
            onClick={() => panelDraft.setPending(true, "game", discarded)}
          >
            Start panel edit
          </button>
        ),
        math: () => <p>Math body</p>,
      },
    };

    render(
      <StudioShell
        available={["game", "targets"]}
        draft={draft}
        registry={pendingRegistry}
        source={source}
        modes={[]}
        stage="game"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Start panel edit" }));
    expect(draft.pending.get()).toBe(true);
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();

    // Rotate / resize from desktop (e.g., 844x390 landscape) to phone (390x844 portrait).
    media.setPhone(true);
    expect(discarded).toHaveBeenCalledTimes(1);
    expect(draft.pending.get()).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Panels" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Draft and save" }));
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Close draft" }));

    // Rotating back to desktop leaves desktop panel buttons enabled and usable.
    media.setPhone(false);
    expect(screen.getByRole("button", { name: "Inspector" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  });
});

describe("phone modal Panels sheet, pending-edit lock and Issues badge", () => {
  function PendingInspector({ draft }: EditorProps<number>) {
    const pending = draft.pending.get();
    return (
      <div>
        <p>Inspector detail</p>
        <button
          type="button"
          onClick={() => draft.setPending(true, "game", () => undefined)}
        >
          Start edit
        </button>
        <button
          type="button"
          onClick={() => draft.setPending(false)}
          disabled={!pending}
        >
          Apply edit
        </button>
      </div>
    );
  }

  function GameEditor({ inspect }: EditorProps<number>) {
    return (
      <button
        type="button"
        onClick={() => inspect({ kind: "symbol", id: "amber" })}
      >
        Inspect Amber
      </button>
    );
  }

  it("navigates the modal sheet, restores focus, opens directly on inspect, and locks dismissal while edits are pending", async () => {
    const user = userEvent.setup();
    createMediaController(true);
    const draft = createStudioDraft(1, Number, "base");
    const sheetRegistry: StudioRegistry<number> = {
      capabilities: new Set(["game"]),
      decode: Number,
      modes: () => [],
      sources: [source],
      editors: {
        game: { requires: ["game"], View: GameEditor },
      },
      panels: {
        inspector: PendingInspector,
        preview: () => <p>Preview detail</p>,
        jobs: () => <p>Jobs detail</p>,
      },
      panelCapabilities: {
        jobs: ["missing-capability"],
      },
    };

    render(
      <StudioShell
        available={["game"]}
        draft={draft}
        registry={sheetRegistry}
        source={source}
        modes={[]}
        stage="game"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );

    const main = screen.getByRole("main");
    const panelsButton = screen.getByRole("button", { name: "Panels" });
    expect(panelsButton).toHaveAttribute("aria-haspopup", "dialog");

    // Open list, check capability-disabled panel, navigate into Preview and Back.
    await user.click(panelsButton);
    expect(screen.getByRole("dialog", { name: "Panels" })).toBeVisible();
    expect(main).toHaveAttribute("inert");
    expect(screen.getByRole("button", { name: "Jobs" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Preview" }));
    expect(screen.getByRole("dialog", { name: "Preview" })).toBeVisible();
    expect(screen.getByText("Preview detail")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Back to panels" }));
    expect(screen.getByRole("dialog", { name: "Panels" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Preview" })).toHaveFocus();

    // Escape closes the sheet and restores focus to the Panels button.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(main).not.toHaveAttribute("inert");
    expect(panelsButton).toHaveFocus();

    // Triggering inspect() from the stage editor opens directly to Inspector.
    await user.click(screen.getByRole("button", { name: "Inspect Amber" }));
    expect(screen.getByRole("dialog", { name: "Inspector" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Inspector" })).toHaveFocus();

    // Pending edit locks Back, Close, and Escape while keeping Apply reachable.
    await user.click(screen.getByRole("button", { name: "Start edit" }));
    expect(
      screen.getByRole("button", { name: "Back to panels" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Close panels" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Inspector" })).toBeVisible();

    // Applying unlocks dismissal and Close restores focus to Panels.
    await user.click(screen.getByRole("button", { name: "Apply edit" }));
    expect(
      screen.getByRole("button", { name: "Back to panels" }),
    ).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Close panels" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(panelsButton).toHaveFocus();
  });

  it("closes the phone Panels sheet when a panel navigates to another stage", async () => {
    const user = userEvent.setup();
    createMediaController(true);
    const onStage = vi.fn();
    const navRegistry: StudioRegistry<number> = {
      ...registry,
      capabilities: new Set(["game", "targets"]),
      editors: {
        game: { requires: ["game"], View: () => <p>Game body</p> },
        targets: { requires: ["targets"], View: () => <p>Targets body</p> },
      },
      panels: {
        inspector: ({ openStage }) => (
          <button type="button" onClick={() => openStage("targets")}>
            Open Targets
          </button>
        ),
      },
    };
    render(
      <StudioShell
        available={["game", "targets"]}
        draft={createStudioDraft(1, Number, "base")}
        registry={navRegistry}
        source={source}
        modes={[]}
        stage="game"
        visible
        onStage={onStage}
        exitButton={null}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Panels" }));
    await user.click(screen.getByRole("button", { name: "Inspector" }));
    await user.click(screen.getByRole("button", { name: "Open Targets" }));
    expect(onStage).toHaveBeenCalledWith("targets");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("main")).not.toHaveAttribute("inert");
  });

  it("disables the phone Panels trigger while a main-stage edit is pending so the user is never trapped", async () => {
    const user = userEvent.setup();
    createMediaController(true);
    const draft = createStudioDraft(1, Number, "base");
    const stageEditRegistry: StudioRegistry<number> = {
      ...registry,
      capabilities: new Set(["game"]),
      editors: {
        game: {
          requires: ["game"],
          View: ({ draft: stageDraft }) => (
            <div>
              <button
                type="button"
                onClick={() => stageDraft.setPending(true, "game")}
              >
                Start stage edit
              </button>
              <button
                type="button"
                onClick={() => stageDraft.setPending(false)}
              >
                Finish stage edit
              </button>
            </div>
          ),
        },
      },
      panels: {
        inspector: () => <p>Inspector</p>,
      },
    };

    render(
      <StudioShell
        available={["game"]}
        draft={draft}
        registry={stageEditRegistry}
        source={source}
        modes={[]}
        stage="game"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );

    const panelsButton = screen.getByRole("button", { name: "Panels" });
    expect(panelsButton).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Start stage edit" }));
    expect(panelsButton).toBeDisabled();
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Finish stage edit" }));
    expect(panelsButton).toBeEnabled();
    await user.click(panelsButton);
    expect(screen.getByRole("dialog", { name: "Panels" })).toBeVisible();
  });

  it("keeps focus inside an open phone sheet panel when draft pending state changes", async () => {
    const user = userEvent.setup();
    createMediaController(true);
    const draft = createStudioDraft(1, Number, "base");
    function FocusableInspector({ draft: d }: EditorProps<number>) {
      return (
        <div>
          <select aria-label="Optimizer control" defaultValue="Auto">
            <option>Auto</option>
          </select>
          <button
            type="button"
            onClick={() => {
              d.setPending(false);
              document
                .querySelector<HTMLSelectElement>(
                  'select[aria-label="Optimizer control"]',
                )
                ?.focus();
            }}
          >
            Set automatic
          </button>
        </div>
      );
    }
    const focusRegistry: StudioRegistry<number> = {
      ...registry,
      panels: { inspector: FocusableInspector },
    };
    render(
      <StudioShell
        available={[]}
        draft={draft}
        registry={focusRegistry}
        source={source}
        modes={[]}
        stage={undefined}
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Panels" }));
    await user.click(screen.getByRole("button", { name: "Inspector" }));
    act(() => draft.setPending(true, "game"));
    await user.click(screen.getByRole("button", { name: "Set automatic" }));
    expect(screen.getByLabelText("Optimizer control")).toHaveFocus();
  });

  it("shows the Issues badge only when the Issues panel is registered and issueCount > 0", () => {
    createMediaController(true);
    const draft = createStudioDraft(1, Number, "base");

    // Issues panel registered with count > 0 (reactive to draft edits).
    const withIssues: StudioRegistry<number> = {
      ...registry,
      panels: {
        inspector: () => <p>Inspector</p>,
        issues: () => <p>Issues</p>,
      },
      issueCount: (current) => current.revision.get().value,
    };

    const { rerender, container } = render(
      <StudioShell
        available={[]}
        draft={draft}
        registry={withIssues}
        source={source}
        modes={[]}
        stage={undefined}
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Panels, 1 issue" }),
    ).toBeVisible();
    expect(container.querySelector(".studio-preview-badge")).toHaveTextContent(
      "1",
    );

    act(() => draft.edit("Add issues", () => 3));
    expect(
      screen.getByRole("button", { name: "Panels, 3 issues" }),
    ).toBeVisible();
    expect(container.querySelector(".studio-preview-badge")).toHaveTextContent(
      "3",
    );

    // Zero issues omits badge.
    act(() => draft.edit("Resolve issues", () => 0));
    expect(screen.getByRole("button", { name: "Panels" })).toBeVisible();
    expect(container.querySelector(".studio-preview-badge")).toBeNull();

    // Issues panel unregistered omits badge even if issueCount returns > 0.
    act(() => draft.edit("Add issue back", () => 2));
    rerender(
      <StudioShell
        available={[]}
        draft={draft}
        registry={{
          ...withIssues,
          panels: { inspector: () => <p>Inspector</p> },
        }}
        source={source}
        modes={[]}
        stage={undefined}
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );
    expect(screen.getByRole("button", { name: "Panels" })).toBeVisible();
    expect(container.querySelector(".studio-preview-badge")).toBeNull();
  });
});

describe("Help and Return focus restoration across rest, condensed and phone states", () => {
  it("restores focus to Help and Return triggers across rest, condensed and phone states", async () => {
    const user = userEvent.setup();
    const media = createMediaController(false);
    const hostRegistry: StudioRegistry<number> = {
      capabilities: new Set(["game"]),
      decode: Number,
      modes: () => [],
      contextualHelp: true,
      sources: [source],
      editors: {
        game: {
          requires: ["game"],
          View: ({ draft }) => (
            <button
              type="button"
              onClick={() => draft.edit("Dirty draft", (value) => value + 1)}
            >
              Make dirty
            </button>
          ),
        },
      },
      panels: { inspector: () => <p>Inspector</p> },
    };

    render(<StudioHost registry={hostRegistry} viewer="focus-restore-test" />);
    await user.click(screen.getByRole("button", { name: "Start status test" }));
    await user.click(screen.getByRole("button", { name: "Make dirty" }));

    for (const mode of ["rest", "condensed", "phone"] as const) {
      if (mode === "condensed") scrollTo(200);
      if (mode === "phone") media.setPhone(true);

      const help = screen.getByRole("button", { name: "Help" });
      await user.click(help);
      expect(screen.getByRole("dialog", { name: "Live tour" })).toBeVisible();
      await user.keyboard("{Escape}");
      expect(help).toHaveFocus();

      const exit = screen.getByRole("button", {
        name: "Studio home",
      });
      await user.click(exit);
      expect(screen.getByRole("alertdialog")).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(exit).toHaveFocus();
    }
  });
});

describe("StageInspector portal contract, narrow width, and inspector isolation", () => {
  it("persists uncommitted draft.pending input across stage switches and capability rollbacks", async () => {
    const user = userEvent.setup();
    const draft = createStudioDraft(1, Number, "base");

    function OptimizeWithInspector({ draft: d }: EditorProps<number>) {
      const [note, setNote] = useState("initial");
      return (
        <div>
          <p>Optimize main</p>
          <StageInspector title="Optimize inspector">
            <label>
              Pending note
              <input
                aria-label="Pending note"
                value={note}
                onChange={(event) => {
                  setNote(event.target.value);
                  d.setPending(true, "optimize", () => setNote("initial"));
                }}
              />
            </label>
          </StageInspector>
        </div>
      );
    }

    function GameWithFallback() {
      return <p>Game main</p>;
    }

    function makeShell(
      stage: "optimize" | "game" | undefined,
      available: readonly ("optimize" | "game")[],
    ) {
      const customRegistry: StudioRegistry<number> = {
        capabilities: new Set(available),
        decode: Number,
        modes: () => [],
        sources: [source],
        editors: {
          game: { requires: ["game"], View: GameWithFallback },
          optimize: { requires: ["optimize"], View: OptimizeWithInspector },
        },
        panels: {
          inspector: () => <p>Fallback inspector</p>,
          preview: () => <p>Preview body</p>,
        },
      };
      return (
        <StudioShell
          available={available}
          draft={draft}
          registry={customRegistry}
          source={source}
          modes={[]}
          stage={stage}
          visible
          onStage={() => undefined}
          exitButton={null}
        />
      );
    }

    const { rerender } = render(makeShell("optimize", ["game", "optimize"]));
    const aside = screen.getByRole("complementary", {
      name: "Optimize inspector",
    });
    expect(aside).toBeVisible();
    expect(screen.queryByText("Fallback inspector")).not.toBeVisible();

    const input = within(aside).getByRole("textbox", { name: "Pending note" });
    await user.clear(input);
    await user.type(input, "unapplied edit");
    expect(draft.pending.get()).toBe(true);

    // Switch stage to game while pending: Optimize portal stays mounted hidden,
    // Game shows its fallback inspector without being hijacked by hidden Optimize.
    act(() => {
      flushSync(() => {
        rerender(makeShell("game", ["game", "optimize"]));
      });
    });
    expect(
      screen.getByText("Return to Optimize to finish the unapplied edit."),
    ).toBeVisible();
    expect(screen.getByText("Fallback inspector")).toBeVisible();
    expect(input).not.toBeVisible();
    expect(input).toHaveValue("unapplied edit");

    // Capability rollback withdraws Optimize: input survives until discarded.
    act(() => {
      flushSync(() => {
        rerender(makeShell("game", ["game"]));
      });
    });
    expect(
      screen.getByRole("button", { name: "Discard unapplied Optimize input" }),
    ).toBeVisible();
    expect(input).toHaveValue("unapplied edit");

    await user.click(
      screen.getByRole("button", { name: "Discard unapplied Optimize input" }),
    );
    expect(draft.pending.get()).toBe(false);
    expect(input).toHaveValue("initial");
  });

  it("throws when two concurrent StageInspector instances mount for the same stage", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    function DoubleInspectorStage() {
      return (
        <>
          <StageInspector>
            <p>First</p>
          </StageInspector>
          <StageInspector>
            <p>Second</p>
          </StageInspector>
        </>
      );
    }
    const doubleRegistry: StudioRegistry<number> = {
      ...registry,
      capabilities: new Set(["optimize"]),
      editors: {
        optimize: { requires: ["optimize"], View: DoubleInspectorStage },
      },
      panels: { inspector: () => null },
    };
    expect(() =>
      render(
        <StudioShell
          available={["optimize"]}
          draft={createStudioDraft(1, Number, "base")}
          registry={doubleRegistry}
          source={source}
          modes={[]}
          stage="optimize"
          visible
          onStage={() => undefined}
          exitButton={null}
        />,
      ),
    ).toThrow(/Duplicate <StageInspector> mounted for stage "optimize"/u);
    consoleError.mockRestore();
  });

  it("prevents Game-inspector bleed on non-Game stages", () => {
    const initial = decodeLinesDraft(orchardLines);
    const draft = createStudioDraft(initial, decodeLinesDraft, "base");
    draft.select({ kind: "symbol", id: "diamond" });
    for (const stage of [
      "optimize",
      "generate",
      "analyze",
      "export",
    ] as const) {
      const { container, unmount } = render(
        <LinesInspector
          draft={draft}
          stage={stage}
          available={["game", "targets", stage]}
          inspect={draft.select}
          openStage={() => undefined}
        />,
      );
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it("applies narrow inspector width only when Inspector is active and switches panels without doubling", async () => {
    const user = userEvent.setup();
    function AnalyzeStage() {
      return (
        <div>
          <p>Analyze main</p>
          <StageInspector title="Analyze inspector" width="narrow">
            <p>Narrow inspector body</p>
          </StageInspector>
        </div>
      );
    }
    const narrowRegistry: StudioRegistry<number> = {
      ...registry,
      capabilities: new Set(["analyze"]),
      editors: {
        analyze: { requires: ["analyze"], View: AnalyzeStage },
      },
      panels: {
        inspector: () => <p>Fallback</p>,
        preview: () => <p>Preview panel content</p>,
      },
    };
    const { container } = render(
      <StudioShell
        available={["analyze"]}
        draft={createStudioDraft(1, Number, "base")}
        registry={narrowRegistry}
        source={source}
        modes={[]}
        stage="analyze"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );
    const work = container.querySelector(".studio-preview-work");
    expect(work).toHaveAttribute("data-inspector-width", "narrow");
    expect(screen.getAllByRole("complementary")).toHaveLength(1);
    expect(screen.getByText("Narrow inspector body")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Preview" }));
    expect(work).not.toHaveAttribute("data-inspector-width");
    expect(screen.getAllByRole("complementary")).toHaveLength(1);
    expect(screen.getByText("Preview panel content")).toBeVisible();
    expect(screen.queryByText("Narrow inspector body")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Inspector" }));
    expect(work).toHaveAttribute("data-inspector-width", "narrow");
    expect(screen.getByText("Narrow inspector body")).toBeVisible();
  });

  it("portals StageInspector into PhonePanelsSheet via openInspector and locks dismissal while pending", async () => {
    const user = userEvent.setup();
    createMediaController(true);
    const draft = createStudioDraft(1, Number, "base");

    function MobileStage({ draft: d }: EditorProps<number>) {
      const { openInspector, closeInspector } = useStageInspector();
      return (
        <div>
          <button type="button" onClick={openInspector}>
            Inspect detail
          </button>
          <StageInspector title="Stage details">
            <p>Portaled mobile body</p>
            <button
              type="button"
              onClick={() => d.setPending(true, "optimize")}
            >
              Mark pending
            </button>
            <button type="button" onClick={() => d.setPending(false)}>
              Clear pending
            </button>
            <button type="button" onClick={closeInspector}>
              Close from stage
            </button>
          </StageInspector>
        </div>
      );
    }

    const mobileRegistry: StudioRegistry<number> = {
      ...registry,
      capabilities: new Set(["optimize"]),
      editors: {
        optimize: { requires: ["optimize"], View: MobileStage },
      },
      panels: { inspector: () => <p>Fallback</p> },
    };

    render(
      <StudioShell
        available={["optimize"]}
        draft={draft}
        registry={mobileRegistry}
        source={source}
        modes={[]}
        stage="optimize"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Inspect detail" }));
    const dialog = screen.getByRole("dialog", { name: "Stage details" });
    expect(dialog).toBeVisible();
    expect(within(dialog).getByText("Portaled mobile body")).toBeVisible();

    await user.click(
      within(dialog).getByRole("button", { name: "Mark pending" }),
    );
    expect(
      within(dialog).getByRole("button", { name: "Close panels" }),
    ).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(dialog).toBeVisible();

    await user.click(
      within(dialog).getByRole("button", { name: "Clear pending" }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Close panels" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();

    // Reopen and verify closeInspector() closes PhonePanelsSheet on mobile.
    await user.click(screen.getByRole("button", { name: "Inspect detail" }));
    const reopened = screen.getByRole("dialog", { name: "Stage details" });
    expect(reopened).toBeVisible();
    await user.click(
      within(reopened).getByRole("button", { name: "Close from stage" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("status footerSummary hook, Overview Shuffle grid, and header draft controls", () => {
  it("renders Target RTP and Hit rate when footerSummary is provided and omits them when absent", () => {
    const draft = createStudioDraft(96, Number, "base");
    const withSummary: StudioRegistry<number> = {
      ...registry,
      footerSummary: (current) => ({
        targetRtp: `${current.revision.get().value}%`,
        hitRate: "35%",
      }),
    };
    const { rerender } = render(
      <StudioShell
        available={[]}
        draft={draft}
        registry={withSummary}
        source={source}
        modes={[]}
        stage={undefined}
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );
    expect(screen.getByText("Target RTP")).toBeVisible();
    expect(screen.getByText("96%")).toBeVisible();
    expect(screen.getByText("Hit rate")).toBeVisible();
    expect(screen.getByText("35%")).toBeVisible();

    act(() => draft.edit("Adjust RTP", () => 95));
    expect(screen.getByText("95%")).toBeVisible();

    rerender(
      <StudioShell
        available={[]}
        draft={draft}
        registry={registry}
        source={source}
        modes={[]}
        stage={undefined}
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );
    expect(screen.queryByText("Target RTP")).toBeNull();
    expect(screen.queryByText("Hit rate")).toBeNull();
  });

  it("shuffles the Game Overview 5×3 grid deterministically without mutating draft revision, dirty, or undo history", async () => {
    const user = userEvent.setup();
    const initial = decodeLinesDraft(orchardLines);
    const draft = createStudioDraft(initial, decodeLinesDraft, "base");
    render(
      <StudioShell
        available={["game"]}
        draft={draft}
        registry={studioRegistry}
        source={studioRegistry.sources[1]!}
        modes={studioRegistry.modes(initial)}
        stage="game"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );

    const grid = screen.getByRole("group", { name: "Game overview grid" });
    const tilesBefore = within(grid)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    expect(tilesBefore).toHaveLength(15);

    await user.click(screen.getByRole("button", { name: "Shuffle grid" }));
    const tilesAfter = within(grid)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    expect(tilesAfter).toHaveLength(15);
    expect(tilesAfter).not.toEqual(tilesBefore);
    expect(draft.revision.get().id).toBe(0);
    expect(draft.dirty.get()).toBe(false);
    expect(draft.history.get().position).toBe(0);
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();

    // Selecting a tile opens the matching symbol in the Inspector.
    const firstTile = within(grid).getAllByRole("button")[0]!;
    const symbolName = firstTile.getAttribute("aria-label")!.split(",")[0]!;
    await user.click(firstTile);
    expect(
      within(
        screen.getByRole("complementary", { name: "Inspector" }),
      ).getByRole("heading", { name: symbolName }),
    ).toBeVisible();

    // Independent draw source also draws 15 deterministic tiles and shuffles ephemerally.
    act(() =>
      draft.edit("Switch to independent", (current) => ({
        ...current,
        source: "independent",
      })),
    );
    const revBefore = draft.revision.get().id;
    const indepBefore = within(grid)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    expect(indepBefore).toHaveLength(15);
    await user.click(screen.getByRole("button", { name: "Shuffle grid" }));
    const indepAfter = within(grid)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    expect(indepAfter).toHaveLength(15);
    expect(indepAfter).not.toEqual(indepBefore);
    expect(draft.revision.get().id).toBe(revBefore);
  });

  it("keeps Undo, Redo, Draft popover/sheet, and background conflict reporting functional across desktop rest, condensed, and phone", async () => {
    const user = userEvent.setup();
    const media = createMediaController(false);
    const draft = createStudioDraft(1, Number, "base");

    function MockSavedHistory({ conflict }: { conflict: boolean }) {
      useReportDraftConflict(
        conflict,
        conflict ? "A newer draft was saved elsewhere." : "",
      );
      return <button type="button">Save draft</button>;
    }

    const { rerender } = render(
      <StudioShell
        available={["game"]}
        draft={draft}
        registry={registry}
        source={source}
        modes={[]}
        stage="game"
        visible
        onStage={() => undefined}
        exitButton={null}
        savedHistory={<MockSavedHistory conflict={false} />}
        saved
      />,
    );

    act(() => draft.edit("Rename symbol", () => 2));
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Redo" })).toBeDisabled();

    // Desktop rest: open Draft popover and inspect history & Save draft.
    const draftTrigger = screen.getByRole("button", { name: "Draft and save" });
    await user.click(draftTrigger);
    const dialog = screen.getByRole("dialog", { name: "Draft & Save" });
    expect(dialog).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Save draft" }),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("list", { name: "Draft revisions" }).textContent,
    ).toContain("Rename symbol");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(draftTrigger).toHaveFocus();

    // Condensed desktop keeps the same Undo/Redo/Draft triggers mounted.
    scrollTo(200);
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Draft and save" })).toBe(
      draftTrigger,
    );

    // Background conflict while Draft popover is closed surfaces an alert notice.
    rerender(
      <StudioShell
        available={["game"]}
        draft={draft}
        registry={registry}
        source={source}
        modes={[]}
        stage="game"
        visible
        onStage={() => undefined}
        exitButton={null}
        savedHistory={<MockSavedHistory conflict />}
        saved
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A newer draft was saved elsewhere.",
    );

    // Phone layout moves Undo/Redo into the modal Draft bottom sheet.
    media.setPhone(true);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Draft and save" }));
    const sheet = screen.getByRole("dialog", { name: "Draft & Save" });
    expect(sheet).toBeVisible();
    expect(screen.getByRole("main", { hidden: true })).toHaveAttribute("inert");
    await user.click(within(sheet).getByRole("button", { name: "Undo" }));
    expect(draft.revision.get().value).toBe(1);
    await user.click(within(sheet).getByRole("button", { name: "Redo" }));
    expect(draft.revision.get().value).toBe(2);
    await user.click(
      within(sheet).getByRole("button", { name: "Close draft" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("scopes data-stage strictly to the active stage without leaking after visiting Generate", () => {
    createMediaController(false);
    const draft = createStudioDraft(1, Number, "base");
    const stageRegistry: StudioRegistry<number> = {
      ...registry,
      capabilities: new Set(["game", "targets", "generate", "analyze"]),
      editors: {
        game: { requires: ["game"], View: () => <p>Game view</p> },
        targets: { requires: ["targets"], View: () => <p>Targets view</p> },
        generate: {
          requires: ["generate"],
          View: () => <div className="generation-workspace">Generate view</div>,
        },
        analyze: { requires: ["analyze"], View: () => <p>Analyze view</p> },
      },
    };
    const { container, rerender } = render(
      <StudioShell
        available={["game", "targets", "generate", "analyze"]}
        draft={draft}
        registry={stageRegistry}
        source={source}
        modes={[]}
        stage="generate"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );
    const main = container.querySelector("main.studio-preview");
    const work = container.querySelector(".studio-preview-work");
    expect(main).toHaveAttribute("data-stage", "generate");
    expect(work).toHaveAttribute("data-stage", "generate");

    for (const nextStage of ["game", "targets", "analyze"] as const) {
      rerender(
        <StudioShell
          available={["game", "targets", "generate", "analyze"]}
          draft={draft}
          registry={stageRegistry}
          source={source}
          modes={[]}
          stage={nextStage}
          visible
          onStage={() => undefined}
          exitButton={null}
        />,
      );
      expect(main).toHaveAttribute("data-stage", nextStage);
      expect(work).toHaveAttribute("data-stage", nextStage);
      // Hidden visited Generate stage stays mounted inside Activity without affecting data-stage.
      expect(container.querySelector(".generation-workspace")).not.toBeNull();
    }
  });

  it("shows the copyright notice and Built with Upshot badge in the Welcome footer", () => {
    const { container } = render(
      <StudioHost registry={studioRegistry} viewer="footer-test" />,
    );

    const footer = container.querySelector<HTMLElement>(
      "footer.studio-preview-start-footer",
    );
    if (!footer) throw new Error("expected Welcome footer");
    const scope = within(footer);
    const author = scope.getByRole("link", { name: "Dylan Heyes" });
    expect(author).toHaveAttribute("href", "https://www.octadecimal.com");
    expect(author).toHaveAttribute("target", "_blank");
    expect(author).toHaveAttribute("rel", "noopener noreferrer");

    const license = scope.getByRole("link", {
      name: "Noncommercial License",
    });
    expect(license).toHaveAttribute(
      "href",
      "https://github.com/octadecimal/emotiona/blob/main/LICENSE",
    );
    expect(license).toHaveAttribute("target", "_blank");
    expect(license).toHaveAttribute("rel", "noopener noreferrer");

    const badge = scope.getByRole("link", {
      name: /Built with\s*Upshot\s*upshot-plugin\.com/u,
    });
    expect(badge).toHaveAttribute("href", "https://www.upshot-plugin.com");
    expect(badge).toHaveAttribute("target", "_blank");
    expect(badge).toHaveAttribute("rel", "noopener noreferrer");
    expect(footer).toHaveTextContent("© 2026 Dylan Heyes");
  });

  it("defaults to full-width layout, toggles centered width, syncs with Preferences, and persists preference", async () => {
    const user = userEvent.setup();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        media: query,
        matches: query === wideToggleMediaQuery,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => true,
      }),
    });
    const { container, unmount } = render(shell(true));
    const main = container.querySelector("main.studio-preview");
    const toggle = screen.getByRole("button", { name: "Full-width layout" });

    expect(main).toHaveAttribute("data-wide", "true");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(toggle).toHaveAttribute("data-tooltip", "Use centered width");
    expect(window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY)).toBe(
      null,
    );

    await user.click(toggle);
    expect(main).not.toHaveAttribute("data-wide");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).toHaveAttribute("data-tooltip", "Fit content to edges");
    const persistedCentered = JSON.parse(
      window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY) ?? "{}",
    ) as { layoutWidth?: string };
    expect(persistedCentered.layoutWidth).toBe("centered");

    // Bidirectional sync: Preferences menu reflects Centered and switches back to Full width.
    await user.click(screen.getByRole("button", { name: "Preferences" }));
    const prefsDialog = screen.getByRole("dialog", {
      name: "Studio preferences",
    });
    const layoutGroup = within(prefsDialog).getByRole("radiogroup", {
      name: "Desktop layout width",
    });
    expect(
      within(layoutGroup).getByRole("radio", { name: "Centered" }),
    ).toHaveAttribute("aria-checked", "true");
    await user.click(
      within(layoutGroup).getByRole("radio", { name: "Full width" }),
    );
    expect(main).toHaveAttribute("data-wide", "true");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await user.keyboard("{Escape}");

    await user.click(toggle);
    expect(main).not.toHaveAttribute("data-wide");

    unmount();
    const second = render(shell(true));
    const secondMain = second.container.querySelector("main.studio-preview");
    const secondToggle = screen.getByRole("button", {
      name: "Full-width layout",
    });
    expect(secondMain).not.toHaveAttribute("data-wide");
    expect(secondToggle).toHaveAttribute("aria-pressed", "false");

    await user.click(secondToggle);
    expect(secondMain).toHaveAttribute("data-wide", "true");
    expect(secondToggle).toHaveAttribute("aria-pressed", "true");
    const persistedWide = JSON.parse(
      window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY) ?? "{}",
    ) as { layoutWidth?: string };
    expect(persistedWide.layoutWidth).toBe("wide");
  });

  it("mounts Preferences in Playtest header and marks main inert when phone Preferences sheet is open", async () => {
    const user = userEvent.setup();
    const media = createMediaController(false);
    const playtestRegistry: StudioRegistry<number> = {
      ...registry,
      capabilities: new Set(["game"]),
      editors: {
        game: { requires: ["game"], View: () => <p>Game view</p> },
      },
      playtest: () => <p>Playtest body</p>,
    };

    const { container } = render(
      <StudioShell
        available={["game"]}
        draft={createStudioDraft(1, Number, "base")}
        registry={playtestRegistry}
        source={source}
        modes={[]}
        stage="game"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Playtest" }));
    expect(screen.getByText("Playtest body")).toBeVisible();
    const playtestActions = container.querySelector(
      ".studio-playtest-header-actions",
    );
    expect(playtestActions).not.toBeNull();
    const prefsBtn = within(playtestActions as HTMLElement).getByRole(
      "button",
      { name: "Preferences" },
    );
    await user.click(prefsBtn);
    expect(
      screen.getByRole("dialog", { name: "Studio preferences" }),
    ).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();

    // Switch to phone: opening Preferences bottom sheet marks <main> inert and restores focus on close.
    media.setPhone(true);
    const phonePrefsBtn = screen.getByRole("button", { name: "Preferences" });
    await user.click(phonePrefsBtn);
    expect(
      screen.getByRole("dialog", { name: "Studio preferences" }),
    ).toBeVisible();
    expect(screen.getByRole("main", { hidden: true })).toHaveAttribute("inert");
    await user.click(screen.getByRole("button", { name: "Close preferences" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("main")).not.toHaveAttribute("inert");
    expect(phonePrefsBtn).toHaveFocus();
  });

  it("does not write preferences to localStorage in tour sandbox mode even when co-mounted with a hidden personal shell", async () => {
    const user = userEvent.setup();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        media: query,
        matches: query === wideToggleMediaQuery,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => true,
      }),
    });
    const personalDraft = createStudioDraft(1, Number, "base");
    const tourDraft = createStudioDraft(1, Number, "base");

    const { rerender } = render(
      <>
        <div hidden inert>
          <StudioShell
            available={[]}
            draft={personalDraft}
            registry={registry}
            source={source}
            modes={[]}
            stage={undefined}
            visible={false}
            onStage={() => undefined}
            exitButton={null}
            sandbox={false}
          />
        </div>
        <div data-tour-sandbox="true">
          <StudioShell
            available={[]}
            draft={tourDraft}
            registry={registry}
            source={source}
            modes={[]}
            stage={undefined}
            visible
            onStage={() => undefined}
            exitButton={null}
            sandbox
          />
        </div>
      </>,
    );

    const sandboxRoot = document.querySelector<HTMLElement>(
      '[data-tour-sandbox="true"]',
    );
    expect(sandboxRoot).not.toBeNull();
    const toggle = within(sandboxRoot!).getByRole("button", {
      name: "Full-width layout",
    });
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await user.click(
      within(sandboxRoot!).getByRole("button", { name: "Preferences" }),
    );
    const prefsDialog = screen.getByRole("dialog", {
      name: "Studio preferences",
    });
    expect(
      within(prefsDialog).getByText("Tour sandbox · session only"),
    ).toBeVisible();
    await user.click(
      within(prefsDialog).getByRole("switch", { name: "Master sound" }),
    );
    expect(window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY)).toBe(
      null,
    );

    // Closing the sandbox shell restores the persisted wide layout without touching localStorage.
    rerender(
      <StudioShell
        available={[]}
        draft={personalDraft}
        registry={registry}
        source={source}
        modes={[]}
        stage={undefined}
        visible
        onStage={() => undefined}
        exitButton={null}
        sandbox={false}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Full-width layout" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY)).toBe(
      null,
    );
  });

  it("hides the full-width layout toggle below the 1260px desktop threshold", () => {
    let wideMatches = false;
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        media: query,
        get matches() {
          return query === wideToggleMediaQuery ? wideMatches : false;
        },
        onchange: null,
        addEventListener: (
          type: string,
          listener: (event: MediaQueryListEvent) => void,
        ) => {
          if (type === "change" && query === wideToggleMediaQuery) {
            listeners.add(listener);
          }
        },
        removeEventListener: (
          type: string,
          listener: (event: MediaQueryListEvent) => void,
        ) => {
          if (type === "change") listeners.delete(listener);
        },
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => true,
      }),
    });

    render(shell(true));
    expect(
      screen.queryByRole("button", { name: "Full-width layout" }),
    ).toBeNull();

    wideMatches = true;
    act(() => {
      for (const listener of listeners) {
        listener({
          matches: true,
          media: wideToggleMediaQuery,
        } as MediaQueryListEvent);
      }
    });
    expect(
      screen.getByRole("button", { name: "Full-width layout" }),
    ).toBeVisible();
  });

  it("keeps the desktop draft menu open when opening and closing a ConfirmDialog from inside it", async () => {
    createMediaController(false);
    const user = userEvent.setup();
    const draft = createStudioDraft(1, Number, "base");

    function SavedHistoryWithConfirm() {
      const [confirmOpen, setConfirmOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setConfirmOpen(true)}>
            Delete draft
          </button>
          <ConfirmDialog
            open={confirmOpen}
            title="Delete draft?"
            description="This cannot be undone."
            confirmLabel="Delete"
            onCancel={() => setConfirmOpen(false)}
            onConfirm={() => setConfirmOpen(false)}
          />
        </>
      );
    }

    render(
      <StudioShell
        available={["game"]}
        draft={draft}
        registry={registry}
        source={source}
        modes={[]}
        stage="game"
        visible
        onStage={() => undefined}
        exitButton={null}
        savedHistory={<SavedHistoryWithConfirm />}
        saved
      />,
    );

    await user.click(screen.getByRole("button", { name: "Draft and save" }));
    const draftMenu = screen.getByRole("dialog", { name: "Draft & Save" });
    expect(draftMenu).toBeVisible();

    await user.click(
      within(draftMenu).getByRole("button", { name: "Delete draft" }),
    );
    expect(
      screen.getByRole("alertdialog", { name: "Delete draft?" }),
    ).toBeVisible();
    // Draft menu remains mounted and open beneath the confirm dialog.
    expect(document.getElementById("studio-draft-menu")).toBeTruthy();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Draft & Save" })).toBeVisible();
  });
});
