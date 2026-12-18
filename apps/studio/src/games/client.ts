import { readReelBundle } from "../reels/workspace/service";
import type { ReelBundle } from "../reels/workspace/service";
import { decodeAccount } from "../auth/client";
import {
  bundleKind,
  decodeBundle,
  decodeChecks,
  decodeRun,
  decodeSwaps,
  MAX_COUNT,
  MAX_REPLAY_BYTES,
  parseRunSpec,
  readFingerprint,
  validGameId,
} from "../targets/service";
import type { Bundle, Checks, RunSpec, Swap } from "../targets/service";
import { symbolSwapOrder } from "../symbols/edits";
import { parseSymbolRunSpec } from "../symbols/model";
import { decodePackedBytes, decodeSymbolRun } from "../symbols/results";
import type { SubmittedSymbolRun } from "../symbols/client";
import type { SymbolRunSpec } from "../symbols/types";
import type { SwapResult } from "../targets/service";

import {
  readReelPlan,
  readReelRunSpec,
  readReelShape,
} from "../reels/draft/wire";
import type { ReelRunSpec } from "../reels/draft/wire";

export const REEL_MODEL = "reels";
export const REEL_DRAFT_VERSION = 1;
export const SYMBOL_MODEL = "symbols";
export const SYMBOL_DRAFT_VERSION = 1;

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
export interface OwnedEntry extends Identity, Receipt {
  readonly access: "owner";
  readonly createdAt: number;
  readonly savedAt: number;
  readonly archivedAt: number | null;
  readonly hasStudioDraft: boolean;
}
export interface PublicEntry extends Identity {
  readonly access: "public";
  readonly publicChangedAt: number;
  readonly publicRevision: number;
}
export type GameEntry = OwnedEntry | PublicEntry;

export interface Selection {
  readonly activeModel: string;
  readonly view: "targets" | "run";
  readonly selectedRunId: string | null;
}
export interface OwnerGame extends OwnedEntry {
  readonly lastOpenedAt: number | null;
  readonly working: {
    readonly activeModel: string;
    readonly view: string;
    readonly selectedRunId: string | null;
    readonly drafts: Readonly<Record<string, unknown>>;
  };
}
export interface PublicGame extends PublicEntry {
  readonly lastOpenedAt: number | null;
  readonly readerRunId: string | null;
}
type Game = OwnerGame | PublicGame;

export type GameCursor = { readonly time: number; readonly gameId: string };
type Cursor = GameCursor;

type VersionedRunOrigin =
  | { readonly origin: "generated" }
  | { readonly origin: "variant"; readonly sourceRunId: string };

type ModelRunSpec =
  | { readonly model: typeof SYMBOL_MODEL; readonly spec: SymbolRunSpec }
  | { readonly model: typeof REEL_MODEL; readonly spec: ReelRunSpec };

export type AppendRun = {
  readonly type: "appendRun";
  readonly runId: string;
} & (
  | { readonly origin: "generated"; readonly spec: RunSpec }
  | {
      readonly origin: "variant";
      readonly sourceRunId: string;
      readonly spec: RunSpec;
    }
  | {
      readonly origin: "replay";
      readonly sourceRunId?: string;
      readonly bundle: Bundle;
    }
  | {
      readonly model: typeof REEL_MODEL;
      readonly origin: "replay";
      readonly bundle: ReelBundle;
    }
  | (ModelRunSpec & VersionedRunOrigin)
);

export interface ReplaceSwaps {
  readonly type: "replaceSwaps";
  readonly runId: string;
  readonly swaps: readonly Swap[];
  readonly model?: typeof SYMBOL_MODEL | typeof REEL_MODEL;
}

export type Change =
  | {
      readonly type: "saveDraft";
      readonly model: string;
      readonly draft: object | null;
    }
  | (Selection & { readonly type: "setSelection" })
  | AppendRun
  | ReplaceSwaps;

type WriteId = { readonly operationId: string };
type GameWriteId = WriteId & { readonly gameId: string };
type ContentMutation = GameWriteId & {
  readonly expectedContentRevision: number;
};
export type Mutation =
  | (WriteId & {
      readonly type: "create";
      readonly title: string;
      readonly visibility: Visibility;
    })
  | (ContentMutation & Extract<Change, { type: "saveDraft" | "setSelection" }>)
  | (ContentMutation & { readonly expectedAudience: Audience } & (
        AppendRun | ReplaceSwaps
      ))
  | (GameWriteId & {
      readonly type: "setVisibility";
      readonly visibility: Visibility;
      readonly expectedVisibilityRevision: number;
      readonly expectedContentRevision?: number;
    })
  | (GameWriteId & {
      readonly type: "copyConflict";
      readonly title?: string;
      readonly baseContentRevision: number;
      readonly changes: readonly Change[];
    })
  | (GameWriteId & {
      readonly type: "copyRun";
      readonly expectedRevision: number;
      readonly runId: string;
      readonly title?: string;
      readonly visibility: Visibility;
    });

export interface PreparedMutation {
  readonly body: string;
}

// The prior service rejects this field on both direct writes and recovery changes.
// This protects an already prepared retry when the service rolls back mid-session.
function reelDraftWrite(change: Mutation | Change): boolean {
  return (
    (change.type === "saveDraft" && change.model === REEL_MODEL) ||
    (change.type === "setSelection" && change.activeModel === REEL_MODEL)
  );
}

function versionReelDraftWrite<T extends Mutation | Change>(change: T) {
  return reelDraftWrite(change)
    ? { ...change, reelDraftVersion: REEL_DRAFT_VERSION }
    : change;
}

type Origin = "generated" | "variant" | "replay" | "copied";
interface RunIdentity {
  readonly runId: string;
  readonly ordinal: number;
}

interface RunSummary extends RunIdentity {
  readonly availability: "available";
  readonly origin: Origin;
  readonly sourceRunId: string | null;
  readonly kind: "pool" | "diagnostic";
  readonly fingerprint: string;
  readonly model?: typeof SYMBOL_MODEL | typeof REEL_MODEL;
  readonly summary: {
    readonly poolSize: number;
    readonly retained: number;
    readonly missingSeeds: number;
    readonly drawBudget: number;
    readonly swapCount: number;
    readonly checks: Checks;
  };
}
type UnavailableRun = RunIdentity & { readonly availability: "unavailable" };
export type RunEntry = RunSummary | UnavailableRun;
export interface SavedReelSubmission {
  readonly spec: ReelRunSpec;
  readonly run: ReturnType<typeof readReelShape<"Run">>;
  readonly runFingerprint: string;
  readonly drawKeyIndices: Uint16Array;
  readonly shuffledSeedIds: Uint32Array;
}

export type HydratedRun = (
  | (RunSummary & {
      readonly model?: undefined;
      readonly spec: RunSpec;
      readonly swaps: readonly Swap[];
      readonly evidence: {
        readonly checks: Checks;
        readonly editedOrderDigest: string;
      };
      readonly run: ReturnType<typeof decodeRun>;
    })
  | (RunSummary & {
      readonly model: typeof SYMBOL_MODEL;
      readonly submitted: SubmittedSymbolRun;
      readonly swaps: readonly Swap[];
      readonly edit: SwapResult;
    })
  | (RunSummary & {
      readonly model: typeof REEL_MODEL;
      readonly submitted: SavedReelSubmission;
      readonly swaps: readonly Swap[];
      readonly edit: SwapResult;
    })
  | UnavailableRun
) & { readonly gameId: string; readonly revision: number };

export class GamesError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly retryAfterMs = 0,
    readonly audience?: Audience,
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

export const wireSize = (value: string) =>
  new TextEncoder().encode(value).length;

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

export function exactFields(
  record: Record<string, unknown>,
  fields: readonly string[],
) {
  if (
    Object.keys(record).length !== fields.length ||
    !fields.every((key) => Object.hasOwn(record, key))
  )
    invalid();
}

export const validKey = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9._-]{1,64}$/u.test(value);

function integer(
  value: unknown,
  low = 0,
  high = Number.MAX_SAFE_INTEGER,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < low ||
    value > high
  )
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

function decodeGame(value: unknown, gameId: string): Game {
  const raw = readRecord(value);
  const game = entry(raw);
  if (game.gameId !== gameId) return invalid();
  const lastOpenedAt = optional(raw.lastOpenedAt, integer);
  if (game.access === "public") {
    return {
      ...game,
      lastOpenedAt,
      readerRunId: optional(raw.readerRunId, id),
    };
  }
  const { activeModel, view, selectedRunId, drafts } = readRecord(raw.working);
  if (
    !validKey(activeModel) ||
    !validKey(view) ||
    (view === "run" && selectedRunId === null)
  )
    return invalid();
  const models = Object.entries(readRecord(drafts));
  if (models.length > 8 || models.some(([model]) => !validKey(model)))
    return invalid();
  // Draft values remain opaque until a supported model decoder reads them.
  return {
    ...game,
    lastOpenedAt,
    working: {
      activeModel,
      view,
      selectedRunId: optional(selectedRunId, id),
      drafts: Object.fromEntries(models),
    },
  };
}

function decodeCursor(value: unknown): Cursor {
  const cursor = readRecord(value);
  return { time: integer(cursor.time), gameId: id(cursor.gameId) };
}

function runIdentity(raw: Record<string, unknown>): RunIdentity {
  return { runId: id(raw.runId), ordinal: integer(raw.ordinal, 1, 4096) };
}

function decodeRunEntry(value: unknown, supportsReels: boolean): RunEntry {
  const raw = readRecord(value);
  const identity = runIdentity(raw);
  const { origin, kind } = raw;
  const symbols =
    raw.model === SYMBOL_MODEL &&
    raw.schemaVersion === 2 &&
    raw.engineVersion === 2;
  const reels =
    supportsReels &&
    raw.model === REEL_MODEL &&
    raw.schemaVersion === 3 &&
    raw.engineVersion === 3;
  if (
    !symbols &&
    !reels &&
    (raw.model !== undefined ||
      raw.schemaVersion !== 1 ||
      raw.engineVersion !== 1)
  )
    return { ...identity, availability: "unavailable" };
  try {
    if (
      (origin !== "generated" &&
        origin !== "variant" &&
        origin !== "replay" &&
        origin !== "copied") ||
      (kind !== "pool" && kind !== "diagnostic")
    )
      return invalid();
    const sourceRunId = optional(raw.sourceRunId, id);
    if (
      (origin === "variant" && sourceRunId === null) ||
      ((origin === "generated" || origin === "copied") &&
        sourceRunId !== null) ||
      sourceRunId === identity.runId
    )
      return invalid();
    const summary = readRecord(raw.summary);
    const poolSize = integer(summary.poolSize, 1, MAX_COUNT);
    const retained = integer(summary.retained, 0, poolSize);
    const checks = decodeChecks(summary.checks);
    if (
      summary.missingSeeds !== poolSize - retained ||
      bundleKind(checks) !== kind
    )
      return invalid();
    return {
      ...identity,
      availability: "available",
      origin,
      kind,
      sourceRunId,
      fingerprint: readFingerprint(raw.fingerprint),
      ...(symbols
        ? { model: SYMBOL_MODEL }
        : reels
          ? { model: REEL_MODEL }
          : {}),
      summary: {
        poolSize,
        retained,
        missingSeeds: poolSize - retained,
        drawBudget: integer(summary.drawBudget, 0, MAX_COUNT),
        swapCount: integer(summary.swapCount, 0, 1000),
        checks,
      },
    };
  } catch {
    // A corrupt record must remain addressable without becoming editable.
    return { ...identity, availability: "unavailable" };
  }
}

function checkRevision(
  raw: Record<string, unknown>,
  gameId: string,
  revision: number,
) {
  if (raw.gameId !== gameId || raw.revision !== revision) invalid();
}

function decodeHydrated(
  value: unknown,
  gameId: string,
  runId: string,
  revision: number,
  supportsReels: boolean,
): HydratedRun {
  const raw = readRecord(value);
  checkRevision(raw, gameId, revision);
  const identity = runIdentity(raw);
  if (identity.runId !== runId) return invalid();
  if (raw.availability === "unavailable")
    return { ...identity, gameId, revision, availability: "unavailable" };
  if (raw.availability !== "available") return invalid();
  const entry = decodeRunEntry(raw, supportsReels);
  if (entry.availability === "unavailable")
    return { ...entry, gameId, revision };
  const swaps = decodeSwaps(raw.swaps);
  const evidence = readRecord(raw.evidence);
  const checks = decodeChecks(evidence.checks);
  const compareSummary = (
    spec: { poolSize: number; budget: number },
    run: { retained: { count: number }; checks: Checks },
  ) => {
    if (
      entry.summary.poolSize !== spec.poolSize ||
      entry.summary.drawBudget !== spec.budget ||
      entry.summary.retained !== run.retained.count ||
      entry.summary.swapCount !== swaps.length ||
      Object.keys(checks).some(
        (key) =>
          checks[key as keyof Checks] !== run.checks[key as keyof Checks] ||
          checks[key as keyof Checks] !==
            entry.summary.checks[key as keyof Checks],
      )
    ) {
      return invalid();
    }
  };
  readFingerprint(evidence.editedOrderDigest);
  const { model, ...summary } = entry;
  if (model === SYMBOL_MODEL) {
    const spec = parseSymbolRunSpec(JSON.stringify(raw.spec));
    const submitted = {
      ...decodeSymbolRun(JSON.stringify(raw.run), spec),
      spec,
    };
    readFingerprint(evidence.specDigest);
    readFingerprint(evidence.planDigest);
    compareSummary(spec, submitted.run);
    return {
      ...entry,
      gameId,
      revision,
      model: SYMBOL_MODEL,
      submitted,
      swaps,
      edit: symbolSwapOrder(submitted, swaps, entry.fingerprint),
    };
  }
  if (model === REEL_MODEL) {
    const spec = readReelRunSpec(raw.spec);
    const run = readReelShape("Run", raw.run);
    readReelPlan(run.plan, spec);
    compareSummary(spec, run);
    const drawKeys = decodePackedBytes(
      run.drawKeys,
      spec.budget * 2,
      "/run/drawKeys",
    );
    const order = decodePackedBytes(
      run.shuffledSeeds,
      run.retained.count * 4,
      "/run/shuffledSeeds",
    );
    const drawKeyIndices = Uint16Array.from(
      { length: spec.budget },
      (_, index) => drawKeys.getUint16(index * 2),
    );
    const shuffledSeedIds = Uint32Array.from(
      { length: run.retained.count },
      (_, index) => order.getUint32(index * 4),
    );
    if (
      drawKeyIndices.some((key) => key >= run.keys.length) ||
      new Set(shuffledSeedIds).size !== shuffledSeedIds.length ||
      shuffledSeedIds.some(
        (seed) => seed < spec.seed || seed - spec.seed >= spec.budget,
      )
    )
      return invalid();
    const runFingerprint = readFingerprint(raw.runFingerprint);
    if (evidence.runFingerprint !== runFingerprint) return invalid();
    readFingerprint(evidence.specDigest);
    readFingerprint(evidence.planDigest);
    const submitted = {
      spec,
      run,
      runFingerprint,
      drawKeyIndices,
      shuffledSeedIds,
    };
    const edit = symbolSwapOrder(submitted, swaps, entry.fingerprint);
    if (swaps.length === 0) {
      if (
        entry.fingerprint !== runFingerprint ||
        raw.editedShuffledSeeds !== null
      )
        return invalid();
    } else {
      if (typeof raw.editedShuffledSeeds !== "string") return invalid();
      const edited = decodePackedBytes(
        raw.editedShuffledSeeds,
        run.retained.count * 4,
        "/editedShuffledSeeds",
      );
      if (
        edit.shuffledSeeds.some(
          (seed, index) => seed !== edited.getUint32(index * 4),
        )
      )
        return invalid();
    }
    return {
      ...entry,
      gameId,
      revision,
      model: REEL_MODEL,
      submitted,
      swaps,
      edit,
    };
  }
  const spec = parseRunSpec(raw.spec);
  const run = decodeRun(raw.run, spec);
  compareSummary(spec, run);
  return {
    ...summary,
    gameId,
    revision,
    spec,
    swaps,
    run,
    evidence: {
      checks,
      editedOrderDigest: readFingerprint(evidence.editedOrderDigest),
    },
  };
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

export function createGamesClient(
  transport: FetchGames = fetch,
  options: { readonly reels?: boolean } = {},
) {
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
      const code = text(error.code, 128);
      if (error.path !== null && typeof error.path !== "string")
        return invalid();
      throw new GamesError(
        code,
        text(error.message, 4096),
        response.status,
        retryAfterMs(response),
        code === "game_audience_changed"
          ? audience(readRecord(error.audience))
          : undefined,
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

  const symbols = new Set<string>();
  const reels = new Set<string>();
  return {
    versioned: (
      context: string,
      operation: object,
      signal?: AbortSignal,
    ): Promise<unknown> => read(context, operation, signal, 8 * 1024 * 1024),
    supportsReels: (context: string) => reels.has(context),
    supportsSymbols: (context: string) => symbols.has(context),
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
      if (context.symbolDraftVersion === SYMBOL_DRAFT_VERSION)
        symbols.add(context.context);
      else symbols.delete(context.context);
      if (options.reels && context.reelDraftVersion === REEL_DRAFT_VERSION)
        reels.add(context.context);
      else reels.delete(context.context);
      return context.context;
    },
    async detail(
      context: string,
      gameId: string,
      type: "open" | "detail" = "detail",
      signal?: AbortSignal,
    ): Promise<Game> {
      return decodeGame(await read(context, { type, gameId }, signal), gameId);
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
    async recent(context: string, signal?: AbortSignal) {
      const result = readRecord(
        await read(context, { type: "recent" }, signal),
      );
      return boundedArray(result.games, 3, (value) => {
        const raw = readRecord(value);
        return {
          ...entry(raw),
          lastOpenedAt: integer(raw.lastOpenedAt),
          readerRunId: optional(raw.readerRunId, id),
        };
      });
    },
    async position(
      context: string,
      gameId: string,
      selectedRunId: string | null,
      signal?: AbortSignal,
    ) {
      const result = readRecord(
        await read(
          context,
          { type: "position", gameId, selectedRunId },
          signal,
        ),
      );
      if (optional(result.selectedRunId, id) !== selectedRunId)
        return invalid();
      return selectedRunId;
    },
    async runs(
      context: string,
      gameId: string,
      revision: number,
      afterOrdinal?: number,
      signal?: AbortSignal,
    ) {
      const raw = readRecord(
        await read(
          context,
          { type: "runs", gameId, expectedRevision: revision, afterOrdinal },
          signal,
        ),
      );
      checkRevision(raw, gameId, revision);
      const runs = boundedArray(raw.runs, 20, (entry) =>
        decodeRunEntry(entry, reels.has(context)),
      );
      let previous = afterOrdinal ?? 0;
      const seen = new Set<string>();
      for (const run of runs) {
        if (run.ordinal <= previous || seen.has(run.runId)) return invalid();
        previous = run.ordinal;
        seen.add(run.runId);
      }
      const nextOrdinal = optional(raw.nextOrdinal, (value) =>
        integer(value, 1, 4096),
      );
      if (
        nextOrdinal !== null &&
        (nextOrdinal !== previous || runs.length === 0)
      )
        return invalid();
      return { gameId, revision, runs, nextOrdinal };
    },
    async run(
      context: string,
      gameId: string,
      runId: string,
      revision: number,
      signal?: AbortSignal,
    ) {
      return decodeHydrated(
        await read(
          context,
          { type: "run", gameId, runId, expectedRevision: revision },
          signal,
          MAX_REPLAY_BYTES,
        ),
        gameId,
        runId,
        revision,
        reels.has(context),
      );
    },
    prepare(context: string, operation: Mutation): PreparedMutation {
      const changes =
        operation.type === "copyConflict" ? operation.changes : [operation];
      if (
        !reels.has(context) &&
        changes.some(
          (change) =>
            reelDraftWrite(change) ||
            ((change.type === "appendRun" || change.type === "replaceSwaps") &&
              "model" in change &&
              change.model === REEL_MODEL),
        )
      ) {
        throw new GamesError(
          "unsupported_reel_draft_version",
          "This service does not support saving reel work.",
          0,
        );
      }
      const body = envelope(
        context,
        operation.type === "copyConflict"
          ? {
              ...operation,
              changes: operation.changes.map(versionReelDraftWrite),
            }
          : versionReelDraftWrite(operation),
      );
      const replayBytes = changes.reduce(
        (total, change) =>
          total +
          (change.type === "appendRun" && change.origin === "replay"
            ? wireSize(JSON.stringify(change.bundle))
            : 0),
        0,
      );
      if (
        replayBytes > MAX_REPLAY_BYTES ||
        wireSize(body) - replayBytes > REQUEST_LIMIT
      ) {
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

export type GamesClient = ReturnType<typeof createGamesClient>;

export async function listRuns(
  client: GamesClient,
  context: string,
  gameId: string,
  revision: number,
  signal?: AbortSignal,
): Promise<readonly RunEntry[]> {
  const entries: RunEntry[] = [];
  let cursor: number | undefined;
  do {
    const page = await client.runs(context, gameId, revision, cursor, signal);
    entries.push(...page.runs);
    cursor = page.nextOrdinal ?? undefined;
  } while (cursor !== undefined);
  return entries;
}

export function validateAppend(input: AppendRun, gameId: string): AppendRun {
  id(input.runId);
  if ("model" in input) {
    if (input.origin === "replay") {
      const bundle = readReelBundle(JSON.stringify(input.bundle));
      if (bundle.gameId !== gameId) return invalid();
      return {
        type: "appendRun",
        origin: "replay",
        model: REEL_MODEL,
        runId: input.runId,
        bundle,
      };
    }
    const submitted =
      input.model === REEL_MODEL
        ? ({ model: REEL_MODEL, spec: readReelRunSpec(input.spec) } as const)
        : ({
            model: SYMBOL_MODEL,
            spec: parseSymbolRunSpec(JSON.stringify(input.spec)),
          } as const);
    const append = {
      type: "appendRun",
      runId: input.runId,
      ...submitted,
    } as const;
    if (input.origin === "generated") return { ...append, origin: "generated" };
    const sourceRunId = id(input.sourceRunId);
    if (sourceRunId === input.runId) return invalid();
    return { ...append, origin: "variant", sourceRunId };
  }
  switch (input.origin) {
    case "generated":
      return {
        type: "appendRun",
        origin: input.origin,
        runId: input.runId,
        spec: parseRunSpec(input.spec),
      };
    case "variant":
      if (input.sourceRunId === input.runId) return invalid();
      return {
        type: "appendRun",
        origin: input.origin,
        runId: input.runId,
        sourceRunId: id(input.sourceRunId),
        spec: parseRunSpec(input.spec),
      };
    case "replay": {
      const bundle = decodeBundle(input.bundle);
      if (bundle.gameId !== gameId || input.sourceRunId === input.runId)
        return invalid();
      return {
        type: "appendRun",
        origin: input.origin,
        runId: input.runId,
        bundle,
        ...(input.sourceRunId === undefined
          ? {}
          : { sourceRunId: id(input.sourceRunId) }),
      };
    }
  }
}
