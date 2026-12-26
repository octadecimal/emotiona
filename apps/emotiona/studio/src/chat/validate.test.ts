import { describe, expect, it } from "vitest";
import {
  badRequestSamples,
  limits,
  messageSamples,
  replySamples,
  replySchema,
  requestSamples,
  retryReasons,
  workerSchema,
} from "./contract-files";
import type { GameDescription } from "./contract";
import { mismatch } from "./schema";
import { readReply, readRequest, readResponse, readState } from "./validate";

const games = requestSamples as unknown as Record<
  string,
  { readonly game: GameDescription | null }
>;

interface BadRequest {
  readonly name: string;
  readonly problem: string;
  readonly raw?: string;
  readonly request?: object;
  readonly fill?: { exchanges: number; character: string; count: number };
}

function body({ raw, request, fill }: BadRequest) {
  if (raw !== undefined) return raw;
  if (!fill) return JSON.stringify(request);
  const text = fill.character.repeat(fill.count);
  const history = Array.from({ length: fill.exchanges }, () => ({
    message: text,
    reply: "Done.",
  }));
  return JSON.stringify({ ...request, history });
}

describe("chat requests", () => {
  it.each(Object.entries(requestSamples))("accepts %s", (_, sample) => {
    expect(readRequest(JSON.stringify(sample))).toMatchObject({ ok: true });
  });

  it.each(badRequestSamples as readonly BadRequest[])(
    "refuses $name",
    (sample) => {
      const read = readRequest(body(sample));
      expect(read).toMatchObject({ ok: false, problem: sample.problem });
      if (!read.ok) expect(read.detail).not.toBe("");
    },
  );
});

interface ReplySample {
  readonly name: string;
  readonly request: string;
  readonly reply?: unknown;
  readonly raw?: string;
  readonly problem: string | null;
}

const replies = replySamples as readonly ReplySample[];

describe("chat replies", () => {
  it.each(replies)("reads $name", ({ request, reply, raw, problem }) => {
    const read = readReply(
      raw ?? JSON.stringify(reply),
      games[request]?.game ?? null,
    );
    if (problem === null)
      expect(read).toEqual({
        ok: true,
        reply: (reply as { reply: unknown }).reply,
      });
    else {
      expect(read).toMatchObject({ ok: false, problem });
      if (!read.ok) expect(read.detail).not.toBe("");
    }
  });

  it("has a retry wording for every reason a sample fails with", () => {
    const failed = new Set(replies.flatMap(({ problem }) => problem ?? []));
    expect([...failed].sort()).toEqual(Object.keys(retryReasons).sort());
  });
});

/** Every `anyOf` choice that carries a fixed name, such as a kind or a goal. */
function names(schema: unknown, key: string): string[] {
  if (typeof schema !== "object" || schema === null) return [];
  const own = (schema as Record<string, { properties?: unknown }>).properties;
  const fixed = (own as Record<string, { enum?: string[] }> | undefined)?.[key];
  return [
    ...(fixed?.enum ?? []),
    ...Object.values(schema).flatMap((child) => names(child, key)),
  ];
}

describe("reply schema", () => {
  it("stays inside the strict structured output subset", () => {
    const allowed = new Set([
      "type",
      "properties",
      "required",
      "additionalProperties",
      "items",
      "enum",
      "anyOf",
      "$ref",
      "$defs",
    ]);
    const problems: string[] = [];
    const visit = (node: Record<string, unknown>, path: string) => {
      for (const key of Object.keys(node))
        if (!allowed.has(key)) problems.push(`${path}: ${key}`);
      const properties = node.properties as
        Record<string, Record<string, unknown>> | undefined;
      if (node.type === "object") {
        if (node.additionalProperties !== false) problems.push(`${path}: open`);
        expect(node.required, path).toEqual(Object.keys(properties ?? {}));
      }
      for (const [name, child] of Object.entries(properties ?? {}))
        visit(child, `${path}.${name}`);
      for (const [name, child] of Object.entries(
        (node.$defs ?? {}) as Record<string, Record<string, unknown>>,
      ))
        visit(child, `${path}#${name}`);
      if (node.items) visit(node.items as Record<string, unknown>, `${path}[]`);
      for (const child of (node.anyOf ?? []) as Record<string, unknown>[])
        visit(child, `${path}|`);
    };
    visit(replySchema, "reply");
    expect(problems).toEqual([]);
    expect(replySchema.type).toBe("object");
  });

  it.each(["kind", "goal"])("has a valid sample of every %s", (key) => {
    const valid = replies.filter(({ problem }) => problem === null);
    const used = new Set<string>();
    const visit = (value: unknown) => {
      if (typeof value !== "object" || value === null) return;
      const name = (value as Record<string, unknown>)[key];
      if (typeof name === "string") used.add(name);
      Object.values(value).forEach(visit);
    };
    valid.forEach(({ reply }) => visit(reply));
    expect([...used].sort()).toEqual(
      [...new Set(names(replySchema, key))].sort(),
    );
  });
});

interface Message {
  readonly name: string;
  readonly message: unknown;
  readonly valid: boolean;
}

describe("chat messages", () => {
  it.each(messageSamples.response as readonly Message[])(
    "reads the response: $name",
    ({ message, valid }) => {
      expect(readResponse(message)).toEqual(valid ? message : undefined);
    },
  );

  it.each(messageSamples.state as readonly Message[])(
    "reads the state: $name",
    ({ message, valid }) => {
      expect(readState(message)).toEqual(valid ? message : undefined);
    },
  );

  it.each(messageSamples.worker as readonly Message[])(
    "checks the worker message: $name",
    ({ message, valid }) => {
      expect(mismatch(workerSchema, message) === null).toBe(valid);
    },
  );

  it("keeps the request limit of the service", () => {
    expect(limits.requestBytes).toBe(64 * 1024);
  });
});

describe("a target payback", () => {
  const goals = (rtp: string) =>
    JSON.stringify({
      reply: { kind: "goals", say: [], goals: [{ goal: "rtp", rtp }] },
    });
  const game = (rtp: string) => {
    const sample = replies.find(({ reply }) =>
      JSON.stringify(reply).includes('"kind":"new-game"'),
    );
    const { reply } = sample?.reply as { reply: object };
    return JSON.stringify({ reply: { ...reply, rtp } });
  };

  it.each([
    ["94", "94"],
    ["94%", "94"],
    ["94.5 %", "94.5"],
    ["0.94", "94"],
    ["0.945", "94.5"],
    ["0.57", "57"],
    ["1", "100"],
    // A sign says it is a percentage already.
    ["0.5%", "0.5"],
  ])("reads %s as %s, in goals and in a new game", (written, plain) => {
    expect(readReply(goals(written), games.orchard!.game)).toMatchObject({
      ok: true,
      reply: { goals: [{ goal: "rtp", rtp: plain }] },
    });
    expect(readReply(game(written), null)).toMatchObject({
      ok: true,
      reply: { rtp: plain },
    });
  });

  it.each(["94%%", "%", "nearly all"])("still refuses %s", (written) => {
    expect(readReply(goals(written), games.orchard!.game)).toMatchObject({
      ok: false,
      problem: "out-of-range",
    });
  });
});
