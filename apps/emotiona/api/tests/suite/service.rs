use crate::common;

use axum::{
    body::{Body, Bytes, to_bytes},
    http::{Request, StatusCode, header::CONTENT_TYPE},
};
use emotiona_core::{BUCKETS, Quotas, RunSpec, Volatility, evaluate, evaluate_with_trace};
use serde_json::{Value, json};
use std::{collections::BTreeSet, time::Instant};
use tower::ServiceExt;

const EXAMPLES: &str =
    include_str!("../../../../../docs/emotiona/solar-ridge/service/examples.json");
const STUDY: &str = include_str!("../../../../../docs/emotiona/solar-ridge/service/study.json");
const REFERENCE: &str =
    include_str!("../../../../../docs/emotiona/solar-ridge/reference/runs.json");
const GAME_ID: &str = "12345678-1234-4321-8abc-123456789abc";
const OTHER_GAME_ID: &str = "12345678-1234-4321-8abc-123456789abd";

async fn exchange(
    path: &str,
    content_type: Option<&str>,
    body: impl Into<Body>,
) -> (StatusCode, Option<String>, Bytes) {
    let mut request = Request::post(path);
    if let Some(content_type) = content_type {
        request = request.header(CONTENT_TYPE, content_type);
    }
    let site = common::site().without_static();
    let response = site
        .signed_in_router()
        .await
        .oneshot(request.body(body.into()).unwrap())
        .await
        .unwrap();
    let (parts, body) = response.into_parts();
    let content_type = parts
        .headers
        .get(CONTENT_TYPE)
        .map(|value| value.to_str().unwrap().to_owned());
    let bytes = to_bytes(body, 9 * 1024 * 1024).await.unwrap();
    (parts.status, content_type, bytes)
}

async fn post(path: &str, body: &Value) -> (StatusCode, Value) {
    let (status, content_type, bytes) =
        exchange(path, Some("application/json"), body.to_string()).await;
    assert_eq!(content_type.as_deref(), Some("application/json"));
    (status, serde_json::from_slice(&bytes).unwrap())
}

fn fixtures(source: &str) -> Vec<Value> {
    serde_json::from_str(source).unwrap()
}

fn zero_targets(pool: u32, budget: u32, seed: u32) -> Value {
    json!({
        "seed": seed, "budget": budget, "poolSize": pool, "rtpPercent": 0, "hitPercent": 0,
        "volatility": "low", "quotas": {"mode": "fitted"}, "thresholds": [1,1,1,1,1,1,1,1,1]
    })
}

fn assert_error(actual: &Value, code: &str, path: Value) {
    assert!(
        actual["error"]["message"]
            .as_str()
            .is_some_and(|s| !s.is_empty())
    );
    let mut expected = json!({"error": {"code": code, "path": path}});
    expected["error"]["message"] = actual["error"]["message"].clone();
    assert_eq!(actual, &expected);
}

#[tokio::test]
async fn compare_measures_variant_against_tight_study_run() {
    let study = fixtures(STUDY);
    let spec = |name| &study.iter().find(|case| case["name"] == name).unwrap()["request"]["body"];
    let (status, result) = post(
        "/api/v1/compare",
        &json!({
            "active": {"gameId":GAME_ID, "spec":spec("variant-g32"), "swaps":[]},
            "baseline": {"gameId":GAME_ID, "spec":spec("tight"), "swaps":[]}
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["active"]["lastFillAt"], 101_960);
    assert_eq!(result["active"]["estimatedDraws"], "100348");
    assert_eq!(result["active"]["shortage"], 0);
    assert_eq!(result["baseline"]["lastFillAt"], Value::Null);
    assert_eq!(result["baseline"]["estimatedDraws"], "196667");
    assert_eq!(result["baseline"]["shortage"], 5_442);
    assert_eq!(result["baseline"]["candidateSupply"][1], -3_584);
    assert_eq!(result["baseline"]["candidateSupply"][7], 4);
    assert_eq!(result["sharedSeedCount"], 92_217);
    assert_eq!(result["sharedSeedPercent"], 92.217);
    assert_eq!(
        format!("{:+.2}", result["candidates"]["rtpPp"].as_f64().unwrap()),
        "+34.71"
    );
    assert_eq!(result["retained"]["count"], 5_442);
}

#[tokio::test]
async fn compare_rejects_missing_or_other_game_identity_before_generating() {
    // A zero pool is invalid even with matching IDs, so reaches generation only
    // after Compare accepts the two matching, well-formed identities.
    let uppercase = GAME_ID.to_uppercase();
    for (active, baseline, code, path) in [
        (
            GAME_ID,
            OTHER_GAME_ID,
            "mismatched_game_ids",
            "/baseline/gameId",
        ),
        (GAME_ID, " ", "invalid_run_spec", "/baseline/gameId"),
        (GAME_ID, &uppercase, "invalid_run_spec", "/baseline/gameId"),
        (
            "12345678-1234-5321-8abc-123456789abc",
            GAME_ID,
            "invalid_run_spec",
            "/active/gameId",
        ),
        ("", "", "invalid_run_spec", "/active/gameId"),
        (GAME_ID, GAME_ID, "empty_pool", "/active/spec/poolSize"),
    ] {
        let (status, error) = post(
            "/api/v1/compare",
            &json!({
                "active": {"gameId":active, "spec":zero_targets(0, 4, 0), "swaps":[]},
                "baseline": {"gameId":baseline, "spec":zero_targets(2, 4, 0), "swaps":[]}
            }),
        )
        .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_error(&error, code, json!(path));
    }
}

#[tokio::test]
async fn compare_accepts_two_full_compact_swap_chains_and_validates_tuples() {
    let start = u32::MAX - 2_000;
    let active: Vec<_> = (0..1_000)
        .map(|i| [start + 2 * i, start + 2 * (i + 1)])
        .collect();
    let baseline: Vec<_> = (0..1_000)
        .map(|i| [start + 1_000 + i, start + 1_001 + i])
        .collect();
    let mut request = json!({
        "active": {"gameId":GAME_ID, "spec":zero_targets(1, 2_001, start), "swaps":active},
        "baseline": {"gameId":GAME_ID, "spec":zero_targets(1, 1_001, start+1_000), "swaps":baseline}
    });
    assert!(request.to_string().len() <= 65_536);
    let (status, result) = post("/api/v1/compare", &request).await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["sharedSeedCount"], 1);
    assert_eq!(result["sharedSeedPercent"], 100.0);

    request["baseline"]["swaps"]
        .as_array_mut()
        .unwrap()
        .swap(998, 999);
    let (status, error) = post("/api/v1/compare", &request).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_error(&error, "invalid_swap", json!("/baseline/swaps/998"));

    for (pair, path) in [
        (json!([start]), "/baseline/swaps/998"),
        (json!([start, start + 1, start + 2]), "/baseline/swaps/998"),
        (
            json!({"retainedSeed":start, "replacementSeed":start+1}),
            "/baseline/swaps/998",
        ),
        (json!(["4294967293", start + 1]), "/baseline/swaps/998/0"),
        (
            json!([start, u64::from(u32::MAX) + 1]),
            "/baseline/swaps/998/1",
        ),
    ] {
        request["baseline"]["swaps"][998] = pair;
        let (status, error) = post("/api/v1/compare", &request).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_error(&error, "invalid_run_spec", json!(path));
    }
    request["baseline"]["swaps"][998] = json!([4_294_967_293_u32, 4_294_967_294_u32]);
    let body = request.to_string().replace(
        "[4294967293,4294967294]",
        "[4294967293,4294967294.00000001]",
    );
    let (status, _, bytes) = exchange("/api/v1/compare", Some("application/json"), body).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let error = serde_json::from_slice(&bytes).unwrap();
    assert_error(&error, "invalid_run_spec", json!("/baseline/swaps/998/1"));
}

#[tokio::test]
async fn compare_uses_the_final_edited_selection_and_handles_empty_runs() {
    let spec = zero_targets(2, 4, 0);
    let swaps = [json!([0, 2]), json!([2, 3])];
    let mut request = json!({
        "active": {"gameId":GAME_ID, "spec":spec, "swaps":swaps},
        "baseline": {"gameId":GAME_ID, "spec":zero_targets(1, 3, 3), "swaps":[]}
    });
    let (status, result) = post("/api/v1/compare", &request).await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["sharedSeedCount"], 1);
    assert_eq!(result["sharedSeedPercent"], 50.0);
    assert_eq!(result["active"]["candidateSupply"][0], 2);
    assert_eq!(result["baseline"]["candidateSupply"][0], 2);
    request["active"]["swaps"] = json!([swaps[1], swaps[0]]);
    let (status, error) = post("/api/v1/compare", &request).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_error(&error, "invalid_swap", json!("/active/swaps/0"));

    request["active"] = json!({"gameId":GAME_ID, "spec":zero_targets(2, 0, 0), "swaps":[]});
    request["baseline"]["swaps"] = json!([[3, 4], [4, 5]]);
    let (status, result) = post("/api/v1/compare", &request).await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["sharedSeedCount"], 0);
    assert_eq!(result["sharedSeedPercent"], Value::Null);
    assert_eq!(result["active"]["lastFillAt"], Value::Null);
    assert_eq!(result["active"]["shortage"], 2);
    assert_eq!(result["active"]["candidateSupply"][0], -2);
    assert_eq!(result["candidates"]["count"], -3);
    assert_eq!(result["candidates"]["hitPp"], Value::Null);
    assert_eq!(result["retained"]["sigma"], Value::Null);
}

#[tokio::test]
async fn search_returns_live_history_and_saved_study_thresholds_replay_exactly() {
    let reference: Value = serde_json::from_str(REFERENCE).unwrap();
    let study = fixtures(STUDY);
    let tight = study.iter().find(|case| case["name"] == "tight").unwrap();
    let saved = &reference["runs"][2];
    let mut spec = tight["request"]["body"].clone();
    spec["quotas"] = json!({ "mode": "fixed", "counts": reference["quotas"] });
    let (status, search) = post("/api/v1/search", &spec).await;
    assert_eq!(status, StatusCode::OK, "{search}");
    let history = search["generations"].as_array().unwrap();
    assert_eq!(history.len(), 33);
    assert!(
        history[0]["candidate"]["thresholds"]
            .as_array()
            .unwrap()
            .iter()
            .map(Value::as_f64)
            .eq(spec["thresholds"]
                .as_array()
                .unwrap()
                .iter()
                .map(Value::as_f64))
    );
    for (index, generation) in history.iter().enumerate() {
        assert_eq!(generation["generation"], index);
    }
    assert_eq!(search["selected"], history[32]);
    let selected = &search["selected"]["candidate"];
    assert_eq!(selected["estimatedDraws"], "100348");
    for (live, saved) in selected["thresholds"]
        .as_array()
        .unwrap()
        .iter()
        .zip(saved["thresholds"].as_array().unwrap())
    {
        assert!((live.as_f64().unwrap() - saved.as_f64().unwrap()).abs() <= 1e-12);
    }
    assert_eq!(search["proportional"]["estimatedDraws"], "100000");
    spec["thresholds"] = saved["thresholds"].clone();
    let (status, run) = post("/api/v1/runs", &spec).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(run["lastFillAt"], 101_960);
    assert_eq!(run["drawBuckets"].as_array().unwrap().len(), 110_000);
    assert_eq!(run["retained"]["count"], 100_000);
}

#[tokio::test]
async fn search_rejects_inadequate_budgets_and_edits_or_run_metadata() {
    let (status, body) = post("/api/v9/search", &zero_targets(4, 4, 1)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_error(&body, "unsupported_api_version", Value::Null);

    let (status, body) = post("/api/v2/search", &zero_targets(4, 4, 1)).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_error(&body, "invalid_run_spec", json!("/versions"));

    let (status, body) = post("/api/v1/search", &zero_targets(4, 3, 1)).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_error(&body, "budget_below_pool", json!("/budget"));

    for field in ["swaps", "sourceRunId", "result"] {
        let mut spec = zero_targets(4, 4, 1);
        spec[field] = json!([]);
        let (status, body) = post("/api/v1/search", &spec).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_error(&body, "invalid_run_spec", json!(format!("/{field}")));
    }
}

#[tokio::test]
async fn tight_swap_is_valid_only_for_the_original_odds() {
    let reference: Value = serde_json::from_str(REFERENCE).unwrap();
    let study = fixtures(STUDY);
    let tight = study.iter().find(|case| case["name"] == "tight").unwrap();
    let saved = reference["runs"]
        .as_array()
        .unwrap()
        .iter()
        .find(|run| run["name"] == "variant-g32")
        .unwrap();
    let original = &tight["request"]["body"];
    let swaps = json!([{"retainedSeed":48_293,"replacementSeed":138_402}]);
    let (status, edited) = post("/api/v1/swaps", &json!({"spec":original,"swaps":swaps})).await;
    assert_eq!(status, StatusCode::OK, "{edited}");

    let mut fixed = original.clone();
    fixed["quotas"] = json!({ "mode": "fixed", "counts": reference["quotas"] });
    let mut invalid_search = fixed.clone();
    invalid_search["swaps"] = swaps.clone();
    let (status, error) = post("/api/v1/search", &invalid_search).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_error(&error, "invalid_run_spec", json!("/swaps"));

    fixed["thresholds"] = saved["thresholds"].clone();
    let (status, error) = post("/api/v1/swaps", &json!({"spec":fixed,"swaps":swaps})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_error(&error, "invalid_swap", json!("/swaps/0"));
}

#[tokio::test]
async fn swaps_replace_exact_slots_and_undo_to_previous_fingerprints() {
    let seed = u32::MAX - 3;
    let spec = zero_targets(2, 4, seed);
    let (_, original) = post("/api/v1/runs", &spec).await;
    let swaps = [
        json!({"retainedSeed":seed,"replacementSeed":seed+2}),
        json!({"retainedSeed":seed+2,"replacementSeed":seed+3}),
    ];
    let fingerprints = [
        "5e96f6d460c102a25959a07e6df5f3af0c18b355620e648a1710faddb52cd917",
        "b495b65c8e6af1f37d54d6fc9e46fffd5ede4b51bfc7c0eee6ddc24494331f86",
        "874b6e46a4bdbeb408c3f2037632e4b00d4219b2bd48402d08291227d918d26d",
    ];
    for length in [0, 1, 2, 1, 0] {
        let (status, edited) = post(
            "/api/v1/swaps",
            &json!({"spec":spec,"swaps":swaps[..length]}),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let mut expected = original["shuffledSeeds"].as_array().unwrap().clone();
        if length > 0 {
            let slot = expected.iter().position(|value| value == seed).unwrap();
            expected[slot] = json!(seed + length as u32 + 1);
        }
        assert_eq!(
            edited,
            json!({"shuffledSeeds":expected,"fingerprint":fingerprints[length]})
        );
    }

    let (status, error) = post(
        "/api/v1/swaps",
        &json!({"spec":spec,"swaps":[swaps[0],swaps[0]]}),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_error(&error, "invalid_swap", json!("/swaps/1"));
    assert_eq!(post("/api/v1/runs", &spec).await.1, original);
}

#[tokio::test]
async fn swaps_report_strict_errors_under_the_request_envelope() {
    let spec = zero_targets(2, 4, 0);
    let invalid_pair = json!({"retainedSeed":0,"replacementSeed":2.0000000000000004});
    let mut invalid_spec = spec.clone();
    invalid_spec["seed"] = json!(u32::MAX);
    let invalid_requests = [
        (
            json!({"spec": spec, "swaps": null}),
            "invalid_run_spec",
            "/swaps",
        ),
        (
            json!({"spec": spec, "swaps":[invalid_pair]}),
            "invalid_run_spec",
            "/swaps/0/replacementSeed",
        ),
        (
            json!({"spec": spec, "swaps":[{"retainedSeed":0,"replacementSeed":2,"extra":1}]}),
            "invalid_run_spec",
            "/swaps/0/extra",
        ),
        (
            json!({"spec": spec, "swaps":[], "extra":true}),
            "invalid_run_spec",
            "/extra",
        ),
        (
            json!({"spec": invalid_spec, "swaps":[]}),
            "seed_range_overflow",
            "/spec/seed",
        ),
    ];
    for (request, code, path) in invalid_requests {
        let (status, error) = post("/api/v1/swaps", &request).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_error(&error, code, json!(path));
    }
    let raw = format!(
        r#"{{"spec":{spec},"swaps":[{{"retainedSeed":0,"replacementSeed":2,"retainedSeed":1}}]}}"#
    );
    let (status, _, response) = exchange("/api/v1/swaps", Some("application/json"), raw).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let error = serde_json::from_slice(&response).unwrap();
    assert_error(&error, "malformed_json", Value::Null);
}

#[tokio::test]
async fn serves_every_contract_exchange() {
    for case in fixtures(EXAMPLES) {
        let request = &case["request"];
        let response = &case["response"];
        let mut path = request["path"].as_str().unwrap();
        let body = request["rawBody"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| request["body"].to_string());
        if case["name"] == "unsupported-version" {
            // The historical v1 example chose a version that has since been
            // registered. Keep the fixture and test the same error on v9.
            assert_eq!(path, "/api/v2/runs");
            path = "/api/v9/runs";
        }
        let (status, content_type, bytes) = exchange(
            path,
            request["contentType"].as_str().or(Some("application/json")),
            body,
        )
        .await;
        assert_eq!(
            u64::from(status.as_u16()),
            response["status"].as_u64().unwrap(),
            "{}",
            case["name"]
        );
        assert_eq!(
            content_type.as_deref(),
            Some("application/json"),
            "{}",
            case["name"]
        );
        let actual: Value = serde_json::from_slice(&bytes).unwrap();
        let mut expected = response["body"].clone();
        if !status.is_success() {
            assert!(
                actual["error"]["message"]
                    .as_str()
                    .is_some_and(|s| !s.is_empty())
            );
            expected["error"]["message"] = actual["error"]["message"].clone();
        }
        assert_json(&actual, &expected, &case["name"].to_string(), true);
    }
}

fn assert_json(actual: &Value, expected: &Value, path: &str, complete: bool) {
    match expected {
        Value::Object(fields) => {
            let object = actual.as_object().expect(path);
            if complete {
                assert_eq!(object.len(), fields.len(), "{path}");
            }
            for (key, value) in fields {
                let path = format!("{path}/{key}");
                assert_json(object.get(key).expect(&path), value, &path, complete);
            }
        }
        Value::Array(values) => {
            let array = actual.as_array().expect(path);
            assert_eq!(array.len(), values.len(), "{path}");
            for (index, (actual, expected)) in array.iter().zip(values).enumerate() {
                assert_json(actual, expected, &format!("{path}/{index}"), complete);
            }
        }
        Value::Number(number) => {
            // JSON has a single number type. Compare exact binary64 values
            // even when the fixture writes an integer and the service writes a float.
            assert_eq!(actual.as_f64(), number.as_f64(), "{path}");
        }
        _ => assert_eq!(actual, expected, "{path}"),
    }
}

fn integer(value: &Value) -> u32 {
    value.as_u64().unwrap().try_into().unwrap()
}

fn study_spec(body: &Value) -> RunSpec {
    RunSpec {
        seed: integer(&body["seed"]),
        budget: integer(&body["budget"]),
        pool_size: integer(&body["poolSize"]),
        rtp_percent: body["rtpPercent"].as_f64().unwrap(),
        hit_percent: body["hitPercent"].as_f64().unwrap(),
        volatility: Volatility::Medium,
        quotas: match body["quotas"]["mode"].as_str().unwrap() {
            "fitted" => Quotas::Fitted,
            "fixed" => {
                Quotas::Fixed(serde_json::from_value(body["quotas"]["counts"].clone()).unwrap())
            }
            mode => panic!("unexpected fixture mode {mode}"),
        },
        thresholds: serde_json::from_value(body["thresholds"].clone()).unwrap(),
    }
}

fn assert_core_playback(actual: &Value, spec: &RunSpec) {
    let mut expected_trace = Vec::new();
    let core = evaluate_with_trace(spec, |bucket| expected_trace.push(bucket)).unwrap();
    assert_eq!(actual["shuffledSeeds"], json!(core.shuffled_seeds));
    assert_eq!(actual["bucketFillAt"], json!(core.bucket_fill_at));
    assert_eq!(actual["lastFillAt"], json!(core.last_fill_at));
    assert_eq!(
        actual["candidates"]["sigma"].as_f64(),
        core.candidates.sigma
    );
    assert_eq!(actual["retained"]["sigma"].as_f64(), core.retained.sigma);
    assert_eq!(
        actual["plan"]["targetSigma"].as_f64(),
        Some(core.plan.target_sigma)
    );
    assert_eq!(
        actual["candidates"]["counts"],
        json!(core.candidates.counts)
    );
    assert_eq!(actual["retained"]["counts"], json!(core.retained.counts));

    let trace = actual["drawBuckets"].as_array().unwrap();
    assert_eq!(trace.len(), spec.budget as usize);
    let mut drawn = [0; BUCKETS];
    let mut retained = [0; BUCKETS];
    let mut fills = [None; BUCKETS];
    let mut retained_ids = BTreeSet::new();
    for (index, (bucket, expected)) in trace.iter().zip(expected_trace).enumerate() {
        let bucket = integer(bucket) as usize;
        assert_eq!(bucket, usize::from(expected), "draw {}", index + 1);
        drawn[bucket] += 1;
        if retained[bucket] < core.plan.quotas[bucket] {
            retained[bucket] += 1;
            retained_ids.insert(spec.seed + index as u32);
            if retained[bucket] == core.plan.quotas[bucket] {
                fills[bucket] = Some(index as u32 + 1);
            }
        }
    }
    assert_eq!(drawn, core.candidates.counts);
    assert_eq!(retained, core.retained.counts);
    assert_eq!(fills, core.bucket_fill_at);
    assert_eq!(retained_ids.len(), core.shuffled_seeds.len());
    assert_eq!(retained_ids, core.shuffled_seeds.into_iter().collect());

    // Probe the core directly at early draws, fill boundaries and the end of the budget.
    let checkpoints = [1, 2, 3, spec.budget].into_iter().chain(
        core.bucket_fill_at
            .into_iter()
            .flatten()
            .flat_map(|fill| [fill - 1, fill, fill + 1]),
    );
    for draw in checkpoints.filter(|draw| (1..=spec.budget).contains(draw)) {
        let single = evaluate(&RunSpec {
            seed: spec.seed + (draw - 1),
            budget: 1,
            ..*spec
        })
        .unwrap();
        let bucket = single
            .candidates
            .counts
            .iter()
            .position(|&count| count == 1)
            .unwrap();
        assert_eq!(trace[draw as usize - 1], json!(bucket), "draw {draw}");
    }
}

#[tokio::test]
async fn reproduces_study_playback_and_90000_draw_shortage() {
    let reference: Value = serde_json::from_str(REFERENCE).unwrap();
    let references = reference["runs"].as_array().unwrap();
    let study = fixtures(STUDY);
    for (case, reference) in study.iter().zip(references) {
        let request = &case["request"];
        let input = &request["body"];
        assert_eq!(case["name"], reference["name"]);
        assert_eq!(input["thresholds"], reference["thresholds"]);

        let (status, actual) = post(request["path"].as_str().unwrap(), input).await;
        assert_eq!(status, StatusCode::OK);
        let mut expected = case["expectedSummary"].clone();
        let prefix = expected
            .as_object_mut()
            .unwrap()
            .remove("firstFiveShuffledSeeds")
            .unwrap();
        assert_json(&actual, &expected, case["name"].as_str().unwrap(), false);
        assert_eq!(
            &actual["shuffledSeeds"].as_array().unwrap()[..5],
            prefix.as_array().unwrap()
        );
        assert_core_playback(&actual, &study_spec(input));

        let (status, plan) = post("/api/v1/plan", input).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(plan, actual["plan"]);
    }
    assert_eq!(study.len(), references.len());

    let mut input = study[1]["request"]["body"].clone();
    input["budget"] = json!(90_000);
    let (status, actual) = post("/api/v1/runs", &input).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(actual["candidates"]["count"], json!(90_000));
    assert!(integer(&actual["retained"]["count"]) <= 90_000);
    assert_eq!(actual["lastFillAt"], Value::Null);
    assert_eq!(actual["checks"]["poolSize"], json!(false));
    assert_eq!(actual["checks"]["quotas"], json!(false));
    assert_eq!(
        actual["plan"]["keepPercent"].as_f64(),
        Some(100.0 * 100_000.0 / 90_000.0)
    );
    assert_core_playback(&actual, &study_spec(&input));
}

#[tokio::test]
async fn serves_largest_trace_and_retained_id_payload() {
    let input = zero_targets(500_000, 500_000, u32::MAX - 499_999);
    let start = Instant::now();
    let (status, content_type, bytes) =
        exchange("/api/v1/runs", Some("application/json"), input.to_string()).await;
    let elapsed = start.elapsed();
    eprintln!("maximum run: {} bytes in {elapsed:?}", bytes.len());
    assert_eq!(status, StatusCode::OK);
    assert_eq!(content_type.as_deref(), Some("application/json"));
    assert!((6_500_000..=8 * 1024 * 1024).contains(&bytes.len()));
    let actual: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(actual["lastFillAt"], json!(500_000));
    assert_eq!(actual["retained"]["count"], json!(500_000));
    assert_core_playback(&actual, &study_spec(&input));
}

#[tokio::test]
async fn enforces_request_byte_limit_inclusively() {
    let mut body = zero_targets(1, 1, u32::MAX).to_string().into_bytes();
    body.resize(64 * 1024, b' ');
    let (status, _, bytes) = exchange("/api/v1/plan", Some("application/json"), body.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        serde_json::from_slice::<Value>(&bytes).unwrap()["estimatedDraws"],
        json!("1")
    );

    body.push(b' ');
    let (status, content_type, bytes) =
        exchange("/api/v1/plan", Some("application/json"), body).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(content_type.as_deref(), Some("application/json"));
    assert_error(
        &serde_json::from_slice(&bytes).unwrap(),
        "request_too_large",
        Value::Null,
    );
}

#[tokio::test]
async fn rejects_bad_transport_and_json_before_schema_validation() {
    let cases: &[(Option<&str>, &[u8], StatusCode, &str)] = &[
        (
            Some("application/json"),
            b"{\"seed\":1,\"s\\u0065ed\":2}",
            StatusCode::BAD_REQUEST,
            "malformed_json",
        ),
        (
            Some("application/json"),
            b"{\"extra\":[{\"a\":1,\"a\":2}]}",
            StatusCode::BAD_REQUEST,
            "malformed_json",
        ),
        (
            Some("application/json"),
            b"{} {}",
            StatusCode::BAD_REQUEST,
            "malformed_json",
        ),
        (
            Some("application/json"),
            b"{\"seed\":\"\xFF\"}",
            StatusCode::BAD_REQUEST,
            "malformed_json",
        ),
        (
            None,
            b"{}",
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
        ),
        (
            Some("application/problem+json"),
            b"{}",
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
        ),
    ];
    for &(media_type, body, expected_status, code) in cases {
        let (status, content_type, bytes) = exchange("/api/v1/plan", media_type, body).await;
        assert_eq!(status, expected_status, "{}", String::from_utf8_lossy(body));
        assert_eq!(content_type.as_deref(), Some("application/json"));
        assert_error(&serde_json::from_slice(&bytes).unwrap(), code, Value::Null);
    }
    let (status, _, _) = exchange(
        "/api/v1/plan",
        Some("Application/JSON; charset=UTF-8"),
        zero_targets(1, 1, 0).to_string(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn validates_field_shapes_and_numeric_edges() {
    let examples = [
        ("budget", json!(0.5), "invalid_run_spec", "/budget"),
        (
            "seed",
            json!(4_294_967_296_u64),
            "invalid_run_spec",
            "/seed",
        ),
        ("poolSize", json!(500_001), "invalid_run_spec", "/poolSize"),
        ("thresholds", json!([1]), "invalid_run_spec", "/thresholds"),
        (
            "thresholds",
            json!([0, 0, 0, 0, 0, 0, 0, "1", 1]),
            "invalid_run_spec",
            "/thresholds/7",
        ),
        (
            "thresholds",
            json!([0, 0, 0, 0, 0, 0, 0, 0, 0.9]),
            "invalid_thresholds",
            "/thresholds",
        ),
        (
            "thresholds",
            json!([-0.2, 0, 0, 0, 0, 0, 0, 0, 1]),
            "invalid_thresholds",
            "/thresholds",
        ),
        (
            "rtpPercent",
            json!(15_001),
            "invalid_run_spec",
            "/rtpPercent",
        ),
        ("hitPercent", json!(-0.1), "invalid_run_spec", "/hitPercent"),
        (
            "volatility",
            json!("Medium"),
            "invalid_run_spec",
            "/volatility",
        ),
        (
            "quotas",
            json!({"mode":"fitted","~/": []}),
            "invalid_run_spec",
            "/quotas/~0~1",
        ),
        (
            "quotas",
            json!({"mode":"fixed","counts":[500001,0,0,0,0,0,0,0,0]}),
            "invalid_run_spec",
            "/quotas/counts/0",
        ),
    ];
    for (field, value, code, path) in examples {
        let mut input = zero_targets(1, 1, 0);
        input[field] = value;
        let (status, actual) = post("/api/v1/plan", &input).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_error(&actual, code, json!(path));
    }
    let (status, actual) = post("/api/v1/plan", &json!([])).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_error(&actual, "invalid_run_spec", json!(""));

    let input = r#"{"seed":-0.0,"budget":1e0,"poolSize":1.0,"rtpPercent":-0.0,"hitPercent":-0.0,"volatility":"high","quotas":{"mode":"fixed","counts":[1.0,-0.0,0,0,0,0,0,0,0]},"thresholds":[0.9999999999999999,1,1,1,1,1,1,1,1]}"#;
    let (status, _, bytes) = exchange("/api/v1/plan", Some("application/json"), input).await;
    assert_eq!(status, StatusCode::OK);
    let actual: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(actual["estimatedDraws"], json!("2"));

    let over = input.replace("0.9999999999999999", "1e400");
    let (status, _, bytes) = exchange("/api/v1/plan", Some("application/json"), over).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_error(
        &serde_json::from_slice(&bytes).unwrap(),
        "invalid_thresholds",
        json!("/thresholds"),
    );

    let fractional = input.replace("1e0", "1.00000000000000001");
    let (status, _, bytes) = exchange("/api/v1/plan", Some("application/json"), fractional).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_error(
        &serde_json::from_slice(&bytes).unwrap(),
        "invalid_run_spec",
        json!("/budget"),
    );

    let integral = input.replace("1e0", "10.00e-1");
    let (status, _, _) = exchange("/api/v1/plan", Some("application/json"), integral).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn unknown_api_paths_have_json_errors() {
    for path in ["/api", "/api/v1/unknown", "/api/v5/plan"] {
        let (status, actual) = post(path, &Value::Null).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert!(actual["error"]["code"].is_string());
        assert!(
            actual["error"]["message"]
                .as_str()
                .is_some_and(|s| !s.is_empty())
        );
        assert_eq!(actual["error"]["path"], Value::Null);
    }
}
