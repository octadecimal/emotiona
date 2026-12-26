import { once } from 'node:events';
import { createServer } from 'node:net';

// Keep these blocks below the default Linux and Windows automatic TCP ranges
// and clear of Chromium's blocked ports and the repo's fixed preview ports.
const firstPort = 22_000;
const blockSize = 512;
const endOfRange = 32_768;

// Block zero is for callers outside Playwright. Within one Playwright run,
// each parallel worker has its own block, even when a failed worker restarts.
// A random starting offset reduces collisions between processes sharing a block
// in separate runs or outside Playwright.
const parallelIndex = process.env.TEST_PARALLEL_INDEX;
const block = parallelIndex === undefined ? 0 : Number(parallelIndex) + 1;
const blockStart = firstPort + block * blockSize;
const blockEnd = blockStart + blockSize;
const startOffset = Math.floor(Math.random() * blockSize);
let tried = 0;

export async function freePort() {
  if (parallelIndex !== undefined && (!/^\d+$/.test(parallelIndex) || blockEnd > endOfRange)) {
    throw new Error(`No Scenaria test port block for TEST_PARALLEL_INDEX=${parallelIndex}`);
  }
  while (tried < blockSize) {
    // Advance before binding so concurrent calls in the same process stay distinct.
    const port = blockStart + (startOffset + tried) % blockSize;
    tried++;
    const socket = createServer();
    try {
      await once(socket.listen(port, '127.0.0.1'), 'listening');
    } catch (error) {
      if (error instanceof Error && 'code' in error && (error.code === 'EADDRINUSE' || error.code === 'EACCES')) continue;
      throw error;
    }
    await new Promise<void>((resolve, reject) => { socket.close(error => error ? reject(error) : resolve()); });
    return port;
  }
  throw new Error(`Scenaria test port block ${blockStart}–${blockEnd - 1} is exhausted`);
}
