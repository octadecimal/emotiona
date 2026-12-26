import { sameJson } from "mechanaria-engine-core/contract";
import type { Game } from "mechanaria-studio-editing/core";
import type { Preview, PreviewState } from "mechanaria-studio-editing/preview";
import type { SampleRound } from "mechanaria-studio-editing/rounds";

/** What a build shows now. */
export type Moment = Pick<
  PreviewState,
  "lifecycle" | "step" | "steps" | "values" | "onStage"
>;

/** A game that was built with one round in it, behind the picture until it appears. */
export interface Build {
  readonly round: SampleRound;
  now(): Moment;
  jumpTo(step: number): void;
  /** Plays on from where a jump holds. */
  walkOn(): void;
  /** Resolves when all that was asked for so far has been drawn. */
  drawn(): Promise<void>;
  /** Shows its picture on the page. */
  appear(): void;
  /** Takes its picture away, and lets go of everything. */
  stop(): void;
}

/** Rejects with the reason when the game cannot be built. By then nothing is left of it. */
export type OpenBuild = (
  game: Game,
  round: SampleRound,
  /** Hears each time that `now` may have changed. */
  changed: () => void,
) => Promise<Build>;

/**
 * Decides what is built and what is on the page. There is one build at a time. What
 * changes meanwhile waits, and only the last of it is built next.
 */
export function runPreview(open: OpenBuild): Preview {
  // What is wanted.
  let game: Game | undefined;
  let round: SampleRound | undefined;
  /** Where the round starts when a build of it is ready. */
  let step = 0;
  /** While something is built, whether to play once it is ready. */
  let playing = false;
  /** Goes up with each change. A build of an earlier one is never shown. */
  let changes = 0;

  // What there is.
  let shown: Build | undefined;
  let building = false;
  let failure: string | undefined;

  const listeners = new Set<() => void>();
  const look = (): PreviewState => ({
    picture: building
      ? "building"
      : failure === undefined && shown
        ? "current"
        : shown
          ? "old"
          : "none",
    ...(failure !== undefined && { failure }),
    ...(shown && { round: shown.round.id }),
    playing,
    ...(shown?.now() ?? {
      lifecycle: "loading",
      step: 0,
      steps: 0,
      values: {},
      onStage: [],
    }),
  });
  let state = look();

  /** Tells everyone, if there is anything new. */
  const update = () => {
    const isOver = shown?.now().lifecycle === "idle";
    if (playing && !building && isOver) playing = false;
    const next = look();
    if (sameJson({ ...state }, { ...next })) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };

  let waiting = false;
  /** The engine changes several values one after the other. This waits for all of them. */
  const updateSoon = () => {
    if (waiting) return;
    waiting = true;
    queueMicrotask(() => {
      waiting = false;
      update();
    });
  };

  const walk = (build: Build) => {
    const { step, steps } = build.now();
    if (step >= steps) build.jumpTo(0);
    build.walkOn();
  };

  /** Stops a round that plays, at the step it is at. */
  const halt = () => {
    if (playing && !building) shown?.jumpTo(shown.now().step);
    playing = false;
  };

  /** Builds what is wanted, and goes on until nothing has changed meanwhile. */
  const build = async () => {
    while (game && round) {
      building = true;
      const change = changes;
      const isWanted = () => change === changes;
      let next: Build | undefined;
      let reason: string | undefined;
      try {
        next = await open(game, round, updateSoon);
        // A jump can come while the picture is being drawn.
        for (let at: number | undefined; isWanted() && !Object.is(at, step);) {
          at = step;
          next.jumpTo(at);
          await next.drawn();
        }
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
      // Nothing waits from here to the end, so no change can come in between.
      if (!isWanted()) {
        next?.stop();
        continue;
      }
      building = false;
      if (next && reason === undefined) {
        next.appear();
        shown?.stop();
        shown = next;
        if (playing) walk(next);
      } else {
        next?.stop();
        failure = reason;
        playing = false;
      }
      break;
    }
    update();
  };

  const change = () => {
    changes += 1;
    failure = undefined;
    if (!building) void build();
    update();
  };

  const jumpTo = (to: number) => {
    playing = false;
    step = to;
    // While another round is being built, the step belongs to that one.
    if (!building || shown?.round === round) shown?.jumpTo(to);
    update();
  };

  return {
    read: () => state,
    subscribe(listener) {
      const one = () => listener();
      listeners.add(one);
      return () => void listeners.delete(one);
    },
    show(next) {
      halt();
      if (!building && shown && shown.round === round) step = shown.now().step;
      game = next;
      change();
    },
    showRound(next, at = 0) {
      if (next === round && (building || next === shown?.round)) {
        jumpTo(at);
        return;
      }
      halt();
      round = next;
      step = at;
      // A new build, because the engine leaves what one round has set to the next.
      change();
    },
    jumpTo,
    play() {
      if (playing || !(building || shown)) return;
      playing = true;
      if (!building && shown) walk(shown);
      update();
    },
    pause() {
      halt();
      update();
    },
    // Outlines and pointing come with Slice 3a.
    mark() {},
    onElement: () => () => {},
  };
}
