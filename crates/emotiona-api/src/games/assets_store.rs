//! Content-addressed SQLite storage, quota enforcement, visibility checks,
//! reference extraction, copy propagation, and `VisualKitBundle` loading for
//! saved-game and template artwork assets.

use std::collections::{BTreeMap, BTreeSet};

use emotiona_export::visual_kit::{
    AssetMimeType, BadgeStyle, MAX_ACCOUNT_ASSET_BYTES, MAX_ACCOUNT_ASSETS, MAX_GAME_ASSET_BYTES,
    MAX_GAME_ASSETS, SymbolArtworkFit, SymbolFrameStyle, ThemePalette, ThemePresetId,
    VISUAL_KIT_MANIFEST_VERSION, ValidatedAsset, VisualKitBundle, VisualKitManifest,
    VisualKitSymbol, VisualThemeKit, is_valid_asset_id, is_valid_hex_color,
};
use rusqlite::{OptionalExtension as _, Transaction};
use serde::Deserialize;
use serde_json::Value;

use super::store::{Result as StoreResult, StoreError};
use crate::request::valid_game_id;

/// Aggregate count and byte usage for a game or account.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct AssetUsage {
    pub(crate) count: usize,
    pub(crate) bytes: usize,
}

/// Metadata row returned when listing a game's stored assets.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct StoredAssetMeta {
    pub(crate) asset_id: String,
    pub(crate) mime_type: String,
    pub(crate) width: u16,
    pub(crate) height: u16,
    pub(crate) bytes: usize,
    pub(crate) created_at: i64,
}

/// Raw stored asset payload returned for `GET /api/games/{gameId}/assets/{assetId}`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct StoredAssetBlob {
    pub(crate) mime_type: String,
    pub(crate) bytes: Vec<u8>,
}

/// Outcome of an idempotent content-addressed insert into `workspace_game_assets`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PutOutcome {
    Created,
    Existing,
}

/// Structured errors from `put_game_asset`.
#[derive(Debug)]
pub(crate) enum PutError {
    GameQuotaExceeded,
    AccountQuotaExceeded,
    Storage(rusqlite::Error),
}

impl From<rusqlite::Error> for PutError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Storage(error)
    }
}

/// Outcome of `delete_game_asset`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum DeleteOutcome {
    Deleted,
    NotFound,
    InUse,
}

fn non_neg_usize(value: i64) -> usize {
    usize::try_from(value.max(0)).unwrap_or(usize::MAX)
}

/// Count and total bytes currently stored for a single saved game.
pub(crate) fn game_asset_usage(
    tx: &Transaction<'_>,
    game_id: &str,
) -> rusqlite::Result<AssetUsage> {
    let (count, bytes): (i64, i64) = tx.query_row(
        "SELECT count(*), coalesce(sum(length(bytes)), 0)
         FROM workspace_game_assets
         WHERE game_id = ?1",
        [game_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    Ok(AssetUsage {
        count: non_neg_usize(count),
        bytes: non_neg_usize(bytes),
    })
}

/// Account-wide asset usage summing both owned saved games (`workspace_game_assets`)
/// and saved template snapshots (`workspace_template_assets`).
pub(crate) fn account_asset_usage(
    tx: &Transaction<'_>,
    account_id: i64,
) -> rusqlite::Result<AssetUsage> {
    let (game_count, game_bytes): (i64, i64) = tx.query_row(
        "SELECT count(*), coalesce(sum(length(a.bytes)), 0)
         FROM workspace_game_assets a
         JOIN workspace_games g ON g.id = a.game_id
         WHERE g.owner_id = ?1",
        [account_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let (tpl_count, tpl_bytes): (i64, i64) = tx.query_row(
        "SELECT count(*), coalesce(sum(length(bytes)), 0)
         FROM workspace_template_assets
         WHERE account_id = ?1",
        [account_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    Ok(AssetUsage {
        count: non_neg_usize(game_count).saturating_add(non_neg_usize(tpl_count)),
        bytes: non_neg_usize(game_bytes).saturating_add(non_neg_usize(tpl_bytes)),
    })
}

/// Safely extracts valid 64-hex SHA-256 asset IDs referenced by `symbols[*].artwork.assetId`
/// and `themeKit.logoAssetId` inside a Studio editor JSON document.
pub(crate) fn extract_editor_asset_ids(editor_json: &str) -> BTreeSet<String> {
    let mut ids = BTreeSet::new();
    let Ok(Value::Object(root)) = serde_json::from_str::<Value>(editor_json) else {
        return ids;
    };
    if let Some(symbols) = root.get("symbols").and_then(Value::as_array) {
        for symbol in symbols {
            if let Some(asset_id) = symbol
                .get("artwork")
                .and_then(Value::as_object)
                .and_then(|artwork| artwork.get("assetId"))
                .and_then(Value::as_str)
                && is_valid_asset_id(asset_id)
            {
                ids.insert(asset_id.to_owned());
            }
        }
    }
    if let Some(logo_id) = root
        .get("themeKit")
        .and_then(Value::as_object)
        .and_then(|theme_kit| theme_kit.get("logoAssetId"))
        .and_then(Value::as_str)
        && is_valid_asset_id(logo_id)
    {
        ids.insert(logo_id.to_owned());
    }
    ids
}

/// Unions all valid asset IDs referenced by `workspace_draft_editor` and every
/// `workspace_revision_editor` row for `game_id`.
pub(crate) fn game_referenced_asset_ids(
    tx: &Transaction<'_>,
    game_id: &str,
) -> rusqlite::Result<BTreeSet<String>> {
    let mut referenced = BTreeSet::new();
    if let Some(draft_source) = tx
        .query_row(
            "SELECT source FROM workspace_draft_editor WHERE game_id = ?1",
            [game_id],
            |row| row.get::<_, String>(0),
        )
        .optional()?
    {
        referenced.extend(extract_editor_asset_ids(&draft_source));
    }
    let mut stmt = tx.prepare("SELECT source FROM workspace_revision_editor WHERE game_id = ?1")?;
    let rows = stmt.query_map([game_id], |row| row.get::<_, String>(0))?;
    for row in rows {
        referenced.extend(extract_editor_asset_ids(&row?));
    }
    Ok(referenced)
}

/// Whether `member` owns `game_id`, including an archived game.
pub(crate) fn owns_game(
    tx: &Transaction<'_>,
    member: i64,
    game_id: &str,
) -> rusqlite::Result<bool> {
    tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM workspace_games WHERE id = ?1 AND owner_id = ?2)",
        (game_id, member),
        |row| row.get(0),
    )
}

/// Strict visibility check for reading `asset_id` from `game_id`:
/// - Allows the game owner (including archived games for inspection prior to restore).
/// - Allows a non-owner authenticated member ONLY when the game is active (`archived_at IS NULL`),
///   public (`visibility = 'public'`), AND `asset_id` is referenced by at least one actively shared
///   named revision's `workspace_revision_editor` (`workspace_revision_shares.audience_revision =
///   workspace_games.visibility_revision`).
pub(crate) fn can_read_game_assets(
    tx: &Transaction<'_>,
    member: i64,
    game_id: &str,
    asset_id: &str,
) -> rusqlite::Result<bool> {
    if !valid_game_id(game_id) || !is_valid_asset_id(asset_id) {
        return Ok(false);
    }
    let game: Option<(i64, String, i64, Option<i64>)> = tx
        .query_row(
            "SELECT owner_id, visibility, visibility_revision, archived_at
             FROM workspace_games
             WHERE id = ?1",
            [game_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()?;
    let Some((owner_id, visibility, visibility_revision, archived_at)) = game else {
        return Ok(false);
    };
    if owner_id == member {
        return Ok(true);
    }
    if archived_at.is_some() || visibility != "public" {
        return Ok(false);
    }
    let exists: bool = tx.query_row(
        "SELECT EXISTS (
             SELECT 1 FROM workspace_game_assets
             WHERE game_id = ?1 AND asset_id = ?2
         )",
        (game_id, asset_id),
        |row| row.get(0),
    )?;
    if !exists {
        return Ok(false);
    }
    let mut stmt = tx.prepare(
        "SELECT e.source
         FROM workspace_revision_shares s
         JOIN workspace_revision_editor e
           ON e.game_id = s.game_id AND e.revision_id = s.revision_id
         WHERE s.game_id = ?1 AND s.audience_revision = ?2 AND instr(e.source, ?3) > 0",
    )?;
    let rows = stmt.query_map((game_id, visibility_revision, asset_id), |row| {
        row.get::<_, String>(0)
    })?;
    for row in rows {
        if extract_editor_asset_ids(&row?).contains(asset_id) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Performs an idempotent content-addressed insert into `workspace_game_assets`,
/// enforcing per-game and per-account quotas only when storing a new asset.
pub(crate) fn put_game_asset(
    tx: &Transaction<'_>,
    owner_id: i64,
    game_id: &str,
    asset: &ValidatedAsset,
    now: i64,
) -> Result<PutOutcome, PutError> {
    let exists: bool = tx.query_row(
        "SELECT EXISTS (
             SELECT 1 FROM workspace_game_assets
             WHERE game_id = ?1 AND asset_id = ?2
         )",
        (game_id, &asset.asset_id),
        |row| row.get(0),
    )?;
    if exists {
        return Ok(PutOutcome::Existing);
    }

    let game_usage = game_asset_usage(tx, game_id)?;
    let next_game_count = game_usage.count.saturating_add(1);
    let next_game_bytes = game_usage.bytes.saturating_add(asset.bytes.len());
    if next_game_count > MAX_GAME_ASSETS || next_game_bytes > MAX_GAME_ASSET_BYTES {
        return Err(PutError::GameQuotaExceeded);
    }

    let account_usage = account_asset_usage(tx, owner_id)?;
    let next_account_count = account_usage.count.saturating_add(1);
    let next_account_bytes = account_usage.bytes.saturating_add(asset.bytes.len());
    if next_account_count > MAX_ACCOUNT_ASSETS || next_account_bytes > MAX_ACCOUNT_ASSET_BYTES {
        return Err(PutError::AccountQuotaExceeded);
    }

    tx.execute(
        "INSERT INTO workspace_game_assets
         (game_id, asset_id, mime_type, width, height, bytes, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        (
            game_id,
            &asset.asset_id,
            asset.mime_type.as_str(),
            i64::from(asset.width),
            i64::from(asset.height),
            asset.bytes.as_slice(),
            now,
        ),
    )?;
    Ok(PutOutcome::Created)
}

/// Lists all stored asset metadata rows for `game_id` in deterministic order.
pub(crate) fn list_game_assets(
    tx: &Transaction<'_>,
    game_id: &str,
) -> rusqlite::Result<Vec<StoredAssetMeta>> {
    let mut stmt = tx.prepare(
        "SELECT asset_id, mime_type, width, height, length(bytes), created_at
         FROM workspace_game_assets
         WHERE game_id = ?1
         ORDER BY created_at DESC, asset_id ASC",
    )?;
    let rows = stmt.query_map([game_id], |row| {
        Ok(StoredAssetMeta {
            asset_id: row.get(0)?,
            mime_type: row.get(1)?,
            width: u16::try_from(row.get::<_, i64>(2)?.clamp(1, i64::from(u16::MAX))).unwrap_or(1),
            height: u16::try_from(row.get::<_, i64>(3)?.clamp(1, i64::from(u16::MAX))).unwrap_or(1),
            bytes: non_neg_usize(row.get(4)?),
            created_at: row.get(5)?,
        })
    })?;
    rows.collect()
}

/// Loads raw validated bytes + MIME type for `(game_id, asset_id)`.
pub(crate) fn get_game_asset_blob(
    tx: &Transaction<'_>,
    game_id: &str,
    asset_id: &str,
) -> rusqlite::Result<Option<StoredAssetBlob>> {
    tx.query_row(
        "SELECT mime_type, bytes
         FROM workspace_game_assets
         WHERE game_id = ?1 AND asset_id = ?2",
        (game_id, asset_id),
        |row| {
            Ok(StoredAssetBlob {
                mime_type: row.get(0)?,
                bytes: row.get(1)?,
            })
        },
    )
    .optional()
}

/// Reference-safe deletion of a single asset row from `workspace_game_assets`.
pub(crate) fn delete_game_asset(
    tx: &Transaction<'_>,
    game_id: &str,
    asset_id: &str,
) -> rusqlite::Result<DeleteOutcome> {
    let exists: bool = tx.query_row(
        "SELECT EXISTS (
             SELECT 1 FROM workspace_game_assets
             WHERE game_id = ?1 AND asset_id = ?2
         )",
        (game_id, asset_id),
        |row| row.get(0),
    )?;
    if !exists {
        return Ok(DeleteOutcome::NotFound);
    }
    if game_referenced_asset_ids(tx, game_id)?.contains(asset_id) {
        return Ok(DeleteOutcome::InUse);
    }
    tx.execute(
        "DELETE FROM workspace_game_assets WHERE game_id = ?1 AND asset_id = ?2",
        (game_id, asset_id),
    )?;
    Ok(DeleteOutcome::Deleted)
}

fn check_copy_quotas(
    tx: &Transaction<'_>,
    dest_owner_id: i64,
    add_count: usize,
    add_bytes: usize,
) -> StoreResult<()> {
    if add_count == 0 {
        return Ok(());
    }
    if add_count > MAX_GAME_ASSETS || add_bytes > MAX_GAME_ASSET_BYTES {
        return Err(StoreError::Limit);
    }
    let account_usage = account_asset_usage(tx, dest_owner_id)?;
    if account_usage.count.saturating_add(add_count) > MAX_ACCOUNT_ASSETS
        || account_usage.bytes.saturating_add(add_bytes) > MAX_ACCOUNT_ASSET_BYTES
    {
        return Err(StoreError::Limit);
    }
    Ok(())
}

/// Atomically copies every asset row from `source_game_id` into `dest_game_id`
/// inside an existing transaction (used by `duplicate_game`).
pub(crate) fn copy_all_game_assets(
    tx: &Transaction<'_>,
    dest_owner_id: i64,
    source_game_id: &str,
    dest_game_id: &str,
    now: i64,
) -> StoreResult<()> {
    let source_usage = game_asset_usage(tx, source_game_id)?;
    if source_usage.count == 0 {
        return Ok(());
    }
    check_copy_quotas(tx, dest_owner_id, source_usage.count, source_usage.bytes)?;
    tx.execute(
        "INSERT INTO workspace_game_assets
         (game_id, asset_id, mime_type, width, height, bytes, created_at)
         SELECT ?2, asset_id, mime_type, width, height, bytes, ?3
         FROM workspace_game_assets
         WHERE game_id = ?1",
        (source_game_id, dest_game_id, now),
    )?;
    Ok(())
}

struct StoredAssetRow {
    asset_id: String,
    mime_type: String,
    width: i64,
    height: i64,
    bytes: Vec<u8>,
}

fn load_existing_referenced_assets(
    tx: &Transaction<'_>,
    source_game_id: &str,
    editor_json: &str,
) -> rusqlite::Result<Vec<StoredAssetRow>> {
    let ids = extract_editor_asset_ids(editor_json);
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut stmt = tx.prepare(
        "SELECT mime_type, width, height, bytes
         FROM workspace_game_assets
         WHERE game_id = ?1 AND asset_id = ?2",
    )?;
    let mut rows = Vec::with_capacity(ids.len());
    for asset_id in ids {
        if let Some((mime_type, width, height, bytes)) = stmt
            .query_row((source_game_id, &asset_id), |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })
            .optional()?
        {
            rows.push(StoredAssetRow {
                asset_id,
                mime_type,
                width,
                height,
                bytes,
            });
        }
    }
    Ok(rows)
}

/// Copies only existing assets referenced in `editor_json` from `source_game_id`
/// into `dest_game_id` inside the current transaction (used by `CopyRevision`).
/// Dangling references are gracefully omitted and unrelated private assets are never copied.
pub(crate) fn copy_referenced_game_assets(
    tx: &Transaction<'_>,
    dest_owner_id: i64,
    source_game_id: &str,
    dest_game_id: &str,
    editor_json: &str,
    now: i64,
) -> StoreResult<()> {
    let rows = load_existing_referenced_assets(tx, source_game_id, editor_json)?;
    if rows.is_empty() {
        return Ok(());
    }
    let add_bytes: usize = rows
        .iter()
        .fold(0usize, |acc, row| acc.saturating_add(row.bytes.len()));
    check_copy_quotas(tx, dest_owner_id, rows.len(), add_bytes)?;
    let mut insert = tx.prepare(
        "INSERT INTO workspace_game_assets
         (game_id, asset_id, mime_type, width, height, bytes, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?;
    for row in rows {
        insert.execute((
            dest_game_id,
            &row.asset_id,
            &row.mime_type,
            row.width,
            row.height,
            row.bytes.as_slice(),
            now,
        ))?;
    }
    Ok(())
}

/// Copies existing assets referenced in `editor_json` from `source_game_id` into
/// `workspace_template_assets` for `(account_id, template_id)` (used by
/// `SaveStudioTemplate` and `SaveStudioRevisionTemplate`).
pub(crate) fn copy_referenced_assets_to_template(
    tx: &Transaction<'_>,
    account_id: i64,
    source_game_id: &str,
    template_id: &str,
    editor_json: &str,
    now: i64,
) -> StoreResult<()> {
    let rows = load_existing_referenced_assets(tx, source_game_id, editor_json)?;
    if rows.is_empty() {
        return Ok(());
    }
    let add_bytes: usize = rows
        .iter()
        .fold(0usize, |acc, row| acc.saturating_add(row.bytes.len()));
    check_copy_quotas(tx, account_id, rows.len(), add_bytes)?;
    let mut insert = tx.prepare(
        "INSERT INTO workspace_template_assets
         (account_id, template_id, asset_id, mime_type, width, height, bytes, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
    )?;
    for row in rows {
        insert.execute((
            account_id,
            template_id,
            &row.asset_id,
            &row.mime_type,
            row.width,
            row.height,
            row.bytes.as_slice(),
            now,
        ))?;
    }
    Ok(())
}

/// Copies all template assets for `(account_id, template_id)` into `dest_game_id`
/// inside the current transaction (used by `ForkStudioTemplate`).
pub(crate) fn copy_template_assets_to_game(
    tx: &Transaction<'_>,
    account_id: i64,
    template_id: &str,
    dest_game_id: &str,
    now: i64,
) -> StoreResult<()> {
    let (count, bytes): (i64, i64) = tx.query_row(
        "SELECT count(*), coalesce(sum(length(bytes)), 0)
         FROM workspace_template_assets
         WHERE account_id = ?1 AND template_id = ?2",
        (account_id, template_id),
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let count = non_neg_usize(count);
    let bytes = non_neg_usize(bytes);
    if count == 0 {
        return Ok(());
    }
    check_copy_quotas(tx, account_id, count, bytes)?;
    tx.execute(
        "INSERT INTO workspace_game_assets
         (game_id, asset_id, mime_type, width, height, bytes, created_at)
         SELECT ?3, asset_id, mime_type, width, height, bytes, ?4
         FROM workspace_template_assets
         WHERE account_id = ?1 AND template_id = ?2",
        (account_id, template_id, dest_game_id, now),
    )?;
    Ok(())
}

/// Why a visual kit could not be assembled.
#[derive(Debug)]
pub(crate) enum VisualKitError {
    /// The authored presentation data is not a valid kit.
    Invalid(String),
    Storage(String),
}

impl From<rusqlite::Error> for VisualKitError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Storage(error.to_string())
    }
}

type KitResult<T> = std::result::Result<T, VisualKitError>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DraftThemeKitJson {
    preset_id: ThemePresetId,
    palette: ThemePalette,
    symbol_frame: SymbolFrameStyle,
    badge_style: BadgeStyle,
    default_artwork_fit: SymbolArtworkFit,
    #[serde(default)]
    logo_asset_id: Option<String>,
}

fn normalize_hex_color(raw: &str) -> Option<String> {
    let lower = raw.to_ascii_lowercase();
    is_valid_hex_color(&lower).then_some(lower)
}

fn parse_draft_theme_kit(
    root: &serde_json::Map<String, Value>,
) -> KitResult<(VisualThemeKit, Option<String>)> {
    let Some(raw_kit) = root.get("themeKit") else {
        return Ok((VisualThemeKit::default(), None));
    };
    if raw_kit.is_null() {
        return Ok((VisualThemeKit::default(), None));
    }
    let parsed: DraftThemeKitJson = serde_json::from_value(raw_kit.clone())
        .map_err(|error| VisualKitError::Invalid(format!("invalid themeKit: {error}")))?;
    let palette = ThemePalette {
        cabinet_bg: parsed.palette.cabinet_bg.to_ascii_lowercase(),
        cabinet_border: parsed.palette.cabinet_border.to_ascii_lowercase(),
        reel_bg: parsed.palette.reel_bg.to_ascii_lowercase(),
        cell_bg: parsed.palette.cell_bg.to_ascii_lowercase(),
        cell_border: parsed.palette.cell_border.to_ascii_lowercase(),
        accent_color: parsed.palette.accent_color.to_ascii_lowercase(),
        win_glow_color: parsed.palette.win_glow_color.to_ascii_lowercase(),
        feature_accent_color: parsed.palette.feature_accent_color.to_ascii_lowercase(),
    };
    let theme_kit = VisualThemeKit {
        preset_id: parsed.preset_id,
        palette,
        symbol_frame: parsed.symbol_frame,
        badge_style: parsed.badge_style,
        default_artwork_fit: parsed.default_artwork_fit,
    };
    theme_kit
        .validate()
        .map_err(|error| VisualKitError::Invalid(format!("invalid themeKit: {error}")))?;
    let logo_asset_id = parsed
        .logo_asset_id
        .filter(|asset_id| is_valid_asset_id(asset_id));
    Ok((theme_kit, logo_asset_id))
}

fn load_validated_asset(
    tx: &Transaction<'_>,
    game_id: &str,
    asset_id: &str,
) -> KitResult<Option<ValidatedAsset>> {
    let row: Option<(String, i64, i64, Vec<u8>)> = tx
        .query_row(
            "SELECT mime_type, width, height, bytes
             FROM workspace_game_assets
             WHERE game_id = ?1 AND asset_id = ?2",
            (game_id, asset_id),
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()?;
    let Some((mime_str, width, height, bytes)) = row else {
        return Ok(None);
    };
    let corrupt = || VisualKitError::Storage(format!("asset {asset_id} has invalid metadata"));
    let mime_type = AssetMimeType::parse(&mime_str).map_err(|_| corrupt())?;
    let width = u16::try_from(width).map_err(|_| corrupt())?;
    let height = u16::try_from(height).map_err(|_| corrupt())?;
    Ok(Some(ValidatedAsset {
        asset_id: asset_id.to_owned(),
        mime_type,
        width,
        height,
        bytes,
    }))
}

/// Loads a `VisualKitBundle` for `game_id` (reading `workspace_revision_editor` when
/// `revision_id` is `Some`, otherwise `workspace_draft_editor`), filtering symbols
/// strictly to `allowed_symbol_ids` and gracefully omitting any dangling asset refs.
///
/// Returns `Ok(None)` when no editor record exists for the requested game/revision.
pub(crate) fn load_visual_kit_for_game(
    tx: &Transaction<'_>,
    game_id: &str,
    revision_id: Option<&str>,
    allowed_symbol_ids: &BTreeSet<String>,
) -> KitResult<Option<VisualKitBundle>> {
    let editor_json: Option<String> = match revision_id {
        Some(revision_id) => tx
            .query_row(
                "SELECT source FROM workspace_revision_editor WHERE game_id = ?1 AND revision_id = ?2",
                (game_id, revision_id),
                |row| row.get(0),
            )
            .optional()?,
        None => tx
            .query_row(
                "SELECT source FROM workspace_draft_editor WHERE game_id = ?1",
                [game_id],
                |row| row.get(0),
            )
            .optional()?,
    };
    let Some(editor_json) = editor_json else {
        return Ok(None);
    };
    let root = match serde_json::from_str::<Value>(&editor_json) {
        Ok(Value::Object(map)) => map,
        Ok(_) => {
            return Err(VisualKitError::Invalid(
                "saved editor JSON must be an object".to_owned(),
            ));
        }
        Err(error) => {
            return Err(VisualKitError::Invalid(format!(
                "invalid saved editor JSON: {error}"
            )));
        }
    };
    build_visual_kit(&root, allowed_symbol_ids, |asset_id| {
        load_validated_asset(tx, game_id, asset_id)
    })
    .map(Some)
}

/// Builds a kit from unsaved editor metadata. Asset bytes come only from
/// `workspace_game_assets` of a `game_id` whose asset `member` may read. Every other
/// reference, including all of them without a `game_id`, is omitted.
pub(crate) fn build_draft_visual_kit(
    tx: &Transaction<'_>,
    member: i64,
    game_id: Option<&str>,
    draft: &serde_json::Map<String, Value>,
    allowed_symbol_ids: &BTreeSet<String>,
) -> KitResult<VisualKitBundle> {
    build_visual_kit(draft, allowed_symbol_ids, |asset_id| match game_id {
        Some(game_id) if can_read_game_assets(tx, member, game_id, asset_id)? => {
            load_validated_asset(tx, game_id, asset_id)
        }
        _ => Ok(None),
    })
}

/// Builds a kit from an editor JSON object, keeping only `allowed_symbol_ids` and
/// omitting references that `load` cannot resolve.
fn build_visual_kit(
    root: &serde_json::Map<String, Value>,
    allowed_symbol_ids: &BTreeSet<String>,
    mut load: impl FnMut(&str) -> KitResult<Option<ValidatedAsset>>,
) -> KitResult<VisualKitBundle> {
    let (theme_kit, logo_asset_id) = parse_draft_theme_kit(root)?;
    let mut assets: BTreeMap<String, ValidatedAsset> = BTreeMap::new();
    let mut symbols_by_id: BTreeMap<String, VisualKitSymbol> = BTreeMap::new();

    if let Some(raw_symbols) = root.get("symbols").and_then(Value::as_array) {
        for raw_symbol in raw_symbols {
            let Some(obj) = raw_symbol.as_object() else {
                continue;
            };
            let Some(id) = obj.get("id").and_then(Value::as_str) else {
                continue;
            };
            if !allowed_symbol_ids.contains(id) || symbols_by_id.contains_key(id) {
                continue;
            }
            let name = obj
                .get("name")
                .and_then(Value::as_str)
                .filter(|value| !value.trim().is_empty())
                .unwrap_or(id)
                .to_owned();
            let color = obj
                .get("color")
                .and_then(Value::as_str)
                .and_then(normalize_hex_color);
            let icon = obj
                .get("icon")
                .and_then(Value::as_str)
                .filter(|value| !value.trim().is_empty())
                .map(str::to_owned);
            let artwork = if let Some(art_obj) = obj.get("artwork").and_then(Value::as_object)
                && let Some(asset_id) = art_obj.get("assetId").and_then(Value::as_str)
                && is_valid_asset_id(asset_id)
            {
                let fit = match art_obj.get("fit").and_then(Value::as_str) {
                    Some("contain") => Some(SymbolArtworkFit::Contain),
                    Some("cover") => Some(SymbolArtworkFit::Cover),
                    _ => None,
                };
                if let Some(existing) = assets.get(asset_id) {
                    Some(existing.to_asset_ref(fit))
                } else if let Some(loaded) = load(asset_id)? {
                    let asset_ref = loaded.to_asset_ref(fit);
                    assets.insert(loaded.asset_id.clone(), loaded);
                    Some(asset_ref)
                } else {
                    None
                }
            } else {
                None
            };

            symbols_by_id.insert(
                id.to_owned(),
                VisualKitSymbol {
                    id: id.to_owned(),
                    name,
                    color,
                    icon,
                    artwork,
                },
            );
        }
    }

    let logo = if let Some(asset_id) = logo_asset_id {
        if let Some(existing) = assets.get(&asset_id) {
            Some(existing.to_asset_ref(None))
        } else if let Some(loaded) = load(&asset_id)? {
            let asset_ref = loaded.to_asset_ref(None);
            assets.insert(loaded.asset_id.clone(), loaded);
            Some(asset_ref)
        } else {
            None
        }
    } else {
        None
    };

    let manifest = VisualKitManifest {
        version: VISUAL_KIT_MANIFEST_VERSION,
        theme_kit,
        symbols: symbols_by_id.into_values().collect(),
        logo,
    };
    VisualKitBundle::new(manifest, assets)
        .map_err(|error| VisualKitError::Invalid(error.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use emotiona_export::visual_kit::validate_asset;
    use rusqlite::{Connection, TransactionBehavior};

    fn test_db() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE accounts (id INTEGER PRIMARY KEY);
             INSERT INTO accounts VALUES (1), (2);",
        )
        .unwrap();
        crate::games::schema::migrate(&mut db).unwrap();
        db.execute_batch(
            "INSERT INTO workspace_games (id, owner_id, title, visibility, created_at, saved_at)
             VALUES ('00000000-0000-4000-8000-000000000001', 1, 'Game 1', 'private', 1, 1);
             INSERT INTO workspace_versioned_drafts (game_id, version, definition)
             VALUES ('00000000-0000-4000-8000-000000000001', 1, '{}');",
        )
        .unwrap();
        db
    }

    fn valid_svg() -> ValidatedAsset {
        validate_asset(
            AssetMimeType::Svg,
            br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="24" fill="#68e5ca"/></svg>"##,
        )
        .unwrap()
    }

    #[test]
    fn extract_editor_asset_ids_collects_symbols_and_logo_and_ignores_invalid() {
        let valid_a = "a".repeat(64);
        let valid_b = "b".repeat(64);
        let editor = serde_json::json!({
            "symbols": [
                { "id": "A", "artwork": { "assetId": valid_a, "fit": "cover" } },
                { "id": "B", "artwork": { "assetId": "not-a-sha256" } },
                { "id": "C" }
            ],
            "themeKit": {
                "logoAssetId": valid_b
            }
        })
        .to_string();

        let ids = extract_editor_asset_ids(&editor);
        assert_eq!(ids, BTreeSet::from([valid_a, valid_b]));
        assert!(extract_editor_asset_ids("not json").is_empty());
    }

    #[test]
    fn load_visual_kit_for_game_filters_symbols_and_omits_dangling_refs() {
        let mut db = test_db();
        let game_id = "00000000-0000-4000-8000-000000000001";
        let svg = valid_svg();
        let missing_id = "f".repeat(64);
        let editor = serde_json::json!({
            "themeKit": {
                "presetId": "obsidian-gold",
                "palette": {
                    "cabinetBg": "#14110e",
                    "cabinetBorder": "#4a3b22",
                    "reelBg": "#0c0a08",
                    "cellBg": "#1c1711",
                    "cellBorder": "#3d301c",
                    "accentColor": "#e8b954",
                    "winGlowColor": "#ffd97d",
                    "featureAccentColor": "#d98a4e"
                },
                "symbolFrame": "rounded",
                "badgeStyle": "solid",
                "defaultArtworkFit": "contain",
                "logoAssetId": missing_id
            },
            "symbols": [
                {
                    "id": "ZEBRA",
                    "name": "Zebra",
                    "color": "#AABBCC",
                    "icon": "Z",
                    "artwork": { "assetId": svg.asset_id, "fit": "cover" }
                },
                {
                    "id": "ALPHA",
                    "name": "Alpha",
                    "color": "#112233",
                    "artwork": { "assetId": missing_id, "fit": "contain" }
                },
                {
                    "id": "DROPPED",
                    "name": "Dropped",
                    "artwork": { "assetId": svg.asset_id }
                }
            ]
        })
        .to_string();

        let tx = Transaction::new(&mut db, TransactionBehavior::Immediate).unwrap();
        put_game_asset(&tx, 1, game_id, &svg, 100).unwrap();
        tx.execute(
            "INSERT INTO workspace_draft_editor (game_id, source) VALUES (?1, ?2)",
            (game_id, &editor),
        )
        .unwrap();

        let allowed = BTreeSet::from(["ALPHA".to_owned(), "ZEBRA".to_owned()]);
        let bundle = load_visual_kit_for_game(&tx, game_id, None, &allowed)
            .unwrap()
            .expect("bundle");

        assert_eq!(
            bundle.manifest.theme_kit.preset_id,
            ThemePresetId::ObsidianGold
        );
        assert!(bundle.manifest.logo.is_none(), "dangling logo omitted");
        assert_eq!(bundle.manifest.symbols.len(), 2);
        assert_eq!(bundle.manifest.symbols[0].id, "ALPHA");
        assert!(
            bundle.manifest.symbols[0].artwork.is_none(),
            "dangling symbol artwork omitted"
        );
        assert_eq!(bundle.manifest.symbols[1].id, "ZEBRA");
        assert_eq!(bundle.manifest.symbols[1].color.as_deref(), Some("#aabbcc"));
        assert_eq!(
            bundle.manifest.symbols[1]
                .artwork
                .as_ref()
                .map(|art| (art.asset_id.as_str(), art.fit)),
            Some((svg.asset_id.as_str(), Some(SymbolArtworkFit::Cover)))
        );
        assert_eq!(bundle.assets.len(), 1);
        assert!(bundle.assets.contains_key(&svg.asset_id));

        // Non-existent revision returns None cleanly.
        assert!(
            load_visual_kit_for_game(&tx, game_id, Some("missing-rev"), &allowed)
                .unwrap()
                .is_none()
        );
    }
}
