import { reportUnauthenticated } from "../auth/client";
import type { LinesDraft } from "../model/lines-draft";
import {
  assetDimension,
  assetMimeType,
  assetMimeTypes,
  extractDraftAssetIds,
  isAssetId,
  maxAssetBytes,
  stripMissingAssetRefs,
} from "../model/theme-kit";
import type { AssetMimeType } from "../model/theme-kit";

export interface GameAsset {
  readonly assetId: string;
  readonly mimeType: AssetMimeType;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly url: string;
}

export interface StoredGameAsset extends GameAsset {
  readonly createdAt: number;
  /** Whether the saved draft or a named revision references the asset. */
  readonly inUse: boolean;
}

export interface GameAssetLimits {
  readonly maxAssetBytes: number;
  readonly maxAssetDimension: number;
  readonly maxGameAssets: number;
  readonly maxGameAssetBytes: number;
  readonly maxAccountAssets: number;
  readonly maxAccountAssetBytes: number;
}

export interface GameAssetList {
  readonly assets: readonly StoredGameAsset[];
  readonly gameCount: number;
  readonly gameBytes: number;
  readonly accountCount: number;
  readonly accountBytes: number;
  readonly limits: GameAssetLimits;
}

export class AssetError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

const collectionUrl = (gameId: string) =>
  `/api/games/${encodeURIComponent(gameId)}/assets`;

export function gameAssetUrl(gameId: string, assetId: string) {
  return `${collectionUrl(gameId)}/${encodeURIComponent(assetId)}`;
}

function invalidResponse(): never {
  throw new AssetError(
    "invalid_response",
    "The artwork service sent an invalid response.",
  );
}

function exact(value: unknown, keys: readonly string[]) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return invalidResponse();
  const wire = value as Record<string, unknown>;
  if (
    Object.keys(wire).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(wire, key))
  )
    return invalidResponse();
  return wire;
}

function count(value: unknown, max = Number.MAX_SAFE_INTEGER) {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > max
  )
    return invalidResponse();
  return value;
}

const assetKeys = [
  "assetId",
  "mimeType",
  "width",
  "height",
  "bytes",
  "url",
] as const;

function readAsset(wire: Record<string, unknown>, gameId: string): GameAsset {
  const { assetId } = wire;
  if (!isAssetId(assetId)) return invalidResponse();
  const url = gameAssetUrl(gameId, assetId);
  const bytes = count(wire.bytes, maxAssetBytes);
  if (wire.url !== url || bytes === 0) return invalidResponse();
  try {
    return {
      assetId,
      mimeType: assetMimeType(wire.mimeType),
      width: assetDimension(wire.width),
      height: assetDimension(wire.height),
      bytes,
      url,
    };
  } catch {
    return invalidResponse();
  }
}

function readAssetList(value: unknown, gameId: string): GameAssetList {
  const wire = exact(value, [
    "assets",
    "gameCount",
    "gameBytes",
    "accountCount",
    "accountBytes",
    "limits",
  ]);
  if (!Array.isArray(wire.assets)) return invalidResponse();
  const assets = wire.assets.map((item: unknown): StoredGameAsset => {
    const row = exact(item, [...assetKeys, "createdAt", "inUse"]);
    if (typeof row.inUse !== "boolean") return invalidResponse();
    return {
      ...readAsset(row, gameId),
      createdAt: count(row.createdAt),
      inUse: row.inUse,
    };
  });
  const limits = exact(wire.limits, [
    "maxAssetBytes",
    "maxAssetDimension",
    "maxGameAssets",
    "maxGameAssetBytes",
    "maxAccountAssets",
    "maxAccountAssetBytes",
  ]);
  return {
    assets,
    gameCount: count(wire.gameCount),
    gameBytes: count(wire.gameBytes),
    accountCount: count(wire.accountCount),
    accountBytes: count(wire.accountBytes),
    limits: {
      maxAssetBytes: count(limits.maxAssetBytes),
      maxAssetDimension: count(limits.maxAssetDimension),
      maxGameAssets: count(limits.maxGameAssets),
      maxGameAssetBytes: count(limits.maxGameAssetBytes),
      maxAccountAssets: count(limits.maxAccountAssets),
      maxAccountAssetBytes: count(limits.maxAccountAssetBytes),
    },
  };
}

async function readFailure(response: Response): Promise<AssetError> {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "error" in body) {
      const { error } = body;
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        "message" in error &&
        typeof error.code === "string" &&
        typeof error.message === "string" &&
        error.message.trim()
      )
        return new AssetError(error.code, error.message, response.status);
    }
  } catch {
    // An unreadable error body becomes a generic failure.
  }
  return new AssetError(
    "asset_request_failed",
    "The artwork service could not finish the request. Try again.",
    response.status,
  );
}

async function send(
  url: string,
  init: RequestInit,
  signal: AbortSignal | undefined,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, ...(signal && { signal }) });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new AssetError(
      "asset_service_unavailable",
      "Could not reach the artwork service. Check your connection and try again.",
    );
  }
  if (response.ok) return response;
  if (response.status === 401 && !signal?.aborted) reportUnauthenticated();
  throw await readFailure(response);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return invalidResponse();
  }
}

// Some systems report no type for files such as .webp or .svg.
const typesByExtension: Readonly<Record<string, AssetMimeType>> = {
  png: "image/png",
  webp: "image/webp",
  svg: "image/svg+xml",
};

function checkFile(file: Blob): AssetMimeType {
  const extension =
    "name" in file && typeof file.name === "string"
      ? file.name.split(".").at(-1)?.toLowerCase()
      : undefined;
  const type = file.type || typesByExtension[extension ?? ""];
  const mimeType = assetMimeTypes.find((supported) => supported === type);
  if (!mimeType)
    throw new AssetError(
      "asset_unsupported_mime_type",
      "Choose a PNG, WebP, or SVG image.",
    );
  if (file.size === 0)
    throw new AssetError("asset_empty", "This image file is empty.");
  if (file.size > maxAssetBytes)
    throw new AssetError(
      "asset_too_large",
      `This image is ${Math.ceil(file.size / 1024)} KiB. Choose one of at most 256 KiB.`,
    );
  return mimeType;
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(binary);
}

export async function uploadGameAsset(
  gameId: string,
  file: Blob,
  signal?: AbortSignal,
): Promise<GameAsset> {
  const mimeType = checkFile(file);
  const dataBase64 = toBase64(new Uint8Array(await file.arrayBuffer()));
  const response = await send(
    collectionUrl(gameId),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mimeType, dataBase64 }),
    },
    signal,
  );
  return readAsset(exact(await readJson(response), assetKeys), gameId);
}

export async function listGameAssets(
  gameId: string,
  signal?: AbortSignal,
): Promise<GameAssetList> {
  const response = await send(collectionUrl(gameId), { method: "GET" }, signal);
  return readAssetList(await readJson(response), gameId);
}

/** Rejects with the `asset_in_use` code while a saved draft or revision uses it. */
export async function deleteGameAsset(
  gameId: string,
  assetId: string,
  signal?: AbortSignal,
): Promise<void> {
  // The service accepts unsafe methods only as same-origin JSON requests.
  const response = await send(
    gameAssetUrl(gameId, assetId),
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
    signal,
  );
  const wire = exact(await readJson(response), ["deleted"]);
  if (wire.deleted !== true) invalidResponse();
}

async function copyAsset(
  sourceGameId: string,
  targetGameId: string,
  assetId: string,
): Promise<boolean> {
  try {
    const response = await send(
      gameAssetUrl(sourceGameId, assetId),
      { method: "GET" },
      undefined,
    );
    const copied = await uploadGameAsset(targetGameId, await response.blob());
    return copied.assetId === assetId;
  } catch (error) {
    // A missing source, a full quota, or rejected bytes cannot succeed on a
    // retry. Session, network, and server failures can, so they propagate.
    if (
      error instanceof AssetError &&
      (error.status === 404 ||
        error.status === 413 ||
        error.status === 422 ||
        error.code === "asset_unsupported_mime_type" ||
        error.code === "asset_empty" ||
        error.code === "asset_too_large")
    )
      return false;
    throw error;
  }
}

/**
 * Copies the artwork a draft references into another game and removes the
 * references that cannot be copied. Returns the same draft when all survive.
 */
export async function copyReferencedAssetsOrStrip(
  sourceGameId: string | undefined,
  targetGameId: string,
  draft: LinesDraft,
): Promise<LinesDraft> {
  const available = new Set<string>();
  if (sourceGameId !== undefined)
    for (const assetId of extractDraftAssetIds(draft))
      if (await copyAsset(sourceGameId, targetGameId, assetId))
        available.add(assetId);
  return stripMissingAssetRefs(draft, available);
}
