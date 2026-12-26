//! The owner's subscription worker as a chat source, with a stand-in worker.

use crate::common;

use axum::{
    Router,
    body::Body,
    extract::State,
    http::{Request, StatusCode, header},
};
use common::{MEMBER, PASSWORD, authed, body_bytes, site};
use emotiona_api::{ChatConfig, WorkerAccess, app};
use serde_json::{Value, json};
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::net::TcpListener;
use tower::ServiceExt as _;

const PATH: &str = "/api/studio/chat";
const SECRET: &str = "0123456789abcdef0123456789abcdef";

/// What the stand-in answers next, and what it was asked.
#[derive(Clone, Debug, Default)]
struct StandIn(Arc<Mutex<(String, Vec<Asked>)>>);

/// A method with its path, and the body.
type Asked = (String, Value);

impl StandIn {
    fn now(&self, answer: impl ToString) {
        self.0.lock().unwrap().0 = answer.to_string();
    }

    fn asked(&self) -> Vec<Asked> {
        self.0.lock().unwrap().1.clone()
    }

    async fn start(&self) -> String {
        async fn answer(
            State(stand_in): State<StandIn>,
            request: Request<Body>,
        ) -> (StatusCode, String) {
            let (head, body) = request.into_parts();
            let body = body_bytes(body).await;
            let mut inner = stand_in.0.lock().unwrap();
            inner.1.push((
                format!("{} {}", head.method, head.uri),
                serde_json::from_slice(&body).unwrap_or(Value::Null),
            ));
            if head
                .headers
                .get(header::AUTHORIZATION)
                .is_none_or(|given| given.to_str().unwrap() != format!("Bearer {SECRET}"))
            {
                return (StatusCode::UNAUTHORIZED, String::new());
            }
            (StatusCode::OK, inner.0.clone())
        }
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let router = Router::new().fallback(answer).with_state(self.clone());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        format!("http://{address}")
    }
}

/// A service that offers the chat to all, and the cookies of root and a member.
async fn service(url: &str, secret: &str) -> (common::TestSite, Router, String, String) {
    let site = site();
    site.auth.create_root("root", PASSWORD).unwrap();
    let mut config = site.config();
    config.chat = ChatConfig::default();
    config.chat.open_to_members = true;
    config.chat.worker = Some(WorkerAccess::parse(url, secret).unwrap());
    let router = app(config);
    let root = common::sign_in(router.clone(), "root", PASSWORD).await;
    let member = common::sign_in(router.clone(), MEMBER, PASSWORD).await;
    (site, router, root, member)
}

fn message(source: Value) -> Value {
    json!({
        "version": 1, "source": source, "message": "hello",
        "history": [], "game": null, "retry": "digits"
    })
}

async fn answered(router: &Router, request: Request<Body>) -> (StatusCode, Value) {
    let response = router.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let body = body_bytes(response.into_body()).await;
    (status, serde_json::from_slice(&body).unwrap())
}

async fn send(router: &Router, cookie: &str, source: Value) -> (StatusCode, Value) {
    let request = authed(Request::post(PATH), cookie)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(message(source).to_string()))
        .unwrap();
    answered(router, request).await
}

async fn sources(router: &Router, cookie: &str) -> Value {
    let request = authed(Request::get(PATH), cookie)
        .body(Body::empty())
        .unwrap();
    let (status, body) = answered(router, request).await;
    assert_eq!(status, StatusCode::OK);
    body["sources"].clone()
}

fn state(name: &str) -> Value {
    json!([{"source": "subscription", "state": name}])
}

fn refusal(name: &str) -> Value {
    json!({"version": 1, "status": "error", "error": name, "resetsAt": null})
}

#[tokio::test]
async fn the_root_account_gets_the_workers_reply_as_it_came() {
    let worker = StandIn::default();
    let (_site, router, root, _) = service(&worker.start().await, SECRET).await;
    worker.now(json!({"version": 1, "status": "reply", "reply": "not JSON", "model": "fast"}));
    for source in [Value::Null, json!("subscription")] {
        assert_eq!(
            send(&router, &root, source.clone()).await,
            (
                StatusCode::OK,
                json!({
                    "version": 1, "status": "reply", "source": "subscription",
                    "reply": "not JSON", "model": "fast", "cost": null
                })
            )
        );
        let (path, body) = worker.asked().pop().unwrap();
        assert_eq!(path, "POST /v1/message");
        assert_eq!(body, message(source));
    }
}

#[tokio::test]
async fn a_member_never_reaches_the_worker() {
    let worker = StandIn::default();
    let (_site, router, _, member) = service(&worker.start().await, SECRET).await;
    worker.now(json!({"version": 1, "status": "state", "state": "ready"}));
    assert_eq!(sources(&router, &member).await, json!([]));
    for source in [Value::Null, json!("subscription")] {
        assert_eq!(
            send(&router, &member, source).await,
            (StatusCode::CONFLICT, refusal("not-connected"))
        );
    }
    assert_eq!(worker.asked(), []);
}

#[tokio::test]
async fn the_workers_states_and_failures_come_through() {
    let worker = StandIn::default();
    let (_site, router, root, _) = service(&worker.start().await, SECRET).await;
    for name in [
        "ready",
        "busy",
        "failed",
        "out-of-quota",
        "untested-version",
    ] {
        worker.now(json!({"version": 1, "status": "state", "state": name}));
        assert_eq!(sources(&router, &root).await, state(name));
        assert_eq!(worker.asked().pop().unwrap().0, "GET /v1/state");
    }
    for name in ["busy", "slow", "failed", "out-of-quota", "untested-version"] {
        worker.now(json!({"version": 1, "status": "error", "error": name}));
        assert_eq!(
            send(&router, &root, Value::Null).await,
            (StatusCode::SERVICE_UNAVAILABLE, refusal(name))
        );
    }
}

#[tokio::test]
async fn an_older_worker_is_too_old_and_an_unreadable_one_failed() {
    let worker = StandIn::default();
    let (_site, router, root, _) = service(&worker.start().await, SECRET).await;
    for (answer, name) in [
        (
            json!({"version": 0, "status": "ready"}).to_string(),
            "too-old",
        ),
        (
            json!({"version": 2, "status": "state", "state": "ready"}).to_string(),
            "failed",
        ),
        ("<html>".to_owned(), "failed"),
        // Each answer in the other's place.
        (
            json!({"version": 1, "status": "error", "error": "busy"}).to_string(),
            "failed",
        ),
    ] {
        worker.now(&answer);
        assert_eq!(sources(&router, &root).await, state(name), "{answer}");
    }
    for (answer, name) in [
        (json!({"version": 0, "error": "failed"}), "too-old"),
        (
            json!({"version": 1, "status": "state", "state": "ready"}),
            "failed",
        ),
    ] {
        worker.now(&answer);
        assert_eq!(
            send(&router, &root, Value::Null).await.1,
            refusal(name),
            "{answer}"
        );
    }
}

#[tokio::test]
async fn a_wrong_secret_fails() {
    let worker = StandIn::default();
    let (_site, router, root, _) = service(&worker.start().await, &SECRET.replace('0', "1")).await;
    assert_eq!(sources(&router, &root).await, state("failed"));
    assert_eq!(send(&router, &root, Value::Null).await.1, refusal("failed"));
}

#[tokio::test]
async fn a_stopped_worker_is_off_and_a_silent_one_slow() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let (_site, router, root, _) = service(&url, SECRET).await;
    // It accepts the connection and never answers.
    let start = Instant::now();
    assert_eq!(sources(&router, &root).await, state("slow"));
    assert!(start.elapsed() < Duration::from_secs(10));

    drop(listener);
    assert_eq!(sources(&router, &root).await, state("off"));
    assert_eq!(send(&router, &root, Value::Null).await.1, refusal("off"));
}

#[tokio::test]
async fn recorded_replies_leave_the_worker_out() {
    let worker = StandIn::default();
    let site = site();
    site.auth.create_root("root", PASSWORD).unwrap();
    let mut config = site.config();
    config.chat.recorded = true;
    config.chat.worker = Some(WorkerAccess::parse(&worker.start().await, SECRET).unwrap());
    let router = app(config);
    let root = common::sign_in(router.clone(), "root", PASSWORD).await;
    let (_, body) = send(&router, &root, json!("subscription")).await;
    assert_eq!(body["source"], "recorded");
    assert_eq!(worker.asked(), []);
}

#[test]
fn only_a_local_or_tailnet_worker_with_a_long_secret_is_accepted() {
    for url in [
        "http://127.0.0.1:43190",
        "http://[::1]:43190",
        "http://100.100.1.2:43190",
        "http://[fd7a:115c:a1e0::1]:43190",
    ] {
        let access = WorkerAccess::parse(url, SECRET).unwrap();
        assert!(!format!("{access:?}").contains(SECRET));
    }
    for url in [
        "",
        "127.0.0.1:43190",
        "https://127.0.0.1:43190",
        "http://127.0.0.1",
        "http://127.0.0.1:43190/",
        "http://localhost:43190",
        "http://192.168.0.10:43190",
        "http://0.0.0.0:43190",
        "http://user@127.0.0.1:43190",
    ] {
        assert!(WorkerAccess::parse(url, SECRET).is_err(), "{url}");
    }
    for secret in ["", "short", &format!("{SECRET} "), &format!("{SECRET}\n")] {
        let problem = WorkerAccess::parse("http://127.0.0.1:43190", secret).unwrap_err();
        assert!(problem.contains("EMOTIONA_CHAT_WORKER_SECRET"));
        assert!(secret.is_empty() || !problem.contains(secret.trim()));
    }
}
