import { describe, expect, it } from "vitest";
import { themePresets } from "../model/theme-kit";
import { readParSheetVisuals } from "./par-sheet-visuals";

// Artwork of the given decoded sizes, each referenced by its own symbol.
function visuals(sizes: readonly number[]) {
  const artwork = sizes.map((bytes, index) => ({
    assetId: index.toString(16).padStart(64, "0"),
    bytes,
  }));
  return {
    themeKit: themePresets["emerald-velvet"],
    symbols: artwork.map(({ assetId }, index) => ({
      id: `symbol-${index}`,
      name: `Symbol ${index}`,
      assetId,
    })),
    assets: Object.fromEntries(
      artwork.map(({ assetId, bytes }) => [
        assetId,
        {
          mimeType: "image/png",
          width: 64,
          height: 64,
          bytes,
          dataBase64: Buffer.alloc(bytes).toString("base64"),
        },
      ]),
    ),
  };
}

describe("PAR sheet visual kit size cap", () => {
  // Sixteen of the largest assets are exactly 4 MiB.
  const atCap = Array.from({ length: 16 }, () => 262_144);

  it("accepts 4,194,304 bytes of artwork", () => {
    const decoded = readParSheetVisuals(visuals(atCap));
    expect(Object.keys(decoded.assets)).toHaveLength(16);
  });

  it("rejects one byte more", () => {
    expect(() => readParSheetVisuals(visuals([...atCap, 1]))).toThrow(
      "artwork exceeds the visual kit size limit",
    );
  });
});
