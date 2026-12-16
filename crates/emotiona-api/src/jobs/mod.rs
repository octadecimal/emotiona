mod input;
mod retention;
mod store;
#[cfg(test)]
mod tests;
mod worker;

pub(crate) use retention::migrate;
pub(crate) use worker::run;

use axum::{
    Extension, Json, Router,
    body::to_bytes,
    extract::{Path, Request, State},
    http::{
        HeaderMap, HeaderValue, StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE, ETAG},
    },
    middleware::Next,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;

use crate::{ApiError, AppState, Auth, auth::CurrentAccount};

use self::input::{MAX_BODY, Submission, valid_id};

type Result<T> = std::result::Result<T, Error>;

#[derive(Debug)]
enum Error {
    Invalid,
    Unauthenticated,
    WrongOwner,
    Missing,
    Conflict,
    Limit(&'static str),
    Corrupt,
    Storage(String),
}

impl From<rusqlite::Error> for Error {
    fn from(error: rusqlite::Error) -> Self {
        Self::Storage(error.to_string())
    }
}

impl From<serde_json::Error> for Error {
    fn from(error: serde_json::Error) -> Self {
        Self::Storage(error.to_string())
    }
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let (status, code, message) = match self {
            Self::Invalid => (
                StatusCode::BAD_REQUEST,
                "invalid_job_input",
                "Send valid v1 synthetic generation input.",
            ),
            Self::Unauthenticated => (
                StatusCode::UNAUTHORIZED,
                "unauthenticated",
                "Sign in to continue.",
            ),
            Self::WrongOwner => (
                StatusCode::CONFLICT,
                "job_owner_changed",
                "Sign back in as the account that opened this job.",
            ),
            Self::Missing => (
                StatusCode::NOT_FOUND,
                "job_not_found",
                "The job or artifact was not found.",
            ),
            Self::Conflict => (
                StatusCode::CONFLICT,
                "job_conflict",
                "The job cannot be changed by this request.",
            ),
            Self::Limit(reason) => {
                let status = if reason == "input_bytes" {
                    StatusCode::PAYLOAD_TOO_LARGE
                } else {
                    StatusCode::TOO_MANY_REQUESTS
                };
                return ApiError::new(
                    status,
                    "job_capacity",
                    "Generation capacity has been reached.",
                    Some(reason),
                )
                .into_response();
            }
            Self::Corrupt => return ApiError::internal().into_response(),
            Self::Storage(error) => {
                eprintln!("generation job storage: {error}");
                return ApiError::internal().into_response();
            }
        };
        ApiError::new(status, code, message, None).into_response()
    }
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/generation/jobs", post(enqueue))
        .route("/api/generation/jobs/{id}", get(status))
        .route("/api/generation/jobs/{id}/cancel", post(cancel))
        .route("/api/generation/jobs/{id}/{kind}", get(artifact))
}

pub(crate) async fn cache_control(request: Request, next: Next) -> Response {
    let path = crate::normalized_path(request.uri().path());
    let private = path == "/api/generation/jobs" || path.starts_with("/api/generation/jobs/");
    let mut response = next.run(request).await;
    if private {
        response
            .headers_mut()
            .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    }
    response
}

async fn body<T: serde::de::DeserializeOwned>(request: Request, limit: usize) -> Result<T> {
    let bytes = to_bytes(request.into_body(), limit)
        .await
        .map_err(|_| Error::Limit("input_bytes"))?;
    if bytes.iter().find(|byte| !byte.is_ascii_whitespace()) != Some(&b'{') {
        return Err(Error::Invalid);
    }
    serde_json::from_slice(&bytes).map_err(|_| Error::Invalid)
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|error| Error::Storage(error.to_string()))?
}

fn check_owner(expected: &str, current: &CurrentAccount) -> Result<()> {
    if expected != current.username {
        return Err(Error::WrongOwner);
    }
    Ok(())
}

async fn enqueue(
    State(state): State<AppState>,
    Extension(account): Extension<CurrentAccount>,
    request: Request,
) -> Result<(StatusCode, Json<store::Job>)> {
    let input: Submission = body(request, MAX_BODY).await?;
    check_owner(&input.owner, &account)?;
    let permit = state
        .run_limit
        .clone()
        .try_acquire_owned()
        .map_err(|_| Error::Limit("worker_slots"))?;
    blocking(move || {
        let _permit = permit;
        store::debit_input(&state.auth, &account)?;
        let prepared = input.prepare()?;
        let job = store::enqueue(&state.auth, &account, &input.id, prepared)?;
        Ok((StatusCode::ACCEPTED, Json(job)))
    })
    .await
}

async fn status(
    State(auth): State<Auth>,
    Extension(account): Extension<CurrentAccount>,
    Path(id): Path<String>,
) -> Result<Json<store::Job>> {
    if !valid_id(&id) {
        return Err(Error::Missing);
    }
    blocking(move || store::get(&auth, &account, &id).map(Json)).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Control {
    owner: String,
}

async fn cancel(
    State(auth): State<Auth>,
    Extension(account): Extension<CurrentAccount>,
    Path(id): Path<String>,
    request: Request,
) -> Result<Json<store::Job>> {
    if !valid_id(&id) {
        return Err(Error::Missing);
    }
    let control: Control = body(request, 1024).await?;
    check_owner(&control.owner, &account)?;
    blocking(move || store::cancel(&auth, &account, &id).map(Json)).await
}

async fn artifact(
    State(auth): State<Auth>,
    Extension(account): Extension<CurrentAccount>,
    Path((id, kind)): Path<(String, String)>,
) -> Result<impl IntoResponse> {
    if !valid_id(&id) || !matches!(kind.as_str(), "input" | "result") {
        return Err(Error::Missing);
    }
    let (digest, bytes) = blocking(move || store::artifact(&auth, &account, &id, &kind)).await?;
    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    let tag = HeaderValue::from_str(&format!("\"{digest}\"")).map_err(|_| Error::Corrupt)?;
    headers.insert(ETAG, tag);
    Ok((headers, bytes))
}
