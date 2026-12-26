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
  /** The area on an element. When there are several, one that is on. */
  areaOn(element: ReferenceTarget): PressArea | undefined;
  /** Starts a press, unless the area is off or another press is under way. */
  hold(area: PressArea): { readonly started: boolean };
  /** Ends the press under way, if there is one. */
  release(counts: boolean): void;
  /** A press that takes no time, as from a key. */
  press(area: PressArea): void;
}

/** By scene and name, as each reference is an object of its own. */
const isSame = (one: ReferenceTarget, other: ReferenceTarget) =>
  "element" in one &&
  "element" in other &&
  one.scene === other.scene &&
  one.element === other.element;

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
    areaOn(element) {
      const there = presses.areas.filter((one) => isSame(one.element, element));
      return there.find((one) => one.on) ?? there[0];
    },
    hold(area) {
      if (held || !area.on) return { started: false };
      held = area;
      areas.get(area)?.held(true);
      return { started: true };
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
