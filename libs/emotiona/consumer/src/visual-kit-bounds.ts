/**
 * Artwork bounds shared by the PNG, WebP, SVG, and `visual-kit.json` validators,
 * matching `crates/emotiona-export/src/visual_kit/types.rs`.
 */

/** Maximum size of one embedded asset (256 KiB). */
export const MAX_ASSET_BYTES = 262_144;
/** Maximum width or height of one asset in pixels. */
export const MAX_ASSET_DIMENSION = 1024;
/** Maximum number of distinct assets in one archive. */
export const MAX_GAME_ASSETS = 32;
/** Maximum total asset bytes in one archive (4 MiB). */
export const MAX_GAME_ASSET_BYTES = 4 * 1024 * 1024;
/** Maximum size of canonical `visual-kit.json` (256 KiB). */
export const MAX_VISUAL_KIT_MANIFEST_BYTES = 256 * 1024;

export class VisualKitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VisualKitError";
  }
}

export interface AssetDimensions {
  readonly width: number;
  readonly height: number;
}

export function checkAssetSize(bytes: Uint8Array): void {
  if (bytes.length === 0) {
    throw new VisualKitError("asset payload is empty");
  }
  if (bytes.length > MAX_ASSET_BYTES) {
    throw new VisualKitError(
      `asset size ${bytes.length} bytes exceeds maximum ${MAX_ASSET_BYTES} bytes`,
    );
  }
}

export function checkDimensions(
  width: number,
  height: number,
): AssetDimensions {
  if (
    !(width >= 1 && width <= MAX_ASSET_DIMENSION) ||
    !(height >= 1 && height <= MAX_ASSET_DIMENSION)
  ) {
    throw new VisualKitError(
      `asset dimensions ${width}x${height} are outside allowed 1..=${MAX_ASSET_DIMENSION} bounds`,
    );
  }
  return { width, height };
}
