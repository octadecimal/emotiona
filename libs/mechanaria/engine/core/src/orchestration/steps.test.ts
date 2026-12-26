import { expect, it } from "vitest";
import type { Json } from "../contract/index.ts";
import { stepsOf, type Step, type Steps } from "./index.ts";
import {
  all,
  createStage,
  hear,
  log,
  move,
  set,
  wait,
} from "./stand-ins.test-support.ts";

const orchestrations = {
  it: {
    title: "Show a win",
    do: [
      all(
        "together",
        all("sequence", move("reels", "new", { into: "kept" }), log("moved")),
        all("first-of", wait(1000), hear("light", "pressed")),
      ),
      {
        block: "if",
        condition: {
          left: { from: "event.win" },
          is: "above",
          right: { value: "0" },
        },
        then: [
          { block: "set", field: "shown.count", to: { from: "event.win" } },
        ],
      },
      { block: "run", orchestration: "end" },
    ],
  },
  end: { title: "End", do: [set("won", "7")] },
};
const given = { event: { win: "500" } };

it("gives each step with its values worked out, and does nothing itself", () => {
  const stage = createStage(orchestrations);
  const steps = stepsOf("it", stage.scope, stage.model, given);
  const together = steps.next().value as Extract<Step, { branches: unknown }>;
  expect(together.do).toBe("together");
  const [first] = together.branches;
  expect(first?.next().value).toMatchObject({
    do: "call",
    trigger: "move",
    data: { to: "new" },
    finishes: "moved",
    wait: true,
  });
  // What the event carried goes back in, and `into` becomes a step of its own.
  expect(first?.next({ to: "new" }).value).toEqual({
    do: "set",
    field: "kept",
    value: { to: "new" },
  });
  expect(stage.reels.calls).toEqual([]);
  expect(stage.model.reader.read("kept")).toEqual({});
});

it("can be gone through in no time, without calling a trigger", async () => {
  const stage = createStage(orchestrations);
  const { model, scope } = stage;
  const goThrough = (steps: Steps) => {
    for (const step of steps) {
      if (step.do === "set") model.write(step.field, step.value);
      if (step.do === "together") step.branches.forEach(goThrough);
      if (step.do === "first-of") step.branches.slice(0, 1).forEach(goThrough);
    }
  };
  goThrough(stepsOf("it", scope, model, given));
  const jumped = fieldsOf(stage);
  expect(stage.reels.calls).toEqual([]);
  expect(stage.pending()).toBe(0);

  const live = createStage(orchestrations);
  live.runner.start("it", live.scope, given);
  await live.advance(1000);
  expect(live.reels.calls).toHaveLength(1);
  // Only what an event carried is missing, because no event came.
  expect(jumped).toEqual({ ...fieldsOf(live), kept: {} });
});

function fieldsOf({
  model,
}: ReturnType<typeof createStage>): Record<string, Json> {
  return Object.fromEntries(
    Object.keys(model.fields).map((name) => [name, model.reader.read(name)]),
  );
}
