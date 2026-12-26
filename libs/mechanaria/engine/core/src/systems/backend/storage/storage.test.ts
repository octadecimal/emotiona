import { describe, expect, it } from "vitest";
import { z } from "zod";
import { systemDescriptorSchema } from "../../../contract/index.ts";
import { samplesIn } from "../../../document/samples.test-support.ts";
import {
  createQueue,
  onePerStorage,
  recordsOf,
  recordedSessionSchema,
  runStorage,
  storage,
  type StoredRecord,
} from "./index.ts";
import { createStandInStorage } from "./stand-in/index.ts";

const note = (text: string): StoredRecord => ({
  module: "notes",
  version: 1,
  text,
});

it("uses its own descriptor as its sample", () => {
  const sample = samplesIn("valid/backend/systems").find(
    ({ name }) => name === "storage",
  );
  expect(systemDescriptorSchema.parse(sample?.json)).toEqual(
    storage.descriptor,
  );
});

describe("storage", () => {
  it("writes one line for each record, never two at once, in the order of the calls", async () => {
    const lines: string[] = [];
    const finish: (() => void)[] = [];
    const { system } = runStorage([], (line) => {
      lines.push(line);
      return new Promise((resolve) => finish.push(resolve));
    });
    const first = system.append(note("one\ntwo"));
    const second = system.append(note("three"));
    await Promise.resolve();
    expect(lines).toEqual([
      '{"module":"notes","version":1,"text":"one\\ntwo"}',
    ]);
    // It is a record only once it is written.
    expect(system.records()).toEqual([]);
    finish[0]?.();
    await first;
    expect(system.records()).toEqual([note("one\ntwo")]);
    expect(lines).toHaveLength(2);
    finish[1]?.();
    await second;
    expect(system.records()).toEqual([note("one\ntwo"), note("three")]);
  });

  it("adds nothing after a record could not be written, and says why", async () => {
    const failing = createStandInStorage();
    const { system, running } = failing;
    const heard: unknown[] = [];
    running.listen((event, data) => heard.push([event, data]));
    await system.append(note("kept"));
    failing.failNext(new Error("The disk is full."));
    const lost = system.append(note("lost"));
    const waiting = system.append(note("behind it"));
    await expect(lost).rejects.toThrow("The disk is full.");
    await expect(waiting).rejects.toThrow("The disk is full.");
    await expect(system.append(note("later"))).rejects.toThrow("next start");
    expect(running.read("records")).toEqual([note("kept")]);
    expect(heard).toEqual([["failed", { reason: "The disk is full." }]]);
  });

  it("keeps what was handed over, whatever happens to it later", async () => {
    const { system } = createStandInStorage();
    const record = { module: "notes", version: 1, list: [1] };
    const added = system.append(record);
    record.list.push(2);
    await added;
    expect(system.records()).toEqual([
      { module: "notes", version: 1, list: [1] },
    ]);
  });

  it.each([
    '{"version":1}',
    '{"module":"notes"}',
    '{"module":"notes","version":0}',
  ])("refuses a record that does not say whose it is: %s", async (text) => {
    const { system } = createStandInStorage();
    await expect(
      system.append(JSON.parse(text) as StoredRecord),
    ).rejects.toThrow();
    expect(system.records()).toEqual([]);
    // Nothing was written, so storage still works.
    await system.append(note("fine"));
  });
});

describe("a module's own records", () => {
  const schema = z.strictObject({
    module: z.literal("notes"),
    version: z.literal(1),
    text: z.string(),
  });
  const read = (...records: StoredRecord[]) =>
    recordsOf(createStandInStorage(records).system, "notes", schema);

  it("come with their line", () => {
    const other = { module: "wallet", version: 7 };
    expect(read(note("a"), other, note("b"))).toEqual([
      { line: 1, record: note("a") },
      { line: 3, record: note("b") },
    ]);
  });

  it("stop the start when their version or shape is not known", () => {
    expect(() => read(note("a"), { ...note("b"), version: 2 })).toThrow(
      "Record 2, from notes, cannot be read.",
    );
    expect(() => read({ ...note("a"), more: true })).toThrow("Record 1");
  });
});

it("refuses a session id where a record names a session", () => {
  const passes = (text: string) =>
    recordedSessionSchema.safeParse(text).success;
  expect(passes(`sha256:${"0a".repeat(32)}`)).toBe(true);
  expect(passes("0a".repeat(32))).toBe(false);
  expect(passes("c2Vzc2lvbi1vbmUtc2Vzc2lvbg")).toBe(false);
});

it("makes one state for each storage, and none from records it cannot read", () => {
  const made: unknown[] = [];
  const stateOf = onePerStorage((system) => {
    if (system.records().length === 0) throw new Error("nothing");
    const state = { records: system.records() };
    made.push(state);
    return state;
  });
  const one = createStandInStorage([note("a")]).system;
  const two = createStandInStorage([note("a")]).system;
  expect(stateOf(one)).toBe(stateOf(one));
  expect(stateOf(two)).not.toBe(stateOf(one));
  expect(made).toHaveLength(2);
  const empty = createStandInStorage().system;
  expect(() => stateOf(empty)).toThrow("nothing");
  expect(() => stateOf(empty)).toThrow("nothing");
});

it("runs tasks in turn, also after one that fails", async () => {
  const inTurn = createQueue();
  const ran: string[] = [];
  const task = (name: string) => async () => {
    ran.push(`${name} starts`);
    await Promise.resolve();
    ran.push(`${name} ends`);
    if (name === "a") throw new Error("a failed");
    return name;
  };
  const a = inTurn(task("a"));
  const b = inTurn(task("b"));
  await expect(a).rejects.toThrow("a failed");
  await expect(b).resolves.toBe("b");
  expect(ran).toEqual(["a starts", "a ends", "b starts", "b ends"]);
});
