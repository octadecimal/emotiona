import {
  checkModuleDescriptor,
  mustPass,
  type ModuleDescriptor,
  type ReferenceTarget,
} from "mechanaria-engine-core/contract";
import {
  clock,
  createStandInClock,
} from "mechanaria-engine-core/systems/clock";
import { stage } from "mechanaria-engine-core/systems/frontend/stage";
import type { SceneElement } from "mechanaria-engine-frontend/scene";
import { expect, it } from "vitest";
import { createModel, moduleContext } from "./context.ts";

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
const scenes = {
  table: {
    elements: [
      element("lamp", "lamp"),
      element("win", "win", [
        element("win-box", "box", [element("win-value", "value")]),
        element("win-label", "label"),
      ]),
      element("bet", "bet", [element("bet-label", "label")]),
    ],
  },
};
const describeModule = (more: object): ModuleDescriptor =>
  mustPass(
    "The test descriptor",
    checkModuleDescriptor({
      name: "mechanaria-readout-frontend",
      version: "0.1.0",
      title: "Readout",
      about: "Shows an amount.",
      ...more,
    }),
  );
const part = (name: string) => ({ kind: "element", title: name, part: name });
const root = { kind: "element", title: "Root" };
const amount = {
  type: "field",
  title: "Shows",
  of: "money",
  default: "shown.win",
};

it("points a module at the innermost element that has all its parts", () => {
  // As in a scene where one group holds everything that a player reads or presses.
  const [lamp, win, bet] = scenes.table.elements;
  if (!lamp || !win || !bet) throw new Error("The table is not whole.");
  const panel = {
    table: { elements: [lamp, element("hud", "hud", [win, bet])] },
  };
  const descriptor = describeModule({
    references: { root, label: part("label") },
  });
  const referencesFor = (chosen?: object) =>
    moduleContext(
      descriptor,
      createModel([descriptor]),
      [],
      panel,
      chosen as ReferenceTarget | undefined,
    ).references;
  expect(referencesFor()).toEqual({
    root: { scene: "table", element: "win" },
    label: { scene: "table", element: "win-label" },
  });
  // A person may choose another root, also one without the parts.
  expect(referencesFor({ scene: "table", element: "bet" })).toEqual({
    root: { scene: "table", element: "bet" },
    label: { scene: "table", element: "bet-label" },
  });
  expect(referencesFor({ scene: "table", element: "lamp" })).toEqual({
    root: { scene: "table", element: "lamp" },
  });
  expect(() => referencesFor({ scene: "table", element: "moon" })).toThrow(
    "moon",
  );
});

it("points a module without parts at the first element", () => {
  const descriptor = describeModule({ references: { root } });
  expect(
    moduleContext(descriptor, createModel([descriptor]), [], scenes).references,
  ).toEqual({ root: { scene: "table", element: "lamp" } });
});

it("points a module at the first element that has all its parts", () => {
  const descriptor = describeModule({
    references: {
      root,
      label: part("label"),
      value: part("value"),
      chime: { kind: "sound", title: "Chime" },
    },
  });
  const { references } = moduleContext(
    descriptor,
    createModel([descriptor]),
    [],
    scenes,
  );
  expect(references).toEqual({
    root: { scene: "table", element: "win" },
    label: { scene: "table", element: "win-label" },
    value: { scene: "table", element: "win-value" },
  });
});

it("leaves references unset when no element has the parts", () => {
  const descriptor = describeModule({
    references: { root, face: part("face") },
  });
  expect(
    moduleContext(descriptor, createModel([descriptor]), [], scenes).references,
  ).toEqual({});
});

it("gives a module its defaults, its words and the systems of the page", () => {
  const descriptor = describeModule({
    settings: {
      amount,
      time: { type: "number", title: "Time", default: 600 },
    },
  });
  const standIn = createStandInClock();
  const context = moduleContext(
    descriptor,
    createModel([descriptor]),
    [standIn],
    scenes,
  );
  expect(context.settings).toEqual({ amount: "shown.win", time: 600 });
  expect(context.word("bet")).toBe("bet");
  expect(context.system(clock)).toBe(standIn.system);
  expect(() => context.system(stage)).toThrow("stage");
});

it("has a field for whatever the modules declare or follow, and tells who listens", () => {
  const model = createModel([
    describeModule({
      settings: { amount },
      fields: { "shown.grid": { type: "data", start: [["cherry"]] } },
    }),
  ]);
  expect(model.fields()).toEqual(["shown.grid", "shown.win"]);
  expect(model.read("shown.grid")).toEqual([["cherry"]]);
  expect(model.read("shown.win")).toBe("0");
  expect(() => model.read("shown.bet")).toThrow("shown.bet");
  let heard = 0;
  const stop = model.subscribe(["shown.win"], () => heard++);
  model.write("shown.win", "250");
  model.write("shown.grid", []);
  expect([model.read("shown.win"), heard]).toEqual(["250", 1]);
  stop();
  model.write("shown.win", "0");
  expect(heard).toBe(1);
});
