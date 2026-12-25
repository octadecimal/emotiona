use std::io::{self, Write};

use axum::{
    http::{StatusCode, header::CONTENT_TYPE},
    response::{IntoResponse, Response},
};
use base64::{engine::general_purpose::STANDARD, write::EncoderWriter};
use emotiona_core::symbols::{Admission, Checks, Forecast, ForecastMethod, Metrics, Plan, Run};
use serde::Serialize;
use serde_json::{Value, json};

use crate::{ApiError, MAX_RESPONSE_BYTES, MAX_SYMBOL_FILE_BYTES};

use super::VERSIONS;

fn base64_bytes(bytes: usize) -> usize {
    4 * bytes.div_ceil(3)
}

pub(super) fn preflight(admission: Admission, budget: u32, pool_size: u32) -> Result<(), ApiError> {
    // Allow 2,048 bytes per union key for its forecast mass, quotas, counts,
    // fills and keys. The fixed fields (versions, metrics, flags and framing)
    // fit in 16 KiB, even with their longest exact fractions.
    let metadata = 16 * 1024 + 2048 * admission.key_slots;
    let arrays =
        base64_bytes(2 * budget as usize) + base64_bytes(4 * pool_size.min(budget) as usize);
    if metadata + arrays > MAX_RESPONSE_BYTES {
        return Err(too_large());
    }
    Ok(())
}

fn too_large() -> ApiError {
    ApiError::new(
        StatusCode::INTERNAL_SERVER_ERROR,
        "response_too_large",
        "Reduce the draw budget or pool size and resubmit.",
        None,
    )
}

struct BoundedResponse {
    bytes: Vec<u8>,
    overflow: bool,
    limit: usize,
}

impl Write for BoundedResponse {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > self.limit - self.bytes.len() {
            self.overflow = true;
            return Err(io::Error::other(
                "serialized symbol response exceeds its byte limit",
            ));
        }
        self.bytes.extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

pub(super) fn encode(value: &impl Serialize) -> Result<Response, ApiError> {
    encode_with_limit(value, MAX_RESPONSE_BYTES)
}

pub(super) fn encode_file(value: &impl Serialize) -> Result<Response, ApiError> {
    encode_with_limit(value, MAX_SYMBOL_FILE_BYTES)
}

pub(crate) fn encode_with_limit(
    value: &impl Serialize,
    limit: usize,
) -> Result<Response, ApiError> {
    let mut output = BoundedResponse {
        bytes: Vec::new(),
        overflow: false,
        limit,
    };
    serde_json::to_writer(&mut output, value).map_err(|_| {
        if output.overflow {
            too_large()
        } else {
            ApiError::internal()
        }
    })?;
    Ok(([(CONTENT_TYPE, "application/json")], output.bytes).into_response())
}

pub(super) fn forecast(forecast: &Forecast) -> Value {
    forecast_with_versions(forecast, &VERSIONS)
}

pub(crate) fn forecast_with_versions(forecast: &Forecast, versions: &impl Serialize) -> Value {
    let method = match forecast.method {
        ForecastMethod::Exact => "exact",
        ForecastMethod::Estimated => "estimated",
    };
    let entries: Vec<_> = forecast
        .entries
        .iter()
        .map(|entry| {
            json!({
                "key": entry.key.to_string(),
                "mass": entry.mass.to_string(),
                "sparse": entry.sparse,
            })
        })
        .collect();
    json!({
        "versions": versions,
        "method": method,
        "sampleSize": forecast.sample_size,
        "denominator": forecast.denominator.to_string(),
        "entries": entries,
        "expectedRtp": forecast.expected_rtp.to_string(),
        "hitRate": forecast.hit_rate.to_string(),
        "everyGridPays": forecast.every_grid_pays,
    })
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

pub(crate) fn quotas(quotas: &[emotiona_core::symbols::Quota]) -> Vec<Value> {
    quotas
        .iter()
        .map(|quota| {
            json!({
                "key": quota.key.to_string(), "count": quota.count,
            })
        })
        .collect()
}

pub(super) fn run(run: &Run) -> Result<Value, ApiError> {
    let keys: Vec<_> = run.keys.iter().map(ToString::to_string).collect();
    let draw_keys = pack(run.draw_keys.iter().copied().map(u16::to_be_bytes))?;
    let shuffled_seeds = pack(run.shuffled_seeds.iter().copied().map(u32::to_be_bytes))?;
    Ok(json!({
        "plan": plan(&run.plan),
        "keys": keys,
        "drawKeys": draw_keys,
        "shuffledSeeds": shuffled_seeds,
        "keyFillAt": run.key_fill_at,
        "lastFillAt": run.last_fill_at,
        "candidates": metrics(&run.candidates),
        "retained": metrics(&run.retained),
        "checks": checks(run.checks),
    }))
}

pub(crate) fn pack<const WIDTH: usize>(
    values: impl ExactSizeIterator<Item = [u8; WIDTH]>,
) -> Result<String, ApiError> {
    let mut encoder = EncoderWriter::new(
        Vec::with_capacity(base64_bytes(values.len() * WIDTH)),
        &STANDARD,
    );
    for bytes in values {
        encoder
            .write_all(&bytes)
            .map_err(|_| ApiError::internal())?;
    }
    let encoded = encoder.finish().map_err(|_| ApiError::internal())?;
    String::from_utf8(encoded).map_err(|_| ApiError::internal())
}

pub(crate) fn metrics(metrics: &Metrics) -> Value {
    json!({
        "counts": metrics.counts,
        "count": metrics.count,
        "payout": metrics.payout.to_string(),
        "rtpPercent": metrics.rtp_percent.as_ref().map(ToString::to_string),
        "hitPercent": metrics.hit_percent.as_ref().map(ToString::to_string),
        "variance": metrics.variance.as_ref().map(ToString::to_string),
    })
}

pub(crate) fn checks(checks: Checks) -> Value {
    json!({
        "rtp": checks.rtp,
        "hitRate": checks.hit_rate,
        "volatility": checks.volatility,
        "poolSize": checks.pool_size,
        "quotas": checks.quotas,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn accepts_exact_limit_then_rejects_one_more_serialized_byte() {
        // JSON adds two quotes, escapes each newline into two bytes and leaves
        // each Unicode scalar é as two UTF-8 bytes.
        let value = "é\n".repeat((MAX_RESPONSE_BYTES - 2) / 4) + "é";
        let response = encode(&value).unwrap();
        let bytes = axum::body::to_bytes(response.into_body(), MAX_RESPONSE_BYTES)
            .await
            .unwrap();
        assert_eq!(bytes.len(), MAX_RESPONSE_BYTES);

        let error = encode(&(value + "x")).unwrap_err();
        assert_eq!(error.status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(error.body.code, "response_too_large");
    }
}
