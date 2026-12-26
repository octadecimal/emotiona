import { describe, expect, it } from "vitest";
import type { Json } from "../contract/index.ts";
import { all, hear, log, move, run, wait } from "./stand-ins.test-support.ts";

/** A move of the reels that takes this long. */
const slide = (to: Json, ms: number, more = {}) => ({
  ...move("reels", to, more),
  with: { to: { value: to }, ms: { value: ms } },
});
const loose = (to: Json, ms: number) => slide(to, ms, { wait: false });
const moved = (more = {}) => hear("reels", "moved", more);

describe("a wait for the end of a call that went on", () => {
  it("is for one call, although two end with the same event", async () => {
    const stage = run([
      loose("a", 10),
      loose("b", 50),
      moved(),
      log("one"),
      moved({ into: "kept" }),
      log("two"),
    ]);
    await stage.advance(60);
    expect(stage.log).toEqual(["10 one", "50 two"]);
    expect(stage.model.reader.read("kept")).toEqual({ to: "b" });
  });

  it("takes the calls in the order they were made, not the order they end", async () => {
    const stage = run([
      loose("a", 50),
      loose("b", 10),
      moved({ into: "kept" }),
      log("one"),
      moved(),
      log("two"),
    ]);
    await stage.advance(60);
    expect(stage.log).toEqual(["50 one", "50 two"]);
    expect(stage.model.reader.read("kept")).toEqual({ to: "a" });
  });

  it("is not ended by a call that was waited for", async () => {
    const stage = run([
      loose("a", 50),
      slide("b", 10),
      log("b"),
      moved({ into: "kept" }),
      log("a"),
    ]);
    await stage.advance(60);
    expect(stage.log).toEqual(["10 b", "50 a"]);
    expect(stage.model.reader.read("kept")).toEqual({ to: "a" });
  });

  it("leaves the call to the next wait when it loses", async () => {
    const stage = run([
      loose("a", 20),
      all("first-of", moved(), wait(5)),
      log("lost"),
      wait(50),
      moved(),
      log("next"),
    ]);
    await stage.advance(60);
    expect(stage.log).toEqual(["5 lost", "55 next"]);
    // The branch that lost had called nothing.
    expect(stage.reels.snaps()).toBe(0);
  });

  it("still ends when the branch that made the call has lost", async () => {
    const stage = run([
      all(
        "together",
        all("first-of", all("sequence", loose("a", 20), wait(100)), wait(5)),
        all("sequence", wait(2), moved(), log("next")),
      ),
    ]);
    await stage.advance(5);
    expect(stage.reels.snaps()).toBe(0);
    await stage.advance(20);
    expect(stage.log).toEqual(["20 next"]);
    expect(stage.reels.snaps()).toBe(1);
    expect(stage.reels.drawn()).toBe("old grid");
    expect(stage.pending()).toBe(0);
  });

  it("gives the call up when both branches are cancelled", async () => {
    const stage = run([
      all(
        "together",
        all("first-of", all("sequence", loose("a", 20), wait(100)), wait(5)),
        all("sequence", wait(2), moved(), log("next")),
      ),
    ]);
    await stage.advance(10);
    stage.run.cancel();
    expect(stage.reels.snaps()).toBe(1);
    expect(stage.pending()).toBe(0);
    await stage.advance(50);
    expect(stage.log).toEqual([]);
  });

  it("gives the call up when the branch that took it over loses too", async () => {
    const stage = run([
      all(
        "together",
        all("first-of", all("sequence", loose("a", 20), wait(100)), wait(5)),
        all("first-of", all("sequence", wait(2), moved()), wait(8)),
      ),
      wait(100),
    ]);
    await stage.advance(7);
    expect(stage.reels.snaps()).toBe(0);
    await stage.advance(1);
    expect(stage.reels.snaps()).toBe(1);
    expect(stage.reels.drawn()).toBe("old grid");
  });

  it("has a call to itself when two branches wait at once", async () => {
    const stage = run([
      loose("a", 10),
      loose("b", 50),
      all(
        "together",
        all("sequence", moved(), log("one")),
        all("sequence", moved(), log("two")),
      ),
    ]);
    await stage.advance(60);
    expect(stage.log).toEqual(["10 one", "50 two"]);
    await expect(stage.run.done).resolves.toBe("finished");
  });
});
