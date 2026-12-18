use axum::{
    extract::{Request, State},
    http::{HeaderValue, StatusCode, header::CACHE_CONTROL},
    response::Response,
};
use emotiona_contract::{
    feasibility::{
        Assessment, NaturalSupport, PlanInput, SnapshotIdentity, SupportError, assess,
        inspect_support,
    },
    lines::EnumerationError,
    resolution::resolve_lines,
};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

use crate::{
    ApiError, AppState, MAX_V8_REQUEST_BYTES, encode, handle_with_limit, request::json_body,
};

// A Studio check shares the same CPU budget as the other math requests.
const MAX_PREVIEW_COMBINATIONS: u64 = 100_000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input<'a> {
    #[serde(borrow)]
    draft: &'a RawValue,
    plan: PlanInput,
}

#[derive(Serialize)]
#[serde(
    tag = "method",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
enum Support {
    Enumerated { combinations: String },
    Bounded { combinations: String, limit: u64 },
    Seeded,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Report<'a> {
    identity: &'a SnapshotIdentity,
    support: Support,
    plan_hash: Option<String>,
    assessment: Assessment,
}

pub(super) async fn check(
    State(state): State<AppState>,
    request: Request,
) -> Result<Response, ApiError> {
    handle_with_limit(
        request,
        Some(state.run_limit),
        state.run_gate,
        MAX_V8_REQUEST_BYTES,
        calculate,
    )
    .await
}

fn calculate(bytes: &[u8]) -> Result<Response, ApiError> {
    let input: Input<'_> = serde_json::from_str(json_body(bytes)?.get())
        .map_err(|_| ApiError::invalid_spec("plan"))?;
    let snapshot = resolve_lines(input.draft.get()).map_err(|_| ApiError::invalid_spec("draft"))?;
    // Preview checks natural support only. Generation supplies replayed seeds
    // and its explicit budget directly to the contract when classifying evidence.
    let evidence = inspect_support(&snapshot, input.plan.cap, MAX_PREVIEW_COMBINATIONS, &[], 0)
        .map_err(|error| match error {
            SupportError::Enumeration(EnumerationError::InvalidCap) => ApiError::new(
                StatusCode::BAD_REQUEST,
                "invalid_lines_cap",
                "Set a positive Lines cap in millionths of the wager.",
                Some("plan.cap"),
            ),
            SupportError::Enumeration(EnumerationError::UnsupportedEvaluator) => {
                ApiError::invalid_spec("draft")
            }
            _ => ApiError::internal(),
        })?;
    let support = match evidence.natural() {
        NaturalSupport::Enumerated { combinations, .. } => Support::Enumerated {
            combinations: combinations.to_string(),
        },
        NaturalSupport::Bounded {
            combinations,
            limit,
            ..
        } => Support::Bounded {
            combinations: combinations.to_string(),
            limit: *limit,
        },
        NaturalSupport::Seeded => Support::Seeded,
    };
    let assessment = assess(&snapshot, &input.plan, &evidence);
    let plan_hash = assessment
        .allocation
        .as_ref()
        .map(|allocation| allocation.plan_hash());
    let mut response = encode(&Report {
        identity: evidence.identity(),
        support,
        plan_hash,
        assessment,
    })?;
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    Ok(response)
}
