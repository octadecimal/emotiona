import type {
  Data,
  Json,
  ModuleContext,
  ModuleLibrary,
  Running,
  RunningSystem,
} from "mechanaria-engine-core/contract";
import { createClock } from "mechanaria-engine-backend/systems/clock";
import { createRandom } from "mechanaria-engine-backend/systems/random";
import { openJournal } from "mechanaria-engine-backend/systems/storage";
import { roundStore } from "mechanaria-round-store-backend";
import { wallet } from "mechanaria-wallet-backend";
import { bet, request, session, type Script } from "./scripts.ts";

export interface Backend {
  readonly wallet: Running;
  readonly roundStore: Running;
  readonly journal: Awaited<ReturnType<typeof openJournal>>;
}

/** Starts the two modules over a real journal, a real clock and real random. */
export async function startBackend(path: string): Promise<Backend> {
  const journal = await openJournal(path);
  const systems = [journal, createClock(), createRandom()];
  try {
    return {
      wallet: run(wallet, systems),
      roundStore: run(roundStore, systems),
      journal,
    };
  } catch (error) {
    await journal.close();
    throw error;
  }
}

function run(
  library: ModuleLibrary,
  systems: readonly RunningSystem<unknown>[],
): Running {
  const context: ModuleContext = {
    settings: Object.fromEntries(
      Object.entries(library.descriptor.settings).map(([name, setting]) => [
        name,
        setting.default,
      ]),
    ),
    references: {},
    model: {
      read(field) {
        throw new Error(`There is no field "${field}".`);
      },
      subscribe: () => () => {},
    },
    word: (key) => key,
    system<System>(contract: object) {
      const found = systems.find((one) => one.contract === contract);
      if (!found) throw new Error("The server has no such system.");
      return found.system as System;
    },
  };
  return library.create(context);
}

/**
 * Plays the script's round to its end, from wherever the last process left it. Gives the
 * round answer. An orchestration of the operator group does this for a real game.
 */
export async function play(
  backend: Backend,
  { start, pick }: Script,
): Promise<Json> {
  const { wallet, roundStore } = backend;
  await wallet.call("credit", { id: "start", session, amount: start });
  await roundStore.call("open", { session, request, bet });
  for (;;) {
    const { rounds } = await roundStore.call("findUnfinished");
    const [round] = rounds as readonly Data[];
    if (!round) break;
    await goOn(backend, round, pick);
  }
  const { answer } = await roundStore.call("findLast", { session });
  return answer ?? null;
}

/** Takes a round to its next step. Everything it needs, it gets from the records. */
async function goOn(
  { wallet, roundStore }: Backend,
  { round = "", step, debit = "", credit = "", win = "", rollback = "" }: Data,
  pick: Json | undefined,
) {
  const record = (step: string, more: Data = {}) =>
    roundStore.call("record", { round, step, ...more });
  const close = (as: string, { balance = "" }: Data) =>
    roundStore.call("close", { round, as, balance });

  switch (step) {
    case "opened": {
      const answer = await wallet.call("debit", {
        id: debit,
        session,
        amount: bet,
      });
      if (answer["outcome"] === "refused") return close("refused", answer);
      return record("debited");
    }
    case "debited":
      return pick === undefined
        ? record("pick-failed")
        : record("picked", { recorded: pick });
    case "pick-failed": {
      const call = { id: rollback, of: debit, session };
      return close("voided", await wallet.call("rollBack", call));
    }
    case "picked":
      await wallet.call("credit", { id: credit, session, amount: win });
      return record("credited");
    case "credited": {
      // The same id again moves nothing, and tells the balance to close with.
      const call = { id: credit, session, amount: win };
      return close("settled", await wallet.call("credit", call));
    }
    default:
      throw new Error(`Nothing follows ${JSON.stringify(step)}.`);
  }
}
