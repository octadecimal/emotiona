import { readFileSync } from "node:fs";
import { join } from "node:path";
import { libraryGroupSchema, type Json } from "mechanaria-engine-core/contract";
import { checkRoundAnswer, checkSession } from "mechanaria-engine-core/wire";
import { faults, type Fault } from "mechanaria-wallet-backend/stand-in";
import { describe, expect, it } from "vitest";
import { playMoneyOperator } from "./index.ts";
import {
  balanceFrom,
  createServer,
  loss,
  settle,
  soFar,
  win,
  type Picks,
  type Server,
} from "./operator.test-support.ts";

const retryAfterMs = 2000;
const text = (value: Json | undefined) => {
  if (typeof value !== "string") throw new Error("This is not a text.");
  return value;
};

/** A server with one session. The wallet knows it by its fingerprint. */
async function withSession(picks: Picks = []) {
  const server = createServer(picks);
  const id = text((await server.startSession())["sessionId"]);
  const session = text(server.records()[0]?.["session"]);
  return {
    server,
    id,
    balance: () => server.wallet.balance(session),
    moves: () =>
      server.wallet
        .arrived()
        .slice(1)
        .map(({ move, id }) => `${move} ${id.split("-")[1]}`),
  };
}
const steps = (server: Server) =>
  server
    .records()
    .filter(({ module }) => module === "round-store")
    .map(({ step, as }) => text(as ?? step));

it("replaces its draft among the samples of the core", () => {
  const draft = join(
    import.meta.dirname,
    "../../../../engine/core/schemas/samples/valid/backend/groups/play-money-operator.json",
  );
  expect(
    libraryGroupSchema.parse(JSON.parse(readFileSync(draft, "utf8"))),
  ).toEqual(playMoneyOperator.group);
});

it("is locked, with its settings open", () => {
  const { locked, exposes } = playMoneyOperator.group;
  expect(locked).toBe(true);
  expect(Object.keys(exposes.settings)).toContain("betLevels");
  // The faces: the wallet, and the session with the rules.
  expect(exposes.children).toEqual({ wallet: "wallet", session: "session" });
});

describe("a session", () => {
  it("starts with its balance, and is resumed by its id", async () => {
    const { server, id } = await withSession();
    const answer = await server.resume(id);
    expect(checkSession(answer).ok).toBe(true);
    expect(answer).toMatchObject({ sessionId: id, balance: "1000" });
    expect(answer).not.toHaveProperty("lastRound");
    // The balance is given once, however often it is resumed.
    expect(server.wallet.arrived()).toHaveLength(1);
  });

  it("is resumed with its last round", async () => {
    const { server, id } = await withSession([loss]);
    const answer = await server.spin(id);
    server.restart();
    expect(await server.resume(id)).toMatchObject({
      balance: "750",
      lastRound: answer,
    });
  });

  it("is not made up from an id that nobody has", async () => {
    const { server } = await withSession();
    const before = server.records().length;
    const unknown = "f".repeat(32);
    for (const answer of [
      await server.resume(unknown),
      await server.spin(unknown),
    ]) {
      expect(answer).toMatchObject({ error: "unknown-session" });
    }
    expect(server.records()).toHaveLength(before);
  });

  it("is known by its id to the player alone", async () => {
    const { server, id } = await withSession([win]);
    await server.spin(id);
    expect(
      JSON.stringify([server.records(), server.wallet.arrived()]),
    ).not.toContain(id);
  });
});

/** Each way a round can go, with what it leaves. The bet is 250, and a win pays 750. */
const ways = {
  "a win": {
    picks: [win],
    outcome: "settled",
    balance: "1500",
    steps: ["opened", "debited", "picked", "credited", "settled"],
    moves: ["debit debit", "credit credit"],
  },
  "a win of zero": {
    picks: [loss],
    outcome: "settled",
    balance: "750",
    steps: ["opened", "debited", "picked", "credited", "settled"],
    moves: ["debit debit", "credit credit"],
  },
  "a refused debit": {
    picks: [win],
    refused: true,
    outcome: "refused",
    balance: "1000",
    steps: ["opened", "refused"],
    moves: ["debit debit"],
  },
  "a pick that fails": {
    picks: ["fail"],
    outcome: "voided",
    balance: "1000",
    steps: ["opened", "debited", "pick-failed", "voided"],
    moves: ["debit debit", "rollback rollback"],
  },
} satisfies Record<
  string,
  {
    picks: Picks;
    refused?: boolean;
    outcome: string;
    balance: string;
    steps: string[];
    moves: string[];
  }
>;
const each = Object.entries(ways).map(([name, way]) => ({
  name,
  refused: false,
  ...way,
}));

describe.each(each)("$name", ({ picks, refused, ...way }) => {
  const begin = async () => {
    const player = await withSession([...picks]);
    if (refused) player.server.wallet.refuseNext();
    return player;
  };

  it("takes the steps in order and moves the money once", async () => {
    const { server, id, balance, moves } = await begin();
    const answer = await server.spin(id);
    expect(checkRoundAnswer(answer).ok).toBe(true);
    expect(answer).toMatchObject({
      outcome: way.outcome,
      requestId: "request-1",
      bet: "250",
      balance: way.balance,
    });
    expect(steps(server)).toEqual(way.steps);
    expect(moves()).toEqual(way.moves);
    expect(await balance()).toBe(way.balance);
    expect(balanceFrom(server.records())).toBe(way.balance);
    expect(server.picked()).toBe(refused ? 0 : 1);
    expect(server.pickFailures).toEqual(
      way.outcome === "voided" ? ["nothing to pick"] : [],
    );
  });

  it("answers the same request with the same round, also after a restart", async () => {
    const { server, id, moves } = await begin();
    const answer = await server.spin(id);
    const records = server.records();
    expect(await server.spin(id)).toEqual(answer);
    server.restart();
    expect(await server.recover()).toEqual([]);
    expect(await server.spin(id)).toEqual(answer);
    expect(server.records()).toEqual(records);
    expect(moves()).toEqual(way.moves);
  });

  // The wallet keeps its money, so what it had heard at the stop matters: nothing of
  // the next call, or all of it with the answer lost.
  const stops = way.steps.slice(0, -1).flatMap((step) => [
    { step, heard: false },
    { step, heard: true },
  ]);
  it.each(stops)(
    "goes on after a stop at $step, when the wallet heard more: $heard",
    async ({ step, heard }) => {
      const { server, id, balance } = await begin();
      server.onRecord((written) => {
        if (written !== step) return;
        if (!heard) return "stop";
        server.wallet.fail("answerLost");
        return;
      });
      void server.spin(id);
      await settle();
      if (!heard) expect(steps(server).at(-1)).toBe(step);
      server.restart();
      server.wallet.recover();

      await server.recover();
      const answer = await server.spin(id);
      expect(answer).toMatchObject({
        outcome: way.outcome,
        balance: way.balance,
      });
      expect(steps(server)).toEqual(way.steps);
      expect(server.picked()).toBe(refused ? 0 : 1);
      expect(await balance()).toBe(way.balance);
      expect(balanceFrom(server.records())).toBe(way.balance);
    },
  );

  it.each(Object.keys(faults) as Fault[])(
    "is asked for again when the wallet's answer is %s",
    async (fault) => {
      const { server, id, balance } = await begin();
      server.wallet.fail(fault, 2);
      const spin = server.spin(id);
      for (let wait = 0; wait < 8; wait += 1) {
        await settle();
        server.clock.advance(retryAfterMs / 2);
      }
      expect(await spin).toMatchObject({
        outcome: way.outcome,
        balance: way.balance,
      });
      expect(steps(server)).toEqual(way.steps);
      expect(await balance()).toBe(way.balance);
      // Every repeat has the id of the first.
      const ids = server.wallet
        .arrived()
        .slice(1)
        .map(({ id }) => id);
      expect(new Set(ids).size).toBe(way.moves.length);
    },
  );
});

describe("a credit that has no answer", () => {
  it.each(["lost", "answerLost"] as const)(
    "is asked for until it has one, and never rolled back: %s",
    async (fault) => {
      const { server, id, balance, moves } = await withSession([win]);
      server.onRecord((step) => {
        if (step === "picked") server.wallet.fail(fault, Infinity);
      });
      const spin = server.spin(id);
      for (let wait = 0; wait < 5; wait += 1) {
        await settle();
        server.clock.advance(retryAfterMs);
      }
      expect(await soFar(spin)).toBeUndefined();
      expect(steps(server)).toEqual(["opened", "debited", "picked"]);

      server.wallet.recover();
      server.clock.advance(retryAfterMs);
      expect(await spin).toMatchObject({ outcome: "settled" });
      expect(moves()).not.toContain("rollback rollback");
      expect(await balance()).toBe("1500");
    },
  );
});

describe("two requests at once", () => {
  it("of one session: one runs, and the other hears that a round is open", async () => {
    const { server, id, balance } = await withSession([win, win]);
    const [one, two] = await Promise.all([
      server.spin(id, "request-1"),
      server.spin(id, "request-2"),
    ]);
    expect(one).toMatchObject({ outcome: "settled", balance: "1500" });
    expect(two).toMatchObject({ error: "round-open" });
    expect(server.picked()).toBe(1);
    expect(await balance()).toBe("1500");
    // It was not opened, so it can still be played.
    expect(await server.spin(id, "request-2")).toMatchObject({
      outcome: "settled",
      balance: "2000",
    });
  });

  it("with one id: one round, which is pending until it is closed", async () => {
    const { server, id } = await withSession([win]);
    const [one, two] = await Promise.all([server.spin(id), server.spin(id)]);
    expect(two).toEqual({
      outcome: "pending",
      requestId: "request-1",
      bet: "250",
    });
    expect(await server.spin(id)).toEqual(one);
    expect(server.picked()).toBe(1);
  });

  it("of two sessions: neither sees or waits for the other", async () => {
    const { server, id: ann } = await withSession([win, loss]);
    const bob = text((await server.startSession())["sessionId"]);
    // The first debit has no answer, so the first player waits.
    server.wallet.fail("lost");
    const first = server.spin(ann, "request-1", "250");
    await settle();
    const second = await server.spin(bob, "request-1", "100");
    expect(second).toMatchObject({
      outcome: "settled",
      bet: "100",
      balance: "1200",
    });
    expect(await soFar(first)).toBeUndefined();
    server.clock.advance(retryAfterMs);
    expect(await first).toMatchObject({
      outcome: "settled",
      bet: "250",
      balance: "750",
    });

    // And without anything to wait for, step by step beside each other.
    const both = await withSession([win, loss]);
    const other = text((await both.server.startSession())["sessionId"]);
    const answers = await Promise.all([
      both.server.spin(both.id, "request-1", "250"),
      both.server.spin(other, "request-1", "100"),
    ]);
    expect(answers.map(({ balance }) => balance)).toEqual(["1500", "900"]);
  });
});

describe("a bet", () => {
  it("that is not one of the levels opens nothing", async () => {
    const { server, id } = await withSession();
    const before = server.records().length;
    expect(await server.spin(id, "request-1", "300")).toMatchObject({
      error: "bet-not-allowed",
    });
    expect(server.records()).toHaveLength(before);
  });

  it("cannot be another one for the same request", async () => {
    const { server, id } = await withSession([loss]);
    await server.spin(id, "request-1", "250");
    const before = server.records().length;
    expect(await server.spin(id, "request-1", "100")).toMatchObject({
      error: "bad-request",
    });
    expect(server.records()).toHaveLength(before);
  });

  it("above the balance is refused by the wallet", async () => {
    const { server, id } = await withSession([win]);
    expect(await server.spin(id, "request-1", "2000")).toMatchObject({
      outcome: "refused",
      balance: "1000",
    });
    expect(server.picked()).toBe(0);
  });
});

describe("a restart while the wallet cannot be reached", () => {
  it("keeps the session's spins waiting until its round is closed", async () => {
    const { server, id, balance } = await withSession([win, loss]);
    server.wallet.fail("answerLost", Infinity);
    void server.spin(id);
    await settle();
    expect(steps(server)).toEqual(["opened"]);

    server.restart();
    const recovered = server.recover();
    for (let wait = 0; wait < 3; wait += 1) {
      await settle();
      server.clock.advance(retryAfterMs);
    }
    expect(await soFar(recovered)).toBeUndefined();
    // One wait for each round, so it is not asking without a pause.
    expect(server.clock.waiting()).toBe(1);
    expect(await server.spin(id, "request-2")).toMatchObject({
      error: "round-open",
    });
    expect(await server.spin(id, "request-1")).toMatchObject({
      outcome: "pending",
    });

    server.wallet.recover();
    server.clock.advance(retryAfterMs);
    await recovered;
    expect(await server.spin(id, "request-1")).toMatchObject({
      outcome: "settled",
      balance: "1500",
    });
    expect(await server.spin(id, "request-2")).toMatchObject({
      balance: "1250",
    });
    expect(await balance()).toBe(balanceFrom(server.records()));
  });

  it("does not hold up the rounds of other sessions", async () => {
    const { server, id: ann } = await withSession([loss, loss]);
    const bob = text((await server.startSession())["sessionId"]);
    server.wallet.fail("lost", 2);
    void server.spin(ann);
    void server.spin(bob);
    await settle();
    server.restart();
    // The first round that is finished has to wait, and the second does not.
    server.wallet.fail("lost");
    const recovered = server.recover();
    await settle();
    expect(await server.spin(ann)).toMatchObject({ outcome: "pending" });
    expect(await server.spin(bob)).toMatchObject({ outcome: "settled" });
    server.clock.advance(retryAfterMs);
    await recovered;
    expect(await server.spin(ann)).toMatchObject({ outcome: "settled" });
  });
});

it("fails a spin that cannot be recorded, and pays nothing for it", async () => {
  const { server, id, balance } = await withSession([win]);
  server.failNextRecord(new Error("the disk is full"));
  await expect(server.spin(id)).rejects.toThrow("the disk is full");
  await expect(server.spin(id, "request-2")).rejects.toThrow(
    "until the next start",
  );
  expect(await balance()).toBe("1000");
});
