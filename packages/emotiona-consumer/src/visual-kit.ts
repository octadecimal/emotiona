/**
 * Visual Kit (`visual-kit.json` plus `assets/<sha256>.<ext>`) verification and
 * extraction for `v9` archives, matching `crates/emotiona-export/src/visual_kit`
 * and `read_visual_kit` in `crates/emotiona-export/src/run.rs`.
 */

import {
  compareUtf8Bytes,
  parseCanonicalJsonObject,
  type JsonValue,
} from "./canonical-json.js";
import {
  asJsonArray,
  asJsonObject,
  asString,
  asU32,
  assertExactKeys,
  isValidResolutionId,
  isValidSha256Hex,
} from "./parse-helpers.js";
import {
  MAX_GAME_ASSETS,
  MAX_GAME_ASSET_BYTES,
  MAX_VISUAL_KIT_MANIFEST_BYTES,
  VisualKitError,
  checkDimensions,
  type AssetDimensions,
} from "./visual-kit-bounds.js";
import { validatePng, validateWebp } from "./visual-kit-raster.js";
import {
  isControlCode,
  trimRust,
  validateCanonicalSvg,
} from "./visual-kit-svg.js";

const VISUAL_KIT_MANIFEST_VERSION = 1;
const MAX_SYMBOL_NAME_CHARS = 120;
const MAX_SYMBOL_ICON_CHARS = 64;

const ASSET_EXTENSIONS = {
  "image/png": "png",
  "image/webp": "webp",
  "image/svg+xml": "svg",
} as const;
export type AssetMimeType = keyof typeof ASSET_EXTENSIONS;
const ASSET_MIME_TYPES = Object.keys(ASSET_EXTENSIONS) as AssetMimeType[];

const THEME_PRESET_IDS = [
  "studio-slate",
  "obsidian-gold",
  "emerald-velvet",
  "neon-arcade",
  "crimson-royal",
  "arctic-crystal",
  "custom",
] as const;
export type ThemePresetId = (typeof THEME_PRESET_IDS)[number];

const SYMBOL_FRAME_STYLES = ["rounded", "sharp", "pill", "borderless"] as const;
export type SymbolFrameStyle = (typeof SYMBOL_FRAME_STYLES)[number];

const BADGE_STYLES = ["solid", "outline", "glass"] as const;
export type BadgeStyle = (typeof BADGE_STYLES)[number];

const SYMBOL_ARTWORK_FITS = ["contain", "cover"] as const;
export type SymbolArtworkFit = (typeof SYMBOL_ARTWORK_FITS)[number];

/** Each palette token and the CSS custom property that Studio renders it with. */
const PALETTE_CSS_VARS = {
  cabinetBg: "--tk-cabinet-bg",
  cabinetBorder: "--tk-cabinet-border",
  reelBg: "--tk-reel-bg",
  cellBg: "--tk-cell-bg",
  cellBorder: "--tk-cell-border",
  accentColor: "--tk-accent",
  winGlowColor: "--tk-win-glow",
  featureAccentColor: "--tk-feature-accent",
} as const;
type ThemePaletteKey = keyof typeof PALETTE_CSS_VARS;
const PALETTE_KEYS = Object.keys(PALETTE_CSS_VARS) as ThemePaletteKey[];

/** Eight lowercase `#rrggbb` colors. */
export type ThemePalette = Readonly<Record<ThemePaletteKey, string>>;
export type ThemeKitCssVars = Readonly<
  Record<(typeof PALETTE_CSS_VARS)[ThemePaletteKey], string>
>;

export interface VisualThemeKit {
  readonly presetId: ThemePresetId;
  readonly palette: ThemePalette;
  readonly symbolFrame: SymbolFrameStyle;
  readonly badgeStyle: BadgeStyle;
  readonly defaultArtworkFit: SymbolArtworkFit;
}

export interface VisualKitAssetRef {
  /** Lowercase hex SHA-256 of the asset bytes. */
  readonly assetId: string;
  /** `assets/<assetId>.<png|webp|svg>`. */
  readonly path: string;
  readonly mimeType: AssetMimeType;
  readonly width: number;
  readonly height: number;
  readonly fit?: SymbolArtworkFit;
}

export interface VisualKitSymbol {
  readonly id: string;
  readonly name: string;
  readonly color?: string;
  readonly icon?: string;
  readonly artwork?: VisualKitAssetRef;
}

/** Parsed canonical `visual-kit.json`. */
export interface VisualKitManifest {
  readonly version: 1;
  readonly themeKit: VisualThemeKit;
  readonly symbols: readonly VisualKitSymbol[];
  readonly logo?: VisualKitAssetRef;
}

/** Verified artwork. Render it only through `<img src>`, never as inline markup. */
export interface VisualKitAsset {
  readonly assetId: string;
  readonly path: string;
  readonly mimeType: AssetMimeType;
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array;
}

export interface VerifiedVisualKit {
  readonly manifest: VisualKitManifest;
  /** Every embedded asset, keyed by `assetId`. */
  readonly assets: ReadonlyMap<string, VisualKitAsset>;
}

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

function asOneOf<const T extends string>(
  value: JsonValue | undefined,
  allowed: readonly T[],
  label: string,
): T {
  const match = allowed.find((item) => item === value);
  if (match === undefined) {
    throw new VisualKitError(`unsupported value for ${label}`);
  }
  return match;
}

function asHexColor(value: JsonValue | undefined, label: string): string {
  const color = asString(value, label);
  if (!/^#[0-9a-f]{6}$/.test(color)) {
    throw new VisualKitError(`${label} must be a lowercase #rrggbb color`);
  }
  return color;
}

function asLabel(
  value: JsonValue | undefined,
  maxChars: number,
  label: string,
): string {
  const text = asString(value, label);
  // Rust counts code points, not UTF-16 units.
  const chars = [...text];
  if (
    trimRust(text) === "" ||
    chars.length > maxChars ||
    chars.some((char) => isControlCode(char.codePointAt(0)!))
  ) {
    throw new VisualKitError(
      `${label} must be 1..=${maxChars} non-control characters`,
    );
  }
  return text;
}

function parseThemeKit(raw: JsonValue | undefined): VisualThemeKit {
  const obj = asJsonObject(raw, "themeKit");
  assertExactKeys(
    obj,
    ["presetId", "palette", "symbolFrame", "badgeStyle", "defaultArtworkFit"],
    [],
    "themeKit",
  );
  const palette = asJsonObject(obj["palette"], "themeKit.palette");
  assertExactKeys(palette, PALETTE_KEYS, [], "themeKit.palette");
  const color = (key: ThemePaletteKey): string =>
    asHexColor(palette[key], `themeKit.palette.${key}`);
  return {
    presetId: asOneOf(obj["presetId"], THEME_PRESET_IDS, "themeKit.presetId"),
    palette: {
      cabinetBg: color("cabinetBg"),
      cabinetBorder: color("cabinetBorder"),
      reelBg: color("reelBg"),
      cellBg: color("cellBg"),
      cellBorder: color("cellBorder"),
      accentColor: color("accentColor"),
      winGlowColor: color("winGlowColor"),
      featureAccentColor: color("featureAccentColor"),
    },
    symbolFrame: asOneOf(
      obj["symbolFrame"],
      SYMBOL_FRAME_STYLES,
      "themeKit.symbolFrame",
    ),
    badgeStyle: asOneOf(obj["badgeStyle"], BADGE_STYLES, "themeKit.badgeStyle"),
    defaultArtworkFit: asOneOf(
      obj["defaultArtworkFit"],
      SYMBOL_ARTWORK_FITS,
      "themeKit.defaultArtworkFit",
    ),
  };
}

function parseAssetRef(
  raw: JsonValue | undefined,
  label: string,
): VisualKitAssetRef {
  const obj = asJsonObject(raw, label);
  assertExactKeys(
    obj,
    ["assetId", "path", "mimeType", "width", "height"],
    ["fit"],
    label,
  );
  const assetId = asString(obj["assetId"], `${label}.assetId`);
  if (!isValidSha256Hex(assetId)) {
    throw new VisualKitError(`invalid SHA-256 asset ID in ${label}`);
  }
  const mimeType = asOneOf(
    obj["mimeType"],
    ASSET_MIME_TYPES,
    `${label}.mimeType`,
  );
  const path = asString(obj["path"], `${label}.path`);
  if (path !== `assets/${assetId}.${ASSET_EXTENSIONS[mimeType]}`) {
    throw new VisualKitError(
      `${label}.path disagrees with its asset ID or MIME type`,
    );
  }
  const { width, height } = checkDimensions(
    asU32(obj["width"], `${label}.width`),
    asU32(obj["height"], `${label}.height`),
  );
  return {
    assetId,
    path,
    mimeType,
    width,
    height,
    // `hasOwn` keeps an explicit `null`, which Rust rejects, from reading as absent.
    ...(Object.hasOwn(obj, "fit") && {
      fit: asOneOf(obj["fit"], SYMBOL_ARTWORK_FITS, `${label}.fit`),
    }),
  };
}

function parseSymbol(raw: JsonValue, index: number): VisualKitSymbol {
  const label = `symbols[${index}]`;
  const obj = asJsonObject(raw, label);
  assertExactKeys(obj, ["id", "name"], ["color", "icon", "artwork"], label);
  const id = asString(obj["id"], `${label}.id`);
  if (!isValidResolutionId(id)) {
    throw new VisualKitError(`invalid symbol ID in ${label}`);
  }
  return {
    id,
    name: asLabel(obj["name"], MAX_SYMBOL_NAME_CHARS, `${label}.name`),
    ...(Object.hasOwn(obj, "color") && {
      color: asHexColor(obj["color"], `${label}.color`),
    }),
    ...(Object.hasOwn(obj, "icon") && {
      icon: asLabel(obj["icon"], MAX_SYMBOL_ICON_CHARS, `${label}.icon`),
    }),
    ...(Object.hasOwn(obj, "artwork") && {
      artwork: parseAssetRef(obj["artwork"], `${label}.artwork`),
    }),
  };
}

/** Parse canonical `visual-kit.json` bytes, including the trailing `\n`. */
export function parseVisualKitManifest(bytes: Uint8Array): VisualKitManifest {
  if (bytes.length > MAX_VISUAL_KIT_MANIFEST_BYTES) {
    throw new VisualKitError(
      `visual-kit.json exceeds maximum ${MAX_VISUAL_KIT_MANIFEST_BYTES} bytes`,
    );
  }
  const obj = parseCanonicalJsonObject(bytes);
  assertExactKeys(
    obj,
    ["version", "themeKit", "symbols"],
    ["logo"],
    "visual-kit.json",
  );
  if (obj["version"] !== VISUAL_KIT_MANIFEST_VERSION) {
    throw new VisualKitError("unsupported visual-kit manifest version");
  }
  const themeKit = parseThemeKit(obj["themeKit"]);
  const symbols = asJsonArray(obj["symbols"], "symbols").map(parseSymbol);
  for (let i = 1; i < symbols.length; i += 1) {
    if (compareUtf8Bytes(symbols[i - 1]!.id, symbols[i]!.id) >= 0) {
      throw new VisualKitError(
        "visual-kit manifest symbols must be unique and sorted by id",
      );
    }
  }
  return {
    version: VISUAL_KIT_MANIFEST_VERSION,
    themeKit,
    symbols,
    ...(Object.hasOwn(obj, "logo") && {
      logo: parseAssetRef(obj["logo"], "logo"),
    }),
  };
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

/** Evidence about one `assets/` file from `manifest.files`. */
interface AssetFileEvidence {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** Bound the listed assets before any of them is read. */
export function checkAssetEvidence(files: readonly AssetFileEvidence[]): void {
  if (files.length > MAX_GAME_ASSETS) {
    throw new VisualKitError("too many visual-kit assets");
  }
  let total = 0;
  files.forEach((file, index) => {
    const hash = /^assets\/([0-9a-f]{64})\.(?:png|webp|svg)$/.exec(
      file.path,
    )?.[1];
    if (hash === undefined || hash !== file.sha256) {
      throw new VisualKitError(
        "visual-kit asset path disagrees with its digest",
      );
    }
    // Asset paths are ASCII, so UTF-16 order equals Rust's byte order.
    if (index > 0 && files[index - 1]!.path >= file.path) {
      throw new VisualKitError("visual-kit assets must be unique and sorted");
    }
    total += file.bytes;
  });
  if (total > MAX_GAME_ASSET_BYTES) {
    throw new VisualKitError("visual-kit assets exceed their total size limit");
  }
}

/**
 * Validate archived artwork bytes and return their pixel dimensions. SVG bytes
 * must already be in the canonical sanitized form.
 */
export function validateVisualKitAsset(
  mimeType: AssetMimeType,
  bytes: Uint8Array,
): AssetDimensions {
  switch (mimeType) {
    case "image/png":
      return validatePng(bytes);
    case "image/webp":
      return validateWebp(bytes);
    case "image/svg+xml":
      return validateCanonicalSvg(bytes);
  }
}

/**
 * Verify a kit against its archived assets and the symbols of every game mode.
 * The caller has already matched each file's bytes to `sha256` and its path.
 */
export function verifyVisualKit(
  manifestBytes: Uint8Array,
  files: readonly {
    readonly path: string;
    readonly sha256: string;
    readonly rawBytes: Uint8Array;
  }[],
  mathSymbols: readonly string[],
): VerifiedVisualKit {
  const manifest = parseVisualKitManifest(manifestBytes);
  const known = new Set(mathSymbols);
  const unknown = manifest.symbols.find((symbol) => !known.has(symbol.id));
  if (unknown !== undefined) {
    throw new VisualKitError(
      `visual-kit symbol ${unknown.id} is absent from every mode of the definition`,
    );
  }

  const references = [
    manifest.logo,
    ...manifest.symbols.map((symbol) => symbol.artwork),
  ].filter((reference) => reference !== undefined);
  const mimeTypes = new Map(
    references.map((reference) => [reference.path, reference.mimeType]),
  );

  const assets = new Map<string, VisualKitAsset>();
  for (const { path, sha256, rawBytes } of files) {
    const mimeType = mimeTypes.get(path);
    if (mimeType === undefined) {
      throw new VisualKitError(`${path} is not referenced by visual-kit.json`);
    }
    const { width, height } = validateVisualKitAsset(mimeType, rawBytes);
    assets.set(sha256, {
      assetId: sha256,
      path,
      mimeType,
      width,
      height,
      bytes: rawBytes,
    });
  }
  for (const reference of references) {
    const asset = assets.get(reference.assetId);
    // The path carries the MIME type, so this also compares the two MIME types.
    if (asset?.path !== reference.path) {
      throw new VisualKitError(
        `${reference.path} is missing from the archive's listed files`,
      );
    }
    if (asset.width !== reference.width || asset.height !== reference.height) {
      throw new VisualKitError(
        `${reference.path} dimensions ${asset.width}x${asset.height} disagree with visual-kit.json`,
      );
    }
  }
  return { manifest, assets };
}

// ---------------------------------------------------------------------------
// Rendering helpers
// ---------------------------------------------------------------------------

/** `data:` URI of a verified asset, for `<img src>`. */
export function assetToDataUri(
  asset: Pick<VisualKitAsset, "mimeType" | "bytes">,
): string {
  // Spreading a whole asset into one call could exceed the argument limit.
  const chunkSize = 0x2000;
  let binary = "";
  for (let i = 0; i < asset.bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...asset.bytes.subarray(i, i + chunkSize));
  }
  return `data:${asset.mimeType};base64,${btoa(binary)}`;
}

export interface VisualKitObjectUrls {
  /** `blob:` URLs for `<img src>`, keyed by `assetId`. */
  readonly urls: ReadonlyMap<string, string>;
  /** Release every URL. Safe to call more than once. */
  readonly revoke: () => void;
}

/** Create one `blob:` URL per asset. Call `revoke` when the kit leaves the page. */
export function createVisualKitObjectUrls(
  visualKit: Pick<VerifiedVisualKit, "assets">,
): VisualKitObjectUrls {
  const urls = new Map<string, string>();
  let revoked = false;
  const revoke = (): void => {
    if (revoked) {
      return;
    }
    revoked = true;
    for (const url of urls.values()) {
      URL.revokeObjectURL(url);
    }
  };
  try {
    for (const [assetId, asset] of visualKit.assets) {
      // Copying gives `Blob` an `ArrayBuffer`-backed view of just this asset.
      const blob = new Blob([new Uint8Array(asset.bytes)], {
        type: asset.mimeType,
      });
      urls.set(assetId, URL.createObjectURL(blob));
    }
  } catch (err) {
    revoke();
    throw err;
  }
  return { urls, revoke };
}

/** CSS custom properties for a verified theme kit, using Studio's names. */
export function themeKitCssVars(themeKit: VisualThemeKit): ThemeKitCssVars {
  return Object.fromEntries(
    PALETTE_KEYS.map((key) => [PALETTE_CSS_VARS[key], themeKit.palette[key]]),
  ) as ThemeKitCssVars;
}
