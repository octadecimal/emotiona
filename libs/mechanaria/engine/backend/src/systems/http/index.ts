import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import type { Checked, Json } from "mechanaria-engine-core/contract";
import type { PlayerRequest } from "mechanaria-engine-core/systems/backend/http";
import {
  checkRoundAnswer,
  checkSession,
  checkSessionStart,
  checkSpinRequest,
  checkWireError,
  type WireError,
} from "mechanaria-engine-core/wire";

/** A session start and a spin are a few hundred bytes. */
const bodyLimit = 4096;

export interface PlayerServerParts {
  readonly host: string;
  /** 0 takes any free one. */
  readonly port: number;
  /** Answers with a message of the wire contract. A rejection means `unavailable`. */
  readonly answer: (asked: PlayerRequest) => Promise<Json>;
  /** Hears why a request was answered with `unavailable`. */
  readonly report: (failure: unknown) => void;
}

export interface PlayerServer {
  readonly url: string;
  /** Takes no new requests, and resolves once those that are running have an answer. */
  close(): Promise<void>;
}

/** Why a request has another answer than the one it asked for. */
class Refusal extends Error {
  readonly status: number;
  readonly code: WireError["error"];
  readonly headers: Readonly<Record<string, string>>;

  constructor(
    status: number,
    code: WireError["error"],
    message: string,
    headers: Readonly<Record<string, string>> = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}
const badRequest = (status: number, message: string, headers = {}) =>
  new Refusal(status, "bad-request", message, headers);

const statusOf: Record<WireError["error"], number> = {
  "bad-request": 400,
  "unknown-session": 404,
  "round-open": 409,
  "bet-not-allowed": 422,
  unavailable: 503,
};

/** Each path, with how its request is read and its answer checked. */
const paths: Readonly<
  Record<
    string,
    {
      readonly read: (json: unknown) => PlayerRequest;
      readonly check: (json: unknown) => Checked<unknown>;
    }
  >
> = {
  "/api/session": {
    read: (json) => ({
      for: "session",
      message: mustFit(checkSessionStart(json)),
    }),
    check: checkSession,
  },
  "/api/spin": {
    read(json) {
      const message = mustFit(checkSpinRequest(json));
      // The request id is stored, and the session's id must never be.
      if (message.requestId.includes(message.sessionId)) {
        throw badRequest(400, "A request id cannot hold the session's id.");
      }
      return { for: "spin", message };
    },
    check: checkRoundAnswer,
  },
};

/** Says where a message is wrong, and never repeats what it holds. */
function mustFit<Value>(checked: Checked<Value>): Value {
  if (checked.ok) return checked.value;
  const places = checked.problems.map(({ at }) => at || "the message");
  throw badRequest(400, `This does not fit: ${places.join(", ")}.`);
}

/**
 * Serves the player's requests. Another site's page cannot use it: a browser asks first
 * whether it may send JSON across sites, and nothing here says yes.
 */
export async function servePlayers({
  host,
  port,
  answer,
  report,
}: PlayerServerParts): Promise<PlayerServer> {
  const handle = async (request: IncomingMessage) => {
    const path = paths[(request.url ?? "").split("?", 1)[0] ?? ""];
    if (!path) throw badRequest(404, "There is nothing at this path.");
    if (request.method !== "POST") {
      throw badRequest(405, "Send this with POST.", { allow: "POST" });
    }
    const [type] = (request.headers["content-type"] ?? "").split(";", 1);
    if (type?.trim().toLowerCase() !== "application/json") {
      throw badRequest(415, "Send this as application/json.");
    }
    const asked = path.read(await readJson(request));

    const body = await answer(asked);
    const refused = checkWireError(body);
    if (refused.ok) return { status: statusOf[refused.value.error], body };
    const checked = path.check(body);
    if (checked.ok) return { status: 200, body };
    const [first] = checked.problems;
    throw new Error(
      `The answer does not fit its schema at ${first?.at}: ${first?.message}`,
    );
  };

  let closing = false;
  const send = (
    response: ServerResponse,
    status: number,
    body: Json,
    headers: Readonly<Record<string, string>> = {},
  ) => {
    response.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      // A connection that is kept for more would hold up the close.
      ...(closing && { connection: "close" }),
      ...headers,
    });
    response.end(JSON.stringify(body));
  };

  const server = createServer(
    { requestTimeout: 10_000, headersTimeout: 10_000 },
    (request, response) => {
      handle(request).then(
        ({ status, body }) => send(response, status, body),
        (failure: unknown) => {
          if (!(failure instanceof Refusal)) report(failure);
          const { status, code, message, headers } =
            failure instanceof Refusal
              ? failure
              : new Refusal(503, "unavailable", "Try again later.");
          send(response, status, { error: code, message }, headers);
        },
      );
    },
  );
  server.listen(port, host);
  await once(server, "listening");
  const { address, family, port: taken } = server.address() as AddressInfo;
  return {
    url: `http://${family === "IPv6" ? `[${address}]` : address}:${taken}`,
    close: () =>
      new Promise((resolve, reject) => {
        closing = true;
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    // Breaking off closes the connection, so the rest would never be read.
    for await (const part of request.iterator({ destroyOnReturn: false })) {
      const bytes = part as Uint8Array;
      size += bytes.length;
      if (size > bodyLimit) {
        throw badRequest(413, `A message has at most ${bodyLimit} bytes.`, {
          connection: "close",
        });
      }
      parts.push(bytes);
    }
  } catch (cause) {
    if (cause instanceof Refusal) throw cause;
    throw badRequest(400, "The message was cut off.");
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown;
  } catch {
    throw badRequest(400, "This is not JSON.");
  }
}
