use super::{
    Failure, StoreError,
    protocol::{
        Audience, REEL_MODEL, RunModel, SYMBOL_MODEL, View, Visibility, draft_limit,
        reel_write_version, valid_draft, valid_key, valid_title,
    },
};
use crate::{
    bundle,
    request::{self, Fields, valid_game_id},
    v2, v3,
};
use emotiona_core::{RunSpec, swaps::Swap};
use serde::Deserialize;
use serde_json::value::RawValue;
use sha2::{Digest as _, Sha256};

const MAX_CHANGES: usize = 256;
const MAX_CALCULATIONS: usize = 16;

pub(super) struct Write {
    pub(super) game_id: String,
    pub(super) operation_id: String,
    pub(super) digest: [u8; 32],
}

pub(super) enum Work<'a> {
    Read {
        game_id: String,
        run_id: String,
        expected: Option<i64>,
    },
    Change {
        write: Write,
        expected: i64,
        audience: Audience,
        change: RunChange<'a>,
    },
    CopyRun {
        write: Write,
        run_id: String,
        expected: i64,
        visibility: Visibility,
        title: Option<String>,
    },
    CopyConflict {
        write: Write,
        base: i64,
        title: Option<String>,
        changes: Vec<Pending<'a>>,
    },
}

pub(super) enum Pending<'a> {
    Run(RunChange<'a>),
    Draft {
        model: String,
        draft: Option<String>,
    },
    Selection {
        active_model: String,
        view: View,
        selected_run_id: Option<String>,
    },
}

pub(super) enum RunChange<'a> {
    Append {
        run_id: String,
        origin: &'static str,
        source_run_id: Option<String>,
        inputs: RunInputs<'a>,
    },
    Edit {
        run_id: String,
        model: RunModel,
        swaps: Vec<Swap>,
    },
}

pub(super) enum RunInputs<'a> {
    Generated(RunSpec),
    Replay(&'a RawValue),
    ReelReplay(&'a RawValue),
    Symbols(&'a RawValue),
    Reels(&'a RawValue),
}

impl RunChange<'_> {
    pub(super) fn run_id(&self) -> &str {
        match self {
            Self::Append { run_id, .. } | Self::Edit { run_id, .. } => run_id,
        }
    }

    fn replay_bytes(&self) -> usize {
        match self {
            Self::Append {
                inputs: RunInputs::Replay(bundle) | RunInputs::ReelReplay(bundle),
                ..
            } => bundle.get().len(),
            _ => 0,
        }
    }
}

impl<'a> Work<'a> {
    pub(super) fn decode(raw: &'a RawValue, body_bytes: usize) -> Result<Option<Self>, Failure> {
        let mut fields = Fields::new(raw, "").map_err(|_| Failure::invalid())?;
        let kind = take::<String>(&mut fields, "type")?;
        let result = match kind.as_str() {
            "run" => Self::Read {
                game_id: id(&mut fields, "gameId")?,
                run_id: id(&mut fields, "runId")?,
                expected: positive(optional(&mut fields, "expectedRevision")?)?,
            },
            "appendRun" | "replaceSwaps" => Self::Change {
                write: write(&mut fields, raw)?,
                expected: required_revision(&mut fields, "expectedContentRevision")?,
                audience: {
                    let audience: Audience = take(&mut fields, "expectedAudience")?;
                    if audience.visibility_revision <= 0 {
                        return Err(Failure::invalid());
                    }
                    audience
                },
                change: run_change(&mut fields, &kind)?,
            },
            "copyRun" => Self::CopyRun {
                write: write(&mut fields, raw)?,
                run_id: id(&mut fields, "runId")?,
                expected: required_revision(&mut fields, "expectedRevision")?,
                title: title(&mut fields)?,
                visibility: optional(&mut fields, "visibility")?.unwrap_or_default(),
            },
            "copyConflict" => Self::CopyConflict {
                write: write(&mut fields, raw)?,
                base: required_revision(&mut fields, "baseContentRevision")?,
                title: title(&mut fields)?,
                changes: pending(&mut fields)?,
            },
            _ => {
                check_size(body_bytes, 0)?;
                return Ok(None);
            }
        };
        fields.finish().map_err(|_| Failure::invalid())?;
        let replay_bytes = match &result {
            Self::Change { change, .. } => change.replay_bytes(),
            Self::CopyConflict { changes, .. } => changes
                .iter()
                .map(|change| match change {
                    Pending::Run(change) => change.replay_bytes(),
                    _ => 0,
                })
                .sum(),
            _ => 0,
        };
        check_size(body_bytes, replay_bytes)?;
        Ok(Some(result))
    }
}

fn check_size(body_bytes: usize, replay_bytes: usize) -> Result<(), Failure> {
    if replay_bytes > crate::MAX_RESPONSE_BYTES
        || body_bytes - replay_bytes > super::MAX_REQUEST_BYTES
    {
        return Err(super::request_too_large());
    }
    Ok(())
}

fn write(fields: &mut Fields<'_, '_>, raw: &RawValue) -> Result<Write, Failure> {
    let game_id = id(fields, "gameId")?;
    let operation_id = key(fields, "operationId")?;
    Ok(Write {
        game_id,
        operation_id,
        digest: Sha256::digest(raw.get().as_bytes()).into(),
    })
}

fn pending<'a>(fields: &mut Fields<'a, '_>) -> Result<Vec<Pending<'a>>, Failure> {
    let changes: Vec<&RawValue> = take(fields, "changes")?;
    if changes.len() > MAX_CHANGES {
        return Err(stage_limit());
    }
    let mut calculations = 0;
    changes
        .into_iter()
        .map(|raw| {
            let mut fields = Fields::new(raw, "").map_err(|_| Failure::invalid())?;
            let kind = take::<String>(&mut fields, "type")?;
            let result = match kind.as_str() {
                "saveDraft" => {
                    let model = key(&mut fields, "model")?;
                    if !reel_write_version(&model, optional(&mut fields, "reelDraftVersion")?) {
                        return Err(Failure::invalid());
                    }
                    let draft = field(&mut fields, "draft")?;
                    let encoded: serde_json::Value = decode(draft)?;
                    if !valid_draft(&model, &encoded) {
                        return Err(Failure::invalid());
                    }
                    let draft = (!encoded.is_null())
                        .then(|| serde_json::to_string(&encoded))
                        .transpose()
                        .map_err(|_| Failure::invalid())?;
                    if draft
                        .as_ref()
                        .is_some_and(|draft| draft.len() > draft_limit(&model))
                    {
                        return Err(StoreError::Limit.into());
                    }
                    Pending::Draft { model, draft }
                }
                "setSelection" => {
                    let active_model = key(&mut fields, "activeModel")?;
                    if !reel_write_version(
                        &active_model,
                        optional(&mut fields, "reelDraftVersion")?,
                    ) {
                        return Err(Failure::invalid());
                    }
                    let view = take(&mut fields, "view")?;
                    let selected_run_id = optional_id(&mut fields, "selectedRunId")?;
                    if view == View::Run && selected_run_id.is_none() {
                        return Err(Failure::invalid());
                    }
                    Pending::Selection {
                        active_model,
                        view,
                        selected_run_id,
                    }
                }
                "appendRun" | "replaceSwaps" => {
                    calculations += 1;
                    if calculations > MAX_CALCULATIONS {
                        return Err(stage_limit());
                    }
                    Pending::Run(run_change(&mut fields, &kind)?)
                }
                _ => return Err(Failure::invalid()),
            };
            fields.finish().map_err(|_| Failure::invalid())?;
            Ok(result)
        })
        .collect()
}

fn stage_limit() -> Failure {
    Failure::api(
        axum::http::StatusCode::UNPROCESSABLE_ENTITY,
        "game_recovery_limit",
        "This recovery copy exceeds 256 pending changes or 16 run calculations. Keep the local version and reduce the pending changes before retrying.",
    )
}

fn run_change<'a>(fields: &mut Fields<'a, '_>, kind: &str) -> Result<RunChange<'a>, Failure> {
    let run_id = id(fields, "runId")?;
    let model: Option<String> = fields.take_optional("model").map(decode).transpose()?;
    let model = match model.as_deref() {
        None => RunModel::Fixed,
        Some(SYMBOL_MODEL) => RunModel::Symbols,
        Some(REEL_MODEL) => RunModel::Reels,
        _ => return Err(Failure::invalid()),
    };
    if kind == "replaceSwaps" {
        let raw = field(fields, "swaps")?;
        return Ok(RunChange::Edit {
            run_id,
            model,
            swaps: match model {
                RunModel::Fixed => request::swaps(raw, bundle::MAX_SWAPS)?,
                RunModel::Symbols => v2::request::swaps(raw, "/swaps")?,
                RunModel::Reels => v3::request::swaps(raw)?,
            },
        });
    }
    let origin = take::<String>(fields, "origin")?;
    let source_run_id = optional_id(fields, "sourceRunId")?;
    if source_run_id.as_ref() == Some(&run_id) {
        return Err(Failure::invalid());
    }
    let (origin, inputs) = match origin.as_str() {
        "generated" if source_run_id.is_none() => ("generated", submitted_spec(fields, model)?),
        "variant" if source_run_id.is_some() => ("variant", submitted_spec(fields, model)?),
        "replay" if model == RunModel::Fixed => {
            ("replay", RunInputs::Replay(field(fields, "bundle")?))
        }
        "replay" if model == RunModel::Reels && source_run_id.is_none() => {
            ("replay", RunInputs::ReelReplay(field(fields, "bundle")?))
        }
        _ => return Err(Failure::invalid()),
    };
    Ok(RunChange::Append {
        run_id,
        origin,
        source_run_id,
        inputs,
    })
}

fn submitted_spec<'a>(
    fields: &mut Fields<'a, '_>,
    model: RunModel,
) -> Result<RunInputs<'a>, Failure> {
    let raw = field(fields, "spec")?;
    Ok(match model {
        RunModel::Fixed => {
            RunInputs::Generated(request::run_spec(raw).map_err(crate::ApiError::under_spec)?)
        }
        RunModel::Symbols => RunInputs::Symbols(raw),
        RunModel::Reels => RunInputs::Reels(raw),
    })
}

fn field<'a>(fields: &mut Fields<'a, '_>, key: &str) -> Result<&'a RawValue, Failure> {
    fields.take(key).map_err(|_| Failure::invalid())
}

fn decode<'a, T: Deserialize<'a>>(raw: &'a RawValue) -> Result<T, Failure> {
    serde_json::from_str(raw.get()).map_err(|_| Failure::invalid())
}

fn take<'a, T: Deserialize<'a>>(fields: &mut Fields<'a, '_>, key: &str) -> Result<T, Failure> {
    decode(field(fields, key)?)
}

fn optional<'a, T: Deserialize<'a>>(
    fields: &mut Fields<'a, '_>,
    key: &str,
) -> Result<Option<T>, Failure> {
    fields
        .take_optional(key)
        .map(decode)
        .transpose()
        .map(Option::flatten)
}

fn positive(revision: Option<i64>) -> Result<Option<i64>, Failure> {
    if revision.is_some_and(|revision| revision <= 0) {
        return Err(Failure::invalid());
    }
    Ok(revision)
}

fn required_revision(fields: &mut Fields<'_, '_>, field: &str) -> Result<i64, Failure> {
    positive(Some(take(fields, field)?))?.ok_or_else(Failure::invalid)
}

fn id(fields: &mut Fields<'_, '_>, field: &str) -> Result<String, Failure> {
    checked(take(fields, field)?, valid_game_id)
}

fn optional_id(fields: &mut Fields<'_, '_>, field: &str) -> Result<Option<String>, Failure> {
    optional(fields, field)?
        .map(|value| checked(value, valid_game_id))
        .transpose()
}

fn key(fields: &mut Fields<'_, '_>, field: &str) -> Result<String, Failure> {
    checked(take(fields, field)?, valid_key)
}

fn title(fields: &mut Fields<'_, '_>) -> Result<Option<String>, Failure> {
    optional(fields, "title")?
        .map(|value| checked(value, valid_title))
        .transpose()
}

fn checked(value: String, validate: fn(&str) -> bool) -> Result<String, Failure> {
    if !validate(&value) {
        return Err(Failure::invalid());
    }
    Ok(value)
}
