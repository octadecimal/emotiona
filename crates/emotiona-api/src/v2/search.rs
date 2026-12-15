use axum::{
    extract::{Request, State},
    response::Response,
};
use emotiona_core::symbols::{ForecastMethod, Quotas, SearchEstimate};
use serde_json::{Value, json};

use crate::{ApiError, AppState};

use super::{calculate, generation, response, run_error};

pub(crate) async fn search(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    calculate(state, request, |body| {
        let (model, spec) = generation(body)?;
        let search = model.search(&spec).map_err(run_error)?;
        let ids: Vec<_> = model.model().symbols.iter().map(|symbol| symbol.id.as_str()).collect();
        let weights = |values: &[u32]| {
            ids.iter().zip(values).map(|(id, weight)| json!({ "id": id, "weight": weight }))
                .collect::<Vec<_>>()
        };
        let trials: Vec<_> = search.trials.iter().enumerate().map(|(index, trial)| {
            let weights = weights(&trial.weights);
            json!({
                "index": index,
                "weights": weights,
                "estimate": trial.estimate.as_ref().map(|value| estimate(value, &weights)),
            })
        }).collect();
        let finalists: Vec<_> = search.finalists.iter().map(|step| json!({
            "index": step.index,
            "estimate": step.estimate.as_ref().map(|value| estimate(value, &trials[step.index]["weights"])),
        })).collect();

        // Strict generation parsing already rejected unknown or duplicate fields.
        // Preserve the submitted presentation and change only weights and fit basis.
        let mut variant: Value = serde_json::from_slice(body).map_err(|_| ApiError::internal())?;
        let selected_weights = &search.trials[search.selected_index].weights;
        let symbols = variant["model"]["symbols"].as_array_mut().ok_or_else(ApiError::internal)?;
        for symbol in symbols {
            let id = symbol["id"].as_str().ok_or_else(ApiError::internal)?;
            let index = model.symbol_index(id).ok_or_else(ApiError::internal)?;
            symbol["weight"] = json!(selected_weights[usize::from(index)]);
        }
        let Quotas::Frozen { weights: original, counts } = search.selected_quotas else {
            return Err(ApiError::internal());
        };
        let counts: Vec<_> = counts.iter().map(|quota| json!({
            "key": quota.key.to_string(),
            "count": quota.count,
        })).collect();
        variant["fitBasis"] = json!({ "weights": weights(&original), "quotas": counts });
        variant["quotas"] = json!({ "mode": "explicit", "counts": counts });
        response::encode(&json!({
            "trials": trials,
            "source": estimate(&search.source, &trials[0]["weights"]),
            "finalists": finalists,
            "selected": {
                "index": search.selected_index,
                "estimate": estimate(&search.selected_estimate, &trials[search.selected_index]["weights"]),
                "spec": variant,
            },
        }))
    }).await
}

fn estimate(value: &SearchEstimate, weights: &impl serde::Serialize) -> Value {
    json!({
        "weights": weights,
        "method": match value.method {
            ForecastMethod::Exact => "exact",
            ForecastMethod::Estimated => "estimated",
        },
        "estimatedDraws": value.estimated_draws.to_string(),
        "limitingKey": value.limiting_key.to_string(),
        "score": value.score.to_string(),
    })
}
