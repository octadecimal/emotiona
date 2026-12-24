import { createGamesClient, GamesError, readRecord } from "./client";
import type {
  DeleteReceipt,
  DuplicateReceipt,
  GameCounts,
  GameCursor,
  LifecycleReceipt,
  OwnedEntry,
  StudioGameSummary,
  Visibility,
} from "./client";
import { validGameId } from "./ids";
import { decodeLinesDraft, linesAuthoringJson } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";

export interface SavedDraft<Draft> {
  id: string;
  title: string;
  version: number;
  value: Draft;
}

export function operationId() {
  return crypto.randomUUID().replaceAll("-", "");
}

export function requireId(value: unknown) {
  if (!validGameId(value)) throw new Error("Invalid saved game or revision.");
  return value;
}

export function requireNumber(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("Invalid history response.");
  return value;
}

export function requireText(value: unknown) {
  if (typeof value !== "string") throw new Error("Invalid history response.");
  return value;
}

export function encodeEditor(value: unknown) {
  return JSON.stringify(value, (_key, value: unknown) =>
    typeof value === "bigint" ? { integer: value.toString() } : value,
  );
}

export async function revisionDefinition(draft: LinesDraft) {
  const source: unknown = JSON.parse(linesAuthoringJson(draft));
  const targets = new TextEncoder().encode(encodeEditor(draft.targets));
  const digest = await crypto.subtle.digest("SHA-256", targets);
  const targetHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return JSON.stringify({ ...readRecord(source), targetHash });
}

export function decodeEditorJson(source: string): unknown {
  return JSON.parse(source, (_key, value: unknown) => {
    if (
      typeof value === "object" &&
      value !== null &&
      "integer" in value &&
      Object.keys(value).length === 1 &&
      typeof value.integer === "string" &&
      /^-?[0-9]{1,1024}$/u.test(value.integer)
    )
      return BigInt(value.integer);
    return value;
  });
}

export async function readEditor(
  wire: Record<string, unknown>,
): Promise<LinesDraft> {
  if (wire.editor === undefined)
    throw new Error(
      "This revision predates the saved Lines editor. Name a new revision from an editable Lines draft to compare or copy it here.",
    );
  const editor = decodeLinesDraft(decodeEditorJson(requireText(wire.editor)));
  if (
    linesAuthoringJson(editor) !== wire.definition &&
    (await revisionDefinition(editor)) !== wire.definition
  )
    throw new Error(
      "The saved editor data does not match the Lines definition.",
    );
  return editor;
}

function readRevision(raw: unknown, gameId: string) {
  const wire = readRecord(raw);
  if (wire.gameId !== gameId || typeof wire.shared !== "boolean")
    throw new Error("Invalid revision response.");
  return {
    id: requireId(wire.revisionId),
    name: requireText(wire.name),
    version: requireNumber(wire.draftVersion),
    shareVersion: requireNumber(wire.shareVersion),
    shared: wire.shared,
    showOwner: wire.showOwner === true,
    createdAt: wire.createdAt === undefined ? 0 : requireNumber(wire.createdAt),
  };
}

export type Revision = ReturnType<typeof readRevision>;

export class LegacyGame extends Error {
  constructor() {
    super(
      "This game has no Studio draft, so it can't be opened. Its saved data is kept. You can rename, archive or delete it under Saved games.",
    );
  }
}

export interface ArchivedGameInfo {
  readonly gameId: string;
  readonly title: string;
  readonly archivedAt: number;
  readonly hasStudioDraft: boolean;
}

export class ArchivedGame extends Error {
  constructor(readonly game: ArchivedGameInfo) {
    super("This saved game is archived.");
  }
}

export interface OwnedGamePage {
  readonly games: OwnedEntry[];
  readonly next: GameCursor | null;
  readonly counts: GameCounts;
  readonly readSummaries: (
    signal: AbortSignal,
  ) => Promise<ReadonlyMap<string, StudioGameSummary>>;
}

export function createRevisionClient(owner: string) {
  const games = createGamesClient((path, init) => fetch(path, init));

  async function call(operation: object, signal?: AbortSignal) {
    const context = await games.connect(owner, signal);
    return readRecord(await games.versioned(context, operation, signal));
  }

  async function revision(
    gameId: string,
    revisionId: string,
    signal?: AbortSignal,
  ) {
    const wire = await call({ type: "revision", gameId, revisionId }, signal);
    if (wire.gameId !== gameId || wire.revisionId !== revisionId)
      throw new Error("Invalid revision response.");
    return {
      id: revisionId,
      name: requireText(wire.name),
      shared: wire.shared === true,
      ...(wire.gameTitle !== undefined &&
        wire.ownerUsername !== undefined && {
          game: {
            title: requireText(wire.gameTitle),
            owner: requireText(wire.ownerUsername),
          },
        }),
      value: await readEditor(wire),
    };
  }

  async function listGames(
    scope: "owned" | "archived",
    options: { search?: string; after?: GameCursor; limit?: number } = {},
    signal?: AbortSignal,
  ): Promise<OwnedGamePage> {
    const context = await games.connect(owner, signal);
    const page = await games.list(context, scope, options, signal);
    const owned: OwnedEntry[] = [];
    for (const entry of page.games) {
      if (entry.access !== "owner")
        throw new GamesError(
          "invalid_response",
          "The saved-game service sent an invalid response.",
          0,
        );
      owned.push(entry);
    }
    if (!page.counts)
      throw new GamesError(
        "invalid_response",
        "The saved-game service sent an invalid response.",
        0,
      );
    return {
      games: owned,
      next: page.next,
      counts: page.counts,
      readSummaries: async (summarySignal) =>
        games.studioSummaries(
          context,
          scope,
          owned
            .filter((game) => game.hasStudioDraft)
            .map(({ gameId, contentRevision, savedAt }) => ({
              gameId,
              contentRevision,
              savedAt,
            })),
          summarySignal,
        ),
    };
  }

  return {
    listGames,
    async owned(after?: GameCursor, signal?: AbortSignal) {
      return listGames("owned", after ? { after } : {}, signal);
    },
    async renameGame(
      gameId: string,
      title: string,
      id: string,
      signal?: AbortSignal,
    ): Promise<LifecycleReceipt & Pick<OwnedGamePage, "readSummaries">> {
      requireId(gameId);
      const context = await games.connect(owner, signal);
      const receipt = await games.renameGame(
        context,
        { gameId, title, operationId: id },
        signal,
      );
      const { contentRevision, savedAt } = receipt;
      return {
        ...receipt,
        readSummaries: (summarySignal) =>
          games.studioSummaries(
            context,
            "owned",
            [{ gameId, contentRevision, savedAt }],
            summarySignal,
          ),
      };
    },
    async setArchived(
      gameId: string,
      archived: boolean,
      id: string,
      signal?: AbortSignal,
    ): Promise<LifecycleReceipt> {
      requireId(gameId);
      const context = await games.connect(owner, signal);
      return games.setArchived(
        context,
        { gameId, archived, operationId: id },
        signal,
      );
    },
    async duplicateGame(
      gameId: string,
      id: string,
      options?: { readonly title?: string; readonly visibility?: Visibility },
      signal?: AbortSignal,
    ): Promise<DuplicateReceipt> {
      requireId(gameId);
      const context = await games.connect(owner, signal);
      return games.duplicateGame(
        context,
        { gameId, operationId: id, ...options },
        signal,
      );
    },
    async deleteGame(
      gameId: string,
      id: string,
      signal?: AbortSignal,
    ): Promise<DeleteReceipt> {
      requireId(gameId);
      const context = await games.connect(owner, signal);
      return games.deleteGame(context, { gameId, operationId: id }, signal);
    },
    /** Links the owner's existing runs to one of their active games. */
    async linkRuns(
      gameId: string,
      runIds: readonly string[],
      id: string,
      signal?: AbortSignal,
    ) {
      requireId(gameId);
      const context = await games.connect(owner, signal);
      return games.linkRuns(
        context,
        { operationId: id, gameId, runIds },
        signal,
      );
    },
    async game(gameId: string, signal?: AbortSignal) {
      const context = await games.connect(owner, signal);
      return games.detail(context, gameId, signal);
    },
    async audience(gameId: string, signal?: AbortSignal) {
      const context = await games.connect(owner, signal);
      const game = await games.detail(context, gameId, signal);
      if (game.access !== "owner")
        throw new GamesError(
          "game_not_found",
          "This Lines draft is private.",
          404,
        );
      if (game.archivedAt !== null) return { ...game, hasRuns: false };
      const page = readRecord(
        await games.versioned(
          context,
          {
            type: "runs",
            gameId,
            limit: 1,
            expectedRevision: game.contentRevision,
          },
          signal,
        ),
      );
      if (
        page.gameId !== gameId ||
        page.revision !== game.contentRevision ||
        !Array.isArray(page.runs) ||
        page.runs.length > 1
      )
        throw new Error("Invalid run page.");
      return { ...game, hasRuns: page.runs.length !== 0 };
    },
    async setVisibility(game: OwnedEntry, visibility: Visibility, id: string) {
      const context = await games.connect(owner);
      const receipt = await games.send(
        games.prepare(context, {
          type: "setVisibility",
          gameId: game.gameId,
          operationId: id,
          visibility,
          expectedVisibilityRevision: game.visibilityRevision,
          ...(visibility === "public" && {
            expectedContentRevision: game.contentRevision,
          }),
        }),
      );
      if (
        receipt.gameId !== game.gameId ||
        receipt.visibility !== visibility ||
        receipt.visibilityRevision !== game.visibilityRevision + 1
      )
        throw new Error("Invalid visibility receipt.");
      return receipt;
    },
    async load(
      id: string,
      signal?: AbortSignal,
    ): Promise<SavedDraft<LinesDraft>> {
      requireId(id);
      const context = await games.connect(owner, signal);
      const game = await games.detail(context, id, signal);
      if (game.access !== "owner")
        throw new GamesError(
          "game_not_found",
          "This Lines draft is private.",
          404,
        );
      if (game.archivedAt !== null)
        throw new ArchivedGame({
          gameId: id,
          title: game.title,
          archivedAt: game.archivedAt,
          hasStudioDraft: game.hasStudioDraft,
        });
      const wire = readRecord(
        await games.versioned(
          context,
          { type: "versionedDraft", gameId: id },
          signal,
        ),
      );
      if (wire.gameId !== id) throw new Error("Invalid draft response.");
      const version = requireNumber(wire.draftVersion);
      if (version === 0) throw new LegacyGame();
      if (wire.editor === undefined)
        throw new Error("This Lines draft has no Studio editor data.");
      return { id, title: game.title, version, value: await readEditor(wire) };
    },
    async create(title: string, id: string) {
      const context = await games.connect(owner);
      return (
        await games.send(
          games.prepare(context, {
            type: "create",
            operationId: id,
            title,
            visibility: "private",
          }),
        )
      ).gameId;
    },
    async save(
      gameId: string,
      expectedDraftVersion: number,
      editor: LinesDraft,
      id: string,
    ) {
      const wire = await call({
        type: "saveVersionedDraft",
        gameId,
        operationId: id,
        expectedDraftVersion,
        definition: await revisionDefinition(editor),
        editor: encodeEditor(editor),
      });
      if (
        wire.gameId !== gameId ||
        wire.draftVersion !== expectedDraftVersion + 1
      )
        throw new Error("Invalid save receipt.");
      return expectedDraftVersion + 1;
    },
    async list(gameId: string, signal?: AbortSignal) {
      const revisions: Revision[] = [];
      let before: number | null = null;
      do {
        const wire = await call(
          {
            type: "revisions",
            gameId,
            ...(before === null ? {} : { before }),
          },
          signal,
        );
        if (!Array.isArray(wire.revisions) || wire.revisions.length > 20)
          throw new Error("Invalid revisions response.");
        revisions.push(
          ...wire.revisions.map((row: unknown) => readRevision(row, gameId)),
        );
        const next = wire.next === null ? null : requireNumber(wire.next);
        if (
          next !== null &&
          (next === 0 || (before !== null && next >= before))
        )
          throw new Error("Invalid revision cursor.");
        before = next;
      } while (before !== null && revisions.length < 128);
      return revisions;
    },
    async name(
      gameId: string,
      expectedDraftVersion: number,
      name: string,
      id: string,
    ) {
      const wire = await call({
        type: "nameRevision",
        gameId,
        expectedDraftVersion,
        name,
        operationId: id,
      });
      if (wire.gameId !== gameId || wire.draftVersion !== expectedDraftVersion)
        throw new Error("Invalid revision receipt.");
      return requireId(wire.revisionId);
    },
    revision,
    async copy(gameId: string, revisionId: string, title: string, id: string) {
      await revision(gameId, revisionId);
      const wire = await call({
        type: "copyRevision",
        gameId,
        revisionId,
        title,
        operationId: id,
        requireEditor: true,
      });
      return requireId(wire.gameId);
    },
    /** Every request replaces the choice to show the game's name and owner. */
    async share(
      gameId: string,
      revision: Pick<Revision, "id" | "shareVersion">,
      expectedVisibilityRevision: number,
      choice: { readonly shared: boolean; readonly showOwner?: true },
      id: string,
    ) {
      const receipt = await call({
        type: "setRevisionSharing",
        gameId,
        revisionId: revision.id,
        expectedShareVersion: revision.shareVersion,
        expectedVisibilityRevision,
        ...choice,
        operationId: id,
      });
      if (
        receipt.gameId !== gameId ||
        receipt.revisionId !== revision.id ||
        receipt.shared !== choice.shared ||
        (receipt.showOwner === true) !== (choice.showOwner === true) ||
        receipt.shareVersion !== revision.shareVersion + 1
      )
        throw new Error("Invalid sharing receipt.");
    },
  };
}
