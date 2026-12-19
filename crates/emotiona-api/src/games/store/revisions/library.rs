use super::{Dependencies, accessible_revision, create, write_draft, write_editor};
use crate::{
    Auth,
    auth::CurrentAccount,
    games::{
        Failure,
        protocol::{Visibility, new_game_id, valid_key, valid_title},
        revision_protocol::MAX_DEFINITION_BYTES,
        store::{Receipt, Result, StoreError, authorized, read, runs, with_receipt},
    },
    request::{Fields, valid_game_id},
};
use emotiona_contract::resolution::resolve_lines;
use rusqlite::{OptionalExtension as _, Transaction};
use serde::Deserialize;
use serde_json::{Value, json, value::RawValue};
use sha2::{Digest as _, Sha256};

const MAX_TEMPLATES: i64 = 32;
const MAX_BODY_BYTES: usize = 12 * MAX_DEFINITION_BYTES + 2048;

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(in crate::games) enum Action {
    ListStudioTemplates {},
    StudioTemplate {
        template_id: String,
    },
    RemoveStudioTemplate {
        template_id: String,
    },
    SaveStudioTemplate {
        template_id: String,
        source_game_id: Option<String>,
        title: String,
        definition: String,
        editor: String,
    },
    SaveStudioRevisionTemplate {
        template_id: String,
        game_id: String,
        revision_id: String,
        title: String,
    },
    ImportStudioDraft {
        operation_id: String,
        title: String,
        definition: String,
        editor: String,
        format: ImportFormat,
    },
    CopyLegacyDraft {
        operation_id: String,
        title: String,
        source: LegacySource,
        definition: String,
        editor: String,
    },
    ForkStudioTemplate {
        operation_id: String,
        template_id: String,
        title: String,
    },
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(in crate::games) enum LegacySource {
    Draft {
        game_id: String,
        revision: i64,
        model: String,
    },
    Run {
        game_id: String,
        revision: i64,
        run_id: String,
    },
}

impl LegacySource {
    fn valid(&self) -> bool {
        match self {
            Self::Draft {
                game_id,
                revision,
                model,
            } => {
                valid_game_id(game_id)
                    && *revision > 0
                    && matches!(model.as_str(), "symbols" | "reels")
            }
            Self::Run {
                game_id,
                revision,
                run_id,
            } => valid_game_id(game_id) && *revision > 0 && valid_game_id(run_id),
        }
    }

    fn origin(self, tx: &Transaction<'_>, member: i64) -> Result<Value> {
        match self {
            Self::Draft {
                game_id,
                revision,
                model,
            } => {
                read::owned_game(tx, member, &game_id)?.check_content(revision)?;
                let exists: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM workspace_drafts WHERE game_id = ?1 AND model = ?2)",
                    (&game_id, &model),
                    |row| row.get(0),
                )?;
                if !exists {
                    return Err(StoreError::Missing);
                }
                Ok(json!({"kind":"legacyDraft","gameId":game_id,"revision":revision,"model":model}))
            }
            Self::Run {
                game_id,
                revision,
                run_id,
            } => {
                runs::detail(tx, member, &game_id, &run_id, Some(revision))?;
                Ok(json!({"kind":"legacyRun","gameId":game_id,"revision":revision,"runId":run_id}))
            }
        }
    }
}

#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::games) enum ImportFormat {
    Definition,
    ReelTable,
    Paytable,
}

impl Action {
    pub(in crate::games) fn decode(
        raw: &RawValue,
        size: usize,
    ) -> std::result::Result<Option<Self>, Failure> {
        let mut fields = Fields::new(raw, "").map_err(|_| Failure::invalid())?;
        let kind = fields.take("type").map_err(|_| Failure::invalid())?;
        let kind: String = serde_json::from_str(kind.get()).map_err(|_| Failure::invalid())?;
        if !matches!(
            kind.as_str(),
            "listStudioTemplates"
                | "studioTemplate"
                | "removeStudioTemplate"
                | "saveStudioTemplate"
                | "saveStudioRevisionTemplate"
                | "importStudioDraft"
                | "copyLegacyDraft"
                | "forkStudioTemplate"
        ) {
            return Ok(None);
        }
        if size > MAX_BODY_BYTES {
            return Err(super::super::super::request_too_large());
        }
        let action: Self = serde_json::from_str(raw.get()).map_err(|_| Failure::invalid())?;
        if !action.valid() {
            return Err(Failure::invalid());
        }
        Ok(Some(action))
    }

    fn valid(&self) -> bool {
        match self {
            Self::ListStudioTemplates {} => true,
            Self::StudioTemplate { template_id } | Self::RemoveStudioTemplate { template_id } => {
                valid_game_id(template_id)
            }
            Self::SaveStudioTemplate {
                template_id,
                source_game_id,
                title,
                definition,
                editor,
            } => {
                valid_game_id(template_id)
                    && source_game_id.as_deref().is_none_or(valid_game_id)
                    && valid_title(title)
                    && valid_material(definition, editor)
            }
            Self::SaveStudioRevisionTemplate {
                template_id,
                title,
                game_id,
                revision_id,
            } => {
                valid_game_id(template_id)
                    && valid_title(title)
                    && valid_game_id(game_id)
                    && valid_game_id(revision_id)
            }
            Self::ImportStudioDraft {
                operation_id,
                title,
                definition,
                editor,
                ..
            } => {
                valid_key(operation_id) && valid_title(title) && valid_material(definition, editor)
            }
            Self::CopyLegacyDraft {
                operation_id,
                title,
                source,
                definition,
                editor,
            } => {
                valid_key(operation_id)
                    && valid_title(title)
                    && source.valid()
                    && valid_material(definition, editor)
            }
            Self::ForkStudioTemplate {
                operation_id,
                template_id,
                title,
            } => valid_key(operation_id) && valid_game_id(template_id) && valid_title(title),
        }
    }
}

fn valid_material(definition: &str, editor: &str) -> bool {
    definition.len() <= MAX_DEFINITION_BYTES
        && editor.len() <= MAX_DEFINITION_BYTES
        && serde_json::from_str::<serde_json::Map<String, Value>>(editor).is_ok()
}

struct Material {
    definition: String,
    editor: String,
    origin: Value,
}

pub(in crate::games) fn execute(
    auth: &Auth,
    account: &CurrentAccount,
    context: &str,
    action: Action,
    raw: &RawValue,
) -> Result<Value> {
    let member = account.account_id;
    let write = !matches!(
        action,
        Action::ListStudioTemplates {} | Action::StudioTemplate { .. }
    );
    let dependencies = match &action {
        Action::SaveStudioTemplate { definition, .. }
        | Action::ImportStudioDraft { definition, .. }
        | Action::CopyLegacyDraft { definition, .. } => Some(
            resolve_lines(definition)
                .map(|value| json!(Dependencies::from(&value)).to_string())
                .map_err(|_| StoreError::InvalidDefinition)?,
        ),
        _ => None,
    };
    let digest = Sha256::digest(raw.get().as_bytes()).into();
    authorized(
        auth,
        account,
        Some(context),
        write,
        |tx, now| match action {
            Action::ListStudioTemplates {} => {
                let mut stmt = tx.prepare(
                    "SELECT id, title FROM workspace_studio_templates WHERE account_id = ?1 ORDER BY created_at DESC, id",
                )?;
                let rows = stmt.query_map([member], |row| {
                    Ok(json!({"id": row.get::<_, String>(0)?, "title": row.get::<_, String>(1)?}))
                })?;
                Ok(json!({"templates": rows.collect::<rusqlite::Result<Vec<_>>>()?}))
            }
            Action::StudioTemplate { template_id } => {
                let (title, material, _) = template(tx, member, &template_id)?;
                Ok(
                    json!({"id": template_id, "title": title, "definition": material.definition,
                    "editor": material.editor, "origin": material.origin}),
                )
            }
            Action::RemoveStudioTemplate { template_id } => {
                tx.execute(
                    "DELETE FROM workspace_studio_templates WHERE account_id = ?1 AND id = ?2",
                    (member, &template_id),
                )?;
                Ok(json!({"id": template_id}))
            }
            Action::SaveStudioTemplate {
                template_id,
                source_game_id,
                title,
                definition,
                editor,
            } => save_template(
                tx,
                member,
                now,
                &template_id,
                &title,
                &digest,
                source_game_id.as_deref(),
                || {
                    Ok((
                        Material {
                            definition,
                            editor,
                            origin: template_draft_origin(tx, member, source_game_id.as_deref())?,
                        },
                        dependencies.ok_or(StoreError::InvalidDefinition)?,
                    ))
                },
            ),
            Action::SaveStudioRevisionTemplate {
                template_id,
                game_id,
                revision_id,
                title,
            } => save_template(
                tx,
                member,
                now,
                &template_id,
                &title,
                &digest,
                Some(game_id.as_str()),
                || {
                    let (_, revision) = accessible_revision(tx, member, &game_id, &revision_id)?;
                    let editor = revision
                        .editor(tx, &game_id)?
                        .ok_or(StoreError::EditorUnavailable)?;
                    let (definition, _) = revision.material(tx, &game_id)?;
                    Ok((
                        Material {
                            editor,
                            definition,
                            origin: revision_origin(&game_id, &revision_id, &revision.name),
                        },
                        revision.dependencies,
                    ))
                },
            ),
            Action::ImportStudioDraft {
                operation_id,
                title,
                definition,
                editor,
                format,
            } => {
                let receipt = with_receipt(tx, member, &operation_id, &digest, || {
                    new_draft(
                        tx,
                        member,
                        now,
                        &title,
                        Material {
                            editor,
                            definition,
                            origin: json!({"kind":"import","format":format}),
                        },
                        &dependencies.ok_or(StoreError::InvalidDefinition)?,
                    )
                })?;
                Ok(json!({"gameId": receipt.game_id}))
            }
            Action::CopyLegacyDraft {
                operation_id,
                title,
                source,
                definition,
                editor,
            } => {
                let receipt = with_receipt(tx, member, &operation_id, &digest, || {
                    let origin = source.origin(tx, member)?;
                    new_draft(
                        tx,
                        member,
                        now,
                        &title,
                        Material {
                            definition,
                            editor,
                            origin,
                        },
                        &dependencies.ok_or(StoreError::InvalidDefinition)?,
                    )
                })?;
                Ok(json!({"gameId": receipt.game_id}))
            }
            Action::ForkStudioTemplate {
                operation_id,
                template_id,
                title,
            } => {
                let receipt = with_receipt(tx, member, &operation_id, &digest, || {
                    let (template_title, mut material, dependencies) =
                        template(tx, member, &template_id)?;
                    material.origin = json!({"kind":"template","templateId":template_id,"title":template_title,"source":material.origin});
                    let receipt = new_draft(tx, member, now, &title, material, &dependencies)?;
                    crate::games::assets_store::copy_template_assets_to_game(
                        tx,
                        member,
                        &template_id,
                        &receipt.game_id,
                        now,
                    )?;
                    Ok(receipt)
                })?;
                Ok(json!({"gameId": receipt.game_id}))
            }
        },
    )
}

fn template_draft_origin(tx: &Transaction<'_>, member: i64, id: Option<&str>) -> Result<Value> {
    let Some(id) = id else {
        return Ok(json!({"kind":"draft"}));
    };
    read::owned_game(tx, member, id)?;
    let mut origin = json!({"kind":"draft","gameId":id,"title":read::title(tx, id)?});
    if let Some(prior) = draft_origin(tx, id)? {
        // Keep the original revision or import and the immediate parent.
        // Repeated template forks cannot append an unbounded ancestry chain.
        let mut root = &prior;
        while let Some(source) = root.get("source") {
            root = source;
        }
        if matches!(root["kind"].as_str(), Some("revision" | "import")) {
            origin["source"] = root.clone();
        }
    }
    Ok(origin)
}

#[allow(clippy::too_many_arguments)]
fn save_template(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    id: &str,
    title: &str,
    digest: &[u8; 32],
    asset_source_game_id: Option<&str>,
    material: impl FnOnce() -> Result<(Material, String)>,
) -> Result<Value> {
    let prior: Option<Vec<u8>> = tx
        .query_row(
            "SELECT digest FROM workspace_studio_templates WHERE account_id = ?1 AND id = ?2",
            (member, id),
            |row| row.get(0),
        )
        .optional()?;
    if let Some(prior) = prior {
        if prior != digest.as_slice() {
            return Err(StoreError::OperationReused);
        }
    } else {
        let count: i64 = tx.query_row(
            "SELECT count(*) FROM workspace_studio_templates WHERE account_id = ?1",
            [member],
            |row| row.get(0),
        )?;
        if count >= MAX_TEMPLATES {
            return Err(StoreError::Limit);
        }
        let (material, dependencies) = material()?;
        tx.execute(
            "INSERT INTO workspace_studio_templates
             (account_id,id,title,created_at,digest,definition,editor,dependencies,origin)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            (
                member,
                id,
                title,
                now,
                digest.as_slice(),
                &material.definition,
                &material.editor,
                dependencies,
                material.origin.to_string(),
            ),
        )?;
        if let Some(source_game_id) = asset_source_game_id {
            crate::games::assets_store::copy_referenced_assets_to_template(
                tx,
                member,
                source_game_id,
                id,
                &material.editor,
                now,
            )?;
        }
    }
    Ok(json!({"id": id}))
}

fn template(tx: &Transaction<'_>, member: i64, id: &str) -> Result<(String, Material, String)> {
    let (title, definition, editor, dependencies, origin): (
        String,
        String,
        String,
        String,
        String,
    ) = tx
        .query_row(
            "SELECT title, definition, editor, dependencies, origin FROM workspace_studio_templates
         WHERE account_id = ?1 AND id = ?2",
            (member, id),
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            },
        )
        .optional()?
        .ok_or(StoreError::Missing)?;
    Ok((
        title,
        Material {
            definition,
            editor,
            origin: super::decode(&origin)?,
        },
        dependencies,
    ))
}

fn new_draft(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    title: &str,
    material: Material,
    dependencies: &str,
) -> Result<Receipt> {
    let id = new_game_id()?;
    create(tx, member, &id, title, Visibility::Private, now)?;
    write_draft(tx, &id, 1, &material.definition, Some(dependencies))?;
    write_editor(tx, &id, Some(&material.editor))?;
    write_origin(tx, &id, material.origin)?;
    Ok(Receipt::new(&read::owned_game(tx, member, &id)?))
}

pub(super) fn revision_origin(game: &str, revision: &str, title: &str) -> Value {
    json!({"kind":"revision","gameId":game,"revisionId":revision,"title":title})
}

pub(super) fn write_origin(tx: &Transaction<'_>, game: &str, origin: Value) -> Result<()> {
    tx.execute(
        "INSERT INTO workspace_studio_origins VALUES (?1, ?2)",
        (game, origin.to_string()),
    )?;
    Ok(())
}

pub(super) fn draft_origin(tx: &Transaction<'_>, game: &str) -> Result<Option<Value>> {
    let origin: Option<String> = tx
        .query_row(
            "SELECT origin FROM workspace_studio_origins WHERE game_id = ?1",
            [game],
            |row| row.get(0),
        )
        .optional()?;
    origin.as_deref().map(super::decode).transpose()
}
