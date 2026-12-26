use crate::common;

use std::time::Duration;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::header::{CACHE_CONTROL, ETAG},
    response::Response,
};
use common::{MEMBER, PASSWORD, same_origin, sign_in, signed_in, site};
use emotiona_contract::{
    Amount,
    feasibility::{DiversityMinima, Share},
    resolution::resolve_lines,
    round::{Rules, play_resolved_round},
};
use emotiona_export::{Kind, read_run_package};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::{net::TcpListener, sync::oneshot};
use tower::ServiceExt as _;

const JOBS: &str = "/api/generation/jobs";
const RUN: &str = "00000000000000000000000000000008";
const PACKAGE: &str = "10000000000000000000000000000001";

async fn call(router: &Router, method: &str, path: &str, value: Value) -> Response {
    router
        .clone()
        .oneshot(
            same_origin(method, path)
                .body(Body::from(value.to_string()))
                .unwrap(),
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn package_requests_validate_the_selected_run_and_require_authentication() {
    let site = site();
    let router = emotiona_api::app(site.config());
    let collection = format!("{JOBS}/{RUN}/packages");
    let item = format!("{collection}/{PACKAGE}");
    assert_eq!(call(&router, "GET", &item, Value::Null).await.status(), 401);
    let owner = signed_in(router.clone(), &sign_in(router, MEMBER, PASSWORD).await);
    assert_eq!(
        call(&owner, "POST", &collection, json!({"kind":"illustrative"}))
            .await
            .status(),
        400
    );
    assert_eq!(call(&owner, "GET", &item, Value::Null).await.status(), 404);
}

fn id(value: u32) -> String {
    format!("{value:032x}")
}

fn run_submission(run: u32, wins: usize, minima: DiversityMinima) -> Value {
    let draft = json!({
        "version":1,"evaluatorVersion":1,"streamVersion":1,"id":"test","modeId":"base",
        "modes":[{
            "id":"base","symbols":["A","B"],
            "strips":[["A","B","A","B"],["A"],["A"],["A"],["A"]],
            "lines":[{"id":"middle","rows":[1,1,1,1,1]}],
            "awards":[{"symbolId":"A","count":5,"amount":["900"],"quantize":"exact"}]
        }]
    });
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let cap = Amount(900_000_000);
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
    json!({
        "version":1,"owner":MEMBER,"id":id(run),"driver":"lines-generation-v1",
        "draft":draft,
        "plan":{
            "cap":cap,"rtp":Share::new(9,100),"hitRate":Share::new(1,10_000),
            "exacts":[
                {"payout":"0","probability":Share::new(9999,10_000)},
                {"payout":cap,"probability":Share::new(1,10_000),"minima":minima}
            ],"ranges":[]
        },
        "settings":{
            "seedPrefix":vec![0;24],"seedBudget":budget,"evidenceSeeds":0,
            "enumerationLimit":104,"maxRetained":budget
        }
    })
}

async fn artifact_digests(router: &Router, run: u32) -> (String, String) {
    let path = format!("{JOBS}/{}", id(run));
    let result = tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            let result = call(router, "GET", &format!("{path}/result"), Value::Null).await;
            if result.status() == 200 {
                break result;
            }
            assert_eq!(result.status(), 404);
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .unwrap();
    let input = call(router, "GET", &format!("{path}/input"), Value::Null).await;
    (etag(&input), etag(&result))
}

fn etag(response: &Response) -> String {
    response.headers()[ETAG]
        .to_str()
        .unwrap()
        .trim_matches('"')
        .to_owned()
}

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

async fn release(
    router: &Router,
    run: u32,
    package: u32,
    kind: Kind,
    input: &str,
    result: &str,
) -> Response {
    call(
        router,
        "POST",
        &format!("{JOBS}/{}/packages", id(run)),
        json!({
            "owner":MEMBER,"id":id(package),"kind":kind,"inputDigest":input,"resultDigest":result
        }),
    )
    .await
}

fn item(run: u32, package: u32) -> String {
    format!("{JOBS}/{}/packages/{}", id(run), id(package))
}

async fn response_data(response: Response, status: u16) -> Vec<u8> {
    let actual = response.status().as_u16();
    let data = to_bytes(response.into_body(), 2 * 1024 * 1024)
        .await
        .unwrap();
    assert_eq!(
        actual,
        status,
        "{}",
        String::from_utf8_lossy(&data[..data.len().min(1024)])
    );
    data.to_vec()
}

#[tokio::test]
async fn runs_08_09_and_10_release_only_verified_bytes_to_their_owner() {
    let site = site();
    site.auth.create_member("other", PASSWORD).unwrap();
    let app = site.router();
    let owner = signed_in(app.clone(), &site.sign_in().await);
    let other = signed_in(app.clone(), &sign_in(app, "other", PASSWORD).await);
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
    let db = rusqlite::Connection::open(site.data_dir().join("accounts.sqlite3")).unwrap();
    db.busy_timeout(Duration::from_secs(5)).unwrap();

    let minimum = |distinct_seeds| DiversityMinima {
        distinct_seeds,
        ..DiversityMinima::default()
    };
    response_data(
        call(&owner, "POST", JOBS, run_submission(8, 2, minimum(2))).await,
        202,
    )
    .await;
    let (input, result) = artifact_digests(&owner, 8).await;
    db.execute(
        "INSERT INTO artifact_reservations (owner, key, bytes, expires_at)
         SELECT owner, 'test-competition', 67108864 - sum(reserved_bytes) - 5120, max(expires_at)
         FROM generation_jobs GROUP BY owner",
        [],
    )
    .unwrap();
    let size_error: Value = serde_json::from_slice(
        &response_data(
            release(&owner, 8, 98, Kind::Verified, &input, &result).await,
            413,
        )
        .await,
    )
    .unwrap();
    assert_eq!(size_error["error"]["code"], "package_too_large");
    let left: i64 = db
        .query_row("SELECT count(*) FROM artifact_reservations", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(left, 1, "failed encoding must release its reservation");
    db.execute(
        "DELETE FROM artifact_reservations WHERE key = 'test-competition'",
        [],
    )
    .unwrap();
    response_data(
        release(&owner, 8, 99, Kind::Verified, &"0".repeat(64), &result).await,
        409,
    )
    .await;
    for (package, kind) in [(1, Kind::Verified), (2, Kind::Development)] {
        let created: Value = serde_json::from_slice(
            &response_data(
                release(&owner, 8, package, kind, &input, &result).await,
                201,
            )
            .await,
        )
        .unwrap();
        assert_eq!(created["kind"], json!(kind));
        let path = item(8, package);
        assert_eq!(call(&other, "GET", &path, Value::Null).await.status(), 404);
        assert_eq!(call(&other, "DELETE", &path, json!({})).await.status(), 404);
        let download = call(&owner, "GET", &path, Value::Null).await;
        assert_eq!(
            download.headers()[CACHE_CONTROL],
            "private, no-store, no-transform"
        );
        let tag = etag(&download);
        let bytes = response_data(download, 200).await;
        assert_eq!(tag, hash(&bytes));
        assert_eq!(created["sha256"], json!(tag));
        let package = read_run_package(bytes.as_slice(), None).unwrap();
        assert_eq!(package.kind, kind);
        assert!(package.seed_shortfalls.is_empty());
    }

    response_data(
        call(&owner, "POST", JOBS, run_submission(9, 197, minimum(200))).await,
        202,
    )
    .await;
    let (input, result) = artifact_digests(&owner, 9).await;
    response_data(
        release(&owner, 9, 3, Kind::Verified, &input, &result).await,
        422,
    )
    .await;
    assert_eq!(
        call(&owner, "GET", &item(9, 3), Value::Null).await.status(),
        404
    );
    response_data(
        release(&owner, 9, 4, Kind::Development, &input, &result).await,
        201,
    )
    .await;
    let bytes = response_data(call(&owner, "GET", &item(9, 4), Value::Null).await, 200).await;
    let package = read_run_package(bytes.as_slice(), None).unwrap();
    assert_eq!(
        package.payout_weights[&Amount(900_000_000)],
        Share::new(1, 10_000).unwrap()
    );
    assert_eq!(package.rtp, Share::new(9, 100).unwrap());
    assert_eq!(package.seed_shortfalls.len(), 1);
    let gap = &package.seed_shortfalls[0];
    assert_eq!(
        (gap.lower, gap.required, gap.actual),
        (Amount(900_000_000), Amount(200), Amount(197))
    );

    response_data(
        call(&owner, "POST", JOBS, run_submission(10, 2, minimum(2))).await,
        202,
    )
    .await;
    let (input, _) = artifact_digests(&owner, 10).await;
    let result = call(
        &owner,
        "GET",
        &format!("{JOBS}/{}/result", id(10)),
        Value::Null,
    )
    .await;
    let mut report: Value = serde_json::from_slice(&response_data(result, 200).await).unwrap();
    report["pool"]["buckets"][1]["outcomes"][0]["traceHash"] = json!("a".repeat(64));
    let report = serde_json::to_vec(&report).unwrap();
    let result = hash(&report);
    db.execute("UPDATE generation_artifacts SET bytes = ?1, digest = ?2 WHERE job_id = ?3 AND kind = 'result'",
        rusqlite::params![report, result, id(10)]).unwrap();
    for (package, kind) in [(5, Kind::Verified), (6, Kind::Development)] {
        response_data(
            release(&owner, 10, package, kind, &input, &result).await,
            422,
        )
        .await;
        assert_eq!(
            call(&owner, "GET", &item(10, package), Value::Null)
                .await
                .status(),
            404
        );
    }

    let patterns = DiversityMinima {
        patterns: 2,
        ..DiversityMinima::default()
    };
    response_data(
        call(&owner, "POST", JOBS, run_submission(11, 2, patterns)).await,
        202,
    )
    .await;
    let (input, result) = artifact_digests(&owner, 11).await;
    for (package, kind) in [(7, Kind::Verified), (8, Kind::Development)] {
        let failure = response_data(
            release(&owner, 11, package, kind, &input, &result).await,
            422,
        )
        .await;
        assert!(
            String::from_utf8(failure)
                .unwrap()
                .contains("mandatory outcome diversity")
        );
    }

    let mut changed: Vec<u8> = db
        .query_row(
            "SELECT bytes FROM export_packages WHERE id = ?1",
            [id(1)],
            |row| row.get(0),
        )
        .unwrap();
    changed[0] ^= 1;
    db.execute(
        "UPDATE export_packages SET bytes = ?1, sha256 = ?2 WHERE id = ?3",
        rusqlite::params![changed, hash(&changed), id(1)],
    )
    .unwrap();
    assert_eq!(
        call(&owner, "GET", &item(8, 1), Value::Null).await.status(),
        500
    );
    assert_eq!(
        call(&owner, "DELETE", &item(8, 1), json!({}))
            .await
            .status(),
        204
    );

    site.advance(899);
    let active_download = call(&owner, "GET", &item(9, 4), Value::Null).await;
    assert_eq!(active_download.status(), 200);
    site.advance(2);
    assert_eq!(
        call(&owner, "GET", &item(9, 4), Value::Null).await.status(),
        404
    );
    let count = |package| {
        db.query_row(
            "SELECT count(*) FROM export_packages WHERE id = ?1",
            [id(package)],
            |row| row.get::<_, u32>(0),
        )
        .unwrap()
    };
    tokio::time::timeout(Duration::from_secs(5), async {
        while count(2) != 0 {
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("the idle retention worker must collect expired packages");
    assert_eq!(count(4), 1, "the active response pins its artifact");
    assert_eq!(response_data(active_download, 200).await, bytes);
    tokio::time::timeout(Duration::from_secs(5), async {
        while count(4) != 0 || count(2) != 0 {
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(count(1), 0);

    stop.send(()).unwrap();
    assert!(server.await.unwrap().unwrap());
}

#[tokio::test]
async fn stages_and_verifies_v8_export_for_early_saturated_and_high_retained_per_bucket_runs() {
    let site = site();
    let app = site.router();
    let owner = signed_in(app, &site.sign_in().await);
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

    let draft = json!({
        "version":1,"evaluatorVersion":1,"streamVersion":1,"id":"scale-export","modeId":"base",
        "modes":[{
            "id":"base","symbols":["A","B"],
            "strips":[["A","B","A","B"],["A"],["A"],["A"],["A"]],
            "lines":[{"id":"middle","rows":[1,1,1,1,1]}],
            "awards":[{"symbolId":"A","count":5,"amount":["900"],"quantize":"exact"}]
        }]
    });
    let cap = Amount(900_000_000);
    let plan = json!({
        "cap": cap,
        "rtp": Share::new(9, 100),
        "hitRate": Share::new(1, 10_000),
        "exacts": [
            {"payout": "0", "probability": Share::new(9999, 10_000)},
            {"payout": cap, "probability": Share::new(1, 10_000)}
        ],
        "ranges": []
    });

    // 1) Early-saturated per-bucket run (cursor < seed_budget = 20,000, maxRetained = 256).
    let early_run = 20;
    let early_pkg = 120;
    response_data(
        call(
            &owner,
            "POST",
            JOBS,
            json!({
                "version": 1, "owner": MEMBER, "id": id(early_run),
                "driver": "lines-generation-v1", "draft": draft, "plan": plan,
                "settings": {
                    "seedPrefix": vec![0; 24], "seedBudget": 20_000, "evidenceSeeds": 0,
                    "enumerationLimit": 104, "maxRetained": 256,
                    "retentionPolicy": "per-bucket"
                }
            }),
        )
        .await,
        202,
    )
    .await;
    let (early_input, early_result) = artifact_digests(&owner, early_run).await;
    let status_body: Value = serde_json::from_slice(
        &response_data(
            call(
                &owner,
                "GET",
                &format!("{JOBS}/{}", id(early_run)),
                Value::Null,
            )
            .await,
            200,
        )
        .await,
    )
    .unwrap();
    assert_eq!(status_body["state"], "succeeded");
    assert!(status_body["cursor"].as_u64().unwrap() < 20_000);

    let readiness: Value = serde_json::from_slice(
        &response_data(
            call(
                &owner,
                "POST",
                &format!("{JOBS}/{}/package-readiness", id(early_run)),
                json!({
                    "owner": MEMBER,
                    "inputDigest": early_input,
                    "resultDigest": early_result
                }),
            )
            .await,
            200,
        )
        .await,
    )
    .unwrap();
    assert_eq!(readiness["verifiedBlock"], Value::Null);
    assert_eq!(readiness["roundCount"], 256);

    response_data(
        release(
            &owner,
            early_run,
            early_pkg,
            Kind::Verified,
            &early_input,
            &early_result,
        )
        .await,
        201,
    )
    .await;
    let early_bytes = to_bytes(
        call(&owner, "GET", &item(early_run, early_pkg), Value::Null)
            .await
            .into_body(),
        64 * 1024 * 1024,
    )
    .await
    .unwrap();
    let reopened_early = read_run_package(early_bytes.as_ref(), None).unwrap();
    assert_eq!(reopened_early.version, 8);
    assert_eq!(reopened_early.pool.len(), 256);

    // 2) High-retained per-bucket run whose uncompressed USTAR archive exceeds the legacy 2 MiB quota.
    let large_run = 21;
    let large_pkg = 121;
    response_data(
        call(
            &owner,
            "POST",
            JOBS,
            json!({
                "version": 1, "owner": MEMBER, "id": id(large_run),
                "driver": "lines-generation-v1", "draft": draft, "plan": plan,
                "settings": {
                    "seedPrefix": vec![1; 24], "seedBudget": 12_000, "evidenceSeeds": 0,
                    "enumerationLimit": 104, "maxRetained": 4_000,
                    "retentionPolicy": "per-bucket"
                }
            }),
        )
        .await,
        202,
    )
    .await;
    let (large_input, large_result) = artifact_digests(&owner, large_run).await;
    let created: Value = serde_json::from_slice(
        &response_data(
            release(
                &owner,
                large_run,
                large_pkg,
                Kind::Verified,
                &large_input,
                &large_result,
            )
            .await,
            201,
        )
        .await,
    )
    .unwrap();
    let archive_bytes = created["bytes"].as_u64().unwrap();
    assert!(
        archive_bytes > 2 * 1024 * 1024,
        "expected >2 MiB USTAR export archive to prove raised 64 MiB quota, got {archive_bytes}"
    );
    let large_bytes = to_bytes(
        call(&owner, "GET", &item(large_run, large_pkg), Value::Null)
            .await
            .into_body(),
        64 * 1024 * 1024,
    )
    .await
    .unwrap();
    let reopened_large = read_run_package(large_bytes.as_ref(), None).unwrap();
    assert_eq!(reopened_large.version, 8);
    assert_eq!(reopened_large.pool.len(), 4_000);

    stop.send(()).unwrap();
    assert!(server.await.unwrap().unwrap());
}
