import {
  defineModule,
  type ModuleLibrary,
} from "mechanaria-engine-core/contract";
import { createStandInStorage } from "mechanaria-engine-core/systems/backend/storage/stand-in";
import { clock } from "mechanaria-engine-core/systems/clock";
import descriptor from "./descriptor.json" with { type: "json" };
import { createLedger, type Accounts, type Move } from "./ledger.ts";
import { createWallet } from "./wallet.ts";

/**
 * How a call can go wrong. The numbers are when the call arrives and when its answer
 * does, in waits before a retry. A call with no number does not arrive.
 */
export const faults = {
  /** The wallet never hears of it. */
  lost: {},
  /** The money moves, and nobody hears. */
  answerLost: { arrives: 0 },
  /** The money moves at once, and the answer comes after the retry was sent. */
  answersLate: { arrives: 0, answers: 1.5 },
  /** The call arrives after the retry did. */
  arrivesLate: { arrives: 1.5, answers: 1.5 },
} as const satisfies Record<
  string,
  { readonly arrives?: number; readonly answers?: number }
>;
export type Fault = keyof typeof faults;

/**
 * A wallet for tests that fails as an operator's may. It has the wallet's own
 * descriptor and retries, over money that is kept elsewhere: a restart of the server
 * does not change it.
 */
export interface StandInWallet {
  /** Register it in place of the wallet. */
  readonly library: ModuleLibrary;
  give(session: string, amount: string): Promise<void>;
  /**
   * The next call goes wrong like this, or the next few. With `Infinity`, all do once
   * the others are used up.
   */
  fail(fault: Fault, calls?: number): void;
  /** Forgets the faults that are left. */
  recover(): void;
  /** Refuses the next new debit, whatever the balance is. */
  refuseNext(): void;
  /** Every move that arrived, with the repeats. */
  arrived(): readonly Move[];
  balance(session: string): Promise<string>;
}

export function createStandInWallet(): StandInWallet {
  let refusing = false;
  const planned: Fault[] = [];
  let always: Fault | undefined;
  const arrived: Move[] = [];
  let gifts = 0;
  const ledger = createLedger(createStandInStorage().system, ({ move }) => {
    const refuses = refusing && move === "debit";
    if (refuses) refusing = false;
    return refuses;
  });
  return {
    library: defineModule(descriptor, (context, descriptor) => {
      const time = context.system(clock);
      const wait = Number(context.settings["retryAfterMs"]);
      const later = (waits: number, run: () => void) => {
        if (waits > 0) time.after(waits * wait, run);
        else run();
      };
      /** Carries a call to the ledger and its answer back, as well as it can. */
      const carry = <Answer>(call: () => Promise<Answer>) => {
        const fault = planned.shift() ?? always;
        if (!fault) return call();
        const { arrives, answers }: { arrives?: number; answers?: number } =
          faults[fault];
        return new Promise<Answer>((resolve, reject) => {
          if (arrives === undefined) return;
          later(arrives, () => {
            const answer = call();
            answer.catch(() => {});
            if (answers === undefined) return;
            later(answers - arrives, () => void answer.then(resolve, reject));
          });
        });
      };
      const accounts: Accounts = {
        move: (move) =>
          carry(() => {
            arrived.push(move);
            return ledger.move(move);
          }),
        balance: (session) => carry(() => ledger.balance(session)),
      };
      return createWallet(context, descriptor, accounts);
    }),
    async give(session, amount) {
      gifts += 1;
      await ledger.move({
        move: "credit",
        id: `gift-${gifts}`,
        session,
        amount,
      });
    },
    fail(fault, calls = 1) {
      if (calls === Infinity) always = fault;
      else for (let call = 0; call < calls; call += 1) planned.push(fault);
    },
    recover() {
      planned.length = 0;
      always = undefined;
    },
    refuseNext() {
      refusing = true;
    },
    arrived: () => arrived,
    balance: (session) => ledger.balance(session),
  };
}
