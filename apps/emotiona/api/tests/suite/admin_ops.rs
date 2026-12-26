use crate::common;

use axum::{
    Router,
    body::Body,
    extract::ConnectInfo,
    http::{
        HeaderMap, Request, StatusCode,
        header::{ALLOW, CACHE_CONTROL, CONTENT_TYPE, COOKIE, HOST, ORIGIN, SET_COOKIE},
    },
};
use common::{
    HOST_NAME, MEMBER, ORIGIN_VALUE, PASSWORD, START, TestSite, authed, body_bytes, site,
};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::{
    fs,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt as _, AsyncWriteExt as _},
    net::{TcpListener, TcpStream},
    sync::oneshot,
};
use tower::ServiceExt as _;

const OPS_PATH: &str = "/api/admin/ops";
const ROOT: &str = "studio-root";
const ROOT_PASSWORD: &str = "rootpw";

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    body: axum::body::Bytes,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body)
            .unwrap_or_else(|_| panic!("expected JSON body, got {:?}", self.body))
    }

    fn code(&self) -> String {
        self.json()["error"]["code"].as_str().unwrap().to_owned()
    }

    fn no_store(&self) -> bool {
        self.headers.get(CACHE_CONTROL).map(|v| v.as_bytes()) == Some(b"no-store")
    }
}

async fn send(router: &Router, request: Request<Body>) -> Reply {
    let (parts, body) = router.clone().oneshot(request).await.unwrap().into_parts();
    Reply {
        status: parts.status,
        headers: parts.headers,
        body: body_bytes(body).await,
    }
}

fn site_with_root() -> TestSite {
    let site = site();
    site.auth.create_root(ROOT, ROOT_PASSWORD).unwrap();
    site
}

async fn root_cookie(site: &TestSite) -> String {
    common::sign_in(site.router(), ROOT, ROOT_PASSWORD).await
}

fn get_ops(cookie: &str) -> Request<Body> {
    authed(Request::get(OPS_PATH), cookie)
        .body(Body::empty())
        .unwrap()
}

fn get_path(path: &str, cookie: &str) -> Request<Body> {
    authed(Request::get(path), cookie)
        .body(Body::empty())
        .unwrap()
}

fn raw_db(site: &TestSite) -> Connection {
    Connection::open(site.data_dir().join("accounts.sqlite3")).unwrap()
}

fn account_id(db: &Connection, username: &str) -> i64 {
    db.query_row(
        "SELECT id FROM accounts WHERE username = ?1",
        [username],
        |row| row.get(0),
    )
    .unwrap()
}

fn login_with_client(username: &str, password: &str, cf_ip: &str) -> Request<Body> {
    let mut req = common::same_origin("POST", "/api/auth/login")
        .header("cf-connecting-ip", cf_ip)
        .body(Body::from(
            json!({ "username": username, "password": password }).to_string(),
        ))
        .unwrap();
    req.extensions_mut().insert(ConnectInfo(SocketAddr::new(
        IpAddr::V4(Ipv4Addr::LOCALHOST),
        40000,
    )));
    req
}

#[allow(clippy::too_many_arguments)]
fn insert_job(
    db: &Connection,
    owner: i64,
    id: &str,
    state: &str,
    driver: Option<&str>,
    ephemeral: bool,
    reserved_bytes: i64,
    created_at: i64,
    lease_until: Option<i64>,
    expires_at: Option<i64>,
    failure: Option<&str>,
    purged: bool,
) {
    let cursor: u32 = if state == "succeeded" { 10 } else { 3 };
    db.execute(
        "INSERT INTO generation_jobs (
            owner, id, state, input_digest, snapshot_hash, seed_count, cursor, retained,
            checkpoint_digest, reserved_bytes, batches, lease_epoch, lease_until,
            created_at, last_claim, expires_at, failure, driver, ephemeral, stop_requested, game_id, purged
         ) VALUES (
            ?1, ?2, ?3, ?4, ?5, 10, ?6, ?7, ?8, ?9, 2, 1, ?10, ?11, ?12, ?13, ?14, ?15, ?16, 0, NULL, ?17
         )",
        params![
            owner,
            id,
            state,
            format!("in-{id}"),
            format!("snap-{id}"),
            cursor,
            b"[1,2,3]".as_slice(),
            format!("cp-{id}"),
            reserved_bytes,
            lease_until,
            created_at,
            lease_until.map(|_| created_at + 1),
            expires_at,
            failure,
            driver,
            i64::from(ephemeral),
            i64::from(purged),
        ],
    )
    .unwrap();
}

#[tokio::test]
async fn access_control_methods_origin_and_normalized_paths() {
    let site = site_with_root();
    let router = site.router();
    let member = site.sign_in().await;
    let root = root_cookie(&site).await;

    // 1. Unauthenticated -> 401 with no-store.
    let unauth = send(
        &router,
        Request::get(OPS_PATH)
            .header(HOST, HOST_NAME)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(unauth.status, StatusCode::UNAUTHORIZED);
    assert_eq!(unauth.code(), "unauthenticated");
    assert!(unauth.no_store());

    // 2. Member -> 403 forbidden on canonical and normalized paths.
    for path in [
        OPS_PATH,
        "//api/admin/ops",
        "/%61pi/admin/ops",
        "/./api/admin/ops",
    ] {
        let reply = send(&router, get_path(path, &member)).await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "path={path}");
        assert_eq!(reply.code(), "forbidden", "path={path}");
        assert!(reply.no_store(), "path={path}");
    }

    // 3. Cross-site / bad Origin on GET /api/admin/ops and normalized variants -> 403 forbidden_origin.
    for path in [OPS_PATH, "//api/admin/ops", "/%61pi/admin/ops"] {
        let cross_site = send(
            &router,
            Request::get(path)
                .header(HOST, HOST_NAME)
                .header(COOKIE, &root)
                .header("sec-fetch-site", "cross-site")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(cross_site.status, StatusCode::FORBIDDEN, "path={path}");
        assert_eq!(cross_site.code(), "forbidden_origin", "path={path}");
        assert!(cross_site.no_store(), "path={path}");

        let wrong_origin = send(
            &router,
            Request::get(path)
                .header(HOST, HOST_NAME)
                .header(ORIGIN, "http://evil.test")
                .header(COOKIE, &root)
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(wrong_origin.status, StatusCode::FORBIDDEN, "path={path}");
        assert_eq!(wrong_origin.code(), "forbidden_origin", "path={path}");
        assert!(wrong_origin.no_store(), "path={path}");
    }

    // 4. POST and DELETE by root -> 405 method_not_allowed with Allow: GET, HEAD and no-store.
    for method in ["POST", "DELETE"] {
        let reply = send(
            &router,
            Request::builder()
                .method(method)
                .uri(OPS_PATH)
                .header(HOST, HOST_NAME)
                .header(ORIGIN, ORIGIN_VALUE)
                .header(CONTENT_TYPE, "application/json")
                .header(COOKIE, &root)
                .body(Body::from("{}"))
                .unwrap(),
        )
        .await;
        assert_eq!(
            reply.status,
            StatusCode::METHOD_NOT_ALLOWED,
            "method={method}"
        );
        assert_eq!(reply.code(), "method_not_allowed", "method={method}");
        assert_eq!(
            reply.headers.get(ALLOW).and_then(|v| v.to_str().ok()),
            Some("GET, HEAD"),
            "method={method}"
        );
        assert!(reply.no_store(), "method={method}");
    }

    // 5. POST by member -> 403 forbidden with no-store.
    let member_post = send(
        &router,
        Request::post(OPS_PATH)
            .header(HOST, HOST_NAME)
            .header(ORIGIN, ORIGIN_VALUE)
            .header(CONTENT_TYPE, "application/json")
            .header(COOKIE, &member)
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(member_post.status, StatusCode::FORBIDDEN);
    assert_eq!(member_post.code(), "forbidden");
    assert!(member_post.no_store());

    // 6. GET without Origin/Sec-Fetch-Site and HEAD by root -> 200 OK with no-store.
    let no_origin = send(
        &router,
        Request::get(OPS_PATH)
            .header(HOST, HOST_NAME)
            .header(COOKIE, &root)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(no_origin.status, StatusCode::OK);
    assert!(no_origin.no_store());
    assert_eq!(no_origin.json()["schemaVersion"], 1);

    let head = send(
        &router,
        authed(Request::head(OPS_PATH), &root)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(head.status, StatusCode::OK);
    assert!(head.no_store());
    assert!(head.body.is_empty());

    // Schema version must remain strictly user_version = 4.
    let version: i64 = raw_db(&site)
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap();
    assert_eq!(version, 4);
}

#[tokio::test]
async fn passive_auth_leaves_last_seen_at_and_idle_expiry_untouched() {
    let site = site_with_root();
    let router = site.router();
    let root = root_cookie(&site).await;

    let read_root_session = || -> (i64, i64, i64) {
        let db = raw_db(&site);
        let root_id = account_id(&db, ROOT);
        let (created_at, last_seen_at): (i64, i64) = db
            .query_row(
                "SELECT created_at, last_seen_at FROM sessions WHERE account_id = ?1",
                [root_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        let logins: i64 = db
            .query_row(
                "SELECT count(*) FROM account_logins WHERE account_id = ?1",
                [root_id],
                |row| row.get(0),
            )
            .unwrap();
        (created_at, last_seen_at, logins)
    };

    assert_eq!(read_root_session(), (START as i64, START as i64, 1));

    // Advance past TOUCH_SECONDS (60) and RESUME_GAP_SECONDS (1800).
    site.advance(3_600);
    let reply = send(&router, get_ops(&root)).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert!(reply.no_store());
    let body = reply.json();
    assert_eq!(body["server"]["startedAt"], START);
    assert_eq!(body["server"]["now"], START + 3_600);
    assert_eq!(body["server"]["uptimeSeconds"], 3_600);
    assert_eq!(body["auth"]["sessions"][0]["lastSeenAt"], START);
    assert_eq!(body["auth"]["sessions"][0]["idleExpiresAt"], START + 43_200);
    assert_eq!(
        body["auth"]["sessions"][0]["absoluteExpiresAt"],
        START + 604_800
    );

    // Neither sessions.last_seen_at nor account_logins changed.
    assert_eq!(read_root_session(), (START as i64, START as i64, 1));

    // Poll again just before idle expiry: still 200 and still untouched.
    site.advance(43_200 - 3_600 - 1);
    let before_expiry = send(&router, get_ops(&root)).await;
    assert_eq!(before_expiry.status, StatusCode::OK);
    assert_eq!(read_root_session(), (START as i64, START as i64, 1));

    // Advance 1 more second to exact IDLE_SECONDS (43_200): session expires!
    site.advance(1);
    let expired = send(&router, get_ops(&root)).await;
    assert_eq!(expired.status, StatusCode::UNAUTHORIZED);
    assert_eq!(expired.code(), "unauthenticated");
    assert!(expired.no_store());
    assert!(
        expired.headers.contains_key(SET_COOKIE),
        "expired cookie should be cleared"
    );
}

#[tokio::test]
async fn server_uptime_sqlite_wal_and_run_slots() {
    let site = site_with_root().runs(3);
    let router = site.router();
    let root = root_cookie(&site).await;

    site.advance(125);
    let held = site.run_limit.clone().try_acquire_owned().unwrap();

    let reply = send(&router, get_ops(&root)).await;
    assert_eq!(reply.status, StatusCode::OK);
    let body = reply.json();

    assert_eq!(body["schemaVersion"], 1);
    assert_eq!(body["server"]["release"], "test-1");
    assert_eq!(body["server"]["startedAt"], START);
    assert_eq!(body["server"]["now"], START + 125);
    assert_eq!(body["server"]["uptimeSeconds"], 125);

    let sqlite = &body["server"]["sqlite"];
    let page_count = sqlite["pageCount"].as_u64().unwrap();
    let page_size = sqlite["pageSize"].as_u64().unwrap();
    let freelist_count = sqlite["freelistCount"].as_u64().unwrap();
    assert!(page_count > 0);
    assert!(page_size > 0);
    assert_eq!(sqlite["databaseBytes"], page_count * page_size);
    assert_eq!(sqlite["freelistBytes"], freelist_count * page_size);

    let expected_wal = fs::metadata(site.data_dir().join("accounts.sqlite3-wal"))
        .map(|m| m.len())
        .unwrap_or(0);
    assert_eq!(sqlite["walBytes"], expected_wal);
    assert!(
        expected_wal > 0,
        "WAL file should be non-empty after writes"
    );

    assert_eq!(body["workers"]["runSlots"]["inUse"], 1);
    assert_eq!(body["workers"]["runSlots"]["capacity"], 3);

    drop(held);
    let reply_after = send(&router, get_ops(&root)).await;
    assert_eq!(reply_after.json()["workers"]["runSlots"]["inUse"], 0);
    assert_eq!(reply_after.json()["workers"]["runSlots"]["capacity"], 3);
}

#[tokio::test]
async fn workers_classification_slots_budgets_ordering_and_caps() {
    let site = site_with_root();
    site.auth.create_member("alice", PASSWORD).unwrap();
    let router = site.router();
    let root = root_cookie(&site).await;
    let now = START as i64;

    {
        let db = raw_db(&site);
        let root_id = account_id(&db, ROOT);
        let alice_id = account_id(&db, "alice");
        let tester_id = account_id(&db, MEMBER);

        // 1. Running real generation job with active lease_until > now.
        insert_job(
            &db,
            alice_id,
            "job-gen-running",
            "running",
            Some("lines-generation-v1"),
            false,
            4096,
            now - 10,
            Some(now + 30),
            None,
            None,
            false,
        );
        db.execute(
            "INSERT INTO generation_runs(owner, job_id, execution_key, paused) VALUES (?1, 'job-gen-running', 'k1', 0)",
            [alice_id],
        )
        .unwrap();

        // 2. Running generation job between batches (lease_until IS NULL).
        insert_job(
            &db,
            tester_id,
            "job-gen-between-batches",
            "running",
            Some("lines-generation-v1"),
            false,
            2048,
            now - 20,
            None,
            None,
            None,
            false,
        );
        db.execute(
            "INSERT INTO generation_runs(owner, job_id, execution_key, paused) VALUES (?1, 'job-gen-between-batches', 'k2', 0)",
            [tester_id],
        )
        .unwrap();

        // 3. Paused sweep job (lines-generation-v1 + generation_sweep_points + paused=1).
        insert_job(
            &db,
            alice_id,
            "job-sweep-paused",
            "queued",
            Some("lines-generation-v1"),
            false,
            3000,
            now - 5,
            None,
            None,
            None,
            false,
        );
        db.execute(
            "INSERT INTO generation_runs(owner, job_id, execution_key, paused) VALUES (?1, 'job-sweep-paused', 'k3', 1)",
            [alice_id],
        )
        .unwrap();
        db.execute(
            "INSERT INTO generation_sweep_points(owner, job_id, details) VALUES (?1, 'job-sweep-paused', '{\"x\":1}')",
            [alice_id],
        )
        .unwrap();

        // 4. Queued optimizer-v2 (ephemeral) and succeeded optimizer-v1.
        insert_job(
            &db,
            tester_id,
            "job-opt-v2-ephem",
            "queued",
            Some("lines-optimizer-v2"),
            true,
            1024,
            now - 15,
            None,
            None,
            None,
            false,
        );
        insert_job(
            &db,
            tester_id,
            "job-opt-v1-done",
            "succeeded",
            Some("lines-optimizer-v1"),
            false,
            1024,
            now - 30,
            None,
            Some(now + 1000),
            None,
            false,
        );

        // 5. Stub job.
        insert_job(
            &db,
            root_id,
            "job-stub-cancelled",
            "cancelled",
            Some("seed-stub-v1"),
            false,
            512,
            now - 40,
            None,
            Some(now + 1000),
            None,
            false,
        );

        // 6. NULL-driver jobs: sweep (with sweep_points), generation (with generation_runs), generation (bare).
        insert_job(
            &db,
            alice_id,
            "job-null-sweep",
            "succeeded",
            None,
            false,
            500,
            now - 50,
            None,
            Some(now + 1000),
            None,
            false,
        );
        db.execute(
            "INSERT INTO generation_runs(owner, job_id, execution_key, paused) VALUES (?1, 'job-null-sweep', 'k4', 0)",
            [alice_id],
        )
        .unwrap();
        db.execute(
            "INSERT INTO generation_sweep_points(owner, job_id, details) VALUES (?1, 'job-null-sweep', '{\"x\":2}')",
            [alice_id],
        )
        .unwrap();

        insert_job(
            &db,
            alice_id,
            "job-null-run",
            "failed",
            None,
            false,
            500,
            now - 55,
            None,
            Some(now + 1000),
            Some("seed_budget"),
            false,
        );
        db.execute(
            "INSERT INTO generation_runs(owner, job_id, execution_key, paused) VALUES (?1, 'job-null-run', 'k5', 0)",
            [alice_id],
        )
        .unwrap();

        insert_job(
            &db,
            alice_id,
            "job-null-bare",
            "cancelled",
            None,
            false,
            500,
            now - 60,
            None,
            Some(now + 1000),
            None,
            false,
        );

        // 7. Purged failed job: MUST be excluded from countsByKind, jobs, and recentFailures.
        insert_job(
            &db,
            alice_id,
            "job-purged-failed",
            "failed",
            Some("lines-generation-v1"),
            false,
            999,
            now,
            None,
            Some(now),
            Some("purged_only_reason"),
            true,
        );

        // 8. Additional 55 distinct failed reasons across generation_jobs (all 55 live so jobs > 50 too)
        //    plus additional expired-history failures to verify both jobs <= 50 and workers.recentFailures <= 50 caps.
        for i in 0..55_i64 {
            let reason = format!("reason_{i:02}");
            let ts = now - 1000 + i;
            insert_job(
                &db,
                tester_id,
                &format!("fail-live-{i:02}"),
                "failed",
                Some("lines-generation-v1"),
                false,
                128,
                ts,
                None,
                Some(now + 5000),
                Some(&reason),
                false,
            );
            if i % 2 == 1 {
                db.execute(
                    "INSERT INTO generation_expired_history
                     (owner, id, created_at, expires_at, state, snapshot_hash, seed_count, cursor, failure, provenance, game_id)
                     VALUES (?1, ?2, ?3, ?4, 'failed', 'snap', 10, 0, ?5, NULL, NULL)",
                    params![tester_id, format!("fail-exp-{i:02}"), ts, now - 10, reason],
                )
                .unwrap();
            }
        }
        // Add a second occurrence of `seed_budget` in expired history with newer created_at.
        db.execute(
            "INSERT INTO generation_expired_history
             (owner, id, created_at, expires_at, state, snapshot_hash, seed_count, cursor, failure, provenance, game_id)
             VALUES (?1, 'fail-exp-seed-budget', ?2, ?3, 'failed', 'snap', 10, 0, 'seed_budget', NULL, NULL)",
            params![alice_id, now - 1, now - 1],
        )
        .unwrap();

        // Budgets: current minute vs stale previous minute.
        let minute = now / 60;
        db.execute(
            "INSERT INTO generation_work_usage(owner, batches, minute) VALUES (?1, 12, ?2), (?3, 99, ?4)",
            params![alice_id, minute, tester_id, minute - 1],
        )
        .unwrap();
        db.execute(
            "INSERT INTO generation_input_usage(owner, submissions, minute) VALUES (?1, 5, ?2), (?3, 40, ?4)",
            params![alice_id, minute, tester_id, minute - 1],
        )
        .unwrap();
    }

    let reply = send(&router, get_ops(&root)).await;
    assert_eq!(reply.status, StatusCode::OK);
    let workers = &reply.json()["workers"];

    // Only 1 job has lease_until > now, even though 2 jobs have state == 'running'.
    assert_eq!(workers["workerSlots"]["active"], 1);
    assert_eq!(workers["workerSlots"]["cap"], 2);

    // Budgets only count current minute.
    assert_eq!(workers["budgets"]["workBatchesPerMinute"], 12);
    assert_eq!(workers["budgets"]["workBatchesCap"], 1024);
    assert_eq!(workers["budgets"]["inputSubmissionsPerMinute"], 5);
    assert_eq!(workers["budgets"]["inputSubmissionsCap"], 128);

    // Queue metrics: realActive = 3 (gen-running, gen-between-batches, sweep-paused), ephemeralActive = 1 (opt-v2-ephem).
    assert_eq!(workers["queue"]["realActive"], 3);
    assert_eq!(workers["queue"]["realCap"], 32);
    assert_eq!(workers["queue"]["realRowsCap"], 512);
    assert_eq!(workers["queue"]["ephemeralActive"], 1);
    assert_eq!(workers["queue"]["ephemeralCap"], 16);
    assert_eq!(workers["queue"]["ephemeralRetainedRows"], 1);
    assert_eq!(workers["queue"]["ephemeralRowsCap"], 128);
    assert_eq!(workers["queue"]["warmCheckpointsCap"], 8);

    // Classification counts (non-purged only):
    assert_eq!(workers["countsByKind"]["generation"]["running"], 2);
    assert_eq!(workers["countsByKind"]["generation"]["cancelled"], 1); // job-null-bare
    assert_eq!(workers["countsByKind"]["generation"]["failed"], 1 + 55); // job-null-run + 55 live failures
    assert_eq!(workers["countsByKind"]["sweep"]["paused"], 1);
    assert_eq!(workers["countsByKind"]["sweep"]["succeeded"], 1); // job-null-sweep
    assert_eq!(workers["countsByKind"]["optimizer"]["queued"], 1);
    assert_eq!(workers["countsByKind"]["optimizer"]["succeeded"], 1);
    assert_eq!(workers["countsByKind"]["stub"]["cancelled"], 1);

    // recentFailures capped to 50, newest first, excludes purged_only_reason, aggregates seed_budget across live+expired.
    let failures = workers["recentFailures"].as_array().unwrap();
    assert_eq!(failures.len(), 50);
    assert_eq!(failures[0]["reason"], "seed_budget");
    assert_eq!(failures[0]["count"], 2);
    assert_eq!(failures[0]["latestAt"], now - 1);
    assert!(
        !failures.iter().any(|f| f["reason"] == "purged_only_reason"),
        "purged failure must be excluded"
    );

    // jobs capped to 50, active-first ordering (running -> queued -> paused -> terminal), excludes purged.
    let jobs = workers["jobs"].as_array().unwrap();
    assert_eq!(jobs.len(), 50);
    assert_eq!(jobs[0]["id"], "job-gen-running");
    assert_eq!(jobs[0]["state"], "running");
    assert_eq!(jobs[0]["owner"], "alice");
    assert_eq!(jobs[0]["kind"], "generation");
    assert!(jobs[0]["ratePerSecond"].is_null());
    assert!(jobs[0]["rateUnit"].is_null());
    assert!(jobs[0]["lastHeartbeatAt"].is_null());

    assert_eq!(jobs[1]["id"], "job-gen-between-batches");
    assert_eq!(jobs[1]["state"], "running");

    assert_eq!(jobs[2]["id"], "job-opt-v2-ephem");
    assert_eq!(jobs[2]["state"], "queued");
    assert_eq!(jobs[2]["kind"], "optimizer");
    assert_eq!(jobs[2]["ephemeral"], true);

    assert_eq!(jobs[3]["id"], "job-sweep-paused");
    assert_eq!(jobs[3]["state"], "paused");
    assert_eq!(jobs[3]["kind"], "sweep");

    assert!(!jobs.iter().any(|j| j["id"] == "job-purged-failed"));
}

#[tokio::test]
async fn storage_quotas_bookmarks_leases_exports_reclaimable_games_and_ledger() {
    let site = site_with_root();
    site.auth.create_member("alice", PASSWORD).unwrap();
    site.auth.create_member("bob", PASSWORD).unwrap();
    site.auth.set_disabled("bob", true).unwrap();
    let router = site.router();
    let root = root_cookie(&site).await;
    let now = START as i64;

    {
        let db = raw_db(&site);
        let alice_id = account_id(&db, "alice");
        let tester_id = account_id(&db, MEMBER);

        // --- Jobs for alice ---
        // 1. Live real generation job with input(100) + result(200) + retained(7) + sweep(9) = 316 measured.
        insert_job(
            &db,
            alice_id,
            "alice-live",
            "succeeded",
            Some("lines-generation-v1"),
            false,
            10_000,
            now - 100,
            None,
            Some(now + 500),
            None,
            false,
        );
        db.execute(
            "INSERT INTO generation_runs(owner, job_id, execution_key, paused) VALUES (?1, 'alice-live', 'k', 0)",
            [alice_id],
        )
        .unwrap();
        db.execute(
            "INSERT INTO generation_artifacts(owner, job_id, kind, digest, bytes, expires_at)
             VALUES (?1, 'alice-live', 'input', 'd1', ?2, ?3), (?1, 'alice-live', 'result', 'd2', ?4, ?3)",
            params![alice_id, vec![b'a'; 100], now + 500, vec![b'b'; 200]],
        )
        .unwrap();
        db.execute(
            "INSERT INTO generation_sweep_points(owner, job_id, details) VALUES (?1, 'alice-live', '{\"k\":123}')",
            [alice_id],
        )
        .unwrap();

        // 2. Purged real job (reserved 5000, retained 7) STILL counts in realQuota.reservedBytes!
        //    Blocked by active read lease so it counts in deferredByLeaseJobs, NOT expiredJobs.
        insert_job(
            &db,
            alice_id,
            "alice-purged-leased",
            "cancelled",
            Some("lines-generation-v1"),
            false,
            5_000,
            now - 200,
            None,
            Some(now - 5),
            None,
            true,
        );
        db.execute(
            "INSERT INTO generation_read_leases(owner, job_id, lease_id, expires_at)
             VALUES (?1, 'alice-purged-leased', 'l-active', ?2), (?1, 'alice-purged-leased', 'l-stale', ?3)",
            params![alice_id, now + 60, now - 1],
        )
        .unwrap();

        // 3. Bookmarked expired job (reserved 4000, retained 7): protected, NOT reclaimable or deferred!
        insert_job(
            &db,
            alice_id,
            "alice-bookmarked",
            "succeeded",
            Some("lines-generation-v1"),
            false,
            4_000,
            now - 300,
            None,
            Some(now - 10),
            None,
            false,
        );
        db.execute(
            "INSERT INTO generation_bookmarks(owner, job_id) VALUES (?1, 'alice-bookmarked')",
            [alice_id],
        )
        .unwrap();

        // 4. Expired unbookmarked reclaimable job (reserved 2000, retained 7) with ONLY an expired read lease and expired artifact.
        insert_job(
            &db,
            alice_id,
            "alice-reclaimable",
            "cancelled",
            None, // NULL driver must still count as real!
            false,
            2_000,
            now - 400,
            None,
            Some(now - 10),
            None,
            false,
        );
        db.execute(
            "INSERT INTO generation_read_leases(owner, job_id, lease_id, expires_at)
             VALUES (?1, 'alice-reclaimable', 'l-expired', ?2)",
            params![alice_id, now - 1],
        )
        .unwrap();
        db.execute(
            "INSERT INTO generation_artifacts(owner, job_id, kind, digest, bytes, expires_at)
             VALUES (?1, 'alice-reclaimable', 'input', 'd3', ?2, ?3)",
            params![alice_id, vec![b'c'; 50], now - 1],
        )
        .unwrap();

        // 5. Expired unbookmarked job blocked by unexpired artifact (a.expires_at IS NULL) -> deferredByLeaseJobs!
        insert_job(
            &db,
            alice_id,
            "alice-artifact-guard",
            "cancelled",
            Some("lines-generation-v1"),
            false,
            1_500,
            now - 450,
            None,
            Some(now - 10),
            None,
            false,
        );
        db.execute(
            "INSERT INTO generation_artifacts(owner, job_id, kind, digest, bytes, expires_at)
             VALUES (?1, 'alice-artifact-guard', 'input', 'd4', ?2, NULL)",
            params![alice_id, vec![b'd'; 40]],
        )
        .unwrap();

        // 6. Ephemeral job (reserved 3333) + Stub job (reserved 7777).
        insert_job(
            &db,
            alice_id,
            "alice-ephem",
            "queued",
            Some("lines-optimizer-v2"),
            true,
            3_333,
            now - 50,
            None,
            None,
            None,
            false,
        );
        insert_job(
            &db,
            alice_id,
            "alice-stub",
            "queued",
            Some("seed-stub-v1"),
            false,
            7_777,
            now - 50,
            None,
            None,
            None,
            false,
        );

        // --- Artifact reservations & export packages for alice ---
        // Active preparing export (bytes = NULL, reservation = 400, expires_at > now).
        db.execute(
            "INSERT INTO artifact_reservations(owner, key, bytes, expires_at) VALUES (?1, 'res-prep', 400, ?2)",
            params![alice_id, now + 300],
        )
        .unwrap();
        db.execute(
            "INSERT INTO export_packages(owner, id, run, reservation_key, kind, input_digest, result_digest, state, bytes)
             VALUES (?1, 'exp-prep', 'alice-live', 'res-prep', 'development', 'd1', 'd2', 'preparing', NULL)",
            [alice_id],
        )
        .unwrap();

        // Active staged export (bytes = 500, reservation = 500, expires_at > now).
        db.execute(
            "INSERT INTO artifact_reservations(owner, key, bytes, expires_at) VALUES (?1, 'res-staged', 500, ?2)",
            params![alice_id, now + 300],
        )
        .unwrap();
        db.execute(
            "INSERT INTO export_packages(owner, id, run, reservation_key, kind, input_digest, result_digest, state, bytes)
             VALUES (?1, 'exp-staged', 'alice-live', 'res-staged', 'development', 'd1', 'd2', 'staged', ?2)",
            params![alice_id, vec![b'x'; 500]],
        )
        .unwrap();

        // Expired reservation HELD BY active reservation lease (bytes = 300, export released = 300).
        db.execute(
            "INSERT INTO artifact_reservations(owner, key, bytes, expires_at) VALUES (?1, 'res-leased', 300, ?2)",
            params![alice_id, now - 10],
        )
        .unwrap();
        db.execute(
            "INSERT INTO artifact_reservation_leases(owner, reservation_key, lease_id, expires_at)
             VALUES (?1, 'res-leased', 'rl-active', ?2), (?1, 'res-leased', 'rl-expired', ?3)",
            params![alice_id, now + 60, now - 1],
        )
        .unwrap();
        db.execute(
            "INSERT INTO export_packages(owner, id, run, reservation_key, kind, input_digest, result_digest, state, bytes, sha256, binding)
             VALUES (?1, 'exp-leased', 'alice-live', 'res-leased', 'verified', 'd1', 'd2', 'released', ?2, 'sha', 'bind')",
            params![alice_id, vec![b'y'; 300]],
        )
        .unwrap();

        // Revoked export on active reservation (reservation 250 counts in reservedBytes & activeExportReservations, NOT stagedExports/actualArtifactBytes).
        db.execute(
            "INSERT INTO artifact_reservations(owner, key, bytes, expires_at) VALUES (?1, 'res-revoked', 250, ?2)",
            params![alice_id, now + 300],
        )
        .unwrap();
        db.execute(
            "INSERT INTO export_packages(owner, id, run, reservation_key, kind, input_digest, result_digest, state, bytes)
             VALUES (?1, 'exp-revoked', 'alice-live', 'res-revoked', 'development', 'd1', 'd2', 'revoked', ?2)",
            params![alice_id, vec![b'z'; 250]],
        )
        .unwrap();

        // Expired unleased reservation (bytes = 1200) -> reclaimable!
        db.execute(
            "INSERT INTO artifact_reservations(owner, key, bytes, expires_at) VALUES (?1, 'res-expired', 1200, ?2)",
            params![alice_id, now - 5],
        )
        .unwrap();

        // --- Games ---
        // alice: 1 active private, 1 active public with public_changed_at, 1 active public with NULL public_changed_at, 1 archived public with public_changed_at.
        db.execute(
            "INSERT INTO workspace_games(id, owner_id, title, visibility, created_at, saved_at, public_changed_at, archived_at)
             VALUES
               ('g1', ?1, 'Private', 'private', ?3, ?3, NULL, NULL),
               ('g2', ?1, 'Public Live', 'public', ?3, ?3, ?3, NULL),
               ('g3', ?1, 'Public Null Changed', 'public', ?3, ?3, NULL, NULL),
               ('g4', ?1, 'Public Archived', 'public', ?3, ?3, ?3, ?3),
               ('g5', ?2, 'Tester Active', 'public', ?3, ?3, ?3, NULL)",
            params![alice_id, tester_id, now],
        )
        .unwrap();
    }

    let reply = send(&router, get_ops(&root)).await;
    assert_eq!(reply.status, StatusCode::OK);
    let storage = &reply.json()["storage"];

    // Real reserved = jobs(10000 + 5000 + 4000 + 2000 + 1500 = 22500) + reservations(400 + 500 + 300 + 250 + 1200 = 2650) = 25150.
    assert_eq!(storage["realQuota"]["reservedBytes"], 25_150);
    // Actual artifact bytes =
    //   artifacts (100 + 200 + 50 + 40 = 390)
    //   + retained (5 real jobs * 7 = 35)
    //   + sweep details (9)
    //   + active non-revoked exports (0 preparing + 500 staged + 300 released = 800)
    //   = 1234.
    assert_eq!(storage["realQuota"]["actualArtifactBytes"], 1_234);
    assert_eq!(storage["realQuota"]["capBytes"], 512 * 1024 * 1024);
    assert_eq!(storage["realQuota"]["ownerCapBytes"], 64 * 1024 * 1024);

    // Ephemeral quota = 3333 (stub 7777 excluded from both!).
    assert_eq!(storage["ephemeralQuota"]["reservedBytes"], 3_333);
    assert_eq!(storage["ephemeralQuota"]["capBytes"], 64 * 1024 * 1024);
    assert_eq!(storage["ephemeralQuota"]["ownerCapBytes"], 16 * 1024 * 1024);

    // Leases & exports.
    assert_eq!(storage["leases"]["activeReadLeases"], 1);
    assert_eq!(storage["leases"]["activeReservationLeases"], 1);
    assert_eq!(storage["leases"]["activeExportReservations"], 4); // res-prep, res-staged, res-leased, res-revoked
    assert_eq!(storage["leases"]["stagedExports"], 3); // exp-prep, exp-staged, exp-leased
    assert_eq!(storage["leases"]["stagedExportBytes"], 800);

    // Protected (bookmarked).
    assert_eq!(storage["protected"]["bookmarkedJobs"], 1);
    assert_eq!(storage["protected"]["bookmarkedBytes"], 4_000);

    // Reclaimable.
    assert_eq!(storage["reclaimable"]["expiredJobs"], 1); // alice-reclaimable
    assert_eq!(storage["reclaimable"]["expiredJobBytes"], 2_000);
    assert_eq!(storage["reclaimable"]["deferredByLeaseJobs"], 2); // alice-purged-leased + alice-artifact-guard
    assert_eq!(storage["reclaimable"]["expiredReservations"], 1); // res-expired
    assert_eq!(storage["reclaimable"]["expiredReservationBytes"], 1_200);

    // Games: active=4 (g1,g2,g3,g5), archived=1 (g4), publicActive=2 (g2,g5).
    assert_eq!(storage["games"]["active"], 4);
    assert_eq!(storage["games"]["archived"], 1);
    assert_eq!(storage["games"]["publicActive"], 2);

    // Accounts ordering: root first, then alphabetical (alice, bob, tester).
    let accounts = storage["accounts"].as_array().unwrap();
    let names: Vec<&str> = accounts
        .iter()
        .map(|a| a["username"].as_str().unwrap())
        .collect();
    assert_eq!(names, vec![ROOT, "alice", "bob", MEMBER]);

    let root_row = &accounts[0];
    assert_eq!(root_row["role"], "root");
    assert_eq!(root_row["liveSessions"], 1);

    let alice_row = &accounts[1];
    assert_eq!(alice_row["role"], "member");
    assert_eq!(alice_row["disabled"], false);
    assert_eq!(alice_row["activeGames"], 3);
    assert_eq!(alice_row["archivedGames"], 1);
    assert_eq!(alice_row["liveJobs"], 5); // non-purged, non-stub: live, bookmarked, reclaimable, artifact-guard, ephem
    assert_eq!(alice_row["activeJobs"], 1); // alice-ephem (expires_at IS NULL, non-stub)
    assert_eq!(alice_row["bookmarkedJobs"], 1);
    assert_eq!(alice_row["bookmarkedBytes"], 4_000);
    assert_eq!(alice_row["reservedBytes"], 25_150);
    assert_eq!(alice_row["actualArtifactBytes"], 1_234);
    assert_eq!(alice_row["ephemeralReservedBytes"], 3_333);
    assert_eq!(alice_row["activeLeases"], 2); // 1 read + 1 reservation
    assert_eq!(alice_row["reclaimableJobs"], 1);
    assert_eq!(alice_row["reclaimableBytes"], 3_200); // 2000 job + 1200 reservation

    let bob_row = &accounts[2];
    assert_eq!(bob_row["disabled"], true);
}

#[tokio::test]
async fn auth_sessions_rate_limit_caps_and_secret_redaction() {
    let site = site_with_root();
    site.auth.create_member("alice", PASSWORD).unwrap();
    let router = site.router();
    let root = root_cookie(&site).await;
    let alice_cookie = common::sign_in(router.clone(), "alice", PASSWORD).await;
    let root_token = root.split_once('=').unwrap().1.to_owned();
    let alice_token = alice_cookie.split_once('=').unwrap().1.to_owned();

    // Seed an empty-client live session and a stale session directly in SQLite.
    {
        let db = raw_db(&site);
        let alice_id = account_id(&db, "alice");
        db.execute(
            "INSERT INTO sessions(token_hash, account_id, created_at, last_seen_at, client)
             VALUES (?1, ?2, ?3, ?3, ''), (?4, ?2, ?5, ?5, '198.51.100.99')",
            params![
                vec![1u8; 32],
                alice_id,
                START as i64,
                vec![2u8; 32],
                (START as i64) - 50_000, // idle expired
            ],
        )
        .unwrap();
    }

    // 1. Known username failure (mixed case) + lockout (5 failures + 6th rate_limited).
    for _ in 0..5 {
        let r = send(
            &router,
            login_with_client("Tester", "wrong-pw", "198.51.100.1"),
        )
        .await;
        assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    }
    let locked_reply = send(
        &router,
        login_with_client("Tester", "wrong-pw", "198.51.100.1"),
    )
    .await;
    assert_eq!(locked_reply.status, StatusCode::TOO_MANY_REQUESTS);

    // 2. Unknown valid-format username & password-like unknown username.
    let sentinel_unknown = "ghost-user-sentinel";
    let sentinel_password_like = "P@ssw0rd!SuperSecret#2026";
    assert_eq!(
        send(
            &router,
            login_with_client(sentinel_unknown, "nope", "198.51.100.2")
        )
        .await
        .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(
            &router,
            login_with_client(sentinel_password_like, "nope", "198.51.100.3")
        )
        .await
        .status,
        StatusCode::UNAUTHORIZED
    );

    // 3. Password change failure (`incorrect_password`).
    let mut pw_req = authed(Request::post("/api/auth/password"), &alice_cookie)
        .header(CONTENT_TYPE, "application/json")
        .header("cf-connecting-ip", "198.51.100.4")
        .body(Body::from(
            json!({ "currentPassword": "wrong-current", "newPassword": "new-valid-password" })
                .to_string(),
        ))
        .unwrap();
    pw_req.extensions_mut().insert(ConnectInfo(SocketAddr::new(
        IpAddr::V4(Ipv4Addr::LOCALHOST),
        40001,
    )));
    let pw_reply = send(&router, pw_req).await;
    assert_eq!(pw_reply.status, StatusCode::FORBIDDEN);

    let reply = send(&router, get_ops(&root)).await;
    assert_eq!(reply.status, StatusCode::OK);
    let raw_json = std::str::from_utf8(&reply.body).unwrap();
    let lower_json = raw_json.to_ascii_lowercase();

    // Strict secret & unknown-username non-leakage assertions.
    for forbidden in [
        ROOT_PASSWORD,
        "wrong-pw",
        "wrong-current",
        "new-valid-password",
        "$argon2",
        "passwordhash",
        "tokenhash",
        &root_token,
        &alice_token,
        sentinel_unknown,
        sentinel_password_like,
        &sentinel_password_like.to_ascii_lowercase(),
    ] {
        assert!(
            !lower_json.contains(&forbidden.to_ascii_lowercase()),
            "ops payload leaked sensitive string {forbidden:?}"
        );
    }

    let auth = &reply.json()["auth"];
    // Active sessions: root + alice + empty-client alice = 3; staleSessions = 1 (not deleted!).
    assert_eq!(auth["activeSessions"], 3);
    assert_eq!(auth["staleSessions"], 1);
    assert_eq!(auth["idleTimeoutSeconds"], 43_200);
    assert_eq!(auth["absoluteTimeoutSeconds"], 604_800);
    let stale_in_db: i64 = raw_db(&site)
        .query_row("SELECT count(*) FROM sessions", [], |row| row.get(0))
        .unwrap();
    assert_eq!(stale_in_db, 4, "ops must not delete stale sessions");

    let sessions = auth["sessions"].as_array().unwrap();
    assert!(
        sessions
            .iter()
            .any(|s| s["username"] == "alice" && s["client"] == "unknown"),
        "empty sessions.client must normalize to 'unknown'"
    );

    // Rate limits check: tester username bucket is locked, unknown buckets are redacted.
    let rl = &auth["rateLimits"];
    assert_eq!(rl["windowSeconds"], 900);
    assert_eq!(rl["usernameLimit"], 5);
    assert_eq!(rl["addressLimit"], 20);
    let buckets = rl["activeBuckets"].as_array().unwrap();
    assert_eq!(buckets[0]["keyType"], "username");
    assert_eq!(buckets[0]["knownAccount"], true);
    assert_eq!(buckets[0]["username"], MEMBER);
    assert!(buckets[0]["address"].is_null());
    assert_eq!(buckets[0]["locked"], true);
    assert!(buckets[0]["retryAfterSeconds"].as_u64().unwrap() >= 1);

    let unknown_user_buckets: Vec<&Value> = buckets
        .iter()
        .filter(|b| b["keyType"] == "username" && b["knownAccount"] == false)
        .collect();
    assert_eq!(unknown_user_buckets.len(), 2);
    for b in unknown_user_buckets {
        assert!(b["username"].is_null());
        assert!(b["address"].is_null());
    }

    let addr_bucket = buckets
        .iter()
        .find(|b| b["keyType"] == "address" && b["address"] == "198.51.100.1")
        .expect("address bucket present");
    assert!(addr_bucket["knownAccount"].is_null());
    assert!(addr_bucket["username"].is_null());
    assert_eq!(addr_bucket["locked"], false);
    assert_eq!(addr_bucket["retryAfterSeconds"], 0);

    // Recent failures check (newest first: password_change -> unknown password-like -> unknown ghost -> rate_limited -> invalid_credentials...).
    let recent_failures = rl["recentFailures"].as_array().unwrap();
    assert_eq!(recent_failures[0]["scope"], "password_change");
    assert_eq!(recent_failures[0]["outcome"], "incorrect_password");
    assert_eq!(recent_failures[0]["knownAccount"], true);
    assert_eq!(recent_failures[0]["username"], "alice");
    assert_eq!(recent_failures[0]["client"], "198.51.100.4");

    assert_eq!(recent_failures[1]["scope"], "login");
    assert_eq!(recent_failures[1]["outcome"], "invalid_credentials");
    assert_eq!(recent_failures[1]["knownAccount"], false);
    assert!(recent_failures[1]["username"].is_null());

    assert_eq!(recent_failures[2]["scope"], "login");
    assert_eq!(recent_failures[2]["outcome"], "invalid_credentials");
    assert_eq!(recent_failures[2]["knownAccount"], false);
    assert!(recent_failures[2]["username"].is_null());

    assert_eq!(recent_failures[3]["scope"], "login");
    assert_eq!(recent_failures[3]["outcome"], "rate_limited");
    assert_eq!(recent_failures[3]["knownAccount"], true);
    assert_eq!(recent_failures[3]["username"], MEMBER);

    // 4. Cap test: drive > 100 activeBuckets (each distinct username + address = 2 buckets per login).
    for i in 10..65_u8 {
        let _ = send(
            &router,
            login_with_client(&format!("probe-{i}"), "bad", &format!("198.51.100.{i}")),
        )
        .await;
    }
    let capped = send(&router, get_ops(&root)).await.json();
    let rl_capped = &capped["auth"]["rateLimits"];
    assert_eq!(rl_capped["activeBuckets"].as_array().unwrap().len(), 100);
    assert!(rl_capped["activeBucketCount"].as_u64().unwrap() > 110);
    assert_eq!(rl_capped["lockedBucketCount"], 1);
    assert_eq!(rl_capped["recentFailures"].as_array().unwrap().len(), 50);
}

async fn http_call(
    address: SocketAddr,
    method: &str,
    path: &str,
    cookie: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let payload = body.map(|v| v.to_string()).unwrap_or_default();
    let mut stream = TcpStream::connect(address).await.unwrap();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {HOST_NAME}\r\nOrigin: {ORIGIN_VALUE}\r\nCookie: {cookie}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
        payload.len()
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut raw = String::new();
    stream.read_to_string(&mut raw).await.unwrap();
    let (headers, body) = raw.split_once("\r\n\r\n").unwrap();
    let status_code: u16 = headers
        .split_ascii_whitespace()
        .nth(1)
        .unwrap()
        .parse()
        .unwrap();
    let status = StatusCode::from_u16(status_code).unwrap();
    let json = serde_json::from_str(body)
        .unwrap_or_else(|_| panic!("expected JSON, got {body:?} (headers: {headers:?})"));
    (status, json)
}

#[tokio::test]
async fn live_worker_checkpoints_rates_heartbeats_and_concurrent_ops_no_deadlock() {
    let site = site_with_root().runs(2);
    let root = root_cookie(&site).await;
    let member = site.sign_in().await;
    let config = site.config();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (stop_tx, stop_rx) = oneshot::channel::<()>();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        config,
        async move {
            let _ = stop_rx.await;
        },
        Duration::from_secs(5),
    ));

    // Submit a real lines-generation-v1 job so the background worker executes `publish_cached`
    // (locking `checkpoints.0` -> `auth.db()`) and populates a warm checkpoint + rounds/s rate.
    let gen_id = "00000000000000000000000000000011";
    let gen_submission = json!({
        "version": 1,
        "driver": "lines-generation-v1",
        "owner": MEMBER,
        "id": gen_id,
        "draft": {
            "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
            "id": "demo", "modeId": "base",
            "modes": [{
                "id": "base", "symbols": ["A"], "strips": [["A"], ["A"], ["A"], ["A"], ["A"]],
                "lines": [{"id": "middle", "rows": [1,1,1,1,1]}],
                "awards": [{"symbolId": "A", "count": 5, "amount": ["2"], "quantize": "exact"}]
            }]
        },
        "plan": {
            "cap": "5000000",
            "exacts": [{
                "payout": "2000000",
                "probability": {"numerator": "1", "denominator": "1"},
                "minima": {"distinctSeeds": 2}
            }],
            "ranges": []
        },
        "settings": {
            "seedPrefix": vec![0; 24],
            "seedBudget": 2,
            "evidenceSeeds": 0,
            "enumerationLimit": 1,
            "maxRetained": 2
        }
    });
    let (status, admitted) = http_call(
        address,
        "POST",
        "/api/generation/jobs",
        &member,
        Some(gen_submission),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{admitted}");

    // Also submit a real lines-optimizer-v2 job so heartbeat & evals/s telemetry are populated.
    let opt_id = "00000000000000000000000000000012";
    let opt_draft: Value = serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/orchard-free-spins.json"
    ))
    .unwrap();
    let opt_submission = json!({
        "version": 1,
        "driver": "lines-optimizer-v2",
        "owner": MEMBER,
        "id": opt_id,
        "ephemeral": true,
        "draft": opt_draft,
        "settings": {
            "config": {
                "preset": "custom",
                "generations": 5,
                "populationSize": 6,
                "trainingRounds": 64,
                "holdoutRounds": 256,
                "holdoutTopK": 3
            },
            "maxSeconds": 60,
            "sampleSeed": vec![7u8; 32],
            "cap": "10000000",
            "targetRtp": "960000",
            "targetHitPpm": 350000,
            "priority": { "rtp": 85, "hit": 25, "edits": 10, "diversity": 10 },
            "awards": [
                { "symbolId": "cherry", "count": 3, "min": "500000", "max": "1500000", "increment": "500000" },
                { "symbolId": "seven", "count": 5, "min": "2000000", "max": "6000000", "increment": "500000" }
            ],
            "featureWeights": {
                "baseline": [
                    ["bell", 40], ["cherry", 16], ["diamond", 16],
                    ["lemon", 12], ["seven", 12], ["star", 4]
                ],
                "bounds": [
                    { "symbolId": "bell", "min": 4, "max": 60 },
                    { "symbolId": "star", "min": 1, "max": 12 }
                ]
            }
        }
    });
    let (opt_status, opt_admitted) = http_call(
        address,
        "POST",
        "/api/generation/jobs",
        &member,
        Some(opt_submission),
    )
    .await;
    assert_eq!(opt_status, StatusCode::ACCEPTED, "{opt_admitted}");

    // Hammer GET /api/admin/ops concurrently while the worker runs and publishes both jobs.
    let mut saw_opt_heartbeat = false;
    let mut saw_warm_checkpoint = false;
    let mut saw_opt_rate = false;

    let gen_path = format!("/api/generation/jobs/{gen_id}");
    let opt_path = format!("/api/generation/jobs/{opt_id}");

    tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            let (ops_res, gen_res, opt_res) = tokio::join!(
                http_call(address, "GET", OPS_PATH, &root, None),
                http_call(address, "GET", &gen_path, &member, None),
                http_call(address, "GET", &opt_path, &member, None),
            );
            assert_eq!(ops_res.0, StatusCode::OK);
            let ops = ops_res.1;
            if ops["workers"]["queue"]["warmCheckpoints"].as_u64().unwrap() >= 1 {
                saw_warm_checkpoint = true;
            }
            if let Some(jobs) = ops["workers"]["jobs"].as_array() {
                if let Some(opt_job) = jobs.iter().find(|j| j["id"] == opt_id) {
                    if opt_job["lastHeartbeatAt"].is_i64() {
                        saw_opt_heartbeat = true;
                    }
                    if opt_job["ratePerSecond"].is_u64() {
                        assert_eq!(opt_job["rateUnit"], "evals/s");
                        saw_opt_rate = true;
                    }
                }
                if let Some(gen_job) = jobs.iter().find(|j| j["id"] == gen_id)
                    && gen_job["ratePerSecond"].is_u64()
                {
                    assert_eq!(gen_job["rateUnit"], "rounds/s");
                }
            }
            if gen_res.1["state"] == "succeeded" && opt_res.1["state"] == "succeeded" {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("jobs and concurrent ops polling must finish without deadlocking");

    // Final ops check after completion.
    let (final_status, final_ops) = http_call(address, "GET", OPS_PATH, &root, None).await;
    assert_eq!(final_status, StatusCode::OK);
    if final_ops["workers"]["queue"]["warmCheckpoints"]
        .as_u64()
        .unwrap()
        >= 1
    {
        saw_warm_checkpoint = true;
    }
    if let Some(opt_job) = final_ops["workers"]["jobs"]
        .as_array()
        .unwrap()
        .iter()
        .find(|j| j["id"] == opt_id)
        && opt_job["ratePerSecond"].is_u64()
    {
        assert_eq!(opt_job["rateUnit"], "evals/s");
        saw_opt_rate = true;
    }
    assert!(
        saw_warm_checkpoint,
        "expected >= 1 warm checkpoint after real generation"
    );
    assert!(
        saw_opt_heartbeat,
        "expected optimizer-v2 heartbeat to appear in ops"
    );
    assert!(
        saw_opt_rate,
        "expected optimizer-v2 evals/s rate to appear in ops"
    );

    let _ = stop_tx.send(());
    assert!(server.await.unwrap().unwrap());
}
