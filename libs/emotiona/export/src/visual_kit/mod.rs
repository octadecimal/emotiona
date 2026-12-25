//! Pure-Rust asset validation, SVG sanitization, and Visual Theme Kit core types.

pub mod png;
pub mod svg;
pub mod types;
pub mod webp;

#[cfg(test)]
pub(crate) mod tests;

use std::collections::BTreeSet;

use emotiona_contract::resolution::ResolvedSnapshot;
use sha2::{Digest, Sha256};

pub use types::{
    AssetMimeType, AssetValidationError, BadgeStyle, MAX_ACCOUNT_ASSET_BYTES, MAX_ACCOUNT_ASSETS,
    MAX_ASSET_BYTES, MAX_ASSET_DIMENSION, MAX_GAME_ASSET_BYTES, MAX_GAME_ASSETS,
    MAX_VISUAL_KIT_MANIFEST_BYTES, ParSheetAsset, ParSheetSymbolVisual, ParSheetVisuals,
    SymbolArtworkFit, SymbolFrameStyle, ThemePalette, ThemePresetId, VISUAL_KIT_MANIFEST_VERSION,
    ValidatedAsset, VisualKitAssetRef, VisualKitBundle, VisualKitManifest, VisualKitSymbol,
    VisualThemeKit, is_valid_asset_id, is_valid_hex_color, is_valid_symbol_id,
};

/// Validates (and for SVG, sanitizes and canonically re-serializes) raw artwork bytes,
/// returning a `ValidatedAsset` whose `asset_id` is the lowercase hex SHA-256 of the
/// canonical validated bytes.
pub fn validate_asset(
    mime_type: AssetMimeType,
    raw: &[u8],
) -> Result<ValidatedAsset, AssetValidationError> {
    let (bytes, width, height) = match mime_type {
        AssetMimeType::Png => {
            let (width, height) = png::validate_png(raw)?;
            (raw.to_vec(), width, height)
        }
        AssetMimeType::Webp => {
            let (width, height) = webp::validate_webp(raw)?;
            (raw.to_vec(), width, height)
        }
        AssetMimeType::Svg => svg::sanitize_svg(raw)?,
    };

    let asset_id = sha256_hex(&bytes);
    Ok(ValidatedAsset {
        asset_id,
        mime_type,
        width,
        height,
        bytes,
    })
}

/// Union of the symbol IDs in every mode of `snapshot`, so a visual kit can dress
/// symbols that only a feature mode draws, such as Hold & Spin coins.
pub fn snapshot_symbol_ids(snapshot: &ResolvedSnapshot) -> BTreeSet<String> {
    let mut ids: BTreeSet<String> = snapshot
        .snapshot()
        .definition
        .symbols
        .iter()
        .cloned()
        .collect();
    if let Some(free_spins) = snapshot.free_spins() {
        ids.extend(free_spins.definition.symbols.iter().cloned());
    }
    if let Some(composed) = snapshot.composed() {
        for mode in std::iter::once(&composed.base).chain(&composed.feature_modes) {
            ids.extend(mode.symbols.iter().cloned());
        }
    }
    ids
}

/// Computes lowercase hexadecimal SHA-256 digest of `bytes`.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}
