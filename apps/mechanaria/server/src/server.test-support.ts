import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Json } from "mechanaria-engine-core/contract";
import type { StoredRecord } from "mechanaria-engine-core/systems/backend/storage";
import {
  recordedRoundSchema,
  type RecordedRound,
} from "mechanaria-engine-core/wire";
import loss from "mechanaria-pocket-lines/math/rounds/loss.json" with { type: "json" };
import win from "mechanaria-pocket-lines/math/rounds/win.json" with { type: "json" };
import {
  readMathPackage,
  type MathPackage,
} from "mechanaria-round-picker-backend";
import game from "mechanaria-pocket-lines/game.json" with { type: "json" };

export { game };
export const archive = new Uint8Array(
  readFileSync(
    fileURLToPath(
      import.meta.resolve("mechanaria-pocket-lines/math/pocket-lines.tar"),
    ),
  ),
);
const math = readMathPackage(archive, game.math.identity);

/** Committed rounds of the package. */
export const rounds = {
  win: recordedRoundSchema.parse(win),
  loss: recordedRoundSchema.parse(loss),
};

/** The game's math, with these rounds picked in turn. After the last, a pick fails. */
export function picking(...next: (keyof typeof rounds)[]): MathPackage {
  return {
    ...math,
    pick(): RecordedRound {
      const name = next.shift();
      if (!name) throw new Error("There is nothing to pick.");
      return rounds[name];
    },
  };
}

type Message = Readonly<Record<string, Json>>;
/** Sends a message as the client does. */
export async function send(url: string, path: string, message: Message) {
  const response = await fetch(`${url}/api/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(message),
  });
  return {
    status: response.status,
    body: (await response.json()) as Message,
  };
}

/** Starts a session and says its id. */
export async function newSession(url: string): Promise<string> {
  const { body } = await send(url, "session", {});
  if (typeof body["sessionId"] !== "string") {
    throw new Error(`There is no session: ${JSON.stringify(body)}`);
  }
  return body["sessionId"];
}

export const recordsIn = (path: string) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as StoredRecord);
