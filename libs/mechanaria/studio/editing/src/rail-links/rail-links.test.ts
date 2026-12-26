import { defineGroup } from "mechanaria-engine-core/contract";
import { gameSchema } from "mechanaria-engine-core/document";
import { expect, it } from "vitest";
import { read } from "../reading/index.ts";
import {
  standInGame,
  standInMath,
  standInScenes,
  standInWorld,
} from "../stand-in/index.ts";
import { railProblems } from "./index.ts";

it("assigns a nested linked orchestration problem to its row and each enclosing group", () => {
  const library = defineGroup({
    name: "outer",
    version: "1.0.0",
    title: "Outer",
    about: "Contains a nested group.",
    children: {
      inner: {
        title: "Inner",
        group: {
          orchestrations: {
            look: {
              title: "Look",
              on: { round: "grid-revealed" },
              do: [
                {
                  block: "if",
                  condition: {
                    left: { value: "wild" },
                    is: "equal",
                    right: { from: "event.payload.columns.0.1" },
                  },
                  then: [{ block: "wait-for-time", ms: 1 }],
                },
              ],
            },
          },
        },
      },
    },
  });
  const reading = read({
    game: gameSchema.parse({
      ...standInGame,
      frontend: {
        ...standInGame.frontend,
        children: { outer: { library: "outer", version: "1.0.0" } },
      },
    }),
    math: standInMath,
    scenes: standInScenes,
    world: { ...standInWorld, libraries: [...standInWorld.libraries, library] },
  });
  const rows = railProblems(reading);
  const problem = {
    at: "frontend/children/outer/orchestrations/inner.look/do/0/condition/left",
    rule: 52,
    severity: "error",
  };
  for (const id of [
    "frontend/children/outer/orchestrations/inner.look",
    "frontend/children/outer//children/inner/group",
    "frontend/children/outer/",
    "frontend",
  ]) {
    expect([...(rows.get(id) ?? [])]).toContainEqual(
      expect.objectContaining(problem),
    );
  }
});
