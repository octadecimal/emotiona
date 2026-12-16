mod common;

use axum::{Router, body::Body, http::StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;

const PATH: &str = "/api/studio/lines-feasibility";
const FIXTURE: &str = include_str!("../../emotiona-contract/tests/fixtures/seeded-lines-v1.json");

async fn check(router: Router, input: &Value) -> (StatusCode, Value) {
    let response = router
        .oneshot(
            common::same_origin("POST", PATH)
                .body(Body::from(input.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = common::body_bytes(response.into_body()).await;
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn returns_snapshot_bound_diagnostics_and_exact_handoff_to_signed_in_studio() {
    let site = common::site().without_static();
    let mut input = json!({
        "draft": serde_json::from_str::<Value>(FIXTURE).unwrap(),
        "plan": {
            "cap":"7000000",
            "exacts":[{"payout":"0","probability":{"numerator":"7","denominator":"10"}}],
            "ranges":[{"lower":"5000000","upper":"7000000",
                       "probability":{"numerator":"3","denominator":"10"}}],
            "rtp":{"numerator":"24","denominator":"25"}
        }
    });
    let signed_in = site.signed_in_router().await;
    let (status, response) = check(signed_in.clone(), &input).await;
    assert_eq!(status, StatusCode::OK, "{response}");
    assert_eq!(response["support"]["method"], "enumerated");
    assert_eq!(
        response["assessment"]["blockers"][0]["code"],
        "rtp-outside-bounds"
    );
    assert_eq!(response["assessment"]["allocation"], Value::Null);

    input["plan"]["rtp"] = json!({"numerator":"9","denominator":"5"});
    let (status, response) = check(signed_in, &input).await;
    assert_eq!(status, StatusCode::OK, "{response}");
    assert_eq!(response["assessment"]["export"], "blocked");
    assert_eq!(
        response["assessment"]["allocation"]["identity"],
        response["identity"]
    );
    assert_eq!(
        response["assessment"]["allocation"]["exacts"][1]["probability"],
        json!({"numerator":"3","denominator":"20"})
    );
    assert_eq!(response["planHash"].as_str().unwrap().len(), 64);

    assert_eq!(
        check(site.router(), &input).await.0,
        StatusCode::UNAUTHORIZED
    );
}
