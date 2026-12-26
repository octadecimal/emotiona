use crate::common;

use axum::{Router, body::Body, http::StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;

const PATH: &str = "/api/studio/lines-feasibility";
const FIXTURE: &str =
    include_str!("../../../../../libs/emotiona/contract/tests/fixtures/seeded-lines-v1.json");
const ORCHARD: &str =
    include_str!("../../../../../libs/emotiona/contract/tests/fixtures/orchard-free-spins.json");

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
async fn checks_exact_payouts_against_orchard_free_spins_candidate() {
    let site = common::site().without_static();
    let signed_in = site.signed_in_router().await;
    let mut input = json!({
        "draft": serde_json::from_str::<Value>(ORCHARD).unwrap(),
        "plan": {
            "cap": "10000000",
            "exacts": [
                {"payout":"0","probability":{"numerator":"65","denominator":"100"}},
                {"payout":"500000","probability":{"numerator":"12","denominator":"100"}},
                {"payout":"1000000","probability":{"numerator":"8","denominator":"100"}},
                {"payout":"2000000","probability":{"numerator":"85","denominator":"1000"}},
                {"payout":"10000000","probability":{"numerator":"65","denominator":"1000"}}
            ],
            "ranges": []
        },
        "checkExactPayouts": true
    });
    let (status, starter) = check(signed_in.clone(), &input).await;
    assert_eq!(status, StatusCode::OK, "{starter}");
    let evidence = starter["exactPayoutEvidence"].as_array().unwrap();
    assert_eq!(evidence.len(), 5);
    for (payout, floor) in [
        ("0", 40),
        ("500000", 8),
        ("1000000", 8),
        ("2000000", 8),
        ("10000000", 6),
    ] {
        let row = evidence.iter().find(|row| row["payout"] == payout).unwrap();
        assert_eq!(row["method"], "sampled");
        assert!(row["hits"].as_u64().unwrap() >= floor, "{row}");
    }

    let cherry_three = input["draft"]["modes"][0]["awards"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|award| award["symbolId"] == "cherry" && award["count"] == 3)
        .unwrap();
    cherry_three["amount"] = json!(["0.2"]);
    let (status, edited) = check(signed_in.clone(), &input).await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    let evidence = edited["exactPayoutEvidence"].as_array().unwrap();
    assert!(evidence.contains(&json!({"payout":"500000","method":"impossible"})));
    let no_win = evidence.iter().find(|row| row["payout"] == "0").unwrap();
    assert_eq!(no_win["method"], "sampled");
    assert!(no_win["hits"].as_u64().unwrap() > 0);

    // Clipping to the target can produce it even though the natural sum cannot.
    input["plan"]["cap"] = json!("500000");
    let (status, capped) = check(signed_in, &input).await;
    assert_eq!(status, StatusCode::OK, "{capped}");
    let row = capped["exactPayoutEvidence"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["payout"] == "500000")
        .unwrap();
    assert_eq!(row["method"], "sampled");
    assert!(row["hits"].as_u64().unwrap() >= 8);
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
