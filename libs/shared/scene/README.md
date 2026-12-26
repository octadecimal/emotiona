# `@slotbench/scene`

Shared scene format, geometry, rest drawing (`drawScene`), reel cells and masks, prop contact pivots, and provisional symbols for Scenaria and Mechanaria.

## Exports

- **Default entry (`@slotbench/scene`)**: TypeScript source under the `@slotbench/source` condition for bundlers, and compiled ESM JavaScript with declaration files in `dist/` for Node.
- **Shared fixture (`@slotbench/scene/fixtures/*`)**: `pocket-table.json`, its reference image `reference.png`, and its fixture artwork used by both Scenaria and Mechanaria to guard rest drawing parity in CI.

## Runtime dependencies

Only `zod` (matching Scenaria's and Mechanaria's pinned version).

## Regenerating `fixtures/reference.png`

After an intended change to `fixtures/pocket-table.json` or its artwork (keep `fixtures/images/*.png` and `libs/mechanaria/games/pocket-lines/assets/images/*.png` identical), regenerate `fixtures/reference.png` from `apps/scenaria` with Scenaria's compositor over `@slotbench/scene`'s `drawScene`:

```sh
corepack pnpm exec nx run shared-scene:build
cd apps/scenaria
node --input-type=module -e "
  import { readFileSync } from 'node:fs';
  import { fileURLToPath } from 'node:url';
  import sharp from 'sharp';
  import { BuiltScene, drawScene } from '@slotbench/scene';
  import { composite } from '../../libs/scenaria/scene/index.ts';

  const fixture = (name) => fileURLToPath(import.meta.resolve('@slotbench/scene/fixtures/' + name));
  const doc = BuiltScene.parse(JSON.parse(readFileSync(fixture('pocket-table.json'), 'utf8')));
  const files = JSON.parse(readFileSync(fixture('images.json'), 'utf8'));
  const images = new Map();
  for (const [id, file] of Object.entries(files)) {
    const { data } = await sharp(fixture(file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    images.set(id, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  const { size } = doc.layouts.landscape;
  const rgba = composite(size, drawScene(doc).sprites, images);
  await sharp(rgba, { raw: { ...size, channels: 4 } }).png({ compressionLevel: 9 }).toFile(fixture('reference.png'));
"
```

Then run both products' reference checks (`corepack pnpm exec nx run scenaria:test` and `corepack pnpm exec nx run mechanaria-client:e2e`) to confirm both match the updated picture.
