// Stands in for OpenRouter and for the owner's subscription worker, in tests
// and local previews: the sign-in page, the exchange of its code, a list as
// long as the real one, and recorded replies. It calls no model. Run it alone
// with `node e2e/openrouter-stand-in.ts <port>`.
//
// A message such as "try: no credit" gets that refusal. See `refusals`.

import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";

/** The key it hands out, which nothing but the service may ever hold. */
export const KEY = "sk-or-v1-browser-test";

interface Recording {
  readonly fallback: unknown;
  readonly messages: readonly {
    readonly message: string;
    readonly reply: unknown;
  }[];
}
const api = new URL("../../api/", import.meta.url);
const recorded = JSON.parse(
  readFileSync(new URL("src/chat/recorded.json", api), "utf8"),
) as Recording;
const listed = JSON.parse(
  readFileSync(new URL("tests/fixtures/openrouter-models.json", api), "utf8"),
) as { readonly data: readonly unknown[] };

const vendors = ["Alder", "Birch", "Cedar", "Dogwood", "Elder", "Fir"];
const families = ["Swift", "Scholar", "Craft", "Prism", "Harbor"];
const sizes = ["Nano", "Mini", "Base", "Large", "Ultra", "Max", "Pro", "Edge"];

/** The default model, as far as the service reads it. The prices are made up. */
const standard = {
  id: "openai/gpt-6.1-terra",
  name: "OpenAI: GPT-6.1 Terra",
  created: 1_700_000_300,
  context_length: 400_000,
  architecture: {
    input_modalities: ["text"],
    output_modalities: ["text"],
    tokenizer: "GPT",
  },
  pricing: { prompt: "0.0000002", completion: "0.0000008" },
  top_provider: { max_completion_tokens: 65_536 },
  supported_parameters: ["max_tokens", "structured_outputs"],
};

/** Models that don't exist, enough to need a search. Every sixth is free. */
function manyModels(): unknown[] {
  return vendors.flatMap((vendor, v) =>
    families.flatMap((family, f) =>
      sizes.map((size, s) => {
        const free = s === v;
        const name = `${family} ${f + 1}.${v} ${size}`;
        const price = free ? 0 : (s + 1) ** 2 * (f + 1) * 0.05e-6;
        return {
          id: `${vendor}/${name.replaceAll(" ", "-")}${free ? ":free" : ""}`.toLowerCase(),
          name: `${vendor}: ${name}${free ? " (free)" : ""}`,
          created: 1_700_000_000 + v * 40 + f * 8 + s,
          context_length: 1_000_000,
          architecture: {
            input_modalities: ["text"],
            output_modalities: ["text"],
            tokenizer: "Other",
          },
          pricing: {
            prompt: price.toFixed(10),
            completion: (price * 4).toFixed(10),
          },
          top_provider: { max_completion_tokens: 65_536 },
          supported_parameters: ["max_tokens", "structured_outputs"],
        };
      }),
    ),
  );
}

type Refusal = readonly [
  status: number,
  message: string,
  headers?: Record<string, string>,
];

const midnight = () => String(new Date().setUTCHours(24, 0, 0, 0));
const refusals: Readonly<Record<string, () => Refusal>> = {
  "try: expired key": () => [401, "User not found."],
  "try: negative balance": () => [402, "Insufficient credits"],
  "try: busy": () => [529, "Provider overloaded"],
  "try: outage": () => [500, "Internal server error"],
  "try: no private provider": () => [404, "No endpoints: data policy"],
  "try: another format": () => [400, "response_format isn't supported"],
};
/** This passes once a free model is asked. */
const paidRefusals: Readonly<Record<string, () => Refusal>> = {
  "try: no credit": () => [402, "Insufficient credits"],
};
/** These pass once a paid model is asked. */
const freeRefusals: Readonly<Record<string, () => Refusal>> = {
  "try: daily limit": () => [
    429,
    "Rate limit exceeded: free-models-per-day",
    { "X-RateLimit-Reset": midnight() },
  ],
  "try: daily limit without a time": () => [
    429,
    "Rate limit exceeded: free-models-per-day",
  ],
};

async function readText(request: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of request) body += String(chunk);
  return body;
}

function send(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    ...headers,
  });
  response.end(JSON.stringify(body));
}

export function replyTo(message: string): string {
  const found = recorded.messages.find((entry) => entry.message === message);
  const reply = found ? found.reply : recorded.fallback;
  return typeof reply === "string" ? reply : JSON.stringify(reply);
}

const messageOf = (body: string) =>
  (JSON.parse(body) as { readonly message: string }).message.trim();

export interface StandIn {
  readonly origin: string;
  /** Messages it is still holding, for "try: slow". */
  readonly held: () => number;
  /** The model and the source's privacy setting of each message. */
  readonly asked: readonly { model: string; private: boolean }[];
  readonly close: () => void;
}

export async function startStandIn(port = 0): Promise<StandIn> {
  /** The code that each PKCE challenge was given. */
  const codes = new Map<string, string>();
  const asked: { model: string; private: boolean }[] = [];
  const models = { data: [...listed.data, ...manyModels(), standard] };
  let held = 0;

  function signIn(url: URL, response: ServerResponse) {
    const query = (name: string) => url.searchParams.get(name) ?? "";
    const code = `code-${randomBytes(8).toString("hex")}`;
    codes.set(query("code_challenge"), code);
    const back = query("callback_url");
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(
      `<!doctype html><meta name="viewport" content="width=device-width">
       <title>Stand-in for OpenRouter</title>
       <body style="font: 18px/1.6 system-ui; margin: 40px">
       <h1>Stand-in for OpenRouter</h1>
       <p>${query("limit")} USD, ${query("expiration")}</p>
       <a href="${back}?code=${code}&amp;state=${query("state")}">Approve</a> ·
       <a href="${back}">Deny</a>`,
    );
  }

  function exchange(body: string, response: ServerResponse) {
    const { code, code_verifier = "" } = JSON.parse(body) as {
      code?: string;
      code_verifier?: string;
    };
    const challenge = createHash("sha256")
      .update(code_verifier)
      .digest("base64url");
    const known = code !== undefined && codes.get(challenge) === code;
    codes.delete(challenge);
    send(response, known ? 200 : 403, known ? { key: KEY } : {});
  }

  function complete(body: string, response: ServerResponse) {
    const { model, messages, provider } = JSON.parse(body) as {
      readonly model: string;
      readonly messages: readonly { readonly content: string }[];
      readonly provider: { readonly data_collection?: string };
    };
    const message = messageOf(messages.at(-1)?.content ?? "");
    const free = model.endsWith(":free");
    const deny = provider.data_collection === "deny";
    asked.push({ model, private: deny });
    if (message === "try: slow") {
      held += 1;
      response.on("close", () => (held -= 1));
      return;
    }
    const refusal =
      // No free model here has a private provider.
      (free && deny ? refusals["try: no private provider"] : undefined) ??
      refusals[message] ??
      (free ? freeRefusals : paidRefusals)[message];
    if (refusal) {
      const [status, words, headers] = refusal();
      send(
        response,
        status,
        { error: { code: status, message: words, metadata: {} } },
        headers,
      );
      return;
    }
    send(response, 200, {
      choices: [{ message: { role: "assistant", content: replyTo(message) } }],
      usage: { cost: free ? 0 : model === standard.id ? 0.0011 : 0.0031 },
    });
  }

  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    void readText(request).then((body) => {
      switch (url.pathname) {
        case "/auth":
          return signIn(url, response);
        case "/api/v1/auth/keys":
          return exchange(body, response);
        case "/api/v1/models":
          return send(response, 200, models);
        case "/api/v1/chat/completions":
          return complete(body, response);
        // The owner's worker.
        case "/v1/state":
          return send(response, 200, {
            version: 1,
            status: "state",
            state: "ready",
          });
        case "/v1/message": {
          const message = messageOf(body);
          return send(
            response,
            200,
            message === "try: used up"
              ? { version: 1, status: "error", error: "out-of-quota" }
              : {
                  version: 1,
                  status: "reply",
                  reply: replyTo(message),
                  model: null,
                },
          );
        }
        default:
          return send(response, 404, {});
      }
    });
  });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    held: () => held,
    asked,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { origin } = await startStandIn(Number(process.argv[2] ?? 0));
  console.log(`Stand-in for OpenRouter on ${origin}`);
}
