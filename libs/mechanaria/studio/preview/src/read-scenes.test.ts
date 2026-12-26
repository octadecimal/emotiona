import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { readScenes } from "./index.ts";

const pocketTable: unknown = JSON.parse(
  readFileSync(
    new URL(
      "../../../games/pocket-lines/scene/pocket-table.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

it("gives a scene as plain data, by the id that the game uses", () => {
  const scenes = readScenes({ table: pocketTable });
  const { table } = scenes.read();
  expect(table).toMatchObject({
    id: "table",
    revision: "1",
    grid: { columns: 5, rows: 3 },
  });
  expect(table?.elements.map(({ id }) => id)).toEqual([
    "win-outlines",
    "hud",
    "reel-frame",
    "reel-area",
    "table",
  ]);
  expect(Object.keys(table?.elements[0] ?? {})).toEqual([
    "id",
    "name",
    "kind",
    "children",
  ]);
  expect(scenes.read()).toBe(scenes.read());
});

it("refuses a document that is no scene", () => {
  expect(() => readScenes({ table: {} })).toThrow("The scene is not valid.");
});
