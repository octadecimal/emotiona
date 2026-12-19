import { describe, expect, it, vi } from "vitest";
import { createStudioDraft, signal } from "../studio-preview/draft";
import type { Stage } from "../studio-preview/registry";
import type { TourStepContext } from "./signals";
import {
  INITIAL_VIRTUAL_CURSOR,
  runDemoChoreography,
  runExitClick,
  type VirtualCursorState,
} from "./virtual-cursor";

function createTestContext(root: HTMLElement): TourStepContext {
  const draft = createStudioDraft(
    { count: 0 },
    (input) => input as { count: number },
    "base",
  );
  const stageSig = signal<Stage | undefined>("game");
  return {
    draft,
    stage: () => stageSig.get(),
    stageSignal: stageSig,
    setStage: (next) => stageSig.set(next),
    inspect: (selected) => draft.select(selected),
    sandboxRoot: () => root,
    sheetDock: () => null,
    resolveTarget: (selector) => root.querySelector<HTMLElement>(selector),
  };
}

describe("runDemoChoreography", () => {
  it("skips a click whose guard is false without moving the cursor", async () => {
    const root = document.createElement("div");
    const button = document.createElement("button");
    button.setAttribute("data-tour", "guarded");
    const onClick = vi.fn();
    button.addEventListener("click", onClick);
    root.append(button);
    document.body.append(root);
    const update = vi.fn();
    try {
      await runDemoChoreography(
        [
          {
            type: "click",
            selector: '[data-tour="guarded"]',
            when: () => false,
          },
        ],
        createTestContext(root),
        {
          getState: () => INITIAL_VIRTUAL_CURSOR,
          update,
          runSynthetic: (fn) => fn(),
          reduceMotion: true,
        },
        new AbortController().signal,
      );
      expect(onClick).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    } finally {
      root.remove();
    }
  });

  it("runs click, click-sequence, and slider drag actions with synthetic guard and cursor updates", async () => {
    const root = document.createElement("div");
    const button = document.createElement("button");
    button.setAttribute("data-tour", "demo-btn");
    const onClick = vi.fn();
    button.addEventListener("click", onClick);

    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "100";
    slider.value = "20";
    slider.setAttribute("data-tour", "demo-slider");
    const sliderInputs: string[] = [];
    slider.addEventListener("input", () => sliderInputs.push(slider.value));

    root.append(button, slider);
    document.body.append(root);

    let cursor: VirtualCursorState = INITIAL_VIRTUAL_CURSOR;
    let syntheticCalls = 0;
    const controller = new AbortController();

    try {
      await runDemoChoreography(
        [
          {
            type: "click-sequence",
            selector: '[data-tour="demo-btn"]',
            times: 2,
            intervalMs: 10,
            moveMs: 10,
            hoverMs: 10,
            afterMs: 10,
          },
          {
            type: "slider",
            selector: '[data-tour="demo-slider"]',
            delta: 10,
            moveMs: 10,
            dragMs: 10,
            afterMs: 10,
          },
        ],
        createTestContext(root),
        {
          getState: () => cursor,
          update: (updater) => {
            cursor = updater(cursor);
          },
          runSynthetic: (fn) => {
            syntheticCalls += 1;
            fn();
          },
          reduceMotion: true,
        },
        controller.signal,
      );

      expect(onClick).toHaveBeenCalledTimes(2);
      expect(slider.value).toBe("30");
      expect(sliderInputs).toContain("30");
      expect(syntheticCalls).toBe(3);
      expect(cursor.visible).toBe(true);
      expect(cursor.pressing).toBe(false);
      expect(cursor.rippleKey).toBeGreaterThanOrEqual(3);
    } finally {
      root.remove();
    }
  });

  it("stops immediately when aborted mid-sequence", async () => {
    const root = document.createElement("div");
    const button = document.createElement("button");
    button.setAttribute("data-tour", "abort-btn");
    const onClick = vi.fn();
    button.addEventListener("click", onClick);
    root.append(button);
    document.body.append(root);

    const controller = new AbortController();
    controller.abort();

    let cursor: VirtualCursorState = INITIAL_VIRTUAL_CURSOR;

    try {
      await runDemoChoreography(
        [
          {
            type: "click",
            selector: '[data-tour="abort-btn"]',
          },
        ],
        createTestContext(root),
        {
          getState: () => cursor,
          update: (updater) => {
            cursor = updater(cursor);
          },
          runSynthetic: (fn) => fn(),
          reduceMotion: true,
        },
        controller.signal,
      );

      expect(onClick).not.toHaveBeenCalled();
      expect(cursor.visible).toBe(false);
    } finally {
      root.remove();
    }
  });

  it("clicks header navigation buttons via runExitClick and clears hover attribute", async () => {
    const root = document.createElement("div");
    const navBtn = document.createElement("button");
    navBtn.setAttribute("data-tour", "game-tab-symbols");
    const onClick = vi.fn();
    navBtn.addEventListener("click", onClick);
    root.append(navBtn);
    document.body.append(root);

    let cursor: VirtualCursorState = INITIAL_VIRTUAL_CURSOR;
    const controller = new AbortController();

    try {
      await runExitClick(
        { selector: '[data-tour="game-tab-symbols"]', moveMs: 10 },
        createTestContext(root),
        {
          getState: () => cursor,
          update: (updater) => {
            cursor = updater(cursor);
          },
          runSynthetic: (fn) => fn(),
          reduceMotion: true,
        },
        controller.signal,
      );

      expect(onClick).toHaveBeenCalledTimes(1);
      expect(navBtn.getAttribute("data-tour-virtual-hover")).toBeNull();
      expect(cursor.visible).toBe(true);
    } finally {
      root.remove();
    }
  });

  it("types text into numeric/text inputs and emits input/change events", async () => {
    const root = document.createElement("div");
    const input = document.createElement("input");
    input.setAttribute("data-tour", "amount-input");
    input.value = "3.5";
    const changes: string[] = [];
    input.addEventListener("input", () => changes.push(input.value));
    root.append(input);
    document.body.append(root);

    let cursor: VirtualCursorState = INITIAL_VIRTUAL_CURSOR;
    const controller = new AbortController();

    try {
      await runDemoChoreography(
        [
          {
            type: "type",
            selector: '[data-tour="amount-input"]',
            value: "5",
            moveMs: 10,
            keyDelayMs: 10,
            afterMs: 10,
          },
        ],
        createTestContext(root),
        {
          getState: () => cursor,
          update: (updater) => {
            cursor = updater(cursor);
          },
          runSynthetic: (fn) => fn(),
          reduceMotion: true,
        },
        controller.signal,
      );

      expect(input.value).toBe("5");
      expect(changes).toContain("5");
    } finally {
      root.remove();
    }
  });
});
