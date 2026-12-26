import assert from 'node:assert/strict';
import test from 'node:test';
import { assemblyInput, frameFromEdit } from '../../../libs/scenaria/concept-layers/assembly.ts';
import { splitLayers } from '../../../libs/scenaria/concept-layers/index.ts';

const pixel = (rgba: Uint8Array, width: number, x: number, y: number) =>
  [...rgba.subarray((y * width + x) * 4, (y * width + x + 1) * 4)];

void test('the frame removal edits only its own area and leaves an earlier object fill alone', () => {
  const size = { width: 144, height: 96 };
  const inReels = (x: number, y: number) => x >= 36 && x < 108 && y >= 25 && y < 70;
  const bare = new Uint8Array(size.width * size.height * 4);
  const edited = bare.slice();
  const reel = new Uint8Array(size.width * size.height);
  for (let p = 0; p < reel.length; p++) {
    const x = p % size.width, y = Math.floor(p / size.width);
    const inFrame = x >= 24 && x < 120 && y >= 14 && y < 82;
    const earlierFill = x < 17 && y >= 64;
    const faintEdge = x >= 17 && x < 24 && y > 31 && y < 54;
    const oldColor = inFrame ? 210 : earlierFill ? 75 : faintEdge ? 62 : 50;
    const newColor = earlierFill ? 81 : 50;
    bare.set([oldColor, oldColor, oldColor, 255], p * 4);
    edited.set([newColor, newColor, newColor, 255], p * 4);
    reel[p] = inReels(x, y) ? 255 : 0;
  }
  const result = frameFromEdit(bare, edited, size, reel);
  assert.ok(result.frame && result.background);
  assert.deepEqual(pixel(result.background.pixels, size.width, 10, 78), [75, 75, 75, 255]);
  assert.deepEqual(pixel(result.background.pixels, size.width, 28, 35), [50, 50, 50, 255]);
});

void test('the strip added to the frame takes color from behind the foreground', () => {
  const size = { width: 32, height: 24 };
  const count = size.width * size.height;
  const picture = (pixels: Uint8Array) => ({ ...size, pixels });
  const rgba = (rgb: readonly number[]) => {
    const data = new Uint8Array(count * 4);
    for (let p = 0; p < count; p++) data.set([...rgb, 255], p * 4);
    return data;
  };
  const bare = rgba([110, 70, 40]);
  const concept = rgba([30, 140, 80]);
  const fill = rgba([190, 100, 50]);
  const frame = Uint8Array.from({ length: count }, (_, p) => p % size.width < 11 ? 255 : 0);
  const foreground = new Uint8Array(count).fill(255);
  const mask = Uint8Array.from({ length: count }, (_, p) => p % size.width >= 14 ? 255 : 0);
  const input = assemblyInput(concept, size, {
    frame: { coverage: picture(frame), fill: picture(fill) },
    foreground: picture(foreground),
    background: picture(rgba([45, 60, 65])),
  }, bare, mask);
  assert.ok(input.frame);
  const y = 10;
  assert.deepEqual(pixel(input.frame.fill.pixels, size.width, 10, y), [190, 100, 50, 255]);
  assert.equal(input.frame.coverage.pixels[y * size.width + 12], 255);
  assert.deepEqual(pixel(input.frame.fill.pixels, size.width, 12, y), [110, 70, 40, 255]);
  const layers = splitLayers(input);
  assert.ok(layers.frame);
  assert.deepEqual(pixel(layers.frame, size.width, 12, y), [110, 70, 40, 255]);
  assert.equal(pixel(layers.frame, size.width, 14, y)[3], 0);
  assert.equal(layers.measures.atRest.faults, 0);
});
