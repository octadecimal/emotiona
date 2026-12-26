use crate::common;

use axum::{
    Router,
    body::Body,
    http::{
        Method, Request, StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE, RETRY_AFTER},
    },
};
use common::{MEMBER, PASSWORD, START, TestSite, authed, body_bytes, sign_in, site};
use emotiona_api::{Auth, Clock, Config, RunGate, app};
use rusqlite::Connection;
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
    time::{Duration, UNIX_EPOCH},
};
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

    async fn v1(&self, router: &Router, path: &str, request: Value) -> Value {
        let request = authed(Request::post(path), &self.cookie)
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(request.to_string()))
            .unwrap();
        let (parts, body) = router.clone().oneshot(request).await.unwrap().into_parts();
        let payload: Value = serde_json::from_slice(&body_bytes(body).await).unwrap();
        assert_eq!(parts.status, StatusCode::OK, "{payload}");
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

fn solar(budget: u32) -> Value {
    json!({
        "seed":48291,"poolSize":100000,"budget":budget,"rtpPercent":96,"hitPercent":30,
        "volatility":"medium","quotas":{"mode":"fitted"},
        "thresholds":[0.776,0.87,0.931,0.969,0.986,0.995,0.9986,0.9997,1]
    })
}

fn append(game: &str, run: &str, operation: &str, revision: i64, spec: Value) -> Value {
    json!({
        "type":"appendRun", "operationId":operation, "gameId":game, "runId":run,
        "expectedContentRevision":revision, "expectedAudience":{"visibility":"public","visibilityRevision":1},
        "origin":"generated", "spec":spec
    })
}

#[tokio::test]
async fn verified_append_commits_run_and_selection() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let game = owner.create(&router, "create", "Practice", "public").await;
    let operation = append(&game, RUN, "append", 1, solar(90_000));
    let receipt = owner.ok(&router, operation.clone()).await;
    assert_eq!(receipt["contentRevision"], 2);
    assert_eq!(owner.ok(&router, operation).await, receipt);
    let saved = owner
        .ok(
            &router,
            json!({"type":"run","gameId":game,"runId":RUN,"expectedRevision":2}),
        )
        .await;
    assert_eq!(saved["kind"], "diagnostic");
    assert_eq!(saved["availability"], "available");
    assert_eq!(saved["run"]["checks"]["poolSize"], false);
    let detail = owner
        .ok(&router, json!({"type":"detail","gameId":game}))
        .await;
    assert_eq!(detail["working"]["selectedRunId"], RUN);
}

#[tokio::test]
async fn restores_symbol_inputs_and_edits_alongside_fixed_runs() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let game = owner
        .create(&router, "create-mixed", "Mixed", "public")
        .await;
    owner
        .ok(&router, append(&game, RUN, "fixed", 1, solar(90_000)))
        .await;
    let examples: Vec<Value> = serde_json::from_str(include_str!(
        "../../../../../docs/emotiona/symbol-model/v2/examples.json"
    ))
    .unwrap();
    let example = |name: &str| {
        examples
            .iter()
            .find(|example| example["name"] == name)
            .unwrap()
    };
    let vector = example("complete-with-later-discards");
    let spec = &vector["request"]["body"];
    let symbol_run = "22222222-2222-4222-8222-222222222222";
    owner
        .ok(
            &router,
            json!({
                "type":"appendRun","model":"symbols","origin":"generated","spec":spec,
                "runId":symbol_run,"gameId":game,"operationId":"symbol","expectedContentRevision":2,
                "expectedAudience":{"visibility":"public","visibilityRevision":1}
            }),
        )
        .await;
    let detail = owner
        .ok(&router, json!({"type":"detail","gameId":game}))
        .await;
    assert_eq!(detail["working"]["activeModel"], "symbols");
    let saved = owner.ok(&router, load(&game, symbol_run, 3)).await;
    assert_eq!(saved["availability"], "available");
    assert_eq!(saved["model"], "symbols");
    assert_eq!(saved["spec"], *spec);
    assert_eq!(saved["run"], vector["response"]["body"]);
    let fixed = owner.ok(&router, load(&game, RUN, 3)).await;
    assert_eq!(fixed["schemaVersion"], 1);
    assert_eq!(fixed["availability"], "available");

    let swap = example("same-key-swap");
    let swaps = &swap["request"]["body"]["swaps"];
    let audience = json!({"visibility":"public","visibilityRevision":1});
    owner.ok(&router, json!({
        "type":"replaceSwaps","model":"symbols","swaps":swaps,"runId":symbol_run,
        "gameId":game,"operationId":"symbol-swap","expectedContentRevision":3,"expectedAudience":audience
    })).await;
    let edited = owner.ok(&router, load(&game, symbol_run, 4)).await;
    assert_eq!(edited["swaps"], *swaps);
    assert_eq!(
        edited["fingerprint"],
        swap["response"]["body"]["fingerprint"]
    );
    assert_eq!(edited["run"], saved["run"]);

    let variant = example("variant-run-with-frozen-basis");
    let variant_spec = &variant["request"]["body"];
    let variant_run = "33333333-3333-4333-8333-333333333333";
    owner.ok(&router, json!({
        "type":"appendRun","model":"symbols","origin":"variant","spec":variant_spec,
        "runId":variant_run,"sourceRunId":symbol_run,"gameId":game,"operationId":"symbol-variant",
        "expectedContentRevision":4,"expectedAudience":audience
    })).await;
    let unsupported_draft = json!({"version":23,"raw":"future symbol fields"});
    owner
        .ok(
            &router,
            draft(
                "future-draft",
                &game,
                5,
                "symbols",
                unsupported_draft.clone(),
            ),
        )
        .await;

    site.auth.create_member(READER, PASSWORD).unwrap();
    let reader = Client::new(&router, READER).await;
    let public = reader
        .ok(&router, json!({"type":"open","gameId":game}))
        .await;
    assert_eq!(public["publicRevision"], 4);
    assert!(public.get("working").is_none());
    let public_variant = reader.ok(&router, load(&game, variant_run, 4)).await;
    assert_eq!(public_variant["sourceRunId"], symbol_run);
    assert_eq!(public_variant["spec"], *variant_spec);
    assert_eq!(public_variant["run"], variant["response"]["body"]);
    let public_copy = reader.ok(&router, json!({
        "type":"copyRun","gameId":game,"runId":symbol_run,"expectedRevision":4,"operationId":"copy-edited"
    })).await;
    let copy_id = public_copy["gameId"].as_str().unwrap();
    let copy = reader
        .ok(&router, json!({"type":"detail","gameId":copy_id}))
        .await;
    assert_eq!(copy["working"]["activeModel"], "symbols");
    assert_eq!(copy["working"]["drafts"], json!({}));
    let copy_run_id = copy["working"]["selectedRunId"].as_str().unwrap();
    assert_ne!(copy_run_id, symbol_run);

    owner
        .ok(&router, visibility("private", &game, 1, 6, "private"))
        .await;
    let revoked = reader.send(&router, load(&game, variant_run, 4)).await;
    assert_eq!(revoked.0, StatusCode::NOT_FOUND);
    let copied = reader.ok(&router, load(copy_id, copy_run_id, 2)).await;
    assert_eq!(copied["swaps"], *swaps);
    assert_eq!(copied["spec"], *spec);
    assert_eq!(copied["sourceRunId"], Value::Null);

    owner
        .ok(
            &router,
            json!({
                "type":"replaceSwaps","model":"symbols","swaps":[],"runId":symbol_run,
                "gameId":game,"operationId":"symbol-undo","expectedContentRevision":6,
                "expectedAudience":{"visibility":"private","visibilityRevision":2}
            }),
        )
        .await;
    let undone = owner.ok(&router, load(&game, symbol_run, 7)).await;
    assert_eq!(undone["swaps"], json!([]));
    assert_eq!(undone["fingerprint"], saved["fingerprint"]);
    let recovery = owner.ok(&router, json!({
        "type":"copyConflict","gameId":game,"operationId":"recover-mixed","baseContentRevision":6,
        "changes":[{"type":"saveDraft","model":"solar-ridge","draft":{"raw":"27."}}]
    })).await;
    let recovered_id = recovery["gameId"].as_str().unwrap();
    let recovered = owner
        .ok(&router, json!({"type":"detail","gameId":recovered_id}))
        .await;
    assert_eq!(recovered["visibility"], "private");
    assert_eq!(recovered["working"]["drafts"]["symbols"], unsupported_draft);
    let page = owner
        .ok(&router, json!({"type":"runs","gameId":recovered_id}))
        .await;
    let entries = page["runs"].as_array().unwrap();
    assert_eq!(entries.len(), 3);
    assert_eq!(entries[0]["schemaVersion"], 1);
    assert_eq!(entries[1]["summary"]["swapCount"], 1);
    assert_eq!(entries[2]["sourceRunId"], entries[1]["runId"]);

    raw(&site)
        .execute(
            "UPDATE workspace_runs SET schema_version = 23 WHERE game_id = ?1 AND id = ?2",
            (&game, variant_run),
        )
        .unwrap();
    owner
        .ok(
            &router,
            draft(
                "update-fixed-draft",
                &game,
                7,
                "solar-ridge",
                json!({"raw":"12."}),
            ),
        )
        .await;
    let page = owner
        .ok(&router, json!({"type":"runs","gameId":game}))
        .await;
    assert_eq!(page["runs"][2]["schemaVersion"], 23);
    assert_eq!(
        owner.ok(&router, load(&game, variant_run, 8)).await["availability"],
        "unavailable"
    );
    assert_eq!(
        owner.ok(&router, load(&game, symbol_run, 8)).await["spec"],
        *spec
    );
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
        json!({"type":"copyRun","operationId":"bad","gameId":game,"runId":RUN,"expectedRevision":1}),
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
    assert_eq!(run["availability"], "unavailable");
    assert!(run.get("spec").is_none());
    assert_eq!(run["revision"], 1);
    let page = reader
        .ok(&router, json!({"type":"runs","gameId":public}))
        .await;
    assert_eq!(page["runs"][0]["runId"], RUN);
    assert_eq!(page["runs"][0]["summary"], json!({"retained":10}));
    assert!(page["runs"][0].get("spec").is_none());

    site.auth.set_disabled(MEMBER, true).unwrap();
    assert_eq!(
        owner.send(&router, details.clone()).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(reader.ok(&router, details.clone()).await, viewed);
    let mut copy = json!({"type":"copyRun","gameId":public,"runId":RUN,"operationId":"copy","expectedRevision":1});
    assert_eq!(
        code(&reader.send(&router, copy.clone()).await),
        "game_run_unavailable"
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
    copy["expectedRevision"] = json!(2);
    assert_eq!(
        code(&reader.send(&router, copy).await),
        "game_run_unavailable"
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

const TIGHT: &str = "22222222-2222-4222-8222-222222222222";
const VARIANT: &str = "33333333-3333-4333-8333-333333333333";
const REPLAY: &str = "44444444-4444-4444-8444-444444444444";

fn replacement() -> Value {
    json!([{"retainedSeed":48293,"replacementSeed":138402}])
}

fn edit(game: &str, run: &str, operation: &str, revision: i64, swaps: Value) -> Value {
    json!({
        "type":"replaceSwaps","gameId":game,"runId":run,"operationId":operation,
        "expectedContentRevision":revision,"expectedAudience":{"visibility":"public","visibilityRevision":1},
        "swaps":swaps
    })
}

fn load(game: &str, run: &str, revision: i64) -> Value {
    json!({"type":"run","gameId":game,"runId":run,"expectedRevision":revision})
}

fn variant() -> Value {
    let study: Vec<Value> = serde_json::from_str(include_str!(
        "../../../../../docs/emotiona/solar-ridge/service/study.json"
    ))
    .unwrap();
    study
        .iter()
        .find(|case| case["name"] == "variant-g32")
        .unwrap()["request"]["body"]
        .clone()
}

fn order_digest(order: &Value) -> String {
    let mut digest = Sha256::new();
    for seed in order.as_array().unwrap() {
        digest.update(u32::try_from(seed.as_u64().unwrap()).unwrap().to_le_bytes());
    }
    format!("{:x}", digest.finalize())
}

#[tokio::test]
async fn round_trips_pool_diagnostic_variant_and_strict_same_game_replay() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let game = owner.create(&router, "game", "Solar Ridge", "public").await;
    let tight = solar(110_000);
    owner
        .ok(&router, append(&game, RUN, "pool", 1, solar(500_000)))
        .await;
    owner
        .ok(&router, append(&game, TIGHT, "tight", 2, tight.clone()))
        .await;
    let original = owner.ok(&router, load(&game, TIGHT, 3)).await;
    assert_eq!(original["summary"]["missingSeeds"], 5_442);
    assert_eq!(original["run"]["retained"]["count"], 94_558);

    let mut submitted_variant = append(&game, VARIANT, "variant", 3, variant());
    submitted_variant["origin"] = json!("variant");
    submitted_variant["sourceRunId"] = json!(UNKNOWN);
    assert_eq!(
        code(&owner.send(&router, submitted_variant.clone()).await),
        "game_not_found"
    );
    submitted_variant["sourceRunId"] = json!(TIGHT);
    owner.ok(&router, submitted_variant).await;
    assert_eq!(
        code(
            &owner
                .send(&router, append(&game, TIGHT, "duplicate", 4, tight.clone()))
                .await
        ),
        "invalid_game_request",
    );

    let first_page = owner
        .ok(&router, json!({"type":"runs","gameId":game,"limit":1}))
        .await;
    assert_eq!(first_page["revision"], 4);
    assert_eq!(first_page["nextOrdinal"], 1);
    let invalid = edit(
        &game,
        TIGHT,
        "edit",
        4,
        json!([{"retainedSeed":48293,"replacementSeed":48293}]),
    );
    assert_eq!(code(&owner.send(&router, invalid).await), "invalid_swap");
    owner
        .ok(&router, edit(&game, TIGHT, "edit", 4, replacement()))
        .await;
    assert_eq!(
        code(
            &owner
                .send(
                    &router,
                    json!({
                        "type":"runs","gameId":game,"afterOrdinal":1,"expectedRevision":4
                    })
                )
                .await
        ),
        "game_revision_conflict"
    );

    let edited = owner.ok(&router, load(&game, TIGHT, 5)).await;
    let bundle = owner
        .v1(
            &router,
            "/api/v1/export",
            json!({
                "gameId":game,"title":"Solar Ridge","spec":edited["spec"],"swaps":edited["swaps"]
            }),
        )
        .await;
    let mut expected_order = original["run"]["shuffledSeeds"].clone();
    let slot = expected_order
        .as_array()
        .unwrap()
        .iter()
        .position(|seed| seed == 48_293)
        .unwrap();
    expected_order[slot] = json!(138_402);
    assert!(bundle["shuffledSeeds"] == expected_order);
    assert_eq!(
        edited["evidence"]["editedOrderDigest"],
        order_digest(&expected_order)
    );
    assert_eq!(edited["fingerprint"], bundle["fingerprint"]);
    assert_ne!(edited["fingerprint"], original["fingerprint"]);
    assert!(
        edited["run"] == original["run"],
        "playback changed after a swap"
    );

    let mut replay = json!({
        "type":"appendRun","operationId":"replay","gameId":game,"runId":REPLAY,
        "expectedContentRevision":5,"expectedAudience":{"visibility":"public","visibilityRevision":1},
        "origin":"replay","bundle":bundle
    });
    replay["bundle"]["shuffledSeeds"]
        .as_array_mut()
        .unwrap()
        .swap(0, 1);
    assert_eq!(
        code(&owner.send(&router, replay.clone()).await),
        "bundle_mismatch"
    );
    replay["bundle"]["shuffledSeeds"]
        .as_array_mut()
        .unwrap()
        .swap(0, 1);
    replay["bundle"]["gameId"] = json!(UNKNOWN);
    assert_eq!(
        code(&owner.send(&router, replay.clone()).await),
        "mismatched_game_ids"
    );
    replay["bundle"]["gameId"] = json!(game);
    owner.ok(&router, replay).await;
    drop(router);
    let restarted = app(Config {
        auth: Auth::open(&site.data_dir())
            .unwrap()
            .with_clock(Clock::new(|| UNIX_EPOCH + Duration::from_secs(START))),
        ..site.config()
    });
    let page = owner
        .ok(&restarted, json!({"type":"runs","gameId":game}))
        .await;
    assert_eq!(page["revision"], 6);
    let rows = page["runs"].as_array().unwrap();
    assert_eq!(
        rows.iter()
            .map(|run| run["origin"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["generated", "generated", "variant", "replay"]
    );
    assert_eq!(
        rows.iter()
            .map(|run| run["kind"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["pool", "diagnostic", "pool", "diagnostic"]
    );
    assert_eq!(rows[2]["sourceRunId"], TIGHT);
    let saved_pool = owner.ok(&restarted, load(&game, RUN, 6)).await;
    let saved_variant = owner.ok(&restarted, load(&game, VARIANT, 6)).await;
    let saved_replay = owner.ok(&restarted, load(&game, REPLAY, 6)).await;
    assert_eq!(saved_pool["run"]["checks"]["poolSize"], true);
    assert_eq!(saved_variant["run"]["lastFillAt"], 101_960);
    assert_eq!(saved_replay["swaps"], replacement());
    assert_eq!(saved_replay["fingerprint"], edited["fingerprint"]);
    assert!(saved_replay["run"] == edited["run"]);

    owner
        .ok(&restarted, edit(&game, TIGHT, "undo", 6, json!([])))
        .await;
    let undone = owner.ok(&restarted, load(&game, TIGHT, 7)).await;
    let exported = owner
        .v1(
            &restarted,
            "/api/v1/export",
            json!({
                "gameId":game,"title":"Solar Ridge","spec":undone["spec"],"swaps":undone["swaps"]
            }),
        )
        .await;
    assert_eq!(undone["fingerprint"], original["fingerprint"]);
    assert_eq!(exported["fingerprint"], original["fingerprint"]);
    assert!(exported["shuffledSeeds"] == original["run"]["shuffledSeeds"]);
}

#[tokio::test]
async fn recovers_an_unfetched_edited_run_and_applies_pending_changes_atomically() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let other_device = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;
    let source = owner
        .create(&router, "create", "Local working state", "public")
        .await;
    owner
        .ok(&router, append(&source, RUN, "older", 1, solar(110_000)))
        .await;
    let mut linked = append(&source, TIGHT, "linked", 2, variant());
    linked["origin"] = json!("variant");
    linked["sourceRunId"] = json!(RUN);
    owner.ok(&router, linked).await;
    owner
        .ok(
            &router,
            draft(
                "dormant",
                &source,
                3,
                "future-model",
                json!({"version":42,"raw":"Untouched"}),
            ),
        )
        .await;
    owner
        .ok(
            &router,
            draft(
                "initial",
                &source,
                4,
                "solar-ridge",
                json!({"version":1,"raw":"3."}),
            ),
        )
        .await;
    owner.ok(&router, json!({
        "type":"setSelection","operationId":"selection","gameId":source,"expectedContentRevision":5,
        "activeModel":"future-model","view":"targets","selectedRunId":RUN
    })).await;
    let before_conflict = owner
        .ok(&router, json!({"type":"detail","gameId":source}))
        .await;
    assert_eq!(before_conflict["contentRevision"], 6);

    // This tab has only metadata, while the other device removes a draft,
    // replaces selection and edits the older run's sampling order.
    other_device
        .ok(
            &router,
            draft("newer-draft", &source, 6, "future-model", Value::Null),
        )
        .await;
    other_device
        .ok(&router, edit(&source, RUN, "newer-edits", 7, replacement()))
        .await;
    other_device.ok(&router, json!({
        "type":"setSelection","operationId":"newer-selection","gameId":source,"expectedContentRevision":8,
        "activeModel":"solar-ridge","view":"run","selectedRunId":TIGHT
    })).await;
    let source_edit = owner.ok(&router, load(&source, RUN, 9)).await;
    assert_eq!(source_edit["swaps"], replacement());

    let base = owner.ok(&router, json!({
        "type":"copyConflict","operationId":"copy-base","gameId":source,"baseContentRevision":6,"changes":[]
    })).await;
    let base_id = base["gameId"].as_str().unwrap();
    let base_working = owner
        .ok(&router, json!({"type":"detail","gameId":base_id}))
        .await;
    assert_eq!(base_working["working"]["activeModel"], "future-model");
    assert_eq!(base_working["working"]["view"], "targets");
    let base_page = owner
        .ok(&router, json!({"type":"runs","gameId":base_id}))
        .await;
    assert_eq!(
        base_working["working"]["selectedRunId"],
        base_page["runs"][0]["runId"]
    );

    let mut pending = vec![
        json!({"type":"saveDraft","model":"solar-ridge","draft":{"version":1,"raw":"-."}}),
        json!({"type":"appendRun","runId":VARIANT,"origin":"variant","sourceRunId":TIGHT,"spec":solar(110_000)}),
        json!({"type":"replaceSwaps","runId":VARIANT,"swaps":replacement()}),
        json!({"type":"setSelection","activeModel":"solar-ridge","view":"run","selectedRunId":VARIANT}),
    ];
    let mut copy = json!({
        "type":"copyConflict","operationId":"recovery","gameId":source,"baseContentRevision":6,"changes":pending
    });
    for index in 0..7 {
        copy["changes"].as_array_mut().unwrap().push(
            json!({"type":"saveDraft","model":format!("too-many-{index}"),"draft":{"raw":index}}),
        );
    }
    // The limit is hit during the transaction after rows and the new game
    // have already been staged. Even a retry publishes none of them.
    for _ in 0..2 {
        assert_eq!(
            code(&owner.send(&router, copy.clone()).await),
            "game_storage_limit"
        );
    }
    let owned = owner
        .ok(&router, json!({"type":"list","scope":"owned"}))
        .await;
    assert_eq!(owned["games"].as_array().unwrap().len(), 2);
    pending[0]["draft"]["raw"] = json!("8.");
    copy["changes"] = json!(pending);
    let receipt = owner.ok(&router, copy.clone()).await;
    assert_eq!(owner.ok(&router, copy).await, receipt);
    let target = receipt["gameId"].as_str().unwrap();
    assert_ne!(source, target);
    assert_eq!(receipt["visibility"], "private");
    assert_eq!(receipt["contentRevision"], 2);
    assert_eq!(
        reader
            .send(&router, json!({"type":"detail","gameId":target}))
            .await
            .0,
        StatusCode::NOT_FOUND
    );

    let detail = owner
        .ok(&router, json!({"type":"detail","gameId":target}))
        .await;
    let page = owner
        .ok(&router, json!({"type":"runs","gameId":target}))
        .await;
    let runs = page["runs"].as_array().unwrap();
    assert_eq!(runs.len(), 3);
    for (index, old) in [RUN, TIGHT, VARIANT].into_iter().enumerate() {
        assert_ne!(runs[index]["runId"], old);
    }
    assert_eq!(runs[1]["sourceRunId"], runs[0]["runId"]);
    assert_eq!(runs[2]["sourceRunId"], runs[1]["runId"]);
    assert_eq!(detail["working"]["selectedRunId"], runs[2]["runId"]);
    assert_eq!(detail["working"]["drafts"]["solar-ridge"]["raw"], "8.");
    assert_eq!(
        detail["working"]["drafts"]["future-model"],
        json!({"version":42,"raw":"Untouched"})
    );
    let first = owner
        .ok(&router, load(target, runs[0]["runId"].as_str().unwrap(), 2))
        .await;
    assert_eq!(first["swaps"], json!([]));
    assert_ne!(first["fingerprint"], source_edit["fingerprint"]);
    let last = owner
        .ok(&router, load(target, runs[2]["runId"].as_str().unwrap(), 2))
        .await;
    assert_eq!(last["swaps"], replacement());
    assert_eq!(last["fingerprint"], source_edit["fingerprint"]);
    assert_eq!(
        owner.ok(&router, load(&source, RUN, 9)).await["fingerprint"],
        source_edit["fingerprint"]
    );

    let copied_again = owner.ok(&router, json!({
        "type":"copyConflict","gameId":target,"operationId":"copy-again","baseContentRevision":2,"changes":[]
    })).await;
    let checkpoint = owner
        .ok(
            &router,
            json!({"type":"detail","gameId":copied_again["gameId"]}),
        )
        .await;
    assert_eq!(checkpoint["working"]["drafts"], detail["working"]["drafts"]);
    let empty_floor = owner.send(&router, json!({
        "type":"copyConflict","gameId":target,"operationId":"pre-floor","baseContentRevision":1,"changes":[]
    })).await;
    assert_eq!(code(&empty_floor), "game_revision_conflict");
}

#[tokio::test]
async fn public_copy_rechecks_access_after_work_and_retries_a_committed_receipt() {
    let site = site().without_static().runs(1);
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;
    let game = owner
        .create(&router, "create", "Shared result", "public")
        .await;
    owner
        .ok(&router, append(&game, RUN, "append", 1, solar(110_000)))
        .await;
    let mut variant = append(&game, TIGHT, "variant", 2, solar(110_000));
    variant["origin"] = json!("variant");
    variant["sourceRunId"] = json!(RUN);
    owner.ok(&router, variant).await;
    owner
        .ok(&router, edit(&game, TIGHT, "edit", 3, replacement()))
        .await;
    owner
        .ok(
            &router,
            draft(
                "draft",
                &game,
                4,
                "solar-ridge",
                json!({"raw":"Local only"}),
            ),
        )
        .await;

    let (entered, entry) = mpsc::channel();
    let (release, released) = mpsc::channel::<()>();
    let released = Mutex::new(released);
    let count = Arc::new(AtomicUsize::new(0));
    let calculations = count.clone();
    let gated = app(Config {
        run_gate: Some(RunGate::new(move || {
            if calculations.fetch_add(1, Ordering::SeqCst) == 0 {
                entered.send(()).unwrap();
                let _ = released
                    .lock()
                    .unwrap()
                    .recv_timeout(Duration::from_secs(10));
            }
        })),
        ..site.config()
    });

    let mut copy = json!({"type":"copyRun","operationId":"copy","gameId":game,"runId":TIGHT,"expectedRevision":3});
    let request = {
        let cookie = reader.cookie.clone();
        let context = reader.context.clone();
        let copy = copy.clone();
        let gated = gated.clone();
        tokio::spawn(async move {
            send(
                &gated,
                &cookie,
                Method::POST,
                Some(json!({"version":1,"context":context,"operation":copy})),
            )
            .await
        })
    };
    tokio::task::spawn_blocking(move || entry.recv_timeout(Duration::from_secs(5)))
        .await
        .unwrap()
        .unwrap();

    let busy = authed(Request::post("/api/games"), &reader.cookie)
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({"version":1,"context":reader.context,"operation":copy}).to_string(),
        ))
        .unwrap();
    let (parts, body) = gated.clone().oneshot(busy).await.unwrap().into_parts();
    assert_eq!(parts.status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(parts.headers[RETRY_AFTER], "1");
    let failure: Value = serde_json::from_slice(&body_bytes(body).await).unwrap();
    assert_eq!(failure["error"]["code"], "service_busy");

    // This shares the connection with verification. Privacy can change while
    // the run permit is held, so the copy must check access again at commit.
    owner
        .ok(&gated, visibility("hide", &game, 1, 5, "private"))
        .await;
    release.send(()).unwrap();
    let lost = request.await.unwrap();
    assert_eq!(lost.0, StatusCode::NOT_FOUND);
    assert_eq!(
        reader
            .ok(&gated, json!({"type":"list","scope":"owned"}))
            .await["games"],
        json!([])
    );
    owner
        .ok(&gated, visibility("unhide", &game, 2, 5, "public"))
        .await;
    assert_eq!(
        code(&reader.send(&gated, copy.clone()).await),
        "game_revision_conflict"
    );
    copy["expectedRevision"] = json!(4);
    let original = reader.ok(&gated, load(&game, TIGHT, 4)).await;
    site.auth.set_disabled(MEMBER, true).unwrap();

    let created = reader.ok(&gated, copy.clone()).await;
    assert_eq!(created["visibility"], "public");
    let target = created["gameId"].as_str().unwrap();
    assert_ne!(target, game);
    let owner_view = reader
        .ok(&gated, json!({"type":"detail","gameId":target}))
        .await;
    assert_eq!(owner_view["access"], "owner");
    assert_eq!(owner_view["owner"], READER);
    assert_eq!(owner_view["working"]["drafts"], json!({}));
    let page = reader
        .ok(&gated, json!({"type":"runs","gameId":target}))
        .await;
    let runs = page["runs"].as_array().unwrap();
    assert_eq!(runs.len(), 1);
    assert_ne!(runs[0]["runId"], TIGHT);
    assert!(runs[0]["sourceRunId"].is_null());
    let copied = reader
        .ok(&gated, load(target, runs[0]["runId"].as_str().unwrap(), 2))
        .await;
    assert_eq!(copied["origin"], "copied");
    assert_eq!(copied["spec"], original["spec"]);
    assert_eq!(copied["swaps"], original["swaps"]);
    assert_eq!(copied["evidence"], original["evidence"]);

    site.auth.set_disabled(MEMBER, false).unwrap();
    let owner = Client::new(&gated, MEMBER).await;
    owner
        .ok(&gated, visibility("hide-final", &game, 3, 5, "private"))
        .await;
    let before_retry = count.load(Ordering::SeqCst);
    assert_eq!(reader.ok(&gated, copy.clone()).await, created);
    assert_eq!(count.load(Ordering::SeqCst), before_retry);
    copy["visibility"] = json!("private");
    assert_eq!(
        code(&reader.send(&gated, copy).await),
        "operation_id_reused"
    );
    assert_eq!(
        reader
            .ok(&gated, json!({"type":"detail","gameId":target}))
            .await,
        owner_view
    );
}

#[tokio::test]
async fn tampered_or_unsupported_runs_stay_in_history_but_cannot_be_hydrated_or_copied() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let game = owner.create(&router, "create", "Evidence", "public").await;
    owner
        .ok(&router, append(&game, RUN, "one", 1, solar(110_000)))
        .await;
    owner
        .ok(&router, append(&game, TIGHT, "two", 2, solar(110_000)))
        .await;
    owner
        .ok(&router, append(&game, VARIANT, "three", 3, solar(110_000)))
        .await;
    let db = raw(&site);
    db.execute(
        "UPDATE workspace_runs SET evidence = json_set(evidence, '$.editedOrderDigest', 'wrong')
         WHERE game_id = ?1 AND id = ?2",
        (&game, RUN),
    )
    .unwrap();
    db.execute(
        "UPDATE workspace_runs SET engine_version = 2, summary = '{broken'
         WHERE game_id = ?1 AND id = ?2",
        (&game, TIGHT),
    )
    .unwrap();
    for run_id in [RUN, TIGHT] {
        let response = owner.ok(&router, load(&game, run_id, 4)).await;
        assert_eq!(
            response,
            json!({
                "availability":"unavailable","gameId":game,"runId":run_id,"revision":4,
                "ordinal":if run_id == RUN {1} else {2}
            })
        );
        assert_eq!(
            code(
                &owner
                    .send(&router, edit(&game, run_id, "bad-edit", 4, json!([])))
                    .await
            ),
            "game_run_unavailable"
        );
        assert_eq!(code(&owner.send(&router, json!({
            "type":"copyRun","operationId":"bad-copy","gameId":game,"runId":run_id,"expectedRevision":4
        })).await), "game_run_unavailable");
    }
    let page = owner
        .ok(&router, json!({"type":"runs","gameId":game}))
        .await;
    assert_eq!(page["runs"].as_array().unwrap().len(), 3);
    assert_eq!(page["runs"][1]["engineVersion"], 2);
    assert!(page["runs"][1]["summary"].is_null());
    assert_eq!(
        owner.ok(&router, load(&game, VARIANT, 4)).await["availability"],
        "available"
    );
}

#[tokio::test]
async fn large_history_pages_without_calculations_and_hydrates_only_one_maximum_run() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let game = owner
        .create(&router, "create", "Large history", "public")
        .await;
    let maximum = json!({
        "seed":4294467294u32,"budget":500000,"poolSize":500000,"rtpPercent":0,"hitPercent":0,
        "volatility":"low","quotas":{"mode":"fitted"},"thresholds":[1,1,1,1,1,1,1,1,1]
    });
    owner
        .ok(&router, append(&game, RUN, "max", 1, maximum))
        .await;
    let mut db = raw(&site);
    let tx = db.transaction().unwrap();
    // The history is deliberately unsupported. Only the selected row can be
    // evaluated successfully, and no sibling rows should screen it out.
    for ordinal in 2..=4_096 {
        tx.execute(
            r#"INSERT INTO workspace_runs VALUES
             (?1, ?2, ?3, 'generated', NULL, 2, 2, 'pool', 'future-fingerprint',
             '{}', '[]', '{}', '{"retained":10}')"#,
            (
                &game,
                format!("12345678-abcd-4321-8abc-{ordinal:012x}"),
                ordinal,
            ),
        )
        .unwrap();
    }
    tx.execute(
        "UPDATE workspace_games SET content_revision = content_revision + 1 WHERE id = ?1",
        [&game],
    )
    .unwrap();
    tx.commit().unwrap();
    let count = Arc::new(AtomicUsize::new(0));
    let calculations = count.clone();
    let gated = app(Config {
        run_gate: Some(RunGate::new(move || {
            calculations.fetch_add(1, Ordering::SeqCst);
        })),
        ..site.config()
    });
    let page = owner.ok(&gated, json!({"type":"runs","gameId":game})).await;
    assert_eq!(page["runs"].as_array().unwrap().len(), 20);
    assert_eq!(page["nextOrdinal"], 20);
    assert_eq!(count.load(Ordering::SeqCst), 0);
    let saved = owner.ok(&gated, load(&game, RUN, 3)).await;
    assert_eq!(saved["availability"], "available");
    assert!(saved.get("shuffledSeeds").is_none());
    assert_eq!(
        saved["run"]["drawBuckets"].as_array().unwrap().len(),
        500_000
    );
    assert_eq!(
        saved["run"]["shuffledSeeds"].as_array().unwrap().len(),
        500_000
    );
    assert_eq!(count.load(Ordering::SeqCst), 1);
    let copied = owner.ok(&gated, json!({
        "type":"copyConflict","gameId":game,"operationId":"copy-large","baseContentRevision":3,"changes":[]
    })).await;
    let page = owner
        .ok(
            &gated,
            json!({
                "type":"runs","gameId":copied["gameId"],"expectedRevision":2,"afterOrdinal":4095
            }),
        )
        .await;
    assert_eq!(page["runs"][0]["ordinal"], 4096);
    assert_eq!(page["runs"][0]["engineVersion"], 2);
    assert_eq!(page["runs"][0]["fingerprint"], "future-fingerprint");
    assert_ne!(
        page["runs"][0]["runId"],
        "12345678-abcd-4321-8abc-000000001000"
    );
    assert_eq!(count.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn recovery_refuses_missing_base_revisions_without_inventing_a_snapshot() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let game = owner
        .create(&router, "create", "Revision coverage", "private")
        .await;
    owner
        .ok(
            &router,
            draft("base", &game, 1, "solar-ridge", json!({"raw":"base"})),
        )
        .await;
    let db = raw(&site);
    db.execute(
        "UPDATE workspace_games SET content_revision = 5 WHERE id = ?1",
        [&game],
    )
    .unwrap();
    owner
        .ok(
            &router,
            draft("fresh", &game, 5, "solar-ridge", json!({"raw":"current"})),
        )
        .await;
    let request = |base| {
        json!({
            "type":"copyConflict","gameId":game,"operationId":format!("recover-{base}"),
            "baseContentRevision":base,"changes":[]
        })
    };
    for missing in [3, 5, 6, 7] {
        assert_eq!(
            code(&owner.send(&router, request(missing)).await),
            "game_revision_conflict"
        );
    }
    assert_eq!(
        owner
            .ok(&router, json!({"type":"list","scope":"owned"}))
            .await["games"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let receipt = owner.ok(&router, request(2)).await;
    let old = owner
        .ok(&router, json!({"type":"detail","gameId":receipt["gameId"]}))
        .await;
    assert_eq!(old["working"]["drafts"]["solar-ridge"]["raw"], "base");
}

#[tokio::test]
async fn saved_run_inputs_keep_integer_tokens_and_reject_client_evidence() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let game = owner
        .create(&router, "create", "Exact inputs", "public")
        .await;
    let operation = append(&game, RUN, "append", 1, solar(110_000));
    let send_raw = |operation: String| {
        authed(Request::post("/api/games"), &owner.cookie)
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(format!(
                r#"{{"version":1,"context":{},"operation":{operation}}}"#,
                owner.context
            )))
            .unwrap()
    };
    let inexact = operation
        .to_string()
        .replace("48291", "48291.0000000000000001");
    let invalid = reply(&router, send_raw(inexact)).await;
    assert_eq!(code(&invalid), "invalid_run_spec");
    assert_eq!(invalid.1["error"]["path"], "/spec/seed");
    let mut injected = operation.clone();
    injected["evidence"] = json!({"editedOrderDigest":"client-supplied"});
    assert_eq!(
        code(&owner.send(&router, injected).await),
        "invalid_game_request"
    );
    owner.ok(&router, operation).await;
    let inexact = edit(&game, RUN, "edit", 2, replacement())
        .to_string()
        .replace("48293", "48293.0000000000000001");
    let invalid = reply(&router, send_raw(inexact)).await;
    assert_eq!(code(&invalid), "invalid_run_spec");
    assert_eq!(invalid.1["error"]["path"], "/swaps/0/retainedSeed");
    assert_eq!(
        owner.ok(&router, load(&game, RUN, 2)).await["swaps"],
        json!([])
    );
}

#[tokio::test]
async fn reel_run_keeps_original_playback_after_ordered_saved_edits() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let game = owner
        .create(&router, "create-reels", "Reel fixture", "public")
        .await;
    let examples: Vec<Value> = serde_json::from_str(include_str!(
        "../../../../../docs/emotiona/reel-strips/v3/examples.json"
    ))
    .unwrap();
    let bundle = &examples
        .iter()
        .find(|example| example["name"] == "replay-ordered-edits")
        .unwrap()["request"]["body"];
    let spec = &bundle["spec"];
    let mut write = append(&game, RUN, "append-reels", 1, spec.clone());
    write["model"] = json!("reels");
    let receipt = owner.ok(&router, write.clone()).await;
    assert_eq!(owner.ok(&router, write).await, receipt);
    let original = owner.ok(&router, load(&game, RUN, 2)).await;
    let mut edited = edit(&game, RUN, "edit-reels", 2, bundle["swaps"].clone());
    edited["model"] = json!("reels");
    owner.ok(&router, edited).await;
    let saved = owner.ok(&router, load(&game, RUN, 3)).await;
    assert_eq!(saved["availability"], "available");
    assert_eq!(saved["model"], "reels");
    assert_eq!(saved["spec"], *spec);
    assert_eq!(saved["swaps"], bundle["swaps"]);
    assert_eq!(saved["fingerprint"], bundle["fingerprint"]);
    assert_eq!(saved["runFingerprint"], original["fingerprint"]);
    assert_eq!(saved["run"], original["run"]);
    assert_eq!(saved["editedShuffledSeeds"], bundle["shuffledSeeds"]);
    assert_eq!(saved["run"]["plan"], bundle["plan"]);

    let replay_id = "22222222-2222-4222-8222-222222222222";
    let mut replay = append(&game, replay_id, "append-reel-replay", 3, Value::Null);
    replay.as_object_mut().unwrap().remove("spec");
    replay["origin"] = json!("replay");
    replay["model"] = json!("reels");
    replay["bundle"] = bundle.clone();
    assert_eq!(
        code(&owner.send(&router, replay.clone()).await),
        "different_games"
    );

    replay["bundle"]["gameId"] = json!(game);
    let mut tampered = replay.clone();
    tampered["bundle"]["fingerprint"] = json!("0".repeat(64));
    assert_eq!(
        code(&owner.send(&router, tampered).await),
        "bundle_mismatch"
    );

    let receipt = owner.ok(&router, replay.clone()).await;
    assert_eq!(owner.ok(&router, replay).await, receipt);
    let restored = owner.ok(&router, load(&game, replay_id, 4)).await;
    assert_eq!(restored["origin"], "replay");
    assert_eq!(restored["run"], original["run"]);
    assert_eq!(restored["runFingerprint"], original["fingerprint"]);
    assert_eq!(restored["fingerprint"], bundle["fingerprint"]);
    assert_eq!(restored["swaps"], bundle["swaps"]);
    assert_eq!(restored["editedShuffledSeeds"], bundle["shuffledSeeds"]);
}

fn reel_examples() -> Vec<Value> {
    serde_json::from_str(include_str!(
        "../../../../../docs/emotiona/reel-strips/v3/examples.json"
    ))
    .unwrap()
}

fn named<'a>(examples: &'a [Value], name: &str) -> &'a Value {
    examples
        .iter()
        .find(|example| example["name"] == name)
        .unwrap()
}

fn reel_session(pool_text: &str) -> Value {
    let applied = json!({
        "strips":[["A","A","B","B"],["A","A","B","B"],["A","A","B","B"]],
        "symbols":[{"id":"A","name":"A","art":"cherry","tiers":[{"count":"3","award":"8"}]},
                   {"id":"B","name":"B","art":"lemon","tiers":[]}],
        "mode":"lines",
        "lines":{"dimensions":{"columns":3,"rows":2},"direction":"left-to-right",
                 "paths":[{"id":"line-1","rows":[0,0,0]},{"id":"line-2","rows":[1,1,1]}],
                 "selectedId":"line-1","origin":null,"edited":false,"tiers":[],"nextPathId":3},
        "seed":"17","budget":"20","poolSize":"4","rtp":"100","hit":"50",
        "volatility":"medium","quotaMode":"fitted","quotas":[]
    });
    let mut editor = applied.clone();
    editor["poolSize"] = json!(pool_text);
    json!({"version":1,"applied":applied,"editor":editor,"modified":true})
}

fn reel_draft(id: &str, game: &str, revision: u32, session: Value) -> Value {
    let mut change = draft(id, game, revision, "reels", session);
    change["reelDraftVersion"] = json!(1);
    change
}

#[tokio::test]
async fn reel_sessions_survive_dormancy_retry_and_device_conflicts_without_public_leaks() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let device = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;
    let (_, context) = send(&router, &owner.cookie, Method::GET, None).await;
    assert_eq!(context["reelDraftVersion"], 1);
    let game = owner
        .create(&router, "mixed-create", "Mixed history", "private")
        .await;
    let detail = json!({"type":"detail","gameId":game});

    owner
        .ok(
            &router,
            draft(
                "fixed-draft",
                &game,
                1,
                "solar-ridge",
                json!({"raw":"fixed"}),
            ),
        )
        .await;
    owner
        .ok(
            &router,
            draft(
                "symbol-draft",
                &game,
                2,
                "symbols",
                json!({"raw":"symbols"}),
            ),
        )
        .await;
    let raw = reel_session("4e");
    let first = reel_draft("reel-draft", &game, 3, raw.clone());
    let first_receipt = owner.ok(&router, first.clone()).await;

    let mut unguarded = reel_draft("unguarded", &game, 4, reel_session("-"));
    unguarded
        .as_object_mut()
        .unwrap()
        .remove("reelDraftVersion");
    assert_eq!(
        code(&owner.send(&router, unguarded).await),
        "invalid_game_request"
    );
    let mut local_preview = raw.clone();
    local_preview["editor"]["fixtureExplicitSupply"] = json!(true);
    assert_eq!(
        code(
            &owner
                .send(
                    &router,
                    reel_draft("preview-state", &game, 4, local_preview)
                )
                .await
        ),
        "invalid_game_request"
    );

    let restored = device.ok(&router, detail.clone()).await;
    assert_eq!(restored["working"]["activeModel"], "solar-ridge");
    assert_eq!(restored["working"]["drafts"]["reels"], raw);
    assert_eq!(
        device
            .send(&router, reel_draft("stale", &game, 3, reel_session("3.")))
            .await
            .0,
        StatusCode::CONFLICT
    );
    let latest = reel_session("6.");
    device
        .ok(
            &router,
            reel_draft("winning-device", &game, 4, latest.clone()),
        )
        .await;
    assert_eq!(owner.ok(&router, first).await, first_receipt);

    let recovery_session = reel_session("7.");
    let recovery = json!({
        "type":"copyConflict","operationId":"recovery","gameId":game,"baseContentRevision":4,
        "changes":[
            {"type":"saveDraft","model":"reels","reelDraftVersion":1,"draft":recovery_session},
            {"type":"setSelection","activeModel":"reels","reelDraftVersion":1,"view":"targets","selectedRunId":null}
        ]
    });
    let recovered = owner.ok(&router, recovery.clone()).await;
    assert_eq!(owner.ok(&router, recovery).await, recovered);
    let recovered_id = recovered["gameId"].as_str().unwrap();
    assert_ne!(recovered_id, game);
    assert_eq!(recovered["visibility"], "private");
    let copy = owner
        .ok(&router, json!({"type":"detail","gameId":recovered_id}))
        .await;
    assert_eq!(copy["working"]["activeModel"], "reels");
    assert_eq!(
        copy["working"]["drafts"],
        json!({"reels":recovery_session,"solar-ridge":{"raw":"fixed"},"symbols":{"raw":"symbols"}})
    );
    assert_eq!(
        device.ok(&router, detail.clone()).await["working"]["drafts"]["reels"],
        latest
    );

    let examples = reel_examples();
    let spec = named(&examples, "starter-recovery")["request"]["body"].clone();
    let mut change = append(&game, RUN, "private-run", 5, spec);
    change["model"] = json!("reels");
    change["expectedAudience"]["visibility"] = json!("private");
    owner.ok(&router, change).await;
    assert_eq!(
        reader.send(&router, load(&game, RUN, 6)).await.0,
        StatusCode::NOT_FOUND
    );
    owner
        .ok(&router, visibility("publish", &game, 1, 6, "public"))
        .await;

    let public = reader.ok(&router, detail.clone()).await;
    assert!(public.get("working").is_none());
    assert!(public.get("contentRevision").is_none());
    let public_revision = public["publicRevision"].as_i64().unwrap();
    let saved = reader.ok(&router, load(&game, RUN, public_revision)).await;
    assert_eq!(saved["run"]["shuffledSeeds"], "AAAAEQAAABMAAAASAAAAFA==");
    let copy_run = json!({
        "type":"copyRun","operationId":"public-copy","gameId":game,"runId":RUN,
        "expectedRevision":public_revision,"visibility":"private"
    });
    let independent = reader.ok(&router, copy_run.clone()).await;
    owner
        .ok(&router, visibility("revoke", &game, 2, 6, "private"))
        .await;
    assert_eq!(reader.send(&router, detail).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        reader
            .send(&router, load(&game, RUN, public_revision))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(reader.ok(&router, copy_run).await, independent);
    let independent_id = independent["gameId"].as_str().unwrap();
    let copied = reader
        .ok(&router, json!({"type":"detail","gameId":independent_id}))
        .await;
    assert_eq!(copied["working"]["drafts"], json!({}));
    let copied_run = copied["working"]["selectedRunId"].as_str().unwrap();
    assert_ne!(copied_run, RUN);
    let copied_result = reader
        .ok(&router, load(independent_id, copied_run, 2))
        .await;
    assert_eq!(copied_result["run"], saved["run"]);
    assert_eq!(copied_result["fingerprint"], saved["fingerprint"]);
    assert!(copied_result["sourceRunId"].is_null());
}

#[tokio::test]
async fn reel_variants_require_deliberate_same_model_links_and_keep_the_frozen_chain() {
    const SYMBOL: &str = "22222222-2222-4222-8222-222222222222";
    const FIRST: &str = "33333333-3333-4333-8333-333333333333";
    const CHAIN: &str = "44444444-4444-4444-8444-444444444444";

    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let game = owner
        .create(&router, "frozen-create", "Frozen fixture", "public")
        .await;
    owner
        .ok(&router, append(&game, UNKNOWN, "fixed-run", 1, solar(0)))
        .await;
    let symbols: Vec<Value> = serde_json::from_str(include_str!(
        "../../../../../docs/emotiona/symbol-model/v2/examples.json"
    ))
    .unwrap();
    let mut symbol = append(
        &game,
        SYMBOL,
        "symbol-run",
        2,
        named(&symbols, "complete-with-later-discards")["request"]["body"].clone(),
    );
    symbol["model"] = json!("symbols");
    owner.ok(&router, symbol).await;

    let examples = reel_examples();
    let source = &named(&examples, "arrangement-first")["request"]["body"]["spec"];
    let first = &owner
        .v1(
            &router,
            "/api/v3/search",
            json!({"spec": source, "swaps": []}),
        )
        .await["selected"]["spec"];
    let chained = &owner
        .v1(
            &router,
            "/api/v3/search",
            json!({"spec": first, "swaps": []}),
        )
        .await["selected"]["spec"];
    assert_eq!(
        first,
        &named(&examples, "arrangement-chain")["request"]["body"]["spec"]
    );
    assert_eq!(
        chained,
        &named(&examples, "arrangement-chained-run")["request"]["body"]
    );
    let mut original = append(&game, RUN, "reel-original", 3, source.clone());
    original["model"] = json!("reels");
    owner.ok(&router, original).await;
    let mut linked = append(&game, FIRST, "variant-first", 4, first.clone());
    linked["model"] = json!("reels");
    linked["origin"] = json!("variant");
    assert_eq!(
        code(&owner.send(&router, linked.clone()).await),
        "invalid_game_request"
    );
    linked["sourceRunId"] = json!(SYMBOL);
    assert_eq!(
        code(&owner.send(&router, linked.clone()).await),
        "game_run_unavailable"
    );
    let other_game = owner.create(&router, "other", "Other game", "public").await;
    let mut elsewhere = append(&other_game, CHAIN, "other-reel", 1, first.clone());
    elsewhere["model"] = json!("reels");
    owner.ok(&router, elsewhere).await;
    linked["sourceRunId"] = json!(CHAIN);
    assert_eq!(
        code(&owner.send(&router, linked.clone()).await),
        "game_not_found"
    );
    linked["sourceRunId"] = json!(RUN);
    owner.ok(&router, linked).await;
    let mut follow = append(&game, CHAIN, "variant-chain", 5, chained.clone());
    follow["model"] = json!("reels");
    follow["origin"] = json!("variant");
    follow["sourceRunId"] = json!(FIRST);
    owner.ok(&router, follow).await;

    let page = owner
        .ok(
            &router,
            json!({"type":"runs","gameId":game,"expectedRevision":6}),
        )
        .await;
    let models = page["runs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| entry["model"].clone())
        .collect::<Vec<_>>();
    assert_eq!(
        models,
        [
            Value::Null,
            json!("symbols"),
            json!("reels"),
            json!("reels"),
            json!("reels")
        ]
    );
    let saved = owner.ok(&router, load(&game, CHAIN, 6)).await;
    let bundle = &named(&examples, "replay-chained-variant")["request"]["body"];
    assert_eq!(saved["sourceRunId"], FIRST);
    assert_eq!(saved["spec"]["fitBasis"], first["fitBasis"]);
    assert_eq!(saved["spec"]["fitBasis"], bundle["spec"]["fitBasis"]);
    assert_eq!(saved["fingerprint"], bundle["fingerprint"]);
    assert_eq!(
        saved["run"],
        named(&examples, "arrangement-chained-run")["response"]["body"]
    );

    let mut altered = chained.clone();
    altered["fitBasis"]["strips"][0][0] = json!(1);
    let mut rejected = append(
        &game,
        "55555555-5555-4555-8555-555555555555",
        "changed-basis",
        6,
        altered,
    );
    rejected["model"] = json!("reels");
    assert!(owner.send(&router, rejected).await.0.is_client_error());

    let mut replay = append(
        &game,
        "55555555-5555-4555-8555-555555555555",
        "replay-foreign-bundle",
        6,
        Value::Null,
    );
    replay.as_object_mut().unwrap().remove("spec");
    replay["origin"] = json!("replay");
    replay["model"] = json!("reels");
    replay["bundle"] = bundle.clone();
    assert_eq!(code(&owner.send(&router, replay).await), "different_games");
    assert_eq!(owner.ok(&router, load(&game, CHAIN, 6)).await, saved);

    let copy = owner
        .ok(
            &router,
            json!({
                "type":"copyConflict","operationId":"copy-frozen","gameId":game,
                "baseContentRevision":6,"changes":[]
            }),
        )
        .await;
    let copied_game = copy["gameId"].as_str().unwrap();
    let copied_page = owner
        .ok(
            &router,
            json!({"type":"runs","gameId":copied_game,"expectedRevision":2}),
        )
        .await;
    let first_copy = &copied_page["runs"][3];
    let chain_copy = &copied_page["runs"][4];
    assert_ne!(chain_copy["runId"], CHAIN);
    assert_eq!(chain_copy["sourceRunId"], first_copy["runId"]);
    let restored = owner
        .ok(
            &router,
            load(copied_game, chain_copy["runId"].as_str().unwrap(), 2),
        )
        .await;
    assert_eq!(restored["spec"], saved["spec"]);
    assert_eq!(restored["fingerprint"], saved["fingerprint"]);

    raw(&site)
        .execute(
            "UPDATE workspace_runs SET evidence = '{}' WHERE game_id = ?1 AND id = ?2",
            (&game, CHAIN),
        )
        .unwrap();
    assert_eq!(
        owner.ok(&router, load(&game, CHAIN, 6)).await["availability"],
        "unavailable"
    );
    assert_eq!(
        owner
            .ok(
                &router,
                load(copied_game, chain_copy["runId"].as_str().unwrap(), 2)
            )
            .await,
        restored
    );
}
fn lines_definition(label: &str, amount: &str) -> String {
    json!({
        "version":1, "evaluatorVersion":1, "streamVersion":1, "id":"study", "modeId":"base",
        "presentation":{"label":label,"layout":"5x3"},
        "modes":[{
            "id":"base", "symbols":["amber"],
            "strips":[["amber"],["amber"],["amber"],["amber"],["amber"]],
            "lines":[{"id":"top","rows":[0,0,0,0,0]}],
            "awards":[{"symbolId":"amber","count":3,"amount":[amount],"quantize":"exact"}]
        }]
    })
    .to_string()
}

#[tokio::test]
async fn versioned_drafts_race_retry_and_freeze_exact_dependencies() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let second_tab = Client::new(&router, MEMBER).await;
    let game = owner.create(&router, "new-study", "Study", "private").await;
    let draft = |operation: &str, expected: u32, definition: String| {
        json!({
            "type":"saveVersionedDraft","operationId":operation,"gameId":game,
            "expectedDraftVersion":expected,"definition":definition
        })
    };
    let read = json!({"type":"versionedDraft","gameId":game});
    assert_eq!(owner.ok(&router, read.clone()).await["draftVersion"], 0);
    let first = draft("tab-a", 0, lines_definition("First", "0.75"));
    let second = draft("tab-b", 0, lines_definition("Second", "0.75"));
    let (a, b) = tokio::join!(
        owner.send(&router, first.clone()),
        second_tab.send(&router, second.clone())
    );
    let ((_, saved), winner, conflict) = if a.0 == StatusCode::OK {
        (a, first, b)
    } else {
        (b, second, a)
    };
    assert_eq!(conflict.0, StatusCode::CONFLICT);
    assert_eq!(code(&conflict), "game_revision_conflict");
    assert_eq!(saved["draftVersion"], 1);
    assert_eq!(owner.ok(&router, winner.clone()).await, saved);
    let freeze = |id: &str, version: u32, name: &str| {
        json!({
            "type":"nameRevision","operationId":id,"gameId":game,
            "expectedDraftVersion":version,"name":name
        })
    };
    let baseline = owner.ok(&router, freeze("base", 1, "Baseline")).await;
    assert_eq!(
        owner.ok(&router, freeze("base", 1, "Baseline")).await,
        baseline
    );
    assert_eq!(
        code(
            &owner
                .send(&router, freeze("base", 1, "Different name"))
                .await
        ),
        "operation_id_reused"
    );
    let get = |revision: &Value| {
        json!({
            "type":"revision","gameId":game,"revisionId":revision["revisionId"]
        })
    };
    let frozen = owner.ok(&router, get(&baseline)).await;
    assert_eq!(frozen["definition"], winner["definition"]);
    assert!(frozen["parentRevisionId"].is_null());
    assert_eq!(frozen["dependencies"]["streamVersion"], 1);
    assert!(
        frozen["canonicalMath"]
            .as_str()
            .unwrap()
            .contains(r#"["amber",3,"750000"]"#)
    );

    let present = draft("label", 1, lines_definition("Restyled", "3/4"));
    let restyled = owner.ok(&router, present).await;
    let follow = owner.ok(&router, freeze("follow", 2, "Restyled")).await;
    let named = owner.ok(&router, get(&follow)).await;
    assert_eq!(named["parentRevisionId"], baseline["revisionId"]);
    assert_eq!(named["dependencies"], frozen["dependencies"]);
    assert_eq!(restyled["dependencies"], frozen["dependencies"]);

    let changed = owner
        .ok(
            &router,
            draft("payout", 2, lines_definition("Restyled", "1")),
        )
        .await;
    assert_ne!(
        changed["dependencies"]["mathHash"],
        frozen["dependencies"]["mathHash"]
    );
    assert_eq!(owner.ok(&router, get(&baseline)).await, frozen);
    assert_eq!(owner.ok(&router, winner).await, saved);
    assert_eq!(owner.ok(&router, read.clone()).await["draftVersion"], 3);
    let incomplete = owner.ok(&router, draft("typing", 3, "{".into())).await;
    assert!(incomplete["dependencies"].is_null());
    assert_eq!(owner.ok(&router, read).await["definition"], "{");
    assert_eq!(
        owner.send(&router, freeze("invalid", 4, "Invalid")).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    let auth = Auth::open(&site.data_dir())
        .unwrap()
        .with_clock(Clock::new(|| UNIX_EPOCH + Duration::from_secs(START)));
    let restarted = app(Config::new(auth));
    assert_eq!(owner.ok(&restarted, get(&baseline)).await, frozen);
    assert_eq!(
        owner.ok(&restarted, freeze("base", 1, "Baseline")).await,
        baseline
    );
    let list = owner
        .ok(&restarted, json!({"type":"revisions","gameId":game}))
        .await;
    assert_eq!(list["revisions"][0]["revisionId"], follow["revisionId"]);
    assert_eq!(list["revisions"][1]["revisionId"], baseline["revisionId"]);
    assert!(list["next"].is_null());
    let legacy = owner
        .ok(&restarted, json!({"type":"detail","gameId":game}))
        .await;
    assert_eq!(legacy["contentRevision"], 1);

    let db = raw(&site);
    let count: i64 = db
        .query_row(
            "SELECT count(*) FROM workspace_revision_math WHERE game_id = ?1",
            [&game],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(count, 1);
    assert_eq!(frozen["dependencies"]["targetHash"], Value::Null);
}

#[tokio::test]
async fn versioned_revision_access_revokes_links_and_copies_without_exposing_drafts() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;
    let game = owner
        .create(&router, "new-shared", "Shared", "public")
        .await;
    let own_game = reader.create(&router, "other", "Other", "private").await;
    let definition = lines_definition("Shareable", "0.75");
    for (client, id) in [(&owner, &game), (&reader, &own_game)] {
        client
            .ok(
                &router,
                json!({
                    "type":"saveVersionedDraft","operationId":"save","gameId":id,
                    "expectedDraftVersion":0,"definition":definition
                }),
            )
            .await;
    }
    let named = owner
        .ok(
            &router,
            json!({
                "type":"nameRevision","operationId":"name","gameId":game,
                "expectedDraftVersion":1,"name":"Shared revision"
            }),
        )
        .await;
    let reader_named = reader
        .ok(
            &router,
            json!({
                "type":"nameRevision","operationId":"name","gameId":own_game,
                "expectedDraftVersion":1,"name":"Reader revision"
            }),
        )
        .await;
    let revision = &named["revisionId"];
    let get = json!({"type":"revision","gameId":game,"revisionId":revision});
    let known = reader
        .ok(
            &router,
            json!({
                "type":"revision","gameId":own_game,"revisionId":reader_named["revisionId"]
            }),
        )
        .await;
    assert_eq!(
        owner.ok(&router, get.clone()).await["dependencies"],
        known["dependencies"]
    );
    let digest = &known["dependencies"]["mathHash"];
    let denied = [
        get.clone(),
        json!({"type":"revision","gameId":own_game,"revisionId":revision}),
        json!({"type":"versionedDraft","gameId":game}),
        json!({"type":"revisions","gameId":game}),
        json!({"type":"copyRevision","gameId":game,"revisionId":revision,"operationId":"denied","title":"Copy"}),
    ];
    for request in denied {
        assert_eq!(reader.send(&router, request).await.0, StatusCode::NOT_FOUND);
    }
    // A digest cannot address material, even when the caller owns identical math.
    assert_eq!(
        reader
            .send(
                &router,
                json!({
                    "type":"revision","gameId":game,"revisionId":digest
                })
            )
            .await
            .0,
        StatusCode::BAD_REQUEST
    );

    let share = |id: &str, expected: u32, shared: bool| {
        json!({
            "type":"setRevisionSharing","gameId":game,"revisionId":revision,"operationId":id,
            "expectedVisibilityRevision":1,"expectedShareVersion":expected,"shared":shared
        })
    };
    assert_eq!(
        owner.ok(&router, share("share", 0, true)).await["shareVersion"],
        1
    );
    let public = reader.ok(&router, get.clone()).await;
    assert_eq!(public["definition"], definition);
    assert!(public.get("parentRevisionId").is_none());
    let owned = json!({"type":"list","scope":"owned"});
    let before = reader.ok(&router, owned.clone()).await;
    let guarded = reader
        .send(
            &router,
            json!({
                "type":"copyRevision","gameId":game,"revisionId":revision,
                "operationId":"no-editor","title":"Editor copy","requireEditor":true
            }),
        )
        .await;
    assert_eq!(code(&guarded), "studio_editor_unavailable");
    assert_eq!(reader.ok(&router, owned).await, before);
    assert_eq!(
        reader
            .send(&router, json!({"type":"revisions","gameId":game}))
            .await
            .0,
        StatusCode::NOT_FOUND
    );

    let copy = |id: &str| {
        json!({
            "type":"copyRevision","gameId":game,"revisionId":revision,"operationId":id,"title":"Independent"
        })
    };
    let copied = reader.ok(&router, copy("copy")).await;
    assert_eq!(reader.ok(&router, copy("copy")).await, copied);
    assert_eq!(
        owner.ok(&router, share("revoke", 1, false)).await["shareVersion"],
        2
    );
    assert_eq!(
        owner.send(&router, share("stale", 1, true)).await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        reader.send(&router, get.clone()).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        reader.send(&router, copy("new-copy")).await.0,
        StatusCode::NOT_FOUND
    );
    let independent = reader
        .ok(
            &router,
            json!({
                "type":"versionedDraft","gameId":copied["gameId"]
            }),
        )
        .await;
    assert_eq!(independent["definition"], definition);

    owner.ok(&router, share("reshare", 2, true)).await;
    owner
        .ok(&router, visibility("private-again", &game, 1, 1, "private"))
        .await;
    owner
        .ok(&router, visibility("public-again", &game, 2, 1, "public"))
        .await;
    assert_eq!(reader.send(&router, get).await.0, StatusCode::NOT_FOUND);
    let scoped_count: i64 = raw(&site)
        .query_row(
            "SELECT count(*) FROM workspace_revision_math WHERE hash = ?1",
            [digest.as_str().unwrap()],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(scoped_count, 2);
}

/// Opens the account database the way the previous release's writes reach it.
fn accounts_db(site: &TestSite) -> Connection {
    let db = Connection::open(site.data_dir().join("accounts.sqlite3")).unwrap();
    db.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
    db
}

fn count(db: &Connection, table: &str) -> i64 {
    db.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
        row.get(0)
    })
    .unwrap()
}

/// A public game with one named revision, and a `setRevisionSharing` builder for it.
async fn shareable(
    router: &Router,
    owner: &Client,
) -> (
    String,
    String,
    impl Fn(&str, i64, u32, bool, Option<bool>) -> Value,
) {
    let game = owner
        .create(router, "new-share", "Orchard Spins", "public")
        .await;
    owner
        .ok(
            router,
            json!({
                "type":"saveVersionedDraft","operationId":"save","gameId":game,
                "expectedDraftVersion":0,"definition":lines_definition("Shareable", "0.75")
            }),
        )
        .await;
    let named = owner
        .ok(
            router,
            json!({
                "type":"nameRevision","operationId":"name","gameId":game,
                "expectedDraftVersion":1,"name":"v1"
            }),
        )
        .await;
    let revision = named["revisionId"].as_str().unwrap().to_owned();
    let ids = (game.clone(), revision.clone());
    let share = move |id: &str, audience: i64, expected: u32, shared: bool, show: Option<bool>| {
        let mut operation = json!({
            "type":"setRevisionSharing","gameId":ids.0,"revisionId":ids.1,"operationId":id,
            "expectedVisibilityRevision":audience,"expectedShareVersion":expected,"shared":shared
        });
        if let Some(show) = show {
            operation["showOwner"] = json!(show);
        }
        operation
    };
    (game, revision, share)
}

/// Asserts whether a `revision` response names the game and its owner.
fn assert_names(response: &Value, title: Option<&str>) {
    assert_eq!(response.get("gameTitle").and_then(Value::as_str), title);
    assert_eq!(
        response.get("ownerUsername").and_then(Value::as_str),
        title.map(|_| MEMBER)
    );
    assert!(!response.to_string().contains("email"));
}

#[tokio::test]
async fn a_shared_revision_names_its_game_and_owner_only_while_the_owner_chose_to() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;
    let (game, revision, share) = shareable(&router, &owner).await;
    let get = json!({"type":"revision","gameId":game,"revisionId":revision});
    let list = json!({"type":"revisions","gameId":game});

    // Unshared: neither name, even for the owner.
    let unshared = owner.ok(&router, get.clone()).await;
    assert_names(&unshared, None);
    assert_eq!(unshared["showOwner"], false);
    assert_eq!(
        reader.send(&router, get.clone()).await.0,
        StatusCode::NOT_FOUND
    );

    // A share without the option, as earlier releases sent it, discloses nothing.
    let plain = owner.ok(&router, share("plain", 1, 0, true, None)).await;
    assert_eq!(plain["showOwner"], false);
    let seen = reader.ok(&router, get.clone()).await;
    assert_names(&seen, None);
    assert!(seen.get("showOwner").is_none());

    let shown = owner
        .ok(&router, share("show", 1, 1, true, Some(true)))
        .await;
    assert_eq!(shown["showOwner"], true);
    assert_eq!(shown["shareVersion"], 2);
    assert_eq!(
        owner
            .ok(&router, share("show", 1, 1, true, Some(true)))
            .await,
        shown
    );
    let seen = reader.ok(&router, get.clone()).await;
    assert_names(&seen, Some("Orchard Spins"));
    assert!(seen.get("showOwner").is_none());
    assert_names(&owner.ok(&router, get.clone()).await, Some("Orchard Spins"));
    let summary = owner.ok(&router, list.clone()).await;
    assert_eq!(summary["revisions"][0]["showOwner"], true);
    assert!(summary["revisions"][0].get("ownerUsername").is_none());

    // The name follows a later rename.
    owner
        .ok(
            &router,
            json!({"type":"renameGame","operationId":"rename","gameId":game,"title":"Winter Spins"}),
        )
        .await;
    assert_names(&reader.ok(&router, get.clone()).await, Some("Winter Spins"));

    // Each request replaces the stored choice.
    owner.ok(&router, share("omit", 1, 2, true, None)).await;
    assert_names(&reader.ok(&router, get.clone()).await, None);
    owner
        .ok(&router, share("again", 1, 3, true, Some(true)))
        .await;
    assert_eq!(
        owner
            .send(&router, share("contradiction", 1, 4, false, Some(true)))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let stopped = owner
        .ok(&router, share("stop", 1, 4, false, Some(false)))
        .await;
    assert_eq!(stopped["showOwner"], false);
    assert_names(&owner.ok(&router, get.clone()).await, None);
    assert_eq!(
        count(&accounts_db(&site), "workspace_revision_share_owners"),
        0
    );

    // Going private ends the share, and becoming public again does not restore the names.
    owner
        .ok(&router, share("last", 1, 5, true, Some(true)))
        .await;
    owner
        .ok(&router, visibility("private", &game, 1, 1, "private"))
        .await;
    for step in ["private", "public"] {
        if step == "public" {
            owner
                .ok(&router, visibility("public", &game, 2, 1, "public"))
                .await;
        }
        let seen = owner.ok(&router, get.clone()).await;
        assert_names(&seen, None);
        assert_eq!(seen["showOwner"], false);
        assert_eq!(
            owner.ok(&router, list.clone()).await["revisions"][0]["showOwner"],
            false
        );
        assert_eq!(
            reader.send(&router, get.clone()).await.0,
            StatusCode::NOT_FOUND
        );
    }
}

#[tokio::test]
async fn share_owner_choice_survives_the_previous_release_without_stale_disclosure() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let (game, revision, share) = shareable(&router, &owner).await;
    let get = json!({"type":"revision","gameId":game,"revisionId":revision});
    owner.ok(&router, share("before", 1, 0, true, None)).await;

    // A database last written before the companion table existed migrates in place.
    let db = accounts_db(&site);
    db.execute_batch(
        "DROP TRIGGER clear_share_owner_after_update;
         DROP TABLE workspace_revision_share_owners;",
    )
    .unwrap();
    let share_columns = |db: &Connection| -> i64 {
        db.query_row(
            "SELECT count(*) FROM pragma_table_info('workspace_revision_shares')",
            [],
            |row| row.get(0),
        )
        .unwrap()
    };
    drop(db);
    let auth = Auth::open(&site.data_dir())
        .unwrap()
        .with_clock(Clock::new(|| UNIX_EPOCH + Duration::from_secs(START)));
    let router = app(Config::new(auth));
    let owner = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;
    assert_names(&reader.ok(&router, get.clone()).await, None);
    owner
        .ok(&router, share("show", 1, 1, true, Some(true)))
        .await;
    assert_names(
        &reader.ok(&router, get.clone()).await,
        Some("Orchard Spins"),
    );

    let db = accounts_db(&site);
    assert_eq!(count(&db, "workspace_revision_share_owners"), 1);
    assert_eq!(
        db.query_row(
            "SELECT version FROM workspace_revision_schema WHERE singleton = 1",
            [],
            |row| row.get::<_, i64>(0),
        )
        .unwrap(),
        1,
        "the previous binary only accepts schema version 1"
    );
    assert_eq!(
        share_columns(&db),
        4,
        "the previous binary inserts shares by position"
    );
    // The preceding binary's share UPSERT, sent while the link is already shared.
    db.execute(
        "INSERT INTO workspace_revision_shares VALUES (?1, ?2, 3, 1)
         ON CONFLICT (game_id, revision_id) DO UPDATE
         SET version = excluded.version, audience_revision = excluded.audience_revision",
        (&game, &revision),
    )
    .unwrap();
    assert_eq!(count(&db, "workspace_revision_share_owners"), 0);
    drop(db);
    assert_names(&reader.ok(&router, get.clone()).await, None);
    assert_eq!(
        owner.ok(&router, get.clone()).await["showOwner"],
        false,
        "a restart on the new release must not restore the choice"
    );

    // The preceding binary's delete removes shares without knowing the companion table.
    owner
        .ok(&router, share("reshow", 1, 3, true, Some(true)))
        .await;
    let db = accounts_db(&site);
    db.execute(
        "DELETE FROM workspace_revision_shares WHERE game_id = ?1",
        [&game],
    )
    .unwrap();
    assert_eq!(count(&db, "workspace_revision_share_owners"), 0);
    drop(db);

    owner
        .ok(&router, share("final", 1, 0, true, Some(true)))
        .await;
    owner
        .ok(
            &router,
            json!({"type":"deleteGame","operationId":"delete","gameId":game}),
        )
        .await;
    let db = accounts_db(&site);
    assert_eq!(count(&db, "workspace_revision_share_owners"), 0);
    assert_eq!(count(&db, "workspace_revision_shares"), 0);
}

#[tokio::test]
async fn revision_editor_storage_survives_binary_rollback_without_stale_data() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let game = owner
        .create(&router, "new-editor", "Editor", "private")
        .await;
    let definition = lines_definition("Editor data", "0.75");
    let read = json!({"type":"versionedDraft","gameId":game});
    owner
        .ok(
            &router,
            json!({
                "type":"saveVersionedDraft","operationId":"editor-save","gameId":game,
                "expectedDraftVersion":0,"definition":definition,"editor":"{\"symbols\":[]}"
            }),
        )
        .await;
    assert_eq!(
        owner.ok(&router, read.clone()).await["editor"],
        "{\"symbols\":[]}"
    );

    let db = Connection::open(site.data_dir().join("accounts.sqlite3")).unwrap();
    let version: i64 = db
        .query_row(
            "SELECT version FROM workspace_revision_schema WHERE singleton = 1",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        version, 1,
        "the previous binary only accepts schema version 1"
    );
    // The preceding binary's draft UPSERT writes the base columns only.
    db.execute(
        "INSERT INTO workspace_versioned_drafts VALUES (?1, 2, ?2, NULL)
         ON CONFLICT (game_id) DO UPDATE SET version = excluded.version,
             definition = excluded.definition, dependencies = excluded.dependencies",
        (&game, &definition),
    )
    .unwrap();
    drop(db);
    let reopened = site.router();
    let owner = Client::new(&reopened, MEMBER).await;
    let draft = owner.ok(&reopened, read).await;
    assert_eq!(draft["draftVersion"], 2);
    assert!(draft.get("editor").is_none());
}
#[tokio::test]
async fn studio_library_keeps_private_templates_and_imports_atomic() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let member = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;
    let list = json!({"type":"listStudioTemplates"});
    assert_eq!(
        member.ok(&router, list.clone()).await["templates"],
        json!([])
    );
    let save = json!({
        "type":"saveStudioTemplate", "templateId": UNKNOWN, "title":"Mixed reels",
        "definition":lines_definition("Original", "1"), "editor":"{}"
    });
    let created = member.ok(&router, save.clone()).await;
    assert_eq!(member.ok(&router, save).await, created);
    assert_eq!(reader.ok(&router, list).await["templates"], json!([]));
    let fork = json!({
        "type":"forkStudioTemplate", "templateId":UNKNOWN, "title":"Copy", "operationId":"library-copy"
    });
    assert_eq!(
        reader.send(&router, fork.clone()).await.0,
        StatusCode::NOT_FOUND
    );
    let copy = member.ok(&router, fork.clone()).await;
    assert_eq!(member.ok(&router, fork).await, copy);
    let game = copy["gameId"].as_str().unwrap();
    let original = member
        .ok(&router, json!({"type":"versionedDraft","gameId":game}))
        .await;
    assert_eq!(original["definition"], lines_definition("Original", "1"));
    assert_eq!(original["origin"]["kind"], "template");
    assert_eq!(member.send(&router, json!({
        "type":"importStudioDraft", "title":"Bad", "operationId":"bad-import", "format":"definition",
        "definition":"{}", "editor":"{}"
    })).await.0, StatusCode::UNPROCESSABLE_ENTITY);
    let games = member
        .ok(&router, json!({"type":"list","scope":"owned"}))
        .await;
    assert_eq!(games["games"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn studio_templates_preserve_owned_draft_provenance_and_retry_revoked_shares() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;
    let game = owner
        .create(&router, "library-source", "Source", "private")
        .await;
    let definition = lines_definition("Original", "1");
    owner
        .ok(
            &router,
            json!({
                "type":"saveVersionedDraft","operationId":"save","gameId":game,
                "expectedDraftVersion":0,"definition":definition,"editor":"{}"
            }),
        )
        .await;
    let named = owner
        .ok(
            &router,
            json!({
                "type":"nameRevision","operationId":"name","gameId":game,
                "expectedDraftVersion":1,"name":"Shared origin"
            }),
        )
        .await;
    let revision = &named["revisionId"];
    let share = |operation: &str, expected: u32, shared: bool| {
        json!({
            "type":"setRevisionSharing","gameId":game,"revisionId":revision,"operationId":operation,
            "expectedVisibilityRevision":2,"expectedShareVersion":expected,"shared":shared
        })
    };
    let save_revision = |template: &str| {
        json!({
            "type":"saveStudioRevisionTemplate","gameId":game,"revisionId":revision,
            "templateId":template,"title":"Revision template"
        })
    };
    assert_eq!(
        reader.send(&router, save_revision(UNKNOWN)).await.0,
        StatusCode::NOT_FOUND
    );
    owner.ok(&router, save_revision(UNKNOWN)).await;
    owner
        .ok(&router, visibility("public-library", &game, 1, 1, "public"))
        .await;
    owner.ok(&router, share("share-library", 0, true)).await;
    let receipt = reader.ok(&router, save_revision(UNKNOWN)).await;
    let copy = reader
        .ok(
            &router,
            json!({
                "type":"copyRevision","gameId":game,"revisionId":revision,"title":"Copy",
                "operationId":"copy-for-library","requireEditor":true
            }),
        )
        .await;
    let other = "00000000-0000-4000-8000-000000000002";
    owner.ok(&router, share("revoke-library", 1, false)).await;
    assert_eq!(reader.ok(&router, save_revision(UNKNOWN)).await, receipt);
    assert_eq!(
        reader.send(&router, save_revision(other)).await.0,
        StatusCode::NOT_FOUND
    );
    owner.ok(&router, save_revision(other)).await;

    let save_draft = |source: &Value, template: &str| {
        json!({
            "type":"saveStudioTemplate","templateId":template,"sourceGameId":source,
            "title":"Draft template","definition":definition,"editor":"{}"
        })
    };
    assert_eq!(
        reader
            .send(&router, save_draft(&json!(game), other))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    let saved = reader.ok(&router, save_draft(&copy["gameId"], other)).await;
    assert_eq!(
        reader.ok(&router, save_draft(&copy["gameId"], other)).await,
        saved
    );
    let fork = reader.ok(&router, json!({
        "type":"forkStudioTemplate","templateId":other,"title":"Fork","operationId":"fork-library"
    })).await;
    let original =
        json!({"kind":"revision","gameId":game,"revisionId":revision,"title":"Shared origin"});
    let draft = reader
        .ok(
            &router,
            json!({"type":"versionedDraft","gameId":fork["gameId"]}),
        )
        .await;
    assert_eq!(draft["origin"]["source"]["gameId"], copy["gameId"]);
    assert_eq!(draft["origin"]["source"]["source"], original);
    let renewed = "00000000-0000-4000-8000-000000000003";
    reader
        .ok(&router, save_draft(&fork["gameId"], renewed))
        .await;
    let template = reader
        .ok(
            &router,
            json!({"type":"studioTemplate","templateId":renewed}),
        )
        .await;
    assert_eq!(template["origin"]["source"], original);
    assert_eq!(
        reader
            .send(
                &router,
                json!({
                    "type":"revision","gameId":game,"revisionId":revision
                })
            )
            .await
            .0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn lifecycle_search_counts_pagination_and_non_owner_isolation() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;

    let g1 = owner.create(&router, "c1", "Alpha Game", "private").await;
    site.advance(10);
    let g2 = owner
        .create(&router, "c2", "Beta tester match", "private")
        .await;
    site.advance(10);
    let g3 = owner.create(&router, "c3", "Gamma Game", "public").await;
    completed(&site, &g3);
    site.advance(10);
    let g4 = owner
        .create(&router, "c4", "Delta Archived", "private")
        .await;

    // Give g1 a Studio 1.x versioned draft (which also bumps g1's saved_at past g2/g3/g4!).
    site.advance(10);
    owner
        .ok(
            &router,
            json!({
                "type": "saveVersionedDraft",
                "operationId": "sv1",
                "gameId": g1,
                "expectedDraftVersion": 0,
                "definition": lines_definition("Alpha", "1"),
                "editor": "{}"
            }),
        )
        .await;

    // Archive g4 so we have 3 active and 1 archived.
    site.advance(10);
    let arch = owner
        .ok(
            &router,
            json!({"type": "setArchived", "operationId": "arch-g4", "gameId": g4, "archived": true}),
        )
        .await;
    assert_eq!(arch["archivedAt"], START + 50);

    // Non-owner gets 404 on every lifecycle write and on archived game reads.
    for op in [
        json!({"type": "renameGame", "operationId": "r-nope", "gameId": g1, "title": "Stolen"}),
        json!({"type": "setArchived", "operationId": "a-nope", "gameId": g1, "archived": true}),
        json!({"type": "duplicateGame", "operationId": "d-nope", "gameId": g1}),
        json!({"type": "deleteGame", "operationId": "del-nope", "gameId": g1}),
        json!({"type": "detail", "gameId": g4}),
        json!({"type": "open", "gameId": g4}),
    ] {
        let resp = reader.send(&router, op).await;
        assert_eq!(
            (resp.0, code(&resp)),
            (StatusCode::NOT_FOUND, "game_not_found")
        );
    }

    // Title-only search on `owned`: searching owner's own username ("tester") matches ONLY g2 ("Beta tester match"),
    // NOT g1 or g3, while account-wide `counts` still reports { active: 3, archived: 1 }!
    let searched = owner
        .ok(
            &router,
            json!({"type": "list", "scope": "owned", "search": MEMBER}),
        )
        .await;
    assert_eq!(searched["counts"], json!({"active": 3, "archived": 1}));
    let ids: Vec<&str> = searched["games"]
        .as_array()
        .unwrap()
        .iter()
        .map(|g| g["gameId"].as_str().unwrap())
        .collect();
    assert_eq!(ids, vec![g2.as_str()]);

    // Title-only search on `archived`: searching owner's own username returns 0 matches while counts stay {3, 1}.
    let arch_search = owner
        .ok(
            &router,
            json!({"type": "list", "scope": "archived", "search": MEMBER}),
        )
        .await;
    assert_eq!(arch_search["counts"], json!({"active": 3, "archived": 1}));
    assert!(arch_search["games"].as_array().unwrap().is_empty());

    // Public scope STILL matches owner's username and omits `counts`.
    let pub_search = reader
        .ok(
            &router,
            json!({"type": "list", "scope": "public", "search": MEMBER}),
        )
        .await;
    assert!(pub_search.get("counts").is_none());
    assert_eq!(pub_search["games"].as_array().unwrap().len(), 1);
    assert_eq!(pub_search["games"][0]["gameId"], g3);

    // Multi-page cursor pagination on `owned` ordered by (saved_at DESC, id DESC):
    // Current saved_at order: g1 (START+40, hasStudioDraft: true), g3 (START+20), g2 (START+10).
    let p1 = owner
        .ok(
            &router,
            json!({"type": "list", "scope": "owned", "limit": 2}),
        )
        .await;
    assert_eq!(p1["counts"], json!({"active": 3, "archived": 1}));
    assert_eq!(p1["games"][0]["gameId"], g1);
    assert_eq!(p1["games"][0]["hasStudioDraft"], true);
    assert!(p1["games"][0]["archivedAt"].is_null());
    assert_eq!(p1["games"][1]["gameId"], g3);
    assert_eq!(p1["games"][1]["hasStudioDraft"], false);
    assert_eq!(p1["next"]["time"], START + 20);
    assert_eq!(p1["next"]["gameId"], g3);

    let p2 = owner
        .ok(
            &router,
            json!({"type": "list", "scope": "owned", "limit": 2, "after": p1["next"]}),
        )
        .await;
    assert_eq!(p2["counts"], json!({"active": 3, "archived": 1}));
    assert_eq!(p2["games"].as_array().unwrap().len(), 1);
    assert_eq!(p2["games"][0]["gameId"], g2);
    assert!(p2["next"].is_null());

    // Re-saving the oldest active game (g2) via renameGame bumps its saved_at to the top!
    site.advance(10);
    let renamed = owner
        .ok(
            &router,
            json!({"type": "renameGame", "operationId": "ren-g2", "gameId": g2, "title": "Beta Renamed"}),
        )
        .await;
    assert_eq!(renamed["title"], "Beta Renamed");
    assert_eq!(renamed["savedAt"], START + 60);
    assert!(renamed["archivedAt"].is_null());

    // Multi-page cursor pagination after bumping g2 visits g2 -> g1 -> g3 without missing any game.
    let mut seen = Vec::new();
    let mut cursor = Value::Null;
    loop {
        let mut req = json!({"type": "list", "scope": "owned", "limit": 1});
        if !cursor.is_null() {
            req["after"] = cursor;
        }
        let page = owner.ok(&router, req).await;
        for row in page["games"].as_array().unwrap() {
            seen.push(row["gameId"].as_str().unwrap().to_owned());
        }
        if page["next"].is_null() {
            break;
        }
        cursor = page["next"].clone();
    }
    assert_eq!(seen, vec![g2.clone(), g1.clone(), g3.clone()]);

    // Archive g2 later than g4 and verify `archived` scope paginates by archived_at DESC.
    site.advance(10);
    owner
        .ok(
            &router,
            json!({"type": "setArchived", "operationId": "arch-g2", "gameId": g2, "archived": true}),
        )
        .await;
    let a1 = owner
        .ok(
            &router,
            json!({"type": "list", "scope": "archived", "limit": 1}),
        )
        .await;
    assert_eq!(a1["counts"], json!({"active": 2, "archived": 2}));
    assert_eq!(a1["games"][0]["gameId"], g2);
    assert_eq!(a1["next"]["time"], START + 70);
    let a2 = owner
        .ok(
            &router,
            json!({"type": "list", "scope": "archived", "limit": 1, "after": a1["next"]}),
        )
        .await;
    assert_eq!(a2["games"][0]["gameId"], g4);
    assert!(a2["next"].is_null());
}

#[tokio::test]
async fn archiving_revokes_public_and_shared_access_and_enforces_operation_matrix() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;

    let game = owner
        .create(&router, "pub-1", "Shared Public", "public")
        .await;
    // Append a real 0.x run (contentRevision -> 2, publishes to Scope::Public) and a 0.x draft (contentRevision -> 3).
    let run_receipt = owner
        .ok(&router, append(&game, RUN, "app-1", 1, solar(90_000)))
        .await;
    assert_eq!(run_receipt["contentRevision"], 2);
    let draft_receipt = owner
        .ok(
            &router,
            draft("dr-1", &game, 2, "symbols", json!({"name": "v0"})),
        )
        .await;
    assert_eq!(draft_receipt["contentRevision"], 3);

    // Save a Studio 1.x draft + editor, name a revision, and share it publicly.
    let definition = lines_definition("ArchivedLines", "1");
    owner
        .ok(
            &router,
            json!({
                "type": "saveVersionedDraft",
                "operationId": "svd-1",
                "gameId": game,
                "expectedDraftVersion": 0,
                "definition": definition,
                "editor": "{\"tab\":\"symbols\"}"
            }),
        )
        .await;
    let rev = owner
        .ok(
            &router,
            json!({
                "type": "nameRevision",
                "operationId": "nr-1",
                "gameId": game,
                "expectedDraftVersion": 1,
                "name": "Published rev"
            }),
        )
        .await;
    let rev_id = rev["revisionId"].as_str().unwrap().to_owned();
    owner
        .ok(
            &router,
            json!({
                "type": "setRevisionSharing",
                "operationId": "share-1",
                "gameId": game,
                "revisionId": rev_id,
                "expectedVisibilityRevision": 1,
                "expectedShareVersion": 0,
                "shared": true
            }),
        )
        .await;

    // Owner and non-owner open the public game (creating workspace_recent rows) and reader reads the shared revision.
    owner
        .ok(&router, json!({"type": "open", "gameId": game}))
        .await;
    assert_eq!(
        owner.ok(&router, json!({"type": "recent"})).await["games"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    reader
        .ok(&router, json!({"type": "open", "gameId": game}))
        .await;
    reader
        .ok(
            &router,
            json!({"type": "revision", "gameId": game, "revisionId": rev_id}),
        )
        .await;
    assert_eq!(
        reader.ok(&router, json!({"type": "recent"})).await["games"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    // Archive the public game.
    site.advance(20);
    let archived = owner
        .ok(
            &router,
            json!({"type": "setArchived", "operationId": "arch-1", "gameId": game, "archived": true}),
        )
        .await;
    assert_eq!(archived["visibility"], "private");
    assert_eq!(archived["visibilityRevision"], 2);
    assert_eq!(archived["archivedAt"], START + 20);

    // Second archive call with a new operationId is idempotent (keeps original archivedAt & visibilityRevision).
    site.advance(5);
    let archived_again = owner
        .ok(
            &router,
            json!({"type": "setArchived", "operationId": "arch-2", "gameId": game, "archived": true}),
        )
        .await;
    assert_eq!(archived_again, archived);

    // Public list, owner recent, non-owner recent, and non-owner game/revision reads/copies are hidden/revoked.
    assert!(
        reader
            .ok(&router, json!({"type": "list", "scope": "public"}))
            .await["games"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(
        owner.ok(&router, json!({"type": "recent"})).await["games"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(
        reader.ok(&router, json!({"type": "recent"})).await["games"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    for op in [
        json!({"type": "detail", "gameId": game}),
        json!({"type": "open", "gameId": game}),
        json!({"type": "runs", "gameId": game}),
        json!({"type": "run", "gameId": game, "runId": RUN}),
        json!({"type": "revision", "gameId": game, "revisionId": rev_id}),
        json!({"type": "copyRevision", "operationId": "r-cr", "gameId": game, "revisionId": rev_id, "title": "Nope"}),
        json!({"type": "saveStudioRevisionTemplate", "templateId": UNKNOWN, "gameId": game, "revisionId": rev_id, "title": "Nope"}),
    ] {
        assert_eq!(reader.send(&router, op).await.0, StatusCode::NOT_FOUND);
    }

    // All 9 mutating writes are blocked for the owner with 409 game_archived.
    let archived_audience = json!({"visibility": "private", "visibilityRevision": 2});
    for op in [
        draft("m-draft", &game, 3, "solar-ridge", json!({"a": 1})),
        json!({
            "type": "setSelection", "operationId": "m-sel", "gameId": game,
            "expectedContentRevision": 3, "activeModel": "solar-ridge", "view": "targets", "selectedRunId": null
        }),
        json!({
            "type": "saveVersionedDraft", "operationId": "m-svd", "gameId": game,
            "expectedDraftVersion": 1, "definition": definition, "editor": "{}"
        }),
        json!({
            "type": "nameRevision", "operationId": "m-nr", "gameId": game,
            "expectedDraftVersion": 1, "name": "Blocked"
        }),
        json!({
            "type": "appendRun", "operationId": "m-app", "gameId": game,
            "runId": "22222222-2222-4222-8222-222222222222",
            "expectedContentRevision": 3, "expectedAudience": archived_audience,
            "origin": "generated", "spec": solar(90_000)
        }),
        json!({
            "type": "replaceSwaps", "operationId": "m-swap", "gameId": game, "runId": RUN,
            "expectedContentRevision": 3, "expectedAudience": archived_audience,
            "swaps": []
        }),
        visibility("m-vis", &game, 2, 3, "public"),
        json!({
            "type": "setRevisionSharing", "operationId": "m-share", "gameId": game,
            "revisionId": rev_id, "expectedVisibilityRevision": 2, "expectedShareVersion": 1, "shared": true
        }),
        json!({"type": "renameGame", "operationId": "m-ren", "gameId": game, "title": "Blocked"}),
    ] {
        let resp = owner.send(&router, op.clone()).await;
        assert_eq!(
            (resp.0, code(&resp)),
            (StatusCode::CONFLICT, "game_archived"),
            "expected 409 game_archived for {op}"
        );
    }

    // Owner read-only inspection still succeeds on the archived game.
    let detail = owner
        .ok(&router, json!({"type": "detail", "gameId": game}))
        .await;
    assert_eq!(detail["archivedAt"], START + 20);
    owner
        .ok(&router, json!({"type": "open", "gameId": game}))
        .await;
    owner
        .ok(&router, json!({"type": "runs", "gameId": game}))
        .await;
    owner
        .ok(
            &router,
            json!({"type": "run", "gameId": game, "runId": RUN}),
        )
        .await;
    owner
        .ok(&router, json!({"type": "versionedDraft", "gameId": game}))
        .await;
    owner
        .ok(&router, json!({"type": "revisions", "gameId": game}))
        .await;
    owner
        .ok(
            &router,
            json!({"type": "revision", "gameId": game, "revisionId": rev_id}),
        )
        .await;

    // Owner non-mutating forks into fresh active games or templates succeed on the archived game.
    let dup = owner
        .ok(
            &router,
            json!({"type": "duplicateGame", "operationId": "fork-dup", "gameId": game}),
        )
        .await;
    assert!(dup["archivedAt"].is_null());
    assert_eq!(dup["visibility"], "private");
    owner
        .ok(
            &router,
            json!({
                "type": "copyRun", "operationId": "fork-cr", "gameId": game,
                "runId": RUN, "expectedRevision": 3, "visibility": "private"
            }),
        )
        .await;
    owner
        .ok(
            &router,
            json!({
                "type": "copyRevision", "operationId": "fork-crev", "gameId": game,
                "revisionId": rev_id, "title": "From archived rev"
            }),
        )
        .await;
    owner
        .ok(
            &router,
            json!({
                "type": "copyConflict", "operationId": "fork-cc", "gameId": game,
                "baseContentRevision": 3, "title": "Conflict fork", "changes": []
            }),
        )
        .await;
    owner
        .ok(
            &router,
            json!({
                "type": "copyLegacyDraft", "operationId": "fork-cld", "title": "Legacy fork",
                "source": {"kind": "draft", "gameId": game, "revision": 3, "model": "symbols"},
                "definition": definition, "editor": "{}"
            }),
        )
        .await;
    owner
        .ok(
            &router,
            json!({
                "type": "saveStudioTemplate", "templateId": UNKNOWN, "sourceGameId": game,
                "title": "From archived draft", "definition": definition, "editor": "{}"
            }),
        )
        .await;
    owner
        .ok(
            &router,
            json!({
                "type": "saveStudioRevisionTemplate",
                "templateId": "00000000-0000-4000-8000-000000000009",
                "gameId": game, "revisionId": rev_id, "title": "From archived rev"
            }),
        )
        .await;

    // Restore clears archivedAt, bumps savedAt, leaves visibility private, and re-enables mutations.
    site.advance(30);
    let restored = owner
        .ok(
            &router,
            json!({"type": "setArchived", "operationId": "restore-1", "gameId": game, "archived": false}),
        )
        .await;
    assert!(restored["archivedAt"].is_null());
    assert_eq!(restored["visibility"], "private");
    assert_eq!(restored["visibilityRevision"], 2);
    assert_eq!(restored["savedAt"], START + 55);

    // Restoring brings the game back to the owner's recent list while non-owners stay removed.
    let owner_recent = owner.ok(&router, json!({"type": "recent"})).await;
    assert_eq!(owner_recent["games"].as_array().unwrap().len(), 1);
    assert_eq!(owner_recent["games"][0]["gameId"], game);
    assert!(
        reader.ok(&router, json!({"type": "recent"})).await["games"]
            .as_array()
            .unwrap()
            .is_empty()
    );

    let renamed = owner
        .ok(
            &router,
            json!({"type": "renameGame", "operationId": "ren-restored", "gameId": game, "title": "Back Active"}),
        )
        .await;
    assert_eq!(renamed["title"], "Back Active");
}

#[tokio::test]
async fn duplicate_game_copies_studio_and_legacy_drafts_aligns_history_floor_and_enforces_max_games()
 {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;

    // Multi-byte UTF-8 title at MAX_TITLE_BYTES (128 x 4-byte emoji = 512 bytes).
    let long_title = "🎰".repeat(128);
    assert_eq!(long_title.len(), 512);
    let source = owner
        .create(&router, "src-create", &long_title, "public")
        .await;

    // Add 0.x draft, set activeModel to "symbols", and add Studio 1.x draft + editor.
    owner
        .ok(
            &router,
            draft("src-d1", &source, 1, "symbols", json!({"slots": 5})),
        )
        .await;
    owner
        .ok(
            &router,
            json!({
                "type": "setSelection", "operationId": "src-sel", "gameId": source,
                "expectedContentRevision": 2, "activeModel": "symbols", "view": "targets", "selectedRunId": null
            }),
        )
        .await;
    let definition = lines_definition("Duplicated", "2");
    owner
        .ok(
            &router,
            json!({
                "type": "saveVersionedDraft", "operationId": "src-svd", "gameId": source,
                "expectedDraftVersion": 0, "definition": definition, "editor": "{\"zoom\":2}"
            }),
        )
        .await;

    // Duplicate without explicit title/visibility -> UTF-8-safe truncated "<prefix> (Copy)", private, aligned floor=2.
    let dup = owner
        .ok(
            &router,
            json!({"type": "duplicateGame", "operationId": "dup-1", "gameId": source}),
        )
        .await;
    let dup_id = dup["gameId"].as_str().unwrap().to_owned();
    let dup_title = dup["title"].as_str().unwrap();
    assert!(dup_title.len() <= 512, "title must fit MAX_TITLE_BYTES");
    assert!(dup_title.ends_with(" (Copy)"), "{dup_title}");
    assert_eq!(dup["visibility"], "private");
    assert!(dup["archivedAt"].is_null());
    assert_eq!(dup["hasStudioDraft"], true);
    assert_eq!(dup["contentRevision"], 2);

    // Check Studio 1.x draft, editor, and duplicate origin.
    let dup_vd = owner
        .ok(&router, json!({"type": "versionedDraft", "gameId": dup_id}))
        .await;
    assert_eq!(dup_vd["draftVersion"], 1);
    assert_eq!(dup_vd["definition"], definition);
    assert_eq!(dup_vd["editor"], "{\"zoom\":2}");
    assert_eq!(
        dup_vd["origin"],
        json!({"kind": "duplicate", "gameId": source, "title": long_title})
    );

    // Check 0.x working state and drafts.
    let dup_detail = owner
        .ok(&router, json!({"type": "detail", "gameId": dup_id}))
        .await;
    assert_eq!(dup_detail["working"]["activeModel"], "symbols");
    assert_eq!(dup_detail["working"]["view"], "targets");
    assert!(dup_detail["working"]["selectedRunId"].is_null());
    assert_eq!(
        dup_detail["working"]["drafts"]["symbols"],
        json!({"slots": 5})
    );

    // copyConflict from the duplicated game's base revision (2) must preserve copied 0.x drafts!
    let recovered = owner
        .ok(
            &router,
            json!({
                "type": "copyConflict",
                "operationId": "dup-cc",
                "gameId": dup_id,
                "baseContentRevision": 2,
                "title": "Conflict from duplicate",
                "changes": []
            }),
        )
        .await;
    let rec_detail = owner
        .ok(
            &router,
            json!({"type": "detail", "gameId": recovered["gameId"]}),
        )
        .await;
    assert_eq!(rec_detail["working"]["activeModel"], "symbols");
    assert_eq!(
        rec_detail["working"]["drafts"]["symbols"],
        json!({"slots": 5})
    );

    // Enforces MAX_GAMES (4096) on duplicateGame.
    {
        let db = raw(&site);
        let owner_id: i64 = db
            .query_row(
                "SELECT id FROM accounts WHERE username = ?1",
                [MEMBER],
                |row| row.get(0),
            )
            .unwrap();
        let existing: i64 = db
            .query_row(
                "SELECT count(*) FROM workspace_games WHERE owner_id = ?1",
                [owner_id],
                |row| row.get(0),
            )
            .unwrap();
        let tx = db.unchecked_transaction().unwrap();
        for idx in existing..4096 {
            let gid = format!("00000000-0000-4000-8000-{idx:012}");
            tx.execute(
                "INSERT INTO workspace_games (id, owner_id, title, visibility, created_at, saved_at)
                 VALUES (?1, ?2, 'Filler', 'private', ?3, ?3)",
                (&gid, owner_id, START as i64),
            )
            .unwrap();
            tx.execute(
                "INSERT INTO workspace_working (game_id, active_model, view) VALUES (?1, 'solar-ridge', 'targets')",
                [&gid],
            )
            .unwrap();
        }
        tx.commit().unwrap();
    }
    let at_limit = owner
        .send(
            &router,
            json!({"type": "duplicateGame", "operationId": "dup-limit", "gameId": source}),
        )
        .await;
    assert_eq!(
        (at_limit.0, code(&at_limit)),
        (StatusCode::UNPROCESSABLE_ENTITY, "game_storage_limit")
    );
}

#[tokio::test]
async fn delete_game_cascades_complex_fks_reclaims_jobs_and_exports_and_preserves_idempotency_and_copies()
 {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;

    let game = owner
        .create(&router, "op-create", "Complex Game", "public")
        .await;
    let run1 = RUN;
    let run2 = "22222222-2222-4222-8222-222222222222";
    // Append run1 and chained variant run2 (so workspace_runs.source_id is populated AND workspace_working.view = 'run'!).
    owner
        .ok(&router, append(&game, run1, "op-r1", 1, solar(90_000)))
        .await;
    owner
        .ok(
            &router,
            json!({
                "type": "appendRun", "operationId": "op-r2", "gameId": game, "runId": run2,
                "expectedContentRevision": 2, "expectedAudience": {"visibility": "public", "visibilityRevision": 1},
                "origin": "variant", "sourceRunId": run1, "spec": solar(90_000)
            }),
        )
        .await;
    // Reader opens and pins selected_run_id in workspace_recent.
    reader
        .ok(&router, json!({"type": "open", "gameId": game}))
        .await;
    reader
        .ok(
            &router,
            json!({"type": "position", "gameId": game, "selectedRunId": run2}),
        )
        .await;
    // Add 0.x draft + Studio 1.x draft + editor + chained named revisions (parent_id populated) + share.
    owner
        .ok(
            &router,
            draft("op-d0", &game, 3, "solar-ridge", json!({"x": 1})),
        )
        .await;
    let def1 = lines_definition("Rev1", "1");
    let def2 = lines_definition("Rev2", "2");
    owner
        .ok(
            &router,
            json!({
                "type": "saveVersionedDraft", "operationId": "op-svd1", "gameId": game,
                "expectedDraftVersion": 0, "definition": def1, "editor": "{}"
            }),
        )
        .await;
    let rev1 = owner
        .ok(
            &router,
            json!({
                "type": "nameRevision", "operationId": "op-nr1", "gameId": game,
                "expectedDraftVersion": 1, "name": "R1"
            }),
        )
        .await;
    owner
        .ok(
            &router,
            json!({
                "type": "saveVersionedDraft", "operationId": "op-svd2", "gameId": game,
                "expectedDraftVersion": 1, "definition": def2, "editor": "{}"
            }),
        )
        .await;
    let rev2 = owner
        .ok(
            &router,
            json!({
                "type": "nameRevision", "operationId": "op-nr2", "gameId": game,
                "expectedDraftVersion": 2, "name": "R2"
            }),
        )
        .await;
    owner
        .ok(
            &router,
            json!({
                "type": "setRevisionSharing", "operationId": "op-sh", "gameId": game,
                "revisionId": rev2["revisionId"], "expectedVisibilityRevision": 1,
                "expectedShareVersion": 0, "shared": true
            }),
        )
        .await;

    // Create independent copies & personal template that MUST survive deletion!
    let dup = owner
        .ok(
            &router,
            json!({"type": "duplicateGame", "operationId": "op-dup", "gameId": game}),
        )
        .await;
    let copy_run = owner
        .ok(
            &router,
            json!({
                "type": "copyRun", "operationId": "op-crun", "gameId": game,
                "runId": run2, "expectedRevision": 4, "visibility": "private"
            }),
        )
        .await;
    let copy_rev = owner
        .ok(
            &router,
            json!({
                "type": "copyRevision", "operationId": "op-crev", "gameId": game,
                "revisionId": rev1["revisionId"], "title": "Independent rev copy"
            }),
        )
        .await;
    owner
        .ok(
            &router,
            json!({
                "type": "saveStudioTemplate", "templateId": UNKNOWN, "sourceGameId": game,
                "title": "Independent template", "definition": def2, "editor": "{}"
            }),
        )
        .await;

    // Perform a rename before delete so we can test retrying renameGame after delete -> 404.
    owner
        .ok(
            &router,
            json!({"type": "renameGame", "operationId": "op-ren-before-del", "gameId": game, "title": "Renamed"}),
        )
        .await;

    // Attach draft, optimizer, and revision generation_jobs + a released export_packages reservation to `game`.
    {
        let db = raw(&site);
        let owner_id: i64 = db
            .query_row(
                "SELECT id FROM accounts WHERE username = ?1",
                [MEMBER],
                |row| row.get(0),
            )
            .unwrap();
        let start = START as i64;
        for (jid, driver, state, expires_at, gid) in [
            (
                "10000000000000000000000000000001",
                "lines-generation-v1",
                "succeeded",
                Some(start + 86_400),
                Some(game.as_str()),
            ),
            (
                "10000000000000000000000000000002",
                "lines-optimizer-v2",
                "queued",
                None,
                Some(game.as_str()),
            ),
            (
                "10000000000000000000000000000003",
                "lines-generation-v1",
                "succeeded",
                Some(start + 86_400),
                None,
            ),
        ] {
            db.execute(
                "INSERT INTO generation_jobs
                 (owner, id, state, input_digest, snapshot_hash, seed_count, cursor, retained,
                  checkpoint_digest, reserved_bytes, created_at, expires_at, driver, game_id)
                 VALUES (?1, ?2, ?3, 'in', 'snap', 64, 64, X'5B5D', 'chk', 10240, ?4, ?5, ?6, ?7)",
                rusqlite::params![owner_id, jid, state, start, expires_at, driver, gid],
            )
            .unwrap();
            let input_bytes = if gid.is_none() {
                json!({"revision": {"gameId": game, "revisionId": rev1["revisionId"]}}).to_string()
            } else {
                "{}".to_owned()
            };
            db.execute(
                "INSERT INTO generation_artifacts (owner, job_id, kind, digest, bytes, expires_at)
                 VALUES (?1, ?2, 'input', 'd', ?3, ?4)",
                rusqlite::params![owner_id, jid, input_bytes.as_bytes(), expires_at],
            )
            .unwrap();
        }
        db.execute(
            "INSERT INTO generation_bookmarks (owner, job_id) VALUES (?1, '10000000000000000000000000000001')",
            [owner_id],
        )
        .unwrap();
        db.execute(
            "INSERT INTO artifact_reservations (owner, key, bytes, expires_at) VALUES (?1, 'exp-k1', 4096, ?2)",
            (owner_id, start + 900),
        )
        .unwrap();
        db.execute(
            "INSERT INTO export_packages
             (owner, id, run, reservation_key, kind, input_digest, result_digest, state, bytes, sha256, binding)
             VALUES (?1, 'p1', '10000000000000000000000000000001', 'exp-k1', 'development', 'i', 'r', 'released', X'0102', 's', 'b')",
            [owner_id],
        )
        .unwrap();
    }

    // Delete the game permanently!
    let del_op = json!({"type": "deleteGame", "operationId": "op-del-1", "gameId": game});
    let deleted = owner.ok(&router, del_op.clone()).await;
    assert_eq!(
        deleted,
        json!({
            "gameId": game,
            "deleted": true,
            "reclaimedJobs": 3,
            "deferredJobs": 0,
            "reclaimedExports": 1,
            "deferredExports": 0
        })
    );

    // Byte-identical receipt on retry even though the game row is gone.
    let retry_raw = send(
        &router,
        &owner.cookie,
        Method::POST,
        Some(json!({"version": 1, "context": owner.context, "operation": del_op})),
    )
    .await;
    assert_eq!(retry_raw.0, StatusCode::OK);
    assert_eq!(retry_raw.1, deleted);

    // Cross-table and same-table operationId reuse checks return 409 operation_id_reused!
    let reuse_lifecycle = owner
        .send(
            &router,
            json!({"type": "renameGame", "operationId": "op-del-1", "gameId": dup["gameId"], "title": "Clash"}),
        )
        .await;
    assert_eq!(
        (reuse_lifecycle.0, code(&reuse_lifecycle)),
        (StatusCode::CONFLICT, "operation_id_reused")
    );
    let reuse_into_writes = owner
        .send(&router, create("op-del-1", "Clash", "private"))
        .await;
    assert_eq!(
        (reuse_into_writes.0, code(&reuse_into_writes)),
        (StatusCode::CONFLICT, "operation_id_reused")
    );
    let reuse_from_writes = owner
        .send(
            &router,
            json!({"type": "renameGame", "operationId": "op-crun", "gameId": dup["gameId"], "title": "Clash"}),
        )
        .await;
    assert_eq!(
        (reuse_from_writes.0, code(&reuse_from_writes)),
        (StatusCode::CONFLICT, "operation_id_reused")
    );

    // Retrying a pre-delete renameGame operationId after the target game was deleted returns 404.
    let stale_rename = owner
        .send(
            &router,
            json!({"type": "renameGame", "operationId": "op-ren-before-del", "gameId": game, "title": "Renamed"}),
        )
        .await;
    assert_eq!(
        (stale_rename.0, code(&stale_rename)),
        (StatusCode::NOT_FOUND, "game_not_found")
    );

    // Quota reclaimed (0 reserved bytes left for owner) and deleted game is gone.
    let history_req = authed(Request::get("/api/generation/history"), &owner.cookie)
        .body(Body::empty())
        .unwrap();
    let (h_status, h_body) = router
        .clone()
        .oneshot(history_req)
        .await
        .unwrap()
        .into_parts();
    assert_eq!(h_status.status, StatusCode::OK);
    let h_json: Value = serde_json::from_slice(&body_bytes(h_body).await).unwrap();
    assert_eq!(h_json["reservedBytes"], 0);
    assert!(h_json["runs"].as_array().unwrap().is_empty());

    // Independent copies and personal template remain completely intact!
    owner
        .ok(&router, json!({"type": "detail", "gameId": dup["gameId"]}))
        .await;
    owner
        .ok(
            &router,
            json!({"type": "detail", "gameId": copy_run["gameId"]}),
        )
        .await;
    owner
        .ok(
            &router,
            json!({"type": "detail", "gameId": copy_rev["gameId"]}),
        )
        .await;
    owner
        .ok(
            &router,
            json!({"type": "studioTemplate", "templateId": UNKNOWN}),
        )
        .await;

    // Pruning: >256 lifecycle operations per account retains only the latest 256.
    for i in 0..260u32 {
        owner
            .ok(
                &router,
                json!({
                    "type": "renameGame",
                    "operationId": format!("prune-{i:04}"),
                    "gameId": dup["gameId"],
                    "title": format!("Title {i}")
                }),
            )
            .await;
    }
    let stored_ops: i64 = raw(&site)
        .query_row(
            "SELECT count(*) FROM workspace_lifecycle_operations",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(stored_ops, 256);
}

#[tokio::test]
async fn studio_summaries_are_bounded_current_and_private_to_the_owner() {
    let site = site().without_static();
    site.auth.create_member(READER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER).await;
    let reader = Client::new(&router, READER).await;
    let empty = owner
        .create(&router, "summary-empty", "Empty", "private")
        .await;
    let game = owner
        .create(&router, "summary-game", "Studio", "public")
        .await;
    completed(&site, &game);
    let editor = json!({
        "targets": {
            "cap": {"integer":"2000000"},
            "zero": {"share":{"kind":"locked","value":{"numerator":{"integer":"1"},"denominator":{"integer":"2"}}}},
            "ranges":[{
                "lower":{"integer":"1"}, "upper":{"integer":"2000000"},
                "share":{"kind":"flexible","value":{"numerator":{"integer":"1"},"denominator":{"integer":"4"}}},
                "exacts":[{"payout":{"integer":"2000000"},"share":{"kind":"locked","value":{"numerator":{"integer":"1"},"denominator":{"integer":"2"}}}}],
                "remainder":{"share":{"kind":"flexible","value":{"numerator":{"integer":"1"},"denominator":{"integer":"2"}}},
                    "mean":{"numerator":{"integer":"1"},"denominator":{"integer":"1"}}}
            }]
        }
    }).to_string();
    owner.ok(&router, json!({
        "type":"saveVersionedDraft", "operationId":"summary-draft", "gameId":game,
        "expectedDraftVersion":0, "definition":lines_definition("Studio", "1"), "editor":editor
    })).await;

    let request = json!({"type":"list","scope":"owned"});
    let list = owner.ok(&router, request.clone()).await;
    let game_ref = |page: &Value, id: &str| {
        let row = page["games"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["gameId"] == id)
            .unwrap();
        assert!(row.get("studioSummary").is_none());
        json!({
            "gameId": id, "contentRevision": row["contentRevision"], "savedAt": row["savedAt"]
        })
    };
    let reference = game_ref(&list, &game);
    let missing = json!({"gameId": UNKNOWN, "contentRevision": 1, "savedAt": START});
    let mut stale_revision = reference.clone();
    stale_revision["contentRevision"] = json!(reference["contentRevision"].as_u64().unwrap() + 1);
    let mut stale_time = reference.clone();
    stale_time["savedAt"] = json!(reference["savedAt"].as_u64().unwrap() - 1);
    let summaries = |scope, games: Vec<Value>| json!({"type": "studioSummaries", "scope": scope, "games": games});
    let lookup = summaries("owned", vec![reference.clone()]);
    let mut expected = reference.clone();
    expected["studioSummary"] = json!({
        "reels":5, "rows":3, "winModel":"lines", "targetRtp":0.75, "generated":false
    });
    assert_eq!(
        owner
            .ok(
                &router,
                summaries(
                    "owned",
                    vec![reference.clone(), game_ref(&list, &empty), missing]
                )
            )
            .await["games"],
        json!([expected])
    );
    assert_eq!(reader.ok(&router, lookup.clone()).await["games"], json!([]));
    let public = reader
        .ok(&router, json!({"type":"list","scope":"public"}))
        .await;
    assert_eq!(public["games"][0]["gameId"], game);
    assert!(public["games"][0].get("studioSummary").is_none());
    for request in [
        summaries("owned", vec![stale_revision]),
        summaries("owned", vec![stale_time]),
        summaries("archived", vec![reference.clone()]),
    ] {
        assert_eq!(owner.ok(&router, request).await["games"], json!([]));
    }
    let over_limit = (1..=21)
        .map(|id| {
            json!({
                "gameId": format!("00000000-0000-4000-8000-{id:012}"),
                "contentRevision": 1, "savedAt": START
            })
        })
        .collect();
    for request in [
        summaries("public", vec![reference.clone()]),
        summaries("owned", vec![]),
        summaries("owned", vec![reference.clone(), reference.clone()]),
        summaries("owned", over_limit),
    ] {
        let (status, payload) = owner.send(&router, request).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{payload}");
    }

    // An eligible result has two retained artifacts and a direct owner/game link.
    let db = raw(&site);
    db.execute(
        "INSERT INTO generation_jobs
            (owner,id,state,input_digest,snapshot_hash,seed_count,cursor,retained,
             checkpoint_digest,reserved_bytes,created_at,expires_at,driver,game_id)
         SELECT id,?1,'succeeded','input','snapshot',1,1,X'00','checkpoint',1,?2,?2+60,
             'lines-generation-v1',?3 FROM accounts WHERE username = ?4",
        (RUN, START as i64, &game, MEMBER),
    )
    .unwrap();
    db.execute(
        "INSERT INTO generation_runs (owner,job_id,execution_key)
         SELECT owner,id,'key' FROM generation_jobs WHERE id = ?1",
        [RUN],
    )
    .unwrap();
    for kind in ["input", "result"] {
        db.execute(
            "INSERT INTO generation_artifacts (owner,job_id,kind,digest,bytes,expires_at)
             SELECT owner,id,?2,'digest',X'00',?3+60 FROM generation_jobs WHERE id = ?1",
            (RUN, kind, START as i64),
        )
        .unwrap();
    }
    assert_eq!(
        owner.ok(&router, lookup.clone()).await["games"][0]["studioSummary"]["generated"],
        true
    );
    db.execute(
        "UPDATE generation_artifacts SET expires_at = ?1",
        [START as i64],
    )
    .unwrap();
    assert_eq!(
        owner.ok(&router, lookup.clone()).await["games"][0]["studioSummary"]["generated"],
        false
    );
    db.execute(
        "INSERT INTO generation_bookmarks (owner,job_id) SELECT owner,id FROM generation_jobs WHERE id = ?1",
        [RUN],
    ).unwrap();
    assert_eq!(
        owner.ok(&router, lookup.clone()).await["games"][0]["studioSummary"]["generated"],
        true
    );
    db.execute("UPDATE generation_jobs SET purged = 1 WHERE id = ?1", [RUN])
        .unwrap();
    assert_eq!(
        owner.ok(&router, lookup.clone()).await["games"][0]["studioSummary"]["generated"],
        false
    );

    owner.ok(&router, json!({"type":"setArchived", "operationId":"summary-archive", "gameId":game, "archived":true})).await;
    assert_eq!(owner.ok(&router, lookup).await["games"], json!([]));
    let archived = owner
        .ok(&router, json!({"type":"list","scope":"archived"}))
        .await;
    let archived_lookup = summaries("archived", vec![game_ref(&archived, &game)]);
    assert_eq!(
        owner.ok(&router, archived_lookup.clone()).await["games"][0]["studioSummary"]["targetRtp"],
        0.75
    );
    owner
        .ok(
            &router,
            json!({"type":"deleteGame","operationId":"summary-delete","gameId":game}),
        )
        .await;
    assert_eq!(owner.ok(&router, archived_lookup).await["games"], json!([]));
}
