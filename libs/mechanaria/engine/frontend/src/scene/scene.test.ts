import { describe, expect, it } from "vitest";
import { boxIn, readScene, restBoxes, type SceneElement } from "./index.ts";

const place = (x: number, y: number, more: object = {}) => ({
  position: { x, y },
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  visible: true,
  opacity: 1,
  ...more,
});
const sprites = (id: string) => [
  { id: `${id}-art`, name: "artwork", kind: "artwork" },
  { id: `${id}-glow`, name: "glow", kind: "glow", tint: "#ff0000" },
  { id: `${id}-shadow`, name: "shadow", kind: "shadow", tint: "#000000" },
];
const variant = (id: string, width: number, height: number, more = {}) => ({
  id,
  assetId: id,
  sourceId: `${id}-source`,
  crop: {
    source: { width, height },
    region: { x: 0, y: 0, width, height },
    output: { width, height },
  },
  pivot: { x: 0, y: 0 },
  ...more,
});

/** A scene of 400 by 200 with a safe area that starts at 20, 10. */
function document() {
  return {
    projectId: "game",
    sceneId: "table",
    state: "built",
    schemaVersion: 1 as number,
    revisionId: "r1",
    hierarchy: {
      roots: ["button", "frame", "reels", "back"],
      elements: [
        { id: "button", name: "button", kind: "group", children: ["face"] },
        {
          id: "face",
          name: "face",
          kind: "prop",
          assetId: "face",
          variantId: "face",
          pivots: { face: { x: 5, y: 10 } },
          children: ["face-art", "face-glow", "face-shadow"],
        },
        ...sprites("face"),
        {
          id: "frame",
          name: "frame",
          kind: "frame",
          assetId: "frame",
          variantId: "frame",
        },
        { id: "reels", name: "cells", kind: "reels" },
        {
          id: "back",
          name: "back",
          kind: "background",
          assetId: "back",
          variantId: "back",
        },
      ],
    },
    layouts: {
      landscape: {
        size: { width: 400, height: 200 },
        safeArea: { x: 20, y: 10, width: 360, height: 180 },
        placements: {
          button: place(100, 50, { scaleX: 2, scaleY: 2 }),
          face: place(10, 0, { rotation: Math.PI / 2 }),
          "face-art": place(0, 0),
          "face-glow": place(0, 0),
          "face-shadow": place(0, 3, { visible: false, opacity: 0.5 }),
          frame: place(0, 0),
          reels: place(0, 0),
          back: place(-20, -10),
        } as Record<string, object>,
      },
    },
    grid: {
      opening: { x: 50, y: 20, width: 90, height: 60 },
      columns: 3,
      rows: 2,
      symbols: ["sun", "moon", "star", "sun", "moon", "star"],
    },
    variants: [
      // Drawn at half the size it is shown at.
      variant("face", 20, 40, {
        crop: {
          source: { width: 20, height: 40 },
          region: { x: 0, y: 0, width: 20, height: 40 },
          output: { width: 10, height: 20 },
        },
        effects: { glow: "face-g", shadow: "face-s" },
      }),
      variant("frame", 360, 180),
      variant("back", 400, 200),
    ],
  };
}

const find = (elements: readonly SceneElement[], id: string): SceneElement => {
  const all = elements.flatMap(function deep(one): SceneElement[] {
    return [one, ...one.children.flatMap(deep)];
  });
  const found = all.find((element) => element.id === id);
  if (!found) throw new Error(id);
  return found;
};

describe("a scene at rest", () => {
  const scene = readScene(document());

  it("keeps the tree in its order, front first", () => {
    expect(scene).toMatchObject({
      id: "table",
      revision: "r1",
      size: { width: 400, height: 200 },
    });
    expect(scene.elements.map(({ id }) => id)).toEqual([
      "button",
      "frame",
      "reels",
      "back",
    ]);
    expect(
      find(scene.elements, "face").children.map(({ kind }) => kind),
    ).toEqual(["artwork", "glow", "shadow"]);
  });

  it("gives each sprite its image, from the pivot, at the size of its source", () => {
    expect(find(scene.elements, "face-art").image).toEqual({
      id: "face",
      width: 10,
      height: 20,
      box: { x: -10, y: -20, width: 20, height: 40 },
      tint: "#ffffff",
    });
    expect(find(scene.elements, "face-glow").image).toMatchObject({
      id: "face-g",
      tint: "#ff0000",
    });
    expect(find(scene.elements, "face").image).toBeUndefined();
    expect(find(scene.elements, "back").image).toMatchObject({ id: "back" });
  });

  it("measures elements in their own coordinates", () => {
    const boxes = restBoxes(scene);
    expect(boxes.get("face")).toMatchObject({
      own: { x: -10, y: -20, width: 20, height: 40 },
    });
    // A quarter turn, so what was 20 wide and 40 high is 40 wide and 20 high.
    const button = boxes.get("button")?.own;
    expect(button?.x).toBeCloseTo(-10);
    expect(button?.y).toBeCloseTo(-10);
    expect(button?.width).toBeCloseTo(40);
    expect(button?.height).toBeCloseTo(20);
    expect(boxes.get("reels")?.own).toEqual({
      x: 30,
      y: 10,
      width: 90,
      height: 60,
    });
  });

  it("finds a box of the scene in an element's coordinates", () => {
    const boxes = restBoxes(scene);
    const opening = { x: 50, y: 20, width: 90, height: 60 };
    const own = (id: string) => {
      const found = boxes.get(id);
      if (!found) throw new Error(id);
      return boxIn(found.toScene, opening);
    };
    expect(own("reels")).toEqual({ x: 30, y: 10, width: 90, height: 60 });
    // The button is at 120, 60 of the scene, and twice as large.
    expect(own("button")).toEqual({ x: -35, y: -20, width: 45, height: 30 });
  });
});

describe("a scene that is refused", () => {
  type Scene = ReturnType<typeof document>;
  const refused = (change: (scene: Scene) => void) => {
    const scene = document();
    change(scene);
    return () => readScene(scene);
  };

  it("has another schema version", () => {
    expect(refused((scene) => (scene.schemaVersion = 2))).toThrow(
      "schemaVersion",
    );
  });
  it("is not built", () => {
    expect(() =>
      readScene({ projectId: "game", sceneId: "table", state: "unbuilt" }),
    ).toThrow("state");
  });
  it("has an element under two parents, or under none", () => {
    expect(refused(({ hierarchy }) => hierarchy.roots.push("face"))).toThrow(
      "face",
    );
    expect(refused(({ hierarchy }) => hierarchy.roots.pop())).toThrow("back");
  });
  it("names an element, a place or an image that is missing", () => {
    expect(refused(({ hierarchy }) => hierarchy.roots.push("lamp"))).toThrow(
      "lamp",
    );
    expect(
      refused(({ layouts }) => delete layouts.landscape.placements["frame"]),
    ).toThrow("frame");
    expect(refused(({ variants }) => variants.pop())).toThrow("back");
  });
  it("has no reel area", () => {
    expect(
      refused(({ hierarchy }) => {
        hierarchy.roots.splice(2, 1);
        hierarchy.elements = hierarchy.elements.filter(
          ({ id }) => id !== "reels",
        );
      }),
    ).toThrow("reel area");
  });
});
