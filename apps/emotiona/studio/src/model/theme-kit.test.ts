import { describe, expect, it } from "vitest";
import { adoptLibraryParts } from "../library/imports";
import { resolveLines } from "../round-contract/resolution";
import {
  decodeLinesDraft,
  decodeSymbol,
  linesAuthoringJson,
  resizeDraftDimensions,
} from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { orchardLines } from "./lines-starter";
import { orchardFreeSpins } from "./orchard-free-spins";
import { decodeEditorJson, encodeEditor } from "../games/revision-client";
import {
  decodeSymbolArtwork,
  decodeThemeKit,
  extractDraftAssetIds,
  normalizeHexColor,
  stripMissingAssetRefs,
  themeKitCssVars,
  themePresetIds,
  themePresets,
  withThemeKit,
} from "./theme-kit";
import type { SymbolArtworkRef } from "./theme-kit";

const A = "a".repeat(64);
const B = "b".repeat(64);
const artwork: SymbolArtworkRef = {
  assetId: A,
  mimeType: "image/png",
  width: 64,
  height: 48,
};
const themeKit = { ...themePresets["obsidian-gold"], logoAssetId: B };

function dressed(base: LinesDraft = orchardLines) {
  return decodeLinesDraft({
    ...base,
    symbols: base.symbols.map((symbol, index) =>
      index === 0 ? { ...symbol, artwork } : symbol,
    ),
    themeKit,
  });
}

describe("theme kit decoders", () => {
  it("accepts every preset and round-trips optional fields", () => {
    for (const id of themePresetIds) {
      expect(themePresets[id].presetId).toBe(id);
      expect(decodeThemeKit(themePresets[id])).toEqual(themePresets[id]);
    }
    expect(decodeThemeKit(themeKit)).toEqual(themeKit);
    expect(decodeSymbolArtwork(artwork)).toEqual(artwork);
    expect(decodeSymbolArtwork({ ...artwork, fit: "cover" }).fit).toBe("cover");
  });

  it.each([
    ["a short hash", { assetId: "abc" }],
    ["an uppercase hash", { assetId: "A".repeat(64) }],
    ["an unsupported format", { mimeType: "image/gif" }],
    ["a zero width", { width: 0 }],
    ["an oversized height", { height: 1025 }],
    ["a fractional width", { width: 1.5 }],
    ["an unknown fit", { fit: "fill" }],
    ["an unknown field", { url: "https://example.com/x.svg" }],
  ])("rejects artwork with %s", (_name, change) => {
    expect(() => decodeSymbolArtwork({ ...artwork, ...change })).toThrow();
  });

  it.each([
    ["an unknown preset", { presetId: "neon" }],
    ["an unknown frame", { symbolFrame: "circle" }],
    ["an unknown badge", { badgeStyle: "flat" }],
    ["an unknown fit", { defaultArtworkFit: "fill" }],
    ["an invalid logo", { logoAssetId: "../secret" }],
    ["an unknown field", { css: "body{}" }],
    ["a missing palette", { palette: undefined }],
    [
      "a CSS injection in a color",
      { palette: { ...themeKit.palette, cellBg: "url(//evil)" } },
    ],
    [
      "an uppercase color",
      { palette: { ...themeKit.palette, cellBg: "#ABCDEF" } },
    ],
    ["an extra color", { palette: { ...themeKit.palette, extra: "#000000" } }],
  ])("rejects a theme kit with %s", (_name, change) => {
    expect(() => decodeThemeKit({ ...themeKit, ...change })).toThrow();
  });

  it("normalizes only complete hex colors", () => {
    expect(normalizeHexColor(" #A1B2C3 ")).toBe("#a1b2c3");
    for (const input of ["", "#abc", "a1b2c3", "#a1b2c", "#gggggg"])
      expect(normalizeHexColor(input)).toBeUndefined();
  });
});

it("scopes eight CSS variables and returns none without a theme kit", () => {
  expect(themeKitCssVars(undefined)).toEqual({});
  expect(themeKitCssVars(themePresets["studio-slate"])).toEqual({
    "--tk-cabinet-bg": "#131a25",
    "--tk-cabinet-border": "#283548",
    "--tk-reel-bg": "#0a0f17",
    "--tk-cell-bg": "#131c29",
    "--tk-cell-border": "#223044",
    "--tk-accent": "#68e5ca",
    "--tk-win-glow": "#ffcb82",
    "--tk-feature-accent": "#ab97f8",
  });
});

it.each([
  "url(https://example.com/track.png)",
  "#123456;background:url(https://example.com)",
  "#123456\n",
  "#FF0000",
  "#fff",
  "red",
  "",
])("never emits the undecoded palette value %j as CSS", (value) => {
  const gold = themePresets["obsidian-gold"];
  const vars = themeKitCssVars({
    ...gold,
    palette: { ...gold.palette, cabinetBg: value, winGlowColor: value },
  });
  expect(vars).toEqual({
    ...themeKitCssVars(gold),
    "--tk-cabinet-bg": themePresets["studio-slate"].palette.cabinetBg,
    "--tk-win-glow": themePresets["studio-slate"].palette.winGlowColor,
  });
});

describe("draft artwork and theme", () => {
  it("omits unset fields and survives an editor round trip", () => {
    const plain = decodeLinesDraft(orchardLines);
    expect(plain).not.toHaveProperty("themeKit");
    expect(plain.symbols[0]).not.toHaveProperty("artwork");
    expect(
      decodeSymbol({ ...orchardLines.symbols[0], artwork: undefined }),
    ).not.toHaveProperty("artwork");
    const draft = dressed();
    expect(decodeLinesDraft(decodeEditorJson(encodeEditor(draft)))).toEqual(
      draft,
    );
  });

  it.each([
    ["a single-spin game", orchardLines],
    ["a feature game", orchardFreeSpins],
  ])("never changes the math of %s", async (_name, base) => {
    const plain = decodeLinesDraft(base);
    const draft = dressed(base);
    const retuned = decodeLinesDraft({
      ...draft,
      themeKit: themePresets["neon-arcade"],
    });
    const json = linesAuthoringJson(plain);
    const { mathHash } = await resolveLines(json);
    for (const visual of [draft, retuned]) {
      expect(linesAuthoringJson(visual)).toBe(json);
      expect((await resolveLines(linesAuthoringJson(visual))).mathHash).toBe(
        mathHash,
      );
    }
  });

  it("keeps artwork and theme when the grid is resized", () => {
    const resized = resizeDraftDimensions(dressed(), { reels: 6, rows: 4 });
    expect(resized.themeKit).toEqual(themeKit);
    expect(resized.symbols[0]?.artwork).toEqual(artwork);
  });

  it("stores the untouched Studio Slate look as no theme kit", () => {
    const draft = dressed();
    expect(
      withThemeKit(draft, themePresets["studio-slate"]),
    ).not.toHaveProperty("themeKit");
    const branded = { ...themePresets["studio-slate"], logoAssetId: B };
    expect(withThemeKit(draft, branded).themeKit).toEqual(branded);
  });

  it("lists references and strips only the missing ones", () => {
    const draft = dressed();
    expect([...extractDraftAssetIds(draft)]).toEqual([A, B]);
    expect(stripMissingAssetRefs(draft, new Set([A, B]))).toBe(draft);

    const logoOnly = stripMissingAssetRefs(draft, new Set([B]));
    expect(logoOnly.symbols[0]).not.toHaveProperty("artwork");
    expect(logoOnly.themeKit).toEqual(themeKit);

    const none = stripMissingAssetRefs(draft, new Set());
    expect(extractDraftAssetIds(none).size).toBe(0);
    expect(none.themeKit).toEqual(themePresets["obsidian-gold"]);
  });

  it("keeps this game's artwork when adopting library symbols", () => {
    const source = decodeLinesDraft({
      ...orchardLines,
      symbols: orchardLines.symbols.map((symbol) => ({
        ...symbol,
        artwork: { ...artwork, assetId: B },
      })),
    });
    const adopted = adoptLibraryParts(dressed(), source, ["symbols"], {});
    expect(adopted.symbols[0]?.artwork).toEqual(artwork);
    expect(adopted.symbols[1]).not.toHaveProperty("artwork");
  });
});
