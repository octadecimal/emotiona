import { createChatSurface } from "./surface";
import { bindConversation } from "./use-conversation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../../model/draft";
import { decodeLinesDraft } from "../../model/lines-draft";
import { orchardLines } from "../../model/lines-starter";
import { readPayCell } from "../../model/paytable-model";
import { draftFingerprint } from "../draft-fingerprint";
import { decodeEntry, encodeEntry } from "./conversation-codec";
import { loadConversation, saveConversation } from "./conversation-store";
import { deleteConversation, pruneConversations } from "./conversation-storage";
import type { ProposalDisplay } from "./proposal-view";
import { createChatSession } from "./session";
import type { Entry } from "./session";

const now = Date.UTC(2026, 5, 15);
const day = 24 * 60 * 60 * 1000;
const scope = { owner: "one", draft: "tab", game: "orchard" };
const key = "emotiona:chat-history:one:orchard";
const message = (id: number, text: string): Entry => ({
  kind: "user",
  id,
  text,
});
const pending = {
  kind: "saved-card",
  id: 3,
  title: "Cherry award",
  base: draftFingerprint(orchardLines),
  reply: {
    kind: "goals",
    say: [],
    goals: [
      {
        goal: "awards",
        edits: [{ symbol: "s1", count: 5, award: "12", mode: null }],
      },
    ],
  },
  refs: [["s1", "cherry"]],
  reasons: [],
  summary: "Set an award",
  cost: 0.029,
} as const satisfies Entry;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("conversation storage", () => {
  it("isolates accounts and tabs, and the last snapshot wins without merging", () => {
    saveConversation(scope, [message(1, "Conversation in first tab")], now);
    const first = loadConversation(scope, now);
    expect(first?.entries).toEqual([message(1, "Conversation in first tab")]);
    expect(loadConversation({ ...scope, owner: "two" }, now)).toBeUndefined();
    const second = [message(1, "Conversation in second tab")];
    saveConversation(scope, second, now);
    expect(loadConversation(scope, now)?.entries).toEqual(second);
    expect(first?.entries).toEqual([message(1, "Conversation in first tab")]);
    deleteConversation(scope.owner, scope.game);
    saveConversation(scope, second, now);
    expect(loadConversation(scope, now)).toBeUndefined();
  });

  it("remembers only the restored draft's own tab conversation", () => {
    const unsaved = { ...scope, game: undefined };
    const entries = [message(1, "Unsaved")];
    saveConversation(unsaved, entries, now);
    expect(localStorage.length).toBe(0);
    expect(
      loadConversation({ ...unsaved, draft: "another" }, now),
    ).toBeUndefined();
    expect(loadConversation(unsaved, now)?.entries).toEqual(entries);
  });

  it("discards damaged records and drops a damaged card without losing the others", () => {
    localStorage.setItem(key, "bad JSON");
    expect(loadConversation(scope, now)).toBeUndefined();
    const valid = encodeEntry(message(2, "valid"));
    const cost = "not a number";
    localStorage.setItem(
      key,
      JSON.stringify({
        version: 1,
        used: now,
        entries: [
          { id: 1, cost, body: { kind: "user", text: "invalid", told: null } },
          valid,
          encodeEntry(pending),
        ],
      }),
    );
    expect(loadConversation(scope, now)?.entries).toEqual([
      message(2, "valid"),
      pending,
    ]);
  });

  it("keeps only the twenty recent games and expires each thirty days after use", () => {
    for (let index = 0; index < 21; index++) {
      saveConversation(
        { ...scope, game: String(index) },
        [message(1, "stored")],
        now + index,
      );
    }
    expect(localStorage.length).toBe(20);
    expect(loadConversation({ ...scope, game: "0" }, now + 24)).toBeUndefined();
    expect(
      loadConversation({ ...scope, game: "20" }, now + day)?.entries,
    ).toHaveLength(1);
    pruneConversations(scope.owner, now + 30 * day + 24);
    expect(localStorage.length).toBe(1);
    pruneConversations(scope.owner, now + 31 * day);
    expect(localStorage.length).toBe(0);
  });

  it("trims older exchanges and keeps waiting cards", () => {
    const old = [
      message(1, "a".repeat(45_000)),
      message(2, "b".repeat(45_000)),
      pending,
    ];
    const recent = message(4, "Newest");
    saveConversation(scope, [...old, recent], now);
    expect(loadConversation(scope, now)?.entries).toEqual([
      old[1],
      pending,
      recent,
    ]);
  });

  it("silently tolerates blocked reads or a quota error on writes", () => {
    const spy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Full", "QuotaExceededError");
      });
    expect(() =>
      saveConversation(scope, [message(1, "In memory")], now),
    ).not.toThrow();
    expect(spy).toHaveBeenCalled();
    expect(loadConversation(scope, now)).toBeUndefined();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    expect(loadConversation(scope, now)).toBeUndefined();
  });

  it("keeps a failure and its charge without retaining credentials, source selection or retry", () => {
    const failure: Entry = {
      kind: "info",
      id: 1,
      text: "Could not answer",
      cost: 0.025,
      again: "sk-or-sample-key code=sample-code https://signin.example",
      failure: {
        error: "no-credit",
        resetsAt: null,
        route: {
          source: "openrouter",
          model: "test-provider/test-model",
          free: false,
          privateOnly: false,
          connections: 1,
        },
      },
    };
    saveConversation(scope, [failure], now);
    const raw = localStorage.getItem(key) ?? "";
    for (const marker of [
      "sk-or-sample-key",
      "sample-code",
      "signin.example",
      "test-provider/test-model",
      '"route"',
      '"source"',
      '"again"',
    ])
      expect(raw).not.toContain(marker);
    const entry = loadConversation(scope, now)?.entries[0];
    expect(entry).toMatchObject({ kind: "info", cost: 0.025 });
    expect(entry).not.toHaveProperty("again");
  });
});

describe("rebuilding a stored proposal", () => {
  it("checks the fingerprint and computes a candidate before Apply", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 500 }),
    );
    const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
    const session = createChatSession(draft, () => "Orchard");
    const old = { ...pending, base: "0000000000000000" };
    session.acceptConversation([old]);
    await session.rebuild(old.id, true);
    session.apply(old.id);
    expect(session.entries.get()).toEqual([old]);
    expect(draft.revision.get().value).toBe(orchardLines);
    await session.rebuild(old.id);
    expect(session.entries.get()[0]).toMatchObject({
      kind: "proposal",
      cost: 0.029,
    });
    expect(
      readPayCell(draft.revision.get().value, { symbolId: "cherry", count: 5 })
        .amount,
    ).not.toBe("12");
    session.apply(old.id);
    expect(
      readPayCell(draft.revision.get().value, { symbolId: "cherry", count: 5 })
        .amount,
    ).toBe("12");
    expect(session.spent()).toBe(0.029);
  });

  it("keeps the proposal's display rows and rejects executable locations in them", () => {
    const display: ProposalDisplay = {
      figures: {
        estimate: false,
        feasible: null,
        targets: null,
        natural: [{ label: "Natural RTP", before: "11.60%", after: "12.00%" }],
      },
      place: "paytable",
      what: "one award",
      changes: [{ name: "5 × Cherry", before: "1×", after: "12×" }],
      notes: [],
      kept: null,
      rules: [],
      warnings: [],
    };
    const stored = { ...pending, display };
    const encoded = encodeEntry(stored);
    expect(decodeEntry(encoded)).toEqual(stored);
    expect(
      decodeEntry({
        ...encoded,
        body: {
          ...encoded?.body,
          display: {
            ...display,
            changes: [{ ...display.changes[0], point: { kind: "award" } }],
          },
        },
      }),
    ).toBeUndefined();
  });

  it("rejects an executable candidate or malformed goal supplied from storage", () => {
    const valid = encodeEntry(pending);
    expect(decodeEntry(valid)).toEqual(pending);
    expect(
      decodeEntry({
        ...valid,
        body: { ...valid?.body, candidate: orchardLines },
      }),
    ).toBeUndefined();
    expect(
      decodeEntry({
        ...valid,
        body: {
          ...valid?.body,
          reply: {
            ...pending.reply,
            goals: [
              {
                goal: "awards",
                edits: [
                  {
                    symbol: "s1",
                    count: 5,
                    mode: null,
                    award: "without limit",
                  },
                ],
              },
            ],
          },
        },
      }),
    ).toBeUndefined();
  });
});

it("keeps another draft's tab history when a saved game is saved as a copy", () => {
  const surface = createChatSurface();
  const session = createChatSession(
    createStudioDraft(orchardLines, decodeLinesDraft, "base"),
    () => "Orchard",
  );
  const unsaved = { ...scope, draft: "another-draft", game: undefined };
  saveConversation(unsaved, [message(1, "Other draft")]);
  surface.conversationScope.set(scope);
  const stop = bindConversation(session, surface);
  try {
    session.tell("Copied conversation");
    const copy = { ...scope, game: "copy" };
    surface.conversationScope.set(copy);
    expect(loadConversation(copy)?.entries).toMatchObject([
      { text: "Copied conversation" },
    ]);
    expect(loadConversation(unsaved)?.entries).toEqual([
      message(1, "Other draft"),
    ]);
  } finally {
    stop();
    session.dispose();
  }
});
