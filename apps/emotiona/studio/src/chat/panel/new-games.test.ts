import { afterEach, describe, expect, it, vi } from "vitest";
import { fitSession } from "../../fit/fit-session";
import { createStudioDraft } from "../../model/draft";
import { decodeLinesDraft } from "../../model/lines-draft";
import type { LinesDraft } from "../../model/lines-draft";
import { orchardLines } from "../../model/lines-starter";
import { replySamples } from "../contract-files";
import { decodeEntry, encodeEntry } from "./conversation-codec";
import { describeNewGame } from "./new-game-view";
import { createChatSession, handOverConversation } from "./session";
import type { Entry, NewGameEntry } from "./session";

/** A contract sample's reply, as a model writes it. */
const sample = (name: string) => {
  const reply = replySamples.find((item) => item.name === name)?.reply?.reply;
  if (!reply) throw new Error(`No sample: ${name}`);
  return { reply };
};
const studySentence = sample("a new game from the study's sentence");
const nightOrchard = sample("a new game");
const more = {
  reply: {
    kind: "goals",
    say: [],
    goals: [{ goal: "volatility", volatility: "medium" }],
  },
};

const answered = (reply: unknown) => ({
  version: 1,
  status: "reply",
  source: "recorded",
  reply: JSON.stringify(reply),
  model: null,
  cost: null,
});

let sent: string[] = [];
/** Chat answers in turn. Feasibility and warning checks find nothing wrong. */
function server(...replies: unknown[]) {
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? init.body : "";
      if (path === "/api/studio/chat") {
        sent.push(body);
        return Promise.resolve(Response.json(answered(replies.shift())));
      }
      if (body.includes('"checkExactPayouts":true'))
        return Promise.resolve(Response.json({ exactPayoutEvidence: [] }));
      return Promise.resolve(
        Response.json({
          support: { method: "enumerated" },
          assessment: { blockers: [], coverageGaps: [], export: "blocked" },
          planHash: null,
        }),
      );
    }),
  );
}

function open(value: LinesDraft = orchardLines) {
  const draft = createStudioDraft(value, decodeLinesDraft, "base");
  return { draft, session: createChatSession(draft, () => "Orchard") };
}

function card(entries: readonly Entry[], at = -1): NewGameEntry {
  const entry = entries.at(at);
  if (entry?.kind !== "new-game") throw new Error(`Not a new game: ${at}`);
  return entry;
}

/** The whole draft as text, so a change anywhere in it shows. */
const whole = (draft: LinesDraft) =>
  JSON.stringify(draft, (_, value: unknown) =>
    typeof value === "bigint" ? `${value}n` : value,
  );

afterEach(() => vi.unstubAllGlobals());

describe("a described game", () => {
  it("retries a draft-only reply on Home, then builds and transfers the new game", async () => {
    server(more, studySentence);
    const home = createChatSession(null, () => "");
    await home.send("design me a new game");

    expect(sent.map((body): unknown => JSON.parse(body))).toMatchObject([
      { game: null, retry: null },
      { game: null, retry: "unknown-reference" },
    ]);
    const described = card(home.entries.get());
    if (described.status !== "waiting") throw new Error("Expected a proposal.");
    home.markCreated(described.id);
    const { session } = open(described.game.draft);
    handOverConversation(home, session);
    const receipt = session.entries.get().at(-1);
    expect(receipt).toMatchObject({
      kind: "created-game",
      name: "High-volatility Free Spins",
      targetRtp: "96%",
      estimate: true,
    });
    expect(receipt?.cost).toBeUndefined();
    if (receipt?.kind !== "created-game")
      throw new Error("Expected a creation card.");
    expect(decodeEntry(encodeEntry(receipt))).toEqual(receipt);
    expect(home.entries.get()).toEqual([]);
    server(studySentence);
    await session.send("make another game");
    expect(JSON.parse(sent[0] ?? "{}")).toMatchObject({
      history: [{ message: "design me a new game", reply: receipt.summary }],
    });
  });

  it("explains that a draft-only action needs an open game after the retry", async () => {
    server(more, more);
    const home = createChatSession(null, () => "");
    await home.send("make it more volatile");
    expect(sent).toHaveLength(2);
    const reply = home.entries.get().at(-1);
    expect(reply?.kind === "info" && reply.text).toContain("Open a game");
  });

  it("stops an Optimize run when it replaces the game, as any edit does", async () => {
    server(studySentence);
    const { draft, session } = open();
    await session.send("design me a new game");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    const fit = fitSession(draft);
    void fit.start("tester");
    expect(fit.geneticState.get().kind).toBe("running");
    session.replaceGame(card(session.entries.get()).id);
    expect(fit.geneticState.get().kind).toBe("stale");
  });

  it("waits as a card and changes nothing", async () => {
    server(studySentence);
    const { draft, session } = open();
    const opened = draft.revision.get();

    await session.send("design me a new game: high volatility, free spins");

    const waiting = card(session.entries.get());
    expect(waiting.status).toBe("waiting");
    expect(waiting.name).toBe("High-volatility Free Spins");
    expect(draft.revision.get()).toBe(opened);
    expect(draft.history.get().position).toBe(0);
  });

  it("rebuilds a saved description even when the open game changed", async () => {
    server(nightOrchard);
    const first = open();
    await first.session.send("a volatile orchard at night");
    const saved = decodeEntry(encodeEntry(card(first.session.entries.get())));
    if (!saved) throw new Error("The description did not survive storage.");
    const { draft, session } = open();
    draft.edit("Rename", (value) => ({
      ...value,
      symbols: value.symbols.map((symbol, index) =>
        index ? symbol : { ...symbol, name: "Plum" },
      ),
    }));
    session.acceptConversation([saved]);
    await session.rebuild(saved.id, true);
    expect(session.entries.get()).toMatchObject([
      { kind: "new-game", status: "waiting", name: "Night Orchard" },
    ]);
    session.replaceGame(saved.id);
    expect(draft.history.get().labels.at(-1)).toBe("Chat: replaced the game");
    expect(sent).toHaveLength(1);
  });

  it("keeps the name the reply gives it", async () => {
    server(nightOrchard);
    const { session } = open();
    await session.send("a volatile orchard at night");
    expect(card(session.entries.get()).name).toBe("Night Orchard");
  });

  it("replaces the open game in one undo step, which Undo restores exactly", async () => {
    server(studySentence);
    const { draft, session } = open();
    draft.edit("Rename", (value) => ({
      ...value,
      symbols: value.symbols.map((symbol, index) =>
        index ? symbol : { ...symbol, name: "Plum" },
      ),
    }));
    const before = draft.revision.get();
    const text = whole(before.value);
    await session.send("design me a new game");
    const waiting = card(session.entries.get());
    if (waiting.status !== "waiting") throw new Error("It should wait.");
    const { game } = waiting;

    session.replaceGame(waiting.id);

    expect(draft.history.get()).toEqual({
      labels: ["Opened draft", "Rename", "Chat: replaced the game"],
      position: 2,
    });
    expect(draft.revision.get().value).toEqual(game.draft);
    // Only the person's own Save puts it over a saved game.
    expect(draft.savingHeld.get()).toBe("replaced");
    const [settled, note] = session.entries.get().slice(-2);
    expect(settled).toMatchObject({ kind: "new-game", status: "replaced" });
    expect(note).toMatchObject({
      kind: "replaced",
      name: "Orchard",
      lines: [
        "8 symbols, was 6",
        "Paytable, reels and Free Spins from the proposal",
      ],
    });

    draft.undo();
    expect(whole(draft.revision.get().value)).toBe(text);
    expect(draft.revision.get()).toBe(before);
    draft.redo();
    expect(draft.revision.get().value).toEqual(game.draft);
  });

  it("is still replaced after the open game changed, and Undo keeps that change", async () => {
    server(studySentence);
    const { draft, session } = open();
    await session.send("design me a new game");
    draft.edit("Lines", (value) => ({
      ...value,
      lines: value.lines.slice(0, 3),
    }));
    const edited = whole(draft.revision.get().value);

    session.replaceGame(card(session.entries.get()).id);
    expect(draft.history.get().position).toBe(2);
    draft.undo();
    expect(whole(draft.revision.get().value)).toBe(edited);
  });

  it("does not replace the game over an unapplied edit", async () => {
    server(studySentence);
    const { draft, session } = open();
    await session.send("design me a new game");
    const { id } = card(session.entries.get());
    const before = draft.revision.get();
    draft.setPending(true, "game");

    session.replaceGame(id);
    expect(draft.revision.get()).toBe(before);
    expect(draft.pending.get()).toBe(true);
    expect(card(session.entries.get()).status).toBe("waiting");

    draft.setPending(false);
    session.replaceGame(id);
    expect(draft.history.get().position).toBe(1);
  });

  it("leaves nothing behind when discarded", async () => {
    server(studySentence);
    const { draft, session } = open();
    const before = draft.revision.get();
    await session.send("design me a new game");
    const { id } = card(session.entries.get());

    session.discard(id);

    const left = card(session.entries.get());
    expect(left.status).toBe("discarded");
    expect(left).not.toHaveProperty("game");
    session.replaceGame(id);
    session.markCreated(id);
    expect(card(session.entries.get()).status).toBe("discarded");
    expect(draft.revision.get()).toBe(before);
  });

  it("changes nothing here once created as a new game", async () => {
    server(studySentence);
    const { draft, session } = open();
    const before = draft.revision.get();
    await session.send("design me a new game");
    session.markCreated(card(session.entries.get()).id);
    expect(card(session.entries.get()).status).toBe("created");
    expect(draft.revision.get()).toBe(before);
  });

  it("waits beside a proposal, which goes out of date when the game is replaced", async () => {
    server(more, studySentence);
    const { draft, session } = open();
    await session.send("medium volatility");
    const proposal = session.entries.get().at(-1);
    if (proposal?.kind !== "proposal") throw new Error("Not a proposal.");
    await session.send("design me a new game");

    session.replaceGame(card(session.entries.get()).id);
    session.apply(proposal.id);

    expect(draft.history.get().position).toBe(1);
    expect(
      session.entries.get().find(({ id }) => id === proposal.id),
    ).toMatchObject({ status: "waiting" });
  });

  it("offers a starter when Studio can't build it", async () => {
    const ways = {
      reply: { ...studySentence.reply, wins: "ways" },
    };
    server(ways);
    const { draft, session } = open();
    const before = draft.revision.get();
    await session.send("a ways game");
    expect(session.entries.get().at(-1)).toMatchObject({
      kind: "info",
      text: expect.stringContaining("ways wins") as string,
      starter: { id: "solar-ways", name: "Solar 243 Ways" },
    });
    expect(draft.revision.get()).toBe(before);
  });

  it("is what a later question compares with, not a proposal from before it", async () => {
    const goals = [{ goal: "lines", lines: 1 }];
    const rtp = { kind: "figure", figure: "rtp", when: "now" };
    const why = { kind: "answer", say: [rtp], table: "wins-by-symbol" };
    server(
      { reply: { kind: "goals", say: [], goals } },
      studySentence,
      { reply: why },
      { reply: why },
    );
    const { draft, session } = open();
    await session.send("play one line");
    const proposal = session.entries.get().at(-1);
    if (proposal?.kind !== "proposal") throw new Error("It should propose.");
    session.apply(proposal.id);
    await session.send("design me a new game");
    session.replaceGame(card(session.entries.get()).id);

    await session.send("what are my wins made of?");
    const since = () => {
      const entry = session.entries.get().at(-1);
      return entry?.kind === "answer" ? entry.lines.join(" ") : "";
    };
    expect(since()).toContain("Since “Replaced this game”");

    draft.undo();
    await session.send("what are my wins made of?");
    expect(since()).toContain(`Since “${proposal.title}”`);
  });

  it("shows nothing of a game that was cancelled", async () => {
    server(studySentence);
    const { session } = open();
    const sending = session.send("design me a new game");
    session.cancel();
    await sending;
    expect(session.entries.get().map(({ kind }) => kind)).toEqual([
      "user",
      "info",
    ]);
  });

  it("is told to the model without the game's own names, within the limit", async () => {
    server(studySentence, more);
    const { session } = open();
    await session.send("design me a new game");
    session.replaceGame(card(session.entries.get()).id);
    await session.send("medium volatility");
    const { history } = JSON.parse(sent[1] ?? "") as {
      history: { reply: string }[];
    };
    expect(history).toHaveLength(1);
    expect(history[0]?.reply).toMatch(/^Replaced the open game with: /u);
    expect(history[0]?.reply).toContain("Cherry (Medium)");
    expect(history[0]?.reply).not.toContain("null");
    expect(history[0]?.reply.length).toBeLessThan(600);
  });
});

describe("the card", () => {
  it("lists what Studio built, from the draft", async () => {
    server(nightOrchard);
    const { session } = open();
    await session.send("a volatile orchard at night");
    const waiting = card(session.entries.get());
    if (waiting.status !== "waiting") throw new Error("It should wait.");
    const view = describeNewGame(waiting.game);
    expect(view.grid).toBe("5 reels × 3 rows · 5 lines");
    const trigger = view.symbols.find(({ scatter }) => scatter);
    expect(view.freeSpins).toBe(
      `3 or more ${trigger?.symbol.name} scatters award 10 spins · retrigger on 3 · wins ×2`,
    );
    expect(view.holdSpin).toMatch(/^6 or more .+ start 3 spins$/u);
    expect(view.leftOut).toBe("Cascades");
    expect(view.targetRtp).toBe("96%");
    expect(view.profile).toBe("High");
    expect(view.rows.map(([name]) => name)).toEqual([
      "Natural RTP",
      "Hit rate",
      "Volatility σ",
    ]);
    expect(view.disclosure).toBe(
      "Natural RTP counts every reel stop as equally likely. The finished game is fitted to your 96% target. Studio’s instant synthesis doesn’t model Free Spins and Hold & Spin, so this RTP leaves them out. Create it for a playable draft now, then run Optimize until 96% to reach the exact RTP.",
    );
  });
});
