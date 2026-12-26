import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Data } from "mechanaria-engine-core/contract";
import { play, startBackend, type Backend } from "./play.ts";
import { scripts, session, type ScriptName } from "./scripts.ts";
import { playUntilStopped } from "./stopped-process.ts";

// Starting a process takes seconds on a busy machine, and these tests start several.
const limit = { timeout: 60_000 };

let folder = "";
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "mechanaria-scripted-"));
});
afterAll(() => rmSync(folder, { recursive: true }));

let files = 0;
const newPath = () => join(folder, `${(files += 1)}.ndjson`);

/** What each record leaves behind: the balance, and the step a round has come to. */
const left: Readonly<
  Record<ScriptName, readonly (readonly [string, string | undefined])[]>
> = {
  win: [
    ["1000", undefined],
    ["1000", "opened"],
    ["750", "opened"],
    ["750", "debited"],
    ["750", "picked"],
    ["1500", "picked"],
    ["1500", "credited"],
    ["1500", undefined],
  ],
  "win of zero": [
    ["1000", undefined],
    ["1000", "opened"],
    ["750", "opened"],
    ["750", "debited"],
    ["750", "picked"],
    ["750", "picked"],
    ["750", "credited"],
    ["750", undefined],
  ],
  refused: [
    ["100", undefined],
    ["100", "opened"],
    ["100", "opened"],
    ["100", undefined],
  ],
  voided: [
    ["1000", undefined],
    ["1000", "opened"],
    ["750", "opened"],
    ["750", "debited"],
    ["750", "pick-failed"],
    ["1000", "pick-failed"],
    ["1000", undefined],
  ],
};
const outcomes: Readonly<Record<ScriptName, string>> = {
  win: "settled",
  "win of zero": "settled",
  refused: "refused",
  voided: "voided",
};
const names = Object.keys(scripts) as ScriptName[];
const stops = names.flatMap((name) =>
  left[name].map(([balance, step], index) => ({
    name,
    records: index + 1,
    balance,
    step,
  })),
);

const state = async ({ wallet, roundStore }: Backend) => {
  const { balance } = await wallet.call("checkBalance", { session });
  const { rounds } = await roundStore.call("findUnfinished");
  return {
    balance,
    steps: (rounds as readonly Data[]).map(({ step }) => step),
  };
};
/** The records without the ids that differ each time. */
const story = (path: string) => {
  const text = readFileSync(path, "utf8");
  const [, round = ""] = /"round":"([0-9a-f]{32})"/.exec(text) ?? [];
  return round === "" ? text : text.replaceAll(round, "the round");
};

const whole = new Map<ScriptName, string>();

describe.each(names)("a round that is a %s", (name) => {
  it("is played, and is the same after a restart", async () => {
    const path = newPath();
    const backend = await startBackend(path);
    const answer = await play(backend, scripts[name]);
    const end = { balance: left[name].at(-1)?.[0], steps: [] };
    expect(answer).toMatchObject({
      outcome: outcomes[name],
      balance: end.balance,
    });
    expect(await state(backend)).toEqual(end);
    expect(backend.journal.system.records()).toHaveLength(left[name].length);
    await backend.journal.close();
    whole.set(name, readFileSync(path, "utf8"));

    const again = await startBackend(path);
    expect(await state(again)).toEqual(end);
    // The same request again is answered with the same round, and records nothing.
    expect(await play(again, scripts[name])).toEqual(answer);
    await again.journal.close();
    expect(readFileSync(path, "utf8")).toBe(whole.get(name));
  });
});

describe("a process that is killed", limit, () => {
  it.concurrent.each(stops)(
    "after record $records of a $name goes on where it was",
    async ({ name, records, balance, step }) => {
      const path = newPath();
      await playUntilStopped(path, name, records);
      const backend = await startBackend(path);
      expect(backend.journal.system.records()).toHaveLength(records);
      expect(await state(backend)).toEqual({
        balance,
        steps: step === undefined ? [] : [step],
      });
      const answer = await play(backend, scripts[name]);
      await backend.journal.close();
      expect(answer).toMatchObject({
        outcome: outcomes[name],
        balance: left[name].at(-1)?.[0],
      });

      // It ends with the records of a round that was never stopped.
      const never = newPath();
      writeFileSync(never, whole.get(name) ?? "");
      expect(story(path)).toBe(story(never));
    },
  );
});

it.each(stops)(
  "ignores half of the record after $records of a $name",
  async ({ name, records, balance, step }) => {
    const lines = (whole.get(name) ?? "").split(/(?<=\n)/);
    const next = lines[records];
    if (next === undefined) return;
    const path = newPath();
    writeFileSync(path, lines.slice(0, records).join(""));
    appendFileSync(path, next.slice(0, next.length / 2));
    const backend = await startBackend(path);
    expect(backend.journal.cutShort?.line).toBe(records + 1);
    expect(await state(backend)).toEqual({
      balance,
      steps: step === undefined ? [] : [step],
    });
    await play(backend, scripts[name]);
    expect((await state(backend)).balance).toBe(left[name].at(-1)?.[0]);
    expect(backend.journal.system.records()).toHaveLength(left[name].length);
    await backend.journal.close();
  },
);

it("keeps no session id in the journal", () => {
  for (const text of whole.values()) {
    expect(text).toContain(session);
    expect(text).not.toContain("a scripted session");
  }
});
