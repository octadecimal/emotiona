use crate::common;

use axum::{Router, body::Body, http::StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;

const PATH: &str = "/api/v2/compare";
const GAME: &str = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const FOREIGN_GAME: &str = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const EXAMPLES: &str = include_str!("../../../../../docs/emotiona/symbol-model/v2/examples.json");

fn examples() -> Vec<Value> {
    serde_json::from_str(EXAMPLES).unwrap()
}

fn exchanges() -> Vec<Value> {
    examples()
        .into_iter()
        .filter(|example| example["request"]["path"] == PATH)
        .collect()
}

fn symbols(spec: Value) -> Value {
    json!({ "apiVersion": 2, "gameId": GAME, "spec": spec, "swaps": [] })
}

async fn post(router: Router, body: Value) -> (StatusCode, Value) {
    let reply = router
        .oneshot(
            common::same_origin("POST", PATH)
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = reply.status();
    let body = common::body_bytes(reply.into_body()).await;
    (status, serde_json::from_slice(&body).unwrap())
}

#[tokio::test]
async fn aligns_fixed_and_symbol_returns_in_both_directions() {
    let site = common::site().without_static();
    let router = site.signed_in_router().await;
    let exchange = exchanges()
        .into_iter()
        .find(|exchange| exchange["name"] == "compare-symbol-and-fixed")
        .unwrap();
    let body = &exchange["request"]["body"];
    let original = &exchange["response"]["body"];
    let (status, reversed) = post(
        router,
        json!({ "active": body["baseline"], "baseline": body["active"] }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{reversed}");
    assert_eq!(reversed["keys"], original["keys"]);
    assert_eq!(reversed["sharedSeeds"], 2);
    assert_eq!(reversed["active"], original["baseline"]);
    assert_eq!(reversed["baseline"], original["active"]);
    assert_eq!(reversed["candidateRtpDelta"], "80/9");
    assert_eq!(reversed["retainedRtpDelta"], "-25/2");
}

#[tokio::test]
async fn matches_the_shared_v2_comparison_exchanges() {
    let site = common::site().without_static();
    let router = site.signed_in_router().await;
    for exchange in exchanges() {
        let name = exchange["name"].as_str().unwrap();
        let expected = &exchange["response"];
        let (status, body) = post(router.clone(), exchange["request"]["body"].clone()).await;
        assert_eq!(
            u64::from(status.as_u16()),
            expected["status"].as_u64().unwrap(),
            "{name}: {body}"
        );
        if status.is_success() {
            assert_eq!(body, expected["body"], "{name}");
        } else {
            assert_eq!(
                body["error"]["code"], expected["body"]["error"]["code"],
                "{name}"
            );
            assert_eq!(
                body["error"]["path"], expected["body"]["error"]["path"],
                "{name}"
            );
        }
    }
}

#[tokio::test]
async fn rejects_different_game_ids_before_decoding_or_evaluating_either_spec() {
    let site = common::site().without_static();
    let active = symbols(Value::Null);
    let mut baseline = active.clone();
    baseline["gameId"] = json!(FOREIGN_GAME);
    let body = json!({ "active": active, "baseline": baseline });
    let (status, _) = post(site.router(), body.clone()).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, result) = post(site.signed_in_router().await, body).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{result}");
    assert_eq!(result["error"]["code"], "different_games");
    assert_eq!(result["error"]["path"], "/active/gameId");
}

#[tokio::test]
async fn merges_equal_returns_from_unequal_stakes_with_independent_quotas() {
    let site = common::site().without_static();
    let router = site.signed_in_router().await;
    let exchange = exchanges()
        .into_iter()
        .find(|exchange| exchange["name"] == "compare-edited-order")
        .unwrap();
    let mut single = exchange["request"]["body"]["baseline"]["spec"].clone();
    single["budget"] = json!(1024);
    single["rtpMicros"] = json!(25_000_000);
    single["model"]["symbols"][0]["tiers"][0]["award"] = json!(50);
    single["model"]["symbols"][1]["tiers"] = json!([]);
    single["quotas"] = json!({"mode": "explicit", "counts": [
        {"key": "0/1", "count": 1}, {"key": "1/2", "count": 3}
    ]});
    let mut double = single.clone();
    double["model"]["rows"] = json!(2);
    double["model"]["rules"]["paths"] = json!([[0, 0, 0], [1, 1, 1]]);
    double["model"]["symbols"][0]["tiers"][0]["award"] = json!(100);
    double["model"]["symbols"].as_array_mut().unwrap().reverse();
    double["quotas"] = json!({"mode": "explicit", "counts": [
        {"key": "0/1", "count": 3}, {"key": "1/2", "count": 1}, {"key": "1/1", "count": 0}
    ]});
    let (status, result) = post(
        router,
        json!({ "active": symbols(single), "baseline": symbols(double) }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["keys"], json!(["0/1", "1/2", "1/1"]));
    assert_eq!(result["active"]["quotas"], json!([1, 3, null]));
    assert_eq!(result["baseline"]["quotas"], json!([3, 1, 0]));
    assert_eq!(result["active"]["retained"]["counts"], json!([1, 3, 0]));
    assert_eq!(result["baseline"]["retained"]["counts"], json!([3, 1, 0]));
    assert_eq!(result["retainedRtpDelta"], "25/1");
}

#[tokio::test]
async fn rejects_duplicate_fields_and_limits_comparison_with_the_shared_run_slots() {
    let site = common::site().without_static().runs(1);
    let router = site.signed_in_router().await;
    let duplicate = router
        .clone()
        .oneshot(
            common::same_origin("POST", PATH)
                .body(Body::from(r#"{"active":{},"active":{},"baseline":{}}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(duplicate.status(), StatusCode::BAD_REQUEST);

    let slot = site.run_limit.acquire().await.unwrap();
    let reply = router
        .oneshot(
            common::same_origin("POST", PATH)
                .body(Body::from("{}"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(reply.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert!(reply.headers().contains_key("retry-after"));
    drop(slot);
}

#[tokio::test]
async fn preserves_an_observed_key_missing_from_the_sampled_forecast() {
    let site = common::site().without_static();
    let router = site.signed_in_router().await;
    let examples = examples();
    let run = |name: &str| {
        examples
            .iter()
            .find(|example| example["name"] == name)
            .unwrap()["request"]["body"]
            .clone()
    };
    let (status, result) = post(
        router,
        json!({
            "active": symbols(run("sampled-run-with-unseen-key")),
            "baseline": symbols(run("empty-run")),
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["keys"], json!(["0/1", "1/2", "1/1", "3/1"]));
    assert_eq!(result["active"]["method"], "estimated");
    assert_eq!(result["active"]["quotas"], json!([1, 0, null, null]));
    assert_eq!(result["active"]["candidates"]["counts"][2], 1);
    assert_eq!(result["active"]["retained"]["counts"][2], 0);
    assert_eq!(result["active"]["deficits"][2], 0);
    assert_eq!(result["baseline"]["quotas"][2], 1);
    assert_eq!(result["baseline"]["candidates"]["counts"][2], 0);
    assert_eq!(result["baseline"]["deficits"][2], 1);
}
