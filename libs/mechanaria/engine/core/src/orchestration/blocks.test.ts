import { describe, expect, it } from "vitest";
import type { Json } from "../contract/index.ts";
import {
  all,
  createStage,
  hear,
  log,
  move,
  run,
  set,
  wait,
} from "./stand-ins.test-support.ts";

const when = (left: unknown, is: string, right: unknown) => ({
  block: "if",
  condition: { left, is, right },
});

/** `log` with a value that a path gives. */
const logFrom = (from: string) => ({
  block: "set",
  field: "log",
  to: { from },
});

describe("call", () => {
  it("waits for the event that finishes the trigger", async () => {
    const stage = run([move("reels", "new"), log("next")]);
    await stage.advance(9);
    expect(stage.reels.drawn()).toBe("moving");
    expect(stage.log).toEqual([]);
    await stage.advance(1);
    expect(stage.reels.drawn()).toBe("new");
    expect(stage.log).toEqual(["10 next"]);
    await expect(stage.run.done).resolves.toBe("finished");
    expect(stage.pending()).toBe(0);
  });

  it("goes on at once when told not to wait", async () => {
    const stage = run([move("reels", "new", { wait: false }), log("next")]);
    expect(stage.log).toEqual(["0 next"]);
    await expect(stage.run.done).resolves.toBe("finished");
    // The trigger was started on purpose, so the end of the run leaves it alone.
    await stage.advance(10);
    expect(stage.reels.drawn()).toBe("new");
    expect(stage.reels.snaps()).toBe(0);
    expect(stage.pending()).toBe(0);
  });

  it("keeps what the finishing event carries", async () => {
    const stage = run([move("reels", "new", { into: "kept" })]);
    await stage.advance(10);
    expect(stage.model.reader.read("kept")).toEqual({ to: "new" });
  });
});

describe("wait-for-event", () => {
  it("ends at that event of that module, and keeps what it carries", async () => {
    const stage = run([
      move("reels", "new", { wait: false }),
      hear("counter", "moved", { into: "kept" }),
      log("next"),
    ]);
    stage.counter.press();
    await stage.advance(10);
    expect(stage.log).toEqual([]);
    void stage.counter.running.call("move", { to: "5" });
    await stage.advance(10);
    expect(stage.log).toEqual(["20 next"]);
    expect(stage.model.reader.read("kept")).toEqual({ to: "5" });
    expect(stage.pending()).toBe(0);
  });

  it("does not hear an event from before it started", async () => {
    const stage = run([wait(5), hear("counter", "pressed"), log("next")]);
    stage.counter.press();
    await stage.advance(10);
    expect(stage.log).toEqual([]);
    stage.counter.press();
    expect(stage.log).toEqual(["10 next"]);
  });

  it("hears each event once", () => {
    const stage = run([
      hear("counter", "pressed"),
      log("one"),
      hear("counter", "pressed"),
      log("two"),
    ]);
    stage.counter.press();
    expect(stage.log).toEqual(["0 one"]);
    stage.counter.press();
    expect(stage.log).toEqual(["0 one", "0 two"]);
  });

  it("is not fooled when an event is announced inside itself", () => {
    const stage = createStage({
      it: {
        title: "It",
        do: [hear("counter", "pressed"), wait(5), log("next")],
      },
    });
    let nested = false;
    stage.counter.running.listen(() => {
      if (nested) return;
      nested = true;
      stage.counter.press();
    });
    stage.runner.start("it", stage.scope);
    stage.counter.press();
    expect(stage.log).toEqual([]);
  });
});

describe("wait-for-event after a call that goes on", () => {
  const loose = move("reels", "new", {
    wait: false,
    with: { to: { value: 1 } },
  });

  it("ends at once when the trigger has already finished", async () => {
    const stage = run([
      loose,
      wait(50),
      hear("reels", "moved", { into: "kept" }),
      log("next"),
    ]);
    await stage.advance(50);
    expect(stage.log).toEqual(["50 next"]);
    expect(stage.model.reader.read("kept")).toEqual({ to: 1 });
  });

  it("waits when it has not finished yet", async () => {
    const stage = run([loose, wait(5), hear("reels", "moved"), log("next")]);
    await stage.advance(10);
    expect(stage.log).toEqual(["10 next"]);
  });

  it("counts each call once", async () => {
    const stage = run([
      loose,
      wait(50),
      hear("reels", "moved"),
      hear("reels", "moved"),
      log("next"),
    ]);
    await stage.advance(100);
    expect(stage.log).toEqual([]);
    stage.run.cancel();
    expect(stage.pending()).toBe(0);
  });

  it("works from inside a branch", async () => {
    const stage = run([
      loose,
      wait(50),
      all("first-of", hear("reels", "moved"), wait(1000)),
      log("next"),
    ]);
    await stage.advance(50);
    expect(stage.log).toEqual(["50 next"]);
  });
});

it("wait-for-time takes its time", async () => {
  const stage = run([wait(30), log("next")]);
  await stage.advance(29);
  expect(stage.log).toEqual([]);
  await stage.advance(1);
  expect(stage.log).toEqual(["30 next"]);
});

describe("set", () => {
  it("takes a fixed value or a path", () => {
    const stage = run([set("shown.count", "5"), logFrom("shown.count")]);
    expect(stage.log).toEqual(["0 5"]);
  });
});

it("run does the blocks of another, and passes the event all the way", async () => {
  const stage = createStage({
    it: {
      title: "It",
      do: [{ block: "run", orchestration: "other" }, log("end")],
    },
    other: { title: "Other", do: [{ block: "run", orchestration: "last" }] },
    last: { title: "Last", do: [wait(5), logFrom("event.name")] },
  });
  stage.runner.start("it", stage.scope, { event: { name: "press" } });
  await stage.advance(10);
  expect(stage.log).toEqual(["5 press", "5 end"]);
});

it("run does not pass on the claimed events", async () => {
  const claiming = { round: "award-applied", claims: ["award-applied"] };
  const stage = createStage(
    {
      it: {
        title: "It",
        on: claiming,
        do: [{ block: "run", orchestration: "other" }],
      },
      other: { title: "Other", on: claiming, do: [logFrom("claimed.0.type")] },
    },
    [9],
  );
  const given = { claimed: [{ type: "award-applied" }] };
  await stage.runner.start("other", stage.scope, given).done;
  expect(stage.log).toEqual(["0 award-applied"]);
  const { done } = stage.runner.start("it", stage.scope, given);
  await expect(done).rejects.toThrow("claimed");
});

it("sequence does its blocks in order", async () => {
  const stage = run([
    all("together", all("sequence", wait(5), log("a"), wait(5), log("b"))),
    log("end"),
  ]);
  await stage.advance(10);
  expect(stage.log).toEqual(["5 a", "10 b", "10 end"]);
});

describe("together", () => {
  it("starts its branches at once and waits for all", async () => {
    const stage = run([
      all(
        "together",
        all("sequence", log("a"), wait(20), log("slow")),
        all("sequence", log("b"), wait(5), log("fast")),
      ),
      log("end"),
    ]);
    await stage.advance(20);
    expect(stage.log).toEqual(["0 a", "0 b", "5 fast", "20 slow", "20 end"]);
  });

  it("goes on when no branch takes any time", () => {
    const stage = run([all("together", log("a"), log("b")), log("end")]);
    expect(stage.log).toEqual(["0 a", "0 b", "0 end"]);
  });
});

describe("first-of", () => {
  it("goes on with the first to finish, and cancels the rest", async () => {
    const stage = run([
      all(
        "first-of",
        all("sequence", move("reels", "new"), log("moved")),
        all("sequence", hear("counter", "pressed"), log("pressed")),
      ),
      log("end"),
    ]);
    await stage.advance(5);
    stage.counter.press();
    expect(stage.log).toEqual(["5 pressed", "5 end"]);
    expect(stage.reels.drawn()).toBe("old grid");
    expect(stage.reels.snaps()).toBe(1);
    expect(stage.pending()).toBe(0);
    await stage.advance(50);
    expect(stage.log).toHaveLength(2);
  });

  it("does not start the branches after one that takes no time", () => {
    const stage = run([
      all("first-of", log("a"), log("b"), move("reels", "new")),
      log("end"),
    ]);
    expect(stage.log).toEqual(["0 a", "0 end"]);
    expect(stage.reels.calls).toEqual([]);
  });

  it("leaves alone what the winner moved", async () => {
    const stage = run([
      all(
        "first-of",
        move("reels", "new"),
        move("counter", "9", {
          with: { to: { value: "9" }, ms: { value: 100 } },
        }),
      ),
    ]);
    await stage.advance(10);
    expect(stage.reels.drawn()).toBe("new");
    expect(stage.reels.snaps()).toBe(0);
    expect(stage.counter.drawn()).toBe("0");
  });
});

describe("if", () => {
  const blocks = (right: Json) => [
    {
      ...when({ from: "won" }, "above", { value: right }),
      then: [log("yes")],
      else: [log("no")],
    },
    { ...when({ from: "won" }, "above", { value: right }), then: [log("too")] },
    log("end"),
  ];

  it("takes one side, and needs no else", () => {
    expect(run([set("won", "10"), ...blocks("9")]).log).toEqual([
      "0 yes",
      "0 too",
      "0 end",
    ]);
    expect(run([set("won", "10"), ...blocks("10")]).log).toEqual([
      "0 no",
      "0 end",
    ]);
  });

  it("reads the model when it is reached", async () => {
    const stage = run([
      wait(5),
      { ...when({ from: "won" }, "equal", { value: "7" }), then: [log("yes")] },
    ]);
    stage.model.write("won", "7");
    await stage.advance(5);
    expect(stage.log).toEqual(["5 yes"]);
  });
});

describe("for-each", () => {
  const each = (from: string, ...blocks: unknown[]) => ({
    block: "for-each",
    item: "one",
    in: { from },
    do: blocks,
  });

  it("goes through the list one after the other", async () => {
    const stage = run([each("event.wins", wait(5), logFrom("one.id"))], {
      event: { wins: [{ id: "a" }, { id: "b" }] },
    });
    await stage.advance(10);
    expect(stage.log).toEqual(["5 a", "10 b"]);
  });

  it("keeps to the list it started with", () => {
    const stage = createStage({
      it: {
        title: "It",
        do: [each("kept", set("kept", ["x"]), logFrom("one"))],
      },
    });
    stage.model.write("kept", ["a", "b"]);
    stage.runner.start("it", stage.scope);
    expect(stage.log).toEqual(["0 a", "0 b"]);
  });

  it("passes over an empty list, and reads the claimed events", async () => {
    const stage = createStage({
      it: {
        title: "It",
        on: { round: "win-rules-evaluated", claims: ["award-applied"] },
        do: [each("claimed", logFrom("one.type")), log("end")],
      },
    });
    const start = (...claimed: Json[]) =>
      stage.runner.start("it", stage.scope, { claimed }).done;
    await start();
    expect(stage.log).toEqual(["0 end"]);
    await start({ type: "award-applied" });
    expect(stage.log).toEqual(["0 end", "0 award-applied", "0 end"]);
  });
});

it("an event answered with nothing finishes at once", async () => {
  const { runner, scope } = createStage({
    it: { title: "It", on: { round: "drawn" }, nothing: true },
  });
  await expect(runner.start("it", scope).done).resolves.toBe("finished");
});

it("blocks nest to any depth", async () => {
  const stage = run(
    [
      all(
        "together",
        {
          block: "for-each",
          item: "win",
          in: { from: "event.wins" },
          do: [
            {
              ...when({ from: "win.ok" }, "equal", { value: true }),
              then: [
                all(
                  "first-of",
                  {
                    block: "call",
                    target: "light",
                    trigger: "move",
                    with: { to: { from: "win.id" } },
                  },
                  hear("counter", "pressed"),
                ),
                logFrom("win.id"),
              ],
            },
          ],
        },
        all("sequence", wait(15), log("other")),
      ),
      log("end"),
    ],
    {
      event: {
        wins: [
          { id: "a", ok: true },
          { id: "b", ok: false },
          { id: "c", ok: true },
        ],
      },
    },
  );
  await stage.advance(12);
  stage.counter.press();
  await stage.advance(10);
  expect(stage.log).toEqual(["10 a", "12 c", "15 other", "15 end"]);
  expect(stage.pending()).toBe(0);
});
