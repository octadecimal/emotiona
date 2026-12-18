import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runSweepPoint } from "../analysis/sweep-jobs";
import { prepareSweep, sweepParameters } from "../analysis/sweep";
import { submitGeneration } from "../generation/client";
import { createStudioDraft } from "./draft";
import { fitSession } from "./fit-session";
import { StudioPreviewHost, StudioSavedGameIdProvider } from "./host";
import { decodeLinesDraft, linesAuthoringJson } from "./lines-draft";
import { orchardLines } from "./lines-starter";
import { studioPreviewRegistry } from "./production";
import { encodeEditor } from "./revision-client";
import {
  clearSavedDraftStorage,
  createPreviewPersistence,
  dedupeOwnedGames,
} from "./saved-history";
import { DraftHistorySlot } from "./shell";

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

type ApiOp = { type: string; [key: string]: unknown };

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function createMockGamesServer(initial: GameRecord[]) {
  const games = new Map<string, GameRecord>(
    initial.map((item) => [item.gameId, { ...item }]),
  );
  const operations: ApiOp[] = [];
  let intercept: ((op: ApiOp) => Response | undefined) | undefined;
  let listPageSize = 20;
  let duplicateId = GAME_NEW;
  let createdId = GAME_NEW;

  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const path = requestUrl(input);
    if (path === "/api/auth/me") {
      return Promise.resolve(
        Response.json({ username: OWNER, role: "member" }),
      );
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
    if (custom) return Promise.resolve(custom);

    return Promise.resolve(handleOperation(operation));
  });

  function handleOperation(operation: ApiOp): Response {
    switch (operation.type) {
      case "listStudioTemplates":
        return Response.json({ templates: [] });
      case "saveStudioTemplate":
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
    setIntercept: (fn?: (op: ApiOp) => Response | undefined) => {
      intercept = fn;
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
        <persistence.Chooser open={open} />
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
    expect(
      screen.getByRole("button", { name: "Restore and open Old Archive" }),
    ).toBeVisible();

    // Restore Alpha Fruit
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
      screen.getByRole("button", { name: "Delete Old Archive" }),
    );
    const deleteDialog = await screen.findByRole("alertdialog");
    expect(deleteDialog).toHaveTextContent(
      /Delete “Old Archive” permanently\?/,
    );
    expect(deleteDialog).toHaveTextContent(
      /associated saved-game generation runs and exports/i,
    );
    expect(deleteDialog).toHaveTextContent(
      /Independent copies and personal templates stay intact/i,
    );
    await user.click(
      within(deleteDialog).getByRole("button", { name: "Cancel" }),
    );
    expect(server.games.has(GAME_3)).toBe(true);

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
        <persistence.Chooser open={vi.fn()} />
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
      <StudioPreviewHost
        registry={studioPreviewRegistry}
        viewer={OWNER}
        persistence={persistence}
      >
        <div />
      </StudioPreviewHost>,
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
});

describe("SavedHistory in-draft lifecycle and cross-tab recovery", () => {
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
    const saved = {
      id: GAME_1,
      title: "My Slot",
      version: 1,
      value: draft.revision.get().value,
    };
    const view = render(
      <div className="studio-preview">
        <persistence.History
          draft={draft}
          saved={saved}
          name={saved.title}
          attach={attach}
          open={open}
          close={close}
        />
        <DraftHistorySlot />
      </div>,
    );
    return { draft, attach, open, close, view };
  }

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
        name: "Discard and return to Welcome",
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
    clearSavedDraftStorage(OWNER, GAME_1);
  });
});

describe("job gameId propagation across Generate, Optimize, and Sweep", () => {
  it("passes gameId on generation, sweep, and optimizer submissions and omits it for ephemeral runs", async () => {
    const submittedBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const path = requestUrl(input);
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

    // 1. Generate client
    await expect(
      submitGeneration(
        {
          owner: OWNER,
          id: "a".repeat(32),
          draft: {},
          plan: {},
          settings: {
            seedPrefix: [1, 2, 3],
            seedBudget: 64,
            maxRetained: 64,
            evidenceSeeds: 16,
            enumerationLimit: 1000,
          },
          gameId: GAME_1,
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/Restore the archived game/i);
    expect(submittedBodies[0]?.gameId).toBe(GAME_1);

    // 2. Sweep point
    const draft = createStudioDraft(
      decodeLinesDraft(orchardLines),
      decodeLinesDraft,
      "base",
    );
    const prepared = (() => {
      for (const param of sweepParameters(draft.revision.get().value)) {
        const centerAmount = Number(param.amount);
        const step = Number(param.increment);
        if (centerAmount <= step) continue;
        try {
          return prepareSweep(
            draft.revision.get(),
            param.cell,
            String(centerAmount - step),
            String(centerAmount + step),
            64,
            undefined,
          );
        } catch {
          /* Try next unlocked parameter */
        }
      }
      throw new Error("No sweepable parameter found");
    })();
    await expect(
      runSweepPoint({
        owner: OWNER,
        sweep: prepared,
        point: prepared.points[1]!,
        index: 1,
        studyId: "b".repeat(32),
        sourceMathHash: "c".repeat(64),
        gameId: GAME_1,
        signal: new AbortController().signal,
        publish: () => {},
      }),
    ).rejects.toThrow(/Restore the archived game/i);
    expect(submittedBodies[1]?.gameId).toBe(GAME_1);

    // 3. Optimizer (genetic + lattice) via fitSession
    const session = fitSession(draft);
    await session.start(OWNER, { gameId: GAME_1 });
    expect(submittedBodies[2]?.gameId).toBe(GAME_1);
    expect(session.geneticState.get()).toMatchObject({
      kind: "error",
      message: "Restore the archived game before making changes.",
    });

    // Ephemeral tour run must NOT attach gameId
    await session.start(OWNER, { gameId: GAME_1, ephemeral: true });
    expect(submittedBodies[3]?.gameId).toBeUndefined();
    expect(submittedBodies[3]?.ephemeral).toBe(true);

    // Lattice fit also propagates gameId
    session.setStrategy("lattice");
    await session.start(OWNER, { gameId: GAME_1 });
    expect(submittedBodies[4]?.gameId).toBe(GAME_1);

    // Provider renders cleanly
    render(
      <StudioSavedGameIdProvider gameId={GAME_1}>
        <span data-testid="ctx">ok</span>
      </StudioSavedGameIdProvider>,
    );
    expect(screen.getByTestId("ctx")).toBeVisible();
  });
});
