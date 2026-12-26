import { existsSync, readFileSync } from "node:fs";
import {
  mustPass,
  type Data,
  type Json,
} from "mechanaria-engine-core/contract";
import { checkGame } from "mechanaria-engine-core/document";
import { engineFields } from "mechanaria-engine-core/engine";
import { buildGraph } from "mechanaria-engine-core/graph";
import { createStandInClock } from "mechanaria-engine-core/systems/clock";
import { createStandInAudio } from "mechanaria-engine-core/systems/frontend/audio";
import { createStandInInput } from "mechanaria-engine-core/systems/frontend/input";
import { createStandInStage } from "mechanaria-engine-core/systems/frontend/stage";
import { describe, expect, it } from "vitest";
import { button } from "./index.ts";

const root = { scene: "table", element: "plus" };
const face = { scene: "table", element: "plus-face" };
const box = { x: 0, y: 0, width: 80, height: 80 };
const levels = ["100", "200", "500"];

/** One button in a game, between rounds. */
function open(
  settings: object = {},
  model: Record<string, Json> = {},
  references: object = { root },
) {
  const clock = createStandInClock();
  const input = createStandInInput();
  const stage = createStandInStage(clock.system, {
    table: { elements: { plus: box, "plus-face": box } },
  });
  const audio = createStandInAudio(clock.system, {
    click: { kind: "effect", loops: false, volume: 1 },
  });
  const game = {
    schemaVersion: 1,
    title: "Test",
    math: { identity: "0".repeat(64) },
    scenes: { table: { revision: "1" } },
    stage: ["table"],
    sounds: { click: { title: "Click", kind: "effect" } },
    text: { en: { button: "Go" }, de: { button: "Los" } },
    frontend: {
      children: {
        button: {
          library: "mechanaria-button-frontend",
          version: "0.1.0",
          settings,
          references,
        },
      },
    },
    backend: {},
  };
  const graph = mustPass(
    "The graph",
    buildGraph({
      game: mustPass("The game", checkGame(game)),
      side: "frontend",
      libraries: [button],
      systems: [clock, input, stage, audio],
      engineFields,
      scenes: {
        table: {
          elements: [
            {
              id: "plus",
              name: "plus",
              children: [{ id: "plus-face", name: "face", children: [] }],
            },
          ],
        },
      },
      report: (failure) => {
        throw failure;
      },
    }),
  );
  const set = (values: Record<string, Json>) => {
    for (const [field, value] of Object.entries(values)) {
      graph.model.write(field, value);
    }
  };
  const heard: [string, Data][] = [];
  graph.scope.targets["button"]?.running.listen((event, data) =>
    heard.push([event, data]),
  );
  set({ lifecycle: "idle", "session.language": "en", ...model });
  return {
    ...input,
    playing: audio.playing,
    set,
    model: graph.model.reader,
    heard,
    snap: () => graph.snap(),
    press: () => input.press(root),
    /** How it looks, and whether it says that it can be pressed. */
    look: () => {
      const { y, opacity } = stage.system.element(face).pose;
      const look =
        y > 0 && opacity === 1
          ? "pressed"
          : y === 0 && opacity === 1
            ? "at rest"
            : y === 0 && opacity > 0 && opacity < 0.6
              ? "off"
              : `at ${y}, ${opacity}`;
      return [look, input.buttons()[0]?.on];
    },
  };
}

const atRest = ["at rest", true];
const off = ["off", false];

it("equals its sample, and has the file of its sound", () => {
  const sample = new URL(
    "../../../../engine/core/schemas/samples/valid/frontend/modules/button.json",
    import.meta.url,
  );
  const mine = new URL("descriptor.json", import.meta.url);
  const json = (url: URL) => JSON.parse(readFileSync(url, "utf8")) as unknown;
  expect(json(sample)).toEqual(json(mine));
  const { file } = button.descriptor.template.sounds["press"] ?? {};
  expect(existsSync(new URL(`../${file}`, import.meta.url))).toBe(true);
});

describe("a plain button", () => {
  it("is down while it is held, and announces a press when it is let go", () => {
    const { look, hold, release, heard } = open();
    expect(look()).toEqual(atRest);
    hold(root);
    expect(look()).toEqual(["pressed", true]);
    expect(heard).toEqual([]);
    release(true);
    expect(look()).toEqual(atRest);
    expect(heard).toEqual([["pressed", {}]]);
  });

  it.each([
    ["idle", ["idle"]],
    ["idle-and-presenting", ["idle", "presenting"]],
  ])("with %s, is on only while the lifecycle says %j", (activeWhile, on) => {
    const { look, set, press, heard } = open({ activeWhile });
    for (const lifecycle of ["loading", "idle", "waiting", "presenting"]) {
      set({ lifecycle });
      expect(look()).toEqual(on.includes(lifecycle) ? atRest : off);
      press();
    }
    expect(heard).toHaveLength(on.length);
  });

  it("drops a press when the round that it meant to skip ends before it", () => {
    const { set, look, hold, release, heard } = open(
      { activeWhile: "idle-and-presenting" },
      { lifecycle: "presenting" },
    );
    hold(root);
    set({ lifecycle: "idle" });
    expect(look()).toEqual(atRest);
    release(true);
    expect(heard).toEqual([]);
  });

  it("asks the model again when it is pressed before it is drawn", () => {
    const { set, model, press, heard } = open();
    model.subscribe(["session.language"], () => {
      // The button hears of this only after this listener.
      set({ lifecycle: "waiting" });
      press();
    });
    set({ "session.language": "de" });
    expect(heard).toEqual([]);
  });

  it("clicks when it is pressed, and a snap ends the sound", () => {
    const press = { sound: "click" };
    const { hold, release, playing, snap } = open({}, {}, { root, press });
    hold(root);
    release(false);
    expect(playing()).toEqual([]);
    hold(root);
    release(true);
    expect(playing()).toEqual(["click"]);
    snap();
    expect(playing()).toEqual([]);
  });

  it("has its name in the player's language", () => {
    const { set, buttons } = open();
    expect(buttons()[0]?.name).toBe("Go");
    set({ "session.language": "de" });
    expect(buttons()[0]?.name).toBe("Los");
  });

  it("works without a face, and does nothing without a root", () => {
    const other = { scene: "table", element: "plus-face" };
    const faceless = open({}, {}, { root: other });
    faceless.hold(other);
    faceless.release(true);
    expect(faceless.heard).toEqual([["pressed", {}]]);
    expect(open({}, {}, {}).buttons()).toEqual([]);
  });
});

describe("a snap", () => {
  it("draws from the model at every step of a press, and the press is over", () => {
    for (const steps of [0, 1, 2]) {
      const { look, snap, hold, release, heard } = open();
      if (steps > 0) hold(root);
      if (steps > 1) release(true);
      const before = heard.length;
      snap();
      snap();
      expect(look()).toEqual(atRest);
      release(true);
      expect(heard).toHaveLength(before);
    }
  });

  it("draws the off state too", () => {
    const { look, snap } = open({}, { lifecycle: "waiting" });
    snap();
    expect(look()).toEqual(off);
  });
});

describe("a button that steps", () => {
  const steps = (chosen: string, betLevels: Json) =>
    ["previous", "next"].map((step) => {
      const { look, press, heard } = open(
        { step },
        { "chosen.bet": chosen, "rules.betLevels": betLevels },
      );
      heard.length = 0;
      press();
      return look()[1] ? heard[0]?.[1]["choice"] : "off";
    });

  it("carries the choice below or above, and is off at the end of the list", () => {
    expect(steps("200", levels)).toEqual(["100", "500"]);
    expect(steps("100", levels)).toEqual(["off", "200"]);
    expect(steps("500", levels)).toEqual(["200", "off"]);
  });

  it("compares amounts and not text", () => {
    expect(steps("200", ["50", "200", "1000"])).toEqual(["50", "1000"]);
  });

  it("goes to the nearest one from a choice that is none of them", () => {
    expect(steps("300", levels)).toEqual(["200", "500"]);
    expect(steps("0", levels)).toEqual(["off", "100"]);
    expect(steps("900", levels)).toEqual(["500", "off"]);
  });

  it("is off with nothing else to choose", () => {
    expect(steps("100", ["100"])).toEqual(["off", "off"]);
    expect(steps("100", [])).toEqual(["off", "off"]);
  });

  it("follows the choice and the lifecycle", () => {
    const { look, set } = open(
      { step: "next" },
      { "chosen.bet": "200", "rules.betLevels": levels },
    );
    set({ "chosen.bet": "500" });
    expect(look()).toEqual(off);
    set({ "chosen.bet": "100" });
    expect(look()).toEqual(atRest);
    set({ lifecycle: "presenting" });
    expect(look()).toEqual(off);
  });
});

describe("a choice that is lost", () => {
  const lost = (chosen: string, betLevels: Json, step = "next") => {
    const { heard, set } = open({ step }, { "chosen.bet": chosen });
    heard.length = 0;
    set({ "rules.betLevels": betLevels });
    return heard;
  };

  it("is announced with the nearest one below, or else the lowest", () => {
    expect(lost("0", levels)).toEqual([["choiceLost", { choice: "100" }]]);
    expect(lost("300", levels)).toEqual([["choiceLost", { choice: "200" }]]);
    expect(lost("900", levels)).toEqual([["choiceLost", { choice: "500" }]]);
  });

  it("is not announced while it is there, or while there are none", () => {
    expect(lost("200", levels)).toEqual([]);
    expect(lost("200", [])).toEqual([]);
    expect(lost("0", levels, "none")).toEqual([]);
  });

  it("is not announced by a snap", () => {
    const { heard, snap } = open(
      { step: "next" },
      { "rules.betLevels": levels },
    );
    heard.length = 0;
    snap();
    expect(heard).toEqual([]);
  });
});
