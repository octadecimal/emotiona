import { describe, expect, it } from "vitest";
import type { Command } from "../commands/index.ts";
import { standInGame } from "../stand-in/index.ts";
import {
  button,
  meter,
  open,
  point,
  reference,
  row,
  saved,
  setting,
  unpoint,
  unset,
} from "./document.test-support.ts";

const original = JSON.stringify(standInGame);

describe("each command, its undo and its redo", () => {
  it.each<[string, Command]>([
    ["a setting that is there", setting(meter, "brightness", 4)],
    ["a setting that is new", setting(meter, "time", 100)],
    ["the last setting of a link, cleared", unset(button, "label")],
    ["a setting cleared from among others", unset(meter, "brightness")],
    ["a reference that is there", point(meter, "counter.value", "lamp")],
    ["a reference that is new", point(meter, "lamp.glow", "spare")],
    ["a reference cleared", unpoint(meter, "lamp.sound")],
    ["a root cleared", unpoint(button, "root")],
  ])("gives back the same text: %s", async (_, command) => {
    const standIn = await open();
    const { document } = standIn.studio;

    expect(document.run(command)).toEqual([]);
    const changed = await saved(standIn);
    expect(changed).not.toBe(original);

    document.undo();
    expect(await saved(standIn)).toBe(original);

    document.redo();
    expect(await saved(standIn)).toBe(changed);
  });

  it("gives the storage the file with that change and nothing else", async () => {
    const standIn = await open();
    standIn.studio.document.run(setting(meter, "time", 100));

    const expected = structuredClone(standInGame);
    Object.assign(expected.frontend.children.meter.settings, { time: 100 });
    expect(await saved(standIn)).toBe(JSON.stringify(expected));
  });

  it("puts a removed entry and its list back where they were", async () => {
    const standIn = await open();
    const { document } = standIn.studio;
    document.run(setting(meter, "time", 100));
    const two = await saved(standIn);

    document.run(unset(meter, "brightness"));
    document.run(unset(meter, "time"));
    expect(await saved(standIn)).not.toContain('"settings":{"time"');

    document.undo();
    document.undo();
    expect(await saved(standIn)).toBe(two);
  });

  it("keeps a list that the file had empty", async () => {
    const document = structuredClone(standInGame);
    Object.assign(document.frontend.children.button, { settings: {} });
    const standIn = await open(document);

    standIn.studio.document.run(setting(button, "label", "Spin"));
    standIn.studio.document.undo();

    expect(await saved(standIn)).toBe(JSON.stringify(document));
  });

  it("removes the override when a value is put back to its standard", async () => {
    const standIn = await open();
    const { document } = standIn.studio;
    // The library group sets 800 inside. The module's own default is 500.
    expect(row(standIn.studio, "Meter", "time")).toMatchObject({
      value: 800,
      standard: 800,
      changed: false,
    });

    document.run(setting(meter, "time", 500));
    expect(row(standIn.studio, "Meter", "time")).toMatchObject({
      value: 500,
      standard: 800,
      changed: true,
    });

    document.run(setting(meter, "time", 800));
    expect(await saved(standIn)).toBe(original);
    document.undo();
    expect(row(standIn.studio, "Meter", "time")?.value).toBe(500);
  });

  it("does nothing for a change that changes nothing", async () => {
    const { studio } = await open();
    const before = studio.document.read();

    expect(studio.document.run(setting(meter, "brightness", 3))).toEqual([]);
    expect(studio.document.run(setting(meter, "time", 800))).toEqual([]);
    expect(studio.document.run(unset(meter, "time"))).toEqual([]);
    expect(studio.document.run(unpoint(button, "face"))).toEqual([]);
    expect(studio.document.run(point(meter, "counter.value", "spare"))).toEqual(
      [],
    );

    expect(studio.document.read()).toBe(before);
  });
});

describe("a command that brings an error", () => {
  it.each<[string, Command]>([
    ["a number outside its limits", setting(meter, "brightness", 9)],
    ["a value of the wrong type", setting(meter, "brightness", "high")],
    ["a number that is none", setting(meter, "time", Number.NaN)],
    ["an element that is not in the scene", point(button, "face", "nowhere")],
    ["an unknown name", setting(meter, "volume", 1)],
    ["an unknown reference", point(button, "shadow", "spare")],
    ["an element for a sound", point(button, "press", "spare")],
    ["a link that is not there", setting("frontend/children/none", "a", 1)],
    ["a link of the backend", setting("backend/children/wallet", "limit", 1)],
  ])("changes nothing and says why: %s", async (_, command) => {
    const { studio } = await open();
    const before = studio.document.read();

    expect(studio.document.run(command)).not.toEqual([]);

    expect(studio.document.read()).toBe(before);
  });

  it("is judged against the errors that were there already", async () => {
    const document = structuredClone(standInGame);
    document.frontend.children.button.references.root.element = "nowhere";
    const standIn = await open(document);
    const { studio } = standIn;
    expect(studio.document.read().reading.errors).toHaveLength(1);

    expect(studio.document.run(setting(meter, "brightness", 4))).toEqual([]);
    // Another missing element in the same place is another error.
    expect(
      studio.document.run(point(button, "root", "elsewhere")),
    ).toHaveLength(1);
    expect(studio.document.run(point(button, "root", "button"))).toEqual([]);
    expect(studio.document.read().reading.errors).toEqual([]);
  });
});

describe("a gesture", () => {
  it("is undone and redone as one", async () => {
    const standIn = await open();
    const { document } = standIn.studio;
    for (const value of [100, 200, 300]) {
      document.run(setting(meter, "time", value), "arrow");
    }
    const changed = await saved(standIn);
    // A save ends the gesture, so the next change is its own.
    document.run(setting(meter, "time", 400), "arrow");

    document.undo();
    expect(await saved(standIn)).toBe(changed);
    document.undo();
    expect(await saved(standIn)).toBe(original);
    expect(document.read().canUndo).toBe(false);
    document.redo();
    expect(await saved(standIn)).toBe(changed);
  });

  it("ends where another one begins", async () => {
    const { studio } = await open();
    studio.document.run(setting(meter, "time", 100), "one");
    studio.document.run(setting(meter, "time", 200), "two");

    studio.document.undo();

    expect(row(studio, "Meter", "time")?.value).toBe(100);
  });

  it("does not go on after an undo", async () => {
    const { studio } = await open();
    studio.document.run(setting(meter, "time", 100), "arrow");
    studio.document.run(setting(meter, "brightness", 4));
    studio.document.undo();
    studio.document.run(setting(meter, "time", 200), "arrow");

    studio.document.undo();

    expect(row(studio, "Meter", "time")?.value).toBe(100);
  });

  it("drops what could be redone", async () => {
    const { studio } = await open();
    studio.document.run(setting(meter, "time", 100));
    studio.document.undo();
    expect(studio.document.read().canRedo).toBe(true);

    studio.document.run(setting(meter, "time", 200));

    expect(studio.document.read().canRedo).toBe(false);
  });
});

describe("references", () => {
  it("adds a warning at a root that is cleared, and undo removes it", async () => {
    const { studio } = await open();
    const at = `${button}/references/root`;
    const warned = () =>
      studio.document
        .read()
        .reading.warnings.filter((warning) => warning.at === at);
    expect(warned()).toEqual([]);

    studio.document.run(unpoint(button, "root"));
    expect(warned()).toHaveLength(1);
    expect(reference(studio, "Button", "root")?.from).toBe("unset");

    studio.document.undo();
    expect(warned()).toEqual([]);
  });

  it("finds a part by its name again when it is cleared", async () => {
    const { studio } = await open();
    expect(reference(studio, "Counter", "value")).toMatchObject({
      target: { element: "spare" },
      from: "game",
    });

    studio.document.run(unpoint(meter, "counter.value"));

    expect(reference(studio, "Counter", "value")).toMatchObject({
      target: { element: "counter-value" },
      from: "name",
    });
  });
});

describe("picking what is set already", () => {
  it("leaves the file's own order and note", async () => {
    const document = structuredClone(standInGame);
    Object.assign(document.frontend.children.button.references, {
      root: { note: "Why.", element: "button", scene: "main" },
    });
    const { studio } = await open(document);

    expect(studio.document.run(point(button, "root", "button"))).toEqual([]);

    expect(studio.document.read().canUndo).toBe(false);
  });
});
