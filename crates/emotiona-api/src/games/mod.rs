//! Durable Studio workspaces. Only server-verified run records belong in this store.

mod assets;
mod assets_store;
mod protocol;
mod revision_protocol;
mod revision_schema;
mod schema;
mod store;
mod work;

pub(crate) use assets::routes as asset_routes;
#[allow(unused_imports)] // Consumed by Slice 3 export and PAR sheet paths.
pub(crate) use assets_store::{can_read_game_assets, load_visual_kit_for_game};
pub(crate) use schema::migrate;
pub(crate) use store::accessible_game_title;

use crate::{ApiError, AppState, Auth, auth::CurrentAccount, request};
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
            symbol_draft_version: protocol::SYMBOL_DRAFT_VERSION,
            reel_draft_version: protocol::REEL_DRAFT_VERSION,
        })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Context {
    version: u8,
    context: String,
    symbol_draft_version: u8,
    reel_draft_version: u8,
}

pub(super) async fn operation(
    State(state): State<AppState>,
    Extension(account): Extension<CurrentAccount>,
    request: Request,
) -> Result<Response, Failure> {
    no_query(&request)?;
    let bytes = to_bytes(
        request.into_body(),
        MAX_REQUEST_BYTES + crate::MAX_RESPONSE_BYTES,
    )
    .await
    .map_err(|error| {
        if error
            .source()
            .is_some_and(|cause| cause.is::<http_body_util::LengthLimitError>())
        {
            request_too_large()
        } else {
            Failure::Api(ApiError::internal())
        }
    })?;
    blocking(move || {
        let raw = request::json_body(&bytes).map_err(|error| {
            if bytes.len() > MAX_REQUEST_BYTES {
                request_too_large()
            } else {
                error.into()
            }
        })?;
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
        if let Some(action) = store::library::Action::decode(operation, bytes.len())? {
            let output =
                store::library::execute(&state.auth, &account, &context, action, operation)?;
            return encode_with_limit(&output, revision_protocol::MAX_RESPONSE_BYTES);
        }
        if let Some(input) = revision_protocol::Input::decode(operation, bytes.len())? {
            let output =
                store::execute_revision(&state.auth, &account, &context, input, operation)?;
            return encode_with_limit(&output, revision_protocol::MAX_RESPONSE_BYTES);
        }
        if let Some(work) = work::Work::decode(operation, bytes.len())? {
            let output = store::execute_work(&state, &account, &context, work)?;
            return encode_with_limit(&output, output.response_limit());
        }
        let operation = serde_json::from_str(operation.get()).map_err(|_| Failure::invalid())?;
        let input = Operation::prepare(operation)?;
        let output = store::execute(&state.auth, &account, &context, input)?;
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

fn request_too_large() -> Failure {
    Failure::api(
        StatusCode::PAYLOAD_TOO_LARGE,
        "request_too_large",
        "Send saved-game metadata and changes of at most 64 KiB and replay files totaling at most 8 MiB.",
    )
}

async fn blocking(
    job: impl FnOnce() -> Result<Response, Failure> + Send + 'static,
) -> Result<Response, Failure> {
    tokio::task::spawn_blocking(job)
        .await
        .map_err(|_| Failure::Api(ApiError::internal()))?
}

fn encode(data: &impl Serialize) -> Result<Response, Failure> {
    encode_with_limit(data, MAX_RESPONSE_BYTES)
}

fn encode_with_limit(data: &impl Serialize, limit: usize) -> Result<Response, Failure> {
    let bytes = serde_json::to_vec(data).map_err(|error| {
        eprintln!("cannot serialize saved-game response: {error}");
        Failure::Api(ApiError::internal())
    })?;
    if bytes.len() > limit {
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
            StoreError::Archived => Self::api(
                StatusCode::CONFLICT,
                "game_archived",
                "Restore the archived game before making changes.",
            ),
            StoreError::Limit => Self::api(
                StatusCode::UNPROCESSABLE_ENTITY,
                "game_storage_limit",
                "The change exceeds a saved-game storage limit.",
            ),
            StoreError::Invalid => Self::invalid(),
            StoreError::EditorUnavailable => Self::api(
                StatusCode::UNPROCESSABLE_ENTITY,
                "studio_editor_unavailable",
                "This revision predates the saved Lines editor.",
            ),
            StoreError::InvalidDefinition => Self::api(
                StatusCode::UNPROCESSABLE_ENTITY,
                "invalid_studio_definition",
                "Correct the Lines definition before naming a revision.",
            ),
            StoreError::RunUnavailable => Self::api(
                StatusCode::UNPROCESSABLE_ENTITY,
                "game_run_unavailable",
                "This saved run cannot be verified by the current service.",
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
