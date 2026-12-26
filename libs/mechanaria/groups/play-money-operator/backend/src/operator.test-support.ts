import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  mustPass,
  type Data,
  type Json,
  type Registry,
} from "mechanaria-engine-core/contract";
import { checkGame } from "mechanaria-engine-core/document";
import { buildGraph } from "mechanaria-engine-core/graph";
import {
  createHttpRequest,
  type PlayerRequest,
} from "mechanaria-engine-core/systems/backend/http";
import { createStandInRandom } from "mechanaria-engine-core/systems/backend/random/stand-in";
import type { StoredRecord } from "mechanaria-engine-core/systems/backend/storage";
import {
  createStandInStorage,
  type StandInStorage,
} from "mechanaria-engine-core/systems/backend/storage/stand-in";
import { createStandInClock } from "mechanaria-engine-core/systems/clock";
import {
  recordedRoundSchema,
  type RecordedRound,
} from "mechanaria-engine-core/wire";
import { createRoundPicker } from "mechanaria-round-picker-backend";
import { roundStore } from "mechanaria-round-store-backend";
import { session } from "mechanaria-session-backend";
import { createStandInWallet } from "mechanaria-wallet-backend/stand-in";
import { playMoneyOperator } from "./index.ts";

const round = (name: string) =>
  recordedRoundSchema.parse(
    JSON.parse(
      readFileSync(
        join(
          import.meta.dirname,
          `../../../../engine/core/schemas/samples/valid/wire/recorded-round/${name}.json`,
        ),
        "utf8",
      ),
    ),
  );
/** It pays three times the bet. */
export const win = round("win");
export const loss = round("loss");

const game = mustPass(
  "The test's game",
  checkGame({
    schemaVersion: 1,
    title: "Test",
    math: { identity: "0".repeat(64) },
    scenes: {},
    stage: [],
    frontend: {},
    backend: {
      children: {
        operator: {
          library: "mechanaria-play-money-operator-backend",
          version: "0.1.0",
          settings: { startBalance: "1000", betLevels: "100 250 2000" },
        },
      },
    },
  }),
);

/** What is picked, one after the other. After the last, or for "fail", a pick fails. */
export type Picks = (RecordedRound | "fail")[];

/**
 * A server of the operator without its HTTP side. The wallet keeps its money when the
 * server restarts, as an operator's would.
 */
export function createServer(picks: Picks = []) {
  const wallet = createStandInWallet();
  const clock = createStandInClock();
  let seed = 0;
  let afterRecord: (step: Json | undefined) => "stop" | void = () => {};
  let stopped = false;
  /** Storage that writes nothing more once the server has stopped. */
  const watched = (records?: readonly StoredRecord[]): StandInStorage => {
    const storage = createStandInStorage(records);
    return {
      ...storage,
      system: {
        ...storage.system,
        async append(record) {
          if (stopped) return new Promise<never>(() => {});
          await storage.system.append(record);
          if (afterRecord(record["step"]) !== "stop") return;
          stopped = true;
          return new Promise<never>(() => {});
        },
      },
    };
  };
  let storage = watched();
  const pickFailures: Json[] = [];
  let picked = 0;
  const picker = createRoundPicker({
    pick() {
      picked += 1;
      const next = picks.shift() ?? "fail";
      if (next === "fail") throw new Error("nothing to pick");
      return next;
    },
  });
  const libraries: Registry = [
    session,
    wallet.library,
    picker,
    roundStore,
    playMoneyOperator,
  ];
  const stops = new Set<() => void>();

  const graphFor = (
    asked: PlayerRequest,
    send: (body: Json) => void,
    report: (failure: unknown) => void,
  ) => {
    seed += 1;
    const request = createHttpRequest(asked, send);
    const graph = mustPass(
      "The test's graph",
      buildGraph({
        game,
        side: "backend",
        libraries,
        systems: [storage, clock, createStandInRandom(seed), request],
        engineFields: {},
        report,
      }),
    );
    stops.add(graph.stop);
    const operator = graph.scope.targets["operator"]?.running;
    if (!operator) throw new Error("The test's game has no operator.");
    operator.listen((event, data) => {
      if (event === "pickFailed") pickFailures.push(data["reason"] ?? null);
    });
    return { request, operator };
  };
  const ask = (asked: PlayerRequest) =>
    new Promise<Data>((resolve, reject) => {
      const { request } = graphFor(
        asked,
        (body) => resolve(body as Data),
        reject,
      );
      request.announce();
    });

  return {
    wallet,
    clock,
    pickFailures,
    picked: () => picked,
    records: () => storage.system.records(),
    failNextRecord: (reason: Error) => storage.failNext(reason),
    startSession: () => ask({ for: "session", message: {} }),
    resume: (sessionId: string) =>
      ask({ for: "session", message: { sessionId } }),
    spin: (sessionId: string, requestId = "request-1", bet = "250") =>
      ask({ for: "spin", message: { sessionId, requestId, bet } }),
    /** Runs after each record is written. With "stop", nothing after it happens. */
    onRecord(run: typeof afterRecord) {
      afterRecord = run;
    },
    /** Every graph stops, and the next ones find the records that there are. */
    restart() {
      for (const stop of stops) stop();
      stops.clear();
      stopped = false;
      afterRecord = () => {};
      storage = watched(storage.system.records());
    },
    /** Finishes what a restart found, each round in a graph of its own. */
    async recover() {
      const nobody = { for: "session", message: {} } as const;
      const start = () =>
        graphFor(
          nobody,
          () => {},
          () => {},
        ).operator;
      const { rounds } = await start().call("findUnfinished");
      return Promise.all(
        (rounds as readonly Json[]).map((found) =>
          start().call("finishRound", { found }),
        ),
      );
    },
  };
}
export type Server = ReturnType<typeof createServer>;

/** Lets everything that waits for no clock happen. */
export const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Resolves with undefined when a promise is still open once everything has settled. */
export async function soFar<Value>(promise: Promise<Value>) {
  await settle();
  return Promise.race([promise, Promise.resolve(undefined)]);
}

/** The start, minus the bets of settled rounds, plus the recorded wins. */
export function balanceFrom(records: readonly StoredRecord[], start = 1000n) {
  const rounds = new Map<string, { bet: bigint; win: bigint }>();
  let balance = start;
  for (const { module, round, step, bet, recorded, as } of records) {
    if (module !== "round-store" || typeof round !== "string") continue;
    const known = rounds.get(round) ?? { bet: 0n, win: 0n };
    if (typeof bet === "string") known.bet = BigInt(bet);
    if (recorded) {
      const { total, wager } = recorded as { total: string; wager: string };
      known.win = (BigInt(total) * known.bet) / BigInt(wager);
    }
    rounds.set(round, known);
    if (step === "closed" && as === "settled") balance += known.win - known.bet;
  }
  return String(balance);
}
