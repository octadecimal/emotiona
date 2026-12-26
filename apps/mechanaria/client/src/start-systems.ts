import { mustPass, check } from "mechanaria-engine-core/contract";
import { assetManifestSchema } from "mechanaria-engine-core/systems/frontend/assets";
import type {
  SceneSounds,
  SoundBank,
} from "mechanaria-engine-core/systems/frontend/audio";
import { readScene } from "mechanaria-engine-frontend/scene";
import { createAssets } from "mechanaria-engine-frontend/systems/assets";
import { createAudio } from "mechanaria-engine-frontend/systems/audio";
import { createClock } from "mechanaria-engine-frontend/systems/clock";
import { createInput } from "mechanaria-engine-frontend/systems/input";
import { createStage } from "mechanaria-engine-frontend/systems/stage";
import manifest from "mechanaria-pocket-lines/assets/manifest.json" with { type: "json" };
import pocketTable from "mechanaria-pocket-lines/scene/pocket-table.json" with { type: "json" };

/** The scenes of the game, by id. */
export const scenes = { "pocket-table": readScene(pocketTable) };

/** Loads the game's files, and starts the systems of the page. */
export async function startSystems(
  page: Document,
  sounds: { readonly bank: SoundBank; readonly scenes: SceneSounds } = {
    bank: {},
    scenes: {},
  },
) {
  const canvas = page.querySelector("canvas");
  const progress = page.querySelector("progress");
  if (!canvas || !progress) throw new Error("The page has no canvas.");
  const clock = createClock();
  const assets = createAssets(
    mustPass("The asset manifest", check(assetManifestSchema, manifest)),
    // Vite serves the game's assets folder beside the page.
    page.baseURI,
  );
  const stopShowing = clock.system.eachFrame(() => {
    progress.value = assets.running.read("progress") as number;
  });
  try {
    await assets.load();
    const stage = await createStage({
      canvas,
      clock: clock.system,
      assets: assets.system,
      scenes,
      onStage: Object.keys(scenes),
    });
    const audio = await createAudio({
      ...sounds,
      page,
      assets: assets.system,
      stage,
      report: (failure) => console.error(failure),
    });
    const input = createInput({ canvas, stage });
    return { stage, assets, audio, clock, input };
  } catch (error) {
    const message = page.createElement("p");
    message.role = "alert";
    message.textContent = `The game cannot start. ${error instanceof Error ? error.message : String(error)}`;
    canvas.after(message);
    throw error;
  } finally {
    stopShowing();
    progress.remove();
  }
}
