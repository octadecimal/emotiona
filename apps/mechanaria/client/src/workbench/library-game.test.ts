import {
  defineGroup,
  defineModule,
  type GroupLibrary,
} from "mechanaria-engine-core/contract";
import type { SceneElement } from "mechanaria-engine-frontend/scene";
import { expect, it } from "vitest";
import { child, defaultRoots, gameOf } from "./library-game.ts";

const element = (
  id: string,
  name: string,
  children: SceneElement[] = [],
): SceneElement => ({
  id,
  name,
  kind: "group",
  placement: {
    position: { x: 0, y: 0 },
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    visible: true,
    opacity: 1,
  },
  children,
});
// As in a scene where one group holds everything that a player reads or presses.
const scenes = {
  table: {
    revision: "r1",
    elements: [
      element("lamp", "lamp"),
      element("hud", "hud", [
        element("win", "win", [
          element("win-box", "box", [element("win-value", "value")]),
          element("win-label", "label"),
        ]),
        element("bet", "bet", [element("bet-label", "label")]),
      ]),
    ],
  },
};
const root = { kind: "element", title: "Root" } as const;
const part = (name: string) =>
  ({ kind: "element", title: name, part: name }) as const;
const on = (element: string) => ({ scene: "table", element });

it("puts a module on the innermost element that has all its parts", () => {
  expect(
    defaultRoots({ root, label: part("label"), value: part("value") }, scenes),
  ).toEqual({ root: on("win") });
  expect(defaultRoots({ root, box: part("box") }, scenes)).toEqual({
    root: on("win"),
  });
  expect(defaultRoots({ root, face: part("face") }, scenes)).toEqual({});
  // Without parts, the first element will do.
  expect(defaultRoots({ root }, scenes)).toEqual({ root: on("lamp") });
  expect(defaultRoots({ label: part("label") }, scenes)).toEqual({});
});

it("gives modules with the same parts an element each, while there are enough", () => {
  const references = {
    "one.root": root,
    "one.label": part("label"),
    "inner.two.root": root,
    "inner.two.label": part("label"),
    "three.root": root,
    "three.label": part("label"),
    "other.root": root,
    "other.value": part("value"),
    "other.label": part("label"),
  };
  expect(defaultRoots(references, scenes)).toEqual({
    "one.root": on("win"),
    "inner.two.root": on("bet"),
    "three.root": on("win"),
    "other.root": on("win"),
  });
});

const version = "0.1.0";
const about = "Only for this test.";
const readout = defineModule(
  {
    name: "test-readout-frontend",
    version,
    title: "Readout",
    about,
    settings: { time: { type: "number", title: "Time", default: 5 } },
    references: { root, label: part("label") },
  },
  () => {
    throw new Error("Nothing runs here.");
  },
);
const group = (name: string, more: object): GroupLibrary =>
  defineGroup({ name, version, title: name, about, ...more });
const world = (...libraries: GroupLibrary[]) => ({
  libraries: [readout, ...libraries],
  systems: [],
  engineFields: {},
});

it("makes a game of one library, where what a person chose wins", () => {
  const nothing = { settings: {}, references: {} };
  const { game } = gameOf(readout, world(), scenes, nothing);
  expect(game.scenes).toEqual({ table: { revision: "r1", plays: [] } });
  expect(game.frontend.children).toEqual({
    [child]: {
      library: "test-readout-frontend",
      version,
      settings: {},
      references: { root: on("win") },
      orchestrations: {},
    },
  });
  const chosen = { settings: { time: 9 }, references: { root: on("bet") } };
  expect(gameOf(readout, world(), scenes, chosen).choices).toEqual(chosen);
});

it("has a word for each key that a module names, also inside a group", () => {
  const sign = defineModule(
    {
      name: "test-sign-frontend",
      version,
      title: "Sign",
      about,
      settings: { word: { type: "word", title: "Word", default: "openNow" } },
    },
    () => {
      throw new Error("Nothing runs here.");
    },
  );
  const signs = group("test-signs-frontend", {
    children: {
      one: { library: "test-sign-frontend", version },
      other: {
        library: "test-sign-frontend",
        version,
        settings: { word: "bye" },
      },
    },
  });
  const libraries = [sign, signs];
  const nothing = { settings: {}, references: {} };
  const { game } = gameOf(signs, { ...world(), libraries }, scenes, nothing);
  expect(game.text).toEqual({ en: { openNow: "Open now", bye: "Bye" } });
});

it("leaves a group that links to itself to the check of the graph", () => {
  const circle = group("test-circle-frontend", {
    children: { again: { library: "test-circle-frontend", version } },
  });
  const nothing = { settings: {}, references: {} };
  const { face } = gameOf(circle, world(circle), scenes, nothing);
  expect(face).toBeUndefined();
});
