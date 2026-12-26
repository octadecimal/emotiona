import type { StudioDocument } from "../document/index.ts";
import type { Selection, SelectionState, Target } from "../selection/index.ts";
import { createStore } from "../store/index.ts";

export function createSelection(
  document: StudioDocument,
  canOpen: (target: Target) => boolean,
): Selection {
  const state = createStore<SelectionState>({ selected: { kind: "game" } });

  /** While a pick waits, only an element counts. It answers the pick. */
  const answered = (target: Target): boolean => {
    const { pick, ...rest } = state.read();
    if (!pick) return false;
    if (target.kind === "element") {
      const problems = document.run({
        command: "set-reference",
        at: pick.at,
        target: { scene: target.scene, element: target.element },
      });
      // One that cannot be taken leaves the pick waiting for another.
      if (problems.length === 0) state.set(rest);
    }
    return true;
  };

  return {
    read: state.read,
    subscribe: state.subscribe,
    select(target) {
      if (answered(target)) return;
      const now = state.read();
      if (JSON.stringify(now.selected) === JSON.stringify(target)) return;
      state.set({ ...now, selected: target });
    },
    open(target) {
      if (answered(target)) return;
      // A new object each time, so that the view comes to the front again.
      state.set({ selected: target, opened: { ...target } });
    },
    canOpen,
    startPick(pick) {
      state.set({ ...state.read(), pick });
    },
    cancelPick() {
      const { pick, ...rest } = state.read();
      if (pick) state.set(rest);
    },
  };
}
