import type { Box } from "mechanaria-engine-core/systems/frontend/stage";
import type { Placement, Scene, SceneElement } from "./read-scene.ts";

/** x' = a·x + c·y + tx, and y' = b·x + d·y + ty. */
export interface Matrix {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly tx: number;
  readonly ty: number;
}

/** What an element is at rest. */
export interface RestBox {
  /** What it covers, in its own coordinates. Glow and shadow do not count. */
  readonly own: Box;
  /** From its own coordinates to the scene's. */
  readonly toScene: Matrix;
}

/** Measures every element of a scene, by id. */
export function restBoxes(scene: Scene): ReadonlyMap<string, RestBox> {
  const boxes = new Map<string, RestBox>();
  const measure = (element: SceneElement, parent: Matrix): Box | undefined => {
    const { id, kind, image, children, placement } = element;
    const toParent = matrixOf(placement);
    const toScene = multiply(parent, toParent);
    const inside = children.flatMap((child) => measure(child, toScene) ?? []);
    const { opening } = scene.grid;
    const own =
      kind === "reels"
        ? {
            ...opening,
            x: opening.x - scene.origin.x,
            y: opening.y - scene.origin.y,
          }
        : (image?.box ?? around(inside));
    boxes.set(id, { own, toScene });
    return kind === "glow" || kind === "shadow"
      ? undefined
      : boxThrough(toParent, own);
  };
  const root = {
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    tx: scene.origin.x,
    ty: scene.origin.y,
  };
  for (const element of scene.elements) measure(element, root);
  return boxes;
}

/** A box of the scene, in the coordinates that `toScene` comes from. */
export function boxIn(toScene: Matrix, box: Box): Box {
  const { a, b, c, d, tx, ty } = toScene;
  const size = a * d - b * c;
  return boxThrough(
    {
      a: d / size,
      b: -b / size,
      c: -c / size,
      d: a / size,
      tx: (c * ty - d * tx) / size,
      ty: (b * tx - a * ty) / size,
    },
    box,
  );
}

function matrixOf({ position, rotation, scaleX, scaleY }: Placement): Matrix {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return {
    a: cos * scaleX,
    b: sin * scaleX,
    c: -sin * scaleY,
    d: cos * scaleY,
    tx: position.x,
    ty: position.y,
  };
}

function multiply(outer: Matrix, inner: Matrix): Matrix {
  return {
    a: outer.a * inner.a + outer.c * inner.b,
    b: outer.b * inner.a + outer.d * inner.b,
    c: outer.a * inner.c + outer.c * inner.d,
    d: outer.b * inner.c + outer.d * inner.d,
    tx: outer.a * inner.tx + outer.c * inner.ty + outer.tx,
    ty: outer.b * inner.tx + outer.d * inner.ty + outer.ty,
  };
}

/** The smallest upright box around a box that a matrix has turned or scaled. */
function boxThrough({ a, b, c, d, tx, ty }: Matrix, box: Box): Box {
  const corners = [box.x, box.x + box.width].flatMap((x) =>
    [box.y, box.y + box.height].map((y) => ({
      x: a * x + c * y + tx,
      y: b * x + d * y + ty,
      width: 0,
      height: 0,
    })),
  );
  return around(corners);
}

function around(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  };
}
