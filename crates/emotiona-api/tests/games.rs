mod common;

use axum::{
    Router,
    body::Body,
    http::{
        Method, Request, StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE},
    },
};
use common::{MEMBER, PASSWORD, START, TestSite, authed, body_bytes, sign_in, site};
use emotiona_api::{Auth, Clock, Config, app};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::time::{Duration, UNIX_EPOCH};
use tower::ServiceExt;

const UNKNOWN: &str = "00000000-0000-4000-8000-000000000001";
const RUN: &str = "11111111-1111-4111-8111-111111111111";
const READER: &str = "reader";

async fn send(
    router: &Router,
    cookie: &str,
    method: Method,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let builder = authed(Request::builder().method(method).uri("/api/games"), cookie);
    let request = builder
        .header(CONTENT_TYPE, "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .unwrap();
    reply(router, request).await
}

async fn reply(router: &Router, request: Request<Body>) -> (StatusCode, Value) {
    let (parts, body) = router.clone().oneshot(request).await.unwrap().into_parts();
    assert_eq!(parts.headers[CACHE_CONTROL], "private, no-store");
    let bytes = body_bytes(body).await;
    let payload = serde_json::from_slice(&bytes).unwrap_or_else(|_| panic!("{bytes:?}"));
    (parts.status, payload)
}

struct Client {
    cookie: String,
    context: Value,
}

impl Client {
    async fn new(router: &Router, username: &str) -> Self {
        let cookie = sign_in(router.clone(), username, PASSWORD).await;
        let (status, payload) = send(router, &cookie, Method::GET, None).await;
        assert_eq!(status, StatusCode::OK, "{payload}");
        assert_eq!(payload["version"], 1);
        Self {
            cookie,
            context: payload["context"].clone(),
        }
    }

    async fn send(&self, router: &Router, operation: Value) -> (StatusCode, Value) {
        send(
            router,
            &self.cookie,
            Method::POST,
            Some(json!({"version": 1, "context": self.context, "operation": operation})),
        )
        .await
    }

    async fn ok(&self, router: &Router, operation: Value) -> Value {
        let (status, payload) = self.send(router, operation).await;
        assert_eq!(status, StatusCode::OK, "{payload}");
        payload
    }

    async fn create(&self, router: &Router, id: &str, title: &str, visibility: &str) -> String {
        self.ok(router, create(id, title, visibility)).await["gameId"]
            .as_str()
            .unwrap()
            .to_owned()
    }
}

fn create(id: &str, title: &str, visibility: &str) -> Value {
    json!({"type":"create","operationId":id,"title":title,"visibility":visibility})
}

fn draft(id: &str, game: &str, revision: u32, model: &str, draft: Value) -> Value {
    json!({
        "type":"saveDraft", "operationId":id, "gameId":game,
        "expectedContentRevision":revision, "model":model, "draft":draft
    })
}

fn visibility(id: &str, game: &str, revision: u32, content: u32, visibility: &str) -> Value {
    json!({
        "type":"setVisibility", "operationId":id, "gameId":game,
        "expectedVisibilityRevision":revision, "expectedContentRevision":content, "visibility":visibility
    })
}

fn raw(site: &TestSite) -> Connection {
    let db = Connection::open(site.data_dir().join("accounts.sqlite3")).unwrap();
    db.execute_batch("PRAGMA foreign_keys = ON").unwrap();
    db
}

/// Externally observable fixture for a run already verified by the server.
/// The checked write path that produces a row is tested inside the store.
fn completed(site: &TestSite, game: &str) {
    let mut db = raw(site);
    let tx = db.transaction().unwrap();
    tx.execute(
        r#"INSERT INTO workspace_runs VALUES
         (?1, ?2, 1, 'generated', NULL, 1, 1, 'pool', 'test-fingerprint',
          '{"seed":7}', '[]', '{"verified":true}', '{"retained":10}')"#,
        (game, RUN),
    )
    .unwrap();
    tx.execute(
        "UPDATE workspace_games SET content_revision = 2, public_revision = 1, public_changed_at = ?2
         WHERE id = ?1 AND visibility = 'public'",
        (game, i64::try_from(START).unwrap()),
    ).unwrap();
    tx.commit().unwrap();
}

fn code(response: &(StatusCode, Value)) -> &str {
    response.1["error"]["code"].as_str().unwrap()
}

#[tokio::test]
async fn creates_owned_game_and_reopens_the_same_id() {
    let site = site().without_static();
    let router = site.router();
    let cookie = site.sign_in().await;
    let (status, bootstrap) = send(&router, &cookie, Method::GET, None).await;
    assert_eq!(status, StatusCode::OK, "{bootstrap}");
    let context = &bootstrap["context"];
    let create = json!({
        "version": 1, "context": context,
        "operation": {"type": "create", "operationId": "create-1", "title": "Solar Ridge"}
    });
    let (status, saved) = send(&router, &cookie, Method::POST, Some(create)).await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    let id = &saved["gameId"];
    assert_eq!(saved["contentRevision"], 1);
    assert_eq!(saved["visibilityRevision"], 1);
    assert_eq!(saved["visibility"], "public");
    let open = json!({
        "version": 1, "context": context,
        "operation": {"type": "open", "gameId": id}
    });
    let (status, opened) = send(&router, &cookie, Method::POST, Some(open)).await;
    assert_eq!(status, StatusCode::OK, "{opened}");
    assert_eq!(opened["access"], "owner");
    assert_eq!(opened["gameId"], *id);
    assert_eq!(opened["title"], "Solar Ridge");
}

#[tokio::test]
async fn concurrent_writes_and_retries_preserve_the_latest_revision_across_restart() {
    let site = site().without_static();
    let router = site.router();
    let account = Client::new(&router, MEMBER).await;
    let another_tab = Client::new(&router, MEMBER).await;
    assert_eq!(another_tab.context, account.context);
    let create_request = create("create", "Same title", "private");
    let first = account.ok(&router, create_request.clone()).await;
    let game = first["gameId"].as_str().unwrap();
    assert_eq!(account.ok(&router, create_request.clone()).await, first);
    let second = account
        .create(&router, "second", "Same title", "private")
        .await;
    assert_ne!(game, second);
    assert!(
        game.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b'-')
    );
    assert_eq!(game.len(), 36);
    assert_eq!(game.as_bytes()[14], b'4');
    assert!(matches!(game.as_bytes()[19], b'8' | b'9' | b'a' | b'b'));

    let first_write = draft("first", game, 1, "solar-ridge", json!({"target":"-"}));
    let other_write = draft("other", game, 1, "solar-ridge", json!({"target":"."}));
    let (left, right) = tokio::join!(
        account.send(&router, first_write.clone()),
        another_tab.send(&router, other_write.clone())
    );
    let (won, acknowledged, lost) = if left.0 == StatusCode::OK {
        (first_write, left.1, right)
    } else {
        assert_eq!(right.0, StatusCode::OK);
        (other_write, right.1, left)
    };
    assert_eq!(
        (lost.0, code(&lost)),
        (StatusCode::CONFLICT, "game_revision_conflict")
    );
    assert_eq!(acknowledged["contentRevision"], 2);
    let latest = account
        .ok(
            &router,
            draft("latest", game, 2, "solar-ridge", json!({"target":"12."})),
        )
        .await;
    assert_eq!(latest["contentRevision"], 3);
    assert_eq!(account.ok(&router, won.clone()).await, acknowledged);
    assert_eq!(account.ok(&router, create_request).await, first);
    let changed_input = account
        .send(&router, draft("latest", game, 2, "solar-ridge", json!({})))
        .await;
    assert_eq!(code(&changed_input), "operation_id_reused");

    let auth = Auth::open(&site.data_dir())
        .unwrap()
        .with_clock(Clock::new(|| UNIX_EPOCH + Duration::from_secs(START)));
    let restarted = app(Config::new(auth));
    let detail = account
        .ok(&restarted, json!({"type":"detail","gameId":game}))
        .await;
    assert_eq!(detail["contentRevision"], 3);
    assert_eq!(
        detail["working"]["drafts"]["solar-ridge"],
        json!({"target":"12."})
    );
    assert_eq!(account.ok(&restarted, won).await, acknowledged);
    let scoped = account
        .ok(
            &restarted,
            json!({"type":"list","scope":"owned","search":"same TITLE","limit":1}),
        )
        .await;
    let next = account.ok(&restarted, json!({"type":"list","scope":"owned","search":"same TITLE","limit":1,"after":scoped["next"]})).await;
    assert_eq!(scoped["games"].as_array().unwrap().len(), 1);
    assert_eq!(next["games"].as_array().unwrap().len(), 1);
    assert_ne!(scoped["games"][0]["gameId"], next["games"][0]["gameId"]);
    assert!(next["next"].is_null());
}

#[tokio::test]
async fn credentials_origin_and_untrusted_identifiers_cannot_redirect_a_write() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    site.auth.create_root("root", PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;
    let root = Client::new(&router, "root").await;
    let game = owner.create(&router, "private", "Private", "private").await;
    let old_page = json!({"version":1,"context":owner.context,"operation":create("from-old-tab","Old","public")});
    let switched = send(
        &router,
        &reader.cookie,
        Method::POST,
        Some(old_page.clone()),
    )
    .await;
    assert_eq!(
        (switched.0, code(&switched)),
        (StatusCode::CONFLICT, "account_context_changed")
    );
    assert!(
        reader
            .ok(&router, json!({"type":"list","scope":"owned"}))
            .await["games"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    let absent = root
        .send(&router, json!({"type":"detail","gameId":UNKNOWN}))
        .await;
    assert_eq!(absent.0, StatusCode::NOT_FOUND);
    assert_eq!(
        root.send(&router, json!({"type":"detail","gameId":game}))
            .await,
        absent
    );
    assert_eq!(
        reader
            .send(&router, draft("steal", &game, 1, "solar-ridge", json!({})))
            .await,
        absent
    );
    assert_eq!(
        send(&router, "", Method::POST, Some(old_page.clone()))
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    let origin = Request::post("/api/games")
        .header("host", common::HOST_NAME)
        .header("origin", "https://foreign.test")
        .header("cookie", &owner.cookie)
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(old_page.to_string()))
        .unwrap();
    assert_eq!(code(&reply(&router, origin).await), "forbidden_origin");
    site.auth.revoke_sessions(MEMBER).unwrap();
    assert_eq!(
        send(&router, &owner.cookie, Method::POST, Some(old_page))
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );

    let new_owner = Client::new(&router, MEMBER).await;
    assert_eq!(new_owner.context, owner.context);
    let mut client_id = create("client-id", "Bad", "public");
    client_id["gameId"] = json!(game);
    let known = new_owner.send(&router, client_id.clone()).await;
    client_id["gameId"] = json!(UNKNOWN);
    assert_eq!(known.0, StatusCode::BAD_REQUEST);
    assert_eq!(known, new_owner.send(&router, client_id).await);
    for input in [
        json!({"type":"create","operationId":"bad","title":"Bad"}),
        json!({"type":"copyRun","operationId":"bad","gameId":game,"runId":RUN}),
    ] {
        for field in ["destinationGameId", "id"] {
            let mut known = input.clone();
            known[field] = json!(game);
            let mut unknown = input.clone();
            unknown[field] = json!(UNKNOWN);
            let known = new_owner.send(&router, known).await;
            assert_eq!(
                (known.0, code(&known)),
                (StatusCode::BAD_REQUEST, "invalid_game_request")
            );
            assert_eq!(known, new_owner.send(&router, unknown).await);
        }
    }
    assert_eq!(
        new_owner
            .ok(&router, json!({"type":"detail","gameId":game}))
            .await["contentRevision"],
        1
    );
}

#[tokio::test]
async fn public_pages_ignore_drafts_and_recheck_visibility_and_reader_status() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;
    let public = owner
        .create(&router, "published", "Published one", "public")
        .await;
    let other = owner
        .create(&router, "other", "Published two", "public")
        .await;
    let empty = owner.create(&router, "empty", "Empty", "public").await;
    let private = owner.create(&router, "private", "Private", "private").await;
    let reader_game = reader.create(&router, "own", "Own", "public").await;
    for game in [&public, &other, &reader_game] {
        completed(&site, game);
    }
    let catalogue = json!({"type":"list","scope":"public","search":"TESTER","limit":1});
    let before = reader.ok(&router, catalogue.clone()).await;
    let next_request =
        json!({"type":"list","scope":"public","search":"TESTER","limit":1,"after":before["next"]});
    let next = reader.ok(&router, next_request.clone()).await;
    let all = reader
        .ok(&router, json!({"type":"list","scope":"public"}))
        .await;
    assert_eq!(all["games"].as_array().unwrap().len(), 2);
    assert_ne!(before["games"][0]["gameId"], next["games"][0]["gameId"]);
    assert!(next["next"].is_null());

    let details = json!({"type":"detail","gameId":public});
    let old_detail = reader.ok(&router, details.clone()).await;
    assert_eq!(
        old_detail,
        json!({
            "access":"public", "owner":MEMBER, "title":"Published one","gameId":public,
            "publicChangedAt":START, "publicRevision":1, "lastOpenedAt":null,"readerRunId":null
        })
    );
    let hidden = reader
        .send(&router, json!({"type":"detail","gameId":UNKNOWN}))
        .await;
    assert_eq!(
        reader
            .send(&router, json!({"type":"detail","gameId":empty}))
            .await,
        hidden
    );
    assert_eq!(
        reader
            .send(&router, json!({"type":"detail","gameId":private}))
            .await,
        hidden
    );
    site.advance(2);
    owner
        .ok(
            &router,
            draft(
                "secret",
                &public,
                2,
                "solar-ridge",
                json!({"seed":"private-draft"}),
            ),
        )
        .await;
    assert_eq!(reader.ok(&router, catalogue.clone()).await, before);
    assert_eq!(reader.ok(&router, next_request).await, next);
    assert_eq!(reader.ok(&router, details.clone()).await, old_detail);
    let opened = reader
        .ok(&router, json!({"type":"open","gameId":public}))
        .await;
    assert_eq!(opened["lastOpenedAt"], START + 2);
    site.advance(3);
    reader
        .ok(
            &router,
            json!({"type":"position","gameId":public,"selectedRunId":RUN}),
        )
        .await;
    let viewed = reader.ok(&router, details.clone()).await;
    assert_eq!(viewed["readerRunId"], RUN);
    assert_eq!(viewed["lastOpenedAt"], START + 2);
    assert_eq!(
        owner.ok(&router, details.clone()).await["contentRevision"],
        3
    );
    let run = reader
        .ok(&router, json!({"type":"run","gameId":public,"runId":RUN}))
        .await;
    assert_eq!(run["spec"], json!({"seed":7}));
    assert_eq!(run["summary"], json!({"retained":10}));
    assert_eq!(run["revision"], 1);
    let page = reader
        .ok(&router, json!({"type":"runs","gameId":public}))
        .await;
    assert_eq!(page["runs"][0]["runId"], RUN);
    assert!(page["runs"][0].get("spec").is_none());

    site.auth.set_disabled(MEMBER, true).unwrap();
    assert_eq!(
        owner.send(&router, details.clone()).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(reader.ok(&router, details.clone()).await, viewed);
    let copy = json!({"type":"copyRun","gameId":public,"runId":RUN,"operationId":"copy"});
    assert_eq!(
        code(&reader.send(&router, copy.clone()).await),
        "game_copy_unavailable"
    );
    assert_eq!(
        reader
            .send(&router, json!({"type":"detail","gameId":private}))
            .await,
        hidden
    );
    site.auth.set_disabled(MEMBER, false).unwrap();
    let owner = Client::new(&router, MEMBER).await;
    assert_eq!(
        owner.ok(&router, details.clone()).await["working"]["drafts"]["solar-ridge"],
        json!({"seed":"private-draft"})
    );
    let make_private = visibility("hide", &public, 1, 1, "private");
    let (racing, change) = tokio::join!(
        reader.send(&router, details.clone()),
        owner.send(&router, make_private)
    );
    assert!(racing == hidden || racing.1 == viewed);
    assert_eq!(change.0, StatusCode::OK);
    assert_eq!(change.1["visibilityRevision"], 2);
    assert_eq!(reader.send(&router, details.clone()).await, hidden);
    assert_eq!(reader.send(&router, copy.clone()).await, hidden);
    assert_eq!(
        reader
            .send(&router, json!({"type":"run","gameId":public,"runId":RUN}))
            .await,
        hidden
    );
    let stale_visibility = owner
        .send(&router, visibility("old-audience", &public, 1, 3, "public"))
        .await;
    assert_eq!(code(&stale_visibility), "game_audience_changed");
    assert_eq!(
        stale_visibility.1["error"]["audience"],
        json!({"visibility":"private","visibilityRevision":2})
    );
    let after_visibility_change = owner
        .ok(
            &router,
            draft(
                "private-draft",
                &public,
                3,
                "solar-ridge",
                json!({"seed":"-."}),
            ),
        )
        .await;
    assert_eq!(after_visibility_change["contentRevision"], 4);
    let stale_publish = owner
        .send(&router, visibility("show", &public, 2, 3, "public"))
        .await;
    assert_eq!(code(&stale_publish), "game_revision_conflict");
    owner
        .ok(&router, visibility("show", &public, 2, 4, "public"))
        .await;
    assert_eq!(
        reader.ok(&router, details.clone()).await["publicRevision"],
        2
    );
    site.auth.set_disabled(READER, true).unwrap();
    assert_eq!(
        reader.send(&router, copy.clone()).await.0,
        StatusCode::UNAUTHORIZED
    );
    site.auth.set_disabled(READER, false).unwrap();
    assert_eq!(
        reader.send(&router, details.clone()).await.0,
        StatusCode::UNAUTHORIZED
    );
    let reader = Client::new(&router, READER).await;
    assert_eq!(reader.ok(&router, details).await["readerRunId"], RUN);
    assert_eq!(
        code(&reader.send(&router, copy).await),
        "game_copy_unavailable"
    );
}

#[tokio::test]
async fn recents_follow_successful_open_order_and_filter_hidden_games_before_limiting() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;
    let mut games = Vec::new();
    for id in ["first", "second", "third", "fourth"] {
        let game = owner.create(&router, id, id, "public").await;
        completed(&site, &game);
        reader
            .ok(&router, json!({"type":"open","gameId":game}))
            .await;
        games.push(game);
    }
    reader
        .ok(&router, json!({"type":"open","gameId":games[0]}))
        .await;
    let ordered = |response: Value| {
        response["games"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row["gameId"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    let recent = json!({"type":"recent"});
    assert_eq!(
        ordered(reader.ok(&router, recent.clone()).await),
        [games[0].clone(), games[3].clone(), games[2].clone()]
    );
    owner
        .ok(&router, visibility("hide", &games[3], 1, 2, "private"))
        .await;
    owner
        .ok(
            &router,
            draft(
                "saved-without-open",
                &games[1],
                2,
                "solar-ridge",
                json!({"x":"1."}),
            ),
        )
        .await;
    reader
        .ok(
            &router,
            json!({"type":"position","gameId":games[1],"selectedRunId":RUN}),
        )
        .await;
    assert_eq!(
        ordered(reader.ok(&router, recent.clone()).await),
        [games[0].clone(), games[2].clone(), games[1].clone()]
    );
    assert!(ordered(owner.ok(&router, recent).await).is_empty());
}

#[tokio::test]
async fn strict_requests_and_storage_bounds_reject_without_erasing_previous_work() {
    const DRAFT_CAP: usize = 16 * 1024;
    const BODY_CAP: usize = 64 * 1024;
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let game = owner
        .create(&router, "create", &"x".repeat(512), "private")
        .await;
    for operation in [
        create("long-title", &"x".repeat(513), "private"),
        create("blank-title", "\u{feff} ", "private"),
        json!({"type":"recent","unexpected":true}),
        json!({"type":"list","scope":"owned","limit":21}),
        json!({"type":"appendRun","gameId":game,"verified":true}),
        json!({"type":"setSelection","operationId":"select","gameId":game,
               "expectedContentRevision":1,"activeModel":"solar-ridge","view":"run"}),
    ] {
        let response = owner.send(&router, operation).await;
        assert_eq!(
            (response.0, code(&response)),
            (StatusCode::BAD_REQUEST, "invalid_game_request")
        );
    }
    let context = owner.context.as_str().unwrap();
    let raw_request = |body: String| {
        authed(Request::post("/api/games"), &owner.cookie)
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(body))
            .unwrap()
    };
    let duplicate = format!(
        r#"{{"version":1,"context":"{context}","operation":{{"type":"recent","type":"recent"}}}}"#
    );
    assert_eq!(
        code(&reply(&router, raw_request(duplicate)).await),
        "malformed_json"
    );
    let mut padded =
        format!(r#"{{"version":1,"context":"{context}","operation":{{"type":"recent"}}}}"#);
    padded.push_str(&" ".repeat(BODY_CAP - padded.len()));
    assert_eq!(
        reply(&router, raw_request(padded.clone())).await.0,
        StatusCode::OK
    );
    padded.push(' ');
    let oversized = reply(&router, raw_request(padded)).await;
    assert_eq!(
        (oversized.0, code(&oversized)),
        (StatusCode::PAYLOAD_TOO_LARGE, "request_too_large")
    );
    let oversized = owner
        .send(
            &router,
            draft(
                "large",
                &game,
                1,
                "solar-ridge",
                json!({"x":"a".repeat(DRAFT_CAP - 7)}),
            ),
        )
        .await;
    assert_eq!(
        (oversized.0, code(&oversized)),
        (StatusCode::UNPROCESSABLE_ENTITY, "game_storage_limit")
    );
    let max = json!({"x":"a".repeat(DRAFT_CAP - 8)});
    for i in 1..=8 {
        owner
            .ok(
                &router,
                draft(
                    &format!("save-{i}"),
                    &game,
                    i,
                    &format!("model-{i}"),
                    max.clone(),
                ),
            )
            .await;
    }
    let overflow = owner
        .send(&router, draft("overflow", &game, 9, "model-9", json!({})))
        .await;
    assert_eq!(
        (overflow.0, code(&overflow)),
        (StatusCode::UNPROCESSABLE_ENTITY, "game_storage_limit")
    );
    let invalid_run = owner
        .send(
            &router,
            json!({
                "type":"setSelection","operationId":"invalid-run","gameId":game,
                "expectedContentRevision":9,"activeModel":"model-2","view":"run","selectedRunId":RUN
            }),
        )
        .await;
    assert_eq!(invalid_run.0, StatusCode::NOT_FOUND);
    let trigger = "CREATE TRIGGER fail_receipt BEFORE INSERT ON workspace_operations
                   WHEN NEW.operation_id = 'failure'
                   BEGIN SELECT RAISE(ABORT, 'test disk failure'); END;";
    raw(&site).execute_batch(trigger).unwrap();
    let request = draft("failure", &game, 9, "model-1", json!({"x":"lost"}));
    assert_eq!(
        owner.send(&router, request.clone()).await.0,
        StatusCode::INTERNAL_SERVER_ERROR
    );
    let reopened = owner
        .ok(&router, json!({"type":"detail","gameId":game}))
        .await;
    assert_eq!(reopened["contentRevision"], 9);
    assert_eq!(reopened["working"]["drafts"].as_object().unwrap().len(), 8);
    assert_eq!(reopened["working"]["drafts"]["model-1"], max);
    raw(&site)
        .execute_batch("DROP TRIGGER fail_receipt")
        .unwrap();
    assert_eq!(owner.ok(&router, request).await["contentRevision"], 10);
    let selection = json!({
        "type":"setSelection","operationId":"select","gameId":game,
        "expectedContentRevision":10,"activeModel":"model-2","view":"targets"
    });
    assert_eq!(owner.ok(&router, selection).await["contentRevision"], 11);
    let detail = owner
        .ok(&router, json!({"type":"detail","gameId":game}))
        .await;
    assert_eq!(detail["working"]["activeModel"], "model-2");
    assert_eq!(detail["working"]["drafts"]["model-2"], max);
    assert_eq!(detail["working"]["drafts"]["model-1"], json!({"x":"lost"}));
}

#[test]
fn workspace_version_checks_preserve_account_version_and_existing_records() {
    let site = site().without_static();
    let db = raw(&site);
    let schema_version = || {
        db.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
            .unwrap()
    };
    let account_version = schema_version();
    for _ in 0..2 {
        assert!(
            Auth::open(&site.data_dir())
                .unwrap()
                .account(MEMBER)
                .is_ok()
        );
        assert_eq!(schema_version(), account_version);
    }
    db.execute("UPDATE workspace_schema SET version = 999", [])
        .unwrap();
    let error = Auth::open(&site.data_dir()).unwrap_err();
    assert!(error.to_string().contains("unsupported workspace version"));
    assert_eq!(schema_version(), account_version);
    assert!(site.auth.account(MEMBER).is_ok());
}

#[tokio::test]
async fn the_game_limit_rejects_a_new_game_without_replacing_any_existing_game() {
    const EXISTING: &str = "00000000-0000-4000-8000-000000000001";
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let db = raw(&site);
    db.execute(
        "WITH RECURSIVE fixture(n) AS (
             VALUES(1) UNION ALL SELECT n + 1 FROM fixture WHERE n < 4095
         )
         INSERT INTO workspace_games (id, owner_id, title, visibility, created_at, saved_at)
         SELECT printf('00000000-0000-4000-8000-%012d', n), a.id, 'Existing', 'private', 1, 1
         FROM fixture CROSS JOIN accounts a WHERE a.username = ?1",
        [MEMBER],
    )
    .unwrap();
    db.execute(
        "INSERT INTO workspace_working (game_id, active_model, view)
         SELECT id, 'solar-ridge', 'targets' FROM workspace_games",
        [],
    )
    .unwrap();

    let last = owner
        .create(&router, "last-allowed", "Last allowed", "private")
        .await;
    let rejected = owner
        .send(&router, create("overflow", "Overflow", "private"))
        .await;
    assert_eq!(
        (rejected.0, code(&rejected)),
        (StatusCode::UNPROCESSABLE_ENTITY, "game_storage_limit")
    );
    let count: i64 = db
        .query_row("SELECT count(*) FROM workspace_games", [], |row| row.get(0))
        .unwrap();
    assert_eq!(count, 4_096);
    assert_eq!(
        owner
            .ok(&router, json!({"type":"detail","gameId":EXISTING}))
            .await["title"],
        "Existing"
    );
    assert_eq!(
        owner
            .ok(&router, json!({"type":"detail","gameId":last}))
            .await["title"],
        "Last allowed"
    );
}
