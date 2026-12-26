import type { ReferenceTarget } from "mechanaria-engine-core/contract";
import type { Scene, SceneElement } from "mechanaria-engine-frontend/scene";
import type { PageStage } from "mechanaria-engine-frontend/systems/stage";
import type { Preview } from "mechanaria-studio-editing/preview";
import type { ElementLink } from "mechanaria-studio-editing/selection";

type Listener = Parameters<Preview["onElement"]>[0];
type Pointer = Pick<PointerEvent, "clientX" | "clientY">;

/** Maps the artwork and effects in a prop to the prop they belong to. */
function targetsIn(scenes: Readonly<Record<string, Scene>>) {
  const targets = new Map<ReferenceTarget, ElementLink>();
  for (const [scene, { elements }] of Object.entries(scenes)) {
    const add = (one: SceneElement, prop?: ElementLink) => {
      const link = { scene, element: one.id };
      const isPropLayer =
        one.kind === "artwork" || one.kind === "glow" || one.kind === "shadow";
      targets.set(link, (isPropLayer && prop) || link);
      for (const child of one.children) {
        add(child, one.kind === "prop" ? link : undefined);
      }
    };
    for (const element of elements) add(element);
  }
  return targets;
}

export function pointingIn(scenes: Readonly<Record<string, Scene>>) {
  const targets = targetsIn(scenes);
  const all = [...targets.keys()];
  const listeners = new Set<Listener>();
  let stopped = false;
  let over: ElementLink | undefined;
  let pointer: Pointer | undefined;
  let active: AbortController | undefined;

  const tell: Listener = (did, element) => {
    for (const listener of [...listeners]) {
      if (listeners.has(listener)) listener(did, element);
    }
  };

  return {
    onElement: (listener: Listener) => {
      const one: Listener = (did, element) => listener(did, element);
      if (!stopped) listeners.add(one);
      return () => void listeners.delete(one);
    },
    show(canvas: HTMLCanvasElement, stage: PageStage) {
      const events = new AbortController();
      active = events;
      const options = { signal: events.signal };
      let lastPress: Pointer | undefined;
      const picked = new Set<ElementLink>();
      const at = (point: Pointer, candidates: readonly ReferenceTarget[]) => {
        const target = stage.frontAt(candidates, point);
        return target && targets.get(target);
      };
      const hover = (next: ElementLink | undefined) => {
        if (next === over) return;
        over = next;
        tell("over", next);
      };
      const reset = () => {
        lastPress = undefined;
        picked.clear();
      };

      canvas.addEventListener(
        "pointermove",
        ({ isPrimary, clientX, clientY }) => {
          if (!isPrimary) return;
          pointer = { clientX, clientY };
          hover(at(pointer, all));
        },
        options,
      );
      canvas.addEventListener(
        "pointerleave",
        (event) => {
          if (!event.isPrimary) return;
          pointer = undefined;
          if (event.pointerType !== "touch") reset();
          hover(undefined);
        },
        options,
      );
      canvas.addEventListener(
        "pointerdown",
        (event) => {
          if (!event.isPrimary || event.button !== 0) return;
          if (
            !lastPress ||
            Math.hypot(
              event.clientX - lastPress.clientX,
              event.clientY - lastPress.clientY,
            ) > 4
          )
            reset();
          lastPress ??= { clientX: event.clientX, clientY: event.clientY };

          let next = at(
            event,
            all.filter((target) => {
              const owner = targets.get(target);
              return owner && !picked.has(owner);
            }),
          );
          if (!next && picked.size) {
            picked.clear();
            next = at(event, all);
          }
          if (next) picked.add(next);
          tell("press", next);
        },
        options,
      );

      // Notify outside the stage draw or build swap. A listener can change the preview.
      const refresh = () => {
        if (!pointer) return;
        queueMicrotask(() => {
          if (active !== events || !pointer) return;
          const { clientX, clientY } = pointer;
          hover(
            canvas.ownerDocument.elementFromPoint(clientX, clientY) === canvas
              ? at(pointer, all)
              : undefined,
          );
        });
      };
      refresh();
      return {
        refresh,
        stop() {
          events.abort();
          if (active === events) active = undefined;
        },
      };
    },
    stop() {
      stopped = true;
      active?.abort();
      active = undefined;
      pointer = undefined;
      over = undefined;
      listeners.clear();
    },
  };
}
