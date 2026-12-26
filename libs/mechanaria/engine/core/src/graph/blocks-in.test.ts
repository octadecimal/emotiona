import { describe, expect, it } from "vitest";
import {
  createRunning,
  type Offer,
  type RunningSystem,
} from "../contract/index.ts";
import { engineFields } from "../engine/index.ts";
import { clock } from "../systems/clock/index.ts";
import {
  answersIn,
  blocksOf,
  fieldSetBy,
  fieldsSetByRound,
  resolveGraph,
} from "./index.ts";
import {
  call,
  createLamps,
  gameOf,
  lamp,
  library,
  link,
  move,
  onEvent,
  onRound,
  onTrigger,
  own,
  run,
  set,
} from "./stand-ins.test-support.ts";

const field = (name: string) => ({ [name]: { type: "data", start: 0 } });

const inner = library("test-inner-frontend", {
  fields: { ...field("inner"), ...field("unused") },
  triggers: { go: { finishes: "gone" }, rest: { finishes: "rested" } },
  orchestrations: {
    go: onTrigger("go", set("inner", 1)),
    rest: onTrigger("rest", set("unused", 1)),
    round: onRound("drawn", [set("inner", 2)]),
  },
});
const outer = library("test-outer-frontend", {
  children: { inner: link("test-inner-frontend") },
  exposes: {
    triggers: { start: { child: "inner", trigger: "go" } },
    children: { whole: "inner" },
  },
});

const topOf = (frontend: object) =>
  resolveGraph(
    gameOf(frontend),
    "frontend",
    {
      libraries: [createLamps().library, inner, outer],
      systems: [clock.descriptor],
      engineFields,
    },
    {},
  ).top;

describe("the fields that the round may set", () => {
  const children = { outer: link("test-outer-frontend"), one: lamp("lamp") };

  it.each([
    ["through a trigger that a group exposes", call("outer", "start")],
    ["through a child that a group exposes", call("outer.whole", "go")],
  ])("are found %s", (_, block) => {
    const top = topOf({
      children,
      orchestrations: { it: onRound("drawn", [block]) },
    });
    const [mine] = answersIn(top);
    if (!mine) throw new Error("Nothing answers.");
    expect(
      blocksOf(mine).map(({ block, at }) => [fieldSetBy(block), at]),
    ).toEqual([
      [undefined, "frontend/orchestrations/it/do/0"],
      ["inner", "frontend/children/outer/orchestrations/inner.go/do/0"],
    ]);
    expect(fieldsSetByRound(top)).toEqual(["inner"]);
  });

  it("are those of every block, and of no orchestration from outside", () => {
    const top = topOf({
      children: {
        ...children,
        mine: own({
          fields: field("mine"),
          orchestrations: { it: onRound("drawn", [set("mine", 1)]) },
        }),
      },
      fields: { ...field("a"), ...field("b"), ...field("c"), ...field("d") },
      orchestrations: {
        press: onEvent("one", "pressed", set("d", 1)),
        it: onRound("drawn", [
          {
            block: "if",
            condition: {
              left: { from: "a" },
              is: "equal",
              right: { value: 0 },
            },
            then: [set("a", 1)],
            else: [{ block: "together", do: [set("b", 1)] }],
          },
          move("one", 1, { into: "c" }),
        ]),
      },
    });
    expect(fieldsSetByRound(top)).toEqual(["a", "b", "c", "inner", "mine"]);
    expect(answersIn(top).map(({ at }) => at)).toEqual([
      "frontend/orchestrations/it",
      "frontend/children/outer/orchestrations/inner.round",
      "frontend/children/mine/group/orchestrations/it",
    ]);
  });
});

it("a snap of the graph ends what a system was left doing, before the modules draw", async () => {
  const offer: Offer = {
    triggers: { play: { with: {}, finishes: "ended" } },
    events: { ended: { with: {} } },
    reads: {},
  };
  const drawn: string[] = [];
  let playing = false;
  const audio: RunningSystem<unknown> = {
    contract: { descriptor: { name: "audio", about: "Plays.", ...offer } },
    system: {},
    running: createRunning(offer, () => ({
      triggers: {
        play() {
          playing = true;
          return new Promise(() => {});
        },
      },
      snap() {
        playing = false;
        drawn.push("audio");
      },
    })),
  };
  const stage = run(
    {
      children: { one: lamp("lamp", { settings: { speaks: true } }) },
      orchestrations: {
        it: onRound("drawn", [call("audio", "play", { wait: false })]),
      },
    },
    { systems: [audio] },
  );
  stage.child("one").listen(() => drawn.push("lamp"));
  const event = { payload: { kind: "drawn" } };
  await stage.graph.start(stage.graph.answersTo(event).phases).done;
  expect(playing).toBe(true);
  stage.graph.snap();
  expect(playing).toBe(false);
  expect(drawn).toEqual(["audio", "lamp"]);
});
