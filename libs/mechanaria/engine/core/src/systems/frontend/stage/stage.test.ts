import { expect, it } from "vitest";
import type { Data } from "../../../contract/index.ts";
import { samplesIn } from "../../../document/samples.test-support.ts";
import { systemDescriptorSchema } from "../../../contract/index.ts";
import { createStandInClock } from "../../clock/index.ts";
import { createStandInStage, stage } from "./index.ts";

const button = { scene: "table", element: "button" };
const cells = { scene: "table", element: "cells" };

function setUp() {
  const clock = createStandInClock();
  const table = {
    elements: {
      button: { x: 100, y: 200, width: 80, height: 40 },
      cells: { x: 0, y: 0, width: 300, height: 150 },
      note: { x: 0, y: 0, width: 10, height: 10, visible: false },
    },
    reels: {
      element: "cells",
      opening: { x: 0, y: 0, width: 300, height: 150 },
      columns: 3,
      rows: 2,
    },
  };
  const standIn = createStandInStage(clock.system, { table, end: table }, [
    "table",
  ]);
  const heard: [string, Data][] = [];
  standIn.running.listen((event, data) => heard.push([event, data]));
  const pose = () => standIn.system.element(button).pose;
  return { clock, ...standIn, standIn, heard, pose };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

it("uses its own descriptor as its sample", () => {
  const sample = samplesIn("valid/frontend/systems").find(
    ({ name }) => name === "stage",
  );
  expect(systemDescriptorSchema.parse(sample?.json)).toEqual(stage.descriptor);
});

it("moves an element over time, and says when it is there", async () => {
  const { clock, running, heard, pose } = setUp();
  const moved = running.call("move", {
    element: button,
    x: 40,
    y: -20,
    ms: 160,
  });
  clock.advance(80);
  expect(pose()).toMatchObject({ x: 20, y: -10 });
  await settle();
  expect(heard).toEqual([]);
  clock.advance(80);
  await expect(moved).resolves.toEqual({ element: button });
  expect(pose()).toMatchObject({ x: 40, y: -20 });
  expect(heard).toEqual([["moved", { element: button }]]);
  expect(clock.waiting()).toBe(0);
});

it("moves, fades, hides and shows at once when no time is given", async () => {
  const { running, pose } = setUp();
  await running.call("move", { element: button, x: 5, y: 6 });
  await running.call("fade", { element: button, to: 0.25 });
  await running.call("hide", { element: button });
  expect(pose()).toEqual({ x: 5, y: 6, opacity: 0.25, visible: false });
  await running.call("show", { element: button });
  expect(pose().visible).toBe(true);
});

it("ends a motion when another takes its place", async () => {
  const { clock, running, pose } = setUp();
  const first = running.call("move", {
    element: button,
    x: 100,
    y: 0,
    ms: 160,
  });
  const faded = running.call("fade", { element: button, to: 0, ms: 160 });
  clock.advance(80);
  const second = running.call("move", { element: button, x: 0, y: 0, ms: 160 });
  await first;
  expect(pose()).toMatchObject({ x: 50, opacity: 0.5 });
  clock.advance(80);
  expect(pose()).toMatchObject({ x: 25, opacity: 0 });
  await faded;
  clock.advance(80);
  await second;
  expect(pose()).toMatchObject({ x: 0 });
});

it("returns everything to rest on a snap, and cuts motions short", async () => {
  const { clock, running, system, heard, pose } = setUp();
  const note = system.element({ scene: "table", element: "note" });
  note.show(true);
  system.element(cells).reel(1).move(0, 30);
  void running.call("move", { element: button, x: 100, y: 0, ms: 160 });
  await running.call("hide", { element: button });
  clock.advance(80);
  running.snap();
  const rest = { x: 0, y: 0, opacity: 1, visible: true };
  expect(pose()).toEqual(rest);
  expect(note.pose).toEqual({ ...rest, visible: false });
  expect(system.element(cells).reel(1).pose).toEqual(rest);
  clock.advance(1000);
  await settle();
  expect(pose()).toEqual(rest);
  expect(heard.map(([event]) => event)).toEqual(["elementHidden"]);
  expect(clock.waiting()).toBe(0);
});

it("keeps the scenes in order, front first", async () => {
  const { running } = setUp();
  const scenes = () => running.read("scenes");
  expect(scenes()).toEqual(["table"]);
  await running.call("bringOn", { scene: "end" });
  expect(scenes()).toEqual(["end", "table"]);
  await running.call("reorder", { scene: "end", position: 1 });
  expect(scenes()).toEqual(["table", "end"]);
  running.snap();
  expect(scenes()).toEqual(["table", "end"]);
  await running.call("takeOff", { scene: "table" });
  await running.call("bringOn", { scene: "table", position: 1 });
  expect(scenes()).toEqual(["end", "table"]);
});

it("refuses scenes and elements that are not there", async () => {
  const { running, system } = setUp();
  const call = (trigger: string, data: Data) => running.call(trigger, data);
  await expect(call("bringOn", { scene: "moon" })).rejects.toThrow("moon");
  await expect(call("bringOn", { scene: "table" })).rejects.toThrow("already");
  await expect(call("takeOff", { scene: "end" })).rejects.toThrow("not on");
  await expect(
    call("hide", { element: { scene: "table", element: "lamp" } }),
  ).rejects.toThrow("lamp");
  expect(system.element(undefined)).toBeUndefined();
  expect(() => system.element({ sound: "chime" })).toThrow("chime");
  expect(() => system.element(button).reel(0)).toThrow("button");
  expect(() => system.element(cells).reel(3)).toThrow("3");
});

it("gives each element its size, and the reel area in its own coordinates", () => {
  const { system } = setUp();
  const element = system.element(button);
  expect(element.rest).toEqual({ x: -40, y: -20, width: 80, height: 40 });
  // The middle of the button is at 140, 220.
  expect(element.grid.opening).toEqual({
    x: -140,
    y: -220,
    width: 300,
    height: 150,
  });
  expect(element.grid.cells.map((reel) => reel.length)).toEqual([2, 2, 2]);
  expect(element.grid.cells[2]?.[1]).toEqual({
    x: 60,
    y: -145,
    width: 100,
    height: 75,
  });
  expect(system.element(cells).reel(2).rest).toEqual({
    x: 50,
    y: -75,
    width: 100,
    height: 150,
  });
});

it("keeps what is attached to an element or a reel", () => {
  const { system, standIn } = setUp();
  const element = system.element(button);
  const text = element.attachText({ size: 20, color: "#ffffff" });
  const drawing = element.attachDrawing();
  text.write("Spin");
  drawing.draw([
    { shape: "ellipse", x: 0, y: 0, width: 9, height: 9, fill: "#ff0000" },
  ]);
  expect(standIn.attached(system.element(button))).toEqual([
    { look: { size: 20, color: "#ffffff" }, text: "Spin" },
    {
      shapes: [
        { shape: "ellipse", x: 0, y: 0, width: 9, height: 9, fill: "#ff0000" },
      ],
    },
  ]);
  text.remove();
  expect(standIn.attached(element)).toHaveLength(1);
  system.element(cells).reel(0).attachDrawing();
  expect(standIn.attached(system.element(cells).reel(0))).toHaveLength(1);
  expect(standIn.attached(system.element(cells))).toEqual([]);
});
