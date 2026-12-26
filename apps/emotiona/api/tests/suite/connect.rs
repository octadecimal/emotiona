//! Connecting an OpenRouter account, with a stand-in for OpenRouter.

use crate::common;

use axum::{
    Json, Router,
    body::Body,
    extract::State,
    http::{Request, StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use common::{MEMBER, ORIGIN_VALUE, PASSWORD, TestSite, authed, body_bytes, same_origin, site};
use emotiona_api::{ChatConfig, Config, KeySecret, app};
use rusqlite::Connection;
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead as _, BufReader, Read as _, Write as _},
    net::TcpStream,
    path::Path,
    process::{Child, ChildStderr, Command, Stdio},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{net::TcpListener, sync::Semaphore, time::timeout};
use tower::ServiceExt as _;

const PATH: &str = "/api/studio/chat/openrouter";
const SECRET: &str = "00112233445566778899aabbccddeeff0123456789abcdef0123456789abcdef";
const OTHER_SECRET: &str = "ff112233445566778899aabbccddeeff0123456789abcdef0123456789abcdef";
const KEY: &str = "sk-or-v1-0123456789-the-members-key";

/// What the stand-in answers an exchange with. `Key` checks the code first.
#[derive(Clone)]
enum Act {
    Key,
    Answer(StatusCode, String),
    Redirect(String),
}

/// OpenRouter as far as connecting goes: it hands out a code for a sign-in
/// address, and exchanges each code once for whoever holds its verifier.
struct StandIn {
    origin: String,
    act: Mutex<Act>,
    /// The challenge each unused code was handed out for.
    codes: Mutex<HashMap<String, String>>,
    /// The body of every exchange.
    seen: Mutex<Vec<Value>>,
    /// An exchange passes this gate, so that a test can hold it.
    gate: Semaphore,
    arrived: Semaphore,
}

struct Return {
    code: String,
    state: String,
}

impl Return {
    fn body(&self) -> Value {
        json!({"code": self.code, "state": self.state})
    }
}

impl StandIn {
    async fn start() -> Arc<Self> {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let stand_in = Arc::new(Self {
            origin: format!("http://{}", listener.local_addr().unwrap()),
            act: Mutex::new(Act::Key),
            codes: Mutex::default(),
            seen: Mutex::default(),
            gate: Semaphore::new(1),
            arrived: Semaphore::new(0),
        });
        let router = Router::new()
            .route("/api/v1/auth/keys", post(exchange))
            .with_state(stand_in.clone());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        stand_in
    }

    fn act(&self, act: Act) {
        *self.act.lock().unwrap() = act;
    }

    /// The person allows the connection that `url` asks for.
    fn allow(&self, url: &str) -> Return {
        let query = query(url);
        let mut codes = self.codes.lock().unwrap();
        let code = format!("code-{}", query["state"]);
        codes.insert(code.clone(), query["code_challenge"].clone());
        Return {
            code,
            state: query["state"].clone(),
        }
    }

    fn exchanges(&self) -> usize {
        self.seen.lock().unwrap().len()
    }

    /// Makes the next exchange wait for [`Self::release`].
    fn hold(&self) {
        assert_eq!(self.gate.forget_permits(1), 1);
        self.arrived.forget_permits(usize::MAX >> 4);
    }

    fn release(&self) {
        self.gate.add_permits(1);
    }

    /// Returns once a held exchange has arrived.
    async fn arrival(&self) {
        let arrived = timeout(Duration::from_secs(10), self.arrived.acquire()).await;
        arrived.expect("an exchange arrives").unwrap().forget();
    }
}

async fn exchange(State(stand_in): State<Arc<StandIn>>, Json(body): Json<Value>) -> Response {
    stand_in.seen.lock().unwrap().push(body.clone());
    stand_in.arrived.add_permits(1);
    drop(stand_in.gate.acquire().await.unwrap());
    let act = stand_in.act.lock().unwrap().clone();
    match act {
        Act::Answer(status, text) => (status, text).into_response(),
        Act::Redirect(to) => {
            (StatusCode::TEMPORARY_REDIRECT, [(header::LOCATION, to)]).into_response()
        }
        Act::Key => {
            let code = body["code"].as_str().unwrap();
            let challenge = stand_in.codes.lock().unwrap().remove(code);
            let verifier = body["code_verifier"].as_str().unwrap();
            let expected = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier));
            if body["code_challenge_method"] == "S256" && challenge == Some(expected) {
                Json(json!({"key": KEY, "user_id": "user_1"})).into_response()
            } else {
                (StatusCode::FORBIDDEN, "Invalid code or code_verifier").into_response()
            }
        }
    }
}

fn query(url: &str) -> HashMap<String, String> {
    let (_, query) = url.split_once('?').unwrap();
    query
        .split('&')
        .map(|pair| {
            let (name, value) = pair.split_once('=').unwrap();
            let value = percent_encoding::percent_decode_str(value);
            (name.to_owned(), value.decode_utf8().unwrap().into_owned())
        })
        .collect()
}

/// The service with a stand-in, the root account and the member.
struct Service {
    site: TestSite,
    openrouter: Arc<StandIn>,
    router: Router,
    root: String,
    member: String,
}

impl Service {
    async fn new() -> Self {
        let site = site();
        site.auth.create_root("root", PASSWORD).unwrap();
        let openrouter = StandIn::start().await;
        let router = app(config(&site, &openrouter, Some(SECRET)));
        let root = common::sign_in(router.clone(), "root", PASSWORD).await;
        let member = common::sign_in(router.clone(), MEMBER, PASSWORD).await;
        Self {
            site,
            openrouter,
            router,
            root,
            member,
        }
    }

    /// The service started again, with what a restart keeps.
    fn restart(&mut self, secret: Option<&str>) {
        self.router = app(config(&self.site, &self.openrouter, secret));
    }

    async fn call(&self, cookie: &str, action: &str, body: Value) -> (StatusCode, Value) {
        answered(&self.router, action_request(cookie, action, &body)).await
    }

    async fn state(&self, cookie: &str) -> Value {
        let request = authed(Request::get(PATH), cookie)
            .body(Body::empty())
            .unwrap();
        let (status, body) = answered(&self.router, request).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    /// Starts to connect and returns the address to open.
    async fn begin(&self, cookie: &str) -> String {
        let (status, body) = self.call(cookie, "start", json!({})).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["url"].as_str().unwrap().to_owned()
    }

    /// Starts to connect and has the person allow it.
    async fn allowed(&self, cookie: &str) -> Return {
        self.openrouter.allow(&self.begin(cookie).await)
    }

    async fn finish(&self, cookie: &str, back: &Return) -> Value {
        let (status, body) = self.call(cookie, "finish", back.body()).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    async fn connect(&self, cookie: &str) {
        let back = self.allowed(cookie).await;
        assert_eq!(self.finish(cookie, &back).await, result("connected"));
    }

    fn database(&self) -> Connection {
        Connection::open(self.site.data_dir().join("accounts.sqlite3")).unwrap()
    }

    fn stored(&self) -> i64 {
        self.database()
            .query_row("SELECT count(*) FROM openrouter_keys", [], |row| row.get(0))
            .unwrap()
    }
}

fn config(site: &TestSite, openrouter: &StandIn, secret: Option<&str>) -> Config {
    let mut chat = ChatConfig::default();
    chat.open_to_members = true;
    chat.key_secret = secret.map(|secret| KeySecret::parse(secret).unwrap());
    chat.openrouter_stand_in = Some(openrouter.origin.clone());
    let mut config = site.config();
    config.chat = chat;
    config
}

fn action_request(cookie: &str, action: &str, body: &Value) -> Request<Body> {
    authed(Request::post(format!("{PATH}/{action}")), cookie)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

/// The status and body of an answer, which no cache may keep and which never
/// shows a key.
async fn answered(router: &Router, request: Request<Body>) -> (StatusCode, Value) {
    let response = router.clone().oneshot(request).await.unwrap();
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let status = response.status();
    let bytes = body_bytes(response.into_body()).await;
    let text = String::from_utf8(bytes.to_vec()).unwrap();
    assert!(!text.contains(KEY), "{text}");
    (status, serde_json::from_str(&text).unwrap())
}

fn result(name: &str) -> Value {
    json!({"result": name})
}

fn state(connected: bool, attempt: &str) -> Value {
    json!({"available": true, "connected": connected, "attempt": attempt})
}

fn off() -> Value {
    json!({"available": false, "connected": false, "attempt": "none"})
}

#[tokio::test]
async fn an_account_connects_and_only_an_encrypted_key_is_kept() {
    let service = Service::new().await;
    assert_eq!(service.state(&service.root).await, state(false, "none"));

    let url = service.begin(&service.root).await;
    assert!(url.starts_with(&format!("{}/auth?", service.openrouter.origin)));
    let asked = query(&url);
    assert_eq!(
        asked["callback_url"],
        format!("{ORIGIN_VALUE}/connect/openrouter")
    );
    assert_eq!(asked["code_challenge_method"], "S256");
    assert_eq!(asked["limit"], "5");
    assert_eq!(asked["expiration"], "90-days");
    assert_eq!(service.state(&service.root).await, state(false, "waiting"));

    let back = service.openrouter.allow(&url);
    assert_eq!(
        service.finish(&service.root, &back).await,
        result("connected")
    );
    assert_eq!(service.state(&service.root).await, state(true, "connected"));
    assert_eq!(service.state(&service.member).await, state(false, "none"));

    let verifier = service.openrouter.seen.lock().unwrap()[0]["code_verifier"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(!url.contains(&verifier), "the verifier leaves the service");
    for entry in fs::read_dir(service.site.data_dir()).unwrap() {
        let bytes = fs::read(entry.unwrap().path()).unwrap();
        for secret in [KEY, SECRET, &verifier, &back.code] {
            assert!(
                !bytes
                    .windows(secret.len())
                    .any(|window| window == secret.as_bytes()),
                "a data file holds {secret}"
            );
        }
    }
}

#[tokio::test]
async fn a_refusal_ends_the_attempt() {
    let service = Service::new().await;
    let back = service.allowed(&service.root).await;
    let refusal = json!({"code": null, "state": null});
    assert_eq!(
        service.call(&service.root, "finish", refusal.clone()).await,
        (StatusCode::OK, result("refused"))
    );
    assert_eq!(service.state(&service.root).await, state(false, "refused"));
    assert_eq!(service.finish(&service.root, &back).await, result("ended"));
    assert_eq!(service.openrouter.exchanges(), 0);

    // One that says whose it is counts for that attempt alone. The next attempt
    // stands after a late return from the last.
    let next = service.allowed(&service.root).await;
    let refusal_of = |back: &Return| json!({"code": null, "state": back.state});
    assert_eq!(
        service
            .call(&service.root, "finish", refusal_of(&back))
            .await,
        (StatusCode::OK, result("ended"))
    );
    assert_eq!(service.state(&service.root).await, state(false, "waiting"));
    assert_eq!(
        service
            .call(&service.root, "finish", refusal_of(&next))
            .await,
        (StatusCode::OK, result("refused"))
    );
    assert_eq!(service.state(&service.root).await, state(false, "refused"));

    // The page loaded again after a success ends nothing.
    service.connect(&service.root).await;
    assert_eq!(
        service.call(&service.root, "finish", refusal).await,
        (StatusCode::OK, result("ended"))
    );
    assert_eq!(service.state(&service.root).await, state(true, "connected"));
}

#[tokio::test]
async fn a_return_after_a_cancel_is_refused() {
    let service = Service::new().await;
    let back = service.allowed(&service.root).await;
    assert_eq!(
        service.call(&service.root, "cancel", json!({})).await,
        (StatusCode::OK, state(false, "none"))
    );
    assert_eq!(service.finish(&service.root, &back).await, result("ended"));

    // It doesn't touch the attempt that followed either.
    let next = service.allowed(&service.root).await;
    assert_eq!(service.finish(&service.root, &back).await, result("ended"));
    assert_eq!(service.state(&service.root).await, state(false, "waiting"));
    assert_eq!(service.openrouter.exchanges(), 0);
    assert_eq!(
        service.finish(&service.root, &next).await,
        result("connected")
    );
}

#[tokio::test]
async fn a_return_without_a_session_changes_nothing() {
    let service = Service::new().await;
    let back = service.allowed(&service.root).await;
    let request = same_origin("POST", &format!("{PATH}/finish"))
        .body(Body::from(back.body().to_string()))
        .unwrap();
    let (status, body) = answered(&service.router, request).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "unauthenticated");
    assert_eq!(service.state(&service.root).await, state(false, "waiting"));
}

#[tokio::test]
async fn a_code_is_accepted_once_and_for_ten_minutes() {
    let service = Service::new().await;
    let back = service.allowed(&service.root).await;
    service.site.advance(599);
    assert_eq!(
        service.finish(&service.root, &back).await,
        result("connected")
    );
    assert_eq!(service.finish(&service.root, &back).await, result("ended"));
    assert_eq!(service.openrouter.exchanges(), 1);

    let back = service.allowed(&service.root).await;
    service.site.advance(600);
    assert_eq!(service.state(&service.root).await, state(true, "expired"));
    assert_eq!(service.finish(&service.root, &back).await, result("ended"));
    assert_eq!(service.openrouter.exchanges(), 1);
}

#[tokio::test]
async fn a_code_sent_twice_at_once_is_exchanged_once() {
    let service = Service::new().await;
    let back = service.allowed(&service.root).await;
    let (first, second) = tokio::join!(
        service.finish(&service.root, &back),
        service.finish(&service.root, &back)
    );
    let mut results = [first, second].map(|body| body["result"].as_str().unwrap().to_owned());
    results.sort();
    assert_eq!(results, ["connected", "ended"]);
    assert_eq!(service.openrouter.exchanges(), 1);
}

#[tokio::test]
async fn another_accounts_code_is_refused() {
    let service = Service::new().await;
    let back = service.allowed(&service.root).await;
    assert_eq!(
        service.finish(&service.member, &back).await,
        result("ended")
    );
    service.begin(&service.member).await;
    assert_eq!(
        service.finish(&service.member, &back).await,
        result("ended")
    );
    assert_eq!(service.openrouter.exchanges(), 0);
    assert_eq!(
        service.finish(&service.root, &back).await,
        result("connected")
    );
    assert_eq!(
        service.state(&service.member).await,
        state(false, "waiting")
    );
}

#[tokio::test]
async fn a_restart_ends_the_attempt_and_keeps_the_key() {
    let mut service = Service::new().await;
    let back = service.allowed(&service.root).await;
    service.restart(Some(SECRET));
    assert_eq!(service.state(&service.root).await, state(false, "none"));
    assert_eq!(service.finish(&service.root, &back).await, result("ended"));

    service.connect(&service.root).await;
    service.restart(Some(SECRET));
    assert_eq!(service.state(&service.root).await, state(true, "none"));
}

#[tokio::test]
async fn a_key_no_longer_readable_counts_as_not_connected() {
    let mut service = Service::new().await;
    service.connect(&service.root).await;
    service.restart(Some(OTHER_SECRET));
    assert_eq!(service.state(&service.root).await, state(false, "none"));
    service.connect(&service.root).await;
    assert_eq!(service.state(&service.root).await, state(true, "connected"));

    // The same row under another account is useless there.
    service.connect(&service.member).await;
    let moved = service
        .database()
        .execute(
            "UPDATE openrouter_keys SET (nonce, sealed) = \
             (SELECT k.nonce, k.sealed FROM openrouter_keys k JOIN accounts a \
              ON a.id = k.account_id WHERE a.username = 'root') \
             WHERE account_id = (SELECT id FROM accounts WHERE username = ?1)",
            [MEMBER],
        )
        .unwrap();
    assert_eq!(moved, 1);
    assert_eq!(service.state(&service.root).await["connected"], true);
    assert_eq!(service.state(&service.member).await["connected"], false);
}

#[tokio::test]
async fn disconnecting_deletes_the_key_at_once() {
    let mut service = Service::new().await;
    service.connect(&service.root).await;
    let back = service.allowed(&service.root).await;
    assert_eq!(
        service.call(&service.root, "disconnect", json!({})).await,
        (StatusCode::OK, state(false, "none"))
    );
    assert_eq!(service.stored(), 0);
    assert_eq!(service.finish(&service.root, &back).await, result("ended"));

    // It works without the secret too.
    service.connect(&service.root).await;
    service.restart(None);
    assert_eq!(
        service.call(&service.root, "disconnect", json!({})).await,
        (StatusCode::OK, off())
    );
    assert_eq!(service.stored(), 0);
}

#[tokio::test]
async fn disabling_an_account_or_resetting_its_password_deletes_its_key() {
    let service = Service::new().await;
    service.connect(&service.root).await;
    service.connect(&service.member).await;
    service.site.auth.set_disabled(MEMBER, true).unwrap();
    assert_eq!(service.stored(), 1);
    service.site.auth.set_disabled(MEMBER, false).unwrap();
    let member = common::sign_in(service.router.clone(), MEMBER, PASSWORD).await;
    assert_eq!(service.state(&member).await["connected"], false);

    service.connect(&member).await;
    assert_eq!(service.stored(), 2);
    service.site.auth.reset_password(MEMBER, PASSWORD).unwrap();
    assert_eq!(service.stored(), 1);
    assert_eq!(service.state(&service.root).await["connected"], true);
}

/// OpenRouter isn't asked for a key that would only be thrown away.
#[tokio::test]
async fn an_attempt_ends_when_the_credentials_change() {
    async fn change(service: &Service, how: &str, cookie: &str) -> String {
        match how {
            "disable" => {
                service.site.auth.set_disabled(MEMBER, true).unwrap();
                service.site.auth.set_disabled(MEMBER, false).unwrap();
            }
            "reset" => {
                service.site.auth.reset_password(MEMBER, PASSWORD).unwrap();
            }
            _ => {
                let body = json!({"currentPassword": PASSWORD, "newPassword": PASSWORD});
                let request = authed(Request::post("/api/auth/password"), cookie)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap();
                let response = service.router.clone().oneshot(request).await.unwrap();
                assert_eq!(response.status(), StatusCode::NO_CONTENT);
                return cookie.to_owned();
            }
        }
        common::sign_in(service.router.clone(), MEMBER, PASSWORD).await
    }

    for how in ["disable", "reset", "password"] {
        let service = Service::new().await;
        // One tab returns before Studio asks again, and one after it.
        let back = service.allowed(&service.member).await;
        let member = change(&service, how, &service.member).await;
        assert_eq!(
            service.finish(&member, &back).await,
            result("ended"),
            "{how}"
        );
        let back = service.allowed(&member).await;
        let member = change(&service, how, &member).await;
        assert_eq!(service.state(&member).await, state(false, "none"), "{how}");
        assert_eq!(
            service.finish(&member, &back).await,
            result("ended"),
            "{how}"
        );
        assert_eq!(service.openrouter.exchanges(), 0, "{how}");

        // A finished attempt is gone too. Only a password change keeps the key.
        service.connect(&member).await;
        let member = change(&service, how, &member).await;
        let kept = how == "password";
        assert_eq!(service.state(&member).await, state(kept, "none"), "{how}");
    }
}

/// Whatever ends the attempt while OpenRouter answers wins over the answer.
#[tokio::test]
async fn an_exchange_that_was_overtaken_stores_nothing() {
    for overtaken_by in ["cancel", "disconnect", "disable", "reset", "start"] {
        let service = Service::new().await;
        let back = service.allowed(&service.member).await;
        service.openrouter.hold();
        let overtake = async {
            service.openrouter.arrival().await;
            match overtaken_by {
                "disable" => {
                    service.site.auth.set_disabled(MEMBER, true).unwrap();
                    service.site.auth.set_disabled(MEMBER, false).unwrap();
                }
                "reset" => {
                    service.site.auth.reset_password(MEMBER, PASSWORD).unwrap();
                }
                action => {
                    let (status, _) = service.call(&service.member, action, json!({})).await;
                    assert_eq!(status, StatusCode::OK);
                }
            }
            service.openrouter.release();
        };
        let (finished, ()) = tokio::join!(service.finish(&service.member, &back), overtake);
        assert_eq!(finished, result("ended"), "{overtaken_by}");
        assert_eq!(service.stored(), 0, "{overtaken_by}");
    }
}

/// On a phone the returning tab may be gone before OpenRouter answers.
#[tokio::test]
async fn a_return_page_closed_early_still_connects() {
    let service = Service::new().await;
    let back = service.allowed(&service.root).await;
    service.openrouter.hold();
    let request = action_request(&service.root, "finish", &back.body());
    let page = tokio::spawn(service.router.clone().oneshot(request));
    service.openrouter.arrival().await;
    page.abort();
    assert!(page.await.unwrap_err().is_cancelled());
    assert_eq!(service.state(&service.root).await, state(false, "waiting"));
    service.openrouter.release();
    timeout(Duration::from_secs(10), async {
        while service.state(&service.root).await != state(true, "connected") {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("it connects in time");
}

#[tokio::test]
async fn an_answer_without_a_usable_key_fails_the_attempt() {
    let service = Service::new().await;
    let elsewhere = StandIn::start().await;
    let key = |key: String| Act::Answer(StatusCode::OK, json!({ "key": key }).to_string());
    for act in [
        Act::Answer(StatusCode::FORBIDDEN, KEY.into()),
        Act::Answer(
            StatusCode::INTERNAL_SERVER_ERROR,
            json!({"key": KEY}).to_string(),
        ),
        Act::Answer(StatusCode::OK, KEY.into()),
        Act::Answer(StatusCode::OK, "{}".into()),
        key(String::new()),
        key(format!("{KEY}\r\nx: y")),
        key("k".repeat(513)),
        Act::Redirect(format!("{}/api/v1/auth/keys", elsewhere.origin)),
    ] {
        service.openrouter.act(act);
        let back = service.allowed(&service.root).await;
        assert_eq!(service.finish(&service.root, &back).await, result("failed"));
        assert_eq!(service.state(&service.root).await, state(false, "failed"));
    }
    assert_eq!(elsewhere.exchanges(), 0);
    assert_eq!(service.stored(), 0);
}

#[tokio::test]
async fn a_silent_openrouter_fails_the_attempt_in_time() {
    let service = Service::new().await;
    let back = service.allowed(&service.root).await;
    service.openrouter.hold();
    tokio::time::pause();
    let started = tokio::time::Instant::now();
    assert_eq!(service.finish(&service.root, &back).await, result("failed"));
    assert!(started.elapsed() <= Duration::from_secs(21));
}

#[tokio::test]
async fn without_a_secret_connecting_is_off_and_the_chat_works() {
    let mut service = Service::new().await;
    service.restart(None);
    assert_eq!(service.state(&service.root).await, off());
    for (action, body) in [
        ("start", json!({})),
        ("finish", json!({"code": null, "state": null})),
    ] {
        let (status, body) = service.call(&service.root, action, body).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"]["code"], "connecting_off");
    }
    let request = authed(Request::get("/api/studio/chat"), &service.root)
        .body(Body::empty())
        .unwrap();
    let (status, body) = answered(&service.router, request).await;
    assert_eq!((status, &body["offered"]), (StatusCode::OK, &json!(true)));
}

#[tokio::test]
async fn an_account_without_the_chat_connects_nothing_and_may_disconnect() {
    let mut service = Service::new().await;
    service.connect(&service.member).await;
    let mut closed = config(&service.site, &service.openrouter, Some(SECRET));
    closed.chat.open_to_members = false;
    service.router = app(closed);

    let kept = json!({"available": false, "connected": true, "attempt": "none"});
    assert_eq!(service.state(&service.member).await, kept);
    for (action, body) in [
        ("start", json!({})),
        ("finish", json!({"code": "a", "state": "b"})),
    ] {
        let (status, body) = service.call(&service.member, action, body).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["error"]["code"], "chat_not_offered");
    }
    let (status, _) = service.call(&service.member, "disconnect", json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(service.stored(), 0);
}

#[tokio::test]
async fn requests_from_elsewhere_or_of_another_shape_are_refused() {
    let service = Service::new().await;
    for action in ["start", "finish", "cancel", "disconnect"] {
        let mut request = action_request(&service.root, action, &json!({}));
        request.headers_mut().insert(
            header::ORIGIN,
            header::HeaderValue::from_static("http://other.test"),
        );
        let (status, body) = answered(&service.router, request).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{action}");
        assert_eq!(body["error"]["code"], "forbidden_origin");

        let request = authed(Request::get(format!("{PATH}/{action}")), &service.root)
            .body(Body::empty())
            .unwrap();
        let (status, _) = answered(&service.router, request).await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED, "{action}");
    }
    service.begin(&service.root).await;
    for body in [
        json!([]),
        json!({"code": 1, "state": null}),
        json!({"code": null, "state": null, "account": "root"}),
        json!({"code": "x".repeat(5000), "state": null}),
    ] {
        let (status, body) = service.call(&service.root, "finish", body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"]["code"], "invalid_request");
    }
    assert_eq!(service.state(&service.root).await, state(false, "waiting"));
}

/// The release before this one checks these versions at start and refuses any
/// other. It never looks at a table it doesn't know.
#[tokio::test]
async fn the_previous_release_can_open_the_database() {
    let service = Service::new().await;
    service.connect(&service.root).await;
    let database = service.database();
    let number = |sql: &str| -> i64 { database.query_row(sql, [], |row| row.get(0)).unwrap() };
    assert_eq!(number("PRAGMA user_version"), 4);
    assert_eq!(number("SELECT version FROM workspace_schema"), 1);
    assert_eq!(number("SELECT version FROM workspace_history_schema"), 1);
    assert_eq!(number("SELECT version FROM chat_key_schema"), 1);
    let others = number(
        "SELECT count(*) FROM sqlite_schema WHERE sql LIKE '%openrouter_keys%' \
         AND name <> 'openrouter_keys'",
    );
    assert_eq!(others, 0, "nothing the previous release uses points here");
    // What that release does to an account still works beside a stored key.
    database
        .execute_batch(
            "PRAGMA foreign_keys = ON;
             UPDATE accounts SET disabled = 1, credential_version = credential_version + 1;
             DELETE FROM sessions;",
        )
        .unwrap();
}

#[tokio::test]
async fn the_return_page_is_public_and_the_same_with_a_session() {
    let service = Service::new().await;
    let page = |cookie: Option<&str>, path: &str| {
        let mut request = Request::get(path).header(header::HOST, common::HOST_NAME);
        if let Some(cookie) = cookie {
            request = request.header(header::COOKIE, cookie);
        }
        let request = request.body(Body::empty()).unwrap();
        service.router.clone().oneshot(request)
    };
    for cookie in [None, Some(service.root.as_str())] {
        for path in ["/connect/openrouter?code=a&state=b", "/connect.html"] {
            let response = page(cookie, path).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
            assert_eq!(
                response.headers()[header::CONTENT_TYPE],
                "text/html; charset=utf-8"
            );
            let body = body_bytes(response.into_body()).await;
            assert_eq!(body, common::CONNECT.as_bytes());
        }
    }
    let other = page(None, "/connect").await.unwrap();
    let other = body_bytes(other.into_body()).await;
    assert_eq!(other, common::SIGN_IN.as_bytes());
}

fn command(data: &Path) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_emotiona-api"));
    for (name, _) in std::env::vars_os() {
        if name.to_string_lossy().starts_with("EMOTIONA_") {
            command.env_remove(name);
        }
    }
    command
        .env("EMOTIONA_ADDR", "127.0.0.1:0")
        .env("EMOTIONA_DATA_DIR", data)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    command
}

/// The service as a process. It ends with the value, so also when a test fails.
struct Running {
    child: Child,
    log: BufReader<ChildStderr>,
    address: String,
}

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Running {
    fn start(mut command: Command) -> Self {
        let mut child = command.spawn().unwrap();
        let log = BufReader::new(child.stderr.take().unwrap());
        let mut running = Self {
            child,
            log,
            address: String::new(),
        };
        let mut line = String::new();
        running.log.read_line(&mut line).unwrap();
        running.address = line
            .split("listening on ")
            .nth(1)
            .and_then(|rest| rest.split_whitespace().next())
            .unwrap_or_else(|| panic!("{line}"))
            .to_owned();
        running
    }

    /// The whole response to one request.
    fn exchange(&self, line: &str, cookie: &str, body: &str) -> String {
        let mut stream = TcpStream::connect(&self.address).unwrap();
        write!(
            stream,
            "{line} HTTP/1.1\r\nHost: localhost\r\nOrigin: http://localhost\r\n\
             Connection: close\r\nCookie: {cookie}\r\nContent-Type: application/json\r\n\
             Content-Length: {}\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    }

    fn sign_in(&self) -> String {
        let response = self.exchange(
            "POST /api/auth/login",
            "",
            r#"{"username":"root","password":"test"}"#,
        );
        let cookie = response.split("set-cookie: ").nth(1).unwrap();
        cookie.split(';').next().unwrap().to_owned()
    }

    /// Ends the process and returns what it logged after its first line.
    fn log(mut self) -> String {
        self.child.kill().unwrap();
        let mut log = String::new();
        self.log.read_to_string(&mut log).unwrap();
        log
    }
}

fn data_dir() -> tempfile::TempDir {
    let data = tempfile::tempdir().unwrap();
    let auth = emotiona_api::Auth::open(data.path()).unwrap();
    auth.create_root("root", "test").unwrap();
    data
}

#[tokio::test(flavor = "multi_thread")]
async fn no_log_or_response_of_the_service_holds_a_key() {
    let data = data_dir();
    let openrouter = StandIn::start().await;
    let mut command = command(data.path());
    command
        .env("EMOTIONA_KEY_ENCRYPTION_SECRET", SECRET)
        .env("EMOTIONA_OPENROUTER_ORIGIN", &openrouter.origin);
    let stand_in = openrouter.clone();
    let (log, seen, back) = tokio::task::spawn_blocking(move || {
        let service = Running::start(command);
        let cookie = service.sign_in();
        let allowed = || {
            let response = service.exchange(&format!("POST {PATH}/start"), &cookie, "{}");
            let (_, body) = response.split_once("\r\n\r\n").unwrap();
            let body: Value = serde_json::from_str(body).unwrap();
            stand_in.allow(body["url"].as_str().unwrap())
        };
        let finish = |back: &Return| {
            let line = format!("POST {PATH}/finish");
            service.exchange(&line, &cookie, &back.body().to_string())
        };
        let mut seen = String::new();
        let back = allowed();
        seen += &finish(&back);
        seen += &finish(&back);
        for path in [
            PATH,
            "/api/studio/chat",
            "/api/admin/accounts",
            "/api/admin/ops",
            "/api/auth/me",
        ] {
            seen += &service.exchange(&format!("GET {path}"), &cookie, "");
        }
        stand_in.act(Act::Answer(StatusCode::FORBIDDEN, format!("no {KEY}")));
        seen += &finish(&allowed());
        (service.log(), seen, back)
    })
    .await
    .unwrap();

    for result in ["connected", "ended", "failed"] {
        let body = format!(r#"{{"result":"{result}"}}"#);
        assert!(seen.contains(&body), "{seen}");
        let line = format!("chat: openrouter account=root result={result}");
        assert!(log.contains(&line), "{log}");
    }
    assert!(log.contains("result=failed cause=status-403"), "{log}");
    let exchanges = openrouter.seen.lock().unwrap().clone();
    assert_eq!(exchanges.len(), 2);
    let verifiers = exchanges
        .iter()
        .map(|body| body["code_verifier"].as_str().unwrap());
    for secret in [KEY, SECRET].into_iter().chain(verifiers) {
        assert!(!seen.contains(secret), "{seen}");
        assert!(!log.contains(secret), "{log}");
    }
    for secret in [&back.code, &back.state] {
        assert!(!log.contains(secret.as_str()), "{log}");
    }
}

#[test]
fn an_unusable_secret_turns_connecting_off_and_is_never_shown() {
    let upper = SECRET.to_uppercase();
    let long = format!("{SECRET}0");
    let words = "not-hex-".repeat(8);
    for secret in [None, Some(""), Some(&SECRET[1..])].into_iter().chain([
        Some(upper.as_str()),
        Some(&long),
        Some(&words),
    ]) {
        let data = data_dir();
        let mut command = command(data.path());
        // It is how a release runs too, so a bad secret never stops a deploy.
        command.env("EMOTIONA_RELEASE", "abc123");
        if let Some(secret) = secret {
            command.env("EMOTIONA_KEY_ENCRYPTION_SECRET", secret);
        }
        let service = Running::start(command);
        let cookie = service.sign_in();
        let state = service.exchange(&format!("GET {PATH}"), &cookie, "");
        assert!(state.contains(r#""available":false"#), "{state}");
        let log = service.log();
        assert_eq!(
            log.contains("EMOTIONA_KEY_ENCRYPTION_SECRET is not 64 lowercase hex digits"),
            secret.is_some(),
            "{log}"
        );
        if let Some(secret) = secret.filter(|secret| !secret.is_empty()) {
            assert!(!log.contains(secret), "{log}");
        }
    }
}

#[test]
fn the_stand_in_setting_is_for_local_previews_only() {
    let refused = |release: Option<&str>, address: &str, origin: &str| {
        let data = tempfile::tempdir().unwrap();
        let mut command = command(data.path());
        command
            .env("EMOTIONA_ADDR", address)
            .env("EMOTIONA_OPENROUTER_ORIGIN", origin);
        if let Some(release) = release {
            command.env("EMOTIONA_RELEASE", release);
        }
        // One that starts by mistake is ended, so the test can't hang.
        let mut child = command.spawn().unwrap();
        let mut line = String::new();
        let mut log = BufReader::new(child.stderr.take().unwrap());
        log.read_line(&mut line).unwrap();
        let _ = child.kill();
        child.wait().unwrap();
        let expected = "error: invalid EMOTIONA_OPENROUTER_ORIGIN: ";
        assert!(line.starts_with(expected), "{origin}: {line}");
    };
    refused(Some("abc123"), "127.0.0.1:0", "http://127.0.0.1:9");
    refused(None, "0.0.0.0:0", "http://127.0.0.1:9");
    for origin in [
        "",
        "http://example.com:80",
        "http://192.168.0.10:80",
        "https://127.0.0.1:9",
        "http://127.0.0.1",
        "http://127.0.0.1:9/",
        "http://localhost.example.com:9",
        "http://user@127.0.0.1:9",
    ] {
        refused(None, "127.0.0.1:0", origin);
    }
}
