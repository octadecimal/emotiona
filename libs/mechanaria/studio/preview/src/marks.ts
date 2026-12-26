import type {
  CanvasCorners,
  PageStage,
} from "mechanaria-engine-frontend/systems/stage";
import type { Mark } from "mechanaria-studio-editing/preview";

const action = "var(--color-action, #a594ff)";
const ink = "var(--color-action-ink, #17122e)";
const font =
  'var(--font-sans, "Inter Variable", Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif)';
const actionLine = `.22cqw solid ${action}`;
const whiteLine = ".25cqw solid #fff";
const lines: Record<Mark["look"], string> = {
  root: `.22cqw dashed ${action}`,
  chosen: actionLine,
  part: `.12cqw dashed color-mix(in srgb, ${action} 65%, transparent)`,
  selected: whiteLine,
  over: whiteLine,
};

/** One transparent layer over whichever canvas is visible. */
export function marksIn(place: HTMLElement) {
  const document = place.ownerDocument;
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText =
    "position:absolute;inset:0;z-index:1;overflow:hidden;pointer-events:none;container-type:inline-size";
  place.append(layer);
  let stage: PageStage | undefined;
  let marks: ReturnType<typeof makeMark>[] = [];
  let frame: number | undefined;
  let stopped = false;

  const refresh = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    for (const mark of marks) mark.place(stage?.corners(mark.element));
    frame =
      stage && marks.length
        ? requestAnimationFrame(() => {
            frame = undefined;
            refresh();
          })
        : undefined;
  };

  return {
    show(shown: PageStage) {
      stage = shown;
      refresh();
      return () => {
        if (stage !== shown) return;
        stage = undefined;
        refresh();
      };
    },
    mark: (next: readonly Mark[]) => {
      if (stopped) return;
      layer.replaceChildren();
      marks = next.map((mark) => makeMark(layer, mark));
      refresh();
    },
    stop() {
      stopped = true;
      stage = undefined;
      marks = [];
      refresh();
      layer.remove();
    },
  };
}

function makeMark(layer: HTMLElement, { element, look, label }: Mark) {
  const document = layer.ownerDocument;
  const outline = document.createElement("div");
  outline.style.cssText =
    "position:absolute;top:0;left:0;transform-origin:0 0;outline-offset:.15cqw";
  outline.style.outline = lines[look];
  outline.style.zIndex = look === "selected" || look === "over" ? "6" : "5";
  layer.append(outline);

  const tag = label === undefined ? undefined : document.createElement("span");
  if (tag) {
    tag.textContent = label ?? "";
    tag.style.cssText = `position:absolute;top:-2.3cqw;left:0;z-index:7;font:550 1.25cqw/1.9cqw ${font};padding:0 .6cqw;border-radius:.4cqw;background:${action};color:${ink};white-space:nowrap`;
    layer.append(tag);
  }

  return {
    element,
    place(corners: CanvasCorners | undefined) {
      outline.hidden = !corners;
      if (tag) tag.hidden = !corners;
      if (!corners) return;
      const [origin, right, , bottom] = corners;
      const across = { x: right.x - origin.x, y: right.y - origin.y };
      const down = { x: bottom.x - origin.x, y: bottom.y - origin.y };
      const width = Math.hypot(across.x, across.y);
      const height = Math.hypot(down.x, down.y);
      if (
        !Number.isFinite(width) ||
        !Number.isFinite(height) ||
        !width ||
        !height
      ) {
        outline.hidden = true;
        if (tag) tag.hidden = true;
        return;
      }
      // Use the two edge directions for the transform, keeping the outline sized in
      // canvas pixels, including when the parents skew the box.
      outline.style.width = `${width}px`;
      outline.style.height = `${height}px`;
      outline.style.transform = `matrix(${across.x / width},${across.y / width},${down.x / height},${down.y / height},${origin.x},${origin.y})`;
      if (tag) tag.style.transform = `translate(${origin.x}px,${origin.y}px)`;
    },
  };
}
