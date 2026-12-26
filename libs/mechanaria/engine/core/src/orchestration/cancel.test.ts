import { describe, expect, it } from "vitest";
import { createRunning, type Data } from "../contract/index.ts";
import {
  all,
  createStage,
  hear,
  log,
  move,
  run,
  set,
  settle,
  wait,
  type Stage,
} from "./stand-ins.test-support.ts";

/** Every block, with calls that wait and that go on, and values set before and after. */
const sample = {
  it: {
    title: "Show a win",
    do: [
      move("reels", "new grid", { wait: false }),
      wait(3),
      set("shown.grid", "new grid"),
      hear("reels", "moved"),
      all(
        "together",
        all(
          "first-of",
          all("sequence", move("counter", "500"), set("shown.count", "500")),
          hear("light", "pressed"),
        ),
        { block: "run", orchestration: "blink" },
      ),
      {
        block: "if",
        condition: {
          left: { from: "shown.count" },
          is: "equal",
          right: { value: "500" },
        },
        then: [move("counter", "900", { into: "kept" })],
      },
      set("shown.count", "900"),
      move("reels", "last grid", { wait: false }),
      log("end"),
      set("shown.grid", "last grid"),
    ],
  },
  blink: {
    title: "Blink",
    do: [
      {
        block: "for-each",
        item: "color",
        in: { value: ["red", "blue"] },
        do: [
          {
            block: "call",
            target: "light",
            trigger: "move",
            with: { to: { from: "color" }, ms: { value: 4 } },
          },
          { block: "set", field: "shown.light", to: { from: "color" } },
        ],
      },
    ],
  },
};

const fieldsOf = ({ model }: Stage) =>
  Object.keys(model.fields).map((name) => model.reader.read(name));
const callsOf = ({ reels, counter, light }: Stage) =>
  [reels, counter, light].map(({ calls }) => calls.length);

/** Checks that nothing is left of a cancelled run, now or later. */
async function expectGone(stage: Stage, when: string) {
  expect(stage.allDrawn(), when).toBe(true);
  expect(stage.pending(), when).toBe(0);
  const before = [fieldsOf(stage), callsOf(stage), [...stage.log]];
  for (const module of [stage.reels, stage.counter, stage.light]) {
    module.press();
  }
  await stage.advance(100);
  expect([fieldsOf(stage), callsOf(stage), [...stage.log]], when).toEqual(
    before,
  );
  expect(stage.allDrawn(), when).toBe(true);
  expect(stage.reported, when).toEqual([]);
}

describe("cancelling at every point leaves what the model describes", () => {
  it("between any two things that happen", async () => {
    let cancelled = 0;
    for (let point = 0; ; point += 1) {
      const stage = createStage(sample);
      const { done, cancel } = stage.runner.start("it", stage.scope);
      for (let turn = 0; turn < point; turn += 1) {
        // Eight chances for what waits for no clock, then a millisecond.
        if (turn % 9 === 8) stage.clock.advance(1);
        else await Promise.resolve();
      }
      cancel();
      if ((await done) === "finished") break;
      cancelled += 1;
      await expectGone(stage, `at point ${point}`);
    }
    // 30 milliseconds, each with its eight chances.
    expect(cancelled).toBeGreaterThan(200);
  });

  it("from a subscriber, at every write", async () => {
    let writes = 0;
    for (let point = 1; ; point += 1) {
      const stage = createStage(sample);
      const { done, cancel } = stage.runner.start("it", stage.scope);
      let count = 0;
      stage.model.reader.subscribe(Object.keys(stage.model.fields), () => {
        count += 1;
        if (count === point) cancel();
      });
      await stage.advance(100);
      if ((await done) === "finished") break;
      writes += 1;
      await expectGone(stage, `at write ${point}`);
    }
    // Every write of the sample, `into` among them.
    expect(writes).toBe(8);
  });

  it("from a listener, at every event a module announces", async () => {
    let events = 0;
    for (let point = 1; ; point += 1) {
      const stage = createStage(sample);
      let count = 0;
      const modules = [stage.reels, stage.counter, stage.light];
      const stops = modules.map(({ running }) =>
        running.listen(() => {
          count += 1;
          if (count === point) run.cancel();
        }),
      );
      const run = stage.runner.start("it", stage.scope);
      await stage.advance(100);
      stops.forEach((stop) => stop());
      if ((await run.done) === "finished") break;
      events += 1;
      await expectGone(stage, `at event ${point}`);
    }
    // `passed` and `moved` of the five calls that the run outlives.
    expect(events).toBe(10);
  });
});

describe("a cancel", () => {
  it("snaps only the modules that the run touched", async () => {
    const stage = run([move("reels", "new"), move("counter", "5")]);
    void stage.light.running.call("move", { to: "red" });
    await stage.advance(5);
    stage.run.cancel();
    expect(stage.reels.snaps()).toBe(1);
    expect(stage.counter.snaps()).toBe(0);
    expect(stage.light.snaps()).toBe(0);
    await stage.advance(5);
    expect(stage.light.drawn()).toBe("red");
  });

  it("also snaps a module whose trigger had finished", async () => {
    const stage = run([
      all("together", move("counter", "5")),
      wait(100),
      set("shown.count", "5"),
    ]);
    await stage.advance(50);
    expect(stage.counter.drawn()).toBe("5");
    stage.run.cancel();
    expect(stage.counter.drawn()).toBe("0");
  });

  it("does nothing the second time, or once the run has ended", async () => {
    const stage = run([move("counter", "5")]);
    await stage.advance(2);
    stage.run.cancel();
    stage.run.cancel();
    expect(stage.counter.snaps()).toBe(1);
    await expect(stage.run.done).resolves.toBe("cancelled");

    const ended = run([move("counter", "5")]);
    await ended.advance(10);
    ended.run.cancel();
    expect(ended.counter.snaps()).toBe(0);
    expect(ended.counter.drawn()).toBe("5");
    await expect(ended.run.done).resolves.toBe("finished");
  });

  it("stops the blocks after a set that caused it", () => {
    const stage = createStage({
      it: { title: "It", do: [wait(1), log("a"), log("b")] },
    });
    const run = stage.runner.start("it", stage.scope);
    stage.model.reader.subscribe(["log"], () => run.cancel());
    stage.clock.advance(1);
    expect(stage.log).toEqual(["1 a"]);
  });

  it("holds when it comes from inside the call of a trigger", async () => {
    const stage = createStage({
      it: { title: "It", do: [wait(1), move("reels", "new")] },
    });
    // It announces before it starts to move, so the first snap comes too early.
    let moving = false;
    let snaps = 0;
    const running = createRunning(stage.reels.offer, (announce) => ({
      triggers: {
        move: () => {
          announce("passed");
          moving = true;
          return new Promise<Data>(() => {});
        },
      },
      snap: () => {
        moving = false;
        snaps += 1;
      },
    }));
    const { offer } = stage.reels;
    const scope = { ...stage.scope, targets: { reels: { offer, running } } };
    const run = stage.runner.start("it", scope);
    running.listen(() => run.cancel());
    stage.clock.advance(1);
    expect({ moving, snaps }).toEqual({ moving: false, snaps: 2 });
    await expect(run.done).resolves.toBe("cancelled");
  });

  it("ends a run whose trigger someone else cut short", async () => {
    let abort = () => {};
    const stage = createStage({
      it: { title: "It", do: [move("reels", "new"), log("next")] },
    });
    const { offer } = stage.reels;
    const running = createRunning(offer, () => ({
      triggers: {
        move: () =>
          new Promise<Data>((_, reject) => {
            abort = () => reject(new Error("aborted"));
          }),
      },
      snap: () => abort(),
    }));
    const scope = { ...stage.scope, targets: { reels: { offer, running } } };
    const run = stage.runner.start("it", scope);
    let ended = "";
    void run.done.then((how) => (ended = how));
    running.snap();
    await settle();
    // The call never settles, so only a cancel gets the run out of its wait.
    expect(ended).toBe("");
    run.cancel();
    await settle();
    expect(ended).toBe("cancelled");
    expect(stage.log).toEqual([]);
    expect(stage.reported).toEqual([]);
  });

  it("silences a trigger that fails because of it", async () => {
    const stage = createStage({
      it: { title: "It", do: [move("reels", "new")] },
    });
    let abort = () => {};
    const { offer } = stage.reels;
    const running = createRunning(offer, () => ({
      triggers: {
        move: () =>
          new Promise<Data>((_, reject) => {
            abort = () => reject(new Error("aborted"));
          }),
      },
      snap: () => abort(),
    }));
    const scope = { ...stage.scope, targets: { reels: { offer, running } } };
    const run = stage.runner.start("it", scope);
    run.cancel();
    await settle();
    await expect(run.done).resolves.toBe("cancelled");
    expect(stage.reported).toEqual([]);
  });
});

describe("a module that two orchestrations use", () => {
  const two = {
    short: { title: "Short", do: [move("counter", "5")] },
    long: {
      title: "Long",
      do: [
        {
          ...move("counter", "9"),
          with: { to: { value: "9" }, ms: { value: 40 } },
        },
        log("long went on"),
        wait(50),
      ],
    },
  };

  it("is snapped only when no other run waits for it", async () => {
    const stage = createStage(two);
    const short = stage.runner.start("short", stage.scope);
    const long = stage.runner.start("long", stage.scope);
    await stage.advance(5);
    short.cancel();
    await expect(short.done).resolves.toBe("cancelled");
    expect(stage.counter.snaps()).toBe(0);
    await stage.advance(35);
    // As soon as the trigger is done, while the run goes on.
    expect(stage.log).toEqual(["40 long went on"]);
    expect(stage.counter.snaps()).toBe(1);
    expect(stage.counter.drawn()).toBe("0");
    await stage.advance(50);
    await expect(long.done).resolves.toBe("finished");
    expect(stage.counter.snaps()).toBe(1);
  });

  it("is snapped once when both are cancelled", async () => {
    const stage = createStage(two);
    const runs = ["short", "long"].map((name) =>
      stage.runner.start(name, stage.scope),
    );
    await stage.advance(5);
    for (const { cancel } of runs) cancel();
    expect(stage.counter.snaps()).toBe(1);
    expect(stage.counter.drawn()).toBe("0");
  });

  it("is snapped even while it moves for a run that has ended", async () => {
    const stage = createStage({
      ...two,
      loose: { title: "Loose", do: [move("counter", "7", { wait: false })] },
    });
    stage.runner.start("loose", stage.scope);
    stage.runner.start("short", stage.scope).cancel();
    expect(stage.counter.drawn()).toBe("0");
    await stage.advance(20);
    expect(stage.counter.drawn()).toBe("0");
  });

  it("follows the same rule between branches of one run", async () => {
    const stage = run([
      all(
        "together",
        all("first-of", move("counter", "5"), wait(3)),
        all("sequence", move("counter", "9"), log("went on")),
      ),
    ]);
    await stage.advance(3);
    expect(stage.counter.snaps()).toBe(0);
    await stage.advance(10);
    expect(stage.log).toEqual(["10 went on"]);
    expect(stage.counter.snaps()).toBe(1);
  });
});
