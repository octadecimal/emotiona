import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeLinesDraft } from "../../model/lines-draft";
import type { LinesDraft } from "../../model/lines-draft";
import { orchardLines } from "../../model/lines-starter";
import { createStudioDraft } from "../../model/draft";
import { readPayCell } from "../../model/paytable-model";
import { createChatSession, undoState } from "./session";
import type { Entry } from "./session";

const cherry = (draft: LinesDraft) =>
  readPayCell(draft, { symbolId: "cherry", count: 5 });

const words = (text: string) => ({ kind: "words", words: text });

const edit = (award = "10", count = 5) => ({
  kind: "edit",
  edits: [{ symbol: "s1", count, award, mode: null }],
});

const answered = (reply: unknown) => ({
  version: 1,
  status: "reply",
  source: "recorded",
  reply: typeof reply === "string" ? reply : JSON.stringify({ reply }),
  model: null,
  cost: null,
});

const refused = (error: string) => ({
  version: 1,
  status: "error",
  error,
  resetsAt: null,
});

/** Answers each request with the next body, and keeps what was sent. */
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

/** A server that answers only when told to. */
function held() {
  let release: (body: unknown) => void = () => undefined;
  let aborted = false;
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init: RequestInit) => {
      // Only the chat waits; Studio's own checks fail at once.
      if (path !== "/api/studio/chat")
        return Promise.resolve(new Response(null, { status: 500 }));
      init.signal?.addEventListener("abort", () => {
        aborted = true;
      });
      return new Promise<Response>((resolve) => {
        release = (body) => resolve(Response.json(body));
      });
    }),
  );
  return {
    release: (body: unknown) => release(body),
    aborted: () => aborted,
  };
}

function open() {
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  const session = createChatSession(draft, () => "Orchard");
  return { draft, session };
}

const last = (entries: readonly Entry[]) => {
  const entry = entries.at(-1);
  if (!entry) throw new Error("No entry.");
  return entry;
};

afterEach(() => vi.unstubAllGlobals());

describe("an exact message", () => {
  it("changes the award as one undo step and says what moved", async () => {
    server(answered(edit()));
    const { draft, session } = open();

    await session.send("make 5 cherries pay 10x");

    expect(cherry(draft.revision.get().value)).toMatchObject({
      amount: "10",
      policy: "Locked",
    });
    expect(draft.history.get().position).toBe(1);
    expect(last(session.entries.get())).toMatchObject({
      kind: "note",
      title: "Changed 5 × Cherry",
      lock: "5 × Cherry is now locked, so a rebalance keeps it.",
    });
    const note = last(session.entries.get());
    if (note.kind !== "note") throw new Error("No note.");
    expect(note.rows).toEqual([
      { name: "5 × Cherry", before: "1×", after: "10×" },
    ]);
    expect(note.figures.map(({ label }) => label)).toEqual([
      "Natural RTP",
      "Hit rate",
      "Volatility σ",
    ]);
    expect(note.rtp).toMatch(
      /^Natural RTP counts every reel stop as equally likely\. The finished game is fitted to your 96% target\.$/u,
    );
  });

  it("can be undone and redone until another change replaces it", async () => {
    server(answered(edit()));
    const { draft, session } = open();
    await session.send("make 5 cherries pay 10x");
    const state = () => {
      // Read each time: a note is replaced when another change takes its place.
      const note = last(session.entries.get());
      if (note.kind !== "note") throw new Error("No note.");
      return undoState(
        note,
        draft.revision.get(),
        draft.history.get().position,
      );
    };

    expect(state()).toBe("undo");
    draft.undo();
    expect(state()).toBe("redo");
    draft.redo();
    expect(state()).toBe("undo");

    draft.edit("Rename", (value) => ({ ...value }));
    expect(state()).toBe("buried");
    draft.undo();
    draft.undo();
    expect(state()).toBe("redo");
    draft.edit("Another", (value) => ({ ...value }));
    draft.undo();
    expect(state()).toBe("undone");
  });
});

describe("an edit that fails the check", () => {
  it("waits with its reason and applies when asked", async () => {
    server(answered(edit()));
    const { draft, session } = open();

    await session.send("make 5 cherries pay 10x?");

    expect(cherry(draft.revision.get().value).amount).toBe("1");
    const card = last(session.entries.get());
    expect(card).toMatchObject({ kind: "proposal" });

    session.apply(card.id);
    expect(cherry(draft.revision.get().value).amount).toBe("10");
    expect(last(session.entries.get())).toMatchObject({
      kind: "proposal",
      id: card.id,
      status: "applied",
    });
  });

  it("leaves a discarded edit alone", async () => {
    server(answered(edit()));
    const { draft, session } = open();
    await session.send("cherries should pay 10");

    session.discard(last(session.entries.get()).id);

    expect(draft.history.get().position).toBe(0);
    expect(last(session.entries.get())).toMatchObject({
      kind: "proposal",
      status: "discarded",
    });
  });

  it("never applies over an unapplied inspector edit", async () => {
    server(answered(edit()));
    const { draft, session } = open();
    draft.setPending(true);

    await session.send("make 5 cherries pay 10x");
    const card = last(session.entries.get());
    session.apply(card.id);

    expect(card.kind).toBe("proposal");
    expect(draft.history.get().position).toBe(0);
    expect(draft.pending.get()).toBe(true);
  });

  it("is what a game changed after sending gets", async () => {
    const source = held();
    const { draft, session } = open();
    const sending = session.send("make 5 cherries pay 10x");
    draft.edit("Other", (value) => ({ ...value }));
    source.release(answered(edit()));
    await sending;

    expect(last(session.entries.get()).kind).toBe("proposal");
    expect(cherry(draft.revision.get().value).amount).toBe("1");
  });
});

describe("a reply Studio can't use", () => {
  it("asks once more with a reason from the list", async () => {
    const sent = server(answered("not JSON"), answered(edit()));
    const { session } = open();

    await session.send("make 5 cherries pay 10x");

    expect(sent.map(({ retry }) => retry)).toEqual([null, "not-json"]);
    expect(last(session.entries.get()).kind).toBe("note");
  });

  it("gives up after the second one and changes nothing", async () => {
    const sent = server(answered("not JSON"), answered("still not"));
    const { draft, session } = open();

    await session.send("reply with nonsense");

    expect(sent).toHaveLength(2);
    expect(draft.history.get().position).toBe(0);
    expect(last(session.entries.get())).toMatchObject({
      kind: "info",
      text: "Studio couldn't understand the reply. Nothing changed.",
    });
  });

  it.each([
    ["10.25", "5 × Cherry moves in steps of 0.1×."],
    ["1", "5 × Cherry already pays 1× and is locked."],
  ])("says why an award of %s changes nothing", async (award, text) => {
    server(answered(edit(award)), answered(edit(award)));
    const { draft, session } = open();
    if (award === "1") {
      await session.send(`make 5 cherries pay ${award}x`);
      session.apply(last(session.entries.get()).id);
      server(answered(edit(award)));
    }

    await session.send(`make 5 cherries pay ${award}x`);

    expect(last(session.entries.get())).toMatchObject({ kind: "info", text });
    expect(cherry(draft.revision.get().value).amount).toBe("1");
  });

  it("shows other replies' words and says they come later", async () => {
    server(
      answered({
        kind: "new-game",
        say: [words("Here is a calm orchard.")],
        name: null,
        reels: null,
        rows: null,
        wins: null,
        symbols: [],
        freeSpins: null,
        holdSpin: null,
        features: [],
        lines: null,
        rtp: null,
        volatility: "low",
      }),
    );
    const { draft, session } = open();

    await session.send("a calm game");

    expect(draft.history.get().position).toBe(0);
    expect(last(session.entries.get())).toMatchObject({
      kind: "info",
      text: "Here is a calm orchard.",
      note: "Studio can't act on this kind of reply yet. Nothing changed.",
    });
  });
});

describe("a source that can't answer", () => {
  it("says so and lets the person send the same words again", async () => {
    const sent = server(refused("off"), answered(edit()));
    const { session } = open();

    await session.send("make 5 cherries pay 10x");
    expect(last(session.entries.get())).toMatchObject({
      kind: "info",
      text: "Your PC isn't reachable. Turn it on, or connect OpenRouter.",
      again: "make 5 cherries pay 10x",
    });

    await session.send("make 5 cherries pay 10x");
    expect(sent.map(({ retry }) => retry)).toEqual([null, null]);
    expect(last(session.entries.get()).kind).toBe("note");
  });

  it("says so when the server can't be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("offline"))),
    );
    const { session } = open();

    await session.send("make 5 cherries pay 10x");

    expect(last(session.entries.get())).toMatchObject({
      kind: "info",
      text: "Studio couldn't reach the server. Check your connection and send again.",
    });
  });
});

describe("waiting", () => {
  it("takes one message at a time", async () => {
    const source = held();
    const { session } = open();
    const first = session.send("make 5 cherries pay 10x");

    expect(await session.send("another")).toBe(false);
    expect(session.busy.get()?.message).toBe("make 5 cherries pay 10x");
    source.release(answered(edit()));
    await first;
    expect(session.busy.get()).toBeNull();
    expect(
      session.entries.get().filter(({ kind }) => kind === "user"),
    ).toHaveLength(1);
  });

  it("can be cancelled", async () => {
    const source = held();
    const { draft, session } = open();
    const sending = session.send("make 5 cherries pay 10x");

    session.cancel();
    source.release(answered(edit()));
    await sending;

    expect(source.aborted()).toBe(true);
    expect(draft.history.get().position).toBe(0);
    expect(last(session.entries.get())).toMatchObject({
      text: "Cancelled. Nothing changed.",
    });
  });

  it("ignores a reply that arrives after the game closed", async () => {
    const source = held();
    const { draft, session } = open();
    const sending = session.send("make 5 cherries pay 10x");

    session.dispose();
    source.release(answered(edit()));
    await sending;

    expect(source.aborted()).toBe(true);
    expect(draft.history.get().position).toBe(0);
  });
});

it("never puts a game's names into the conversation it sends", async () => {
  const sent = server(answered(edit()), answered(edit()));
  const { session } = open();

  await session.send("make 5 cherries pay 10x");
  await session.send("and again");

  expect(sent[1]?.history).toEqual([
    {
      message: "make 5 cherries pay 10x",
      reply: "Changed s1: 5 matches now pay 10.",
    },
  ]);
});
