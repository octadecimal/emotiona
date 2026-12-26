import type { Json } from "mechanaria-engine-core/contract";
import type { StoredRecord } from "mechanaria-engine-core/systems/backend/storage";
import { describe, expect, it } from "vitest";
import { checkBooks } from "./check-books.ts";
import { rounds } from "./server.test-support.ts";

const session = `sha256:${"a".repeat(64)}`;
const start = [
  { module: "session", version: 1, session, startBalance: "1000" },
  wallet("credit", { id: `${session}-start`, amount: "1000" }),
];
function wallet(move: string, more: Record<string, Json> = {}): StoredRecord {
  return {
    module: "wallet",
    version: 1,
    session,
    move,
    id: `one-${move}`,
    ...more,
  };
}
const round = (
  step: string,
  more: Record<string, Json> = {},
): StoredRecord => ({
  module: "round-store",
  version: 1,
  round: "one",
  step,
  ...more,
});
const opened = round("opened", { session, bet: "250" });
const debit = wallet("debit", { amount: "250", outcome: "done" });
const picked = round("picked", { recorded: rounds.win });
const credit = wallet("credit", { amount: "750" });

const settled = [
  ...start,
  opened,
  debit,
  round("debited"),
  picked,
  credit,
  round("credited"),
  round("closed", { as: "settled", balance: "1500" }),
];
const voided = [
  ...start,
  opened,
  debit,
  round("debited"),
  round("pick-failed"),
  wallet("rollback", { of: "one-debit" }),
  round("closed", { as: "voided", balance: "1000" }),
];
const refused = [
  ...start,
  opened,
  wallet("debit", { amount: "250", outcome: "refused" }),
  round("closed", { as: "refused", balance: "1000" }),
];

it.each([
  ["settled", settled, "1500"],
  ["voided", voided, "1000"],
  ["refused", refused, "1000"],
])(
  "follows a round that is %s, from any stop on",
  (_name, records, balance) => {
    expect(checkBooks(records).balances.get(session)).toBe(balance);
    for (const [end] of records.entries()) checkBooks(records.slice(0, end));
  },
);

/** The records with one of them left out, or with others in its place. */
const without = (
  records: readonly StoredRecord[],
  one: StoredRecord | undefined,
  ...instead: StoredRecord[]
) => records.flatMap((record) => (record === one ? instead : [record]));

describe("finds", () => {
  it.each<[string, StoredRecord[], number]>([
    ["a bet that was never taken", without(settled, debit), 4],
    ["a win that was never paid", without(settled, credit), 7],
    [
      "a win of another amount",
      without(settled, credit, wallet("credit", { amount: "751" })),
      7,
    ],
    [
      "a bet of another amount",
      without(
        settled,
        debit,
        wallet("debit", { amount: "200", outcome: "done" }),
      ),
      4,
    ],
    ["a credit paid twice", without(settled, credit, credit, credit), 8],
    [
      "a pick after a refused debit",
      [...refused.slice(0, 4), round("debited")],
      5,
    ],
    [
      "a rollback after a pick",
      [...settled.slice(0, 6), wallet("rollback"), round("credited")],
      7,
    ],
    ["a move after the close", [...settled, wallet("rollback")], 10],
    [
      "a move of no round",
      [...start, wallet("credit", { id: "two-credit", amount: "1" })],
      3,
    ],
    [
      "money of another session",
      [...start, opened, { ...debit, session: `sha256:${"b".repeat(64)}` }],
      4,
    ],
    [
      "a start with another balance",
      [
        ...start.slice(0, 1),
        wallet("credit", { id: `${session}-start`, amount: "9" }),
      ],
      2,
    ],
    [
      "a balance that is not what the moves make",
      [
        ...settled.slice(0, -1),
        round("closed", { as: "settled", balance: "1501" }),
      ],
      9,
    ],
    [
      "a rollback after a pick, as the last record",
      [...settled.slice(0, 6), wallet("rollback", { of: "one-debit" })],
      7,
    ],
    [
      "a debit under another id, as the last record",
      [...start, opened, { ...debit, id: "one-wrong" }],
      4,
    ],
    [
      "a rollback of another round's debit",
      [...voided.slice(0, 6), wallet("rollback", { of: "two-debit" })],
      7,
    ],
    ["a second debit", [...settled.slice(0, 4), debit], 5],
    ["a credit before a pick", [...settled.slice(0, 5), credit], 6],
    ["a round before its session's money", [...start.slice(0, 1), opened], 2],
    ["a round of no session", [opened], 1],
  ])("%s", (_name, records, line) => {
    expect(() => checkBooks(records)).toThrow(
      `do not agree at record ${line}.`,
    );
  });
});
