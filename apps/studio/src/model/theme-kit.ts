import type { CSSProperties } from "react";
import type { LinesDraft, LinesSymbol } from "./lines-draft";

// Presentation-only types. The JSON field names, preset tokens, and limits match
// `crates/emotiona-export/src/visual_kit/types.rs`. Nothing here may reach
// `linesAuthoringJson` or the math hash.

export const assetMimeTypes = [
  "image/png",
  "image/webp",
  "image/svg+xml",
] as const;
export const artworkFits = ["contain", "cover"] as const;
export const symbolFrames = ["rounded", "sharp", "pill", "borderless"] as const;
export const badgeStyles = ["solid", "outline", "glass"] as const;
export const themePresetIds = [
  "studio-slate",
  "obsidian-gold",
  "emerald-velvet",
  "neon-arcade",
  "crimson-royal",
  "arctic-crystal",
  "custom",
] as const;
export const paletteLabels: Readonly<Record<keyof ThemePalette, string>> = {
  cabinetBg: "Cabinet background",
  cabinetBorder: "Cabinet border",
  reelBg: "Reel background",
  cellBg: "Cell background",
  cellBorder: "Cell border",
  accentColor: "Accent",
  winGlowColor: "Win glow",
  featureAccentColor: "Feature accent",
};

export const paletteKeys = [
  "cabinetBg",
  "cabinetBorder",
  "reelBg",
  "cellBg",
  "cellBorder",
  "accentColor",
  "winGlowColor",
  "featureAccentColor",
] as const;

export const maxAssetBytes = 262_144;
export const maxAssetDimension = 1024;

export type AssetMimeType = (typeof assetMimeTypes)[number];
export type SymbolArtworkFit = (typeof artworkFits)[number];
export type SymbolFrameStyle = (typeof symbolFrames)[number];
export type BadgeStyle = (typeof badgeStyles)[number];
export type ThemePresetId = (typeof themePresetIds)[number];
export type ThemePalette = Readonly<
  Record<(typeof paletteKeys)[number], string>
>;

export interface SymbolArtworkRef {
  readonly assetId: string;
  readonly mimeType: AssetMimeType;
  readonly width: number;
  readonly height: number;
  /** Omitted artwork follows the theme kit's default fit. */
  readonly fit?: SymbolArtworkFit;
}

export interface VisualThemeKit {
  readonly presetId: ThemePresetId;
  readonly palette: ThemePalette;
  readonly symbolFrame: SymbolFrameStyle;
  readonly badgeStyle: BadgeStyle;
  readonly defaultArtworkFit: SymbolArtworkFit;
  readonly logoAssetId?: string;
}

const slateTokens = {
  palette: {
    cabinetBg: "#131a25",
    cabinetBorder: "#283548",
    reelBg: "#0a0f17",
    cellBg: "#131c29",
    cellBorder: "#223044",
    accentColor: "#68e5ca",
    winGlowColor: "#ffcb82",
    featureAccentColor: "#ab97f8",
  },
  symbolFrame: "rounded",
  badgeStyle: "solid",
  defaultArtworkFit: "contain",
} as const;

export const themePresets: Readonly<Record<ThemePresetId, VisualThemeKit>> = {
  "studio-slate": { presetId: "studio-slate", ...slateTokens },
  "obsidian-gold": {
    presetId: "obsidian-gold",
    palette: {
      cabinetBg: "#14110e",
      cabinetBorder: "#4a3b22",
      reelBg: "#0c0a08",
      cellBg: "#1c1711",
      cellBorder: "#3d301c",
      accentColor: "#e8b954",
      winGlowColor: "#ffd97d",
      featureAccentColor: "#d98a4e",
    },
    symbolFrame: "rounded",
    badgeStyle: "solid",
    defaultArtworkFit: "contain",
  },
  "emerald-velvet": {
    presetId: "emerald-velvet",
    palette: {
      cabinetBg: "#0c1a16",
      cabinetBorder: "#21473b",
      reelBg: "#07120f",
      cellBg: "#10241e",
      cellBorder: "#1d3d33",
      accentColor: "#3dd6a3",
      winGlowColor: "#f7d06b",
      featureAccentColor: "#72e0d1",
    },
    symbolFrame: "rounded",
    badgeStyle: "glass",
    defaultArtworkFit: "contain",
  },
  "neon-arcade": {
    presetId: "neon-arcade",
    palette: {
      cabinetBg: "#120c24",
      cabinetBorder: "#3d286b",
      reelBg: "#090614",
      cellBg: "#191133",
      cellBorder: "#33215c",
      accentColor: "#22e5ff",
      winGlowColor: "#ff4fd8",
      featureAccentColor: "#b66dff",
    },
    symbolFrame: "sharp",
    badgeStyle: "outline",
    defaultArtworkFit: "contain",
  },
  "crimson-royal": {
    presetId: "crimson-royal",
    palette: {
      cabinetBg: "#1c0d14",
      cabinetBorder: "#522235",
      reelBg: "#11070c",
      cellBg: "#26111a",
      cellBorder: "#451c2c",
      accentColor: "#f45b79",
      winGlowColor: "#f9c96c",
      featureAccentColor: "#d48aff",
    },
    symbolFrame: "rounded",
    badgeStyle: "solid",
    defaultArtworkFit: "contain",
  },
  "arctic-crystal": {
    presetId: "arctic-crystal",
    palette: {
      cabinetBg: "#0e1924",
      cabinetBorder: "#2d4a66",
      reelBg: "#081018",
      cellBg: "#142433",
      cellBorder: "#264059",
      accentColor: "#6ed3ff",
      winGlowColor: "#b3f0ff",
      featureAccentColor: "#8fa8ff",
    },
    symbolFrame: "pill",
    badgeStyle: "glass",
    defaultArtworkFit: "contain",
  },
  custom: { presetId: "custom", ...slateTokens },
};

export const themePresetLabels: Readonly<Record<ThemePresetId, string>> = {
  "studio-slate": "Studio Slate",
  "obsidian-gold": "Obsidian Gold",
  "emerald-velvet": "Emerald Velvet",
  "neon-arcade": "Neon Arcade",
  "crimson-royal": "Crimson Royal",
  "arctic-crystal": "Arctic Crystal",
  custom: "Custom",
};

export const assetFormatLabels: Readonly<Record<AssetMimeType, string>> = {
  "image/png": "PNG",
  "image/webp": "WebP",
  "image/svg+xml": "SVG",
};

function record(
  input: unknown,
  label: string,
  required: readonly string[],
  optional?: string,
): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    throw new Error(`Invalid ${label}.`);
  const wire = input as Record<string, unknown>;
  for (const key of Object.keys(wire))
    if (!required.includes(key) && key !== optional && wire[key] !== undefined)
      throw new Error(`Unexpected ${label} field “${key}”.`);
  for (const key of required)
    if (wire[key] === undefined)
      throw new Error(`Missing ${label} field “${key}”.`);
  return wire;
}

function choice<T extends string>(
  input: unknown,
  options: readonly T[],
  label: string,
): T {
  const match = options.find((option) => option === input);
  if (match === undefined) throw new Error(`Invalid ${label}.`);
  return match;
}

export function isAssetId(input: unknown): input is string {
  return typeof input === "string" && /^[0-9a-f]{64}$/u.test(input);
}

function assetId(input: unknown): string {
  if (!isAssetId(input)) throw new Error("Invalid artwork asset ID.");
  return input;
}

export function assetMimeType(input: unknown): AssetMimeType {
  return choice(input, assetMimeTypes, "artwork format");
}

export function assetDimension(input: unknown): number {
  if (
    typeof input !== "number" ||
    !Number.isInteger(input) ||
    input < 1 ||
    input > maxAssetDimension
  )
    throw new Error(
      `Artwork dimensions must be from 1 to ${maxAssetDimension} pixels.`,
    );
  return input;
}

const hexColor = /^#[0-9a-f]{6}$/u;

/** Lowercase `#rrggbb`, or undefined when the text is not a full hex color. */
export function normalizeHexColor(input: string): string | undefined {
  const color = input.trim().toLowerCase();
  return hexColor.test(color) ? color : undefined;
}

export function decodeSymbolArtwork(input: unknown): SymbolArtworkRef {
  const wire = record(
    input,
    "symbol artwork",
    ["assetId", "mimeType", "width", "height"],
    "fit",
  );
  return {
    assetId: assetId(wire.assetId),
    mimeType: assetMimeType(wire.mimeType),
    width: assetDimension(wire.width),
    height: assetDimension(wire.height),
    ...(wire.fit !== undefined && {
      fit: choice(wire.fit, artworkFits, "artwork fit"),
    }),
  };
}

export function decodeThemeKit(input: unknown): VisualThemeKit {
  const wire = record(
    input,
    "theme kit",
    ["presetId", "palette", "symbolFrame", "badgeStyle", "defaultArtworkFit"],
    "logoAssetId",
  );
  const colors = record(wire.palette, "theme palette", paletteKeys);
  function color(key: (typeof paletteKeys)[number]) {
    const value = colors[key];
    if (typeof value !== "string" || !hexColor.test(value))
      throw new Error(`Invalid theme palette color “${key}”.`);
    return value;
  }
  return {
    presetId: choice(wire.presetId, themePresetIds, "theme preset"),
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
    symbolFrame: choice(wire.symbolFrame, symbolFrames, "symbol frame"),
    badgeStyle: choice(wire.badgeStyle, badgeStyles, "badge style"),
    defaultArtworkFit: choice(
      wire.defaultArtworkFit,
      artworkFits,
      "default artwork fit",
    ),
    ...(wire.logoAssetId !== undefined && {
      logoAssetId: assetId(wire.logoAssetId),
    }),
  };
}

/**
 * Custom properties for one themed container. An unset kit returns no
 * properties, so unthemed games keep their stylesheet defaults. Only hex colors
 * reach the stylesheet, even from a kit that was never decoded: any other value
 * falls back to its Studio Slate color.
 */
export function themeKitCssVars(
  themeKit: VisualThemeKit | undefined,
): CSSProperties {
  if (!themeKit) return {};
  const color = (key: keyof ThemePalette) => {
    const value = themeKit.palette[key];
    return hexColor.test(value)
      ? value
      : themePresets["studio-slate"].palette[key];
  };
  return {
    "--tk-cabinet-bg": color("cabinetBg"),
    "--tk-cabinet-border": color("cabinetBorder"),
    "--tk-reel-bg": color("reelBg"),
    "--tk-cell-bg": color("cellBg"),
    "--tk-cell-border": color("cellBorder"),
    "--tk-accent": color("accentColor"),
    "--tk-win-glow": color("winGlowColor"),
    "--tk-feature-accent": color("featureAccentColor"),
  } as CSSProperties;
}

/** Text color that stays readable on a chosen background. */
export function inkOn(background: string) {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = parseInt(background.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.18
    ? "var(--color-canvas)"
    : "var(--color-white)";
}

/**
 * Attributes for a cabinet or grid that wears the draft's theme kit. An unset
 * kit returns none, so unthemed games match no themed selector.
 */
export function themeKitStage(themeKit: VisualThemeKit | undefined) {
  if (!themeKit) return {};
  return {
    style: themeKitCssVars(themeKit),
    "data-symbol-frame": themeKit.symbolFrame,
    "data-badge-style": themeKit.badgeStyle,
  };
}

/**
 * Sets a draft's theme kit. The untouched Studio Slate look is stored as no
 * theme kit at all.
 */
export function withThemeKit(
  draft: LinesDraft,
  themeKit: VisualThemeKit,
): LinesDraft {
  if (
    JSON.stringify(decodeThemeKit(themeKit)) !==
    JSON.stringify(themePresets["studio-slate"])
  )
    return { ...draft, themeKit };
  if (draft.themeKit === undefined) return draft;
  const next = { ...draft };
  delete next.themeKit;
  return next;
}

export function withoutLogo(themeKit: VisualThemeKit): VisualThemeKit {
  const next = { ...themeKit };
  delete next.logoAssetId;
  return next;
}

export function withoutArtwork(symbol: LinesSymbol): LinesSymbol {
  if (symbol.artwork === undefined) return symbol;
  const next = { ...symbol };
  delete next.artwork;
  return next;
}

export function extractDraftAssetIds(
  draft: Pick<LinesDraft, "symbols" | "themeKit">,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const { artwork } of draft.symbols)
    if (artwork) ids.add(artwork.assetId);
  if (draft.themeKit?.logoAssetId) ids.add(draft.themeKit.logoAssetId);
  return ids;
}

/** Returns the same draft when every reference is available. */
export function stripMissingAssetRefs(
  draft: LinesDraft,
  availableIds: ReadonlySet<string>,
): LinesDraft {
  let next = draft;
  if (
    draft.symbols.some(
      ({ artwork }) => artwork && !availableIds.has(artwork.assetId),
    )
  )
    next = {
      ...next,
      symbols: draft.symbols.map((symbol) =>
        symbol.artwork && !availableIds.has(symbol.artwork.assetId)
          ? withoutArtwork(symbol)
          : symbol,
      ),
    };
  const { themeKit } = draft;
  if (themeKit?.logoAssetId && !availableIds.has(themeKit.logoAssetId))
    next = withThemeKit(next, withoutLogo(themeKit));
  return next;
}
