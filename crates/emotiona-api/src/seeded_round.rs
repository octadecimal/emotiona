use axum::{
    Json,
    extract::{Request, State},
    http::{StatusCode, header::CACHE_CONTROL},
    response::{IntoResponse, Response},
};
use emotiona_contract::{
    resolution::resolve_lines,
    round::{RoundError, Rules, play_resolved_round},
    stream::Seed,
};
use serde::Deserialize;
use serde_json::value::RawValue;

use crate::{ApiError, AppState, handle, request::json_body};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input<'a> {
    #[serde(borrow)]
    draft: &'a RawValue,
    seed: Seed,
    rules: Rules,
}

pub(super) async fn replay(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    handle(request, Some(state.run_limit), state.run_gate, calculate).await
}

fn calculate(body: &[u8]) -> Result<Response, ApiError> {
    let input: Input<'_> = serde_json::from_str(json_body(body)?.get())
        .map_err(|_| ApiError::invalid_spec("round"))?;
    let snapshot = resolve_lines(input.draft.get()).map_err(|_| ApiError::invalid_spec("draft"))?;
    let round = play_resolved_round(&snapshot, input.seed, input.rules).map_err(|error| {
        let (code, message) = match error {
            RoundError::InvalidRules => (
                "invalid_round_rules",
                "Set a positive cap and valid step limit.",
            ),
            RoundError::StepLimit => (
                "round_step_limit",
                "The round did not complete within its step budget.",
            ),
            _ => (
                "round_evaluation_failed",
                "The round could not be completed.",
            ),
        };
        ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            code,
            message,
            Some("round"),
        )
    })?;
    Ok(([(CACHE_CONTROL, "private, no-store")], Json(round)).into_response())
}
