use axum::{
    extract::{Request, State},
    http::StatusCode,
    response::Response,
};
use emotiona_core::{
    swaps::{Swap, SwapError},
    symbols::{Detail, Edge, Quota, RunError, WinningRule, edited_order},
};
use serde_json::{Value, json, value::RawValue};
use sha2::{Digest, Sha256};

use super::{calculate, generation, request, request_error, response, run_error};
use crate::{ApiError, AppState};

pub(crate) async fn detail(
    State(state): State<AppState>,
    req: Request,
) -> Result<Response, ApiError> {
    calculate(state, req, |body| {
        let mut fields = request::envelope(body).map_err(request_error)?;
        let raw = fields.take("spec").map_err(request_error)?;
        let seed: u32 = request::property(&mut fields, "seed")?;
        fields.finish().map_err(request_error)?;
        let (model, spec) = generation(raw.get().as_bytes()).map_err(ApiError::under_spec)?;
        model
            .admit(spec.seed, spec.budget, spec.pool_size)
            .map_err(RunError::from)
            .map_err(|error| run_error(error).under_spec())?;
        request::inspection_bounds(&model, &spec).map_err(ApiError::under_spec)?;
        if !seed
            .checked_sub(spec.seed)
            .is_some_and(|offset| offset < spec.budget)
        {
            return Err(ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "seed_out_of_range",
                "Choose a seed in the submitted draw range.",
                Some("/seed"),
            ));
        }
        let detail = model
            .inspect_seed(seed)
            .map_err(|error| run_error(error.into()))?;
        response::encode(&detail_body(&detail))
    })
    .await
}

fn detail_body(detail: &Detail<'_>) -> Value {
    json!({
        "seed": detail.seed,
        "cells": detail.cells,
        "awards": awards(&detail.wins),
        "stakes": detail.award.stakes(),
        "key": detail.award.key().to_string(),
    })
}

pub(crate) fn awards(wins: &[emotiona_core::symbols::Win<'_>]) -> Vec<Value> {
    wins.iter()
        .map(|win| {
            let mut award = json!({
                "symbolId": win.symbol_id,
                "count": win.count,
                "tierCount": win.tier.count,
                "award": win.tier.award,
                "cells": win.cells,
            });
            if let WinningRule::Line { path, edge } = win.rule {
                award["path"] = json!(path);
                award["edge"] = json!(match edge {
                    Edge::Left => "left",
                    Edge::Right => "right",
                });
            }
            award
        })
        .collect()
}

pub(crate) async fn swaps(
    State(state): State<AppState>,
    req: Request,
) -> Result<Response, ApiError> {
    calculate(state, req, |body| {
        let mut fields = request::envelope(body).map_err(request_error)?;
        let raw = fields.take("spec").map_err(request_error)?;
        let swaps = request::swaps(fields.take("swaps").map_err(request_error)?, "/swaps")?;
        fields.finish().map_err(request_error)?;
        let (model, spec) = generation(raw.get().as_bytes()).map_err(ApiError::under_spec)?;
        let admission = model
            .admit(spec.seed, spec.budget, spec.pool_size)
            .map_err(RunError::from)
            .map_err(|error| run_error(error).under_spec())?;
        response::preflight(admission, spec.budget, spec.pool_size)?;
        let run = model
            .run(&spec)
            .map_err(|error| run_error(error).under_spec())?;
        let order = edited_order(&spec, &run, &swaps).map_err(swap_error)?;
        let shuffled_seeds = response::pack(order.into_iter().map(u32::to_be_bytes))?;
        response::encode(&json!({
            "shuffledSeeds": shuffled_seeds,
            "fingerprint": fingerprint(raw, &run.plan.quotas, &swaps)?,
        }))
    })
    .await
}

pub(super) fn swap_error(error: SwapError) -> ApiError {
    match error {
        SwapError::InvalidPair { index } => ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_swap",
            "Choose a currently retained seed and a discarded seed with the same exact return.",
            Some(&format!("/swaps/{index}")),
        ),
        SwapError::Run(_) => ApiError::internal(),
    }
}

/// Hash a validated v2 RunSpec with resolved quotas and validated ordered swaps.
pub(super) fn fingerprint(
    spec: &RawValue,
    quotas: &[Quota],
    swaps: &[Swap],
) -> Result<String, ApiError> {
    let mut spec: Value = serde_json::from_str(spec.get()).map_err(|_| ApiError::internal())?;
    let symbols = spec["model"]["symbols"]
        .as_array_mut()
        .ok_or_else(ApiError::internal)?;
    for symbol in symbols.iter_mut() {
        let symbol = symbol.as_object_mut().ok_or_else(ApiError::internal)?;
        symbol.remove("art");
        symbol.remove("name");
    }
    symbols.sort_unstable_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    let swaps: Vec<_> = swaps
        .iter()
        .map(|pair| {
            json!({
                "retainedSeed": pair.retained_seed,
                "replacementSeed": pair.replacement_seed,
            })
        })
        .collect();
    let mut canonical = json!({"spec": spec, "quotas": response::quotas(quotas), "swaps": swaps});
    canonical.sort_all_objects();
    let bytes = serde_json::to_vec(&canonical).map_err(|_| ApiError::internal())?;
    let mut digest = Sha256::new();
    digest.update(b"emotiona-symbol-v2\0");
    digest.update(bytes);
    Ok(format!("{:x}", digest.finalize()))
}
