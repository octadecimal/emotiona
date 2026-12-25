use axum::{
    extract::{Request, State},
    http::StatusCode,
    response::Response,
};
use emotiona_core::{
    swaps::{Swap, evaluate_edited},
    symbols::{
        ComparisonPopulation, ComparisonRun, ForecastMethod, compare as compare_runs, edited_order,
    },
};
use serde_json::{Value, json, value::RawValue};

use super::{calculate, edits, generation, request, response, run_error};
use crate::{
    ApiError, AppState,
    request::{Fields, game_id, run_spec},
    swap_error,
};

pub(crate) async fn compare(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    calculate(state, request, kernel).await
}

fn kernel(body: &[u8]) -> Result<Response, ApiError> {
    let mut fields = request::envelope(body)?;
    let mut active = Fields::new(fields.take("active")?, "/active")?;
    let mut baseline = Fields::new(fields.take("baseline")?, "/baseline")?;
    fields.finish()?;
    if game_id(&mut active)? != game_id(&mut baseline)? {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "different_games",
            "Select two runs belonging to the same game.",
            Some("/active/gameId"),
        ));
    }

    let active = side(active, "/active")?;
    let baseline = side(baseline, "/baseline")?;
    let result = compare_runs(active, baseline);
    response::encode(&json!({
        "keys": result.keys.iter().map(ToString::to_string).collect::<Vec<_>>(),
        "active": population(result.active),
        "baseline": population(result.baseline),
        "sharedSeeds": result.shared_seeds,
        "sharedPercent": result.shared_percent.map(|value| value.to_string()),
        "candidateRtpDelta": result.candidate_rtp_delta.map(|value| value.to_string()),
        "retainedRtpDelta": result.retained_rtp_delta.map(|value| value.to_string()),
    }))
}

fn side(mut fields: Fields<'_, '_>, prefix: &str) -> Result<ComparisonRun, ApiError> {
    let version = fields.take("apiVersion")?.get();
    let spec = fields.take("spec")?;
    let pairs = fields.take("swaps")?;
    fields.finish()?;
    let pairs = request::swaps(pairs, "/swaps").map_err(|error| error.under(prefix))?;
    match version {
        "1" => fixed(spec, &pairs),
        "2" => symbols(spec, &pairs),
        _ => Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "unsupported_api_version",
            "Use comparison input version 1 or 2.",
            Some("/apiVersion"),
        )),
    }
    .map_err(|error| error.under(prefix))
}

pub(crate) fn population(value: ComparisonPopulation) -> Value {
    let method = match value.method {
        ForecastMethod::Exact => "exact",
        ForecastMethod::Estimated => "estimated",
    };
    json!({
        "quotas": value.quotas,
        "deficits": value.deficits,
        "candidates": response::metrics(&value.candidates),
        "retained": response::metrics(&value.retained),
        "estimatedDraws": value.estimated_draws.to_string(),
        "lastFillAt": value.last_fill_at,
        "method": method,
    })
}

pub(crate) fn fixed(raw: &RawValue, swaps: &[Swap]) -> Result<ComparisonRun, ApiError> {
    let spec = run_spec(raw).map_err(ApiError::under_spec)?;
    let run = evaluate_edited(&spec, swaps).map_err(|error| {
        let mut api = swap_error(error);
        // The v2 contract does not use v1 bucket indices in problems.
        if matches!(api.body.code, "invalid_thresholds" | "unsupplied_quota") {
            api.body.code = "invalid_run_spec";
            api.body.bucket = None;
        }
        api
    })?;
    Ok(run.into())
}

pub(crate) fn symbols(raw: &RawValue, swaps: &[Swap]) -> Result<ComparisonRun, ApiError> {
    let (model, spec) = generation(raw.get().as_bytes()).map_err(ApiError::under_spec)?;
    let admission = model
        .admit(spec.seed, spec.budget, spec.pool_size)
        .map_err(emotiona_core::symbols::RunError::from)
        .map_err(|error| run_error(error).under_spec())?;
    response::preflight(admission, spec.budget, spec.pool_size)?;
    let mut run = model
        .run(&spec)
        .map_err(|error| run_error(error).under_spec())?;
    if !swaps.is_empty() {
        // Same-return swaps preserve per-key counts and metrics.
        run.shuffled_seeds = edited_order(&spec, &run, swaps).map_err(edits::swap_error)?;
    }
    Ok(run.into())
}
