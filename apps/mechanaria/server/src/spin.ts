// Spins once on the local server, as a player would. From the repository root:
//
//   node apps/mechanaria/server/src/spin.ts --bet 500
//
// It keeps the session and the last request in a file. A request without an answer is
// sent again before anything else, and the server answers it with the same round.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";
import {
  checkRoundAnswer,
  checkSession,
  checkWireError,
  spinRequestSchema,
  toMinorUnits,
  type RoundAnswer,
} from "mechanaria-engine-core/wire";
import type { Checked } from "mechanaria-engine-core/contract";
import { z } from "zod";

const keptSchema = z.strictObject({
  sessionId: z.string(),
  /** A spin whose answer never came, and the balance before it. */
  open: spinRequestSchema.extend({ before: z.string() }).optional(),
});
type Kept = z.infer<typeof keptSchema>;

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://127.0.0.1:8180" },
    bet: { type: "string", default: "100" },
    keep: { type: "string", default: ".preview/mechanaria-player.json" },
  },
});

/** The server's answer could not be had. Sending the same again is safe. */
class NoAnswer extends Error {}

async function send<Answer>(
  path: string,
  message: object,
  check: (json: unknown) => Checked<Answer>,
): Promise<Answer | { error: string; message: string }> {
  let json: unknown;
  try {
    const response = await fetch(new URL(path, values.url), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(message),
    });
    json = await response.json();
  } catch (cause) {
    throw new NoAnswer(`The server at ${values.url} gave no answer.`, {
      cause,
    });
  }
  const refused = checkWireError(json);
  if (refused.ok) {
    if (refused.value.error === "unavailable") {
      throw new NoAnswer("The server cannot answer now.");
    }
    return refused.value;
  }
  const checked = check(json);
  if (checked.ok) return checked.value;
  throw new Error("The server's answer does not fit the wire contract.");
}

function readKept(): Kept | undefined {
  let text: string;
  try {
    text = readFileSync(values.keep, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
  return keptSchema.parse(JSON.parse(text));
}
function keep(kept: Kept) {
  mkdirSync(dirname(values.keep), { recursive: true });
  writeFileSync(values.keep, `${JSON.stringify(kept, null, 2)}\n`);
}

async function startSession(sessionId?: string) {
  const answer = await send(
    "/api/session",
    sessionId === undefined ? {} : { sessionId },
    checkSession,
  );
  if (!("error" in answer)) return answer;
  if (answer.error !== "unknown-session") throw new Error(answer.message);
  console.log("The server does not know the kept session.");
  return undefined;
}

/** Sends a spin until its round is closed. */
async function spin(message: z.infer<typeof spinRequestSchema>) {
  for (;;) {
    const answer = await send("/api/spin", message, checkRoundAnswer);
    if ("error" in answer)
      throw new Error(`${answer.error}: ${answer.message}`);
    if (answer.outcome !== "pending") return answer;
    await wait(500);
  }
}

function show(
  answer: Exclude<RoundAnswer, { outcome: "pending" }>,
  before: string,
) {
  const { outcome, bet, balance } = answer;
  if (outcome !== "settled") {
    console.log(`The round is ${outcome}. The balance is ${balance}.`);
    return;
  }
  const { total, wager } = answer.round;
  const win = toMinorUnits(total, bet, wager) ?? "?";
  const sum = BigInt(before) - BigInt(bet) + BigInt(win);
  console.log(
    `The round is settled. ${before} - ${bet} bet + ${win} won = ${balance}, which is ${
      String(sum) === balance ? "right" : `wrong: it should be ${sum}`
    }.`,
  );
}

try {
  const kept = readKept();
  const resumed = kept && (await startSession(kept.sessionId));
  const session = resumed ?? (await startSession());
  if (!session) throw new Error("The server starts no session.");
  const { sessionId, balance } = session;
  console.log(
    `Session ${resumed ? "resumed" : "started"}. The balance is ${balance}.`,
  );
  if (resumed && kept?.open) {
    const { before, ...message } = kept.open;
    console.log("Asking about the spin that had no answer.");
    show(await spin(message), before);
  } else {
    const message = { requestId: crypto.randomUUID(), bet: values.bet };
    keep({ sessionId, open: { sessionId, ...message, before: balance } });
    show(await spin({ sessionId, ...message }), balance);
  }
  keep({ sessionId });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  if (error instanceof NoAnswer) {
    console.error("Run this again once the server is back. No spin is lost.");
  }
  process.exitCode = 1;
}
