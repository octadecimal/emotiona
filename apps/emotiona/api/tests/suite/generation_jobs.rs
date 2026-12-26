use crate::common;

use axum::{
    body::Body,
    http::header::{CACHE_CONTROL, ETAG},
};
use common::{PASSWORD, same_origin, sign_in, signed_in, site};
use serde_json::{Value, json};
use tower::ServiceExt as _;

const PATH: &str = "/api/generation/jobs";
const ID: &str = "00000000000000000000000000000001";

fn submission() -> Value {
    json!({
        "version": 1,
        "owner": common::MEMBER,
        "id": ID,
        "draft": {
            "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
            "id": "demo", "modeId": "base",
            "modes": [{
                "id": "base", "symbols": ["A"], "strips": [["A"], ["A"], ["A"], ["A"], ["A"]],
                "lines": [{"id": "middle", "rows": [1,1,1,1,1]}],
                "awards": [{"symbolId": "A", "count": 5, "amount": ["2"], "quantize": "exact"}]
            }]
        },
        "settings": {"firstSeed": 8, "seedCount": 130, "retainModulo": 4}
    })
}

async fn call(router: axum::Router, method: &str, path: &str, body: Value) -> (u16, Value) {
    let response = router
        .oneshot(
            same_origin(method, path)
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status().as_u16();
    if matches!(status, 200 | 202) {
        let artifact = ["/input", "/result", "/progress"]
            .iter()
            .any(|suffix| path.ends_with(suffix));
        assert_eq!(
            response.headers()[CACHE_CONTROL],
            if artifact {
                "private, no-store, no-transform"
            } else {
                "private, no-store"
            }
        );
        if artifact {
            assert!(!response.headers()[ETAG].to_str().unwrap().starts_with("W/"));
        }
    }
    let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn submission_survives_two_clients_leaving_and_is_private_after_reopen() {
    let site = site();
    site.auth.create_member("other", PASSWORD).unwrap();
    let mut config = site.config();
    config.generation_stub = true;
    let router = emotiona_api::app(config);
    let first = signed_in(router.clone(), &site.sign_in().await);
    let second = signed_in(router, &site.sign_in().await);
    let (status, submitted) = call(first, "POST", PATH, submission()).await;
    assert_eq!(status, 202, "{submitted}");
    assert_eq!(submitted["state"], "queued");
    let mut same_math = submission();
    same_math["draft"]["id"] = json!("renamed");
    let (status, replay) = call(second, "POST", PATH, same_math).await;
    assert_eq!(status, 202);
    assert_eq!(replay["inputDigest"], submitted["inputDigest"]);

    let reopened = emotiona_api::Auth::open(&site.data_dir()).unwrap();
    let mut config = emotiona_api::Config::new(reopened);
    config.generation_stub = true;
    let router = emotiona_api::app(config);
    let path = format!("{PATH}/{ID}");
    let other = sign_in(router.clone(), "other", PASSWORD).await;
    let other = signed_in(router.clone(), &other);
    assert_eq!(call(other.clone(), "GET", &path, Value::Null).await.0, 404);
    assert_eq!(
        call(
            other.clone(),
            "POST",
            &format!("{path}/cancel"),
            json!({"owner":"other"})
        )
        .await
        .0,
        404
    );
    assert_eq!(
        call(other.clone(), "GET", &format!("{path}/result"), Value::Null)
            .await
            .0,
        404
    );
    assert_eq!(call(other, "POST", PATH, submission()).await.0, 409);
    let owner = sign_in(router.clone(), common::MEMBER, PASSWORD).await;
    let owner = signed_in(router, &owner);
    let (status, found) = call(owner.clone(), "GET", &path, Value::Null).await;
    assert_eq!(status, 200);
    assert_eq!(found, submitted);
    let mut changed = submission();
    changed["settings"]["seedCount"] = json!(131);
    assert_eq!(call(owner.clone(), "POST", PATH, changed).await.0, 409);
    assert_eq!(
        call(
            owner,
            "POST",
            &format!("{path}/cancel"),
            json!({"owner":common::MEMBER})
        )
        .await
        .1["state"],
        "cancelled"
    );
}

#[tokio::test]
async fn artifact_responses_preserve_strong_etag_and_disable_transformation() {
    let site = site();
    let mut config = site.config();
    config.generation_stub = true;
    let router = emotiona_api::app(config);
    let client = signed_in(router, &site.sign_in().await);
    let (status, _) = call(client.clone(), "POST", PATH, submission()).await;
    assert_eq!(status, 202);
    let response = client
        .oneshot(
            same_origin("GET", &format!("{PATH}/{ID}/input"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    assert_eq!(
        response.headers()[CACHE_CONTROL],
        "private, no-store, no-transform"
    );
    assert!(!response.headers()[ETAG].to_str().unwrap().starts_with("W/"));
}
#[tokio::test]
async fn matching_retry_at_queue_capacity_uses_input_budget_but_status_does_not() {
    let site = site();
    let mut config = site.config();
    config.generation_stub = true;
    let router = signed_in(emotiona_api::app(config), &site.sign_in().await);
    let mut input = submission();
    let (status, admitted) = call(router.clone(), "POST", PATH, input.clone()).await;
    assert_eq!(status, 202);
    for n in 2..=4 {
        input["id"] = json!(format!("{n:032x}"));
        assert_eq!(
            call(router.clone(), "POST", PATH, input.clone()).await.0,
            202
        );
    }
    input["id"] = json!(format!("{:032x}", 5));
    let (status, error) = call(router.clone(), "POST", PATH, input).await;
    assert_eq!(status, 429);
    assert_eq!(error["error"]["path"], "queue");

    for _ in 5..32 {
        let (status, retry) = call(router.clone(), "POST", PATH, submission()).await;
        assert_eq!(status, 202);
        assert_eq!(retry, admitted);
    }
    let (status, error) = call(router.clone(), "POST", PATH, submission()).await;
    assert_eq!(status, 429);
    assert_eq!(error["error"]["path"], "input_budget");

    let path = format!("{PATH}/{ID}");
    assert_eq!(
        call(router.clone(), "GET", &path, Value::Null).await,
        (200, admitted.clone())
    );
    site.advance(60);
    assert_eq!(
        call(router, "POST", PATH, submission()).await,
        (202, admitted)
    );
}

async fn tcp_request(
    address: std::net::SocketAddr,
    method: &str,
    path: &str,
    cookie: &str,
    body: &str,
) -> String {
    use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};

    let mut client = tokio::net::TcpStream::connect(address).await.unwrap();
    client.write_all(format!(
        "{method} {path} HTTP/1.1\r\nHost: {address}\r\nOrigin: http://{address}\r\nCookie: {cookie}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    ).as_bytes()).await.unwrap();
    let mut response = String::new();
    client.read_to_string(&mut response).await.unwrap();
    response
}

#[tokio::test]
async fn network_worker_finishes_after_both_connections_close() {
    use std::time::Duration;
    use tokio::{net::TcpListener, sync::oneshot};

    let site = site();
    let first = site.sign_in().await;
    let second = site.sign_in().await;
    let mut config = site.config();
    config.generation_stub = true;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (stop, shutdown) = oneshot::channel();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        config,
        async move {
            shutdown.await.unwrap();
        },
        Duration::from_secs(5),
    ));
    for cookie in [&first, &second] {
        let response = tcp_request(address, "POST", PATH, cookie, &submission().to_string()).await;
        assert!(response.starts_with("HTTP/1.1 202 "), "{response}");
    }
    let path = format!("{PATH}/{ID}/result");
    let evidence = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let response = tcp_request(address, "GET", &path, &first, "").await;
            if response.starts_with("HTTP/1.1 200 ") {
                let (_, body) = response.split_once("\r\n\r\n").unwrap();
                break serde_json::from_str::<Value>(body).unwrap();
            }
            assert!(response.starts_with("HTTP/1.1 404 "), "{response}");
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(evidence["cursor"], 130);
    assert_eq!(evidence["retainedIds"].as_array().unwrap().len(), 33);
    stop.send(()).unwrap();
    assert!(server.await.unwrap().unwrap());
}

#[tokio::test]
async fn production_admits_optimizer_and_rejects_an_unsupported_source() {
    let site = site();
    let router = signed_in(emotiona_api::app(site.config()), &site.sign_in().await);
    let mut input = submission();
    input["driver"] = json!("lines-optimizer-v1");
    input["draft"]["modes"][0]["symbols"] = json!(["A", "B"]);
    input["draft"]["modes"][0]["strips"][0] = json!(["A", "B"]);
    input["settings"] = json!({
        "iterations": 16, "samples": 32, "sampleSeed": vec![0; 32], "cap": "5000000",
        "targetRtp": "1500000",
        "awards": [{"symbolId":"A", "count":5, "min":"1000000", "max":"4000000", "increment":"1000000"}]
    });
    let mut unsupported = input.clone();
    let weighted: Value = serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/independent-lines.json"
    ))
    .unwrap();
    unsupported["draft"] = weighted["authoring"].clone();
    assert_eq!(call(router.clone(), "POST", PATH, unsupported).await.0, 400);
    let (status, body) = call(router, "POST", PATH, input).await;
    assert_eq!(status, 202, "{body}");
    assert_eq!(body["state"], "queued");
}

fn real_submission() -> Value {
    let mut input = submission();
    input["driver"] = json!("lines-generation-v1");
    input["plan"] = json!({
        "cap": "5000000",
        "exacts": [{
            "payout":"2000000", "probability": {"numerator":"1","denominator":"1"},
            "minima":{"distinctSeeds":2}
        }],
        "ranges": []
    });
    input["settings"] = json!({
        "seedPrefix":vec![0;24], "seedBudget":1, "evidenceSeeds":0,
        "enumerationLimit":1, "maxRetained":1
    });
    input
}

#[tokio::test]
async fn real_generation_admits_without_the_test_driver() {
    let site = site();
    let router = signed_in(emotiona_api::app(site.config()), &site.sign_in().await);
    let (status, job) = call(router, "POST", PATH, real_submission()).await;
    assert_eq!(status, 202, "{job}");
    assert_eq!(job["state"], "queued");
    assert_eq!(job["seedCount"], 1);
}

#[tokio::test]
async fn an_unfinished_search_cannot_create_a_refinement() {
    let site = site();
    let router = signed_in(emotiona_api::app(site.config()), &site.sign_in().await);
    assert_eq!(
        call(router.clone(), "POST", PATH, real_submission())
            .await
            .0,
        202
    );
    let requested = "00000000000000000000000000000002";
    let refinement = json!({
        "owner": common::MEMBER, "id": requested, "payout": "2000000",
        "inputDigest": "a".repeat(64), "resultDigest": "b".repeat(64),
        "pins": {("a".repeat(64)): 10000}
    });
    assert_eq!(
        call(
            router.clone(),
            "POST",
            &format!("{PATH}/{ID}/refine-weights"),
            refinement
        )
        .await
        .0,
        404
    );
    assert_eq!(
        call(router, "GET", &format!("{PATH}/{requested}"), Value::Null)
            .await
            .0,
        404
    );
}

fn free_spins_submission() -> Value {
    let mut input = real_submission();
    input["draft"] = serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/free-spins-v5.json"
    ))
    .unwrap();
    input["plan"]["cap"] = json!("10000000000");
    input["plan"]["exacts"][0]["minima"] = json!({});
    input
}

#[tokio::test]
async fn v5_generation_counts_interrupted_ordinals_without_settling_them() {
    use emotiona_contract::{
        Amount,
        resolution::resolve_lines,
        round::{RoundError, Rules, play_resolved_round},
    };
    use std::time::Duration;
    use tokio::{net::TcpListener, sync::oneshot};

    let site = site();
    let cookie = site.sign_in().await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (stop, shutdown) = oneshot::channel();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        site.config(),
        async move { shutdown.await.unwrap() },
        Duration::from_secs(5),
    ));

    for (id, always_interrupted) in [(ID, true), ("00000000000000000000000000000002", false)] {
        let mut input = free_spins_submission();
        input["id"] = json!(id);
        input["draft"]["freeSpins"]["retriggerThreshold"] = json!(1);
        input["draft"]["freeSpins"]["retriggerSpins"] = json!(4);
        input["draft"]["freeSpins"]["multiplierIncrement"] = json!(0);
        input["draft"]["modes"][1]["strips"][0] = if always_interrupted {
            json!(["star"])
        } else {
            json!(["star", "a", "a", "a", "a", "a", "a", "a", "a", "a"])
        };
        let budget: u32 = if always_interrupted { 4 } else { 192 };
        input["settings"] = json!({
            "seedPrefix":vec![0;24], "seedBudget":budget, "evidenceSeeds":budget.min(64),
            "enumerationLimit":1, "maxRetained":budget
        });
        input["plan"]["exacts"][0]["payout"] = json!("4000000");
        let snapshot = resolve_lines(&input["draft"].to_string()).unwrap();
        let rules = Rules {
            cap: Some(Amount(10_000_000_000)),
            ..Rules::default()
        };
        let mut interrupted = Vec::new();
        let mut retained = Vec::new();
        for ordinal in 0..budget {
            let mut seed = [0; 32];
            seed[28..].copy_from_slice(&ordinal.to_be_bytes());
            match play_resolved_round(&snapshot, seed, rules) {
                Err(RoundError::StepLimit) => interrupted.push(ordinal),
                Ok(round) if round.total() == Amount(4_000_000).into() => retained.push(ordinal),
                result => assert!(result.is_ok(), "unexpected replay failure: {result:?}"),
            }
        }
        assert!(!interrupted.is_empty());
        assert!(interrupted[0] < budget.min(64));
        if always_interrupted {
            assert_eq!(interrupted.len(), budget as usize);
        } else {
            assert!(retained.iter().any(|ordinal| *ordinal > interrupted[0]));
        }

        let mut seed = [0; 32];
        seed[28..].copy_from_slice(&interrupted[0].to_be_bytes());
        let (status, replay) = network(
            address,
            "POST",
            "/api/studio/seeded-round",
            &cookie,
            json!({"draft": input["draft"], "seed": seed, "rules": rules}),
        )
        .await;
        assert_eq!(status, 422, "{replay}");
        assert_eq!(replay["error"]["code"], "round_step_limit");
        assert!(replay.get("events").is_none());

        let (status, admitted) = network(address, "POST", PATH, &cookie, input).await;
        assert_eq!(status, 202, "{admitted}");
        let path = format!("{PATH}/{id}");
        let result = wait_result(address, &path, &cookie).await;
        let (_, job) = network(address, "GET", &path, &cookie, Value::Null).await;
        assert_eq!(job["cursor"], budget);
        let pool = &result["pool"];
        assert_eq!(pool["searched"], budget);
        assert_eq!(pool["unclassifiedAttempts"], interrupted.len());
        let bucket = &pool["buckets"][0];
        let ordinals: Vec<_> = bucket["outcomes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|outcome| outcome["ordinal"].as_u64().unwrap() as u32)
            .collect();
        assert_eq!(ordinals, retained);
        if always_interrupted {
            assert_eq!(job["state"], "failed");
            assert_eq!(job["failure"], "seed_budget");
            assert_eq!(bucket["missingStatus"], "exhausted");
            assert_eq!(bucket["conditionalShare"], Value::Null);
        } else {
            assert_eq!(job["state"], "succeeded");
        }
        let reopened = signed_in(emotiona_api::app(site.config()), &cookie);
        assert_eq!(
            call(reopened, "GET", &format!("{path}/progress"), Value::Null).await,
            (200, result.clone())
        );
        assert_eq!(
            network(
                address,
                "GET",
                &format!("{path}/progress"),
                &cookie,
                Value::Null
            )
            .await,
            (200, result)
        );
        assert_eq!(
            network(
                address,
                "GET",
                &format!("{path}/trace/{}", interrupted[0]),
                &cookie,
                Value::Null
            )
            .await
            .0,
            404
        );
    }
    stop.send(()).unwrap();
    assert!(server.await.unwrap().unwrap());
}

#[tokio::test]
async fn oversized_v5_ledgers_get_bounded_errors_in_preview_and_job_trace() {
    use std::time::Duration;
    use tokio::{net::TcpListener, sync::oneshot};

    let mut input = free_spins_submission();
    let draft = &mut input["draft"];
    draft["modes"][1]["strips"][0] = json!(["a"]);
    draft["freeSpins"]["initialSpins"] = json!(140);
    draft["freeSpins"]["multiplierIncrement"] = json!(0);
    draft["winRules"]["between"] = json!("highest");
    draft["winRules"]["multipliers"] = json!([{"symbolId":"a","factor":2,"scope":"grid"}]);
    let mut feature_rule = draft["winRules"]["rules"][1].clone();
    feature_rule["minimum"] = json!(1);
    feature_rule["awards"] = json!(
        (1..=15)
            .map(|count| json!({"count":count,"amount":"1"}))
            .collect::<Vec<_>>()
    );
    let mut rules = vec![draft["winRules"]["rules"][0].clone()];
    for n in 0..7 {
        feature_rule["id"] = json!(format!("feature-award-{n}"));
        rules.push(feature_rule.clone());
    }
    draft["winRules"]["rules"] = json!(rules);
    input["plan"]["exacts"][0]["payout"] = json!("2000280");

    let site = site();
    let cookie = site.sign_in().await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (stop, shutdown) = oneshot::channel();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        site.config(),
        async move { shutdown.await.unwrap() },
        Duration::from_secs(5),
    ));
    let (status, preview) = network(
        address,
        "POST",
        "/api/studio/seeded-round",
        &cookie,
        json!({
            "draft": input["draft"], "seed": vec![0;32],
            "rules": {"cap": input["plan"]["cap"], "stepLimit":4096}
        }),
    )
    .await;
    assert_eq!(
        status,
        500,
        "unexpected preview response, {} bytes",
        preview.to_string().len()
    );
    assert_eq!(preview["error"]["code"], "response_too_large");

    assert_eq!(network(address, "POST", PATH, &cookie, input).await.0, 202);
    let path = format!("{PATH}/{ID}");
    let result = wait_result(address, &path, &cookie).await;
    assert_eq!(result["pool"]["buckets"][0]["outcomes"][0]["ordinal"], 0);
    let (status, trace) = network(
        address,
        "GET",
        &format!("{path}/trace/0"),
        &cookie,
        Value::Null,
    )
    .await;
    assert_eq!(status, 500);
    assert_eq!(trace["error"]["code"], "response_too_large");
    stop.send(()).unwrap();
    assert!(server.await.unwrap().unwrap());
}

#[tokio::test]
async fn production_hides_existing_stub_jobs_and_refuses_both_submission_spellings() {
    let site = site();
    let session = site.sign_in().await;
    let mut config = site.config();
    config.generation_stub = true;
    let test_router = signed_in(emotiona_api::app(config), &session);
    assert_eq!(call(test_router, "POST", PATH, submission()).await.0, 202);
    let router = signed_in(emotiona_api::app(site.config()), &session);
    let stub = format!("{PATH}/{ID}");
    assert_eq!(call(router.clone(), "GET", &stub, Value::Null).await.0, 404);
    assert_eq!(
        call(router.clone(), "GET", &format!("{stub}/input"), Value::Null)
            .await
            .0,
        404
    );
    assert_eq!(
        call(
            router.clone(),
            "POST",
            &format!("{stub}/cancel"),
            json!({"owner":common::MEMBER})
        )
        .await
        .0,
        404
    );
    let mut new_stub = submission();
    new_stub["id"] = json!("00000000000000000000000000000002");
    assert_eq!(
        call(router.clone(), "POST", PATH, new_stub.clone()).await.0,
        404
    );
    new_stub["driver"] = json!("seed-stub-v1");
    assert_eq!(call(router, "POST", PATH, new_stub).await.0, 404);
}

#[tokio::test]
async fn only_the_owner_can_submit_an_immutable_named_revision() {
    let site = site();
    site.auth.create_member("other", PASSWORD).unwrap();
    let router = emotiona_api::app(site.config());
    let owner = signed_in(router.clone(), &site.sign_in().await);
    let other = signed_in(router.clone(), &sign_in(router, "other", PASSWORD).await);
    let (_, context) = call(owner.clone(), "GET", "/api/games", Value::Null).await;
    let operation =
        |operation| json!({"version":1,"context":context["context"],"operation":operation});
    let (status, game) = call(owner.clone(), "POST", "/api/games", operation(json!({
        "type":"create","operationId":"new-game","title":"Generation revision","visibility":"public"
    }))).await;
    assert_eq!(status, 200, "{game}");
    let mut input = real_submission();
    let draft = input.as_object_mut().unwrap().remove("draft").unwrap();
    let (status, saved) = call(
        owner.clone(),
        "POST",
        "/api/games",
        operation(json!({
            "type":"saveVersionedDraft","operationId":"save-definition","gameId":game["gameId"],
            "expectedDraftVersion":0,"definition":draft.to_string()
        })),
    )
    .await;
    assert_eq!(status, 200, "{saved}");
    let (status, revision) = call(
        owner.clone(),
        "POST",
        "/api/games",
        operation(json!({
            "type":"nameRevision","operationId":"name-revision","gameId":game["gameId"],
            "expectedDraftVersion":1,"name":"Pinned"
        })),
    )
    .await;
    assert_eq!(status, 200, "{revision}");
    let (status, shared) = call(owner.clone(), "POST", "/api/games", operation(json!({
        "type":"setRevisionSharing","operationId":"share-revision","gameId":game["gameId"],
        "revisionId":revision["revisionId"],"expectedVisibilityRevision":1,"expectedShareVersion":0,
        "shared":true
    }))).await;
    assert_eq!(status, 200, "{shared}");
    input["revision"] = json!({"gameId":game["gameId"],"revisionId":revision["revisionId"],
        "mathHash":saved["dependencies"]["mathHash"]});
    let mut unauthorized = input.clone();
    unauthorized["owner"] = json!("other");
    assert_eq!(call(other, "POST", PATH, unauthorized).await.0, 404);
    let mut stale = input.clone();
    stale["revision"]["mathHash"] = json!("0".repeat(64));
    assert_eq!(call(owner.clone(), "POST", PATH, stale).await.0, 409);
    let (status, job) = call(owner.clone(), "POST", PATH, input).await;
    assert_eq!(status, 202, "{job}");
    assert_eq!(job["snapshotHash"], saved["dependencies"]["mathHash"]);
    let (status, frozen) = call(owner, "GET", &format!("{PATH}/{ID}/input"), Value::Null).await;
    assert_eq!(status, 200, "{frozen}");
    assert_eq!(frozen["revision"]["revisionId"], revision["revisionId"]);
    assert_eq!(frozen["snapshotHash"], job["snapshotHash"]);
}

#[tokio::test]
async fn exhausted_run_extends_once_and_reclassifies_with_private_replay() {
    use std::time::Duration;
    use tokio::{net::TcpListener, sync::oneshot};

    let site = site();
    site.auth.create_member("other", PASSWORD).unwrap();
    let router = emotiona_api::app(site.config());
    let other = sign_in(router.clone(), "other", PASSWORD).await;
    let other = signed_in(router, &other);
    let first = site.sign_in().await;
    let second = site.sign_in().await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (stop, shutdown) = oneshot::channel();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        site.config(),
        async move { shutdown.await.unwrap() },
        Duration::from_secs(5),
    ));
    let short = real_submission();
    let source = format!("{PATH}/{ID}");
    assert_eq!(
        network(address, "POST", PATH, &first, short.clone())
            .await
            .0,
        202
    );
    let partial = wait_result(address, &source, &second).await;
    let (_, failed) = network(address, "GET", &source, &second, Value::Null).await;
    assert_eq!(failed["state"], "failed");
    assert_eq!(failed["failure"], "seed_budget");
    assert_eq!(
        partial["pool"]["shortfalls"][0]["actual"]["distinctSeeds"],
        1
    );
    assert_eq!(partial["pool"]["buckets"][0]["outcomes"][0]["ordinal"], 0);

    let extension_id = "00000000000000000000000000000002";
    let extension = format!("{PATH}/{extension_id}");
    let extend = format!("{source}/extend");
    let action = json!({"owner":common::MEMBER,"id":extension_id,"seedBudget":2,"maxRetained":2});
    let (left, right) = tokio::join!(
        network(address, "POST", &extend, &second, action.clone()),
        network(address, "POST", &extend, &first, action)
    );
    assert_eq!(left.0, 202, "{left:?}");
    assert_eq!(right.0, 202, "{right:?}");
    assert_eq!(left.1["inputDigest"], right.1["inputDigest"]);
    let extended = wait_result(address, &extension, &second).await;
    assert_eq!(extended["pool"]["shortfalls"], json!([]));
    assert_eq!(extended["allocation"], partial["allocation"]);
    assert_eq!(extended["pool"]["planHash"], partial["pool"]["planHash"]);
    assert_ne!(extended["pool"]["runHash"], partial["pool"]["runHash"]);
    let outcomes = extended["pool"]["buckets"][0]["outcomes"]
        .as_array()
        .unwrap();
    assert_eq!(outcomes.len(), 2);
    assert_eq!(outcomes[0], partial["pool"]["buckets"][0]["outcomes"][0]);
    assert_eq!(outcomes[1]["ordinal"], 1);
    assert_eq!(
        network(
            address,
            "GET",
            &format!("{source}/result"),
            &second,
            Value::Null
        )
        .await,
        (200, partial)
    );
    let (status, trace) = network(
        address,
        "GET",
        &format!("{extension}/trace/0"),
        &second,
        Value::Null,
    )
    .await;
    assert_eq!(status, 200, "{trace}");

    for (resource, expected) in [("progress", extended), ("trace/0", trace)] {
        for _ in 0..2 {
            assert_eq!(
                network(
                    address,
                    "GET",
                    &format!("{extension}/{resource}"),
                    &second,
                    Value::Null
                )
                .await,
                (200, expected.clone())
            );
        }
    }

    for resource in [
        "",
        "/input",
        "/result",
        "/progress",
        "/trace/0",
        "/kept-seeds",
        "/compatible",
    ] {
        assert_eq!(
            call(
                other.clone(),
                "GET",
                &format!("{source}{resource}"),
                Value::Null
            )
            .await
            .0,
            404
        );
    }
    for action in ["pause", "resume", "cancel", "retry", "extend", "reclassify"] {
        let mut body = json!({"owner":"other"});
        match action {
            "retry" => body["id"] = json!(extension_id),
            "extend" => body = json!({"owner":"other","id":extension_id,"seedBudget":2}),
            "reclassify" => {
                body = json!({"owner":"other","id":extension_id,
                "mathHash":failed["snapshotHash"],"plan":short["plan"]})
            }
            _ => {}
        }
        assert_eq!(
            call(other.clone(), "POST", &format!("{source}/{action}"), body)
                .await
                .0,
            404
        );
    }
    let (status, compatible) = network(
        address,
        "GET",
        &format!("{source}/compatible"),
        &second,
        Value::Null,
    )
    .await;
    assert_eq!(status, 200);
    assert_eq!(compatible[0]["id"], extension_id);

    let changed_id = "00000000000000000000000000000003";
    let changed_path = format!("{PATH}/{changed_id}");
    let mut changed = short.clone();
    changed["id"] = json!(changed_id);
    changed["draft"]["modes"][0]["awards"][0]["amount"] = json!(["3"]);
    changed["plan"]["exacts"][0]["payout"] = json!("3000000");
    let (status, changed_job) = network(address, "POST", PATH, &first, changed).await;
    assert_eq!(status, 202);
    wait_result(address, &changed_path, &first).await;
    let reclassify = format!("{source}/reclassify");
    let mut request = json!({"owner":common::MEMBER,"id":"00000000000000000000000000000004",
        "mathHash":changed_job["snapshotHash"],"plan":short["plan"]});
    request["plan"]["exacts"][0]["minima"]["distinctSeeds"] = json!(1);
    assert_eq!(
        network(address, "POST", &reclassify, &second, request.clone())
            .await
            .0,
        409
    );
    request["mathHash"] = failed["snapshotHash"].clone();
    let (status, reclassified) = network(address, "POST", &reclassify, &second, request).await;
    assert_eq!(status, 202, "{reclassified}");
    assert_eq!(reclassified["state"], "succeeded");
    assert_eq!(reclassified["cursor"], 1);
    let (_, compatible) = network(
        address,
        "GET",
        &format!("{changed_path}/compatible"),
        &second,
        Value::Null,
    )
    .await;
    assert_eq!(compatible, json!([]));
    stop.send(()).unwrap();
    assert!(server.await.unwrap().unwrap());
}

async fn network(
    address: std::net::SocketAddr,
    method: &str,
    path: &str,
    cookie: &str,
    value: Value,
) -> (u16, Value) {
    let body = if value.is_null() {
        String::new()
    } else {
        value.to_string()
    };
    let response = tcp_request(address, method, path, cookie, &body).await;
    let (headers, body) = response.split_once("\r\n\r\n").unwrap();
    let status = headers
        .split_ascii_whitespace()
        .nth(1)
        .unwrap()
        .parse()
        .unwrap();
    (status, serde_json::from_str(body).unwrap())
}

async fn wait_result(address: std::net::SocketAddr, path: &str, cookie: &str) -> Value {
    use std::time::Duration;
    tokio::time::timeout(Duration::from_secs(8), async {
        loop {
            let (status, result) = network(
                address,
                "GET",
                &format!("{path}/result"),
                cookie,
                Value::Null,
            )
            .await;
            if status == 200 {
                return result;
            }
            assert_eq!(status, 404, "{result}");
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn analysis_uses_frozen_natural_odds_despite_targeted_retention() {
    use std::time::Duration;
    use tokio::{net::TcpListener, sync::oneshot};

    let site = site();
    site.auth.create_member("other", PASSWORD).unwrap();
    let owner = site.sign_in().await;
    let other = sign_in(emotiona_api::app(site.config()), "other", PASSWORD).await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (stop, shutdown) = oneshot::channel();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        site.config(),
        async move { shutdown.await.unwrap() },
        Duration::from_secs(5),
    ));
    let mut input = real_submission();
    let mode = &mut input["draft"]["modes"][0];
    mode["symbols"] = json!(["A", "B"]);
    mode["strips"][0] = json!(["A", "B", "B", "B"]);
    mode["awards"][0]["amount"] = json!(["6"]);
    input["plan"]["cap"] = json!("4000000");
    input["plan"]["exacts"][0]["payout"] = json!("4000000");
    input["plan"]["exacts"][0]["minima"] = json!({});
    input["settings"] = json!({
        "seedPrefix": vec![0;24], "seedBudget":64, "evidenceSeeds":0,
        "enumerationLimit":4, "maxRetained":64
    });
    let (status, job) = network(address, "POST", PATH, &owner, input).await;
    assert_eq!(status, 202, "{job}");
    let path = format!("{PATH}/{ID}");
    let result = wait_result(address, &path, &owner).await;
    let buckets = result["pool"]["buckets"].as_array().unwrap();
    assert_eq!(buckets.len(), 1);
    assert_eq!(buckets[0]["payout"], "4000000");
    assert!(!buckets[0]["outcomes"].as_array().unwrap().is_empty());
    assert_eq!(
        buckets[0]["probability"],
        json!({"numerator":"1","denominator":"1"})
    );

    let analysis_path = format!("{path}/analysis");
    assert_eq!(
        network(address, "GET", &analysis_path, &other, Value::Null)
            .await
            .0,
        404
    );
    let (status, report) = network(address, "GET", &analysis_path, &owner, Value::Null).await;
    assert_eq!(status, 200, "{report}");
    assert_eq!(report["snapshotHash"], result["snapshotHash"]);
    assert_eq!(report["cap"], "4000000");
    assert_eq!(
        report["distribution"],
        json!({
            "method":"enumerated","combinations":"4",
            "counts":{"0":3,"4000000":1},"uncappedMaximum":"6000000"
        })
    );
    for kind in ["input", "result"] {
        let response = tcp_request(address, "GET", &format!("{path}/{kind}"), &owner, "").await;
        let etag = response
            .lines()
            .find_map(|line| line.strip_prefix("etag: "))
            .unwrap();
        assert_eq!(report[format!("{kind}Digest")], etag.trim_matches('"'));
    }
    stop.send(()).unwrap();
    assert!(server.await.unwrap().unwrap());
}

fn assert_no_forbidden_keys(value: &Value, forbidden: &[&str]) {
    match value {
        Value::Object(map) => {
            for (key, child) in map {
                assert!(
                    !forbidden.contains(&key.as_str()),
                    "unexpected slim-progress key {key:?}"
                );
                assert_no_forbidden_keys(child, forbidden);
            }
        }
        Value::Array(items) => {
            for item in items {
                assert_no_forbidden_keys(item, forbidden);
            }
        }
        _ => {}
    }
}

#[tokio::test]
async fn per_bucket_lifecycle_pause_resume_extend_reclassify_and_slim_progress() {
    use std::time::Duration;
    use tokio::{net::TcpListener, sync::oneshot};

    const FORBIDDEN_PROGRESS_KEYS: &[&str] = &[
        "diversityFits",
        "weightPins",
        "outcomes",
        "patternSharePerSeed",
        "seedShares",
    ];

    let site = site();
    let owner = site.sign_in().await;
    let db = rusqlite::Connection::open(site.data_dir().join("accounts.sqlite3")).unwrap();
    db.busy_timeout(Duration::from_secs(5)).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (stop, shutdown) = oneshot::channel();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        site.config(),
        async move { shutdown.await.unwrap() },
        Duration::from_secs(5),
    ));

    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/independent-lines.json"
    ))
    .unwrap();
    let plan = json!({
        "cap": "2000000",
        "ranges": [],
        "exacts": [
            {"payout": "0", "probability": {"numerator": "1", "denominator": "9"}},
            {"payout": "1000000", "probability": {"numerator": "4", "denominator": "9"}},
            {"payout": "2000000", "probability": {"numerator": "4", "denominator": "9"}}
        ]
    });
    // Probabilities 1/9, 4/9, 4/9 with maxRetained = 2,500 give sqrt-weighted caps ~500, 1000, 1000.
    // The 1/9 bucket needs ~4,500 seeds to saturate, so batch 1 commits at cursor = 4,096 unsaturated
    // and batch 2 saturates early beyond 4,096.
    let job_id = "000000000000000000000000000000a1";
    db.execute_batch(&format!(
        "CREATE TRIGGER test_pause_at_batch_1
         AFTER UPDATE OF cursor ON generation_jobs
         WHEN NEW.id = '{job_id}' AND NEW.state = 'running' AND NEW.cursor = 4096
         BEGIN
             UPDATE generation_jobs SET lease_until = unixepoch() + 120 WHERE id = NEW.id;
         END;"
    ))
    .unwrap();

    let submit = json!({
        "version": 1,
        "driver": "lines-generation-v1",
        "owner": common::MEMBER,
        "id": job_id,
        "draft": fixture["authoring"],
        "plan": plan,
        "settings": {
            "seedPrefix": vec![0; 24],
            "seedBudget": 16_000,
            "evidenceSeeds": 16,
            "enumerationLimit": 100,
            "maxRetained": 2_500,
            "retentionPolicy": "per-bucket"
        }
    });
    let (status, admitted) = network(address, "POST", PATH, &owner, submit).await;
    assert_eq!(status, 202, "{admitted}");
    assert_eq!(admitted["seedCount"], 16_000);

    let path = format!("{PATH}/{job_id}");
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let (_, current) = network(address, "GET", &path, &owner, Value::Null).await;
            if current["cursor"] == 4096 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("first 4,096-seed batch must commit before pausing");

    let (pause_status, paused) = network(
        address,
        "POST",
        &format!("{path}/pause"),
        &owner,
        json!({"owner": common::MEMBER}),
    )
    .await;
    assert_eq!(pause_status, 200, "{paused}");
    assert_eq!(paused["state"], "paused");
    assert_eq!(paused["cursor"], 4096);

    let (prog_status, mid) = network(
        address,
        "GET",
        &format!("{path}/progress"),
        &owner,
        Value::Null,
    )
    .await;
    assert_eq!(prog_status, 200);
    assert_eq!(mid["pool"]["searched"], 4096);
    assert!(mid["pool"].get("saturated").is_none());
    assert_no_forbidden_keys(&mid, FORBIDDEN_PROGRESS_KEYS);
    let mid_buckets = mid["pool"]["buckets"].as_array().unwrap();
    assert!(
        mid_buckets
            .iter()
            .any(|b| b.get("saturated") == Some(&json!(true))),
        "common buckets should already be saturated at 4096"
    );
    assert!(
        mid_buckets.iter().any(|b| b.get("saturated").is_none()),
        "rare bucket should still be unsaturated at 4096"
    );

    db.execute_batch("DROP TRIGGER test_pause_at_batch_1;")
        .unwrap();
    let (resume_status, resumed) = network(
        address,
        "POST",
        &format!("{path}/resume"),
        &owner,
        json!({"owner": common::MEMBER}),
    )
    .await;
    assert_eq!(resume_status, 200, "{resumed}");

    let result = wait_result(address, &path, &owner).await;
    let (_, finished) = network(address, "GET", &path, &owner, Value::Null).await;
    assert_eq!(finished["state"], "succeeded");
    let cursor = finished["cursor"].as_u64().unwrap();
    assert!(
        cursor > 4096 && cursor < 16_000,
        "expected early saturation beyond first 4,096-seed batch, got cursor={cursor}"
    );
    assert_eq!(result["pool"]["searched"], cursor);
    assert_eq!(result["pool"]["saturated"], true);
    let result_buckets = result["pool"]["buckets"].as_array().unwrap();
    let total_retained: usize = result_buckets
        .iter()
        .map(|bucket| {
            assert_eq!(bucket["saturated"], true);
            let outcomes = bucket["outcomes"].as_array().unwrap();
            assert_eq!(
                outcomes.len() as u64,
                bucket["diversity"]["distinctSeeds"].as_u64().unwrap()
            );
            assert_eq!(
                outcomes.len() as u64,
                bucket["retentionCap"].as_u64().unwrap()
            );
            outcomes.len()
        })
        .sum();
    assert_eq!(total_retained, 2_500);

    // Compact /progress vs full /result.
    let raw_progress = tcp_request(address, "GET", &format!("{path}/progress"), &owner, "").await;
    assert!(raw_progress.starts_with("HTTP/1.1 200 "), "{raw_progress}");
    let (_, progress_body) = raw_progress.split_once("\r\n\r\n").unwrap();
    let raw_result = tcp_request(address, "GET", &format!("{path}/result"), &owner, "").await;
    let (result_head, result_body) = raw_result.split_once("\r\n\r\n").unwrap();
    assert!(
        progress_body.len() * 10 < result_body.len(),
        "slim progress ({}) should be far smaller than full result ({})",
        progress_body.len(),
        result_body.len()
    );
    let progress: Value = serde_json::from_str(progress_body).unwrap();
    assert_eq!(progress["pool"]["searched"], cursor);
    assert_eq!(progress["pool"]["saturated"], true);
    assert_no_forbidden_keys(&progress, FORBIDDEN_PROGRESS_KEYS);

    // Refine pattern pins and save a diversity fit, then confirm /progress omits
    // diversityFits, weightPins, outcomes, patternSharePerSeed, and seedShares while /result keeps them.
    let raw_input = tcp_request(address, "GET", &format!("{path}/input"), &owner, "").await;
    let input_etag = raw_input
        .lines()
        .find_map(|line| line.strip_prefix("etag: "))
        .unwrap()
        .trim_matches('"')
        .to_owned();
    let result_etag = result_head
        .lines()
        .find_map(|line| line.strip_prefix("etag: "))
        .unwrap()
        .trim_matches('"')
        .to_owned();
    let bucket_1x = result_buckets
        .iter()
        .find(|b| b["payout"] == "1000000")
        .unwrap();
    let first_pattern = bucket_1x["outcomes"][0]["patternHash"]
        .as_str()
        .unwrap()
        .to_owned();
    let pinned_id = "000000000000000000000000000000a4";
    let (pin_status, pin_job) = network(
        address,
        "POST",
        &format!("{path}/refine-weights"),
        &owner,
        json!({
            "owner": common::MEMBER,
            "id": pinned_id,
            "inputDigest": input_etag,
            "resultDigest": result_etag,
            "payout": "1000000",
            "pins": { first_pattern: 5000 }
        }),
    )
    .await;
    assert_eq!(pin_status, 202, "{pin_job}");
    let pinned_path = format!("{PATH}/{pinned_id}");
    let pinned_input_raw =
        tcp_request(address, "GET", &format!("{pinned_path}/input"), &owner, "").await;
    let pinned_input_etag = pinned_input_raw
        .lines()
        .find_map(|line| line.strip_prefix("etag: "))
        .unwrap()
        .trim_matches('"')
        .to_owned();
    let pinned_result_raw =
        tcp_request(address, "GET", &format!("{pinned_path}/result"), &owner, "").await;
    let (pinned_res_head, pinned_res_body) = pinned_result_raw.split_once("\r\n\r\n").unwrap();
    let pinned_res_etag = pinned_res_head
        .lines()
        .find_map(|line| line.strip_prefix("etag: "))
        .unwrap()
        .trim_matches('"')
        .to_owned();
    let pinned_result: Value = serde_json::from_str(pinned_res_body).unwrap();
    assert!(pinned_result.get("weightPins").is_some());
    let (_, pinned_progress) = network(
        address,
        "GET",
        &format!("{pinned_path}/progress"),
        &owner,
        Value::Null,
    )
    .await;
    assert_no_forbidden_keys(&pinned_progress, FORBIDDEN_PROGRESS_KEYS);

    let fitted_id = "000000000000000000000000000000a5";
    let (fit_status, fit_job) = network(
        address,
        "POST",
        &format!("{pinned_path}/diversity"),
        &owner,
        json!({
            "owner": common::MEMBER,
            "id": fitted_id,
            "inputDigest": pinned_input_etag,
            "resultDigest": pinned_res_etag,
            "payout": "1000000",
            "preferences": {
                "priorities": { "patterns": 3 },
                "experienceMinima": {}
            }
        }),
    )
    .await;
    assert_eq!(fit_status, 202, "{fit_job}");
    let fitted_path = format!("{PATH}/{fitted_id}");
    let (_, fitted_result) = network(
        address,
        "GET",
        &format!("{fitted_path}/result"),
        &owner,
        Value::Null,
    )
    .await;
    assert!(fitted_result.get("weightPins").is_some());
    assert!(fitted_result.get("diversityFits").is_some());
    let fitted_1x = fitted_result["pool"]["buckets"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["payout"] == "1000000")
        .unwrap();
    assert!(fitted_1x.get("outcomes").is_some());
    assert!(fitted_1x.get("seedShares").is_some());
    let (fit_prog_status, fitted_progress) = network(
        address,
        "GET",
        &format!("{fitted_path}/progress"),
        &owner,
        Value::Null,
    )
    .await;
    assert_eq!(fit_prog_status, 200);
    assert_no_forbidden_keys(&fitted_progress, FORBIDDEN_PROGRESS_KEYS);

    // Refined weights keep the same evidence, so they list the same seeds.
    let (kept_status, kept) = network(
        address,
        "GET",
        &format!("{path}/kept-seeds"),
        &owner,
        Value::Null,
    )
    .await;
    let (refined_status, refined) = network(
        address,
        "GET",
        &format!("{fitted_path}/kept-seeds"),
        &owner,
        Value::Null,
    )
    .await;
    assert_eq!((kept_status, refined_status), (200, 200));
    assert!(!kept["buckets"].as_array().unwrap().is_empty());
    assert_eq!(refined["buckets"], kept["buckets"]);
    assert_ne!(refined["resultDigest"], kept["resultDigest"]);

    // Trace replay works for a retained ordinal.
    let first_ordinal = result_buckets[0]["outcomes"][0]["ordinal"]
        .as_u64()
        .unwrap();
    assert_eq!(
        network(
            address,
            "GET",
            &format!("{path}/trace/{first_ordinal}"),
            &owner,
            Value::Null
        )
        .await
        .0,
        200
    );

    // Cap-changing Extend queues from cursor 0 and rescans through the durable worker.
    let extended_id = "000000000000000000000000000000a2";
    let (ext_status, ext_job) = network(
        address,
        "POST",
        &format!("{path}/extend"),
        &owner,
        json!({
            "owner": common::MEMBER,
            "id": extended_id,
            "seedBudget": 25_000,
            "maxRetained": 3_000
        }),
    )
    .await;
    assert_eq!(ext_status, 202, "{ext_job}");
    assert_eq!(ext_job["cursor"], 0);
    assert_eq!(ext_job["state"], "queued");
    let extended_path = format!("{PATH}/{extended_id}");
    let extended = wait_result(address, &extended_path, &owner).await;
    let (_, ext_done) = network(address, "GET", &extended_path, &owner, Value::Null).await;
    assert_eq!(ext_done["state"], "succeeded");
    assert!(ext_done["cursor"].as_u64().unwrap() > cursor);
    assert_eq!(extended["pool"]["saturated"], true);
    let ext_retained: usize = extended["pool"]["buckets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|bucket| bucket["outcomes"].as_array().unwrap().len())
        .sum();
    assert_eq!(ext_retained, 3_000);

    // Reclassify also queues from cursor 0 and rescans under the new target plan.
    let reclassified_id = "000000000000000000000000000000a3";
    let (reclass_status, reclass_job) = network(
        address,
        "POST",
        &format!("{extended_path}/reclassify"),
        &owner,
        json!({
            "owner": common::MEMBER,
            "id": reclassified_id,
            "mathHash": finished["snapshotHash"],
            "plan": {
                "cap": "2000000",
                "ranges": [],
                "exacts": [
                    {"payout": "0", "probability": {"numerator": "1", "denominator": "2"}},
                    {"payout": "2000000", "probability": {"numerator": "1", "denominator": "2"}}
                ]
            }
        }),
    )
    .await;
    assert_eq!(reclass_status, 202, "{reclass_job}");
    assert_eq!(reclass_job["cursor"], 0);
    assert_eq!(reclass_job["state"], "queued");
    let reclassified_path = format!("{PATH}/{reclassified_id}");
    let reclassified = wait_result(address, &reclassified_path, &owner).await;
    assert_eq!(reclassified["pool"]["buckets"].as_array().unwrap().len(), 2);
    assert_eq!(reclassified["pool"]["saturated"], true);

    stop.send(()).unwrap();
    assert!(server.await.unwrap().unwrap());
}
