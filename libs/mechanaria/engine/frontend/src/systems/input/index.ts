import {
  createRunning,
  type RunningSystem,
} from "mechanaria-engine-core/contract";
import {
  createPresses,
  input,
  type Input,
  type PressArea,
} from "mechanaria-engine-core/systems/frontend/input";
import type { PageStage } from "../stage/index.ts";

export interface PageInput extends RunningSystem<Input> {
  /** Hears nothing more, and takes its buttons off the page. */
  readonly stop: () => void;
}

/** What takes the keys itself, so that Space there is a space or a choice. */
const typedIn = "input, textarea, select, [contenteditable]";

/**
 * The pointer and the keys of a page. A canvas gives nothing to the keyboard or to a
 * screen reader, so each element that can be pressed also gets a real button on the page,
 * in a `div` of the class `page-buttons` after the canvas. The page's style hides it
 * until it has the focus.
 */
export function createInput({
  canvas,
  stage,
}: {
  readonly canvas: HTMLCanvasElement;
  readonly stage: Pick<PageStage, "isAt">;
}): PageInput {
  const page = canvas.ownerDocument;
  const window = page.defaultView;
  if (!window) throw new Error("The canvas is in no window.");
  const listening = new AbortController();
  const { signal } = listening;

  const pageButtons = page.createElement("div");
  pageButtons.className = "page-buttons";
  canvas.after(pageButtons);
  const buttons = new Map<PressArea, HTMLButtonElement>();
  const presses = createPresses((area) => {
    let button = buttons.get(area);
    if (!button) {
      button = page.createElement("button");
      button.type = "button";
      button.addEventListener("click", () => presses.press(area), { signal });
      buttons.set(area, button);
      pageButtons.append(button);
    }
    button.textContent = area.name;
    button.hidden = area.name === "";
    // One that is `disabled` would lose the focus at every spin.
    button.ariaDisabled = String(!area.on);
  });

  let press: { readonly area: PressArea; readonly pointer: number } | undefined;
  const end = (counts: boolean) => {
    press = undefined;
    presses.release(counts);
  };
  const isOn = ({ element }: PressArea, event: PointerEvent) =>
    stage.isAt(element, event);

  canvas.addEventListener(
    "pointerdown",
    (event) => {
      // Not a second finger, and not another button of the mouse.
      if (press || !event.isPrimary || event.button !== 0) return;
      const area = presses.areas.find((one) => one.on && isOn(one, event));
      if (!area) return;
      press = { area, pointer: event.pointerId };
      // So that it is heard when it is let go beside the canvas.
      canvas.setPointerCapture(event.pointerId);
      presses.hold(area);
    },
    { signal },
  );
  canvas.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerId !== press?.pointer) return;
      if (!isOn(press.area, event)) end(false);
    },
    { signal },
  );
  canvas.addEventListener(
    "pointerup",
    (event) => {
      if (event.pointerId === press?.pointer) end(isOn(press.area, event));
    },
    { signal },
  );
  for (const lost of ["pointercancel", "lostpointercapture"] as const) {
    canvas.addEventListener(
      lost,
      (event) => {
        if (event.pointerId === press?.pointer) end(false);
      },
      { signal },
    );
  }

  let announce: (event: string) => void = () => {};
  const running = createRunning(input.descriptor, (say) => {
    announce = say;
    return { triggers: { skip() {} } };
  });

  let isSpaceDown = false;
  window.addEventListener(
    "keydown",
    (event) => {
      const { target, code, key, repeat } = event;
      const at = target instanceof window.Element ? target : undefined;
      if (at && pageButtons.contains(at)) {
        // The button does the rest. Enter would press it again while it is held.
        if (repeat && key === "Enter") event.preventDefault();
        return;
      }
      const isCommand = event.ctrlKey || event.altKey || event.metaKey;
      if (code !== "Space" || isCommand || event.defaultPrevented) return;
      if (at?.closest(typedIn)) return;
      // Neither scrolls the page nor presses the control that has the focus.
      event.preventDefault();
      if (repeat || isSpaceDown) return;
      isSpaceDown = true;
      announce("spinPressed");
    },
    { signal },
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (event.code !== "Space" || !isSpaceDown) return;
      isSpaceDown = false;
      // Some browsers press the control that has the focus only now.
      event.preventDefault();
    },
    { signal },
  );
  // Whatever is let go from now on, the page does not hear.
  window.addEventListener(
    "blur",
    () => {
      isSpaceDown = false;
      end(false);
    },
    { signal },
  );

  return {
    contract: input,
    system: presses.system,
    running,
    stop() {
      end(false);
      listening.abort();
      pageButtons.remove();
    },
  };
}
