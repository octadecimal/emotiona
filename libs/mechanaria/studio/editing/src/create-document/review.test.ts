import { describe, expect, it } from "vitest";
import type { Saved } from "../storage/index.ts";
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
import { openWithAlias } from "./alias.test-support.ts";

const written = (standIn: Awaited<ReturnType<typeof open>>) =>
  standIn.studio.document.read().game.frontend.children["meter"];

describe("a save that fails after an undo back to what was saved", () => {
  it.each<[string, () => Promise<Saved>]>([
    [
      "refused",
      () => Promise.resolve({ saved: false, why: "refused", message: "No." }),
    ],
    ["not answered", () => Promise.reject(new Error("No server."))],
  ])("says saved when it is %s", async (_, answer) => {
    const standIn = await open();
    const { document } = standIn.studio;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    standIn.storage.save = () => gate.then(answer);
    document.run(setting(meter, "time", 100));
    const saving = document.save();

    document.undo();
    release();
    await saving;

    expect(document.read().file).toBe("saved");
    expect(document.read()).not.toHaveProperty("message");
  });
});

describe("a name that the group does not expose", () => {
  it("does not take over the row of the one that it does", async () => {
    const document = structuredClone(standInGame);
    Object.assign(document.frontend.children.meter.settings, {
      "counter.time": 100,
    });
    const { studio } = await open(document);

    expect(row(studio, "Meter", "time")).toMatchObject({
      changed: false,
      at: { link: meter, name: "time" },
    });
    expect(row(studio, "Counter", "time")?.changed).toBe(false);
  });
});

describe("an override that equals the standard", () => {
  it("is still a change that can be reverted", async () => {
    const document = structuredClone(standInGame);
    Object.assign(document.frontend.children.meter.settings, { time: 800 });
    const { studio } = await open(document);

    for (const title of ["Meter", "Counter"]) {
      expect(row(studio, title, "time")).toMatchObject({
        value: 800,
        standard: 800,
        changed: true,
      });
    }
  });
});

describe("a setting that a group shows under two names", () => {
  it.each([
    ["set to its standard", setting(meter, "delay", 800)],
    ["cleared", unset(meter, "delay")],
  ])("loses the entry that is written when %s", async (_, command) => {
    const standIn = await openWithAlias();
    const { document } = standIn.studio;

    expect(document.run(command)).toEqual([]);

    expect(written(standIn)).toMatchObject({ settings: { brightness: 3 } });
    expect(written(standIn)).not.toHaveProperty("settings.time");
  });

  it("changes the entry that is written", async () => {
    const standIn = await openWithAlias();

    expect(standIn.studio.document.run(setting(meter, "delay", 100))).toEqual(
      [],
    );

    expect(written(standIn)).toMatchObject({ settings: { time: 100 } });
    expect(written(standIn)).not.toHaveProperty("settings.delay");
  });
});

describe("a reference set to what the library itself sets", () => {
  it("removes the override", async () => {
    const standIn = await open();
    const { document } = standIn.studio;
    const tick = (sound: string) =>
      ({
        command: "set-reference",
        at: { link: meter, name: "counter.tick" },
        target: { sound },
      }) as const;
    document.run(tick("ping"));
    expect(reference(standIn.studio, "Counter", "tick")?.from).toBe("game");

    expect(document.run(tick("tick"))).toEqual([]);

    expect(reference(standIn.studio, "Counter", "tick")?.from).toBe("library");
    expect(await saved(standIn)).toBe(JSON.stringify(standInGame));
  });

  it("writes nothing when there is no override", async () => {
    const { studio } = await open();

    expect(
      studio.document.run({
        command: "set-reference",
        at: { link: meter, name: "counter.tick" },
        target: { sound: "tick" },
      }),
    ).toEqual([]);

    expect(studio.document.read().canUndo).toBe(false);
  });

  it("is not the same as an element that was only found by its name", async () => {
    const { studio } = await open();
    studio.document.run(unpoint(button, "face"));

    studio.document.run(point(button, "face", "button-face"));

    expect(reference(studio, "Button", "face")?.from).toBe("game");
  });
});
