use super::{Failure, StoreError};
use crate::request::valid_game_id;
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest as _, Sha256};

pub(super) const MAX_TITLE_BYTES: usize = 512;
pub(super) const MAX_DRAFT_BYTES: usize = 16 * 1024;
pub(super) const MAX_DRAFTS: i64 = 8;
pub(super) const MAX_PAGE: u8 = 20;
pub(super) const MAX_RECENT: u8 = 3;
pub(super) const MAX_GAMES: i64 = 4_096;
pub(super) const MAX_RUNS: i64 = 4_096;
pub(super) const INITIAL_MODEL: &str = "solar-ridge";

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
pub(super) struct Envelope {
    pub(super) version: u8,
    pub(super) context: String,
    pub(super) operation: Operation,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Scope {
    Owned,
    Public,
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
        draft: Value,
    },
    SetSelection {
        operation_id: String,
        game_id: String,
        expected_content_revision: i64,
        active_model: String,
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
    List {
        scope: Scope,
        #[serde(default)]
        search: String,
        #[serde(default = "page_limit")]
        limit: u8,
        after: Option<Cursor>,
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
    Run {
        game_id: String,
        run_id: String,
        expected_revision: Option<i64>,
    },
    CopyRun {
        game_id: String,
        run_id: String,
        operation_id: String,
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
    Other(Operation),
}

impl Operation {
    pub(super) fn prepare(operation: Self) -> Result<Prepared, Failure> {
        operation.validate()?;
        if operation.write_id().is_none() {
            return Ok(Prepared::Other(operation));
        }
        let draft = match &operation {
            Self::SaveDraft { draft, .. } if !draft.is_null() => {
                let serialized = serde_json::to_string(draft).map_err(|_| Failure::invalid())?;
                if serialized.len() > MAX_DRAFT_BYTES {
                    return Err(StoreError::Limit.into());
                }
                Some(serialized)
            }
            _ => None,
        };
        let new_id = matches!(operation, Self::Create { .. })
            .then(new_game_id)
            .transpose()?;
        let serialized = serde_json::to_vec(&operation).map_err(|_| Failure::invalid())?;
        let digest = Sha256::digest(&serialized).into();
        Ok(Prepared::Write {
            operation,
            digest,
            draft,
            new_id,
        })
    }

    pub(super) fn write_id(&self) -> Option<&str> {
        match self {
            Self::Create { operation_id, .. }
            | Self::SaveDraft { operation_id, .. }
            | Self::SetSelection { operation_id, .. }
            | Self::SetVisibility { operation_id, .. } => Some(operation_id),
            _ => None,
        }
    }

    fn validate(&self) -> Result<(), Failure> {
        let valid = match self {
            Self::Create { title, .. } => {
                !title
                    .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
                    .is_empty()
                    && title.len() <= MAX_TITLE_BYTES
                    && !title.chars().any(char::is_control)
            }
            Self::SaveDraft {
                game_id,
                expected_content_revision,
                model,
                draft,
                ..
            } => {
                valid_game_id(game_id)
                    && *expected_content_revision > 0
                    && valid_key(model)
                    && (draft.is_object() || draft.is_null())
            }
            Self::SetSelection {
                game_id,
                expected_content_revision,
                active_model,
                view,
                selected_run_id,
                ..
            } => {
                valid_game_id(game_id)
                    && *expected_content_revision > 0
                    && valid_key(active_model)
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
            Self::Run {
                game_id,
                run_id,
                expected_revision,
            } => {
                valid_game_id(game_id)
                    && valid_game_id(run_id)
                    && expected_revision.is_none_or(|revision| revision > 0)
            }
            Self::CopyRun {
                game_id,
                run_id,
                operation_id,
            } => valid_game_id(game_id) && valid_game_id(run_id) && valid_key(operation_id),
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

fn new_game_id() -> Result<String, StoreError> {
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
