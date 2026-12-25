use axum::response::Response;
use emotiona_core::reels::{Algorithm, Detail, Forecast, Plan, Run, WireDocument};
use serde::Serialize;
use serde_json::{Value, json};

use super::request::VERSIONS;
use crate::{
    ApiError,
    v2::{
        edits::awards,
        response::{checks, encode_with_limit, forecast_with_versions, metrics, pack, quotas},
    },
};

pub(super) fn encode(document: WireDocument, value: &impl Serialize) -> Result<Response, ApiError> {
    encode_with_limit(value, document.max_bytes())
}

pub(super) fn ordinary(value: &impl Serialize) -> Result<Response, ApiError> {
    encode(WireDocument::Response, value)
}

pub(super) fn forecast(forecast: &Forecast) -> Value {
    let versions: serde_json::Map<_, _> = VERSIONS
        .into_iter()
        .map(|(key, value)| (key.into(), json!(value)))
        .collect();
    let mut body = forecast_with_versions(&forecast.distribution, &versions);
    body["algorithm"] = json!(match forecast.algorithm {
        Algorithm::Grouped => "grouped",
        Algorithm::Counts => "counts",
        Algorithm::Sampled => "sampled",
    });
    body["multiLineHitRate"] = json!(
        forecast
            .multi_line_hit_rate
            .as_ref()
            .map(ToString::to_string)
    );
    body["unreachableTiers"] = json!(
        forecast
            .unreachable_tiers
            .iter()
            .map(|tier| { json!({"symbolId": tier.symbol_id, "count": tier.count}) })
            .collect::<Vec<_>>()
    );
    body
}

pub(super) fn plan(plan: &Plan) -> Value {
    json!({
        "forecast": forecast(&plan.forecast),
        "quotas": quotas(&plan.quotas),
        "targetVariance": plan.target_variance.to_string(),
        "keepPercent": plan.keep_percent.as_ref().map(ToString::to_string),
        "estimatedDraws": plan.estimated_draws.to_string(),
        "limitingKey": plan.limiting_key.to_string(),
        "projected": metrics(&plan.projected),
        "fitResidual": plan.fit_residual.to_string(),
        "projectedResidual": plan.projected_residual.to_string(),
        "coincident": plan.coincident,
        "fitExhausted": plan.fit_exhausted,
        "projectedChecks": checks(plan.projected_checks),
    })
}

pub(super) fn run(run: &Run) -> Result<Value, ApiError> {
    Ok(json!({
        "plan": plan(&run.plan),
        "keys": run.keys.iter().map(ToString::to_string).collect::<Vec<_>>(),
        "drawKeys": pack(run.draw_keys.iter().copied().map(u16::to_be_bytes))?,
        "shuffledSeeds": packed_seeds(&run.shuffled_seeds)?,
        "keyFillAt": run.key_fill_at,
        "lastFillAt": run.last_fill_at,
        "candidates": metrics(&run.candidates),
        "retained": metrics(&run.retained),
        "checks": checks(run.checks),
    }))
}

pub(super) fn packed_seeds(seeds: &[u32]) -> Result<String, ApiError> {
    pack(seeds.iter().copied().map(u32::to_be_bytes))
}

pub(super) fn detail(detail: &Detail<'_>) -> Value {
    json!({
        "seed": detail.seed,
        "stops": detail.stops,
        "cells": detail.cells,
        "awards": awards(&detail.wins),
        "stakes": detail.award.stakes(),
        "key": detail.award.key().to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn bounds_the_encoded_document_including_multibyte_and_escaped_text() {
        for document in [WireDocument::Response, WireDocument::Export] {
            let limit = document.max_bytes();
            // Both a scalar é and a serialized newline occupy two UTF-8 bytes.
            let value = "é\n".repeat((limit - 2) / 4) + "é";
            let result = encode(document, &value).unwrap();
            assert_eq!(
                axum::body::to_bytes(result.into_body(), limit)
                    .await
                    .unwrap()
                    .len(),
                limit
            );
            assert_eq!(
                encode(document, &(value + "x")).unwrap_err().body.code,
                "response_too_large"
            );
        }
    }
}
