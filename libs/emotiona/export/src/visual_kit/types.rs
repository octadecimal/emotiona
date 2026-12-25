//! Canonical types, bounds, presets, and structured validation errors for
//! custom symbol artwork and Visual Theme Kits.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use base64::Engine as _;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::wire::{self, Record};

/// Maximum size of a single validated/sanitized asset in bytes (256 KiB).
pub const MAX_ASSET_BYTES: usize = 262_144;
/// Maximum width or height in pixels (and normalized SVG bounding pixels).
pub const MAX_ASSET_DIMENSION: u16 = 1024;
/// Maximum number of distinct assets stored or bundled per game.
pub const MAX_GAME_ASSETS: usize = 32;
/// Maximum total asset bytes stored or bundled per game (4 MiB).
pub const MAX_GAME_ASSET_BYTES: usize = 4 * 1024 * 1024;
/// Maximum number of distinct assets stored per account across games and templates.
pub const MAX_ACCOUNT_ASSETS: usize = 256;
/// Maximum total asset bytes stored per account across games and templates (32 MiB).
pub const MAX_ACCOUNT_ASSET_BYTES: usize = 32 * 1024 * 1024;
/// Maximum byte length of canonical `visual-kit.json`.
pub const MAX_VISUAL_KIT_MANIFEST_BYTES: usize = 256 * 1024;
/// Schema version for `visual-kit.json`.
pub const VISUAL_KIT_MANIFEST_VERSION: u32 = 1;

const MAX_SYMBOL_ID_BYTES: usize = 64;
const MAX_SYMBOL_NAME_CHARS: usize = 120;
const MAX_SYMBOL_ICON_CHARS: usize = 64;

/// Structured errors returned by asset validation, SVG sanitization, and bundle checks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AssetValidationError {
    EmptyAsset,
    AssetTooLarge { bytes: usize, max: usize },
    InvalidDimensions { width: u32, height: u32, max: u16 },
    UnsupportedMimeType { mime_type: String },
    InvalidPng { reason: String },
    InvalidWebp { reason: String },
    InvalidSvg { reason: String },
    InvalidColor { field: String, value: String },
    InvalidAssetId { asset_id: String },
    InvalidAssetPath { path: String },
    InvalidSymbolId { symbol_id: String },
    InvalidSymbolMetadata { symbol_id: String, reason: String },
    DuplicateSymbol { symbol_id: String },
    UnsortedSymbols,
    TooManyAssets { count: usize, max: usize },
    BundleTooLarge { bytes: usize, max: usize },
    MissingAsset { asset_id: String },
    OrphanAsset { asset_id: String },
    AssetMetadataMismatch { asset_id: String, reason: String },
    InvalidManifest { reason: String },
}

impl AssetValidationError {
    /// Stable machine-readable error code for HTTP/API responses.
    pub const fn code(&self) -> &'static str {
        match self {
            Self::EmptyAsset => "asset_empty",
            Self::AssetTooLarge { .. } => "asset_too_large",
            Self::InvalidDimensions { .. } => "asset_invalid_dimensions",
            Self::UnsupportedMimeType { .. } => "asset_unsupported_mime_type",
            Self::InvalidPng { .. } => "asset_invalid_png",
            Self::InvalidWebp { .. } => "asset_invalid_webp",
            Self::InvalidSvg { .. } => "asset_invalid_svg",
            Self::InvalidColor { .. } => "visual_kit_invalid_color",
            Self::InvalidAssetId { .. } => "visual_kit_invalid_asset_id",
            Self::InvalidAssetPath { .. } => "visual_kit_invalid_asset_path",
            Self::InvalidSymbolId { .. } => "visual_kit_invalid_symbol_id",
            Self::InvalidSymbolMetadata { .. } => "visual_kit_invalid_symbol_metadata",
            Self::DuplicateSymbol { .. } => "visual_kit_duplicate_symbol",
            Self::UnsortedSymbols => "visual_kit_unsorted_symbols",
            Self::TooManyAssets { .. } => "asset_quota_exceeded",
            Self::BundleTooLarge { .. } => "asset_quota_exceeded",
            Self::MissingAsset { .. } => "visual_kit_missing_asset",
            Self::OrphanAsset { .. } => "visual_kit_orphan_asset",
            Self::AssetMetadataMismatch { .. } => "visual_kit_asset_mismatch",
            Self::InvalidManifest { .. } => "visual_kit_invalid_manifest",
        }
    }
}

impl fmt::Display for AssetValidationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EmptyAsset => write!(f, "asset payload is empty"),
            Self::AssetTooLarge { bytes, max } => {
                write!(f, "asset size {bytes} bytes exceeds maximum {max} bytes")
            }
            Self::InvalidDimensions { width, height, max } => write!(
                f,
                "asset dimensions {width}x{height} are outside allowed 1..={max} bounds"
            ),
            Self::UnsupportedMimeType { mime_type } => {
                write!(f, "unsupported asset MIME type '{mime_type}'")
            }
            Self::InvalidPng { reason } => write!(f, "invalid PNG image: {reason}"),
            Self::InvalidWebp { reason } => write!(f, "invalid WebP image: {reason}"),
            Self::InvalidSvg { reason } => write!(f, "invalid SVG artwork: {reason}"),
            Self::InvalidColor { field, value } => {
                write!(
                    f,
                    "invalid lowercase #rrggbb color for '{field}': '{value}'"
                )
            }
            Self::InvalidAssetId { asset_id } => {
                write!(f, "invalid SHA-256 asset ID '{asset_id}'")
            }
            Self::InvalidAssetPath { path } => {
                write!(f, "invalid visual-kit asset path '{path}'")
            }
            Self::InvalidSymbolId { symbol_id } => {
                write!(f, "invalid symbol ID '{symbol_id}'")
            }
            Self::InvalidSymbolMetadata { symbol_id, reason } => {
                write!(f, "invalid metadata for symbol '{symbol_id}': {reason}")
            }
            Self::DuplicateSymbol { symbol_id } => {
                write!(
                    f,
                    "duplicate symbol ID '{symbol_id}' in visual-kit manifest"
                )
            }
            Self::UnsortedSymbols => {
                write!(f, "visual-kit manifest symbols must be sorted by id")
            }
            Self::TooManyAssets { count, max } => {
                write!(
                    f,
                    "visual-kit bundle has {count} assets, exceeding limit {max}"
                )
            }
            Self::BundleTooLarge { bytes, max } => {
                write!(
                    f,
                    "visual-kit bundle totals {bytes} bytes, exceeding limit {max} bytes"
                )
            }
            Self::MissingAsset { asset_id } => {
                write!(f, "referenced asset '{asset_id}' is missing from bundle")
            }
            Self::OrphanAsset { asset_id } => {
                write!(
                    f,
                    "asset '{asset_id}' is present in bundle but not referenced by manifest"
                )
            }
            Self::AssetMetadataMismatch { asset_id, reason } => {
                write!(f, "asset '{asset_id}' disagrees with manifest: {reason}")
            }
            Self::InvalidManifest { reason } => {
                write!(f, "invalid visual-kit manifest: {reason}")
            }
        }
    }
}

impl std::error::Error for AssetValidationError {}

/// Supported artwork MIME types.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum AssetMimeType {
    #[serde(rename = "image/png")]
    Png,
    #[serde(rename = "image/webp")]
    Webp,
    #[serde(rename = "image/svg+xml")]
    Svg,
}

impl AssetMimeType {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Webp => "image/webp",
            Self::Svg => "image/svg+xml",
        }
    }

    pub const fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Webp => "webp",
            Self::Svg => "svg",
        }
    }

    pub fn parse(mime: &str) -> Result<Self, AssetValidationError> {
        match mime {
            "image/png" => Ok(Self::Png),
            "image/webp" => Ok(Self::Webp),
            "image/svg+xml" => Ok(Self::Svg),
            other => Err(AssetValidationError::UnsupportedMimeType {
                mime_type: other.to_owned(),
            }),
        }
    }

    pub fn from_extension(ext: &str) -> Option<Self> {
        match ext {
            "png" => Some(Self::Png),
            "webp" => Some(Self::Webp),
            "svg" => Some(Self::Svg),
            _ => None,
        }
    }
}

impl fmt::Display for AssetMimeType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// How custom symbol artwork fits inside a symbol cell.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SymbolArtworkFit {
    #[default]
    Contain,
    Cover,
}

impl SymbolArtworkFit {
    /// Wire value, also used as the report label.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Contain => "contain",
            Self::Cover => "cover",
        }
    }
}

/// Symbol frame geometry token.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SymbolFrameStyle {
    #[default]
    Rounded,
    Sharp,
    Pill,
    Borderless,
}

impl SymbolFrameStyle {
    /// Wire value, also used as the report label.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Rounded => "rounded",
            Self::Sharp => "sharp",
            Self::Pill => "pill",
            Self::Borderless => "borderless",
        }
    }
}

/// HUD/win badge styling token.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BadgeStyle {
    #[default]
    Solid,
    Outline,
    Glass,
}

impl BadgeStyle {
    /// Wire value, also used as the report label.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Solid => "solid",
            Self::Outline => "outline",
            Self::Glass => "glass",
        }
    }
}

/// Curated Visual Theme Kit presets plus custom overrides.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ThemePresetId {
    #[default]
    StudioSlate,
    ObsidianGold,
    EmeraldVelvet,
    NeonArcade,
    CrimsonRoyal,
    ArcticCrystal,
    Custom,
}

impl ThemePresetId {
    /// Wire value, also used as the report label.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::StudioSlate => "studio-slate",
            Self::ObsidianGold => "obsidian-gold",
            Self::EmeraldVelvet => "emerald-velvet",
            Self::NeonArcade => "neon-arcade",
            Self::CrimsonRoyal => "crimson-royal",
            Self::ArcticCrystal => "arctic-crystal",
            Self::Custom => "custom",
        }
    }
}

/// Eight validated lowercase `#rrggbb` color tokens for cabinet and symbol surfaces.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThemePalette {
    pub cabinet_bg: String,
    pub cabinet_border: String,
    pub reel_bg: String,
    pub cell_bg: String,
    pub cell_border: String,
    pub accent_color: String,
    pub win_glow_color: String,
    pub feature_accent_color: String,
}

impl ThemePalette {
    /// Every token as `(field name, color)`, in declaration order.
    pub fn entries(&self) -> [(&'static str, &str); 8] {
        [
            ("cabinetBg", self.cabinet_bg.as_str()),
            ("cabinetBorder", self.cabinet_border.as_str()),
            ("reelBg", self.reel_bg.as_str()),
            ("cellBg", self.cell_bg.as_str()),
            ("cellBorder", self.cell_border.as_str()),
            ("accentColor", self.accent_color.as_str()),
            ("winGlowColor", self.win_glow_color.as_str()),
            ("featureAccentColor", self.feature_accent_color.as_str()),
        ]
    }

    pub fn validate(&self) -> Result<(), AssetValidationError> {
        for (field, value) in self.entries() {
            if !is_valid_hex_color(value) {
                return Err(AssetValidationError::InvalidColor {
                    field: field.to_owned(),
                    value: value.to_owned(),
                });
            }
        }
        Ok(())
    }
}

/// Authorable Visual Theme Kit configuration.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VisualThemeKit {
    pub preset_id: ThemePresetId,
    pub palette: ThemePalette,
    pub symbol_frame: SymbolFrameStyle,
    pub badge_style: BadgeStyle,
    pub default_artwork_fit: SymbolArtworkFit,
}

impl Default for VisualThemeKit {
    fn default() -> Self {
        Self::preset_defaults(ThemePresetId::StudioSlate)
    }
}

impl VisualThemeKit {
    /// Returns the curated default tokens for a preset.
    /// `StudioSlate` matches Studio's current slate Playtest/Symbols tokens.
    pub fn preset_defaults(preset: ThemePresetId) -> Self {
        match preset {
            ThemePresetId::StudioSlate | ThemePresetId::Custom => Self {
                preset_id: preset,
                palette: ThemePalette {
                    cabinet_bg: "#131a25".to_owned(),
                    cabinet_border: "#283548".to_owned(),
                    reel_bg: "#0a0f17".to_owned(),
                    cell_bg: "#131c29".to_owned(),
                    cell_border: "#223044".to_owned(),
                    accent_color: "#68e5ca".to_owned(),
                    win_glow_color: "#ffcb82".to_owned(),
                    feature_accent_color: "#ab97f8".to_owned(),
                },
                symbol_frame: SymbolFrameStyle::Rounded,
                badge_style: BadgeStyle::Solid,
                default_artwork_fit: SymbolArtworkFit::Contain,
            },
            ThemePresetId::ObsidianGold => Self {
                preset_id: preset,
                palette: ThemePalette {
                    cabinet_bg: "#14110e".to_owned(),
                    cabinet_border: "#4a3b22".to_owned(),
                    reel_bg: "#0c0a08".to_owned(),
                    cell_bg: "#1c1711".to_owned(),
                    cell_border: "#3d301c".to_owned(),
                    accent_color: "#e8b954".to_owned(),
                    win_glow_color: "#ffd97d".to_owned(),
                    feature_accent_color: "#d98a4e".to_owned(),
                },
                symbol_frame: SymbolFrameStyle::Rounded,
                badge_style: BadgeStyle::Solid,
                default_artwork_fit: SymbolArtworkFit::Contain,
            },
            ThemePresetId::EmeraldVelvet => Self {
                preset_id: preset,
                palette: ThemePalette {
                    cabinet_bg: "#0c1a16".to_owned(),
                    cabinet_border: "#21473b".to_owned(),
                    reel_bg: "#07120f".to_owned(),
                    cell_bg: "#10241e".to_owned(),
                    cell_border: "#1d3d33".to_owned(),
                    accent_color: "#3dd6a3".to_owned(),
                    win_glow_color: "#f7d06b".to_owned(),
                    feature_accent_color: "#72e0d1".to_owned(),
                },
                symbol_frame: SymbolFrameStyle::Rounded,
                badge_style: BadgeStyle::Glass,
                default_artwork_fit: SymbolArtworkFit::Contain,
            },
            ThemePresetId::NeonArcade => Self {
                preset_id: preset,
                palette: ThemePalette {
                    cabinet_bg: "#120c24".to_owned(),
                    cabinet_border: "#3d286b".to_owned(),
                    reel_bg: "#090614".to_owned(),
                    cell_bg: "#191133".to_owned(),
                    cell_border: "#33215c".to_owned(),
                    accent_color: "#22e5ff".to_owned(),
                    win_glow_color: "#ff4fd8".to_owned(),
                    feature_accent_color: "#b66dff".to_owned(),
                },
                symbol_frame: SymbolFrameStyle::Sharp,
                badge_style: BadgeStyle::Outline,
                default_artwork_fit: SymbolArtworkFit::Contain,
            },
            ThemePresetId::CrimsonRoyal => Self {
                preset_id: preset,
                palette: ThemePalette {
                    cabinet_bg: "#1c0d14".to_owned(),
                    cabinet_border: "#522235".to_owned(),
                    reel_bg: "#11070c".to_owned(),
                    cell_bg: "#26111a".to_owned(),
                    cell_border: "#451c2c".to_owned(),
                    accent_color: "#f45b79".to_owned(),
                    win_glow_color: "#f9c96c".to_owned(),
                    feature_accent_color: "#d48aff".to_owned(),
                },
                symbol_frame: SymbolFrameStyle::Rounded,
                badge_style: BadgeStyle::Solid,
                default_artwork_fit: SymbolArtworkFit::Contain,
            },
            ThemePresetId::ArcticCrystal => Self {
                preset_id: preset,
                palette: ThemePalette {
                    cabinet_bg: "#0e1924".to_owned(),
                    cabinet_border: "#2d4a66".to_owned(),
                    reel_bg: "#081018".to_owned(),
                    cell_bg: "#142433".to_owned(),
                    cell_border: "#264059".to_owned(),
                    accent_color: "#6ed3ff".to_owned(),
                    win_glow_color: "#b3f0ff".to_owned(),
                    feature_accent_color: "#8fa8ff".to_owned(),
                },
                symbol_frame: SymbolFrameStyle::Pill,
                badge_style: BadgeStyle::Glass,
                default_artwork_fit: SymbolArtworkFit::Contain,
            },
        }
    }

    pub fn validate(&self) -> Result<(), AssetValidationError> {
        self.palette.validate()
    }
}

/// Content-addressed reference to an embedded asset in `visual-kit.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VisualKitAssetRef {
    pub asset_id: String,
    pub path: String,
    pub mime_type: AssetMimeType,
    pub width: u16,
    pub height: u16,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "present"
    )]
    pub fit: Option<SymbolArtworkFit>,
}

impl VisualKitAssetRef {
    pub fn expected_path(asset_id: &str, mime_type: AssetMimeType) -> String {
        format!("assets/{asset_id}.{}", mime_type.extension())
    }

    pub fn validate(&self) -> Result<(), AssetValidationError> {
        if !is_valid_asset_id(&self.asset_id) {
            return Err(AssetValidationError::InvalidAssetId {
                asset_id: self.asset_id.clone(),
            });
        }
        let expected = Self::expected_path(&self.asset_id, self.mime_type);
        if self.path != expected {
            return Err(AssetValidationError::InvalidAssetPath {
                path: self.path.clone(),
            });
        }
        if !(1..=MAX_ASSET_DIMENSION).contains(&self.width)
            || !(1..=MAX_ASSET_DIMENSION).contains(&self.height)
        {
            return Err(AssetValidationError::InvalidDimensions {
                width: u32::from(self.width),
                height: u32::from(self.height),
                max: MAX_ASSET_DIMENSION,
            });
        }
        Ok(())
    }
}

/// Per-symbol presentation entry inside `visual-kit.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VisualKitSymbol {
    pub id: String,
    pub name: String,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "present"
    )]
    pub color: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "present"
    )]
    pub icon: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "present"
    )]
    pub artwork: Option<VisualKitAssetRef>,
}

impl VisualKitSymbol {
    pub fn validate(&self) -> Result<(), AssetValidationError> {
        if !is_valid_symbol_id(&self.id) {
            return Err(AssetValidationError::InvalidSymbolId {
                symbol_id: self.id.clone(),
            });
        }
        let trimmed = self.name.trim();
        if trimmed.is_empty()
            || self.name.chars().count() > MAX_SYMBOL_NAME_CHARS
            || self.name.chars().any(is_disallowed_control)
        {
            return Err(AssetValidationError::InvalidSymbolMetadata {
                symbol_id: self.id.clone(),
                reason: "symbol name must be 1..=120 non-control characters".to_owned(),
            });
        }
        if let Some(color) = &self.color
            && !is_valid_hex_color(color)
        {
            return Err(AssetValidationError::InvalidColor {
                field: format!("symbols.{}.color", self.id),
                value: color.clone(),
            });
        }
        if let Some(icon) = &self.icon
            && (icon.trim().is_empty()
                || icon.chars().count() > MAX_SYMBOL_ICON_CHARS
                || icon.chars().any(is_disallowed_control))
        {
            return Err(AssetValidationError::InvalidSymbolMetadata {
                symbol_id: self.id.clone(),
                reason: "symbol icon must be 1..=64 non-control characters".to_owned(),
            });
        }
        if let Some(artwork) = &self.artwork {
            artwork.validate()?;
        }
        Ok(())
    }
}

/// Canonical manifest serialized as `visual-kit.json` inside `v9` `.tar` archives.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VisualKitManifest {
    pub version: u32,
    pub theme_kit: VisualThemeKit,
    pub symbols: Vec<VisualKitSymbol>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "present"
    )]
    pub logo: Option<VisualKitAssetRef>,
}

impl Record for VisualKitManifest {
    fn object_fields(value: &Value) -> bool {
        let theme_ok = value
            .get("themeKit")
            .is_some_and(|tk| tk.is_object() && tk.get("palette").is_some_and(Value::is_object));
        let symbols_ok = value
            .get("symbols")
            .and_then(Value::as_array)
            .is_some_and(|items| {
                items.iter().all(|item| {
                    item.is_object() && item.get("artwork").is_none_or(Value::is_object)
                })
            });
        let logo_ok = value.get("logo").is_none_or(Value::is_object);
        theme_ok && symbols_ok && logo_ok
    }
}

impl VisualKitManifest {
    pub fn validate(&self) -> Result<(), AssetValidationError> {
        if self.version != VISUAL_KIT_MANIFEST_VERSION {
            return Err(AssetValidationError::InvalidManifest {
                reason: format!(
                    "unsupported visual-kit manifest version {}, expected {VISUAL_KIT_MANIFEST_VERSION}",
                    self.version
                ),
            });
        }
        self.theme_kit.validate()?;
        if let Some(logo) = &self.logo {
            logo.validate()?;
        }
        let mut prev_id: Option<&str> = None;
        for symbol in &self.symbols {
            symbol.validate()?;
            if let Some(prev) = prev_id {
                match prev.cmp(symbol.id.as_str()) {
                    std::cmp::Ordering::Equal => {
                        return Err(AssetValidationError::DuplicateSymbol {
                            symbol_id: symbol.id.clone(),
                        });
                    }
                    std::cmp::Ordering::Greater => {
                        return Err(AssetValidationError::UnsortedSymbols);
                    }
                    std::cmp::Ordering::Less => {}
                }
            }
            prev_id = Some(symbol.id.as_str());
        }
        Ok(())
    }

    /// Collect all asset IDs referenced by `logo` and `symbols[].artwork`.
    pub fn referenced_asset_ids(&self) -> BTreeSet<&str> {
        let mut ids = BTreeSet::new();
        if let Some(logo) = &self.logo {
            ids.insert(logo.asset_id.as_str());
        }
        for symbol in &self.symbols {
            if let Some(artwork) = &symbol.artwork {
                ids.insert(artwork.asset_id.as_str());
            }
        }
        ids
    }

    /// Iterate over every `VisualKitAssetRef` referenced by this manifest.
    pub fn asset_refs(&self) -> impl Iterator<Item = &VisualKitAssetRef> {
        self.logo.iter().chain(
            self.symbols
                .iter()
                .filter_map(|symbol| symbol.artwork.as_ref()),
        )
    }

    /// Serialize to canonical sorted-key JSON with trailing newline and size bound check.
    pub fn to_canonical_json(&self) -> Result<Vec<u8>, AssetValidationError> {
        self.validate()?;
        let mut value =
            serde_json::to_value(self).map_err(|err| AssetValidationError::InvalidManifest {
                reason: err.to_string(),
            })?;
        value.sort_all_objects();
        let mut encoded =
            serde_json::to_vec(&value).map_err(|err| AssetValidationError::InvalidManifest {
                reason: err.to_string(),
            })?;
        encoded.push(b'\n');
        if encoded.len() > MAX_VISUAL_KIT_MANIFEST_BYTES {
            return Err(AssetValidationError::InvalidManifest {
                reason: format!(
                    "canonical visual-kit.json size {} exceeds maximum {MAX_VISUAL_KIT_MANIFEST_BYTES} bytes",
                    encoded.len()
                ),
            });
        }
        Ok(encoded)
    }

    /// Parse and validate canonical `visual-kit.json` bytes.
    pub fn from_canonical_json(bytes: &[u8]) -> Result<Self, AssetValidationError> {
        if bytes.len() > MAX_VISUAL_KIT_MANIFEST_BYTES {
            return Err(AssetValidationError::InvalidManifest {
                reason: format!(
                    "visual-kit.json size {} exceeds maximum {MAX_VISUAL_KIT_MANIFEST_BYTES} bytes",
                    bytes.len()
                ),
            });
        }
        let manifest: Self =
            wire::canonical_json(bytes).map_err(|err| AssetValidationError::InvalidManifest {
                reason: err.to_string(),
            })?;
        manifest.validate()?;
        if manifest.to_canonical_json()? != bytes {
            return Err(AssetValidationError::InvalidManifest {
                reason: "noncanonical visual-kit.json".to_owned(),
            });
        }
        Ok(manifest)
    }
}

/// Validated, canonicalized artwork binary plus its SHA-256 content ID and dimensions.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ValidatedAsset {
    pub asset_id: String,
    pub mime_type: AssetMimeType,
    pub width: u16,
    pub height: u16,
    pub bytes: Vec<u8>,
}

impl ValidatedAsset {
    pub fn archive_path(&self) -> String {
        VisualKitAssetRef::expected_path(&self.asset_id, self.mime_type)
    }

    pub fn to_asset_ref(&self, fit: Option<SymbolArtworkFit>) -> VisualKitAssetRef {
        VisualKitAssetRef {
            asset_id: self.asset_id.clone(),
            path: self.archive_path(),
            mime_type: self.mime_type,
            width: self.width,
            height: self.height,
            fit,
        }
    }

    pub fn to_par_sheet_asset(&self) -> ParSheetAsset {
        ParSheetAsset {
            mime_type: self.mime_type,
            width: self.width,
            height: self.height,
            bytes: self.bytes.len(),
            data_base64: base64::engine::general_purpose::STANDARD.encode(&self.bytes),
        }
    }
}

/// Self-consistent visual kit manifest paired with its content-addressed asset payloads.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VisualKitBundle {
    pub manifest: VisualKitManifest,
    pub assets: BTreeMap<String, ValidatedAsset>,
}

impl VisualKitBundle {
    pub fn new(
        manifest: VisualKitManifest,
        assets: BTreeMap<String, ValidatedAsset>,
    ) -> Result<Self, AssetValidationError> {
        let bundle = Self { manifest, assets };
        bundle.validate()?;
        Ok(bundle)
    }

    pub fn validate(&self) -> Result<(), AssetValidationError> {
        self.manifest.validate()?;
        let _ = self.manifest.to_canonical_json()?;

        if self.assets.len() > MAX_GAME_ASSETS {
            return Err(AssetValidationError::TooManyAssets {
                count: self.assets.len(),
                max: MAX_GAME_ASSETS,
            });
        }

        let referenced = self.manifest.referenced_asset_ids();
        let mut total_bytes: usize = 0;

        for (key, asset) in &self.assets {
            if key != &asset.asset_id || !is_valid_asset_id(&asset.asset_id) {
                return Err(AssetValidationError::InvalidAssetId {
                    asset_id: key.clone(),
                });
            }
            if asset.bytes.is_empty() {
                return Err(AssetValidationError::EmptyAsset);
            }
            if asset.bytes.len() > MAX_ASSET_BYTES {
                return Err(AssetValidationError::AssetTooLarge {
                    bytes: asset.bytes.len(),
                    max: MAX_ASSET_BYTES,
                });
            }
            if !(1..=MAX_ASSET_DIMENSION).contains(&asset.width)
                || !(1..=MAX_ASSET_DIMENSION).contains(&asset.height)
            {
                return Err(AssetValidationError::InvalidDimensions {
                    width: u32::from(asset.width),
                    height: u32::from(asset.height),
                    max: MAX_ASSET_DIMENSION,
                });
            }
            let actual_hash = super::sha256_hex(&asset.bytes);
            if actual_hash != asset.asset_id {
                return Err(AssetValidationError::AssetMetadataMismatch {
                    asset_id: asset.asset_id.clone(),
                    reason: format!("SHA-256 digest '{actual_hash}' does not match assetId"),
                });
            }
            if !referenced.contains(key.as_str()) {
                return Err(AssetValidationError::OrphanAsset {
                    asset_id: key.clone(),
                });
            }
            total_bytes = total_bytes.saturating_add(asset.bytes.len());
            if total_bytes > MAX_GAME_ASSET_BYTES {
                return Err(AssetValidationError::BundleTooLarge {
                    bytes: total_bytes,
                    max: MAX_GAME_ASSET_BYTES,
                });
            }
        }

        for asset_ref in self.manifest.asset_refs() {
            let Some(asset) = self.assets.get(&asset_ref.asset_id) else {
                return Err(AssetValidationError::MissingAsset {
                    asset_id: asset_ref.asset_id.clone(),
                });
            };
            if asset.mime_type != asset_ref.mime_type {
                return Err(AssetValidationError::AssetMetadataMismatch {
                    asset_id: asset_ref.asset_id.clone(),
                    reason: format!(
                        "MIME type {} disagrees with manifest {}",
                        asset.mime_type, asset_ref.mime_type
                    ),
                });
            }
            if asset.width != asset_ref.width || asset.height != asset_ref.height {
                return Err(AssetValidationError::AssetMetadataMismatch {
                    asset_id: asset_ref.asset_id.clone(),
                    reason: format!(
                        "dimensions {}x{} disagree with manifest {}x{}",
                        asset.width, asset.height, asset_ref.width, asset_ref.height
                    ),
                });
            }
        }

        Ok(())
    }

    /// Convert a validated bundle into deduplicated `ParSheetVisuals`.
    pub fn to_par_sheet_visuals(&self) -> ParSheetVisuals {
        let assets = self
            .assets
            .iter()
            .map(|(id, asset)| (id.clone(), asset.to_par_sheet_asset()))
            .collect();
        let symbols = self
            .manifest
            .symbols
            .iter()
            .map(|symbol| ParSheetSymbolVisual {
                id: symbol.id.clone(),
                name: symbol.name.clone(),
                color: symbol.color.clone(),
                icon: symbol.icon.clone(),
                asset_id: symbol.artwork.as_ref().map(|art| art.asset_id.clone()),
                fit: symbol.artwork.as_ref().and_then(|art| art.fit),
            })
            .collect();
        ParSheetVisuals {
            theme_kit: self.manifest.theme_kit.clone(),
            logo_asset_id: self
                .manifest
                .logo
                .as_ref()
                .map(|logo| logo.asset_id.clone()),
            symbols,
            assets,
        }
    }
}

/// Deduplicated base64-encoded asset payload embedded in `ParSheetVisuals`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ParSheetAsset {
    pub mime_type: AssetMimeType,
    pub width: u16,
    pub height: u16,
    pub bytes: usize,
    pub data_base64: String,
}

impl ParSheetAsset {
    /// Returns a `data:` URI for `<img src="...">` embedding in PAR HTML.
    pub fn data_uri(&self) -> String {
        format!(
            "data:{};base64,{}",
            self.mime_type.as_str(),
            self.data_base64
        )
    }
}

/// Per-symbol visual presentation entry in `ParSheetVisuals`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ParSheetSymbolVisual {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fit: Option<SymbolArtworkFit>,
}

/// Deduplicated visual presentation section attached optionally to `ParSheet`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ParSheetVisuals {
    pub theme_kit: VisualThemeKit,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo_asset_id: Option<String>,
    pub symbols: Vec<ParSheetSymbolVisual>,
    pub assets: BTreeMap<String, ParSheetAsset>,
}

impl ParSheetVisuals {
    /// The presentation entry for `id`, if the kit names that symbol.
    pub fn symbol(&self, id: &str) -> Option<&ParSheetSymbolVisual> {
        self.symbols.iter().find(|symbol| symbol.id == id)
    }

    /// The logo's ID and payload, when the kit has one.
    pub fn logo(&self) -> Option<(&str, &ParSheetAsset)> {
        let id = self.logo_asset_id.as_deref()?;
        Some((id, self.assets.get(id)?))
    }

    /// How `symbol`'s artwork fits its cell, falling back to the theme default.
    pub fn fit(&self, symbol: &ParSheetSymbolVisual) -> SymbolArtworkFit {
        symbol.fit.unwrap_or(self.theme_kit.default_artwork_fit)
    }
}

/// Validates a strict lowercase 6-digit `#rrggbb` hex color string.
pub fn is_valid_hex_color(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 7
        && bytes[0] == b'#'
        && bytes[1..]
            .iter()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

/// Validates a symbol ID by the rule `emotiona-contract` applies to every mode's
/// symbols: 1 to 64 ASCII bytes, each a letter, digit, `_`, `.` or `-`, in any
/// position. Unlike archive record IDs, `A.B`, `_A` and `-A` are legal.
pub fn is_valid_symbol_id(value: &str) -> bool {
    (1..=MAX_SYMBOL_ID_BYTES).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-'))
}

/// Validates a 64-character lowercase hexadecimal SHA-256 asset identifier.
pub fn is_valid_asset_id(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn present<'de, T: Deserialize<'de>, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

fn is_disallowed_control(ch: char) -> bool {
    let code = ch as u32;
    code < 0x20 || (0x7F..=0x9F).contains(&code)
}
