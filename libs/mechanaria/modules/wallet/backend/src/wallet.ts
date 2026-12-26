import {
  createRunning,
  type Data,
  type ModuleContext,
  type ModuleDescriptor,
  type Running,
} from "mechanaria-engine-core/contract";
import { clock } from "mechanaria-engine-core/systems/clock";
import type { Accounts, Move } from "./ledger.ts";

/** Runs the wallet over whoever holds the money. */
export function createWallet(
  context: ModuleContext,
  descriptor: ModuleDescriptor,
  accounts: Accounts,
): Running {
  const time = context.system(clock);
  const retryAfterMs = Number(context.settings["retryAfterMs"]);
  const waits = new Set<() => void>();

  /**
   * Sends the same call again and again. It does not matter which of them is answered,
   * because they all carry one id and so have one answer.
   */
  const untilAnswered = async <Answer>(ask: () => Promise<Answer>) => {
    let callOff = () => {};
    const stop = () => callOff();
    waits.add(stop);
    try {
      return await new Promise<Answer>((resolve, reject) => {
        const send = () => {
          callOff = time.after(retryAfterMs, send);
          ask().then(resolve, reject);
        };
        send();
      });
    } finally {
      stop();
      waits.delete(stop);
    }
  };
  const move = (one: Move) => untilAnswered(() => accounts.move(one));

  return createRunning(descriptor, () => ({
    triggers: {
      debit: async (data) => {
        const amount = text(data, "amount");
        const { outcome, balance } = await move({
          move: "debit",
          ...base(data),
          amount,
        });
        return { outcome, balance };
      },
      credit: async (data) => {
        const amount = text(data, "amount");
        const { balance } = await move({
          move: "credit",
          ...base(data),
          amount,
        });
        return { balance };
      },
      rollBack: async (data) => {
        const of = text(data, "of");
        const { balance } = await move({
          move: "rollback",
          ...base(data),
          of,
        });
        return { balance };
      },
      checkBalance: async (data) => ({
        balance: await untilAnswered(() =>
          accounts.balance(text(data, "session")),
        ),
      }),
    },
    /** Cuts off what is waiting. Asking again later with the same id is safe. */
    snap() {
      for (const stop of waits) stop();
      waits.clear();
    },
  }));
}

function text(data: Data, name: string): string {
  const value = data[name];
  if (typeof value === "string") return value;
  throw new Error(`"${name}" is not text.`);
}

const base = (data: Data) => ({
  id: text(data, "id"),
  session: text(data, "session"),
});
