// The demo scene twice, under two ids. The test drives the stage from outside.
import { createAssets } from "mechanaria-engine-frontend/systems/assets";
import { createClock } from "mechanaria-engine-frontend/systems/clock";
import {
  createStage,
  type PageStage,
} from "mechanaria-engine-frontend/systems/stage";
import manifest from "mechanaria-pocket-lines/assets/manifest.json" with { type: "json" };
import { scenes } from "../../src/start-systems.ts";

declare global {
  interface Window {
    stage: PageStage;
  }
}

const canvas = document.querySelector("canvas");
if (!canvas) throw new Error("The page has no canvas.");
const clock = createClock().system;
const assets = createAssets(manifest, new URL("/", location.href).href);
await assets.load();
const scene = scenes["pocket-table"];
window.stage = await createStage({
  canvas,
  clock,
  assets: assets.system,
  scenes: { first: scene, second: scene },
  onStage: ["first", "second"],
});
document.title = "Ready";
