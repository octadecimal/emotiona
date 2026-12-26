import type { Box, Shape } from "mechanaria-engine-core/systems/frontend/stage";

// The placeholder look, until Scenaria has symbol art. It comes from the symbol's id
// alone, so any math's symbols can be shown and none is known here.

const colors = [
  "#8fd18a",
  "#8fc4ff",
  "#ff9a8f",
  "#d3a6ff",
  "#ffb067",
  "#7fe0d4",
  "#ffd35c",
];
const forms: readonly ((box: Box) => Shape)[] = [
  (box) => ({ shape: "ellipse", ...box }),
  (box) => ({ shape: "rectangle", corner: box.width / 6, ...box }),
  // An octagon.
  ({ x, y, width, height }) => ({
    shape: "polygon",
    points: [
      [0.3, 0],
      [0.7, 0],
      [1, 0.3],
      [1, 0.7],
      [0.7, 1],
      [0.3, 1],
      [0, 0.7],
      [0, 0.3],
    ].map(([right = 0, down = 0]) => ({
      x: x + width * right,
      y: y + height * down,
    })),
  }),
];

/** The color of the id on a symbol. */
export const ink = "#14202b";

/** A simple shape in a cell. Two ids may share it, so the id is written on it too. */
export function symbolShape(id: string, cell: Box): Shape {
  const number = [...id].reduce(
    (sum, letter) => (sum * 33 + (letter.codePointAt(0) ?? 0)) % 1_000_003,
    0,
  );
  const form = forms[number % forms.length] ?? forms[0];
  if (!form) throw new Error("There is no form for a symbol.");
  const fill = colors[number % colors.length] ?? ink;
  return { ...form(inside(cell, 0.8)), fill };
}

/** A place that has no symbol yet. */
export function emptyShape(cell: Box): Shape {
  const box = inside(cell, 0.8);
  return {
    shape: "rectangle",
    corner: box.width / 6,
    ...box,
    fill: "#ffffff",
    opacity: 0.07,
  };
}

/** The middle of a box, at a share of its size. */
export function inside({ x, y, width, height }: Box, share: number): Box {
  return {
    x: x + (width * (1 - share)) / 2,
    y: y + (height * (1 - share)) / 2,
    width: width * share,
    height: height * share,
  };
}
