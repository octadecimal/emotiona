import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.ts";

const ORIGIN = "https://slotbench.com";
const ENDPOINT = `${ORIGIN}/api/signup`;
const FORM = "application/x-www-form-urlencoded";

/** A request typed as the Worker receives it. */
const incoming = (url: string, init?: RequestInit<IncomingRequestCfProperties>) =>
  new Request<unknown, IncomingRequestCfProperties>(url, init);

const send = (request: ReturnType<typeof incoming>, bindings: Env = env): Promise<Response> =>
  worker.fetch(request, bindings);

function post(
  body: BodyInit,
  headers: Record<string, string> = { "content-type": "application/json" },
) {
  return incoming(ENDPOINT, { method: "POST", body, headers });
}

const postJson = (value: unknown) => post(JSON.stringify(value));

async function rows() {
  const { results } = await env.DB.prepare("SELECT * FROM signups ORDER BY email").all();
  return results;
}

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM signups").run();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a valid signup", () => {
  it("stores the address and the time, and nothing else", async () => {
    const before = Date.now();
    const response = await send(
      post(JSON.stringify({ email: "ada@studio.com", note: "ignored" }), {
        "content-type": "application/json; charset=utf-8",
        "cf-connecting-ip": "203.0.113.9",
        "user-agent": "test-agent",
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"ok":true}');
    const stored = await rows();
    const someText: unknown = expect.any(String);
    expect(stored).toEqual([{ email: "ada@studio.com", created_at: someText }]);
    const createdAt = String(stored[0]?.created_at);
    expect(createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(Date.parse(createdAt)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(createdAt)).toBeLessThanOrEqual(Date.now());
  });

  it("trims and lower-cases the address", async () => {
    await send(postJson({ email: "  Ada.Lovelace+Slots@Studio.COM\n" }));
    expect(await rows()).toMatchObject([{ email: "ada.lovelace+slots@studio.com" }]);
  });

  it("answers a repeat signup exactly like a first one and keeps the first row", async () => {
    const first = await send(postJson({ email: "ada@studio.com" }));
    const stored = await rows();
    const second = await send(postJson({ email: "ADA@studio.com" }));

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect([...second.headers]).toEqual([...first.headers]);
    expect(await second.text()).toBe(await first.text());
    expect(await rows()).toEqual(stored);
  });

  it("accepts an address of exactly 254 characters", async () => {
    const email = `a@${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.${"e".repeat(60)}.${"f".repeat(4)}.com`;
    expect(email).toHaveLength(254);
    expect((await send(postJson({ email }))).status).toBe(200);
    expect(await rows()).toMatchObject([{ email }]);
  });
});

describe("an invalid address", () => {
  it.each([
    ["empty", ""],
    ["blank", "   "],
    ["no at sign", "ada.studio.com"],
    ["no local part", "@studio.com"],
    ["no domain", "ada@"],
    ["no dot in the domain", "ada@studio"],
    ["empty domain label", "ada@studio..com"],
    ["trailing dot", "ada@studio.com."],
    ["two at signs", "ada@home@studio.com"],
    ["inner space", "ada lovelace@studio.com"],
    ["inner line break", "ada@studio.com\nbcc@studio.com"],
    ["markup", "<ada@studio.com>"],
    ["a null character in the local part", "a\u0000da@studio.com"],
    ["an escape character in the local part", "a\u001bda@studio.com"],
    ["a delete character in the local part", "ada\u007f@studio.com"],
    ["a null character in the domain", "ada@stu\u0000dio.com"],
    ["a unit separator in the domain", "ada@studio\u001f.com"],
    ["a delete character in the last label", "ada@studio.co\u007fm"],
    ["255 characters", `${"a".repeat(244)}@studio.com`],
    ["a number", 42],
    ["null", null],
    ["a list", ["ada@studio.com"]],
    ["missing", undefined],
  ])("is rejected: %s", async (_name, email) => {
    const response = await send(postJson({ email }));
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('{"ok":false,"error":"invalid_email"}');
    expect(await rows()).toEqual([]);
  });

  it.each(["", "{", "null", "[]", '"ada@studio.com"'])(
    "rejects a body that is not a JSON object: %j",
    async (body) => {
      const response = await send(post(body));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ ok: false, error: "invalid_request" });
    },
  );
});

it("answers a body that breaks off while it is read with invalid_request", async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"email":'));
    },
    pull(controller) {
      controller.error(new Error("connection lost"));
    },
  });
  const response = await send(post(body));
  expect(response.status).toBe(400);
  expect(await response.text()).toBe('{"ok":false,"error":"invalid_request"}');
  expect(await rows()).toEqual([]);
});

describe("the honeypot", () => {
  it("answers success and stores nothing when it is filled", async () => {
    const response = await send(postJson({ email: "bot@studio.com", company: "Bots Inc" }));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"ok":true}');
    expect(await rows()).toEqual([]);
  });

  it("is ignored when it is empty", async () => {
    await send(postJson({ email: "ada@studio.com", company: "" }));
    expect(await rows()).toHaveLength(1);
  });
});

describe("what the endpoint refuses", () => {
  it.each(["GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"])("%s", async (method) => {
    const response = await send(incoming(ENDPOINT, { method }));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });

  it.each(["text/plain", "multipart/form-data; boundary=x", "application/jsonp"])(
    "content type %s",
    async (type) => {
      const response = await send(post('{"email":"ada@studio.com"}', { "content-type": type }));
      expect(response.status).toBe(415);
      expect(await response.json()).toEqual({ ok: false, error: "unsupported_media_type" });
      expect(await rows()).toEqual([]);
    },
  );

  it("a body with no content type", async () => {
    const request = post(new TextEncoder().encode('{"email":"ada@studio.com"}'), {});
    expect(request.headers.has("content-type")).toBe(false);
    const response = await send(request);
    expect(response.status).toBe(415);
    expect(await rows()).toEqual([]);
  });

  it("bodies over 2 KB, and accepts one of exactly 2 KB", async () => {
    const sized = (bytes: number) => {
      const body = JSON.stringify({ email: "ada@studio.com", pad: "" });
      return body.replace('""', `"${"x".repeat(bytes - body.length)}"`);
    };
    const tooLarge = await send(post(sized(2049)));
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toEqual({ ok: false, error: "too_large" });
    expect(await rows()).toEqual([]);
    expect((await send(post(sized(2048)))).status).toBe(200);
  });

  it("a streamed body over 2 KB that declares no length", async () => {
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(1024).fill(32));
        if (pulls === 100) controller.close();
      },
    });
    const response = await send(post(body));
    expect(response.status).toBe(413);
    expect(pulls).toBeLessThan(10);
  });

  it.each<Record<string, string>>([
    { origin: "https://elsewhere.example" },
    { origin: "null" },
    { "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "same-site" },
  ])("requests from another origin: %j", async (headers) => {
    const response = await send(
      post("email=ada%40studio.com", { "content-type": FORM, ...headers }),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ ok: false, error: "cross_origin" });
    expect(await rows()).toEqual([]);
  });

  it("unknown API paths", async () => {
    const response = await send(incoming(`${ORIGIN}/api/other`));
    expect(response.status).toBe(404);
  });
});

it("accepts same-origin requests and sends no CORS headers", async () => {
  const response = await send(
    post('{"email":"ada@studio.com"}', {
      "content-type": "application/json",
      origin: ORIGIN,
      "sec-fetch-site": "same-origin",
    }),
  );
  expect(response.status).toBe(200);
  expect([...response.headers.keys()].filter((name) => name.startsWith("access-control"))).toEqual(
    [],
  );
});

it.each<[string, Record<string, string>]>([
  // A proxy can change the host the Worker sees; the browser's own verdict wins.
  ["same-origin, seen through a proxy", { "sec-fetch-site": "same-origin", origin: "https://proxy.example" }],
  ["started by the person, not a page", { "sec-fetch-site": "none" }],
  ["a matching origin and no fetch metadata", { origin: ORIGIN }],
])("accepts a request that is %s", async (_name, headers) => {
  const response = await send(
    post('{"email":"ada@studio.com"}', { "content-type": "application/json", ...headers }),
  );
  expect(response.status).toBe(200);
  expect(await rows()).toHaveLength(1);
});

describe("a form post without JavaScript", () => {
  const postForm = (fields: Record<string, string>) =>
    post(new URLSearchParams(fields).toString(), { "content-type": FORM });

  it("stores the address and redirects to the page", async () => {
    const response = await send(postForm({ email: " Ada@Studio.com ", company: "" }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/?joined=1#access");
    expect(await rows()).toMatchObject([{ email: "ada@studio.com" }]);
  });

  it("answers a repeat signup the same way and keeps one row", async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await send(postForm({ email: "ada@studio.com", company: "" }));
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe("/?joined=1#access");
    }
    expect(await rows()).toHaveLength(1);
  });

  it("redirects a filled honeypot too, and stores nothing", async () => {
    const response = await send(postForm({ email: "bot@studio.com", company: "Bots Inc" }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/?joined=1#access");
    expect(await rows()).toEqual([]);
  });

  it("rejects an invalid address", async () => {
    expect((await send(postForm({ email: "nope" }))).status).toBe(400);
  });
});

const DATABASE_ERROR = new Error("D1_ERROR: secret detail about ada@studio.com");

it.each<[string, () => void]>([
  [
    "running the query",
    () => {
      const statement = env.DB.prepare("SELECT 1");
      vi.spyOn(statement, "bind").mockReturnValue(statement);
      vi.spyOn(statement, "run").mockRejectedValue(DATABASE_ERROR);
      vi.spyOn(env.DB, "prepare").mockReturnValue(statement);
    },
  ],
  [
    "preparing the query",
    () => {
      vi.spyOn(env.DB, "prepare").mockImplementation(() => {
        throw DATABASE_ERROR;
      });
    },
  ],
])("answers a database failure while %s with a generic error", async (_name, breakDatabase) => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  breakDatabase();
  const response = await send(postJson({ email: "ada@studio.com" }));
  expect(response.status).toBe(500);
  expect(await response.text()).toBe('{"ok":false,"error":"server_error"}');
  expect(logged).toHaveBeenCalledOnce();
  expect(JSON.stringify(logged.mock.calls)).not.toContain("ada@studio.com");
});

describe("the page", () => {
  const status = (content: string) =>
    `<p class="done" role="status" data-success="Thanks. You’re on the list.">${content}</p>`;
  const page = `<form class="signup" data-signup>${status("")}</form>
    <section id="access"><form class="signup" data-signup>${status("")}</form></section>`;
  const withPage = (status = 200) => ({
    ...env,
    ASSETS: {
      fetch: () =>
        Promise.resolve(
          new Response(page, { status, headers: { "content-type": "text/html", etag: '"page"' } }),
        ),
      connect: (): never => {
        throw new Error("The Worker only fetches its assets.");
      },
    },
  });

  it.each([
    ["by default", "/", 200],
    ["for another value of the parameter", "/?joined=0", 200],
    ["when the asset is not found", "/?joined=1", 404],
    ["when the asset response fails", "/?joined=1", 500],
  ])("is served untouched %s", async (_name, path, statusCode) => {
    const response = await send(incoming(ORIGIN + path), withPage(statusCode));
    expect(response.status).toBe(statusCode);
    expect(await response.text()).toBe(page);
    expect(response.headers.get("etag")).toBe('"page"');
  });

  it("shows the success line at #access after a form post, with no script", async () => {
    const response = await send(incoming(`${ORIGIN}/?joined=1`), withPage());
    expect(await response.text()).toBe(
      `<form class="signup" data-signup>${status("")}</form>
    <section id="access"><form class="signup sent" data-signup>${status("Thanks. You’re on the list.")}</form></section>`,
    );
    expect(response.headers.get("etag")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
