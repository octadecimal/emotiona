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
import { elementFinder, reelOf } from "./find.ts";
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
      system: { element: elementFinder(built) },
      clock,
      scenes: Object.keys(scenes),
      onStage,
      arrange() {},
      rest() {
        for (const elements of built.values()) {
          for (const element of elements.values()) element.toRest();
        }
      },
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
  pose: Pose;
  readonly #atRest: Pose;

  constructor(rest: Box, visible = true) {
    this.rest = rest;
    this.pose = this.#atRest = { x: 0, y: 0, opacity: 1, visible };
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
  toRest() {
    this.pose = this.#atRest;
  }
  attachText(look: TextLook): TextNode {
    const node = {
      write: (text: string) => void this.attached.set(node, { look, text }),
      remove: () => void this.attached.delete(node),
    };
    node.write("");
    return node;
  }
  attachDrawing(): DrawingNode {
    const node = {
      draw: (shapes: readonly Shape[]) =>
        void this.attached.set(node, { shapes }),
      remove: () => void this.attached.delete(node),
    };
    node.draw([]);
    return node;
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
  override toRest() {
    super.toRest();
    for (const reel of this.#reels) reel.toRest();
  }
}
