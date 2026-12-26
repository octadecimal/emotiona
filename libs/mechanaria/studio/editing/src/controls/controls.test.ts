import { expect, it } from "vitest";
import { nodeAt } from "../reading/index.ts";
import { openStandIn, standInGame, standInScenes } from "../stand-in/index.ts";
import {
  controllersOf,
  elementPath,
  orchestrationOverrides,
  roots,
  sealedParent,
} from "./index.ts";

it("includes every reference of every module instance, including linked groups", async () => {
  const source = standInGame.frontend.children.meter;
  const { studio } = await openStandIn({
    document: {
      ...standInGame,
      frontend: {
        ...standInGame.frontend,
        children: {
          meter: {
            ...source,
            references: {
              ...source.references,
              "lamp.root": { scene: "main", element: "spare" },
              "lamp.glow": { scene: "main", element: "spare" },
            },
          },
          second: source,
        },
      },
    },
  });
  const { top } = studio.document.read().reading;
  expect(
    controllersOf(top, { scene: "main", element: "spare" }).map(
      ({ module, reference }) => [module.path, reference.name],
    ),
  ).toEqual([
    ["frontend/children/meter//children/lamp/", "root"],
    ["frontend/children/meter//children/lamp/", "glow"],
    ["frontend/children/meter//children/counter/", "value"],
    ["frontend/children/second//children/counter/", "value"],
  ]);
  expect(roots(top).map(({ module }) => module.title)).toEqual([
    "Lamp",
    "Counter",
    "Lamp",
    "Counter",
  ]);
  expect(
    sealedParent(top, "frontend/children/second//children/counter/")?.path,
  ).toBe("frontend/children/second/");
  expect(sealedParent(top, "frontend/children/second/")).toBeUndefined();
});

it("finds the real link for a group nested in a group of this game", async () => {
  const { studio } = await openStandIn({
    document: {
      ...standInGame,
      frontend: {
        ...standInGame.frontend,
        children: {
          inline: {
            title: "Inline",
            group: {
              children: {
                meter: {
                  ...standInGame.frontend.children.meter,
                  orchestrations: {
                    started: standInGame.frontend.orchestrations.started,
                  },
                },
              },
            },
          },
        },
      },
    },
  });
  const {
    game,
    reading: { top, graph },
  } = studio.document.read();
  const node = nodeAt(top, "frontend/children/inline/group/children/meter/");
  if (!node) throw new Error("The meter did not resolve");
  expect(
    orchestrationOverrides(game, graph, node).map(([name, { title }]) => [
      name,
      title,
    ]),
  ).toEqual([["started", "Round started"]]);
});

it("finds the full element path and treats inherited scene names as missing", () => {
  expect(
    elementPath(standInScenes, { scene: "main", element: "lamp-glow" }).map(
      ({ name }) => name,
    ),
  ).toEqual(["lamp", "glow"]);
  expect(
    elementPath(standInScenes, { scene: "constructor", element: "lamp-glow" }),
  ).toEqual([]);
});
