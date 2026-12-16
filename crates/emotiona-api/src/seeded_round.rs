use axum::{
    extract::{Request, State},
    http::{
        StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE},
    },
    response::{IntoResponse, Response},
};
use emotiona_contract::{
    free_spins::{EVALUATOR_VERSION as FREE_SPINS_VERSION, test_final_spin_retrigger},
    grid_effects::{EVALUATOR_VERSION as GRID_EFFECTS_VERSION, test_grid_effects},
    maximum_return::RoundMaximumReturn,
    resolution::resolve_lines,
    round::{ForcedRound, RoundError, Rules, play_resolved_round_bounded},
    stream::Seed,
};
use serde::Deserialize;
use serde_json::value::RawValue;

use crate::{
    ApiError, AppState, MAX_RESPONSE_BYTES, encode_round, handle, request::json_body,
    round_response_too_large,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input<'a> {
    #[serde(borrow)]
    draft: &'a RawValue,
    seed: Seed,
    rules: Rules,
    #[serde(default, rename = "includeExecutionEvidence")]
    include_execution_evidence: bool,
    #[serde(rename = "forcedSymbol")]
    forced_symbol: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Scenario<'a> {
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    rules: Option<Rules>,
    #[serde(skip_serializing_if = "Option::is_none")]
    maximum_return: Option<RoundMaximumReturn>,
    events: &'a [emotiona_contract::round::Event],
}

pub(super) async fn replay(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    handle(request, Some(state.run_limit), state.run_gate, calculate).await
}

pub(super) async fn test_feature(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    handle(request, Some(state.run_limit), state.run_gate, |body| {
        calculate_round(body, true)
    })
    .await
}

fn calculate(body: &[u8]) -> Result<Response, ApiError> {
    calculate_round(body, false)
}

fn calculate_round(body: &[u8], forced: bool) -> Result<Response, ApiError> {
    let input: Input<'_> = serde_json::from_str(json_body(body)?.get())
        .map_err(|_| ApiError::invalid_spec("round"))?;
    let snapshot = resolve_lines(input.draft.get()).map_err(|_| ApiError::invalid_spec("draft"))?;
    let encode_scenario = |kind, trace: &ForcedRound| {
        let maximum_return = trace.maximum_return();
        encode_round(&Scenario {
            kind,
            rules: (input.include_execution_evidence || maximum_return.is_some())
                .then_some(input.rules),
            events: trace.events(),
            maximum_return,
        })
    };
    let encoded = match (
        forced,
        snapshot.snapshot().evaluator_version,
        input.forced_symbol,
    ) {
        (true, GRID_EFFECTS_VERSION, Some(symbol)) => {
            let trace = test_grid_effects(
                &snapshot,
                input.seed,
                input.rules,
                MAX_RESPONSE_BYTES,
                &symbol,
            )
            .map_err(round_error)?;
            encode_scenario("forced-grid-effects", &trace)
        }
        (true, FREE_SPINS_VERSION, None) => {
            let trace =
                test_final_spin_retrigger(&snapshot, input.seed, input.rules, MAX_RESPONSE_BYTES)
                    .map_err(round_error)?;
            encode_scenario("forced-final-spin", &trace)
        }
        (false, _, None) => {
            let round =
                play_resolved_round_bounded(&snapshot, input.seed, input.rules, MAX_RESPONSE_BYTES)
                    .map_err(round_error)?;
            encode_round(&round)
        }
        (true, _, _) => return Err(ApiError::invalid_spec("draft")),
        (false, _, _) => return Err(ApiError::invalid_spec("round")),
    };
    let bytes = encoded.map_err(|error| {
        if error.is_io() {
            round_response_too_large()
        } else {
            ApiError::internal()
        }
    })?;
    Ok((
        [
            (CACHE_CONTROL, "private, no-store"),
            (CONTENT_TYPE, "application/json"),
        ],
        bytes,
    )
        .into_response())
}

fn round_error(error: RoundError) -> ApiError {
    let (code, message) = match error {
        RoundError::InvalidRules => (
            "invalid_round_rules",
            "Set a positive cap and valid step limit.",
        ),
        RoundError::StepLimit => (
            "round_step_limit",
            "The round did not complete within its step budget.",
        ),
        RoundError::GridRepeatLimit => (
            "grid_repeat_limit",
            "The cascade still has winning cells at its repeat limit.",
        ),
        RoundError::LedgerLimit => return round_response_too_large(),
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
}
