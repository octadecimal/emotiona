import {
  artworkFits,
  assetDimension,
  assetMimeType,
  decodeThemeKit,
  isAssetId,
  maxAssetBytes,
  normalizeHexColor,
} from "../model/theme-kit";
import type {
  AssetMimeType,
  SymbolArtworkFit,
  VisualThemeKit,
} from "../model/theme-kit";
import { maxVisualKitAssets } from "./client";

// Decoded artwork per game, as `MAX_GAME_ASSET_BYTES` caps it in
// `crates/emotiona-export/src/visual_kit/types.rs`.
const maxVisualKitBytes = 4_194_304;

export interface ParSheetAsset {
  readonly mimeType: AssetMimeType;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly dataBase64: string;
}

export interface ParSheetSymbolVisual {
  readonly id: string;
  readonly name: string;
  readonly color?: string;
  readonly icon?: string;
  readonly assetId?: string;
  readonly fit?: SymbolArtworkFit;
}

export interface ParSheetVisuals {
  readonly themeKit: VisualThemeKit;
  readonly logoAssetId?: string;
  readonly symbols: readonly ParSheetSymbolVisual[];
  readonly assets: Readonly<Record<string, ParSheetAsset>>;
}

function record(
  input: unknown,
  label: string,
  fields: readonly string[],
): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    throw new Error(`${label} must be an object`);
  const wire = input as Record<string, unknown>;
  const extra = Object.keys(wire).find((key) => !fields.includes(key));
  if (extra !== undefined) throw new Error(`unexpected ${label} field`);
  return wire;
}

function text(input: unknown, label: string): string {
  if (typeof input !== "string" || input.length === 0)
    throw new Error(`${label} must be text`);
  return input;
}

const base64Pattern = /^[A-Za-z0-9+/]+={0,2}$/u;

// The bytes end up in a `data:` URI, so only plain base64 of the declared
// length may pass.
function readAsset(input: unknown): ParSheetAsset {
  const wire = record(input, "asset", [
    "mimeType",
    "width",
    "height",
    "bytes",
    "dataBase64",
  ]);
  const { bytes } = wire;
  const dataBase64 = text(wire.dataBase64, "asset data");
  const padding = dataBase64.endsWith("==")
    ? 2
    : dataBase64.endsWith("=")
      ? 1
      : 0;
  if (
    typeof bytes !== "number" ||
    bytes < 1 ||
    bytes > maxAssetBytes ||
    dataBase64.length % 4 !== 0 ||
    (dataBase64.length / 4) * 3 - padding !== bytes ||
    !base64Pattern.test(dataBase64)
  )
    throw new Error("asset data does not match its size");
  return {
    mimeType: assetMimeType(wire.mimeType),
    width: assetDimension(wire.width),
    height: assetDimension(wire.height),
    bytes,
    dataBase64,
  };
}

function readSymbol(input: unknown): ParSheetSymbolVisual {
  const { id, name, color, icon, assetId, fit } = record(input, "symbol", [
    "id",
    "name",
    "color",
    "icon",
    "assetId",
    "fit",
  ]);
  if (
    color !== undefined &&
    (typeof color !== "string" || normalizeHexColor(color) !== color)
  )
    throw new Error("symbol color must be a hex color");
  if (assetId !== undefined && !isAssetId(assetId))
    throw new Error("invalid symbol artwork");
  const artworkFit = artworkFits.find((option) => option === fit);
  if (fit !== undefined && (!artworkFit || assetId === undefined))
    throw new Error("invalid symbol artwork fit");
  return {
    id: text(id, "symbol id"),
    name: text(name, "symbol name"),
    ...(color !== undefined && { color }),
    ...(icon !== undefined && { icon: text(icon, "symbol icon") }),
    ...(assetId !== undefined && { assetId }),
    ...(artworkFit && { fit: artworkFit }),
  };
}

/** Strictly decodes the optional `visuals` section of a PAR sheet. */
export function readParSheetVisuals(input: unknown): ParSheetVisuals {
  const { themeKit, logoAssetId, symbols, assets } = record(input, "visuals", [
    "themeKit",
    "logoAssetId",
    "symbols",
    "assets",
  ]);
  if (logoAssetId !== undefined && !isAssetId(logoAssetId))
    throw new Error("invalid logo");
  if (!Array.isArray(symbols)) throw new Error("symbols must be a list");
  const decodedSymbols = symbols.map(readSymbol);
  if (new Set(decodedSymbols.map(({ id }) => id)).size !== symbols.length)
    throw new Error("duplicate symbol");
  if (typeof assets !== "object" || assets === null || Array.isArray(assets))
    throw new Error("assets must be an object");
  const decodedAssets = Object.entries(assets).map(([id, asset]) => {
    if (!isAssetId(id)) throw new Error("invalid asset ID");
    return [id, readAsset(asset)] as const;
  });
  const referenced = new Set(
    [logoAssetId, ...decodedSymbols.map(({ assetId }) => assetId)].filter(
      (id) => id !== undefined,
    ),
  );
  if (
    decodedAssets.length > maxVisualKitAssets ||
    decodedAssets.length !== referenced.size ||
    decodedAssets.some(([id]) => !referenced.has(id))
  )
    throw new Error("assets do not match the artwork references");
  const totalBytes = decodedAssets.reduce(
    (total, [, asset]) => total + asset.bytes,
    0,
  );
  if (totalBytes > maxVisualKitBytes)
    throw new Error("artwork exceeds the visual kit size limit");
  const kit = decodeThemeKit(themeKit);
  if (kit.logoAssetId !== undefined)
    throw new Error("the theme kit must not repeat the logo");
  return {
    themeKit: kit,
    ...(logoAssetId !== undefined && { logoAssetId }),
    symbols: decodedSymbols,
    assets: Object.fromEntries(decodedAssets),
  };
}

export function parSheetAssetUri({ mimeType, dataBase64 }: ParSheetAsset) {
  return `data:${mimeType};base64,${dataBase64}`;
}
