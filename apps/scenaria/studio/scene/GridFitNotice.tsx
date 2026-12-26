import { useEffect, useState } from 'react';
import type { Dimensions, Region } from '../../../../libs/scenaria/contracts/index.ts';
import { Button } from '../../../../libs/scenaria/ui/index.tsx';
import type { GridCheck, GridFit } from './grid-fit.worker.ts';

export function GridFitNotice({ gridKey, size: { width, height }, pixels, visible, editable, apply }: {
  gridKey: string; size: Dimensions; pixels: Uint8Array; visible: boolean; editable: boolean;
  apply: (opening: Region) => void;
}) {
  const [answer, setAnswer] = useState<{ pixels: Uint8Array; result: GridFit }>();
  const [requested, request] = useState(false);
  useEffect(() => {
    // A scene edit can replace the scene object without changing the grid or mask.
    // Only restart for inputs that affect the check, and stop work on an obsolete grid.
    const worker = new Worker(new URL('./grid-fit.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<GridFit>) => setAnswer({ pixels, result: data });
    worker.onerror = () => setAnswer({ pixels, result: { kind: 'unavailable' } });
    worker.postMessage({ gridKey, size: { width, height }, pixels } satisfies GridCheck);
    return () => worker.terminate();
  }, [gridKey, width, height, pixels]);

  const result = answer?.pixels === pixels ? answer.result : undefined;
  if (!visible || result?.kind !== 'misfit') return null;
  return <div className="scene-grid-fit">
    <p role="status">{requested && !result.opening ? 'No grid placement was found that fits this reel opening.'
      : 'The symbol grid doesn’t fit the frame’s opening.'}</p>
    <Button disabled={!editable} onClick={() => {
      if (result.opening) apply(result.opening);
      else request(true);
    }}>Fit grid</Button>
  </div>;
}
