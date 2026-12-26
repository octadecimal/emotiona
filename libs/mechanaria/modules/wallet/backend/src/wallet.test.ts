import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  moduleDescriptorSchema,
  type Data,
  type ModuleContext,
  type ModuleLibrary,
  type RunningSystem,
} from "mechanaria-engine-core/contract";
import { createStandInStorage } from "mechanaria-engine-core/systems/backend/storage/stand-in";
import { createStandInClock } from "mechanaria-engine-core/systems/clock";
import { wallet } from "./index.ts";
import { createStandInWallet, faults, type StandInWallet } from "./stand-in.ts";

const session = `sha256:${"a".repeat(64)}`;
const retryAfterMs = 1000;

let clock = createStandInClock();
let storage = createStandInStorage();

beforeEach(() => {
  clock = createStandInClock();
  storage = createStandInStorage();
});

const start = (library: ModuleLibrary) => {
  const systems: readonly RunningSystem<unknown>[] = [clock, storage];
  const context: ModuleContext = {
    settings: { retryAfterMs },
    references: {},
    model: {
      read: () => null,
      subscribe: () => () => {},
    },
    word: (key) => key,
    system: <System>(contract: object) =>
      systems.find((one) => one.contract === contract)?.system as System,
  };
  return library.create(context);
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Lets a call run as far as it gets while no time passes. */
const watch = (call: Promise<Data>) => {
  const seen: { answer?: Data; error?: unknown } = {};
  call.then(
    (answer) => (seen.answer = answer),
    (error: unknown) => (seen.error = error),
  );
  return seen;
};

it("replaces its draft among the samples of the core", () => {
  const sample = join(
    import.meta.dirname,
    "../../../../engine/core/schemas/samples/valid/backend/modules/wallet.json",
  );
  expect(
    moduleDescriptorSchema.parse(JSON.parse(readFileSync(sample, "utf8"))),
  ).toEqual(wallet.descriptor);
});

it("answers each trigger with its event, and keeps the money in storage", async () => {
  const running = start(wallet);
  const heard: unknown[] = [];
  running.listen((event, data) => heard.push([event, data]));
  await running.call("credit", { id: "start", session, amount: "1000" });
  await running.call("debit", { id: "d1", session, amount: "250" });
  await running.call("debit", { id: "d2", session, amount: "9999" });
  await running.call("rollBack", { id: "r1", of: "d1", session });
  await start(wallet).call("checkBalance", { session });
  await running.call("checkBalance", { session });
  expect(heard).toEqual([
    ["credited", { balance: "1000" }],
    ["debited", { outcome: "done", balance: "750" }],
    ["debited", { outcome: "refused", balance: "750" }],
    ["rolledBack", { balance: "1000" }],
    ["balanceChecked", { balance: "1000" }],
  ]);
  expect(storage.system.records()).toHaveLength(4);
  expect(clock.waiting()).toBe(0);
});

describe("two wallets over one storage", () => {
  const session = `sha256:${"c".repeat(64)}`;
  beforeEach(() =>
    start(wallet).call("credit", { id: "start", session, amount: "1000" }),
  );
  const restarted = async () => {
    storage = createStandInStorage(storage.system.records());
    return start(wallet).call("checkBalance", { session });
  };

  it("share one balance, so only one of two debits is taken", async () => {
    const [one, two] = [start(wallet), start(wallet)];
    const debits = await Promise.all([
      one.call("debit", { id: "d1", session, amount: "700" }),
      two.call("debit", { id: "d2", session, amount: "700" }),
    ]);
    expect(debits).toEqual([
      { outcome: "done", balance: "300" },
      { outcome: "refused", balance: "300" },
    ]);
    expect(await one.call("checkBalance", { session })).toEqual(
      await two.call("checkBalance", { session }),
    );
    expect(await restarted()).toEqual({ balance: "300" });
  });

  it("record the same call once", async () => {
    const call = { id: "c1", session, amount: "40" };
    const credits = await Promise.all(
      [start(wallet), start(wallet)].map((one) => one.call("credit", call)),
    );
    expect(credits).toEqual([{ balance: "1040" }, { balance: "1040" }]);
    expect(storage.system.records()).toHaveLength(2);
    expect(await restarted()).toEqual({ balance: "1040" });
  });
});

it("does not try again when storage has failed", async () => {
  const running = start(wallet);
  storage.failNext(new Error("The disk is full."));
  await expect(
    running.call("credit", { id: "start", session, amount: "1000" }),
  ).rejects.toThrow("disk is full");
  expect(clock.waiting()).toBe(0);
});

describe("a call that fails after a snap", () => {
  const unhandled: unknown[] = [];
  const note = (reason: unknown) => unhandled.push(reason);
  beforeEach(() => {
    unhandled.length = 0;
    process.on("unhandledRejection", note);
  });
  afterEach(() => process.off("unhandledRejection", note));

  it("never settles when the record cannot be written", async () => {
    const running = start(wallet);
    storage.failNext(new Error("The disk is full."));
    const credit = watch(
      running.call("credit", { id: "c1", session, amount: "40" }),
    );
    running.snap();
    await settle();
    // Storage did fail, and nobody is told through the call.
    await expect(
      storage.system.append({ module: "notes", version: 1 }),
    ).rejects.toThrow("disk is full");
    expect([credit, unhandled]).toEqual([{}, []]);
  });

  it("never settles when a retry is turned down", async () => {
    const far = createStandInWallet();
    const running = start(far.library);
    far.fail("lost");
    far.fail("answersLate");
    // There is no such debit, so the wallet can only turn this down.
    const rollBack = watch(
      running.call("rollBack", { id: "r1", of: "none", session }),
    );
    await settle();
    clock.advance(retryAfterMs);
    await settle();
    expect(far.arrived()).toHaveLength(1);
    running.snap();
    clock.advance(2 * retryAfterMs);
    await settle();
    expect(clock.waiting()).toBe(0);
    expect([rollBack, unhandled]).toEqual([{}, []]);
  });
});

it("asks for a balance that was never set", async () => {
  await expect(
    start(wallet).call("checkBalance", { session }),
  ).resolves.toEqual({ balance: "0" });
});

describe("a wallet that fails", () => {
  let far: StandInWallet;
  beforeEach(async () => {
    far = createStandInWallet();
    await far.give(session, "1000");
  });
  const ids = () => far.arrived().map(({ id }) => id);

  it.each(Object.keys(faults) as (keyof typeof faults)[])(
    "gets the same call again until it answers: %s",
    async (fault) => {
      const running = start(far.library);
      const events: string[] = [];
      running.listen((event) => events.push(event));

      far.fail(fault);
      const debit = watch(
        running.call("debit", { id: "d1", session, amount: "250" }),
      );
      await settle();
      expect(debit).toEqual({});
      clock.advance(retryAfterMs - 1);
      await settle();
      expect(debit).toEqual({});
      clock.advance(1);
      await settle();
      const taken = { outcome: "done", balance: "750" };
      expect(debit).toEqual({ answer: taken });

      // Whatever is still on its way changes nothing.
      clock.advance(10 * retryAfterMs);
      await settle();
      expect(await far.balance(session)).toBe("750");
      expect(ids()).toEqual(fault === "lost" ? ["d1"] : ["d1", "d1"]);
      expect(events).toEqual(["debited"]);
      expect(clock.waiting()).toBe(0);
    },
  );

  it("may answer the first call while the next is still out", async () => {
    const running = start(far.library);
    far.fail("answersLate");
    far.fail("lost");
    const credit = watch(
      running.call("credit", { id: "c1", session, amount: "40" }),
    );
    await settle();
    clock.advance(retryAfterMs);
    await settle();
    expect(credit).toEqual({});
    clock.advance(retryAfterMs / 2);
    await settle();
    expect(credit).toEqual({ answer: { balance: "1040" } });
    expect(clock.waiting()).toBe(0);
  });

  it.each([
    ["credit", { id: "c1", session, amount: "40" }, "1040"],
    ["rollBack", { id: "r1", of: "taken", session }, "1000"],
    ["checkBalance", { session }, "1000"],
  ])("retries a %s as well", async (trigger, data, balance) => {
    const running = start(far.library);
    if (trigger === "rollBack") {
      await running.call("debit", { id: "taken", session, amount: "250" });
    }
    far.fail("answerLost", 3);
    const call = watch(running.call(trigger, data));
    for (let time = 0; time < 3; time += 1) {
      await settle();
      expect(call).toEqual({});
      clock.advance(retryAfterMs);
    }
    await settle();
    expect(call.answer).toEqual({ balance });
    expect(await far.balance(session)).toBe(balance);
  });

  it("can be out of reach across a restart, and is asked until it is back", async () => {
    far.fail("lost", Infinity);
    const before = start(far.library);
    void before.call("debit", { id: "d1", session, amount: "250" });
    await settle();
    before.snap();
    const after = watch(
      start(far.library).call("debit", { id: "d1", session, amount: "250" }),
    );
    clock.advance(50 * retryAfterMs);
    await settle();
    expect([after, await far.balance(session)]).toEqual([{}, "1000"]);
    far.recover();
    clock.advance(retryAfterMs);
    await settle();
    expect(after.answer).toEqual({ outcome: "done", balance: "750" });
  });

  it("may refuse for a reason of its own, and keeps to that", async () => {
    const running = start(far.library);
    far.refuseNext();
    const debit = { id: "d1", session, amount: "250" };
    const refused = { outcome: "refused", balance: "1000" };
    await expect(running.call("debit", debit)).resolves.toEqual(refused);
    await expect(running.call("debit", debit)).resolves.toEqual(refused);
    await expect(
      running.call("debit", { ...debit, id: "d2" }),
    ).resolves.toEqual({ outcome: "done", balance: "750" });
  });

  it("is not asked again after a snap", async () => {
    const running = start(far.library);
    far.fail("lost", Infinity);
    void running.call("debit", { id: "d1", session, amount: "250" });
    await settle();
    expect(clock.waiting()).toBe(1);
    running.snap();
    expect(clock.waiting()).toBe(0);
  });
});
