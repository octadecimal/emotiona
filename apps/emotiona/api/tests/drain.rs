//! A program of its own, not a module of `suite`: these tests measure in real time how long the
//! service takes to stop, and other tests could slow it down.
mod common;

use emotiona_api::{Config, RunGate, app, serve};
use serde_json::json;
use std::{
    io,
    net::SocketAddr,
    sync::{Arc, Mutex, mpsc},
    time::{Duration, Instant},
};
use tokio::{
    io::AsyncWriteExt,
    net::{TcpListener, TcpStream},
    sync::{Semaphore, oneshot},
    task::JoinHandle,
};

const WAIT: Duration = Duration::from_secs(10);

/// A service whose one run slot is held by a run blocked at the gate, with the
/// client that sent it already gone.
struct Stuck {
    release: Option<mpsc::Sender<()>>,
    shutdown: oneshot::Sender<()>,
    server: JoinHandle<io::Result<bool>>,
    _data: tempfile::TempDir,
}

async fn stuck_run(drain: Duration) -> Stuck {
    let body = json!({
        "seed": 1, "budget": 10, "poolSize": 5, "rtpPercent": 0, "hitPercent": 0,
        "volatility": "low", "quotas": {"mode": "fitted"}, "thresholds": [1,1,1,1,1,1,1,1,1]
    });
    stuck_request(drain, "/api/v1/runs", body.to_string()).await
}

async fn stuck_request(drain: Duration, path: &str, body: String) -> Stuck {
    let (entered, entry) = mpsc::channel();
    let (release, released) = mpsc::channel::<()>();
    let released = Mutex::new(released);
    let gate = RunGate::new(move || {
        let _ = entered.send(());
        // Bounded, so a failing test cannot leave this thread blocked forever.
        let _ = released
            .lock()
            .unwrap()
            .recv_timeout(Duration::from_secs(30));
    });
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address: SocketAddr = listener.local_addr().unwrap();
    let (shutdown, stop) = oneshot::channel::<()>();
    let data = tempfile::tempdir().unwrap();
    let auth = common::member_auth(data.path());
    // Sessions live in the database, so the cookie works on the real server.
    let cookie = common::sign_in(
        app(Config::new(auth.clone())),
        common::MEMBER,
        common::PASSWORD,
    )
    .await;
    let server = tokio::spawn(serve(
        listener,
        Config {
            static_dir: None,
            release: "test".into(),
            run_limit: Arc::new(Semaphore::new(1)),
            run_gate: Some(gate),
            ..Config::new(auth)
        },
        async move {
            let _ = stop.await;
        },
        drain,
    ));

    let mut client = TcpStream::connect(address).await.unwrap();
    client
        .write_all(
            format!(
                "POST {path} HTTP/1.1\r\nHost: localhost\r\nOrigin: http://localhost\r\n\
                 Cookie: {cookie}\r\nContent-Type: application/json\r\n\
                 Content-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .as_bytes(),
        )
        .await
        .unwrap();
    tokio::task::spawn_blocking(move || entry.recv_timeout(WAIT))
        .await
        .unwrap()
        .expect("the run never reached the gate");
    drop(client);
    Stuck {
        release: Some(release),
        shutdown,
        server,
        _data: data,
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn drain_waits_for_a_run_whose_client_has_gone() {
    let mut stuck = stuck_run(Duration::from_secs(5)).await;
    let start = Instant::now();
    stuck.shutdown.send(()).unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        !stuck.server.is_finished(),
        "drained while a run was still computing"
    );
    drop(stuck.release.take());

    let drained = tokio::time::timeout(WAIT, stuck.server)
        .await
        .expect("serve never returned")
        .unwrap()
        .unwrap();
    assert!(drained);
    assert!(start.elapsed() >= Duration::from_millis(200));
    assert!(start.elapsed() < Duration::from_secs(5));
}

#[tokio::test(flavor = "multi_thread")]
async fn drain_gives_up_on_a_run_that_outlasts_the_bound() {
    let mut stuck = stuck_run(Duration::from_millis(500)).await;
    let start = Instant::now();
    stuck.shutdown.send(()).unwrap();

    let drained = tokio::time::timeout(Duration::from_secs(5), stuck.server)
        .await
        .expect("serve hung past the drain bound")
        .unwrap()
        .unwrap();
    assert!(!drained);
    assert!(start.elapsed() >= Duration::from_millis(450));
    // Let the blocked thread end so the test runtime can shut down.
    drop(stuck.release.take());
}

#[tokio::test(flavor = "multi_thread")]
async fn drain_includes_a_forecast_whose_client_disconnected() {
    verify_forecast_drain(
        include_str!("../../../../docs/emotiona/symbol-model/v2/examples.json"),
        "sampled-sparse-forecast",
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn drain_includes_a_reel_forecast_whose_client_disconnected() {
    verify_forecast_drain(
        include_str!("../../../../docs/emotiona/reel-strips/v3/examples.json"),
        "lines-aabb",
    )
    .await;
}

async fn verify_forecast_drain(examples: &str, name: &str) {
    let exchanges: Vec<serde_json::Value> = serde_json::from_str(examples).unwrap();
    let example = exchanges
        .iter()
        .find(|exchange| exchange["name"] == name)
        .unwrap();
    let request = &example["request"];
    let mut stuck = stuck_request(
        Duration::from_millis(500),
        request["path"].as_str().unwrap(),
        request["body"].to_string(),
    )
    .await;
    stuck.shutdown.send(()).unwrap();
    let drained = tokio::time::timeout(WAIT, stuck.server)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    drop(stuck.release.take());
    assert!(
        !drained,
        "shutdown drained before the detached forecast returned its slot"
    );
}
