import { afterEach, describe, expect, it, vi } from "vitest";
import { orchardFreeSpins } from "../../model/orchard-free-spins";
import { overrideSection } from "../../model/mode-overrides";
import { createStudioDraft } from "../../model/draft";
import { decodeLinesDraft } from "../../model/lines-draft";
import type { LinesDraft } from "../../model/lines-draft";
import { orchardLines } from "../../model/lines-starter";
import { editPay, readPayCell } from "../../model/paytable-model";
import { changedOf, previewOf } from "../../model/proposal-preview";
import { proposeGoals } from "../proposal";
import { createChatSession } from "./session";
import type { Entry, ProposalEntry } from "./session";

const goals = (...list: unknown[]) => ({ kind: "goals", say: [], goals: list });
const back = goals(
  { goal: "rtp", rtp: "96" },
  { goal: "volatility", volatility: "more" },
);
const medium = goals(
  { goal: "volatility", volatility: "medium" },
  { goal: "rtp", rtp: "94" },
);

const answered = (reply: unknown) => ({
  version: 1,
  status: "reply",
  source: "recorded",
  reply: JSON.stringify({ reply }),
  model: null,
  cost: null,
});

/** Chat answers in turn. Feasibility and warning checks find nothing wrong. */
function server(...bodies: unknown[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      if (path === "/api/studio/chat")
        return Promise.resolve(Response.json(bodies.shift()));
      const body = typeof init?.body === "string" ? init.body : "";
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

function open() {
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  const session = createChatSession(draft, () => "Orchard");
  return { draft, session };
}

function card(entries: readonly Entry[], at = -1): ProposalEntry {
  const entry = entries.at(at);
  if (entry?.kind !== "proposal") throw new Error(`Not a proposal: ${at}`);
  return entry;
}

const five = (draft: LinesDraft) =>
  readPayCell(draft, { symbolId: "cherry", count: 5 }).amount;

/** An edit from somewhere else, such as the inspector. */
const otherEdit = (draft: ReturnType<typeof open>["draft"]) =>
  draft.edit("Inspector", (value) =>
    editPay(
      value,
      { symbolId: "bell", count: 5 },
      {
        policy: "Locked",
        amount: "77",
        increment: "",
        min: "",
        max: "",
        preference: "amount",
      },
    ),
  );

afterEach(() => vi.unstubAllGlobals());

describe("goals", () => {
  it("wait as a proposal that changes nothing until applied", async () => {
    server(answered(back));
    const { draft, session } = open();
    const opened = draft.revision.get();

    await session.send("bring it back to 96% and make it more volatile");

    const waiting = card(session.entries.get());
    expect(waiting.status).toBe("waiting");
    expect(waiting.title).toBe("More volatile, 96% RTP");
    expect(draft.revision.get()).toBe(opened);

    session.apply(waiting.id);

    expect(draft.history.get().position).toBe(1);
    expect(draft.revision.get().value).toEqual(waiting.proposal.candidate);
    expect(card(session.entries.get()).status).toBe("applied");
    expect(changedOf(draft).get()?.revision).toBe(draft.revision.get().id);
    draft.undo();
    expect(draft.revision.get()).toBe(opened);
  });

  it("are not applied after an edit, until Studio recalculates", async () => {
    server(answered(medium));
    const { draft, session } = open();
    await session.send("target 94% RTP with medium volatility");
    const waiting = card(session.entries.get());

    otherEdit(draft);
    session.apply(waiting.id);
    expect(draft.history.get().position).toBe(1);
    expect(card(session.entries.get()).status).toBe("waiting");

    await session.recalculate(waiting.id);
    expect(card(session.entries.get(), -2).status).toBe("replaced");
    session.apply(card(session.entries.get()).id);
    expect(draft.history.get().position).toBe(2);
    expect(
      readPayCell(draft.revision.get().value, { symbolId: "bell", count: 5 })
        .amount,
    ).toBe("77");
  });

  it("drop a rebalance that Recalculate no longer needs", async () => {
    server(answered(goals({ goal: "rtp", rtp: "94" })));
    const answer = fetch;
    let cannotPay = true;
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
      if (!cannotPay || path === "/api/studio/chat") return answer(path, init);
      const body = typeof init?.body === "string" ? init.body : "";
      if (body.includes('"checkExactPayouts":true')) {
        cannotPay = false;
        return Promise.resolve(
          Response.json({
            exactPayoutEvidence: [{ method: "impossible", payout: "1000000" }],
          }),
        );
      }
      return Promise.resolve(
        Response.json({
          support: { method: "enumerated" },
          assessment: {
            blockers: [{ code: "impossible-payout", payout: "1000000" }],
            coverageGaps: [],
            export: "blocked",
          },
          planHash: null,
        }),
      );
    });
    const { draft, session } = open();
    await session.send("target 94% RTP");
    const first = card(session.entries.get());
    expect(first.proposal.rebalanceReason).toMatch(/can't pay/u);

    otherEdit(draft);
    await session.recalculate(first.id);

    const { proposal } = card(session.entries.get());
    expect(proposal.rebalanceReason).toBeNull();
    expect(proposal.goals).not.toContainEqual({ goal: "rebalance" });
  });

  it("keep their name when Studio recalculates", async () => {
    server(answered(back));
    const { draft, session } = open();
    await session.send("back to 96% and more volatile");
    const waiting = card(session.entries.get());

    otherEdit(draft);
    await session.recalculate(waiting.id);
    const next = card(session.entries.get());
    expect(next.id).not.toBe(waiting.id);
    expect(next.title).toBe(waiting.title);
    expect(next.proposal.impliedRebalance).toBe(true);
  });

  it("keep their card when Studio can no longer meet the goals", async () => {
    server(answered(medium));
    const { draft, session } = open();
    await session.send("target 94% RTP with medium volatility");
    const waiting = card(session.entries.get());

    otherEdit(draft);
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    await session.recalculate(waiting.id);

    expect(card(session.entries.get(), -2)).toMatchObject({
      id: waiting.id,
      status: "waiting",
      recalculating: false,
    });
    expect(session.entries.get().at(-1)).toMatchObject({
      kind: "info",
      text: "Studio could not check feasibility. Try again.",
    });
  });

  it("are current again once the other change is undone", async () => {
    server(answered(back));
    const { draft, session } = open();
    await session.send("back to 96% and more volatile");
    const waiting = card(session.entries.get());

    otherEdit(draft);
    draft.undo();
    session.apply(waiting.id);

    expect(card(session.entries.get()).status).toBe("applied");
  });

  it("never apply over an unapplied inspector edit", async () => {
    server(answered(back));
    const { draft, session } = open();
    await session.send("back to 96% and more volatile");
    draft.setPending(true);

    session.apply(card(session.entries.get()).id);

    expect(draft.history.get().position).toBe(0);
    expect(draft.pending.get()).toBe(true);
  });

  it("can still be applied when the source stops answering", async () => {
    server(answered(back), {
      version: 1,
      status: "error",
      error: "not-connected",
      resetsAt: null,
    });
    const { draft, session } = open();
    await session.send("back to 96% and more volatile");
    const waiting = card(session.entries.get());
    await session.send("and again");

    session.apply(waiting.id);

    expect(draft.history.get().position).toBe(1);
  });

  it("say why there is nothing to propose", async () => {
    server(
      answered(goals({ goal: "symbol-enabled", symbol: "s1", enabled: true })),
    );
    const { session } = open();

    await session.send("turn cherry on");

    expect(session.entries.get().at(-1)).toMatchObject({
      kind: "info",
      text: "The game already matches what you asked for.",
    });
  });
});

describe("preview", () => {
  it("shows the proposal without touching the draft or its history", async () => {
    server(answered(back));
    const { draft, session } = open();
    await session.send("back to 96% and more volatile");
    const opened = draft.revision.get();
    const waiting = card(session.entries.get());

    session.togglePreview(waiting.id);

    expect(previewOf(draft).get()).toMatchObject({
      id: waiting.id,
      stale: false,
    });
    expect(previewOf(draft).get()?.awards.length).toBeGreaterThan(0);
    expect(draft.revision.get()).toBe(opened);
    expect(draft.history.get().position).toBe(0);
    expect(draft.dirty.get()).toBe(false);

    otherEdit(draft);
    expect(previewOf(draft).get()?.stale).toBe(true);

    await previewOf(draft).get()?.recalculate();
    expect(previewOf(draft).get()).toMatchObject({
      id: card(session.entries.get()).id,
      stale: false,
    });

    previewOf(draft).get()?.end();
    expect(previewOf(draft).get()).toBeNull();
    expect(five(draft.revision.get().value)).toBe("1");
  });

  it("has none for a change only to the reels", async () => {
    server();
    const { draft, session } = open();
    await session.rebalance();
    const first = card(session.entries.get());
    session.togglePreview(first.id);

    draft.edit("Lock every award", (value) =>
      value.awards.reduce(
        (next, { symbolId, count, multiplier }) =>
          editPay(
            next,
            { symbolId, count },
            {
              policy: "Locked",
              amount: multiplier,
              increment: "",
              min: "",
              max: "",
              preference: "amount",
            },
          ),
        value,
      ),
    );
    await session.recalculate(first.id);

    const second = card(session.entries.get());
    expect(second.proposal).toMatchObject({
      awards: [],
      targetsChanged: false,
    });
    expect(second.proposal.reels.length).toBeGreaterThan(0);
    expect(previewOf(draft).get()).toBeNull();
    session.togglePreview(second.id);
    expect(previewOf(draft).get()).toBeNull();
  });

  it("adds no rule lines to a plain rebalance", async () => {
    server();
    const { session } = open();
    await session.rebalance();
    expect(card(session.entries.get()).details.rules).toEqual([]);
  });

  it.each(["apply", "discard", "newChat", "dispose"] as const)(
    "ends on %s",
    async (end) => {
      server(answered(back));
      const { draft, session } = open();
      await session.send("back to 96% and more volatile");
      const { id } = card(session.entries.get());
      session.togglePreview(id);

      session[end](id);

      expect(previewOf(draft).get()).toBeNull();
    },
  );
});

describe("recalculating a previewed proposal", () => {
  /** A preview, an edit that makes it stale, and Recalculate on its way. */
  async function underWay(...bodies: unknown[]) {
    server(answered(back), ...bodies);
    const { draft, session } = open();
    await session.send("back to 96% and more volatile");
    const first = card(session.entries.get());
    return { draft, session, first };
  }

  it("moves the preview to the new card", async () => {
    const { draft, session, first } = await underWay();
    session.togglePreview(first.id);
    otherEdit(draft);

    await session.recalculate(first.id);

    expect(previewOf(draft).get()?.id).toBe(card(session.entries.get()).id);
  });

  it("leaves a preview that was ended meanwhile ended", async () => {
    const { draft, session, first } = await underWay();
    session.togglePreview(first.id);
    otherEdit(draft);

    const done = session.recalculate(first.id);
    previewOf(draft).get()?.end();
    await done;

    expect(previewOf(draft).get()).toBeNull();
  });

  it("leaves a preview of another proposal where it is", async () => {
    const { draft, session, first } = await underWay(answered(medium));
    await session.send("target 94% RTP with medium volatility");
    const second = card(session.entries.get());
    session.togglePreview(first.id);
    otherEdit(draft);

    const done = session.recalculate(first.id);
    session.togglePreview(second.id);
    await done;

    expect(previewOf(draft).get()?.id).toBe(second.id);
  });
});

/** An exact-looking edit that waits, as a question is not the fixed form. */
const fives = (...symbols: [string, string][]) => ({
  kind: "edit",
  edits: symbols.map(([symbol, award]) => ({
    symbol,
    count: 5,
    award,
    mode: null,
  })),
});

const bounded = () =>
  editPay(
    orchardLines,
    { symbolId: "cherry", count: 5 },
    {
      policy: "Bounded",
      amount: "1",
      increment: "",
      min: "1",
      max: "2",
      preference: "amount",
    },
  );

const locked = {
  name: "5 × Cherry",
  before: null,
  after: "1× · locked",
  point: {
    kind: "award",
    modeId: "base",
    symbolId: "cherry",
    count: 5,
    to: "1×",
  },
};

describe("a proposal that only locks", () => {
  it("names the award, lists it and locks it on Apply", async () => {
    server(answered(fives(["s1", "1"])));
    const { draft, session } = open();
    await session.send("make 5 cherries pay 1x?");
    const waiting = card(session.entries.get());

    expect(waiting.title).toBe("Lock 5 × Cherry at 1×");
    expect(waiting.proposal.label).toBe("Chat: lock 5 × Cherry at 1×");
    expect(waiting.details.what).toBe("1 award locked");
    expect(waiting.details.awards).toEqual([locked]);

    session.togglePreview(waiting.id);
    expect(previewOf(draft).get()?.awards).toMatchObject([
      { before: "1", after: "1" },
    ]);

    session.apply(waiting.id);
    expect(
      readPayCell(draft.revision.get().value, { symbolId: "cherry", count: 5 }),
    ).toMatchObject({ policy: "Locked", amount: "1" });
    expect(changedOf(draft).get()?.awards.size).toBe(1);
  });

  it("counts several", async () => {
    server(answered(fives(["s1", "1"], ["s2", "2"])));
    const { session } = open();
    await session.send("cherry and lemon five?");
    const waiting = card(session.entries.get());

    expect(waiting.title).toBe("Lock 2 awards");
    expect(waiting.details.what).toBe("2 awards locked");
  });

  it("counts beside the awards whose values change", async () => {
    server(answered(fives(["s1", "1"], ["s2", "3"])));
    const { session } = open();
    await session.send("cherry and lemon five?");
    const waiting = card(session.entries.get());

    expect(waiting.title).toBe("Change 2 awards");
    expect(waiting.details.what).toBe("1 paytable award, 1 award locked");
  });

  it("says a rule is replaced when no reason already does", async () => {
    const sentence = "This replaces the Bounded rule on 5 × Cherry.";
    server(
      answered(fives(["s1", "1"])),
      answered(
        goals(
          {
            goal: "awards",
            edits: [{ symbol: "s1", count: 5, award: "1", mode: null }],
          },
          { goal: "symbol-rename", symbol: "s2", name: "Lime" },
        ),
      ),
    );
    const draft = createStudioDraft(bounded(), decodeLinesDraft, "base");
    const session = createChatSession(draft, () => "Orchard");

    await session.send("make 5 cherries pay 1x?");
    const exact = card(session.entries.get());
    expect(exact.reasons).toContain(sentence);
    expect(exact.details.rules).toEqual([]);

    await session.send("lock cherry and rename lemon to Lime");
    const combined = card(session.entries.get());
    expect(combined.details.rules).toEqual([sentence]);
  });

  it("says an award with no value is turned on, also after Recalculate", async () => {
    const sentence = "2 × Cherry pays nothing now. This turns the award on.";
    server(
      answered(
        goals(
          {
            goal: "awards",
            edits: [{ symbol: "s1", count: 2, award: "1", mode: null }],
          },
          { goal: "symbol-rename", symbol: "s2", name: "Lime" },
        ),
      ),
    );
    const { draft, session } = open();
    await session.send("pay two cherries and rename lemon to Lime");
    const first = card(session.entries.get());
    expect(first.details.rules).toEqual([sentence]);

    otherEdit(draft);
    await session.recalculate(first.id);
    expect(card(session.entries.get()).details.rules).toEqual([sentence]);
  });

  it("names the mode of each replaced rule", async () => {
    const own = overrideSection(
      decodeLinesDraft(
        editPay(
          orchardFreeSpins,
          { symbolId: "cherry", count: 5 },
          {
            policy: "Bounded",
            amount: "1",
            increment: "",
            min: "1",
            max: "2",
            preference: "amount",
          },
        ),
      ),
      orchardFreeSpins.freeSpins!.modeId,
      "paytable",
    );
    const cherry = (mode: "free-spins" | null) => ({
      symbol: "s1",
      count: 5,
      award: "1",
      mode,
    });
    const edits = [cherry(null), cherry("free-spins")];
    const sentences = [
      "This replaces the Bounded rule on 5 × Cherry.",
      "This replaces the Bounded rule on Free Spins: 5 × Cherry.",
    ];
    server(
      answered({ kind: "edit", edits }),
      answered(
        goals(
          { goal: "awards", edits },
          { goal: "symbol-rename", symbol: "s2", name: "Lime" },
        ),
      ),
    );
    const draft = createStudioDraft(own, decodeLinesDraft, "base");
    const session = createChatSession(draft, () => "Orchard");

    await session.send("5 cherries in both modes pay 1x?");
    const exact = card(session.entries.get());
    expect(exact.reasons).toEqual(expect.arrayContaining(sentences));
    expect(exact.details.rules).toEqual([]);

    await session.send("lock those and rename lemon to Lime");
    expect(card(session.entries.get()).details.rules).toEqual(sentences);
  });

  it("is nothing to propose when the award is already locked there", async () => {
    server(
      answered(
        goals(
          {
            goal: "awards",
            edits: [{ symbol: "s1", count: 5, award: "1", mode: null }],
          },
          { goal: "rtp", rtp: "96" },
        ),
      ),
    );
    const held = editPay(
      orchardLines,
      { symbolId: "cherry", count: 5 },
      {
        policy: "Locked",
        amount: "1",
        increment: "",
        min: "",
        max: "",
        preference: "amount",
      },
    );
    const outcome = await proposeGoals(
      held,
      [
        {
          goal: "awards",
          edits: [{ symbol: "s1", count: 5, award: "1", mode: null }],
        },
      ],
      new Map([["s1", "cherry"]]),
    );
    expect(outcome.kind).toBe("unchanged");
  });
});

describe("rebalance", () => {
  it("proposes without asking the model", async () => {
    server();
    const { draft, session } = open();

    await session.rebalance();

    const waiting = card(session.entries.get());
    expect(waiting.title).toBe("Rebalance to 96%");
    expect(waiting.proposal.label).toBe("Chat: rebalance to 96%");
    expect(draft.history.get().position).toBe(0);
    expect(session.entries.get()[0]).toMatchObject({
      kind: "user",
      text: "Rebalance to 96%",
    });
  });
});
