import type { StudioDocument } from "../document/index.ts";
import type { Selection, SelectionState, Target } from "../selection/index.ts";
import { createStore } from "../store/index.ts";

export function createSelection(
  document: StudioDocument,
  canOpen: (target: Target) => boolean,
): Selection {
  const state = createStore<SelectionState>({ selected: { kind: "game" } });
  // While the document takes an answer, its listeners select as at any other time.
  let answering = false;

  /** While a pick waits, only an element counts. It answers the pick. */
  const answered = (target: Target): boolean => {
    const { pick } = state.read();
    if (!pick || answering) return false;
    if (target.kind === "element") {
      answering = true;
      let taken: boolean;
      try {
        taken =
          document.run({
            command: "set-reference",
            at: pick.at,
            target: { scene: target.scene, element: target.element },
          }).length === 0;
      } finally {
        answering = false;
      }
      // Read again, to keep what a listener did meanwhile. One that cannot be taken
      // leaves the pick waiting for another.
      const { pick: waiting, ...now } = state.read();
      if (taken && waiting === pick) state.set(now);
    }
    return true;
  };

  const select = (target: Target) => {
    const now = state.read();
    if (sameTarget(now.selected, target)) return;
    state.set({ ...now, selected: target });
  };

  return {
    read: state.read,
    subscribe: state.subscribe,
    select(target) {
      if (!answered(target)) select(target);
    },
    open(target) {
      if (answered(target)) return;
      if (!canOpen(target)) {
        select(target);
        return;
      }
      // A new object each time, so that the view comes to the front again.
      state.set({ ...state.read(), selected: target, opened: { ...target } });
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

/** Whether two name the same thing, whatever the order of their keys. */
function sameTarget(left: Target, right: Target): boolean {
  const key = (target: Target) =>
    JSON.stringify(Object.entries(target).toSorted());
  return key(left) === key(right);
}
