import {
  createRunning,
  type ReferenceTarget,
  type RunningSystem,
} from "../../../contract/index.ts";
import { input, type Input } from "./contract.ts";
import { createPresses, type PressArea } from "./presses.ts";

/** An input for tests, which hears only what the test does. */
export interface StandInInput extends RunningSystem<Input> {
  /** Every element that can be pressed, as it is now. */
  readonly buttons: () => readonly PressArea[];
  /** Starts a press on an element. */
  readonly hold: (element: ReferenceTarget) => void;
  /** Ends it. It does not count when it slid off. */
  readonly release: (counts: boolean) => void;
  readonly press: (element: ReferenceTarget) => void;
  readonly pressSpace: () => void;
}

export function createStandInInput(): StandInInput {
  const presses = createPresses();
  let announce: (event: string) => void = () => {};
  const running = createRunning(input.descriptor, (say) => {
    announce = say;
    return { triggers: { skip() {} } };
  });
  // A reference may also hold a note.
  const placeOf = (one: ReferenceTarget) =>
    "element" in one ? [one.scene, one.element].join() : "";
  const hold = (element: ReferenceTarget) => {
    const area = presses.areas.find(
      (one) => placeOf(one.element) === placeOf(element),
    );
    if (!area) throw new Error("Nothing there can be pressed.");
    presses.hold(area);
  };
  return {
    contract: input,
    system: presses.system,
    running,
    buttons: () => presses.areas.map((area) => ({ ...area })),
    hold,
    release: (counts) => presses.release(counts),
    press(element) {
      hold(element);
      presses.release(true);
    },
    pressSpace: () => announce("spinPressed"),
  };
}
