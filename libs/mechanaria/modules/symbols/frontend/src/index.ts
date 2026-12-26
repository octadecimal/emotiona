import {
  createRunning,
  defineModule,
  type Json,
} from "mechanaria-engine-core/contract";
import {
  stage,
  type StageElement,
} from "mechanaria-engine-core/systems/frontend/stage";
import descriptor from "./descriptor.json" with { type: "json" };
import { emptyShape, ink, inside, symbolShape } from "./look.ts";

export const symbols = defineModule(descriptor, (context, descriptor) => {
  const field = context.settings["grid"] as string;
  const cells = context.system(stage).element(context.references["cells"]);
  const show = cells ? symbolsOn(cells) : () => {};
  const draw = () => show(context.model.read(field));
  draw();
  context.model.subscribe([field], draw);
  return createRunning(descriptor, () => ({ triggers: {}, snap: draw }));
});

/** Attaches to each reel what shows its symbols, and returns how to show a grid. */
function symbolsOn(area: StageElement): (grid: Json) => void {
  const { opening, rows, cells } = area.grid;
  const strips = cells.map((own, column) => {
    const part = area.reel(column);
    // The same symbols once more above, so that a reel can move down by up to its
    // length and start over, and look endless.
    const boxes = [
      ...own,
      ...own.map((cell) => ({ ...cell, y: cell.y - opening.height })),
    ];
    const drawing = part.attachDrawing();
    const words = boxes.map((cell) =>
      part.attachText({
        size: cell.height / 5,
        color: ink,
        within: inside(cell, 0.66),
      }),
    );
    /** Shows no symbol where there is none, as in an empty reel. */
    return (ids: readonly string[]) => {
      const idAt = (place: number) => ids[place % rows];
      drawing.draw(
        boxes.map((cell, place) => {
          const id = idAt(place);
          return id === undefined ? emptyShape(cell) : symbolShape(id, cell);
        }),
      );
      for (const [place, word] of words.entries()) {
        word.write(idAt(place) ?? "");
      }
    };
  });

  return (grid) => {
    const { reels, problem } = readGrid(grid, strips.length, rows);
    for (const [column, show] of strips.entries()) show(reels[column] ?? []);
    if (problem) throw new Error(`The symbols cannot be shown. ${problem}`);
  };
}

interface ReadGrid {
  /** Empty when there is a problem, so that nothing is shown by half. */
  readonly reels: readonly (readonly string[])[];
  readonly problem?: string;
}

/** The symbols of each reel, from the top. An empty grid is one that is not known yet. */
function readGrid(grid: Json, columns: number, rows: number): ReadGrid {
  const refuse = (problem: string) => ({ reels: [], problem });
  if (!Array.isArray(grid)) return refuse("The grid is no list of reels.");
  if (grid.length === 0) return { reels: [] };
  if (grid.length !== columns) {
    return refuse(
      `The grid has ${count(grid.length, "reel")}, and the scene has ${columns}.`,
    );
  }
  const reels: string[][] = [];
  for (const [column, reel] of (grid as readonly Json[]).entries()) {
    const ids = Array.isArray(reel) ? (reel as readonly Json[]) : [];
    const symbols = ids.filter((id) => typeof id === "string");
    if (symbols.length !== rows || ids.length !== rows) {
      return refuse(
        `In the grid, reel ${column} does not have ${count(rows, "symbol")}.`,
      );
    }
    reels.push(symbols);
  }
  return { reels };
}

const count = (number: number, what: string) =>
  `${number} ${what}${number === 1 ? "" : "s"}`;
