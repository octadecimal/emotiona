use crate::common;

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header::CONTENT_TYPE},
};
use serde_json::Value;
use tower::ServiceExt;

const EXAMPLES: &str = include_str!("../../../../../docs/emotiona/reel-strips/v3/examples.json");

async fn post(router: Router, path: &str, body: impl Into<Body>) -> (StatusCode, Value) {
    read(
        router,
        common::same_origin("POST", path).body(body.into()).unwrap(),
    )
    .await
}

async fn read(router: Router, request: Request<Body>) -> (StatusCode, Value) {
    let reply = router.oneshot(request).await.unwrap();
    let status = reply.status();
    let body = common::body_bytes(reply.into_body()).await;
    (status, serde_json::from_slice(&body).unwrap())
}

#[tokio::test]
async fn detail_without_a_fingerprint_still_verifies_the_submitted_fit() {
    let router = common::site().without_static().signed_in_router().await;
    let mut body = example("starter-winning-detail")["request"]["body"].clone();
    body.as_object_mut().unwrap().remove("runFingerprint");
    body["spec"]["quotas"] =
        serde_json::json!({"mode":"explicit","counts":[{"key":"0/1","count":1}]});
    assert_problem(
        post(router, "/api/v3/detail", body.to_string()).await,
        422,
        "invalid_quota_total",
        "/spec/quotas/counts",
    );
}

fn example(name: &str) -> Value {
    serde_json::from_str::<Vec<Value>>(EXAMPLES)
        .unwrap()
        .into_iter()
        .find(|value| value["name"] == name)
        .unwrap()
}

fn assert_problem((status, body): (StatusCode, Value), expected: u16, code: &str, path: &str) {
    assert_eq!(status.as_u16(), expected, "{body}");
    assert_eq!(body["error"]["code"], code, "{body}");
    assert_eq!(body["error"]["path"], path, "{body}");
}

#[tokio::test]
async fn authorizes_each_temporary_calculation_and_requires_utf8_json() {
    use axum::http::{
        Request,
        header::{ORIGIN, RETRY_AFTER},
    };

    let site = common::site().without_static().runs(1);
    let router = site.signed_in_router().await;
    let path = "/api/v3/forecast";
    let input = example("lines-aabb")["request"]["body"].to_string();
    let (status, body) = post(site.router(), path, vec![255]).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "unauthenticated");

    let foreign = Request::post(path)
        .header(ORIGIN, "http://other.test")
        .header("content-type", "application/json")
        .body(Body::from(vec![255]))
        .unwrap();
    let denied = read(router.clone(), foreign).await;
    assert_eq!(denied.0, StatusCode::FORBIDDEN);
    assert_eq!(denied.1["error"]["code"], "forbidden_origin");

    for (content_type, expected) in [
        (
            "application/json; charset=latin1",
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
        ),
        ("application/json; charset=\"UTF-8\"", StatusCode::OK),
    ] {
        let request = Request::post(path)
            .header("content-type", content_type)
            .body(Body::from(input.clone()))
            .unwrap();
        assert_eq!(read(router.clone(), request).await.0, expected);
    }
    assert_problem(
        post(router.clone(), path, vec![255]).await,
        400,
        "malformed_json",
        "",
    );

    let slot = site.run_limit.acquire().await.unwrap();
    let busy = router
        .clone()
        .oneshot(
            common::same_origin("POST", path)
                .body(Body::from(input.clone()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(busy.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(busy.headers()[RETRY_AFTER], "1");
    let body: Value = serde_json::from_slice(&common::body_bytes(busy.into_body()).await).unwrap();
    assert_eq!(body["error"]["code"], "service_busy");
    drop(slot);
    assert_eq!(post(router.clone(), path, input).await.0, StatusCode::OK);
    let logout = router
        .clone()
        .oneshot(
            common::same_origin("POST", "/api/auth/logout")
                .body(Body::from("{}"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert!(logout.status().is_success());
    assert_eq!(post(router, path, "{}").await.0, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn enforces_inclusive_utf8_limits_on_whole_documents() {
    use emotiona_core::reels::WireDocument;

    let router = common::site().without_static().signed_in_router().await;
    for (name, document) in [
        ("compare-reels-and-symbols", WireDocument::Request),
        ("replay-starter-recovery", WireDocument::ReplayRequest),
    ] {
        let fixture = example(name);
        let path = fixture["request"]["path"].as_str().unwrap();
        let mut input = fixture["request"]["body"].to_string();
        // JSON permits trailing ASCII whitespace. The document limit includes it.
        input.push_str(&" ".repeat(document.max_bytes() - input.len()));
        assert_eq!(
            post(router.clone(), path, input.clone()).await.0,
            StatusCode::OK
        );
        input.push(' ');
        assert_problem(
            post(router.clone(), path, input).await,
            413,
            "request_too_large",
            "",
        );
    }
}

#[tokio::test]
async fn stale_guards_reject_an_edited_hash_and_verify_each_legacy_leg_version() {
    let router = common::site().without_static().signed_in_router().await;
    let edited_file = example("export-ordered-edits");
    let stale = &edited_file["response"]["body"]["fingerprint"];
    for (fixture, path, pointer) in [
        ("export-ordered-edits", "/api/v3/export", "/runFingerprint"),
        ("ordered-swaps", "/api/v3/swaps", "/runFingerprint"),
        (
            "compare-edited-and-rotated",
            "/api/v3/compare",
            "/active/runFingerprint",
        ),
    ] {
        let mut input = example(fixture)["request"]["body"].clone();
        if path.ends_with("compare") {
            input["active"]["runFingerprint"] = stale.clone();
        } else {
            input["runFingerprint"] = stale.clone();
        }
        assert_problem(
            post(router.clone(), path, input.to_string()).await,
            409,
            "stale_run",
            pointer,
        );
    }

    let mut input = example("compare-reels-and-symbols")["request"]["body"].clone();
    input["baseline"]["spec"]["versions"]["estimator"] = 2.into();
    assert_problem(
        post(router.clone(), "/api/v3/compare", input.to_string()).await,
        422,
        "unsupported_api_version",
        "/baseline/spec/versions",
    );
    input["baseline"]["apiVersion"] = 4.into();
    assert_problem(
        post(router, "/api/v3/compare", input.to_string()).await,
        422,
        "unsupported_api_version",
        "/baseline/apiVersion",
    );
}

#[tokio::test]
async fn replay_rejects_noncanonical_integer_tokens_and_malformed_edit_fields() {
    let router = common::site().without_static().signed_in_router().await;
    let fixture = example("replay-ordered-edits");
    let mut input = fixture["request"]["body"].clone();
    let path = "/api/v3/replay";
    let mut template = input.clone();
    assert_eq!(template["plan"]["quotas"][1]["count"], 0);
    template["plan"]["quotas"][1]["count"] = Value::String("INTEGER_TOKEN".into());
    for alternative in ["-0", "0.0", "0e0"] {
        let document = template
            .to_string()
            .replace("\"INTEGER_TOKEN\"", alternative);
        assert_problem(
            post(router.clone(), path, document).await,
            422,
            "bundle_mismatch",
            "/plan",
        );
    }
    for (index, pointer) in [(0, "/swaps/0/retainedSeed"), (1, "/swaps/1/retainedSeed")] {
        let mut malformed = input.clone();
        malformed["swaps"][index]["retainedSeed"] = Value::String("17".into());
        assert_problem(
            post(router.clone(), path, malformed.to_string()).await,
            422,
            "invalid_run_spec",
            pointer,
        );
    }
    input["spec"]["versions"]["engine"] = 2.into();
    assert_problem(
        post(router, path, input.to_string()).await,
        422,
        "unsupported_bundle_version",
        "/spec/versions",
    );
}

#[tokio::test]
async fn rejects_missing_and_foreign_version_tuples_at_each_boundary() {
    let router = common::site().without_static().signed_in_router().await;
    let mut forecast = example("lines-aabb")["request"]["body"].clone();
    forecast.as_object_mut().unwrap().remove("versions");
    assert_problem(
        post(router.clone(), "/api/v3/forecast", forecast.to_string()).await,
        422,
        "unsupported_api_version",
        "/versions",
    );

    let mut comparison = example("compare-reels-and-symbols")["request"]["body"].clone();
    comparison["baseline"]["spec"]
        .as_object_mut()
        .unwrap()
        .remove("versions");
    assert_problem(
        post(router.clone(), "/api/v3/compare", comparison.to_string()).await,
        422,
        "unsupported_api_version",
        "/baseline/spec/versions",
    );

    let mut replay = example("replay-starter-recovery")["request"]["body"].clone();
    replay["plan"]["forecast"]["versions"]
        .as_object_mut()
        .unwrap()
        .remove("fitter");
    assert_problem(
        post(router.clone(), "/api/v3/replay", replay.to_string()).await,
        422,
        "unsupported_bundle_version",
        "/plan/forecast/versions",
    );
    replay.as_object_mut().unwrap().remove("bundleVersion");
    assert_problem(
        post(router, "/api/v3/replay", replay.to_string()).await,
        422,
        "unsupported_bundle_version",
        "/bundleVersion",
    );
}

#[tokio::test]
async fn applies_a_combined_admission_bound_before_running_two_reel_legs() {
    let router = common::site().without_static().signed_in_router().await;
    let mut side = example("compare-edited-and-rotated")["request"]["body"]["active"].clone();
    side.as_object_mut().unwrap().remove("runFingerprint");
    side["spec"]["budget"] = 350_000.into();
    side["swaps"] = serde_json::json!([]);
    side["spec"]["model"]["rules"]["paths"] = serde_json::json!(
        (0..32)
            .map(|n| (0..5).map(|column| (n >> column) & 1).collect::<Vec<_>>())
            .collect::<Vec<_>>()
    );
    assert_eq!(
        post(router.clone(), "/api/v3/plan", side["spec"].to_string())
            .await
            .0,
        StatusCode::OK
    );
    let input = serde_json::json!({"active": side, "baseline": side});
    assert_problem(
        post(router, "/api/v3/compare", input.to_string()).await,
        422,
        "model_limit",
        "/active/spec/model",
    );
}

#[tokio::test]
async fn serves_the_independently_verified_reel_exchanges() {
    let site = common::site().without_static();
    let router = site.signed_in_router().await;
    for exchange in serde_json::from_str::<Vec<Value>>(EXAMPLES).unwrap() {
        let name = exchange["name"].as_str().unwrap();
        let request = &exchange["request"];
        let path = request["path"].as_str().unwrap();
        let input = request["rawBody"]
            .as_str()
            .map_or_else(|| request["body"].to_string(), str::to_owned);
        let mut req = common::same_origin("POST", path)
            .body(Body::from(input))
            .unwrap();
        if let Some(content_type) = request["contentType"].as_str() {
            req.headers_mut()
                .insert(CONTENT_TYPE, content_type.parse().unwrap());
        }
        let (status, body) = read(router.clone(), req).await;
        let expected = &exchange["response"];
        assert_eq!(
            u64::from(status.as_u16()),
            expected["status"].as_u64().unwrap(),
            "{name}: {body}"
        );
        if status.is_success() {
            assert_eq!(body, expected["body"], "{name}");
        } else {
            for field in ["code", "path", "key", "support"] {
                assert_eq!(
                    body["error"][field], expected["body"]["error"][field],
                    "{name}: {body}"
                );
            }
        }
    }
}

#[tokio::test]
async fn arrangement_search_preserves_line_marginals_and_uses_authenticated_slots() {
    let site = common::site().without_static().runs(1);
    let router = site.signed_in_router().await;
    let path = "/api/v3/search";
    let spec = example("starter-plan")["request"]["body"].clone();
    let input = serde_json::json!({"spec": spec, "swaps": []}).to_string();
    let (status, body) = post(site.router(), path, input.clone()).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
    let slot = site.run_limit.acquire().await.unwrap();
    let (status, body) = post(router.clone(), path, input.clone()).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "service_busy");
    drop(slot);

    let (status, result) = post(router.clone(), path, input.clone()).await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["selected"]["index"], 10);
    assert_eq!(result["source"]["forecast"]["expectedRtp"], "675/4");
    assert_eq!(result["finalists"][0]["forecast"]["expectedRtp"], "675/4");
    assert_eq!(result["source"]["estimate"]["limitingRatio"], "648/43");
    assert_eq!(
        result["finalists"][0]["estimate"]["limitingRatio"],
        "15552/1267"
    );
    assert_eq!(
        result["selected"]["spec"]["fitBasis"]["strips"],
        spec["model"]["strips"]
    );
    let original = spec["model"]["strips"].as_array().unwrap();
    let variant = result["selected"]["spec"]["model"]["strips"]
        .as_array()
        .unwrap();
    assert_ne!(variant, original);
    for (old, new) in original.iter().zip(variant) {
        let counts = |strip: &Value| {
            let mut symbols: Vec<_> = strip
                .as_array()
                .unwrap()
                .iter()
                .map(Value::as_u64)
                .collect();
            symbols.sort_unstable();
            symbols
        };
        assert_eq!(counts(old), counts(new));
    }
    assert_eq!(post(router, path, input).await.1, result);
}
