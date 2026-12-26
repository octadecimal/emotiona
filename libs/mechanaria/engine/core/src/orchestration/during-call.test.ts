import { describe, expect, it } from "vitest";
import { createRunning, type Data } from "../contract/index.ts";
import {
  all,
  createStage,
  hear,
  log,
  move,
  settle,
  wait,
} from "./stand-ins.test-support.ts";

/** Reels that announce `passed` while `move` is being called, and end 10 ms later. */
function start(blocks: readonly unknown[], afterwards = () => {}) {
  const stage = createStage({ it: { title: "It", do: blocks } });
  const { offer } = stage.reels;
  const seen = { moving: false, snaps: 0 };
  const inner = createRunning(offer, (announce) => ({
    triggers: {
      move: ({ to = null }) => {
        announce("passed");
        seen.moving = true;
        return new Promise<Data>((resolve) => {
          stage.clock.system.after(10, () => {
            seen.moving = false;
            resolve({ to });
          });
        });
      },
    },
    snap: () => {
      seen.moving = false;
      seen.snaps += 1;
    },
  }));
  const running = {
    ...inner,
    call(trigger: string, data?: Data) {
      const result = inner.call(trigger, data);
      afterwards();
      return result;
    },
  };
  const targets = { ...stage.scope.targets, reels: { offer, running } };
  const run = stage.runner.start("it", { ...stage.scope, targets });
  let ended = "";
  run.done.then(
    (how) => (ended = how),
    (failure: unknown) => (ended = String(failure)),
  );
  return { ...stage, seen, run, ended: () => ended };
}

const passed = hear("reels", "passed");
const moved = (more = {}) => hear("reels", "moved", more);
const broken = () => {
  throw new Error("it broke");
};

describe("a call that is waited for", () => {
  it("is not taken by a branch that wakes up during it", async () => {
    const stage = start([
      all(
        "together",
        all("sequence", passed, moved({ into: "kept" }), log("heard")),
        all("sequence", move("reels", "new"), log("called")),
      ),
    ]);
    await stage.advance(10);
    // The branch hears the event as it would that of any other run.
    expect(stage.log).toEqual(["10 heard", "10 called"]);
    expect(stage.model.reader.read("kept")).toEqual({ to: "new" });
    expect(stage.ended()).toBe("finished");
  });

  it("still ends when a branch that woke up during it loses", async () => {
    const stage = start([
      all(
        "together",
        all("first-of", all("sequence", passed, moved()), wait(5)),
        all("sequence", move("reels", "new"), log("called")),
      ),
    ]);
    await stage.advance(10);
    expect(stage.log).toEqual(["10 called"]);
    expect(stage.seen.snaps).toBe(0);
    expect(stage.ended()).toBe("finished");
  });
});

describe("a call that goes on", () => {
  const loose = move("reels", "new", { wait: false });

  it("can be taken by a branch that wakes up during it", async () => {
    const stage = start([
      all(
        "together",
        all("sequence", passed, moved({ into: "kept" }), log("heard")),
        all("sequence", loose, log("called"), wait(20), moved(), log("again")),
      ),
    ]);
    await stage.advance(30);
    // It was the one call there was, so the later wait has none left to end it.
    expect(stage.log).toEqual(["0 called", "10 heard"]);
    expect(stage.model.reader.read("kept")).toEqual({ to: "new" });
    stage.run.cancel();
    expect(stage.pending()).toBe(0);
  });

  it("goes over to the branch that took it when its own loses during it", async () => {
    const stage = start([
      all(
        "together",
        all("sequence", passed, moved(), log("heard")),
        all(
          "first-of",
          hear("reels", "passed"),
          all("sequence", loose, wait(50)),
        ),
      ),
    ]);
    await stage.advance(9);
    expect(stage.seen).toEqual({ moving: true, snaps: 0 });
    await stage.advance(1);
    expect(stage.log).toEqual(["10 heard"]);
    expect(stage.seen.snaps).toBe(1);
    expect(stage.ended()).toBe("finished");
  });
});

describe("a trigger that throws while it is called", () => {
  it.each([true, false])("fails the run, with wait %s", async (waits) => {
    const stage = start(
      [
        all(
          "together",
          all("sequence", passed, moved(), log("heard")),
          all("sequence", move("reels", "new", { wait: waits }), wait(5)),
        ),
        log("next"),
      ],
      broken,
    );
    await stage.advance(20);
    expect(stage.ended()).toBe("Error: it broke");
    expect(stage.log).toEqual([]);
    expect(stage.seen).toEqual({ moving: false, snaps: 1 });
  });

  it.each([true, false])(
    "does not matter when its branch has lost by then, with wait %s",
    async (waits) => {
      const stage = start(
        [
          all("first-of", passed, move("reels", "new", { wait: waits })),
          log("next"),
        ],
        broken,
      );
      await stage.advance(20);
      expect(stage.ended()).toBe("finished");
      expect(stage.log).toEqual(["0 next"]);
      expect(stage.seen.moving).toBe(false);
      expect(stage.reported).toEqual([]);
    },
  );
});

it.each([true, false])(
  "a call that is cancelled during itself is given up, with wait %s",
  async (waits) => {
    const stage = start([
      all("first-of", passed, move("reels", "new", { wait: waits })),
      log("next"),
      wait(5),
      log("end"),
    ]);
    await settle();
    expect(stage.log).toEqual(["0 next"]);
    expect(stage.seen).toEqual({ moving: false, snaps: 2 });
    await stage.advance(20);
    expect(stage.log).toEqual(["0 next", "5 end"]);
    expect(stage.ended()).toBe("finished");
  },
);
