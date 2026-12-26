import type { ReferenceTarget } from "../../../contract/index.ts";
import type { Input, PressableState, PressListener } from "./contract.ts";

/** An element that can be pressed, as it is now. */
export interface PressArea extends PressableState {
  readonly element: ReferenceTarget;
}

export interface Presses {
  readonly system: Input;
  /** In the order in which modules made them. */
  readonly areas: readonly PressArea[];
  /** Starts a press. Does nothing on an area that is off, or beside another press. */
  hold(area: PressArea): void;
  /** Ends the press under way, if there is one. */
  release(counts: boolean): void;
  /** A press that takes no time, as from a key. */
  press(area: PressArea): void;
}

/** What the page's input and its stand-in share: the areas, and one press at a time. */
export function createPresses(
  changed: (area: PressArea) => void = () => {},
): Presses {
  type Mine = { -readonly [Key in keyof PressArea]: PressArea[Key] };
  const areas = new Map<PressArea, PressListener>();
  let held: PressArea | undefined;

  const presses: Presses = {
    system: {
      watch(element, listener) {
        const area: Mine = { element, name: "", on: false };
        areas.set(area, listener);
        changed(area);
        return {
          set({ name, on }) {
            if (held === area) presses.release(false);
            area.name = name;
            area.on = on;
            changed(area);
          },
        };
      },
    },
    get areas() {
      return [...areas.keys()];
    },
    hold(area) {
      if (held || !area.on) return;
      held = area;
      areas.get(area)?.held(true);
    },
    release(counts) {
      const listener = held && areas.get(held);
      held = undefined;
      listener?.held(false);
      if (counts) listener?.pressed();
    },
    press(area) {
      if (area.on) areas.get(area)?.pressed();
    },
  };
  return presses;
}
