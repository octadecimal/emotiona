import { readFileSync } from "node:fs";
import type { Data } from "mechanaria-engine-core/contract";
import { createModel } from "mechanaria-engine-core/model";
import { createStandInClock } from "mechanaria-engine-core/systems/clock";
import { createStandInAudio } from "mechanaria-engine-core/systems/frontend/audio";
import {
  createStandInStage,
  type Shape,
} from "mechanaria-engine-core/systems/frontend/stage";
import { describe, expect, it } from "vitest";
import json from "./descriptor.json" with { type: "json" };
import { winHighlight } from "./index.ts";

const cells = { scene: "table", element: "outlines" };
const chime = { sound: "chime" };

/** Cells of 100 by 100, on an element whose middle is the middle of the reel area. */
function open({
  time = 100,
  references = { cells, sound: chime },
}: {
  time?: number;
  references?: Record<string, typeof cells | typeof chime>;
} = {}) {
  const clock = createStandInClock();
  const stage = createStandInStage(clock.system, {
    table: {
      elements: { outlines: { x: 0, y: 0, width: 500, height: 300 } },
      reels: {
        element: "outlines",
        opening: { x: 0, y: 0, width: 500, height: 300 },
        columns: 5,
        rows: 3,
      },
    },
  });
  const audio = createStandInAudio(clock.system, {
    chime: { kind: "effect", loops: false, volume: 1 },
  });
  /** What moves the reel area, as the stage tells of it. */
  let moved = 0;
  const element = stage.system.element(cells);
  const seen = {
    attachDrawing: () => element.attachDrawing(),
    get grid() {
      const cells = element.grid.cells.map((reel) =>
        reel.map((cell) => ({ ...cell, x: cell.x + moved })),
      );
      return { ...element.grid, cells };
    },
  };
  const systems: Record<string, unknown> = {
    clock: clock.system,
    audio: audio.system,
    stage: {
      element: (reference: unknown) => (reference ? seen : undefined),
    },
  };
  const running = winHighlight.create({
    settings: { time },
    references,
    model: createModel({}).reader,
    word: (key) => key,
    system: ({ descriptor: { name } }) => systems[name] as never,
  });
  const heard: [string, Data][] = [];
  running.listen((event, data) => heard.push([event, data]));
  const shapes = (): readonly Shape[] => {
    const [first] = stage.attached(element);
    return first && "shapes" in first ? first.shapes : [];
  };
  return {
    clock,
    running,
    heard,
    shapes,
    playing: audio.playing,
    started: audio.started,
    moveReels: (by: number) => (moved = by),
    /** The reel and the row of each outline, by the middle of it. */
    marked: () =>
      shapes().map((shape) => {
        if (shape.shape !== "rectangle") throw new Error("It is no outline.");
        const { x, y, width, height } = shape;
        return [
          (x + width / 2 + 250 - 50) / 100,
          (y + height / 2 + 150 - 50) / 100,
        ];
      }),
    mark: (...positions: [number, number][]) =>
      running.call("mark", { positions }),
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve));

it("is described as its sample says", () => {
  const sample = new URL(
    "../../../../engine/core/schemas/samples/valid/frontend/modules/win-highlight.json",
    import.meta.url,
  );
  expect(json).toEqual(JSON.parse(readFileSync(sample, "utf8")));
});

describe("a mark", () => {
  it("is around each cell for its time, with its sound", async () => {
    const { mark, marked, shapes, clock, heard, playing } = open();
    void mark([0, 0], [1, 2], [4, 1]);
    expect(playing()).toEqual(["chime"]);
    clock.advance(48);
    expect(marked()).toEqual([
      [0, 0],
      [1, 2],
      [4, 1],
    ]);
    expect(shapes().map(({ opacity }) => opacity)).toEqual([1, 1, 1]);
    expect(heard).toEqual([]);
    clock.advance(100);
    await settle();
    expect(marked()).toEqual([]);
    expect(heard).toEqual([["marked", {}]]);
    // The sound rings out.
    expect(playing()).toEqual(["chime"]);
    clock.advance(1000);
    expect(clock.waiting()).toBe(0);
  });

  it("stays on its cells when the reel area moves", () => {
    const { mark, marked, moveReels, clock } = open();
    void mark([1, 1]);
    clock.advance(16);
    moveReels(200);
    clock.advance(16);
    expect(marked()).toEqual([[3, 1]]);
  });

  it("settles when another overtakes it", async () => {
    const { mark, marked, clock, heard, started } = open();
    void mark([0, 0]);
    clock.advance(48);
    void mark([1, 1]);
    await settle();
    expect(heard).toEqual([["marked", {}]]);
    clock.advance(16);
    expect(marked()).toEqual([[1, 1]]);
    clock.advance(100);
    await settle();
    expect(heard).toHaveLength(2);
    expect(started()).toEqual(["chime", "chime"]);
  });

  it("settles when it is cleared, with its sound", async () => {
    const { mark, marked, running, clock, heard, playing } = open();
    void mark([0, 0]);
    clock.advance(48);
    await running.call("clear");
    await settle();
    expect(marked()).toEqual([]);
    expect(playing()).toEqual([]);
    expect(clock.waiting()).toBe(0);
    expect(heard.map(([event]) => event).sort()).toEqual(["cleared", "marked"]);
  });

  it("shows nothing and is silent when it has no time", async () => {
    const { mark, clock, started } = open({ time: 0 });
    await mark([0, 0]);
    expect(clock.waiting()).toBe(0);
    expect(started()).toEqual([]);
  });

  it("fails on a cell that is not there, and leaves nothing behind", async () => {
    const { mark, marked, clock, started } = open();
    await expect(mark([0, 0], [5, 0])).rejects.toThrow("row 0 of reel 5");
    await expect(mark([0, 3])).rejects.toThrow("row 3 of reel 0");
    expect(marked()).toEqual([]);
    expect(clock.waiting()).toBe(0);
    expect(started()).toEqual([]);
  });
});

describe("a snap", () => {
  const steps = Array.from({ length: 15 }, (_, step) => step * 8);

  it.each(steps)("%i ms into a mark takes it away at once", async (ms) => {
    const { mark, marked, running, clock, heard, playing } = open();
    void mark([0, 0], [1, 0]);
    clock.advance(ms);
    running.snap();
    const isStill = () => {
      expect(marked()).toEqual([]);
      expect(playing()).toEqual([]);
      expect(clock.waiting()).toBe(0);
    };
    isStill();
    running.snap();
    clock.advance(1000);
    await settle();
    isStill();
    expect(heard).toEqual([]);
    void mark([2, 0]);
    clock.advance(48);
    expect(marked()).toEqual([[2, 0]]);
  });

  it("ends every sound that it started, and works before the first mark", () => {
    const { mark, running, clock, playing } = open();
    running.snap();
    void mark([0, 0]);
    clock.advance(200);
    void mark([1, 0]);
    expect(playing()).toEqual(["chime", "chime"]);
    running.snap();
    expect(playing()).toEqual([]);
  });
});

it("takes its time with nothing to draw on and no sound", async () => {
  const { mark, running, clock, heard } = open({ references: {} });
  void mark([0, 0]);
  clock.advance(48);
  running.snap();
  void mark([0, 0]);
  clock.advance(200);
  await settle();
  expect(heard).toEqual([["marked", {}]]);
});
