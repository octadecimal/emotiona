use crate::common;

use std::time::Duration;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{
        StatusCode,
        header::{
            CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_SECURITY_POLICY, CONTENT_TYPE, ETAG,
            X_CONTENT_TYPE_OPTIONS,
        },
    },
    response::Response,
};
use common::{MEMBER, PASSWORD, same_origin, sign_in, signed_in, site};
use emotiona_contract::{
    Amount,
    feasibility::{DiversityMinima, Share},
    resolution::resolve_lines,
    round::{Rules, play_resolved_round},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::{net::TcpListener, sync::oneshot};
use tower::ServiceExt as _;

const DRAFT_PATH: &str = "/api/studio/par-sheet";
const JOBS_PATH: &str = "/api/generation/jobs";
const GAMES_PATH: &str = "/api/games";
const EXPECTED_HTML_CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

fn job_id(value: u32) -> String {
    format!("{value:032x}")
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

async fn post_json(router: &Router, path: &str, body: &str) -> Response {
    router
        .clone()
        .oneshot(
            same_origin("POST", path)
                .body(Body::from(body.to_owned()))
                .unwrap(),
        )
        .await
        .unwrap()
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

async fn read_body(
    response: Response,
    expected_status: StatusCode,
) -> (axum::http::HeaderMap, Vec<u8>) {
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = to_bytes(response.into_body(), 8 * 1024 * 1024)
        .await
        .unwrap()
        .to_vec();
    assert_eq!(
        status,
        expected_status,
        "unexpected status: {}",
        String::from_utf8_lossy(&bytes[..bytes.len().min(1024)])
    );
    (headers, bytes)
}

fn assert_par_sheet_headers(
    headers: &axum::http::HeaderMap,
    bytes: &[u8],
    format: &str,
    expected_disposition: &str,
    expected_ext: &str,
) {
    let expected_content_type = match format {
        "json" => "application/json",
        "markdown" => "text/markdown; charset=utf-8",
        "csv" => "text/csv; charset=utf-8",
        "html" => "text/html; charset=utf-8",
        other => panic!("unexpected format {other}"),
    };
    assert_eq!(headers[CONTENT_TYPE], expected_content_type);
    assert_eq!(headers[CACHE_CONTROL], "private, no-store, no-transform");
    assert_eq!(headers[X_CONTENT_TYPE_OPTIONS], "nosniff");

    let expected_etag = format!("\"{}\"", sha256_hex(bytes));
    assert_eq!(headers[ETAG], expected_etag.as_str());

    let disposition = headers[CONTENT_DISPOSITION].to_str().unwrap();
    let prefix = format!("{expected_disposition}; filename=\"");
    assert!(
        disposition.starts_with(&prefix) && disposition.ends_with(&format!(".{expected_ext}\"")),
        "unexpected Content-Disposition: {disposition}"
    );
    let filename = disposition
        .strip_prefix(&prefix)
        .unwrap()
        .strip_suffix('"')
        .unwrap();
    assert!(
        filename
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.'),
        "unsafe Content-Disposition filename: {filename}"
    );

    if format == "html" {
        assert_eq!(headers[CONTENT_SECURITY_POLICY], EXPECTED_HTML_CSP);
        let html = std::str::from_utf8(bytes).unwrap();
        assert!(!html.to_ascii_lowercase().contains("<script"));
        assert!(html.contains("http-equiv=\"Content-Security-Policy\""));
    } else {
        assert!(
            !headers.contains_key(CONTENT_SECURITY_POLICY),
            "non-HTML format {format} should not emit HTML CSP header"
        );
    }
}

fn v1_draft() -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": 1,
        "streamVersion": 1,
        "id": "v1-lines-game",
        "modeId": "base",
        "presentation": { "label": "Presentation Label V1", "layout": "5x3" },
        "modes": [{
            "id": "base",
            "symbols": ["A", "B"],
            "strips": [["A", "B", "A", "B"], ["A"], ["A"], ["A"], ["A"]],
            "lines": [{"id": "middle", "rows": [1, 1, 1, 1, 1]}],
            "awards": [{"symbolId": "A", "count": 5, "amount": ["2"], "quantize": "exact"}]
        }]
    })
}

fn v3_draft() -> Value {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/independent-lines.json"
    ))
    .unwrap();
    fixture["authoring"].clone()
}

fn v4_draft() -> Value {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/win-rules-v4.json"
    ))
    .unwrap();
    fixture["draft"].clone()
}

fn v5_draft() -> Value {
    serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/free-spins-v5.json"
    ))
    .unwrap()
}

fn v6_draft() -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": 6,
        "streamVersion": 1,
        "id": "v6-ways-game",
        "modeId": "base",
        "modes": [{
            "id": "base",
            "symbols": ["A", "B"],
            "strips": [["A", "B"], ["A"], ["A"], ["B"], ["B"]],
            "lines": [],
            "awards": []
        }],
        "winRules": {
            "between": "sum",
            "stack": "highest",
            "wilds": [],
            "multipliers": [],
            "layout": {
                "heights": [2, 3, 2, 3, 2],
                "inactive": [[1, 2]]
            },
            "rules": [{
                "id": "ways-a",
                "kind": "ways",
                "direction": "left-to-right",
                "minimum": 3,
                "priority": 10,
                "exclusive": false,
                "overlap": true,
                "within": "highest-per-path",
                "symbols": ["A"],
                "awards": [{"count": 3, "amount": "1000000"}]
            }]
        }
    })
}

fn v7_draft() -> Value {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/grid-effects-v7-identity.json"
    ))
    .unwrap();
    fixture["draft"].clone()
}

fn v8_composable_draft() -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "v8-composed-par-api",
        "modeId": "base",
        "dimensions": { "reels": 4, "rows": 2 },
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "COIN", "S"],
                "independentWeights": [["A", 25], ["B", 20], ["COIN", 30], ["S", 25]],
                "lines": [{ "id": "top", "rows": [0, 0, 0, 0] }],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["1.0"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["0.5"], "quantize": "exact" }
                ],
                "winRules": {
                    "between": "sum",
                    "stack": "highest",
                    "wilds": [],
                    "multipliers": [],
                    "rules": [{
                        "id": "lines",
                        "kind": "line",
                        "direction": "left-to-right",
                        "minimum": 3,
                        "priority": 10,
                        "exclusive": false,
                        "overlap": true,
                        "within": "highest-per-path",
                        "symbols": [],
                        "awards": []
                    }]
                },
                "gridEffects": {
                    "repeat": "cascade",
                    "limit": 2,
                    "refill": [["A", 1], ["B", 1]],
                    "actions": [{
                        "id": "base-collect",
                        "kind": "collect",
                        "select": { "kind": "symbol", "id": "COIN" },
                        "values": [["500000", 1], ["1500000", 3]]
                    }]
                }
            },
            {
                "id": "free-spins",
                "parent": "base",
                "independentWeights": [["A", 40], ["B", 20], ["S", 40]],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2.0"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["1.0"], "quantize": "exact" }
                ],
                "gridEffects": null
            },
            {
                "id": "hold-spin",
                "parent": "base",
                "independentWeights": [["A", 40], ["COIN", 60]],
                "gridEffects": {
                    "repeat": "none",
                    "limit": 0,
                    "actions": [{
                        "id": "lock-coin",
                        "kind": "lock",
                        "select": { "kind": "symbol", "id": "COIN" },
                        "values": [["1000000", 2], ["5000000", 1]],
                        "scope": "feature"
                    }]
                }
            }
        ],
        "features": [
            {
                "modeId": "free-spins",
                "priority": 20,
                "trigger": {
                    "symbolId": "S",
                    "from": ["base"],
                    "entryThreshold": 3,
                    "timing": "initial"
                },
                "behavior": {
                    "kind": "additive",
                    "initialSpins": 2,
                    "retriggerThreshold": 3,
                    "retriggerSpins": 1,
                    "multiplier": {
                        "initial": 2,
                        "increment": 1,
                        "stepOn": "spin",
                        "resetPerSpin": false,
                        "multiplyCoins": false
                    }
                }
            },
            {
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
                    "initialSpins": 2,
                    "carryTriggerHolds": true,
                    "fullGridBonus": "25000000",
                    "multiplier": {
                        "initial": 1,
                        "increment": 0,
                        "stepOn": "spin",
                        "resetPerSpin": false,
                        "multiplyCoins": false
                    }
                }
            }
        ]
    })
}

async fn artifact_digests(router: &Router, run: u32) -> (String, String) {
    let path = format!("{JOBS_PATH}/{}", job_id(run));
    let result = tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            let response = call(router, "GET", &format!("{path}/result"), Value::Null).await;
            if response.status() == StatusCode::OK {
                break response;
            }
            assert_eq!(response.status(), StatusCode::NOT_FOUND);
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("generation job should produce a result artifact");
    let input = call(router, "GET", &format!("{path}/input"), Value::Null).await;
    assert_eq!(input.status(), StatusCode::OK);
    let extract = |response: &Response| {
        response.headers()[ETAG]
            .to_str()
            .unwrap()
            .trim_matches('"')
            .to_owned()
    };
    (extract(&input), extract(&result))
}

async fn games_context(router: &Router) -> String {
    let (_, bytes) = read_body(
        call(router, "GET", GAMES_PATH, Value::Null).await,
        StatusCode::OK,
    )
    .await;
    let payload: Value = serde_json::from_slice(&bytes).unwrap();
    payload["context"].as_str().unwrap().to_owned()
}

async fn games_op(router: &Router, context: &str, operation: Value) -> Value {
    let (_, bytes) = read_body(
        call(
            router,
            "POST",
            GAMES_PATH,
            json!({ "version": 1, "context": context, "operation": operation }),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    serde_json::from_slice(&bytes).unwrap()
}

fn v1_run_submission(
    run: u32,
    wins: usize,
    minima: DiversityMinima,
    game_id: Option<&str>,
) -> Value {
    let draft = v1_draft();
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let cap = Amount(2_000_000);
    let budget = (0_u64..4096)
        .filter(|ordinal| {
            let mut seed = [0; 32];
            seed[24..].copy_from_slice(&ordinal.to_be_bytes());
            play_resolved_round(
                &snapshot,
                seed,
                Rules {
                    cap: Some(cap),
                    ..Rules::default()
                },
            )
            .unwrap()
            .total()
                == cap.into()
        })
        .nth(wins - 1)
        .unwrap()
        + 1;
    let mut body = json!({
        "version": 1,
        "owner": MEMBER,
        "id": job_id(run),
        "driver": "lines-generation-v1",
        "draft": draft,
        "plan": {
            "cap": cap,
            "rtp": Share::new(1, 1),
            "hitRate": Share::new(1, 2),
            "exacts": [
                { "payout": "0", "probability": Share::new(1, 2) },
                { "payout": cap, "probability": Share::new(1, 2), "minima": minima }
            ],
            "ranges": []
        },
        "settings": {
            "seedPrefix": vec![0; 24],
            "seedBudget": budget,
            "evidenceSeeds": 0,
            "enumerationLimit": 100,
            "maxRetained": budget
        }
    });
    if let Some(gid) = game_id {
        body["gameId"] = json!(gid);
    }
    body
}

#[tokio::test]
async fn draft_par_sheet_requires_auth_validates_inputs_and_serves_v1_through_v8_in_all_formats() {
    let site = site();
    let unauth = site.router();

    // Unauthenticated request rejected with 401
    let (_, err_bytes) = read_body(
        call(
            &unauth,
            "POST",
            DRAFT_PATH,
            json!({ "draft": v1_draft(), "format": "json" }),
        )
        .await,
        StatusCode::UNAUTHORIZED,
    )
    .await;
    let err: Value = serde_json::from_slice(&err_bytes).unwrap();
    assert_eq!(err["error"]["code"], "unauthenticated");

    let authed = signed_in(unauth.clone(), &sign_in(unauth, MEMBER, PASSWORD).await);

    // Reject cap == 0
    let (_, bytes) = read_body(
        call(
            &authed,
            "POST",
            DRAFT_PATH,
            json!({ "draft": v1_draft(), "format": "json", "cap": "0" }),
        )
        .await,
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    let err: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["error"]["code"], "invalid_par_sheet_cap");
    assert_eq!(err["error"]["path"], "/cap");

    // Reject enumerationLimit == 0 and 10_001
    for bad_limit in [0u64, 10_001u64] {
        let (_, bytes) = read_body(
            call(
                &authed,
                "POST",
                DRAFT_PATH,
                json!({
                    "draft": v1_draft(),
                    "format": "json",
                    "enumerationLimit": bad_limit
                }),
            )
            .await,
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
        let err: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(err["error"]["code"], "invalid_enumeration_limit");
        assert_eq!(err["error"]["path"], "/enumerationLimit");
    }

    // Reject oversized title (> 160 chars)
    let (_, bytes) = read_body(
        call(
            &authed,
            "POST",
            DRAFT_PATH,
            json!({
                "draft": v1_draft(),
                "format": "json",
                "title": "X".repeat(161)
            }),
        )
        .await,
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    let err: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["error"]["code"], "invalid_par_sheet_title");
    assert_eq!(err["error"]["path"], "/title");

    // Reject unknown field / invalid format / invalid disposition
    for bad_req in [
        json!({ "draft": v1_draft(), "format": "pdf" }),
        json!({ "draft": v1_draft(), "format": "json", "disposition": "download" }),
        json!({ "draft": v1_draft(), "format": "json", "unknownField": true }),
    ] {
        let (_, bytes) = read_body(
            call(&authed, "POST", DRAFT_PATH, bad_req).await,
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
        let err: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(err["error"]["code"], "invalid_par_sheet_request");
    }

    // All evaluators v1, v3-v8 succeed on DraftSpec
    for (version, draft) in [
        (1u32, v1_draft()),
        (3, v3_draft()),
        (4, v4_draft()),
        (5, v5_draft()),
        (6, v6_draft()),
        (7, v7_draft()),
        (8, v8_composable_draft()),
    ] {
        let (headers, bytes) = read_body(
            call(
                &authed,
                "POST",
                DRAFT_PATH,
                json!({
                    "draft": draft,
                    "format": "json",
                    "cap": "50000000",
                    "enumerationLimit": 10_000
                }),
            )
            .await,
            StatusCode::OK,
        )
        .await;
        assert_par_sheet_headers(&headers, &bytes, "json", "inline", "json");
        let parsed: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(parsed["schemaVersion"], 1);
        assert_eq!(parsed["scope"], "draft-spec");
        assert_eq!(parsed["metadata"]["evaluatorVersion"], version);
        assert_eq!(parsed["options"]["includeReelStrips"], false);
        assert_eq!(parsed["options"]["includePayoutLedger"], false);
        assert!(parsed["planned"].is_null());
        assert!(parsed["finalPool"].is_null());
        if version == 1 {
            assert_eq!(parsed["metadata"]["title"], "Presentation Label V1");
        }
    }

    // Verify includeReelStrips toggles reel strip matrix on v1 draft (default false omits strips)
    let (_, without_strips_bytes) = read_body(
        call(
            &authed,
            "POST",
            DRAFT_PATH,
            json!({ "draft": v1_draft(), "format": "json" }),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    let without_strips: Value = serde_json::from_slice(&without_strips_bytes).unwrap();
    assert_eq!(without_strips["options"]["includeReelStrips"], false);
    assert!(without_strips["modes"][0]["source"]["orderedStrips"].is_null());

    let (_, with_strips_bytes) = read_body(
        call(
            &authed,
            "POST",
            DRAFT_PATH,
            json!({ "draft": v1_draft(), "format": "json", "includeReelStrips": true }),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    let with_strips: Value = serde_json::from_slice(&with_strips_bytes).unwrap();
    assert_eq!(with_strips["options"]["includeReelStrips"], true);
    assert!(with_strips["modes"][0]["source"]["orderedStrips"].is_array());

    // All four formats on v8 composable draft with explicit disposition + sanitized title + determinism
    let v8 = v8_composable_draft();
    for (format, ext, default_disp, alt_disp) in [
        ("json", "json", "inline", "attachment"),
        ("markdown", "md", "attachment", "inline"),
        ("csv", "csv", "attachment", "inline"),
        ("html", "html", "attachment", "inline"),
    ] {
        let payload = json!({
            "draft": v8,
            "format": format,
            "title": "  Composable\r\nVault\x00 \"v8\"  ",
            "includeReelStrips": false,
            "includePayoutLedger": false
        });
        let (headers_a, bytes_a) = read_body(
            call(&authed, "POST", DRAFT_PATH, payload.clone()).await,
            StatusCode::OK,
        )
        .await;
        let (headers_b, bytes_b) = read_body(
            call(&authed, "POST", DRAFT_PATH, payload).await,
            StatusCode::OK,
        )
        .await;
        assert_eq!(
            bytes_a, bytes_b,
            "{format} must be byte-for-byte deterministic"
        );
        assert_eq!(headers_a[ETAG], headers_b[ETAG]);
        assert_par_sheet_headers(&headers_a, &bytes_a, format, default_disp, ext);
        assert!(
            headers_a[CONTENT_DISPOSITION]
                .to_str()
                .unwrap()
                .contains("composable-vault-v8-par-sheet.")
        );

        let (alt_headers, alt_bytes) = read_body(
            call(
                &authed,
                "POST",
                DRAFT_PATH,
                json!({
                    "draft": v8,
                    "format": format,
                    "title": "  Composable\r\nVault\x00 \"v8\"  ",
                    "disposition": alt_disp
                }),
            )
            .await,
            StatusCode::OK,
        )
        .await;
        assert_eq!(alt_bytes, bytes_a);
        assert_par_sheet_headers(&alt_headers, &alt_bytes, format, alt_disp, ext);
    }
}

#[tokio::test]
async fn run_par_sheet_enforces_auth_owner_limits_digests_title_privacy_and_v8_formats() {
    let site = site();
    site.auth.create_member("other", PASSWORD).unwrap();
    let app = site.router();
    let owner = signed_in(app.clone(), &site.sign_in().await);
    let other = signed_in(app.clone(), &sign_in(app.clone(), "other", PASSWORD).await);

    let (stop, shutdown) = oneshot::channel();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        site.config(),
        async {
            shutdown.await.unwrap();
        },
        Duration::from_secs(5),
    ));

    // Create saved games for both accounts
    let owner_ctx = games_context(&owner).await;
    let other_ctx = games_context(&other).await;
    let owner_game = games_op(
        &owner,
        &owner_ctx,
        json!({
            "type": "create",
            "operationId": "op-owner-game",
            "title": "Authoritative Owner Game",
            "visibility": "private"
        }),
    )
    .await["gameId"]
        .as_str()
        .unwrap()
        .to_owned();
    let other_private_game = games_op(
        &other,
        &other_ctx,
        json!({
            "type": "create",
            "operationId": "op-other-private",
            "title": "TOP SECRET PRIVATE TITLE",
            "visibility": "private"
        }),
    )
    .await["gameId"]
        .as_str()
        .unwrap()
        .to_owned();
    let other_public_game = games_op(
        &other,
        &other_ctx,
        json!({
            "type": "create",
            "operationId": "op-other-public",
            "title": "Shared Public Showcase",
            "visibility": "private"
        }),
    )
    .await["gameId"]
        .as_str()
        .unwrap()
        .to_owned();
    games_op(
        &other,
        &other_ctx,
        json!({
            "type": "setVisibility",
            "operationId": "op-other-publish",
            "gameId": other_public_game,
            "expectedVisibilityRevision": 1,
            "expectedContentRevision": 1,
            "visibility": "public"
        }),
    )
    .await;

    // 1. Enqueue a v1 run linked directly to owner_game (authoritative title test)
    let run_owned_game = 101u32;
    read_body(
        call(
            &owner,
            "POST",
            JOBS_PATH,
            v1_run_submission(
                run_owned_game,
                1,
                DiversityMinima::default(),
                Some(&owner_game),
            ),
        )
        .await,
        StatusCode::ACCEPTED,
    )
    .await;
    let (in_owned, res_owned) = artifact_digests(&owner, run_owned_game).await;
    let par_owned_path = format!("{JOBS_PATH}/{}/par-sheet", job_id(run_owned_game));

    // Unauthenticated rejection -> 401
    read_body(
        call(
            &app,
            "POST",
            &par_owned_path,
            json!({
                "owner": MEMBER,
                "inputDigest": in_owned,
                "resultDigest": res_owned,
                "format": "json"
            }),
        )
        .await,
        StatusCode::UNAUTHORIZED,
    )
    .await;

    // Wrong owner in body -> 409 job_owner_changed
    let (_, bytes) = read_body(
        call(
            &owner,
            "POST",
            &par_owned_path,
            json!({
                "owner": "other",
                "inputDigest": in_owned,
                "resultDigest": res_owned,
                "format": "json"
            }),
        )
        .await,
        StatusCode::CONFLICT,
    )
    .await;
    let err: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["error"]["code"], "job_owner_changed");

    // Another signed-in account trying to read owner's job -> 404 job_not_found
    read_body(
        call(
            &other,
            "POST",
            &par_owned_path,
            json!({
                "owner": "other",
                "inputDigest": in_owned,
                "resultDigest": res_owned,
                "format": "json"
            }),
        )
        .await,
        StatusCode::NOT_FOUND,
    )
    .await;

    // Oversized request body (> 4096 bytes) -> 413
    let huge_body = format!(
        "{{\"owner\":\"{MEMBER}\",\"inputDigest\":\"{in_owned}\",\"resultDigest\":\"{res_owned}\",\"format\":\"json\",\"title\":\"{}\"}}",
        "a".repeat(4200)
    );
    read_body(
        post_json(&owner, &par_owned_path, &huge_body).await,
        StatusCode::PAYLOAD_TOO_LARGE,
    )
    .await;

    // Oversized title (> 160 chars) within 4096-byte body -> 400
    read_body(
        call(
            &owner,
            "POST",
            &par_owned_path,
            json!({
                "owner": MEMBER,
                "inputDigest": in_owned,
                "resultDigest": res_owned,
                "format": "json",
                "title": "T".repeat(161)
            }),
        )
        .await,
        StatusCode::BAD_REQUEST,
    )
    .await;

    // Stale inputDigest -> 409 job_conflict
    let (_, bytes) = read_body(
        call(
            &owner,
            "POST",
            &par_owned_path,
            json!({
                "owner": MEMBER,
                "inputDigest": "0".repeat(64),
                "resultDigest": res_owned,
                "format": "json"
            }),
        )
        .await,
        StatusCode::CONFLICT,
    )
    .await;
    let err: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["error"]["code"], "job_conflict");

    // Stale resultDigest -> 409 job_conflict
    let (_, bytes) = read_body(
        call(
            &owner,
            "POST",
            &par_owned_path,
            json!({
                "owner": MEMBER,
                "inputDigest": in_owned,
                "resultDigest": "f".repeat(64),
                "format": "json"
            }),
        )
        .await,
        StatusCode::CONFLICT,
    )
    .await;
    let err: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["error"]["code"], "job_conflict");

    // Authoritative own saved-game title wins over request title
    let (headers, bytes) = read_body(
        call(
            &owner,
            "POST",
            &par_owned_path,
            json!({
                "owner": MEMBER,
                "inputDigest": in_owned,
                "resultDigest": res_owned,
                "format": "json",
                "title": "Ignored Fallback Title"
            }),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    assert_par_sheet_headers(&headers, &bytes, "json", "inline", "json");
    let sheet: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(sheet["metadata"]["title"], "Authoritative Owner Game");
    assert_eq!(
        sheet["metadata"]["provenance"]["runId"],
        job_id(run_owned_game)
    );
    assert_eq!(sheet["metadata"]["provenance"]["inputDigest"], in_owned);
    assert_eq!(sheet["metadata"]["provenance"]["resultDigest"], res_owned);

    // 2. Cross-account title privacy: direct game_id pointing to other's private game MUST NOT leak
    let db = rusqlite::Connection::open(site.data_dir().join("accounts.sqlite3")).unwrap();
    db.busy_timeout(Duration::from_secs(5)).unwrap();
    db.execute(
        "UPDATE generation_jobs SET game_id = ?1 WHERE id = ?2",
        (&other_private_game, job_id(run_owned_game)),
    )
    .unwrap();
    let (_, bytes) = read_body(
        call(
            &owner,
            "POST",
            &par_owned_path,
            json!({
                "owner": MEMBER,
                "inputDigest": in_owned,
                "resultDigest": res_owned,
                "format": "json",
                "title": "Safe Request Fallback"
            }),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    let sheet: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(sheet["metadata"]["title"], "Safe Request Fallback");
    assert!(!String::from_utf8_lossy(&bytes).contains("TOP SECRET PRIVATE TITLE"));

    // Without request title, falls back to snapshot definition ID (never leaks private game title)
    let (_, bytes) = read_body(
        call(
            &owner,
            "POST",
            &par_owned_path,
            json!({
                "owner": MEMBER,
                "inputDigest": in_owned,
                "resultDigest": res_owned,
                "format": "json"
            }),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    let sheet: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(
        sheet["metadata"]["title"],
        sheet["metadata"]["definitionId"]
    );
    assert!(!String::from_utf8_lossy(&bytes).contains("TOP SECRET PRIVATE TITLE"));

    // Unpublished public game owned by other (public_changed_at IS NULL) MUST NOT leak
    db.execute(
        "UPDATE generation_jobs SET game_id = ?1 WHERE id = ?2",
        (&other_public_game, job_id(run_owned_game)),
    )
    .unwrap();
    let (_, bytes) = read_body(
        call(
            &owner,
            "POST",
            &par_owned_path,
            json!({
                "owner": MEMBER,
                "inputDigest": in_owned,
                "resultDigest": res_owned,
                "format": "json",
                "title": "Fallback When Unpublished"
            }),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    let sheet: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(sheet["metadata"]["title"], "Fallback When Unpublished");
    assert!(!String::from_utf8_lossy(&bytes).contains("Shared Public Showcase"));

    // Once published (public_changed_at IS NOT NULL), active public game IS accessible;
    // archiving it stops exposing its title again.
    db.execute(
        "UPDATE workspace_games SET public_changed_at = 1700000000 WHERE id = ?1",
        [&other_public_game],
    )
    .unwrap();
    let (_, bytes) = read_body(
        call(
            &owner,
            "POST",
            &par_owned_path,
            json!({
                "owner": MEMBER,
                "inputDigest": in_owned,
                "resultDigest": res_owned,
                "format": "json",
                "title": "Fallback When Archived"
            }),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    let sheet: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(sheet["metadata"]["title"], "Shared Public Showcase");

    games_op(
        &other,
        &other_ctx,
        json!({
            "type": "setArchived",
            "operationId": "op-other-archive",
            "gameId": other_public_game,
            "archived": true
        }),
    )
    .await;
    let (_, bytes) = read_body(
        call(
            &owner,
            "POST",
            &par_owned_path,
            json!({
                "owner": MEMBER,
                "inputDigest": in_owned,
                "resultDigest": res_owned,
                "format": "json",
                "title": "Fallback When Archived"
            }),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    let sheet: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(sheet["metadata"]["title"], "Fallback When Archived");
    assert!(!String::from_utf8_lossy(&bytes).contains("Shared Public Showcase"));

    // 3. Named revision path: revision.gameId resolves authoritative title when game_id is NULL,
    //    AND when the game belongs to another account (private), revision.gameId MUST NOT leak its title!
    let rev_def = v1_draft().to_string();
    games_op(
        &owner,
        &owner_ctx,
        json!({
            "type": "saveVersionedDraft",
            "operationId": "op-save-vd",
            "gameId": owner_game,
            "expectedDraftVersion": 0,
            "definition": rev_def
        }),
    )
    .await;
    let named = games_op(
        &owner,
        &owner_ctx,
        json!({
            "type": "nameRevision",
            "operationId": "op-name-rev",
            "gameId": owner_game,
            "expectedDraftVersion": 1,
            "name": "Rev One"
        }),
    )
    .await;
    let revision_id = named["revisionId"].as_str().unwrap().to_owned();
    let revision_math_hash = resolve_lines(&rev_def).unwrap().math_hash().to_owned();

    let run_revision = 102u32;
    let mut rev_submission = v1_run_submission(run_revision, 1, DiversityMinima::default(), None);
    rev_submission.as_object_mut().unwrap().remove("draft");
    rev_submission["revision"] = json!({
        "gameId": owner_game,
        "revisionId": revision_id,
        "mathHash": revision_math_hash
    });
    read_body(
        call(&owner, "POST", JOBS_PATH, rev_submission).await,
        StatusCode::ACCEPTED,
    )
    .await;
    let (in_rev, res_rev) = artifact_digests(&owner, run_revision).await;
    let par_rev_path = format!("{JOBS_PATH}/{}/par-sheet", job_id(run_revision));

    // Clear direct game_id so resolution MUST go through $.revision.gameId
    db.execute(
        "UPDATE generation_jobs SET game_id = NULL WHERE id = ?1",
        [job_id(run_revision)],
    )
    .unwrap();
    let (_, bytes) = read_body(
        call(
            &owner,
            "POST",
            &par_rev_path,
            json!({
                "owner": MEMBER,
                "inputDigest": in_rev,
                "resultDigest": res_rev,
                "format": "json",
                "title": "Should Not Override Revision Game"
            }),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    let sheet: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(sheet["metadata"]["title"], "Authoritative Owner Game");
    assert_eq!(sheet["metadata"]["provenance"]["revisionId"], revision_id);

    // Now simulate ownership transfer of that game to `other` (keeping it private):
    // revision.gameId now points to another account's private game -> MUST NOT leak title!
    let other_account_id: i64 = db
        .query_row(
            "SELECT id FROM accounts WHERE username = 'other'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    db.execute(
        "UPDATE workspace_games SET owner_id = ?1, visibility = 'private' WHERE id = ?2",
        (other_account_id, &owner_game),
    )
    .unwrap();
    let (_, bytes) = read_body(
        call(
            &owner,
            "POST",
            &par_rev_path,
            json!({
                "owner": MEMBER,
                "inputDigest": in_rev,
                "resultDigest": res_rev,
                "format": "json",
                "title": "Non-Leaking Fallback"
            }),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    let sheet: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(sheet["metadata"]["title"], "Non-Leaking Fallback");
    assert!(!String::from_utf8_lossy(&bytes).contains("Authoritative Owner Game"));

    // 4. Verified v8 Composable Free Spins + Hold & Spin retained run across all 4 formats
    let v8 = v8_composable_draft();
    let v8_snapshot = resolve_lines(&v8.to_string()).unwrap();
    let v8_cap = Amount(50_000_000);
    // Find a small budget with at least two 0-payout and two positive-payout seeds
    let mut zero_count = 0usize;
    let mut win_payouts: std::collections::BTreeMap<Amount, usize> = Default::default();
    let mut v8_budget = 0u32;
    for ordinal in 0_u64..1024 {
        let mut seed = [0u8; 32];
        seed[24..].copy_from_slice(&ordinal.to_be_bytes());
        let round = play_resolved_round(
            &v8_snapshot,
            seed,
            Rules {
                cap: Some(v8_cap),
                ..Rules::default()
            },
        )
        .unwrap();
        let total = Amount(round.total().0.min(u128::from(v8_cap.0)) as u64);
        if total.0 == 0 {
            zero_count += 1;
        } else {
            *win_payouts.entry(total).or_default() += 1;
        }
        if zero_count >= 2 && win_payouts.values().any(|&count| count >= 2) {
            v8_budget = (ordinal + 1) as u32;
            break;
        }
    }
    assert!(v8_budget > 0, "should find v8 seeds quickly");
    let (&win_payout, _) = win_payouts.iter().find(|&(_, &count)| count >= 2).unwrap();
    let v8_run_id = 103u32;
    let v8_submission = json!({
        "version": 1,
        "owner": MEMBER,
        "id": job_id(v8_run_id),
        "driver": "lines-generation-v1",
        "draft": v8,
        "plan": {
            "cap": v8_cap,
            "rtp": Share::new(win_payout.0, 2_000_000),
            "hitRate": Share::new(1, 2),
            "exacts": [
                { "payout": "0", "probability": Share::new(1, 2) },
                { "payout": win_payout, "probability": Share::new(1, 2) }
            ],
            "ranges": []
        },
        "settings": {
            "seedPrefix": vec![0; 24],
            "seedBudget": v8_budget,
            "evidenceSeeds": 0,
            "enumerationLimit": 100,
            "maxRetained": v8_budget
        }
    });
    read_body(
        call(&owner, "POST", JOBS_PATH, v8_submission).await,
        StatusCode::ACCEPTED,
    )
    .await;
    let (in_v8, res_v8) = artifact_digests(&owner, v8_run_id).await;
    let par_v8_path = format!("{JOBS_PATH}/{}/par-sheet", job_id(v8_run_id));

    for (format, ext, default_disp, alt_disp) in [
        ("json", "json", "inline", "attachment"),
        ("markdown", "md", "attachment", "inline"),
        ("csv", "csv", "attachment", "inline"),
        ("html", "html", "attachment", "inline"),
    ] {
        let req = json!({
            "owner": MEMBER,
            "inputDigest": in_v8,
            "resultDigest": res_v8,
            "format": format,
            "title": "V8 Dual Feature Run",
            "includeReelStrips": false,
            "includePayoutLedger": true
        });
        let (headers_a, bytes_a) = read_body(
            call(&owner, "POST", &par_v8_path, req.clone()).await,
            StatusCode::OK,
        )
        .await;
        let (headers_b, bytes_b) = read_body(
            call(&owner, "POST", &par_v8_path, req).await,
            StatusCode::OK,
        )
        .await;
        assert_eq!(bytes_a, bytes_b, "run {format} must be deterministic");
        assert_eq!(headers_a[ETAG], headers_b[ETAG]);
        assert_par_sheet_headers(&headers_a, &bytes_a, format, default_disp, ext);

        if format == "json" {
            let parsed: Value = serde_json::from_slice(&bytes_a).unwrap();
            assert_eq!(parsed["schemaVersion"], 1);
            assert_eq!(parsed["scope"], "verified-run");
            assert_eq!(parsed["metadata"]["evaluatorVersion"], 8);
            assert_eq!(parsed["metadata"]["title"], "V8 Dual Feature Run");
            assert_eq!(parsed["metadata"]["provenance"]["runId"], job_id(v8_run_id));
            assert_eq!(parsed["metadata"]["provenance"]["inputDigest"], in_v8);
            assert_eq!(parsed["metadata"]["provenance"]["resultDigest"], res_v8);
            assert_eq!(parsed["options"]["includeReelStrips"], false);
            assert_eq!(parsed["options"]["includePayoutLedger"], true);
            assert_eq!(parsed["modes"].as_array().unwrap().len(), 3);
            assert_eq!(parsed["features"].as_array().unwrap().len(), 2);
            assert!(!parsed["planned"].is_null());
            assert!(!parsed["finalPool"].is_null());
            assert!(!parsed["breakdown"].is_null());
            assert_eq!(parsed["verification"]["eligibility"], "verified");
        } else {
            let text = std::str::from_utf8(&bytes_a).unwrap();
            assert!(text.contains("V8 Dual Feature Run"));
            assert!(text.contains("free-spins"));
            assert!(text.contains("hold-spin"));
        }

        let (alt_headers, alt_bytes) = read_body(
            call(
                &owner,
                "POST",
                &par_v8_path,
                json!({
                    "owner": MEMBER,
                    "inputDigest": in_v8,
                    "resultDigest": res_v8,
                    "format": format,
                    "title": "V8 Dual Feature Run",
                    "includeReelStrips": false,
                    "includePayoutLedger": true,
                    "disposition": alt_disp
                }),
            )
            .await,
            StatusCode::OK,
        )
        .await;
        assert_eq!(alt_bytes, bytes_a);
        assert_par_sheet_headers(&alt_headers, &alt_bytes, format, alt_disp, ext);
    }

    // 5. Development run (seed shortfall) yields scope = "development-run"
    let dev_run_id = 104u32;
    read_body(
        call(
            &owner,
            "POST",
            JOBS_PATH,
            v1_run_submission(
                dev_run_id,
                1,
                DiversityMinima {
                    distinct_seeds: 5,
                    ..DiversityMinima::default()
                },
                None,
            ),
        )
        .await,
        StatusCode::ACCEPTED,
    )
    .await;
    let (in_dev, res_dev) = artifact_digests(&owner, dev_run_id).await;
    let (_, bytes) = read_body(
        call(
            &owner,
            "POST",
            &format!("{JOBS_PATH}/{}/par-sheet", job_id(dev_run_id)),
            json!({
                "owner": MEMBER,
                "inputDigest": in_dev,
                "resultDigest": res_dev,
                "format": "json"
            }),
        )
        .await,
        StatusCode::OK,
    )
    .await;
    let dev_sheet: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(dev_sheet["scope"], "development-run");
    assert_eq!(dev_sheet["verification"]["eligibility"], "development");

    // 6. Tampered stored result artifact (even with matching digest) is rejected by deterministic replay check
    let tampered_bytes = b"{\"tampered\":true}".to_vec();
    let tampered_digest = sha256_hex(&tampered_bytes);
    db.execute(
        "UPDATE generation_artifacts SET bytes = ?1, digest = ?2 WHERE job_id = ?3 AND kind = 'result'",
        (&tampered_bytes, &tampered_digest, job_id(dev_run_id)),
    )
    .unwrap();
    let (_, bytes) = read_body(
        call(
            &owner,
            "POST",
            &format!("{JOBS_PATH}/{}/par-sheet", job_id(dev_run_id)),
            json!({
                "owner": MEMBER,
                "inputDigest": in_dev,
                "resultDigest": tampered_digest,
                "format": "json"
            }),
        )
        .await,
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    let err: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(err["error"]["code"], "package_verification_failed");

    stop.send(()).unwrap();
    assert!(server.await.unwrap().unwrap());
}
