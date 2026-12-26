import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStandInRandom } from "mechanaria-engine-core/systems/backend/random/stand-in";
import { createStandInClock } from "mechanaria-engine-core/systems/clock";
import { createStandInWallet } from "mechanaria-wallet-backend/stand-in";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkBooks } from "./check-books.ts";
import {
  archive,
  game,
  newSession,
  picking,
  recordsIn,
  rounds,
  send,
} from "./server.test-support.ts";
import {
  startServer,
  type RunningServer,
  type ServerOptions,
} from "./start.ts";

let data = "";
let lines: string[] = [];
const running = new Set<RunningServer>();
beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), "mechanaria-server-"));
  lines = [];
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all([...running].map((server) => server.stop()));
  running.clear();
  rmSync(data, { recursive: true });
});

async function start(options: Partial<ServerOptions> = {}) {
  const server = await startServer({
    game,
    math: archive,
    data,
    port: 0,
    log: (line) => lines.push(line),
    ...options,
  });
  running.add(server);
  return server;
}
const journal = () => join(data, "journal.ndjson");
const spin = (url: string, sessionId: string, requestId: string, bet = "200") =>
  send(url, "spin", { sessionId, requestId, bet });
const until = (holds: () => boolean) => vi.waitUntil(holds, { interval: 5 });
const steps = () =>
  recordsIn(journal())
    .filter(({ module }) => module === "round-store")
    .map(({ step }) => step);

// Every record is flushed to the disk, which takes its time on a busy machine.
const limit = { timeout: 30_000 };

it(
  "plays two sessions beside each other, and has the same after a restart",
  limit,
  async () => {
    const server = await start({ random: createStandInRandom(7) });
    const { url } = server;
    const ids = [await newSession(url), await newSession(url)];
    const play = async (id: string, bet: string) => {
      for (let round = 0; round < 8; round += 1) {
        const { status, body } = await spin(url, id, `request-${round}`, bet);
        expect([status, body["outcome"]]).toEqual([200, "settled"]);
      }
      return send(url, "session", { sessionId: id });
    };
    const [one, two] = await Promise.all([
      play(ids[0] ?? "", "100"),
      play(ids[1] ?? "", "500"),
    ]);
    await server.stop();

    const { rounds, balances } = checkBooks(recordsIn(journal()));
    expect(rounds).toBe(16);
    expect([...balances.values()]).toEqual([
      one.body["balance"],
      two.body["balance"],
    ]);
    const again = await start();
    expect(
      await send(again.url, "session", { sessionId: ids[0] ?? "" }),
    ).toEqual(one);
    expect(lines).toContain(
      "The money in the journal adds up. Sessions: 2. Rounds: 16.",
    );
    // The players alone know the ids of their sessions.
    const kept = readFileSync(journal(), "utf8") + lines.join("\n");
    for (const id of ids) expect(kept).not.toContain(id);
  },
);

it("answers with what the player can do about it", async () => {
  const { url } = await start({ math: picking("loss") });
  const id = await newSession(url);
  const answers = [
    await spin(url, "x".repeat(32), "request-1"),
    await spin(url, id, "request-1", "300"),
    await spin(url, id, "request-1"),
    await spin(url, id, "request-1", "100"),
    // Nothing is left to pick.
    await spin(url, id, "request-2"),
  ];
  expect(
    answers.map(({ status, body }) => [
      status,
      body["error"] ?? body["outcome"],
    ]),
  ).toEqual([
    [404, "unknown-session"],
    [422, "bet-not-allowed"],
    [200, "settled"],
    [400, "bad-request"],
    [200, "voided"],
  ]);
  expect(lines.at(-1)).toContain("There is nothing to pick.");
});

describe("does not start", () => {
  const bad = new Uint8Array(archive);
  bad[20_000] = (bad[20_000] ?? 0) ^ 1;
  const math = picking();

  it.each<[string, Partial<ServerOptions>, string]>([
    ["with a damaged package", { math: bad }, "The math package is damaged"],
    [
      "with a package of other math",
      { game: { ...game, math: { identity: "0".repeat(64) } } },
      "The game is made for the math 000",
    ],
    [
      "with rounds of other math",
      { math: { ...math, facts: { ...math.facts, identity: "0".repeat(64) } } },
      "The game cannot run.\n- math/identity: The game is made for the math",
    ],
    [
      "with a group that nobody has",
      {
        game: {
          ...game,
          backend: {
            children: {
              operator: { library: "another-one", version: "1.0.0" },
            },
          },
        },
      },
      "The game cannot run.\n- backend/children/operator",
    ],
    [
      "with a bet that leaves a fraction",
      { math: { ...math, rounds: [{ ...rounds.win, wager: "7000000" }] } },
      "The bet level 100 cannot be offered. In round 0",
    ],
    [
      "without an operator",
      { game: { ...game, backend: {} } },
      'Name its group "operator".',
    ],
    [
      "with a setting that no session can have",
      {
        game: {
          ...game,
          backend: {
            children: {
              operator: {
                ...game.backend.children.operator,
                settings: { betLevels: "200 100" },
              },
            },
          },
        },
      },
      "The levels go from the lowest to the highest.",
    ],
    [
      "with a pause, when others can reach it",
      { pauseAfter: "opened", host: "0.0.0.0" },
      "Only a local server",
    ],
  ])("%s", async (_name, options, reason) => {
    await expect(start(options)).rejects.toThrow(reason);
    // And lets go of the journal.
    await start();
  });

  it("with a pause, in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      await expect(start({ pauseAfter: "opened" })).rejects.toThrow(
        "Only a local",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("with a journal in which the money does not add up", async () => {
    const server = await start({ math: picking("win") });
    const { url } = server;
    await spin(url, await newSession(url), "request-1");
    await server.stop();
    const right = readFileSync(journal(), "utf8");
    const wrong = right.replace('"amount":"600"', '"amount":"900"');
    expect(wrong).not.toBe(right);
    writeFileSync(journal(), wrong);
    await expect(start()).rejects.toThrow("do not agree at record");
    // It repairs nothing by itself.
    expect(readFileSync(journal(), "utf8")).toBe(wrong);
  });

  it("with the journal of a server that runs", async () => {
    await start();
    await expect(start()).rejects.toThrow("Another process has");
  });

  it("on a port that is taken, and lets go of the journal", async () => {
    const server = await start();
    const { url } = server;
    const other = mkdtempSync(join(tmpdir(), "mechanaria-server-"));
    try {
      const port = Number(new URL(url).port);
      await expect(start({ data: other, port })).rejects.toThrow("EADDRINUSE");
      await server.stop();
      await (await start({ data: other })).stop();
    } finally {
      rmSync(other, { recursive: true });
    }
  });
});

it("answers nothing after the journal failed, until it is started again", async () => {
  const server = await start({ math: picking("win", "loss") });
  const { url } = server;
  const id = await newSession(url);
  await spin(url, id, "request-1");

  const file = await open(journal());
  const handle = Object.getPrototypeOf(file) as typeof file;
  await file.close();
  vi.spyOn(handle, "appendFile").mockRejectedValueOnce(new Error("disk full"));
  const refused = { status: 503, body: { error: "unavailable" } };
  expect(await spin(url, id, "request-2")).toMatchObject(refused);
  // The disk is well again, and what it missed is still unknown.
  expect(await spin(url, id, "request-3")).toMatchObject(refused);
  expect(await send(url, "session", { sessionId: id })).toMatchObject(refused);
  expect(await send(url, "session", {})).toMatchObject(refused);
  expect(lines.join("\n")).toContain("disk full");
  await server.stop();

  const again = await start({ math: picking("loss") });
  const { body } = await send(again.url, "session", { sessionId: id });
  expect(body["balance"]).toBe("100400");
  expect(await spin(again.url, id, "request-2")).toMatchObject({ status: 200 });
});

describe("a stop", () => {
  it("lets a running round finish", async () => {
    const wallet = createStandInWallet();
    const clock = createStandInClock();
    const server = await start({
      math: picking("win"),
      wallet: wallet.library,
      clock,
    });
    const { url } = server;
    const id = await newSession(url);
    wallet.fail("answersLate");
    const answer = spin(url, id, "request-1");
    await until(() => wallet.arrived().length === 2);
    const stopped = server.stop();
    clock.advance(3000);
    expect(await answer).toMatchObject({
      status: 200,
      body: { outcome: "settled" },
    });
    await stopped;
    await expect(newSession(url)).rejects.toThrow();
  });

  it("leaves a round that is held for the next start", async () => {
    const server = await start({
      math: picking("win"),
      pauseAfter: "picked",
    });
    const { url } = server;
    const id = await newSession(url);
    const answer = spin(url, id, "request-1");
    await until(() => lines.some((line) => line.startsWith("Paused after")));
    await server.stop();
    expect((await answer).status).toBe(503);
    expect(steps()).toEqual(["opened", "debited", "picked"]);

    // It finishes the round with what was picked, and picks nothing.
    const again = await start({ math: picking() });
    expect(steps().slice(3)).toEqual(["credited", "closed"]);
    expect(await spin(again.url, id, "request-1")).toMatchObject({
      status: 200,
      body: { outcome: "settled", balance: "100400" },
    });
  });
});

it("starts while the wallet cannot be reached, and holds back that session", async () => {
  const wallet = createStandInWallet();
  const parts = { wallet: wallet.library };
  const first = await start({
    ...parts,
    math: picking("win"),
    pauseAfter: "debited",
  });
  const ann = await newSession(first.url);
  const bob = await newSession(first.url);
  void spin(first.url, ann, "request-1").catch(() => {});
  await until(() => lines.some((line) => line.startsWith("Paused after")));
  await first.stop();

  const clock = createStandInClock();
  wallet.fail("lost", Infinity);
  const second = await start({
    ...parts,
    clock,
    math: picking("win", "loss", "loss"),
  });
  expect(lines.join("\n")).toContain("An open round is not closed yet");
  expect(await spin(second.url, ann, "request-2")).toMatchObject({
    status: 409,
    body: { error: "round-open" },
  });
  expect(await spin(second.url, ann, "request-1")).toMatchObject({
    body: { outcome: "pending" },
  });

  wallet.recover();
  // Another session is not held back, even before that round is closed.
  expect(await spin(second.url, bob, "request-1")).toMatchObject({
    body: { outcome: "settled" },
  });
  expect(clock.waiting()).toBe(1);
  clock.advance(2000);
  await second.recovered;
  expect(await spin(second.url, ann, "request-1")).toMatchObject({
    body: { outcome: "settled", balance: "100400" },
  });
  expect(await spin(second.url, ann, "request-2")).toMatchObject({
    body: { outcome: "settled", balance: "100200" },
  });
});
