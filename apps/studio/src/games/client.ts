import { decodeAccount } from "../auth/client";
import { validGameId } from "./ids";

export type Visibility = "public" | "private";
export type GameScope = "owned" | "archived" | "public";
export interface GameCounts {
  readonly active: number;
  readonly archived: number;
}
export interface Audience {
  readonly visibility: Visibility;
  readonly visibilityRevision: number;
}
export interface Receipt extends Audience {
  readonly gameId: string;
  readonly contentRevision: number;
}
export interface LifecycleReceipt extends Receipt {
  readonly title: string;
  readonly savedAt: number;
  readonly archivedAt: number | null;
}
export interface DuplicateReceipt extends LifecycleReceipt {
  readonly archivedAt: null;
  readonly hasStudioDraft: boolean;
}
export interface DeleteReceipt {
  readonly gameId: string;
  readonly deleted: true;
  readonly reclaimedJobs: number;
  readonly deferredJobs: number;
  readonly reclaimedExports: number;
  readonly deferredExports: number;
}
interface Identity {
  readonly gameId: string;
  readonly owner: string;
  readonly title: string;
}
const studioWinModels = [
  "lines",
  "ways",
  "clusters",
  "patterns",
  "counts",
  "mixed",
] as const;
const studioFeatures = [
  "free-spins",
  "hold-spin",
  "cascades",
  "mixed",
] as const;

export interface StudioGameSummary {
  readonly reels: number;
  readonly rows: number;
  readonly winModel: (typeof studioWinModels)[number];
  readonly feature?: (typeof studioFeatures)[number];
  readonly targetRtp: number | null;
  readonly generated: boolean;
}

export interface OwnedEntry extends Identity, Receipt {
  readonly access: "owner";
  readonly createdAt: number;
  readonly savedAt: number;
  readonly archivedAt: number | null;
  readonly hasStudioDraft: boolean;
}
export type StudioSummaryRef = Pick<
  OwnedEntry,
  "gameId" | "contentRevision" | "savedAt"
>;

export interface PublicEntry extends Identity {
  readonly access: "public";
  readonly publicChangedAt: number;
  readonly publicRevision: number;
}
export type GameEntry = OwnedEntry | PublicEntry;

export type GameCursor = { readonly time: number; readonly gameId: string };
type Cursor = GameCursor;

export type Mutation =
  | {
      readonly type: "setVisibility";
      readonly operationId: string;
      readonly gameId: string;
      readonly visibility: Visibility;
      readonly expectedVisibilityRevision: number;
      readonly expectedContentRevision?: number;
    }
  | {
      readonly type: "create";
      readonly operationId: string;
      readonly title: string;
      readonly visibility: Visibility;
    };

export interface PreparedMutation {
  readonly body: string;
}

export class GamesError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly retryAfterMs = 0,
  ) {
    super(message);
  }
}

export const isSessionFailure = (error: unknown) =>
  error instanceof GamesError &&
  (error.status === 401 || error.code === "account_context_changed");

export const isGameArchivedError = (error: unknown) =>
  error instanceof GamesError && error.code === "game_archived";

export const isGameNotFoundError = (error: unknown) =>
  error instanceof GamesError && error.code === "game_not_found";

const wireSize = (value: string) => new TextEncoder().encode(value).length;

function invalid(): never {
  throw new GamesError(
    "invalid_response",
    "The saved-game service sent an invalid response.",
    0,
  );
}

export function readRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return invalid();
  return value as Record<string, unknown>;
}

function exactFields(
  record: Record<string, unknown>,
  fields: readonly string[],
) {
  if (
    Object.keys(record).length !== fields.length ||
    !fields.every((key) => Object.hasOwn(record, key))
  )
    invalid();
}

function integer(value: unknown, low = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < low)
    return invalid();
  return value;
}

function text(value: unknown, maxBytes: number): string {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    wireSize(value) > maxBytes ||
    /[\p{Cc}\uD800-\uDFFF]/u.test(value)
  )
    return invalid();
  return value;
}

function id(value: unknown): string {
  return validGameId(value) ? value : invalid();
}

function optional<T>(value: unknown, decode: (value: unknown) => T): T | null {
  return value === null ? null : decode(value);
}

function boundedArray<T>(
  value: unknown,
  max: number,
  decode: (value: unknown) => T,
): T[] {
  return Array.isArray(value) && value.length <= max
    ? value.map(decode)
    : invalid();
}

function audience(record: Record<string, unknown>): Audience {
  const { visibility } = record;
  if (visibility !== "private" && visibility !== "public") return invalid();
  return {
    visibility,
    visibilityRevision: integer(record.visibilityRevision, 1),
  };
}

function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") return invalid();
  return value;
}

function receipt(record: Record<string, unknown>): Receipt {
  return {
    ...audience(record),
    gameId: id(record.gameId),
    contentRevision: integer(record.contentRevision, 1),
  };
}

function decodeGameCounts(value: unknown): GameCounts {
  const raw = readRecord(value);
  exactFields(raw, ["active", "archived"]);
  return {
    active: integer(raw.active),
    archived: integer(raw.archived),
  };
}

function decodeLifecycleReceipt(
  value: unknown,
  expectedGameId?: string,
): LifecycleReceipt {
  const raw = readRecord(value);
  exactFields(raw, [
    "gameId",
    "title",
    "visibility",
    "visibilityRevision",
    "contentRevision",
    "savedAt",
    "archivedAt",
  ]);
  const decoded: LifecycleReceipt = {
    ...receipt(raw),
    title: text(raw.title, 512),
    savedAt: integer(raw.savedAt),
    archivedAt: optional(raw.archivedAt, integer),
  };
  if (expectedGameId !== undefined && decoded.gameId !== expectedGameId)
    return invalid();
  return decoded;
}

function decodeDuplicateReceipt(
  value: unknown,
  sourceGameId: string,
): DuplicateReceipt {
  const raw = readRecord(value);
  exactFields(raw, [
    "gameId",
    "title",
    "visibility",
    "visibilityRevision",
    "contentRevision",
    "savedAt",
    "archivedAt",
    "hasStudioDraft",
  ]);
  if (raw.archivedAt !== null) return invalid();
  const decoded: DuplicateReceipt = {
    ...receipt(raw),
    title: text(raw.title, 512),
    savedAt: integer(raw.savedAt),
    archivedAt: null,
    hasStudioDraft: boolean(raw.hasStudioDraft),
  };
  if (decoded.gameId === sourceGameId) return invalid();
  return decoded;
}

function decodeDeleteReceipt(
  value: unknown,
  expectedGameId: string,
): DeleteReceipt {
  const raw = readRecord(value);
  exactFields(raw, [
    "gameId",
    "deleted",
    "reclaimedJobs",
    "deferredJobs",
    "reclaimedExports",
    "deferredExports",
  ]);
  const gameId = id(raw.gameId);
  if (gameId !== expectedGameId || raw.deleted !== true) return invalid();
  return {
    gameId,
    deleted: true,
    reclaimedJobs: integer(raw.reclaimedJobs),
    deferredJobs: integer(raw.deferredJobs),
    reclaimedExports: integer(raw.reclaimedExports),
    deferredExports: integer(raw.deferredExports),
  };
}

export const linkResults = ["linked", "refused", "notFound"] as const;

/** What the server reported for each run, in the order asked. */
function decodeLinkReceipt(
  value: unknown,
  gameId: string,
  runIds: readonly string[],
): ReadonlyMap<string, (typeof linkResults)[number]> {
  const raw = readRecord(value);
  exactFields(raw, ["gameId", "runs"]);
  if (raw.gameId !== gameId) return invalid();
  const rows = boundedArray(raw.runs, runIds.length, readRecord);
  if (rows.length !== runIds.length) return invalid();
  return new Map(
    rows.map((row, index) => {
      exactFields(row, ["runId", "result"]);
      const runId = runIds[index];
      const result = linkResults.find((result) => result === row.result);
      if (runId === undefined || row.runId !== runId || !result)
        return invalid();
      return [runId, result];
    }),
  );
}

function decodeStudioSummary(value: unknown): StudioGameSummary {
  const raw = readRecord(value);
  exactFields(raw, [
    "reels",
    "rows",
    "winModel",
    "targetRtp",
    "generated",
    ...(Object.hasOwn(raw, "feature") ? ["feature"] : []),
  ]);
  const reels = integer(raw.reels, 1);
  const rows = integer(raw.rows, 1);
  const winModel = studioWinModels.find((model) => model === raw.winModel);
  const feature = studioFeatures.find((feature) => feature === raw.feature);
  const { targetRtp } = raw;
  if (
    reels > 8 ||
    rows > 8 ||
    reels * rows > 64 ||
    !winModel ||
    (Object.hasOwn(raw, "feature") && !feature) ||
    (targetRtp !== null &&
      (typeof targetRtp !== "number" ||
        !Number.isFinite(targetRtp) ||
        targetRtp < 0))
  )
    return invalid();
  return {
    reels,
    rows,
    winModel,
    targetRtp,
    generated: boolean(raw.generated),
    ...(feature && { feature }),
  };
}

function entry(record: Record<string, unknown>): GameEntry {
  const identity = {
    gameId: id(record.gameId),
    owner: text(record.owner, 64),
    title: text(record.title, 512),
  };
  if (record.access === "owner") {
    return {
      ...identity,
      ...receipt(record),
      access: "owner",
      createdAt: integer(record.createdAt),
      savedAt: integer(record.savedAt),
      archivedAt: optional(record.archivedAt, integer),
      hasStudioDraft: boolean(record.hasStudioDraft),
    };
  }
  if (record.access === "public") {
    return {
      ...identity,
      access: "public",
      publicRevision: integer(record.publicRevision, 1),
      publicChangedAt: integer(record.publicChangedAt),
    };
  }
  return invalid();
}

function decodeGame(value: unknown, gameId: string): GameEntry {
  const game = entry(readRecord(value));
  return game.gameId === gameId ? game : invalid();
}

function decodeCursor(value: unknown): Cursor {
  const cursor = readRecord(value);
  return { time: integer(cursor.time), gameId: id(cursor.gameId) };
}

const GAME_PATH = "/api/games";
const REQUEST_LIMIT = 64 * 1024;
const RESPONSE_LIMIT = 256 * 1024;
const REQUEST_TIMEOUT = 15_000;

type FetchGames = (path: string, init: RequestInit) => Promise<Response>;

async function boundedJson(
  response: Response,
  limit: number,
): Promise<unknown> {
  if (!response.body) return invalid();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        return invalid();
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    body += decoder.decode();
    return JSON.parse(body) as unknown;
  } catch {
    return invalid();
  } finally {
    reader.releaseLock();
  }
}

function retryAfterMs(response: Response): number {
  const value = response.headers.get("Retry-After")?.trim() ?? "";
  if (/^\d{1,7}$/u.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? 0 : Math.max(0, date - Date.now());
}

export function createGamesClient(transport: FetchGames = fetch) {
  async function request(
    path: string,
    init: RequestInit,
    signal?: AbortSignal,
    maxBytes = RESPONSE_LIMIT,
  ) {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), REQUEST_TIMEOUT);
    const abort = () => timeout.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    try {
      const response = await transport(path, {
        credentials: "same-origin",
        mode: "same-origin",
        redirect: "error",
        cache: "no-store",
        ...init,
        signal: timeout.signal,
      });
      if (response.status === 401)
        throw new GamesError(
          "unauthenticated",
          "Sign in to continue saving.",
          401,
        );
      const value = await boundedJson(response, maxBytes).catch(
        (error: unknown) => {
          const delay = retryAfterMs(response);
          if (!response.ok && delay > 0) {
            throw new GamesError(
              "invalid_response",
              "The saved-game service sent an invalid response.",
              response.status,
              delay,
            );
          }
          throw error;
        },
      );
      if (response.status === 200) return value;
      const error = readRecord(readRecord(value).error);
      if (error.path !== null && typeof error.path !== "string")
        return invalid();
      throw new GamesError(
        text(error.code, 128),
        text(error.message, 4096),
        response.status,
        retryAfterMs(response),
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  function post(body: string, signal?: AbortSignal, maxBytes?: number) {
    return request(
      GAME_PATH,
      { method: "POST", headers: { "Content-Type": "application/json" }, body },
      signal,
      maxBytes,
    );
  }

  function envelope(context: string, operation: object) {
    return JSON.stringify({ version: 1, context, operation });
  }

  const read = (
    context: string,
    operation: object,
    signal?: AbortSignal,
    size?: number,
  ) => post(envelope(context, operation), signal, size);

  return {
    versioned: (
      context: string,
      operation: object,
      signal?: AbortSignal,
    ): Promise<unknown> => read(context, operation, signal, 8 * 1024 * 1024),
    async connect(username: string, signal?: AbortSignal): Promise<string> {
      const context = readRecord(
        await request(GAME_PATH, { method: "GET" }, signal),
      );
      if (
        context.version !== 1 ||
        typeof context.context !== "string" ||
        !/^[\w-]{43}$/u.test(context.context)
      )
        return invalid();
      const account = decodeAccount(
        await request("/api/auth/me", { method: "GET" }, signal),
      );
      if (account.username !== username) {
        throw new GamesError(
          "account_context_changed",
          "Sign in to the opening account.",
          409,
        );
      }
      return context.context;
    },
    async detail(
      context: string,
      gameId: string,
      signal?: AbortSignal,
    ): Promise<GameEntry> {
      return decodeGame(
        await read(context, { type: "detail", gameId }, signal),
        gameId,
      );
    },
    async studioSummaries(
      context: string,
      scope: "owned" | "archived",
      games: readonly StudioSummaryRef[],
      signal?: AbortSignal,
    ): Promise<ReadonlyMap<string, StudioGameSummary>> {
      if (games.length === 0) return new Map();
      const expected = new Map(games.map((game) => [game.gameId, game]));
      const raw = readRecord(
        await read(context, { type: "studioSummaries", scope, games }, signal),
      );
      exactFields(raw, ["games"]);
      const found = new Map<string, StudioGameSummary>();
      boundedArray(raw.games, games.length, (value) => {
        const item = readRecord(value);
        exactFields(item, [
          "gameId",
          "contentRevision",
          "savedAt",
          "studioSummary",
        ]);
        const gameId = id(item.gameId);
        const game = expected.get(gameId);
        if (
          !game ||
          found.has(gameId) ||
          game.contentRevision !== integer(item.contentRevision, 1) ||
          game.savedAt !== integer(item.savedAt)
        ) {
          return invalid();
        }
        found.set(gameId, decodeStudioSummary(item.studioSummary));
      });
      return found;
    },
    async list(
      context: string,
      scope: GameScope,
      options: { search?: string; after?: Cursor; limit?: number } = {},
      signal?: AbortSignal,
    ): Promise<{
      games: GameEntry[];
      next: Cursor | null;
      counts?: GameCounts;
    }> {
      const page = readRecord(
        await read(context, { type: "list", scope, ...options }, signal),
      );
      const games = boundedArray(page.games, 20, (raw) =>
        entry(readRecord(raw)),
      );
      if (scope === "public") {
        if (
          games.some((game) => game.access !== "public") ||
          page.counts !== undefined
        )
          return invalid();
        return { games, next: optional(page.next, decodeCursor) };
      }
      const archivedScope = scope === "archived";
      if (
        games.some(
          (game) =>
            game.access !== "owner" ||
            (game.archivedAt !== null) !== archivedScope,
        )
      )
        return invalid();
      return {
        games,
        next: optional(page.next, decodeCursor),
        counts: decodeGameCounts(page.counts),
      };
    },
    async renameGame(
      context: string,
      input: {
        readonly gameId: string;
        readonly title: string;
        readonly operationId: string;
      },
      signal?: AbortSignal,
    ): Promise<LifecycleReceipt> {
      const decoded = decodeLifecycleReceipt(
        await read(
          context,
          {
            type: "renameGame",
            operationId: input.operationId,
            gameId: input.gameId,
            title: input.title,
          },
          signal,
        ),
        input.gameId,
      );
      if (decoded.archivedAt !== null) return invalid();
      return decoded;
    },
    async setArchived(
      context: string,
      input: {
        readonly gameId: string;
        readonly archived: boolean;
        readonly operationId: string;
      },
      signal?: AbortSignal,
    ): Promise<LifecycleReceipt> {
      const decoded = decodeLifecycleReceipt(
        await read(
          context,
          {
            type: "setArchived",
            operationId: input.operationId,
            gameId: input.gameId,
            archived: input.archived,
          },
          signal,
        ),
        input.gameId,
      );
      if ((decoded.archivedAt !== null) !== input.archived) return invalid();
      if (input.archived && decoded.visibility !== "private") return invalid();
      return decoded;
    },
    async duplicateGame(
      context: string,
      input: {
        readonly gameId: string;
        readonly operationId: string;
        readonly title?: string;
        readonly visibility?: Visibility;
      },
      signal?: AbortSignal,
    ): Promise<DuplicateReceipt> {
      return decodeDuplicateReceipt(
        await read(
          context,
          {
            type: "duplicateGame",
            operationId: input.operationId,
            gameId: input.gameId,
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.visibility !== undefined
              ? { visibility: input.visibility }
              : {}),
          },
          signal,
        ),
        input.gameId,
      );
    },
    async deleteGame(
      context: string,
      input: {
        readonly gameId: string;
        readonly operationId: string;
      },
      signal?: AbortSignal,
    ): Promise<DeleteReceipt> {
      return decodeDeleteReceipt(
        await read(
          context,
          {
            type: "deleteGame",
            operationId: input.operationId,
            gameId: input.gameId,
          },
          signal,
        ),
        input.gameId,
      );
    },
    async linkRuns(
      context: string,
      input: {
        readonly operationId: string;
        readonly gameId: string;
        readonly runIds: readonly string[];
      },
      signal?: AbortSignal,
    ) {
      return decodeLinkReceipt(
        await read(context, { type: "linkRuns", ...input }, signal),
        input.gameId,
        input.runIds,
      );
    },
    prepare(context: string, operation: Mutation): PreparedMutation {
      const body = envelope(context, operation);
      if (wireSize(body) > REQUEST_LIMIT) {
        throw new GamesError(
          "game_storage_limit",
          "The change exceeds a saved-game storage limit.",
          422,
        );
      }
      return Object.freeze({ body });
    },
    async send(
      prepared: PreparedMutation,
      signal?: AbortSignal,
    ): Promise<Receipt> {
      return receipt(readRecord(await post(prepared.body, signal)));
    },
  };
}
