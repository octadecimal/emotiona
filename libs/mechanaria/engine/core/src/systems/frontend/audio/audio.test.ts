import { describe, expect, it } from "vitest";
import { systemDescriptorSchema } from "../../../contract/index.ts";
import { samplesIn } from "../../../document/samples.test-support.ts";
import { createStandInClock } from "../../clock/index.ts";
import { createStandInStage } from "../stage/index.ts";
import { audio, createStandInAudio } from "./index.ts";

const bank = {
  click: { kind: "effect", loops: false, volume: 1 },
  spin: { kind: "effect", loops: true, volume: 0.6 },
  jingle: { kind: "music", loops: false, volume: 1 },
  tune: { kind: "music", loops: true, volume: 0.5 },
} as const;

/** Every sound that does not loop takes a second. */
function open(onStage: readonly string[] = []) {
  const clock = createStandInClock();
  const stage = createStandInStage(
    clock.system,
    { table: { elements: {} }, bonus: { elements: {} } },
    onStage,
  );
  const sound = createStandInAudio(clock.system, bank, {
    stage: stage.running,
    scenes: {
      table: { plays: ["tune"] },
      bonus: { plays: ["tune", "jingle"] },
    },
  });
  const heard: unknown[] = [];
  sound.running.listen((event, data) => heard.push([event, data["sound"]]));
  return { ...sound, clock, stage: stage.running, heard };
}
/** Lets everything that waits for a promise go on. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

it("uses its own descriptor as its sample", () => {
  const sample = samplesIn("valid/frontend/systems").find(
    ({ name }) => name === "audio",
  );
  expect(systemDescriptorSchema.parse(sample?.json)).toEqual(audio.descriptor);
});

describe("a sound of a module", () => {
  it("plays to its end, also twice at once", () => {
    const { system, playing, clock } = open();
    const click = system.sound({ sound: "click" });
    click.play();
    clock.advance(500);
    click.play();
    expect(playing()).toEqual(["click", "click"]);
    clock.advance(500);
    expect(playing()).toEqual(["click"]);
    clock.advance(500);
    expect(playing()).toEqual([]);
    expect(clock.waiting()).toBe(0);
  });

  it("goes on until it is stopped when it loops, and is there once", () => {
    const { system, playing, clock } = open();
    const spin = system.sound({ sound: "spin" });
    spin.play();
    spin.play();
    clock.advance(60_000);
    expect(playing()).toEqual(["spin"]);
    spin.stop();
    spin.stop();
    expect(playing()).toEqual([]);
    spin.play();
    expect(playing()).toEqual(["spin"]);
  });

  it("is ended only by the one who has it", () => {
    const { system, running, playing } = open(["table"]);
    const mine = system.sound({ sound: "click" });
    const other = system.sound({ sound: "click" });
    mine.play();
    mine.play();
    other.play();
    void running.call("play", { sound: "click" });
    expect(playing()).toEqual(["tune", "click", "click", "click", "click"]);
    mine.stop();
    expect(playing()).toEqual(["tune", "click", "click"]);
    running.snap();
    expect(playing()).toEqual(["tune", "click"]);
    other.stop();
    expect(playing()).toEqual(["tune"]);
  });

  it("is skipped when the reference is not set, and must be in the bank", () => {
    const { system } = open();
    expect(system.sound(undefined)).toBeUndefined();
    expect(() => system.sound({ sound: "gong" })).toThrow('no sound "gong"');
    expect(() => system.sound({ scene: "table", element: "lamp" })).toThrow(
      "not a sound",
    );
  });
});

describe("a sound of an orchestration", () => {
  it("is finished when it ends, by itself or because it is stopped", async () => {
    const { running, clock, heard } = open();
    void running.call("play", { sound: "click" });
    void running.call("play", { sound: "spin" });
    clock.advance(1000);
    await settle();
    expect(heard).toEqual([["ended", "click"]]);
    expect(running.read("isPlaying", { sound: "spin" })).toBe(true);
    await running.call("stop", { sound: "spin" });
    await settle();
    expect(heard.slice(1)).toEqual(
      expect.arrayContaining([
        ["stopped", "spin"],
        ["ended", "spin"],
      ]),
    );
    expect(running.read("isPlaying", { sound: "spin" })).toBe(false);
  });

  it("is cut short by a snap, which says nothing", async () => {
    const { running, clock, heard, playing } = open();
    void running.call("play", { sound: "click" });
    void running.call("play", { sound: "spin" });
    running.snap();
    running.snap();
    expect(playing()).toEqual([]);
    clock.advance(5000);
    await settle();
    expect(heard).toEqual([]);
  });

  it("fails when the bank does not have it", async () => {
    const { running } = open();
    await expect(running.call("play", { sound: "gong" })).rejects.toThrow(
      "gong",
    );
    await expect(running.call("stop", { sound: "gong" })).rejects.toThrow(
      "gong",
    );
  });
});

describe("the sounds of the scenes on stage", () => {
  it("play while any scene that has them is on stage", async () => {
    const { stage, started, playing, clock } = open(["table"]);
    expect(playing()).toEqual(["tune"]);
    await stage.call("bringOn", { scene: "bonus" });
    expect(playing()).toEqual(["tune", "jingle"]);
    // It has come to its end, and a change on the stage does not start it again.
    clock.advance(1000);
    await stage.call("takeOff", { scene: "table" });
    expect(playing()).toEqual(["tune"]);
    await stage.call("takeOff", { scene: "bonus" });
    expect(playing()).toEqual([]);
    await stage.call("bringOn", { scene: "bonus" });
    expect(playing()).toEqual(["tune", "jingle"]);
    expect(started()).toEqual(["tune", "jingle", "tune", "jingle"]);
  });

  it("go on through a snap and a stop by an orchestration", async () => {
    const { running, playing } = open(["table"]);
    await running.call("stop", { sound: "tune" });
    running.snap();
    expect(playing()).toEqual(["tune"]);
  });
});

describe("a page that may not make a sound, before a press or while hidden", () => {
  it("drops effects, and starts later what loops and what the scenes play", async () => {
    const { system, running, heard, playing, started, allow, clock } = open([
      "bonus",
    ]);
    allow(false);
    clock.advance(1000);
    const before = started().length;
    system.sound({ sound: "click" }).play();
    const spin = system.sound({ sound: "spin" });
    spin.play();
    await running.call("play", { sound: "click" });
    expect(heard).toEqual([["ended", "click"]]);
    expect(playing()).toEqual([]);
    expect(running.read("isPlaying", { sound: "spin" })).toBe(false);
    expect(started()).toHaveLength(before);
    allow(true);
    expect(playing()).toEqual(["tune", "spin"]);
    spin.stop();
    expect(playing()).toEqual(["tune"]);
  });

  it("starts later what a scene plays once", async () => {
    const { stage, playing, allow } = open();
    allow(false);
    await stage.call("bringOn", { scene: "bonus" });
    expect(playing()).toEqual([]);
    allow(true);
    expect(playing()).toEqual(["tune", "jingle"]);
  });

  it("forgets a loop that is stopped before it could start", () => {
    const { system, running, playing, allow } = open();
    allow(false);
    const spin = system.sound({ sound: "spin" });
    spin.play();
    void running.call("play", { sound: "spin" });
    spin.stop();
    running.snap();
    allow(true);
    expect(playing()).toEqual([]);
  });
});

it("goes on without a sound that has no file", async () => {
  const { system, running, playing, heard } = createSilent();
  system.sound({ sound: "spin" }).play();
  await running.call("play", { sound: "spin" });
  expect(playing()).toEqual([]);
  expect(heard).toEqual(["ended"]);

  function createSilent() {
    const { system: clock } = createStandInClock();
    const sound = createStandInAudio(clock, bank, { missing: ["spin"] });
    const heard: string[] = [];
    sound.running.listen((event) => heard.push(event));
    return { ...sound, heard };
  }
});

it("lets go of everything when it stops, for good", async () => {
  const { system, stage, playing, stop, allow, clock } = open(["table"]);
  const spin = system.sound({ sound: "spin" });
  spin.play();
  stop();
  stop();
  allow(true);
  spin.play();
  system.sound({ sound: "click" }).play();
  await stage.call("bringOn", { scene: "bonus" });
  expect(playing()).toEqual([]);
  expect(clock.waiting()).toBe(0);
});

it("does not listen to the stage once it has stopped", () => {
  const { system: clock } = createStandInClock();
  const { running } = createStandInStage(clock, {});
  let listening = 0;
  const { stop } = createStandInAudio(clock, bank, {
    stage: {
      ...running,
      listen() {
        listening += 1;
        return () => (listening -= 1);
      },
    },
  });
  expect(listening).toBe(1);
  stop();
  expect(listening).toBe(0);
});
