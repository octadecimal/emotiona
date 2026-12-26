use crate::common;

use std::time::Duration;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{StatusCode, header::CACHE_CONTROL},
};
use common::{PASSWORD, same_origin, sign_in, signed_in, site};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::{net::TcpListener, sync::oneshot};
use tower::ServiceExt as _;

const NATURAL_PATH: &str = "/api/studio/playtest/natural";
const JOBS_PATH: &str = "/api/generation/jobs";

fn free_spins_draft() -> Value {
    serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/free-spins-v5.json"
    ))
    .unwrap()
}

fn independent_fixture() -> Value {
    serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/independent-lines.json"
    ))
    .unwrap()
}

async fn post_router(router: Router, path: &str, body: Value) -> (StatusCode, Value) {
    let response = router
        .oneshot(
            same_origin("POST", path)
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    if status.is_success() {
        assert_eq!(response.headers()[CACHE_CONTROL], "private, no-store");
    }
    let bytes = to_bytes(response.into_body(), 1 << 22).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

async fn tcp_request(
    address: std::net::SocketAddr,
    method: &str,
    path: &str,
    cookie: &str,
    body: &str,
) -> (u16, String, String) {
    use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};

    let mut stream = tokio::net::TcpStream::connect(address).await.unwrap();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {}\r\nOrigin: {}\r\nCookie: {cookie}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        common::HOST_NAME,
        common::ORIGIN_VALUE,
        body.len(),
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).await.unwrap();
    let text = String::from_utf8(raw).unwrap();
    let (head, response_body) = text.split_once("\r\n\r\n").unwrap();
    let status: u16 = head
        .lines()
        .next()
        .unwrap()
        .split_whitespace()
        .nth(1)
        .unwrap()
        .parse()
        .unwrap();
    (status, head.to_owned(), response_body.to_owned())
}

async fn network(
    address: std::net::SocketAddr,
    method: &str,
    path: &str,
    cookie: &str,
    body: Value,
) -> (u16, String, Value) {
    let encoded = if body.is_null() {
        String::new()
    } else {
        body.to_string()
    };
    let (status, head, text) = tcp_request(address, method, path, cookie, &encoded).await;
    let json = serde_json::from_str(&text)
        .unwrap_or_else(|err| panic!("invalid JSON ({status}): {err}\n{text}"));
    (status, head, json)
}

async fn wait_job_finished(
    address: std::net::SocketAddr,
    job_path: &str,
    cookie: &str,
) -> (String, String, Value) {
    tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            let (status, _, job) = network(address, "GET", job_path, cookie, Value::Null).await;
            assert_eq!(status, 200, "{job}");
            if matches!(job["state"].as_str(), Some("succeeded" | "failed")) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("generation job should finish");

    let (in_status, in_head, _) = network(
        address,
        "GET",
        &format!("{job_path}/input"),
        cookie,
        Value::Null,
    )
    .await;
    assert_eq!(in_status, 200);
    let input_etag = header_value(&in_head, "etag").trim_matches('"').to_owned();

    let (res_status, res_head, result) = network(
        address,
        "GET",
        &format!("{job_path}/result"),
        cookie,
        Value::Null,
    )
    .await;
    assert_eq!(res_status, 200);
    let result_etag = header_value(&res_head, "etag").trim_matches('"').to_owned();
    (input_etag, result_etag, result)
}

fn header_value<'a>(head: &'a str, name: &str) -> &'a str {
    head.lines()
        .find_map(|line| {
            let (key, value) = line.split_once(':')?;
            key.eq_ignore_ascii_case(name).then(|| value.trim())
        })
        .unwrap_or_else(|| panic!("missing header {name} in:\n{head}"))
}

#[tokio::test]
async fn natural_playtest_requires_session_and_validates_batch_and_rules() {
    let site = site();
    let unauth_router = emotiona_api::app(site.config());
    let payload = json!({
        "draft": free_spins_draft(),
        "sessionSeed": vec![9u8; 32],
        "startIndex": 0,
        "count": 1,
        "rules": { "stepLimit": 4096, "cap": null }
    });
    let (status, _) = post_router(unauth_router.clone(), NATURAL_PATH, payload.clone()).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let router = signed_in(unauth_router, &site.sign_in().await);

    for bad_count in [0u32, 26u32] {
        let mut req = payload.clone();
        req["count"] = json!(bad_count);
        let (status, err) = post_router(router.clone(), NATURAL_PATH, req).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(err["error"]["path"], "count");
    }

    let mut overflow = payload.clone();
    overflow["startIndex"] = json!(u32::MAX);
    overflow["count"] = json!(2);
    let (status, err) = post_router(router.clone(), NATURAL_PATH, overflow).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err["error"]["path"], "startIndex");

    for (limit, code) in [
        (0u32, "invalid_round_rules"),
        (10u32, "round_step_limit"),
        (4097u32, "invalid_round_rules"),
    ] {
        let mut req = payload.clone();
        req["rules"]["stepLimit"] = json!(limit);
        let (status, err) = post_router(router.clone(), NATURAL_PATH, req).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(err["error"]["code"], code);
    }
}

#[tokio::test]
async fn natural_playtest_is_deterministic_domain_separated_and_supports_features_and_policies() {
    let site = site();
    let router = signed_in(emotiona_api::app(site.config()), &site.sign_in().await);

    // Free Spins fixture enters on base spin (15 stars) and can retrigger on reel 0
    // while terminating cleanly; attach capped-continuation policy to test policy evidence.
    let mut draft = free_spins_draft();
    draft["maximumReturnPolicy"] = json!({ "version": 1, "kind": "capped-continuation" });

    let session_seed = [0x42u8; 32];
    let batch_req = json!({
        "draft": draft,
        "sessionSeed": session_seed,
        "startIndex": 0,
        "count": 8,
        "rules": { "stepLimit": 4096, "cap": "3000000" }
    });

    let (status, batch_a) = post_router(router.clone(), NATURAL_PATH, batch_req.clone()).await;
    assert_eq!(status, StatusCode::OK, "{batch_a}");
    assert_eq!(batch_a["version"], 1);
    assert_eq!(batch_a["source"], "natural-draft");
    assert_eq!(batch_a["startIndex"], 0);
    assert_eq!(batch_a["sessionSeed"], json!(session_seed));
    let snapshot_id = batch_a["snapshotId"].as_str().unwrap().to_owned();
    assert_eq!(snapshot_id.len(), 64);

    // Identical request reproduces byte-for-byte identical batch
    let (status, batch_b) = post_router(router.clone(), NATURAL_PATH, batch_req.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(batch_a, batch_b);

    // Split batch (0..4 and 4..8) matches full batch (0..8) identically
    let mut part1 = batch_req.clone();
    part1["startIndex"] = json!(0);
    part1["count"] = json!(4);
    let mut part2 = batch_req.clone();
    part2["startIndex"] = json!(4);
    part2["count"] = json!(4);
    let (_, res1) = post_router(router.clone(), NATURAL_PATH, part1).await;
    let (_, res2) = post_router(router.clone(), NATURAL_PATH, part2).await;
    let mut stitched = res1["rounds"].as_array().unwrap().clone();
    stitched.extend(res2["rounds"].as_array().unwrap().clone());
    assert_eq!(Value::Array(stitched), batch_a["rounds"]);

    // Verify domain-separated spin seeds, seedTag, featureEntries, retriggers, and policy evidence
    let mut saw_retrigger = false;
    for (offset, item) in batch_a["rounds"].as_array().unwrap().iter().enumerate() {
        let index = offset as u32;
        assert_eq!(item["index"], index);
        let expected_seed: [u8; 32] = Sha256::new()
            .chain_update(b"emotiona-playtest-v1\0")
            .chain_update(session_seed)
            .chain_update(index.to_be_bytes())
            .finalize()
            .into();
        let analysis_seed: [u8; 32] = Sha256::new()
            .chain_update(b"emotiona-analysis-sampling-v1\0")
            .chain_update(session_seed)
            .chain_update(index.to_be_bytes())
            .finalize()
            .into();
        assert_eq!(item["round"]["seed"], json!(expected_seed));
        assert_ne!(item["round"]["seed"], json!(analysis_seed));
        let expected_tag = format!(
            "{:02x}{:02x}{:02x}{:02x}",
            expected_seed[0], expected_seed[1], expected_seed[2], expected_seed[3]
        );
        assert_eq!(item["seedTag"], expected_tag);
        assert_eq!(item["round"]["snapshotId"], snapshot_id);
        assert_eq!(item["featureEntries"], 1);
        assert_eq!(
            item["round"]["maximumReturn"]["policy"]["kind"],
            "capped-continuation"
        );
        assert_eq!(item["round"]["maximumReturn"]["creditedAward"], "3000000");
        assert!(item.get("poolOutcome").is_none());
        let events = item["round"]["events"].as_array().unwrap();
        let spins_remaining: Vec<u64> = events
            .iter()
            .filter_map(|event| {
                let payload = &event["payload"];
                (payload["kind"] == "variable-set" && payload["id"] == "spins-remaining")
                    .then(|| payload["value"]["value"].as_u64().unwrap())
            })
            .collect();
        if spins_remaining.len() > 3 {
            saw_retrigger = true;
        }
    }
    assert!(
        saw_retrigger,
        "expected at least one retriggered Free Spins round in batch"
    );

    // Verify pool-exclusion policy preserves uncapped rawAward and marks poolEligible = false
    let mut exclusion_draft = free_spins_draft();
    exclusion_draft["maximumReturnPolicy"] = json!({ "version": 1, "kind": "pool-exclusion" });
    let (status, excl_res) = post_router(
        router.clone(),
        NATURAL_PATH,
        json!({
            "draft": exclusion_draft,
            "sessionSeed": session_seed,
            "startIndex": 0,
            "count": 1,
            "rules": { "stepLimit": 4096, "cap": "3000000" }
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{excl_res}");
    assert_eq!(
        excl_res["rounds"][0]["round"]["maximumReturn"]["policy"]["kind"],
        "pool-exclusion"
    );
    assert_eq!(
        excl_res["rounds"][0]["round"]["maximumReturn"]["poolEligible"],
        false
    );

    // Verify Grid Effects cascade & repeat-limit 422 handling
    let mut ge_draft = free_spins_draft();
    let ge_obj = ge_draft.as_object_mut().unwrap();
    ge_obj.remove("freeSpins");
    ge_obj.insert("evaluatorVersion".into(), json!(7));
    ge_obj.insert(
        "gridEffects".into(),
        json!({
            "repeat": "respin",
            "limit": 1,
            "refill": [["a", 1]],
            "actions": []
        }),
    );
    let (status, ge_res) = post_router(
        router.clone(),
        NATURAL_PATH,
        json!({
            "draft": ge_draft,
            "sessionSeed": vec![1u8; 32],
            "startIndex": 0,
            "count": 2,
            "rules": { "stepLimit": 4096, "cap": null }
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{ge_res}");
    assert_eq!(ge_res["rounds"].as_array().unwrap().len(), 2);
    assert_eq!(ge_res["rounds"][0]["round"]["evaluatorVersion"], 7);

    // Cascade hitting repeat limit returns 422 grid_repeat_limit
    let mut cascade_limit_draft = ge_draft.clone();
    cascade_limit_draft["gridEffects"] = json!({
        "repeat": "cascade",
        "limit": 1,
        "refill": [["star", 1]],
        "actions": []
    });
    let (status, cascade_err) = post_router(
        router,
        NATURAL_PATH,
        json!({
            "draft": cascade_limit_draft,
            "sessionSeed": vec![2u8; 32],
            "startIndex": 0,
            "count": 1,
            "rules": { "stepLimit": 4096, "cap": null }
        }),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{cascade_err}");
    assert_eq!(cascade_err["error"]["code"], "grid_repeat_limit");
}

#[tokio::test]
async fn job_playtest_serves_natural_and_final_pools_is_read_only_and_enforces_guards() {
    let site = site();
    site.auth.create_member("other", PASSWORD).unwrap();
    let owner = site.sign_in().await;
    let other = sign_in(site.router(), "other", PASSWORD).await;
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

    let fixture = independent_fixture();

    // 1. Complete job (all 3 buckets covered)
    let complete_id = "000000000000000000000000000000b1";
    let complete_plan = json!({
        "cap": "2000000",
        "ranges": [],
        "exacts": [
            {"payout": "0", "probability": {"numerator": "1", "denominator": "9"}},
            {"payout": "1000000", "probability": {"numerator": "4", "denominator": "9"}},
            {"payout": "2000000", "probability": {"numerator": "4", "denominator": "9"}}
        ]
    });
    let (status, _, _) = network(
        address,
        "POST",
        JOBS_PATH,
        &owner,
        json!({
            "version": 1,
            "driver": "lines-generation-v1",
            "owner": common::MEMBER,
            "id": complete_id,
            "draft": fixture["authoring"],
            "plan": complete_plan,
            "settings": {
                "seedPrefix": vec![0; 24],
                "seedBudget": 256,
                "evidenceSeeds": 16,
                "enumerationLimit": 100,
                "maxRetained": 128
            }
        }),
    )
    .await;
    assert_eq!(status, 202);
    let complete_path = format!("{JOBS_PATH}/{complete_id}");
    let (input_digest, result_digest, result_before) =
        wait_job_finished(address, &complete_path, &owner).await;
    assert_eq!(
        result_before["pool"]["missingProbability"]["numerator"],
        "0"
    );

    // Snapshot raw DB artifact & checkpoint bytes before playtest calls
    let snapshot_db = |job_id: &str| -> (Vec<u8>, Vec<u8>, Vec<u8>, String, i64) {
        let input_bytes: Vec<u8> = db
            .query_row(
                "SELECT bytes FROM generation_artifacts WHERE job_id = ?1 AND kind = 'input'",
                [job_id],
                |row| row.get(0),
            )
            .unwrap();
        let result_bytes: Vec<u8> = db
            .query_row(
                "SELECT bytes FROM generation_artifacts WHERE job_id = ?1 AND kind = 'result'",
                [job_id],
                |row| row.get(0),
            )
            .unwrap();
        let (retained, checkpoint_digest): (Vec<u8>, String) = db
            .query_row(
                "SELECT retained, checkpoint_digest FROM generation_jobs WHERE id = ?1",
                [job_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        let leases: i64 = db
            .query_row(
                "SELECT count(*) FROM generation_read_leases WHERE job_id = ?1",
                [job_id],
                |row| row.get(0),
            )
            .unwrap();
        (
            input_bytes,
            result_bytes,
            retained,
            checkpoint_digest,
            leases,
        )
    };
    let db_before = snapshot_db(complete_id);

    let playtest_path = format!("{complete_path}/playtest");
    let session_seed = [0x19u8; 32];

    // Playtest with source: "final"
    let final_req = json!({
        "owner": common::MEMBER,
        "inputDigest": input_digest,
        "resultDigest": result_digest,
        "source": "final",
        "sessionSeed": session_seed,
        "startIndex": 0,
        "count": 6
    });
    let (status, head, final_a) =
        network(address, "POST", &playtest_path, &owner, final_req.clone()).await;
    assert_eq!(status, 200, "{final_a}");
    assert_eq!(header_value(&head, "cache-control"), "private, no-store");
    assert_eq!(final_a["version"], 1);
    assert_eq!(final_a["source"], "final");
    assert_eq!(final_a["inputDigest"], input_digest);
    assert_eq!(final_a["resultDigest"], result_digest);
    assert_eq!(final_a["startIndex"], 0);
    assert_eq!(final_a["sessionSeed"], json!(session_seed));

    // Deterministic repeatability for Final Pool
    let (status, _, final_b) =
        network(address, "POST", &playtest_path, &owner, final_req.clone()).await;
    assert_eq!(status, 200);
    assert_eq!(final_a, final_b);

    // Split batch matches full batch for Final Pool
    let mut part1 = final_req.clone();
    part1["startIndex"] = json!(0);
    part1["count"] = json!(3);
    let mut part2 = final_req.clone();
    part2["startIndex"] = json!(3);
    part2["count"] = json!(3);
    let (_, _, f1) = network(address, "POST", &playtest_path, &owner, part1).await;
    let (_, _, f2) = network(address, "POST", &playtest_path, &owner, part2).await;
    let mut f_stitched = f1["rounds"].as_array().unwrap().clone();
    f_stitched.extend(f2["rounds"].as_array().unwrap().clone());
    assert_eq!(Value::Array(f_stitched), final_a["rounds"]);

    // Verify poolOutcome provenance on every Final Pool round
    for (offset, item) in final_a["rounds"].as_array().unwrap().iter().enumerate() {
        let index = offset as u32;
        assert_eq!(item["index"], index);
        let expected_seed: [u8; 32] = Sha256::new()
            .chain_update(b"emotiona-playtest-v1\0")
            .chain_update(session_seed)
            .chain_update(index.to_be_bytes())
            .finalize()
            .into();
        let expected_tag = format!(
            "{:02x}{:02x}{:02x}{:02x}",
            expected_seed[0], expected_seed[1], expected_seed[2], expected_seed[3]
        );
        assert_eq!(item["seedTag"], expected_tag);
        let po = &item["poolOutcome"];
        assert!(po["ordinal"].as_u64().is_some());
        assert_eq!(po["payout"], item["round"]["total"]);
        let expected_prob = match po["payout"].as_str().unwrap() {
            "0" => json!({"numerator": "1", "denominator": "9"}),
            "1000000" => json!({"numerator": "4", "denominator": "9"}),
            "2000000" => json!({"numerator": "4", "denominator": "9"}),
            other => panic!("unexpected payout {other}"),
        };
        assert_eq!(po["bucketProbability"], expected_prob);
    }

    // Playtest with source: "natural" on the same retained job
    let natural_req = json!({
        "owner": common::MEMBER,
        "inputDigest": input_digest,
        "resultDigest": result_digest,
        "source": "natural",
        "sessionSeed": session_seed,
        "startIndex": 0,
        "count": 4
    });
    let (status, head, nat_a) =
        network(address, "POST", &playtest_path, &owner, natural_req.clone()).await;
    assert_eq!(status, 200, "{nat_a}");
    assert_eq!(header_value(&head, "cache-control"), "private, no-store");
    assert_eq!(nat_a["source"], "natural");
    let (_, _, nat_b) = network(address, "POST", &playtest_path, &owner, natural_req).await;
    assert_eq!(nat_a, nat_b);
    for (offset, item) in nat_a["rounds"].as_array().unwrap().iter().enumerate() {
        assert!(item.get("poolOutcome").is_none());
        let expected_seed: [u8; 32] = Sha256::new()
            .chain_update(b"emotiona-playtest-v1\0")
            .chain_update(session_seed)
            .chain_update((offset as u32).to_be_bytes())
            .finalize()
            .into();
        assert_eq!(item["round"]["seed"], json!(expected_seed));
    }

    // Verify DB artifacts, checkpoint, and pool weights are byte-identical after playtest
    let db_after = snapshot_db(complete_id);
    assert_eq!(db_before, db_after);
    let (_, _, result_after) = network(
        address,
        "GET",
        &format!("{complete_path}/result"),
        &owner,
        Value::Null,
    )
    .await;
    assert_eq!(result_before, result_after);

    // Wrong owner, other member, stale digest, and invalid batch bounds
    let mut wrong_owner = final_req.clone();
    wrong_owner["owner"] = json!("other");
    let (status, _, err) = network(address, "POST", &playtest_path, &owner, wrong_owner).await;
    assert_eq!(status, 409, "{err}");
    assert_eq!(err["error"]["code"], "job_owner_changed");

    let mut other_member = final_req.clone();
    other_member["owner"] = json!("other");
    let (status, _, _) = network(address, "POST", &playtest_path, &other, other_member).await;
    assert_eq!(status, 404);

    let mut stale_input = final_req.clone();
    stale_input["inputDigest"] = json!("0".repeat(64));
    let (status, _, _) = network(address, "POST", &playtest_path, &owner, stale_input).await;
    assert_eq!(status, 404);

    let mut stale_result = final_req.clone();
    stale_result["resultDigest"] = json!("f".repeat(64));
    let (status, _, _) = network(address, "POST", &playtest_path, &owner, stale_result).await;
    assert_eq!(status, 404);

    for bad_count in [0u32, 26u32] {
        let mut req = final_req.clone();
        req["count"] = json!(bad_count);
        let (status, _, _) = network(address, "POST", &playtest_path, &owner, req).await;
        assert_eq!(status, 400);
    }

    // 2. Incomplete pool job: seedBudget = 1 leaves at least two of the three buckets missing
    let incomplete_id = "000000000000000000000000000000b2";
    let (status, _, _) = network(
        address,
        "POST",
        JOBS_PATH,
        &owner,
        json!({
            "version": 1,
            "driver": "lines-generation-v1",
            "owner": common::MEMBER,
            "id": incomplete_id,
            "draft": fixture["authoring"],
            "plan": complete_plan,
            "settings": {
                "seedPrefix": vec![0; 24],
                "seedBudget": 1,
                "evidenceSeeds": 1,
                "enumerationLimit": 100,
                "maxRetained": 1
            }
        }),
    )
    .await;
    assert_eq!(status, 202);
    let incomplete_path = format!("{JOBS_PATH}/{incomplete_id}");
    let (inc_in, inc_res, inc_report) = wait_job_finished(address, &incomplete_path, &owner).await;
    assert_ne!(inc_report["pool"]["missingProbability"]["numerator"], "0");

    // Final Pool MUST reject incomplete coverage with 422 sample_unavailable (never silently renormalizing)
    let (status, _, inc_err) = network(
        address,
        "POST",
        &format!("{incomplete_path}/playtest"),
        &owner,
        json!({
            "owner": common::MEMBER,
            "inputDigest": inc_in,
            "resultDigest": inc_res,
            "source": "final",
            "sessionSeed": session_seed,
            "startIndex": 0,
            "count": 1
        }),
    )
    .await;
    assert_eq!(status, 422, "{inc_err}");
    assert_eq!(inc_err["error"]["code"], "sample_unavailable");

    // Frozen Natural playtest on the same incomplete run STILL succeeds
    let (status, _, inc_nat) = network(
        address,
        "POST",
        &format!("{incomplete_path}/playtest"),
        &owner,
        json!({
            "owner": common::MEMBER,
            "inputDigest": inc_in,
            "resultDigest": inc_res,
            "source": "natural",
            "sessionSeed": session_seed,
            "startIndex": 0,
            "count": 2
        }),
    )
    .await;
    assert_eq!(status, 200, "{inc_nat}");
    assert_eq!(inc_nat["rounds"].as_array().unwrap().len(), 2);

    stop.send(()).unwrap();
    assert!(server.await.unwrap().unwrap());
}
