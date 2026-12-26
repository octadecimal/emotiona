// Plays one round with play money, kills the process halfway, and starts again from the
// journal. It prints the same each time. From the repository root:
//
//   node apps/mechanaria/server/src/scripted-round/command.ts [folder]
//
// With a folder, the journal stays in it as scripted-round.ndjson. Without one, it is in
// a temporary folder that is deleted at the end.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Data, Json } from "mechanaria-engine-core/contract";
import type { StoredRecord } from "mechanaria-engine-core/systems/backend/storage";
import { play, startBackend, type Backend } from "./play.ts";
import { scripts, session } from "./scripts.ts";
import { playUntilStopped } from "./stopped-process.ts";

/** The win has been paid, and the round does not say so yet. */
const stopAfter = 6;

const say = (...lines: string[]) => console.log(lines.join("\n"));

async function run(path: string) {
  say(
    "A round with play money. Amounts are in cents.",
    "The session starts with 1000, bets 250 and wins 750, so it must end with 1500.",
    "",
    "1. A process plays the round. It is killed right after the win is paid.",
  );
  await playUntilStopped(path, "win", stopAfter);

  say("", "2. Another process opens the journal.");
  const backend = await startBackend(path);
  try {
    await show(backend, 0);
    say(
      "",
      "3. It finishes the round. The win is asked for again, and paid once.",
    );
    await play(backend, scripts.win);
    await show(backend, stopAfter);
  } finally {
    await backend.journal.close();
  }

  say("", "4. It closes the journal and opens it once more.");
  const last = await startBackend(path);
  try {
    await show(last);
  } finally {
    await last.journal.close();
  }
}

/** Prints the records from a line on, and what follows from all of them. */
async function show({ journal, wallet, roundStore }: Backend, from?: number) {
  const records = journal.system.records();
  if (from !== undefined) {
    records.forEach((record, index) => {
      if (index >= from) say(`   ${index + 1}  ${describe(record)}`);
    });
  }
  const { balance } = await wallet.call("checkBalance", { session });
  const { rounds } = await roundStore.call("findUnfinished");
  const [open] = rounds as readonly Data[];
  say(
    `   Records: ${records.length}. Balance: ${text(balance)}. ${
      open
        ? `The round is not closed: ${text(open["step"])}.`
        : "No round is open."
    }`,
  );
}

const text = (value: Json | undefined) =>
  typeof value === "string" ? value : JSON.stringify(value);

/** A record on one line. The ids, which differ each time, and the events are left out. */
function describe(record: StoredRecord): string {
  const { module, move, step, amount, outcome, of, bet, as, balance } = record;
  const details = {
    amount,
    outcome,
    bet,
    as,
    balance,
    ...(of !== undefined && { of: "the debit" }),
  };
  return [
    module.padEnd(12),
    text(move ?? step).padEnd(9),
    ...Object.entries(details).flatMap(([name, value]) =>
      value === undefined ? [] : [`${name} ${text(value)}`],
    ),
  ]
    .join(" ")
    .trimEnd();
}

/** Makes the journal's file. Only one of two that try at once can. */
function create(path: string) {
  try {
    writeFileSync(path, "", { flag: "wx" });
  } catch (cause) {
    if (!(cause instanceof Error && "code" in cause && cause.code === "EEXIST"))
      throw cause;
    throw new Error(
      `${path} is there already. Delete it, or name another folder.`,
      { cause },
    );
  }
}

const given = process.argv[2];
// An empty name is no folder.
const folder = given || mkdtempSync(join(tmpdir(), "mechanaria-"));
const path = join(folder, "scripted-round.ndjson");
try {
  if (given) mkdirSync(given, { recursive: true });
  create(path);
  await run(path);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (!given) rmSync(folder, { recursive: true });
}
