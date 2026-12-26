import { jsonSchema } from "mechanaria-engine-core/contract";
import { describe, expect, it } from "vitest";
import { openStudio } from "../open-studio/index.ts";
import { openStandIn } from "../stand-in/index.ts";
import { createStore } from "../store/index.ts";
import { row, saved, setting, unset } from "./document.test-support.ts";
import {
  pocketLines,
  pocketMath,
  pocketScenes,
  pocketWorld,
} from "./samples.test-support.ts";

async function openSample(file = pocketLines) {
  // The stand-in's preview, storage and sounds, with the engine's game.
  const parts = await openStandIn();
  parts.storage.file = file;
  const opened = await openStudio({
    storage: parts.storage,
    preview: parts.preview,
    sounds: parts.sounds,
    scenes: createStore(pocketScenes),
    rounds: [],
    math: pocketMath,
    world: pocketWorld,
    canOpen: () => true,
  });
  if (!opened.ok) throw new Error(JSON.stringify(opened.problems));
  return { ...parts, studio: opened.value };
}

const reelSet = "frontend/children/reelSet";
const original = JSON.stringify(pocketLines);

describe("the engine's Pocket Lines sample", () => {
  it.each([
    ["cleared", unset(reelSet, "stagger")],
    ["set to its standard", undefined],
  ])("loses the last override of a link when %s", async (_, command) => {
    const sample = await openSample();
    const { studio } = sample;
    const standard = row(studio, "Reel set", "stagger")?.standard;
    expect(standard).not.toBe(140);

    expect(
      studio.document.run(
        command ?? setting(reelSet, "stagger", standard ?? 0),
      ),
    ).toEqual([]);

    const link = await saved(sample);
    expect(link).toContain(
      '"reelSet":{"library":"mechanaria-reel-set-frontend","version":"0.1.0","references":',
    );
    studio.document.undo();
    expect(await saved(sample)).toBe(original);
  });

  it("opens and takes a good change although it has an error already", async () => {
    const ofOtherMath = original.replace(
      /(?<="identity":")\w+/,
      "0".repeat(64),
    );
    const { studio } = await openSample(
      jsonSchema.parse(JSON.parse(ofOtherMath)),
    );
    const errors = studio.document.read().reading.errors;
    expect(errors.map(({ at }) => at)).toEqual(["math/identity"]);

    expect(studio.document.run(setting(reelSet, "stagger", 100))).toEqual([]);
    expect(studio.document.read().reading.errors).toEqual(errors);
  });
});
