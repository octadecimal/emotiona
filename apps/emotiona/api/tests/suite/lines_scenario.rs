use crate::common;

use axum::{Router, body::Body, http::StatusCode};
use common::{same_origin, signed_in, site};
use serde_json::{Value, json};
use tower::ServiceExt as _;

const PATH: &str = "/api/studio/lines-scenario";

fn scenario() -> Value {
    json!({
        "draft": serde_json::from_str::<Value>(include_str!(
            "../../../../../libs/emotiona/contract/tests/fixtures/seeded-lines-v1.json"
        )).unwrap(),
        "columns": [["a", "b", "b"], ["a", "a", "b"], ["a", "b", "b"], ["a", "b", "b"], ["a", "b", "b"]]
    })
}

async fn post(router: Router, path: &str, body: &Value) -> (StatusCode, Value) {
    let response = router
        .oneshot(
            same_origin("POST", path)
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn painted_lines_use_the_highest_award_and_only_its_paying_positions() {
    let site = site();
    let router = site.signed_in_router().await;
    let mut input = scenario();
    let (status, result) = post(router.clone(), PATH, &input).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["kind"], "manual-scenario");
    assert_eq!(result["total"], "10000000");
    let first = &result["trace"][0];
    assert_eq!(first["lineId"], "a-bend");
    assert_eq!(first["matchedPrefix"], 5);
    assert_eq!(first["matches"][1]["disposition"], "stable-tie");
    assert_eq!(
        first["matches"][2],
        json!({
            "amount": "5000000", "positions": [[0, 0], [1, 1], [2, 0], [3, 0]],
            "disposition": "accepted", "symbolId": "a", "count": 4
        })
    );
    assert_eq!(first["matches"][3]["disposition"], "lower-award");

    input["draft"]["modes"][0]["lines"]
        .as_array_mut()
        .unwrap()
        .remove(1);
    let (status, result) = post(router.clone(), PATH, &input).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["total"], "5000000");
    assert_eq!(result["trace"][0]["lineId"], "z-top");

    input["columns"][0][0] = json!("unknown");
    assert_eq!(
        post(router, PATH, &input).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
}

#[tokio::test]
async fn painted_results_cannot_be_submitted_for_seed_generation() {
    let site = site();
    let mut config = site.config();
    config.generation_stub = true;
    let router = emotiona_api::app(config);
    let input = scenario();
    assert_eq!(
        post(router.clone(), PATH, &input).await.0,
        StatusCode::UNAUTHORIZED
    );
    let router = signed_in(router, &site.sign_in().await);
    let (status, result) = post(router.clone(), PATH, &input).await;
    assert_eq!(status, StatusCode::OK);
    assert!(result.get("seed").is_none());

    let mut job = json!({
        "version": 1,
        "owner": common::MEMBER,
        "id": "00000000000000000000000000000001",
        "draft": input["draft"],
        "settings": {"firstSeed": 8, "seedCount": 1, "retainModulo": 2},
        "scenario": result
    });
    let (status, _) = post(router.clone(), "/api/generation/jobs", &job).await;
    assert!(status.is_client_error());
    job.as_object_mut().unwrap().remove("scenario");
    assert_eq!(
        post(router, "/api/generation/jobs", &job).await.0,
        StatusCode::ACCEPTED
    );
}

#[tokio::test]
async fn scenario_limits_body_size_before_parsing() {
    let site = site();
    let router = site.signed_in_router().await;
    let mut input = scenario();
    input["columns"][0][0] = json!("a".repeat(1024 * 1024 + 64 * 1024));
    assert_eq!(
        post(router, PATH, &input).await.0,
        StatusCode::PAYLOAD_TOO_LARGE
    );
}

#[tokio::test]
async fn scenario_requires_json_content_type() {
    let site = site();
    let router = site.signed_in_router().await;
    let mut request = same_origin("POST", PATH)
        .body(Body::from(scenario().to_string()))
        .unwrap();
    request
        .headers_mut()
        .remove(axum::http::header::CONTENT_TYPE);
    assert_eq!(
        router.oneshot(request).await.unwrap().status(),
        StatusCode::UNSUPPORTED_MEDIA_TYPE
    );
}

#[tokio::test]
async fn configured_rules_use_the_same_member_gate_and_return_only_manual_evidence() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/win-rules-v4.json"
    ))
    .unwrap();
    let mut input = json!({
        "draft": fixture["draft"],
        "columns": fixture["round"]["events"][7]["payload"]["columns"]
    });
    let site = site();
    let router = emotiona_api::app(site.config());
    assert_eq!(
        post(router.clone(), PATH, &input).await.0,
        StatusCode::UNAUTHORIZED
    );
    let router = signed_in(router, &site.sign_in().await);
    let (status, result) = post(router.clone(), PATH, &input).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["total"], "20000000");
    assert_eq!(
        result["candidates"],
        fixture["round"]["events"][8]["payload"]["candidates"]
    );
    assert_eq!(result["kind"], "manual-scenario");
    assert!(result.get("seed").is_none() && result.get("events").is_none());

    input["draft"]["winRules"]["between"] = json!("sum");
    input["draft"]["winRules"]["multipliers"] = json!([]);
    input["draft"]["winRules"]["rules"][1]["awards"][0]["amount"] = json!(u64::MAX.to_string());
    let (status, result) = post(router, PATH, &input).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(result["error"]["code"], "invalid_scenario");
    assert_eq!(
        result["error"]["message"],
        "The scenario award exceeds the exact payout limit."
    );
    assert!(result.get("candidates").is_none());
}
