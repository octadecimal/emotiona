const MAX_BODY_BYTES = 2048;
const MAX_EMAIL_LENGTH = 254;
const JSON_TYPE = "application/json";
const FORM_TYPE = "application/x-www-form-urlencoded";

// Plausible rather than strictly valid: one @, no spaces, control characters or
// address-list punctuation, and a domain of at least two non-empty labels.
const PLAUSIBLE_EMAIL =
  /^[^\s\x00-\x1f\x7f@<>()[\]\\,;:"]+@(?:[^\s\x00-\x1f\x7f@<>()[\]\\,;:".]+\.)+[^\s\x00-\x1f\x7f@<>()[\]\\,;:".]{2,}$/;

function json(body: { ok: boolean; error?: string }, status = 200, headers = {}): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

const failure = (status: number, error: string, headers = {}) =>
  json({ ok: false, error }, status, headers);

/** Prefers Sec-Fetch-Site to Origin, because it stays right behind a proxy. */
function isCrossOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) return site !== "same-origin" && site !== "none";
  const origin = request.headers.get("origin");
  return origin !== null && origin !== new URL(request.url).origin;
}

/** Reads the body as text, or returns null as soon as it passes the size limit. */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  const stream: ReadableStream<unknown> = request.body;
  for await (const chunk of stream) {
    // A request body arrives as bytes. Anything else is answered like a broken-off body.
    if (!(chunk instanceof Uint8Array)) throw new TypeError("The body is not a byte stream.");
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseFields(body: string, type: string): Record<string, unknown> | null {
  if (type === FORM_TYPE) return Object.fromEntries(new URLSearchParams(body));
  try {
    const value: unknown = JSON.parse(body);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= MAX_EMAIL_LENGTH && PLAUSIBLE_EMAIL.test(email) ? email : null;
}

export async function signup(request: Request, db: D1Database): Promise<Response> {
  if (request.method !== "POST") return failure(405, "method_not_allowed", { allow: "POST" });
  if (isCrossOrigin(request)) return failure(403, "cross_origin");

  const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (type !== JSON_TYPE && type !== FORM_TYPE) return failure(415, "unsupported_media_type");

  let body: string | null;
  try {
    body = await readBody(request);
  } catch {
    // The connection broke off while the body was being read.
    return failure(400, "invalid_request");
  }
  if (body === null) return failure(413, "too_large");
  const fields = parseFields(body, type);
  if (!fields) return failure(400, "invalid_request");

  // `company` is a hidden field that people never see. Whoever fills it gets
  // the normal answer, and nothing is stored.
  if (!fields.company) {
    const email = normalizeEmail(fields.email);
    if (!email) return failure(400, "invalid_email");
    try {
      await db
        .prepare("INSERT INTO signups (email, created_at) VALUES (?, ?) ON CONFLICT (email) DO NOTHING")
        .bind(email, new Date().toISOString())
        .run();
    } catch {
      // The error itself is not logged, because it could quote the address.
      console.error("signup: the database write failed");
      return failure(500, "server_error");
    }
  }

  // A form post means the page's script did not run, so send the browser back
  // to the page, which then shows the confirmation.
  return type === FORM_TYPE
    ? new Response(null, {
        status: 303,
        headers: { location: "/?joined=1#access", "cache-control": "no-store" },
      })
    : json({ ok: true });
}
