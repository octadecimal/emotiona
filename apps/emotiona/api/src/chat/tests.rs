//! The chat routes with stand-in sources, through the whole service.

use super::{
    ChatConfig,
    source::{Answer, Failure, Source, SourceFuture},
};
use crate::{Auth, Config, app, auth::CurrentAccount, serve};
use axum::{
    Router,
    body::{Body, Bytes, to_bytes},
    http::{Request, StatusCode, header},
};
use emotiona_contract::chat::{
    ChatError, ChatRequest, REPLY_BYTES, RecordedState, Source as Kind, SourceState,
};
use hyper::body::Frame;
use serde_json::{Value, json};
use std::{
    future::Future,
    pin::Pin,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    task::{Context, Poll},
    time::Duration,
};
use tempfile::TempDir;
use tokio::{
    io::{AsyncReadExt as _, AsyncWriteExt as _},
    net::{TcpListener, TcpStream},
    sync::{Notify, oneshot},
    task::JoinHandle,
    time::{advance, pause, timeout},
};
use tower::ServiceExt as _;

/// What the stand-in does with its next message.
#[derive(Clone, Debug)]
enum Act {
    Reply(String),
    /// Waits for as long as the route lets it.
    Hang,
    Panic,
    Fail(ChatError),
}

#[derive(Debug)]
struct StandIn {
    kind: Kind,
    act: Mutex<Act>,
    /// Told each time a message arrives.
    entered: Notify,
    /// Messages the route has not yet dropped.
    working: Arc<AtomicUsize>,
    /// Messages that ever reached the source.
    calls: AtomicUsize,
}

struct Working(Arc<AtomicUsize>);

impl Drop for Working {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

impl StandIn {
    fn new(kind: Kind, act: Act) -> Arc<Self> {
        Arc::new(Self {
            kind,
            act: Mutex::new(act),
            entered: Notify::new(),
            working: Arc::default(),
            calls: AtomicUsize::new(0),
        })
    }

    fn now(&self, act: Act) {
        *self.act.lock().unwrap() = act;
    }

    fn working(&self) -> usize {
        self.working.load(Ordering::SeqCst)
    }

    fn calls(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }
}

impl Source for StandIn {
    fn kind(&self) -> Kind {
        self.kind
    }

    fn serves(&self, _account: &CurrentAccount) -> bool {
        true
    }

    fn state<'a>(&'a self, _account: &'a CurrentAccount) -> SourceFuture<'a, SourceState> {
        Box::pin(async {
            SourceState::Recorded {
                state: RecordedState::Ready,
            }
        })
    }

    fn answer<'a>(
        &'a self,
        _account: &'a CurrentAccount,
        _request: &'a ChatRequest,
    ) -> SourceFuture<'a, Result<Answer, Failure>> {
        Box::pin(async {
            self.calls.fetch_add(1, Ordering::SeqCst);
            self.working.fetch_add(1, Ordering::SeqCst);
            let _working = Working(self.working.clone());
            let act = self.act.lock().unwrap().clone();
            self.entered.notify_one();
            match act {
                Act::Reply(reply) => Ok(Answer {
                    reply,
                    model: None,
                    cost: None,
                }),
                Act::Hang => std::future::pending().await,
                Act::Panic => panic!("the stand-in panics"),
                Act::Fail(error) => Err(error.into()),
            }
        })
    }
}

/// A service with a root account, members and stand-in sources.
struct Service {
    _data: TempDir,
    auth: Auth,
}

const MEMBERS: usize = 9;

impl Service {
    fn new() -> Self {
        let data = tempfile::tempdir().unwrap();
        let auth = Auth::open(data.path()).unwrap();
        auth.create_root("root", "test").unwrap();
        for member in 0..MEMBERS {
            auth.create_member(&format!("m{member}"), "test").unwrap();
        }
        Self { _data: data, auth }
    }

    fn config(&self, sources: &[&Arc<StandIn>]) -> Config {
        let mut config = Config::new(self.auth.clone());
        config.chat = ChatConfig {
            open_to_members: true,
            sources: sources
                .iter()
                .map(|source| (*source).clone() as Arc<dyn Source>)
                .collect(),
            ..ChatConfig::default()
        };
        config
    }

    async fn sign_in(&self, username: &str) -> String {
        let request = Request::post("/api/auth/login")
            .header(header::HOST, "emotiona.test")
            .header(header::ORIGIN, "http://emotiona.test")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({"username": username, "password": "test"}).to_string(),
            ))
            .unwrap();
        let response = app(Config::new(self.auth.clone()))
            .oneshot(request)
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let cookie = response.headers()[header::SET_COOKIE].to_str().unwrap();
        cookie.split(';').next().unwrap().to_owned()
    }
}

fn body(message: &str) -> Value {
    json!({
        "version": 1, "source": null, "message": message,
        "history": [], "game": null, "retry": null
    })
}

fn retry(message: &str) -> Value {
    let mut body = body(message);
    body["retry"] = json!("not-json");
    body
}

fn post(cookie: &str, body: &Value) -> Request<Body> {
    Request::post(super::PATH)
        .header(header::HOST, "emotiona.test")
        .header(header::ORIGIN, "http://emotiona.test")
        .header(header::COOKIE, cookie)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

/// The status and body of the answer to one message.
async fn send(router: &Router, cookie: &str, body: &Value) -> (StatusCode, Value) {
    answered(router.clone().oneshot(post(cookie, body)).await.unwrap()).await
}

async fn answered(response: axum::response::Response) -> (StatusCode, Value) {
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

/// Sends in the background and returns once the source holds the message.
async fn hold(
    router: &Router,
    cookie: &str,
    body: Value,
    source: &StandIn,
) -> JoinHandle<(StatusCode, Value)> {
    let (router, cookie) = (router.clone(), cookie.to_owned());
    let task = tokio::spawn(async move { send(&router, &cookie, &body).await });
    source.entered.notified().await;
    task
}

fn error(name: &str) -> Value {
    json!({"version": 1, "status": "error", "error": name, "resetsAt": null})
}

fn replied() -> Act {
    Act::Reply("{}".into())
}

#[tokio::test]
async fn an_account_has_one_message_at_a_time() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, Act::Hang);
    let router = app(service.config(&[&source]));
    let (first, other) = (service.sign_in("m0").await, service.sign_in("m1").await);

    let waiting = hold(&router, &first, body("one"), &source).await;
    assert_eq!(
        send(&router, &first, &body("two")).await,
        (StatusCode::CONFLICT, error("already-answering"))
    );
    source.now(replied());
    assert_eq!(send(&router, &other, &body("two")).await.0, StatusCode::OK);
    waiting.abort();
}

#[tokio::test]
async fn the_server_answers_eight_messages_at_once() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, Act::Hang);
    let router = app(service.config(&[&source]));
    let mut waiting = Vec::new();
    for member in 0..8 {
        let cookie = service.sign_in(&format!("m{member}")).await;
        waiting.push(hold(&router, &cookie, body("one"), &source).await);
    }
    let ninth = service.sign_in("m8").await;
    assert_eq!(
        send(&router, &ninth, &body("one")).await,
        (StatusCode::SERVICE_UNAVAILABLE, error("server-busy"))
    );
    let freed = waiting.pop().unwrap();
    freed.abort();
    assert!(freed.await.unwrap_err().is_cancelled());
    source.now(replied());
    assert_eq!(send(&router, &ninth, &body("one")).await.0, StatusCode::OK);
    waiting.iter().for_each(JoinHandle::abort);
}

#[tokio::test]
async fn an_account_sends_ten_messages_a_minute_retries_included() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, replied());
    let router = app(service.config(&[&source]));
    let (cookie, other) = (service.sign_in("m0").await, service.sign_in("m1").await);
    pause();

    for _ in 0..5 {
        assert_eq!(send(&router, &cookie, &body("one")).await.0, StatusCode::OK);
        assert_eq!(
            send(&router, &cookie, &retry("one")).await.0,
            StatusCode::OK
        );
    }
    advance(Duration::from_secs(20)).await;
    let response = router
        .clone()
        .oneshot(post(&cookie, &body("eleven")))
        .await
        .unwrap();
    assert_eq!(response.headers()[header::RETRY_AFTER], "40");
    assert_eq!(
        answered(response).await,
        (StatusCode::TOO_MANY_REQUESTS, error("rate-limited"))
    );
    assert_eq!(send(&router, &other, &body("one")).await.0, StatusCode::OK);
    advance(Duration::from_secs(40)).await;
    assert_eq!(send(&router, &cookie, &body("one")).await.0, StatusCode::OK);
}

/// A request body that arrives only once the test releases it.
struct SlowBody {
    text: oneshot::Receiver<String>,
    /// Fired when the route starts to read, so after the request has arrived.
    reading: Option<oneshot::Sender<()>>,
    sent: bool,
}

impl hyper::body::Body for SlowBody {
    type Data = Bytes;
    type Error = std::convert::Infallible;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Self::Error>>> {
        if let Some(reading) = self.reading.take() {
            let _ = reading.send(());
        }
        if self.sent {
            return Poll::Ready(None);
        }
        Pin::new(&mut self.text).poll(context).map(|text| {
            self.sent = true;
            text.ok().map(|text| Ok(Frame::data(Bytes::from(text))))
        })
    }
}

/// A message that has arrived and whose body is still on its way.
struct Slow {
    text: oneshot::Sender<String>,
    body: Value,
    response: JoinHandle<axum::response::Response>,
}

impl Slow {
    async fn arrive(router: &Router, cookie: &str, body: Value) -> Self {
        let (text, released) = oneshot::channel();
        let (reading, started) = oneshot::channel();
        let request = post(cookie, &body).map(|_| {
            Body::new(SlowBody {
                text: released,
                reading: Some(reading),
                sent: false,
            })
        });
        let response = tokio::spawn({
            let router = router.clone();
            async move { router.oneshot(request).await.unwrap() }
        });
        started.await.unwrap();
        Self {
            text,
            body,
            response,
        }
    }

    /// Sends the body and returns the status, `Retry-After` and body of the answer.
    async fn finish(self) -> (StatusCode, Option<u64>, Value) {
        self.text.send(self.body.to_string()).unwrap();
        let response = self.response.await.unwrap();
        let wait = response
            .headers()
            .get(header::RETRY_AFTER)
            .map(|value| value.to_str().unwrap().parse().unwrap());
        let (status, body) = answered(response).await;
        (status, wait, body)
    }
}

/// A message is counted when it is let through, however long its body took.
#[tokio::test]
async fn slow_bodies_count_when_they_are_let_through() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, replied());
    let router = app(service.config(&[&source]));
    let cookie = service.sign_in("m0").await;
    pause();

    let mut slow = Vec::new();
    for _ in 0..10 {
        slow.push(Slow::arrive(&router, &cookie, body("slow")).await);
    }
    advance(Duration::from_secs(61)).await;
    for message in slow {
        assert_eq!(message.finish().await.0, StatusCode::OK);
    }
    let response = router
        .clone()
        .oneshot(post(&cookie, &body("eleven")))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
    let wait: u64 = response.headers()[header::RETRY_AFTER]
        .to_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!((1..=60).contains(&wait), "{wait}");
}

#[tokio::test]
async fn a_slow_body_among_fast_ones_keeps_the_count_in_order() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, replied());
    let router = app(service.config(&[&source]));
    let cookie = service.sign_in("m0").await;
    pause();

    let first = Slow::arrive(&router, &cookie, body("first slow")).await;
    let second = Slow::arrive(&router, &cookie, body("second slow")).await;
    advance(Duration::from_secs(20)).await;
    for _ in 0..9 {
        assert_eq!(
            send(&router, &cookie, &body("fast")).await.0,
            StatusCode::OK
        );
    }
    advance(Duration::from_secs(10)).await;
    assert_eq!(first.finish().await.0, StatusCode::OK);
    // The oldest of the ten was let through at 20s, so it leaves at 80s.
    assert_eq!(
        second.finish().await,
        (
            StatusCode::TOO_MANY_REQUESTS,
            Some(50),
            error("rate-limited")
        )
    );
    // At 81s only the slow message, let through at 30s, still counts.
    advance(Duration::from_secs(51)).await;
    for _ in 0..9 {
        assert_eq!(
            send(&router, &cookie, &body("fast")).await.0,
            StatusCode::OK
        );
    }
    let response = router
        .clone()
        .oneshot(post(&cookie, &body("fast")))
        .await
        .unwrap();
    assert_eq!(response.headers()[header::RETRY_AFTER], "9");
}

/// A retry that arrives in time but is complete too late never reaches the
/// source.
#[tokio::test]
async fn a_retry_whose_body_ends_after_the_time_is_timed_out() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, replied());
    let router = app(service.config(&[&source]));
    let cookie = service.sign_in("m0").await;
    pause();

    assert_eq!(send(&router, &cookie, &body("one")).await.0, StatusCode::OK);
    advance(Duration::from_secs(60)).await;
    let slow = Slow::arrive(&router, &cookie, retry("one")).await;
    advance(Duration::from_secs(16)).await;
    assert_eq!(
        slow.finish().await,
        (StatusCode::SERVICE_UNAVAILABLE, None, error("timed-out"))
    );
    assert_eq!(source.calls(), 1);
}

#[tokio::test]
async fn a_message_ends_after_75_seconds_and_frees_its_slot() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, Act::Hang);
    let router = app(service.config(&[&source]));
    let cookie = service.sign_in("m0").await;
    pause();

    let waiting = hold(&router, &cookie, body("one"), &source).await;
    advance(Duration::from_secs(74)).await;
    assert!(!waiting.is_finished());
    advance(Duration::from_secs(1)).await;
    assert_eq!(
        waiting.await.unwrap(),
        (StatusCode::SERVICE_UNAVAILABLE, error("timed-out"))
    );
    assert_eq!(source.working(), 0);
    source.now(replied());
    assert_eq!(send(&router, &cookie, &body("two")).await.0, StatusCode::OK);
}

/// The retry is a second request. It gets what is left of the 75 seconds that
/// started with the message it repeats.
#[tokio::test]
async fn a_retry_gets_only_the_time_its_message_has_left() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, replied());
    let router = app(service.config(&[&source]));
    let cookie = service.sign_in("m0").await;
    pause();

    assert_eq!(send(&router, &cookie, &body("one")).await.0, StatusCode::OK);
    advance(Duration::from_secs(60)).await;
    source.now(Act::Hang);
    let waiting = hold(&router, &cookie, retry("one"), &source).await;
    advance(Duration::from_secs(14)).await;
    assert!(!waiting.is_finished());
    advance(Duration::from_secs(1)).await;
    assert_eq!(waiting.await.unwrap().1, error("timed-out"));

    // Past its end, a retry never reaches the source.
    source.now(replied());
    assert_eq!(
        send(&router, &cookie, &retry("one")).await.1,
        error("timed-out")
    );
    // Sent again by the person, the same words are a new message.
    assert_eq!(send(&router, &cookie, &body("one")).await.0, StatusCode::OK);
}

/// After a restart, or for other words, a retry has nothing to continue.
#[tokio::test]
async fn a_retry_of_an_unknown_message_gets_its_own_75_seconds() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, replied());
    let router = app(service.config(&[&source]));
    let cookie = service.sign_in("m0").await;
    pause();

    assert_eq!(send(&router, &cookie, &body("one")).await.0, StatusCode::OK);
    advance(Duration::from_secs(60)).await;
    source.now(Act::Hang);
    let waiting = hold(&router, &cookie, retry("another"), &source).await;
    advance(Duration::from_secs(74)).await;
    assert!(!waiting.is_finished());
    advance(Duration::from_secs(1)).await;
    assert_eq!(waiting.await.unwrap().1, error("timed-out"));
}

#[tokio::test]
async fn a_reply_over_256_kib_is_refused() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, Act::Reply("a".repeat(REPLY_BYTES)));
    let router = app(service.config(&[&source]));
    let cookie = service.sign_in("m0").await;
    assert_eq!(send(&router, &cookie, &body("one")).await.0, StatusCode::OK);
    source.now(Act::Reply("a".repeat(REPLY_BYTES + 1)));
    assert_eq!(
        send(&router, &cookie, &body("two")).await,
        (StatusCode::SERVICE_UNAVAILABLE, error("reply-too-large"))
    );
}

#[tokio::test]
async fn a_failure_and_a_panic_free_the_slot() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, Act::Fail(ChatError::Outage));
    let router = app(service.config(&[&source]));
    let cookie = service.sign_in("m0").await;
    assert_eq!(
        send(&router, &cookie, &body("one")).await,
        (StatusCode::SERVICE_UNAVAILABLE, error("outage"))
    );
    source.now(Act::Panic);
    let (panicking, again) = (router.clone(), cookie.clone());
    let task = tokio::spawn(async move { send(&panicking, &again, &body("two")).await });
    assert!(task.await.unwrap_err().is_panic());
    assert_eq!(source.working(), 0);
    source.now(replied());
    assert_eq!(
        send(&router, &cookie, &body("three")).await.0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn a_requested_source_answers_or_the_account_has_none() {
    let service = Service::new();
    let subscription = StandIn::new(Kind::Subscription, Act::Reply("sub".into()));
    let openrouter = StandIn::new(Kind::Openrouter, Act::Reply("open".into()));
    let router = app(service.config(&[&subscription, &openrouter]));
    let cookie = service.sign_in("m0").await;
    assert_eq!(send(&router, &cookie, &body("one")).await.1["reply"], "sub");
    let mut asked = body("two");
    asked["source"] = json!("openrouter");
    assert_eq!(send(&router, &cookie, &asked).await.1["reply"], "open");

    let only = app(service.config(&[&subscription]));
    assert_eq!(
        send(&only, &cookie, &asked).await,
        (StatusCode::CONFLICT, error("not-connected"))
    );
}

/// A running service with one message on the wire, to see what a browser that
/// leaves and a stop do to it.
struct Running {
    address: std::net::SocketAddr,
    client: TcpStream,
    stop: oneshot::Sender<()>,
    server: JoinHandle<std::io::Result<bool>>,
}

fn raw(cookie: &str, body: &str, length: usize) -> String {
    format!(
        "POST {} HTTP/1.1\r\nHost: localhost\r\nOrigin: http://localhost\r\n\
         Cookie: {cookie}\r\nContent-Type: application/json\r\n\
         Content-Length: {length}\r\n\r\n{body}",
        super::PATH
    )
}

async fn running(config: Config, request: String) -> Running {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (stop, stopped) = oneshot::channel::<()>();
    let server = tokio::spawn(serve(
        listener,
        config,
        async move {
            let _ = stopped.await;
        },
        Duration::from_secs(5),
    ));
    let mut client = TcpStream::connect(address).await.unwrap();
    client.write_all(request.as_bytes()).await.unwrap();
    Running {
        address,
        client,
        stop,
        server,
    }
}

async fn until(condition: impl Fn() -> bool) {
    timeout(Duration::from_secs(10), async {
        while !condition() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the condition holds in time");
}

#[tokio::test]
async fn a_browser_that_leaves_cancels_its_message() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, Act::Hang);
    let cookie = service.sign_in("m0").await;
    let message = body("one").to_string();
    let request = raw(&cookie, &message, message.len());
    let running = running(service.config(&[&source]), request.clone()).await;
    source.entered.notified().await;

    drop(running.client);
    until(|| source.working() == 0).await;
    source.now(replied());
    let mut client = TcpStream::connect(running.address).await.unwrap();
    client.write_all(request.as_bytes()).await.unwrap();
    let mut head = [0; 12];
    timeout(Duration::from_secs(10), client.read_exact(&mut head))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(&head, b"HTTP/1.1 200");
}

/// The answer to a waiting message once the service stops, and whether the
/// service drained.
async fn stopped(mut running: Running) -> (String, bool) {
    running.stop.send(()).unwrap();
    let mut response = String::new();
    timeout(
        Duration::from_secs(3),
        running.client.read_to_string(&mut response),
    )
    .await
    .expect("a waiting message is answered at once")
    .unwrap();
    let drained = running.server.await.unwrap().unwrap();
    (response, drained)
}

#[tokio::test]
async fn stopping_answers_a_waiting_message_and_drains() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, Act::Hang);
    let cookie = service.sign_in("m0").await;
    let message = body("one").to_string();
    let running = running(
        service.config(&[&source]),
        raw(&cookie, &message, message.len()),
    )
    .await;
    source.entered.notified().await;

    let (response, drained) = stopped(running).await;
    assert!(response.starts_with("HTTP/1.1 503"), "{response}");
    let (_, message) = response.split_once("\r\n\r\n").unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(message).unwrap(),
        error("restarting")
    );
    assert!(drained);
    assert_eq!(source.working(), 0);
}

#[tokio::test]
async fn stopping_does_not_wait_for_a_message_still_arriving() {
    let service = Service::new();
    let source = StandIn::new(Kind::Recorded, replied());
    let cookie = service.sign_in("m0").await;
    let running = running(service.config(&[&source]), raw(&cookie, "{", 100)).await;
    // Signing in writes to the store; a short wait lets the request get there.
    tokio::time::sleep(Duration::from_millis(200)).await;

    let (response, drained) = stopped(running).await;
    assert!(response.contains("restarting"), "{response}");
    assert!(drained);
}
