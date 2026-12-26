import { expect, it } from "vitest";
import { jsonSchema } from "mechanaria-engine-core/contract";
import { gameSchema } from "mechanaria-engine-core/document";
import { pocketWorld } from "../create-document/samples.test-support.ts";
import { read } from "../reading/index.ts";
import {
  standInGame,
  standInMath,
  standInScenes,
  standInWorld,
} from "../stand-in/index.ts";
import { soundUses } from "./index.ts";

function usesOf(document: object) {
  const game = gameSchema.parse(jsonSchema.parse(document));
  const reading = read({
    game,
    math: standInMath,
    scenes: standInScenes,
    // The stand-in has no audio system, so this takes the sample's.
    world: { ...standInWorld, systems: pocketWorld.systems },
  });
  return soundUses(game, reading);
}

it("finds a sound that a module, a scene and an orchestration use", () => {
  const uses = usesOf({
    ...standInGame,
    sounds: {
      ...standInGame.sounds,
      // A sound may be called what every object has.
      constructor: { title: "Nobody's", kind: "effect" },
    },
    scenes: { main: { revision: "1", plays: ["ping"] } },
    frontend: {
      ...standInGame.frontend,
      orchestrations: {
        ...standInGame.frontend.orchestrations,
        started: {
          title: "Round started",
          on: { round: "round-started" },
          do: [{ block: "run", orchestration: "chime" }],
        },
        chime: {
          title: "Chime",
          do: [
            {
              block: "if",
              condition: {
                left: { value: 1 },
                is: "equal",
                right: { value: 1 },
              },
              then: [
                {
                  block: "call",
                  target: "audio",
                  trigger: "play",
                  with: { sound: { value: "ping" } },
                },
              ],
            },
          ],
        },
      },
    },
  });
  expect(uses.get("ping")?.map(({ by, title }) => [by, title])).toEqual([
    ["module", "Lamp"],
    // Not the one that runs it.
    ["orchestration", "Chime"],
    ["scene", "main"],
  ]);
  expect(uses.get("click")).toEqual([
    {
      by: "module",
      title: "Button",
      part: "Press",
      target: { kind: "module", path: "frontend/children/button/" },
    },
  ]);
  expect(uses.get("constructor")).toEqual([]);
});
