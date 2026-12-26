import { describe, expect, it } from "vitest";
import { lifecycleMap } from "../game-check/index.ts";
import {
  lamp,
  move,
  onEvent,
  onRound,
  set,
  shown,
  wait,
} from "../graph/stand-ins.test-support.ts";
import type { Engine } from "./index.ts";
import { answer, play, rounds, session } from "./stage.test-support.ts";

/** A game with one answer that takes 10 milliseconds. */
const slow = {
  children: { one: lamp("one") },
  fields: shown("one"),
  orchestrations: {
    end: onRound("round-completed", [
      move("one", "over"),
      set("shown.one", "over"),
    ]),
  },
};

/** Notes each state that the lifecycle goes to, after its time. */
function follow(stage: ReturnType<typeof play>) {
  const states: string[] = [];
  stage.graph.model.reader.subscribe(["lifecycle"], () =>
    states.push(
      `${stage.clock.system.now()} ${stage.read("lifecycle") as string}`,
    ),
  );
  return states;
}

describe("a session", () => {
  it("puts its balance and its rules in the model, and is idle", () => {
    const stage = play(slow);
    stage.engine.start({ ...session, balance: "70", currency: "JPY" });
    expect(stage.all()).toMatchObject({
      lifecycle: "idle",
      "session.currency": "JPY",
      "session.language": "en",
      "rules.betLevels": ["100", "200"],
      "rules.autoplay": false,
      "rules.turbo": true,
      "settled.balance": "70",
      "shown.balance": "70",
    });
  });

  it("has everything in place before it is idle, and then draws once", () => {
    const stage = play(slow);
    stage.engine.wait();
    const snaps = stage.lamp("one").snaps();
    const seen: unknown[] = [];
    stage.graph.model.reader.subscribe(["lifecycle"], () => {
      seen.push([stage.read("session.currency"), stage.read("shown.balance")]);
    });
    stage.engine.start({ ...session, balance: "70", currency: "JPY" });
    expect(seen).toEqual([["JPY", "70"]]);
    expect(stage.lamp("one").snaps()).toBe(snaps + 1);
  });

  it("that starts again during a round ends it, and forgets it", async () => {
    const stage = play(slow);
    stage.engine.present(answer(rounds.win));
    await stage.advance(2);
    stage.engine.start({ ...session, balance: "5100" });
    expect(stage.all()).toMatchObject({
      lifecycle: "idle",
      "shown.one": "over",
      "round.events": [],
      "round.cursor": 0,
      "shown.win": "0",
      "settled.win": "0",
      "shown.balance": "5100",
      "settled.balance": "5100",
    });
    stage.engine.jumpTo(3);
    await stage.advance(50);
    expect(stage.read("lifecycle")).toBe("idle");
    expect(stage.reported).toEqual([]);
  });
});

describe("a spin", () => {
  it("waits, presents its round and is idle again", async () => {
    const stage = play(slow);
    const states = follow(stage);
    stage.engine.wait();
    await stage.advance(5);
    // Nothing is taken from the balance before the server says so.
    expect(stage.read("shown.balance")).toBe("4800");
    stage.engine.present(answer(rounds.win));
    await stage.untilIdle();
    expect(states).toEqual(["0 waiting", "5 presenting", "15 idle"]);
  });

  it.each(["refused", "voided"] as const)(
    "that is %s is idle, with the balance of the answer",
    (outcome) => {
      const stage = play(slow);
      stage.engine.wait();
      const { requestId, bet } = answer(rounds.win);
      stage.engine.present({ outcome, requestId, bet, balance: "90" });
      expect(stage.all()).toMatchObject({
        lifecycle: "idle",
        "settled.balance": "90",
        "shown.balance": "90",
      });
    },
  );

  it("that gets no answer is given up, and changes nothing", () => {
    const stage = play(slow);
    const before = stage.all();
    stage.engine.wait();
    stage.engine.giveUp();
    expect(stage.all()).toEqual(before);
  });

  it("whose answer is pending goes on waiting, also after a reload", async () => {
    const stage = play(slow);
    const pending = {
      outcome: "pending",
      requestId: "request-1",
      bet: "200",
    } as const;
    stage.engine.resumeAt(pending);
    expect(stage.read("lifecycle")).toBe("waiting");
    stage.engine.present(pending);
    expect(stage.read("lifecycle")).toBe("waiting");
    stage.engine.present(answer(rounds.win));
    await stage.untilIdle();
    expect(stage.read("shown.balance")).toBe("5000");
  });
});

describe("the shortest spin time", () => {
  it("holds the end back, from when the spin was sent", async () => {
    const stage = play(slow, { minimumSpinMs: 40 });
    const states = follow(stage);
    stage.engine.wait();
    await stage.advance(5);
    stage.engine.present(answer(rounds.win));
    await stage.advance(60);
    expect(states).toEqual(["0 waiting", "5 presenting", "40 idle"]);
  });

  it("holds after a skip too, with the end on screen", async () => {
    const stage = play(slow, { minimumSpinMs: 40 });
    stage.engine.wait();
    stage.engine.present(answer(rounds.win));
    await stage.advance(5);
    stage.engine.skip();
    stage.engine.skip();
    expect(stage.all()).toMatchObject({
      lifecycle: "presenting",
      "shown.win": "600",
      "round.cursor": 12,
    });
    await stage.advance(34);
    expect(stage.read("lifecycle")).toBe("presenting");
    await stage.advance(1);
    expect(stage.read("lifecycle")).toBe("idle");
  });

  it("adds nothing to a longer round, or to one that no spin asked for", async () => {
    const stage = play(slow, { minimumSpinMs: 8 });
    const states = follow(stage);
    stage.engine.wait();
    stage.engine.present(answer(rounds.win));
    await stage.advance(20);
    stage.engine.resumeAt(answer(rounds.win));
    expect(states).toEqual([
      "0 waiting",
      "0 presenting",
      "10 idle",
      "20 presenting",
      "20 idle",
    ]);
  });

  it("is of its own spin, and not of the one before", async () => {
    const stage = play(slow, { minimumSpinMs: 40 });
    stage.engine.wait();
    stage.engine.present(answer(rounds.win));
    stage.engine.skip();
    await stage.advance(30);
    // The connection was lost, and the player spins again.
    stage.engine.start({
      ...session,
      rules: { ...session.rules, minimumSpinMs: 40 },
    });
    stage.engine.wait();
    await stage.advance(100);
    expect(stage.read("lifecycle")).toBe("waiting");
    stage.engine.giveUp();
    stage.engine.wait();
    stage.engine.giveUp();
    stage.engine.resumeAt(answer(rounds.win));
    expect(stage.read("lifecycle")).toBe("idle");
  });

  it("is not that of a round that no spin asked for, and that comes after it", async () => {
    const stage = play(slow, { minimumSpinMs: 40 });
    stage.engine.wait();
    stage.engine.present(answer(rounds.win));
    stage.engine.skip();
    expect(stage.read("lifecycle")).toBe("presenting");
    stage.engine.resumeAt(answer(rounds.loss));
    expect(stage.read("lifecycle")).toBe("idle");
    expect(stage.clock.waiting()).toBe(0);

    stage.engine.wait();
    stage.engine.present(answer(rounds.win));
    await stage.advance(3);
    const states = follow(stage);
    stage.engine.present(answer(rounds.loss));
    await stage.advance(60);
    expect(states).toEqual(["13 idle"]);
  });

  it("goes on while the answer is pending", async () => {
    const stage = play(slow, { minimumSpinMs: 40 });
    const states = follow(stage);
    stage.engine.wait();
    await stage.advance(5);
    stage.engine.present({
      outcome: "pending",
      requestId: "request-1",
      bet: "200",
    });
    await stage.advance(5);
    stage.engine.present(answer(rounds.win));
    await stage.advance(60);
    expect(states).toEqual(["0 waiting", "10 presenting", "40 idle"]);
  });

  it("of a round that is over does not go on for a pending one", () => {
    const stage = play(slow, { minimumSpinMs: 40 });
    stage.engine.wait();
    stage.engine.present(answer(rounds.win));
    stage.engine.skip();
    const states = follow(stage);
    stage.engine.present({
      outcome: "pending",
      requestId: "request-2",
      bet: "200",
    });
    stage.engine.resumeAt(answer(rounds.loss));
    expect(states).toEqual(["0 waiting", "0 presenting", "0 idle"]);
  });

  it("is called off by a jump back", async () => {
    const stage = play(slow, { minimumSpinMs: 40 });
    stage.engine.wait();
    stage.engine.present(answer(rounds.win));
    stage.engine.skip();
    stage.engine.walkOn();
    stage.engine.jumpTo(2);
    await stage.advance(100);
    expect(stage.all()).toMatchObject({
      lifecycle: "presenting",
      "round.cursor": 2,
    });
  });
});

it("a round that comes during another ends that one first", async () => {
  const stage = play({
    fields: { count: { type: "text", start: "" } },
    orchestrations: {
      begin: onRound("round-started", [wait(1), set("count", "begun")]),
      end: onRound("round-completed", [set("count", "ended")]),
    },
  });
  stage.engine.present(answer(rounds.win));
  await stage.advance(1);
  stage.engine.present(answer(rounds.loss, { balance: "4800" }));
  expect(stage.all()).toMatchObject({ count: "ended", "round.cursor": 0 });
  await stage.untilIdle();
  expect(stage.all()).toMatchObject({
    count: "ended",
    "shown.balance": "4800",
    "shown.win": "0",
  });
});

describe("a round that is interrupted", () => {
  const { requestId, bet } = answer(rounds.win);
  const refused = {
    outcome: "refused",
    requestId,
    bet,
    balance: "90",
  } as const;
  const pending = { outcome: "pending", requestId, bet } as const;

  /** Walks into a round, and then notes the model at each change of the lifecycle. */
  const interrupted = async (minimumSpinMs = 0) => {
    const stage = play(slow, { minimumSpinMs });
    stage.engine.wait();
    stage.engine.present(answer(rounds.win));
    await stage.advance(3);
    const seen: Record<string, unknown>[] = [];
    stage.graph.model.reader.subscribe(["lifecycle"], () =>
      seen.push(stage.all()),
    );
    const snaps = stage.lamp("one").snaps();
    return { ...stage, seen, drawn: () => stage.lamp("one").snaps() - snaps };
  };

  it("by a session is idle once, with all that belongs to the session, and draws once", async () => {
    const stage = await interrupted();
    const rules = { ...session.rules, betLevels: ["7"], turbo: false };
    stage.engine.start({
      balance: "70",
      currency: "JPY",
      language: "ja",
      rules,
    });
    expect(stage.seen).toEqual([stage.all()]);
    expect(stage.all()).toMatchObject({
      lifecycle: "idle",
      "shown.one": "over",
      "session.currency": "JPY",
      "session.language": "ja",
      "rules.betLevels": ["7"],
      "rules.turbo": false,
      "round.events": [],
      "round.cursor": 0,
      "shown.balance": "70",
      "settled.balance": "70",
      "shown.win": "0",
    });
    expect(stage.drawn()).toBe(1);
  });

  it("by an answer without a round is idle once, with the balance of the answer", async () => {
    const stage = await interrupted();
    stage.engine.present(refused);
    expect(stage.seen).toEqual([stage.all()]);
    expect(stage.all()).toMatchObject({
      lifecycle: "idle",
      "round.events": [],
      "shown.balance": "90",
      "settled.balance": "90",
    });
    expect(stage.drawn()).toBe(1);
  });

  it("by a round that cannot be shown is idle once, with the balance of the answer", async () => {
    const stage = await interrupted();
    const { round, balance } = answer(rounds.win, { balance: "90" });
    stage.engine.present(answer({ ...round, wager: "7000001" }, { balance }));
    expect(stage.seen).toEqual([stage.all()]);
    expect(stage.all()).toMatchObject({
      lifecycle: "idle",
      "round.events": [],
      "shown.balance": "90",
    });
    expect(stage.reported).toHaveLength(1);
  });

  it("by a round goes on presenting, so that an autoplay does not skip that one", async () => {
    const stage = await interrupted(40);
    stage.graph.model.reader.subscribe(["lifecycle"], () => {
      if (stage.read("lifecycle") === "idle") stage.engine.wait();
    });
    stage.engine.present(answer(rounds.loss));
    expect(stage.seen).toEqual([]);
    expect(stage.drawn()).toBe(1);
    expect(stage.all()).toMatchObject({
      lifecycle: "presenting",
      "round.cursor": 0,
      "settled.win": "0",
    });
    await stage.until(() => stage.read("lifecycle") === "waiting");
    expect(stage.read("round.cursor")).toBe(rounds.loss.events.length);
    // The time of the first spin is not that of this round, which takes 10.
    expect(stage.clock.system.now()).toBe(13);
  });

  it("by a round at its end is idle once, and draws once", async () => {
    const stage = await interrupted(40);
    stage.engine.resumeAt(answer(rounds.loss));
    expect(stage.seen).toEqual([stage.all()]);
    expect(stage.read("lifecycle")).toBe("idle");
    expect(stage.drawn()).toBe(1);
  });

  it.each([
    ["a spin", "waiting", (engine: Engine) => engine.wait()],
    [
      "a pending answer",
      "waiting",
      (engine: Engine) => engine.present(pending),
    ],
    ["giving up", "idle", (engine: Engine) => engine.giveUp()],
  ] as const)(
    "by %s goes straight to %s, with its end on screen",
    async (_, state, interrupt) => {
      const stage = await interrupted(40);
      interrupt(stage.engine);
      expect(stage.seen.map(({ lifecycle }) => lifecycle)).toEqual([state]);
      expect(stage.all()).toMatchObject({
        "shown.one": "over",
        "round.cursor": 12,
        "shown.balance": "5000",
      });
      expect(stage.drawn()).toBe(1);
      expect(stage.clock.waiting()).toBe(0);
    },
  );
});

describe("a module that reads the lifecycle while it is drawn", () => {
  const speaking = {
    ...slow,
    children: { one: lamp("one", { settings: { speaks: true } }) },
  };
  const watch = (minimumSpinMs: number, frontend: object = speaking) => {
    const stage = play(frontend, { minimumSpinMs });
    const drawnIn: unknown[] = [];
    stage
      .child("one")
      .listen(
        (_, { by }) => by === "snap" && drawnIn.push(stage.read("lifecycle")),
      );
    return { ...stage, drawnIn };
  };

  it("at the end of a round finds it idle", async () => {
    const stage = watch(0);
    stage.engine.present(answer(rounds.win));
    await stage.advance(3);
    stage.engine.skip();
    stage.engine.resumeAt(answer(rounds.win));
    stage.engine.jumpTo(2);
    stage.engine.jumpTo(12);
    expect(stage.drawnIn).toEqual(["idle", "idle", "presenting", "idle"]);
  });

  it("after a round that a spin interrupts finds it waiting", async () => {
    const stage = watch(0);
    stage.engine.present(answer(rounds.win));
    await stage.advance(3);
    stage.engine.wait();
    expect(stage.drawnIn).toEqual(["waiting"]);
  });

  it("finds it presenting while spin time is left, and idle comes later", async () => {
    const stage = watch(40);
    const states = follow(stage);
    stage.engine.wait();
    stage.engine.present(answer(rounds.win));
    await stage.advance(3);
    stage.engine.skip();
    await stage.advance(50);
    expect(stage.drawnIn).toEqual(["presenting"]);
    expect(states).toEqual(["0 waiting", "0 presenting", "40 idle"]);
  });

  it("finds it idle after a walk that did not end with what is settled", async () => {
    const stage = watch(0);
    stage.engine.present(answer({ ...rounds.win, total: "4000000" }));
    await stage.untilIdle();
    expect(stage.reported).toHaveLength(2);
    expect(stage.drawnIn).toEqual(["idle"]);
  });
});

it("a spin that waits is not disturbed by the round before it", async () => {
  const stage = play(slow);
  stage.engine.present(answer(rounds.win));
  await stage.untilIdle();
  stage.engine.wait();
  stage.engine.skip();
  stage.engine.jumpTo(3);
  stage.engine.walkOn();
  expect(stage.all()).toMatchObject({
    lifecycle: "waiting",
    "round.cursor": 12,
  });
});

it("a stop ends the shortest spin time and what a press starts", () => {
  const stage = play(
    {
      children: { one: lamp("one") },
      fields: { ...shown("one"), pressed: { type: "boolean", start: false } },
      orchestrations: {
        press: onEvent("one", "pressed", set("pressed", true)),
      },
    },
    { minimumSpinMs: 40 },
  );
  stage.engine.wait();
  stage.engine.present(answer(rounds.win));
  stage.engine.skip();
  expect(stage.clock.waiting()).toBe(1);
  stage.engine.stop();
  expect(stage.clock.waiting()).toBe(0);
  stage.lamp("one").press();
  expect(stage.read("pressed")).toBe(false);
});

it("a stop draws each module once, and starts nothing from what they say", async () => {
  const stage = play({
    children: {
      one: lamp("one", { settings: { speaks: true } }),
      two: lamp("two", { settings: { speaks: true } }),
    },
    fields: {
      ...shown("one", "two"),
      pressed: { type: "boolean", start: false },
    },
    orchestrations: {
      begin: onRound("round-started", [move("one", "on")]),
      press: onEvent("one", "pressed", set("pressed", true)),
    },
  });
  const snaps = () => ["one", "two"].map((name) => stage.lamp(name).snaps());
  stage.engine.present(answer(rounds.win));
  await stage.advance(3);
  // The start of the session had them speak too.
  const before = snaps();
  const model = stage.all();
  stage.log.length = 0;
  stage.engine.stop();
  await stage.advance(20);
  expect(snaps()).toEqual(before.map((count) => count + 1));
  expect(stage.log).toEqual([]);
  expect(stage.all()).toEqual(model);
});

it("a stop ends all of it, and nothing works after it", async () => {
  const stage = play(slow);
  stage.engine.present(answer(rounds.win));
  await stage.advance(3);
  stage.engine.stop();
  const before = stage.all();
  stage.engine.present(answer(rounds.win));
  stage.engine.skip();
  await stage.advance(50);
  expect(stage.all()).toEqual(before);
  expect(stage.clock.waiting()).toBe(0);
  expect(stage.reported).toEqual([]);
});

it("goes only where the mode map says", async () => {
  const stage = play(slow, { minimumSpinMs: 5 });
  const been = new Set<string>();
  let last = stage.graph.model.fields["lifecycle"]?.start as string;
  const note = () => {
    const now = stage.read("lifecycle") as string;
    been.add(`${last} to ${now}`);
    last = now;
  };
  note();
  stage.graph.model.reader.subscribe(["lifecycle"], note);
  const { engine } = stage;
  const { requestId, bet } = answer(rounds.win);
  engine.resumeAt(answer(rounds.win));
  engine.wait();
  engine.giveUp();
  engine.wait();
  engine.present(answer(rounds.win));
  await stage.untilIdle();
  engine.wait();
  engine.present({ outcome: "refused", requestId, bet, balance: "1" });
  engine.present(answer(rounds.win));
  engine.wait();
  engine.present(answer(rounds.win));
  engine.present({ outcome: "voided", requestId, bet, balance: "1" });
  const mapped = lifecycleMap.flatMap(({ state, next }) =>
    next.map((to) => `${state} to ${to}`),
  );
  expect([...been].sort()).toEqual(mapped.sort());
});
