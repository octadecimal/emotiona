use crate::common;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{StatusCode, header::CONTENT_TYPE},
};
use emotiona_core::{
    Quotas, RunSpec, Volatility,
    swaps::{Swap, fingerprint},
};
use serde_json::{Value, json};
use tower::ServiceExt;

const EXPORT: &str = "/api/v1/export";
const REPLAY: &str = "/api/v1/replay";
const GAME_ID: &str = "00000000-0000-4000-8000-000000000001";
const FILE_LIMIT: usize = 8 * 1024 * 1024;

async fn exchange(
    router: &Router,
    path: &str,
    body: impl Into<Body>,
) -> (StatusCode, Value, usize) {
    let response = router
        .clone()
        .oneshot(common::same_origin("POST", path).body(body.into()).unwrap())
        .await
        .unwrap();
    let (parts, body) = response.into_parts();
    let bytes = to_bytes(body, FILE_LIMIT).await.unwrap();
    assert_eq!(parts.headers[CONTENT_TYPE], "application/json");
    (
        parts.status,
        serde_json::from_slice(&bytes).unwrap(),
        bytes.len(),
    )
}

async fn export(router: &Router, spec: &Value, swaps: Value) -> Value {
    let (status, bundle, _) = exchange(
        router,
        EXPORT,
        json!({"gameId":GAME_ID,"title":"Solar Ridge","spec":spec,"swaps":swaps}).to_string(),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{bundle}");
    bundle
}

fn solar(budget: u32) -> Value {
    json!({
        "seed":48291,"poolSize":100000,"budget":budget,"rtpPercent":96,"hitPercent":30,
        "volatility":"medium","quotas":{"mode":"fitted"},
        "thresholds":[0.776,0.87,0.931,0.969,0.986,0.995,0.9986,0.9997,1]
    })
}

#[tokio::test]
async fn replays_pool_and_90k_diagnostic_with_original_run_and_ordered_swaps() {
    let site = common::site().without_static();
    let router = site.signed_in_router().await;
    for (budget, kind) in [(500_000, "pool"), (90_000, "diagnostic")] {
        let spec = solar(budget);
        let swaps = if kind == "pool" {
            json!([{"retainedSeed":48293,"replacementSeed":138402}])
        } else {
            json!([])
        };
        let bundle = export(&router, &spec, swaps.clone()).await;
        assert_eq!(bundle["kind"], kind);
        assert_eq!(bundle["schemaVersion"], 1);
        assert_eq!(bundle["engineVersion"], 1);
        assert!(bundle.get("runId").is_none());
        let (status, original, _) = exchange(&router, "/api/v1/runs", spec.to_string()).await;
        assert_eq!(status, StatusCode::OK);
        let mut order = original["shuffledSeeds"].as_array().unwrap().clone();
        if kind == "pool" {
            let slot = order.iter().position(|seed| seed == 48293).unwrap();
            order[slot] = json!(138402);
            let undone = export(&router, &spec, json!([])).await;
            assert_eq!(undone["shuffledSeeds"], original["shuffledSeeds"]);
            assert_ne!(undone["fingerprint"], bundle["fingerprint"]);
        } else {
            assert!(order.len() <= 90_000);
            assert_eq!(bundle["checks"]["poolSize"], false);
        }
        assert_eq!(bundle["shuffledSeeds"], json!(order));
        // Value serializes keys in sorted order, independently of the original wire order.
        let (status, replay, _) = exchange(
            &router,
            REPLAY,
            format!(" \n{}\t", serde_json::to_string_pretty(&bundle).unwrap()),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(replay["run"], original);
        assert_eq!(replay["gameId"], GAME_ID);
        assert_eq!(replay["swaps"], swaps);
        assert_eq!(replay["fingerprint"], bundle["fingerprint"]);
        assert!(replay.get("shuffledSeeds").is_none());
    }
}

fn all_zero(pool: u32, budget: u32, seed: u32) -> Value {
    json!({
        "seed":seed,"poolSize":pool,"budget":budget,"rtpPercent":96,"hitPercent":30,
        "volatility":"medium","quotas":{"mode":"fixed","counts":[pool,0,0,0,0,0,0,0,0]},
        "thresholds":[1,1,1,1,1,1,1,1,1]
    })
}

#[tokio::test]
async fn rejects_corrupt_metadata_and_results() {
    let site = common::site().without_static();
    let router = site.signed_in_router().await;
    let bundle = export(&router, &all_zero(4, 6, 1), json!([])).await;
    let mut reordered = bundle["shuffledSeeds"].clone();
    reordered.as_array_mut().unwrap().swap(0, 1);
    let mut duplicate = bundle["shuffledSeeds"].clone();
    duplicate[1] = duplicate[0].clone();
    for (pointer, replacement, code, path) in [
        (
            "/schemaVersion",
            json!(2),
            "unsupported_bundle_version",
            "/schemaVersion",
        ),
        (
            "/engineVersion",
            json!(2),
            "unsupported_bundle_version",
            "/engineVersion",
        ),
        (
            "/gameId",
            json!("Solar Ridge"),
            "invalid_run_spec",
            "/gameId",
        ),
        (
            "/gameId",
            json!("ABCD0000-0000-4000-8000-000000000001"),
            "invalid_run_spec",
            "/gameId",
        ),
        (
            "/gameId",
            json!("abcd0000-0000-5000-8000-000000000001"),
            "invalid_run_spec",
            "/gameId",
        ),
        (
            "/gameId",
            json!("abcd0000-0000-4000-7000-000000000001"),
            "invalid_run_spec",
            "/gameId",
        ),
        (
            "/title",
            json!("🌲".repeat(257)),
            "invalid_run_spec",
            "/title",
        ),
        (
            "/spec/thresholds/0",
            json!(0.99),
            "bundle_mismatch",
            "/fingerprint",
        ),
        (
            "/swaps",
            json!([{"retainedSeed":1,"replacementSeed":5}]),
            "bundle_mismatch",
            "/fingerprint",
        ),
        ("/checks/rtp", json!(true), "bundle_mismatch", "/checks"),
        ("/kind", json!("pool"), "bundle_mismatch", "/kind"),
        (
            "/shuffledSeeds",
            reordered,
            "bundle_mismatch",
            "/shuffledSeeds",
        ),
        (
            "/shuffledSeeds",
            duplicate,
            "invalid_run_spec",
            "/shuffledSeeds",
        ),
        (
            "/shuffledSeeds",
            json!([1, 2, 3, 4, 5]),
            "invalid_run_spec",
            "/shuffledSeeds",
        ),
    ] {
        let mut corrupt = bundle.clone();
        *corrupt.pointer_mut(pointer).unwrap() = replacement;
        let (status, error, _) = exchange(&router, REPLAY, corrupt.to_string()).await;
        assert_eq!(
            status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{pointer}: {error}"
        );
        assert_eq!(error["error"]["code"], code, "{pointer}");
        assert_eq!(error["error"]["path"], path, "{pointer}");
    }

    let mut extra = bundle.clone();
    extra["runId"] = json!("session-only");
    let (status, error, _) = exchange(&router, REPLAY, extra.to_string()).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["path"], "/runId");
    let serialized = bundle.to_string();
    let repeated = serialized.replacen("\"rtp\":false", "\"rtp\":false,\"r\\u0074p\":true", 1);
    for body in [serialized[..serialized.len() - 1].to_owned(), repeated] {
        let (status, error, _) = exchange(&router, REPLAY, body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(error["error"]["code"], "malformed_json");
    }
}

#[tokio::test]
async fn fingerprints_keep_the_order_of_independent_edits() {
    let site = common::site().without_static();
    let router = site.signed_in_router().await;
    let first = json!({"retainedSeed":1,"replacementSeed":5});
    let second = json!({"retainedSeed":2,"replacementSeed":6});
    let mut bundle = export(&router, &all_zero(4, 6, 1), json!([first, second])).await;
    let reversed = export(&router, &all_zero(4, 6, 1), json!([second, first])).await;
    assert_eq!(bundle["shuffledSeeds"], reversed["shuffledSeeds"]);
    assert_ne!(bundle["fingerprint"], reversed["fingerprint"]);
    bundle["swaps"] = reversed["swaps"].clone();
    let (status, error, _) = exchange(&router, REPLAY, bundle.to_string()).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["path"], "/fingerprint");
}

#[tokio::test]
async fn does_not_carry_tight_run_swap_to_variant_odds_even_with_recomputed_fingerprint() {
    let site = common::site().without_static();
    let router = site.signed_in_router().await;
    let swap = Swap {
        retained_seed: 48293,
        replacement_seed: 138402,
    };
    let swaps =
        json!([{"retainedSeed":swap.retained_seed,"replacementSeed":swap.replacement_seed}]);
    let tight = export(&router, &solar(110_000), swaps.clone()).await;
    assert_eq!(tight["kind"], "diagnostic");
    assert!(
        tight["shuffledSeeds"]
            .as_array()
            .unwrap()
            .contains(&json!(138402))
    );
    let (status, _, _) = exchange(&router, REPLAY, tight.to_string()).await;
    assert_eq!(status, StatusCode::OK);

    let reference: Value = serde_json::from_str(include_str!(
        "../../../../../docs/emotiona/solar-ridge/reference/runs.json"
    ))
    .unwrap();
    let odds = &reference["runs"][2]["thresholds"];
    let mut variant = solar(110_000);
    variant["thresholds"] = odds.clone();
    let mut tampered = export(&router, &variant, json!([])).await;
    tampered["swaps"] = swaps;
    tampered["fingerprint"] = json!(fingerprint(
        &RunSpec {
            seed: 48291,
            budget: 110000,
            pool_size: 100000,
            rtp_percent: 96.0,
            hit_percent: 30.0,
            volatility: Volatility::Medium,
            quotas: Quotas::Fitted,
            thresholds: serde_json::from_value(odds.clone()).unwrap(),
        },
        &[swap]
    ));
    let (status, error, _) = exchange(&router, REPLAY, tampered.to_string()).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["code"], "invalid_swap");
    assert_eq!(error["error"]["path"], "/swaps/0");
}

#[tokio::test]
async fn bounds_streamed_requests_and_replays_a_maximum_size_run() {
    let site = common::site().without_static();
    let router = site.signed_in_router().await;
    let spec = all_zero(500_000, 500_000, u32::MAX - 499_999);
    let bundle = export(&router, &spec, json!([])).await;
    assert_eq!(bundle["kind"], "diagnostic");
    assert_eq!(bundle["shuffledSeeds"].as_array().unwrap().len(), 500_000);
    let mut exact = bundle.to_string();
    exact.extend(std::iter::repeat_n(' ', FILE_LIMIT - exact.len()));
    let streamed = |raw: String| Body::from_stream(Body::from(raw).into_data_stream());
    let (status, opened, size) = exchange(&router, REPLAY, streamed(exact.clone())).await;
    assert_eq!(status, StatusCode::OK);
    assert!(size < FILE_LIMIT);
    assert_eq!(opened["run"]["shuffledSeeds"], bundle["shuffledSeeds"]);
    assert_eq!(
        opened["run"]["drawBuckets"].as_array().unwrap().len(),
        500_000
    );
    let (status, error, _) = exchange(&router, REPLAY, streamed(exact + " ")).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(error["error"]["code"], "request_too_large");
    assert!(
        error["error"]["message"]
            .as_str()
            .unwrap()
            .contains("8 MiB")
    );

    let mut export_input = json!({"gameId": GAME_ID, "title": "🌲".repeat(256), "spec": all_zero(4, 6, 1), "swaps": []}).to_string();
    export_input.extend(std::iter::repeat_n(' ', 65_536 - export_input.len()));
    let (status, bundle, _) = exchange(&router, EXPORT, streamed(export_input.clone())).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bundle["title"], "🌲".repeat(256));
    let (status, error, _) = exchange(&router, EXPORT, streamed(export_input + " ")).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert!(
        error["error"]["message"]
            .as_str()
            .unwrap()
            .contains("64 KiB")
    );
}

#[tokio::test]
async fn signed_out_bundle_requests_are_rejected_before_body_validation() {
    let site = common::site().without_static();
    let router = site.router();
    for path in [EXPORT, REPLAY] {
        let (status, error, _) = exchange(&router, path, "{").await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(error["error"]["code"], "unauthenticated");
    }
}
