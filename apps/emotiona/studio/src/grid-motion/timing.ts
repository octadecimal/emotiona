import type { CascadeTiming, MotionSpeed } from "./types";

/**
 * Timing math for `cascade-motion@1` (plan Decision 2). Every duration is in
 * milliseconds at `1x`; `speed` divides it, and an instant speed zeroes it.
 */

const CHAIN_DECAY = 0.84;
const CHAIN_FLOOR = 0.56;

const HIGHLIGHT_MS = 320;
const CLEAR_MS = 185;
const DROP_BASE_MS = 230;
const DROP_PER_ROW_MS = 24;
const DROP_MAX_ROWS = 5;
const DROP_WAIT_MS = 330;
const DROP_WAIT_PER_REEL_MS = 18;
const STAGGER_MS = 32;
const DENSE_STAGGER_MS = 22;
const INITIAL_DROP_MS = 240;
const INITIAL_DROP_PER_ROW_MS = 18;
const INITIAL_WAIT_MS = 290;
const INITIAL_WAIT_PER_REEL_MS = 24;
const EFFECT_STEP_WAIT_MS = 520;

export function isInstantSpeed(speed: MotionSpeed): boolean {
  return !Number.isFinite(speed) || speed <= 0;
}

/** `1` for chains 1–2, then `0.84^(chain - 2)` down to a `0.56` floor. */
export function cascadeChainFactor(chainIndex: number): number {
  if (!(chainIndex > 2)) {
    return 1;
  }
  return Math.max(CHAIN_FLOOR, Math.pow(CHAIN_DECAY, chainIndex - 2));
}

export function scaledMotionMs(
  baseMs: number,
  chainIndex: number,
  speed: MotionSpeed,
  maxDurationMs?: number,
): number {
  if (isInstantSpeed(speed)) {
    return 0;
  }
  const scaled = Math.round((baseMs * cascadeChainFactor(chainIndex)) / speed);
  return maxDurationMs === undefined ? scaled : Math.min(scaled, maxDurationMs);
}

export function cascadeStaggerMs(
  chainIndex: number,
  dense: boolean,
  speed: MotionSpeed,
): number {
  return scaledMotionMs(
    dense ? DENSE_STAGGER_MS : STAGGER_MS,
    chainIndex,
    speed,
  );
}

export function computeCascadeTiming(
  chainIndex: number,
  reels: number,
  dense: boolean,
  speed: MotionSpeed,
): CascadeTiming {
  return {
    chainIndex,
    factor: cascadeChainFactor(chainIndex),
    highlightMs: scaledMotionMs(HIGHLIGHT_MS, chainIndex, speed),
    clearMs: scaledMotionMs(CLEAR_MS, chainIndex, speed),
    dropBaseMs: scaledMotionMs(DROP_BASE_MS, chainIndex, speed),
    dropWaitMs: scaledMotionMs(
      DROP_WAIT_MS + reels * DROP_WAIT_PER_REEL_MS,
      chainIndex,
      speed,
    ),
    staggerMs: cascadeStaggerMs(chainIndex, dense, speed),
  };
}

/** Gravity drop length: longer travel takes slightly longer, up to 5 rows. */
export function cellDropDurationMs(
  dropRows: number,
  chainIndex: number,
  speed: MotionSpeed,
  maxDurationMs?: number,
): number {
  const rows = Math.min(Math.max(1, dropRows), DROP_MAX_ROWS);
  return scaledMotionMs(
    DROP_BASE_MS + rows * DROP_PER_ROW_MS,
    chainIndex,
    speed,
    maxDurationMs,
  );
}

export function initialDropDurationMs(
  rows: number,
  speed: MotionSpeed,
  maxDurationMs?: number,
): number {
  return scaledMotionMs(
    INITIAL_DROP_MS + rows * INITIAL_DROP_PER_ROW_MS,
    1,
    speed,
    maxDurationMs,
  );
}

/**
 * Stage wait after an initial drop: `290 + reels * 24` from `cascade-motion@1`,
 * extended when needed so the last staggered column has landed.
 */
export function initialDropWaitMs(
  reels: number,
  rows: number,
  dense: boolean,
  speed: MotionSpeed,
): number {
  const stageMs = scaledMotionMs(
    INITIAL_WAIT_MS + reels * INITIAL_WAIT_PER_REEL_MS,
    1,
    speed,
  );
  const lastLandingMs =
    Math.max(0, reels - 1) * cascadeStaggerMs(1, dense, speed) +
    initialDropDurationMs(rows, speed);
  return Math.max(stageMs, lastLandingMs);
}

/** Stage wait for one non-cascade grid effect step. */
export function effectStepWaitMs(
  speed: MotionSpeed,
  maxDurationMs?: number,
): number {
  return scaledMotionMs(EFFECT_STEP_WAIT_MS, 1, speed, maxDurationMs);
}
