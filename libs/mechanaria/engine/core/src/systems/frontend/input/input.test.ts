import { expect, it } from "vitest";
import { systemDescriptorSchema } from "../../../contract/index.ts";
import { samplesIn } from "../../../document/samples.test-support.ts";
import { createStandInInput, input } from "./index.ts";

const plus = { scene: "table", element: "plus" };
const minus = { scene: "table", element: "minus" };

/** An input with a button on each of these elements, which are on. */
function open(...elements: readonly { scene: string; element: string }[]) {
  const standIn = createStandInInput();
  const heard: string[] = [];
  const buttons = elements.map((element) =>
    standIn.system.watch(element, {
      held: (is) => heard.push(`${element.element} ${is ? "down" : "up"}`),
      pressed: () => heard.push(`${element.element} pressed`),
    }),
  );
  for (const button of buttons) button.set({ name: "Button", on: true });
  standIn.running.listen((event) => heard.push(event));
  return { ...standIn, heard, buttons };
}

it("uses its own descriptor as its sample", () => {
  const sample = samplesIn("valid/frontend/systems").find(
    ({ name }) => name === "input",
  );
  expect(systemDescriptorSchema.parse(sample?.json)).toEqual(input.descriptor);
});

it("tells the button on an element of a press, and no other", () => {
  const { press, heard } = open(minus, plus);
  press(plus);
  expect(heard).toEqual(["plus down", "plus up", "plus pressed"]);
});

it("does not count a press that is given up", () => {
  const { hold, release, heard } = open(plus);
  hold(plus);
  release(false);
  release(true);
  expect(heard).toEqual(["plus down", "plus up"]);
});

it("has one press at a time", () => {
  const { hold, release, heard } = open(minus, plus);
  hold(plus);
  hold(minus);
  release(true);
  expect(heard).toEqual(["plus down", "plus up", "plus pressed"]);
});

it("does not end a press that another element holds", () => {
  const { hold, release, press, heard } = open(minus, plus);
  hold(plus);
  press(minus);
  expect(heard).toEqual(["plus down"]);
  release(true);
  expect(heard).toEqual(["plus down", "plus up", "plus pressed"]);
});

it("tells elements apart by scene and by name", () => {
  const { press, heard } = open(
    { scene: "a", element: "b,c" },
    { scene: "a,b", element: "c" },
  );
  press({ scene: "a,b", element: "c" });
  expect(heard).toEqual(["c down", "c up", "c pressed"]);
});

it("does not count a press on a button that is off", () => {
  const { press, buttons, heard } = open(plus);
  buttons[0]?.set({ name: "Button", on: false });
  press(plus);
  expect(heard).toEqual([]);
});

it("drops the press under way when its button is set, even to the same", () => {
  const { hold, release, buttons, heard } = open(plus);
  hold(plus);
  buttons[0]?.set({ name: "Button", on: true });
  release(true);
  expect(heard).toEqual(["plus down", "plus up"]);
});

it("is off and has no name until it is set", () => {
  const { system, press, buttons } = createStandInInput();
  const heard: string[] = [];
  system.watch(plus, { held() {}, pressed: () => heard.push("pressed") });
  expect(buttons()).toEqual([{ element: plus, name: "", on: false }]);
  press(plus);
  expect(heard).toEqual([]);
});

it("announces Space, and passes on that a press means skip", async () => {
  const { pressSpace, running, heard } = open();
  pressSpace();
  await running.call("skip");
  expect(heard).toEqual(["spinPressed", "skipPressed"]);
});
