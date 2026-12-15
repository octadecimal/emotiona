//! Durable Studio workspaces. Only server-verified run records belong in this store.

mod protocol;
mod schema;
mod store;

pub(crate) use schema::migrate;

use crate::{ApiError, Auth, auth::CurrentAccount, request};
use axum::{
    Extension, Json,
    body::to_bytes,
    extract::{Request, State},
    http::{
        HeaderValue, StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE},
    },
    middleware::Next,
    response::{IntoResponse, Response},
};
use protocol::{Envelope, Operation};
use serde::Serialize;
use std::error::Error as _;
use store::StoreError;

const PATH: &str = "/api/games";
const VERSION: u8 = 1;
const MAX_REQUEST_BYTES: usize = 64 * 1024;
const MAX_RESPONSE_BYTES: usize = 256 * 1024;

pub(crate) async fn cache_control(request: Request, next: Next) -> Response {
    let games = request.uri().path() == PATH;
    let mut response = next.run(request).await;
    if games {
        response
            .headers_mut()
            .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    }
    response
}

pub(crate) async fn context(
    State(auth): State<Auth>,
    Extension(account): Extension<CurrentAccount>,
    request: Request,
) -> Result<Response, Failure> {
    no_query(&request)?;
    blocking(move || {
        let context = store::account_context(&auth, &account)?;
        encode(&Context {
            version: VERSION,
            context,
        })
    })
    .await
}

#[derive(Serialize)]
struct Context {
    version: u8,
    context: String,
}

pub(crate) async fn operation(
    State(auth): State<Auth>,
    Extension(account): Extension<CurrentAccount>,
    request: Request,
) -> Result<Response, Failure> {
    no_query(&request)?;
    let bytes = to_bytes(request.into_body(), MAX_REQUEST_BYTES)
        .await
        .map_err(|error| {
            if error
                .source()
                .is_some_and(|cause| cause.is::<http_body_util::LengthLimitError>())
            {
                Failure::api(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "request_too_large",
                    "Send a saved-game request of at most 64 KiB.",
                )
            } else {
                Failure::Api(ApiError::internal())
            }
        })?;
    blocking(move || {
        let raw = request::json_body(&bytes)?;
        let Envelope {
            version,
            context,
            operation,
        } = serde_json::from_str(raw.get()).map_err(|_| Failure::invalid())?;
        if version != VERSION {
            return Err(Failure::api(
                StatusCode::BAD_REQUEST,
                "unsupported_games_version",
                "Use saved-game protocol version 1.",
            ));
        }
        if !protocol::valid_context(&context) {
            return Err(Failure::invalid());
        }
        let input = Operation::prepare(operation)?;
        let output = store::execute(&auth, &account, &context, input)?;
        encode(&output)
    })
    .await
}

fn no_query(request: &Request) -> Result<(), Failure> {
    if request.uri().query().is_some() {
        return Err(Failure::invalid());
    }
    Ok(())
}

async fn blocking(
    job: impl FnOnce() -> Result<Response, Failure> + Send + 'static,
) -> Result<Response, Failure> {
    tokio::task::spawn_blocking(job)
        .await
        .map_err(|_| Failure::Api(ApiError::internal()))?
}

fn encode(data: &impl Serialize) -> Result<Response, Failure> {
    let bytes = serde_json::to_vec(data).map_err(|error| {
        eprintln!("cannot serialize saved-game response: {error}");
        Failure::Api(ApiError::internal())
    })?;
    if bytes.len() > MAX_RESPONSE_BYTES {
        return Err(Failure::api(
            StatusCode::INTERNAL_SERVER_ERROR,
            "response_too_large",
            "The saved-game response exceeds its size limit.",
        ));
    }
    Ok(([(CONTENT_TYPE, "application/json")], bytes).into_response())
}

pub(crate) enum Failure {
    Api(ApiError),
    Audience {
        visibility: &'static str,
        revision: i64,
    },
}

impl Failure {
    fn api(status: StatusCode, code: &'static str, message: &'static str) -> Self {
        Self::Api(ApiError::new(status, code, message, None))
    }

    fn invalid() -> Self {
        Self::api(
            StatusCode::BAD_REQUEST,
            "invalid_game_request",
            "Correct the saved-game request.",
        )
    }
}

impl From<ApiError> for Failure {
    fn from(error: ApiError) -> Self {
        Self::Api(error)
    }
}

impl From<StoreError> for Failure {
    fn from(error: StoreError) -> Self {
        match error {
            StoreError::Unauthenticated => Self::Api(ApiError::unauthenticated()),
            StoreError::Context => Self::api(
                StatusCode::CONFLICT,
                "account_context_changed",
                "Reopen Studio for the current account.",
            ),
            StoreError::Missing => Self::api(
                StatusCode::NOT_FOUND,
                "game_not_found",
                "Game or run not found.",
            ),
            StoreError::Revision => Self::api(
                StatusCode::CONFLICT,
                "game_revision_conflict",
                "Reload the game before retrying.",
            ),
            StoreError::Audience(audience) => Self::Audience {
                visibility: audience.visibility.as_str(),
                revision: audience.visibility_revision,
            },
            StoreError::OperationReused => Self::api(
                StatusCode::CONFLICT,
                "operation_id_reused",
                "Use a fresh operation ID for a different change.",
            ),
            StoreError::Limit => Self::api(
                StatusCode::UNPROCESSABLE_ENTITY,
                "game_storage_limit",
                "The change exceeds a saved-game storage limit.",
            ),
            StoreError::Invalid => Self::invalid(),
            StoreError::CopyUnavailable => Self::api(
                StatusCode::NOT_IMPLEMENTED,
                "game_copy_unavailable",
                "Copying a saved run is unavailable.",
            ),
            StoreError::Storage(message) => {
                eprintln!("saved-game storage failed: {message}");
                Self::Api(ApiError::internal())
            }
        }
    }
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        match self {
            Self::Api(error) => error.into_response(),
            Self::Audience {
                visibility,
                revision,
            } => (
                StatusCode::CONFLICT,
                Json(serde_json::json!({
                    "error": {
                        "code": "game_audience_changed",
                        "message": "Review the current visibility before retrying.",
                        "path": null,
                        "audience": {"visibility": visibility, "visibilityRevision": revision},
                    }
                })),
            )
                .into_response(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn response_encoding_enforces_the_inclusive_byte_limit() {
        const RESPONSE_BYTES: usize = 256 * 1024;
        let boundary = "x".repeat(RESPONSE_BYTES - 2);
        let response =
            encode(&boundary).unwrap_or_else(|_| panic!("maximum response was rejected"));
        assert_eq!(response.status(), StatusCode::OK);
        assert!(matches!(
            encode(&(boundary + "x")),
            Err(Failure::Api(error)) if error.body.code == "response_too_large"
        ));
    }
}
