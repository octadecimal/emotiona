import type { IncomingMessage } from "node:http";
import type { Connect } from "vite";
import { z } from "zod";
import { gameFileAddress } from "../src/storage.ts";
import { jsonOf, Unavailable, type GameFile } from "./game-file.ts";

interface Answer {
  readonly status: number;
  readonly body: object;
}

const refused = (status: number, message: string): Answer => ({
  status,
  body: { saved: false, why: "refused", message },
});

/** In bytes. The Pocket Lines game has about 5,000, and a far larger one still fits. */
const largestBody = 5_000_000;
/** In milliseconds. A whole document takes far less, also from another machine. */
const longestWait = 10_000;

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
        // The system's own words name files of this machine.
        return refused(
          500,
          error instanceof Unavailable
            ? error.message
            : "The studio's server failed. Its terminal says why.",
        );
      })
      .then(({ status, body }) => {
        response.writeHead(status, {
          "content-type": "application/json",
          "cache-control": "no-store",
          // Ends the connection instead of reading the rest of a refused body.
          ...(request.complete ? {} : { connection: "close" }),
        });
        response.end(JSON.stringify(body));
      }, next);
  };
}

async function answer(
  request: IncomingMessage,
  game: GameFile,
): Promise<Answer> {
  // Node keeps the first of two hosts, and something in between may have used the other.
  if (request.headersDistinct["host"]?.length !== 1) {
    return refused(403, "A request names one host.");
  }
  // Vite lets through every local name and address. A page that reached this server
  // under a name of its own would be the server's own page to the browser.
  const { host = "", origin } = request.headers;
  const port = request.socket.localPort;
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    return refused(403, "Open the studio at the address that it printed.");
  }
  // A browser names no origin when a page reads from its own server.
  const reads = request.method === "GET";
  if (origin !== `http://${host}` && !(reads && origin === undefined)) {
    return refused(403, "Only the studio's own page can use its file.");
  }
  if (request.url !== gameFileAddress) {
    return refused(
      404,
      "The studio has one file, and a request cannot name it.",
    );
  }
  if (reads) {
    return { status: 200, body: await game.read() };
  }
  if (request.method !== "PUT") {
    return refused(405, "The game's file can be read and saved.");
  }
  const type = request.headers["content-type"]?.split(";")[0]?.trim();
  if (type?.toLowerCase() !== "application/json") {
    return refused(415, "Send the document as JSON.");
  }
  const received = await bodyOf(request);
  if (typeof received !== "string") return received;
  const body = saveSchema.safeParse(jsonOf(received));
  if (!body.success) {
    return refused(400, "Send the document and its version, and nothing else.");
  }
  const saved = await game.save(body.data.document, body.data.version);
  if (saved.saved) return { status: 200, body: saved };
  return { status: saved.why === "changed-on-disk" ? 409 : 422, body: saved };
}

/** The text of the body, or a refusal for one that is too large or stops arriving. */
function bodyOf(request: IncomingMessage): Promise<string | Answer> {
  const tooLarge = refused(413, "This document is too large for the studio.");
  // The length is only what the sender says, so the bytes are counted as well.
  if (Number(request.headers["content-length"]) > largestBody) {
    return Promise.resolve(tooLarge);
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const end = (result: string | Answer) => {
      clearTimeout(timer);
      request.off("data", take).pause();
      resolve(result);
    };
    const take = (chunk: Buffer) => {
      size += chunk.length;
      if (size > largestBody) end(tooLarge);
      else chunks.push(chunk);
    };
    const timer = setTimeout(
      () => end(refused(408, "The document did not arrive in time.")),
      longestWait,
    );
    request.on("data", take);
    request.on("end", () => end(Buffer.concat(chunks).toString()));
    request.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}
