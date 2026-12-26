import type { RunningSystem } from "../../../contract/index.ts";
import type { Clock } from "../../clock/index.ts";
import type {
  Box,
  DrawingNode,
  Pose,
  ReelGrid,
  Shape,
  Stage,
  StageElement,
  StagePart,
  TextLook,
  TextNode,
} from "./contract.ts";
import { reelBoxes, reelGrid } from "./grid.ts";
import { elementFinder, reelOf, removed } from "./find.ts";
import { runStage } from "./run-stage.ts";

/** An element as a box in its scene. The middle of the box is its own 0, 0. */
export type StandInElement = Box & { readonly visible?: boolean };

export interface StandInScene {
  readonly elements: Readonly<Record<string, StandInElement>>;
  readonly reels?: {
    /** The element that is the reel area. */
    readonly element: string;
    readonly opening: Box;
    readonly columns: number;
    readonly rows: number;
  };
}

/** A text node or a drawing node, as it is now. */
export type Attached =
  | { readonly look: TextLook; readonly text: string }
  | { readonly shapes: readonly Shape[] };

/** A stage for tests, which draws nothing and remembers everything. */
export interface StandInStage extends RunningSystem<Stage> {
  /** What code has attached to an element or a reel, from back to front. */
  attached(part: StagePart): readonly Attached[];
}

/** Every scene is on stage from the start, unless `onStage` says which. */
export function createStandInStage(
  clock: Clock,
  scenes: Readonly<Record<string, StandInScene>>,
  onStage: readonly string[] = Object.keys(scenes),
): StandInStage {
  const built = new Map(
    Object.entries(scenes).map(([id, { elements, reels }]) => [
      id,
      new Map(
        Object.entries(elements).map(([name, element]) => [
          name,
          new RecordedElement(name, element, reels),
        ]),
      ),
    ]),
  );
  return {
    ...runStage({
      element: elementFinder(built),
      clock,
      scenes: Object.keys(scenes),
      onStage,
      arrange() {},
    }),
    attached(part) {
      if (!(part instanceof RecordedPart)) {
        throw new Error("It is not a part of this stage.");
      }
      return [...part.attached.values()];
    },
  };
}

class RecordedPart implements StagePart {
  readonly rest: Box;
  readonly attached = new Map<object, Attached>();
  readonly visibleAtRest: boolean;
  pose: Pose;

  constructor(rest: Box, visible = true) {
    this.rest = rest;
    this.visibleAtRest = visible;
    this.pose = { x: 0, y: 0, opacity: 1, visible };
  }
  move(x: number, y: number) {
    this.pose = { ...this.pose, x, y };
  }
  fade(opacity: number) {
    this.pose = { ...this.pose, opacity };
  }
  show(visible: boolean) {
    this.pose = { ...this.pose, visible };
  }
  attachText(look: TextLook): TextNode {
    const { set, remove } = this.#attach("text", { look, text: "" });
    return { write: (text) => set({ look, text }), remove };
  }
  attachDrawing(): DrawingNode {
    const { set, remove } = this.#attach("drawing", { shapes: [] });
    return { draw: (shapes) => set({ shapes }), remove };
  }
  #attach(what: "text" | "drawing", start: Attached) {
    const node = {};
    this.attached.set(node, start);
    return {
      set: (now: Attached) => {
        if (!this.attached.has(node)) throw removed(what);
        this.attached.set(node, now);
      },
      remove: () => void this.attached.delete(node),
    };
  }
}

class RecordedElement extends RecordedPart implements StageElement {
  readonly grid: ReelGrid;
  readonly #name: string;
  readonly #reels: readonly RecordedPart[];

  constructor(
    name: string,
    { x, y, width, height, visible }: StandInElement,
    reels: StandInScene["reels"],
  ) {
    super({ x: -width / 2, y: -height / 2, width, height }, visible);
    this.#name = name;
    const { opening, columns, rows } = reels ?? {
      opening: { x: 0, y: 0, width: 0, height: 0 },
      columns: 0,
      rows: 0,
    };
    this.grid = reelGrid(
      {
        ...opening,
        x: opening.x - x - width / 2,
        y: opening.y - y - height / 2,
      },
      columns,
      rows,
    );
    this.#reels =
      reels?.element === name
        ? reelBoxes(this.grid).map((box) => new RecordedPart(box))
        : [];
  }
  reel(column: number) {
    return reelOf(this.#name, this.#reels, column);
  }
}
