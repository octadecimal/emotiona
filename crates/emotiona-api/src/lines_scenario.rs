use axum::{
    Json, Router,
    extract::{Request, State},
    http::{StatusCode, header::CACHE_CONTROL},
    response::{IntoResponse, Response},
    routing::post,
};
use emotiona_contract::{
    Amount,
    lines::evaluate_scenario,
    resolution::resolve_lines,
    win_rules::{Candidate, total},
};
use serde::Deserialize;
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
    columns: [[Option<String>; 3]; 5],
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
    let columns = input.columns.each_ref().map(|column| {
        column
            .each_ref()
            .map(|symbol| symbol.as_deref().unwrap_or(""))
    });
    let result = if let Some(rules) = snapshot.win_rules() {
        let definition = &snapshot.snapshot().definition;
        for (reel, column) in input.columns.iter().enumerate() {
            for (row, symbol) in column.iter().enumerate() {
                let active = rules
                    .layout()
                    .is_none_or(|layout| layout.is_active([reel, row]));
                if active
                    && !symbol
                        .as_ref()
                        .is_some_and(|id| definition.symbols.contains(id))
                {
                    return Err(invalid(
                        "Paint every active position with an enabled symbol.",
                        "/columns",
                    ));
                }
                if !active && symbol.is_some() {
                    return Err(invalid("Leave inactive positions unpainted.", "/columns"));
                }
            }
        }
        let candidates: Vec<Candidate> = rules.evaluate(definition, &columns);
        let total = u64::try_from(total(&candidates)).map_err(|_| {
            invalid(
                "The scenario award exceeds the exact payout limit.",
                "/columns",
            )
        })?;
        serde_json::json!({"kind": "manual-scenario", "total": Amount(total), "trace": [], "candidates": candidates})
    } else {
        let scenario =
            evaluate_scenario(&snapshot, columns).map_err(|error| invalid(error, "/columns"))?;
        serde_json::json!({"kind": "manual-scenario", "total": scenario.total, "trace": scenario.trace})
    };
    Ok(([(CACHE_CONTROL, "private, no-store")], Json(result)).into_response())
}
