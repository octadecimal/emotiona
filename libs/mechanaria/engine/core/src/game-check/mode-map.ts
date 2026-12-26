import type { Game, World } from "../document/index.ts";
import type { Lifecycle } from "../engine/index.ts";
import { orchestrationsIn, resolveGraph } from "../graph/index.ts";
import type { MathFacts } from "../math/index.ts";
import {
  answersByKind,
  type Answering,
  type KindAnswers,
} from "./answers-by-kind.ts";

export type { Answering, KindAnswers } from "./answers-by-kind.ts";

/**
 * The top of a game's behavior, as plain data. Nobody writes it: it follows from the
 * engine's lifecycle, the math's modes and what the document answers.
 */
export interface ModeMap {
  readonly lifecycle: readonly {
    readonly state: Lifecycle;
    /** Where it can go from here. */
    readonly next: readonly Lifecycle[];
  }[];
  readonly modes: readonly {
    /** As the math names it, such as `base`. */
    readonly mode: string;
    readonly events: readonly KindAnswers[];
  }[];
  /** What starts outside the round, such as a press or a disconnect. */
  readonly outside: readonly OutsideStart[];
}

export interface OutsideStart extends Answering {
  /** The module or system that announces the event, as the orchestration names it. */
  readonly target: string;
  readonly event: string;
}

/** Each state of the lifecycle, and where the engine goes from it. */
export const lifecycleMap: ModeMap["lifecycle"] = [
  { state: "loading", next: ["idle"] },
  // A round is presented at once when it is resumed after a reload.
  { state: "idle", next: ["waiting", "presenting"] },
  // Back to idle when there is no round to show.
  { state: "waiting", next: ["presenting", "idle"] },
  // Waits at once when a spin interrupts the round.
  { state: "presenting", next: ["idle", "waiting"] },
];

/** The mode map of a game's frontend graph. */
export function modeMap(game: Game, world: World, math: MathFacts): ModeMap {
  const { top } = resolveGraph(game, "frontend", world, {});
  // The math facts do not say which kinds occur in which mode.
  const events = answersByKind(top, math.events);
  return {
    lifecycle: lifecycleMap,
    modes: math.modes.map((mode) => ({ mode, events })),
    outside: orchestrationsIn(top).flatMap(({ orchestration, at }) => {
      if (!("do" in orchestration)) return [];
      const { title, on, phase } = orchestration;
      return on && "target" in on
        ? [{ title, phase, at, target: on.target, event: on.event }]
        : [];
    }),
  };
}
