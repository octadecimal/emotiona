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

use crate::{ApiError, AppState, MAX_V8_REQUEST_BYTES, handle_with_limit, request::json_body};

pub(crate) fn routes() -> Router<AppState> {
    Router::new().route("/api/studio/lines-scenario", post(evaluate))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input<'a> {
    #[serde(borrow)]
    draft: &'a RawValue,
    columns: Vec<Vec<Option<String>>>,
    #[serde(default)]
    mode_id: Option<String>,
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
    handle_with_limit(
        request,
        Some(state.run_limit),
        state.run_gate,
        MAX_V8_REQUEST_BYTES,
        calculate,
    )
    .await
}

fn calculate(body: &[u8]) -> Result<Response, ApiError> {
    let input: Input<'_> = serde_json::from_str(json_body(body)?.get()).map_err(|_| {
        invalid(
            "Send a Lines draft and columns matching its grid dimensions.",
            "/",
        )
    })?;
    let snapshot = resolve_lines(input.draft.get()).map_err(|error| invalid(error, "/draft"))?;
    let result = if let Some(composed) = snapshot.composed() {
        let mode_id = input
            .mode_id
            .as_deref()
            .unwrap_or(composed.base.mode_id.as_str());
        let mode = composed
            .mode(mode_id)
            .ok_or_else(|| invalid("Unknown mode ID for scenario.", "/modeId"))?;
        if input.columns.len() != composed.dimensions.reels
            || input
                .columns
                .iter()
                .any(|column| column.len() != composed.dimensions.rows)
        {
            return Err(invalid(
                "Send columns matching the draft grid dimensions.",
                "/columns",
            ));
        }
        for (reel, column) in input.columns.iter().enumerate() {
            for (row, symbol) in column.iter().enumerate() {
                let active = composed
                    .layout
                    .as_ref()
                    .is_none_or(|layout| layout.is_active([reel, row]));
                if active && !symbol.as_ref().is_some_and(|id| mode.symbols.contains(id)) {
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
        let grid: Vec<Vec<Option<&str>>> = input
            .columns
            .iter()
            .map(|column| column.iter().map(|symbol| symbol.as_deref()).collect())
            .collect();
        let candidates: Vec<Candidate> = mode.win_rules.evaluate_composed(
            &mode.lines,
            &mode.awards,
            composed.dimensions,
            composed.layout.as_ref(),
            &grid,
        );
        let total = u64::try_from(total(&candidates)).map_err(|_| {
            invalid(
                "The scenario award exceeds the exact payout limit.",
                "/columns",
            )
        })?;
        serde_json::json!({"kind": "manual-scenario", "total": Amount(total), "trace": [], "candidates": candidates})
    } else {
        if let Some(mode_id) = input.mode_id.as_deref()
            && mode_id != snapshot.snapshot().definition.mode_id
        {
            return Err(invalid("Unknown mode ID for scenario.", "/modeId"));
        }
        if input.columns.len() != 5 || input.columns.iter().any(|column| column.len() != 3) {
            return Err(invalid(
                "Send a Lines draft and five columns of three symbols.",
                "/",
            ));
        }
        let columns: [[&str; 3]; 5] = std::array::from_fn(|reel| {
            std::array::from_fn(|row| input.columns[reel][row].as_deref().unwrap_or(""))
        });
        if let Some(rules) = snapshot.win_rules() {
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
            let scenario = evaluate_scenario(&snapshot, columns)
                .map_err(|error| invalid(error, "/columns"))?;
            serde_json::json!({"kind": "manual-scenario", "total": scenario.total, "trace": scenario.trace})
        }
    };
    Ok(([(CACHE_CONTROL, "private, no-store")], Json(result)).into_response())
}
