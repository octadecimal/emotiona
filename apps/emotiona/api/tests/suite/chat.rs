//! The chat through the public service: sessions, origins, who is offered it,
//! the recorded source, and the service as a process.

use crate::common;

use axum::{
    Router,
    body::Body,
    http::{Method, Request, StatusCode, header},
};
use common::{MEMBER, PASSWORD, authed, body_bytes, site};
use emotiona_api::{ChatConfig, Config, app};
use serde_json::{Value, json};
use std::{
    io::{BufRead as _, BufReader, Read as _, Write as _},
    net::TcpStream,
    process::{Child, Command, Stdio},
    thread,
};
use tower::ServiceExt as _;

const PATH: &str = "/api/studio/chat";

fn message(words: &str) -> Value {
    json!({
        "version": 1, "source": null, "message": words,
        "history": [], "game": null, "retry": null
    })
}

async fn answered(router: &Router, request: Request<Body>) -> (StatusCode, Value) {
    let response = router.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let body = body_bytes(response.into_body()).await;
    (status, serde_json::from_slice(&body).unwrap())
}

fn post(cookie: &str, body: impl Into<Body>) -> Request<Body> {
    authed(Request::post(PATH), cookie)
        .header(header::CONTENT_TYPE, "application/json")
        .body(body.into())
        .unwrap()
}

fn get(cookie: &str) -> Request<Body> {
    authed(Request::get(PATH), cookie)
        .body(Body::empty())
        .unwrap()
}

/// A service with the root account and the member, and the cookie of each.
async fn service(chat: ChatConfig) -> (common::TestSite, Router, String, String) {
    let site = site();
    site.auth.create_root("root", PASSWORD).unwrap();
    let mut config: Config = site.config();
    config.chat = chat;
    let router = app(config);
    let root = common::sign_in(router.clone(), "root", PASSWORD).await;
    let member = common::sign_in(router.clone(), MEMBER, PASSWORD).await;
    (site, router, root, member)
}

fn recorded() -> ChatConfig {
    let mut chat = ChatConfig::default();
    chat.recorded = true;
    chat
}

fn refusal(name: &str) -> Value {
    json!({"version": 1, "status": "error", "error": name, "resetsAt": null})
}

#[tokio::test]
async fn the_chat_needs_a_session_and_this_origin() {
    let (_site, router, root, _) = service(recorded()).await;
    for method in [Method::GET, Method::POST] {
        let request = Request::builder()
            .method(method)
            .uri(PATH)
            .header(header::HOST, common::HOST_NAME)
            .header(header::ORIGIN, common::ORIGIN_VALUE)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(message("hello").to_string()))
            .unwrap();
        let (status, body) = answered(&router, request).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body["error"]["code"], "unauthenticated");
    }
    let mut elsewhere = post(&root, message("hello").to_string());
    elsewhere.headers_mut().insert(
        header::ORIGIN,
        header::HeaderValue::from_static("http://other.test"),
    );
    let (status, body) = answered(&router, elsewhere).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"]["code"], "forbidden_origin");

    let put = authed(Request::put(PATH), &root)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::empty())
        .unwrap();
    let (status, body) = answered(&router, put).await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(body["error"]["code"], "method_not_allowed");
}

#[tokio::test]
async fn only_the_root_account_is_offered_the_chat() {
    let (_site, router, root, member) = service(recorded()).await;
    let ready = json!({"version": 1, "offered": true,
        "sources": [{"source": "recorded", "state": "ready"}]});
    assert_eq!(answered(&router, get(&root)).await, (StatusCode::OK, ready));
    assert_eq!(
        answered(&router, get(&member)).await,
        (
            StatusCode::OK,
            json!({"version": 1, "offered": false, "sources": []})
        )
    );
    let response = router
        .clone()
        .oneshot(post(&member, message("hello").to_string()))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let body = body_bytes(response.into_body()).await;
    assert_eq!(
        serde_json::from_slice::<Value>(&body).unwrap(),
        refusal("not-offered")
    );
}

#[tokio::test]
async fn the_setting_offers_it_to_members() {
    let mut chat = recorded();
    chat.open_to_members = true;
    let (_site, router, _, member) = service(chat).await;
    let (status, body) = answered(
        &router,
        post(&member, message("Make 5 cherries pay 10x ").to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], "reply");
    assert_eq!(body["source"], "recorded");
    assert_eq!(body["model"], Value::Null);
    assert_eq!(body["cost"], Value::Null);
    let reply: Value = serde_json::from_str(body["reply"].as_str().unwrap()).unwrap();
    assert_eq!(reply["reply"]["kind"], "edit");

    let (_, body) = answered(&router, post(&member, message("unknown").to_string())).await;
    assert!(body["reply"].as_str().unwrap().contains("no reply"));
}

#[tokio::test]
async fn a_service_with_no_source_says_so() {
    let (_site, router, root, _) = service(ChatConfig::default()).await;
    assert_eq!(
        answered(&router, get(&root)).await,
        (
            StatusCode::OK,
            json!({"version": 1, "offered": true, "sources": []})
        )
    );
    assert_eq!(
        answered(&router, post(&root, message("hello").to_string())).await,
        (StatusCode::CONFLICT, refusal("not-connected"))
    );
}

#[tokio::test]
async fn a_request_outside_its_limits_is_refused() {
    let (_site, router, root, _) = service(recorded()).await;
    for (body, status, error) in [
        ("{".to_owned(), StatusCode::BAD_REQUEST, "invalid-request"),
        (
            message(&"a".repeat(2001)).to_string(),
            StatusCode::BAD_REQUEST,
            "message-too-long",
        ),
        (
            " ".repeat(64 * 1024 + 1),
            StatusCode::PAYLOAD_TOO_LARGE,
            "too-large",
        ),
    ] {
        assert_eq!(
            answered(&router, post(&root, body)).await,
            (status, refusal(error))
        );
    }
}

const BIN: &str = env!("CARGO_BIN_EXE_emotiona-api");

fn command(data: &std::path::Path) -> Command {
    let mut command = Command::new(BIN);
    command
        .env("EMOTIONA_ADDR", "127.0.0.1:0")
        .env("EMOTIONA_DATA_DIR", data)
        .env_remove("EMOTIONA_STATIC_DIR")
        .env_remove("EMOTIONA_MAX_RUNS")
        .env_remove("EMOTIONA_RELEASE")
        .env_remove("EMOTIONA_CHAT_ACCESS")
        .env_remove("EMOTIONA_CHAT_SOURCE")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    command
}

#[test]
fn the_service_refuses_test_chat_settings_when_a_release_is_configured() {
    for (name, value) in [
        ("EMOTIONA_CHAT_ACCESS", "everyone"),
        ("EMOTIONA_CHAT_SOURCE", "recorded"),
    ] {
        let data = tempfile::tempdir().unwrap();
        let output = command(data.path())
            .env("EMOTIONA_RELEASE", "abc123")
            .env(name, value)
            .output()
            .unwrap();
        assert!(!output.status.success());
        let log = String::from_utf8_lossy(&output.stderr);
        assert!(log.contains(&format!("invalid {name}: ")), "{log}");
        assert!(!log.contains("listening"), "{log}");
    }
}

/// Stops the service even when an assertion fails.
struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
fn the_log_names_the_account_and_never_the_words() {
    let data = tempfile::tempdir().unwrap();
    {
        let auth = emotiona_api::Auth::open(data.path()).unwrap();
        auth.create_root("root", "password-secret").unwrap();
    }
    let mut running = Running(
        command(data.path())
            .env("EMOTIONA_CHAT_SOURCE", "recorded")
            .spawn()
            .unwrap(),
    );
    let mut log = BufReader::new(running.0.stderr.take().unwrap());
    let mut line = String::new();
    log.read_line(&mut line).unwrap();
    let address = line
        .split("listening on ")
        .nth(1)
        .and_then(|rest| rest.split_whitespace().next())
        .unwrap()
        .to_owned();

    let exchange = |head: &str, body: &str| {
        let mut stream = TcpStream::connect(&address).unwrap();
        write!(
            stream,
            "{head}\r\nHost: localhost\r\nOrigin: http://localhost\r\nConnection: close\r\n\
             Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    };
    let signed_in = exchange(
        "POST /api/auth/login HTTP/1.1",
        r#"{"username":"root","password":"password-secret"}"#,
    );
    let token = signed_in
        .split("set-cookie: ")
        .nth(1)
        .and_then(|rest| rest.split(';').next())
        .unwrap()
        .to_owned();
    let mut body = message("message-secret");
    body["history"] = json!([{"message": "history-secret", "reply": "summary-secret"}]);
    let response = exchange(
        &format!("POST {PATH} HTTP/1.1\r\nCookie: {token}"),
        &body.to_string(),
    );
    assert!(response.starts_with("HTTP/1.1 200"), "{response}");
    let mut refused = message("broken-secret");
    refused["game"] = json!({"name": {"untrusted": "game-secret"}});
    let response = exchange(
        &format!("POST {PATH} HTTP/1.1\r\nCookie: {token}"),
        &refused.to_string(),
    );
    assert!(response.starts_with("HTTP/1.1 400"), "{response}");

    let (sent, rest) = std::sync::mpsc::channel();
    thread::spawn(move || {
        for line in log.lines().map_while(Result::ok) {
            let _ = sent.send(line);
        }
    });
    let wait = std::time::Duration::from_secs(10);
    let lines = [
        rest.recv_timeout(wait).unwrap(),
        rest.recv_timeout(wait).unwrap(),
    ];
    drop(running);
    let lines: Vec<String> = lines.into_iter().chain(rest.iter()).collect();

    assert!(
        lines[0].starts_with("chat: account=root source=recorded ms="),
        "{lines:?}"
    );
    assert!(lines[0].ends_with(" result=reply"), "{lines:?}");
    assert!(
        lines[1].starts_with("chat: account=root source=none ms="),
        "{lines:?}"
    );
    assert!(lines[1].ends_with(" result=invalid-request"), "{lines:?}");
    let all = lines.join("\n");
    assert!(!all.contains("secret"), "{all}");
    assert!(!all.contains(token.split_once('=').unwrap().1), "{all}");
}
