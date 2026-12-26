import {
  createQueue,
  recordedSessionSchema,
  recordsOf,
  type Storage,
} from "mechanaria-engine-core/systems/backend/storage";
import { moneySchema } from "mechanaria-engine-core/wire";
import { z } from "zod";

const module = "wallet";

const every = {
  module: z.literal(module),
  version: z.literal(1),
  id: z.string().min(1),
  session: recordedSessionSchema,
};

/** The record of a move is the move itself: the money is where the records say it is. */
const recordSchema = z.discriminatedUnion("move", [
  z.strictObject({
    ...every,
    move: z.literal("debit"),
    amount: moneySchema,
    outcome: z.enum(["done", "refused"]),
  }),
  z.strictObject({ ...every, move: z.literal("credit"), amount: moneySchema }),
  z.strictObject({
    ...every,
    move: z.literal("rollback"),
    of: z.string().min(1),
  }),
]);
type MoveRecord = z.output<typeof recordSchema>;

/** Money to take from a session, to give to it, or to give back. */
export type Move = { readonly id: string; readonly session: string } & (
  | { readonly move: "debit" | "credit"; readonly amount: string }
  | { readonly move: "rollback"; readonly of: string }
);

export interface Moved {
  readonly outcome: "done" | "refused";
  /** The session's balance right after the move. */
  readonly balance: string;
}

/** Whoever holds the money. It answers in its own time, or not at all. */
export interface Accounts {
  /** Safe to send again with the same id. Rejects when it can never succeed. */
  move(move: Move): Promise<Moved>;
  balance(session: string): Promise<string>;
}

/** Play money, kept in the server's own records. `refuses` is for tests. */
export function createLedger(
  storage: Storage,
  refuses: (move: Move) => boolean = () => false,
): Accounts {
  const inTurn = createQueue();
  const balances = new Map<string, bigint>();
  const moves = new Map<string, { record: MoveRecord; moved: Moved }>();
  const givenBack = new Set<string>();
  const balanceOf = (session: string) => balances.get(session) ?? 0n;

  /** What a new record makes of its session's balance. Throws when it breaks the books. */
  const balanceAfter = (record: MoveRecord): bigint => {
    const before = balanceOf(record.session);
    if (record.move === "credit") return before + BigInt(record.amount);
    if (record.move === "rollback") {
      const debit = moves.get(record.of)?.record;
      if (
        debit?.move !== "debit" ||
        debit.outcome !== "done" ||
        debit.session !== record.session ||
        givenBack.has(debit.id)
      ) {
        throw new Error(`There is no debit to give back for "${record.id}".`);
      }
      return before + BigInt(debit.amount);
    }
    if (record.outcome === "refused") return before;
    const after = before - BigInt(record.amount);
    if (after < 0n) throw new Error(`"${record.id}" takes more than there is.`);
    return after;
  };
  const enter = (record: MoveRecord, after: bigint): Moved => {
    const moved: Moved = {
      outcome: record.move === "debit" ? record.outcome : "done",
      balance: String(after),
    };
    balances.set(record.session, after);
    moves.set(record.id, { record, moved });
    if (record.move === "rollback") givenBack.add(record.of);
    return moved;
  };

  for (const { line, record } of recordsOf(storage, module, recordSchema)) {
    try {
      if (moves.has(record.id)) throw new Error(`"${record.id}" is not new.`);
      enter(record, balanceAfter(record));
    } catch (cause) {
      throw new Error(`Record ${line}, from ${module}, breaks the books.`, {
        cause,
      });
    }
  }

  return {
    // In turn, because each move is decided on the balance that the last one left.
    move: (move) =>
      inTurn(async () => {
        const known = moves.get(move.id);
        if (known) {
          if (isSame(known.record, move)) return known.moved;
          throw new Error(`"${move.id}" was used before, for something else.`);
        }
        const record = recordSchema.parse({
          module,
          version: 1,
          ...move,
          ...(move.move === "debit" && {
            outcome:
              refuses(move) || balanceOf(move.session) < BigInt(move.amount)
                ? "refused"
                : "done",
          }),
        });
        const after = balanceAfter(record);
        await storage.append(record);
        return enter(record, after);
      }),
    // eslint-disable-next-line @typescript-eslint/require-await
    balance: async (session) =>
      String(balanceOf(recordedSessionSchema.parse(session))),
  };
}

function isSame(record: MoveRecord, move: Move): boolean {
  return (
    record.move === move.move &&
    record.session === move.session &&
    (record.move === "rollback"
      ? move.move === "rollback" && record.of === move.of
      : move.move !== "rollback" && record.amount === move.amount)
  );
}
