pub(in crate::games) mod library;

use super::{Result, StoreError, authorized, create, read};
use crate::games::{
    protocol::{Visibility, new_game_id},
    revision_protocol::{Action, Input},
};
use crate::{Auth, auth::CurrentAccount};
use emotiona_contract::resolution::{ResolvedSnapshot, resolve_lines};
use rusqlite::{OptionalExtension as _, Row, Transaction};
use serde::Serialize;
use serde_json::{Value, json, value::RawValue};
use sha2::{Digest as _, Sha256};

const MAX_REVISIONS: u32 = 128;
const PAGE_SIZE: usize = 20;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Dependencies<'a> {
    snapshot_version: u32,
    definition_version: u32,
    evaluator_version: u32,
    stream_version: u32,
    math_hash: &'a str,
    target_hash: Option<&'a str>,
}

impl<'a> From<&'a ResolvedSnapshot> for Dependencies<'a> {
    fn from(resolution: &'a ResolvedSnapshot) -> Self {
        let snapshot = resolution.snapshot();
        Self {
            snapshot_version: snapshot.version,
            definition_version: snapshot.definition.version,
            evaluator_version: snapshot.evaluator_version,
            stream_version: resolution.stream_version(),
            math_hash: resolution.math_hash(),
            target_hash: resolution.target_hash(),
        }
    }
}

pub(in crate::games) fn execute(
    auth: &Auth,
    account: &CurrentAccount,
    context: &str,
    input: Input,
    raw: &RawValue,
) -> Result<Value> {
    let operation_id = input.action.operation_id();
    // Resolve bounded source text before taking the database lock. Invalid source
    // remains editable but cannot stand in for executable inputs or evidence.
    let resolved = match &input.action {
        Action::SaveVersionedDraft { definition, .. } => resolve_lines(definition).ok(),
        _ => None,
    };
    authorized(
        auth,
        account,
        Some(context),
        operation_id.is_some(),
        |tx, now| {
            let member = account.account_id;
            let game_id = input.game_id.as_str();
            let run = || apply(tx, member, now, game_id, &input.action, resolved.as_ref());
            if let Some(operation_id) = operation_id {
                let digest = Sha256::digest(raw.get().as_bytes());
                let prior = tx
                    .query_row(
                        "SELECT digest, receipt FROM workspace_revision_operations
                 WHERE account_id = ?1 AND game_id = ?2 AND operation_id = ?3",
                        (member, game_id, operation_id),
                        |row| Ok((row.get::<_, Vec<u8>>(0)?, row.get::<_, String>(1)?)),
                    )
                    .optional()?;
                if let Some((previous, receipt)) = prior {
                    if previous.as_slice() != digest.as_slice() {
                        return Err(StoreError::OperationReused);
                    }
                    let receipt: Value = decode(&receipt)?;
                    let destination = receipt["gameId"].as_str().ok_or_else(invalid_storage)?;
                    read::owned_game(tx, member, destination)?;
                    return Ok(receipt);
                }
                let receipt = run()?;
                tx.execute(
                    "INSERT INTO workspace_revision_operations VALUES (?1, ?2, ?3, ?4, ?5)",
                    (
                        member,
                        game_id,
                        operation_id,
                        digest.as_slice(),
                        receipt.to_string(),
                    ),
                )?;
                Ok(receipt)
            } else {
                run()
            }
        },
    )
}

fn apply(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    game_id: &str,
    action: &Action,
    resolved: Option<&ResolvedSnapshot>,
) -> Result<Value> {
    match action {
        Action::Revision { revision_id } => {
            let (game, revision) = accessible_revision(tx, member, game_id, revision_id)?;
            let (definition, canonical) = revision.material(tx, game_id)?;
            let owner = game.owner_id == member;
            let mut output = revision.summary(&game)?;
            if !owner {
                for field in [
                    "parentRevisionId",
                    "draftVersion",
                    "shareVersion",
                    "showOwner",
                ] {
                    output
                        .as_object_mut()
                        .ok_or_else(invalid_storage)?
                        .remove(field);
                }
            }
            if revision.shows_owner(&game) {
                output["gameTitle"] = json!(game.title);
                output["ownerUsername"] = json!(tx.query_row(
                    "SELECT username FROM accounts WHERE id = ?1",
                    [game.owner_id],
                    |row| row.get::<_, String>(0),
                )?);
            }
            output["definition"] = json!(definition);
            output["canonicalMath"] = json!(canonical);
            if let Some(editor) = revision.editor(tx, game_id)? {
                output["editor"] = json!(editor);
            }
            Ok(output)
        }
        Action::CopyRevision {
            revision_id,
            title,
            require_editor,
            ..
        } => {
            let (_, revision) = accessible_revision(tx, member, game_id, revision_id)?;
            let editor = revision.editor(tx, game_id)?;
            if *require_editor && editor.is_none() {
                return Err(StoreError::EditorUnavailable);
            }
            let (definition, _) = revision.material(tx, game_id)?;
            let destination = new_game_id()?;
            create(tx, member, &destination, title, Visibility::Private, now)?;
            write_draft(
                tx,
                &destination,
                1,
                &definition,
                Some(&revision.dependencies),
            )?;
            write_editor(tx, &destination, editor.as_deref())?;
            if let Some(editor_json) = editor.as_deref() {
                crate::games::assets_store::copy_referenced_game_assets(
                    tx,
                    member,
                    game_id,
                    &destination,
                    editor_json,
                    now,
                )?;
            }
            library::write_origin(
                tx,
                &destination,
                library::revision_origin(game_id, revision_id, &revision.name),
            )?;
            Ok(json!({"gameId": destination, "draftVersion": 1}))
        }
        _ => {
            let game = read::owned_game(tx, member, game_id)?;
            match action {
                Action::VersionedDraft {} => {
                    let draft = draft(tx, game_id)?;
                    let mut output = json!({
                        "gameId": game_id, "draftVersion": draft.version, "definition": draft.definition,
                        "dependencies": draft.dependencies.as_deref().map(decode::<Value>).transpose()?,
                    });
                    if let Some(origin) = library::draft_origin(tx, game_id)? {
                        output["origin"] = origin;
                    }
                    if let Some(editor) = draft_editor(tx, game_id)? {
                        output["editor"] = json!(editor);
                    }
                    Ok(output)
                }
                Action::SaveVersionedDraft {
                    expected_draft_version,
                    definition,
                    editor,
                    ..
                } => {
                    game.require_active()?;
                    let current = draft_version(tx, game_id)?;
                    if current != *expected_draft_version {
                        return Err(StoreError::Revision);
                    }
                    let version = current.checked_add(1).ok_or(StoreError::Limit)?;
                    let evidence = resolved.map(Dependencies::from).map(|deps| json!(deps));
                    let serialized = evidence.as_ref().map(Value::to_string);
                    write_draft(tx, game_id, version, definition, serialized.as_deref())?;
                    write_editor(tx, game_id, editor.as_deref())?;
                    tx.execute(
                        "UPDATE workspace_games SET saved_at = ?2 WHERE id = ?1",
                        (game_id, now),
                    )?;
                    Ok(
                        json!({"gameId": game_id, "draftVersion": version, "dependencies": evidence}),
                    )
                }
                Action::NameRevision {
                    expected_draft_version,
                    name,
                    ..
                } => {
                    game.require_active()?;
                    name_revision(tx, game_id, *expected_draft_version, name, now)
                }
                Action::Revisions { before } => list(tx, &game, *before),
                Action::SetRevisionSharing {
                    revision_id,
                    expected_visibility_revision,
                    expected_share_version,
                    shared,
                    show_owner,
                    ..
                } => {
                    game.require_active()?;
                    share(
                        tx,
                        &game,
                        revision_id,
                        *expected_visibility_revision,
                        *expected_share_version,
                        *shared,
                        *show_owner,
                    )
                }
                _ => Err(StoreError::Invalid),
            }
        }
    }
}

fn draft_editor(tx: &Transaction<'_>, game: &str) -> Result<Option<String>> {
    Ok(tx
        .query_row(
            "SELECT source FROM workspace_draft_editor WHERE game_id = ?1",
            [game],
            |row| row.get(0),
        )
        .optional()?)
}

fn write_editor(tx: &Transaction<'_>, game: &str, editor: Option<&str>) -> Result<()> {
    if let Some(editor) = editor {
        tx.execute(
            "INSERT INTO workspace_draft_editor VALUES (?1, ?2)
             ON CONFLICT (game_id) DO UPDATE SET source = excluded.source",
            (game, editor),
        )?;
    } else {
        tx.execute(
            "DELETE FROM workspace_draft_editor WHERE game_id = ?1",
            [game],
        )?;
    }
    Ok(())
}

#[derive(Default)]
struct Draft {
    version: u32,
    definition: Option<String>,
    dependencies: Option<String>,
}

fn draft(tx: &Transaction<'_>, game: &str) -> Result<Draft> {
    Ok(tx.query_row(
        "SELECT version, definition, dependencies FROM workspace_versioned_drafts WHERE game_id = ?1",
        [game],
        |row| Ok(Draft { version: row.get(0)?, definition: row.get(1)?, dependencies: row.get(2)? }),
    ).optional()?.unwrap_or_default())
}

fn draft_version(tx: &Transaction<'_>, game: &str) -> Result<u32> {
    Ok(tx
        .query_row(
            "SELECT version FROM workspace_versioned_drafts WHERE game_id = ?1",
            [game],
            |row| row.get(0),
        )
        .optional()?
        .unwrap_or_default())
}

fn write_draft(
    tx: &Transaction<'_>,
    game: &str,
    version: u32,
    definition: &str,
    evidence: Option<&str>,
) -> Result<()> {
    tx.execute(
        "INSERT INTO workspace_versioned_drafts VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (game_id) DO UPDATE
         SET version = excluded.version, definition = excluded.definition, dependencies = excluded.dependencies",
        (game, version, definition, evidence),
    )?;
    Ok(())
}

fn name_revision(
    tx: &Transaction<'_>,
    game: &str,
    expected: u32,
    name: &str,
    now: i64,
) -> Result<Value> {
    let draft = draft(tx, game)?;
    if draft.version != expected {
        return Err(StoreError::Revision);
    }
    let definition = draft.definition.ok_or(StoreError::InvalidDefinition)?;
    let resolved = resolve_lines(&definition).map_err(|_| StoreError::InvalidDefinition)?;
    let parent: Option<(String, u32)> = tx.query_row(
        "SELECT id, ordinal FROM workspace_named_revisions WHERE game_id = ?1 ORDER BY ordinal DESC LIMIT 1",
        [game], |row| Ok((row.get(0)?, row.get(1)?)),
    ).optional()?;
    let ordinal = parent.as_ref().map_or(1, |(_, ordinal)| ordinal + 1);
    if ordinal > MAX_REVISIONS {
        return Err(StoreError::Limit);
    }
    let id = new_game_id()?;
    let canonical =
        std::str::from_utf8(resolved.canonical_math()).map_err(|_| invalid_storage())?;
    let definition_hash = format!("{:x}", Sha256::digest(definition.as_bytes()));
    let math_hash = resolved.math_hash();
    let dependencies = json!(Dependencies::from(&resolved)).to_string();
    tx.execute(
        "INSERT INTO workspace_revision_math VALUES (?1, ?2, ?3) ON CONFLICT DO NOTHING",
        (game, math_hash, canonical),
    )?;
    tx.execute(
        "INSERT INTO workspace_revision_definitions VALUES (?1, ?2, ?3) ON CONFLICT DO NOTHING",
        (game, &definition_hash, &definition),
    )?;
    tx.execute(
        "INSERT INTO workspace_named_revisions
         (game_id, id, ordinal, parent_id, name, draft_version, created_at, definition_hash, math_hash, dependencies)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        (game, &id, ordinal, parent.map(|(id, _)| id), name, expected, now, &definition_hash, math_hash, dependencies),
    )?;
    tx.execute(
        "INSERT INTO workspace_revision_editor (game_id, revision_id, source)
         SELECT game_id, ?2, source FROM workspace_draft_editor WHERE game_id = ?1",
        (game, &id),
    )?;
    tx.execute(
        "UPDATE workspace_games SET saved_at = ?2 WHERE id = ?1",
        (game, now),
    )?;
    Ok(json!({"gameId": game, "revisionId": id, "draftVersion": expected}))
}

struct Revision {
    id: String,
    ordinal: u32,
    parent_id: Option<String>,
    name: String,
    draft_version: u32,
    created_at: i64,
    dependencies: String,
    share_version: u32,
    audience_revision: Option<i64>,
    show_owner: bool,
}

const REVISION_QUERY: &str =
    "SELECT r.id, r.ordinal, r.parent_id, r.name, r.draft_version, r.created_at, r.dependencies,
            coalesce(s.version, 0), s.audience_revision, o.revision_id IS NOT NULL
     FROM workspace_named_revisions r
     LEFT JOIN workspace_revision_shares s ON s.game_id = r.game_id AND s.revision_id = r.id
     LEFT JOIN workspace_revision_share_owners o
         ON o.game_id = r.game_id AND o.revision_id = r.id";

impl Revision {
    fn editor(&self, tx: &Transaction<'_>, game: &str) -> Result<Option<String>> {
        Ok(tx.query_row(
            "SELECT source FROM workspace_revision_editor WHERE game_id = ?1 AND revision_id = ?2",
            (game, &self.id),
            |row| row.get(0),
        ).optional()?)
    }

    fn read(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            ordinal: row.get(1)?,
            parent_id: row.get(2)?,
            name: row.get(3)?,
            draft_version: row.get(4)?,
            created_at: row.get(5)?,
            dependencies: row.get(6)?,
            share_version: row.get(7)?,
            audience_revision: row.get(8)?,
            show_owner: row.get(9)?,
        })
    }

    fn shared(&self, game: &read::Game) -> bool {
        game.archived_at.is_none()
            && game.audience.visibility == Visibility::Public
            && self.audience_revision == Some(game.audience.visibility_revision)
    }

    /// Whether recipients of the current share see the game's title and its owner.
    fn shows_owner(&self, game: &read::Game) -> bool {
        self.show_owner && self.shared(game)
    }

    fn summary(&self, game: &read::Game) -> Result<Value> {
        Ok(json!({
            "gameId": game.id, "revisionId": self.id, "parentRevisionId": self.parent_id,
            "name": self.name, "draftVersion": self.draft_version, "createdAt": self.created_at,
            "dependencies": decode::<Value>(&self.dependencies)?,
            "shareVersion": self.share_version, "shared": self.shared(game),
            "showOwner": self.shows_owner(game),
        }))
    }

    fn material(&self, tx: &Transaction<'_>, game: &str) -> Result<(String, String)> {
        Ok(tx.query_row(
            "SELECT d.definition, m.canonical FROM workspace_named_revisions r
             JOIN workspace_revision_definitions d ON d.game_id = r.game_id AND d.hash = r.definition_hash
             JOIN workspace_revision_math m ON m.game_id = r.game_id AND m.hash = r.math_hash
             WHERE r.game_id = ?1 AND r.id = ?2",
            (game, &self.id), |row| Ok((row.get(0)?, row.get(1)?)),
        )?)
    }
}

fn revision(tx: &Transaction<'_>, game: &str, id: &str) -> Result<Revision> {
    tx.query_row(
        &format!("{REVISION_QUERY} WHERE r.game_id = ?1 AND r.id = ?2"),
        (game, id),
        Revision::read,
    )
    .optional()?
    .ok_or(StoreError::Missing)
}

fn accessible_revision(
    tx: &Transaction<'_>,
    member: i64,
    game: &str,
    id: &str,
) -> Result<(read::Game, Revision)> {
    let game = read::game(tx, game)?;
    let revision = revision(tx, &game.id, id)?;
    if game.owner_id != member && !revision.shared(&game) {
        return Err(StoreError::Missing);
    }
    Ok((game, revision))
}

fn list(tx: &Transaction<'_>, game: &read::Game, before: Option<u32>) -> Result<Value> {
    let mut stmt = tx.prepare(&format!(
        "{REVISION_QUERY} WHERE r.game_id = ?1 AND r.ordinal < ?2 ORDER BY r.ordinal DESC LIMIT ?3",
    ))?;
    let mut rows = stmt.query_map(
        (
            &game.id,
            before.unwrap_or(MAX_REVISIONS + 1),
            PAGE_SIZE as i64 + 1,
        ),
        Revision::read,
    )?;
    let mut output = Vec::new();
    let mut cursor = None;
    for row in rows.by_ref().take(PAGE_SIZE) {
        let revision = row?;
        cursor = Some(revision.ordinal);
        output.push(revision.summary(game)?);
    }
    let next = if rows.next().transpose()?.is_some() {
        cursor
    } else {
        None
    };
    Ok(json!({"revisions": output, "next": next}))
}

fn share(
    tx: &Transaction<'_>,
    game: &read::Game,
    id: &str,
    expected_audience: i64,
    expected_share: u32,
    shared: bool,
    show_owner: bool,
) -> Result<Value> {
    let revision = revision(tx, &game.id, id)?;
    if game.audience.visibility_revision != expected_audience {
        return Err(StoreError::Audience(game.audience));
    }
    if revision.share_version != expected_share {
        return Err(StoreError::Revision);
    }
    if shared && game.audience.visibility != Visibility::Public {
        return Err(StoreError::Audience(game.audience));
    }
    let version = expected_share.checked_add(1).ok_or(StoreError::Limit)?;
    tx.execute(
        "INSERT INTO workspace_revision_shares VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (game_id, revision_id) DO UPDATE
         SET version = excluded.version, audience_revision = excluded.audience_revision",
        (&game.id, id, version, shared.then_some(expected_audience)),
    )?;
    // The share write above clears any earlier choice through its trigger.
    if show_owner {
        tx.execute(
            "INSERT INTO workspace_revision_share_owners VALUES (?1, ?2)",
            (&game.id, id),
        )?;
    }
    Ok(json!({
        "gameId": game.id, "revisionId": id, "shareVersion": version, "shared": shared,
        "showOwner": show_owner,
    }))
}

fn decode<T: serde::de::DeserializeOwned>(value: &str) -> Result<T> {
    serde_json::from_str(value).map_err(|error| StoreError::Storage(error.to_string()))
}

fn invalid_storage() -> StoreError {
    StoreError::Storage("invalid revision record".into())
}
