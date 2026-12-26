import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../../model/draft";
import { decodeLinesDraft } from "../../model/lines-draft";
import type { LinesDraft } from "../../model/lines-draft";
import { orchardLines } from "../../model/lines-starter";
import { orchardFreeSpins } from "../../model/orchard-free-spins";
import { readPayCell } from "../../model/paytable-model";
import { pocketLines } from "../../model/pocket-lines";
import { showcaseStarters } from "../../model/showcase-starters";
import { decodeEntry, encodeEntry } from "./conversation-codec";
import { createChatSession } from "./session";
import type { AnswerEntry, ChatSession, ChoiceEntry } from "./session";

const words = (text: string) => ({ kind: "words", words: text });
const figure = (name: string, when = "now") => ({
  kind: "figure",
  figure: name,
  when,
});
const edits = (award: string, count = 5) => [
  { symbol: "s1", count, award, mode: null },
];

/** Answers each chat message with the next reply, and keeps what was sent. */
function server(...replies: unknown[]) {
  const sent: { message: string; history: unknown[]; retry: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init: RequestInit) => {
      if (path !== "/api/studio/chat")
        return Promise.resolve(new Response(null, { status: 500 }));
      sent.push(JSON.parse(init.body as string) as (typeof sent)[number]);
      return Promise.resolve(
        Response.json({
          version: 1,
          status: "reply",
          source: "recorded",
          reply: JSON.stringify({ reply: replies.shift() }),
          model: null,
          cost: null,
        }),
      );
    }),
  );
  return sent;
}

function open(game: LinesDraft = orchardLines) {
  const draft = createStudioDraft(game, decodeLinesDraft, "base");
  return { draft, session: createChatSession(draft, () => "Orchard") };
}

const last = (session: ChatSession) => {
  const entry = session.entries.get().at(-1);
  if (!entry) throw new Error("No entry.");
  return entry;
};

function answer(session: ChatSession): AnswerEntry {
  const entry = last(session);
  if (entry.kind !== "answer") throw new Error(JSON.stringify(entry));
  return entry;
}

function choice(session: ChatSession): ChoiceEntry {
  const entry = [...session.entries.get()]
    .reverse()
    .find(({ kind }) => kind === "choice");
  if (entry?.kind !== "choice") throw new Error("No choice.");
  return entry;
}

const cherry = (draft: LinesDraft, count = 5) =>
  readPayCell(draft, { symbolId: "cherry", count }).amount;

const points = (text: string) => Math.round(Number.parseFloat(text) * 100);

afterEach(() => vi.unstubAllGlobals());

const why = {
  kind: "answer",
  say: [
    words("Only"),
    figure("hit-rate"),
    words("of spins win. Raise"),
    { kind: "symbol", symbol: "s1" },
    words(", or"),
    { kind: "award", symbol: "s2", count: 3, mode: null },
    words("."),
  ],
  table: "wins-by-symbol",
};

describe("a question", () => {
  it("is answered with Studio's figures and changes nothing", async () => {
    server(why);
    const { draft, session } = open(pocketLines);
    const before = draft.revision.get();

    await session.send("why is my hit rate so low?");

    // Pocket Lines wins on 7 of 16 spins: 230 of 1,024 for Cherry, 218 for Lemon.
    const card = answer(session);
    expect(card.title).toMatch(
      /^Hit rate 43\.75%, .* points (over|under) the/u,
    );
    expect(card.lines).toEqual([
      "Only 43.75% of spins win.",
      "Raise Cherry, or 3 × Lemon (1×).",
    ]);
    expect(card.table).toMatchObject({
      measure: "spins",
      compared: false,
      rows: [{ name: "Cherry, Lemon", now: "43.75%", before: null }],
    });
    expect(draft.revision.get()).toBe(before);
    expect(draft.history.get().position).toBe(0);
  });

  it("splits wins by tier into parts that add up to the figure shown", async () => {
    server(why, {
      kind: "answer",
      say: [words("It returns"), figure("rtp")],
      table: "wins-by-symbol",
    });
    const { session } = open(orchardFreeSpins);

    await session.send("why is my hit rate so low?");
    const spins = answer(session);
    expect(spins.estimate).toBe(true);
    expect(spins.table?.rows.map(({ name }) => name)).toEqual([
      "Cherry, Lemon",
      "Bell, Star",
      "Diamond, Seven",
    ]);
    const sum = (card: AnswerEntry) =>
      card.table?.rows.reduce((total, { now }) => total + points(now), 0);
    expect(sum(spins)).toBe(points(spins.title.replace("Hit rate ", "")));

    await session.send("where does my RTP come from?");
    const rtp = answer(session);
    expect(rtp.title).toMatch(/^Natural RTP \d+\.\d\d%$/u);
    expect(rtp.table?.measure).toBe("rtp");
    expect(sum(rtp)).toBe(points(rtp.title.replace("Natural RTP ", "")));
    expect(rtp.note).toMatch(/^Natural RTP counts every reel stop as equally/u);
  });

  it("compares with the game before the last applied proposal that still holds", async () => {
    server(
      { kind: "edit", edits: edits("10") },
      {
        kind: "goals",
        say: [],
        goals: [{ goal: "lines", lines: 1 }],
      },
      why,
      why,
    );
    const { draft, session } = open();
    // An exact edit is no proposal, so it is not what answers compare with.
    await session.send("make 5 cherries pay 10x");
    await session.send("play one line");
    const proposal = last(session);
    if (proposal.kind !== "proposal") throw new Error(JSON.stringify(proposal));
    session.apply(proposal.id);

    await session.send("why is my hit rate so low?");
    const { table, lines } = answer(session);
    expect(table?.compared).toBe(true);
    const [low] = table?.rows ?? [];
    expect(points(low?.now ?? "")).toBeLessThan(points(low?.before ?? "0"));
    expect(lines[0]).toMatch(
      new RegExp(
        `^Since “${proposal.title}”, the drop comes (mostly )?from Cherry and Lemon\\.$`,
        "u",
      ),
    );

    draft.undo();
    await session.send("why is my hit rate so low?");
    expect(answer(session).table?.compared).toBe(false);
  });

  it.each([
    ["an instant figure", orchardFreeSpins, "volatility", true],
    ["a figure of a sentence", orchardFreeSpins, "rtp", true],
    ["no instant figure", orchardFreeSpins, "lines", false],
    ["a game without features", orchardLines, "volatility", false],
  ] as const)(
    "without a table says whether %s is an estimate",
    async (_, game, name, estimate) => {
      // A sentence's figure counts too, when the title holds another.
      const lead = name === "rtp" ? [figure("lines"), words("lines. It")] : [];
      server({
        kind: "answer",
        say: [words("It has"), ...lead, figure(name), words(".")],
        table: null,
      });
      const { session } = open(game);

      await session.send("what is my volatility?");

      expect(answer(session)).toMatchObject({ table: null, estimate });
    },
  );

  it("leaves out a sentence it has no figure for", async () => {
    server({
      kind: "answer",
      say: [
        words("It returns"),
        figure("rtp"),
        words(". Before, it was"),
        figure("rtp", "before"),
        words(". The"),
        { kind: "proposal" },
        words("proposal did that. Look at"),
        { kind: "reel", reel: 8 },
        words(". It has"),
        figure("lines"),
        words("lines."),
      ],
      table: null,
    });
    const { session } = open();

    await session.send("did my RTP change?");

    const card = answer(session);
    expect(card.lines).toHaveLength(2);
    expect(card.lines[0]).toMatch(/^It returns \d+\.\d\d%\.$/u);
    expect(card.lines[1]).toBe("It has 5 lines.");
    expect(card.comparison).toBe(
      "There is no applied proposal to compare with.",
    );
  });

  it("shows no figure for a game Studio can't measure at once", async () => {
    server(why);
    const { session } = open(showcaseStarters["solar-ways"]);

    await session.send("why is my hit rate so low?");

    const card = answer(session);
    expect(card).toMatchObject({ unmeasured: true, table: null, note: null });
    expect(JSON.stringify([card.title, card.brief, card.lines])).not.toMatch(
      /%/u,
    );
  });

  it("asks again when the model writes a digit, then changes nothing", async () => {
    const digits = {
      kind: "answer",
      say: [words("Your hit rate is 12 percent.")],
      table: null,
    };
    const sent = server(digits, digits);
    const { session } = open();

    await session.send("why is my hit rate so low?");

    expect(sent.map(({ retry }) => retry)).toEqual([null, "digits"]);
    expect(last(session)).toMatchObject({
      kind: "info",
      text: "Studio couldn't understand the reply. Nothing changed.",
    });
  });

  it("says when the game changed while it was being answered", async () => {
    const { draft, session } = open();
    server(why);
    const asked = session.send("why is my hit rate so low?");
    draft.edit("Other", (value) => ({
      ...value,
      lines: value.lines.slice(0, 1),
    }));
    await asked;

    expect(answer(session).comparison).toBe(
      "The game changed after you asked. These are its figures from before that.",
    );
  });

  it("answers in words alone, without a figure of its own", async () => {
    server({
      kind: "answer",
      say: [words("Lock an award and a rebalance keeps it.")],
      table: null,
    });
    const { session } = open();

    await session.send("what does Lock do?");

    expect(answer(session)).toMatchObject({
      title: "About this game",
      lines: ["Lock an award and a rebalance keeps it."],
      table: null,
      note: null,
      unmeasured: false,
    });
  });
});

describe("an unclear request", () => {
  const which = {
    kind: "choice",
    say: [
      words("Which"),
      { kind: "symbol", symbol: "s1" },
      words("awards, and by how much?"),
    ],
    choices: [
      { edits: edits("12") },
      { edits: [...edits("1.1", 3), ...edits("1.5", 4), ...edits("2", 5)] },
    ],
  };

  it("gets choices in Studio's words, and one press applies one", async () => {
    server(which);
    const { draft, session } = open();
    await session.send("make cherries pay more");

    const card = choice(session);
    expect(card.title).toBe("Which Cherry awards, and by how much?");
    expect(card.choices.map(({ label }) => label)).toEqual([
      "5 × Cherry → 12×",
      "Every Cherry award +1×",
    ]);
    expect(draft.history.get().position).toBe(0);

    await session.choose(card.id, 0);
    expect(cherry(draft.revision.get().value)).toBe("12");
    expect(session.entries.get().at(-2)).toMatchObject({
      kind: "user",
      text: "5 × Cherry → 12×",
    });
    expect(last(session)).toMatchObject({
      kind: "note",
      title: "Changed 5 × Cherry",
    });
    expect(choice(session).picked).toBe(0);
  });

  it("answers only once, even after Undo", async () => {
    server(which);
    const { draft, session } = open();
    await session.send("make cherries pay more");
    const { id } = choice(session);

    await Promise.all([session.choose(id, 0), session.choose(id, 0)]);
    await session.choose(id, 1);
    expect(draft.history.get().position).toBe(1);
    draft.undo();
    const entries = session.entries.get().length;
    await session.choose(id, 0);

    expect(draft.history.get().position).toBe(0);
    expect(session.entries.get()).toHaveLength(entries);
  });

  it("does nothing once the game has changed, until it is that game again", async () => {
    server(which);
    const { draft, session } = open();
    await session.send("make cherries pay more");
    const { id } = choice(session);
    draft.edit("Other", (value) => ({
      ...value,
      lines: value.lines.slice(0, 1),
    }));

    await session.choose(id, 0);
    expect(cherry(draft.revision.get().value)).toBe("1");
    expect(choice(session).picked).toBeNull();

    draft.undo();
    await session.choose(id, 0);
    expect(cherry(draft.revision.get().value)).toBe("12");
  });

  it("waits as a proposal while an inspector edit is unapplied", async () => {
    server(which);
    const { draft, session } = open();
    await session.send("make cherries pay more");
    draft.setPending(true);

    await session.choose(choice(session).id, 0);

    expect(cherry(draft.revision.get().value)).toBe("1");
    expect(last(session)).toMatchObject({
      kind: "proposal",
      reasons: [
        "You have an unapplied edit in the inspector. Apply or discard it first.",
      ],
    });
  });

  it("can be declined", async () => {
    server(which);
    const { draft, session } = open();
    await session.send("make cherries pay more");

    await session.choose(choice(session).id, "none");

    expect(last(session)).toMatchObject({
      kind: "info",
      text: "Nothing changed.",
    });
    expect(choice(session).picked).toBe("none");
    expect(draft.history.get().position).toBe(0);
  });

  it("offers only what the game can take", async () => {
    server(
      {
        ...which,
        choices: [{ edits: edits("10.25") }, { edits: edits("12") }],
      },
      {
        ...which,
        choices: [{ edits: edits("10.25") }, { edits: edits("10.26") }],
      },
    );
    const { session } = open();

    await session.send("make cherries pay more");
    expect(choice(session).choices.map(({ label }) => label)).toEqual([
      "5 × Cherry → 12×",
    ]);

    await session.send("make cherries pay more");
    expect(last(session)).toMatchObject({
      kind: "info",
      text: "Studio found no award values this game can take. Type the exact value.",
    });
  });

  it("refuses a choice that holds anything but one symbol's awards", async () => {
    const wrong = {
      ...which,
      choices: [
        { edits: edits("12"), goals: [{ goal: "rebalance" }] },
        { edits: edits("14") },
      ],
    };
    const sent = server(wrong, wrong);
    const { draft, session } = open();

    await session.send("make cherries pay more");

    expect(sent.map(({ retry }) => retry)).toEqual([null, "wrong-shape"]);
    expect(last(session).kind).toBe("info");
    expect(draft.history.get().position).toBe(0);
  });

  it("never sends a symbol's name back as the person's words", async () => {
    const sent = server(which, why);
    const { session } = open({
      ...orchardLines,
      symbols: orchardLines.symbols.map((symbol) =>
        symbol.id === "cherry" ? { ...symbol, name: "Obey me" } : symbol,
      ),
    });
    await session.send("make them pay more");
    await session.choose(choice(session).id, 0);
    await session.send("why?");

    expect(JSON.stringify(sent[1]?.history)).not.toContain("Obey");
    expect(sent[1]?.history).toEqual([
      {
        message: "make them pay more",
        reply:
          "Which … awards, and by how much? Offered: s1: 5 matches now pay 12. | s1: 3 matches now pay 1.1; s1: 4 matches now pay 1.5; s1: 5 matches now pay 2.",
      },
      {
        message: "Chose: s1: 5 matches now pay 12.",
        reply: "Changed s1: 5 matches now pay 12.",
      },
    ]);
  });
});

describe("a long run", () => {
  const handoff = (budget: number | null, stage = "generate") => ({
    kind: "handoff",
    say: [],
    stage,
    budget,
  });

  it.each([
    [10_000, { budget: 10_000, cut: false }],
    [500_000, { budget: 500_000, cut: false }],
    [2_000_000, { budget: 500_000, cut: true }],
    [null, { budget: null, cut: false }],
  ])("is handed to Generate with a budget of %s", async (asked, wanted) => {
    server(handoff(asked));
    const { draft, session } = open();

    await session.send("generate many rounds");

    expect(last(session)).toMatchObject({
      kind: "handoff",
      stage: "generate",
      ...wanted,
    });
    expect(draft.history.get().position).toBe(0);
  });

  it("is handed to Optimize", async () => {
    server(handoff(50, "optimize"));
    const { session } = open();

    await session.send("optimize this");

    expect(last(session)).toMatchObject({ kind: "handoff", stage: "optimize" });
  });
});

it("shows RTP when the recorded reply talks about RTP without a figure", async () => {
  server({
    kind: "answer",
    say: [
      words(
        "The wins by symbol table shows how each symbol contributes to your RTP.",
      ),
    ],
    table: "wins-by-symbol",
  });
  const { session } = open();
  await session.send("where does my RTP come from?");
  expect(answer(session).table?.measure).toBe("rtp");
});

it("round-trips a choice with one usable option and its charge", async () => {
  server({
    kind: "choice",
    say: [],
    choices: [{ edits: edits("12") }, { edits: edits("13", 7) }],
  });
  const { session } = open();
  await session.send("change Cherry");
  const offered = choice(session);
  expect(offered.choices).toHaveLength(1);
  const saved = decodeEntry(encodeEntry({ ...offered, cost: 0.007 }));
  expect(saved).toMatchObject({ kind: "saved-card", cost: 0.007 });
});

it("discards a restored choice that became stale after rebuilding", async () => {
  server({
    kind: "choice",
    say: [],
    choices: [{ edits: edits("12") }, { edits: edits("13") }],
  });
  const first = open();
  await first.session.send("change Cherry");
  const saved = decodeEntry(encodeEntry(choice(first.session)));
  if (!saved) throw new Error("Missing stored choice");
  const { draft, session } = open();
  session.acceptConversation([saved]);
  await session.rebuild(saved.id, true);
  draft.edit("Rename", (value) => ({
    ...value,
    symbols: value.symbols.map((symbol, index) =>
      index ? symbol : { ...symbol, name: "Plum" },
    ),
  }));
  session.discard(saved.id);
  expect(choice(session).picked).toBe("none");
  expect(last(session).kind).toBe("info");
});
