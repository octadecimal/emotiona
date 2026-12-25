// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepTourPopoverPlaced } from "./tour-popover-position";

type Box = readonly [left: number, top: number, width: number, height: number];

function boxed(element: HTMLElement, box: () => Box) {
  element.getBoundingClientRect = () => {
    const [left, top, width, height] = box();
    return new DOMRect(left, top, width, height);
  };
  return element;
}

const frame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });

function setup({ height = 800, buttonTop = 100 } = {}) {
  vi.stubGlobal("innerHeight", height);
  vi.stubGlobal("innerWidth", 1000);
  document.body.innerHTML = `
    <button id="trigger">Tour</button>
    <div class="studio-shell-actions"><button id="action">Continue</button></div>
    <p id="progress">0</p>
    <div id="popover"><div id="inside"></div></div>`;
  const element = (id: string) => document.getElementById(id)!;
  const rows = { top: buttonTop };
  const trigger = boxed(element("trigger"), () => [900, 10, 60, 32]);
  const action = boxed(element("action"), () => [800, rows.top, 100, 32]);
  const popover = boxed(element("popover"), () => [676, 50, 312, 300]);
  const stop = keepTourPopoverPlaced(popover, trigger);
  const top = () => parseFloat(popover.style.top);
  return { rows, action, popover, stop, top, element };
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "elementsFromPoint");
  document.body.innerHTML = "";
});

describe("placing the Tour popover", () => {
  it("opens under the lowest action button it would cover", () => {
    const { top, stop } = setup();
    expect(top()).toBe(140);
    stop();
  });

  it("leaves no position behind for the phone sheet", () => {
    const { popover, stop } = setup();
    stop();
    expect(popover.style.top).toBe("");
    expect(popover.style.maxHeight).toBe("");
  });

  it.each([
    { height: 220, buttonTop: 100 },
    { height: 500, buttonTop: 390 },
  ])(
    "stays in the window and usable (%o), even over a button",
    ({ height, buttonTop }) => {
      const { popover, top, stop } = setup({ height, buttonTop });
      const tall = parseFloat(popover.style.maxHeight);
      expect(tall).toBeGreaterThanOrEqual(120);
      expect(top()).toBeGreaterThanOrEqual(50);
      expect(top() + tall).toBeLessThanOrEqual(height - 12);
      stop();
    },
  );

  it("ignores a button that another layer hides completely", () => {
    Object.assign(document, {
      elementsFromPoint: () => [document.getElementById("progress")],
    });
    const { top, stop } = setup();
    expect(top()).toBe(50);
    stop();
  });

  it("only measures again for its own scroll or a button that changes", async () => {
    const { rows, top, stop, element } = setup();
    rows.top = 200;
    element("inside").dispatchEvent(new Event("scroll"));
    expect(top()).toBe(140);

    element("progress").dispatchEvent(new Event("scroll"));
    expect(top()).toBe(240);

    // A button scrolled away leaves it where the scroll pushed it.
    rows.top = -100;
    element("progress").dispatchEvent(new Event("scroll"));
    element("progress").className = "tick";
    await frame();
    await frame();
    expect(top()).toBe(240);

    // A run or an edit changing a button does not lift it back either.
    element("action").parentElement!.hidden = true;
    rows.top = 0;
    await frame();
    await frame();
    expect(top()).toBe(240);

    window.dispatchEvent(new Event("resize"));
    expect(top()).toBe(50);
    stop();
  });

  it("follows a button that moves without a scroll", async () => {
    const { rows, top, stop, element } = setup();
    rows.top = 60;
    element("progress").className = "tick";
    await frame();
    await frame();
    expect(top()).toBe(100);
    stop();
  });
});
