import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Studio } from "../studio";
import { parseRunSpec } from "../targets/service";
import { createGamesClient } from "./client";
import type { GameEntry, GamesClient, OwnedEntry, PublicEntry } from "./client";
import { createFixedDraft } from "./fixed-draft";
import { GameSettings } from "./game-settings";
import { dedupeGames, GameBrowser } from "./game-views";
import { SaveController } from "./save-controller";

const A = "2feb45a0-513c-412f-8e22-2f7f30c5eff2";
const B = "b6a6979d-9bdc-46aa-9f31-3f7f7a4c1745";
const C = "6d21c630-6bef-47cc-a478-c4bbc1a8c7ad";
const CONTEXT = "a".repeat(43);
const OWNER = "test";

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

function editSeed(seed: string) {
  const draft = createFixedDraft(spec);
  return { ...draft, targets: { ...draft.targets, seed } };
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

function ownedEntry(overrides: Partial<OwnedEntry> = {}): OwnedEntry {
  return {
    access: "owner",
    gameId: A,
    owner: OWNER,
    title: "Solar Alpha",
    visibility: "private",
    visibilityRevision: 1,
    contentRevision: 1,
    createdAt: 100,
    savedAt: 200,
    archivedAt: null,
    hasStudioDraft: false,
    ...overrides,
  };
}

function publicEntry(overrides: Partial<PublicEntry> = {}): PublicEntry {
  return {
    access: "public",
    gameId: C,
    owner: "other-member",
    title: "Community Gold",
    publicChangedAt: 300,
    publicRevision: 1,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
});

describe("GameBrowser lifecycle UI", () => {
  it("supports My games, Archived (with counts), and view-only Public games plus row lifecycle actions", async () => {
    const user = userEvent.setup();
    let owned: OwnedEntry[] = [
      ownedEntry({ gameId: A, title: "Private Alpha", visibility: "private" }),
      ownedEntry({ gameId: B, title: "Public Beta", visibility: "public" }),
    ];
    let archived: OwnedEntry[] = [];
    const pub: PublicEntry[] = [publicEntry()];

    const client = {
      list: vi.fn(
        (
          _context: string,
          scope: "owned" | "archived" | "public",
          options?: { search?: string },
        ) => {
          const term = options?.search?.toLowerCase() ?? "";
          if (scope === "public") {
            return Promise.resolve({
              games: pub.filter(
                (g) =>
                  g.title.toLowerCase().includes(term) ||
                  g.owner.toLowerCase().includes(term),
              ),
              next: null,
            });
          }
          const source = scope === "owned" ? owned : archived;
          return Promise.resolve({
            games: source.filter((g) => g.title.toLowerCase().includes(term)),
            next: null,
            counts: { active: owned.length, archived: archived.length },
          });
        },
      ),
      renameGame: vi.fn(
        (_context: string, input: { gameId: string; title: string }) => {
          owned = owned.map((g) =>
            g.gameId === input.gameId
              ? { ...g, title: input.title, savedAt: 250 }
              : g,
          );
          return Promise.resolve({
            gameId: input.gameId,
            title: input.title,
            visibility: "private" as const,
            visibilityRevision: 1,
            contentRevision: 1,
            savedAt: 250,
            archivedAt: null,
          });
        },
      ),
      duplicateGame: vi.fn((_context: string, input: { gameId: string }) => {
        const source =
          owned.find((g) => g.gameId === input.gameId) ??
          archived.find((g) => g.gameId === input.gameId);
        const copyId = "5eee67d1-df9b-491a-85c0-251d5fbb7e61";
        const copy = ownedEntry({
          gameId: copyId,
          title: `${source?.title ?? "Game"} (Copy)`,
          visibility: "private",
          savedAt: 260,
        });
        owned = [copy, ...owned];
        return Promise.resolve({
          gameId: copy.gameId,
          title: copy.title,
          visibility: "private" as const,
          visibilityRevision: 1,
          contentRevision: 2,
          savedAt: 260,
          archivedAt: null,
          hasStudioDraft: false,
        });
      }),
      setArchived: vi.fn(
        (_context: string, input: { gameId: string; archived: boolean }) => {
          if (input.archived) {
            const target = owned.find((g) => g.gameId === input.gameId)!;
            owned = owned.filter((g) => g.gameId !== input.gameId);
            const moved: OwnedEntry = {
              ...target,
              visibility: "private",
              visibilityRevision: target.visibilityRevision + 1,
              archivedAt: 400,
            };
            archived = [moved, ...archived];
            return Promise.resolve({
              gameId: moved.gameId,
              title: moved.title,
              visibility: "private" as const,
              visibilityRevision: moved.visibilityRevision,
              contentRevision: moved.contentRevision,
              savedAt: moved.savedAt,
              archivedAt: 400,
            });
          }
          const target = archived.find((g) => g.gameId === input.gameId)!;
          archived = archived.filter((g) => g.gameId !== input.gameId);
          const restored: OwnedEntry = {
            ...target,
            archivedAt: null,
            savedAt: 450,
          };
          owned = [restored, ...owned];
          return Promise.resolve({
            gameId: restored.gameId,
            title: restored.title,
            visibility: "private" as const,
            visibilityRevision: restored.visibilityRevision,
            contentRevision: restored.contentRevision,
            savedAt: 450,
            archivedAt: null,
          });
        },
      ),
      deleteGame: vi.fn((_context: string, input: { gameId: string }) => {
        owned = owned.filter((g) => g.gameId !== input.gameId);
        archived = archived.filter((g) => g.gameId !== input.gameId);
        return Promise.resolve({
          gameId: input.gameId,
          deleted: true as const,
          reclaimedJobs: 0,
          deferredJobs: 0,
          reclaimedExports: 0,
          deferredExports: 0,
        });
      }),
    } as unknown as GamesClient;

    localStorage.setItem(`emotiona:studio:revision:${OWNER}:${A}`, "rev-1");

    render(
      <GameBrowser
        client={client}
        connect={() => Promise.resolve(CONTEXT)}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onCloseAutoFocus={vi.fn()}
        busy={false}
        failure={null}
        accountUsername={OWNER}
      />,
    );

    await screen.findByRole("button", { name: "Open Private Alpha" });
    const filter = screen.getByRole("group", { name: "Game list filter" });
    expect(
      within(filter).getByRole("button", { name: /My games\s*2/u }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(filter).getByRole("button", { name: /Archived\s*0/u }),
    ).toBeVisible();

    // Rename Private Alpha
    await user.click(
      screen.getByRole("button", { name: "Rename Private Alpha" }),
    );
    const renameDialog = screen.getByRole("dialog", { name: "Rename game" });
    const nameInput = within(renameDialog).getByLabelText("Game name");
    await user.clear(nameInput);
    await user.type(nameInput, "Renamed Alpha");
    await user.click(
      within(renameDialog).getByRole("button", { name: "Save name" }),
    );
    await screen.findByRole("button", { name: "Open Renamed Alpha" });

    // Archive Public Beta requires confirmation alertdialog
    await user.click(
      screen.getByRole("button", { name: "Archive Public Beta" }),
    );
    const archiveDialog = screen.getByRole("alertdialog", {
      name: /Archive “Public Beta”\?/u,
    });
    expect(archiveDialog).toHaveTextContent(
      /switches its visibility to private, and revokes access to public and shared revision links/u,
    );
    await user.click(
      within(archiveDialog).getByRole("button", { name: "Archive game" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Open Public Beta" }),
      ).toBeNull(),
    );
    expect(
      within(filter).getByRole("button", { name: /Archived\s*1/u }),
    ).toBeVisible();

    // Switch to Archived tab and restore Public Beta
    await user.click(
      within(filter).getByRole("button", { name: /Archived\s*1/u }),
    );
    await screen.findByRole("button", { name: "Restore Public Beta" });
    await user.click(
      screen.getByRole("button", { name: "Restore Public Beta" }),
    );
    await waitFor(() =>
      expect(screen.getByText("No archived games.")).toBeVisible(),
    );

    // Switch to Public games tab: rows must stay view-only
    await user.click(
      within(filter).getByRole("button", { name: "Public games" }),
    );
    const publicRow = await screen.findByRole("button", {
      name: /Community Gold/u,
    });
    expect(publicRow).toHaveTextContent("View only");
    expect(screen.queryByRole("button", { name: /Rename /u })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete /u })).toBeNull();

    // Back to My games -> Delete Renamed Alpha via AlertDialog with required copy
    await user.click(
      within(filter).getByRole("button", { name: /My games\s*2/u }),
    );
    const deleteAlphaBtn = await screen.findByRole("button", {
      name: "Delete Renamed Alpha",
    });
    expect(deleteAlphaBtn).toHaveTextContent("Delete permanently");
    await user.click(deleteAlphaBtn);
    const deleteDialog = screen.getByRole("alertdialog", {
      name: /Delete “Renamed Alpha” permanently\?/u,
    });
    expect(deleteDialog).toHaveTextContent(
      /permanently removes the saved draft, its named revisions, and generation runs or exports linked to this saved game \(active downloads finish first\)/u,
    );
    expect(deleteDialog).toHaveTextContent(
      /Pre-save runs, independent copies, and personal templates stay intact/u,
    );
    await user.click(
      within(deleteDialog).getByRole("button", { name: "Delete permanently" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Open Renamed Alpha" }),
      ).toBeNull(),
    );
    expect(
      localStorage.getItem(`emotiona:studio:revision:${OWNER}:${A}`),
    ).toBeNull();
  });

  it("ignores slow pagination responses after scope switches and deduplicates rows", async () => {
    const user = userEvent.setup();
    const slowMore = deferred<{
      games: GameEntry[];
      next: null;
      counts: { active: number; archived: number };
    }>();
    const archivedItem = ownedEntry({
      gameId: B,
      title: "Archived Only",
      archivedAt: 500,
    });
    const activeItem = ownedEntry({ gameId: A, title: "Active Page 1" });

    const client = {
      list: vi.fn(
        (
          _context: string,
          scope: "owned" | "archived" | "public",
          options?: { after?: { time: number; gameId: string } },
        ) => {
          if (scope === "owned" && !options?.after) {
            return Promise.resolve({
              games: [activeItem],
              next: { time: 200, gameId: A },
              counts: { active: 2, archived: 1 },
            });
          }
          if (scope === "owned" && options?.after) {
            return slowMore.promise;
          }
          return Promise.resolve({
            games: [archivedItem],
            next: null,
            counts: { active: 2, archived: 1 },
          });
        },
      ),
    } as unknown as GamesClient;

    render(
      <GameBrowser
        client={client}
        connect={() => Promise.resolve(CONTEXT)}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onCloseAutoFocus={vi.fn()}
        busy={false}
        failure={null}
      />,
    );

    await screen.findByRole("button", { name: "Open Active Page 1" });
    await user.click(screen.getByRole("button", { name: "More games" }));
    // Switch to Archived while pagination is still in flight
    await user.click(screen.getByRole("button", { name: /Archived\s*1/u }));
    await screen.findByRole("button", { name: "Restore Archived Only" });

    // Resolve the stale pagination response from My games
    await act(() => {
      slowMore.resolve({
        games: [ownedEntry({ gameId: C, title: "Stale Page 2" })],
        next: null,
        counts: { active: 2, archived: 1 },
      });
      return Promise.resolve();
    });

    expect(screen.queryByRole("button", { name: /Stale Page 2/u })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Restore Archived Only" }),
    ).toBeVisible();

    // Verify dedupeGames deduplicates overlapping pagination rows by gameId
    expect(
      dedupeGames([activeItem], [activeItem, archivedItem]).map(
        (g) => g.gameId,
      ),
    ).toEqual([A, B]);
  });
});

describe("GameSettings Manage game and archived read-only notice", () => {
  function setupSettings(initial: {
    archivedAt: number | null;
    visibility: "public" | "private";
  }) {
    let stored = {
      access: "owner" as const,
      gameId: A,
      contentRevision: 1,
      visibility: initial.visibility,
      visibilityRevision: 1,
      title: "Studio Zero",
      owner: OWNER,
      createdAt: 10,
      savedAt: 20,
      archivedAt: initial.archivedAt,
      hasStudioDraft: false,
      lastOpenedAt: null,
      working: {
        activeModel: "solar-ridge",
        view: "targets",
        selectedRunId: null as string | null,
        drafts: {},
      },
    };
    const requests: Array<{ type: string; [key: string]: unknown }> = [];
    const client = createGamesClient((path, init) => {
      if (path === "/api/auth/me")
        return Promise.resolve(json({ username: OWNER, role: "member" }));
      if (init.method === "GET")
        return Promise.resolve(json({ version: 1, context: CONTEXT }));
      if (typeof init.body !== "string")
        return Promise.reject(new Error("Missing body"));
      const { operation } = JSON.parse(init.body) as {
        operation: { type: string; [key: string]: unknown };
      };
      requests.push(operation);
      if (operation.type === "open" || operation.type === "detail")
        return Promise.resolve(json(stored));
      if (operation.type === "saveDraft") {
        stored = { ...stored, contentRevision: stored.contentRevision + 1 };
        return Promise.resolve(
          json({
            gameId: A,
            contentRevision: stored.contentRevision,
            visibility: stored.visibility,
            visibilityRevision: stored.visibilityRevision,
          }),
        );
      }
      if (operation.type === "renameGame") {
        stored = { ...stored, title: String(operation.title), savedAt: 50 };
        return Promise.resolve(
          json({
            gameId: A,
            title: stored.title,
            visibility: stored.visibility,
            visibilityRevision: stored.visibilityRevision,
            contentRevision: stored.contentRevision,
            savedAt: stored.savedAt,
            archivedAt: stored.archivedAt,
          }),
        );
      }
      if (operation.type === "setArchived") {
        stored = {
          ...stored,
          archivedAt: operation.archived ? 99 : null,
          visibility: operation.archived ? "private" : stored.visibility,
          visibilityRevision: operation.archived
            ? stored.visibilityRevision + 1
            : stored.visibilityRevision,
          savedAt: 100,
        };
        return Promise.resolve(
          json({
            gameId: A,
            title: stored.title,
            visibility: stored.visibility,
            visibilityRevision: stored.visibilityRevision,
            contentRevision: stored.contentRevision,
            savedAt: stored.savedAt,
            archivedAt: stored.archivedAt,
          }),
        );
      }
      if (operation.type === "deleteGame") {
        return Promise.resolve(
          json({
            gameId: A,
            deleted: true,
            reclaimedJobs: 0,
            deferredJobs: 0,
            reclaimedExports: 0,
            deferredExports: 0,
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected op ${operation.type}`));
    });
    const controller = new SaveController(client, {
      initialSpec: spec,
      debounceMs: 5_000,
      maxWaitMs: 10_000,
    });
    return { controller, requests };
  }

  it("shows archived read-only notice with one-click Restore and re-enables editing", async () => {
    const user = userEvent.setup();
    const { controller } = setupSettings({
      archivedAt: 1_700_000_000,
      visibility: "private",
    });
    expect(await controller.open(OWNER, A)).toBe(true);

    const { rerender } = render(
      <GameSettings
        state={
          controller.getSnapshot() as Extract<
            ReturnType<SaveController["getSnapshot"]>,
            { phase: "open" }
          >
        }
        controller={controller}
        actionTaken={vi.fn()}
        sessionOnly={false}
      />,
    );
    controller.subscribe(() => {
      const snap = controller.getSnapshot();
      if (snap.phase === "open") {
        rerender(
          <GameSettings
            state={snap}
            controller={controller}
            actionTaken={vi.fn()}
            sessionOnly={false}
          />,
        );
      }
    });

    const trigger = screen.getByRole("button", {
      name: "Game settings for Studio Zero, Archived",
    });
    await user.click(trigger);

    const notice = screen.getByRole("region", { name: "Archived game" });
    expect(notice).toHaveTextContent(
      /archived and read-only\. Restore it to resume editing/u,
    );
    expect(screen.getByRole("button", { name: "Make public" })).toBeDisabled();

    await user.click(
      within(notice).getByRole("button", { name: "Restore game" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Archived game" }),
      ).toBeNull(),
    );
    expect(controller.getSnapshot()).toMatchObject({
      phase: "open",
      editable: true,
      game: { archivedAt: null },
    });
    expect(screen.getByRole("button", { name: "Make public" })).toBeEnabled();
  });

  it("pauses autosave during Archive and Delete dialogs and flushes on Save & archive", async () => {
    const user = userEvent.setup();
    const { controller, requests } = setupSettings({
      archivedAt: null,
      visibility: "private",
    });
    expect(await controller.open(OWNER, A)).toBe(true);
    const pauseSpy = vi.spyOn(controller, "setAutosavePaused");
    const onDelete = vi.fn((opId: string) => controller.deleteCurrent(opId));

    const { rerender } = render(
      <GameSettings
        state={
          controller.getSnapshot() as Extract<
            ReturnType<SaveController["getSnapshot"]>,
            { phase: "open" }
          >
        }
        controller={controller}
        actionTaken={vi.fn()}
        sessionOnly={false}
        onDelete={onDelete}
      />,
    );
    controller.subscribe(() => {
      const snap = controller.getSnapshot();
      if (snap.phase === "open") {
        rerender(
          <GameSettings
            state={snap}
            controller={controller}
            actionTaken={vi.fn()}
            sessionOnly={false}
            onDelete={onDelete}
          />,
        );
      }
    });

    // Make the draft dirty (debounce timer pending)
    act(() => {
      controller.updateDraft(editSeed("55"));
    });
    expect(controller.getSnapshot()).toMatchObject({
      phase: "open",
      dirty: true,
    });
    pauseSpy.mockClear();

    await user.click(
      screen.getByRole("button", { name: "Game settings for Studio Zero" }),
    );
    const manage = screen.getByRole("region", { name: "Manage game" });
    await user.click(within(manage).getByRole("button", { name: "Archive" }));
    expect(pauseSpy).toHaveBeenCalledWith(true);

    const archiveDialog = screen.getByRole("alertdialog", {
      name: /Archive “Studio Zero”\?/u,
    });
    await user.click(
      within(archiveDialog).getByRole("button", { name: "Save & archive" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Archived game" }),
      ).toBeVisible(),
    );
    expect(requests.map((r) => r.type)).toEqual([
      "open",
      "saveDraft",
      "setArchived",
    ]);

    // Delete permanently confirms via AlertDialog with required copy and calls onDelete
    await user.click(
      within(manage).getByRole("button", { name: "Delete permanently" }),
    );
    const deleteDialog = screen.getByRole("alertdialog", {
      name: /Delete “Studio Zero” permanently\?/u,
    });
    expect(deleteDialog).toHaveTextContent(
      /permanently removes the saved draft, its named revisions, and generation runs or exports linked to this saved game \(active downloads finish first\)/u,
    );
    await user.click(
      within(deleteDialog).getByRole("button", { name: "Delete permanently" }),
    );
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
    expect(controller.getSnapshot()).toMatchObject({ phase: "welcome" });
  });

  it("keeps Archive game label stable when a non-draft appendRun arrives while the Archive dialog is open", async () => {
    const user = userEvent.setup();
    const runGate = deferred<Response>();
    let stored = {
      access: "owner" as const,
      gameId: A,
      contentRevision: 1,
      visibility: "public" as "public" | "private",
      visibilityRevision: 1,
      title: "Public Live",
      owner: OWNER,
      createdAt: 10,
      savedAt: 20,
      archivedAt: null as number | null,
      hasStudioDraft: false,
      lastOpenedAt: null,
      working: {
        activeModel: "solar-ridge",
        view: "targets",
        selectedRunId: null as string | null,
        drafts: {},
      },
    };
    const client = createGamesClient((path, init) => {
      if (path === "/api/auth/me")
        return Promise.resolve(json({ username: OWNER, role: "member" }));
      if (init.method === "GET")
        return Promise.resolve(json({ version: 1, context: CONTEXT }));
      if (typeof init.body !== "string")
        return Promise.reject(new Error("Missing body"));
      const { operation } = JSON.parse(init.body) as {
        operation: { type: string };
      };
      if (operation.type === "open" || operation.type === "detail")
        return Promise.resolve(json(stored));
      if (operation.type === "appendRun") {
        stored = { ...stored, contentRevision: stored.contentRevision + 1 };
        return runGate.promise;
      }
      if (operation.type === "setArchived") {
        stored = {
          ...stored,
          archivedAt: 123,
          visibility: "private",
          visibilityRevision: stored.visibilityRevision + 1,
        };
        return Promise.resolve(
          json({
            gameId: A,
            title: stored.title,
            visibility: "private",
            visibilityRevision: stored.visibilityRevision,
            contentRevision: stored.contentRevision,
            savedAt: stored.savedAt,
            archivedAt: 123,
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected op ${operation.type}`));
    });
    const controller = new SaveController(client, { initialSpec: spec });
    expect(await controller.open(OWNER, A)).toBe(true);

    const { rerender } = render(
      <GameSettings
        state={
          controller.getSnapshot() as Extract<
            ReturnType<SaveController["getSnapshot"]>,
            { phase: "open" }
          >
        }
        controller={controller}
        actionTaken={vi.fn()}
        sessionOnly={false}
      />,
    );
    controller.subscribe(() => {
      const snap = controller.getSnapshot();
      if (snap.phase === "open") {
        rerender(
          <GameSettings
            state={snap}
            controller={controller}
            actionTaken={vi.fn()}
            sessionOnly={false}
          />,
        );
      }
    });

    await user.click(
      screen.getByRole("button", { name: "Game settings for Public Live" }),
    );
    await user.click(
      within(screen.getByRole("region", { name: "Manage game" })).getByRole(
        "button",
        { name: "Archive" },
      ),
    );
    const dialog = screen.getByRole("alertdialog", {
      name: /Archive “Public Live”\?/u,
    });
    expect(
      within(dialog).getByRole("button", { name: "Archive game" }),
    ).toBeVisible();

    // A finished run appends while the Archive dialog is open
    act(() => {
      controller.appendRun({
        type: "appendRun",
        origin: "generated",
        runId: C,
        spec,
      });
    });
    expect(controller.getSnapshot()).toMatchObject({
      phase: "open",
      dirty: true,
      hasDraftEdits: false,
    });
    // Button must stay "Archive game" and NOT swap to "Discard edits & archive"
    expect(
      within(dialog).getByRole("button", { name: "Archive game" }),
    ).toBeVisible();
    expect(
      within(dialog).queryByRole("button", { name: "Discard edits & archive" }),
    ).toBeNull();

    // Release the in-flight appendRun
    await act(() => {
      runGate.resolve(
        json({
          gameId: A,
          contentRevision: 2,
          visibility: "public",
          visibilityRevision: 1,
        }),
      );
      return Promise.resolve();
    });
    await waitFor(() =>
      expect(controller.getSnapshot()).toMatchObject({
        phase: "open",
        dirty: false,
      }),
    );
  });

  it("preserves session-only symbol state in Studio across archive and restore without remounting Workspace", async () => {
    const user = userEvent.setup();
    let stored = {
      access: "owner" as const,
      gameId: A,
      contentRevision: 1,
      visibility: "private" as "public" | "private",
      visibilityRevision: 1,
      title: "Session Keeper",
      owner: OWNER,
      createdAt: 10,
      savedAt: 20,
      archivedAt: null as number | null,
      hasStudioDraft: false,
      lastOpenedAt: null,
      working: {
        activeModel: "solar-ridge",
        view: "targets",
        selectedRunId: null as string | null,
        drafts: {},
      },
    };
    const fetchMock = vi.fn((path: string, init?: RequestInit) => {
      if (path === "/api/auth/me")
        return Promise.resolve(json({ username: OWNER, role: "member" }));
      if (path === "/api/games" && (!init?.method || init.method === "GET")) {
        // Omit symbolDraftVersion so Symbols edits are session-only
        return Promise.resolve(json({ version: 1, context: CONTEXT }));
      }
      if (path === "/api/games" && typeof init?.body === "string") {
        const { operation } = JSON.parse(init.body) as {
          operation: { type: string; archived?: boolean };
        };
        if (operation.type === "open" || operation.type === "detail")
          return Promise.resolve(json(stored));
        if (operation.type === "runs")
          return Promise.resolve(
            json({
              gameId: A,
              revision: stored.contentRevision,
              runs: [],
              nextOrdinal: null,
            }),
          );
        if (operation.type === "setArchived") {
          stored = {
            ...stored,
            archivedAt: operation.archived ? 500 : null,
            savedAt: 510,
          };
          return Promise.resolve(
            json({
              gameId: A,
              title: stored.title,
              visibility: "private",
              visibilityRevision: stored.visibilityRevision,
              contentRevision: stored.contentRevision,
              savedAt: stored.savedAt,
              archivedAt: stored.archivedAt,
            }),
          );
        }
      }
      return new Promise<Response>(() => {});
    });
    vi.stubGlobal("fetch", fetchMock);
    const originalPathname = window.location.pathname;
    window.history.replaceState(null, "", `/games/${A}`);
    try {
      render(
        <Studio
          account={{ username: OWNER, role: "member" }}
          savedGames
          legacyHome="/"
        />,
      );
      await screen.findByRole("heading", { name: "Session Keeper" });

      // Switch to Symbols (session-only because service did not advertise symbolDraftVersion)
      const modelSelect = screen.getByRole("combobox", {
        name: "Generation model",
      });
      await user.selectOptions(modelSelect, "Symbols");
      await screen.findByText(/Fixed-payout game saved/u);

      const checkBeforeUnload = () => {
        const ev = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(ev);
        return ev.defaultPrevented;
      };
      expect(checkBeforeUnload()).toBe(true);

      // Open Game settings: sessionOnly triggers the Archive confirmation notice
      await user.click(
        screen.getByRole("button", {
          name: "Game settings for Session Keeper",
        }),
      );
      const settingsDialog = screen.getByRole("dialog", {
        name: "Game settings",
      });
      await user.click(
        within(
          within(settingsDialog).getByRole("region", { name: "Manage game" }),
        ).getByRole("button", { name: "Archive" }),
      );
      const archiveDialog = screen.getByRole("alertdialog", {
        name: /Archive “Session Keeper”\?/u,
      });
      expect(archiveDialog).toHaveTextContent(
        /Session-only symbol changes stay only in this tab until cleared/u,
      );
      await user.click(
        within(archiveDialog).getByRole("button", { name: "Archive game" }),
      );
      await waitFor(() =>
        expect(
          within(settingsDialog).getByRole("region", { name: "Archived game" }),
        ).toBeVisible(),
      );
      // Session-only status and beforeunload guard must stay active while archived
      expect(settingsDialog).toHaveTextContent(
        "Session-only symbol changes stay in this tab.",
      );
      expect(checkBeforeUnload()).toBe(true);

      // Restore in place: session-only symbol editor and beforeunload guard stay intact
      await user.click(
        within(
          within(settingsDialog).getByRole("region", { name: "Archived game" }),
        ).getByRole("button", { name: "Restore game" }),
      );
      await waitFor(() =>
        expect(
          within(settingsDialog).queryByRole("region", {
            name: "Archived game",
          }),
        ).toBeNull(),
      );
      expect(settingsDialog).toHaveTextContent(
        "Session-only symbol changes stay in this tab.",
      );
      expect(checkBeforeUnload()).toBe(true);
    } finally {
      window.history.replaceState(null, "", originalPathname);
      vi.unstubAllGlobals();
    }
  });
});
