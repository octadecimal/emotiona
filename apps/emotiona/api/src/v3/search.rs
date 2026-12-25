use std::{
    ops::ControlFlow,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

use axum::{
    extract::{Request, State},
    http::StatusCode,
    response::Response,
};
use emotiona_core::reels::{
    ArrangementSwap, ForecastMethod, QuotaMode, SearchStep, Supply, Support, WireDocument,
};
use serde_json::{Value, json};

use super::{calculate, problem, request, response, run_error};
use crate::{ApiError, AppState, v2::response::quotas};

struct CancelOnDrop(Arc<AtomicBool>);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

pub(crate) async fn search(
    State(state): State<AppState>,
    req: Request,
) -> Result<Response, ApiError> {
    let flag = Arc::new(AtomicBool::new(false));
    let _cancel = CancelOnDrop(flag.clone());
    calculate(state, req, WireDocument::Request, move |body| {
        kernel(body, || flag.load(Ordering::Relaxed))
    })
    .await
}

fn kernel(body: &[u8], cancelled: impl Fn() -> bool) -> Result<Response, ApiError> {
    let mut fields = request::envelope(body)?;
    let raw = fields.take("spec")?;
    let swaps = request::swaps(fields.take("swaps")?)?;
    fields.finish()?;
    if !swaps.is_empty() {
        return Err(problem(
            "edited_source",
            "Choose the original inputs of the edited run before searching.",
            "/swaps",
        ));
    }
    let (model, spec) = request::checked_spec(raw)?;
    let ControlFlow::Continue(result) = model
        .search_arrangement(&spec, cancelled)
        .map_err(|error| run_error(error).under_spec())?
    else {
        return Err(ApiError::internal());
    };

    let mut selected: Value = request::decode(raw, "/spec")?;
    let mut selected_index = 0;
    if let Some((candidate, frozen)) = result.variant {
        selected_index = result.finalist.as_ref().unwrap().index;
        let basis = frozen.fit_basis.as_ref().unwrap();
        selected["model"]["strips"] = json!(candidate.model().strips);
        selected["fitBasis"] = json!({
            "strips": basis.strips,
            "quotaMode": match basis.quota_mode {
                QuotaMode::Fitted => "fitted",
                QuotaMode::Explicit => "explicit",
            },
            "quotas": quotas(&basis.quotas),
        });
        selected["quotas"] = json!({"mode": "explicit", "counts": quotas(&basis.quotas)});
        WireDocument::Request
            .check_bytes(selected.to_string().len())
            .map_err(|limit| {
                ApiError::new(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    limit.code(),
                    limit.to_string(),
                    Some("/spec"),
                )
            })?;
    }

    let trials: Vec<_> = result
        .trials
        .iter()
        .enumerate()
        .map(|(index, trial)| {
            json!({
                "index": index,
                "swap": trial.swap.map(|ArrangementSwap { reel, from, to }|
                    json!({"reel": reel, "from": from, "to": to})),
                "estimate": estimate(&trial.estimate),
            })
        })
        .collect();
    response::ordinary(&json!({
        "trials": trials,
        "source": step(&result.source),
        "finalists": result.finalist.iter().map(step).collect::<Vec<_>>(),
        "selected": {"index": selected_index, "spec": selected},
    }))
}

fn step(step: &SearchStep) -> Value {
    json!({
        "index": step.index,
        "forecast": response::forecast(&step.forecast),
        "estimate": estimate(&step.estimate),
    })
}

fn estimate(supply: &Supply) -> Value {
    let exact = supply.method == ForecastMethod::Exact;
    json!({
        "method": if exact { "exact" } else { "estimated" },
        "sampleSize": supply.sample_size,
        "denominator": supply.denominator.to_string(),
        "supply": supply.entries.iter().map(|entry| json!({
            "key": entry.key.to_string(),
            "mass": entry.mass.to_string(),
            "support": match entry.support {
                Support::Supported { .. } if exact => "exact",
                Support::Supported { sparse: false } => "observed",
                Support::Supported { sparse: true } => "sparse",
                Support::Unseen => "unseen",
                Support::Impossible => "impossible",
            },
        })).collect::<Vec<_>>(),
        "limitingKey": supply.limiting_key.map(|key| key.to_string()),
        "limitingRatio": supply.limiting_ratio.as_ref().map(ToString::to_string),
        "estimatedDraws": supply.estimated_draws.as_ref().map(ToString::to_string),
        "estimatedFill": supply.estimated_fill,
    })
}

#[cfg(test)]
#[test]
fn dropped_request_cancels_before_the_search_can_publish_partial_evidence() {
    use std::cell::Cell;

    let fixture: Vec<Value> = serde_json::from_str(include_str!(
        "../../../../../docs/emotiona/reel-strips/v3/examples.json"
    ))
    .unwrap();
    let input = fixture
        .iter()
        .find(|entry| entry["name"] == "arrangement-first")
        .unwrap()["request"]["body"]
        .to_string();
    let flag = Arc::new(AtomicBool::new(false));
    let guard = Cell::new(Some(CancelOnDrop(flag.clone())));
    let calls = Cell::new(0);
    let result = kernel(input.as_bytes(), || {
        calls.set(calls.get() + 1);
        if calls.get() == 6 {
            drop(guard.take());
        }
        flag.load(Ordering::Relaxed)
    });
    assert!(result.is_err());
    assert!(flag.load(Ordering::Relaxed));
    assert_eq!(calls.get(), 6);
}
