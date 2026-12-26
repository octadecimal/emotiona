//! What an account chose for its OpenRouter messages: a model, and whether only
//! private ones may answer.

use super::{
    connect::{Account, ChatHandle, blocking, require_available},
    models::{Model, added_characters},
};
use crate::{ApiError, Auth, AuthError, auth::admin};
use axum::{
    Extension, Json, Router,
    extract::Request,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
};
use rusqlite::{Connection, OptionalExtension as _, Transaction, TransactionBehavior};
use serde::{Deserialize, Deserializer, Serialize};

const VERSION: i64 = 1;
const MAX_MODEL_BYTES: usize = 200;

const SCHEMA: &str = "
CREATE TABLE openrouter_choice_schema (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    version INTEGER NOT NULL
) STRICT;
INSERT INTO openrouter_choice_schema VALUES (1, 1);
CREATE TABLE openrouter_choices (
    account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    model TEXT,
    private_only INTEGER NOT NULL CHECK (private_only IN (0, 1))
) STRICT;
";

/// The account's settings. They outlast its key, so that connecting again never
/// turns "Private models only" off.
#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Choice {
    /// OpenRouter's id, or null for the default one.
    #[serde(deserialize_with = "present")]
    pub(super) model: Option<String>,
    pub(super) private_only: bool,
}

/// A field that may be null but never missing.
fn present<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<String>, D::Error> {
    Option::deserialize(deserializer)
}

/// Creates the table for the choices. Like the keys', it has a version of its
/// own, so a release from before it can still open the database.
pub(super) fn migrate(connection: &mut Connection) -> Result<(), AuthError> {
    let transaction = Transaction::new(connection, TransactionBehavior::Immediate)?;
    let exists: bool = transaction.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name = 'openrouter_choice_schema')",
        [],
        |row| row.get(0),
    )?;
    if exists {
        let version: Option<i64> = transaction
            .query_row(
                "SELECT version FROM openrouter_choice_schema WHERE singleton = 1",
                [],
                |row| row.get(0),
            )
            .optional()?;
        if version != Some(VERSION) {
            return Err(AuthError::Storage(format!(
                "unsupported OpenRouter choice version {version:?}"
            )));
        }
    } else {
        transaction.execute_batch(SCHEMA)?;
    }
    transaction.commit()?;
    Ok(())
}

impl Choice {
    /// Blocking.
    pub(super) fn load(auth: &Auth, account_id: i64) -> Result<Self, AuthError> {
        let choice = auth
            .db()
            .query_row(
                "SELECT model, private_only FROM openrouter_choices WHERE account_id = ?1",
                [account_id],
                |row| {
                    Ok(Self {
                        model: row.get(0)?,
                        private_only: row.get(1)?,
                    })
                },
            )
            .optional()?;
        Ok(choice.unwrap_or_default())
    }

    /// Blocking.
    fn save(&self, auth: &Auth, account_id: i64) -> Result<(), AuthError> {
        auth.db().execute(
            "INSERT OR REPLACE INTO openrouter_choices (account_id, model, private_only) \
             VALUES (?1, ?2, ?3)",
            (account_id, &self.model, self.private_only),
        )?;
        Ok(())
    }

    /// Whether the model could be one of OpenRouter's ids. Only a message finds
    /// out whether it is, so the private setting can be saved while OpenRouter
    /// is down.
    fn is_valid(&self) -> bool {
        self.model.as_ref().is_none_or(|model| {
            (1..=MAX_MODEL_BYTES).contains(&model.len())
                && model.bytes().all(|byte| byte.is_ascii_graphic())
        })
    }
}

/// The models to choose from, for Studio.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Offer<'a> {
    /// The model that answers when none is chosen. Null when
    /// neither the default model nor a free one can.
    default_model: Option<&'a str>,
    /// How many characters the service adds to each message, for an estimate of
    /// what one costs.
    added_characters: usize,
    /// The newest first.
    models: &'a [Model],
}

pub(super) fn routes<S: Clone + Send + Sync + 'static>() -> Router<S> {
    let path = |name: &str| format!("{}/openrouter/{name}", super::PATH);
    Router::new()
        .route(
            &path("settings"),
            get(settings).post(change).fallback(admin::get_or_post_only),
        )
        .route(&path("models"), get(models).fallback(admin::get_only))
}

async fn settings(Extension(chat): ChatHandle, Extension(account): Account) -> Response {
    let read = async {
        let openrouter = require_available(&chat, &account)?;
        let choice = blocking(&chat, move |_| {
            Choice::load(openrouter.keys.auth(), account.account_id)
        });
        Ok(Json(choice.await?).into_response())
    };
    admin::finish(read.await)
}

async fn change(
    Extension(chat): ChatHandle,
    Extension(account): Account,
    request: Request,
) -> Response {
    let saved = async {
        let openrouter = require_available(&chat, &account)?;
        let choice: Choice = admin::read_body(request).await?;
        if !choice.is_valid() {
            return Err(ApiError::invalid_request());
        }
        let choice = blocking(&chat, move |_| {
            choice.save(openrouter.keys.auth(), account.account_id)?;
            Ok(choice)
        });
        Ok(Json(choice.await?).into_response())
    };
    admin::finish(saved.await)
}

async fn models(Extension(chat): ChatHandle, Extension(account): Account) -> Response {
    let unavailable = || {
        ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "openrouter_unavailable",
            "OpenRouter's model list can't be read now. Try again later.",
            None,
        )
    };
    let read = async {
        let openrouter = require_available(&chat, &account)?;
        let models = tokio::select! {
            () = chat.stop.stopped() => return Err(unavailable()),
            models = openrouter.models(false) => models.map_err(|_| unavailable())?,
        };
        Ok(Json(Offer {
            default_model: models.default_model().map(|model| model.id.as_str()),
            added_characters: added_characters(),
            models: &models.fit,
        })
        .into_response())
    };
    admin::finish(read.await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_later_version_of_the_table_is_refused() {
        let data = tempfile::tempdir().unwrap();
        let auth = Auth::open(data.path()).unwrap();
        auth.db()
            .execute("UPDATE openrouter_choice_schema SET version = 2", [])
            .unwrap();
        assert_eq!(
            Auth::open(data.path()).err(),
            Some(AuthError::Storage(
                "unsupported OpenRouter choice version Some(2)".into()
            ))
        );
    }
}
