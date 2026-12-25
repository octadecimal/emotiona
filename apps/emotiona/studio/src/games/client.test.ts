import { describe, expect, it, vi } from "vitest";
import { createGamesClient, GamesError } from "./client";

const A = "2feb45a0-513c-412f-8e22-2f7f30c5eff2";
const B = "b6a6979d-9bdc-46aa-9f31-3f7f7a4c1745";
const CONTEXT = "a".repeat(43);
const RESPONSE_LIMIT = 256 * 1024;
const VERSIONED_LIMIT = 8 * 1024 * 1024;

const json = (value: unknown, status = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(value), {
    status,
    ...(headers && { headers }),
  });

// JSON padded with whitespace to an exact number of bytes.
const padded = (value: unknown, bytes: number) =>
  new Response(JSON.stringify(value).padEnd(bytes));

function harness(username = "test") {
  let answer: () => Response = () => json({});
  const requests: unknown[] = [];
  const transport = vi.fn((path: string, init: RequestInit) => {
    if (path === "/api/auth/me")
      return Promise.resolve(json({ username, role: "member" }));
    if (init.method === "GET")
      return Promise.resolve(json({ version: 1, context: CONTEXT }));
    if (typeof init.body !== "string") throw new Error("Missing body");
    requests.push((JSON.parse(init.body) as { operation: unknown }).operation);
    return Promise.resolve(answer());
  });
  return {
    client: createGamesClient(transport),
    requests,
    transport,
    use(response: () => Response) {
      answer = response;
    },
    reply(value: unknown) {
      answer = () => json(value);
    },
  };
}

const ownedRow = {
  access: "owner",
  gameId: A,
  title: "Alpha",
  owner: "test",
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
const publicRow = {
  access: "public",
  gameId: B,
  title: "Shared",
  owner: "other",
  publicChangedAt: 50,
  publicRevision: 1,
};
const counts = { active: 1, archived: 1 };
const lifecycle = {
  gameId: A,
  title: "Renamed",
  visibility: "private",
  visibilityRevision: 1,
  contentRevision: 2,
  savedAt: 25,
  archivedAt: null,
};
const duplicate = { ...lifecycle, gameId: B, hasStudioDraft: true };
const deleted = {
  gameId: A,
  deleted: true,
  reclaimedJobs: 2,
  deferredJobs: 1,
  reclaimedExports: 1,
  deferredExports: 0,
};

const invalidResponse = { code: "invalid_response" };

describe("saved-game identity", () => {
  it("returns the context once the signed-in account matches", async () => {
    const h = harness();
    await expect(h.client.connect("test")).resolves.toBe(CONTEXT);
  });

  it("refuses to work for another account", async () => {
    const h = harness("another");
    await expect(h.client.connect("test")).rejects.toMatchObject({
      code: "account_context_changed",
      status: 409,
    });
    expect(h.requests).toEqual([]);
  });

  it("rejects a malformed context", async () => {
    const client = createGamesClient(() =>
      Promise.resolve(json({ version: 1, context: "short" })),
    );
    await expect(client.connect("test")).rejects.toMatchObject(invalidResponse);
  });
});

describe("saved-game list decoding", () => {
  it("validates only the requested revisions in a Studio summary batch", async () => {
    const h = harness();
    const game = { gameId: A, contentRevision: 2, savedAt: 20 };
    const studioSummary = {
      reels: 5,
      rows: 3,
      winModel: "lines",
      feature: "free-spins",
      targetRtp: 0.96,
      generated: false,
    };
    const row = { ...game, studioSummary };
    const read = () => h.client.studioSummaries(CONTEXT, "owned", [game]);
    h.reply({ games: [row] });
    await expect(read()).resolves.toEqual(new Map([[A, studioSummary]]));
    expect(h.requests).toEqual([
      { type: "studioSummaries", scope: "owned", games: [game] },
    ]);

    for (const invalid of [
      { ...studioSummary, reels: 9 },
      { ...studioSummary, targetRtp: "0.96" },
      { ...studioSummary, generated: "false" },
      { ...studioSummary, feature: "unknown" },
    ]) {
      h.reply({ games: [{ ...row, studioSummary: invalid }] });
      await expect(read()).rejects.toMatchObject(invalidResponse);
    }
    for (const games of [
      [{ ...row, gameId: B }],
      [{ ...row, savedAt: 21 }],
      [row, row],
    ]) {
      h.reply({ games });
      await expect(read()).rejects.toMatchObject(invalidResponse);
    }
    h.reply({ games: [] });
    await expect(read()).resolves.toEqual(new Map());
  });

  it("decodes the owned, archived and public scopes", async () => {
    const h = harness();
    h.reply({ games: [ownedRow], next: null, counts });
    await expect(h.client.list(CONTEXT, "owned")).resolves.toEqual({
      games: [ownedRow],
      next: null,
      counts,
    });
    h.reply({ games: [archivedRow], next: { time: 30, gameId: B }, counts });
    await expect(h.client.list(CONTEXT, "archived")).resolves.toEqual({
      games: [archivedRow],
      next: { time: 30, gameId: B },
      counts,
    });
    h.reply({ games: [publicRow], next: null });
    await expect(h.client.list(CONTEXT, "public")).resolves.toEqual({
      games: [publicRow],
      next: null,
    });
    expect(h.requests.at(-1)).toEqual({ type: "list", scope: "public" });
  });

  it.each([
    ["missing counts", "owned", { games: [ownedRow], next: null }],
    [
      "an extra count",
      "owned",
      { games: [ownedRow], next: null, counts: { ...counts, other: 0 } },
    ],
    [
      "an archived row among owned games",
      "owned",
      { games: [archivedRow], next: null, counts },
    ],
    [
      "an active row among archived games",
      "archived",
      { games: [ownedRow], next: null, counts },
    ],
    [
      "a public row among owned games",
      "owned",
      { games: [publicRow], next: null, counts },
    ],
    [
      "counts in the public list",
      "public",
      { games: [publicRow], next: null, counts },
    ],
    [
      "more than a page of rows",
      "owned",
      { games: Array(21).fill(ownedRow), next: null, counts },
    ],
    [
      "a bad cursor",
      "owned",
      { games: [], next: { time: -1, gameId: B }, counts },
    ],
    [
      "a bad row",
      "owned",
      { games: [{ ...ownedRow, gameId: "nope" }], next: null, counts },
    ],
  ] as const)("rejects %s", async (_, scope, page) => {
    const h = harness();
    h.reply(page);
    await expect(h.client.list(CONTEXT, scope)).rejects.toMatchObject(
      invalidResponse,
    );
  });
});

describe("saved-game lifecycle receipts", () => {
  it("renames, archives, duplicates and deletes", async () => {
    const h = harness();
    h.reply(lifecycle);
    await expect(
      h.client.renameGame(CONTEXT, {
        gameId: A,
        title: "Renamed",
        operationId: "rename-1",
      }),
    ).resolves.toEqual(lifecycle);
    expect(h.requests.at(-1)).toEqual({
      type: "renameGame",
      operationId: "rename-1",
      gameId: A,
      title: "Renamed",
    });
    h.reply({ ...lifecycle, archivedAt: 40 });
    await expect(
      h.client.setArchived(CONTEXT, {
        gameId: A,
        archived: true,
        operationId: "archive-1",
      }),
    ).resolves.toEqual({ ...lifecycle, archivedAt: 40 });
    h.reply(duplicate);
    await expect(
      h.client.duplicateGame(CONTEXT, { gameId: A, operationId: "dup-1" }),
    ).resolves.toEqual(duplicate);
    h.reply(deleted);
    await expect(
      h.client.deleteGame(CONTEXT, { gameId: A, operationId: "del-1" }),
    ).resolves.toEqual(deleted);
  });

  const rename = { gameId: A, title: "Renamed", operationId: "op" };
  const archive = { gameId: A, archived: true, operationId: "op" };
  const target = { gameId: A, operationId: "op" };
  type Client = ReturnType<typeof createGamesClient>;

  it.each<[string, unknown, (client: Client) => Promise<unknown>]>([
    [
      "a rename of another game",
      { ...lifecycle, gameId: B },
      (client) => client.renameGame(CONTEXT, rename),
    ],
    [
      "a rename with an extra field",
      { ...lifecycle, extra: true },
      (client) => client.renameGame(CONTEXT, rename),
    ],
    [
      "a rename of an archived game",
      { ...lifecycle, archivedAt: 40 },
      (client) => client.renameGame(CONTEXT, rename),
    ],
    [
      "an archive that left the game active",
      lifecycle,
      (client) => client.setArchived(CONTEXT, archive),
    ],
    [
      "an archive that left the game public",
      { ...lifecycle, archivedAt: 40, visibility: "public" },
      (client) => client.setArchived(CONTEXT, archive),
    ],
    [
      "a duplicate that reused the source",
      { ...duplicate, gameId: A },
      (client) => client.duplicateGame(CONTEXT, target),
    ],
    [
      "an archived duplicate",
      { ...duplicate, archivedAt: 40 },
      (client) => client.duplicateGame(CONTEXT, target),
    ],
    [
      "a delete of another game",
      { ...deleted, gameId: B },
      (client) => client.deleteGame(CONTEXT, target),
    ],
    [
      "a delete that did not happen",
      { ...deleted, deleted: false },
      (client) => client.deleteGame(CONTEXT, target),
    ],
  ])("rejects %s", async (_, value, call) => {
    const h = harness();
    h.reply(value);
    await expect(call(h.client)).rejects.toMatchObject(invalidResponse);
  });
});

describe("linking runs", () => {
  const first = "1".repeat(32);
  const second = "2".repeat(32);
  const link = { operationId: "link-1", gameId: A, runIds: [first, second] };
  const receipt = {
    gameId: A,
    runs: [
      { runId: first, result: "linked" },
      { runId: second, result: "notFound" },
    ],
  };

  it("reports each run", async () => {
    const h = harness();
    h.reply(receipt);
    await expect(h.client.linkRuns(CONTEXT, link)).resolves.toEqual(
      new Map([
        [first, "linked"],
        [second, "notFound"],
      ]),
    );
    expect(h.requests.at(-1)).toEqual({ type: "linkRuns", ...link });
  });

  it.each([
    ["another game", { ...receipt, gameId: B }],
    ["a missing run", { ...receipt, runs: receipt.runs.slice(1) }],
    ["runs out of order", { ...receipt, runs: [...receipt.runs].reverse() }],
    [
      "an unknown result",
      { ...receipt, runs: [receipt.runs[0], { runId: second, result: "ok" }] },
    ],
  ])("rejects an answer with %s", async (_, value) => {
    const h = harness();
    h.reply(value);
    await expect(h.client.linkRuns(CONTEXT, link)).rejects.toMatchObject(
      invalidResponse,
    );
  });
});

describe("saved-game responses", () => {
  const page = { games: [], next: null, counts };

  it("accepts a response at the size limit and rejects one byte more", async () => {
    const h = harness();
    h.use(() => padded(page, RESPONSE_LIMIT));
    await expect(h.client.list(CONTEXT, "owned")).resolves.toEqual(page);
    h.use(() => padded(page, RESPONSE_LIMIT + 1));
    await expect(h.client.list(CONTEXT, "owned")).rejects.toMatchObject(
      invalidResponse,
    );
  });

  it("allows versioned drafts the larger limit", async () => {
    const h = harness();
    h.use(() => padded({ ok: true }, VERSIONED_LIMIT));
    await expect(h.client.versioned(CONTEXT, {})).resolves.toEqual({
      ok: true,
    });
    h.use(() => padded({ ok: true }, VERSIONED_LIMIT + 1));
    await expect(h.client.versioned(CONTEXT, {})).rejects.toMatchObject(
      invalidResponse,
    );
  });

  it("asks the member to sign in again on 401", async () => {
    const h = harness();
    h.use(() => json({}, 401));
    await expect(h.client.list(CONTEXT, "owned")).rejects.toMatchObject({
      code: "unauthenticated",
      status: 401,
    });
  });

  it("keeps the service's code, message and retry delay", async () => {
    const h = harness();
    h.use(() =>
      json(
        { error: { code: "service_busy", message: "Wait.", path: null } },
        503,
        { "Retry-After": "2" },
      ),
    );
    const error: unknown = await h.client
      .list(CONTEXT, "owned")
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(GamesError);
    expect(error).toMatchObject({
      code: "service_busy",
      message: "Wait.",
      status: 503,
      retryAfterMs: 2000,
    });
  });

  it("prepares a create and reads its receipt", async () => {
    const h = harness();
    const receipt = {
      gameId: A,
      contentRevision: 1,
      visibility: "private",
      visibilityRevision: 1,
    };
    h.reply(receipt);
    const prepared = h.client.prepare(CONTEXT, {
      type: "create",
      operationId: "create-1",
      title: "Practice",
      visibility: "private",
    });
    await expect(h.client.send(prepared)).resolves.toEqual(receipt);
    expect(h.requests.at(-1)).toEqual({
      type: "create",
      operationId: "create-1",
      title: "Practice",
      visibility: "private",
    });
    expect(() =>
      h.client.prepare(CONTEXT, {
        type: "create",
        operationId: "create-2",
        title: "x".repeat(64 * 1024),
        visibility: "private",
      }),
    ).toThrow(expect.objectContaining({ code: "game_storage_limit" }));
  });
});

describe("saved-game detail", () => {
  const detail = {
    ...ownedRow,
    lastOpenedAt: null,
    working: {
      activeModel: "solar-ridge",
      view: "targets",
      selectedRunId: null,
      drafts: {},
    },
  };

  it("returns the requested game's identity", async () => {
    const h = harness();
    h.reply(detail);
    await expect(h.client.detail(CONTEXT, A)).resolves.toMatchObject({
      access: "owner",
      gameId: A,
      title: "Alpha",
      archivedAt: null,
      hasStudioDraft: true,
    });
    expect(h.requests.at(-1)).toEqual({ type: "detail", gameId: A });
    await expect(h.client.detail(CONTEXT, B)).rejects.toMatchObject(
      invalidResponse,
    );
  });
});
