use crate::common;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{StatusCode, header::CACHE_CONTROL},
};
use common::{same_origin, signed_in, site};
use serde_json::{Value, json};
use tower::ServiceExt as _;

const PATH: &str = "/api/studio/feature-test";

fn input() -> Value {
    let draft: Value = serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/free-spins-v5.json"
    ))
    .unwrap();
    let mut seed = [0; 32];
    seed[31] = 3;
    json!({ "draft": draft, "seed": seed, "rules": { "stepLimit": 4096, "cap": null } })
}

async fn post(router: Router, path: &str, body: String) -> (StatusCode, Value) {
    let response = router
        .oneshot(same_origin("POST", path).body(Body::from(body)).unwrap())
        .await
        .unwrap();
    let status = response.status();
    if status.is_success() {
        assert_eq!(response.headers()[CACHE_CONTROL], "private, no-store");
    }
    let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn forced_feature_tests_require_a_session_and_a_bounded_v5_request() {
    let site = site();
    let router = emotiona_api::app(site.config());
    let (status, _) = post(router.clone(), PATH, input().to_string()).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let router = signed_in(router, &site.sign_in().await);

    let (status, _) = post(
        router.clone(),
        PATH,
        " ".repeat(1024 * 1024 + 64 * 1024 + 1),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);

    let mut value = input();
    value["draft"]["freeSpins"]["entryThreshold"] = json!(16);
    let (status, error) = post(router.clone(), PATH, value.to_string()).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["path"], "draft");

    let mut value = input();
    value["draft"].as_object_mut().unwrap().remove("freeSpins");
    value["draft"]["evaluatorVersion"] = json!(4);
    let (status, error) = post(router.clone(), PATH, value.to_string()).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["path"], "draft");

    for (limit, code) in [
        (0, "invalid_round_rules"),
        (30, "round_step_limit"),
        (4097, "invalid_round_rules"),
    ] {
        let mut value = input();
        value["rules"]["stepLimit"] = json!(limit);
        let (status, error) = post(router.clone(), PATH, value.to_string()).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(error["error"]["code"], code);
        assert!(error.get("events").is_none());
    }
}

#[tokio::test]
async fn forced_response_contains_only_scenario_events_and_leaves_seeded_replay_natural() {
    let site = site();
    let router = signed_in(emotiona_api::app(site.config()), &site.sign_in().await);
    let mut value = input();
    value["draft"]["freeSpins"]["symbolId"] = json!("a");
    value["draft"]["freeSpins"]["retriggerThreshold"] = json!(1);

    let (status, forced) = post(router.clone(), PATH, value.to_string()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(forced["kind"], "forced-final-spin");
    assert_eq!(forced.as_object().unwrap().len(), 2);
    let events = forced["events"].as_array().unwrap();
    assert_eq!(events.last().unwrap()["runningTotal"], "17000000");
    let counters: Vec<_> = events
        .iter()
        .filter_map(|event| {
            let payload = &event["payload"];
            (payload["id"] == "spins-remaining")
                .then(|| payload["value"]["value"].as_u64().unwrap())
        })
        .collect();
    assert_eq!(counters, [2, 1, 0, 3, 2, 1, 0]);
    assert_eq!(
        post(router.clone(), PATH, value.to_string()).await.1,
        forced
    );

    let mut annotated = value.clone();
    annotated["includeExecutionEvidence"] = json!(true);
    let (status, observed) = post(router.clone(), PATH, annotated.to_string()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(observed["rules"], value["rules"]);
    assert_eq!(observed["events"], forced["events"]);
    assert!(observed.get("maximumReturn").is_none());

    let mut opted_in = value.clone();
    opted_in["rules"]["cap"] = json!("10000000");
    opted_in["draft"]["maximumReturnPolicy"] = json!({"version": 1, "kind": "pool-exclusion"});
    let (status, observed) = post(router.clone(), PATH, opted_in.to_string()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(observed["rules"], opted_in["rules"]);
    assert_eq!(
        observed["maximumReturn"],
        json!({
            "policy": opted_in["draft"]["maximumReturnPolicy"],
            "rawAward":"17000000", "creditedAward":"17000000", "poolEligible":false
        })
    );
    assert!(observed.get("snapshotId").is_none());
    assert!(observed.get("seed").is_none());

    let (status, seeded) = post(router, "/api/studio/seeded-round", value.to_string()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(seeded["evaluatorVersion"], 5);
    assert!(seeded["snapshotId"].as_str().is_some());
    assert_eq!(seeded["total"], "2000000");
}

#[tokio::test]
async fn forced_grid_uses_a_scenario_envelope_and_the_seeded_endpoint_rejects_it() {
    let site = site();
    let router = signed_in(emotiona_api::app(site.config()), &site.sign_in().await);
    let mut value = input();
    let draft = value["draft"].as_object_mut().unwrap();
    draft.remove("freeSpins");
    draft.insert("evaluatorVersion".into(), json!(7));
    draft.insert(
        "gridEffects".into(),
        json!({ "repeat":"respin", "limit":1, "refill":[["star", 1]], "actions":[] }),
    );
    value["forcedSymbol"] = json!("a");
    let (status, scenario) = post(router.clone(), PATH, value.to_string()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(scenario["kind"], "forced-grid-effects");
    assert_eq!(scenario.as_object().unwrap().len(), 2);
    let events = scenario["events"].as_array().unwrap();
    assert!(events.iter().any(|event| {
        let payload = &event["payload"];
        payload["operation"] == "forced-grid"
            && payload["before"][0] == json!(["star", "star", "star"])
            && payload["after"][0] == json!(["a", "a", "a"])
    }));
    assert_eq!(events.last().unwrap()["runningTotal"], "3000000");

    let replay = "/api/studio/seeded-round";
    assert_eq!(
        post(router.clone(), replay, value.to_string()).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    value.as_object_mut().unwrap().remove("forcedSymbol");
    let (status, seeded) = post(router, replay, value.to_string()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(seeded["total"], "4000000");
    assert_eq!(seeded["evaluatorVersion"], 7);
    assert_ne!(seeded["events"], scenario["events"]);
}
