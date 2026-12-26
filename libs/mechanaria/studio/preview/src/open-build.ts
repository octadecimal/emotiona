import {
  mustPass,
  type Json,
  type Registry,
  type RunningSystem,
} from "mechanaria-engine-core/contract";
import { engineFields, type Lifecycle } from "mechanaria-engine-core/engine";
import { buildGraph } from "mechanaria-engine-core/graph";
import {
  createStandInAssets,
  type Assets,
} from "mechanaria-engine-core/systems/frontend/assets";
import { createStandInAudio } from "mechanaria-engine-core/systems/frontend/audio";
import { createStandInInput } from "mechanaria-engine-core/systems/frontend/input";
import { createStandInNetwork } from "mechanaria-engine-core/systems/frontend/network";
import { createEngine } from "mechanaria-engine-core/walk";
import type { Scene } from "mechanaria-engine-frontend/scene";
import { createClock } from "mechanaria-engine-frontend/systems/clock";
import { createStage } from "mechanaria-engine-frontend/systems/stage";
import { endAll } from "./end-all.ts";
import type { OpenBuild } from "./run-preview.ts";

/** What has a settled and a shown form, as in `win`. */
const values = Object.keys(engineFields).flatMap((field) => {
  const [kind, name] = field.split(".");
  return kind === "settled" && name && `shown.${name}` in engineFields
    ? [name]
    : [];
});

export interface BuildParts {
  readonly place: HTMLElement;
  readonly libraries: Registry;
  readonly scenes: Readonly<Record<string, Scene>>;
  /** The files, which every build shares. */
  readonly load: () => Promise<Assets>;
}

/** Builds games with the real engine, each on a canvas of its own in `place`. */
export function buildsIn({
  place,
  libraries,
  scenes,
  load,
}: BuildParts): OpenBuild {
  return async (game, round, changed) => {
    const taken: (() => void)[] = [];
    // The last first, as each may need those before it.
    const stop = () => endAll(taken.splice(0).toReversed());
    try {
      const files = await load();
      const canvas = place.ownerDocument.createElement("canvas");
      // At its full size from the start, because the stage draws at the size it has.
      canvas.style.cssText =
        "position: absolute; inset: 0; width: 100%; height: 100%; visibility: hidden";
      place.prepend(canvas);
      taken.push(() => canvas.remove());

      const clock = createClock();
      taken.push(clock.stop);
      const assets: RunningSystem<Assets> = {
        ...createStandInAssets({}),
        system: files,
      };
      const stage = await createStage({
        canvas,
        clock: clock.system,
        assets: files,
        scenes,
        onStage: game.stage,
      });
      taken.push(stage.stop);
      // Silent. The preview's sound comes with Slice 3b.
      const audio = createStandInAudio(clock.system, game.sounds, {
        scenes: game.scenes,
        stage,
      });
      taken.push(audio.stop);

      const report = (failure: unknown) => console.error(failure);
      const graph = mustPass(
        "The game",
        buildGraph({
          game,
          side: "frontend",
          libraries,
          systems: [
            clock,
            assets,
            stage,
            audio,
            // Nobody plays it by hand, so nothing here hears a press or asks for a round.
            createStandInInput(),
            createStandInNetwork(() => {}),
          ],
          engineFields,
          scenes,
          report,
        }),
      );
      const engine = createEngine({ graph, clock: clock.system, report });
      taken.push(() => engine.stop());
      engine.start(round.session);
      engine.resumeAt(round.answer, 0);

      const { reader } = graph.model;
      taken.push(
        reader.subscribe(
          [
            "lifecycle",
            "round.cursor",
            "round.events",
            ...values.flatMap((name) => [`settled.${name}`, `shown.${name}`]),
          ],
          changed,
        ),
      );
      taken.push(stage.followScenes(changed));

      return {
        round,
        now: () => ({
          lifecycle: reader.read("lifecycle") as Lifecycle,
          step: reader.read("round.cursor") as number,
          steps: (reader.read("round.events") as readonly Json[]).length,
          values: Object.fromEntries(
            values.map((name) => [
              name,
              {
                settled: reader.read(`settled.${name}`),
                shown: reader.read(`shown.${name}`),
              },
            ]),
          ),
          onStage: stage.running.read("scenes") as readonly string[],
        }),
        jumpTo: (step) => engine.jumpTo(step),
        walkOn: () => engine.walkOn(),
        drawn: () => drawnOn(canvas),
        appear: () => canvas.style.removeProperty("visibility"),
        stop,
      };
    } catch (error) {
      stop();
      throw error;
    }
  };
}

/** Resolves when what the stage was told to draw is on its canvas. Rejects when it failed. */
async function drawnOn(canvas: HTMLCanvasElement) {
  const failures: string[] = [];
  // The stage draws in a microtask that it has asked for by now. When that fails, the
  // browser tells the window, and nobody else, before this one goes on.
  const hear = ({ message }: ErrorEvent) => failures.push(message);
  window.addEventListener("error", hear);
  await Promise.resolve();
  window.removeEventListener("error", hear);
  const [failure] = failures;
  if (failure !== undefined) {
    throw new Error(`The picture could not be drawn. ${failure}`);
  }
  // Gives the context that the stage draws with. A canvas has only one.
  const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
  if (!context || context.isContextLost()) {
    throw new Error(
      "The picture could not be drawn, because the browser took its graphics context away.",
    );
  }
}
