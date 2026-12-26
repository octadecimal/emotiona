import { describe, expect, it } from "vitest";
import {
  call,
  event,
  hear,
  keep,
  lamp,
  library,
  link,
  move,
  onRound,
  own,
  run,
  set,
  shown,
  wait,
} from "./stand-ins.test-support.ts";

/** A group of its own that answers `award-applied` in every phase, each in its time. */
const phased = (name: string, ms: number) => ({
  fields: { [name]: { type: "text", start: "" } },
  orchestrations: {
    // Not in the order they run in, on purpose.
    last: onRound("award-applied", [set(name, "after")], { phase: "after" }),
    main: onRound("award-applied", [wait(ms), set(name, "main")]),
    first: onRound("award-applied", [wait(ms), set(name, "before")], {
      phase: "before",
    }),
  },
});

describe("every answer to one event", () => {
  it("runs in its phase, and the next event waits for all of them", async () => {
    const stage = run({
      ...phased("top", 5),
      children: {
        slow: own(phased("slow", 20)),
        quick: own(phased("quick", 1)),
      },
    });
    const { graph, log, advance } = stage;
    const walk = (async () => {
      for (const one of [event("award-applied"), event("award-applied")]) {
        await graph.start(graph.answersTo(one).phases).done;
        log.push(`${stage.clock.system.now()} next`);
      }
    })();
    await advance(80);
    await walk;
    expect(log.slice(0, 10)).toEqual([
      '1 quick "before"',
      '5 top "before"',
      '20 slow "before"',
      '21 quick "main"',
      '25 top "main"',
      '40 slow "main"',
      '40 top "after"',
      '40 slow "after"',
      '40 quick "after"',
      "40 next",
    ]);
    expect(log.at(-1)).toBe("80 next");
  });

  it("is listed apart from running it, outer groups first", () => {
    const { graph, log } = run({
      children: {
        a: own({ ...phased("a", 1), children: { b: own(phased("b", 1)) } }),
        c: own(phased("c", 1)),
      },
      orchestrations: { mine: onRound("award-applied", [wait(1)]) },
    });
    const { phases, claimed } = graph.answersTo(event("award-applied"));
    expect(phases.map((phase) => phase.map(({ name }) => name))).toEqual([
      ["first", "first", "first"],
      ["mine", "main", "main", "main"],
      ["last", "last", "last"],
    ]);
    expect(claimed).toBe(0);
    expect(log).toEqual([]);
  });

  it("gets the event, and an event that nothing answers takes no time", async () => {
    const { graph } = run({
      fields: { kept: { type: "data", start: null } },
      orchestrations: {
        keep: onRound("drawn", [keep("kept", "event.payload.value")]),
        quiet: {
          title: "Quiet",
          on: { round: "grid-revealed" },
          nothing: true,
        },
      },
    });
    graph.start(graph.answersTo(event("drawn", { value: 7 })).phases);
    expect(graph.model.reader.read("kept")).toBe(7);
    for (const kind of ["grid-revealed", "spin-started"]) {
      const run = graph.start(graph.answersTo(event(kind)).phases);
      await expect(run.done).resolves.toBe("finished");
    }
  });
});

describe("claims", () => {
  const frontend = {
    fields: {
      own: { type: "data", start: null },
      far: { type: "data", start: null },
    },
    orchestrations: {
      win: onRound("win-rules-evaluated", [keep("own", "claimed")], {
        claims: ["award-applied"],
      }),
      far: onRound("win-rules-evaluated", [keep("far", "claimed.count")], {
        claims: ["award-applied", "round-completed"],
      }),
    },
  };
  const award = (n: number) => event("award-applied", { n });
  const win = event("win-rules-evaluated");

  it("are the events of its kinds that follow directly, for each answer", () => {
    const { graph } = run(frontend);
    const { phases, claimed } = graph.answersTo(win, [
      award(1),
      award(2),
      event("round-completed"),
      event("drawn"),
      award(3),
    ]);
    graph.start(phases);
    expect(graph.model.reader.read("own")).toEqual([award(1), award(2)]);
    expect(graph.model.reader.read("far")).toBe(3);
    // The walk goes on after the last event that any of them claims.
    expect(claimed).toBe(3);
  });

  it("can be all that is left of the round", () => {
    const { graph } = run(frontend);
    expect(graph.answersTo(win, [award(1), award(2)]).claimed).toBe(2);
  });

  it("can be none", () => {
    const { graph } = run(frontend);
    const following = [event("drawn"), award(1)];
    const { phases, claimed } = graph.answersTo(win, following);
    graph.start(phases);
    expect(graph.model.reader.read("own")).toEqual([]);
    expect(claimed).toBe(0);
  });
});

/** A group that answers in two phases, with a trigger of its own that others call. */
const pair = library("test-pair-frontend", {
  children: {
    left: lamp("left"),
    right: lamp("right", { settings: { ms: 4 } }),
  },
  fields: { ...shown("left", "right"), pair: { type: "text", start: "" } },
  triggers: { play: { finishes: "played" } },
  orchestrations: {
    play: {
      title: "Play",
      on: { trigger: "play" },
      do: [move("left", "on"), set("shown.left", "on"), set("pair", "played")],
    },
    first: onRound("award-applied", [move("right", 1), set("shown.right", 1)], {
      phase: "before",
    }),
    main: onRound("award-applied", [
      move("right", 2, { wait: false }),
      wait(2),
      set("shown.right", 2),
      hear("right", "moved"),
    ]),
  },
});
const both = {
  children: { pair: link("test-pair-frontend"), top: lamp("top") },
  fields: shown("top"),
  orchestrations: {
    show: onRound("award-applied", [
      call("pair", "play"),
      move("top", "lit"),
      set("shown.top", "lit"),
    ]),
    late: onRound("award-applied", [call("pair", "play", { wait: false })], {
      phase: "after",
    }),
  },
};
const answer = (stage: ReturnType<typeof run>) =>
  stage.graph.start(stage.graph.answersTo(event("award-applied")).phases);

it("cancelling all answers at any point leaves what the model describes", async () => {
  let cancelled = 0;
  for (let point = 0; ; point += 1) {
    const stage = run(both, { groups: [pair] });
    stage.child("pair").listen((event) => stage.log.push(event));
    const { done, cancel } = answer(stage);
    for (let turn = 0; turn < point; turn += 1) {
      // Twelve chances for what waits for no clock, then a millisecond.
      if (turn % 13 === 12) stage.clock.advance(1);
      else await Promise.resolve();
    }
    cancel();
    if ((await done) === "finished") break;
    cancelled += 1;
    const when = `at point ${point}`;
    expect(stage.allDrawn(), when).toBe(true);
    expect(stage.clock.waiting(), when).toBe(0);
    const before = [...stage.log];
    await stage.advance(50);
    expect(stage.log, when).toEqual(before);
    expect(stage.allDrawn(), when).toBe(true);
    expect(stage.reported, when).toEqual([]);
  }
  // 24 milliseconds, each with its twelve chances.
  expect(cancelled).toBeGreaterThan(250);
});

it("cancelling from a subscriber, at any write, writes nothing more", async () => {
  // Sets fields one after the other, inside a group's own trigger and around it.
  const writes = library("test-writes-frontend", {
    fields: {
      a: { type: "number", start: 0 },
      b: { type: "number", start: 0 },
    },
    triggers: { play: { finishes: "played" } },
    orchestrations: {
      play: {
        title: "Play",
        on: { trigger: "play" },
        do: [set("a", 1), set("b", 1), wait(1), set("a", 2), set("b", 2)],
      },
    },
  });
  for (let point = 1; ; point += 1) {
    const stage = run(
      {
        children: { writes: link("test-writes-frontend") },
        orchestrations: {
          it: onRound("award-applied", [
            wait(1),
            call("writes", "play"),
            set("a", 3),
          ]),
        },
      },
      { groups: [writes] },
    );
    const { done, cancel } = answer(stage);
    let count = 0;
    stage.graph.model.reader.subscribe(["a", "b"], () => {
      count += 1;
      if (count === point) cancel();
    });
    await stage.advance(5);
    if ((await done) === "finished") {
      expect(count).toBe(5);
      break;
    }
    expect(count, `at write ${point}`).toBe(point);
    expect(stage.clock.waiting()).toBe(0);
  }
});

it("one answer that fails stops the others, and all of them fail", async () => {
  const stage = run(
    {
      ...both,
      orchestrations: {
        ...both.orchestrations,
        broken: onRound("award-applied", [wait(1), call("top", "fail")]),
      },
    },
    { groups: [pair] },
  );
  const failed = expect(answer(stage).done).rejects.toThrow("it broke");
  await stage.advance(100);
  await failed;
  expect(stage.allDrawn()).toBe(true);
  expect(stage.clock.waiting()).toBe(0);
  // The top lamp would have been lit at 24, and the last phase would have followed.
  expect(stage.log.map((line) => line.replace(/^\d+ /, ""))).toEqual([
    "shown.right 1",
    "shown.right 2",
    'shown.left "on"',
    'pair "played"',
  ]);
  expect(stage.reported).toEqual([]);
});
