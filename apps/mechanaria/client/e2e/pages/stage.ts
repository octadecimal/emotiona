// The demo scene twice, under two ids, and once with its reel area moved and at half
// its size. The test drives the stage from outside.
import { readScene } from "mechanaria-engine-frontend/scene";
import type { Assets } from "mechanaria-engine-core/systems/frontend/assets";
import { createAssets } from "mechanaria-engine-frontend/systems/assets";
import { createClock } from "mechanaria-engine-frontend/systems/clock";
import {
  createStage,
  type PageStage,
  type StageOptions,
} from "mechanaria-engine-frontend/systems/stage";
import manifest from "mechanaria-pocket-lines/assets/manifest.json" with { type: "json" };
import pocketTable from "mechanaria-pocket-lines/scene/pocket-table.json" with { type: "json" };
import { scenes } from "../../src/start-systems.ts";

declare global {
  interface Window {
    stage: PageStage;
    stageDraws: number;
    openStage: (
      canvas: HTMLCanvasElement,
      change?: Partial<StageOptions>,
    ) => Promise<PageStage>;
    images: Assets;
  }
}

const canvas = document.querySelector("canvas");
if (!canvas) throw new Error("The page has no canvas.");
const clock = createClock().system;
const assets = createAssets(manifest, new URL("/", location.href).href);
await assets.load();
const scene = scenes["pocket-table"];
const moved = structuredClone(pocketTable);
const { placements } = moved.layouts.landscape;
placements["reel-area"].position = { x: 50, y: 20 };
Object.assign(placements["reel-cells"], { scaleX: 0.5, scaleY: 0.5 });
const turned = structuredClone(moved);
Object.assign(turned.layouts.landscape.placements["reel-area"], {
  position: { x: 450, y: 20 },
  rotation: Math.PI / 2,
});

window.images = assets.system;
window.openStage = (canvas, change) =>
  createStage({
    canvas,
    clock,
    assets: assets.system,
    scenes: {
      first: scene,
      second: scene,
      moved: readScene(moved),
      turned: readScene(turned),
    },
    onStage: ["first", "second"],
    ...change,
  });
window.stageDraws = 0;
window.stage = await window.openStage(canvas, {
  afterDraw: () => {
    window.stageDraws += 1;
  },
});
document.title = "Ready";
