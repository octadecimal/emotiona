import { Grid, type Dimensions, type Region } from '../../../../libs/scenaria/contracts/index.ts';
import { fitGrid } from '../../../../libs/scenaria/scene/fit-grid.ts';
import { checkReels } from '../../../../libs/scenaria/scene/reels.ts';

export type GridCheck = { gridKey: string; size: Dimensions; pixels: Uint8Array };
export type GridFit = { kind: 'fits' | 'unavailable' } | { kind: 'misfit'; opening: Region | null };

function check({ gridKey, size, pixels }: GridCheck): GridFit {
  const grid = Grid.parse(JSON.parse(gridKey));
  const area = size.width * size.height;
  if (pixels.length !== area * 4) return { kind: 'unavailable' };
  const mask = new Uint8Array(area);
  for (let i = 0; i < area; i++) {
    const p = i * 4;
    const value = pixels[p]!;
    if (value !== pixels[p + 1] || value !== pixels[p + 2] || pixels[p + 3] !== 255) return { kind: 'unavailable' };
    mask[i] = value;
  }

  function accepted(placement: Grid) {
    const rest = checkReels({ grid: placement, size, mask });
    const mid = checkReels({ grid: placement, size, mask, offset: 0.5 });
    return rest.fits && rest.passes && mid.passes;
  }
  if (accepted(grid)) return { kind: 'fits' };
  const proposed = fitGrid(mask, size, grid);
  const { opening } = proposed;
  const usable = opening.width >= grid.columns && opening.height >= grid.rows && accepted(proposed);
  return { kind: 'misfit', opening: usable ? opening : null };
}

globalThis.addEventListener('message', ({ data }: MessageEvent<GridCheck>) => {
  globalThis.postMessage(check(data));
});
