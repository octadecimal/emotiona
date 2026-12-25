import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onUnauthenticated } from "../auth/client";
import {
  AssetError,
  copyReferencedAssetsOrStrip,
  deleteGameAsset,
  gameAssetUrl,
  listGameAssets,
  uploadGameAsset,
} from "./asset-client";
import { decodeLinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { extractDraftAssetIds, themePresets } from "../model/theme-kit";

const SOURCE = "11111111-1111-4111-8111-111111111111";
const TARGET = "22222222-2222-4222-8222-222222222222";
const A = "a".repeat(64);
const B = "b".repeat(64);

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function asset(gameId = SOURCE, assetId = A) {
  return {
    assetId,
    mimeType: "image/png",
    width: 64,
    height: 48,
    bytes: 3,
    url: gameAssetUrl(gameId, assetId),
  };
}

function failure(status: number, code: string, message: string) {
  return Response.json({ error: { code, message, path: null } }, { status });
}

const png = (bytes: BlobPart = new Uint8Array([1, 2, 250])) =>
  new File([bytes], "gem.png", { type: "image/png" });

const limits = {
  maxAssetBytes: 262_144,
  maxAssetDimension: 1024,
  maxGameAssets: 32,
  maxGameAssetBytes: 4_194_304,
  maxAccountAssets: 256,
  maxAccountAssetBytes: 33_554_432,
};

it("builds encoded URLs relative to the Studio origin", () => {
  expect(gameAssetUrl("a/b", "c?d")).toBe("/api/games/a%2Fb/assets/c%3Fd");
});

describe("uploadGameAsset", () => {
  it("sends base64 JSON and decodes the stored asset", async () => {
    fetchMock.mockResolvedValue(Response.json(asset(), { status: 201 }));
    await expect(uploadGameAsset(SOURCE, png())).resolves.toEqual(asset());
    expect(fetchMock).toHaveBeenCalledWith(`/api/games/${SOURCE}/assets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mimeType: "image/png", dataBase64: "AQL6" }),
    });
  });

  it("encodes a file of the maximum size", async () => {
    fetchMock.mockResolvedValue(Response.json(asset()));
    const bytes = new Uint8Array(262_144).map((_, index) => index % 251);
    await uploadGameAsset(SOURCE, png(bytes));
    const body = fetchMock.mock.calls[0]?.[1]?.body;
    const sent = JSON.parse(body as string) as { dataBase64: string };
    expect(
      Uint8Array.from(atob(sent.dataBase64), (char) => char.charCodeAt(0)),
    ).toEqual(bytes);
  });

  it("uses the file extension when the system reports no type", async () => {
    fetchMock.mockResolvedValue(Response.json(asset()));
    await uploadGameAsset(SOURCE, new File(["<svg/>"], "Gem.SVG"));
    expect(fetchMock.mock.calls[0]?.[1]?.body).toContain("image/svg+xml");
  });

  it.each([
    [
      "asset_unsupported_mime_type",
      new File(["x"], "a.gif", { type: "image/gif" }),
    ],
    [
      "asset_unsupported_mime_type",
      new File(["x"], "a.png", { type: "text/html" }),
    ],
    ["asset_empty", png("")],
    ["asset_too_large", png(new Uint8Array(262_145))],
  ])("rejects %s before any request", async (code, file) => {
    await expect(uploadGameAsset(SOURCE, file)).rejects.toMatchObject({ code });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("surfaces the server's structured reason", async () => {
    fetchMock.mockResolvedValue(
      failure(422, "asset_invalid_svg", "invalid SVG artwork: <script>"),
    );
    await expect(uploadGameAsset(SOURCE, png())).rejects.toMatchObject({
      code: "asset_invalid_svg",
      message: "invalid SVG artwork: <script>",
      status: 422,
    });
  });

  it.each([
    ["an extra field", { ...asset(), extra: 1 }],
    ["another origin", { ...asset(), url: "https://evil.example/x.png" }],
    ["another game", asset(TARGET)],
    ["a bad hash", { ...asset(), assetId: "abc" }],
    ["a bad dimension", { ...asset(), width: 4096 }],
    ["an unknown format", { ...asset(), mimeType: "text/html" }],
    ["no object", null],
  ])("rejects a response with %s", async (_name, body) => {
    fetchMock.mockResolvedValue(Response.json(body));
    await expect(uploadGameAsset(SOURCE, png())).rejects.toMatchObject({
      code: "invalid_response",
    });
  });

  it("reports lost sessions, unreadable errors, and network failures", async () => {
    const signedOut = vi.fn();
    const stop = onUnauthenticated(signedOut);
    fetchMock.mockResolvedValueOnce(
      failure(401, "unauthenticated", "Sign in again."),
    );
    await expect(uploadGameAsset(SOURCE, png())).rejects.toThrow("Sign in");
    expect(signedOut).toHaveBeenCalledOnce();
    stop();

    fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 502 }));
    await expect(uploadGameAsset(SOURCE, png())).rejects.toMatchObject({
      code: "asset_request_failed",
      status: 502,
    });
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(uploadGameAsset(SOURCE, png())).rejects.toMatchObject({
      code: "asset_service_unavailable",
    });
  });
});

describe("listGameAssets", () => {
  const list = {
    assets: [{ ...asset(), createdAt: 1_700_000_000, inUse: false }],
    gameCount: 1,
    gameBytes: 3,
    accountCount: 2,
    accountBytes: 9,
    limits,
  };

  it("decodes assets, usage, and limits", async () => {
    fetchMock.mockResolvedValue(Response.json(list));
    await expect(listGameAssets(SOURCE)).resolves.toEqual(list);
  });

  it.each([
    ["an extra field", { ...list, extra: true }],
    ["a negative count", { ...list, gameCount: -1 }],
    ["missing limits", { ...list, limits: {} }],
    [
      "a bad use flag",
      { ...list, assets: [{ ...asset(), createdAt: 1, inUse: "no" }] },
    ],
    ["an incomplete asset", { ...list, assets: [asset()] }],
  ])("rejects a list with %s", async (_name, body) => {
    fetchMock.mockResolvedValue(Response.json(body));
    await expect(listGameAssets(SOURCE)).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});

describe("deleteGameAsset", () => {
  it("sends an empty JSON object so the request passes the API guard", async () => {
    fetchMock.mockResolvedValue(Response.json({ deleted: true }));
    await deleteGameAsset(SOURCE, A);
    expect(fetchMock).toHaveBeenCalledWith(gameAssetUrl(SOURCE, A), {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
  });

  it("reports artwork that is still in use", async () => {
    fetchMock.mockResolvedValue(
      failure(409, "asset_in_use", "Remove this asset from the draft first."),
    );
    await expect(deleteGameAsset(SOURCE, A)).rejects.toMatchObject({
      code: "asset_in_use",
      status: 409,
    });
  });

  it("rejects an unexpected receipt", async () => {
    fetchMock.mockResolvedValue(Response.json({ deleted: false }));
    await expect(deleteGameAsset(SOURCE, A)).rejects.toBeInstanceOf(AssetError);
  });
});

describe("copyReferencedAssetsOrStrip", () => {
  const draft = decodeLinesDraft({
    ...orchardLines,
    symbols: orchardLines.symbols.map((symbol, index) =>
      index < 2
        ? {
            ...symbol,
            artwork: {
              assetId: A,
              mimeType: "image/png",
              width: 64,
              height: 48,
            },
          }
        : symbol,
    ),
    themeKit: { ...themePresets["neon-arcade"], logoAssetId: B },
  });

  function serve(
    read: (assetId: string) => Response,
    write: (assetId: string) => Response = (assetId) =>
      Response.json(asset(TARGET, assetId), { status: 201 }),
  ) {
    let last = "";
    fetchMock.mockImplementation((input, init) => {
      if (init?.method === "POST") return Promise.resolve(write(last));
      last = (input as string).split("/").at(-1) ?? "";
      return Promise.resolve(read(last));
    });
  }
  const bytes = () =>
    new Response(new Uint8Array([1, 2, 3]), {
      headers: { "Content-Type": "image/png" },
    });

  it("copies each distinct asset once and keeps the draft", async () => {
    serve(bytes);
    await expect(
      copyReferencedAssetsOrStrip(SOURCE, TARGET, draft),
    ).resolves.toBe(draft);
    expect(
      fetchMock.mock.calls.map(([url, init]) => [init?.method, url]),
    ).toEqual([
      ["GET", gameAssetUrl(SOURCE, A)],
      ["POST", `/api/games/${TARGET}/assets`],
      ["GET", gameAssetUrl(SOURCE, B)],
      ["POST", `/api/games/${TARGET}/assets`],
    ]);
  });

  it("strips only the references whose files are gone", async () => {
    serve((id) =>
      id === A ? failure(404, "asset_not_found", "Not found.") : bytes(),
    );
    const copied = await copyReferencedAssetsOrStrip(SOURCE, TARGET, draft);
    expect([...extractDraftAssetIds(copied)]).toEqual([B]);
    expect(copied.symbols).toHaveLength(draft.symbols.length);
  });

  it("strips artwork that does not fit the account quota", async () => {
    serve(bytes, () => failure(422, "asset_quota_exceeded", "Limit reached."));
    const copied = await copyReferencedAssetsOrStrip(SOURCE, TARGET, draft);
    expect(extractDraftAssetIds(copied).size).toBe(0);
    expect(copied.themeKit).toEqual(themePresets["neon-arcade"]);
  });

  it("keeps the references when a failure could pass on a retry", async () => {
    serve(() => new Response(null, { status: 503 }));
    await expect(
      copyReferencedAssetsOrStrip(SOURCE, TARGET, draft),
    ).rejects.toMatchObject({ status: 503 });
  });

  it("makes no request without artwork or a source game", async () => {
    const plain = decodeLinesDraft(orchardLines);
    await expect(
      copyReferencedAssetsOrStrip(SOURCE, TARGET, plain),
    ).resolves.toBe(plain);
    const stripped = await copyReferencedAssetsOrStrip(
      undefined,
      TARGET,
      draft,
    );
    expect(extractDraftAssetIds(stripped).size).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
