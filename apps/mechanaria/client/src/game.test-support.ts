import { mustPass } from "mechanaria-engine-core/contract";
import { checkGame } from "mechanaria-engine-core/document";
import { engineFields } from "mechanaria-engine-core/engine";
import { buildGraph } from "mechanaria-engine-core/graph";
import { createStandInClock } from "mechanaria-engine-core/systems/clock";
import { createStandInAssets } from "mechanaria-engine-core/systems/frontend/assets";
import { createStandInAudio } from "mechanaria-engine-core/systems/frontend/audio";
import { createStandInInput } from "mechanaria-engine-core/systems/frontend/input";
import { createStandInStage } from "mechanaria-engine-core/systems/frontend/stage";
import { createEngine } from "mechanaria-engine-core/walk";
import { restBoxes } from "mechanaria-engine-frontend/scene";
import {
  createNetwork,
  type Post,
} from "mechanaria-engine-frontend/systems/network";
import document from "mechanaria-pocket-lines/game.json" with { type: "json" };
import { registry } from "./registry.ts";
import { scenes } from "./start-systems.ts";

export const game = mustPass("The game", checkGame(document));

/** Lets everything that waits for no clock happen. */
export const settle = async () => {
  for (let turn = 0; turn < 40; turn += 1) await Promise.resolve();
};

/**
 * The finished game with every real module and the real network, on systems that a test
 * controls. The scene is measured as on the page.
 */
export function openHeadless(post: Post) {
  const clock = createStandInClock();
  const failures: unknown[] = [];
  const report = (failure: unknown) => failures.push(failure);
  const stage = createStandInStage(
    clock.system,
    Object.fromEntries(
      Object.entries(scenes).map(([id, scene]) => {
        const boxes = [...restBoxes(scene)];
        const { opening, columns, rows } = scene.grid;
        return [
          id,
          {
            elements: Object.fromEntries(
              boxes.map(([name, { own }]) => [name, own]),
            ),
            reels: { element: "reel-cells", opening, columns, rows },
          },
        ];
      }),
    ),
    game.stage,
  );
  const input = createStandInInput();
  const audio = createStandInAudio(clock.system, game.sounds, {
    scenes: game.scenes,
    stage,
  });
  const kept = new Map<string, string>();
  const network = createNetwork({
    clock: clock.system,
    storage: () => ({
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
    }),
    report,
    post,
  });
  const graph = mustPass(
    "The graph",
    buildGraph({
      game,
      side: "frontend",
      libraries: registry,
      systems: [clock, stage, audio, input, network, createStandInAssets({})],
      engineFields,
      scenes,
      report,
    }),
  );
  const engine = createEngine({ graph, clock: clock.system, report });
  input.running.listen((event) => {
    if (event === "skipPressed") engine.skip();
  });
  const read = (field: string) => graph.model.reader.read(field);
  return {
    engine,
    network,
    input,
    audio,
    failures,
    read,
    /** Every field of the model. */
    all: () =>
      Object.fromEntries(
        Object.keys(graph.model.fields).map((name) => [name, read(name)]),
      ),
    /** What a readout says. */
    readout: (name: "balance" | "bet" | "win") =>
      stage
        .attached(
          stage.system.element({
            scene: "pocket-table",
            element: `${name}-value`,
          }),
        )
        .map((one) => ("text" in one ? one.text : ""))
        .join(""),
    /** Lets time pass until something is so. Fails when that takes a minute. */
    until: async (isSo: () => boolean) => {
      for (let passed = 0; passed < 60_000; passed += 16) {
        await settle();
        if (isSo()) return;
        clock.advance(16);
      }
      throw new Error("This never comes.");
    },
  };
}
