# The Pocket Lines scene

`pocket-table.json` is the demo's one scene. It is written by hand in Scenaria's format, `schemaVersion` 1. The art is a placeholder, drawn for this repository.

| File                      | Holds                                                                      |
| ------------------------- | -------------------------------------------------------------------------- |
| `pocket-table.json`       | The scene                                                                  |
| `art/*.svg`               | The source of each image                                                   |
| `../assets/images/*.png`  | The images, drawn from the SVG files at their own size                     |
| `../assets/manifest.json` | Which file holds each image and sound. The client loads only what it lists |
| `reference.png`           | The scene as Scenaria's own renderer draws it                              |

## Elements

A module finds a part by its name under the element that its `root` points to.

| Element                                         | Its parts, by name                                                    |
| ----------------------------------------------- | --------------------------------------------------------------------- |
| `reel-area`                                     | `cells`, the reel area itself                                         |
| `spin-button`, `bet-minus`, `bet-plus`          | `face`                                                                |
| `balance-readout`, `bet-readout`, `win-readout` | `label` above and `value` below. Text goes there                      |
| `win-outlines`                                  | None. It is clear, covers the reel area, and is in front of the frame |

`label` and `win-outlines` have clear art, because Scenaria's format has no empty element. Their size is what text and drawings must fit.

## Checked against Scenaria

The scene was checked and the reference picture was drawn once, by hand, with [Scenaria](https://github.com/octadecimal/scenaria) at commit `8fa7efc`. Client tests compare the stage with the picture, outside the reel area. Do both steps again after a change to the scene or its images.

1. Unpack that commit into an empty folder outside both repositories, with `git archive`. Run `npm ci --ignore-scripts` there.
2. Add the three files below, then run this in the folder. It stops with the reason if Scenaria's schema refuses the scene, and writes the picture if it does not.

   ```sh
   node reference.mjs <path to libs/mechanaria/games/pocket-lines> <path to reference.png>
   ```

`apps/editor/reference.html`:

```html
<canvas></canvas>
<script type="module" src="./reference.ts"></script>
```

`apps/editor/reference.ts`:

```ts
import { BuiltScene } from "../../libs/contracts/index.ts";
import { createSceneRenderer, sceneView } from "../../libs/renderer/index.ts";

const json = async (file: string) => (await fetch(`game/${file}`)).json();
const scene = BuiltScene.parse(await json("scene/pocket-table.json"));
const { images } = await json("assets/manifest.json");
const bytes = new Map<string, Uint8Array>();
for (const id of Object.keys(images)) {
  const file = images[id].levels[0].file;
  bytes.set(
    id,
    new Uint8Array(
      await (await fetch(`game/assets/${file}.rgba`)).arrayBuffer(),
    ),
  );
}
const canvas = document.querySelector("canvas")!;
const renderer = await createSceneRenderer(canvas);
renderer.render(sceneView(scene), bytes);
document.title = canvas.toDataURL();
```

`reference.mjs`:

```js
import { cpSync, globSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { createServer } from "vite";

const [game, output] = process.argv.slice(2);
const copy = "apps/editor/public/game";
cpSync(game, copy, {
  recursive: true,
  filter: (path) => !path.includes("node_modules"),
});
for (const image of globSync(`${copy}/assets/images/*.png`)) {
  writeFileSync(
    `${image}.rgba`,
    await sharp(image).ensureAlpha().raw().toBuffer(),
  );
}
const server = await createServer({
  root: "apps/editor",
  server: { port: 5199 },
});
await server.listen();
const browser = await chromium.launch();
const page = await browser.newPage();
page.on("pageerror", (error) => console.error(error));
await page.goto("http://localhost:5199/reference.html");
await page.waitForFunction(
  () => document.title.startsWith("data:"),
  undefined,
  { timeout: 60_000 },
);
const data = await page.title();
const png = Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
await sharp(png).png({ compressionLevel: 9 }).toFile(output);
await browser.close();
await server.close();
```
