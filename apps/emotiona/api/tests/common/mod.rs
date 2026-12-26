//! Shared setup for the service tests: a service with a member account, a
//! movable clock and helpers that send same-origin, signed-in requests.
#![allow(dead_code)]

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{
        Request,
        header::{CONTENT_TYPE, COOKIE, HOST, HeaderValue, ORIGIN, SET_COOKIE},
        request::Builder,
    },
    middleware,
};
use emotiona_api::{Auth, Clock, Config, RunGate, app};
use serde_json::json;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, UNIX_EPOCH},
};
use tempfile::TempDir;
use tokio::sync::Semaphore;
use tower::ServiceExt;

/// Studio's own files. The tests must never see these served to a signed-out visitor.
pub const INDEX: &str = "<!doctype html><title>Studio</title><!-- STUDIO-INDEX -->";
pub const ASSET: &str = "console.log('STUDIO-ONLY-CODE');";
pub const STUDIO_CSS: &str = "body{--marker:'STUDIO-ONLY-CSS'}";
pub const STUDIO_LAZY: &str = "console.log('STUDIO-LAZY-CHUNK');";
pub const OVERVIEW: &str = "<!doctype html><!-- STUDIO-OVERVIEW -->";
pub const TARGETS: &str = "<!doctype html><!-- STUDIO-TARGETS -->";
pub const FAVICON: &str = "<svg/>";
pub const SECRET: &str = "outside-the-static-dir";
/// Every marker above that identifies Studio code or pages.
pub const STUDIO_MARKERS: [&str; 6] = [
    "STUDIO-INDEX",
    "STUDIO-ONLY-CODE",
    "STUDIO-ONLY-CSS",
    "STUDIO-LAZY-CHUNK",
    "STUDIO-OVERVIEW",
    "STUDIO-TARGETS",
];

/// The public sign-in and offline verifier pages and the files they need, as a
/// Vite build lays them out.
pub const SIGN_IN: &str = "<!doctype html><title>Sign in</title><!-- SIGN-IN-PAGE -->";
pub const VERIFY: &str = "<!doctype html><title>Verify</title><!-- VERIFY-PAGE -->";
pub const CONNECT: &str = "<!doctype html><title>Connect</title><!-- CONNECT-PAGE -->";
pub const PUBLIC_FILES: [(&str, &str); 8] = [
    ("/assets/connect-jjj000.js", "console.log('connect');"),
    ("/assets/sign-in-aaa111.js", "console.log('sign-in');"),
    ("/assets/verify-hhh888.js", "console.log('verify');"),
    ("/assets/verify-iii999.css", ".verify{color:#fff}"),
    (
        "/assets/client-bbb222.js",
        "console.log('shared client chunk');",
    ),
    ("/assets/client-ccc333.css", "body{margin:0}"),
    ("/assets/emotiona-ddd444.svg", "<svg id='logo'/>"),
    ("/assets/inter-eee555.woff2", "font bytes"),
];

const MANIFEST: &str = r#"{
  "node_modules/inter-latin.woff2": {"file": "assets/inter-eee555.woff2", "src": "node_modules/inter-latin.woff2"},
  "_client-bbb222.js": {
    "file": "assets/client-bbb222.js", "name": "client",
    "css": ["assets/client-ccc333.css"],
    "assets": ["assets/emotiona-ddd444.svg", "assets/inter-eee555.woff2"]
  },
  "_client-ccc333.css": {"file": "assets/client-ccc333.css", "src": "_client-ccc333.css"},
  "index.html": {
    "file": "assets/index-abc123.js", "name": "index", "src": "index.html", "isEntry": true,
    "imports": ["_client-bbb222.js"],
    "dynamicImports": ["_lazy-fff666.js"],
    "css": ["assets/index-ggg777.css"],
    "assets": ["assets/emotiona-ddd444.svg"]
  },
  "_lazy-fff666.js": {"file": "assets/lazy-fff666.js", "name": "lazy", "isDynamicEntry": true, "imports": ["_client-bbb222.js"]},
  "sign-in.html": {
    "file": "assets/sign-in-aaa111.js", "name": "sign-in", "src": "sign-in.html", "isEntry": true,
    "imports": ["_client-bbb222.js"],
    "assets": ["assets/emotiona-ddd444.svg"]
  },
  "connect.html": {
    "file": "assets/connect-jjj000.js", "name": "connect", "src": "connect.html", "isEntry": true,
    "imports": ["_client-bbb222.js"]
  },
  "verify.html": {
    "file": "assets/verify-hhh888.js", "name": "verify", "src": "verify.html", "isEntry": true,
    "imports": ["_client-bbb222.js"],
    "dynamicImports": ["_lazy-fff666.js"],
    "css": ["assets/verify-iii999.css"],
    "assets": ["assets/emotiona-ddd444.svg"]
  },
  "src/emotiona.svg": {"file": "assets/emotiona-ddd444.svg", "src": "src/emotiona.svg"}
}"#;

pub const HOST_NAME: &str = "emotiona.test";
pub const ORIGIN_VALUE: &str = "http://emotiona.test";
pub const MEMBER: &str = "tester";
pub const PASSWORD: &str = "test";
/// Where the test clock starts, in seconds since the Unix epoch.
pub const START: u64 = 1_700_000_000;

/// Writes a built Studio into `dir`: Studio's pages and assets, the sign-in page
/// with its own files, and the Vite manifest that tells them apart.
pub fn write_static_site(dir: &Path) {
    fs::create_dir_all(dir.join("assets")).unwrap();
    fs::create_dir_all(dir.join(".vite")).unwrap();
    fs::write(dir.join(".vite/manifest.json"), MANIFEST).unwrap();
    fs::write(dir.join("index.html"), INDEX).unwrap();
    fs::write(dir.join("sign-in.html"), SIGN_IN).unwrap();
    fs::write(dir.join("verify.html"), VERIFY).unwrap();
    fs::write(dir.join("connect.html"), CONNECT).unwrap();
    fs::write(dir.join("overview.html"), OVERVIEW).unwrap();
    fs::write(dir.join("targets.html"), TARGETS).unwrap();
    fs::write(dir.join("favicon.svg"), FAVICON).unwrap();
    fs::write(dir.join("assets/index-abc123.js"), ASSET).unwrap();
    fs::write(dir.join("assets/index-ggg777.css"), STUDIO_CSS).unwrap();
    fs::write(dir.join("assets/lazy-fff666.js"), STUDIO_LAZY).unwrap();
    for (path, body) in PUBLIC_FILES {
        fs::write(dir.join(path.trim_start_matches('/')), body).unwrap();
    }
}

pub struct TestSite {
    pub root: TempDir,
    pub auth: Auth,
    pub run_limit: Arc<Semaphore>,
    pub gate: Option<RunGate>,
    pub with_static: bool,
    elapsed: Arc<AtomicU64>,
}

/// A service with a static dir, two run slots and the member `tester`/`test`.
pub fn site() -> TestSite {
    let root = tempfile::tempdir().unwrap();
    let site_dir = root.path().join("site");
    write_static_site(&site_dir);
    fs::write(root.path().join("secret.txt"), SECRET).unwrap();
    let data = root.path().join("data");
    fs::create_dir_all(&data).unwrap();

    let elapsed = Arc::new(AtomicU64::new(0));
    let clock = {
        let elapsed = elapsed.clone();
        Clock::new(move || UNIX_EPOCH + Duration::from_secs(START + elapsed.load(Ordering::SeqCst)))
    };
    let auth = Auth::open(&data).unwrap().with_clock(clock);
    auth.create_member(MEMBER, PASSWORD).unwrap();
    TestSite {
        root,
        auth,
        run_limit: Arc::new(Semaphore::new(2)),
        gate: None,
        with_static: true,
        elapsed,
    }
}

impl TestSite {
    pub fn runs(mut self, runs: usize) -> Self {
        self.run_limit = Arc::new(Semaphore::new(runs));
        self
    }

    pub fn without_static(mut self) -> Self {
        self.with_static = false;
        self
    }

    pub fn data_dir(&self) -> PathBuf {
        self.root.path().join("data")
    }

    pub fn config(&self) -> Config {
        Config {
            static_dir: self.with_static.then(|| self.root.path().join("site")),
            release: "test-1".into(),
            run_limit: self.run_limit.clone(),
            run_gate: self.gate.clone(),
            ..Config::new(self.auth.clone())
        }
    }

    pub fn router(&self) -> Router {
        app(self.config())
    }

    /// Moves the test clock forward.
    pub fn advance(&self, seconds: u64) {
        self.elapsed.fetch_add(seconds, Ordering::SeqCst);
    }

    /// Signs in as the member and returns the cookie header value.
    pub async fn sign_in(&self) -> String {
        sign_in(self.router(), MEMBER, PASSWORD).await
    }

    /// A router that adds the host, origin and cookie of a signed-in browser to
    /// every request that lacks them.
    pub async fn signed_in_router(&self) -> Router {
        signed_in(self.router(), &self.sign_in().await)
    }
}

/// The `Cookie` header value for the session that `response` set.
pub fn session_cookie(set_cookie: &str) -> String {
    set_cookie.split(';').next().unwrap().to_owned()
}

/// Logs in through `router` and returns the cookie header value.
pub async fn sign_in(router: Router, username: &str, password: &str) -> String {
    let response = router
        .oneshot(login_request(username, password))
        .await
        .unwrap();
    assert_eq!(response.status(), 200, "sign-in failed");
    session_cookie(response.headers()[SET_COOKIE].to_str().unwrap())
}

pub fn login_request(username: &str, password: &str) -> Request<Body> {
    same_origin("POST", "/api/auth/login")
        .body(Body::from(
            json!({"username": username, "password": password}).to_string(),
        ))
        .unwrap()
}

/// A request builder with the headers of a same-origin browser fetch.
pub fn same_origin(method: &str, path: &str) -> Builder {
    Request::builder()
        .method(method)
        .uri(path)
        .header(HOST, HOST_NAME)
        .header(ORIGIN, ORIGIN_VALUE)
        .header(CONTENT_TYPE, "application/json")
}

/// Adds the host, origin and cookie of a signed-in browser to `builder`.
pub fn authed(builder: Builder, cookie: &str) -> Builder {
    builder
        .header(HOST, HOST_NAME)
        .header(ORIGIN, ORIGIN_VALUE)
        .header(COOKIE, cookie)
}

/// Wraps `router` so every request carries the headers of a signed-in browser
/// unless it sets its own.
pub fn signed_in(router: Router, cookie: &str) -> Router {
    let cookie = HeaderValue::from_str(cookie).unwrap();
    router.layer(middleware::map_request(
        move |mut request: Request<Body>| {
            let cookie = cookie.clone();
            async move {
                let headers = request.headers_mut();
                for (name, value) in [
                    (HOST, HeaderValue::from_static(HOST_NAME)),
                    (ORIGIN, HeaderValue::from_static(ORIGIN_VALUE)),
                    (COOKIE, cookie),
                ] {
                    headers.entry(name).or_insert(value);
                }
                request
            }
        },
    ))
}

/// Opens the account store in `dir` with the member `tester`/`test`.
pub fn member_auth(dir: &Path) -> Auth {
    let auth = Auth::open(dir).unwrap();
    auth.create_member(MEMBER, PASSWORD).unwrap();
    auth
}

pub async fn body_bytes(body: Body) -> axum::body::Bytes {
    to_bytes(body, 1 << 24).await.unwrap()
}
