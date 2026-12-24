pub(super) mod read;
mod revisions;
mod runs;
mod studio_summary;
pub(super) use revisions::execute as execute_revision;
pub(super) use revisions::library;
mod snapshots;
mod verified;

use super::protocol::{
    Audience, INITIAL_MODEL, MAX_DRAFTS, MAX_GAMES, Operation, Prepared, View, Visibility,
    default_duplicate_title, new_context,
};
use crate::{
    Auth,
    auth::CurrentAccount,
    jobs::{LinkResult, link_run},
};
use read::{Game, GameList, GameView, RecentGames};
use runs::RunPage;
use rusqlite::{OptionalExtension as _, Transaction, TransactionBehavior};
use serde::Serialize;
use serde_json::value::RawValue;
pub(super) use verified::execute_work;

/// Returns the saved-game title when `game_id` is accessible to `member` under
/// [`read::accessible_game`]'s visibility rules, or `Ok(None)` when missing or
/// not visible to `member`.
pub(crate) fn accessible_game_title(
    tx: &Transaction<'_>,
    member: i64,
    game_id: &str,
) -> std::result::Result<Option<String>, String> {
    match read::accessible_game(tx, member, game_id) {
        Ok(game) => Ok(Some(game.title)),
        Err(StoreError::Missing) => Ok(None),
        Err(StoreError::Storage(error)) => Err(error),
        Err(_) => Ok(None),
    }
}

pub(super) type Result<T> = std::result::Result<T, StoreError>;

#[derive(Debug)]
pub(super) enum StoreError {
    EditorUnavailable,
    Unauthenticated,
    Context,
    Missing,
    Revision,
    Audience(Audience),
    OperationReused,
    Archived,
    Limit,
    Invalid,
    RunUnavailable,
    InvalidDefinition,
    Storage(String),
}

impl From<rusqlite::Error> for StoreError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Storage(error.to_string())
    }
}

#[derive(Serialize)]
#[serde(untagged)]
pub(super) enum Output {
    Saved(Receipt),
    Raw(StoredJson),
    Detail(GameView),
    List(GameList),
    StudioSummaries(studio_summary::Batch),
    Recent(RecentGames),
    Runs(RunPage),
    Position(Position),
}

/// Encoded and bounded before storage. Decode only when serializing a response
/// after the transaction and connection lock have been released.
pub(super) struct StoredJson(pub(super) String);

impl Serialize for StoredJson {
    fn serialize<S: serde::Serializer>(
        &self,
        serializer: S,
    ) -> std::result::Result<S::Ok, S::Error> {
        let raw: &RawValue = serde_json::from_str(&self.0).map_err(serde::ser::Error::custom)?;
        raw.serialize(serializer)
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Receipt {
    game_id: String,
    content_revision: i64,
    visibility_revision: i64,
    visibility: Visibility,
}

impl Receipt {
    fn new(game: &Game) -> Self {
        Self {
            game_id: game.id.clone(),
            content_revision: game.content_revision,
            visibility_revision: game.audience.visibility_revision,
            visibility: game.audience.visibility,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LifecycleReceipt {
    game_id: String,
    title: String,
    visibility: Visibility,
    visibility_revision: i64,
    content_revision: i64,
    saved_at: i64,
    archived_at: Option<i64>,
}

impl LifecycleReceipt {
    fn from_game(game: &Game) -> Self {
        Self {
            game_id: game.id.clone(),
            title: game.title.clone(),
            visibility: game.audience.visibility,
            visibility_revision: game.audience.visibility_revision,
            content_revision: game.content_revision,
            saved_at: game.saved_at,
            archived_at: game.archived_at,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DuplicateReceipt {
    game_id: String,
    title: String,
    visibility: Visibility,
    visibility_revision: i64,
    content_revision: i64,
    saved_at: i64,
    archived_at: Option<i64>,
    has_studio_draft: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeleteReceipt {
    game_id: String,
    deleted: bool,
    reclaimed_jobs: u64,
    deferred_jobs: u64,
    reclaimed_exports: u64,
    deferred_exports: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LinkReceipt<'a> {
    game_id: &'a str,
    runs: Vec<LinkedRun<'a>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LinkedRun<'a> {
    run_id: &'a str,
    result: LinkResult,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Position {
    selected_run_id: Option<String>,
}

pub(super) fn account_context(auth: &Auth, account: &CurrentAccount) -> Result<String> {
    let issued = new_context()?;
    authorized(auth, account, None, true, |tx, _| {
        tx.execute(
            "INSERT INTO workspace_contexts (account_id, context) VALUES (?1, ?2)
             ON CONFLICT (account_id) DO NOTHING",
            (account.account_id, issued),
        )?;
        Ok(tx.query_row(
            "SELECT context FROM workspace_contexts WHERE account_id = ?1",
            [account.account_id],
            |row| row.get(0),
        )?)
    })
}

fn authorized<T>(
    auth: &Auth,
    account: &CurrentAccount,
    context: Option<&str>,
    write: bool,
    operation: impl FnOnce(&Transaction<'_>, i64) -> Result<T>,
) -> Result<T> {
    let mut db = auth.db();
    let behavior = if write {
        TransactionBehavior::Immediate
    } else {
        TransactionBehavior::Deferred
    };
    let tx = Transaction::new(&mut db, behavior)?;
    let now = auth.now_secs();
    if !account.is_active(&tx, now)? {
        return Err(StoreError::Unauthenticated);
    }
    if let Some(context) = context {
        let allowed: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM workspace_contexts WHERE account_id = ?1 AND context = ?2)",
            (account.account_id, context),
            |row| row.get(0),
        )?;
        if !allowed {
            return Err(StoreError::Context);
        }
    }
    let result = operation(&tx, now)?;
    tx.commit()?;
    Ok(result)
}

pub(super) fn execute(
    auth: &Auth,
    account: &CurrentAccount,
    context: &str,
    input: Prepared,
) -> Result<Output> {
    let member = account.account_id;
    let write = matches!(
        input,
        Prepared::Write { .. }
            | Prepared::Lifecycle { .. }
            | Prepared::Other(Operation::Open { .. } | Operation::Position { .. })
    );
    authorized(auth, account, Some(context), write, |tx, now| match input {
        Prepared::Write {
            operation,
            digest,
            draft,
            new_id,
        } => {
            let operation_id = operation.write_id().ok_or(StoreError::Invalid)?;
            let receipt = with_receipt(tx, member, operation_id, &digest, || {
                write_game(
                    tx,
                    member,
                    now,
                    &operation,
                    draft.as_deref(),
                    new_id.as_deref(),
                )
            })?;
            Ok(Output::Saved(receipt))
        }
        Prepared::Lifecycle {
            operation,
            digest,
            new_id,
        } => {
            let operation_id = operation.write_id().ok_or(StoreError::Invalid)?;
            let is_delete = matches!(operation, Operation::DeleteGame { .. });
            let receipt =
                with_lifecycle_receipt(tx, member, now, operation_id, &digest, is_delete, || {
                    execute_lifecycle(tx, member, now, &operation, new_id.as_deref())
                })?;
            Ok(Output::Raw(receipt))
        }
        Prepared::Other(operation) => read_game(tx, member, now, operation),
    })
}

fn with_receipt(
    tx: &Transaction<'_>,
    member: i64,
    operation_id: &str,
    digest: &[u8; 32],
    modify: impl FnOnce() -> Result<Receipt>,
) -> Result<Receipt> {
    if let Some(previous) = previous_receipt(tx, member, operation_id, digest)? {
        return Ok(previous);
    }
    let receipt = modify()?;
    tx.execute(
        "INSERT INTO workspace_operations
         (account_id, operation_id, digest, game_id, content_revision, visibility_revision, visibility)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        (
            member, operation_id, digest.as_slice(), &receipt.game_id, receipt.content_revision,
            receipt.visibility_revision, receipt.visibility.as_str(),
        ),
    )?;
    Ok(receipt)
}

fn previous_receipt(
    tx: &Transaction<'_>,
    member: i64,
    operation_id: &str,
    digest: &[u8; 32],
) -> Result<Option<Receipt>> {
    let previous = tx
        .query_row(
            "SELECT digest, game_id, content_revision, visibility_revision, visibility
         FROM workspace_operations WHERE account_id = ?1 AND operation_id = ?2",
            (member, operation_id),
            |row| {
                Ok((
                    row.get::<_, Vec<u8>>(0)?,
                    Receipt {
                        game_id: row.get(1)?,
                        content_revision: row.get(2)?,
                        visibility_revision: row.get(3)?,
                        visibility: read::visibility(row, 4)?,
                    },
                ))
            },
        )
        .optional()?;
    if let Some((previous_digest, receipt)) = previous {
        if previous_digest != digest.as_slice() {
            return Err(StoreError::OperationReused);
        }
        read::owned_game(tx, member, &receipt.game_id)?;
        return Ok(Some(receipt));
    }
    let reused_lifecycle: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM workspace_lifecycle_operations WHERE account_id = ?1 AND operation_id = ?2)",
        (member, operation_id),
        |row| row.get(0),
    )?;
    if reused_lifecycle {
        return Err(StoreError::OperationReused);
    }
    Ok(None)
}

fn with_lifecycle_receipt(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    operation_id: &str,
    digest: &[u8; 32],
    is_delete: bool,
    modify: impl FnOnce() -> Result<(String, String)>,
) -> Result<StoredJson> {
    let previous: Option<(Vec<u8>, String, String)> = tx
        .query_row(
            "SELECT digest, game_id, receipt FROM workspace_lifecycle_operations
             WHERE account_id = ?1 AND operation_id = ?2",
            (member, operation_id),
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    if let Some((previous_digest, game_id, receipt)) = previous {
        if previous_digest != digest.as_slice() {
            return Err(StoreError::OperationReused);
        }
        if !is_delete {
            read::owned_game(tx, member, &game_id)?;
        }
        return Ok(StoredJson(receipt));
    }
    let reused_write: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM workspace_operations WHERE account_id = ?1 AND operation_id = ?2)",
        (member, operation_id),
        |row| row.get(0),
    )?;
    if reused_write {
        return Err(StoreError::OperationReused);
    }
    let (game_id, receipt) = modify()?;
    tx.execute(
        "INSERT INTO workspace_lifecycle_operations
         (account_id, operation_id, digest, game_id, receipt, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        (
            member,
            operation_id,
            digest.as_slice(),
            &game_id,
            &receipt,
            now,
        ),
    )?;
    tx.execute(
        "DELETE FROM workspace_lifecycle_operations
         WHERE account_id = ?1 AND operation_id IN (
             SELECT operation_id FROM workspace_lifecycle_operations
             WHERE account_id = ?1
             ORDER BY created_at DESC, operation_id DESC
             LIMIT -1 OFFSET 256
         )",
        [member],
    )?;
    Ok(StoredJson(receipt))
}

fn encode_receipt(game_id: String, receipt: &impl Serialize) -> Result<(String, String)> {
    let encoded =
        serde_json::to_string(receipt).map_err(|error| StoreError::Storage(error.to_string()))?;
    Ok((game_id, encoded))
}

fn execute_lifecycle(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    operation: &Operation,
    new_id: Option<&str>,
) -> Result<(String, String)> {
    match operation {
        Operation::RenameGame { game_id, title, .. } => {
            rename_game(tx, member, now, game_id, title)
        }
        Operation::SetArchived {
            game_id, archived, ..
        } => set_archived(tx, member, now, game_id, *archived),
        Operation::DuplicateGame {
            game_id,
            title,
            visibility,
            ..
        } => {
            let new_id = new_id.ok_or(StoreError::Invalid)?;
            duplicate_game(
                tx,
                member,
                now,
                game_id,
                new_id,
                title.as_deref(),
                visibility.unwrap_or(Visibility::Private),
            )
        }
        Operation::DeleteGame { game_id, .. } => delete_game(tx, member, now, game_id),
        Operation::LinkRuns {
            game_id, run_ids, ..
        } => link_runs(tx, member, now, game_id, run_ids),
        _ => Err(StoreError::Invalid),
    }
}

fn rename_game(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    game_id: &str,
    title: &str,
) -> Result<(String, String)> {
    let mut game = read::owned_game(tx, member, game_id)?;
    game.require_active()?;
    tx.execute(
        "UPDATE workspace_games SET title = ?2, saved_at = ?3 WHERE id = ?1",
        (game_id, title, now),
    )?;
    game.title = title.to_owned();
    game.saved_at = now;
    let receipt = LifecycleReceipt::from_game(&game);
    encode_receipt(game.id, &receipt)
}

fn set_archived(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    game_id: &str,
    archived: bool,
) -> Result<(String, String)> {
    let mut game = read::owned_game(tx, member, game_id)?;
    if archived {
        if game.archived_at.is_none() {
            if game.audience.visibility == Visibility::Public {
                game.audience.visibility_revision = tx.query_row(
                    "UPDATE workspace_games
                     SET archived_at = ?2, visibility = 'private',
                         visibility_revision = visibility_revision + 1
                     WHERE id = ?1
                     RETURNING visibility_revision",
                    (game_id, now),
                    |row| row.get(0),
                )?;
                game.audience.visibility = Visibility::Private;
            } else {
                tx.execute(
                    "UPDATE workspace_games SET archived_at = ?2 WHERE id = ?1",
                    (game_id, now),
                )?;
            }
            game.archived_at = Some(now);
        }
        tx.execute(
            "DELETE FROM workspace_recent WHERE game_id = ?1 AND member_id <> ?2",
            (game_id, member),
        )?;
    } else if game.archived_at.is_some() {
        tx.execute(
            "UPDATE workspace_games SET archived_at = NULL, saved_at = ?2 WHERE id = ?1",
            (game_id, now),
        )?;
        game.archived_at = None;
        game.saved_at = now;
    }
    let receipt = LifecycleReceipt::from_game(&game);
    encode_receipt(game.id, &receipt)
}

fn duplicate_game(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    source_id: &str,
    new_id: &str,
    title: Option<&str>,
    visibility: Visibility,
) -> Result<(String, String)> {
    let source = read::owned_game(tx, member, source_id)?;
    let new_title = match title {
        Some(title) => title.to_owned(),
        None => default_duplicate_title(&source.title),
    };
    create(tx, member, new_id, &new_title, visibility, now)?;

    let studio_draft: Option<(String, Option<String>)> = tx
        .query_row(
            "SELECT definition, dependencies FROM workspace_versioned_drafts WHERE game_id = ?1",
            [source_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let has_studio_draft = if let Some((definition, dependencies)) = studio_draft {
        tx.execute(
            "INSERT INTO workspace_versioned_drafts (game_id, version, definition, dependencies)
             VALUES (?1, 1, ?2, ?3)",
            (new_id, definition, dependencies),
        )?;
        tx.execute(
            "INSERT INTO workspace_draft_editor (game_id, source)
             SELECT ?2, source FROM workspace_draft_editor WHERE game_id = ?1",
            (source_id, new_id),
        )?;
        let origin = serde_json::json!({
            "kind": "duplicate",
            "gameId": source_id,
            "title": source.title,
        });
        tx.execute(
            "INSERT INTO workspace_studio_origins (game_id, origin) VALUES (?1, ?2)",
            (new_id, origin.to_string()),
        )?;
        true
    } else {
        false
    };

    let source_model: String = tx.query_row(
        "SELECT active_model FROM workspace_working WHERE game_id = ?1",
        [source_id],
        |row| row.get(0),
    )?;
    let updated_working = if source_model != INITIAL_MODEL {
        tx.execute(
            "UPDATE workspace_working SET active_model = ?2, view = 'targets', selected_run_id = NULL
             WHERE game_id = ?1",
            (new_id, &source_model),
        )?;
        true
    } else {
        false
    };
    let copied_drafts = tx.execute(
        "INSERT INTO workspace_drafts (game_id, model, draft)
         SELECT ?2, model, draft FROM workspace_drafts WHERE game_id = ?1",
        (source_id, new_id),
    )?;
    super::assets_store::copy_all_game_assets(tx, member, source_id, new_id, now)?;

    let mut new_game = read::owned_game(tx, member, new_id)?;
    if updated_working || copied_drafts > 0 {
        update_content(tx, &mut new_game, now, false)?;
        snapshots::initial_copy_revision(tx, &new_game.id)?;
    }

    let receipt = DuplicateReceipt {
        game_id: new_game.id.clone(),
        title: new_title,
        visibility: new_game.audience.visibility,
        visibility_revision: new_game.audience.visibility_revision,
        content_revision: new_game.content_revision,
        saved_at: now,
        archived_at: None,
        has_studio_draft,
    };
    encode_receipt(new_game.id, &receipt)
}

fn delete_game(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    game_id: &str,
) -> Result<(String, String)> {
    read::owned_game(tx, member, game_id)?;

    // Break non-cascading cross-table and self-referential foreign keys first.
    tx.execute(
        "UPDATE workspace_working SET view = 'targets', selected_run_id = NULL WHERE game_id = ?1",
        [game_id],
    )?;
    tx.execute(
        "UPDATE workspace_recent SET selected_run_id = NULL WHERE game_id = ?1",
        [game_id],
    )?;
    tx.execute(
        "UPDATE workspace_runs SET source_id = NULL WHERE game_id = ?1",
        [game_id],
    )?;
    tx.execute(
        "UPDATE workspace_named_revisions SET parent_id = NULL WHERE game_id = ?1",
        [game_id],
    )?;

    // Delete child tables in dependency order before deleting workspace_games.
    for statement in [
        "DELETE FROM workspace_revision_share_owners WHERE game_id = ?1",
        "DELETE FROM workspace_revision_shares WHERE game_id = ?1",
        "DELETE FROM workspace_revision_editor WHERE game_id = ?1",
        "DELETE FROM workspace_named_revisions WHERE game_id = ?1",
        "DELETE FROM workspace_revision_definitions WHERE game_id = ?1",
        "DELETE FROM workspace_revision_math WHERE game_id = ?1",
        "DELETE FROM workspace_revision_operations WHERE game_id = ?1",
        "DELETE FROM workspace_draft_editor WHERE game_id = ?1",
        "DELETE FROM workspace_game_assets WHERE game_id = ?1",
        "DELETE FROM workspace_studio_origins WHERE game_id = ?1",
        "DELETE FROM workspace_versioned_drafts WHERE game_id = ?1",
        "DELETE FROM workspace_drafts WHERE game_id = ?1",
        "DELETE FROM workspace_working WHERE game_id = ?1",
        "DELETE FROM workspace_recent WHERE game_id = ?1",
        "DELETE FROM workspace_runs WHERE game_id = ?1",
        "DELETE FROM workspace_operations WHERE game_id = ?1",
        "DELETE FROM workspace_working_history WHERE game_id = ?1",
        "DELETE FROM workspace_draft_history WHERE game_id = ?1",
        "DELETE FROM workspace_run_history WHERE game_id = ?1",
        "DELETE FROM workspace_history_revisions WHERE game_id = ?1",
        "DELETE FROM workspace_history_floor WHERE game_id = ?1",
        "DELETE FROM workspace_games WHERE id = ?1",
    ] {
        tx.execute(statement, [game_id])?;
    }

    let reclaimed = crate::jobs::retention::reclaim_for_game(tx, member, game_id, now)?;
    let receipt = DeleteReceipt {
        game_id: game_id.to_owned(),
        deleted: true,
        reclaimed_jobs: reclaimed.reclaimed_jobs,
        deferred_jobs: reclaimed.deferred_jobs,
        reclaimed_exports: reclaimed.reclaimed_exports,
        deferred_exports: reclaimed.deferred_exports,
    };
    encode_receipt(game_id.to_owned(), &receipt)
}

/// Links runs made before the game's first save. This is the only way an existing
/// run gains a game.
fn link_runs(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    game_id: &str,
    run_ids: &[String],
) -> Result<(String, String)> {
    read::owned_game(tx, member, game_id)?.require_active()?;
    let runs = run_ids
        .iter()
        .map(|run_id| {
            Ok(LinkedRun {
                run_id,
                result: link_run(tx, member, game_id, run_id, now)?,
            })
        })
        .collect::<Result<_>>()?;
    encode_receipt(game_id.to_owned(), &LinkReceipt { game_id, runs })
}

fn write_game(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    operation: &Operation,
    draft: Option<&str>,
    new_id: Option<&str>,
) -> Result<Receipt> {
    let game = match operation {
        Operation::Create {
            title, visibility, ..
        } => {
            let id = new_id.ok_or(StoreError::Invalid)?;
            create(tx, member, id, title, *visibility, now)?;
            read::owned_game(tx, member, id)?
        }
        Operation::SaveDraft {
            game_id,
            expected_content_revision,
            model,
            ..
        } => {
            let mut game = read::owned_game(tx, member, game_id)?;
            game.require_active()?;
            game.check_content(*expected_content_revision)?;
            save_draft(tx, game_id, model, draft)?;
            update_content(tx, &mut game, now, false)?;
            game
        }
        Operation::SetSelection {
            game_id,
            expected_content_revision,
            active_model,
            view,
            selected_run_id,
            ..
        } => {
            let mut game = read::owned_game(tx, member, game_id)?;
            game.require_active()?;
            game.check_content(*expected_content_revision)?;
            set_selection(tx, game_id, active_model, *view, selected_run_id.as_deref())?;
            update_content(tx, &mut game, now, false)?;
            game
        }
        Operation::SetVisibility {
            game_id,
            expected_visibility_revision,
            expected_content_revision,
            visibility,
            ..
        } => change_visibility(
            tx,
            member,
            now,
            game_id,
            *expected_visibility_revision,
            *expected_content_revision,
            *visibility,
        )?,
        _ => return Err(StoreError::Invalid),
    };
    Ok(Receipt::new(&game))
}

fn read_game(tx: &Transaction<'_>, member: i64, now: i64, operation: Operation) -> Result<Output> {
    match operation {
        Operation::List {
            scope,
            search,
            limit,
            after,
        } => read::list(tx, member, scope, &search, limit, after).map(Output::List),
        Operation::StudioSummaries { scope, games } => {
            studio_summary::batch(tx, member, now, scope, games).map(Output::StudioSummaries)
        }
        Operation::Detail { game_id } => read::detail(tx, member, &game_id).map(Output::Detail),
        Operation::Open { game_id } => {
            let game = read::accessible_game(tx, member, &game_id)?;
            record_open(tx, member, &game_id, now)?;
            read::detail_for(tx, member, &game).map(Output::Detail)
        }
        Operation::Recent {} => read::recent(tx, member).map(Output::Recent),
        Operation::Position {
            game_id,
            selected_run_id,
        } => set_position(tx, member, &game_id, selected_run_id).map(Output::Position),
        Operation::Runs {
            game_id,
            limit,
            after_ordinal,
            expected_revision,
        } => runs::page(
            tx,
            member,
            &game_id,
            limit,
            after_ordinal,
            expected_revision,
        )
        .map(Output::Runs),
        _ => Err(StoreError::Invalid),
    }
}

fn create(
    tx: &Transaction<'_>,
    member: i64,
    id: &str,
    title: &str,
    visibility: Visibility,
    now: i64,
) -> Result<()> {
    let count: i64 = tx.query_row(
        "SELECT count(*) FROM workspace_games WHERE owner_id = ?1",
        [member],
        |row| row.get(0),
    )?;
    if count >= MAX_GAMES {
        return Err(StoreError::Limit);
    }
    tx.execute(
        "INSERT INTO workspace_games (id, owner_id, title, visibility, created_at, saved_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
        (id, member, title, visibility.as_str(), now),
    )?;
    tx.execute(
        "INSERT INTO workspace_working (game_id, active_model, view) VALUES (?1, ?2, 'targets')",
        (id, INITIAL_MODEL),
    )?;
    Ok(())
}

fn save_draft(tx: &Transaction<'_>, game: &str, model: &str, draft: Option<&str>) -> Result<()> {
    let Some(draft) = draft else {
        tx.execute(
            "DELETE FROM workspace_drafts WHERE game_id = ?1 AND model = ?2",
            (game, model),
        )?;
        return Ok(());
    };
    let changed = tx.execute(
        "INSERT INTO workspace_drafts (game_id, model, draft)
         SELECT ?1, ?2, ?3 WHERE
             EXISTS (SELECT 1 FROM workspace_drafts WHERE game_id = ?1 AND model = ?2)
             OR (SELECT count(*) FROM workspace_drafts WHERE game_id = ?1) < ?4
         ON CONFLICT (game_id, model) DO UPDATE SET draft = excluded.draft",
        (game, model, draft, MAX_DRAFTS),
    )?;
    if changed == 0 {
        return Err(StoreError::Limit);
    }
    Ok(())
}

fn set_selection(
    tx: &Transaction<'_>,
    game: &str,
    model: &str,
    view: View,
    run: Option<&str>,
) -> Result<()> {
    if let Some(run) = run {
        runs::require_run(tx, game, run)?;
    }
    tx.execute(
        "UPDATE workspace_working SET active_model = ?2, view = ?3, selected_run_id = ?4
         WHERE game_id = ?1",
        (game, model, view.as_str(), run),
    )?;
    Ok(())
}

fn update_content(
    tx: &Transaction<'_>,
    game: &mut Game,
    now: i64,
    changed_result: bool,
) -> Result<()> {
    let public_changed = changed_result && game.audience.visibility == Visibility::Public;
    game.content_revision = tx.query_row(
        "UPDATE workspace_games
         SET content_revision = content_revision + 1, saved_at = ?2,
             public_revision = public_revision + ?3,
             public_changed_at = CASE WHEN ?3 THEN ?2 ELSE public_changed_at END
         WHERE id = ?1 RETURNING content_revision",
        (&game.id, now, public_changed),
        |row| row.get(0),
    )?;
    Ok(())
}

fn change_visibility(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    id: &str,
    expected_visibility: i64,
    expected_content: Option<i64>,
    visibility: Visibility,
) -> Result<Game> {
    let mut game = read::owned_game(tx, member, id)?;
    game.require_active()?;
    if game.audience.visibility_revision != expected_visibility {
        return Err(StoreError::Audience(game.audience));
    }
    if visibility == Visibility::Public {
        game.check_content(expected_content.ok_or(StoreError::Invalid)?)?;
    }
    if game.audience.visibility == visibility {
        return Ok(game);
    }
    let published = visibility == Visibility::Public && runs::has_runs(tx, id)?;
    game.audience.visibility_revision = tx.query_row(
        "UPDATE workspace_games
         SET visibility = ?2, visibility_revision = visibility_revision + 1,
             public_revision = public_revision + ?3,
             public_changed_at = CASE WHEN ?3 THEN ?4 ELSE public_changed_at END
         WHERE id = ?1 RETURNING visibility_revision",
        (id, visibility.as_str(), published, now),
        |row| row.get(0),
    )?;
    game.audience.visibility = visibility;
    Ok(game)
}

fn record_open(tx: &Transaction<'_>, member: i64, game: &str, now: i64) -> Result<()> {
    tx.execute(
        "INSERT INTO workspace_recent (member_id, game_id, opened_at, opened_order)
         VALUES (?1, ?2, ?3,
             COALESCE((SELECT MAX(opened_order) FROM workspace_recent WHERE member_id = ?1), 0) + 1)
         ON CONFLICT (member_id, game_id)
         DO UPDATE SET opened_at = excluded.opened_at, opened_order = excluded.opened_order",
        (member, game, now),
    )?;
    Ok(())
}

fn set_position(
    tx: &Transaction<'_>,
    member: i64,
    id: &str,
    selected_run_id: Option<String>,
) -> Result<Position> {
    let game = read::accessible_game(tx, member, id)?;
    if game.owner_id == member {
        return Err(StoreError::Invalid);
    }
    if let Some(run) = &selected_run_id {
        runs::require_run(tx, id, run)?;
    }
    let changed = tx.execute(
        "UPDATE workspace_recent SET selected_run_id = ?3 WHERE member_id = ?1 AND game_id = ?2",
        (member, id, &selected_run_id),
    )?;
    if changed == 0 {
        return Err(StoreError::Missing);
    }
    Ok(Position { selected_run_id })
}
