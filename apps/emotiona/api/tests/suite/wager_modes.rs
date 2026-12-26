use crate::common;

use std::{collections::BTreeSet, time::Duration};

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{
        StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE, ETAG},
    },
    response::Response,
};
use common::{MEMBER, same_origin, signed_in, site};
use emotiona_contract::{
    Amount,
    composed::{BASE_WAGER, MAX_STEPS_V8},
    feasibility::Share,
    resolution::resolve_lines,
    round::play_resolved_round,
};
use emotiona_export::{EventCapability, Kind, read_run_package};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::{net::TcpListener, sync::oneshot};
use tower::ServiceExt as _;

#[tokio::test]
async fn home_summaries_resolve_saved_wager_targets() {
    let site = site().without_static();
    let cookie = site.sign_in().await;
    let router = signed_in(site.router(), &cookie);
    let (status, access) = json_reply(call(&router, "GET", "/api/games", Value::Null).await).await;
    assert_eq!(status, StatusCode::OK, "{access}");
    let operate = async |operation| {
        let body = json!({"version":1, "context":access["context"], "operation":operation});
        let (status, payload) = json_reply(call(&router, "POST", "/api/games", body).await).await;
        assert_eq!(status, StatusCode::OK, "{payload}");
        payload
    };
    let mix = |cap: u64, payout: u64| {
        json!({
            "cap": {"integer": cap.to_string()},
            "zero": {"share":{"kind":"locked","value":{"numerator":{"integer":"1"},"denominator":{"integer":"2"}}}},
            "ranges":[{
                "lower":{"integer":"1"},"upper":{"integer":cap.to_string()},
                "share":{"kind":"flexible","value":{"numerator":{"integer":"1"},"denominator":{"integer":"1"}}},
                "exacts":[{
                    "payout":{"integer":payout.to_string()},
                    "share":{"kind":"locked","value":{"numerator":{"integer":"1"},"denominator":{"integer":"1"}}}
                }],
                "remainder":{"share":{"kind":"locked","value":{"numerator":{"integer":"0"},"denominator":{"integer":"1"}}}}
            }]
        })
    };
    let capped = mix(2_000_000, 1_500_000);
    let wide = mix(4_000_000, 1_500_000);
    let ante = ante_bet_1_25x_draft();
    let mut natural = ante.clone();
    natural["maximumReturnPolicy"] = json!({"version":1, "kind":"natural-limit"});
    let cases = [
        // The base return is 1.5 × 50% = 0.75. The capped ante default
        // could return at most 2 × 35% / 1.25 = 0.56, so use 0.75 / 1.25.
        ("Ante capped", &ante, json!({"targets":capped}), 0.60),
        (
            "Ante natural fallback",
            &natural,
            json!({"targets":capped}),
            0.60,
        ),
        ("Ante default", &ante, json!({"targets":wide}), 0.96),
        (
            "Ante natural default",
            &natural,
            json!({"targets":wide}),
            0.96,
        ),
        // The saved ante mix returns 2 × 50% / 1.25 = 0.80.
        (
            "Ante custom",
            &ante,
            json!({"targets":capped,"wagerTargets":{"ante-bet":mix(2_000_000, 2_000_000)}}),
            0.80,
        ),
        // 98% of the 97× cap cannot reach 96 on a 100× bet, while 100% can.
        (
            "Buy default",
            &buy_free_spins_100x_draft(),
            json!({"targets":mix(97_000_000, 1_500_000)}),
            0.96,
        ),
    ];
    let mut expected = std::collections::HashMap::new();
    for (i, (title, definition, editor, rtp)) in cases.into_iter().enumerate() {
        let created = operate(json!({
            "type":"create", "operationId":format!("rtp-create-{i}"), "title":title, "visibility":"private"
        })).await;
        let game_id = created["gameId"].as_str().unwrap();
        operate(json!({
            "type":"saveVersionedDraft", "operationId":format!("rtp-draft-{i}"), "gameId":game_id,
            "expectedDraftVersion":0, "definition":definition.to_string(), "editor":editor.to_string()
        })).await;
        expected.insert(game_id.to_owned(), rtp);
    }
    let listed = operate(json!({"type":"list","scope":"owned"})).await;
    let refs: Vec<_> = listed["games"].as_array().unwrap().iter().map(|row| {
        json!({"gameId":row["gameId"], "contentRevision":row["contentRevision"], "savedAt":row["savedAt"]})
    }).collect();
    let result = operate(json!({"type":"studioSummaries", "scope":"owned", "games":refs})).await;
    let rows = result["games"].as_array().unwrap();
    assert_eq!(rows.len(), expected.len());
    for row in rows {
        let game_id = row["gameId"].as_str().unwrap();
        assert_eq!(
            row["studioSummary"]["targetRtp"], expected[game_id],
            "{game_id}"
        );
    }
}

async fn call(router: &Router, method: &str, path: &str, value: Value) -> Response {
    let body = if value.is_null() {
        Body::empty()
    } else {
        Body::from(value.to_string())
    };
    router
        .clone()
        .oneshot(same_origin(method, path).body(body).unwrap())
        .await
        .unwrap()
}

async fn json_reply(response: Response) -> (StatusCode, Value) {
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 8 * 1024 * 1024)
        .await
        .unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or_else(|err| {
            panic!(
                "invalid JSON ({status}): {err}: {}",
                String::from_utf8_lossy(&bytes[..bytes.len().min(512)])
            )
        }),
    )
}

async fn raw_reply(response: Response) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = to_bytes(response.into_body(), 8 * 1024 * 1024)
        .await
        .unwrap()
        .to_vec();
    (status, headers, bytes)
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn line_win_rules(minimum: usize) -> Value {
    json!({
        "between": "sum",
        "stack": "highest",
        "wilds": [],
        "multipliers": [],
        "rules": [{
            "id": "paylines",
            "kind": "line",
            "direction": "left-to-right",
            "minimum": minimum,
            "priority": 10,
            "exclusive": false,
            "overlap": true,
            "within": "highest-per-path",
            "symbols": [],
            "awards": []
        }]
    })
}

/// Standard `1×` `Evaluator 8` Free Spins draft (no `wagerMode`).
fn standard_1x_v8_draft() -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "wager-api-standard-1x",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": line_win_rules(3),
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "S"],
                "strips": [
                    ["A", "B", "A", "S", "B", "A"],
                    ["A", "B", "S", "A", "B", "A"],
                    ["A", "S", "B", "A", "B", "A"],
                    ["A", "B", "A", "B", "S", "A"],
                    ["A", "B", "A", "B", "A", "S"]
                ],
                "lines": [
                    { "id": "top", "rows": [0, 0, 0, 0, 0] },
                    { "id": "mid", "rows": [1, 1, 1, 1, 1] },
                    { "id": "bot", "rows": [2, 2, 2, 2, 2] }
                ],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "A", "count": 4, "amount": ["4"], "quantize": "exact" },
                    { "symbolId": "A", "count": 5, "amount": ["10"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["1"], "quantize": "exact" }
                ]
            },
            {
                "id": "free-spins",
                "parent": "base",
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["6"], "quantize": "exact" },
                    { "symbolId": "A", "count": 4, "amount": ["12"], "quantize": "exact" },
                    { "symbolId": "A", "count": 5, "amount": ["30"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["3"], "quantize": "exact" }
                ]
            }
        ],
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "S",
                "from": ["base"],
                "entryThreshold": 3,
                "timing": "initial"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 3,
                "retriggerThreshold": 3,
                "retriggerSpins": 2,
                "multiplier": {
                    "initial": 1,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    })
}

/// Ante Bet (`1.25×` = `1_250_000`) `Evaluator 8` draft with boosted Ante strips,
/// distinct awards in `ante-bet` vs `free-spins`, and `free-spins` inheriting from `base`.
fn ante_bet_1_25x_draft() -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "wager-api-ante-125x",
        "modeId": "ante-bet",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": line_win_rules(3),
        "wagerMode": {
            "kind": "ante-bet",
            "id": "ante-bet",
            "cost": "1250000"
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "C", "S"],
                "strips": [
                    ["A", "B", "C", "A", "S", "B", "C", "A"],
                    ["B", "A", "C", "B", "S", "A", "C", "B"],
                    ["A", "C", "B", "S", "A", "B", "C", "A"],
                    ["C", "A", "B", "C", "A", "S", "B", "C"],
                    ["A", "B", "C", "A", "B", "C", "S", "A"]
                ],
                "lines": [
                    { "id": "top", "rows": [0, 0, 0, 0, 0] },
                    { "id": "mid", "rows": [1, 1, 1, 1, 1] },
                    { "id": "bot", "rows": [2, 2, 2, 2, 2] }
                ],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "A", "count": 4, "amount": ["5"], "quantize": "exact" },
                    { "symbolId": "A", "count": 5, "amount": ["12"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["1"], "quantize": "exact" },
                    { "symbolId": "C", "count": 3, "amount": ["0.5"], "quantize": "exact" }
                ]
            },
            {
                "id": "ante-bet",
                "parent": "base",
                "strips": [
                    ["A", "S", "C", "A", "S", "B", "C", "A"],
                    ["B", "S", "C", "B", "S", "A", "C", "B"],
                    ["A", "S", "B", "S", "A", "B", "C", "A"],
                    ["C", "A", "B", "S", "A", "S", "B", "C"],
                    ["A", "B", "S", "A", "B", "C", "S", "A"]
                ],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2.5"], "quantize": "exact" },
                    { "symbolId": "A", "count": 4, "amount": ["6"], "quantize": "exact" },
                    { "symbolId": "A", "count": 5, "amount": ["15"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["1.25"], "quantize": "exact" },
                    { "symbolId": "C", "count": 3, "amount": ["0.5"], "quantize": "exact" }
                ]
            },
            {
                "id": "free-spins",
                "parent": "base",
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["8"], "quantize": "exact" },
                    { "symbolId": "A", "count": 4, "amount": ["20"], "quantize": "exact" },
                    { "symbolId": "A", "count": 5, "amount": ["50"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["4"], "quantize": "exact" },
                    { "symbolId": "C", "count": 3, "amount": ["2"], "quantize": "exact" }
                ]
            }
        ],
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "S",
                "from": ["ante-bet"],
                "entryThreshold": 3,
                "timing": "initial"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 4,
                "retriggerThreshold": 3,
                "retriggerSpins": 2,
                "multiplier": {
                    "initial": 1,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    })
}

/// Buy Bonus Free Spins (`100×` = `100_000_000`) `Evaluator 8` draft with single-feature
/// canonical hygiene and deterministic payout spread suitable for generation & price discovery.
fn buy_free_spins_100x_draft() -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "wager-api-buy-fs-100x",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": line_win_rules(3),
        "wagerMode": {
            "kind": "buy-bonus",
            "id": "buy-free-spins",
            "cost": "100000000",
            "featureModeId": "free-spins"
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "S"],
                "independentWeights": [["A", 4], ["B", 4], ["S", 2]],
                "lines": [
                    { "id": "top", "rows": [0, 0, 0, 0, 0] },
                    { "id": "mid", "rows": [1, 1, 1, 1, 1] },
                    { "id": "bot", "rows": [2, 2, 2, 2, 2] }
                ],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["1"], "quantize": "exact" }
                ]
            },
            {
                "id": "free-spins",
                "parent": "base",
                "independentWeights": [["A", 6], ["B", 3], ["S", 1]],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["12"], "quantize": "exact" },
                    { "symbolId": "A", "count": 4, "amount": ["25"], "quantize": "exact" },
                    { "symbolId": "A", "count": 5, "amount": ["60"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["4"], "quantize": "exact" }
                ]
            }
        ],
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "S",
                "from": ["base"],
                "entryThreshold": 3,
                "timing": "initial"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 5,
                "retriggerThreshold": 3,
                "retriggerSpins": 2,
                "multiplier": {
                    "initial": 1,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    })
}

/// Buy Bonus Hold & Spin (`80×` = `80_000_000`) `Evaluator 8` draft with
/// `carryTriggerHolds: true`, `fullGridBonus`, and `MaximumReturnPolicy`.
fn buy_hold_spin_80x_draft() -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "wager-api-buy-hs-80x",
        "modeId": "base",
        "dimensions": { "reels": 4, "rows": 2 },
        "maximumReturnPolicy": {
            "version": 1,
            "kind": "capped-continuation"
        },
        "wagerMode": {
            "kind": "buy-bonus",
            "id": "buy-hold-spin",
            "cost": "80000000",
            "featureModeId": "hold-spin"
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "COIN"],
                "independentWeights": [["A", 6], ["COIN", 4]],
                "lines": [{ "id": "top", "rows": [0, 0, 0, 0] }],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["1"], "quantize": "exact" }
                ],
                "winRules": line_win_rules(3)
            },
            {
                "id": "hold-spin",
                "parent": "base",
                "independentWeights": [["A", 6], ["COIN", 4]],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["10"], "quantize": "exact" }
                ],
                "gridEffects": {
                    "repeat": "none",
                    "limit": 0,
                    "actions": [{
                        "id": "lock-coins",
                        "kind": "lock",
                        "scope": "feature",
                        "select": { "kind": "symbol", "id": "COIN" },
                        "values": [["10000000", 2], ["20000000", 1]]
                    }]
                }
            }
        ],
        "features": [{
            "modeId": "hold-spin",
            "priority": 10,
            "trigger": {
                "symbolId": "COIN",
                "from": ["base"],
                "entryThreshold": 3,
                "timing": "initial"
            },
            "behavior": {
                "kind": "reset",
                "initialSpins": 3,
                "carryTriggerHolds": true,
                "fullGridBonus": "40000000",
                "multiplier": {
                    "initial": 1,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    })
}

/// Zero-spin `BuyBonus` Hold & Spin `ResetEarlyExit` (`80×` = `80_000_000`) on a `2×2` grid:
/// `entryThreshold == active_cells == 4` with `carryTriggerHolds: true`.
/// Every round fills all 4 cells via `carry-lock` (zero `GridRevealed`/`CellsRevealed` events),
/// drawing 4 coins from `{10×, 20×}` base + `20×` `fullGridBonus` => payouts in `{60×, 70×, 80×, 90×, 100×}`.
fn buy_hold_spin_zero_spin_early_exit_draft() -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "wager-api-buy-hs-zero-spin",
        "modeId": "base",
        "dimensions": { "reels": 2, "rows": 2 },
        "wagerMode": {
            "kind": "buy-bonus",
            "id": "buy-hs-early-exit",
            "cost": "80000000",
            "featureModeId": "hold-spin"
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "COIN"],
                "independentWeights": [["A", 50], ["COIN", 50]],
                "lines": [{ "id": "top", "rows": [0, 0] }],
                "awards": [
                    { "symbolId": "A", "count": 2, "amount": ["1"], "quantize": "exact" }
                ],
                "winRules": line_win_rules(2)
            },
            {
                "id": "hold-spin",
                "parent": "base",
                "independentWeights": [["A", 50], ["COIN", 50]],
                "gridEffects": {
                    "repeat": "none",
                    "limit": 0,
                    "actions": [{
                        "id": "lock-coins",
                        "kind": "lock",
                        "scope": "feature",
                        "select": { "kind": "symbol", "id": "COIN" },
                        "values": [["10000000", 1], ["20000000", 1]]
                    }]
                }
            }
        ],
        "features": [{
            "modeId": "hold-spin",
            "priority": 10,
            "trigger": {
                "symbolId": "COIN",
                "from": ["base"],
                "entryThreshold": 4,
                "timing": "initial"
            },
            "behavior": {
                "kind": "reset",
                "initialSpins": 3,
                "carryTriggerHolds": true,
                "fullGridBonus": "20000000",
                "multiplier": {
                    "initial": 1,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    })
}

async fn wait_for_result(router: &Router, job_id: &str) -> (String, String, Value) {
    let job_path = format!("/api/generation/jobs/{job_id}");
    let result_resp = tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            let resp = call(router, "GET", &format!("{job_path}/result"), Value::Null).await;
            if resp.status() == StatusCode::OK {
                break resp;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("job should finish and produce result artifact");
    let result_digest = result_resp.headers()[ETAG]
        .to_str()
        .unwrap()
        .trim_matches('"')
        .to_owned();
    let (_, result_json) = json_reply(result_resp).await;

    let input_resp = call(router, "GET", &format!("{job_path}/input"), Value::Null).await;
    assert_eq!(input_resp.status(), StatusCode::OK);
    let input_digest = input_resp.headers()[ETAG]
        .to_str()
        .unwrap()
        .trim_matches('"')
        .to_owned();

    (input_digest, result_digest, result_json)
}

#[tokio::test]
async fn ante_bet_1_25x_end_to_end_studio_par_sheet_and_optimizer() {
    let site = site();
    let router = site.signed_in_router().await;
    let draft = ante_bet_1_25x_draft();
    let expected_mode = json!({
        "kind": "ante-bet",
        "id": "ante-bet",
        "cost": "1250000"
    });

    // 1. /api/studio/seeded-round
    let (status, round) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/seeded-round",
            json!({
                "draft": draft,
                "seed": vec![1u8; 32],
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": null }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{round}");
    assert_eq!(round["evaluatorVersion"], 8);
    assert_eq!(round["wager"], "1250000");
    assert_eq!(round["events"][0]["payload"]["kind"], "round-started");
    assert_eq!(round["events"][0]["payload"]["wagerMode"], expected_mode);

    // Rejects stepLimit > MAX_STEPS_V8
    let (status, bad_steps) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/seeded-round",
            json!({
                "draft": draft,
                "seed": vec![1u8; 32],
                "rules": { "stepLimit": MAX_STEPS_V8 + 1, "cap": null }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad_steps}");
    assert_eq!(bad_steps["error"]["code"], "invalid_round_rules");

    // 2. /api/studio/playtest/natural
    let (status, batch) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/playtest/natural",
            json!({
                "draft": draft,
                "sessionSeed": vec![2u8; 32],
                "startIndex": 0,
                "count": 4,
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": null }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{batch}");
    let rounds = batch["rounds"].as_array().unwrap();
    assert_eq!(rounds.len(), 4);
    for entry in rounds {
        assert_eq!(entry["round"]["wager"], "1250000");
        assert_eq!(
            entry["round"]["events"][0]["payload"]["wagerMode"],
            expected_mode
        );
    }

    // 3. /api/studio/feature-test (forced-composed)
    let (status, forced) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/feature-test",
            json!({
                "draft": draft,
                "seed": vec![3u8; 32],
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": null },
                "includeExecutionEvidence": true,
                "forceEnterFeatures": ["free-spins"],
                "forceFinalSpinRetrigger": true
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{forced}");
    assert_eq!(forced["kind"], "forced-composed");
    assert_eq!(forced["events"][0]["payload"]["wagerMode"], expected_mode);
    let events = forced["events"].as_array().unwrap();
    assert!(events.iter().any(|e| {
        e["payload"]["kind"] == "feature-entered"
            && e["modePath"] == json!(["ante-bet", "free-spins"])
    }));

    // 4. /api/studio/lines-scenario with omitted modeId, modeId: "ante-bet", and modeId: "free-spins"
    let grid = json!([
        ["A", "B", "C"],
        ["A", "B", "C"],
        ["A", "B", "C"],
        ["C", "C", "B"],
        ["C", "C", "B"]
    ]);
    // Line top: A-A-A, mid: B-B-B, bot: C-C-C
    // In ante-bet: 2.5 + 1.25 + 0.5 = 4.25x base (4_250_000)
    // In free-spins: 8 + 4 + 2 = 14x base (14_000_000)
    let (status, default_mode) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/lines-scenario",
            json!({ "draft": draft, "columns": grid }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{default_mode}");
    assert_eq!(default_mode["total"], "4250000");

    let (status, ante_scenario) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/lines-scenario",
            json!({ "draft": draft, "columns": grid, "modeId": "ante-bet" }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{ante_scenario}");
    assert_eq!(ante_scenario["total"], "4250000");

    let (status, fs_scenario) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/lines-scenario",
            json!({ "draft": draft, "columns": grid, "modeId": "free-spins" }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{fs_scenario}");
    assert_eq!(fs_scenario["total"], "14000000");

    let (status, unknown_mode) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/lines-scenario",
            json!({ "draft": draft, "columns": grid, "modeId": "unknown-mode" }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{unknown_mode}");
    assert_eq!(unknown_mode["error"]["path"], "/modeId");

    // 5. /api/studio/lines-feasibility (exact wager-normalized RTP for 1.25x wager)
    // 1/2 * 0 + 1/2 * 2.5x base = 1.25x base => exact RTP = 1.25 / 1.25 = 1/1 (100%)
    let (status, feas_ok) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/lines-feasibility",
            json!({
                "draft": draft,
                "plan": {
                    "cap": "50000000",
                    "rtp": { "numerator": "1", "denominator": "1" },
                    "exacts": [
                        { "payout": "0", "probability": { "numerator": "1", "denominator": "2" } },
                        { "payout": "2500000", "probability": { "numerator": "1", "denominator": "2" } }
                    ],
                    "ranges": []
                }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{feas_ok}");
    assert_eq!(feas_ok["assessment"]["blockers"], json!([]));
    assert_eq!(
        feas_ok["assessment"]["allocation"]["rtp"],
        json!({ "numerator": "1", "denominator": "1" })
    );
    assert!(feas_ok["planHash"].as_str().is_some());

    // Claiming 125% (5/4) RTP for the same 1/2 * 2.5x plan fails wager-normalized bounds
    let (status, feas_bad) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/lines-feasibility",
            json!({
                "draft": draft,
                "plan": {
                    "cap": "50000000",
                    "rtp": { "numerator": "5", "denominator": "4" },
                    "exacts": [
                        { "payout": "0", "probability": { "numerator": "1", "denominator": "2" } },
                        { "payout": "2500000", "probability": { "numerator": "1", "denominator": "2" } }
                    ],
                    "ranges": []
                }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{feas_bad}");
    assert_eq!(feas_bad["assessment"]["allocation"], Value::Null);
    assert_eq!(
        feas_bad["assessment"]["blockers"][0]["code"],
        "rtp-outside-bounds"
    );

    // 6. /api/studio/par-sheet in json, markdown, csv, html
    for (format, expected_ct) in [
        ("json", "application/json"),
        ("markdown", "text/markdown; charset=utf-8"),
        ("csv", "text/csv; charset=utf-8"),
        ("html", "text/html; charset=utf-8"),
    ] {
        let payload = json!({
            "draft": draft,
            "format": format,
            "title": "Ante Bet 1.25x Spec"
        });
        let (status_a, headers_a, bytes_a) =
            raw_reply(call(&router, "POST", "/api/studio/par-sheet", payload.clone()).await).await;
        let (status_b, headers_b, bytes_b) =
            raw_reply(call(&router, "POST", "/api/studio/par-sheet", payload).await).await;
        assert_eq!(status_a, StatusCode::OK);
        assert_eq!(status_b, StatusCode::OK);
        assert_eq!(bytes_a, bytes_b, "{format} PAR sheet must be deterministic");
        assert_eq!(headers_a[CONTENT_TYPE], expected_ct);
        assert_eq!(headers_a[CACHE_CONTROL], "private, no-store, no-transform");
        let expected_etag = format!("\"{}\"", sha256_hex(&bytes_a));
        assert_eq!(headers_a[ETAG], expected_etag.as_str());
        assert_eq!(headers_a[ETAG], headers_b[ETAG]);

        match format {
            "json" => {
                let doc: Value = serde_json::from_slice(&bytes_a).unwrap();
                assert_eq!(doc["scope"], "draft-spec");
                assert_eq!(doc["metadata"]["wager"], "1250000");
                assert_eq!(doc["metadata"]["wagerMultiple"], "1.25×");
                assert_eq!(doc["metadata"]["wagerMode"], expected_mode);
            }
            "markdown" | "csv" | "html" => {
                let text = std::str::from_utf8(&bytes_a).unwrap();
                assert!(text.contains("1.25"), "{format} should mention 1.25x cost");
                assert!(
                    text.contains("ante-bet") || text.contains("Ante Bet"),
                    "{format} should mention Ante Bet mode"
                );
            }
            _ => unreachable!(),
        }
    }

    // 7. Optimization jobs via /api/generation/jobs (worker running)
    let (stop, shutdown) = oneshot::channel();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        site.config(),
        async move {
            let _ = shutdown.await;
        },
        Duration::from_secs(2),
    ));

    // Legacy lines-optimizer-v1 MUST be rejected on alternate-wager drafts
    let (status, v1_reject) = json_reply(
        call(
            &router,
            "POST",
            "/api/generation/jobs",
            json!({
                "version": 1,
                "id": "10000000000000000000000000000101",
                "owner": MEMBER,
                "ephemeral": true,
                "driver": "lines-optimizer-v1",
                "draft": draft,
                "settings": {
                    "iterations": 4,
                    "rounds": 16,
                    "sampleSeed": vec![4u8; 32],
                    "cap": "50000000",
                    "targetRtp": "960000",
                    "awards": [],
                    "counts": []
                }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{v1_reject}");
    assert_eq!(v1_reject["error"]["code"], "invalid_job_input");

    // lines-optimizer-v2 optimizing boosted Ante reels at fixed 1.25x cost with explicit
    // `false` feature `inheritedFromBase`
    let opt_id = "10000000000000000000000000000102";
    let (status, created) = json_reply(
        call(
            &router,
            "POST",
            "/api/generation/jobs",
            json!({
                "version": 1,
                "id": opt_id,
                "owner": MEMBER,
                "ephemeral": true,
                "driver": "lines-optimizer-v2",
                "draft": draft,
                "settings": {
                    "config": {
                        "preset": "custom",
                        "generations": 2,
                        "populationSize": 6,
                        "trainingRounds": 32,
                        "holdoutRounds": 256,
                        "holdoutTopK": 2
                    },
                    "maxSeconds": 30,
                    "sampleSeed": vec![5u8; 32],
                    "cap": "100000000",
                    "targetRtp": "960000",
                    "targetHitPpm": 300000,
                    "priority": { "rtp": 80, "hit": 10, "edits": 5, "diversity": 5 },
                    "counts": [
                        { "reel": 0, "symbolId": "S", "min": 1, "max": 4 },
                        { "reel": 0, "symbolId": "A", "min": 1, "max": 4 }
                    ],
                    "inheritedFromBase": {
                        "free-spins": {
                            "source": false,
                            "awards": false,
                            "lines": false,
                            "winRules": false,
                            "gridEffects": false
                        }
                    }
                }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{created}");

    let (_, _, opt_result) = wait_for_result(&router, opt_id).await;
    assert_eq!(opt_result["holdoutVerified"], true);
    assert_eq!(opt_result["baselineMetrics"]["wager"], "1250000");
    assert_eq!(opt_result["support"]["reelCounts"], true);
    let ranked = opt_result["ranked"].as_array().unwrap();
    assert!(!ranked.is_empty());
    assert_eq!(ranked[0]["holdoutMetrics"]["wager"], "1250000");
    assert!(ranked[0]["edits"].get("wagerCost").is_none());

    let _ = stop.send(());
    assert!(server.await.unwrap().unwrap());
}

#[tokio::test]
async fn buy_bonus_free_spins_100x_full_studio_generation_export_par_sheet_and_price_discovery() {
    let site = site();
    let router = site.signed_in_router().await;
    let draft = buy_free_spins_100x_draft();
    let expected_mode = json!({
        "kind": "buy-bonus",
        "id": "buy-free-spins",
        "cost": "100000000",
        "featureModeId": "free-spins"
    });

    // 1. /api/studio/seeded-round: direct FeatureEntered with zero base spins
    let (status, round) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/seeded-round",
            json!({
                "draft": draft,
                "seed": vec![11u8; 32],
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": null }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{round}");
    assert_eq!(round["wager"], "100000000");
    let events = round["events"].as_array().unwrap();
    assert_eq!(events[0]["payload"]["kind"], "round-started");
    assert_eq!(events[0]["payload"]["wagerMode"], expected_mode);
    assert_eq!(events[1]["payload"]["kind"], "feature-entered");
    assert_eq!(events[1]["modePath"], json!(["base", "free-spins"]));
    assert!(
        !events.iter().any(|e| {
            e["modePath"] == json!(["base"])
                && matches!(
                    e["payload"]["kind"].as_str(),
                    Some("grid-revealed" | "cells-revealed")
                )
        }),
        "BuyBonus must have zero base-mode spins"
    );

    // 2. /api/studio/playtest/natural
    let (status, batch) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/playtest/natural",
            json!({
                "draft": draft,
                "sessionSeed": vec![12u8; 32],
                "startIndex": 0,
                "count": 3,
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": null }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{batch}");
    for entry in batch["rounds"].as_array().unwrap() {
        assert_eq!(entry["round"]["wager"], "100000000");
        assert_eq!(
            entry["round"]["events"][0]["payload"]["wagerMode"],
            expected_mode
        );
        assert!(entry["featureEntries"].as_u64().unwrap() >= 1);
    }

    // 3. /api/studio/feature-test (forced-composed with empty forceEnterFeatures & forceFinalSpinRetrigger)
    let (status, forced) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/feature-test",
            json!({
                "draft": draft,
                "seed": vec![13u8; 32],
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": null },
                "includeExecutionEvidence": true,
                "forceEnterFeatures": [],
                "forceFinalSpinRetrigger": true
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{forced}");
    assert_eq!(forced["kind"], "forced-composed");
    assert_eq!(forced["events"][0]["payload"]["wagerMode"], expected_mode);
    // Initial 5 spins -> forced retrigger (+2) on final spin => 7 feature reveals total
    let feature_reveals = forced["events"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| {
            e["modePath"] == json!(["base", "free-spins"])
                && matches!(
                    e["payload"]["kind"].as_str(),
                    Some("grid-revealed" | "cells-revealed")
                )
        })
        .count();
    assert_eq!(feature_reveals, 7);

    // Valid forcedSymbol on BuyBonus is accepted (ignored after validation), while unknown
    // symbol or unknown feature mode ID is rejected cleanly.
    let (status, forced_with_base_sym) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/feature-test",
            json!({
                "draft": draft,
                "seed": vec![13u8; 32],
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": null },
                "forcedSymbol": "A"
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{forced_with_base_sym}");
    assert_eq!(forced_with_base_sym["kind"], "forced-composed");

    let (status, bad_sym) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/feature-test",
            json!({
                "draft": draft,
                "seed": vec![13u8; 32],
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": null },
                "forcedSymbol": "NO_SUCH_SYMBOL"
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad_sym}");
    assert_eq!(bad_sym["error"]["code"], "round_evaluation_failed");

    // 4. /api/studio/lines-scenario with modeId: "free-spins"
    let grid = json!([
        ["A", "B", "S"],
        ["A", "B", "S"],
        ["A", "B", "S"],
        ["S", "S", "B"],
        ["S", "S", "B"]
    ]);
    // In free-spins: top A-A-A (12x) + mid B-B-B (4x) = 16x base (16_000_000)
    let (status, fs_scenario) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/lines-scenario",
            json!({ "draft": draft, "columns": grid, "modeId": "free-spins" }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{fs_scenario}");
    assert_eq!(fs_scenario["total"], "16000000");

    // 5. /api/studio/lines-feasibility: valid 96% RTP at 500x cap AND rejection at 50x cap
    // 1/10 * 0 + 2/5 * 20x + 1/2 * 176x = 96x base => exact RTP = 96 / 100 = 24/25 (96%)
    let (status, feas_ok) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/lines-feasibility",
            json!({
                "draft": draft,
                "plan": {
                    "cap": "500000000",
                    "rtp": { "numerator": "24", "denominator": "25" },
                    "exacts": [
                        { "payout": "0", "probability": { "numerator": "1", "denominator": "10" } },
                        { "payout": "20000000", "probability": { "numerator": "2", "denominator": "5" } },
                        { "payout": "176000000", "probability": { "numerator": "1", "denominator": "2" } }
                    ],
                    "ranges": []
                }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{feas_ok}");
    assert_eq!(feas_ok["assessment"]["blockers"], json!([]));
    assert_eq!(
        feas_ok["assessment"]["allocation"]["rtp"],
        json!({ "numerator": "24", "denominator": "25" })
    );
    assert!(feas_ok["planHash"].as_str().is_some());

    // 50x cap cannot possibly reach 96% RTP on a 100x Buy Bonus (max possible RTP = 50/100 = 50%)
    let (status, feas_cap_reject) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/lines-feasibility",
            json!({
                "draft": draft,
                "plan": {
                    "cap": "50000000",
                    "rtp": { "numerator": "24", "denominator": "25" },
                    "exacts": [
                        { "payout": "0", "probability": { "numerator": "1", "denominator": "10" } }
                    ],
                    "ranges": [
                        {
                            "lower": "10000000",
                            "upper": "50000000",
                            "probability": { "numerator": "9", "denominator": "10" }
                        }
                    ]
                }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{feas_cap_reject}");
    assert_eq!(feas_cap_reject["assessment"]["allocation"], Value::Null);
    assert!(
        feas_cap_reject["assessment"]["blockers"]
            .as_array()
            .unwrap()
            .iter()
            .any(|b| b["code"] == "rtp-outside-bounds"),
        "50x cap at 96% RTP on 100x Buy Bonus must fail RTP bounds: {feas_cap_reject}"
    );

    // 6. Start worker for full generation -> breakdown -> sample -> playtest -> export -> PAR sheet
    //    AND wager_cost price-discovery optimization
    let (stop, shutdown) = oneshot::channel();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        site.config(),
        async move {
            let _ = shutdown.await;
        },
        Duration::from_secs(2),
    ));

    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let cap = Amount(500_000_000);
    let prefix = [19u8; 24];
    let mut payouts = BTreeSet::new();
    for i in 0..24u64 {
        let mut seed = [0u8; 32];
        seed[..24].copy_from_slice(&prefix);
        seed[24..].copy_from_slice(&i.to_be_bytes());
        if let Ok(r) = play_resolved_round(&snapshot, seed, snapshot.default_rules(Some(cap)))
            && let Some(p) = r.allocation_payout()
        {
            payouts.insert(p);
        }
    }
    assert!(payouts.len() >= 2, "expected multiple observed payouts");
    let bucket_count = payouts.len() as u64;
    let exacts: Vec<Value> = payouts
        .iter()
        .map(|p| {
            json!({
                "payout": p.0.to_string(),
                "probability": { "numerator": "1", "denominator": bucket_count.to_string() }
            })
        })
        .collect();
    // Independently compute exact expected RTP = (sum(payout) / bucket_count) / 100_000_000
    let payout_sum: u64 = payouts.iter().map(|p| p.0).sum();
    let expected_rtp = Share::new(payout_sum, bucket_count * 100_000_000).unwrap();
    let expected_rtp_json = serde_json::to_value(&expected_rtp).unwrap();

    let gen_id = "20000000000000000000000000000201";
    let (status, submitted) = json_reply(
        call(
            &router,
            "POST",
            "/api/generation/jobs",
            json!({
                "version": 1,
                "driver": "lines-generation-v1",
                "id": gen_id,
                "owner": MEMBER,
                "draft": draft,
                "plan": { "cap": cap.0.to_string(), "exacts": exacts, "ranges": [] },
                "settings": {
                    "seedPrefix": prefix.to_vec(),
                    "seedBudget": 24,
                    "evidenceSeeds": 24,
                    "enumerationLimit": 0,
                    "maxRetained": 24
                }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{submitted}");

    let (input_digest, result_digest, gen_result) = wait_for_result(&router, gen_id).await;
    assert_eq!(gen_result["pool"]["assignedRtp"], expected_rtp_json);
    assert_eq!(gen_result["allocation"]["rtp"], expected_rtp_json);

    let job_path = format!("/api/generation/jobs/{gen_id}");

    // Breakdown
    let (status, breakdown) = json_reply(
        call(
            &router,
            "POST",
            &format!("{job_path}/breakdown"),
            json!({
                "owner": MEMBER,
                "inputDigest": input_digest,
                "resultDigest": result_digest,
                "payout": null
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{breakdown}");
    assert_eq!(breakdown["breakdown"]["creditedRtp"], expected_rtp_json);
    let features = breakdown["breakdown"]["features"].as_array().unwrap();
    let fs_feat = features
        .iter()
        .find(|row| row[0] == json!(["base", "free-spins"]))
        .expect("expected free-spins feature in breakdown");
    assert_eq!(
        fs_feat[1]["entryProbability"],
        json!({ "numerator": "1", "denominator": "1" })
    );

    // Sample (natural + final)
    for source in ["natural", "final"] {
        let (status, sample) = json_reply(
            call(
                &router,
                "POST",
                &format!("{job_path}/sample"),
                json!({
                    "owner": MEMBER,
                    "inputDigest": input_digest,
                    "resultDigest": result_digest,
                    "source": source,
                    "seed": vec![21u8; 32],
                    "rounds": 4
                }),
            )
            .await,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{sample}");
        let draws = sample["draws"].as_array().unwrap();
        assert_eq!(draws.len(), 4);
        assert!(
            draws
                .iter()
                .all(|d| d["featureEntries"].as_u64().unwrap() >= 1)
        );
    }

    // Playtest (natural + final)
    for source in ["natural", "final"] {
        let (status, pt) = json_reply(
            call(
                &router,
                "POST",
                &format!("{job_path}/playtest"),
                json!({
                    "owner": MEMBER,
                    "inputDigest": input_digest,
                    "resultDigest": result_digest,
                    "source": source,
                    "sessionSeed": vec![22u8; 32],
                    "startIndex": 0,
                    "count": 2
                }),
            )
            .await,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{pt}");
        for entry in pt["rounds"].as_array().unwrap() {
            assert_eq!(entry["round"]["wager"], "100000000");
            assert_eq!(
                entry["round"]["events"][0]["payload"]["wagerMode"],
                expected_mode
            );
            assert!(entry["featureEntries"].as_u64().unwrap() >= 1);
            if source == "final" {
                assert!(entry["poolOutcome"].is_object());
            } else {
                assert!(entry.get("poolOutcome").is_none());
            }
        }
    }

    // Package readiness + Verified .tar export & read_run_package verification
    let (status, readiness) = json_reply(
        call(
            &router,
            "POST",
            &format!("{job_path}/package-readiness"),
            json!({
                "owner": MEMBER,
                "inputDigest": input_digest,
                "resultDigest": result_digest
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{readiness}");
    assert_eq!(readiness["verifiedBlock"], Value::Null);
    assert_eq!(readiness["assignedRtp"], expected_rtp_json);
    assert_eq!(readiness["plannedRtp"], expected_rtp_json);
    assert_eq!(
        readiness["requiredEventCapabilities"],
        json!(["feature-transitions", "scoped-variables", "alternate-wager"])
    );

    let pkg_id = "20000000000000000000000000000202";
    let (status, staged) = json_reply(
        call(
            &router,
            "POST",
            &format!("{job_path}/packages"),
            json!({
                "owner": MEMBER,
                "id": pkg_id,
                "kind": Kind::Verified,
                "inputDigest": input_digest,
                "resultDigest": result_digest
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{staged}");

    let (status, _, tar_bytes) = raw_reply(
        call(
            &router,
            "GET",
            &format!("{job_path}/packages/{pkg_id}"),
            Value::Null,
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let package = read_run_package(tar_bytes.as_slice(), Some(0)).unwrap();
    assert_eq!(package.wager, Amount(100_000_000));
    assert_eq!(package.rtp, expected_rtp);
    assert_eq!(package.round.as_ref().unwrap()["wager"], "100000000");
    assert!(
        package
            .required_event_capabilities
            .contains(&EventCapability::AlternateWager)
    );
    assert_eq!(
        package.required_event_capabilities,
        vec![
            EventCapability::FeatureTransitions,
            EventCapability::ScopedVariables,
            EventCapability::AlternateWager,
        ]
    );

    // Run PAR Sheet in json, markdown, csv, html
    for format in ["json", "markdown", "csv", "html"] {
        let (status, headers, bytes) = raw_reply(
            call(
                &router,
                "POST",
                &format!("{job_path}/par-sheet"),
                json!({
                    "owner": MEMBER,
                    "inputDigest": input_digest,
                    "resultDigest": result_digest,
                    "format": format,
                    "title": "Buy Free Spins 100x Run"
                }),
            )
            .await,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "run par-sheet {format} failed");
        let expected_etag = format!("\"{}\"", sha256_hex(&bytes));
        assert_eq!(headers[ETAG], expected_etag.as_str());
        match format {
            "json" => {
                let doc: Value = serde_json::from_slice(&bytes).unwrap();
                assert_eq!(doc["scope"], "verified-run");
                assert_eq!(doc["metadata"]["wager"], "100000000");
                assert_eq!(doc["metadata"]["wagerMultiple"], "100×");
                assert_eq!(doc["metadata"]["wagerMode"], expected_mode);
                assert_eq!(doc["finalPool"]["rtp"], expected_rtp_json);
            }
            "markdown" | "csv" | "html" => {
                let text = std::str::from_utf8(&bytes).unwrap();
                assert!(text.contains("× base"), "{format} must label × base units");
                assert!(text.contains("× cost"), "{format} must label × cost units");
            }
            _ => unreachable!(),
        }
    }

    // 7. Full lines-optimizer-v2 wager_cost-only price discovery (including Until target confirmation)
    // Legacy v1 rejected on BuyBonus
    let (status, v1_reject) = json_reply(
        call(
            &router,
            "POST",
            "/api/generation/jobs",
            json!({
                "version": 1,
                "id": "20000000000000000000000000000203",
                "owner": MEMBER,
                "ephemeral": true,
                "driver": "lines-optimizer-v1",
                "draft": draft,
                "settings": {
                    "iterations": 4,
                    "rounds": 16,
                    "sampleSeed": vec![23u8; 32],
                    "cap": "500000000",
                    "targetRtp": "960000",
                    "awards": [],
                    "counts": []
                }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{v1_reject}");

    let price_job_id = "20000000000000000000000000000204";
    let (status, price_created) = json_reply(
        call(
            &router,
            "POST",
            "/api/generation/jobs",
            json!({
                "version": 1,
                "id": price_job_id,
                "owner": MEMBER,
                "ephemeral": true,
                "driver": "lines-optimizer-v2",
                "draft": draft,
                "settings": {
                    "config": {
                        "preset": "custom",
                        "generations": 4,
                        "populationSize": 6,
                        "trainingRounds": 32,
                        "holdoutRounds": 256,
                        "holdoutTopK": 2,
                        "targetStop": {
                            "rtpTolerancePpm": 50000,
                            "confirmRounds": 32000
                        }
                    },
                    "maxSeconds": 30,
                    "sampleSeed": vec![24u8; 32],
                    "cap": "500000000",
                    "targetRtp": "960000",
                    "priority": { "rtp": 100, "hit": 0, "edits": 0, "diversity": 0 },
                    "wagerCost": {
                        "min": "20000000",
                        "max": "200000000",
                        "increment": "5000000"
                    }
                }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{price_created}");

    let (_, _, price_result) = wait_for_result(&router, price_job_id).await;
    assert_eq!(price_result["support"]["wagerCost"], true);
    assert_eq!(price_result["support"]["awards"], false);
    assert_eq!(price_result["support"]["baseWeights"], false);
    assert_eq!(price_result["baselineMetrics"]["wager"], "100000000");
    let ranked = price_result["ranked"].as_array().unwrap();
    assert!(!ranked.is_empty());
    let winner = ranked
        .iter()
        .find(|c| c["edits"].get("wagerCost").is_some())
        .expect("price discovery should emit wagerCost edit");
    let chosen_cost = winner["edits"]["wagerCost"].as_str().unwrap();
    assert_eq!(winner["holdoutMetrics"]["wager"], chosen_cost);

    // Progress endpoint confirms untilTarget + wager-aware baseline metrics
    let (status, progress) = json_reply(
        call(
            &router,
            "GET",
            &format!("/api/generation/jobs/{price_job_id}/progress?since=0"),
            Value::Null,
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{progress}");
    assert_eq!(progress["untilTarget"], true);
    assert_eq!(progress["baselineTrainingMetrics"]["wager"], "100000000");
    assert_eq!(progress["phase"], "complete");

    let _ = stop.send(());
    assert!(server.await.unwrap().unwrap());
}

#[tokio::test]
async fn buy_bonus_hold_spin_80x_studio_feature_test_and_zero_spin_early_exit_lifecycle() {
    let site = site();
    let router = site.signed_in_router().await;
    let draft = buy_hold_spin_80x_draft();
    let expected_mode = json!({
        "kind": "buy-bonus",
        "id": "buy-hold-spin",
        "cost": "80000000",
        "featureModeId": "hold-spin"
    });

    // 1. /api/studio/seeded-round with MaximumReturnPolicy & carryTriggerHolds: true
    let (status, round) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/seeded-round",
            json!({
                "draft": draft,
                "seed": vec![31u8; 32],
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": "200000000" }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{round}");
    assert_eq!(round["wager"], "80000000");
    assert_eq!(round["events"][0]["payload"]["wagerMode"], expected_mode);
    assert!(
        round["maximumReturn"].is_object(),
        "expected MaximumReturnPolicy evidence on round"
    );
    let events = round["events"].as_array().unwrap();
    assert!(events.iter().any(|e| {
        e["payload"]["kind"] == "grid-transformed" && e["payload"]["operation"] == "carry-lock"
    }));

    // 2. /api/studio/playtest/natural
    let (status, batch) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/playtest/natural",
            json!({
                "draft": draft,
                "sessionSeed": vec![32u8; 32],
                "startIndex": 0,
                "count": 3,
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": "200000000" }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{batch}");
    for entry in batch["rounds"].as_array().unwrap() {
        assert_eq!(entry["round"]["wager"], "80000000");
        assert_eq!(
            entry["round"]["events"][0]["payload"]["wagerMode"],
            expected_mode
        );
        assert_eq!(entry["featureEntries"], 1);
    }

    // 3. /api/studio/feature-test: forceFinalSpinReset & forceHoldSpinFullGrid
    let (status, forced_reset) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/feature-test",
            json!({
                "draft": draft,
                "seed": vec![33u8; 32],
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": "300000000" },
                "includeExecutionEvidence": true,
                "forceEnterFeatures": [],
                "forceFinalSpinReset": true
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{forced_reset}");
    assert_eq!(forced_reset["kind"], "forced-composed");
    assert_eq!(
        forced_reset["events"][0]["payload"]["wagerMode"],
        expected_mode
    );
    let counters: Vec<u64> = forced_reset["events"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|e| {
            let p = &e["payload"];
            (p["kind"] == "variable-set" && p["id"] == "spins-remaining")
                .then(|| p["value"]["value"].as_u64().unwrap())
        })
        .collect();
    assert!(
        counters.windows(2).any(|w| w[1] > w[0]),
        "expected spins-remaining counter reset in {counters:?}"
    );

    let (status, forced_full) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/feature-test",
            json!({
                "draft": draft,
                "seed": vec![34u8; 32],
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": "300000000" },
                "includeExecutionEvidence": true,
                "forceHoldSpinFullGrid": true
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{forced_full}");
    assert_eq!(forced_full["kind"], "forced-composed");
    assert!(forced_full["events"].as_array().unwrap().iter().any(|e| {
        e["payload"]["kind"] == "award-applied"
            && e["payload"]["id"]
                .as_str()
                .is_some_and(|id| id.ends_with("-full-grid"))
    }));

    // 4. /api/studio/lines-scenario with modeId: "hold-spin"
    let grid = json!([
        ["A", "COIN"],
        ["A", "COIN"],
        ["A", "COIN"],
        ["COIN", "COIN"]
    ]);
    let (status, hs_scenario) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/lines-scenario",
            json!({ "draft": draft, "columns": grid, "modeId": "hold-spin" }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{hs_scenario}");
    assert_eq!(hs_scenario["total"], "10000000");

    // 5. Zero-spin ResetEarlyExit (entryThreshold == active_cells == 4) through
    //    seeded-round -> generation -> breakdown -> diversity -> sample -> playtest -> export -> PAR sheet
    let early_draft = buy_hold_spin_zero_spin_early_exit_draft();
    let early_mode = json!({
        "kind": "buy-bonus",
        "id": "buy-hs-early-exit",
        "cost": "80000000",
        "featureModeId": "hold-spin"
    });

    let (status, early_round) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/seeded-round",
            json!({
                "draft": early_draft,
                "seed": vec![35u8; 32],
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": null }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{early_round}");
    assert_eq!(early_round["wager"], "80000000");
    let early_events = early_round["events"].as_array().unwrap();
    assert_eq!(early_events[0]["payload"]["wagerMode"], early_mode);
    assert!(
        !early_events.iter().any(|e| matches!(
            e["payload"]["kind"].as_str(),
            Some("grid-revealed" | "cells-revealed")
        )),
        "zero-spin ResetEarlyExit must emit ZERO reveal events"
    );
    assert!(early_events.iter().any(|e| {
        e["payload"]["kind"] == "grid-transformed" && e["payload"]["operation"] == "carry-lock"
    }));

    let (stop, shutdown) = oneshot::channel();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        site.config(),
        async move {
            let _ = shutdown.await;
        },
        Duration::from_secs(2),
    ));

    // Exact plan over {70x (1/4), 80x (1/2), 90x (1/4)} at 80x wager => exact RTP = 1/1 (100%)
    let early_job_id = "30000000000000000000000000000301";
    let (status, submitted) = json_reply(
        call(
            &router,
            "POST",
            "/api/generation/jobs",
            json!({
                "version": 1,
                "driver": "lines-generation-v1",
                "id": early_job_id,
                "owner": MEMBER,
                "draft": early_draft,
                "plan": {
                    "cap": "200000000",
                    "rtp": { "numerator": "1", "denominator": "1" },
                    "hitRate": { "numerator": "1", "denominator": "1" },
                    "exacts": [
                        { "payout": "70000000", "probability": { "numerator": "1", "denominator": "4" } },
                        { "payout": "80000000", "probability": { "numerator": "1", "denominator": "2" } },
                        { "payout": "90000000", "probability": { "numerator": "1", "denominator": "4" } }
                    ],
                    "ranges": []
                },
                "settings": {
                    "seedPrefix": vec![36u8; 24],
                    "seedBudget": 128,
                    "evidenceSeeds": 32,
                    "enumerationLimit": 0,
                    "maxRetained": 128
                }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{submitted}");

    let (input_digest, result_digest, early_result) = wait_for_result(&router, early_job_id).await;
    let one_over_one = json!({ "numerator": "1", "denominator": "1" });
    assert_eq!(early_result["pool"]["assignedRtp"], one_over_one);

    let job_path = format!("/api/generation/jobs/{early_job_id}");

    // Breakdown on zero-spin ResetEarlyExit must succeed cleanly without InvalidTrace
    let (status, breakdown) = json_reply(
        call(
            &router,
            "POST",
            &format!("{job_path}/breakdown"),
            json!({
                "owner": MEMBER,
                "inputDigest": input_digest,
                "resultDigest": result_digest,
                "payout": null
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{breakdown}");
    assert_eq!(breakdown["breakdown"]["creditedRtp"], one_over_one);
    assert!(breakdown["breakdown"]["grids"].as_u64().unwrap() >= 1);

    // Diversity compare on zero-spin ResetEarlyExit bucket (exercises fit.rs carry-lock fallback)
    let (status, div) = json_reply(
        call(
            &router,
            "POST",
            &format!("{job_path}/diversity"),
            json!({
                "owner": MEMBER,
                "inputDigest": input_digest,
                "resultDigest": result_digest,
                "payout": "80000000",
                "preferences": null
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{div}");
    assert!(div["matching"].as_u64().unwrap() >= 1, "{div}");
    assert!(!div["experiences"].as_array().unwrap().is_empty(), "{div}");

    // Pool playtest on zero-spin ResetEarlyExit
    let (status, pt) = json_reply(
        call(
            &router,
            "POST",
            &format!("{job_path}/playtest"),
            json!({
                "owner": MEMBER,
                "inputDigest": input_digest,
                "resultDigest": result_digest,
                "source": "final",
                "sessionSeed": vec![37u8; 32],
                "startIndex": 0,
                "count": 2
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{pt}");
    assert_eq!(pt["rounds"][0]["round"]["wager"], "80000000");
    assert_eq!(
        pt["rounds"][0]["round"]["events"][0]["payload"]["wagerMode"],
        early_mode
    );

    // Verified .tar export & read_run_package on zero-spin ResetEarlyExit
    let pkg_id = "30000000000000000000000000000302";
    let (status, staged) = json_reply(
        call(
            &router,
            "POST",
            &format!("{job_path}/packages"),
            json!({
                "owner": MEMBER,
                "id": pkg_id,
                "kind": Kind::Verified,
                "inputDigest": input_digest,
                "resultDigest": result_digest
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{staged}");

    let (status, _, tar_bytes) = raw_reply(
        call(
            &router,
            "GET",
            &format!("{job_path}/packages/{pkg_id}"),
            Value::Null,
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let package = read_run_package(tar_bytes.as_slice(), Some(0)).unwrap();
    assert_eq!(package.wager, Amount(80_000_000));
    assert_eq!(package.rtp, Share::new(1, 1).unwrap());
    assert_eq!(package.round.as_ref().unwrap()["wager"], "80000000");
    assert!(
        package
            .required_event_capabilities
            .contains(&EventCapability::AlternateWager)
    );
    assert!(
        package
            .required_event_capabilities
            .contains(&EventCapability::LockedCoins)
    );

    // Run PAR sheet on zero-spin ResetEarlyExit
    let (status, _, par_bytes) = raw_reply(
        call(
            &router,
            "POST",
            &format!("{job_path}/par-sheet"),
            json!({
                "owner": MEMBER,
                "inputDigest": input_digest,
                "resultDigest": result_digest,
                "format": "json"
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let par_doc: Value = serde_json::from_slice(&par_bytes).unwrap();
    assert_eq!(par_doc["metadata"]["wager"], "80000000");
    assert_eq!(par_doc["metadata"]["wagerMultiple"], "80×");
    assert_eq!(par_doc["finalPool"]["rtp"], one_over_one);

    let _ = stop.send(());
    assert!(server.await.unwrap().unwrap());
}

#[tokio::test]
async fn standard_1x_v8_regression_omits_wager_mode_par_fields_and_alternate_wager_capability() {
    let site = site();
    let router = site.signed_in_router().await;
    let draft = standard_1x_v8_draft();

    // 1. /api/studio/seeded-round omits wagerMode on RoundStarted and sets wager = 1_000_000
    let (status, round) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/seeded-round",
            json!({
                "draft": draft,
                "seed": vec![41u8; 32],
                "rules": { "stepLimit": MAX_STEPS_V8, "cap": null }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{round}");
    assert_eq!(round["wager"], BASE_WAGER.0.to_string());
    assert_eq!(round["events"][0]["payload"]["kind"], "round-started");
    assert!(
        round["events"][0]["payload"].get("wagerMode").is_none(),
        "standard 1x RoundStarted must omit wagerMode"
    );

    // 2. /api/studio/par-sheet JSON omits wager, wagerMultiple, and wagerMode
    let (status, par) = json_reply(
        call(
            &router,
            "POST",
            "/api/studio/par-sheet",
            json!({
                "draft": draft,
                "format": "json"
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{par}");
    let meta = par["metadata"].as_object().unwrap();
    assert!(!meta.contains_key("wager"));
    assert!(!meta.contains_key("wagerMultiple"));
    assert!(!meta.contains_key("wagerMode"));

    // 3. lines-optimizer-v2 rejects wagerCost settings on standard 1x drafts
    let (status, reject_cost) = json_reply(
        call(
            &router,
            "POST",
            "/api/generation/jobs",
            json!({
                "version": 1,
                "id": "40000000000000000000000000000401",
                "owner": MEMBER,
                "ephemeral": true,
                "driver": "lines-optimizer-v2",
                "draft": draft,
                "settings": {
                    "config": {
                        "preset": "custom",
                        "generations": 1,
                        "populationSize": 4,
                        "trainingRounds": 16,
                        "holdoutRounds": 64,
                        "holdoutTopK": 1
                    },
                    "maxSeconds": 10,
                    "sampleSeed": vec![42u8; 32],
                    "cap": "50000000",
                    "targetRtp": "960000",
                    "priority": { "rtp": 100, "hit": 0, "edits": 0, "diversity": 0 },
                    "wagerCost": {
                        "min": "1000000",
                        "max": "2000000",
                        "increment": "250000"
                    }
                }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{reject_cost}");
    assert_eq!(reject_cost["error"]["code"], "invalid_job_input");

    // 4. Verified .tar export omits alternate-wager capability and sets wager == BASE_WAGER
    let (stop, shutdown) = oneshot::channel();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        site.config(),
        async move {
            let _ = shutdown.await;
        },
        Duration::from_secs(2),
    ));

    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let cap = Amount(100_000_000);
    let prefix = [43u8; 24];
    let mut payouts = BTreeSet::new();
    for i in 0..24u64 {
        let mut seed = [0u8; 32];
        seed[..24].copy_from_slice(&prefix);
        seed[24..].copy_from_slice(&i.to_be_bytes());
        if let Ok(r) = play_resolved_round(&snapshot, seed, snapshot.default_rules(Some(cap)))
            && let Some(p) = r.allocation_payout()
        {
            payouts.insert(p);
        }
    }
    let exacts: Vec<Value> = payouts
        .iter()
        .map(|p| {
            json!({
                "payout": p.0.to_string(),
                "probability": { "numerator": "1", "denominator": payouts.len().to_string() }
            })
        })
        .collect();

    let gen_id = "40000000000000000000000000000402";
    let (status, submitted) = json_reply(
        call(
            &router,
            "POST",
            "/api/generation/jobs",
            json!({
                "version": 1,
                "driver": "lines-generation-v1",
                "id": gen_id,
                "owner": MEMBER,
                "draft": draft,
                "plan": { "cap": cap.0.to_string(), "exacts": exacts, "ranges": [] },
                "settings": {
                    "seedPrefix": prefix.to_vec(),
                    "seedBudget": 24,
                    "evidenceSeeds": 24,
                    "enumerationLimit": 0,
                    "maxRetained": 24
                }
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{submitted}");

    let (input_digest, result_digest, _) = wait_for_result(&router, gen_id).await;
    let job_path = format!("/api/generation/jobs/{gen_id}");

    let (status, readiness) = json_reply(
        call(
            &router,
            "POST",
            &format!("{job_path}/package-readiness"),
            json!({
                "owner": MEMBER,
                "inputDigest": input_digest,
                "resultDigest": result_digest
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{readiness}");
    let caps = readiness["requiredEventCapabilities"].as_array().unwrap();
    assert!(!caps.iter().any(|c| c == "alternate-wager"));

    let pkg_id = "40000000000000000000000000000403";
    let (status, staged) = json_reply(
        call(
            &router,
            "POST",
            &format!("{job_path}/packages"),
            json!({
                "owner": MEMBER,
                "id": pkg_id,
                "kind": Kind::Verified,
                "inputDigest": input_digest,
                "resultDigest": result_digest
            }),
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{staged}");

    let (status, _, tar_bytes) = raw_reply(
        call(
            &router,
            "GET",
            &format!("{job_path}/packages/{pkg_id}"),
            Value::Null,
        )
        .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let package = read_run_package(tar_bytes.as_slice(), Some(0)).unwrap();
    assert_eq!(package.wager, BASE_WAGER);
    assert_eq!(package.round.as_ref().unwrap()["wager"], "1000000");
    assert!(
        !package
            .required_event_capabilities
            .contains(&EventCapability::AlternateWager)
    );

    let _ = stop.send(());
    assert!(server.await.unwrap().unwrap());
}
