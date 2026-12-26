import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BuiltScene,
  drawScene,
  provisionalSymbols,
  SceneDocument,
  symbolImage,
  symbolSize,
} from "./index.js";

const fixtures = new URL("../fixtures/", import.meta.url);
const pocketTable: unknown = JSON.parse(
  readFileSync(new URL("pocket-table.json", fixtures), "utf8"),
);

describe("shared scene format and rest drawing", () => {
  it("parses and draws the shared pocket-table fixture", () => {
    const parsed = BuiltScene.parse(pocketTable);
    expect(SceneDocument.parse(pocketTable)).toEqual(parsed);
    const { nodes, sprites } = drawScene(parsed);
    expect(nodes.size).toBe(parsed.hierarchy.elements.length);
    expect(sprites[0]?.kind).toBe("background");
    expect(sprites.filter((s) => s.kind === "reels")).toHaveLength(
      parsed.grid.columns * parsed.grid.rows,
    );
  });

  it("rejects an unknown schema version", () => {
    const parsed = BuiltScene.parse(pocketTable);
    expect(BuiltScene.safeParse({ ...parsed, schemaVersion: 2 }).success).toBe(
      false,
    );
  });

  it("provides the three provisional symbols as 32x32 RGBA images", () => {
    expect(provisionalSymbols).toEqual(["sun", "moon", "star"]);
    for (const id of provisionalSymbols) {
      const image = symbolImage(id);
      expect(image.width).toBe(symbolSize.width);
      expect(image.height).toBe(symbolSize.height);
      expect(image.rgba.length).toBe(symbolSize.width * symbolSize.height * 4);
    }
    expect(() => symbolImage("missing")).toThrow(RangeError);
  });
});
