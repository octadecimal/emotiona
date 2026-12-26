import { afterEach, describe, expect, it, vi } from "vitest";
import {
  gameNamed,
  loss,
  settle,
  setUp,
  setUpShown,
  steps,
  win,
} from "./builds.test-support.ts";

afterEach(() => void vi.restoreAllMocks());

const [second, third] = [gameNamed("second"), gameNamed("third")];

describe("a first build", () => {
  it("waits for a game and a round, in either order", async () => {
    for (const roundFirst of [true, false]) {
      const { preview, builds, open } = setUp();
      if (roundFirst) preview.showRound(win, 3);
      else preview.show(second);
      expect(builds).toHaveLength(0);
      expect(preview.read()).toMatchObject({ picture: "none", steps: 0 });

      if (roundFirst) preview.show(second);
      else preview.showRound(win, 3);
      expect(builds).toHaveLength(1);
      expect(preview.read()).toMatchObject({
        picture: "building",
        lifecycle: "loading",
        values: {},
      });
      await open();
      expect(preview.read()).toEqual({
        picture: "current",
        round: "win",
        lifecycle: "presenting",
        playing: false,
        step: 3,
        steps,
        values: { win: { settled: "9", shown: "3" } },
        onStage: ["table"],
      });
    }
  });

  it("starts a round at step 0 when none is given", async () => {
    const { preview, build, open } = setUp();
    preview.jumpTo(8);
    preview.show(second);
    preview.showRound(win);
    await open();
    expect(build(0).appearedAt).toBe(0);
  });

  it("that fails leaves no picture and says why, and a later one works", async () => {
    const { preview, build, builds, open } = setUp();
    preview.show(gameNamed("bad"));
    preview.showRound(win, 3);
    build(0).fail("No such module.");
    await settle();
    expect(preview.read()).toMatchObject({
      picture: "none",
      failure: "No such module.",
      steps: 0,
    });

    preview.show(second);
    expect(preview.read()).not.toHaveProperty("failure");
    await open();
    expect(builds).toHaveLength(2);
    expect(preview.read()).toMatchObject({ picture: "current", step: 3 });
    expect(preview.read()).not.toHaveProperty("failure");
  });

  it("that failed is tried again with the same round", async () => {
    const { preview, build, open } = setUp();
    preview.show(second);
    preview.showRound(win);
    build(0).fail("The server is away.");
    await settle();
    preview.showRound(win);
    await open(1);
    expect(preview.read().picture).toBe("current");
  });
});

describe("a change", () => {
  it("keeps the old picture until the new one has drawn the same step", async () => {
    const { preview, build, open } = await setUpShown({ drawsAtOnce: false });
    preview.show(second);
    expect(preview.read()).toMatchObject({ picture: "building", step: 2 });
    await open();
    expect(build(1).jumps).toEqual([2]);
    expect(build(1).state).toBe("hidden");
    expect(build(0).state).toBe("on the page");

    build(1).draw();
    await settle();
    expect(build(1)).toMatchObject({ state: "on the page", appearedAt: 2 });
    expect(build(0).state).toBe("stopped");
    expect(preview.read()).toMatchObject({ picture: "current", step: 2 });
  });

  it("is built twice at most when ten come at once, and the last one is shown", async () => {
    const { preview, builds, build, open } = await setUpShown();
    for (let i = 1; i <= 10; i += 1) preview.show(gameNamed(`change ${i}`));
    await open(1);
    await open(2);
    expect(builds.map(({ game, state }) => [game, state])).toEqual([
      ["first", "stopped"],
      ["change 1", "stopped"],
      ["change 10", "on the page"],
    ]);
    expect(build(1).appearedAt).toBeUndefined();
    expect(preview.read().picture).toBe("current");
  });

  it("during a build drops that one before it is seen", async () => {
    const { preview, build, builds, open } = await setUpShown();
    preview.show(second);
    preview.show(third);
    expect(builds).toHaveLength(2);
    await open(1);
    expect(build(1).state).toBe("stopped");
    expect(build(0).state).toBe("on the page");
    expect(preview.read().picture).toBe("building");
    await open(2);
    expect(build(2)).toMatchObject({ game: "third", state: "on the page" });
    expect(build(0).state).toBe("stopped");
  });

  it("while the new picture is being drawn drops that one too", async () => {
    const { preview, build, open } = await setUpShown({ drawsAtOnce: false });
    preview.show(second);
    await open(1);
    preview.show(third);
    build(1).draw();
    await settle();
    expect(build(1).state).toBe("stopped");
    expect(build(0).state).toBe("on the page");
    await open(2);
    build(2).draw();
    await settle();
    expect(build(2)).toMatchObject({ state: "on the page", appearedAt: 2 });
  });

  it("in the very moment that the pictures are swapped is built next", async () => {
    const { preview, build, builds, open } = await setUpShown();
    let asked = false;
    preview.subscribe(() => {
      if (asked || preview.read().picture !== "current") return;
      asked = true;
      preview.show(third);
    });
    preview.show(second);
    await open(1);
    expect(build(1).state).toBe("on the page");
    expect(preview.read().picture).toBe("building");
    expect(builds).toHaveLength(3);
    await open(2);
    expect(builds.map(({ state }) => state)).toEqual([
      "stopped",
      "stopped",
      "on the page",
    ]);
    expect(preview.read().picture).toBe("current");
  });

  it("that cannot be built keeps the old picture and says why, until one can", async () => {
    const { preview, build, open } = await setUpShown();
    preview.show(second);
    build(1).fail("No such element.");
    await settle();
    expect(preview.read()).toMatchObject({
      picture: "old",
      failure: "No such element.",
      round: "win",
      step: 2,
    });
    expect(build(0).state).toBe("on the page");
    // The old picture still works.
    preview.jumpTo(3);
    expect(preview.read()).toMatchObject({ picture: "old", step: 3 });

    preview.show(third);
    await open(2);
    expect(build(2).appearedAt).toBe(3);
    expect(preview.read().picture).toBe("current");
    expect(preview.read()).not.toHaveProperty("failure");
  });

  it("hears nothing of a failure of a build that is no longer wanted", async () => {
    const { preview, build, open } = await setUpShown();
    const seen: (string | undefined)[] = [];
    preview.subscribe(() => seen.push(preview.read().failure));
    preview.show(second);
    preview.show(third);
    build(1).fail("Too late to matter.");
    await settle();
    expect(preview.read().picture).toBe("building");
    await open(2);
    expect(preview.read().picture).toBe("current");
    expect(seen.filter((failure) => failure !== undefined)).toEqual([]);
  });

  it("while a round plays stops it at that step", async () => {
    const { preview, build, open } = await setUpShown();
    preview.play();
    build(0).walkTo(4);
    preview.show(second);
    expect(build(0)).toMatchObject({ walking: false, step: 4 });
    expect(preview.read()).toMatchObject({ playing: false, step: 4 });
    await open(1);
    expect(build(1)).toMatchObject({ appearedAt: 4, walking: false });
    expect(preview.read().playing).toBe(false);
  });
});

describe("a round", () => {
  it("is built anew, so that nothing is left of the one before", async () => {
    const { preview, build, open } = await setUpShown();
    preview.showRound(loss, 3);
    expect(preview.read()).toMatchObject({ picture: "building", round: "win" });
    await open(1);
    expect(build(1)).toMatchObject({
      game: "first",
      round: "loss",
      appearedAt: 3,
    });
    expect(preview.read()).toMatchObject({ picture: "current", round: "loss" });
  });

  it("that is on the page already only goes to the step", async () => {
    const { preview, builds } = await setUpShown();
    preview.showRound(win);
    expect(builds).toHaveLength(1);
    expect(preview.read()).toMatchObject({ picture: "current", step: 0 });
  });

  it("that is asked for during a build is the one that comes", async () => {
    const { preview, build, open } = await setUpShown();
    preview.show(second);
    preview.showRound(loss, 8);
    expect(preview.read()).toMatchObject({ round: "win", step: 2 });
    await open(1);
    expect(build(1).state).toBe("stopped");
    await open(2);
    expect(build(2)).toMatchObject({
      game: "second",
      round: "loss",
      appearedAt: 8,
    });
  });

  it("keeps its step when the game changes before it is there", async () => {
    const { preview, build, open } = await setUpShown();
    preview.showRound(loss, 8);
    preview.show(second);
    await open(1);
    await open(2);
    expect(build(2)).toMatchObject({ round: "loss", appearedAt: 8 });
  });
});

describe("a jump", () => {
  it("says where it really is, past the events that are claimed", async () => {
    const { preview } = await setUpShown();
    preview.jumpTo(5);
    expect(preview.read().step).toBe(7);
    preview.jumpTo(99);
    expect(preview.read()).toMatchObject({ step: steps, lifecycle: "idle" });
  });

  it("during a build moves the old picture, and the new one starts there", async () => {
    const { preview, build, open } = await setUpShown();
    preview.show(second);
    preview.jumpTo(5);
    expect(build(0).step).toBe(7);
    expect(preview.read()).toMatchObject({ picture: "building", step: 7 });
    await open(1);
    // To where the player is, and not to where was asked. Another game claims other events.
    expect(build(1).jumps).toEqual([7]);
    expect(build(1).appearedAt).toBe(7);
  });

  it("while the new picture is being drawn is drawn before that is shown", async () => {
    const { preview, build, open } = await setUpShown({ drawsAtOnce: false });
    preview.show(second);
    await open(1);
    preview.jumpTo(9);
    build(1).draw();
    await settle();
    expect(build(1).state).toBe("hidden");
    build(1).draw();
    await settle();
    expect(build(1)).toMatchObject({ state: "on the page", appearedAt: 9 });
  });

  it("moves the visible round, and not the one that is built or that failed", async () => {
    for (const fails of [false, true]) {
      const { preview, build, open } = await setUpShown();
      preview.showRound(loss, 8);
      if (fails) {
        build(1).fail("No.");
        await settle();
      }
      preview.jumpTo(4);
      expect(preview.read()).toMatchObject({ round: "win", step: 4 });
      if (fails) preview.show(second);
      await open(-1);
      expect(build(-1)).toMatchObject({ round: "loss", appearedAt: 8 });
    }
  });

  it("of a round that is still built goes there when it is asked for again", async () => {
    const { preview, build, builds, open } = await setUpShown();
    preview.showRound(loss, 8);
    preview.showRound(loss, 3);
    expect(preview.read()).toMatchObject({ round: "win", step: 2 });
    await open(1);
    expect(builds).toHaveLength(2);
    expect(build(1).appearedAt).toBe(3);
  });

  it("before there is any picture is where the first one starts", async () => {
    const { preview, build, open } = setUp();
    preview.show(second);
    preview.showRound(win);
    preview.jumpTo(4);
    await open();
    expect(build(0).appearedAt).toBe(4);
  });

  it("stops a round that plays", async () => {
    const { preview, build } = await setUpShown();
    preview.play();
    preview.jumpTo(3);
    expect(build(0).walking).toBe(false);
    expect(preview.read()).toMatchObject({ playing: false, step: 3 });
  });
});

describe("playing", () => {
  it("goes on from the step, and says when the round is over", async () => {
    const { preview, build } = await setUpShown();
    preview.play();
    expect(preview.read().playing).toBe(true);
    build(0).walkTo(3);
    await settle();
    expect(preview.read()).toMatchObject({ playing: true, step: 3 });
    build(0).walkTo(steps);
    await settle();
    expect(preview.read()).toMatchObject({ playing: false, step: steps });
  });

  it("starts again when the round is over", async () => {
    const { preview, build } = await setUpShown();
    preview.jumpTo(steps);
    preview.play();
    expect(build(0)).toMatchObject({ step: 0, walking: true });
    expect(preview.read().playing).toBe(true);
  });

  it("starts again at once after the end, before anyone has heard of that", async () => {
    const { preview, build } = await setUpShown();
    preview.play();
    build(0).walkTo(steps);
    preview.play();
    expect(build(0)).toMatchObject({ step: 0, walking: true });
    await settle();
    expect(preview.read()).toMatchObject({ playing: true, step: 0 });
  });

  it("stops at the step it is at", async () => {
    const { preview, build } = await setUpShown();
    preview.play();
    build(0).walkTo(4);
    preview.pause();
    expect(build(0).jumps.at(-1)).toBe(4);
    expect(preview.read()).toMatchObject({ playing: false, step: 4 });
    // There is nothing more to stop.
    preview.pause();
    expect(build(0).jumps.filter((step) => step === 4)).toHaveLength(1);
  });

  it("that is asked for during a build starts with the new picture", async () => {
    const { preview, build, open } = await setUpShown();
    preview.show(second);
    preview.play();
    expect(build(0).walking).toBe(false);
    expect(preview.read().playing).toBe(true);
    await open(1);
    expect(build(1)).toMatchObject({ appearedAt: 2, walking: true });
    expect(preview.read()).toMatchObject({ playing: true, step: 2 });
  });

  it("does not start when it is paused during the build, or the game changes again", async () => {
    for (const calledOff of ["pause", "change"]) {
      const { preview, build, builds, open } = await setUpShown();
      preview.show(second);
      preview.play();
      if (calledOff === "pause") preview.pause();
      else preview.show(third);
      expect(preview.read().playing).toBe(false);
      await open(1);
      if (builds.length > 2) await open(2);
      expect(build(-1)).toMatchObject({ state: "on the page", walking: false });
    }
  });

  it("does not start when the build fails", async () => {
    const { preview, build } = await setUpShown();
    preview.show(second);
    preview.play();
    build(1).fail("No.");
    await settle();
    expect(build(0).walking).toBe(false);
    expect(preview.read()).toMatchObject({ picture: "old", playing: false });
  });

  it("does nothing without a picture to come", () => {
    const { preview } = setUp();
    preview.play();
    expect(preview.read().playing).toBe(false);
  });
});

describe("what it says", () => {
  it("is the same object until something changes", async () => {
    const { preview, build } = await setUpShown();
    let heard = 0;
    const stop = preview.subscribe(() => (heard += 1));
    const before = preview.read();
    preview.jumpTo(2);
    preview.pause();
    await settle();
    expect(preview.read()).toBe(before);
    expect(heard).toBe(0);

    preview.play();
    expect(heard).toBe(1);
    build(0).walkTo(3);
    build(0).walkTo(4);
    // Both at once, after whatever the engine is in the middle of.
    await settle();
    expect(heard).toBe(2);
    expect(preview.read()).not.toBe(before);

    stop();
    preview.jumpTo(0);
    expect(heard).toBe(2);
  });
});

describe("a listener", () => {
  it("that another one takes away is not told any more", async () => {
    const { preview } = await setUpShown();
    const told: string[] = [];
    preview.subscribe(() => {
      told.push("first");
      stop();
    });
    const stop = preview.subscribe(() => told.push("second"));
    preview.jumpTo(3);
    expect(told).toEqual(["first"]);
  });

  it("is told once of a state that another one brings about", async () => {
    const { preview } = await setUpShown();
    preview.subscribe(() => {
      if (preview.read().step === 3) preview.jumpTo(4);
    });
    const seen: number[] = [];
    preview.subscribe(() => seen.push(preview.read().step));
    preview.jumpTo(3);
    expect(seen).toEqual([4]);
  });
});

describe("a build that fails to stop", () => {
  const failure = new Error("It holds on.");

  it("leaves the new picture as it is, which works and is stopped later", async () => {
    const heard = vi.spyOn(console, "error").mockReturnValue();
    const { preview, build, open } = await setUpShown();
    build(0).stopFailure = failure;
    preview.show(second);
    await open(1);
    expect(preview.read()).toMatchObject({ picture: "current", step: 2 });
    expect(preview.read()).not.toHaveProperty("failure");
    expect(heard.mock.calls).toEqual([[failure]]);
    preview.jumpTo(3);
    expect(build(1).step).toBe(3);
    preview.show(third);
    await open(2);
    expect(build(1).state).toBe("stopped");
    expect(build(2).state).toBe("on the page");
  });

  it("and is not wanted any more does not hold up the next one", async () => {
    const heard = vi.spyOn(console, "error").mockReturnValue();
    const { preview, build, open } = await setUpShown();
    preview.show(second);
    preview.show(third);
    build(1).stopFailure = failure;
    await open(1);
    await open(2);
    expect(build(2)).toMatchObject({ game: "third", state: "on the page" });
    expect(preview.read().picture).toBe("current");
    expect(heard.mock.calls).toEqual([[failure]]);
  });
});

describe("a preview that is stopped", () => {
  const nothing = {
    picture: "none",
    lifecycle: "loading",
    playing: false,
    step: 0,
    steps: 0,
    values: {},
    onStage: [],
  };

  it("ends a round that plays, says so once, and does nothing after that", async () => {
    const { preview, build, builds } = await setUpShown();
    preview.play();
    let heard = 0;
    preview.subscribe(() => (heard += 1));
    preview.stop();
    expect(build(0)).toMatchObject({ state: "stopped", walking: false });
    expect(preview.read()).toEqual(nothing);
    expect(heard).toBe(1);

    preview.stop();
    preview.show(second);
    preview.showRound(loss, 3);
    preview.jumpTo(3);
    preview.play();
    preview.pause();
    await settle();
    expect(builds).toHaveLength(1);
    expect(preview.read()).toEqual(nothing);
    expect(heard).toBe(1);
  });

  it("drops the build that runs and the one that waits", async () => {
    const { preview, build, builds, open } = await setUpShown();
    preview.show(second);
    preview.show(third);
    preview.play();
    preview.stop();
    expect(build(0).state).toBe("stopped");
    expect(preview.read()).toEqual(nothing);
    // Someone who does not know yet that it is over.
    preview.show(third);
    preview.showRound(win);
    await open(1);
    expect(build(1)).toMatchObject({ state: "stopped" });
    expect(build(1).appearedAt).toBeUndefined();
    expect(builds).toHaveLength(2);
    expect(preview.read()).toEqual(nothing);
  });
});

it("never shows an old build and stops each one it drops, whatever the order", async () => {
  let seed = 7;
  const chance = (below: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % below;
  };
  for (let run = 0; run < 60; run += 1) {
    const { preview, builds } = setUp({ drawsAtOnce: run % 2 === 0 });
    let game = "none";
    let step = 0;
    const inOrder = (one: (typeof builds)[number]) => builds.indexOf(one);
    let last = -1;
    const act = async (what: number) => {
      const opening = builds.find(({ state }) => state === "opening");
      const hidden = builds.find(({ state }) => state === "hidden");
      if (what === 0) {
        game = `game ${chance(1000)}`;
        preview.show(gameNamed(game));
      } else if (what === 1) {
        const next = chance(2) ? win : loss;
        step = chance(5);
        preview.showRound(next, step);
      } else if (what === 2) {
        step = chance(5);
        preview.jumpTo(step);
      } else if (what === 3) preview.play();
      else if (what === 4) preview.pause();
      else if (what === 5 && chance(3) === 0) opening?.fail("No.");
      else if (what <= 7) opening?.open();
      else hidden?.draw();
      if (chance(2)) await settle();
    };
    const check = () => {
      const alive = builds.filter(({ state }) => state === "on the page");
      expect(alive.length).toBeLessThanOrEqual(1);
      const waiting = builds.filter(({ state }) =>
        ["opening", "hidden"].includes(state),
      );
      expect(waiting.length).toBeLessThanOrEqual(1);
      for (const one of alive) {
        expect(inOrder(one)).toBeGreaterThanOrEqual(last);
        expect(one.appearedAt).toBeDefined();
        last = inOrder(one);
      }
    };
    for (let i = 0; i < 40; i += 1) {
      await act(chance(9));
      check();
    }
    preview.show(gameNamed((game = "the last")));
    preview.showRound(win, (step = chance(5)));
    for (let i = 0; i < 12; i += 1) {
      await act(i % 2 ? 6 : 8);
      await settle();
      check();
    }
    expect(preview.read()).toMatchObject({
      picture: "current",
      round: "win",
      step,
    });
    expect(builds.at(-1)).toMatchObject({ game, state: "on the page" });
    expect(
      builds
        .slice(0, -1)
        .every(({ state }) => ["stopped", "failed"].includes(state)),
    ).toBe(true);
  }
});
