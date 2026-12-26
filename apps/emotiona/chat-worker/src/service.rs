//! What the service asks the worker: its state, and one message at a time.

use crate::{
    runner::{Health, Job},
    settings::Secret,
};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Request, State},
    http::{StatusCode, header::AUTHORIZATION},
    middleware::{self, Next},
    response::{IntoResponse as _, Response},
    routing::{get, post},
};
use emotiona_contract::chat::{
    ChatRequest, REQUEST_BYTES, Version, WorkerFailure, WorkerHealth, WorkerMessage, read_request,
    retry_wording,
};
use serde_json::Value;
use std::{sync::Arc, time::Duration};
use subtle::ConstantTimeEq as _;
use tokio::{
    sync::{Semaphore, mpsc, oneshot},
    time::Instant,
};

#[derive(Debug)]
pub struct Service {
    pub secret: Secret,
    pub model: String,
    pub limit: Duration,
    pub health: Arc<Health>,
    pub jobs: mpsc::Sender<Job>,
    /// Held by the one message being answered.
    pub slot: Semaphore,
}

pub fn router(service: Service) -> Router {
    let service = Arc::new(service);
    Router::new()
        .route("/v1/state", get(state))
        .route("/v1/message", post(message))
        .layer(DefaultBodyLimit::max(REQUEST_BYTES))
        .layer(middleware::from_fn_with_state(service.clone(), with_secret))
        .with_state(service)
}

/// Lets a request through only with the shared secret. Digests of one length
/// are compared in constant time, so nothing about the secret leaks.
async fn with_secret(
    State(service): State<Arc<Service>>,
    request: Request,
    next: Next,
) -> Response {
    let given = request
        .headers()
        .get(AUTHORIZATION)
        .and_then(|value| value.as_bytes().strip_prefix(b"Bearer "))
        .unwrap_or_default();
    if bool::from(Secret::of(given).0.ct_eq(&service.secret.0)) {
        next.run(request).await
    } else {
        StatusCode::UNAUTHORIZED.into_response()
    }
}

async fn state(State(service): State<Arc<Service>>) -> Response {
    let state = if service.slot.available_permits() == 0 {
        WorkerHealth::Busy
    } else {
        service.health.now()
    };
    Json(WorkerMessage::State {
        version: Version,
        state,
    })
    .into_response()
}

fn failed(error: WorkerFailure) -> Response {
    Json(WorkerMessage::Error {
        version: Version,
        error,
    })
    .into_response()
}

/// Dropping this future, as when the service gives up, cancels the message.
async fn message(State(service): State<Arc<Service>>, body: Bytes) -> Response {
    let end = Instant::now() + service.limit;
    // A service with a newer contract still reads the version from this answer.
    let Ok(request) = read_request(&body) else {
        return failed(WorkerFailure::Failed);
    };
    let Ok(_slot) = service.slot.try_acquire() else {
        return failed(WorkerFailure::Busy);
    };
    let (answer, answered) = oneshot::channel();
    let job = Job {
        content: content(&request),
        end,
        answer,
    };
    let outcome = match service.jobs.send(job).await {
        Ok(()) => answered.await.unwrap_or(Err(WorkerFailure::Failed)),
        Err(_) => Err(WorkerFailure::Failed),
    };
    match outcome {
        Ok(reply) => Json(WorkerMessage::Reply {
            version: Version,
            reply,
            model: Some(service.model.clone()),
        })
        .into_response(),
        Err(failure) => failed(failure),
    }
}

/// The request as the model gets it: with our words for a retry's reason.
fn content(request: &ChatRequest) -> String {
    let mut content = serde_json::to_value(request).expect("a request is JSON");
    content["retry"] = request
        .retry
        .map_or(Value::Null, |reason| retry_wording(reason).into());
    content.to_string()
}
