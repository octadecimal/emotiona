mod staging;

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use axum::{
    Extension, Json, Router,
    body::{Body, Bytes},
    extract::{Path, Request, State},
    http::{
        HeaderValue, StatusCode,
        header::{CONTENT_DISPOSITION, CONTENT_TYPE, ETAG},
    },
    response::Response,
    routing::{get, post},
};
use emotiona_export::{Kind, Origin};
use serde::{Deserialize, Serialize};

use super::{
    Error, Result, blocking, body, check_owner, generation::VerifiedProgress, slot, store, valid_id,
};
use crate::{AppState, auth::CurrentAccount};

pub(crate) use staging::migrate;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Selection {
    owner: String,
    id: String,
    kind: Kind,
    input_digest: String,
    result_digest: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Released {
    id: String,
    kind: Kind,
    sha256: String,
    bytes: usize,
    expires_at: i64,
}

struct RequestLifetime(Arc<AtomicBool>);

impl Drop for RequestLifetime {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Release);
    }
}

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/generation/jobs/{id}/packages", post(create))
        .route(
            "/api/generation/jobs/{run}/packages/{id}",
            get(download).delete(cancel),
        )
}

async fn create(
    State(state): State<AppState>,
    Extension(account): Extension<CurrentAccount>,
    Path(run_id): Path<String>,
    request: Request,
) -> Result<(StatusCode, Json<Released>)> {
    let selection: Selection = body(request, 1024).await?;
    check_owner(&selection.owner, &account)?;
    if !valid_id(&run_id)
        || !valid_id(&selection.id)
        || !staging::is_digest(&selection.input_digest)
        || !staging::is_digest(&selection.result_digest)
    {
        return Err(Error::Invalid);
    }
    let permit = slot(&state)?;
    let lifetime = RequestLifetime(Arc::new(AtomicBool::new(false)));
    let cancelled = lifetime.0.clone();
    let released = blocking(move || {
        let _permit = permit;
        store::debit_input(&state.auth, &account)?;
        let stage = staging::Stage::begin(&state.auth, &account, &run_id, &selection)?;
        let result = (|| {
            stage.check_live(&cancelled)?;
            let source = &stage.source;
            let trusted = VerifiedProgress::restore(
                &source.input,
                &source.math_hash,
                source.cursor,
                &source.checkpoint,
            )
            .map_err(|_| Error::ExportBlocked("Frozen run replay could not be verified.".into()))?;
            if trusted.evidence(None)? != source.result {
                return Err(Error::ExportBlocked(
                    "Frozen result disagrees with deterministic replay.".into(),
                ));
            }
            let origin = Origin {
                run_id,
                revision_id: None,
                input_digest: selection.input_digest,
                result_digest: selection.result_digest,
            };
            let (origin, candidate) =
                trusted.stage_package(selection.kind, origin, stage.max_bytes)?;
            stage.check_live(&cancelled)?;
            stage.write(&candidate)?;
            drop(candidate);

            let staged = stage.reopen()?;
            trusted.check_package(&staged, selection.kind, &origin)?;
            stage.check_live(&cancelled)?;
            stage.publish(&staged, &cancelled)
        })();
        if result.is_err() {
            stage.discard();
        }
        result
    })
    .await?;
    Ok((StatusCode::CREATED, Json(released)))
}

async fn download(
    State(state): State<AppState>,
    Extension(account): Extension<CurrentAccount>,
    Path((run, id)): Path<(String, String)>,
) -> Result<Response> {
    validate_path(&run, &id)?;
    let (hash, bytes) =
        blocking(move || staging::download(&state.auth, &account, &run, &id)).await?;
    let mut response = Response::new(Body::from(Bytes::from_owner(bytes)));
    response
        .headers_mut()
        .insert(CONTENT_TYPE, HeaderValue::from_static("application/x-tar"));
    response.headers_mut().insert(
        CONTENT_DISPOSITION,
        HeaderValue::from_static("attachment; filename=\"emotiona-rounds.tar\""),
    );
    response.headers_mut().insert(
        ETAG,
        HeaderValue::from_str(&format!("\"{hash}\"")).map_err(|_| Error::Corrupt)?,
    );
    Ok(response)
}

async fn cancel(
    State(state): State<AppState>,
    Extension(account): Extension<CurrentAccount>,
    Path((run, id)): Path<(String, String)>,
) -> Result<StatusCode> {
    validate_path(&run, &id)?;
    blocking(move || staging::cancel(&state.auth, &account, &run, &id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn validate_path(run: &str, id: &str) -> Result<()> {
    if !valid_id(run) || !valid_id(id) {
        return Err(Error::Missing);
    }
    Ok(())
}
