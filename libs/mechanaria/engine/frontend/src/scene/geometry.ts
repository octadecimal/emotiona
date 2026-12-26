import {
  reelGrid,
  type Box,
  type ReelGrid,
} from "mechanaria-engine-core/systems/frontend/stage";
import type { Placement, Scene, SceneElement } from "./read-scene.ts";

/** x' = a·x + c·y + tx, and y' = b·x + d·y + ty. */
interface Matrix {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly tx: number;
  readonly ty: number;
}

/** What an element is at rest, in its own coordinates. */
export interface RestBox {
  /** What it covers. Glow and shadow do not count. */
  readonly own: Box;
  /** The reel area of the scene. */
  readonly grid: ReelGrid;
}

/** Measures every element of a scene, by id. */
export function restBoxes(scene: Scene): ReadonlyMap<string, RestBox> {
  const measured = new Map<string, { own: Box; toScene: Matrix }>();
  const { opening, columns, rows } = scene.grid;
  // The opening is where the reel area shows it when nothing is moved. So this is in
  // the coordinates of the reel area, wherever the scene puts it.
  const reels = reelGrid(
    {
      ...opening,
      x: opening.x - scene.origin.x,
      y: opening.y - scene.origin.y,
    },
    columns,
    rows,
  );
  let reelsToScene: Matrix | undefined;
  const measure = (element: SceneElement, parent: Matrix): Box | undefined => {
    const { id, kind, image, children, placement } = element;
    const toParent = matrixOf(placement);
    const toScene = multiply(parent, toParent);
    const inside = children.flatMap((child) => measure(child, toScene) ?? []);
    if (kind === "reels") reelsToScene = toScene;
    const own =
      kind === "reels" ? reels.opening : (image?.box ?? around(inside));
    measured.set(id, { own, toScene });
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

  const gridIn = (toScene: Matrix): ReelGrid => {
    if (!reelsToScene || toScene === reelsToScene) return reels;
    const fromReels = multiply(inverse(toScene), reelsToScene);
    const seen = (box: Box) => boxThrough(fromReels, box);
    return {
      ...reels,
      opening: seen(reels.opening),
      cells: reels.cells.map((reel) => reel.map(seen)),
    };
  };
  return new Map(
    [...measured].map(([id, { own, toScene }]) => [
      id,
      { own, grid: gridIn(toScene) },
    ]),
  );
}

function inverse({ a, b, c, d, tx, ty }: Matrix): Matrix {
  const size = a * d - b * c;
  return {
    a: d / size,
    b: -b / size,
    c: -c / size,
    d: a / size,
    tx: (c * ty - d * tx) / size,
    ty: (b * tx - a * ty) / size,
  };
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
