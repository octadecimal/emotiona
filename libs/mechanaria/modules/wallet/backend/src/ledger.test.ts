import { describe, expect, it } from "vitest";
import {
  createStandInStorage,
  type StandInStorage,
} from "mechanaria-engine-core/systems/backend/storage/stand-in";
import { createLedger, type Move } from "./ledger.ts";

const ann = `sha256:${"a".repeat(64)}`;
const bob = `sha256:${"b".repeat(64)}`;

const credit = (id: string, amount: string, session = ann): Move => ({
  move: "credit",
  id,
  session,
  amount,
});
const debit = (id: string, amount: string, session = ann): Move => ({
  move: "debit",
  id,
  session,
  amount,
});
const rollback = (id: string, of: string, session = ann): Move => ({
  move: "rollback",
  id,
  session,
  of,
});

/** A ledger in which Ann has 1000. */
async function funded() {
  const storage = createStandInStorage();
  const ledger = createLedger(storage.system);
  await ledger.move(credit("start", "1000"));
  return { storage, ledger };
}
const restarted = ({ system }: StandInStorage) => {
  const storage = createStandInStorage(system.records());
  return { storage, ledger: createLedger(storage.system) };
};

describe("moving money", () => {
  it("takes, gives and gives back", async () => {
    const { ledger } = await funded();
    const done = (balance: string) => ({ outcome: "done", balance });
    expect(await ledger.move(debit("d1", "250"))).toEqual(done("750"));
    expect(await ledger.move(credit("c1", "0"))).toEqual(done("750"));
    expect(await ledger.move(rollback("r1", "d1"))).toEqual(done("1000"));
    expect(await ledger.move(debit("d2", "1000"))).toEqual(done("0"));
    expect(await ledger.balance(ann)).toBe("0");
    expect(await ledger.balance(bob)).toBe("0");
  });

  it("is exact beyond what a number holds", async () => {
    const { ledger } = await funded();
    await ledger.move(credit("c1", "90071992547409930001"));
    expect(await ledger.balance(ann)).toBe("90071992547409931001");
  });

  it("refuses a debit that the balance does not cover, and remembers that", async () => {
    const { storage, ledger } = await funded();
    const refused = { outcome: "refused", balance: "1000" };
    expect(await ledger.move(debit("d1", "1001"))).toEqual(refused);
    // More money does not change an answer that was given.
    await ledger.move(credit("c1", "500"));
    expect(await ledger.move(debit("d1", "1001"))).toEqual(refused);
    expect(await restarted(storage).ledger.move(debit("d1", "1001"))).toEqual(
      refused,
    );
    expect(await ledger.balance(ann)).toBe("1500");
  });
});

describe("the same id", () => {
  it("moves money once, also when it is sent ten times at once", async () => {
    const { storage, ledger } = await funded();
    const answers = await Promise.all(
      Array.from({ length: 10 }, () => ledger.move(debit("d1", "250"))),
    );
    expect(new Set(answers.map((answer) => JSON.stringify(answer)))).toEqual(
      new Set(['{"outcome":"done","balance":"750"}']),
    );
    await ledger.move(credit("c1", "40"));
    for (let time = 0; time < 10; time += 1) {
      // The first answer, not the balance of now.
      expect(await ledger.move(debit("d1", "250"))).toEqual(answers[0]);
    }
    expect(await ledger.balance(ann)).toBe("790");
    expect(storage.system.records()).toHaveLength(3);
  });

  it("cannot mean something else, before or after a restart", async () => {
    const { storage, ledger } = await funded();
    await ledger.move(debit("d1", "250"));
    await ledger.move(debit("d2", "250"));
    await ledger.move(rollback("r1", "d1"));
    for (const books of [ledger, restarted(storage).ledger]) {
      for (const other of [
        debit("d1", "251"),
        debit("d1", "250", bob),
        credit("d1", "250"),
        rollback("d1", "d2"),
        rollback("r1", "d2"),
        rollback("r1", "d1", bob),
      ]) {
        await expect(books.move(other)).rejects.toThrow("used before");
      }
      expect(await books.balance(ann)).toBe("750");
    }
  });
});

describe("a rollback", () => {
  it("only gives back a debit that was taken, of that session, once", async () => {
    const { storage, ledger } = await funded();
    await ledger.move(debit("taken", "100"));
    await ledger.move(debit("refused", "5000"));
    await ledger.move(rollback("r1", "taken"));
    for (const wrong of [
      rollback("r2", "never"),
      rollback("r2", "refused"),
      rollback("r2", "start"),
      rollback("r2", "r1"),
      rollback("r2", "taken"),
      rollback("r2", "taken", bob),
    ]) {
      await expect(ledger.move(wrong)).rejects.toThrow("no debit to give back");
    }
    expect(await ledger.balance(ann)).toBe("1000");
    expect(storage.system.records()).toHaveLength(4);
  });
});

it("applies two calls at once for one session one after the other", async () => {
  const { ledger } = await funded();
  const answers = await Promise.all([
    ledger.move(debit("d1", "600")),
    ledger.move(debit("d2", "600")),
  ]);
  expect(answers).toEqual([
    { outcome: "done", balance: "400" },
    { outcome: "refused", balance: "400" },
  ]);
});

it("moves nothing when the move could not be recorded", async () => {
  const { storage, ledger } = await funded();
  storage.failNext(new Error("The disk is full."));
  await expect(ledger.move(debit("d1", "250"))).rejects.toThrow("disk is full");
  await expect(ledger.move(debit("d1", "250"))).rejects.toThrow("next start");
  expect(await ledger.balance(ann)).toBe("1000");
});

describe("what is recorded", () => {
  it("is each move and its outcome, and gives the same balances after a restart", async () => {
    const { storage, ledger } = await funded();
    await ledger.move(debit("d1", "5000"));
    await ledger.move(debit("d2", "250"));
    await ledger.move(rollback("r1", "d2"));
    await ledger.move(credit("start-bob", "70", bob));
    const own = { module: "wallet", version: 1 };
    expect(storage.system.records()).toEqual([
      { ...own, ...credit("start", "1000") },
      { ...own, ...debit("d1", "5000"), outcome: "refused" },
      { ...own, ...debit("d2", "250"), outcome: "done" },
      { ...own, ...rollback("r1", "d2") },
      { ...own, ...credit("start-bob", "70", bob) },
    ]);
    const again = restarted(storage).ledger;
    expect(await again.balance(ann)).toBe("1000");
    expect(await again.balance(bob)).toBe("70");
  });

  it.each([
    ["a session id", debit("d1", "1", "c2Vzc2lvbi1vbmUtc2Vzc2lvbg")],
    ["a fraction", debit("d1", "1.5")],
    ["less than nothing", credit("c1", "-5")],
    ["no id", credit("", "5")],
  ])("is never %s", async (_, move) => {
    const { storage, ledger } = await funded();
    await expect(ledger.move(move)).rejects.toThrow();
    expect(storage.system.records()).toHaveLength(1);
  });

  it("does not repeat a session id in the reason", async () => {
    const { ledger } = await funded();
    const secret = "c2Vzc2lvbi1vbmUtc2Vzc2lvbg";
    const reason = await ledger
      .move(debit("d1", "1", secret))
      .catch((error: unknown) => String(error));
    expect(reason).toContain("fingerprint");
    expect(reason).not.toContain(secret);
  });

  const own = { module: "wallet", version: 1 };
  it.each([
    ["an unknown version", { ...own, ...credit("c", "5"), version: 2 }],
    ["an overdraft", { ...own, ...debit("d", "2000"), outcome: "done" }],
    ["an id twice", { ...own, ...credit("start", "1000") }],
    ["a rollback of nothing", { ...own, ...rollback("r", "d") }],
  ])("stops the start when it holds %s", async (_, record) => {
    const { storage } = await funded();
    const records = [...storage.system.records(), record];
    expect(() => createLedger(createStandInStorage(records).system)).toThrow(
      "Record 2",
    );
  });
});
