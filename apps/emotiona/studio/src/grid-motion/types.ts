/**
 * Shared, Studio-independent grid motion types.
 *
 * Grids are column-major (`grid[col][row]`, row 0 at the top), matching the
 * Rust engine and the playback traces. This module must stay free of private
 * Studio, `/verify`, and Studio-only package imports (see `eslint.config.mjs`).
 */

export type MotionGrid = readonly (readonly (string | null)[])[];

/** `"${col},${row}"`, matching the cabinets' `data-pos` attribute. */
export type CellKey = string;

/**
 * Playback speed multiplier. `0`, a non-positive value, or a non-finite value
 * means instant (snap to settled); any finite positive value divides durations.
 */
export type MotionSpeed = number;

export type CellMotionKind =
  | "stay"
  | "barrier"
  | "fall"
  | "refill"
  | "clear"
  | "mystery"
  | "expand"
  | "collect"
  | "lock";

export interface CellMotion {
  readonly kind: CellMotionKind;
  readonly dropRows: number;
  readonly startOpacity: number;
  readonly durationMs: number;
  readonly delayMs: number;
  readonly glint?: boolean;
}

export interface GridMotionPlan {
  readonly operation: string;
  readonly cells: ReadonlyMap<CellKey, CellMotion>;
  readonly clearedKeys: ReadonlySet<CellKey>;
  readonly fellColumnCount: number;
  /** `false` when the safe changed-cell fallback was used. */
  readonly exactMatch: boolean;
}

export interface CascadeTiming {
  readonly chainIndex: number;
  readonly factor: number;
  readonly highlightMs: number;
  readonly clearMs: number;
  readonly dropBaseMs: number;
  readonly dropWaitMs: number;
  readonly staggerMs: number;
}

export function cellKey(col: number, row: number): CellKey {
  return `${col},${row}`;
}

/** CSS custom properties that drive the `grid-motion.css` keyframes. */
export function cellStyleVars(
  motion: CellMotion,
): Readonly<Record<`--gm-${string}`, string>> {
  return {
    "--gm-drop-rows": String(motion.dropRows),
    "--gm-drop-start-opacity": String(motion.startOpacity),
    "--gm-anim-dur": `${motion.durationMs}ms`,
    "--gm-anim-delay": `${motion.delayMs}ms`,
  };
}

const ANIMATION_CLASS: Readonly<Partial<Record<CellMotionKind, string>>> = {
  clear: "gm-anim-clear",
  mystery: "gm-anim-mystery",
  expand: "gm-anim-expand",
  collect: "gm-anim-collect",
  lock: "gm-anim-lock",
};

/**
 * Classes for a cell container. A zero duration (instant playback) yields no
 * animation class, so cells render settled; barriers always keep their layer.
 */
export function cellMotionClasses(motion: CellMotion): readonly string[] {
  if (motion.kind === "barrier") {
    return ["gm-layer-barrier"];
  }
  if (motion.durationMs <= 0) {
    return [];
  }
  if (motion.kind === "fall" || motion.kind === "refill") {
    if (motion.dropRows <= 0) {
      return [];
    }
    return motion.glint === true
      ? ["gm-anim-drop", "gm-anim-refill-glint"]
      : ["gm-anim-drop"];
  }
  const animation = ANIMATION_CLASS[motion.kind];
  return animation === undefined ? [] : [animation];
}
