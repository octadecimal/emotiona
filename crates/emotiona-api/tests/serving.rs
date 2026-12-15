use axum::{
    Router,
    body::{Body, Bytes, to_bytes},
    http::{
        Method, Request, Response, StatusCode,
        header::{ALLOW, CACHE_CONTROL, CONTENT_TYPE, RETRY_AFTER},
    },
};
use emotiona_api::{Auth, Config, RunGate, app};
use serde_json::{Value, json};
use std::{
    fs,
    path::Path,
    sync::{Arc, Mutex, mpsc},
    time::{Duration, Instant},
};
use tempfile::TempDir;
use tokio::sync::Semaphore;
use tower::ServiceExt;

const INDEX: &str = "<!doctype html><title>Studio</title>";
const ASSET: &str = "console.log('studio');";
const SECRET: &str = "outside-the-static-dir";

struct Site {
    root: TempDir,
    run_limit: Arc<Semaphore>,
    gate: Option<RunGate>,
}

impl Site {
    fn new(runs: usize) -> Self {
        let root = tempfile::tempdir().unwrap();
        let site = root.path().join("site");
        fs::create_dir_all(site.join("assets")).unwrap();
        fs::write(site.join("index.html"), INDEX).unwrap();
        fs::write(site.join("assets/index-abc123.js"), ASSET).unwrap();
        fs::write(site.join("favicon.svg"), "<svg/>").unwrap();
        fs::write(root.path().join("secret.txt"), SECRET).unwrap();
        Self {
            root,
            run_limit: Arc::new(Semaphore::new(runs)),
            gate: None,
        }
    }

    fn auth(&self) -> Auth {
        let data = self.root.path().join("data");
        fs::create_dir_all(&data).unwrap();
        Auth::open(&data).unwrap()
    }

    fn router(&self) -> Router {
        app(Config {
            static_dir: Some(self.root.path().join("site")),
            release: "test-1".into(),
            run_limit: self.run_limit.clone(),
            run_gate: self.gate.clone(),
            ..Config::new(self.auth())
        })
    }
}

async fn send(router: Router, method: Method, path: &str, body: Body) -> Response<Body> {
    let mut request = Request::builder().method(method).uri(path);
    if path.starts_with("/api/v1/") {
        request = request.header(CONTENT_TYPE, "application/json");
    }
    router.oneshot(request.body(body).unwrap()).await.unwrap()
}

async fn get(site: &Site, path: &str) -> (Response<Body>, Bytes) {
    let (parts, body) = send(site.router(), Method::GET, path, Body::empty())
        .await
        .into_parts();
    let bytes = to_bytes(body, 1 << 20).await.unwrap();
    (Response::from_parts(parts, Body::empty()), bytes)
}

fn header(response: &Response<Body>, name: impl axum::http::header::AsHeaderName) -> &str {
    response.headers()[name].to_str().unwrap()
}

fn small_run() -> Value {
    json!({
        "seed": 1, "budget": 10, "poolSize": 5, "rtpPercent": 0, "hitPercent": 0,
        "volatility": "low", "quotas": {"mode": "fitted"}, "thresholds": [1,1,1,1,1,1,1,1,1]
    })
}

async fn post(site: &Site, path: &str) -> (Response<Body>, Value) {
    let (parts, body) = send(
        site.router(),
        Method::POST,
        path,
        Body::from(small_run().to_string()),
    )
    .await
    .into_parts();
    let bytes = to_bytes(body, 1 << 22).await.unwrap();
    let value = serde_json::from_slice(&bytes).unwrap();
    (Response::from_parts(parts, Body::empty()), value)
}

#[tokio::test]
async fn serves_index_at_the_root_without_caching() {
    let site = Site::new(1);
    let (response, body) = get(&site, "/").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert!(header(&response, CONTENT_TYPE).starts_with("text/html"));
    assert_eq!(header(&response, CACHE_CONTROL), "no-cache");
    assert_eq!(body, INDEX);
}

#[tokio::test]
async fn serves_other_existing_files_without_caching() {
    let site = Site::new(1);
    let (response, body) = get(&site, "/favicon.svg").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(header(&response, CACHE_CONTROL), "no-cache");
    assert_eq!(body, "<svg/>");
}

#[tokio::test]
async fn falls_back_to_index_for_client_routes() {
    let site = Site::new(1);
    let (response, body) = get(&site, "/targets/abc").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert!(header(&response, CONTENT_TYPE).starts_with("text/html"));
    assert_eq!(header(&response, CACHE_CONTROL), "no-cache");
    assert_eq!(body, INDEX);

    let response = send(site.router(), Method::HEAD, "/targets/abc", Body::empty()).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert!(header(&response, CONTENT_TYPE).starts_with("text/html"));
    assert_eq!(header(&response, CACHE_CONTROL), "no-cache");
    assert!(
        to_bytes(response.into_body(), 1 << 20)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn serves_hashed_assets_as_immutable() {
    let site = Site::new(1);
    let (response, body) = get(&site, "/assets/index-abc123.js").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        header(&response, CACHE_CONTROL),
        "public, max-age=31536000, immutable"
    );
    assert_eq!(body, ASSET);
}

#[tokio::test]
async fn missing_assets_are_not_found_and_never_fall_back_to_index() {
    let site = Site::new(1);
    for path in [
        "/assets/missing.js",
        "/assets/",
        "/assets/nested/missing.css",
    ] {
        let (response, body) = get(&site, path).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
        assert_ne!(body, INDEX, "{path}");
        assert_eq!(header(&response, CACHE_CONTROL), "no-store", "{path}");
    }
}

#[tokio::test]
async fn unknown_api_paths_stay_json_errors_with_a_static_dir() {
    let site = Site::new(1);
    for (path, code) in [
        ("/api", "invalid_run_spec"),
        ("/api/", "invalid_run_spec"),
        ("/api/nope", "invalid_run_spec"),
        ("/api/v1/nope", "invalid_run_spec"),
        ("/api/v2/runs", "unsupported_api_version"),
    ] {
        let (response, body) = get(&site, path).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
        assert_eq!(
            header(&response, CONTENT_TYPE),
            "application/json",
            "{path}"
        );
        let value: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(value["error"]["code"], code, "{path}");
    }
}

#[tokio::test]
async fn encoded_or_unnormalized_api_prefixes_stay_json_errors() {
    let site = Site::new(1);
    for (path, code) in [
        ("/%61pi/nope", "invalid_run_spec"),
        ("/%61pi", "invalid_run_spec"),
        ("/%61pi/", "invalid_run_spec"),
        ("//api/nope", "invalid_run_spec"),
        ("/./api/nope", "invalid_run_spec"),
        ("/%2e/%61pi/nope", "invalid_run_spec"),
        ("/%61pi/v2/runs", "unsupported_api_version"),
        ("//api/v2/plan", "unsupported_api_version"),
    ] {
        let (response, body) = get(&site, path).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
        assert_eq!(
            header(&response, CONTENT_TYPE),
            "application/json",
            "{path}"
        );
        let value: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(value["error"]["code"], code, "{path}");
    }
}

#[tokio::test]
async fn only_an_exact_api_first_segment_is_reserved() {
    let site = Site::new(1);
    for path in ["/apiary", "/apis/x", "/x/api/y"] {
        let (response, body) = get(&site, path).await;
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        assert_eq!(body, INDEX, "{path}");
    }
}

#[tokio::test]
async fn static_paths_reject_other_methods() {
    let site = Site::new(1);
    for path in ["/", "/targets/abc", "/assets/index-abc123.js"] {
        for method in [Method::POST, Method::PUT, Method::DELETE] {
            let response = send(site.router(), method.clone(), path, Body::empty()).await;
            assert_eq!(
                response.status(),
                StatusCode::METHOD_NOT_ALLOWED,
                "{method} {path}"
            );
        }
    }
}

#[tokio::test]
async fn path_traversal_cannot_leave_the_static_dir() {
    let site = Site::new(1);
    assert!(Path::new(&site.root.path().join("secret.txt")).exists());
    for path in [
        "/../secret.txt",
        "/assets/../../secret.txt",
        "/%2e%2e/secret.txt",
        "/%2E%2E%2Fsecret.txt",
        "/..%2fsecret.txt",
        "/assets/%2e%2e/%2e%2e/secret.txt",
        "/%5c..%5csecret.txt",
    ] {
        let (_, body) = get(&site, path).await;
        assert!(!String::from_utf8_lossy(&body).contains(SECRET), "{path}");
    }
}

#[tokio::test]
async fn health_reports_the_release_without_caching() {
    let site = Site::new(1);
    let (response, body) = get(&site, "/api/health").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(header(&response, CONTENT_TYPE), "application/json");
    assert_eq!(header(&response, CACHE_CONTROL), "no-store");
    assert_eq!(body, r#"{"status":"ok","release":"test-1"}"#);

    let response = send(site.router(), Method::HEAD, "/api/health", Body::empty()).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(header(&response, CONTENT_TYPE), "application/json");
    assert_eq!(header(&response, CACHE_CONTROL), "no-store");
}

#[tokio::test]
async fn health_is_served_without_a_static_dir_and_defaults_to_dev() {
    let site = Site::new(1);
    let bare = || app(Config::new(site.auth()));
    let response = send(bare(), Method::GET, "/api/health", Body::empty()).await;
    assert_eq!(response.status(), StatusCode::OK);
    let body = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    assert_eq!(body, r#"{"status":"ok","release":"dev"}"#);

    let response = send(bare(), Method::GET, "/", Body::empty()).await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn health_rejects_other_methods_with_a_json_error() {
    let site = Site::new(1);
    for method in [Method::POST, Method::PUT, Method::DELETE] {
        let response = send(site.router(), method.clone(), "/api/health", Body::empty()).await;
        assert_eq!(
            response.status(),
            StatusCode::METHOD_NOT_ALLOWED,
            "{method}"
        );
        assert_eq!(header(&response, ALLOW), "GET, HEAD", "{method}");
        assert_eq!(header(&response, CONTENT_TYPE), "application/json");
        let body = to_bytes(response.into_body(), 1 << 20).await.unwrap();
        let value: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(
            value,
            json!({"error": {
                "code": "method_not_allowed",
                "message": "Send a GET request to this endpoint.",
                "path": null
            }})
        );
    }
}

#[tokio::test]
async fn v1_routes_keep_their_method_not_allowed_error() {
    let site = Site::new(1);
    let response = send(site.router(), Method::GET, "/api/v1/runs", Body::empty()).await;
    assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
    let body = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    let value: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(value["error"]["code"], "invalid_run_spec");
    assert_eq!(
        value["error"]["message"],
        "Send a POST request to this endpoint."
    );
}

#[tokio::test]
async fn saturated_run_limit_returns_service_busy() {
    let site = Site::new(2);
    let held = site.run_limit.clone().try_acquire_many_owned(2).unwrap();

    for path in ["/api/v1/runs", "/api/v1/search", "/api/v1/swaps"] {
        let (response, body) = post(&site, path).await;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE, "{path}");
        assert_eq!(header(&response, RETRY_AFTER), "1");
        assert_eq!(header(&response, CONTENT_TYPE), "application/json");
        assert_eq!(
            body,
            json!({"error": {
                "code": "service_busy",
                "message": "The service is busy with other runs. Retry after a short wait.",
                "path": null
            }})
        );
    }

    // Plans and health never touch the run limit.
    let (response, _) = post(&site, "/api/v1/plan").await;
    assert_eq!(response.status(), StatusCode::OK);
    let (response, _) = get(&site, "/api/health").await;
    assert_eq!(response.status(), StatusCode::OK);

    // Content-type errors are reported before the limit is checked.
    let request = Request::post("/api/v1/runs")
        .body(Body::from("{}"))
        .unwrap();
    let response = site.router().oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);

    drop(held);
    let (response, body) = post(&site, "/api/v1/runs").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert!(body["retained"]["count"].is_number());
    assert_eq!(site.run_limit.available_permits(), 2);
}

#[tokio::test]
async fn a_partly_used_run_limit_still_admits_a_run() {
    let site = Site::new(2);
    let _held = site.run_limit.clone().try_acquire_owned().unwrap();
    let (response, _) = post(&site, "/api/v1/runs").await;
    assert_eq!(response.status(), StatusCode::OK);
}

const WAIT: Duration = Duration::from_secs(10);

fn run_request() -> Request<Body> {
    Request::post("/api/v1/runs")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(small_run().to_string()))
        .unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_disconnected_run_keeps_its_slot_until_it_finishes() {
    let (entered, entry) = mpsc::channel();
    let (release, released) = mpsc::channel::<()>();
    let released = Mutex::new(released);
    let mut site = Site::new(1);
    // Every run signals entry; the first blocks until `release` is dropped.
    site.gate = Some(RunGate::new(move || {
        let _ = entered.send(());
        let _ = released.lock().unwrap().recv_timeout(WAIT);
    }));

    let first = tokio::spawn(site.router().oneshot(run_request()));
    tokio::task::spawn_blocking(move || entry.recv_timeout(WAIT))
        .await
        .unwrap()
        .expect("the first run never reached the gate");

    // The client disconnects: the handler future is dropped mid-run.
    first.abort();
    assert!(first.await.unwrap_err().is_cancelled());
    assert_eq!(site.run_limit.available_permits(), 0);

    let response = site.router().oneshot(run_request()).await.unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(header(&response, RETRY_AFTER), "1");
    let body = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    let value: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(value["error"]["code"], "service_busy");

    drop(release);
    let start = Instant::now();
    while site.run_limit.available_permits() == 0 {
        assert!(start.elapsed() < WAIT, "the permit never came back");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let response = tokio::time::timeout(WAIT, site.router().oneshot(run_request()))
        .await
        .expect("the third run hung")
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
}
