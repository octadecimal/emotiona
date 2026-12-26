import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  moduleDescriptorSchema,
  type Data,
  type Json,
  type ModuleContext,
  type Running,
  type RunningSystem,
} from "mechanaria-engine-core/contract";
import { createStandInRandom } from "mechanaria-engine-core/systems/backend/random/stand-in";
import type { StoredRecord } from "mechanaria-engine-core/systems/backend/storage";
import { createStandInStorage } from "mechanaria-engine-core/systems/backend/storage/stand-in";
import { checkRoundAnswer } from "mechanaria-engine-core/wire";
import { roundStore } from "./index.ts";

const samples = join(
  import.meta.dirname,
  "../../../../engine/core/schemas/samples/valid",
);
const sample = (path: string) =>
  JSON.parse(readFileSync(join(samples, path), "utf8")) as Json;
const win = sample("wire/recorded-round/win.json");
const loss = sample("wire/recorded-round/loss.json");

const ann = `sha256:${"a".repeat(64)}`;
const bob = `sha256:${"b".repeat(64)}`;
const asked = { session: ann, request: "request-1", bet: "250" };
const own = { module: "round-store", version: 1 };

let storage = createStandInStorage();
let store: Running;

const start = (records: readonly StoredRecord[] = []) => {
  storage = createStandInStorage(records);
  store = create(records.length + 1);
};
/** One more round store over the storage of now. */
const create = (seed: number) => {
  // A new seed each time, as a real source never repeats.
  const systems: readonly RunningSystem<unknown>[] = [
    storage,
    createStandInRandom(seed),
  ];
  const context: ModuleContext = {
    settings: {},
    references: {},
    model: { read: () => null, subscribe: () => () => {} },
    word: (key) => key,
    system: <System>(contract: object) =>
      systems.find((one) => one.contract === contract)?.system as System,
  };
  return roundStore.create(context);
};
const restart = () => start(storage.system.records());

beforeEach(() => start());

const open = async (more: Data = {}) =>
  store.call("open", { ...asked, ...more });
const opened = async (more: Data = {}) => (await open(more))["round"] as string;
const record = (round: string, step: string, recorded?: Json) =>
  store.call("record", {
    round,
    step,
    ...(recorded !== undefined && { recorded }),
  });
const close = (round: string, as: string, balance = "1000") =>
  store.call("close", { round, as, balance });
const unfinished = async () =>
  (await store.call("findUnfinished"))["rounds"] as readonly Data[];

/** Every way to go one step further. */
const moves: Record<string, (round: string) => Promise<Data>> = {
  debited: (round) => record(round, "debited"),
  picked: (round) => record(round, "picked", win),
  "pick-failed": (round) => record(round, "pick-failed"),
  credited: (round) => record(round, "credited"),
  refused: (round) => close(round, "refused"),
  voided: (round) => close(round, "voided"),
  settled: (round) => close(round, "settled"),
};
const go = async (round: string, steps: readonly string[]) => {
  for (const step of steps) await moves[step]?.(round);
};

it("replaces its draft among the samples of the core", () => {
  expect(
    moduleDescriptorSchema.parse(sample("backend/modules/round-store.json")),
  ).toEqual(roundStore.descriptor);
});

describe("a round", () => {
  it.each([
    ["a win", win, "750", "1500"],
    ["a win of zero", loss, "0", "750"],
  ])("is settled with %s", async (_, recorded, amount, balance) => {
    const first = await open();
    const round = first["round"] as string;
    expect(first).toEqual({
      outcome: "new",
      round,
      debit: `${round}-debit`,
      answer: { outcome: "pending", requestId: "request-1", bet: "250" },
    });
    expect(await record(round, "debited")).toEqual({});
    expect(await record(round, "picked", recorded)).toEqual({
      credit: `${round}-credit`,
      win: amount,
    });
    await record(round, "credited");
    const { answer } = await close(round, "settled", balance);
    expect(answer).toEqual({
      outcome: "settled",
      requestId: "request-1",
      bet: "250",
      balance,
      round: recorded,
    });
    expect(checkRoundAnswer(answer).ok).toBe(true);
    expect(storage.system.records()).toEqual([
      { ...own, round, step: "opened", ...asked },
      { ...own, round, step: "debited" },
      { ...own, round, step: "picked", recorded },
      { ...own, round, step: "credited" },
      { ...own, round, step: "closed", as: "settled", balance },
    ]);
  });

  it("is refused with no pick", async () => {
    const round = await opened();
    const { answer } = await close(round, "refused", "100");
    expect(answer).toEqual({
      outcome: "refused",
      requestId: "request-1",
      bet: "250",
      balance: "100",
    });
    expect(checkRoundAnswer(answer).ok).toBe(true);
    expect(storage.system.records()).toHaveLength(2);
  });

  it("is voided with no credit", async () => {
    const round = await opened();
    await record(round, "debited");
    expect(await record(round, "pick-failed")).toEqual({
      rollback: `${round}-rollback`,
    });
    const { answer } = await close(round, "voided");
    expect(answer).toMatchObject({ outcome: "voided", balance: "1000" });
    expect(checkRoundAnswer(answer).ok).toBe(true);
    expect(storage.system.records()).toHaveLength(4);
  });
});

describe("the order of the steps", () => {
  const allowed: readonly (readonly [readonly string[], readonly string[]])[] =
    [
      [[], ["debited", "refused"]],
      [["debited"], ["picked", "pick-failed"]],
      [["debited", "picked"], ["credited"]],
      [["debited", "pick-failed"], ["voided"]],
      [["debited", "picked", "credited"], ["settled"]],
      [["debited", "picked", "credited", "settled"], []],
      [["debited", "pick-failed", "voided"], []],
      [["refused"], []],
    ];

  it.each(allowed)("after %j goes on only with %j", async (taken, next) => {
    for (const [name, move] of Object.entries(moves)) {
      start();
      const round = await opened();
      await go(round, taken);
      restart();
      const before = storage.system.records().length;
      if (next.includes(name)) {
        await move(round);
        expect(storage.system.records()).toHaveLength(before + 1);
      } else {
        await expect(move(round)).rejects.toThrow("cannot be");
        expect(storage.system.records()).toHaveLength(before);
      }
    }
  });

  it("knows no other step, no other end and no other round", async () => {
    const round = await opened();
    await expect(record(round, "opened")).rejects.toThrow();
    await expect(record(round, "closed")).rejects.toThrow();
    await expect(record(round, "rolled-back")).rejects.toThrow();
    await expect(close(round, "lost")).rejects.toThrow();
    await expect(record("another", "debited")).rejects.toThrow("no round");
    await expect(close("another", "refused")).rejects.toThrow("no round");
    expect(storage.system.records()).toHaveLength(1);
  });

  it("takes one of two equal steps at once", async () => {
    const round = await opened();
    const both = await Promise.allSettled([
      record(round, "debited"),
      record(round, "debited"),
    ]);
    expect(both.map(({ status }) => status)).toEqual(["fulfilled", "rejected"]);
    expect(storage.system.records()).toHaveLength(2);
  });
});

describe("a picked round", () => {
  it.each([
    ["none", undefined, "250"],
    ["one that is not whole", { events: [] }, "250"],
    ["one whose total is wrong", { ...(win as object), total: "1" }, "250"],
  ])("is refused when it is %s", async (_, recorded, bet) => {
    const round = await opened({ bet });
    await record(round, "debited");
    await expect(record(round, "picked", recorded)).rejects.toThrow();
    // It can still be picked again, or given up.
    expect((await unfinished())[0]).toMatchObject({ step: "debited" });
  });

  it("is refused when the bet would leave a fraction", async () => {
    const thirds = { ...(win as object), wager: "900000" } as Json;
    const round = await opened({ bet: "1" });
    await record(round, "debited");
    await expect(record(round, "picked", thirds)).rejects.toThrow("fraction");
  });

  it("comes with no other step", async () => {
    const round = await opened();
    await expect(record(round, "debited", win)).rejects.toThrow();
  });
});

describe("a request", () => {
  it("that is repeated finds its round, open or closed, also after a restart", async () => {
    const round = await opened();
    const again = {
      outcome: "repeated",
      round,
      debit: `${round}-debit`,
      answer: { outcome: "pending", requestId: "request-1", bet: "250" },
    };
    expect(await open()).toEqual(again);
    restart();
    expect(await open()).toEqual(again);
    await go(round, ["debited", "picked", "credited"]);
    const { answer } = await close(round, "settled", "1500");
    expect(await open()).toEqual({ ...again, answer });
    restart();
    expect(await open()).toEqual({ ...again, answer });
  });

  it("opens one round when it is sent twice at once", async () => {
    const both = await Promise.all([open(), open()]);
    expect(both.map(({ outcome }) => outcome)).toEqual(["new", "repeated"]);
    expect(both[0]?.["round"]).toBe(both[1]?.["round"]);
  });

  it("cannot be repeated with another bet", async () => {
    await open();
    expect(await open({ bet: "500" })).toEqual({ outcome: "other-bet" });
    expect(storage.system.records()).toHaveLength(1);
  });

  it("waits until the session's other round is closed", async () => {
    const [first, second] = await Promise.all([
      open(),
      open({ request: "request-2" }),
    ]);
    expect(second).toEqual({ outcome: "busy" });
    restart();
    expect(await open({ request: "request-2" })).toEqual({ outcome: "busy" });
    // Another session is not held up, and may use the same request id.
    const other = await open({ session: bob });
    expect(other["outcome"]).toBe("new");
    expect(other["round"]).not.toBe(first["round"]);
    await close(first["round"] as string, "refused");
    expect(await open({ request: "request-2" })).toMatchObject({
      outcome: "new",
    });
  });

  it.each([
    ["session", "c2Vzc2lvbi1vbmUtc2Vzc2lvbg"],
    ["request", "short"],
    ["bet", "0"],
    ["bet", "2.5"],
  ])("is refused for its %s", async (name, value) => {
    const reason = await open({ [name]: value }).catch(String);
    expect(reason).toMatch(/Invalid string|fingerprint/);
    expect(reason).not.toContain("c2Vzc2lvbi1vbmUtc2Vzc2lvbg");
    expect(storage.system.records()).toEqual([]);
  });
});

describe("what a start needs", () => {
  it("is every round that is not closed, with its step and what it recorded", async () => {
    const steps = [
      [],
      ["debited"],
      ["debited", "picked"],
      ["debited", "pick-failed"],
      ["debited", "picked", "credited"],
      ["refused"],
      ["debited", "picked", "credited", "settled"],
    ];
    const rounds: string[] = [];
    for (const [index, taken] of steps.entries()) {
      const session = `sha256:${String(index).repeat(64)}`;
      const round = await opened({ session });
      await go(round, taken);
      rounds.push(round);
    }
    restart();
    const base = (index: number) => ({
      round: rounds[index],
      session: `sha256:${String(index).repeat(64)}`,
      request: "request-1",
      bet: "250",
      debit: `${rounds[index]}-debit`,
    });
    const picked = (index: number) => ({
      recorded: win,
      credit: `${rounds[index]}-credit`,
      win: "750",
    });
    expect(await unfinished()).toEqual([
      { ...base(0), step: "opened" },
      { ...base(1), step: "debited" },
      { ...base(2), step: "picked", ...picked(2) },
      {
        ...base(3),
        step: "pick-failed",
        rollback: `${rounds[3]}-rollback`,
      },
      { ...base(4), step: "credited", ...picked(4) },
    ]);
  });

  it("is the last round of a session", async () => {
    expect(await store.call("findLast", { session: ann })).toEqual({});
    const first = await opened();
    const { answer } = await close(first, "refused", "100");
    await opened({ session: bob });
    expect(await store.call("findLast", { session: ann })).toEqual({ answer });
    await opened({ request: "request-2" });
    restart();
    expect(await store.call("findLast", { session: ann })).toEqual({
      answer: { outcome: "pending", requestId: "request-2", bet: "250" },
    });
  });
});

describe("two round stores over one storage", () => {
  it("open one round for one request, and go on with it together", async () => {
    const [one, two] = [create(8), create(9)];
    const [first, again] = await Promise.all([
      one.call("open", asked),
      two.call("open", asked),
    ]);
    expect([first["outcome"], again["outcome"]]).toEqual(["new", "repeated"]);
    expect(again["round"]).toBe(first["round"]);
    expect(await two.call("open", { ...asked, request: "request-2" })).toEqual({
      outcome: "busy",
    });
    const step = { round: first["round"] ?? "", step: "debited" };
    const both = await Promise.allSettled([
      one.call("record", step),
      two.call("record", step),
    ]);
    expect(both.map(({ status }) => status)).toEqual(["fulfilled", "rejected"]);
    restart();
    expect(await unfinished()).toMatchObject([{ step: "debited" }]);
  });
});

describe("the records", () => {
  it("change nothing when one could not be written", async () => {
    const round = await opened();
    storage.failNext(new Error("The disk is full."));
    await expect(record(round, "debited")).rejects.toThrow("disk is full");
    expect((await unfinished())[0]).toMatchObject({ step: "opened" });
    await expect(record(round, "debited")).rejects.toThrow("next start");
  });

  const first = { ...own, round: "r1", step: "opened", ...asked };
  it.each<[string, StoredRecord]>([
    ["an unknown version", { ...first, version: 2 }],
    ["an unknown step", { ...own, round: "r1", step: "doubled" }],
    ["a step out of order", { ...own, round: "r1", step: "credited" }],
    ["a step of no round", { ...own, round: "r2", step: "debited" }],
    ["a round twice", { ...first, session: bob }],
    ["a request twice", { ...first, round: "r2" }],
    ["two open rounds", { ...first, round: "r2", request: "request-2" }],
  ])("stop the start when they hold %s", (_, wrong) => {
    start([first]);
    expect(() => start([first, wrong])).toThrow("Record 2");
  });
});
