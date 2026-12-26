import type { IncomingMessage } from "node:http";
import { text } from "node:stream/consumers";
import type { Connect } from "vite";
import { z } from "zod";
import { gameFileAddress } from "../src/storage.ts";
import type { GameFile } from "./game-file.ts";

interface Answer {
  readonly status: number;
  readonly body: object;
}

const refused = (status: number, message: string): Answer => ({
  status,
  body: { saved: false, why: "refused", message },
});

/** Strict, so that a request that names a path is refused. */
const saveSchema = z.strictObject({
  document: z.unknown(),
  version: z.string(),
});

/** Gives the studio's own page the game's file, and saves it. */
export function endpoint(
  game: GameFile,
  report: (error: Error) => void,
): Connect.NextHandleFunction {
  return (request, response, next) => {
    if (!request.url?.startsWith(gameFileAddress)) {
      next();
      return;
    }
    answer(request, game)
      .catch((reason: unknown) => {
        const error =
          reason instanceof Error ? reason : new Error(String(reason));
        report(error);
        return refused(500, error.message);
      })
      .then(({ status, body }) => {
        response.writeHead(status, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        response.end(JSON.stringify(body));
      }, next);
  };
}

async function answer(
  request: IncomingMessage,
  game: GameFile,
): Promise<Answer> {
  // Vite lets through every local name and address. A page that reached this server
  // under a name of its own would be the server's own page to the browser.
  const { host = "", origin } = request.headers;
  const port = request.socket.localPort;
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    return refused(403, "Open the studio at the address that it printed.");
  }
  if (request.url !== gameFileAddress) {
    return refused(
      404,
      "The studio has one file, and a request cannot name it.",
    );
  }
  if (request.method === "GET") {
    return { status: 200, body: await game.read() };
  }
  if (request.method !== "PUT") {
    return refused(405, "The game's file can be read and saved.");
  }
  if (origin !== `http://${host}`) {
    return refused(403, "Only the studio's own page can save.");
  }
  const type = request.headers["content-type"]?.split(";")[0]?.trim();
  if (type?.toLowerCase() !== "application/json") {
    return refused(415, "Send the document as JSON.");
  }
  const body = saveSchema.safeParse(jsonOf(await text(request)));
  if (!body.success) {
    return refused(400, "Send the document and its version, and nothing else.");
  }
  const saved = await game.save(body.data.document, body.data.version);
  if (saved.saved) return { status: 200, body: saved };
  return { status: saved.why === "changed-on-disk" ? 409 : 422, body: saved };
}

/** Undefined for text that is no JSON, which the schema then refuses. */
function jsonOf(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}
