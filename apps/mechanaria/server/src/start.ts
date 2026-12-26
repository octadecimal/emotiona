import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createClock } from "mechanaria-engine-backend/systems/clock";
import {
  servePlayers,
  type PlayerServer,
} from "mechanaria-engine-backend/systems/http";
import { createRandom } from "mechanaria-engine-backend/systems/random";
import { openJournal } from "mechanaria-engine-backend/systems/storage";
import {
  mustPass,
  type ModuleLibrary,
  type RunningSystem,
} from "mechanaria-engine-core/contract";
import { checkGame } from "mechanaria-engine-core/document";
import { gameCheck } from "mechanaria-engine-core/game-check";
import { http } from "mechanaria-engine-core/systems/backend/http";
import {
  random,
  type Random,
} from "mechanaria-engine-core/systems/backend/random";
import { storage } from "mechanaria-engine-core/systems/backend/storage";
import { clock, type Clock } from "mechanaria-engine-core/systems/clock";
import {
  mustPayWholeUnits,
  readMathPackage,
  type MathPackage,
} from "mechanaria-round-picker-backend";
import { checkBooks } from "./check-books.ts";
import { later } from "./later.ts";
import { createOperator, type Operator } from "./operator.ts";
import { pauseAfter, type PausableStep } from "./pause.ts";
import { registryFor } from "./registry.ts";

export interface ServerOptions {
  /** A game document. */
  readonly game: unknown;
  /** The math package's archive. A test can give rounds of its own instead. */
  readonly math: Uint8Array | MathPackage;
  /** The folder of the journal. It belongs to one server, which makes it if need be. */
  readonly data: string;
  /** This machine alone, unless another is named. */
  readonly host?: string;
  /** 0 takes any free one. */
  readonly port?: number;
  /** Takes one line for each thing worth knowing. None holds a session's id. */
  readonly log?: (line: string) => void;
  /** Holds a round after a step, so that a person can stop the server there. */
  readonly pauseAfter?: PausableStep;
  /** For tests: a wallet that fails, and systems that a test controls. */
  readonly wallet?: ModuleLibrary;
  readonly clock?: RunningSystem<Clock>;
  readonly random?: RunningSystem<Random>;
}

export interface RunningServer {
  readonly url: string;
  /** Resolves once every round that the last stop left open is closed. */
  readonly recovered: Promise<void>;
  /**
   * Gives running requests a few seconds. What is not done by then is left for the next
   * start. The journal is free afterwards.
   */
  stop(): Promise<void>;
}

/** How long a start waits for open rounds before it takes requests. */
const recoveryWaitMs = 1000;
/** How long a stop waits for running requests. */
const stopWaitMs = 5000;

const unavailable = { error: "unavailable", message: "Try again later." };
const loopback = ["127.0.0.1", "::1", "localhost"];

/** Starts a server, or rejects with the reason and leaves nothing running. */
export async function startServer(
  options: ServerOptions,
): Promise<RunningServer> {
  const { host = "127.0.0.1", port = 8180, log = () => {} } = options;
  if (
    options.pauseAfter &&
    (!loopback.includes(host) || process.env["NODE_ENV"] === "production")
  ) {
    throw new Error("Only a local server for trying things out can pause.");
  }

  const game = mustPass("The game", checkGame(options.game));
  const math =
    options.math instanceof Uint8Array
      ? readMathPackage(options.math, game.math.identity)
      : options.math;
  const libraries = registryFor(math, options.wallet);
  const { errors, warnings } = gameCheck({
    game,
    side: "backend",
    world: {
      libraries,
      systems: [storage, clock, random, http].map(
        ({ descriptor }) => descriptor,
      ),
      engineFields: {},
    },
    math: math.facts,
  });
  for (const { at, message } of warnings) log(`Warning, at ${at}: ${message}`);
  if (errors.length > 0) {
    const lines = errors.map(({ at, message }) => `- ${at}: ${message}`);
    throw new Error(["The game cannot run.", ...lines].join("\n"));
  }

  await mkdir(options.data, { recursive: true });
  const journal = await openJournal(join(options.data, "journal.ndjson"));
  let operator: Operator | undefined;
  let players: PlayerServer | undefined;
  try {
    const { cutShort } = journal;
    if (cutShort) {
      log(
        `The last stop cut record ${cutShort.line} short. Nobody was told of it, so it was dropped.`,
      );
    }
    let broken = false;
    journal.running.listen((event, { reason }) => {
      if (event !== "failed") return;
      broken = true;
      log(
        `The journal could not be written: ${JSON.stringify(reason)}. No request is answered until the server is started again.`,
      );
    });
    const paused = later<undefined>();
    const held = options.pauseAfter
      ? pauseAfter(options.pauseAfter, journal, () => {
          log(
            `Paused after "${options.pauseAfter}". Stop the server now, with Ctrl+C.`,
          );
          paused.resolve(undefined);
        })
      : journal;

    const running = createOperator({
      game,
      libraries,
      systems: [
        held,
        options.clock ?? createClock(),
        options.random ?? createRandom(),
      ],
      pickFailed: (reason) =>
        log(`A pick failed, and its bet is given back: ${reason}`),
    });
    operator = running;
    mustPayWholeUnits(math, running.rules.betLevels);
    // Another wallet keeps its money elsewhere, and the journal has none of its moves.
    if (!options.wallet) {
      const { rounds, balances } = checkBooks(journal.system.records());
      log(
        `The money in the journal adds up. Sessions: ${balances.size}. Rounds: ${rounds}.`,
      );
    }

    const recovered = recover(running, log);
    // A failure before the first request stops the start. A later one is only told.
    const isDone = await Promise.race([
      recovered.then(() => true),
      wait(recoveryWaitMs).then(() => false),
    ]);
    let stopping = false;
    if (!isDone) {
      log(
        "An open round is not closed yet, so its session cannot spin. If the wallet does not answer, it is asked again until it does.",
      );
      recovered.catch((failure: unknown) => {
        if (stopping) return;
        log(`An open round could not be closed. ${reasonOf(failure)}`);
      });
    }

    const requests = new Set<Promise<unknown>>();
    const listening = await servePlayers({
      host,
      port,
      async answer(asked) {
        if (broken || stopping) return unavailable;
        const answer = running.answer(asked);
        requests.add(answer);
        try {
          return await answer;
        } finally {
          requests.delete(answer);
        }
      },
      report: (failure) =>
        log(
          `A request was not answered. ${reasonOf(failure)} If it had a round, the next start finishes it.`,
        ),
    });
    players = listening;
    log(`Listening on ${listening.url}`);

    let stopped: Promise<void> | undefined;
    const stop = async () => {
      stopping = true;
      const finished = Promise.allSettled([...requests]);
      await Promise.race([finished, paused.promise, wait(stopWaitMs)]);
      running.stop();
      await listening.close();
      await journal.close();
      log("Stopped.");
    };
    return {
      url: listening.url,
      recovered,
      stop: () => (stopped ??= stop()),
    };
  } catch (error) {
    operator?.stop();
    await players?.close();
    await journal.close();
    throw error;
  }
}

/** Finishes every open round from its last step, side by side. */
async function recover(operator: Operator, log: (line: string) => void) {
  const found = await operator.unfinished();
  if (found.length === 0) return;
  log(`Rounds that the last stop left open: ${found.length}.`);
  await Promise.all(
    found.map(async (round) => {
      await operator.finish(round);
      log(
        `Round ${round.round} is closed. It had stopped after "${round.step}".`,
      );
    }),
  );
}

/** A wait that keeps no process alive. */
const wait = (ms: number) =>
  new Promise<void>((resolve) => void setTimeout(resolve, ms).unref());

const reasonOf = (failure: unknown) =>
  failure instanceof Error ? failure.message : String(failure);
