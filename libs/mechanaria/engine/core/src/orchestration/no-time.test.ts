import { describe, expect, it } from "vitest";
import { createRunner } from "./index.ts";
import {
  all,
  createStage,
  fail,
  hear,
  log,
  move,
  run,
  set,
  wait,
} from "./stand-ins.test-support.ts";

const items = Array.from({ length: 5000 }, (_, index) => index);
const each = (...blocks: unknown[]) => ({
  block: "for-each",
  item: "one",
  in: { from: "event.items" },
  do: blocks,
});
const given = { event: { items, name: "a name" } };

describe("a long list of blocks that take no time", () => {
  it.each([
    ["together", all("together", set("won", "1"), set("won", "2"))],
    ["first-of", all("first-of", set("won", "1"), wait(5))],
    ["set", set("won", "1")],
  ])("does not grow the stack with %s", async (_, block) => {
    const stage = run([each(block), log("end")], given);
    expect(stage.log).toEqual(["0 end"]);
    await expect(stage.run.done).resolves.toBe("finished");
  });

  it("does not grow the stack with ends that have already come", async () => {
    const stage = run(
      [
        each(move("reels", "new", { wait: false })),
        wait(50),
        each(hear("reels", "moved")),
        log("end"),
      ],
      given,
    );
    await stage.advance(50);
    expect(stage.log).toEqual(["50 end"]);
  });

  it("fails as usual at its end", async () => {
    const stage = run(
      [
        each(all("together", set("won", "1"))),
        { block: "set", field: "won", to: { from: "event.name" } },
        fail("reels"),
      ],
      given,
    );
    await expect(stage.run.done).rejects.toThrow("money");
  });
});

it("a clock that calls back at once does not hide the next wait", async () => {
  const stage = createStage({
    it: {
      title: "It",
      do: [wait(0), hear("counter", "pressed"), wait(0), wait(9), log("late")],
    },
  });
  const { system } = stage.clock;
  const runner = createRunner({
    model: stage.model,
    clock: {
      ...system,
      after(ms, callback) {
        if (ms > 0) return system.after(ms, callback);
        callback();
        return () => {};
      },
    },
    report: () => {},
  });
  const early = runner.start("it", stage.scope);
  expect(stage.pending()).toBe(1);
  early.cancel();
  expect(stage.pending()).toBe(0);
  const late = runner.start("it", stage.scope);
  stage.counter.press();
  expect(stage.pending()).toBe(1);
  late.cancel();
  expect(stage.pending()).toBe(0);
  await expect(late.done).resolves.toBe("cancelled");
});

it("branches that finish at once do not hide the next wait", () => {
  for (const block of ["together", "first-of"]) {
    const stage = run([all(block, log("a")), hear("counter", "pressed")]);
    stage.run.cancel();
    expect(stage.pending()).toBe(0);
  }
});

it("an event announced while the wait for it starts ends the wait", () => {
  const stage = createStage({
    it: {
      title: "It",
      do: [
        hear("counter", "pressed"),
        log("heard"),
        hear("light", "pressed"),
        log("late"),
      ],
    },
  });
  const { counter } = stage;
  let left = 0;
  const running = {
    ...counter.running,
    listen(listener: Parameters<typeof counter.running.listen>[0]) {
      const stop = counter.running.listen(listener);
      counter.press();
      return () => {
        left += 1;
        stop();
      };
    },
  };
  const scope = {
    ...stage.scope,
    targets: { ...stage.scope.targets, counter: { ...counter, running } },
  };
  const { cancel } = stage.runner.start("it", scope);
  expect(stage.log).toEqual(["0 heard"]);
  expect(left).toBe(1);
  expect(stage.pending()).toBe(1);
  cancel();
  expect(stage.pending()).toBe(0);
});

it("a cancel while a wait starts leaves no wait behind", async () => {
  const stage = createStage({
    it: { title: "It", do: [wait(1), hear("counter", "pressed"), log("on")] },
  });
  const { counter } = stage;
  const running = {
    ...counter.running,
    listen(listener: Parameters<typeof counter.running.listen>[0]) {
      const stop = counter.running.listen(listener);
      run.cancel();
      return stop;
    },
  };
  const targets = { counter: { ...counter, running } };
  const run = stage.runner.start("it", { ...stage.scope, targets });
  stage.clock.advance(1);
  expect(stage.pending()).toBe(0);
  await expect(run.done).resolves.toBe("cancelled");
});

it("a wait that is given up stops listening once", () => {
  const block = all("first-of", hear("counter", "pressed"), log("won"));
  const stage = createStage({ it: { title: "It", do: [block, wait(9)] } });
  const { counter } = stage;
  let left = 0;
  const running = { ...counter.running, listen: () => () => (left += 1) };
  const targets = { counter: { ...counter, running } };
  const run = stage.runner.start("it", { ...stage.scope, targets });
  run.cancel();
  run.cancel();
  expect(left).toBe(1);
});
