import { describe, expect, it, vi } from "vitest";
import type { Steps } from "../orchestration/index.ts";
import { stepsOfAnswers } from "./index.ts";
import {
  call,
  event,
  hear,
  keep,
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
  shown,
  together,
  wait,
} from "./stand-ins.test-support.ts";

/** Has a trigger of its own, exposes another, shows one child whole and hides one. */
const pair = library("test-pair-frontend", {
  children: { left: lamp("left"), right: lamp("right") },
  fields: { ...shown("left", "right"), given: { type: "data", start: null } },
  triggers: {
    play: { with: { to: { type: "data" } }, finishes: "played" },
  },
  exposes: {
    triggers: { light: { child: "left", trigger: "move" } },
    events: {
      tapped: { child: "left", event: "pressed" },
      lit: { child: "left", event: "moved" },
    },
    children: { second: "right" },
  },
  orchestrations: {
    play: onTrigger(
      "play",
      keep("given", "event.to"),
      together(move("left", "on"), move("right", "on")),
      set("shown.left", "on"),
      set("shown.right", "on"),
    ),
  },
});
const groups = [pair];
const children = { pair: link("test-pair-frontend") };
const play = (more = {}) =>
  call("pair", "play", { with: { to: { value: 5 } }, ...more });
const light = (to: string) =>
  call("pair", "light", { with: { to: { value: to } } });

type Built = ReturnType<typeof run>;
const start = ({ graph }: Built, kind: string) =>
  graph.start(graph.answersTo(event(kind)).phases);

/** A game that answers each kind of event with these blocks. */
const answering = (blocks: Readonly<Record<string, unknown[]>>) =>
  run(
    {
      children,
      fields: { done: { type: "text", start: "" } },
      orchestrations: Object.fromEntries(
        Object.entries(blocks).map(([kind, them], index) => [
          `it${index}`,
          onRound(kind, them),
        ]),
      ),
    },
    { groups },
  );

describe("a group looks like a module from outside", () => {
  it("finishes its own trigger when everything that answers it has", async () => {
    const stage = run({ children }, { groups });
    const group = stage.child("pair");
    const heard: unknown[] = [];
    group.listen((name, data) => {
      heard.push([stage.clock.system.now(), name, data]);
    });
    const called = group.call("play", { to: 5 }).then(() => heard.length);
    await stage.advance(10);
    expect(heard).toEqual([
      [10, "lit", { to: "on" }],
      [10, "played", {}],
    ]);
    // The event comes before the call resolves, as with a module.
    await expect(called).resolves.toBe(2);
    expect(stage.graph.model.reader.read("given")).toBe(5);
  });

  it("passes on an exposed trigger, and says once that it finished", async () => {
    const stage = run({ children }, { groups });
    const group = stage.child("pair");
    const heard: unknown[] = [];
    group.listen((name, data) => heard.push([name, data]));
    const called = group.call("light", { to: "red" });
    stage.lamp("left").press(3);
    stage.lamp("right").press(4);
    await stage.advance(10);
    await expect(called).resolves.toEqual({ to: "red" });
    expect(heard).toEqual([
      ["tapped", { by: 3 }],
      ["lit", { to: "red" }],
    ]);
  });

  it("refuses what it does not show", async () => {
    const group = run({ children }, { groups }).child("pair");
    await expect(group.call("move", { to: 1 })).rejects.toThrow('"move"');
    await expect(group.call("constructor")).rejects.toThrow('"constructor"');
  });

  it("snaps everything inside, and cuts its triggers short", async () => {
    const stage = run({ children }, { groups });
    const group = stage.child("pair");
    const settled = vi.fn();
    group.call("play", { to: 5 }).then(settled, settled);
    await stage.advance(5);
    group.snap();
    expect(stage.allDrawn()).toBe(true);
    expect(stage.clock.waiting()).toBe(0);
    await stage.advance(50);
    expect(settled).not.toHaveBeenCalled();
    expect(stage.graph.model.reader.read("shown.left")).toBe("off");
  });

  it("snaps each module once, also one that its own trigger had moved", async () => {
    const stage = run({ children }, { groups });
    const group = stage.child("pair");
    void group.call("play", { to: 5 });
    await stage.advance(5);
    group.snap();
    expect(stage.lamp("left").snaps()).toBe(1);
    expect(stage.lamp("right").snaps()).toBe(1);
  });

  it("cannot go on once a snap comes from inside its own trigger", async () => {
    const stage = run({ children }, { groups });
    const group = stage.child("pair");
    stage.graph.model.reader.subscribe(["given"], () => group.snap());
    const settled = vi.fn();
    group.call("play", { to: 5 }).then(settled, settled);
    await stage.advance(20);
    expect(stage.lamp("left").calls).toEqual([]);
    expect(settled).not.toHaveBeenCalled();
  });

  it("says nothing of a trigger that a snap cut short in its last moment", async () => {
    const quick = library("test-quick-frontend", {
      fields: { last: { type: "number", start: 0 } },
      triggers: { play: { finishes: "played" } },
      orchestrations: { play: onTrigger("play", set("last", 1)) },
    });
    const stage = run(
      { children: { quick: link("test-quick-frontend") } },
      { groups: [quick] },
    );
    const group = stage.child("quick");
    const settled = vi.fn();
    group.listen(settled);
    // After the last block, and before anyone is told that it was the last.
    stage.graph.model.reader.subscribe(["last"], () =>
      queueMicrotask(() => group.snap()),
    );
    group.call("play").then(settled, settled);
    await stage.advance(1);
    expect(stage.graph.model.reader.read("last")).toBe(1);
    expect(settled).not.toHaveBeenCalled();
  });

  it("says nothing of a trigger that failed just before a snap cut it short", async () => {
    const quick = library("test-quick-frontend", {
      fields: { last: { type: "number", start: 0 } },
      triggers: { play: { finishes: "played" } },
      orchestrations: { play: onTrigger("play", set("last", 1)) },
    });
    const stage = run(
      { children: { quick: link("test-quick-frontend") } },
      { groups: [quick] },
    );
    const group = stage.child("quick");
    const settled = vi.fn();
    stage.graph.model.reader.subscribe(["last"], () => {
      queueMicrotask(() => group.snap());
      throw new Error("it broke");
    });
    group.call("play").then(settled, settled);
    await stage.advance(1);
    expect(settled).not.toHaveBeenCalled();
  });

  it("fails its trigger when what answers it fails", async () => {
    const broken = library("test-broken-frontend", {
      children: { it: link("test-lamp-frontend") },
      triggers: { play: { finishes: "played" } },
      orchestrations: { play: onTrigger("play", call("it", "fail")) },
    });
    const stage = run(
      { children: { broken: link("test-broken-frontend") } },
      { groups: [broken] },
    );
    const called = stage.child("broken").call("play");
    const failed = expect(called).rejects.toThrow("it broke");
    await stage.advance(10);
    await failed;
    expect(stage.reported).toEqual([]);
  });
});

describe("a run that calls into a group", () => {
  it("waits for a trigger of the group, and hears its events", async () => {
    const stage = answering({
      drawn: [
        play({ wait: false }),
        wait(12),
        // It has finished by now, so this wait ends at once.
        hear("pair", "played"),
        { ...light("red"), into: "given" },
        hear("pair", "tapped"),
        set("done", "yes"),
      ],
    });
    const { done } = start(stage, "drawn");
    await stage.advance(22);
    expect(stage.graph.model.reader.read("given")).toEqual({ to: "red" });
    stage.lamp("left").press();
    expect(stage.log.at(-1)).toBe('22 done "yes"');
    await expect(done).resolves.toBe("finished");
  });

  it.each([true, false])(
    "leaves nothing of the group going when it is cancelled, waiting: %s",
    async (waiting) => {
      const stage = answering({
        drawn: [play({ wait: waiting }), hear("pair", "tapped")],
      });
      const { cancel } = start(stage, "drawn");
      await stage.advance(5);
      cancel();
      expect(stage.allDrawn()).toBe(true);
      expect(stage.clock.waiting()).toBe(0);
      const before = [...stage.log];
      await stage.advance(50);
      expect(stage.log).toEqual(before);
    },
  );

  it("has the group's modules drawn again, also when its trigger had finished", async () => {
    // Nothing sets the field, so the lamp differs from the model until the snap.
    const loose = library("test-loose-frontend", {
      children: { it: link("test-lamp-frontend") },
      triggers: { play: { finishes: "played" } },
      orchestrations: { play: onTrigger("play", move("it", "on")) },
    });
    const stage = run(
      {
        children: { loose: link("test-loose-frontend") },
        orchestrations: {
          it: onRound("drawn", [call("loose", "play"), wait(50)]),
        },
      },
      { groups: [loose] },
    );
    const { cancel } = start(stage, "drawn");
    await stage.advance(20);
    expect(stage.lamp("lamp").drawn()).toBe("on");
    cancel();
    expect(stage.lamp("lamp").drawn()).toBe("off");
  });

  it("does not cut short what another run has going on the same child", async () => {
    const stage = answering({
      drawn: [play()],
      "grid-revealed": [wait(5), move("pair.second", "other")],
      "spin-started": [wait(5), light("other")],
    });
    const group = start(stage, "drawn");
    const others = ["grid-revealed", "spin-started"].map((kind) =>
      start(stage, kind),
    );
    await stage.advance(7);
    group.cancel();
    // Another run has a trigger going on each child, so their snap waits for it.
    expect(stage.lamp("left").snaps()).toBe(0);
    expect(stage.lamp("right").snaps()).toBe(0);
    await stage.advance(8);
    await expect(Promise.all(others.map(({ done }) => done))).resolves.toEqual([
      "finished",
      "finished",
    ]);
    expect(stage.allDrawn()).toBe(true);
    // The group's own orchestration went no further.
    expect(stage.graph.model.reader.read("shown.left")).toBe("off");
  });

  it("stops its own call when another run has the same trigger of the group going", async () => {
    const stage = answering({
      drawn: [play()],
      "grid-revealed": [wait(5), play()],
    });
    const one = start(stage, "drawn");
    const two = start(stage, "grid-revealed");
    await stage.advance(7);
    one.cancel();
    await stage.advance(4);
    // The first would have set this at 10. The second does at 15.
    expect(stage.graph.model.reader.read("shown.left")).toBe("off");
    await stage.advance(5);
    await expect(two.done).resolves.toBe("finished");
    expect(stage.graph.model.reader.read("shown.left")).toBe("on");
    expect(stage.allDrawn()).toBe(true);
  });

  it("has a failure reported of a trigger that it left alone", async () => {
    const broken = library("test-broken-frontend", {
      children: { it: link("test-lamp-frontend") },
      triggers: { play: { finishes: "played" } },
      orchestrations: { play: onTrigger("play", call("it", "fail")) },
    });
    const stage = run(
      {
        children: { broken: link("test-broken-frontend") },
        orchestrations: {
          it: onRound("drawn", [call("broken", "play", { wait: false })]),
        },
      },
      { groups: [broken] },
    );
    await expect(start(stage, "drawn").done).resolves.toBe("finished");
    await stage.advance(10);
    expect(stage.reported.map(String)).toEqual(["Error: it broke"]);
  });

  it("stops all it called before a snap can be heard by any of it", () => {
    const loud = library("test-loud-frontend", {
      children: { it: lamp("lamp", { settings: { speaks: true } }) },
      fields: { ...shown("lamp"), heard: { type: "data", start: null } },
      triggers: {
        moves: { finishes: "hasMoved" },
        hears: { finishes: "hasHeard" },
      },
      orchestrations: {
        moves: onTrigger("moves", move("it", "on")),
        hears: onTrigger("hears", hear("it", "pressed"), set("heard", true)),
      },
    });
    const stage = run(
      {
        children: { loud: link("test-loud-frontend") },
        orchestrations: {
          it: onRound("drawn", [
            together(call("loud", "moves"), call("loud", "hears")),
          ]),
        },
      },
      { groups: [loud] },
    );
    start(stage, "drawn").cancel();
    expect(stage.lamp("lamp").snaps()).toBe(1);
    expect(stage.graph.model.reader.read("heard")).toBeNull();
  });

  it("holds up no other module of the group when the graph snaps", async () => {
    const some = library("test-some-frontend", {
      children: { used: lamp("used"), idle: lamp("idle") },
      fields: shown("used", "idle"),
      triggers: { play: { finishes: "played" } },
      exposes: { children: { idle: "idle" } },
      orchestrations: { play: onTrigger("play", move("used", "on"), wait(20)) },
    });
    const stage = run(
      {
        children: { some: link("test-some-frontend") },
        orchestrations: {
          group: onRound("drawn", [call("some", "play")]),
          idle: onRound("grid-revealed", [move("some.idle", "on")]),
        },
      },
      { groups: [some] },
    );
    start(stage, "drawn");
    start(stage, "grid-revealed");
    await stage.advance(12);
    expect(stage.lamp("idle").drawn()).toBe("on");
    stage.graph.snap();
    expect(stage.lamp("idle").drawn()).toBe("off");
  });

  it("leaves alone what another run started in the group and left going", async () => {
    const stage = answering({
      drawn: [play()],
      "grid-revealed": [play({ wait: false })],
    });
    start(stage, "grid-revealed");
    await stage.advance(1);
    const { cancel } = start(stage, "drawn");
    await stage.advance(1);
    cancel();
    await stage.advance(8);
    expect(stage.graph.model.reader.read("shown.left")).toBe("on");
  });

  it("waits for its own call, not for another one that ends with the same event", async () => {
    const stage = answering({
      drawn: [play()],
      "grid-revealed": [
        wait(5),
        play({ wait: false }),
        hear("pair", "played"),
        set("done", "yes"),
      ],
    });
    start(stage, "drawn");
    start(stage, "grid-revealed");
    await stage.advance(20);
    // The first call ended at 10, and its own at 15.
    expect(stage.log.at(-1)).toBe('15 done "yes"');
  });

  it("keeps the call that it waits for when another branch wakes up while it begins", async () => {
    const stage = answering({
      drawn: [
        together(
          {
            block: "sequence",
            do: [
              hear("pair", "tapped"),
              { ...hear("pair", "played"), into: "given" },
              set("done", "heard"),
            ],
          },
          { block: "sequence", do: [play(), set("shown.right", "called")] },
        ),
      ],
    });
    // The first block of the group's trigger sets this.
    const stop = stage.graph.model.reader.subscribe(["given"], () => {
      stop();
      stage.lamp("left").press();
    });
    const { done } = start(stage, "drawn");
    await stage.advance(10);
    await expect(done).resolves.toBe("finished");
    // The one that woke up hears the event, as it would that of any other run.
    expect(stage.log.slice(-3)).toEqual([
      "10 given {}",
      '10 done "heard"',
      '10 shown.right "called"',
    ]);
  });

  it("keeps a call going that another branch waits for, when the one that made it loses", async () => {
    const stage = answering({
      drawn: [
        together(
          {
            block: "first-of",
            do: [
              {
                block: "sequence",
                do: [play({ wait: false }), wait(50)],
              },
              wait(5),
            ],
          },
          {
            block: "sequence",
            do: [wait(1), hear("pair", "played"), set("done", "yes"), wait(9)],
          },
        ),
      ],
    });
    const { cancel } = start(stage, "drawn");
    await stage.advance(12);
    expect(stage.log.at(-1)).toBe('10 done "yes"');
    // It belongs to the branch that waited, and a cancel still reaches it.
    const { snaps } = stage.lamp("left");
    const before = snaps();
    cancel();
    expect(snaps()).toBe(before + 1);
  });

  it("leaves a trigger alone that it did not wait for, until the graph snaps", async () => {
    const stage = answering({ drawn: [play({ wait: false })] });
    await expect(start(stage, "drawn").done).resolves.toBe("finished");
    await stage.advance(5);
    expect(stage.lamp("left").drawn()).toBe("moving");
    stage.graph.snap();
    expect(stage.allDrawn()).toBe(true);
    await stage.advance(50);
    expect(stage.graph.model.reader.read("shown.left")).toBe("off");
    expect(stage.reported).toEqual([]);
  });

  it("goes on when the graph snaps, and its modules snap once it is done with them", async () => {
    const stage = answering({ drawn: [play(), set("done", "yes")] });
    const { done } = start(stage, "drawn");
    await stage.advance(5);
    stage.graph.snap();
    expect(stage.lamp("left").snaps()).toBe(0);
    await stage.advance(6);
    await expect(done).resolves.toBe("finished");
    expect(stage.lamp("left").snaps()).toBeGreaterThan(0);
    expect(stage.allDrawn()).toBe(true);
  });
});

it("the end of a group's own trigger starts what listens to it", async () => {
  const stage = run(
    {
      children,
      fields: { done: { type: "text", start: "" } },
      orchestrations: {
        it: onRound("drawn", [play()]),
        then: onEvent("pair", "played", set("done", "yes")),
      },
    },
    { groups },
  );
  start(stage, "drawn");
  await stage.advance(10);
  expect(stage.log.at(-1)).toBe('10 done "yes"');
});

it("a jump finds what a group's own trigger sets, and calls nothing", async () => {
  const blocks = { drawn: [play(), keep("done", "event.payload.kind")] };
  const jumped = answering(blocks);
  const { model } = jumped.graph;
  const goThrough = (steps: Steps) => {
    for (const step of steps) {
      if (step.do === "set") model.write(step.field, step.value);
      if (step.do === "call" && step.inside) goThrough(step.inside.steps());
      if (step.do === "together") step.branches.forEach(goThrough);
    }
  };
  const { phases } = jumped.graph.answersTo(event("drawn"));
  goThrough(stepsOfAnswers(phases, model));
  expect(jumped.lamp("left").calls).toEqual([]);

  const live = answering(blocks);
  start(live, "drawn");
  await live.advance(10);
  const fieldsOf = ({ graph }: Built) =>
    Object.keys(model.fields).map((name) => graph.model.reader.read(name));
  expect(fieldsOf(jumped)).toEqual(fieldsOf(live));
  expect(model.reader.read("given")).toBe(5);
});

describe("groups inside groups", () => {
  const outer = library("test-outer-frontend", {
    children: { inner: link("test-pair-frontend") },
    triggers: { all: { finishes: "allDone" } },
    exposes: {
      triggers: { glow: { child: "inner", trigger: "light" } },
      events: { touched: { child: "inner", event: "tapped" } },
      children: { inner: "inner" },
    },
    orchestrations: {
      all: onTrigger(
        "all",
        call("inner", "play", { with: { to: { value: 1 } } }),
      ),
    },
  });
  const build = () =>
    run(
      {
        children: { outer: link("test-outer-frontend") },
        fields: { kept: { type: "data", start: null } },
        orchestrations: {
          all: onRound("drawn", [call("outer", "all")]),
          glow: onRound("grid-revealed", [
            call("outer", "glow", {
              with: { to: { value: "red" } },
              into: "kept",
            }),
          ]),
          whole: onRound("spin-started", [move("outer.inner.second", "blue")]),
          touched: onEvent("outer", "touched", keep("kept", "event.by")),
        },
      },
      { groups: [pair, outer] },
    );

  it("reach the module itself through every level", async () => {
    const stage = build();
    start(stage, "grid-revealed");
    start(stage, "spin-started");
    expect(stage.lamp("left").calls).toEqual([{ to: "red" }]);
    expect(stage.lamp("right").calls).toEqual([{ to: "blue" }]);
    await stage.advance(10);
    expect(stage.graph.model.reader.read("kept")).toEqual({ to: "red" });
    stage.lamp("left").press(9);
    expect(stage.graph.model.reader.read("kept")).toBe(9);
  });

  it("stop at every level when a run is cancelled", async () => {
    const stage = build();
    const { cancel } = start(stage, "drawn");
    await stage.advance(5);
    expect(stage.lamp("left").drawn()).toBe("moving");
    cancel();
    expect(stage.allDrawn()).toBe(true);
    await stage.advance(50);
    expect(stage.graph.model.reader.read("shown.left")).toBe("off");
  });

  it("reach only what the game's own groups expose", () => {
    const { graph } = run({
      children: {
        mine: own({
          children: { it: lamp("lamp"), hidden: lamp("lamp") },
          exposes: { children: { front: "it" } },
        }),
      },
    });
    expect(Object.keys(graph.scope.targets)).toEqual([
      "clock",
      "mine",
      "mine.front",
    ]);
  });
});

it("one library linked twice makes two groups that share nothing but the model", async () => {
  const single = library("test-single-frontend", {
    children: { it: link("test-lamp-frontend") },
    triggers: { play: { finishes: "played" } },
    exposes: {
      settings: Object.fromEntries(
        ["name", "shows", "ms"].map((setting) => [
          setting,
          { child: "it", setting },
        ]),
      ),
    },
    orchestrations: { play: onTrigger("play", move("it", "on")) },
  });
  const copy = (name: string, more: object = {}) =>
    link("test-single-frontend", {
      settings: { name, shows: `shown.${name}` },
      ...more,
    });
  const stage = run(
    {
      fields: shown("one", "two"),
      children: {
        one: copy("one"),
        two: copy("two", {
          settings: { name: "two", shows: "shown.two", ms: 8 },
          references: { "it.click": { sound: "chime" } },
          orchestrations: { play: onTrigger("play", move("it", "mine")) },
        }),
      },
    },
    { groups: [single] },
  );
  const heard: string[] = [];
  for (const name of ["one", "two"]) {
    stage.child(name).listen((event) => {
      heard.push(`${stage.clock.system.now()} ${name} ${event}`);
    });
  }
  const [one, two] = [stage.lamp("one"), stage.lamp("two")];
  void stage.child("one").call("play");
  expect([one.calls, two.calls]).toEqual([[{ to: "on" }], []]);
  void stage.child("two").call("play");
  stage.child("one").snap();
  expect([one.drawn(), two.drawn()]).toEqual(["off", "moving"]);
  await stage.advance(10);
  expect(two.calls).toEqual([{ to: "mine" }]);
  expect(heard).toEqual(["8 two played"]);
  expect([one.references["click"], two.references["click"]]).toEqual([
    undefined,
    { sound: "chime" },
  ]);
});
