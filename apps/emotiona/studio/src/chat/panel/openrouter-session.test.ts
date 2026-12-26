// A conversation over a chosen source: what is sent, what it cost and what a
// refusal offers.

import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeLinesDraft } from "../../model/lines-draft";
import { orchardLines } from "../../model/lines-starter";
import { createStudioDraft } from "../../model/draft";
import type { Route } from "./account";
import { createChatSession } from "./session";

const openrouter: Route = {
  source: "openrouter",
  model: null,
  privateOnly: false,
  connections: 0,
};

const cant = JSON.stringify({
  reply: {
    kind: "cant",
    say: [{ kind: "words", words: "Studio has no sticky wilds." }],
    reason: "unsupported",
  },
});

const answered = (reply: string, cost: string | null) => ({
  version: 1,
  status: "reply",
  source: "openrouter",
  reply,
  model: "vendor/model",
  cost,
});

const refused = (error: string, resetsAt: string | null = null) => ({
  version: 1,
  status: "error",
  error,
  resetsAt,
});

function server(...bodies: unknown[]) {
  const sent: Record<string, unknown>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_: string, init: RequestInit) => {
      sent.push(JSON.parse(init.body as string) as Record<string, unknown>);
      return Promise.resolve(Response.json(bodies.shift()));
    }),
  );
  return sent;
}

function open(route: () => Route = () => openrouter) {
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  return createChatSession(draft, () => "Orchard", route);
}

const last = (session: ReturnType<typeof open>) => session.entries.get().at(-1);

afterEach(() => vi.unstubAllGlobals());

describe("the chosen source", () => {
  it("is part of each message, and a retry keeps it", async () => {
    let source: Route["source"] = "openrouter";
    const sent = server(answered("not JSON", null), answered(cant, null));
    const session = open(() => {
      const route = { ...openrouter, source };
      // Whatever is chosen meanwhile counts from the next message.
      source = "subscription";
      return route;
    });
    await session.send("add sticky wilds");
    expect(sent.map((body) => [body.source, body.retry])).toEqual([
      ["openrouter", null],
      ["openrouter", "not-json"],
    ]);
  });
});

describe("the reported cost", () => {
  it("is on the reply, its retry included, and adds up over the conversation", async () => {
    server(
      answered("not JSON", "0.002"),
      answered(cant, "0.003"),
      answered(cant, "0.01"),
    );
    const session = open();
    await session.send("add sticky wilds");
    expect(last(session)).toMatchObject({ cost: 0.005 });
    await session.send("add sticky wilds");
    expect(last(session)).toMatchObject({ cost: 0.01 });
    expect(session.spent()).toBeCloseTo(0.015);
    session.newChat();
    expect(session.spent()).toBe(0);
  });

  it("is on an answer, choices and a hand-off, but not on what is picked", async () => {
    const say = [{ kind: "words", words: "Which one?" }];
    const replies = [
      { kind: "answer", say, table: null },
      {
        kind: "choice",
        say,
        choices: ["12", "15"].map((award) => ({
          edits: [{ symbol: "s1", count: 5, award, mode: null }],
        })),
      },
      { kind: "handoff", say, stage: "optimize", budget: null },
    ];
    server(
      ...replies.flatMap((reply) => [
        answered("not JSON", "0.001"),
        answered(JSON.stringify({ reply }), "0.003"),
      ]),
    );
    const session = open();
    for (const { kind } of replies) {
      await session.send("which one?");
      expect(last(session)).toMatchObject({ kind, cost: 0.004 });
    }
    const offered = session.entries
      .get()
      .find((entry) => entry.kind === "choice");
    await session.choose(offered?.id ?? 0, "none");
    expect(last(session)).toMatchObject({ kind: "info" });
    expect(last(session)).not.toHaveProperty("cost");
    expect(session.spent()).toBeCloseTo(0.012);
  });

  it("is left out when none is reported", async () => {
    server(answered(cant, null));
    const session = open();
    await session.send("add sticky wilds");
    expect(last(session)).not.toHaveProperty("cost");
    expect(session.spent()).toBe(0);
  });

  it("counts a first reply when its retry is refused or cancelled", async () => {
    server(answered("not JSON", "0.002"), refused("outage"));
    const refusedSession = open();
    await refusedSession.send("add sticky wilds");
    expect(last(refusedSession)).toMatchObject({
      cost: 0.002,
      failure: { error: "outage" },
    });

    const bodies = [answered("not JSON", "0.002")];
    let asked = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        asked += 1;
        const body = bodies.shift();
        return body
          ? Promise.resolve(Response.json(body))
          : new Promise<Response>(() => undefined);
      }),
    );
    const session = open();
    void session.send("add sticky wilds");
    await vi.waitFor(() => expect(asked).toBe(2));
    session.cancel();
    expect(last(session)).toMatchObject({ kind: "info", cost: 0.002 });
  });
});

describe("a refusal", () => {
  it("keeps the error, its time and how the message was sent", async () => {
    server(refused("daily-limit", "2026-12-26T00:00:00Z"));
    const session = open();
    await session.send("make 5 cherries pay 10x");
    expect(last(session)).toMatchObject({
      kind: "info",
      again: "make 5 cherries pay 10x",
      failure: {
        error: "daily-limit",
        resetsAt: "2026-12-26T00:00:00Z",
        route: openrouter,
      },
    });
  });

  it("is never sent again by itself", async () => {
    const sent = server(refused("model-busy"), answered(cant, null));
    const session = open();
    await session.send("add sticky wilds");
    expect(sent).toHaveLength(1);
  });
});

it("says what a disconnect stopped, and only for OpenRouter", () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => undefined)),
  );
  const session = open();
  void session.send("make 5 cherries pay 10x");
  session.disconnected();
  expect(session.busy.get()).toBeNull();
  expect(last(session)).toMatchObject({
    text: "Stopped, because you disconnected OpenRouter. Nothing changed.",
  });

  const owner = open(() => ({ ...openrouter, source: "subscription" }));
  void owner.send("make 5 cherries pay 10x");
  owner.disconnected();
  expect(owner.busy.get()).not.toBeNull();
});

it("says after a cancel that a paid model may still charge", () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => undefined)),
  );
  const after = (route: Partial<Route>) => {
    const session = open(() => ({ ...openrouter, ...route }));
    void session.send("make 5 cherries pay 10x");
    session.cancel();
    return last(session);
  };
  const charge = {
    text: expect.stringContaining("may still charge") as string,
  };
  expect(after({ free: false })).toMatchObject(charge);
  expect(after({})).toMatchObject(charge);
  for (const free of [
    { free: true },
    { free: true, model: "vendor/model:free" },
    { source: "subscription" as const },
  ])
    expect(after(free)).toMatchObject({ text: "Cancelled. Nothing changed." });
});

it("tells which model answered, a refused reply's too", async () => {
  server(answered("not JSON", null), answered(cant, null), {
    ...answered(cant, null),
    source: "subscription",
  });
  const answeredBy = vi.fn();
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  const session = createChatSession(
    draft,
    () => "Orchard",
    () => openrouter,
    answeredBy,
  );
  await session.send("add sticky wilds");
  expect(answeredBy.mock.calls).toEqual([["vendor/model"], ["vendor/model"]]);
  // Only OpenRouter's models are in the list.
  await session.send("add sticky wilds");
  expect(answeredBy).toHaveBeenCalledTimes(2);
});

it("sizes the next message without one being typed", () => {
  const session = open();
  expect(session.characters()).toBeGreaterThan(500);
});
