use super::{Failure, protocol};
use crate::request::{Fields, valid_game_id};
use serde::Deserialize;
use serde_json::value::RawValue;

pub(super) const MAX_DEFINITION_BYTES: usize = 1024 * 1024;
// The definition arrives as JSON source text, which may itself need escaping.
const MAX_REQUEST_BYTES: usize = crate::MAX_RESPONSE_BYTES;
pub(super) const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(super) enum Action {
    VersionedDraft {},
    SaveVersionedDraft {
        operation_id: String,
        expected_draft_version: u32,
        definition: String,
        #[serde(default)]
        editor: Option<String>,
    },
    NameRevision {
        operation_id: String,
        expected_draft_version: u32,
        name: String,
    },
    Revisions {
        #[serde(default)]
        before: Option<u32>,
    },
    Revision {
        revision_id: String,
    },
    SetRevisionSharing {
        operation_id: String,
        revision_id: String,
        expected_visibility_revision: i64,
        expected_share_version: u32,
        shared: bool,
        /// Lets recipients see the game's title and the owner's username.
        #[serde(default)]
        show_owner: bool,
    },
    CopyRevision {
        operation_id: String,
        revision_id: String,
        title: String,
        #[serde(default)]
        require_editor: bool,
    },
}

pub(super) struct Input {
    pub(super) game_id: String,
    pub(super) action: Action,
}

impl Input {
    pub(super) fn decode(raw: &RawValue, body_bytes: usize) -> Result<Option<Self>, Failure> {
        // Legacy operations still go through their original decoder and size limits.
        let mut fields = Fields::new(raw, "").map_err(|_| Failure::invalid())?;
        let kind = fields.take("type").map_err(|_| Failure::invalid())?;
        let kind: String = serde_json::from_str(kind.get()).map_err(|_| Failure::invalid())?;
        if !matches!(
            kind.as_str(),
            "versionedDraft"
                | "saveVersionedDraft"
                | "nameRevision"
                | "revisions"
                | "revision"
                | "setRevisionSharing"
                | "copyRevision"
        ) {
            return Ok(None);
        }
        if body_bytes > MAX_REQUEST_BYTES {
            return Err(super::request_too_large());
        }

        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Wire {
            game_id: String,
            #[serde(flatten)]
            action: Action,
        }
        let Wire { game_id, action } =
            serde_json::from_str(raw.get()).map_err(|_| Failure::invalid())?;
        if !valid_game_id(&game_id) || !action.valid() {
            return Err(Failure::invalid());
        }
        Ok(Some(Self { game_id, action }))
    }
}

impl Action {
    fn valid(&self) -> bool {
        let valid = match self {
            Self::SaveVersionedDraft {
                definition, editor, ..
            } => {
                definition.len() <= MAX_DEFINITION_BYTES
                    && editor.as_ref().is_none_or(|source| {
                        source.len() <= MAX_DEFINITION_BYTES
                            && serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(
                                source,
                            )
                            .is_ok()
                    })
            }
            Self::NameRevision { name, .. } => protocol::valid_title(name),
            Self::Revisions { before } => before.is_none_or(|value| value > 0),
            Self::Revision { revision_id } => valid_game_id(revision_id),
            Self::SetRevisionSharing {
                revision_id,
                expected_visibility_revision,
                shared,
                show_owner,
                ..
            } => {
                valid_game_id(revision_id)
                    && *expected_visibility_revision > 0
                    && (*shared || !*show_owner)
            }
            Self::CopyRevision {
                revision_id, title, ..
            } => valid_game_id(revision_id) && protocol::valid_title(title),
            Self::VersionedDraft {} => true,
        };
        valid && self.operation_id().is_none_or(protocol::valid_key)
    }

    pub(super) fn operation_id(&self) -> Option<&str> {
        match self {
            Self::SaveVersionedDraft { operation_id, .. }
            | Self::NameRevision { operation_id, .. }
            | Self::SetRevisionSharing { operation_id, .. }
            | Self::CopyRevision { operation_id, .. } => Some(operation_id),
            _ => None,
        }
    }
}
