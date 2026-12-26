import assert from 'node:assert/strict';
import test from 'node:test';
import { frameFromEdit } from '../../../libs/scenaria/concept-layers/assembly.ts';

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
