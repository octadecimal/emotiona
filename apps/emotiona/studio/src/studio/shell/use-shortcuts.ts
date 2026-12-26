import { useEffect, useEffectEvent } from "react";
import { stageOrder } from "../../model/registry";
import type { Stage } from "../../model/registry";

export const studioShortcuts = [
  ["Jump to", "Ctrl K"],
  ["Change stage", "G", "1–6"],
  ["Toggle the rail", "["],
  ["Toggle the inspector", "]"],
  ["Open Playtest", "P"],
  ["Save draft", "Ctrl S"],
  ["Undo", "Ctrl Z"],
  ["Redo", "Ctrl Shift Z"],
  ["Keyboard shortcuts", "?"],
] as const;

const editable =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="spinbutton"]';
const overlays =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], dialog[open], [data-radix-popper-content-wrapper]';

export function hasShortcutOverlay() {
  return Array.from(document.querySelectorAll(overlays)).some(
    (element) =>
      !element.closest("[hidden], [inert]") &&
      element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility === "visible",
  );
}

interface ShortcutActions {
  jump: () => void;
  help: () => void;
  stage: (stage: Stage) => void;
  rail: () => void;
  inspector: () => void;
  playtest: () => void;
  save: () => void;
  undo: () => void;
  redo: () => void;
  ask: () => void;
}

export function useStudioShortcuts(
  enabled: boolean,
  actions: Partial<ShortcutActions>,
) {
  const runShortcut = useEffectEvent(
    (action: Exclude<keyof ShortcutActions, "stage">) => actions[action]?.(),
  );
  const goToStage = useEffectEvent((stage: Stage) => actions.stage?.(stage));
  const hasBinding = useEffectEvent((action: keyof ShortcutActions) =>
    Boolean(actions[action]),
  );

  useEffect(() => {
    if (!enabled) return;
    let goUntil = 0;
    const reset = () => {
      goUntil = 0;
    };
    function keydown(event: KeyboardEvent) {
      const wasGo = performance.now() < goUntil;
      reset();
      const active = document.activeElement;
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.altKey ||
        (event.target instanceof Element && event.target.closest(editable)) ||
        active?.closest(editable)
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      const control = event.ctrlKey || event.metaKey;
      const nextStage =
        !control && !event.shiftKey && wasGo && /^[1-6]$/u.test(key)
          ? stageOrder[Number(key) - 1]
          : undefined;
      const go = !control && !event.shiftKey && key === "g";
      const action = control
        ? key === "z"
          ? event.shiftKey
            ? "redo"
            : "undo"
          : !event.shiftKey && key === "k"
            ? "jump"
            : !event.shiftKey && key === "s"
              ? "save"
              : undefined
        : key === "?"
          ? "help"
          : key === "["
            ? "rail"
            : key === "]"
              ? "inspector"
              : !event.shiftKey && key === "p"
                ? "playtest"
                : key === "/"
                  ? "ask"
                  : undefined;
      if ((!go && !action && !nextStage) || hasShortcutOverlay()) return;
      if (!hasBinding(action ?? "stage")) return;

      event.preventDefault();
      if (go) goUntil = performance.now() + 1500;
      else if (nextStage) goToStage(nextStage);
      else if (action) runShortcut(action);
    }

    window.addEventListener("keydown", keydown);
    window.addEventListener("blur", reset);
    document.addEventListener("focusin", reset);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("blur", reset);
      document.removeEventListener("focusin", reset);
    };
  }, [enabled]);
}
