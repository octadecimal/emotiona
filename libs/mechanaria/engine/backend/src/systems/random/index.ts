import { randomBytes } from "node:crypto";
import type { RunningSystem } from "mechanaria-engine-core/contract";
import {
  runRandom,
  type Random,
} from "mechanaria-engine-core/systems/backend/random";

/** Random from the operating system's cryptographic source. */
export function createRandom(): RunningSystem<Random> {
  return runRandom((length) => randomBytes(length));
}
