import type { RunningSystem } from "../../../../contract/index.ts";
import { runRandom, type Random } from "../index.ts";

/**
 * Random for tests: one seed always gives the same draws, so anyone can guess them. It
 * has an import path of its own, so that no server uses it by mistake.
 */
export function createStandInRandom(seed = 1): RunningSystem<Random> {
  let state = seed >>> 0;
  // Mulberry32, one step for each byte.
  const byte = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return (mixed ^ (mixed >>> 14)) & 0xff;
  };
  return runRandom((length) => Uint8Array.from({ length }, byte));
}
