import { describe, expect, it } from "vitest";
import { openStudio } from "../open-studio/index.ts";
import {
  openStandIn,
  standInGame,
  standInMath,
  standInScenes,
  standInWorld,
} from "../stand-in/index.ts";
import { createStore } from "../store/index.ts";
import {
  button,
  meter,
  node,
  nodes,
  open,
  reference,
  row,
} from "./document.test-support.ts";

describe("the reading", () => {
  it("has a tree of the game, its modules and its groups", async () => {
    const { studio } = await open();
    const { top } = studio.document.read().reading;

    expect(
      nodes(top).map(({ path, kind, title, inside }) => [
        path,
        kind,
        title,
        inside,
      ]),
    ).toEqual([
      ["frontend", "game", "Stand-in", false],
      ["frontend/children/meter/", "group", "Meter", false],
      ["frontend/children/meter//children/lamp/", "module", "Lamp", true],
      ["frontend/children/meter//children/counter/", "module", "Counter", true],
      ["frontend/children/button/", "module", "Button", false],
    ]);
    expect(node(studio, "Meter")).toMatchObject({
      about: "A lamp and a counter.",
      library: { name: "stand-in-meter", version: "1.0.0" },
      drawnByCode: [],
    });
    expect(node(studio, "Lamp").drawnByCode).toHaveLength(1);
  });

  it("has every model field, the engine's too", async () => {
    const { studio } = await open();

    expect(studio.document.read().reading.fields).toHaveProperty(["shown.win"]);
  });

  it("says where a setting can be set", async () => {
    const { studio } = await open();

    expect(row(studio, "Meter", "brightness")).toMatchObject({
      value: 3,
      standard: 1,
      changed: true,
      at: { link: meter, name: "brightness" },
    });
    expect(row(studio, "Button", "label")).toMatchObject({
      value: "Spin",
      standard: "Go",
      at: { link: button, name: "label" },
    });
    // Inside a linked group a setting is read-only.
    expect(row(studio, "Lamp", "brightness")).toMatchObject({
      value: 3,
      standard: 1,
      changed: true,
    });
    expect(row(studio, "Lamp", "brightness")).not.toHaveProperty("at");
    expect(row(studio, "Lamp", "color")).toMatchObject({
      value: "green",
      standard: "green",
      changed: false,
    });
  });

  it("says where each reference comes from, and where to set it", async () => {
    const { studio } = await open();

    expect(reference(studio, "Lamp", "root")).toMatchObject({
      from: "game",
      at: { link: meter, name: "lamp.root" },
    });
    expect(reference(studio, "Lamp", "glow")).toMatchObject({
      from: "name",
      target: { element: "lamp-glow" },
      at: { link: meter, name: "lamp.glow" },
    });
    expect(reference(studio, "Meter", "lamp.glow")).toEqual({
      ...reference(studio, "Lamp", "glow"),
      name: "lamp.glow",
    });
    expect(reference(studio, "Button", "face")).toMatchObject({
      from: "name",
      at: { link: button, name: "face" },
    });
  });

  it("tells what a library sets from what the game sets", async () => {
    const { studio } = await open();

    expect(reference(studio, "Counter", "tick")).toMatchObject({
      from: "library",
      target: { sound: "tick" },
      at: { link: meter, name: "counter.tick" },
    });
  });

  it("places the orchestrations of a group where the check of the game does", async () => {
    const { studio } = await open();

    expect(node(studio, "Stand-in").orchestrations).toEqual([
      { at: "frontend/orchestrations/started", title: "Round started" },
      { at: "frontend/orchestrations/completed", title: "Round completed" },
    ]);
  });

  it("reads the links inside a group of the game's own", async () => {
    const document = structuredClone(standInGame);
    // A module that stands alone, in a group of the game's own.
    Object.assign(document.frontend.children, {
      own: {
        title: "Own",
        group: {
          children: {
            lamp: { library: "stand-in-lamp", version: "1.0.0" },
          },
        },
      },
    });
    const { studio } = await open(document);

    expect(node(studio, "Own")).toMatchObject({ kind: "group", inside: false });
    expect(reference(studio, "Own", "lamp.sound")).toMatchObject({
      from: "unset",
      at: { link: "frontend/children/own/group/children/lamp", name: "sound" },
    });
  });

  it("is worked out again when a scene changes", async () => {
    const parts = await openStandIn();
    const scenes = createStore(standInScenes);
    const opened = await openStudio({
      storage: parts.storage,
      preview: parts.preview,
      sounds: parts.sounds,
      scenes,
      rounds: [],
      math: standInMath,
      world: standInWorld,
      canOpen: () => true,
    });
    if (!opened.ok) throw new Error("It did not open.");
    const { document } = opened.value;
    expect(document.read().reading.errors).toEqual([]);

    scenes.set({});

    expect(document.read().reading.errors).not.toEqual([]);
  });
});

describe("opening", () => {
  const broken = async (file: () => Promise<never> | undefined) => {
    const parts = await openStandIn();
    const failing = file();
    return openStudio({
      storage: {
        open: () => failing ?? Promise.resolve({ document: {}, version: "1" }),
        save: (next, version) => parts.storage.save(next, version),
      },
      preview: parts.preview,
      sounds: parts.sounds,
      scenes: createStore(standInScenes),
      rounds: [],
      math: standInMath,
      world: standInWorld,
      canOpen: () => true,
    });
  };

  it("gives the reason when the file cannot be read", async () => {
    expect(
      await broken(() => Promise.reject(new Error("No such file."))),
    ).toEqual({
      ok: false,
      problems: [{ rule: "schema", at: "", message: "No such file." }],
    });
  });

  it("gives the reasons when the file is no game", async () => {
    expect(await broken(() => undefined)).toMatchObject({ ok: false });
  });
});
