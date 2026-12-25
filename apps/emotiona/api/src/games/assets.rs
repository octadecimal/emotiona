//! Authenticated HTTP routes for per-game content-addressed artwork assets:
//! - `POST /api/games/{gameId}/assets`
//! - `GET /api/games/{gameId}/assets`
//! - `GET /api/games/{gameId}/assets/{assetId}`
//! - `DELETE /api/games/{gameId}/assets/{assetId}`

use std::error::Error as _;

use axum::{
    Extension, Router,
    body::{Body, to_bytes},
    extract::{Path, Request, State, rejection::PathRejection},
    http::{
        HeaderMap, HeaderValue, StatusCode,
        header::{
            ALLOW, CACHE_CONTROL, CONTENT_LENGTH, CONTENT_SECURITY_POLICY, CONTENT_TYPE, ETAG,
            IF_NONE_MATCH, VARY, X_CONTENT_TYPE_OPTIONS,
        },
    },
    response::{IntoResponse, Response},
    routing::get,
};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64_STANDARD};
use emotiona_export::visual_kit::{
    AssetMimeType, MAX_ACCOUNT_ASSET_BYTES, MAX_ACCOUNT_ASSETS, MAX_ASSET_BYTES,
    MAX_ASSET_DIMENSION, MAX_GAME_ASSET_BYTES, MAX_GAME_ASSETS, is_valid_asset_id, validate_asset,
};
use rusqlite::{Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};

use super::assets_store::{self, DeleteOutcome, PutError, PutOutcome};
use super::store::{StoreError, read};
use crate::{
    ApiError, AppState, Auth,
    auth::CurrentAccount,
    request::{self, valid_game_id},
};

/// Maximum JSON request body size for `POST /api/games/{gameId}/assets` (384 KiB).
const MAX_UPLOAD_BODY_BYTES: usize = 384 * 1024;
const MAX_DELETE_BODY_BYTES: usize = 1024;
const PRIVATE_NO_STORE: &str = "private, no-store";
const IMMUTABLE_PRIVATE_CACHE: &str = "private, max-age=31536000, immutable";
const SANDBOX_CSP: &str = "default-src 'none'; sandbox";

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/games/{gameId}/assets",
            get(list_assets)
                .post(upload_asset)
                .fallback(collection_method_not_allowed),
        )
        .route(
            "/api/games/{gameId}/assets/{assetId}",
            get(get_asset)
                .delete(delete_asset)
                .fallback(item_method_not_allowed),
        )
}

struct AssetError(ApiError);

impl AssetError {
    fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self(ApiError::new(status, code, message, None))
    }

    fn bad_request() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "invalid_asset_request",
            "Send a valid UTF-8 asset path.",
        )
    }

    fn game_not_found() -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            "game_not_found",
            "Game or run not found.",
        )
    }

    fn asset_not_found() -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            "asset_not_found",
            "Artwork asset not found.",
        )
    }

    fn game_archived() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            "game_archived",
            "Restore the archived game before making changes.",
        )
    }

    fn internal(context: &str, error: impl std::fmt::Display) -> Self {
        eprintln!("{context}: {error}");
        Self(ApiError::internal())
    }
}

impl From<ApiError> for AssetError {
    fn from(error: ApiError) -> Self {
        Self(error)
    }
}

impl IntoResponse for AssetError {
    fn into_response(self) -> Response {
        let mut response = self.0.into_response();
        response
            .headers_mut()
            .insert(CACHE_CONTROL, HeaderValue::from_static(PRIVATE_NO_STORE));
        response
    }
}

async fn collection_method_not_allowed() -> Response {
    method_not_allowed("GET, HEAD, POST")
}

async fn item_method_not_allowed() -> Response {
    method_not_allowed("GET, HEAD, DELETE")
}

fn method_not_allowed(allow: &'static str) -> Response {
    let mut response = AssetError::new(
        StatusCode::METHOD_NOT_ALLOWED,
        "method_not_allowed",
        format!("Use one of {allow} on this endpoint."),
    )
    .into_response();
    response
        .headers_mut()
        .insert(ALLOW, HeaderValue::from_static(allow));
    response
}

fn asset_url(game_id: &str, asset_id: &str) -> String {
    format!("/api/games/{game_id}/assets/{asset_id}")
}

fn json_no_store(status: StatusCode, value: &impl Serialize) -> Result<Response, AssetError> {
    let bytes = serde_json::to_vec(value)
        .map_err(|error| AssetError::internal("cannot serialize asset response", error))?;
    let mut response = (status, [(CONTENT_TYPE, "application/json")], bytes).into_response();
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static(PRIVATE_NO_STORE));
    Ok(response)
}

async fn blocking(
    job: impl FnOnce() -> Result<Response, AssetError> + Send + 'static,
) -> Result<Response, AssetError> {
    tokio::task::spawn_blocking(job)
        .await
        .map_err(|error| AssetError::internal("asset task failed", error))?
}

fn verify_active_account(
    tx: &Transaction<'_>,
    account: &CurrentAccount,
    now: i64,
) -> Result<(), AssetError> {
    let active = account
        .is_active(tx, now)
        .map_err(|error| AssetError::internal("account status lookup failed", error))?;
    if !active {
        return Err(AssetError(ApiError::unauthenticated()));
    }
    Ok(())
}

fn require_owned_game(
    tx: &Transaction<'_>,
    member: i64,
    game_id: &str,
    require_active: bool,
) -> Result<(), AssetError> {
    let game = read::owned_game(tx, member, game_id).map_err(|error| match error {
        StoreError::Missing => AssetError::game_not_found(),
        StoreError::Storage(message) => AssetError::internal("owned game lookup failed", message),
        _ => AssetError::game_not_found(),
    })?;
    if require_active && game.require_active().is_err() {
        return Err(AssetError::game_archived());
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UploadRequest {
    mime_type: String,
    data_base64: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UploadResponse {
    asset_id: String,
    mime_type: String,
    width: u16,
    height: u16,
    bytes: usize,
    url: String,
}

async fn upload_asset(
    State(auth): State<Auth>,
    Extension(account): Extension<CurrentAccount>,
    path: Result<Path<String>, PathRejection>,
    request: Request,
) -> Result<Response, AssetError> {
    let Path(game_id) = path.map_err(|_| AssetError::bad_request())?;
    if !valid_game_id(&game_id) {
        return Err(AssetError::game_not_found());
    }
    let body = to_bytes(request.into_body(), MAX_UPLOAD_BODY_BYTES)
        .await
        .map_err(|error| {
            if error
                .source()
                .is_some_and(|cause| cause.is::<http_body_util::LengthLimitError>())
            {
                AssetError::new(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "request_too_large",
                    "Upload artwork payloads of at most 256 KiB (384 KiB JSON body).",
                )
            } else {
                AssetError(ApiError::internal())
            }
        })?;

    blocking(move || {
        // Parse, base64-decode, and structurally validate/sanitize OFF the SQLite lock.
        let raw = request::json_body(&body)?;
        let payload: UploadRequest = serde_json::from_str(raw.get()).map_err(|_| {
            AssetError::new(
                StatusCode::BAD_REQUEST,
                "invalid_asset_request",
                "Send a JSON object with mimeType and dataBase64.",
            )
        })?;
        let mime_type = AssetMimeType::parse(&payload.mime_type).map_err(|error| {
            AssetError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                error.code(),
                error.to_string(),
            )
        })?;
        let decoded = BASE64_STANDARD.decode(&payload.data_base64).map_err(|_| {
            AssetError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "invalid_asset_encoding",
                "Send valid base64-encoded artwork bytes.",
            )
        })?;
        let validated = validate_asset(mime_type, &decoded).map_err(|error| {
            AssetError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                error.code(),
                error.to_string(),
            )
        })?;

        let outcome = {
            let mut db = auth.db();
            let tx =
                Transaction::new(&mut db, TransactionBehavior::Immediate).map_err(|error| {
                    AssetError::internal("cannot start asset upload transaction", error)
                })?;
            let now = auth.now_secs();
            verify_active_account(&tx, &account, now)?;
            require_owned_game(&tx, account.account_id, &game_id, true)?;
            let outcome =
                assets_store::put_game_asset(&tx, account.account_id, &game_id, &validated, now)
                    .map_err(|error| match error {
                        PutError::GameQuotaExceeded => AssetError::new(
                            StatusCode::UNPROCESSABLE_ENTITY,
                            "asset_quota_exceeded",
                            "This game reached its artwork storage limit (32 assets / 4 MiB).",
                        ),
                        PutError::AccountQuotaExceeded => AssetError::new(
                            StatusCode::UNPROCESSABLE_ENTITY,
                            "asset_quota_exceeded",
                            "This account reached its artwork storage limit (256 assets / 32 MiB).",
                        ),
                        PutError::Storage(error) => {
                            AssetError::internal("failed to store game asset", error)
                        }
                    })?;
            tx.commit()
                .map_err(|error| AssetError::internal("failed to commit game asset", error))?;
            outcome
        };

        let status = match outcome {
            PutOutcome::Created => StatusCode::CREATED,
            PutOutcome::Existing => StatusCode::OK,
        };
        let url = asset_url(&game_id, &validated.asset_id);
        json_no_store(
            status,
            &UploadResponse {
                asset_id: validated.asset_id,
                mime_type: validated.mime_type.as_str().to_owned(),
                width: validated.width,
                height: validated.height,
                bytes: validated.bytes.len(),
                url,
            },
        )
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AssetListItem {
    asset_id: String,
    mime_type: String,
    width: u16,
    height: u16,
    bytes: usize,
    created_at: i64,
    url: String,
    in_use: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AssetLimits {
    max_asset_bytes: usize,
    max_asset_dimension: u16,
    max_game_assets: usize,
    max_game_asset_bytes: usize,
    max_account_assets: usize,
    max_account_asset_bytes: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AssetListResponse {
    assets: Vec<AssetListItem>,
    game_count: usize,
    game_bytes: usize,
    account_count: usize,
    account_bytes: usize,
    limits: AssetLimits,
}

async fn list_assets(
    State(auth): State<Auth>,
    Extension(account): Extension<CurrentAccount>,
    path: Result<Path<String>, PathRejection>,
) -> Result<Response, AssetError> {
    let Path(game_id) = path.map_err(|_| AssetError::bad_request())?;
    if !valid_game_id(&game_id) {
        return Err(AssetError::game_not_found());
    }
    blocking(move || {
        let mut db = auth.db();
        let tx = Transaction::new(&mut db, TransactionBehavior::Deferred)
            .map_err(|error| AssetError::internal("cannot start asset list transaction", error))?;
        let now = auth.now_secs();
        verify_active_account(&tx, &account, now)?;
        require_owned_game(&tx, account.account_id, &game_id, false)?;

        let referenced = assets_store::game_referenced_asset_ids(&tx, &game_id)
            .map_err(|error| AssetError::internal("failed to read referenced assets", error))?;
        let stored = assets_store::list_game_assets(&tx, &game_id)
            .map_err(|error| AssetError::internal("failed to list game assets", error))?;
        let account_usage = assets_store::account_asset_usage(&tx, account.account_id)
            .map_err(|error| AssetError::internal("failed to read account asset usage", error))?;

        let mut game_bytes: usize = 0;
        let assets: Vec<AssetListItem> = stored
            .into_iter()
            .map(|item| {
                game_bytes = game_bytes.saturating_add(item.bytes);
                let in_use = referenced.contains(&item.asset_id);
                let url = asset_url(&game_id, &item.asset_id);
                AssetListItem {
                    asset_id: item.asset_id,
                    mime_type: item.mime_type,
                    width: item.width,
                    height: item.height,
                    bytes: item.bytes,
                    created_at: item.created_at,
                    url,
                    in_use,
                }
            })
            .collect();
        let game_count = assets.len();

        json_no_store(
            StatusCode::OK,
            &AssetListResponse {
                assets,
                game_count,
                game_bytes,
                account_count: account_usage.count,
                account_bytes: account_usage.bytes,
                limits: AssetLimits {
                    max_asset_bytes: MAX_ASSET_BYTES,
                    max_asset_dimension: MAX_ASSET_DIMENSION,
                    max_game_assets: MAX_GAME_ASSETS,
                    max_game_asset_bytes: MAX_GAME_ASSET_BYTES,
                    max_account_assets: MAX_ACCOUNT_ASSETS,
                    max_account_asset_bytes: MAX_ACCOUNT_ASSET_BYTES,
                },
            },
        )
    })
    .await
}

fn etag_matches(headers: &HeaderMap, expected_etag: &str) -> bool {
    headers
        .get_all(IF_NONE_MATCH)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|header| header.split(','))
        .map(str::trim)
        .any(|tag| {
            tag == "*" || tag == expected_etag || tag.strip_prefix("W/") == Some(expected_etag)
        })
}

async fn get_asset(
    State(auth): State<Auth>,
    Extension(account): Extension<CurrentAccount>,
    path: Result<Path<(String, String)>, PathRejection>,
    headers: HeaderMap,
) -> Result<Response, AssetError> {
    let Path((game_id, asset_id)) = path.map_err(|_| AssetError::bad_request())?;
    if !valid_game_id(&game_id) || !is_valid_asset_id(&asset_id) {
        return Err(AssetError::asset_not_found());
    }
    blocking(move || {
        let blob = {
            let mut db = auth.db();
            let tx = Transaction::new(&mut db, TransactionBehavior::Deferred).map_err(|error| {
                AssetError::internal("cannot start asset read transaction", error)
            })?;
            let now = auth.now_secs();
            verify_active_account(&tx, &account, now)?;
            let allowed =
                assets_store::can_read_game_assets(&tx, account.account_id, &game_id, &asset_id)
                    .map_err(|error| AssetError::internal("asset access check failed", error))?;
            if !allowed {
                return Err(AssetError::asset_not_found());
            }
            assets_store::get_game_asset_blob(&tx, &game_id, &asset_id)
                .map_err(|error| AssetError::internal("asset lookup failed", error))?
                .ok_or_else(AssetError::asset_not_found)?
        };

        let etag_str = format!("\"{asset_id}\"");
        let etag = HeaderValue::from_str(&etag_str)
            .map_err(|error| AssetError::internal("invalid etag header", error))?;
        let mut response = if etag_matches(&headers, &etag_str) {
            StatusCode::NOT_MODIFIED.into_response()
        } else {
            let content_type = HeaderValue::from_str(&blob.mime_type)
                .map_err(|error| AssetError::internal("invalid stored mime type", error))?;
            let len = blob.bytes.len();
            let mut res = Response::new(Body::from(blob.bytes));
            res.headers_mut().insert(CONTENT_TYPE, content_type);
            res.headers_mut().insert(CONTENT_LENGTH, len.into());
            res
        };
        let res_headers = response.headers_mut();
        res_headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
        res_headers.insert(
            CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(SANDBOX_CSP),
        );
        res_headers.insert(
            CACHE_CONTROL,
            HeaderValue::from_static(IMMUTABLE_PRIVATE_CACHE),
        );
        res_headers.insert(VARY, HeaderValue::from_static("Cookie"));
        res_headers.insert(ETAG, etag);
        Ok(response)
    })
    .await
}

#[derive(Serialize)]
struct DeleteResponse {
    deleted: bool,
}

async fn delete_asset(
    State(auth): State<Auth>,
    Extension(account): Extension<CurrentAccount>,
    path: Result<Path<(String, String)>, PathRejection>,
    request: Request,
) -> Result<Response, AssetError> {
    let Path((game_id, asset_id)) = path.map_err(|_| AssetError::bad_request())?;
    if !valid_game_id(&game_id) || !is_valid_asset_id(&asset_id) {
        return Err(AssetError::asset_not_found());
    }
    let body = to_bytes(request.into_body(), MAX_DELETE_BODY_BYTES)
        .await
        .map_err(|error| {
            if error
                .source()
                .is_some_and(|cause| cause.is::<http_body_util::LengthLimitError>())
            {
                AssetError::new(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "request_too_large",
                    "Send an empty JSON object when deleting an asset.",
                )
            } else {
                AssetError(ApiError::internal())
            }
        })?;
    if body.iter().any(|byte| !byte.is_ascii_whitespace()) {
        request::json_body(&body)?;
    }

    blocking(move || {
        let mut db = auth.db();
        let tx = Transaction::new(&mut db, TransactionBehavior::Immediate).map_err(|error| {
            AssetError::internal("cannot start asset delete transaction", error)
        })?;
        let now = auth.now_secs();
        verify_active_account(&tx, &account, now)?;
        require_owned_game(&tx, account.account_id, &game_id, true)?;

        let outcome = assets_store::delete_game_asset(&tx, &game_id, &asset_id)
            .map_err(|error| AssetError::internal("failed to delete game asset", error))?;
        match outcome {
            DeleteOutcome::NotFound => Err(AssetError::asset_not_found()),
            DeleteOutcome::InUse => Err(AssetError::new(
                StatusCode::CONFLICT,
                "asset_in_use",
                "Remove this asset from the draft and named revisions before deleting it.",
            )),
            DeleteOutcome::Deleted => {
                tx.commit().map_err(|error| {
                    AssetError::internal("failed to commit asset deletion", error)
                })?;
                json_no_store(StatusCode::OK, &DeleteResponse { deleted: true })
            }
        }
    })
    .await
}
