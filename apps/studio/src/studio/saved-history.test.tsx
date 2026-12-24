import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { onUnauthenticated } from "../auth/client";
import { ParameterSweep } from "../analysis/parameter-sweep";
import { sweepParameters } from "../analysis/sweep";
import { generateActionState } from "../generation/actions";
import { Generate } from "../generation/generate";
import {
  createDraftRuns,
  DraftRunsProvider,
  unlinkedRunsKey,
} from "../runs/draft-runs";
import type { DraftRuns, LinkRuns } from "../runs/draft-runs";
import {
  GenerationSelectionProvider,
  useGenerationSelection,
} from "../runs/selection";
import { analyzeActionState } from "../model/analyze-actions";
import { createStudioDraft } from "../model/draft";
import { fitSession } from "../fit/fit-session";
import { FitView } from "../optimize/fit-view";
import { StudioViewerProvider } from "../stage-kit/viewer";
import { StudioHost } from "./host";
import type { PreviewHistoryProps } from "./host";
import { StudioSavedGameIdProvider } from "../stage-kit/saved-game-id";
import {
  StageInspectorHostProvider,
  StageInspectorPortalHosts,
  StageInspectorScopeProvider,
  useStageInspectorHost,
} from "../stage-kit/inspector-slot";
import type { Stage, StudioRegistry } from "../model/registry";
import {
  decodeLinesDraft,
  draftDimensions,
  linesAuthoringJson,
  resizeDraftDimensions,
} from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { onDemand } from "./on-demand";
import { studioRegistry } from "./production";
import { loadOnDemandCode } from "../tour/test-helpers";
import { decodeEditorJson, encodeEditor } from "../games/revision-client";
import {
  adoptRevisionParts,
  clearSavedDraftStorage,
  createPreviewPersistence,
  dedupeOwnedGames,
} from "./saved-history";
import { DraftHistorySlot, StudioShell } from "./shell";
import { extractDraftAssetIds, themePresets } from "../model/theme-kit";

function deferred<T>() {
  let settle: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

const OWNER = "tester";
const CONTEXT = "c".repeat(43);
const GAME_1 = "11111111-1111-4111-8111-111111111111";
const GAME_2 = "22222222-2222-4222-8222-222222222222";
const GAME_3 = "33333333-3333-4333-8333-333333333333";
const GAME_NEW = "44444444-4444-4444-8444-444444444444";

interface GameRecord {
  gameId: string;
  title: string;
  owner: string;
  createdAt: number;
  savedAt: number;
  contentRevision: number;
  visibility: "public" | "private";
  visibilityRevision: number;
  archivedAt: number | null;
  hasStudioDraft: boolean;
  draftVersion: number;
  definition: string;
  editor: string;
}

function makeGame(
  gameId: string,
  title: string,
  overrides: Partial<GameRecord> = {},
): GameRecord {
  return {
    gameId,
    title,
    owner: OWNER,
    createdAt: 1_700_000_000,
    savedAt: 1_700_000_100,
    contentRevision: 1,
    visibility: "private",
    visibilityRevision: 1,
    archivedAt: null,
    hasStudioDraft: true,
    draftVersion: 1,
    definition: linesAuthoringJson(orchardLines),
    editor: encodeEditor(orchardLines),
    ...overrides,
  };
}

function toOwnerEntry(record: GameRecord) {
  return {
    access: "owner" as const,
    gameId: record.gameId,
    title: record.title,
    owner: record.owner,
    createdAt: record.createdAt,
    savedAt: record.savedAt,
    contentRevision: record.contentRevision,
    visibility: record.visibility,
    visibilityRevision: record.visibilityRevision,
    archivedAt: record.archivedAt,
    hasStudioDraft: record.hasStudioDraft,
  };
}

function toOwnerDetail(record: GameRecord) {
  return {
    ...toOwnerEntry(record),
    lastOpenedAt: null,
    working: {
      activeModel: "solar-ridge",
      view: "targets",
      selectedRunId: null,
      drafts: {},
    },
  };
}

type AssetHandler = (
  method: string,
  gameId: string,
  assetId: string | undefined,
) => Response;

type ApiOp = { type: string; [key: string]: unknown };

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

type Intercept = (
  op: ApiOp,
) => Response | Promise<Response | undefined> | undefined;

function createMockGamesServer(initial: GameRecord[]) {
  const games = new Map<string, GameRecord>(
    initial.map((item) => [item.gameId, { ...item }]),
  );
  const operations: ApiOp[] = [];
  let intercept: Intercept | undefined;
  let listPageSize = 20;
  let duplicateId = GAME_NEW;
  let createdId = GAME_NEW;
  let assetHandler: AssetHandler | undefined;

  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const path = requestUrl(input);
    if (path === "/api/auth/me") {
      return Promise.resolve(
        Response.json({ username: OWNER, role: "member" }),
      );
    }
    const asset = /^\/api\/games\/([^/]+)\/assets(?:\/([^/]+))?$/u.exec(path);
    if (asset) {
      const response = assetHandler?.(
        init?.method ?? "GET",
        asset[1] ?? "",
        asset[2],
      );
      if (response) return Promise.resolve(response);
    }
    if (path !== "/api/games") {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    if (init?.method === "GET") {
      return Promise.resolve(
        Response.json({
          version: 1,
          context: CONTEXT,
          symbolDraftVersion: 1,
          reelDraftVersion: 1,
        }),
      );
    }
    if (typeof init?.body !== "string") {
      throw new Error("Missing /api/games POST body");
    }
    const { operation } = JSON.parse(init.body) as { operation: ApiOp };
    operations.push(operation);
    const custom = intercept?.(operation);
    return Promise.resolve(custom).then(
      (response) => response ?? handleOperation(operation),
    );
  });

  function handleOperation(operation: ApiOp): Response {
    switch (operation.type) {
      case "listStudioTemplates":
        return Response.json({ templates: [] });
      case "saveStudioTemplate":
        if (
          typeof operation.sourceGameId === "string" &&
          !games.has(operation.sourceGameId)
        ) {
          return Response.json(
            {
              error: {
                code: "game_not_found",
                message: "Game or run not found.",
                path: null,
              },
            },
            { status: 404 },
          );
        }
        return Response.json({
          templateId: "55555555-5555-4555-8555-555555555555",
          title: String(operation.title),
          createdAt: 1_700_000_500,
        });
      case "list": {
        const scope = String(operation.scope);
        const search =
          typeof operation.search === "string"
            ? operation.search.toLowerCase()
            : "";
        const allOwned = Array.from(games.values());
        const activeCount = allOwned.filter(
          (g) => g.archivedAt === null,
        ).length;
        const archivedCount = allOwned.filter(
          (g) => g.archivedAt !== null,
        ).length;
        const filtered = allOwned
          .filter((g) =>
            scope === "archived"
              ? g.archivedAt !== null
              : g.archivedAt === null,
          )
          .filter((g) => !search || g.title.toLowerCase().includes(search));
        const after = operation.after as
          { time: number; gameId: string } | undefined;
        let slice = filtered;
        if (after) {
          const idx = filtered.findIndex((g) => g.gameId === after.gameId);
          slice = idx >= 0 ? filtered.slice(idx + 1) : [];
        }
        const page = slice.slice(0, listPageSize);
        const hasMore = slice.length > listPageSize;
        const last = page.at(-1);
        return Response.json({
          games: page.map(toOwnerEntry),
          next:
            hasMore && last
              ? {
                  time:
                    scope === "archived"
                      ? (last.archivedAt ?? 0)
                      : last.savedAt,
                  gameId: last.gameId,
                }
              : null,
          counts: { active: activeCount, archived: archivedCount },
        });
      }
      case "detail":
      case "open": {
        const item = games.get(String(operation.gameId));
        if (!item) {
          return Response.json(
            {
              error: {
                code: "game_not_found",
                message: "Game or run not found.",
                path: null,
              },
            },
            { status: 404 },
          );
        }
        return Response.json(toOwnerDetail(item));
      }
      case "versionedDraft": {
        const item = games.get(String(operation.gameId));
        if (!item) {
          return Response.json(
            {
              error: {
                code: "game_not_found",
                message: "Game or run not found.",
                path: null,
              },
            },
            { status: 404 },
          );
        }
        return Response.json({
          gameId: item.gameId,
          draftVersion: item.draftVersion,
          definition: item.definition,
          editor: item.editor,
        });
      }
      case "revisions": {
        const item = games.get(String(operation.gameId));
        if (!item) {
          return Response.json(
            {
              error: {
                code: "game_not_found",
                message: "Game or run not found.",
                path: null,
              },
            },
            { status: 404 },
          );
        }
        return Response.json({ revisions: [], next: null });
      }
      case "create": {
        const id = createdId;
        const record = makeGame(id, String(operation.title), {
          draftVersion: 0,
        });
        games.set(id, record);
        return Response.json({
          gameId: id,
          contentRevision: 1,
          visibility: "private",
          visibilityRevision: 1,
        });
      }
      case "saveVersionedDraft": {
        const item = games.get(String(operation.gameId));
        if (!item) {
          return Response.json(
            {
              error: {
                code: "game_not_found",
                message: "Game or run not found.",
                path: null,
              },
            },
            { status: 404 },
          );
        }
        if (item.archivedAt !== null) {
          return Response.json(
            {
              error: {
                code: "game_archived",
                message: "Restore the archived game before making changes.",
                path: null,
              },
            },
            { status: 409 },
          );
        }
        item.draftVersion = Number(operation.expectedDraftVersion) + 1;
        item.definition = String(operation.definition);
        item.editor = String(operation.editor);
        item.savedAt += 10;
        return Response.json({
          gameId: item.gameId,
          draftVersion: item.draftVersion,
        });
      }
      case "renameGame": {
        const item = games.get(String(operation.gameId));
        if (!item) {
          return Response.json(
            {
              error: {
                code: "game_not_found",
                message: "Game or run not found.",
                path: null,
              },
            },
            { status: 404 },
          );
        }
        if (item.archivedAt !== null) {
          return Response.json(
            {
              error: {
                code: "game_archived",
                message: "Restore the archived game before making changes.",
                path: null,
              },
            },
            { status: 409 },
          );
        }
        item.title = String(operation.title);
        item.savedAt += 10;
        return Response.json({
          gameId: item.gameId,
          title: item.title,
          visibility: item.visibility,
          visibilityRevision: item.visibilityRevision,
          contentRevision: item.contentRevision,
          savedAt: item.savedAt,
          archivedAt: item.archivedAt,
        });
      }
      case "setArchived": {
        const item = games.get(String(operation.gameId));
        if (!item) {
          return Response.json(
            {
              error: {
                code: "game_not_found",
                message: "Game or run not found.",
                path: null,
              },
            },
            { status: 404 },
          );
        }
        const archived = Boolean(operation.archived);
        if (archived) {
          item.archivedAt = 1_700_000_900;
          if (item.visibility === "public") {
            item.visibility = "private";
            item.visibilityRevision += 1;
          }
        } else {
          item.archivedAt = null;
          item.savedAt += 20;
        }
        return Response.json({
          gameId: item.gameId,
          title: item.title,
          visibility: item.visibility,
          visibilityRevision: item.visibilityRevision,
          contentRevision: item.contentRevision,
          savedAt: item.savedAt,
          archivedAt: item.archivedAt,
        });
      }
      case "duplicateGame": {
        const source = games.get(String(operation.gameId));
        if (!source) {
          return Response.json(
            {
              error: {
                code: "game_not_found",
                message: "Game or run not found.",
                path: null,
              },
            },
            { status: 404 },
          );
        }
        const copy = makeGame(duplicateId, `${source.title} (Copy)`, {
          hasStudioDraft: source.hasStudioDraft,
          definition: source.definition,
          editor: source.editor,
          savedAt: source.savedAt + 30,
        });
        games.set(copy.gameId, copy);
        return Response.json({
          gameId: copy.gameId,
          title: copy.title,
          visibility: "private",
          visibilityRevision: 1,
          contentRevision: 2,
          savedAt: copy.savedAt,
          archivedAt: null,
          hasStudioDraft: copy.hasStudioDraft,
        });
      }
      case "deleteGame": {
        const id = String(operation.gameId);
        if (!games.has(id)) {
          return Response.json(
            {
              error: {
                code: "game_not_found",
                message: "Game or run not found.",
                path: null,
              },
            },
            { status: 404 },
          );
        }
        games.delete(id);
        return Response.json({
          gameId: id,
          deleted: true,
          reclaimedJobs: 2,
          deferredJobs: 0,
          reclaimedExports: 1,
          deferredExports: 0,
        });
      }
      default:
        throw new Error(`Unexpected /api/games op: ${operation.type}`);
    }
  }

  vi.stubGlobal("fetch", fetchMock);
  return {
    games,
    operations,
    fetchMock,
    handleOperation,
    setIntercept: (fn?: Intercept) => {
      intercept = fn;
    },
    setAssets: (handler: AssetHandler) => {
      assetHandler = handler;
    },
    setPageSize: (size: number) => {
      listPageSize = size;
    },
    setDuplicateId: (id: string) => {
      duplicateId = id;
    },
    setCreatedId: (id: string) => {
      createdId = id;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("SavedChooser lifecycle management", () => {
  it("makes list actions available while summary batches fail or finish out of order", async () => {
    const user = userEvent.setup();
    const alpha = makeGame(GAME_1, "Alpha Fruit");
    const beta = makeGame(GAME_2, "Beta Gems");
    const noDraft = makeGame(GAME_3, "No download", {
      hasStudioDraft: false,
    });
    const server = createMockGamesServer([alpha, beta, noDraft]);
    const initial = deferred<Response>();
    const searched = deferred<Response>();
    const failed = deferred<Response>();
    const pending = [initial, searched, failed].values();
    const summaryRequests: unknown[] = [];
    server.setIntercept((op) => {
      if (op.type !== "studioSummaries") return undefined;
      summaryRequests.push(op.games);
      return pending.next().value?.promise;
    });
    const reference = ({ gameId, savedAt, contentRevision }: GameRecord) => ({
      gameId,
      savedAt,
      contentRevision,
    });
    const reply = (game: GameRecord, targetRtp: number, generated: boolean) =>
      Response.json({
        games: [
          {
            ...reference(game),
            studioSummary: {
              reels: 5,
              rows: 3,
              winModel: "lines",
              targetRtp,
              generated,
            },
          },
        ],
      });
    const persistence = createPreviewPersistence(OWNER, () => null);
    render(<persistence.Chooser onOpening={vi.fn()} open={vi.fn()} />);

    expect(
      await screen.findByRole("button", { name: "Open Alpha Fruit" }),
    ).toBeEnabled();
    const actions = screen.getByRole("button", {
      name: "Actions for Alpha Fruit",
    });
    await user.click(actions);
    expect(
      screen.getByRole("button", { name: "Rename Alpha Fruit" }),
    ).toBeEnabled();
    await user.keyboard("{Escape}");
    expect(
      screen.queryByText("Draft", { exact: true }),
    ).not.toBeInTheDocument();
    expect(summaryRequests).toHaveLength(1);
    expect(summaryRequests[0]).toEqual(
      expect.arrayContaining([reference(alpha), reference(beta)]),
    );
    expect(summaryRequests[0]).toHaveLength(2);

    const search = screen.getByRole("searchbox", {
      name: "Search saved games",
    });
    fireEvent.change(search, { target: { value: "Alpha" } });
    await waitFor(() => expect(summaryRequests).toHaveLength(2));
    expect(summaryRequests[1]).toEqual([reference(alpha)]);
    searched.settle(reply(alpha, 0.92, true));
    expect(await screen.findByText("92.00%")).toBeVisible();
    expect(screen.getByText("Generated", { exact: true })).toBeVisible();
    await act(async () => {
      initial.settle(reply(alpha, 0.75, false));
      await initial.promise;
    });
    expect(screen.getByText("92.00%")).toBeVisible();
    expect(screen.queryByText("75.00%")).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "Beta" } });
    expect(
      await screen.findByRole("button", { name: "Open Beta Gems" }),
    ).toBeEnabled();
    expect(summaryRequests[2]).toEqual([reference(beta)]);
    await act(async () => {
      failed.settle(new Response(null, { status: 500 }));
      await failed.promise;
    });
    expect(
      screen.getByRole("button", { name: "Open Beta Gems" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Actions for Beta Gems" }),
    ).toBeEnabled();
    expect(
      screen.queryByText("Draft", { exact: true }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("92.00%")).not.toBeInTheDocument();
  });

  it("summarizes appended pages independently and discards results from the previous archive scope", async () => {
    const user = userEvent.setup();
    const first = makeGame(GAME_1, "Paged active");
    const second = makeGame(GAME_2, "Another active");
    const archived = makeGame(GAME_3, "Paged archived", {
      archivedAt: 1_700_000_500,
    });
    const server = createMockGamesServer([first, second, archived]);
    server.setPageSize(1);
    const initial = deferred<Response>();
    const reference = ({ gameId, savedAt, contentRevision }: GameRecord) => ({
      gameId,
      savedAt,
      contentRevision,
    });
    const reply = (game: GameRecord, targetRtp: number) =>
      Response.json({
        games: [
          {
            ...reference(game),
            studioSummary: {
              reels: 5,
              rows: 3,
              winModel: "lines",
              targetRtp,
              generated: false,
            },
          },
        ],
      });
    const requests: unknown[] = [];
    server.setIntercept((op) => {
      if (op.type !== "studioSummaries") return undefined;
      requests.push(op.games);
      if (op.scope === "archived") return reply(archived, 0.84);
      return requests.length === 1 ? initial.promise : reply(second, 0.93);
    });
    const persistence = createPreviewPersistence(OWNER, () => null);
    render(<persistence.Chooser onOpening={vi.fn()} open={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: "More games" }));
    expect(await screen.findByText("93.00%")).toBeVisible();
    expect(requests).toEqual([[reference(first)], [reference(second)]]);
    expect(
      screen.getByRole("button", { name: "Open Paged active" }),
    ).toBeEnabled();

    await user.click(screen.getByRole("button", { name: /^Archived\s*1$/ }));
    expect(await screen.findByText("84.00%")).toBeVisible();
    expect(requests[2]).toEqual([reference(archived)]);
    await act(async () => {
      initial.settle(reply(first, 0.75));
      await initial.promise;
    });
    expect(screen.getByText("84.00%")).toBeVisible();
    expect(screen.queryByText("75.00%")).not.toBeInTheDocument();
    expect(screen.queryByText("Paged active")).not.toBeInTheDocument();
  });

  it("refreshes a renamed row without dropping its search, loaded pages or pending siblings", async () => {
    const user = userEvent.setup();
    const alpha = makeGame(GAME_1, "Demo Alpha");
    const beta = makeGame(GAME_2, "Demo Beta");
    const gamma = makeGame(GAME_3, "Demo Gamma");
    const renamed = {
      ...alpha,
      title: "Demo Renamed",
      savedAt: alpha.savedAt + 10,
    };
    const server = createMockGamesServer([alpha, beta, gamma]);
    server.setPageSize(2);
    const initial = deferred<Response>();
    const reference = ({ gameId, savedAt, contentRevision }: GameRecord) => ({
      gameId,
      savedAt,
      contentRevision,
    });
    const summary = (game: GameRecord, targetRtp: number) => ({
      ...reference(game),
      studioSummary: {
        reels: 5,
        rows: 3,
        winModel: "lines",
        targetRtp,
        generated: false,
      },
    });
    const requests: unknown[] = [];
    let searching = false;
    server.setIntercept((op) => {
      if (op.type === "list") searching = op.search === "Demo";
      if (op.type !== "studioSummaries") return undefined;
      if (!searching) return Response.json({ games: [] });
      requests.push(op.games);
      if (requests.length === 1) return initial.promise;
      const games =
        requests.length === 2
          ? [summary(gamma, 0.93)]
          : [summary(renamed, 0.92)];
      return Response.json({ games });
    });
    const persistence = createPreviewPersistence(OWNER, () => null);
    render(<persistence.Chooser onOpening={vi.fn()} open={vi.fn()} />);
    const search = await screen.findByRole("searchbox", {
      name: "Search saved games",
    });
    fireEvent.change(search, { target: { value: "Demo" } });
    await waitFor(() => expect(requests).toHaveLength(1));
    await user.click(await screen.findByRole("button", { name: "More games" }));
    expect(await screen.findByText("93.00%")).toBeVisible();
    const listRequests = server.operations.filter(
      (op) => op.type === "list",
    ).length;

    async function renameGame(title: string, newTitle: string) {
      await user.click(
        screen.getByRole("button", { name: `Actions for ${title}` }),
      );
      await user.click(screen.getByRole("button", { name: `Rename ${title}` }));
      const dialog = await screen.findByRole("dialog", { name: "Rename game" });
      const name = within(dialog).getByRole("textbox", { name: "Game name" });
      await user.clear(name);
      await user.type(name, newTitle);
      await user.click(
        within(dialog).getByRole("button", { name: "Save name" }),
      );
      expect(
        await screen.findByRole("button", { name: `Open ${newTitle}` }),
      ).toBeEnabled();
    }

    await renameGame(alpha.title, renamed.title);
    expect(await screen.findByText("92.00%")).toBeVisible();
    expect(requests).toEqual([
      [reference(alpha), reference(beta)],
      [reference(gamma)],
      [reference(renamed)],
    ]);
    await act(async () => {
      initial.settle(
        Response.json({ games: [summary(alpha, 0.75), summary(beta, 0.84)] }),
      );
      await initial.promise;
    });
    expect(await screen.findByText("84.00%")).toBeVisible();
    expect(screen.queryByText("75.00%")).not.toBeInTheDocument();
    await renameGame(renamed.title, "Demo Again");
    expect(screen.getByText("92.00%")).toBeVisible();
    expect(screen.getByText("93.00%")).toBeVisible();
    expect(search).toHaveValue("Demo");
    expect(server.operations.filter((op) => op.type === "list")).toHaveLength(
      listRequests,
    );
    expect(requests).toHaveLength(3);
  });

  it("supports search, Active/Archived filtering with counts, pagination deduplication, rename, duplicate, archive/restore, and delete", async () => {
    const user = userEvent.setup();
    const server = createMockGamesServer([
      makeGame(GAME_1, "Alpha Fruit", { visibility: "public" }),
      makeGame(GAME_2, "Beta Gems"),
      makeGame(GAME_3, "Old Archive", { archivedAt: 1_700_000_500 }),
    ]);
    const persistence = createPreviewPersistence(OWNER, () => null);
    const open = vi.fn();

    render(
      <div className="studio-preview">
        <persistence.Chooser onOpening={vi.fn()} open={open} />
      </div>,
    );

    // Active tab shows account-wide counts (2 Active, 1 Archived)
    const activeTab = await screen.findByRole("button", {
      name: /^Active\s*2$/,
    });
    const archivedTab = screen.getByRole("button", { name: /^Archived\s*1$/ });
    expect(activeTab).toHaveAttribute("aria-pressed", "true");
    expect(archivedTab).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Alpha Fruit")).toBeVisible();
    expect(screen.getByText("Beta Gems")).toBeVisible();
    expect(screen.queryByText("Old Archive")).not.toBeInTheDocument();

    // Search filters active list
    const searchInput = screen.getByRole("searchbox", {
      name: "Search saved games",
    });
    await user.type(searchInput, "Alpha");
    await waitFor(() =>
      expect(screen.queryByText("Beta Gems")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Alpha Fruit")).toBeVisible();
    await user.clear(searchInput);
    expect(await screen.findByText("Beta Gems")).toBeVisible();

    // Rename via Radix Dialog
    await user.click(
      screen.getByRole("button", { name: "Actions for Beta Gems" }),
    );
    await user.click(screen.getByRole("button", { name: "Rename Beta Gems" }));
    const renameDialog = await screen.findByRole("dialog", {
      name: "Rename game",
    });
    const nameInput = within(renameDialog).getByRole("textbox", {
      name: "Game name",
    });
    await user.clear(nameInput);
    await user.type(nameInput, "Beta Deluxe");
    await user.click(
      within(renameDialog).getByRole("button", { name: "Save name" }),
    );
    expect(await screen.findByText("Beta Deluxe")).toBeVisible();
    expect(
      server.operations.some(
        (op) =>
          op.type === "renameGame" &&
          op.gameId === GAME_2 &&
          op.title === "Beta Deluxe",
      ),
    ).toBe(true);

    // Public archive prompts confirmation noting visibility/share revocation
    await user.click(
      screen.getByRole("button", { name: "Actions for Alpha Fruit" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Archive Alpha Fruit" }),
    );
    const archiveDialog = await screen.findByRole("alertdialog");
    expect(archiveDialog).toHaveTextContent(
      /switches its visibility to private, and revokes access/i,
    );
    await user.click(
      within(archiveDialog).getByRole("button", { name: "Archive game" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Alpha Fruit")).not.toBeInTheDocument(),
    );

    // Switch to Archived tab: verify Restore & Open, Restore, Duplicate & Open, Delete permanently (no plain Open)
    await user.click(screen.getByRole("button", { name: /^Archived\s*2$/ }));
    expect(await screen.findByText("Old Archive")).toBeVisible();
    expect(screen.getByText("Alpha Fruit")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Open Old Archive" }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Actions for Old Archive" }),
    );
    expect(
      screen.getByRole("button", { name: "Restore and open Old Archive" }),
    ).toBeVisible();
    await user.keyboard("{Escape}");

    // Restore Alpha Fruit
    await user.click(
      screen.getByRole("button", { name: "Actions for Alpha Fruit" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Restore Alpha Fruit" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Alpha Fruit")).not.toBeInTheDocument(),
    );

    // Delete permanently: cancel first, then confirm and verify localStorage cleared
    localStorage.setItem(
      `emotiona:studio:revision:${OWNER}:${GAME_3}`,
      "rev-1",
    );
    localStorage.setItem(
      `emotiona:studio-preview:${OWNER}:stage:${GAME_3}`,
      "targets",
    );
    await user.click(
      screen.getByRole("button", { name: "Actions for Old Archive" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Delete Old Archive" }),
    );
    const deleteDialog = await screen.findByRole("alertdialog");
    expect(deleteDialog).toHaveTextContent(
      /Delete “Old Archive” permanently\?/,
    );
    expect(deleteDialog).toHaveTextContent(
      /generation runs or exports linked to this saved game \(active downloads finish first\)/i,
    );
    expect(deleteDialog).toHaveTextContent(
      /including runs made before its first save/i,
    );
    expect(deleteDialog).toHaveTextContent(
      /\. Independent copies and personal templates stay intact/,
    );
    await user.click(
      within(deleteDialog).getByRole("button", { name: "Cancel" }),
    );
    expect(server.games.has(GAME_3)).toBe(true);

    await user.click(
      screen.getByRole("button", { name: "Actions for Old Archive" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Delete Old Archive" }),
    );
    const confirmDelete = await screen.findByRole("alertdialog");
    await user.click(
      within(confirmDelete).getByRole("button", {
        name: "Delete permanently",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Old Archive")).not.toBeInTheDocument(),
    );
    expect(server.games.has(GAME_3)).toBe(false);
    expect(
      localStorage.getItem(`emotiona:studio:revision:${OWNER}:${GAME_3}`),
    ).toBeNull();
    expect(
      localStorage.getItem(`emotiona:studio-preview:${OWNER}:stage:${GAME_3}`),
    ).toBeNull();
  });

  it("deduplicates paginated rows by gameId on concurrent saves", async () => {
    const user = userEvent.setup();
    const g1 = makeGame(GAME_1, "First");
    const g2 = makeGame(GAME_2, "Second");
    const server = createMockGamesServer([g1, g2]);
    let pageCalls = 0;
    server.setIntercept((op) => {
      if (op.type !== "list") return undefined;
      pageCalls += 1;
      if (pageCalls === 1) {
        return Response.json({
          games: [toOwnerEntry(g1)],
          next: { time: g1.savedAt, gameId: g1.gameId },
          counts: { active: 2, archived: 0 },
        });
      }
      // Second page overlaps GAME_1 (simulating concurrent save) and adds GAME_2
      return Response.json({
        games: [toOwnerEntry(g1), toOwnerEntry(g2)],
        next: null,
        counts: { active: 2, archived: 0 },
      });
    });

    const persistence = createPreviewPersistence(OWNER, () => null);
    render(
      <div className="studio-preview">
        <persistence.Chooser onOpening={vi.fn()} open={vi.fn()} />
      </div>,
    );
    expect(await screen.findByText("First")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "More games" }));
    expect(await screen.findByText("Second")).toBeVisible();
    expect(screen.getAllByText("First")).toHaveLength(1);
    expect(
      dedupeOwnedGames(
        [toOwnerEntry(g1)],
        [toOwnerEntry(g1), toOwnerEntry(g2)],
      ).map((e) => e.gameId),
    ).toEqual([GAME_1, GAME_2]);
  });

  it("shows a Welcome recovery card on archived ?studio-draft deep links and supports Restore & Open", async () => {
    const user = userEvent.setup();
    createMockGamesServer([
      makeGame(GAME_3, "Archived Gem", { archivedAt: 1_700_000_500 }),
    ]);
    window.history.replaceState(null, "", `/?studio-draft=${GAME_3}`);
    const persistence = createPreviewPersistence(OWNER, () => null);

    render(
      <StudioHost
        registry={studioRegistry}
        viewer={OWNER}
        persistence={persistence}
      />,
    );

    const card = await screen.findByRole("region", {
      name: "Archived saved game",
    });
    expect(card).toHaveTextContent("Archived Gem");
    expect(
      within(card).getByRole("button", { name: "Restore & Open" }),
    ).toBeVisible();
    expect(
      within(card).getByRole("button", { name: "Duplicate" }),
    ).toBeVisible();
    expect(
      within(card).getByRole("button", { name: "Delete permanently" }),
    ).toBeVisible();

    await user.click(
      within(card).getByRole("button", { name: "Restore & Open" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Game overview" }),
    ).toBeVisible();
  });

  it("clears the stale scope list when switching scopes fails and recovers with Try again", async () => {
    const user = userEvent.setup();
    const g1 = makeGame(GAME_1, "Keep Visible");
    const server = createMockGamesServer([g1]);
    let failArchived = true;
    server.setIntercept((op) => {
      if (op.type === "list" && op.scope === "archived" && failArchived) {
        failArchived = false;
        return Response.json(
          {
            error: {
              code: "internal_error",
              message: "Could not load saved games.",
              path: null,
            },
          },
          { status: 500 },
        );
      }
      return undefined;
    });

    const persistence = createPreviewPersistence(OWNER, () => null);
    render(
      <StudioHost
        registry={studioRegistry}
        viewer={OWNER}
        persistence={persistence}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Open Keep Visible" }),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: /^Archived/u }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load saved games.",
    );
    expect(
      screen.queryByRole("button", { name: "Open Keep Visible" }),
    ).toBeNull();
    expect(screen.queryByText("Loading saved games…")).toBeNull();
    expect(screen.queryByText("No archived games.")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No archived games.")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps an already loaded saved games list when a search in the same scope fails and recovers with Try again", async () => {
    const user = userEvent.setup();
    const g1 = makeGame(GAME_1, "Keep Visible");
    const g2 = makeGame(GAME_2, "Other Game");
    const server = createMockGamesServer([g1, g2]);
    let failSearch = true;
    server.setIntercept((op) => {
      if (
        op.type === "list" &&
        op.scope === "owned" &&
        op.search === "Keep" &&
        failSearch
      ) {
        failSearch = false;
        return Response.json(
          {
            error: {
              code: "internal_error",
              message: "Could not load saved games.",
              path: null,
            },
          },
          { status: 500 },
        );
      }
      return undefined;
    });

    const persistence = createPreviewPersistence(OWNER, () => null);
    render(
      <StudioHost
        registry={studioRegistry}
        viewer={OWNER}
        persistence={persistence}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Open Keep Visible" }),
    ).toBeVisible();

    await user.type(screen.getByLabelText("Search saved games"), "Keep");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load saved games.",
    );
    expect(
      screen.getByRole("button", { name: "Open Keep Visible" }),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Open Other Game" }),
      ).toBeNull();
    });
    expect(
      screen.getByRole("button", { name: "Open Keep Visible" }),
    ).toBeVisible();
  });

  it("ignores stale More games responses after scope change and hides stale-scope rows while switching tabs", async () => {
    const user = userEvent.setup();
    const g1 = makeGame(GAME_1, "Active One");
    const g2 = makeGame(GAME_2, "Active Two");
    const g3 = makeGame(GAME_3, "Archived Three", {
      archivedAt: 1_700_000_500,
    });
    const server = createMockGamesServer([g1, g2, g3]);
    const morePage = deferred<Response>();
    const archivedLoad = deferred<Response>();

    server.setIntercept((op) => {
      if (op.type !== "list") return undefined;
      if (op.scope === "owned" && !op.after) {
        return Response.json({
          games: [toOwnerEntry(g1)],
          next: { time: g1.savedAt, gameId: g1.gameId },
          counts: { active: 2, archived: 1 },
        });
      }
      if (op.scope === "owned" && op.after) {
        return morePage.promise;
      }
      if (op.scope === "archived") {
        return archivedLoad.promise;
      }
      return undefined;
    });

    const persistence = createPreviewPersistence(OWNER, () => null);
    render(
      <div className="studio-preview">
        <persistence.Chooser onOpening={vi.fn()} open={vi.fn()} />
      </div>,
    );

    expect(await screen.findByText("Active One")).toBeVisible();

    // Start slow "More games" request, then switch to Archived before it settles
    await user.click(screen.getByRole("button", { name: "More games" }));
    await user.click(screen.getByRole("button", { name: /^Archived\s*1$/ }));

    // While Archived is loading, Active One must NOT be rendered with Archived Restore buttons
    expect(screen.queryByText("Active One")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Restore/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Loading saved games…")).toBeVisible();

    // Resolve the Archived scope load
    archivedLoad.settle(
      Response.json({
        games: [toOwnerEntry(g3)],
        next: null,
        counts: { active: 2, archived: 1 },
      }),
    );
    expect(await screen.findByText("Archived Three")).toBeVisible();

    // Now resolve the stale "More games" response from the previous Active scope
    morePage.settle(
      Response.json({
        games: [toOwnerEntry(g2)],
        next: { time: g2.savedAt, gameId: g2.gameId },
        counts: { active: 2, archived: 1 },
      }),
    );
    await new Promise((resolve) => window.setTimeout(resolve, 20));

    // Stale Active Two must NOT be appended into Archived, and More games must stay absent
    expect(screen.queryByText("Active Two")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "More games" }),
    ).not.toBeInTheDocument();
  });
});

const NO_DRAFT_MESSAGE =
  "This game has no Studio draft, so it can't be opened. Its saved data is kept. You can rename, archive or delete it under Saved games.";

function withoutStudioDraft(
  gameId: string,
  title: string,
  overrides: Partial<GameRecord> = {},
) {
  return makeGame(gameId, title, {
    hasStudioDraft: false,
    draftVersion: 0,
    definition: "",
    editor: "",
    ...overrides,
  });
}

function renderHost() {
  const persistence = createPreviewPersistence(OWNER, () => null);
  render(
    <StudioHost
      registry={studioRegistry}
      viewer={OWNER}
      persistence={persistence}
    />,
  );
}

const draftParam = () =>
  new URLSearchParams(window.location.search).get("studio-draft");

describe("saved games without a Studio draft", () => {
  it("labels their rows and offers no way to open them", async () => {
    const user = userEvent.setup();
    createMockGamesServer([
      withoutStudioDraft(GAME_1, "Old Reels"),
      withoutStudioDraft(GAME_2, "Old Archive", {
        archivedAt: 1_700_000_500,
      }),
    ]);
    const persistence = createPreviewPersistence(OWNER, () => null);
    render(<persistence.Chooser onOpening={vi.fn()} open={vi.fn()} />);

    const active = await screen.findByRole("table", {
      name: "Active saved games",
    });
    expect(within(active).getByText("No Studio draft")).toBeVisible();
    expect(
      within(active).queryByRole("button", { name: "Open Old Reels" }),
    ).toBeNull();
    await user.click(
      within(active).getByRole("button", { name: "Actions for Old Reels" }),
    );
    const actions = screen.getByRole("dialog", {
      name: "Actions for Old Reels",
    });
    for (const action of ["Rename", "Duplicate", "Archive", "Delete"])
      expect(
        within(actions).getByRole("button", { name: `${action} Old Reels` }),
      ).toBeEnabled();

    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /^Archived/u }));
    const archived = await screen.findByRole("table", {
      name: "Archived saved games",
    });
    expect(within(archived).getByText("No Studio draft")).toBeVisible();
    await user.click(
      within(archived).getByRole("button", { name: "Actions for Old Archive" }),
    );
    const archiveActions = screen.getByRole("dialog", {
      name: "Actions for Old Archive",
    });
    expect(
      within(archiveActions).queryByRole("button", {
        name: /(?:Restore|Duplicate) and open/u,
      }),
    ).toBeNull();
    for (const action of ["Restore", "Delete"])
      expect(
        within(archiveActions).getByRole("button", {
          name: `${action} Old Archive`,
        }),
      ).toBeEnabled();
  });

  it("removes a failed link from the URL after explaining why", async () => {
    const server = createMockGamesServer([
      withoutStudioDraft(GAME_1, "Old Reels"),
    ]);
    window.history.replaceState(null, "", `/?studio-draft=${GAME_1}`);
    renderHost();

    expect(await screen.findByText(NO_DRAFT_MESSAGE)).toHaveAttribute(
      "role",
      "alert",
    );
    expect(draftParam()).toBeNull();
    expect(screen.getByRole("heading", { name: "Your games" })).toBeVisible();
    // Only reads, and one load: the game is left as it was.
    expect(
      server.operations
        .map(({ type }) => type)
        .filter((type) => !["list", "listStudioTemplates"].includes(type)),
    ).toEqual(["detail", "versionedDraft"]);
  });

  it("keeps a link whose load failed for another reason", async () => {
    const server = createMockGamesServer([makeGame(GAME_1, "Alpha")]);
    server.setIntercept((operation) =>
      operation.type === "detail"
        ? Response.json(
            {
              error: {
                code: "internal_error",
                message: "Draft read interrupted.",
                path: null,
              },
            },
            { status: 500 },
          )
        : undefined,
    );
    window.history.replaceState(null, "", `/?studio-draft=${GAME_1}`);
    renderHost();

    expect(await screen.findByText("Draft read interrupted.")).toBeVisible();
    expect(draftParam()).toBe(GAME_1);
  });

  it("restores one from an archived link and stays on Welcome", async () => {
    const user = userEvent.setup();
    const server = createMockGamesServer([
      withoutStudioDraft(GAME_3, "Old Archive", {
        archivedAt: 1_700_000_500,
      }),
    ]);
    window.history.replaceState(null, "", `/?studio-draft=${GAME_3}`);
    renderHost();

    const card = await screen.findByRole("region", {
      name: "Archived saved game",
    });
    expect(within(card).getByText("No Studio draft")).toBeVisible();
    expect(card).toHaveTextContent(
      "This saved game is archived and has no Studio draft, so it can't be opened. You can restore it, duplicate it or delete it permanently.",
    );
    expect(
      within(card).queryByRole("button", { name: "Restore & Open" }),
    ).toBeNull();

    await user.click(within(card).getByRole("button", { name: "Restore" }));

    expect(
      await screen.findByText("Restored “Old Archive” to Active."),
    ).toBeVisible();
    expect(
      screen.queryByRole("region", { name: "Archived saved game" }),
    ).toBeNull();
    expect(
      await screen.findByRole("button", { name: /^Active\s*1$/u }),
    ).toBeVisible();
    expect(draftParam()).toBeNull();
    expect(server.games.get(GAME_3)?.archivedAt).toBeNull();
  });

  it("duplicates one from an archived link and stays on Welcome", async () => {
    const user = userEvent.setup();
    createMockGamesServer([
      withoutStudioDraft(GAME_3, "Old Archive", {
        archivedAt: 1_700_000_500,
      }),
    ]);
    window.history.replaceState(null, "", `/?studio-draft=${GAME_3}`);
    renderHost();

    const card = await screen.findByRole("region", {
      name: "Archived saved game",
    });
    await user.click(within(card).getByRole("button", { name: "Duplicate" }));

    expect(
      await screen.findByText("Duplicated “Old Archive (Copy)”."),
    ).toBeVisible();
    const active = await screen.findByRole("table", {
      name: "Active saved games",
    });
    expect(within(active).getByText("Old Archive (Copy)")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Your games" })).toBeVisible();
  });
});

describe("a tour that is still loading when a saved game opens", () => {
  beforeAll(loadOnDemandCode, 60_000);
  type User = ReturnType<typeof userEvent.setup>;
  const REVISION = "66666666-6666-4666-8666-666666666666";
  const click = (user: User, name: string | RegExp) =>
    user.click(screen.getByRole("button", { name }));
  const rowAction = async (user: User, tab: RegExp, name: string) => {
    await user.click(await screen.findByRole("button", { name: tab }));
    if (tab.source.startsWith("^Archived")) {
      await user.click(
        await screen.findByRole("button", { name: "Actions for Old" }),
      );
    }
    return screen.findByRole("button", { name });
  };
  const importDraft = async (user: User) => {
    const historyBtn = screen.queryByRole("button", { name: "Saved history" });
    if (historyBtn?.getAttribute("aria-expanded") === "false") {
      await user.click(historyBtn);
    }
    await user.click(screen.getByText("Personal library"));
    await user.click(screen.getByText("Import definition or table"));
    fireEvent.change(screen.getByLabelText("Import text"), {
      target: { value: linesAuthoringJson(orchardLines) },
    });
    await click(user, "Preview import");
    return screen.findByRole("button", { name: "Create imported draft" });
  };
  const draftMenu = (user: User) => click(user, "Alpha");

  const fromWelcome: [string, string, (user: User) => Promise<HTMLElement>][] =
    [
      ["Open", "/", (user) => rowAction(user, /^Active/u, "Open Alpha")],
      [
        "Restore & Open",
        "/",
        (user) => rowAction(user, /^Archived/u, "Restore and open Old"),
      ],
      [
        "Duplicate & Open",
        "/",
        (user) => rowAction(user, /^Archived/u, "Duplicate and open Old"),
      ],
      [
        "Restore & Open on an archived link",
        `/?studio-draft=${GAME_3}`,
        () => screen.findByRole("button", { name: "Restore & Open" }),
      ],
      [
        "Duplicate on an archived link",
        `/?studio-draft=${GAME_3}`,
        () => screen.findByRole("button", { name: "Duplicate" }),
      ],
      [
        "Copy shared revision",
        `/?studio-share=${GAME_1}&revision=${REVISION}`,
        () => screen.findByRole("button", { name: "Copy shared revision" }),
      ],
      ["Create imported draft", "/", importDraft],
    ];
  const fromGame: [string, (user: User) => Promise<HTMLElement>][] = [
    [
      "Duplicate",
      async (user) => {
        await draftMenu(user);
        return screen.findByRole("button", { name: "Duplicate" });
      },
    ],
    [
      "Fork revision",
      async (user) => {
        await draftMenu(user);
        await click(user, "Saved history");
        await user.selectOptions(
          await screen.findByRole("combobox", { name: "Revision" }),
          REVISION,
        );
        return screen.findByRole("button", { name: "Fork revision" });
      },
    ],
    [
      "Create imported draft",
      async (user) => {
        await draftMenu(user);
        return importDraft(user);
      },
    ],
  ];

  /** The tour waits for Optimize, which the test delivers by hand. */
  function setup(url: string, { holding = false } = {}) {
    window.history.replaceState(null, "", url);
    const user = userEvent.setup();
    const server = createMockGamesServer([
      makeGame(GAME_1, "Alpha"),
      makeGame(GAME_3, "Old", { archivedAt: 1_700_000_500 }),
    ]);
    let held: ApiOp | undefined;
    const answer = deferred<undefined>();
    server.setIntercept((op) => {
      if (holding && op.type !== "list" && op.type !== "listStudioTemplates") {
        held ??= op;
        return answer.promise;
      }
      if (op.type === "revision")
        return Response.json({
          gameId: op.gameId,
          revisionId: REVISION,
          name: "Shared",
          definition: linesAuthoringJson(orchardLines),
          editor: encodeEditor(orchardLines),
        });
      if (op.type === "revisions")
        return Response.json({
          revisions: [
            {
              revisionId: REVISION,
              gameId: op.gameId,
              name: "First",
              draftVersion: 1,
              shareVersion: 0,
              shared: false,
            },
          ],
          next: null,
        });
      return undefined;
    });
    const optimize = deferred<typeof FitView>();
    render(
      <StudioHost
        registry={{
          ...studioRegistry,
          editors: {
            ...studioRegistry.editors,
            optimize: {
              ...studioRegistry.editors.optimize!,
              View: onDemand(() => optimize.promise),
            },
          },
        }}
        viewer={OWNER}
        persistence={createPreviewPersistence(OWNER, () => null)}
      />,
    );
    const loadTour = () =>
      act(async () => {
        optimize.settle(FitView);
        await new Promise((resolve) => window.setTimeout(resolve));
      });
    return {
      user,
      loadTour,
      hold: () => {
        holding = true;
      },
      held: () => held,
      answer,
    };
  }
  const tourIsLoading = () => screen.queryByText("Loading the tour…") !== null;
  const tourIsOpen = () =>
    document.querySelector("[data-tour-sandbox]") !== null;

  it.each(fromWelcome)(
    "is canceled as soon as the member selects %s",
    async (_name, url, find) => {
      const { user, loadTour, hold, held } = setup(url);
      await click(user, "Start live tour");
      const control = await find(user);
      expect(tourIsLoading()).toBe(true);
      hold();
      await user.click(control);
      // The server hasn't answered yet, and the tour's files arrive first.
      await waitFor(() => expect(held()).toBeDefined());
      await loadTour();
      expect(tourIsOpen()).toBe(false);
      expect(tourIsLoading()).toBe(false);
    },
  );

  it.each(fromGame)(
    "is canceled as soon as the member selects %s in an open game",
    async (_name, find) => {
      const { user, loadTour, hold, held } = setup(`/?studio-draft=${GAME_1}`);
      await user.click(await screen.findByRole("button", { name: "Help" }));
      await user.click(
        within(screen.getByRole("dialog", { name: "Live tour" })).getByRole(
          "button",
          { name: /^Start live tour/u },
        ),
      );
      const control = await find(user);
      expect(tourIsLoading()).toBe(true);
      hold();
      await user.click(control);
      await waitFor(() => expect(held()).toBeDefined());
      await loadTour();
      expect(tourIsOpen()).toBe(false);
      expect(tourIsLoading()).toBe(false);
    },
  );

  it("isn't replaced by a linked game that arrives after it", async () => {
    const { user, loadTour, held, answer } = setup(`/?studio-draft=${GAME_1}`, {
      holding: true,
    });
    await waitFor(() => expect(held()).toBeDefined());
    await click(user, "Start live tour");
    await loadTour();
    expect(tourIsOpen()).toBe(true);
    await act(async () => {
      answer.settle(undefined);
      await new Promise((resolve) => window.setTimeout(resolve));
    });
    expect(tourIsOpen()).toBe(true);

    await user.click(screen.getAllByRole("button", { name: "End tour" })[0]!);
    expect(await screen.findByRole("button", { name: "Help" })).toBeVisible();
    expect(tourIsOpen()).toBe(false);
  });

  it("keeps loading when the member only restores a game", async () => {
    const { user } = setup("/");
    await click(user, "Start live tour");
    const restore = await rowAction(user, /^Archived/u, "Restore Old");
    await user.click(restore);
    expect(await screen.findByText(/^Restored/u)).toBeVisible();
    expect(tourIsLoading()).toBe(true);
  });
});

describe("SavedHistory in-draft lifecycle and cross-tab recovery", () => {
  it("keeps the Export save action and the shortcut wired to the same draft", async () => {
    const user = userEvent.setup();
    const server = createMockGamesServer([]);
    const draft = createStudioDraft(
      decodeLinesDraft(orchardLines),
      decodeLinesDraft,
      "base",
    );
    const persistence = createPreviewPersistence(OWNER, () => null);
    const registry: StudioRegistry<LinesDraft> = {
      ...studioRegistry,
      editors: {
        export: {
          requires: [],
          View: ({ draftSave }) =>
            draftSave && (
              <button
                type="button"
                disabled={draftSave.disabled}
                onClick={() => void draftSave.save()}
              >
                Save from Readiness
              </button>
            ),
        },
      },
    };
    function Workspace() {
      const [saved, setSaved] =
        useState<PreviewHistoryProps<LinesDraft>["saved"]>();
      const source = studioRegistry.sources[1]!;
      return (
        <StudioShell
          available={["export"]}
          registry={registry}
          draft={draft}
          source={source}
          stage="export"
          visible
          saved={saved !== undefined}
          onStage={vi.fn()}
          savedHistory={
            <persistence.History
              draft={draft}
              saved={saved}
              name={source.name}
              onOpening={vi.fn()}
              open={vi.fn()}
              close={vi.fn()}
              attach={setSaved}
            />
          }
        />
      );
    }
    render(<Workspace />);
    const exportSave = screen.getByRole("button", {
      name: "Save from Readiness",
    });
    const saveCount = () =>
      server.operations.filter((op) => op.type === "saveVersionedDraft").length;

    act(() => draft.setPending(true, "export"));
    expect(exportSave).toBeDisabled();
    await user.keyboard("{Control>}s{/Control}");
    expect(saveCount()).toBe(0);

    act(() => draft.setPending(false));
    await user.click(exportSave);
    await waitFor(() => expect(exportSave).not.toBeInTheDocument());
    expect(saveCount()).toBe(1);
    expect(server.games.size).toBe(1);

    act(() =>
      draft.edit("Rename symbol", (value) => ({
        ...value,
        symbols: value.symbols.map((symbol, index) =>
          index === 0 ? { ...symbol, name: "Saved jewel" } : symbol,
        ),
      })),
    );
    expect(
      screen.getByRole("button", { name: "Save from Readiness" }),
    ).toBeEnabled();
    const jump = screen.getByRole("button", { name: "Jump to" });
    await user.click(jump);
    await user.keyboard("{Control>}s{/Control}");
    expect(saveCount()).toBe(1);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(jump).toHaveFocus());
    await user.keyboard("{Control>}s{/Control}");

    await waitFor(() => expect(draft.dirty.get()).toBe(false));
    expect(saveCount()).toBe(2);
    expect(server.games.size).toBe(1);
    expect(server.games.get(GAME_NEW)?.editor).toContain("Saved jewel");
    expect(
      screen.queryByRole("button", { name: "Save from Readiness" }),
    ).toBeNull();
  });

  function renderHistory(initialDraft = orchardLines) {
    const draft = createStudioDraft(
      decodeLinesDraft(initialDraft),
      decodeLinesDraft,
      "base",
    );
    const persistence = createPreviewPersistence(OWNER, () => null);
    const attach = vi.fn();
    const open = vi.fn();
    const close = vi.fn();
    function Host() {
      const [saved, setSaved] = useState({
        id: GAME_1,
        title: "My Slot",
        version: 1,
        value: draft.revision.get().value,
      });
      return (
        <div className="studio-preview">
          <persistence.History
            draft={draft}
            saved={saved}
            name={saved.title}
            attach={(next) => {
              attach(next);
              setSaved(next);
            }}
            onOpening={vi.fn()}
            open={open}
            close={close}
          />
          <DraftHistorySlot />
        </div>
      );
    }
    const view = render(<Host />);
    return { draft, attach, open, close, view };
  }

  it("retries the exact lost draft save without duplicating or losing edits", async () => {
    const user = userEvent.setup();
    const server = createMockGamesServer([makeGame(GAME_1, "My Slot")]);
    let receipt: Response | undefined;
    server.setIntercept((op) => {
      if (op.type !== "saveVersionedDraft") return;
      if (receipt) return receipt;
      receipt = server.handleOperation(op);
      throw new TypeError("Lost save response");
    });
    const { draft, attach } = renderHistory();
    draft.edit("Unsaved work", (value) => ({
      ...value,
      symbols: value.symbols.map((symbol, i) =>
        i === 0 ? { ...symbol, name: "Saved Gem" } : symbol,
      ),
    }));
    await user.click(screen.getByText("Save draft"));
    expect(await screen.findByText("Lost save response")).toBeVisible();
    expect(draft.dirty.get()).toBe(true);
    await user.click(screen.getByText("Retry save"));
    await waitFor(() => expect(attach).toHaveBeenCalledTimes(1));
    const saves = server.operations.filter(
      (op) => op.type === "saveVersionedDraft",
    );
    expect(saves[0]?.operationId).toEqual(expect.any(String));
    expect(saves).toEqual([saves[0], saves[0]]);
    expect(server.games.size).toBe(1);
    expect(server.games.get(GAME_1)).toMatchObject({
      draftVersion: 2,
      editor: encodeEditor(draft.revision.get().value),
    });
    expect(server.games.get(GAME_1)?.editor).toContain("Saved Gem");
    expect(draft.dirty.get()).toBe(false);
  });

  describe("revision sharing", () => {
    const privateLine = "Private. Only you can open this game.";
    const publicLine =
      "Public. Signed-in members with a link can copy the revisions you share.";
    const changed =
      "This game changed in another tab. Check who can open it, then try again.";
    const partial =
      "This game is now public, but the revision isn't shared. Select Share revision to try again.";
    const failed = "Couldn't check who can open this game.";
    const confirm = "Make public and share";
    const share = "Share revision";
    const stop = "Stop sharing revision";
    const hide = "Make private";

    function failure(code: string, status = 409) {
      return Response.json(
        { error: { code, message: "Request failed", path: null } },
        { status },
      );
    }

    function setup(
      visibility: GameRecord["visibility"] = "private",
      shared = false,
      legacy = false,
    ) {
      const user = userEvent.setup();
      const server = createMockGamesServer([
        makeGame(GAME_1, "My Slot", { visibility, contentRevision: 7 }),
      ]);
      const game = server.games.get(GAME_1)!;
      const revision = {
        gameId: GAME_1,
        revisionId: GAME_2,
        name: "Baseline",
        draftVersion: 1,
        shared,
        shareVersion: 3,
      };
      localStorage.setItem(
        `emotiona:studio:revision:${OWNER}:${GAME_1}`,
        GAME_2,
      );
      function respond(op: ApiOp) {
        switch (op.type) {
          case "runs":
            return Response.json({
              gameId: GAME_1,
              revision: game.contentRevision,
              runs: legacy ? [{ runId: GAME_3 }] : [],
              nextOrdinal: null,
            });
          case "revisions":
            return Response.json({ revisions: [revision], next: null });
          case "setVisibility":
            game.visibility = op.visibility === "public" ? "public" : "private";
            game.visibilityRevision++;
            revision.shared = false;
            return Response.json(toOwnerEntry(game));
          case "setRevisionSharing":
            revision.shared = op.shared === true;
            revision.shareVersion++;
            return Response.json(revision);
          default:
            return server.handleOperation(op);
        }
      }
      server.setIntercept(respond);
      const { draft } = renderHistory();
      const click = async (name: string) =>
        user.click(await screen.findByRole("button", { name }));
      return {
        game,
        revision,
        draft,
        server,
        respond,
        click,
        open: async () => {
          await click("Saved history");
          await screen.findByText(
            visibility === "public" ? publicLine : privateLine,
          );
        },
        requests: (type: string) =>
          server.operations.filter((op) => op.type === type),
      };
    }

    it("confirms both changes, discloses original runs, restores focus and announces only verified results", async () => {
      const { open, click, requests } = setup("private", false, true);
      await open();
      await click(share);
      const dialog = await screen.findByRole("alertdialog", {
        name: "Share “Baseline”?",
      });
      expect(
        within(dialog).getByRole("button", { name: "Make public and share" }),
      ).toHaveClass("button-primary");
      expect(dialog).toHaveTextContent(
        "This makes “My Slot” public. Any signed-in member with the link can see and copy this revision, including its artwork. Your draft, other revisions and generated runs stay private.",
      );
      expect(dialog).toHaveTextContent(
        "This game also has results from the original Studio. While it is public, other members can find the game and read and copy those results through the API, even without the link.",
      );
      await click("Cancel");
      await waitFor(() => expect(screen.getByText(share)).toHaveFocus());
      expect(requests("setVisibility")).toHaveLength(0);
      await click(share);
      await click(confirm);
      await waitFor(() =>
        expect(screen.getByText("Shared revision link")).toHaveFocus(),
      );
      const status = screen.getByText("Revision shared");
      expect(status).toHaveAttribute("role", "status");
      expect(screen.getByText(publicLine)).toBeVisible();
      expect(
        screen.getByText(
          "Other members can also find this game and read its original Studio results through the API.",
        ),
      ).toBeVisible();
      expect(requests("runs")[0]).toMatchObject({
        limit: 1,
        expectedRevision: 7,
      });
      expect(requests("setVisibility")[0]).toMatchObject({
        expectedContentRevision: 7,
        expectedVisibilityRevision: 1,
        visibility: "public",
      });
      expect(requests("setRevisionSharing")[0]).toMatchObject({
        expectedVisibilityRevision: 2,
        expectedShareVersion: 3,
        shared: true,
      });
      await click(stop);
      await waitFor(() => expect(status).toHaveTextContent("Sharing stopped"));
      expect(screen.getByText(publicLine)).toBeVisible();
      await click(share);
      await waitFor(() => expect(status).toHaveTextContent("Revision shared"));
      await click(hide);
      const privateDialog = await screen.findByRole("alertdialog", {
        name: "Make “My Slot” private?",
      });
      expect(
        within(privateDialog).getByRole("button", { name: "Make private" }),
      ).toHaveClass("button-danger");
      expect(privateDialog).toHaveTextContent(
        "Every shared link to this game stops working. Making the game public again doesn't bring them back. You would need to share each revision again. Copies that other members already made stay theirs.",
      );
      await click("Cancel");
      await waitFor(() => expect(screen.getByText(hide)).toHaveFocus());
      await click(hide);
      await click(hide);
      await waitFor(() => expect(screen.getByText(privateLine)).toHaveFocus());
      expect(status).toHaveTextContent("Game is private");
      expect(screen.queryByText("Shared revision link")).toBeNull();
      expect(screen.getByText(share)).toBeEnabled();
    });

    it.each([401, 408, 429])(
      "keeps a visibility request and its message on HTTP %i",
      async (status) => {
        const { open, click, respond, requests, server } = setup();
        await open();
        await click(share);
        const expired = vi.fn();
        const off = onUnauthenticated(expired);
        try {
          server.setIntercept((op) =>
            op.type === "setVisibility"
              ? failure("temporary", status)
              : respond(op),
          );
          await click(confirm);
          const alert = await screen.findByRole("alert");
          expect(screen.getByRole("alertdialog")).toContainElement(alert);
          expect(alert).toHaveTextContent(
            status === 401 ? "Sign in to continue saving." : "Request failed",
          );
          expect(expired).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
          server.setIntercept(respond);
          await click(confirm);
          expect(await screen.findByText("Revision shared")).toBeVisible();
          const writes = requests("setVisibility");
          expect(writes[0]?.operationId).toEqual(expect.any(String));
          expect(writes).toEqual([writes[0], writes[0]]);
        } finally {
          off();
        }
      },
    );

    it.each([401, 408, 429])(
      "retries the same share after HTTP %i and a failed access read",
      async (status) => {
        const { open, click, respond, requests, server } = setup("public");
        await open();
        const expired = vi.fn();
        const off = onUnauthenticated(expired);
        try {
          server.setIntercept((op) => {
            if (op.type === "setRevisionSharing")
              return failure("temporary", status);
            if (requests("setRevisionSharing").length && op.type === "detail")
              throw new TypeError("Offline");
            return respond(op);
          });
          await click(share);
          await screen.findByText("Try again");
          expect(expired).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
          server.setIntercept(respond);
          await click("Try again");
          const writes = requests("setRevisionSharing");
          expect(writes[0]?.operationId).toEqual(expect.any(String));
          expect(writes).toEqual([writes[0], writes[0]]);
          expect(await screen.findByText("Revision shared")).toBeVisible();
        } finally {
          off();
        }
      },
    );

    it("loads revisions for compare and fork despite a failed runs read and interrupted preload", async () => {
      const { server, respond, click, requests } = setup("public", true);
      const preload = deferred<Response>();
      server.setIntercept((op) => {
        if (op.type === "revisions" && requests("revisions").length === 1)
          return preload.promise;
        if (op.type === "runs") return failure("temporary", 503);
        return respond(op);
      });
      await waitFor(() => expect(requests("revisions")).toHaveLength(1));
      await click("Saved history");
      expect(await screen.findByText(failed)).toBeVisible();
      expect(screen.getByText("Compare with current draft")).toBeEnabled();
      expect(screen.getByText("Fork revision")).toBeEnabled();
      expect(screen.getByText(stop)).toBeDisabled();
      expect(screen.queryByText("Shared revision link")).toBeNull();
      preload.settle(Response.json({ revisions: [], next: null }));
      server.setIntercept(respond);
      await click("Try again");
      expect(await screen.findByText("Shared revision link")).toBeVisible();
      expect(screen.getByText(stop)).toBeEnabled();
    });

    it("keeps the public warning but hides links until access can be checked", async () => {
      const { open, click, respond, server, requests } = setup();
      await open();
      await click(share);
      server.setIntercept((op) => {
        if (op.type === "setRevisionSharing") {
          respond(op);
          return failure("timeout", 408);
        }
        if (requests("setRevisionSharing").length && op.type === "runs")
          return failure("temporary", 429);
        return respond(op);
      });
      await click(confirm);
      expect(await screen.findByText(publicLine)).toBeVisible();
      expect(screen.queryByText("Shared revision link")).toBeNull();
      expect(screen.getByText(stop)).toBeDisabled();
      expect(screen.getByText("Try again")).toBeEnabled();
    });

    it("does not replay a pending share when retrying an unrelated privacy check", async () => {
      const { open, click, respond, server, requests } = setup("public");
      await open();
      server.setIntercept((op) =>
        op.type === "setRevisionSharing"
          ? failure("timeout", 408)
          : respond(op),
      );
      await click(share);
      await screen.findByText("Try again");
      server.setIntercept((op) =>
        op.type === "runs" ? failure("temporary", 429) : respond(op),
      );
      await click(hide);
      await screen.findByText(failed);
      server.setIntercept(respond);
      await click("Try again");
      await screen.findByText(publicLine);
      expect(requests("setRevisionSharing")).toHaveLength(1);
    });

    it("focuses retry when cancellation cannot refresh visibility", async () => {
      const { open, click, respond, server } = setup();
      await open();
      await click(share);
      server.setIntercept((op) =>
        op.type === "runs" ? failure("temporary", 503) : respond(op),
      );
      await click("Cancel");
      await waitFor(() => expect(screen.getByText("Try again")).toHaveFocus());
    });

    it.each(["game_archived", "game_not_found"])(
      "focuses recovery if confirmation returns %s",
      async (code) => {
        const { open, click, respond, server } = setup();
        await open();
        await click(share);
        server.setIntercept((op) =>
          op.type === "setVisibility"
            ? failure(code, code === "game_archived" ? 409 : 404)
            : respond(op),
        );
        await click(confirm);
        const recovery = await screen.findByRole("region", {
          name: /draft recovery/iu,
        });
        await waitFor(() => expect(recovery).toHaveFocus());
      },
    );

    it("never assumes private when the run check fails", async () => {
      const { server, respond, click } = setup("public");
      server.setIntercept((op) =>
        op.type === "runs" ? Response.json({}) : respond(op),
      );
      await click("Saved history");
      expect(await screen.findByText(failed)).toBeVisible();
      expect(screen.queryByText(privateLine)).toBeNull();
      expect(screen.getByText(share)).toBeDisabled();
      server.setIntercept(respond);
      await click("Try again");
      expect(await screen.findByText(publicLine)).toBeVisible();
    });

    it.each(["game_revision_conflict", "game_audience_changed"])(
      "refreshes on %s without publishing again",
      async (code) => {
        const { open, server, respond, click, requests, game } = setup();
        await open();
        await click(share);
        game.visibility = "public";
        const detail = deferred<Response>();
        const reads = requests("detail").length;
        server.setIntercept((op) => {
          if (op.type === "setVisibility") return failure(code);
          if (op.type === "detail") return detail.promise;
          return respond(op);
        });
        await click(confirm);
        await waitFor(() => expect(requests("detail")).toHaveLength(reads + 1));
        const dialog = screen.queryByRole("alertdialog");
        detail.settle(respond({ type: "detail", gameId: GAME_1 }));
        expect(await screen.findByText(changed)).toBeVisible();
        await waitFor(() => expect(screen.getByText(share)).toHaveFocus());
        expect(dialog).not.toBeNull();
        expect(screen.queryByRole("alertdialog")).toBeNull();
        expect(screen.getByText(publicLine)).toBeVisible();
        expect(requests("setVisibility")).toHaveLength(1);
        expect(requests("setRevisionSharing")).toHaveLength(0);
      },
    );

    it.each([share, stop, hide])(
      "checks before %s even if another tab restored the same audience",
      async (button) => {
        const { open, click, game, revision, requests } = setup(
          "public",
          button !== share,
        );
        await open();
        game.visibilityRevision += 2;
        if (button !== share) game.visibility = "private";
        revision.shared = false;
        await click(button);
        expect(await screen.findByText(changed)).toBeVisible();
        expect(screen.queryByText("Shared revision link")).toBeNull();
        expect(requests("setVisibility")).toHaveLength(0);
        expect(requests("setRevisionSharing")).toHaveLength(0);
      },
    );

    it.each(["archived", "deleted"])(
      "uses recovery when %s elsewhere",
      async (mode) => {
        const { open, click, game, server } = setup("public");
        await open();
        if (mode === "archived") game.archivedAt = 5;
        else server.games.delete(GAME_1);
        await click(share);
        expect(
          await screen.findByRole("region", { name: /draft recovery/iu }),
        ).toBeVisible();
        expect(screen.queryByText(privateLine)).toBeNull();
        for (const name of [share, hide, "Try again"]) {
          const button = screen.queryByText(name);
          if (button) expect(button).toBeDisabled();
        }
      },
    );

    it("replays a lost publish exactly and stops when a later change supersedes its receipt", async () => {
      const { open, click, server, game, respond, requests } = setup();
      await open();
      await click(share);
      let receipt: Response | undefined;
      server.setIntercept((op) => {
        if (op.type !== "setVisibility") return respond(op);
        if (receipt) return receipt;
        receipt = respond(op);
        throw new TypeError("Lost response");
      });
      await click(confirm);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Lost response",
      );
      game.visibilityRevision++;
      game.visibility = "private";
      game.contentRevision++;
      await click(confirm);
      expect(await screen.findByText(changed)).toBeVisible();
      const writes = requests("setVisibility");
      expect(writes[0]?.operationId).toEqual(expect.any(String));
      expect(writes).toEqual([writes[0], writes[0]]);
      expect(requests("setRevisionSharing")).toHaveLength(0);
      expect(screen.getByText(privateLine)).toBeVisible();
    });

    it.each(["gameId", "visibility"])(
      "rejects the wrong %s in a publish receipt",
      async (field) => {
        const { open, click, server, respond, requests } = setup();
        await open();
        await click(share);
        server.setIntercept((op) =>
          op.type === "setVisibility"
            ? Response.json({
                gameId: GAME_1,
                visibility: "public",
                visibilityRevision: 2,
                contentRevision: 7,
                [field]: field === "gameId" ? GAME_2 : "private",
              })
            : respond(op),
        );
        await click(confirm);
        expect(await screen.findByRole("alert")).toHaveTextContent(
          "Invalid visibility receipt.",
        );
        expect(requests("setRevisionSharing")).toHaveLength(0);
      },
    );

    it("waits for both reads before announcing a retried make-private", async () => {
      const { open, click, server, respond, requests } = setup("public", true);
      await open();
      await click(hide);
      let receipt: Response | undefined;
      const list = deferred<Response>();
      server.setIntercept((op) => {
        if (op.type === "revisions") return list.promise;
        if (op.type !== "setVisibility") return respond(op);
        if (receipt) return receipt;
        receipt = respond(op);
        throw new TypeError("Lost response");
      });
      await click(hide);
      await screen.findByRole("alert");
      const reads = requests("revisions").length;
      await click(hide);
      await waitFor(() =>
        expect(requests("revisions")).toHaveLength(reads + 1),
      );
      expect(screen.queryByText("Game is private")).toBeNull();
      expect(screen.queryByText(privateLine)).toBeNull();
      list.settle(respond({ type: "revisions" }));
      expect(await screen.findByText("Game is private")).toBeVisible();
      const writes = requests("setVisibility");
      expect(writes[0]?.operationId).toEqual(expect.any(String));
      expect(writes).toEqual([writes[0], writes[0]]);
      expect(screen.queryByText("Shared revision link")).toBeNull();
    });

    it("retries an already-public game's lost share and trusts a later unshare over its receipt", async () => {
      const { open, click, server, respond, revision, requests } =
        setup("public");
      await open();
      let receipt: Response | undefined;
      server.setIntercept((op) => {
        if (op.type !== "setRevisionSharing") return respond(op);
        if (receipt) return receipt;
        receipt = respond(op);
        revision.shared = false;
        revision.shareVersion++;
        throw new TypeError("Lost response");
      });
      await click(share);
      expect(await screen.findByText("Lost response")).toBeVisible();
      expect(screen.getByText(publicLine)).toBeVisible();
      await click(share);
      expect(await screen.findByText(changed)).toBeVisible();
      expect(screen.queryByText("Revision shared")).toBeNull();
      expect(screen.queryByText("Shared revision link")).toBeNull();
      const writes = requests("setRevisionSharing");
      expect(writes[0]?.operationId).toEqual(expect.any(String));
      expect(writes).toEqual([writes[0], writes[0]]);
    });

    it("does not offer to retry a lost share against another selection", async () => {
      const { open, click, respond, server, revision, requests } =
        setup("public");
      const other = { ...revision, revisionId: GAME_3, name: "Different" };
      server.setIntercept((op) => {
        if (op.type === "revisions")
          return Response.json({ revisions: [revision, other], next: null });
        if (op.type === "setRevisionSharing")
          throw new TypeError("Lost response");
        return respond(op);
      });
      await open();
      await click(share);
      expect(await screen.findByText("Try again")).toBeVisible();
      const user = userEvent.setup();
      const select = screen.getByRole("combobox", { name: "Revision" });
      await user.selectOptions(select, GAME_3);
      expect(screen.queryByText("Try again")).toBeNull();
      expect(screen.queryByText("Lost response")).toBeNull();
      await user.selectOptions(select, GAME_2);
      server.setIntercept((op) =>
        op.type === "revisions"
          ? Response.json({ revisions: [revision, other], next: null })
          : respond(op),
      );
      await click(share);
      expect(await screen.findByText("Revision shared")).toBeVisible();
      const writes = requests("setRevisionSharing");
      expect(writes).toEqual([writes[0], writes[0]]);
      await user.selectOptions(select, GAME_3);
      expect(screen.queryByText("Revision shared")).toBeNull();
    });

    it("shows a confirmed share when only the response was lost", async () => {
      const { open, click, server, respond } = setup();
      await open();
      await click(share);
      server.setIntercept((op) => {
        const response = respond(op);
        if (op.type === "setRevisionSharing")
          throw new TypeError("Lost response");
        return response;
      });
      await click(confirm);
      await waitFor(() =>
        expect(screen.getByText("Shared revision link")).toHaveFocus(),
      );
      expect(screen.getByText("Revision shared")).toBeVisible();
      expect(screen.queryByText("Try again")).toBeNull();
    });

    it("checks both reads after cancelling an uncertain make-private", async () => {
      const { open, click, server, respond } = setup("public", true);
      await open();
      await click(hide);
      server.setIntercept((op) => {
        const response = respond(op);
        if (op.type === "setVisibility")
          throw new TypeError("Connection closed");
        return response;
      });
      await click(hide);
      await screen.findByRole("alert");
      await click("Cancel");
      expect(await screen.findByText(privateLine)).toBeVisible();
      expect(screen.queryByText("Shared revision link")).toBeNull();
    });

    it("retains the exact share after losing the response and the refresh", async () => {
      const { open, click, server, respond, requests } = setup();
      await open();
      await click(share);
      let lost = false;
      server.setIntercept((op) => {
        if (op.type === "setRevisionSharing") {
          lost = true;
          throw new TypeError("offline");
        }
        if (lost) throw new TypeError("offline");
        return respond(op);
      });
      await click(confirm);
      expect(
        await screen.findByText(
          "This game is now public, but Studio couldn't confirm whether the revision is shared.",
        ),
      ).toBeVisible();
      expect(screen.getByText(publicLine)).toBeVisible();
      expect(screen.queryByRole("alertdialog")).toBeNull();
      server.setIntercept(respond);
      await click("Try again");
      expect(await screen.findByText("Revision shared")).toBeVisible();
      const writes = requests("setRevisionSharing");
      expect(writes[0]?.operationId).toEqual(expect.any(String));
      expect(writes).toEqual([writes[0], writes[0]]);
      expect(requests("setVisibility")).toHaveLength(1);
    });

    it("allows autosave while sharing and preserves the partial result through another autosave", async () => {
      const { open, click, draft, server, respond, requests } = setup();
      await open();
      const pending = deferred<Response>();
      server.setIntercept((op) =>
        op.type === "setRevisionSharing" ? pending.promise : respond(op),
      );
      function edit(name: string) {
        draft.edit(name, (value) => ({
          ...value,
          symbols: value.symbols.map((v, i) => (i === 0 ? { ...v, name } : v)),
        }));
      }
      edit("First");
      await click(share);
      expect(screen.queryByText(/original Studio/u)).toBeNull();
      await click(confirm);
      await waitFor(() =>
        expect(requests("setRevisionSharing")).toHaveLength(1),
      );
      await waitFor(() => expect(draft.dirty.get()).toBe(false), {
        timeout: 3000,
      });
      pending.settle(failure("game_storage_limit", 422));
      expect(await screen.findByText(partial)).toBeVisible();
      expect(screen.getByText(publicLine)).toBeVisible();
      edit("Second");
      await waitFor(() => expect(draft.dirty.get()).toBe(false), {
        timeout: 3000,
      });
      expect(screen.getByText(partial)).toBeVisible();
      expect(requests("saveVersionedDraft")).toHaveLength(2);
      expect(requests("setVisibility")).toHaveLength(1);
    });
  });

  it("disables Duplicate while dirty with inline hint, and prompts Save & archive vs Discard edits & archive", async () => {
    const user = userEvent.setup();
    const server = createMockGamesServer([makeGame(GAME_1, "My Slot")]);
    const { draft, close } = renderHistory();

    // Clean state: Duplicate is enabled
    const duplicateBtn = await screen.findByRole("button", {
      name: "Duplicate",
    });
    expect(duplicateBtn).toBeEnabled();

    // Make draft dirty
    draft.edit("Edit symbol", (value) => ({
      ...value,
      symbols: value.symbols.map((s, i) =>
        i === 0 ? { ...s, name: "Edited Gem" } : s,
      ),
    }));
    await waitFor(() => expect(duplicateBtn).toBeDisabled());
    expect(screen.getByText("Save changes before duplicating")).toBeVisible();

    // Archive while dirty prompts Save & archive or Discard edits & archive
    await user.click(screen.getByRole("button", { name: "Archive" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(/unsaved edits/i);
    await user.click(
      within(dialog).getByRole("button", { name: "Save & archive" }),
    );
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    const types = server.operations.map((op) => op.type);
    const saveIdx = types.indexOf("saveVersionedDraft");
    const archiveIdx = types.indexOf("setArchived");
    expect(saveIdx).toBeGreaterThan(-1);
    expect(archiveIdx).toBeGreaterThan(saveIdx);
  });

  it("recovers from cross-tab 409 game_archived via Restore and retry save or Save edits as new game without losing edits", async () => {
    const user = userEvent.setup();
    const server = createMockGamesServer([
      makeGame(GAME_1, "My Slot", { archivedAt: 1_700_000_500 }),
    ]);
    const { draft, attach } = renderHistory();

    draft.edit("Unsaved work", (value) => ({
      ...value,
      symbols: value.symbols.map((s, i) =>
        i === 0 ? { ...s, name: "Preserved Gem" } : s,
      ),
    }));

    await user.click(screen.getByRole("button", { name: "Save draft" }));
    const banner = await screen.findByRole("region", {
      name: "Archived draft recovery",
    });
    expect(banner).toHaveTextContent(/archived in another tab/i);
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();

    // Option 1: Restore and retry save
    await user.click(
      within(banner).getByRole("button", { name: "Restore and retry save" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Archived draft recovery" }),
      ).not.toBeInTheDocument(),
    );
    expect(server.games.get(GAME_1)?.archivedAt).toBeNull();
    expect(attach).toHaveBeenCalledWith(
      expect.objectContaining({
        id: GAME_1,
        version: 2,
      }),
    );

    // Archive again in another tab, make another edit, and choose "Save edits as new game"
    server.games.get(GAME_1)!.archivedAt = 1_700_000_800;
    draft.edit("More edits", (value) => ({
      ...value,
      symbols: value.symbols.map((s, i) =>
        i === 0 ? { ...s, name: "Brand New Gem" } : s,
      ),
    }));
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    const banner2 = await screen.findByRole("region", {
      name: "Archived draft recovery",
    });
    await user.click(
      within(banner2).getByRole("button", { name: "Save edits as new game" }),
    );
    await waitFor(() =>
      expect(attach).toHaveBeenCalledWith(
        expect.objectContaining({
          id: GAME_NEW,
          version: 1,
        }),
      ),
    );
    expect(server.games.get(GAME_NEW)?.editor).toContain("Brand New Gem");
  });

  it("recovers from cross-tab 404 game_not_found, omits dead sourceGameId from PersonalLibrary, and saves as new game or discards", async () => {
    const user = userEvent.setup();
    const server = createMockGamesServer([]); // GAME_1 deleted elsewhere
    const { draft, attach } = renderHistory();

    const banner = await screen.findByRole("region", {
      name: "Deleted draft recovery",
    });
    expect(banner).toHaveTextContent(/deleted in another tab/i);

    // PersonalLibrary must omit the dead sourceGameId when saving a template
    const historyToggle = screen.getByRole("button", { name: "Saved history" });
    if (historyToggle.getAttribute("aria-expanded") === "false") {
      await user.click(historyToggle);
    }
    await user.click(screen.getByText("Personal library"));
    await user.click(
      await screen.findByRole("button", { name: "Save draft as template" }),
    );
    await waitFor(() =>
      expect(
        server.operations.some((op) => op.type === "saveStudioTemplate"),
      ).toBe(true),
    );
    const templateOp = server.operations.find(
      (op) => op.type === "saveStudioTemplate",
    );
    expect(templateOp).not.toHaveProperty("sourceGameId");

    // Edit draft and choose "Save as new game"
    draft.edit("Surviving edit", (value) => ({
      ...value,
      symbols: value.symbols.map((s, i) =>
        i === 0 ? { ...s, name: "Recovered Gem" } : s,
      ),
    }));
    await user.click(
      within(banner).getByRole("button", { name: "Save as new game" }),
    );
    await waitFor(() =>
      expect(attach).toHaveBeenCalledWith(
        expect.objectContaining({
          id: GAME_NEW,
          version: 1,
        }),
      ),
    );
    expect(server.games.get(GAME_NEW)?.editor).toContain("Recovered Gem");
  });

  describe("artwork when saving edits as a new game", () => {
    const ART = "a".repeat(64);
    const LOGO = "b".repeat(64);
    const dressed = decodeLinesDraft({
      ...orchardLines,
      symbols: orchardLines.symbols.map((symbol, index) =>
        index === 0
          ? {
              ...symbol,
              artwork: {
                assetId: ART,
                mimeType: "image/png",
                width: 64,
                height: 64,
              },
            }
          : symbol,
      ),
      themeKit: { ...themePresets["obsidian-gold"], logoAssetId: LOGO },
    });

    function copyingAssets(available: readonly string[]) {
      let last = "";
      const uploads: string[] = [];
      const handler: AssetHandler = (method, gameId, assetId) => {
        if (method === "POST") {
          uploads.push(gameId);
          return Response.json({
            assetId: last,
            mimeType: "image/png",
            width: 64,
            height: 64,
            bytes: 3,
            url: `/api/games/${gameId}/assets/${last}`,
          });
        }
        last = assetId ?? "";
        if (gameId !== GAME_1 || !available.includes(last))
          return Response.json(
            {
              error: {
                code: "asset_not_found",
                message: "Artwork asset not found.",
                path: null,
              },
            },
            { status: 404 },
          );
        return new Response(new Uint8Array([1, 2, 3]), {
          headers: { "Content-Type": "image/png" },
        });
      };
      return { handler, uploads };
    }

    const savedEditor = (server: ReturnType<typeof createMockGamesServer>) =>
      decodeLinesDraft(
        decodeEditorJson(server.games.get(GAME_NEW)?.editor ?? ""),
      );

    async function openArchivedRecovery(
      user: ReturnType<typeof userEvent.setup>,
    ) {
      const server = createMockGamesServer([
        makeGame(GAME_1, "My Slot", { archivedAt: 1_700_000_500 }),
      ]);
      const history = renderHistory(dressed);
      history.draft.edit("Unsaved work", (value) => ({
        ...value,
        symbols: value.symbols.map((symbol, index) =>
          index === 1 ? { ...symbol, name: "Edited" } : symbol,
        ),
      }));
      await user.click(screen.getByRole("button", { name: "Save draft" }));
      const save = await screen.findByRole("button", {
        name: "Save edits as new game",
      });
      return { server, save, ...history };
    }

    it("copies artwork out of an archived game", async () => {
      const user = userEvent.setup();
      const { server, save, draft, attach } = await openArchivedRecovery(user);
      const { handler, uploads } = copyingAssets([ART, LOGO]);
      server.setAssets(handler);
      const edited = draft.revision.get();
      await user.click(save);
      await waitFor(() => expect(attach).toHaveBeenCalled());
      expect(uploads).toEqual([GAME_NEW, GAME_NEW]);
      expect([...extractDraftAssetIds(savedEditor(server))]).toEqual([
        ART,
        LOGO,
      ]);
      expect(savedEditor(server).symbols[1]?.name).toBe("Edited");
      expect(draft.revision.get()).toBe(edited);
      expect(draft.dirty.get()).toBe(false);
    });

    it("retries a temporary copy failure without dropping artwork", async () => {
      const user = userEvent.setup();
      const { server, save, attach } = await openArchivedRecovery(user);
      server.setAssets(() => new Response(null, { status: 503 }));
      await user.click(save);
      expect(
        await screen.findByText(/artwork service could not finish/iu),
      ).toBeVisible();
      expect(attach).not.toHaveBeenCalled();

      server.setAssets(copyingAssets([ART, LOGO]).handler);
      await user.click(save);
      await waitFor(() => expect(attach).toHaveBeenCalled());
      expect(
        server.operations.filter(({ type }) => type === "create"),
      ).toHaveLength(1);
      expect(extractDraftAssetIds(savedEditor(server)).size).toBe(2);
    });

    it("strips artwork that a deleted game took with it", async () => {
      const user = userEvent.setup();
      const server = createMockGamesServer([]);
      server.setAssets(copyingAssets([]).handler);
      const { draft, attach } = renderHistory(dressed);
      await user.click(
        await screen.findByRole("button", { name: "Save as new game" }),
      );
      await waitFor(() => expect(attach).toHaveBeenCalled());
      const saved = savedEditor(server);
      expect(extractDraftAssetIds(saved).size).toBe(0);
      expect(saved.themeKit).toEqual(themePresets["obsidian-gold"]);
      expect(draft.revision.get().value).toEqual(saved);
      expect(draft.dirty.get()).toBe(false);
      expect(
        screen.getByText(/without artwork that could not be copied/iu),
      ).toBeVisible();
    });
  });

  it("discards and returns to Welcome from cross-tab 404 game_not_found", async () => {
    const user = userEvent.setup();
    createMockGamesServer([]); // GAME_1 deleted elsewhere
    localStorage.setItem(
      `emotiona:studio:revision:${OWNER}:${GAME_1}`,
      "rev-1",
    );
    const { close } = renderHistory();

    const banner = await screen.findByRole("region", {
      name: "Deleted draft recovery",
    });
    await user.click(
      within(banner).getByRole("button", {
        name: "Discard and return to Studio home",
      }),
    );
    expect(close).toHaveBeenCalledTimes(1);
    expect(
      localStorage.getItem(`emotiona:studio:revision:${OWNER}:${GAME_1}`),
    ).toBeNull();
  });

  it("deletes permanently from Draft popover and clears localStorage draft keys", async () => {
    const user = userEvent.setup();
    const server = createMockGamesServer([makeGame(GAME_1, "My Slot")]);
    localStorage.setItem(
      `emotiona:studio:revision:${OWNER}:${GAME_1}`,
      "rev-1",
    );
    localStorage.setItem(
      `emotiona:studio-preview:${OWNER}:selection:${GAME_1}`,
      "symbol\nsym-1",
    );
    localStorage.setItem(
      unlinkedRunsKey(OWNER, GAME_1),
      JSON.stringify({ ["1".repeat(32)]: true }),
    );
    const { close } = renderHistory();

    await user.click(
      await screen.findByRole("button", { name: "Delete permanently" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Delete permanently" }),
    );
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(server.games.has(GAME_1)).toBe(false);
    expect(
      localStorage.getItem(`emotiona:studio:revision:${OWNER}:${GAME_1}`),
    ).toBeNull();
    expect(
      localStorage.getItem(
        `emotiona:studio-preview:${OWNER}:selection:${GAME_1}`,
      ),
    ).toBeNull();
    expect(localStorage.getItem(unlinkedRunsKey(OWNER, GAME_1))).toBeNull();
    clearSavedDraftStorage(OWNER, GAME_1);
  });

  it("replaces stale failed saveRetry on Save & archive so latest edits are persisted before archiving", async () => {
    const user = userEvent.setup();
    const server = createMockGamesServer([makeGame(GAME_1, "My Slot")]);
    let failFirstSave = true;
    server.setIntercept((op) => {
      if (op.type === "saveVersionedDraft" && failFirstSave) {
        failFirstSave = false;
        return Response.json(
          {
            error: {
              code: "internal_error",
              message: "Temporary save failure.",
              path: null,
            },
          },
          { status: 500 },
        );
      }
      return undefined;
    });
    const { draft, close } = renderHistory();

    draft.edit("First edit", (value) => ({
      ...value,
      symbols: value.symbols.map((s, i) =>
        i === 0 ? { ...s, name: "Stale Gem" } : s,
      ),
    }));
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Temporary save failure/i,
    );

    // Edit again after failed save so saveRetry holds stale payload
    draft.edit("Second edit", (value) => ({
      ...value,
      symbols: value.symbols.map((s, i) =>
        i === 0 ? { ...s, name: "Latest Edit Gem" } : s,
      ),
    }));

    await user.click(screen.getByRole("button", { name: "Archive" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Save & archive" }),
    );
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(server.games.get(GAME_1)?.editor).toContain("Latest Edit Gem");
    expect(server.games.get(GAME_1)?.archivedAt).not.toBeNull();
  });

  it("pauses autosave while the dirty-archive prompt is open so Discard edits & archive never saves", async () => {
    const user = userEvent.setup();
    const server = createMockGamesServer([makeGame(GAME_1, "My Slot")]);
    const { draft, close } = renderHistory();

    draft.edit("Temporary edit", (value) => ({
      ...value,
      symbols: value.symbols.map((s, i) =>
        i === 0 ? { ...s, name: "Should Not Autosave" } : s,
      ),
    }));
    await user.click(screen.getByRole("button", { name: "Archive" }));
    const dialog = await screen.findByRole("alertdialog");

    // Wait longer than the 750ms autosave debounce while prompt is open
    await new Promise((resolve) => window.setTimeout(resolve, 900));
    expect(
      server.operations.some((op) => op.type === "saveVersionedDraft"),
    ).toBe(false);

    await user.click(
      within(dialog).getByRole("button", { name: "Discard edits & archive" }),
    );
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(
      server.operations.some((op) => op.type === "saveVersionedDraft"),
    ).toBe(false);
    expect(server.games.get(GAME_1)?.archivedAt).not.toBeNull();
  });

  it("enters deleted-draft recovery when PersonalLibrary hits 404 game_not_found after a cross-tab delete", async () => {
    const user = userEvent.setup();
    const server = createMockGamesServer([makeGame(GAME_1, "My Slot")]);
    renderHistory();

    // Wait for clean mount to load revisions, open Saved history, then delete the game in another tab
    await waitFor(() =>
      expect(server.operations.some((op) => op.type === "revisions")).toBe(
        true,
      ),
    );
    const historyToggle = screen.getByRole("button", { name: "Saved history" });
    if (historyToggle.getAttribute("aria-expanded") === "false") {
      await user.click(historyToggle);
    }
    server.games.delete(GAME_1);

    await user.click(screen.getByText("Personal library"));
    await user.click(
      await screen.findByRole("button", { name: "Save draft as template" }),
    );

    // SavedHistory must enter deleted-draft recovery and omit dead sourceGameId
    expect(
      await screen.findByRole("region", { name: "Deleted draft recovery" }),
    ).toBeVisible();

    // Retrying "Save draft as template" now omits sourceGameId and succeeds
    await user.click(
      screen.getByRole("button", { name: "Save draft as template" }),
    );
    await waitFor(() => {
      const templateOps = server.operations.filter(
        (op) => op.type === "saveStudioTemplate",
      );
      expect(templateOps).toHaveLength(2);
      expect(templateOps[0]).toHaveProperty("sourceGameId", GAME_1);
      expect(templateOps[1]).not.toHaveProperty("sourceGameId");
    });
  });

  it("aborts archiving and shows an error when checking game sharing status fails transiently", async () => {
    const user = userEvent.setup();
    const server = createMockGamesServer([
      makeGame(GAME_1, "Public Slot", { visibility: "public" }),
    ]);
    server.setIntercept((op) => {
      if (op.type === "detail") {
        return Response.json(
          {
            error: {
              code: "service_unavailable",
              message: "Service temporarily unavailable.",
              path: null,
            },
          },
          { status: 503 },
        );
      }
      return undefined;
    });
    const { close } = renderHistory();

    await user.click(await screen.findByRole("button", { name: "Archive" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Could not verify this game’s sharing status before archiving/i,
    );
    expect(server.operations.some((op) => op.type === "setArchived")).toBe(
      false,
    );
    expect(close).not.toHaveBeenCalled();
  });
});

describe("component-level useStudioSavedGameId() propagation across Generate, Sweep, and Optimize", () => {
  function stubGenerationEndpoint() {
    const submittedBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const path = requestUrl(input);
        if (path === "/api/auth/me") {
          return Promise.resolve(
            Response.json({ username: OWNER, role: "member" }),
          );
        }
        if (path === "/api/generation/jobs" && typeof init?.body === "string") {
          const parsed = JSON.parse(init.body) as Record<string, unknown>;
          submittedBodies.push(parsed);
          return Promise.resolve(
            Response.json(
              {
                error: {
                  code: "game_archived",
                  message: "Restore the archived game before making changes.",
                  path: null,
                },
              },
              { status: 409 },
            ),
          );
        }
        return Promise.resolve(new Response(null, { status: 404 }));
      }),
    );
    return submittedBodies;
  }

  const noop = () => {};
  function InspectorWrapper({
    stage,
    children,
  }: {
    stage: Stage;
    children: React.ReactNode;
  }) {
    const host = useStageInspectorHost(noop, noop);
    return (
      <StageInspectorHostProvider store={host.store}>
        <StageInspectorScopeProvider
          stageId={stage}
          active
          openInspector={noop}
          closeInspector={noop}
        >
          {children}
        </StageInspectorScopeProvider>
        <StageInspectorPortalHosts
          stages={[stage]}
          activeStage={stage}
          available
          setStageHost={host.setStageHost}
        />
      </StageInspectorHostProvider>
    );
  }

  /** The runs a first save would link. */
  async function listedRuns(runs: DraftRuns) {
    const link = vi.fn<LinkRuns>().mockResolvedValue("deleted");
    runs.claim(OWNER, GAME_1, link)();
    await Promise.resolve();
    return link.mock.calls[0]?.[1] ?? [];
  }

  it.each([
    { label: "a saved game", gameId: GAME_1, listed: false },
    { label: "an unsaved draft", gameId: undefined, listed: true },
  ])(
    "submits a sweep from $label (listed: $listed)",
    async ({ gameId, listed }) => {
      const user = userEvent.setup();
      const submittedBodies = stubGenerationEndpoint();
      const draft = createStudioDraft(
        decodeLinesDraft(orchardLines),
        decodeLinesDraft,
        "base",
      );
      const param = sweepParameters(draft.revision.get().value).find(
        (p) =>
          p.kind === "paytable-award" &&
          p.label.includes("Diamond") &&
          Number(p.amount) > Number(p.increment),
      )!;
      if (param.kind !== "paytable-award")
        throw new Error("Expected paytable award");
      const centerAmount = Number(param.amount);
      const step = Number(param.increment);

      const runs = createDraftRuns();
      render(
        <DraftRunsProvider value={runs}>
          <GenerationSelectionProvider owner={OWNER} storage="memory">
            <StudioSavedGameIdProvider gameId={gameId}>
              <InspectorWrapper stage="analyze">
                <ParameterSweep draft={draft} owner={OWNER} />
              </InspectorWrapper>
            </StudioSavedGameIdProvider>
          </GenerationSelectionProvider>
        </DraftRunsProvider>,
      );

      await user.selectOptions(
        screen.getByRole("combobox", { name: "Parameter" }),
        param.key,
      );
      const lowerInput = screen.getByRole("textbox", { name: /Lower bound/i });
      const upperInput = screen.getByRole("textbox", { name: /Upper bound/i });
      await user.clear(lowerInput);
      await user.type(lowerInput, String(centerAmount - step));
      await user.clear(upperInput);
      await user.type(upperInput, String(centerAmount + step));
      const action =
        analyzeActionState(draft).get().views?.["Parameter Sweep"]?.primary;
      expect(action).toMatchObject({ label: "Run sweep", disabled: false });
      act(() => action?.onClick());
      await waitFor(() =>
        expect(submittedBodies.length).toBeGreaterThanOrEqual(1),
      );
      expect(submittedBodies[0]?.gameId).toBe(gameId);
      expect(submittedBodies[0]?.sweep).toBeDefined();
      expect(await listedRuns(runs)).toEqual(
        listed ? submittedBodies.map(({ id }) => id) : [],
      );
    },
  );

  it.each([
    { label: "an unsaved draft", gameId: undefined, listed: true },
    { label: "a saved game", gameId: GAME_1, listed: false },
  ])(
    "submits a search from $label (listed: $listed)",
    async ({ gameId, listed }) => {
      const submittedBodies = stubGenerationEndpoint();
      const draft = createStudioDraft(
        decodeLinesDraft(orchardLines),
        decodeLinesDraft,
        "base",
      );
      const runs = createDraftRuns();
      render(
        <DraftRunsProvider value={runs}>
          <GenerationSelectionProvider owner={OWNER} storage="memory">
            <StudioSavedGameIdProvider gameId={gameId}>
              <InspectorWrapper stage="generate">
                <Generate
                  stage="generate"
                  draft={draft}
                  available={["game", "targets", "generate"]}
                  openStage={noop}
                  inspect={noop}
                />
              </InspectorWrapper>
            </StudioSavedGameIdProvider>
          </GenerationSelectionProvider>
        </DraftRunsProvider>,
      );
      const start = generateActionState(draft).get()?.actions.primary;
      expect(start?.label).toBe("Start search");
      act(() => start?.onClick());
      await waitFor(() => expect(submittedBodies).toHaveLength(1));
      expect(submittedBodies[0]?.driver).toBe("lines-generation-v1");
      expect(submittedBodies[0]?.gameId).toBe(gameId);
      expect(await listedRuns(runs)).toEqual(
        listed ? [submittedBodies[0]?.id] : [],
      );
    },
  );

  it("lets no late recovery interrupt a sweep the member started", async () => {
    const submittedBodies = stubGenerationEndpoint();
    const draft = createStudioDraft(
      decodeLinesDraft(orchardLines),
      decodeLinesDraft,
      "base",
    );
    const never = () => new Promise<never>(() => undefined);
    const answer = fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      requestUrl(input) === "/api/generation/history"
        ? never()
        : answer(input, init),
    );
    const Recovery = () => <p>{useGenerationSelection()?.recoveryStatus}</p>;
    render(
      <GenerationSelectionProvider
        owner={OWNER}
        draftScopeKey="draft"
        savedGameId={GAME_1}
        resolveCurrentDraft={never}
      >
        <Recovery />
        <InspectorWrapper stage="analyze">
          <ParameterSweep draft={draft} owner={OWNER} />
        </InspectorWrapper>
      </GenerationSelectionProvider>,
    );
    expect(screen.getByText("checking")).toBeInTheDocument();
    const user = userEvent.setup();
    const param = sweepParameters(draft.revision.get().value).find(
      (p) =>
        p.kind === "paytable-award" &&
        p.label.includes("Diamond") &&
        Number(p.amount) > Number(p.increment),
    )!;
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Parameter" }),
      param.key,
    );
    act(() =>
      analyzeActionState(draft)
        .get()
        .views?.["Parameter Sweep"]?.primary?.onClick(),
    );
    await waitFor(() => expect(submittedBodies).not.toHaveLength(0));
    expect(screen.getByText("idle")).toBeInTheDocument();
  });

  it("propagates useStudioSavedGameId() from FitView component and omits gameId on ephemeral runs", async () => {
    const user = userEvent.setup();
    const submittedBodies = stubGenerationEndpoint();
    const draft = createStudioDraft(
      decodeLinesDraft(orchardLines),
      decodeLinesDraft,
      "base",
    );

    render(
      <StudioViewerProvider viewer={OWNER}>
        <StudioSavedGameIdProvider gameId={GAME_1}>
          <InspectorWrapper stage="optimize">
            <FitView
              stage="optimize"
              draft={draft}
              available={["game", "targets", "optimize", "generate"]}
              openStage={noop}
              inspect={noop}
            />
          </InspectorWrapper>
        </StudioSavedGameIdProvider>
      </StudioViewerProvider>,
    );

    const runButtons = await screen.findAllByRole("button", {
      name: /Run optimization/i,
    });
    await user.click(runButtons[0]!);
    await waitFor(() =>
      expect(submittedBodies.length).toBeGreaterThanOrEqual(1),
    );
    expect(submittedBodies[0]?.gameId).toBe(GAME_1);
    expect(submittedBodies[0]?.driver).toBe("lines-optimizer-v2");

    // Ephemeral tour runs omit gameId; lattice runs propagate gameId
    const session = fitSession(draft);
    await session.start(OWNER, { gameId: GAME_1, ephemeral: true });
    expect(submittedBodies[1]?.gameId).toBeUndefined();
    expect(submittedBodies[1]?.ephemeral).toBe(true);

    session.setStrategy("lattice");
    await session.start(OWNER, { gameId: GAME_1 });
    expect(submittedBodies[2]?.gameId).toBe(GAME_1);
    expect(submittedBodies[2]?.driver).toBe("lines-optimizer-v1");
  });

  it("adopts artwork and the theme only with presentation", () => {
    const plain = decodeLinesDraft(orchardLines);
    const dressed = decodeLinesDraft({
      ...orchardLines,
      symbols: orchardLines.symbols.map((symbol) => ({
        ...symbol,
        artwork: {
          assetId: "a".repeat(64),
          mimeType: "image/webp",
          width: 32,
          height: 32,
          fit: "cover",
        },
      })),
      themeKit: themePresets["crimson-royal"],
    });
    const adopted = adoptRevisionParts(plain, dressed, ["presentation"]);
    expect(adopted).toEqual(dressed);
    expect(linesAuthoringJson(adopted)).toBe(linesAuthoringJson(plain));
    expect(adoptRevisionParts(plain, dressed, ["lines", "targets"])).toEqual(
      plain,
    );
    // Adopting an undecorated revision removes both.
    expect(adoptRevisionParts(dressed, plain, ["presentation"])).toEqual(plain);
    expect(adoptRevisionParts(dressed, plain, ["lines"]).themeKit).toEqual(
      themePresets["crimson-royal"],
    );
  });

  it("enforces cross-dimension and layout compatibility in adoptRevisionParts", () => {
    const grid6x4 = resizeDraftDimensions(decodeLinesDraft(orchardLines), {
      reels: 6,
      rows: 4,
    });
    const grid6x4Renamed = decodeLinesDraft({
      ...grid6x4,
      symbols: grid6x4.symbols.map((sym) =>
        sym.id === "cherry" ? { ...sym, name: "Crimson Cherry" } : sym,
      ),
    });
    const grid3x3 = resizeDraftDimensions(decodeLinesDraft(orchardLines), {
      reels: 3,
      rows: 3,
    });

    // Dimension-independent presentation & targets adopt across any grid size
    const adopted = adoptRevisionParts(grid3x3, grid6x4Renamed, [
      "presentation",
      "targets",
    ]);
    expect(adopted.symbols[0]?.name).toBe("Crimson Cherry");
    expect(draftDimensions(adopted)).toEqual({ reels: 3, rows: 3 });

    // Dimension-dependent groups reject mismatched dimensions with resize/fork guidance
    for (const group of ["lines", "payouts", "features"] as const) {
      expect(() =>
        adoptRevisionParts(grid3x3, grid6x4Renamed, [group]),
      ).toThrow(/resize.*fork/iu);
    }

    // Incompatible staggered layout rejects conflicting lines
    const staggered6x4 = resizeDraftDimensions(
      grid6x4,
      { reels: 6, rows: 4 },
      { heights: [1, 4, 4, 4, 4, 4], inactive: [] },
    );
    const highLineRev = decodeLinesDraft({
      ...grid6x4,
      lines: [{ id: "row-3", rows: [3, 3, 3, 3, 3, 3] }],
    });
    expect(() =>
      adoptRevisionParts(staggered6x4, highLineRev, ["lines"]),
    ).toThrow(/layout|fork/iu);
  });
});
