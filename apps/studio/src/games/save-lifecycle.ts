import type { SaveController } from "./save-controller";

interface VisibilitySource {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(event: "visibilitychange", listener: () => void): void;
  removeEventListener(event: "visibilitychange", listener: () => void): void;
}

interface ExitSource {
  addEventListener(
    event: "beforeunload",
    listener: (event: BeforeUnloadEvent) => void,
  ): void;
  removeEventListener(
    event: "beforeunload",
    listener: (event: BeforeUnloadEvent) => void,
  ): void;
}

/** Best-effort hide flush and a dynamic exit warning while work is unacknowledged. */
export function bindSaveLifecycle(
  controller: SaveController,
  visibility: VisibilitySource = document,
  exit: ExitSource = window,
): () => void {
  let warning = false;
  function onHide() {
    controller.setHidden(visibility.visibilityState === "hidden");
  }
  function onExit(event: BeforeUnloadEvent) {
    if (controller.shouldWarnOnExit()) {
      event.preventDefault();
      event.returnValue = true;
    }
  }
  function syncWarning() {
    const dirty = controller.shouldWarnOnExit();
    if (dirty === warning) return;
    warning = dirty;
    if (dirty) exit.addEventListener("beforeunload", onExit);
    else exit.removeEventListener("beforeunload", onExit);
  }
  const unsubscribe = controller.subscribe(syncWarning);
  visibility.addEventListener("visibilitychange", onHide);
  syncWarning();
  onHide();
  return () => {
    unsubscribe();
    visibility.removeEventListener("visibilitychange", onHide);
    if (warning) exit.removeEventListener("beforeunload", onExit);
  };
}
