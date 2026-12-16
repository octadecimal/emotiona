use axum::{
    Json, Router,
    extract::{Request, State},
    http::{StatusCode, header::CACHE_CONTROL},
    response::{IntoResponse, Response},
    routing::post,
};
use emotiona_contract::{
    lines::{Scenario, evaluate_scenario},
    resolution::resolve_lines,
};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

use crate::{ApiError, AppState, handle, request::json_body};

pub(crate) fn routes() -> Router<AppState> {
    Router::new().route("/api/studio/lines-scenario", post(evaluate))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input<'a> {
    #[serde(borrow)]
    draft: &'a RawValue,
    columns: [[String; 3]; 5],
}

#[derive(Serialize)]
struct Output<'a> {
    kind: &'static str,
    #[serde(flatten)]
    scenario: Scenario<'a>,
}

fn invalid(message: impl Into<String>, path: &str) -> ApiError {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "invalid_scenario",
        message,
        Some(path),
    )
}

async fn evaluate(State(state): State<AppState>, request: Request) -> Result<Response, ApiError> {
    handle(request, Some(state.run_limit), state.run_gate, calculate).await
}

fn calculate(body: &[u8]) -> Result<Response, ApiError> {
    let input: Input<'_> = serde_json::from_str(json_body(body)?.get())
        .map_err(|_| invalid("Send a Lines draft and five columns of three symbols.", "/"))?;
    let snapshot = resolve_lines(input.draft.get()).map_err(|error| invalid(error, "/draft"))?;
    let columns = input
        .columns
        .each_ref()
        .map(|column| column.each_ref().map(String::as_str));
    let scenario =
        evaluate_scenario(&snapshot, columns).map_err(|error| invalid(error, "/columns"))?;
    Ok((
        [(CACHE_CONTROL, "private, no-store")],
        Json(Output {
            kind: "manual-scenario",
            scenario,
        }),
    )
        .into_response())
}
