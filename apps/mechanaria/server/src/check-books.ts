import type { StoredRecord } from "mechanaria-engine-core/systems/backend/storage";
import { recordedRoundSchema, toMinorUnits } from "mechanaria-engine-core/wire";
import { z } from "zod";

const text = z.string();
/** The parts of the records that say where money went. The modules check the rest. */
const recordSchema = z.discriminatedUnion("module", [
  z.looseObject({ module: z.literal("server") }),
  z.looseObject({
    module: z.literal("session"),
    session: text,
    startBalance: text,
  }),
  z.looseObject({
    module: z.literal("wallet"),
    id: text,
    session: text,
    move: z.enum(["debit", "credit", "rollback"]),
    amount: text.optional(),
    of: text.optional(),
    outcome: text.optional(),
  }),
  z.looseObject({
    module: z.literal("round-store"),
    round: text,
    step: text,
    session: text.optional(),
    bet: text.optional(),
    recorded: recordedRoundSchema.optional(),
    as: text.optional(),
    balance: text.optional(),
  }),
]);

/** The moves that a round has made by each step, or by each way to close it. */
const movesBy: Readonly<Record<string, readonly string[]>> = {
  opened: [],
  debited: ["debit"],
  picked: ["debit"],
  credited: ["debit", "credit"],
  "pick-failed": ["debit"],
  settled: ["debit", "credit"],
  voided: ["debit", "rollback"],
  refused: ["refused debit"],
};

/** The one move that may follow each step, before the round's next step is recorded. */
const nextMove: Readonly<Record<string, string>> = {
  opened: "debit",
  picked: "credit",
  "pick-failed": "rollback",
};

interface Round {
  readonly session: string;
  readonly bet: string;
  win?: string | undefined;
  step: string;
}

export interface Books {
  readonly rounds: number;
  /** The balance of each session, by its fingerprint. */
  readonly balances: ReadonlyMap<string, string>;
}

/**
 * Compares the rounds with the moves of money, record by record. The wallet knows no
 * rounds and the round store no money, so neither can see that the two disagree. A stop
 * can come between a move and the step that records it, so a move is checked by itself.
 * Throws at the first record that does not follow. Otherwise every balance is
 *
 *     the start, minus the bets of settled rounds, plus their recorded wins
 *
 * but for what an open round has taken.
 */
export function checkBooks(records: readonly StoredRecord[]): Books {
  const balances = new Map<string, bigint>();
  /** The start credits that have not come yet, by their ids. */
  const starts = new Map<string, { session: string; amount: string }>();
  const rounds = new Map<string, Round>();
  /** What each round has moved, and the session's balance right after the last move. */
  const moved = new Map<string, { moves: string[]; balance: bigint }>();

  const follow = (stored: StoredRecord): void => {
    const record = recordSchema.parse(stored);
    if (record.module === "server") return;
    if (record.module === "session") {
      const { session, startBalance: amount } = record;
      starts.set(`${session}-start`, { session, amount });
      return;
    }
    if (record.module === "wallet") {
      const { id, session, move, outcome } = record;
      const before = balances.get(session) ?? 0n;
      const start = starts.get(id);
      if (start) {
        mustBe(`${move} ${record.amount}`, `credit ${start.amount}`);
        mustBe(session, start.session);
        starts.delete(id);
        balances.set(session, before + BigInt(start.amount));
        return;
      }
      const name = id.slice(0, id.lastIndexOf("-"));
      const round = rounds.get(name);
      if (!round) throw new Error("It belongs to no round and no session.");
      mustBe(session, round.session);
      mustBe(id, `${name}-${move}`);
      const { moves = [] } = moved.get(name) ?? {};
      mustBe(moves.join(", "), movesBy[round.step]?.join(", "));
      mustBe(move, nextMove[round.step]);
      if (move === "rollback") mustBe(record.of, `${name}-debit`);

      const refused = move === "debit" && outcome === "refused";
      const amount = move === "credit" ? round.win : round.bet;
      if (move !== "rollback") mustBe(record.amount, amount);
      if (amount === undefined) throw new Error("Its round has no win.");
      const after = refused
        ? before
        : move === "debit"
          ? before - BigInt(amount)
          : before + BigInt(amount);
      balances.set(session, after);
      moved.set(name, {
        moves: [...moves, refused ? "refused debit" : move],
        balance: after,
      });
      return;
    }
    const { round: name, step, session, bet, recorded, as } = record;
    if (step === "opened") {
      if (session === undefined || bet === undefined) {
        throw new Error("It has no session or no bet.");
      }
      if (!balances.has(session)) {
        throw new Error("Its session was never given its starting balance.");
      }
      rounds.set(name, { session, bet, step });
    }
    const round = rounds.get(name);
    if (!round) throw new Error("Its round was never opened.");
    if (recorded) {
      round.win = toMinorUnits(recorded.total, round.bet, recorded.wager);
    }
    const { moves = [], balance } = moved.get(name) ?? {};
    mustBe(moves.join(", "), movesBy[as ?? step]?.join(", "));
    if (step === "closed") mustBe(record.balance, String(balance));
    round.step = step;
  };

  for (const [index, record] of records.entries()) {
    try {
      follow(record);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new Error(
        `The rounds and the wallet do not agree at record ${index + 1}. ${reason}`,
        { cause },
      );
    }
  }
  return {
    rounds: rounds.size,
    balances: new Map(
      [...balances].map(([session, balance]) => [session, String(balance)]),
    ),
  };
}

function mustBe(found: string | undefined, expected: string | undefined) {
  if (found === expected) return;
  throw new Error(`It has "${found}" where "${expected}" belongs.`);
}
