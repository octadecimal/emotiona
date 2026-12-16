mod read;
mod revisions;
mod runs;
pub(super) use revisions::execute as execute_revision;
pub(super) use revisions::library;
mod snapshots;
mod verified;

use super::protocol::{
    Audience, INITIAL_MODEL, MAX_DRAFTS, MAX_GAMES, Operation, Prepared, View, Visibility,
    new_context,
};
use crate::{Auth, auth::CurrentAccount};
use read::{Game, GameList, GameView, RecentGames};
use runs::RunPage;
use rusqlite::{OptionalExtension as _, Transaction, TransactionBehavior};
use serde::Serialize;
use serde_json::value::RawValue;
pub(super) use verified::execute_work;

type Result<T> = std::result::Result<T, StoreError>;

#[derive(Debug)]
pub(super) enum StoreError {
    EditorUnavailable,
    Unauthenticated,
    Context,
    Missing,
    Revision,
    Audience(Audience),
    OperationReused,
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
    Detail(GameView),
    List(GameList),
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
    Ok(None)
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
