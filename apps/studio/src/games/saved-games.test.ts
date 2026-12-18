import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGamesClient } from "./client";
import { SaveController } from "./save-controller";
import { bindSaveLifecycle } from "./save-lifecycle";
import examples from "../../../../docs/solar-ridge/service/examples.json";
import {
  applyEditor,
  cancelEditor,
  createFixedDraft,
  decodeFixedDraft,
  discardFixedDraft,
  encodeFixedDraft,
  inspectEditor,
  openEditor,
  updateEditor,
} from "./fixed-draft";
import { editPayoutOdds } from "../targets/payout-draft";
import { parseRunSpec } from "../targets/service";
import { createSymbolStarter } from "../symbols/starter";
import { decodeSavedSymbolDraft } from "./symbol-draft";
import reelExamples from "../../../../docs/reel-strips/v3/examples.json";
import { hashReelRun } from "../reels/draft/identity";
import { openReelDraft } from "../reels/draft/draft";
import { readReelRunSpec } from "../reels/draft/wire";

const A = "2feb45a0-513c-412f-8e22-2f7f30c5eff2";
const B = "b6a6979d-9bdc-46aa-9f31-3f7f7a4c1745";
const RUN = "6d21c630-6bef-47cc-a478-c4bbc1a8c7ad";
const VARIANT = "5eee67d1-df9b-491a-85c0-251d5fbb7e61";
const CONTEXT = "a".repeat(43);
const OTHER_CONTEXT = "b".repeat(43);
const OPERATOR = "test";
const spec = parseRunSpec({
  seed: 48291,
  budget: 110000,
  poolSize: 100000,
  rtpPercent: 96,
  hitPercent: 30,
  volatility: "medium",
  quotas: { mode: "fitted" },
  thresholds: [
    0.7760000000000001, 0.87, 0.931, 0.969, 0.986, 0.995, 0.9986, 0.9997, 1,
  ],
});

function json(data: unknown, status = 200, headers?: HeadersInit) {
  return new Response(JSON.stringify(data), {
    status,
    ...(headers ? { headers } : {}),
  });
}

function failure(code: string, status = 409, extra = {}) {
  return json({ error: { code, message: code, path: null, ...extra } }, status);
}

function game(gameId = A, contentRevision = 1, drafts = {}, working = {}) {
  return {
    access: "owner",
    gameId,
    contentRevision,
    visibility: "private",
    visibilityRevision: 1,
    title: "Practice",
    owner: OPERATOR,
    createdAt: 2,
    savedAt: 2,
    archivedAt: null as number | null,
    hasStudioDraft: false,
    lastOpenedAt: null,
    working: {
      activeModel: "solar-ridge",
      view: "targets",
      selectedRunId: null as string | null,
      drafts,
      ...working,
    },
  };
}

function receipt(source = game()) {
  const { gameId, contentRevision, visibility, visibilityRevision } = source;
  return { gameId, contentRevision, visibility, visibilityRevision };
}

function deferred<T>() {
  let settle: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

type Operation = {
  type: string;
  gameId?: string;
  operationId?: string;
  [key: string]: unknown;
};
type Responder = (action: Operation) => Response | Promise<Response>;

function harness(
  symbolDraftVersion?: number,
  reelDraftVersion?: number,
  enableReels = reelDraftVersion !== undefined,
) {
  let stored = game();
  let accountContext = CONTEXT;
  let simulate: Responder | undefined;
  let nextId = 0;
  let copied = false;
  let createdVisibility = "private";
  const requests: Operation[] = [];
  const bodies: string[] = [];
  const receipts = new Map<string, unknown>();
  const transport = vi.fn(async (path: string, init: RequestInit) => {
    if (path === "/api/auth/me")
      return json({
        username: accountContext === CONTEXT ? OPERATOR : "another",
        role: "member",
      });
    expect(path).toBe("/api/games");
    if (init.method === "GET")
      return json({
        version: 1,
        context: accountContext,
        symbolDraftVersion,
        reelDraftVersion,
      });
    if (typeof init.body !== "string") throw new Error("Missing body");
    const envelope = JSON.parse(init.body) as {
      version: number;
      context: string;
      operation: Operation;
    };
    expect(envelope.version).toBe(1);
    const { operation } = envelope;
    requests.push(operation);
    bodies.push(init.body);
    return envelope.context !== accountContext
      ? failure("account_context_changed")
      : simulate
        ? simulate(operation)
        : server(operation);
  });
  function server(operation: Operation) {
    if (operation.operationId && receipts.has(operation.operationId))
      return json(receipts.get(operation.operationId));
    let result: unknown;
    switch (operation.type) {
      case "open":
      case "detail":
        return json(
          operation.gameId === A
            ? stored
            : {
                ...game(B, copied ? 2 : 1),
                visibility: copied ? "private" : createdVisibility,
              },
        );
      case "create":
        createdVisibility = String(operation.visibility);
        result = receipt({ ...game(B), visibility: createdVisibility });
        break;
      case "copyConflict":
        copied = true;
        result = receipt(game(B, 2));
        break;
      case "setVisibility": {
        if (operation.expectedVisibilityRevision !== stored.visibilityRevision)
          return failure("game_audience_changed", 409, {
            audience: {
              visibility: stored.visibility,
              visibilityRevision: stored.visibilityRevision,
            },
          });
        if (
          operation.visibility === "public" &&
          operation.expectedContentRevision !== stored.contentRevision
        )
          return failure("game_revision_conflict");
        stored = {
          ...stored,
          visibility: String(operation.visibility),
          visibilityRevision: stored.visibilityRevision + 1,
        };
        result = receipt(stored);
        break;
      }
      default: {
        if (operation.expectedContentRevision !== stored.contentRevision)
          return failure("game_revision_conflict");
        if (
          operation.type === "appendRun" ||
          operation.type === "replaceSwaps"
        ) {
          const audience = operation.expectedAudience as {
            visibility?: unknown;
            visibilityRevision?: unknown;
          };
          if (
            audience.visibility !== stored.visibility ||
            audience.visibilityRevision !== stored.visibilityRevision
          )
            return failure("game_audience_changed", 409, {
              audience: {
                visibility: stored.visibility,
                visibilityRevision: stored.visibilityRevision,
              },
            });
        }
        if (operation.type === "saveDraft") {
          stored.working.drafts = {
            ...stored.working.drafts,
            [String(operation.model)]: operation.draft,
          };
        }
        if (operation.type === "setSelection") {
          stored.working = {
            ...stored.working,
            activeModel: String(operation.activeModel),
            view: String(operation.view),
            selectedRunId:
              typeof operation.selectedRunId === "string"
                ? operation.selectedRunId
                : null,
          };
        }
        stored.contentRevision += 1;
        result = receipt(stored);
      }
    }
    if (operation.operationId) receipts.set(operation.operationId, result);
    return json(result);
  }
  const client = createGamesClient(transport, {
    reels: enableReels,
  });
  const controller = new SaveController(client, {
    initialSpec: spec,
    id: () => `op-${++nextId}`,
    debounceMs: 100,
    maxWaitMs: 300,
  });
  return {
    controller,
    client,
    requests,
    bodies,
    server,
    transport,
    use: (response: Responder | undefined) => {
      simulate = response;
    },
    otherAccount: () => {
      accountContext = OTHER_CONTEXT;
    },
    get stored() {
      return stored;
    },
    set stored(value) {
      stored = value;
    },
  };
}

function edit(seed: string) {
  const draft = createFixedDraft(spec);
  return { ...draft, targets: { ...draft.targets, seed } };
}

it("persists the active symbol model only when the service advertises it", async () => {
  const supported = harness(1);
  await supported.controller.open(OPERATOR, A);
  expect(
    supported.controller.select({
      activeModel: "symbols",
      view: "targets",
      selectedRunId: null,
    }),
  ).toBe(true);
  expect(await supported.controller.flush()).toBe(true);
  expect(supported.stored.working.activeModel).toBe("symbols");
  const fallback = harness();
  await fallback.controller.open(OPERATOR, A);
  expect(
    fallback.controller.select({
      activeModel: "symbols",
      view: "targets",
      selectedRunId: null,
    }),
  ).toBe(false);
});

it("coalesces successive symbol edits without losing either model's draft", async () => {
  const h = harness(1);
  await h.controller.open(OPERATOR, A);
  const draft = createSymbolStarter();
  const pending = {
    ...draft,
    mode: "any-pays" as const,
    symbols: draft.symbols.map((symbol, index) =>
      index === 0
        ? {
            ...symbol,
            tiers: {
              ...symbol.tiers,
              "any-pays": symbol.tiers["any-pays"].map((tier) => ({
                ...tier,
                award: "2.",
              })),
            },
          }
        : symbol,
    ),
  };
  expect(h.controller.updateDraft(edit("first"))).toBe(true);
  expect(
    h.controller.updateSymbolDraft({ draft, editor: null, modified: false }),
  ).toBe(true);
  expect(
    h.controller.updateSymbolDraft({ draft, editor: pending, modified: false }),
  ).toBe(true);
  expect(h.controller.updateDraft(edit("last"))).toBe(true);
  expect(await h.controller.flush()).toBe(true);
  const writes = h.requests.filter(
    (operation) => operation.type === "saveDraft",
  );
  expect(writes.map((operation) => operation.model)).toEqual([
    "solar-ridge",
    "symbols",
    "solar-ridge",
  ]);
  expect(writes[1]?.draft).toEqual({
    version: 1,
    draft,
    editor: pending,
    modified: false,
  });
  expect(await h.controller.open(OPERATOR, A)).toBe(true);
  expect(h.controller.getSnapshot()).toMatchObject({
    draft: { targets: { seed: "last" } },
    symbolDraft: { draft, editor: pending, modified: false },
  });
});

it("preserves a newer symbol draft while updating fixed settings", async () => {
  const h = harness(1);
  const opaque = { version: 8, unsupported: { rules: [1, 2] } };
  h.stored = game(A, 2, { symbols: opaque });
  await h.controller.open(OPERATOR, A);
  expect(h.controller.getSnapshot()).toMatchObject({
    editable: true,
    symbolDraftStatus: "unsupported",
  });
  expect(
    h.controller.updateSymbolDraft({
      draft: createSymbolStarter(),
      editor: null,
      modified: false,
    }),
  ).toBe(false);
  expect(h.controller.updateDraft(edit("390"))).toBe(true);
  expect(await h.controller.flush()).toBe(true);
  expect(h.stored.working.drafts).toMatchObject({ symbols: opaque });
  expect(
    h.requests
      .filter((operation) => operation.type === "saveDraft")
      .map((operation) => operation.model),
  ).toEqual(["solar-ridge"]);
});

it("recovers a stale symbol draft while keeping an opaque fixed draft in the private copy", async () => {
  const h = harness(1);
  const opaque = { version: 23, unsupported: "future fixed settings" };
  h.stored = game(A, 1, { "solar-ridge": opaque }, { activeModel: "symbols" });
  await h.controller.open(OPERATOR, A);
  const symbolDraft = {
    draft: { ...createSymbolStarter(), seed: "17." },
    editor: null,
    modified: true,
  };
  expect(h.controller.updateSymbolDraft(symbolDraft)).toBe(true);
  h.stored.contentRevision = 2;
  expect(await h.controller.flush()).toBe(false);
  expect(h.controller.getSnapshot()).toMatchObject({
    issue: { kind: "content-conflict" },
  });
  const encoded = { version: 1, ...symbolDraft };
  h.use((operation) =>
    operation.type === "open" && operation.gameId === B
      ? json(
          game(
            B,
            2,
            { "solar-ridge": opaque, symbols: encoded },
            { activeModel: "symbols" },
          ),
        )
      : h.server(operation),
  );
  expect(await h.controller.copyConflict()).toBe(true);
  expect(
    h.requests.find((operation) => operation.type === "copyConflict"),
  ).toMatchObject({
    baseContentRevision: 1,
    changes: [{ type: "saveDraft", model: "symbols", draft: encoded }],
  });
  expect(h.controller.getSnapshot()).toMatchObject({
    game: { gameId: B, visibility: "private" },
    draftStatus: "unsupported",
    symbolDraft,
  });
});

it("rejects a structurally invalid symbol draft without accepting it as saved", async () => {
  const h = harness(1);
  await h.controller.open(OPERATOR, A);
  const draft = createSymbolStarter();
  const duplicate = {
    ...draft,
    symbols: [...draft.symbols, draft.symbols[0]!],
  };
  const variant = {
    ...draft,
    quotas: { mode: "explicit" as const, counts: [{ key: "2/2", count: "1" }] },
  };
  for (const invalid of [
    duplicate,
    variant,
    { ...draft, seed: "x".repeat(64_000) },
  ]) {
    const malformed = { draft: invalid, editor: null, modified: true };
    expect(decodeSavedSymbolDraft({ version: 1, ...malformed }).status).toBe(
      "corrupt",
    );
    expect(h.controller.updateSymbolDraft(malformed)).toBe(false);
  }
  expect(h.requests.map((request) => request.type)).toEqual(["open"]);
});

describe("fixed draft", () => {
  it("round-trips temporarily invalid fields, dormant counts and untouched thresholds", () => {
    const base = createFixedDraft(spec);
    const edited = {
      ...base,
      targets: {
        ...base.targets,
        seed: "",
        hitPercent: "3.",
        counts: ["--", "2.", ...base.targets.counts.slice(2)],
      },
    };
    expect(decodeFixedDraft(encodeFixedDraft(edited))).toEqual({
      status: "ready",
      draft: edited,
    });
  });

  it("restores an unfinished editor, preserves Cancel, and applies without restoring a generation permit", () => {
    const draft = createFixedDraft(spec);
    const opened = openEditor(draft);
    const changed = updateEditor(
      opened,
      editPayoutOdds(inspectEditor(opened)!, 1, "9.400001"),
    );
    const restored = decodeFixedDraft(encodeFixedDraft(changed));
    expect(restored.status).toBe("ready");
    if (restored.status !== "ready") throw new Error("Missing restored editor");
    expect(inspectEditor(restored.draft)?.planning.status).toBe("idle");
    expect(cancelEditor(restored.draft)).toEqual(draft);
    expect(applyEditor(restored.draft)?.targets.thresholds[1]).toBe(
      spec.thresholds[1],
    );
    expect(
      discardFixedDraft(restored.draft, { ...spec, seed: 12 }).targets.seed,
    ).toBe("12");
  });

  it("rejects an editor opening that disagrees with its pending Targets", () => {
    const encoded = encodeFixedDraft(openEditor(createFixedDraft(spec)));
    expect(
      decodeFixedDraft({
        ...encoded,
        editor: { ...encoded.editor, opening: { ...spec, seed: 17 } },
      }),
    ).toEqual({ status: "corrupt" });
  });

  it("classifies corrupt and newer data without replacing it", () => {
    expect(decodeFixedDraft({ version: 2 })).toEqual({ status: "unsupported" });
    expect(decodeFixedDraft({ version: 1, targets: {} })).toEqual({
      status: "corrupt",
    });
  });
});

describe("owned game autosave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps a failed switch on the old game, saves nothing while loading, and retries the switch", async () => {
    const h = harness();
    expect(await h.controller.open(OPERATOR, A)).toBe(true);
    const delayed = deferred<Response>();
    h.use((op) => (op.gameId === B ? delayed.promise : h.server(op)));
    const switching = h.controller.open(OPERATOR, B);
    expect(h.controller.updateDraft(edit("7"))).toBe(false);
    delayed.settle(json({ access: "owner", gameId: B }));
    expect(await switching).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      game: { gameId: A },
    });
    expect(h.requests.map((op) => op.type)).toEqual(["open", "open"]);
    h.use(undefined);
    expect(await h.controller.retryOpen()).toBe(true);
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      game: { gameId: B },
    });
  });

  it("ignores delayed replies from an earlier opening even after A → B → A", async () => {
    const h = harness();
    const delayed = deferred<Response>();
    h.use(() => delayed.promise);
    const first = h.controller.open(OPERATOR, A);
    await vi.advanceTimersByTimeAsync(0);
    h.use(undefined);
    expect(await h.controller.open(OPERATOR, B)).toBe(true);
    expect(await h.controller.open(OPERATOR, A)).toBe(true);
    delayed.settle(json(game(A, 7)));
    expect(await first).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      game: { gameId: A, contentRevision: 1 },
    });
    expect(h.requests.every((op) => op.type === "open")).toBe(true);
  });

  it("keeps an edit made during a save dirty, coalesces typing, and bounds slider traffic", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    expect(h.controller.updateDraft(edit("12"))).toBe(true);
    const first = deferred<Response>();
    h.use(() => first.promise);
    await vi.advanceTimersByTimeAsync(100);
    const sent = h.requests.at(-1);
    for (const seed of ["13", "14", "15", "16", "17", "18"]) {
      h.controller.updateDraft(edit(seed));
      await vi.advanceTimersByTimeAsync(60);
    }
    expect(h.requests.map((op) => op.type)).toEqual(["open", "saveDraft"]);
    expect(sent?.draft).toMatchObject({ targets: { seed: "12" } });
    h.use(undefined);
    if (!sent) throw new Error("Missing first save");
    first.settle(h.server(sent));
    await vi.advanceTimersByTimeAsync(0);
    expect(await h.controller.flush()).toBe(true);
    expect(h.requests.at(-1)).toMatchObject({
      expectedContentRevision: 2,
      draft: { targets: { seed: "18" } },
    });
    expect(h.controller.getSnapshot()).toMatchObject({ saveStatus: "Saved" });
  });

  it("enforces maximum wait during continued edits and flushes immediately on blur", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    for (const seed of ["21", "22", "23", "24", "25"]) {
      h.controller.updateDraft(edit(seed));
      await vi.advanceTimersByTimeAsync(60);
    }
    expect(h.requests.filter((op) => op.type === "saveDraft")).toHaveLength(1);
    h.controller.updateDraft(edit("26"));
    await h.controller.flush();
    expect(h.requests.at(-1)?.draft).toMatchObject({ targets: { seed: "26" } });
  });

  it("honors offline retry and Retry-After, resending the identical request after a lost acknowledgement", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    h.use(() => {
      throw new TypeError("offline");
    });
    h.controller.updateDraft(edit("12"));
    expect(await h.controller.flush()).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      saveStatus: "Not saved",
    });
    h.use(() =>
      json(
        { error: { code: "service_busy", message: "Busy", path: null } },
        503,
        { "Retry-After": "2" },
      ),
    );
    expect(await h.controller.retry()).toBe(false);
    h.use((op) => {
      h.server(op);
      throw new TypeError("receipt lost");
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(await h.controller.retry()).toBe(false);
    expect(h.bodies).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(await h.controller.retry()).toBe(false);
    h.use(undefined);
    expect(await h.controller.retry()).toBe(true);
    expect(new Set(h.bodies.slice(1)).size).toBe(1);
    expect(h.stored.contentRevision).toBe(2);
  });

  it("locks dirty state on a second-tab account change and clears it when another account signs in", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    h.controller.updateDraft(edit("-"));
    h.otherAccount();
    expect(await h.controller.flush()).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({ phase: "locked" });
    expect(h.controller.getSnapshot()).not.toHaveProperty("game");
    expect(h.controller.shouldWarnOnExit()).toBe(true);
    expect(await h.controller.resume("another")).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({ phase: "welcome" });
    expect(h.controller.shouldWarnOnExit()).toBe(false);
    expect(h.stored.contentRevision).toBe(1);
  });

  it("resumes only for the same account and acknowledged revision", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    h.controller.updateDraft(edit("15"));
    h.controller.lock();
    expect(await h.controller.resume(OPERATOR)).toBe(true);
    expect(await h.controller.flush()).toBe(true);
    h.controller.updateDraft(edit("16"));
    h.controller.lock();
    h.stored.contentRevision += 1;
    expect(await h.controller.resume(OPERATOR)).toBe(true);
    expect(h.controller.getSnapshot()).toMatchObject({
      issue: { kind: "content-conflict" },
    });
    expect(await h.controller.flush()).toBe(false);
  });

  it("copies the whole ordered local version from the last acknowledged base and retries a lost copy", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    h.stored.contentRevision = 2;
    h.controller.updateDraft(edit("29"));
    h.controller.appendRun({
      type: "appendRun",
      runId: RUN,
      origin: "generated",
      spec,
    });
    expect(await h.controller.flush()).toBe(false);
    h.use((op) => {
      h.server(op);
      throw new TypeError("receipt lost");
    });
    expect(await h.controller.copyConflict("Recovery")).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      game: { gameId: A },
    });
    expect(h.requests.at(-1)).toMatchObject({
      baseContentRevision: 1,
      changes: [
        {
          type: "saveDraft",
          model: "solar-ridge",
          draft: { targets: { seed: "29" } },
        },
        { type: "appendRun", runId: RUN, origin: "generated", spec },
      ],
    });
    const copy = h.bodies.at(-1);
    h.use(undefined);
    expect(await h.controller.copyConflict("Recovery")).toBe(true);
    expect(h.bodies.at(-2)).toBe(copy);
    expect(h.controller.getSnapshot()).toMatchObject({ game: { gameId: B } });
  });

  it("requires confirmation and keeps local work until Reload latest succeeds", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    h.stored.contentRevision = 2;
    h.controller.updateDraft(edit("local"));
    expect(await h.controller.flush()).toBe(false);
    expect(await h.controller.reloadLatest(false)).toBe(false);
    h.use(() => failure("internal_error", 500));
    expect(await h.controller.reloadLatest(true)).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      draft: { targets: { seed: "local" } },
    });
    h.use(undefined);
    expect(await h.controller.reloadLatest(true)).toBe(true);
    expect(h.controller.getSnapshot()).toMatchObject({
      game: { contentRevision: 2 },
      draft: { targets: { seed: "48291" } },
    });
  });

  it("does not overwrite unfamiliar drafts or run links while saving or selecting", async () => {
    const h = harness();
    const opaque = { version: 23, raw: "unknown" };
    h.stored = game(A, 2, { future: opaque });
    h.use((op) =>
      op.type === "runs"
        ? json({
            gameId: A,
            revision: 2,
            runs: [
              {
                runId: RUN,
                ordinal: 1,
                origin: "future",
                sourceRunId: null,
                schemaVersion: 2,
                engineVersion: 2,
                kind: "future",
                fingerprint: "x",
                summary: { unknown: true },
              },
            ],
            nextOrdinal: null,
          })
        : h.server(op),
    );
    expect(await h.controller.open(OPERATOR, A)).toBe(true);
    const page = await h.client.runs(CONTEXT, A, 2);
    expect(page.runs).toEqual([
      expect.objectContaining({ runId: RUN, availability: "unavailable" }),
    ]);
    h.controller.updateDraft(edit("unfinished"));
    expect(
      h.controller.select({
        activeModel: "solar-ridge",
        view: "run",
        selectedRunId: RUN,
      }),
    ).toBe(true);
    expect(
      h.controller.replaceSwaps({
        type: "replaceSwaps",
        runId: RUN,
        swaps: [],
      }),
    ).toBe(false);
    await h.controller.flush();
    expect(h.controller.getSnapshot()).toMatchObject({
      draft: { targets: { seed: "unfinished" } },
    });
    expect(h.stored.working.drafts).toMatchObject({ future: opaque });
    expect(h.requests.map((op) => op.type)).toEqual([
      "open",
      "runs",
      "saveDraft",
      "setSelection",
    ]);
  });

  it("opens a newer fixed draft read-only and distinguishes an invalid library from an empty one", async () => {
    const h = harness();
    h.stored = game(A, 2, { "solar-ridge": { version: 23, raw: "unknown" } });
    expect(await h.controller.open(OPERATOR, A)).toBe(true);
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      draftStatus: "unsupported",
    });
    expect(h.controller.updateDraft(edit("7"))).toBe(false);
    h.use(() => json({ games: "invalid", next: null }));
    await expect(h.client.list(CONTEXT, "owned")).rejects.toThrow();
    h.use(() =>
      json({ games: [], next: null, counts: { active: 0, archived: 0 } }),
    );
    await expect(h.client.list(CONTEXT, "owned")).resolves.toEqual({
      games: [],
      next: null,
      counts: { active: 0, archived: 0 },
    });
  });

  it("saves a draft while making the game private without replacing its content revision", async () => {
    const h = harness();
    h.stored = { ...game(), visibility: "public" };
    await h.controller.open(OPERATOR, A);
    const delayed = deferred<Response>();
    h.use((op) => (op.type === "saveDraft" ? delayed.promise : h.server(op)));
    h.controller.updateDraft(edit("34"));
    const saving = h.controller.flush();
    expect(h.controller.setVisibility("private")).toBe(true);
    const draft = h.requests.at(-1);
    expect(draft?.type).toBe("saveDraft");
    if (!draft) throw new Error("Missing draft");
    delayed.settle(h.server(draft));
    await saving;
    await h.controller.flush();
    expect(h.stored).toMatchObject({
      contentRevision: 2,
      visibility: "private",
      working: { drafts: { "solar-ridge": { targets: { seed: "34" } } } },
    });
  });

  it("requires audience review when a queued private run would become public", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    const delayed = deferred<Response>();
    h.use((op) =>
      op.type === "setVisibility" ? delayed.promise : h.server(op),
    );
    expect(h.controller.setVisibility("public")).toBe(true);
    expect(
      h.controller.appendRun({
        type: "appendRun",
        runId: RUN,
        origin: "generated",
        spec,
      }),
    ).toBe(true);
    const sharing = h.requests.at(-1);
    expect(sharing?.type).toBe("setVisibility");
    if (!sharing) throw new Error("Missing visibility action");
    delayed.settle(h.server(sharing));
    expect(await h.controller.flush()).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      issue: { kind: "audience-review" },
      game: { visibility: "public" },
    });
    expect(h.requests.map((op) => op.type)).toEqual(["open", "setVisibility"]);
  });

  it("warns on exit while dirty and requires explicit discard to leave after a failure", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    h.use(() => failure("game_storage_limit", 422));
    h.controller.updateDraft(edit("43"));
    expect(h.controller.shouldWarnOnExit()).toBe(true);
    expect(await h.controller.leave()).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      draft: { targets: { seed: "43" } },
    });
    expect(await h.controller.leave(true)).toBe(true);
    expect(h.controller.shouldWarnOnExit()).toBe(false);
  });
});

describe("owner game contract edge cases", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("recognizes a copied v1 run and rejects an inconsistent kind", async () => {
    const h = harness();
    const example = examples.find((entry) => entry.name === "complete");
    if (
      !example ||
      !example.response.body.retained ||
      !example.response.body.checks
    )
      throw new Error("Missing complete run fixture");
    const fixture = example.response.body;
    const submitted = parseRunSpec(example.request.body);
    const fingerprint = "a".repeat(64);
    const raw = {
      availability: "available",
      gameId: A,
      revision: 1,
      runId: RUN,
      ordinal: 1,
      origin: "copied",
      sourceRunId: null,
      schemaVersion: 1,
      engineVersion: 1,
      kind: "pool",
      fingerprint,
      spec: submitted,
      swaps: [],
      run: fixture,
      evidence: { checks: fixture.checks, editedOrderDigest: fingerprint },
      summary: {
        poolSize: submitted.poolSize,
        retained: fixture.retained.count,
        missingSeeds: 0,
        drawBudget: submitted.budget,
        swapCount: 0,
        checks: fixture.checks,
      },
    };
    h.use(() => json(raw));
    expect(await h.client.run(CONTEXT, A, RUN, 1)).toMatchObject({
      availability: "available",
      origin: "copied",
      runId: RUN,
    });
    h.use(() => json({ ...raw, kind: "diagnostic" }));
    expect(await h.client.run(CONTEXT, A, RUN, 1)).toMatchObject({
      availability: "unavailable",
      runId: RUN,
    });
  });

  it("verifies the opening account before creating and waits for validated restore", async () => {
    const wrong = harness();
    wrong.otherAccount();
    expect(await wrong.controller.create(OPERATOR, "Must not be created")).toBe(
      false,
    );
    expect(wrong.requests).toEqual([]);
    const h = harness();
    const delayed = deferred<Response>();
    h.use((op) => (op.type === "open" ? delayed.promise : h.server(op)));
    const creating = h.controller.create(OPERATOR, "Practice");
    await vi.advanceTimersByTimeAsync(0);
    expect(h.controller.updateDraft(edit("7"))).toBe(false);
    expect(h.requests.map((op) => op.type)).toEqual(["create", "open"]);
    delayed.settle(json({ ...game(B), visibility: "public" }));
    expect(await creating).toBe(true);
    expect(h.controller.getSnapshot()).toMatchObject({
      game: { gameId: B, visibility: "public" },
      editable: true,
    });
    expect(h.requests[0]).toMatchObject({
      type: "create",
      visibility: "public",
    });
  });

  it("saves generated and variant runs, then swap and undo, in order with immutable inputs", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    const delayed = deferred<Response>();
    h.use(() => delayed.promise);
    const original = { ...spec, seed: 31 };
    expect(
      h.controller.appendRun({
        type: "appendRun",
        runId: RUN,
        origin: "generated",
        spec: original,
      }),
    ).toBe(true);
    expect(
      h.controller.appendRun({
        type: "appendRun",
        runId: VARIANT,
        origin: "variant",
        sourceRunId: RUN,
        spec,
      }),
    ).toBe(true);
    const swaps = [{ retainedSeed: 17, replacementSeed: 42 }];
    expect(
      h.controller.replaceSwaps({
        type: "replaceSwaps",
        runId: VARIANT,
        swaps,
      }),
    ).toBe(true);
    expect(
      h.controller.replaceSwaps({
        type: "replaceSwaps",
        runId: VARIANT,
        swaps: [],
      }),
    ).toBe(true);
    original.seed = 32;
    swaps[0]!.replacementSeed = 43;
    const first = h.requests.at(-1);
    if (!first) throw new Error("Missing append");
    h.use(undefined);
    delayed.settle(h.server(first));
    expect(await h.controller.flush()).toBe(true);
    expect(h.requests.slice(1)).toMatchObject([
      {
        type: "appendRun",
        expectedContentRevision: 1,
        runId: RUN,
        spec: { seed: 31 },
      },
      {
        type: "appendRun",
        expectedContentRevision: 2,
        runId: VARIANT,
        sourceRunId: RUN,
      },
      {
        type: "replaceSwaps",
        expectedContentRevision: 3,
        runId: VARIANT,
        swaps: [{ retainedSeed: 17, replacementSeed: 42 }],
      },
      {
        type: "replaceSwaps",
        expectedContentRevision: 4,
        runId: VARIANT,
        swaps: [],
      },
    ]);
  });

  it("rejects additions beyond either recovery bound while keeping previously accepted changes", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    const delayed = deferred<Response>();
    h.use(() => delayed.promise);
    h.controller.appendRun({
      type: "appendRun",
      runId: RUN,
      origin: "generated",
      spec,
    });
    for (let index = 1; index < 16; index += 1) {
      expect(
        h.controller.replaceSwaps({
          type: "replaceSwaps",
          runId: RUN,
          swaps: [],
        }),
      ).toBe(true);
    }
    expect(
      h.controller.replaceSwaps({
        type: "replaceSwaps",
        runId: RUN,
        swaps: [],
      }),
    ).toBe(false);
    for (let index = 16; index < 256; index += 1) {
      expect(
        h.controller.select({
          activeModel: "solar-ridge",
          selectedRunId: RUN,
          view: "run",
        }),
      ).toBe(true);
    }
    expect(
      h.controller.select({
        activeModel: "solar-ridge",
        selectedRunId: RUN,
        view: "run",
      }),
    ).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      pendingCount: 256,
      issue: { kind: "queue-full" },
    });
    delayed.settle(failure("game_revision_conflict"));
    expect(await h.controller.flush()).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      pendingCount: 256,
      issue: { kind: "content-conflict" },
    });
  });

  it("attempts a bounded hide flush and removes the exit warning after acknowledgement", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    class TestVisibility extends EventTarget {
      visibilityState: DocumentVisibilityState = "visible";
    }
    const visibility = new TestVisibility();
    const exit = new EventTarget();
    const dispose = bindSaveLifecycle(h.controller, visibility, exit);
    const beforeUnload = () =>
      exit.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(beforeUnload()).toBe(true);
    h.controller.updateDraft(edit("7"));
    expect(beforeUnload()).toBe(false);
    const delayed = deferred<Response>();
    h.use(() => delayed.promise);
    visibility.visibilityState = "hidden";
    visibility.dispatchEvent(new Event("visibilitychange"));
    expect(h.requests.at(-1)).toMatchObject({
      type: "saveDraft",
      draft: { targets: { seed: "7" } },
    });
    h.controller.updateDraft(edit("8"));
    const first = h.requests.at(-1);
    if (!first) throw new Error("Missing hide request");
    h.use(undefined);
    delayed.settle(h.server(first));
    await vi.advanceTimersByTimeAsync(500);
    expect(h.requests.map((op) => op.type)).toEqual(["open", "saveDraft"]);
    expect(beforeUnload()).toBe(false);
    visibility.visibilityState = "visible";
    visibility.dispatchEvent(new Event("visibilitychange"));
    expect(await h.controller.flush()).toBe(true);
    expect(beforeUnload()).toBe(true);
    h.controller.updateDraft(edit("9"));
    dispose();
    expect(beforeUnload()).toBe(true);
  });

  it("keeps the original private audience when a draft receipt reports an external publish", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    const delayed = deferred<Response>();
    h.use(() => delayed.promise);
    h.controller.updateDraft(edit("7"));
    const saving = h.controller.flush();
    h.controller.appendRun({
      type: "appendRun",
      runId: RUN,
      origin: "generated",
      spec,
    });
    const first = h.requests.at(-1);
    if (!first) throw new Error("Missing draft save");
    h.stored = { ...h.stored, visibility: "public", visibilityRevision: 2 };
    h.use(undefined);
    delayed.settle(h.server(first));
    expect(await saving).toBe(false);
    expect(h.requests.map((op) => op.type)).toEqual(["open", "saveDraft"]);
    expect(h.controller.getSnapshot()).toMatchObject({
      issue: {
        kind: "audience-review",
        intended: "private",
        current: { visibility: "public", visibilityRevision: 2 },
      },
    });
    expect(
      h.controller.reviewAudience({
        visibility: "public",
        visibilityRevision: 1,
      }),
    ).toBe(false);
    expect(
      h.controller.reviewAudience({
        visibility: "public",
        visibilityRevision: 2,
      }),
    ).toBe(true);
    expect(await h.controller.flush()).toBe(true);
    expect(h.requests.at(-1)).toMatchObject({
      expectedContentRevision: 2,
      expectedAudience: { visibility: "public", visibilityRevision: 2 },
    });
  });

  it("makes private during a content conflict without advancing the recovery base", async () => {
    const h = harness();
    h.stored.visibility = "public";
    await h.controller.open(OPERATOR, A);
    h.stored.contentRevision = 3;
    h.controller.updateDraft(edit("7"));
    expect(await h.controller.flush()).toBe(false);
    expect(h.controller.setVisibility("private")).toBe(true);
    expect(await h.controller.flush()).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      game: { contentRevision: 1, visibility: "private" },
      draft: { targets: { seed: "7" } },
    });
    expect(await h.controller.copyConflict()).toBe(true);
    expect(h.requests.at(-2)).toMatchObject({
      type: "copyConflict",
      baseContentRevision: 1,
    });
  });

  it("keeps unfamiliar saved run links when entering Targets", async () => {
    const h = harness();
    h.stored = game(A, 2, {}, { view: "run", selectedRunId: RUN });
    await h.controller.open(OPERATOR, A);
    expect(
      h.controller.select({
        activeModel: "solar-ridge",
        view: "targets",
        selectedRunId: null,
      }),
    ).toBe(true);
    expect(await h.controller.flush()).toBe(true);
    expect(h.requests.at(-1)).toMatchObject({
      type: "setSelection",
      view: "targets",
      selectedRunId: RUN,
    });
  });
});

describe("recovery guards", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refreshes audience review again if the owner makes the game private", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    h.stored = { ...h.stored, visibility: "public", visibilityRevision: 2 };
    h.controller.appendRun({
      type: "appendRun",
      runId: RUN,
      origin: "generated",
      spec,
    });
    expect(await h.controller.flush()).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      issue: {
        kind: "audience-review",
        current: { visibility: "public", visibilityRevision: 2 },
      },
    });
    expect(h.controller.setVisibility("private")).toBe(true);
    expect(await h.controller.flush()).toBe(false);
    const state = h.controller.getSnapshot();
    if (state.phase !== "open" || state.issue?.kind !== "audience-review")
      throw new Error("Missing review");
    expect(state.issue.current).toEqual({
      visibility: "private",
      visibilityRevision: 3,
    });
    expect(h.controller.reviewAudience(state.issue.current)).toBe(true);
    expect(await h.controller.flush()).toBe(true);
    expect(h.requests.at(-1)).toMatchObject({
      type: "appendRun",
      expectedAudience: { visibility: "private", visibilityRevision: 3 },
    });
  });

  it("honors Retry-After for load and copy and holds dirty work through invalid recovery reads", async () => {
    const h = harness();
    const busy = () =>
      json(
        { error: { code: "service_busy", message: "Busy", path: null } },
        503,
        { "Retry-After": "1" },
      );
    h.use(busy);
    expect(await h.controller.open(OPERATOR, A)).toBe(false);
    expect(await h.controller.retryOpen()).toBe(false);
    expect(h.requests).toHaveLength(1);
    h.use(undefined);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await h.controller.retryOpen()).toBe(true);
    h.stored.contentRevision = 2;
    h.controller.updateDraft(edit("pending"));
    expect(await h.controller.flush()).toBe(false);
    h.use(busy);
    expect(await h.controller.copyConflict()).toBe(false);
    const firstCopy = h.bodies.at(-1);
    expect(await h.controller.copyConflict()).toBe(false);
    expect(h.requests.filter((op) => op.type === "copyConflict")).toHaveLength(
      1,
    );
    await vi.advanceTimersByTimeAsync(1000);
    h.use((op) =>
      op.type === "copyConflict"
        ? h.server(op)
        : json(game(op.gameId, 2, { "solar-ridge": { version: 2 } })),
    );
    expect(await h.controller.copyConflict()).toBe(false);
    expect(h.bodies.at(-2)).toBe(firstCopy);
    expect(await h.controller.reloadLatest(true)).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      game: { gameId: A },
      draft: { targets: { seed: "pending" } },
      pendingCount: 1,
    });
    h.use(undefined);
    expect(await h.controller.copyConflict()).toBe(true);
    expect(h.requests.filter((op) => op.type === "copyConflict")).toHaveLength(
      2,
    );
  });

  it("clears pending work if reauthentication returns another account despite an old caller identity", async () => {
    const h = harness();
    await h.controller.open(OPERATOR, A);
    h.controller.updateDraft(edit("session-only"));
    h.controller.lock();
    h.otherAccount();
    expect(await h.controller.resume(OPERATOR)).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({ phase: "welcome" });
    expect(h.controller.shouldWarnOnExit()).toBe(false);
    expect(h.requests.map((op) => op.type)).toEqual(["open"]);
  });
});

it("continues the hide flush when the tab becomes visible before the receipt", async () => {
  const h = harness();
  await h.controller.open(OPERATOR, A);
  h.controller.updateDraft(edit("4."));
  const delayed = deferred<Response>();
  h.use(() => delayed.promise);
  h.controller.setHidden(true);
  h.controller.setHidden(false);
  h.controller.select({
    activeModel: "solar-ridge",
    view: "targets",
    selectedRunId: null,
  });
  const draft = h.requests.at(-1);
  if (!draft) throw new Error("Missing hide save");
  h.use(undefined);
  delayed.settle(h.server(draft));
  expect(h.requests.map((op) => op.type)).toEqual(["open", "saveDraft"]);
  await vi.waitFor(() =>
    expect(h.controller.getSnapshot()).toMatchObject({ pendingCount: 0 }),
  );
  expect(h.requests.map((op) => op.type)).toEqual([
    "open",
    "saveDraft",
    "setSelection",
  ]);
});

it("restores a dormant reel draft with separate applied and invalid editor values", async () => {
  const h = harness(undefined, 1);
  const applied = openReelDraft(
    readReelRunSpec(
      reelExamples.find(({ name }) => name === "starter-recovery")?.request
        .body,
    ),
  );
  const editor = {
    ...applied,
    poolSize: "4e",
    quotas: [{ key: "0/1", count: "-" }],
  };
  h.stored = game(A, 3, {
    reels: { version: 1, applied, editor, modified: true },
  });
  await h.controller.open(OPERATOR, A);
  expect(h.controller.getSnapshot()).toMatchObject({
    phase: "open",
    reelsSupported: true,
    reelDraftStatus: "ready",
    reelDraft: { applied, editor, modified: true },
    selection: { activeModel: "solar-ridge" },
  });
});

function reelFixture(name: string) {
  const fixture = reelExamples.find((example) => example.name === name);
  if (!fixture) throw new Error("Missing reel fixture " + name);
  return fixture;
}

it("retries versioned reel changes without coalescing across a model switch", async () => {
  const h = harness(1, 1);
  await h.controller.open(OPERATOR, A);
  const applied = openReelDraft(
    readReelRunSpec(reelFixture("starter-recovery").request.body),
  );
  const session = (poolSize: string) => ({
    applied,
    editor: { ...applied, poolSize },
    modified: true,
  });
  expect(h.controller.updateReelDraft(session("4e"))).toBe(true);
  expect(h.controller.updateReelDraft(session("4e-"))).toBe(true);

  h.use((operation) => {
    const response = h.server(operation);
    if (operation.type === "saveDraft") throw new TypeError("receipt lost");
    return response;
  });
  expect(await h.controller.flush()).toBe(false);
  const attempted = h.bodies.at(-1);
  expect(h.requests.at(-1)).toMatchObject({
    model: "reels",
    reelDraftVersion: 1,
    draft: { editor: { poolSize: "4e-" } },
  });

  h.use(undefined);
  expect(await h.controller.retry()).toBe(true);
  expect(
    h.controller.select({
      activeModel: "reels",
      view: "targets",
      selectedRunId: null,
    }),
  ).toBe(true);
  expect(
    h.controller.select({
      activeModel: "symbols",
      view: "targets",
      selectedRunId: null,
    }),
  ).toBe(true);
  expect(h.controller.updateReelDraft(session("4e-2"))).toBe(true);
  expect(await h.controller.flush()).toBe(true);
  expect(h.bodies.filter((body) => body === attempted)).toHaveLength(2);
  expect(h.requests.slice(-3)).toMatchObject([
    { type: "setSelection", activeModel: "reels", reelDraftVersion: 1 },
    { type: "setSelection", activeModel: "symbols" },
    {
      type: "saveDraft",
      model: "reels",
      draft: { editor: { poolSize: "4e-2" } },
    },
  ]);
  h.controller.clear();
  await h.controller.open(OPERATOR, A);
  expect(h.controller.getSnapshot()).toMatchObject({
    reelDraft: session("4e-2"),
    selection: { activeModel: "symbols" },
  });
});

it.each(["copy", "reload"] as const)(
  "resolves a reel conflict by %s without silently discarding the local draft",
  async (decision) => {
    const h = harness(1, 1);
    const applied = openReelDraft(
      readReelRunSpec(reelFixture("starter-recovery").request.body),
    );
    const local = {
      applied,
      editor: { ...applied, poolSize: "4e" },
      modified: true,
    };
    const remote = {
      applied,
      editor: { ...applied, poolSize: "7." },
      modified: true,
    };
    await h.controller.open(OPERATOR, A);
    h.stored = game(A, 2, { reels: { version: 1, ...remote } });
    expect(h.controller.updateReelDraft(local)).toBe(true);
    expect(await h.controller.flush()).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      issue: { kind: "content-conflict" },
      reelDraft: local,
    });

    if (decision === "copy") {
      h.use((action) => {
        if (action.type === "copyConflict") {
          expect(action).toMatchObject({
            baseContentRevision: 1,
            changes: [
              {
                type: "saveDraft",
                model: "reels",
                reelDraftVersion: 1,
                draft: { version: 1, ...local },
              },
            ],
          });
          return json(receipt(game(B, 2)));
        }
        if (action.type === "open" && action.gameId === B) {
          return json(game(B, 2, { reels: { version: 1, ...local } }));
        }
        return h.server(action);
      });
      expect(await h.controller.copyConflict()).toBe(true);
      expect(h.controller.getSnapshot()).toMatchObject({
        game: { gameId: B },
        reelDraft: local,
      });
    } else {
      expect(await h.controller.reloadLatest(false)).toBe(false);
      expect(h.controller.getSnapshot()).toMatchObject({ reelDraft: local });
      h.use(() => failure("internal_error", 500));
      expect(await h.controller.reloadLatest(true)).toBe(false);
      expect(h.controller.getSnapshot()).toMatchObject({ reelDraft: local });
      h.use(undefined);
      expect(await h.controller.reloadLatest(true)).toBe(true);
      expect(h.controller.getSnapshot()).toMatchObject({
        game: { gameId: A, contentRevision: 2 },
        reelDraft: remote,
      });
    }
  },
);

it("hydrates verified reel evidence separately from Playback and keeps unsupported history addressable", async () => {
  const bundle = reelFixture("replay-ordered-edits").request.body;
  const run = reelFixture("replay-ordered-edits").response.body.run;
  if (
    !bundle ||
    !("fingerprint" in bundle) ||
    !bundle.fingerprint ||
    !bundle.swaps ||
    !run
  )
    throw new Error("Missing ordered replay evidence");
  const spec = readReelRunSpec(bundle.spec);
  const runFingerprint = await hashReelRun(spec, run.plan.quotas, []);
  const row = {
    availability: "available",
    ordinal: 1,
    origin: "generated",
    sourceRunId: null,
    kind: bundle.kind,
    schemaVersion: 3,
    engineVersion: 3,
    model: "reels",
    runId: RUN,
    fingerprint: bundle.fingerprint,
    summary: {
      poolSize: spec.poolSize,
      retained: run.retained.count,
      missingSeeds: spec.poolSize - run.retained.count,
      drawBudget: spec.budget,
      swapCount: bundle.swaps.length,
      checks: run.checks,
    },
  };
  const response = {
    ...row,
    gameId: A,
    revision: 1,
    spec,
    run,
    swaps: bundle.swaps,
    runFingerprint,
    editedShuffledSeeds: bundle.shuffledSeeds,
    evidence: {
      checks: bundle.checks,
      runFingerprint,
      specDigest: "a".repeat(64),
      planDigest: "b".repeat(64),
      editedOrderDigest: "c".repeat(64),
    },
  };
  const supported = harness(1, 1);
  const transport: Responder = (operation) => {
    if (operation.type === "run") return json(response);
    if (operation.type === "runs")
      return json({ gameId: A, revision: 1, runs: [row], nextOrdinal: null });
    throw new Error("Unexpected operation " + operation.type);
  };
  supported.use(transport);
  await supported.client.connect(OPERATOR, new AbortController().signal);
  const hydrated = await supported.client.run(CONTEXT, A, RUN, 1);
  expect(hydrated).toMatchObject({
    model: "reels",
    submitted: { spec, run, runFingerprint },
    swaps: bundle.swaps,
    edit: { fingerprint: bundle.fingerprint },
  });
  if (hydrated.availability !== "available" || hydrated.model !== "reels")
    throw new Error("Reel history did not hydrate");
  expect(Array.from(hydrated.submitted.shuffledSeedIds)).toContain(17);
  expect(hydrated.edit.shuffledSeeds).not.toContain(17);
  expect(hydrated.edit.shuffledSeeds).toContain(33);
  supported.use(() =>
    json({ ...response, editedShuffledSeeds: run.shuffledSeeds }),
  );
  await expect(supported.client.run(CONTEXT, A, RUN, 1)).rejects.toThrow();

  const older = harness(1, undefined, true);
  older.use(transport);
  await older.client.connect(OPERATOR, new AbortController().signal);
  expect(older.client.supportsReels(CONTEXT)).toBe(false);
  expect(() =>
    older.client.prepare(CONTEXT, {
      type: "saveDraft",
      gameId: A,
      operationId: "old-service-draft",
      expectedContentRevision: 1,
      model: "reels",
      draft: {},
    }),
  ).toThrow("This service does not support saving reel work.");
  expect((await older.client.runs(CONTEXT, A, 1)).runs).toEqual([
    { availability: "unavailable", ordinal: 1, runId: RUN },
  ]);
});

describe("saved-game lifecycle client and 0.x archived-game guard", () => {
  it("decodes owned/archived/public list scopes and lifecycle receipts strictly", async () => {
    const h = harness();
    const ownedRow = {
      access: "owner",
      gameId: A,
      title: "Alpha",
      owner: OPERATOR,
      createdAt: 10,
      savedAt: 20,
      contentRevision: 2,
      visibility: "private",
      visibilityRevision: 1,
      archivedAt: null,
      hasStudioDraft: true,
    };
    const archivedRow = {
      ...ownedRow,
      gameId: B,
      title: "Archived Beta",
      archivedAt: 30,
      hasStudioDraft: false,
    };

    h.use(() =>
      json({
        games: [ownedRow],
        next: null,
        counts: { active: 1, archived: 1 },
      }),
    );
    await expect(h.client.list(CONTEXT, "owned")).resolves.toEqual({
      games: [ownedRow],
      next: null,
      counts: { active: 1, archived: 1 },
    });

    h.use(() =>
      json({
        games: [archivedRow],
        next: { time: 30, gameId: B },
        counts: { active: 1, archived: 1 },
      }),
    );
    await expect(h.client.list(CONTEXT, "archived")).resolves.toEqual({
      games: [archivedRow],
      next: { time: 30, gameId: B },
      counts: { active: 1, archived: 1 },
    });

    // Reject missing counts on owned/archived, or archived row inside owned scope
    h.use(() => json({ games: [ownedRow], next: null }));
    await expect(h.client.list(CONTEXT, "owned")).rejects.toThrow();
    h.use(() =>
      json({
        games: [archivedRow],
        next: null,
        counts: { active: 0, archived: 1 },
      }),
    );
    await expect(h.client.list(CONTEXT, "owned")).rejects.toThrow();

    // Public list must omit counts
    h.use(() =>
      json({
        games: [
          {
            access: "public",
            gameId: B,
            title: "Shared",
            owner: "other",
            publicChangedAt: 50,
            publicRevision: 1,
          },
        ],
        next: null,
      }),
    );
    await expect(h.client.list(CONTEXT, "public")).resolves.toEqual({
      games: [
        {
          access: "public",
          gameId: B,
          title: "Shared",
          owner: "other",
          publicChangedAt: 50,
          publicRevision: 1,
        },
      ],
      next: null,
    });

    // renameGame
    h.use(() =>
      json({
        gameId: A,
        title: "Renamed",
        visibility: "private",
        visibilityRevision: 1,
        contentRevision: 2,
        savedAt: 25,
        archivedAt: null,
      }),
    );
    await expect(
      h.client.renameGame(CONTEXT, {
        gameId: A,
        title: "Renamed",
        operationId: "rename-1",
      }),
    ).resolves.toEqual({
      gameId: A,
      title: "Renamed",
      visibility: "private",
      visibilityRevision: 1,
      contentRevision: 2,
      savedAt: 25,
      archivedAt: null,
    });
    expect(h.requests.at(-1)).toEqual({
      type: "renameGame",
      operationId: "rename-1",
      gameId: A,
      title: "Renamed",
    });

    // setArchived (archive + restore)
    h.use(() =>
      json({
        gameId: A,
        title: "Renamed",
        visibility: "private",
        visibilityRevision: 2,
        contentRevision: 2,
        savedAt: 25,
        archivedAt: 40,
      }),
    );
    await expect(
      h.client.setArchived(CONTEXT, {
        gameId: A,
        archived: true,
        operationId: "archive-1",
      }),
    ).resolves.toMatchObject({
      gameId: A,
      archivedAt: 40,
      visibility: "private",
    });

    // Reject inconsistent archived receipt (visibility still public when archiving)
    h.use(() =>
      json({
        gameId: A,
        title: "Renamed",
        visibility: "public",
        visibilityRevision: 2,
        contentRevision: 2,
        savedAt: 25,
        archivedAt: 40,
      }),
    );
    await expect(
      h.client.setArchived(CONTEXT, {
        gameId: A,
        archived: true,
        operationId: "archive-bad",
      }),
    ).rejects.toThrow();

    // duplicateGame
    h.use(() =>
      json({
        gameId: B,
        title: "Renamed (Copy)",
        visibility: "private",
        visibilityRevision: 1,
        contentRevision: 2,
        savedAt: 45,
        archivedAt: null,
        hasStudioDraft: true,
      }),
    );
    await expect(
      h.client.duplicateGame(CONTEXT, {
        gameId: A,
        operationId: "dup-1",
      }),
    ).resolves.toEqual({
      gameId: B,
      title: "Renamed (Copy)",
      visibility: "private",
      visibilityRevision: 1,
      contentRevision: 2,
      savedAt: 45,
      archivedAt: null,
      hasStudioDraft: true,
    });
    // Reject duplicate receipt returning the source gameId
    h.use(() =>
      json({
        gameId: A,
        title: "Renamed (Copy)",
        visibility: "private",
        visibilityRevision: 1,
        contentRevision: 2,
        savedAt: 45,
        archivedAt: null,
        hasStudioDraft: true,
      }),
    );
    await expect(
      h.client.duplicateGame(CONTEXT, { gameId: A, operationId: "dup-bad" }),
    ).rejects.toThrow();

    // deleteGame
    h.use(() =>
      json({
        gameId: A,
        deleted: true,
        reclaimedJobs: 2,
        deferredJobs: 1,
        reclaimedExports: 1,
        deferredExports: 0,
      }),
    );
    await expect(
      h.client.deleteGame(CONTEXT, { gameId: A, operationId: "del-1" }),
    ).resolves.toEqual({
      gameId: A,
      deleted: true,
      reclaimedJobs: 2,
      deferredJobs: 1,
      reclaimedExports: 1,
      deferredExports: 0,
    });
  });

  it("opens an archived owned 0.x game read-only with a non-retryable archived issue", async () => {
    const h = harness();
    h.stored = { ...game(), archivedAt: 1_700_000_000 };
    expect(await h.controller.open(OPERATOR, A)).toBe(true);
    const snap = h.controller.getSnapshot();
    expect(snap).toMatchObject({
      phase: "open",
      editable: false,
      saveStatus: "Saved",
      issue: { kind: "archived" },
      contentIssue: { kind: "archived" },
    });
    expect(h.controller.updateDraft(edit("99"))).toBe(false);
    expect(
      h.controller.select({
        activeModel: "solar-ridge",
        view: "targets",
        selectedRunId: null,
      }),
    ).toBe(false);
    expect(h.controller.setVisibility("public")).toBe(false);
    const sentBefore = h.requests.length;
    expect(await h.controller.retry()).toBe(true);
    expect(h.requests.length).toBe(sentBefore);
  });

  it("switches an open 0.x game to read-only archived state on 409 game_archived", async () => {
    const h = harness();
    expect(await h.controller.open(OPERATOR, A)).toBe(true);
    h.use((op) =>
      op.type === "saveDraft" ? failure("game_archived", 409) : h.server(op),
    );
    expect(h.controller.updateDraft(edit("55"))).toBe(true);
    expect(await h.controller.flush()).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      editable: false,
      dirty: true,
      saveStatus: "Not saved",
      issue: { kind: "archived" },
      contentIssue: { kind: "archived" },
    });
    expect(h.controller.updateDraft(edit("56"))).toBe(false);
    expect(h.controller.setVisibility("public")).toBe(false);
    const sentBefore = h.requests.length;
    expect(await h.controller.retry()).toBe(false);
    expect(h.requests.length).toBe(sentBefore);
  });

  it("renames, archives, restores in place, duplicates, and deletes via SaveController", async () => {
    const h = harness();
    h.stored = { ...game(), visibility: "public" };
    let archivedAt: number | null = null;
    h.use((op) => {
      if (op.type === "renameGame") {
        if (archivedAt !== null) return failure("game_archived", 409);
        h.stored = {
          ...h.stored,
          title: String(op.title),
          savedAt: 100,
        };
        return json({
          gameId: A,
          title: h.stored.title,
          visibility: h.stored.visibility,
          visibilityRevision: h.stored.visibilityRevision,
          contentRevision: h.stored.contentRevision,
          savedAt: h.stored.savedAt,
          archivedAt: null,
        });
      }
      if (op.type === "setArchived") {
        archivedAt = op.archived ? 200 : null;
        h.stored = {
          ...h.stored,
          archivedAt,
          visibility: op.archived ? "private" : h.stored.visibility,
          visibilityRevision: op.archived
            ? h.stored.visibilityRevision + 1
            : h.stored.visibilityRevision,
          savedAt: op.archived ? h.stored.savedAt : 250,
        };
        return json({
          gameId: A,
          title: h.stored.title,
          visibility: h.stored.visibility,
          visibilityRevision: h.stored.visibilityRevision,
          contentRevision: h.stored.contentRevision,
          savedAt: h.stored.savedAt,
          archivedAt,
        });
      }
      if (op.type === "duplicateGame") {
        return json({
          gameId: B,
          title: `${h.stored.title} (Copy)`,
          visibility: "private",
          visibilityRevision: 1,
          contentRevision: 2,
          savedAt: 300,
          archivedAt: null,
          hasStudioDraft: false,
        });
      }
      if (op.type === "deleteGame") {
        return json({
          gameId: A,
          deleted: true,
          reclaimedJobs: 1,
          deferredJobs: 0,
          reclaimedExports: 0,
          deferredExports: 0,
        });
      }
      return h.server(op);
    });

    expect(await h.controller.open(OPERATOR, A)).toBe(true);

    // Rename in place
    const renamed = await h.controller.rename("Solar Updated", "ren-1");
    expect(renamed?.title).toBe("Solar Updated");
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      editable: true,
      game: { title: "Solar Updated", savedAt: 100 },
    });

    // Archive switches to read-only private
    const archived = await h.controller.setArchived(true, {
      operationId: "arch-1",
    });
    expect(archived?.archivedAt).toBe(200);
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      editable: false,
      game: { visibility: "private", archivedAt: 200 },
      contentIssue: { kind: "archived" },
    });
    expect(await h.controller.rename("Blocked", "ren-blocked")).toBeNull();

    // Duplicate works while archived
    const dup = await h.controller.duplicate({ operationId: "dup-1" });
    expect(dup).toMatchObject({
      gameId: B,
      title: "Solar Updated (Copy)",
      archivedAt: null,
    });

    // Restore re-enables editing in place while staying private
    const restored = await h.controller.setArchived(false, {
      operationId: "rest-1",
    });
    expect(restored?.archivedAt).toBeNull();
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      editable: true,
      game: { visibility: "private", archivedAt: null, savedAt: 250 },
      contentIssue: null,
    });
    expect(h.controller.updateDraft(edit("88"))).toBe(true);
    expect(await h.controller.flush()).toBe(true);

    // Delete permanently clears workspace to welcome
    const deleted = await h.controller.deleteCurrent("del-1");
    expect(deleted).toMatchObject({ gameId: A, deleted: true });
    expect(h.controller.getSnapshot()).toMatchObject({ phase: "welcome" });
  });

  it("pauses autosave while dialogs are open and flushes latest draft on Save & archive", async () => {
    vi.useFakeTimers();
    try {
      const h = harness();
      let archiveCalls = 0;
      let archived = false;
      h.use((op) => {
        if (op.type === "setArchived") {
          archiveCalls += 1;
          archived = Boolean(op.archived);
          return json({
            gameId: A,
            title: h.stored.title,
            visibility: "private",
            visibilityRevision: h.stored.visibilityRevision,
            contentRevision: h.stored.contentRevision,
            savedAt: h.stored.savedAt,
            archivedAt: archived ? 500 : null,
          });
        }
        return h.server(op);
      });

      expect(await h.controller.open(OPERATOR, A)).toBe(true);
      h.controller.setAutosavePaused(true);
      expect(h.controller.updateDraft(edit("77"))).toBe(true);
      await vi.advanceTimersByTimeAsync(1_000);
      // Autosave must not fire while paused
      expect(h.requests.filter((op) => op.type === "saveDraft")).toHaveLength(
        0,
      );

      // Save & archive explicitly flushes the current draft before archiving
      const receipt = await h.controller.setArchived(true, {
        operationId: "save-arch-1",
        discard: false,
      });
      expect(receipt?.archivedAt).toBe(500);
      expect(h.requests.filter((op) => op.type === "saveDraft")).toHaveLength(
        1,
      );
      expect(archiveCalls).toBe(1);
      expect(h.controller.getSnapshot()).toMatchObject({
        phase: "open",
        editable: false,
        dirty: false,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses Save & archive when flush fails, allows Discard edits & archive, and restores queued edits after 409", async () => {
    const h = harness();
    let failDrafts = true;
    h.use((op) => {
      if (op.type === "saveDraft" && failDrafts) {
        return failure("game_revision_conflict", 409);
      }
      if (op.type === "setArchived") {
        return json({
          gameId: A,
          title: h.stored.title,
          visibility: "private",
          visibilityRevision: h.stored.visibilityRevision,
          contentRevision: h.stored.contentRevision,
          savedAt: h.stored.savedAt,
          archivedAt: op.archived ? 600 : null,
        });
      }
      return h.server(op);
    });

    expect(await h.controller.open(OPERATOR, A)).toBe(true);
    expect(h.controller.updateDraft(edit("44"))).toBe(true);
    await expect(
      h.controller.setArchived(true, {
        operationId: "arch-fail",
        discard: false,
      }),
    ).rejects.toThrow("Save or discard pending changes before archiving.");
    expect(h.requests.filter((op) => op.type === "setArchived")).toHaveLength(
      0,
    );

    // Discard edits & archive clears pending edits and archives cleanly
    const discarded = await h.controller.setArchived(true, {
      operationId: "arch-discard",
      discard: true,
    });
    expect(discarded?.archivedAt).toBe(600);
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      dirty: false,
      editable: false,
    });

    // Simulate external 409 game_archived while dirty, then restore -> queued draft flushes
    failDrafts = false;
    await h.controller.setArchived(false, { operationId: "rest-clean" });
    let externalArchived = true;
    h.use((op) => {
      if (op.type === "saveDraft" && externalArchived) {
        return failure("game_archived", 409);
      }
      if (op.type === "setArchived") {
        externalArchived = Boolean(op.archived);
        return json({
          gameId: A,
          title: h.stored.title,
          visibility: "private",
          visibilityRevision: h.stored.visibilityRevision,
          contentRevision: h.stored.contentRevision,
          savedAt: h.stored.savedAt,
          archivedAt: externalArchived ? 700 : null,
        });
      }
      return h.server(op);
    });
    expect(h.controller.updateDraft(edit("66"))).toBe(true);
    expect(await h.controller.flush()).toBe(false);
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      editable: false,
      dirty: true,
      contentIssue: { kind: "archived" },
    });
    await h.controller.setArchived(false, { operationId: "rest-flush" });
    expect(await h.controller.flush()).toBe(true);
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      editable: true,
      dirty: false,
      contentIssue: null,
    });
  });

  it("treats 404 game_not_found on deleteCurrent as a clean deletion", async () => {
    const h = harness();
    h.use((op) =>
      op.type === "deleteGame" ? failure("game_not_found", 404) : h.server(op),
    );
    expect(await h.controller.open(OPERATOR, A)).toBe(true);
    const receipt = await h.controller.deleteCurrent("del-404");
    expect(receipt).toMatchObject({ gameId: A, deleted: true });
    expect(h.controller.getSnapshot()).toMatchObject({ phase: "welcome" });
  });

  it("reverts in-memory drafts to the last persisted draft on Discard edits & archive and keeps them reverted after restore", async () => {
    const h = harness();
    h.use((op) => {
      if (op.type === "setArchived") {
        h.stored = {
          ...h.stored,
          archivedAt: op.archived ? 800 : null,
          visibility: "private",
          savedAt: 810,
        };
        return json({
          gameId: A,
          title: h.stored.title,
          visibility: "private",
          visibilityRevision: h.stored.visibilityRevision,
          contentRevision: h.stored.contentRevision,
          savedAt: h.stored.savedAt,
          archivedAt: h.stored.archivedAt,
        });
      }
      return h.server(op);
    });

    expect(await h.controller.open(OPERATOR, A)).toBe(true);
    // Persist seed "111" as the saved draft
    expect(h.controller.updateDraft(edit("111"))).toBe(true);
    expect(await h.controller.flush()).toBe(true);
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      draft: { targets: { seed: "111" } },
      dirty: false,
      hasDraftEdits: false,
    });

    // Queue an unsaved edit "999" and discard it while archiving
    h.controller.setAutosavePaused(true);
    expect(h.controller.updateDraft(edit("999"))).toBe(true);
    expect(h.controller.getSnapshot()).toMatchObject({
      phase: "open",
      draft: { targets: { seed: "999" } },
      dirty: true,
      hasDraftEdits: true,
    });
    const beforeEpoch = (
      h.controller.getSnapshot() as Extract<
        ReturnType<SaveController["getSnapshot"]>,
        { phase: "open" }
      >
    ).epoch;

    const archived = await h.controller.setArchived(true, {
      operationId: "discard-revert-1",
      discard: true,
    });
    expect(archived?.archivedAt).toBe(800);
    const afterDiscard = h.controller.getSnapshot() as Extract<
      ReturnType<SaveController["getSnapshot"]>,
      { phase: "open" }
    >;
    expect(afterDiscard.epoch).toBeGreaterThan(beforeEpoch);
    expect(afterDiscard.draft?.targets.seed).toBe("111");
    expect(afterDiscard.dirty).toBe(false);
    expect(afterDiscard.hasDraftEdits).toBe(false);

    // Restoring keeps the persisted draft "111" (never resurrects "999")
    const restored = await h.controller.setArchived(false, {
      operationId: "restore-revert-1",
    });
    expect(restored?.archivedAt).toBeNull();
    const afterRestore = h.controller.getSnapshot() as Extract<
      ReturnType<SaveController["getSnapshot"]>,
      { phase: "open" }
    >;
    expect(afterRestore.draft?.targets.seed).toBe("111");
    expect(afterRestore.editable).toBe(true);
    expect(afterRestore.dirty).toBe(false);
  });

  it("defers only saveDraft while autosavePaused and still flushes appendRun immediately", async () => {
    vi.useFakeTimers();
    try {
      const h = harness();
      expect(await h.controller.open(OPERATOR, A)).toBe(true);
      h.controller.setAutosavePaused(true);

      // Non-draft appendRun must still flush immediately while autosavePaused is true
      expect(
        h.controller.appendRun({
          type: "appendRun",
          origin: "generated",
          runId: RUN,
          spec,
        }),
      ).toBe(true);
      expect(h.controller.getSnapshot()).toMatchObject({
        phase: "open",
        hasDraftEdits: false,
      });
      await vi.waitFor(() => {
        expect(h.requests.filter((op) => op.type === "appendRun")).toHaveLength(
          1,
        );
        expect(h.controller.getSnapshot()).toMatchObject({
          phase: "open",
          dirty: false,
          hasDraftEdits: false,
        });
      });

      // Subsequent saveDraft stays deferred while autosavePaused is true
      expect(h.controller.updateDraft(edit("222"))).toBe(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(h.requests.filter((op) => op.type === "saveDraft")).toHaveLength(
        0,
      );
      expect(h.controller.getSnapshot()).toMatchObject({
        phase: "open",
        dirty: true,
        hasDraftEdits: true,
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
