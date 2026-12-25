use super::{Failure, StoreError};
use crate::{
    jobs::{MAX_LINKED_RUNS, valid_run_id},
    request::valid_game_id,
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, value::RawValue};
use sha2::{Digest as _, Sha256};
use std::collections::HashSet;

pub(super) const MAX_TITLE_BYTES: usize = 512;
pub(super) const MAX_DRAFT_BYTES: usize = 16 * 1024;
pub(super) const MAX_DRAFTS: i64 = 8;
pub(super) const MAX_PAGE: u8 = 20;
pub(super) const MAX_RECENT: u8 = 3;
pub(super) const MAX_GAMES: i64 = 4_096;
pub(super) const MAX_RUNS: i64 = 4_096;
pub(super) const INITIAL_MODEL: &str = "solar-ridge";
pub(super) const SYMBOL_MODEL: &str = "symbols";
pub(super) const SYMBOL_DRAFT_VERSION: u8 = 1;
pub(super) const REEL_MODEL: &str = "reels";
pub(super) const REEL_DRAFT_VERSION: u8 = 1;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum RunModel {
    Fixed,
    Symbols,
    Reels,
}

impl RunModel {
    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Fixed => INITIAL_MODEL,
            Self::Symbols => SYMBOL_MODEL,
            Self::Reels => REEL_MODEL,
        }
    }

    pub(super) fn versions(self) -> (i64, i64) {
        use crate::{bundle, v2::bundle as symbols};
        use emotiona_core::reels;
        match self {
            Self::Fixed => (bundle::SCHEMA_VERSION.into(), bundle::ENGINE_VERSION.into()),
            Self::Symbols => (
                symbols::BUNDLE_VERSION.into(),
                symbols::ENGINE_VERSION.into(),
            ),
            Self::Reels => (reels::BUNDLE_VERSION.into(), reels::ENGINE_VERSION.into()),
        }
    }

    pub(super) fn stored(schema: i64, engine: i64) -> Option<Self> {
        [Self::Fixed, Self::Symbols, Self::Reels]
            .into_iter()
            .find(|model| model.versions() == (schema, engine))
    }
}

pub(super) fn reel_write_version(model: &str, version: Option<u8>) -> bool {
    if model == REEL_MODEL {
        version == Some(REEL_DRAFT_VERSION)
    } else {
        version.is_none()
    }
}

pub(super) fn draft_limit(model: &str) -> usize {
    if matches!(model, SYMBOL_MODEL | REEL_MODEL) {
        60 * 1024
    } else {
        MAX_DRAFT_BYTES
    }
}

// The service keeps editor text opaque, but only accepts private versioned
// draft sessions. Preview controls and fixture options are never part of one.
pub(super) fn valid_draft(model: &str, draft: &Value) -> bool {
    fn raw_reel(value: &Value) -> bool {
        const REQUIRED: &[&str] = &[
            "strips",
            "symbols",
            "mode",
            "lines",
            "seed",
            "budget",
            "poolSize",
            "rtp",
            "hit",
            "volatility",
            "quotaMode",
            "quotas",
        ];
        value.as_object().is_some_and(|raw| {
            REQUIRED.iter().all(|key| raw.contains_key(*key))
                && raw.keys().all(|key| {
                    REQUIRED.contains(&key.as_str())
                        || matches!(key.as_str(), "reconciledKeys" | "originalVariant")
                })
        })
    }

    if draft.is_null() {
        return true;
    }
    let Some(draft) = draft.as_object() else {
        return false;
    };
    model != REEL_MODEL
        || (draft.len() == 4
            && draft.get("version").and_then(Value::as_u64) == Some(REEL_DRAFT_VERSION.into())
            && draft.get("applied").is_some_and(raw_reel)
            && draft
                .get("editor")
                .is_some_and(|editor| editor.is_null() || raw_reel(editor))
            && draft.get("modified").is_some_and(Value::is_boolean))
}

#[derive(Debug, Deserialize, Serialize, Clone, Copy, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(super) enum Visibility {
    #[default]
    Public,
    Private,
}

impl Visibility {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Public => "public",
            Self::Private => "private",
        }
    }
}

#[derive(Debug, Deserialize, Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Audience {
    pub(super) visibility: Visibility,
    pub(super) visibility_revision: i64,
}

#[derive(Debug, Deserialize, Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(super) enum View {
    Targets,
    Run,
}

impl View {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Targets => "targets",
            Self::Run => "run",
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Envelope<'a> {
    pub(super) version: u8,
    pub(super) context: String,
    #[serde(borrow)]
    pub(super) operation: &'a RawValue,
}

#[derive(Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Scope {
    Owned,
    Archived,
    Public,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct StudioSummaryRef {
    pub(super) game_id: String,
    pub(super) content_revision: i64,
    pub(super) saved_at: i64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Cursor {
    pub(super) time: i64,
    pub(super) game_id: String,
}

#[derive(Deserialize, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(super) enum Operation {
    Create {
        operation_id: String,
        title: String,
        #[serde(default)]
        visibility: Visibility,
    },
    SaveDraft {
        operation_id: String,
        game_id: String,
        expected_content_revision: i64,
        model: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        reel_draft_version: Option<u8>,
        draft: Value,
    },
    SetSelection {
        operation_id: String,
        game_id: String,
        expected_content_revision: i64,
        active_model: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        reel_draft_version: Option<u8>,
        view: View,
        selected_run_id: Option<String>,
    },
    SetVisibility {
        operation_id: String,
        game_id: String,
        expected_visibility_revision: i64,
        expected_content_revision: Option<i64>,
        visibility: Visibility,
    },
    RenameGame {
        operation_id: String,
        game_id: String,
        title: String,
    },
    SetArchived {
        operation_id: String,
        game_id: String,
        archived: bool,
    },
    DuplicateGame {
        operation_id: String,
        game_id: String,
        #[serde(default)]
        title: Option<String>,
        #[serde(default)]
        visibility: Option<Visibility>,
    },
    DeleteGame {
        operation_id: String,
        game_id: String,
    },
    LinkRuns {
        operation_id: String,
        game_id: String,
        run_ids: Vec<String>,
    },
    List {
        scope: Scope,
        #[serde(default)]
        search: String,
        #[serde(default = "page_limit")]
        limit: u8,
        after: Option<Cursor>,
    },
    StudioSummaries {
        scope: Scope,
        games: Vec<StudioSummaryRef>,
    },
    Detail {
        game_id: String,
    },
    Open {
        game_id: String,
    },
    Recent {},
    Position {
        game_id: String,
        selected_run_id: Option<String>,
    },
    Runs {
        game_id: String,
        #[serde(default = "page_limit")]
        limit: u8,
        after_ordinal: Option<i64>,
        expected_revision: Option<i64>,
    },
}

fn page_limit() -> u8 {
    MAX_PAGE
}

pub(super) enum Prepared {
    Write {
        operation: Operation,
        digest: [u8; 32],
        draft: Option<String>,
        new_id: Option<String>,
    },
    Lifecycle {
        operation: Operation,
        digest: [u8; 32],
        new_id: Option<String>,
    },
    Other(Operation),
}

impl Operation {
    pub(super) fn prepare(operation: Self) -> Result<Prepared, Failure> {
        operation.validate()?;
        if operation.write_id().is_none() {
            return Ok(Prepared::Other(operation));
        }
        let serialized = serde_json::to_vec(&operation).map_err(|_| Failure::invalid())?;
        let digest = Sha256::digest(&serialized).into();
        if operation.is_lifecycle() {
            let new_id = matches!(operation, Self::DuplicateGame { .. })
                .then(new_game_id)
                .transpose()?;
            return Ok(Prepared::Lifecycle {
                operation,
                digest,
                new_id,
            });
        }
        let draft = match &operation {
            Self::SaveDraft { model, draft, .. } if !draft.is_null() => {
                let serialized = serde_json::to_string(draft).map_err(|_| Failure::invalid())?;
                if serialized.len() > draft_limit(model) {
                    return Err(StoreError::Limit.into());
                }
                Some(serialized)
            }
            _ => None,
        };
        let new_id = matches!(operation, Self::Create { .. })
            .then(new_game_id)
            .transpose()?;
        Ok(Prepared::Write {
            operation,
            digest,
            draft,
            new_id,
        })
    }

    pub(super) fn is_lifecycle(&self) -> bool {
        matches!(
            self,
            Self::RenameGame { .. }
                | Self::SetArchived { .. }
                | Self::DuplicateGame { .. }
                | Self::DeleteGame { .. }
                | Self::LinkRuns { .. }
        )
    }

    pub(super) fn write_id(&self) -> Option<&str> {
        match self {
            Self::Create { operation_id, .. }
            | Self::SaveDraft { operation_id, .. }
            | Self::SetSelection { operation_id, .. }
            | Self::SetVisibility { operation_id, .. }
            | Self::RenameGame { operation_id, .. }
            | Self::SetArchived { operation_id, .. }
            | Self::DuplicateGame { operation_id, .. }
            | Self::DeleteGame { operation_id, .. }
            | Self::LinkRuns { operation_id, .. } => Some(operation_id),
            _ => None,
        }
    }

    fn validate(&self) -> Result<(), Failure> {
        let valid = match self {
            Self::Create { title, .. } => valid_title(title),
            Self::SaveDraft {
                game_id,
                expected_content_revision,
                model,
                reel_draft_version,
                draft,
                ..
            } => {
                valid_game_id(game_id)
                    && *expected_content_revision > 0
                    && valid_key(model)
                    && reel_write_version(model, *reel_draft_version)
                    && valid_draft(model, draft)
            }
            Self::SetSelection {
                game_id,
                expected_content_revision,
                active_model,
                reel_draft_version,
                view,
                selected_run_id,
                ..
            } => {
                valid_game_id(game_id)
                    && *expected_content_revision > 0
                    && valid_key(active_model)
                    && reel_write_version(active_model, *reel_draft_version)
                    && (*view != View::Run || selected_run_id.is_some())
                    && selected_run_id.as_deref().is_none_or(valid_game_id)
            }
            Self::SetVisibility {
                game_id,
                expected_visibility_revision,
                expected_content_revision,
                visibility,
                ..
            } => {
                valid_game_id(game_id)
                    && *expected_visibility_revision > 0
                    && expected_content_revision.is_none_or(|revision| revision > 0)
                    && (*visibility != Visibility::Public || expected_content_revision.is_some())
            }
            Self::RenameGame { game_id, title, .. } => valid_game_id(game_id) && valid_title(title),
            Self::SetArchived { game_id, .. } | Self::DeleteGame { game_id, .. } => {
                valid_game_id(game_id)
            }
            Self::LinkRuns {
                game_id, run_ids, ..
            } => {
                let mut ids = HashSet::new();
                valid_game_id(game_id)
                    && (1..=MAX_LINKED_RUNS).contains(&run_ids.len())
                    && run_ids.iter().all(|id| valid_run_id(id) && ids.insert(id))
            }
            Self::DuplicateGame { game_id, title, .. } => {
                valid_game_id(game_id) && title.as_deref().is_none_or(valid_title)
            }
            Self::List {
                search,
                limit,
                after,
                ..
            } => {
                valid_limit(*limit)
                    && search.len() <= MAX_TITLE_BYTES
                    && !search.chars().any(char::is_control)
                    && after
                        .as_ref()
                        .is_none_or(|cursor| cursor.time >= 0 && valid_game_id(&cursor.game_id))
            }
            Self::StudioSummaries { scope, games } => {
                let mut ids = HashSet::new();
                *scope != Scope::Public
                    && (1..=usize::from(MAX_PAGE)).contains(&games.len())
                    && games.iter().all(|game| {
                        valid_game_id(&game.game_id)
                            && game.content_revision > 0
                            && game.saved_at >= 0
                            && ids.insert(&game.game_id)
                    })
            }
            Self::Detail { game_id } | Self::Open { game_id } => valid_game_id(game_id),
            Self::Recent {} => true,
            Self::Position {
                game_id,
                selected_run_id,
            } => valid_game_id(game_id) && selected_run_id.as_deref().is_none_or(valid_game_id),
            Self::Runs {
                game_id,
                limit,
                after_ordinal,
                expected_revision,
            } => {
                valid_game_id(game_id)
                    && valid_limit(*limit)
                    && after_ordinal.is_none_or(|ordinal| ordinal > 0)
                    && (after_ordinal.is_none() || expected_revision.is_some())
                    && expected_revision.is_none_or(|revision| revision > 0)
            }
        };
        if valid && self.write_id().is_none_or(valid_key) {
            Ok(())
        } else {
            Err(Failure::invalid())
        }
    }
}

fn valid_limit(limit: u8) -> bool {
    (1..=MAX_PAGE).contains(&limit)
}

pub(super) fn valid_title(title: &str) -> bool {
    !title
        .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
        .is_empty()
        && title.len() <= MAX_TITLE_BYTES
        && !title.chars().any(char::is_control)
}

pub(super) fn default_duplicate_title(source: &str) -> String {
    const SUFFIX: &str = " (Copy)";
    let max_prefix = MAX_TITLE_BYTES - SUFFIX.len();
    let prefix = if source.len() <= max_prefix {
        source
    } else {
        let mut end = max_prefix;
        while end > 0 && !source.is_char_boundary(end) {
            end -= 1;
        }
        &source[..end]
    };
    let candidate = format!("{prefix}{SUFFIX}");
    if valid_title(&candidate) {
        candidate
    } else {
        "Copy".to_owned()
    }
}

pub(super) fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

pub(super) fn valid_context(context: &str) -> bool {
    context.len() == 43
        && context
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

pub(super) fn new_context() -> Result<String, StoreError> {
    Ok(URL_SAFE_NO_PAD.encode(random_bytes::<32>()?))
}

pub(super) fn new_game_id() -> Result<String, StoreError> {
    let mut bytes = random_bytes::<16>()?;
    bytes[6] = 0x40 | (bytes[6] & 0x0f);
    bytes[8] = 0x80 | (bytes[8] & 0x3f);
    let [a, b, c, d, e, f, g, h, i, j, k, l, m, n, o, p] = bytes;
    Ok(format!(
        "{a:02x}{b:02x}{c:02x}{d:02x}-{e:02x}{f:02x}-{g:02x}{h:02x}-{i:02x}{j:02x}-{k:02x}{l:02x}{m:02x}{n:02x}{o:02x}{p:02x}",
    ))
}

fn random_bytes<const N: usize>() -> Result<[u8; N], StoreError> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|error| StoreError::Storage(error.to_string()))?;
    Ok(bytes)
}
