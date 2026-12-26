use crate::common;

use axum::{
    Router,
    body::Body,
    extract::ConnectInfo,
    http::{
        HeaderMap, Method, Request, StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE, COOKIE, RETRY_AFTER, SET_COOKIE, VARY},
        request::Builder,
    },
};
use common::{
    ASSET, FAVICON, HOST_NAME, INDEX, MEMBER, ORIGIN_VALUE, OVERVIEW, PASSWORD, PUBLIC_FILES,
    SIGN_IN, STUDIO_CSS, STUDIO_LAZY, STUDIO_MARKERS, TARGETS, TestSite, VERIFY, authed,
    body_bytes, login_request, same_origin, sign_in, site,
};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::{fs, net::SocketAddr, time::Duration};
use tower::ServiceExt;

type Tweak = Box<dyn Fn(Builder) -> Builder>;

const COOKIE_NAME: &str = "__Host-emotiona_session";
const CLEARED: &str =
    "__Host-emotiona_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict";
const IDLE: u64 = 43_200;
const ABSOLUTE: u64 = 604_800;

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    body: axum::body::Bytes,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or_else(|_| panic!("{:?}", self.body))
    }

    fn code(&self) -> String {
        self.json()["error"]["code"].as_str().unwrap().to_owned()
    }

    fn header(&self, name: impl axum::http::header::AsHeaderName) -> &str {
        self.headers[name].to_str().unwrap()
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

fn small_run() -> String {
    json!({
        "seed": 1, "budget": 10, "poolSize": 5, "rtpPercent": 0, "hitPercent": 0,
        "volatility": "low", "quotas": {"mode": "fitted"}, "thresholds": [1,1,1,1,1,1,1,1,1]
    })
    .to_string()
}

fn signed_in_post(path: &str, cookie: &str) -> Request<Body> {
    authed(Request::post(path), cookie)
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(small_run()))
        .unwrap()
}

fn signed_in_get(path: &str, cookie: &str) -> Request<Body> {
    authed(Request::get(path), cookie)
        .body(Body::empty())
        .unwrap()
}

async fn me(router: &Router, cookie: &str) -> Reply {
    send(router, signed_in_get("/api/auth/me", cookie)).await
}

fn unauthenticated_body() -> Value {
    json!({"error": {
        "code": "unauthenticated",
        "message": "Sign in to use Emotiona.",
        "path": null
    }})
}

fn with_client(mut request: Request<Body>, peer: &str) -> Request<Body> {
    let address: SocketAddr = peer.parse().unwrap();
    request.extensions_mut().insert(ConnectInfo(address));
    request
}

async fn attempt(router: &Router, username: &str, password: &str) -> Reply {
    send(router, login_request(username, password)).await
}

fn session_rows(site: &TestSite) -> i64 {
    Connection::open(site.data_dir().join("accounts.sqlite3"))
        .unwrap()
        .query_row("SELECT count(*) FROM sessions", [], |row| row.get(0))
        .unwrap()
}

// ---- Route access ----

#[tokio::test]
async fn health_needs_no_session() {
    for site in [site(), site().without_static()] {
        let router = site.router();
        let reply = send(
            &router,
            Request::get("/api/health").body(Body::empty()).unwrap(),
        )
        .await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_eq!(reply.json(), json!({"status": "ok", "release": "test-1"}));
        assert_eq!(reply.header(CACHE_CONTROL), "no-store");

        // Health is untouched: a hostile origin does not matter and other
        // methods keep their own 405.
        let reply = send(
            &router,
            Request::post("/api/health")
                .header("origin", "http://evil.test")
                .header("host", HOST_NAME)
                .header("sec-fetch-site", "cross-site")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(reply.status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(reply.code(), "method_not_allowed");
    }
}

#[tokio::test]
async fn v1_routes_me_logout_and_unknown_api_paths_need_a_session() {
    for site in [site(), site().without_static()] {
        let router = site.router();
        let unsafe_paths = [
            "/api/v1/plan",
            "/api/v1/runs",
            "/api/v1/swaps",
            "/api/v1/compare",
            "/api/auth/logout",
            "/api/nope",
            "/api/v2/runs",
            "/api",
            "/api/",
            "/%61pi/v1/plan",
            "/%61pi/auth/me",
            "//api/v1/runs",
            "/./api/v1/plan",
            "/%2e/%61pi/auth/logout",
            "/api/auth/login/",
            "/%61pi/auth/login",
            "/api/health/",
            "/%61pi/health",
        ];
        for path in unsafe_paths {
            let reply = send(
                &router,
                same_origin("POST", path)
                    .body(Body::from(small_run()))
                    .unwrap(),
            )
            .await;
            assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "POST {path}");
            assert_eq!(reply.json(), unauthenticated_body(), "POST {path}");
            assert_eq!(reply.header(CACHE_CONTROL), "no-store", "POST {path}");
            assert!(!reply.headers.contains_key(SET_COOKIE), "POST {path}");
        }
        for path in [
            "/api/auth/me",
            "/api/v1/plan",
            "/api/v1/runs",
            "/api/nope",
            "/api",
            "/api/",
            "/%61pi/v1/plan",
            "//api/auth/me",
            "/./api/auth/me",
        ] {
            let reply = send(&router, Request::get(path).body(Body::empty()).unwrap()).await;
            assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "GET {path}");
            assert_eq!(reply.json(), unauthenticated_body(), "GET {path}");
        }
    }
}

#[tokio::test]
async fn signed_in_client_gets_v1_results() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;

    let reply = send(&router, signed_in_post("/api/v1/plan", &cookie)).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert!(reply.json()["quotas"].is_array());
    let reply = send(&router, signed_in_post("/api/v1/runs", &cookie)).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert!(reply.json()["retained"]["count"].is_number());

    // Behavior behind the session is unchanged, including the static fallback's
    // handling of API spellings.
    for path in ["/api/nope", "/%61pi/nope", "//api/nope", "/api/"] {
        let reply = send(&router, signed_in_get(path, &cookie)).await;
        assert_eq!(reply.status, StatusCode::NOT_FOUND, "{path}");
        assert_eq!(reply.code(), "invalid_run_spec", "{path}");
    }
    let reply = send(&router, signed_in_get("/api/v1/runs", &cookie)).await;
    assert_eq!(reply.status, StatusCode::METHOD_NOT_ALLOWED);
    let reply = send(&router, signed_in_get("/api/health", &cookie)).await;
    assert_eq!(reply.status, StatusCode::OK);
}

#[tokio::test]
async fn run_cap_still_answers_service_busy_when_signed_in() {
    let site = site().runs(1);
    let router = site.router();
    let cookie = site.sign_in().await;
    let held = site.run_limit.clone().try_acquire_owned().unwrap();

    let reply = send(&router, signed_in_post("/api/v1/runs", &cookie)).await;
    assert_eq!(reply.status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(reply.header(RETRY_AFTER), "1");
    assert_eq!(reply.code(), "service_busy");

    drop(held);
    let reply = send(&router, signed_in_post("/api/v1/runs", &cookie)).await;
    assert_eq!(reply.status, StatusCode::OK);
}

// ---- Login, me and logout ----

#[tokio::test]
async fn login_sets_host_prefixed_strict_cookie() {
    let site = site();
    let router = site.router();
    // The account name is matched without regard to case.
    let reply = attempt(&router, "Tester", PASSWORD).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(
        reply.json(),
        json!({"username": "tester", "role": "member"})
    );
    assert_eq!(reply.header(CACHE_CONTROL), "no-store");
    assert_eq!(reply.header(CONTENT_TYPE), "application/json");

    let cookies: Vec<_> = reply.headers.get_all(SET_COOKIE).iter().collect();
    assert_eq!(cookies.len(), 1);
    let cookie = cookies[0].to_str().unwrap();
    let token = cookie
        .strip_prefix("__Host-emotiona_session=")
        .and_then(|rest| {
            rest.strip_suffix("; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Strict")
        })
        .unwrap_or_else(|| panic!("unexpected cookie {cookie}"));
    assert_eq!(token.len(), 43, "{token}");
    assert!(
        token
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'),
        "{token}"
    );

    // Two sign-ins give two different tokens.
    let second = attempt(&router, MEMBER, PASSWORD).await;
    assert_ne!(second.header(SET_COOKIE), cookie);
}

#[tokio::test]
async fn wrong_password_unknown_user_and_disabled_account_get_identical_errors() {
    let site = site();
    site.auth.create_member("sleeper", "right").unwrap();
    site.auth.set_disabled("sleeper", true).unwrap();
    let router = site.router();
    // Five different names and one repeat stay under every limit.
    let cases = [
        (MEMBER, "wrong"),
        ("nobody", "test"),
        ("sleeper", "right"),
        ("sleeper", "wrong"),
        ("-bad name-", "test"),
        (MEMBER, ""),
    ];
    let mut replies = Vec::new();
    for (username, password) in cases {
        replies.push(attempt(&router, username, password).await);
    }
    let first = &replies[0];
    assert_eq!(first.status, StatusCode::UNAUTHORIZED);
    assert_eq!(
        first.json(),
        json!({"error": {
            "code": "invalid_credentials",
            "message": "The username or password is incorrect.",
            "path": null
        }})
    );
    for (index, reply) in replies.iter().enumerate() {
        assert_eq!(reply.status, first.status, "case {index}");
        assert_eq!(reply.body, first.body, "case {index}");
        assert_eq!(reply.header(CACHE_CONTROL), "no-store", "case {index}");
        assert!(!reply.headers.contains_key(SET_COOKIE), "case {index}");
    }
}

#[tokio::test]
async fn invalid_login_bodies_are_rejected() {
    let site = site();
    let router = site.router();
    let oversized = json!({"username": "a", "password": "p".repeat(5000)}).to_string();
    let bodies = [
        String::new(),
        "not json".into(),
        "{}".into(),
        "[]".into(),
        r#"{"username":"tester"}"#.into(),
        r#"{"password":"test"}"#.into(),
        r#"{"username":"tester","password":"test","extra":1}"#.into(),
        r#"{"username":"tester","password":"test","password":"test"}"#.into(),
        r#"{"username":1,"password":"test"}"#.into(),
        r#"{"username":"tester","password":null}"#.into(),
        r#"{"username":"tester","password":["test"]}"#.into(),
        oversized,
    ];
    for body in bodies {
        let reply = send(
            &router,
            same_origin("POST", "/api/auth/login")
                .body(Body::from(body.clone()))
                .unwrap(),
        )
        .await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{body:.60}");
        assert_eq!(reply.code(), "invalid_login", "{body:.60}");
        assert_eq!(reply.header(CACHE_CONTROL), "no-store");
        assert!(!reply.headers.contains_key(SET_COOKIE));
    }
}

#[tokio::test]
async fn me_returns_the_account() {
    let site = site();
    site.auth.create_root("studio-root", "rootpw").unwrap();
    let router = site.router();
    let cookie = site.sign_in().await;
    let reply = me(&router, &cookie).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(
        reply.json(),
        json!({"username": "tester", "role": "member"})
    );
    assert_eq!(reply.header(CACHE_CONTROL), "no-store");

    let root = sign_in(site.router(), "Studio-Root", "rootpw").await;
    let reply = me(&router, &root).await;
    assert_eq!(
        reply.json(),
        json!({"username": "studio-root", "role": "root"})
    );
}

#[tokio::test]
async fn logout_revokes_the_session_and_clears_the_cookie() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    let other = site.sign_in().await;

    let reply = send(
        &router,
        authed(Request::post("/api/auth/logout"), &cookie)
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT);
    assert!(reply.body.is_empty());
    assert_eq!(reply.header(SET_COOKIE), CLEARED);
    assert_eq!(reply.header(CACHE_CONTROL), "no-store");

    let reply = me(&router, &cookie).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    assert_eq!(reply.json(), unauthenticated_body());
    assert_eq!(reply.header(SET_COOKIE), CLEARED);
    // Another session of the same account is untouched.
    assert_eq!(me(&router, &other).await.status, StatusCode::OK);
}

#[tokio::test]
async fn malformed_cookies_get_a_clearing_401() {
    let site = site();
    let router = site.router();
    let real = site.sign_in().await;
    let token = real.split_once('=').unwrap().1;
    for value in [
        format!("{COOKIE_NAME}=short"),
        format!("{COOKIE_NAME}={}", "A".repeat(43)),
        format!("{COOKIE_NAME}={token}x"),
        format!("{COOKIE_NAME}={token}; {COOKIE_NAME}={token}"),
        format!("{COOKIE_NAME}="),
    ] {
        let reply = me(&router, &value).await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{value}");
        assert_eq!(reply.header(SET_COOKIE), CLEARED, "{value}");
    }
    // Other cookies are ignored, and the session is found among them.
    let mixed = format!("a=b; {real}; c=d");
    assert_eq!(me(&router, &mixed).await.status, StatusCode::OK);
    let reply = me(&router, "a=b").await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    assert!(!reply.headers.contains_key(SET_COOKIE));
}

// ---- Expiry ----

#[tokio::test]
async fn idle_session_expires_after_12_hours() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    site.advance(IDLE - 1);
    assert_eq!(me(&router, &cookie).await.status, StatusCode::OK);

    let cookie = site.sign_in().await;
    site.advance(IDLE);
    let reply = me(&router, &cookie).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    assert_eq!(reply.header(SET_COOKIE), CLEARED);
    assert_eq!(session_rows(&site), 1, "the expired session is deleted");
}

#[tokio::test]
async fn activity_extends_idle_expiry() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    for _ in 0..4 {
        site.advance(40_000);
        assert_eq!(me(&router, &cookie).await.status, StatusCode::OK);
    }
    site.advance(IDLE);
    assert_eq!(me(&router, &cookie).await.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn absolute_expiry_after_7_days_despite_activity() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    for _ in 0..15 {
        site.advance(40_000);
        assert_eq!(me(&router, &cookie).await.status, StatusCode::OK);
    }
    site.advance(ABSOLUTE - 600_000 - 1);
    assert_eq!(me(&router, &cookie).await.status, StatusCode::OK);
    site.advance(1);
    let reply = me(&router, &cookie).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn disabling_an_account_ends_its_sessions() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    assert_eq!(me(&router, &cookie).await.status, StatusCode::OK);
    assert_eq!(session_rows(&site), 1);
    site.auth.set_disabled(MEMBER, true).unwrap();
    // The session row is gone at once, not only when the next request finds it.
    assert_eq!(session_rows(&site), 0);
    // Enabling the account again does not revive the session.
    site.auth.set_disabled(MEMBER, false).unwrap();
    assert_eq!(session_rows(&site), 0);
    assert_eq!(me(&router, &cookie).await.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn login_deletes_expired_sessions() {
    let site = site();
    let _old = site.sign_in().await;
    assert_eq!(session_rows(&site), 1);
    site.advance(IDLE);
    let _new = site.sign_in().await;
    assert_eq!(session_rows(&site), 1);
}

// ---- Origin and content type ----

/// Unsafe requests to login, logout and v1, each with the cookie of a signed-in
/// browser plus whatever `tweak` adds.
fn each_unsafe(cookie: &str, tweak: &dyn Fn(Builder) -> Builder) -> Vec<(String, Request<Body>)> {
    ["/api/auth/login", "/api/auth/logout", "/api/v1/plan"]
        .into_iter()
        .map(|path| {
            let builder = Request::post(path)
                .header(COOKIE, cookie)
                .header(CONTENT_TYPE, "application/json");
            (
                path.to_owned(),
                tweak(builder).body(Body::from(small_run())).unwrap(),
            )
        })
        .collect()
}

#[tokio::test]
async fn cross_origin_unsafe_requests_are_rejected() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    let with_origin = |origin: &'static str| {
        move |b: Builder| b.header("host", HOST_NAME).header("origin", origin)
    };
    let with_fetch_site = |value: &'static str| {
        move |b: Builder| {
            b.header("host", HOST_NAME)
                .header("origin", ORIGIN_VALUE)
                .header("sec-fetch-site", value)
        }
    };
    let tweaks: Vec<(&str, Tweak)> = vec![
        ("missing origin", Box::new(|b| b.header("host", HOST_NAME))),
        ("null origin", Box::new(with_origin("null"))),
        ("other host", Box::new(with_origin("http://evil.test"))),
        (
            "other port",
            Box::new(with_origin("http://emotiona.test:8080")),
        ),
        (
            "path in origin",
            Box::new(with_origin("http://emotiona.test/x")),
        ),
        (
            "trailing slash",
            Box::new(with_origin("http://emotiona.test/")),
        ),
        ("userinfo", Box::new(with_origin("http://a@emotiona.test"))),
        ("other scheme", Box::new(with_origin("ftp://emotiona.test"))),
        ("bare authority", Box::new(with_origin("emotiona.test"))),
        ("cross-site", Box::new(with_fetch_site("cross-site"))),
        ("same-site", Box::new(with_fetch_site("same-site"))),
        ("none", Box::new(with_fetch_site("none"))),
        (
            "duplicate origin",
            Box::new(|b| {
                b.header("host", HOST_NAME)
                    .header("origin", ORIGIN_VALUE)
                    .header("origin", ORIGIN_VALUE)
            }),
        ),
        (
            "missing host",
            Box::new(|b| b.header("origin", ORIGIN_VALUE)),
        ),
    ];
    for (name, tweak) in &tweaks {
        for (path, request) in each_unsafe(&cookie, tweak) {
            let reply = send(&router, request).await;
            assert_eq!(reply.status, StatusCode::FORBIDDEN, "{name}: {path}");
            assert_eq!(reply.code(), "forbidden_origin", "{name}: {path}");
            assert_eq!(reply.header(CACHE_CONTROL), "no-store", "{name}: {path}");
        }
    }
    // The rejected requests did nothing: the session is intact.
    assert_eq!(me(&router, &cookie).await.status, StatusCode::OK);
    // The origin check comes before the session check.
    let reply = send(
        &router,
        Request::post("/api/v1/plan")
            .header(CONTENT_TYPE, "application/json")
            .header("host", HOST_NAME)
            .header("origin", "http://evil.test")
            .body(Body::from(small_run()))
            .unwrap(),
    )
    .await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn same_origin_http_and_https_are_accepted() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    for (host, origin, fetch_site) in [
        ("emotiona.test", "http://emotiona.test", None),
        ("emotiona.test", "https://emotiona.test", None),
        ("emotiona.test:8443", "https://emotiona.test:8443", None),
        ("Emotiona.Test", "https://emotiona.test", None),
        ("127.0.0.1:8080", "http://127.0.0.1:8080", None),
        ("[::1]:8080", "http://[::1]:8080", Some("same-origin")),
        ("emotiona.test", "http://emotiona.test", Some("same-origin")),
    ] {
        let mut builder = Request::post("/api/v1/plan")
            .header(CONTENT_TYPE, "application/json")
            .header(COOKIE, &cookie)
            .header("host", host)
            .header("origin", origin);
        if let Some(value) = fetch_site {
            builder = builder.header("sec-fetch-site", value);
        }
        let reply = send(&router, builder.body(Body::from(small_run())).unwrap()).await;
        assert_eq!(reply.status, StatusCode::OK, "{host} {origin}");
    }
    // Safe methods need no origin.
    let reply = send(
        &router,
        Request::get("/api/auth/me")
            .header(COOKIE, &cookie)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK);
}

#[tokio::test]
async fn unsafe_requests_need_json() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    for path in [
        "/api/auth/login",
        "/api/auth/logout",
        "/api/v1/plan",
        "/api/nope",
    ] {
        for content_type in [
            Some("text/plain"),
            Some("application/x-www-form-urlencoded"),
            None,
        ] {
            for signed in [true, false] {
                let mut builder = Request::post(path)
                    .header("host", HOST_NAME)
                    .header("origin", ORIGIN_VALUE);
                if let Some(value) = content_type {
                    builder = builder.header(CONTENT_TYPE, value);
                }
                if signed {
                    builder = builder.header(COOKIE, &cookie);
                }
                let reply = send(&router, builder.body(Body::from("{}")).unwrap()).await;
                assert_eq!(
                    reply.status,
                    StatusCode::UNSUPPORTED_MEDIA_TYPE,
                    "{path} {content_type:?} {signed}"
                );
                assert_eq!(reply.code(), "unsupported_media_type");
            }
        }
    }
    // The session survived all of that.
    assert_eq!(me(&router, &cookie).await.status, StatusCode::OK);
}

// ---- Attempt limits ----

fn retry_after(reply: &Reply) -> u64 {
    reply.header(RETRY_AFTER).parse().unwrap()
}

fn assert_limited(reply: &Reply) {
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(
        reply.json(),
        json!({"error": {
            "code": "too_many_attempts",
            "message": "Too many sign-in attempts. Try again later.",
            "path": null
        }})
    );
    assert!((1..=900).contains(&retry_after(reply)));
    assert_eq!(reply.header(CACHE_CONTROL), "no-store");
    assert!(!reply.headers.contains_key(SET_COOKIE));
}

#[tokio::test]
async fn fifth_failure_locks_the_username() {
    let site = site();
    let router = site.router();
    for _ in 0..5 {
        let reply = attempt(&router, MEMBER, "wrong").await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
        site.advance(1);
    }
    let reply = attempt(&router, MEMBER, PASSWORD).await;
    assert_limited(&reply);
    // Retry-After counts down to when the oldest failure leaves the window.
    assert_eq!(retry_after(&reply), 895);
    // Other usernames are not affected by this one.
    assert_eq!(
        attempt(&router, "other", "wrong").await.status,
        StatusCode::UNAUTHORIZED
    );

    site.advance(894);
    assert_limited(&attempt(&router, MEMBER, PASSWORD).await);
    site.advance(1);
    assert_eq!(
        attempt(&router, MEMBER, PASSWORD).await.status,
        StatusCode::OK
    );
}

#[tokio::test]
async fn limited_requests_skip_password_verification() {
    let site = site();
    let router = site.router();
    let mut fastest_check = Duration::MAX;
    for _ in 0..5 {
        let started = std::time::Instant::now();
        attempt(&router, MEMBER, "wrong").await;
        fastest_check = fastest_check.min(started.elapsed());
    }
    let mut fastest_refusal = Duration::MAX;
    for _ in 0..20 {
        let started = std::time::Instant::now();
        let refused = attempt(&router, MEMBER, PASSWORD).await;
        fastest_refusal = fastest_refusal.min(started.elapsed());
        assert_limited(&refused);
    }
    // A refusal that ran argon2 would take as long as a check. Other tests can slow some
    // attempts down, but hardly all of them, so this compares the fastest of each.
    assert!(
        fastest_refusal < fastest_check / 2,
        "{fastest_refusal:?} against {fastest_check:?}"
    );
    // A limited attempt is not a new failure: the window still ends 900 s after
    // the first five.
    site.advance(900);
    assert_eq!(
        attempt(&router, MEMBER, PASSWORD).await.status,
        StatusCode::OK
    );
}

#[tokio::test]
async fn unknown_usernames_are_limited_the_same_way() {
    let site = site();
    let router = site.router();
    for _ in 0..5 {
        assert_eq!(
            attempt(&router, "ghost", "x").await.status,
            StatusCode::UNAUTHORIZED
        );
    }
    let ghost = attempt(&router, "Ghost", "x").await;
    assert_limited(&ghost);
    // Invalid usernames are counted too, case-insensitively.
    for _ in 0..5 {
        attempt(&router, "-Bad Name", "x").await;
    }
    let invalid = attempt(&router, "-bad name", "x").await;
    assert_limited(&invalid);
    assert_eq!(ghost.body, invalid.body);
}

#[tokio::test]
async fn address_limit_spans_usernames() {
    let site = site();
    let router = site.router();
    for index in 0..20 {
        let reply = attempt(&router, &format!("user{index}"), "wrong").await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{index}");
    }
    assert_limited(&attempt(&router, MEMBER, PASSWORD).await);
    assert_limited(&attempt(&router, "fresh", "wrong").await);
    site.advance(900);
    assert_eq!(
        attempt(&router, MEMBER, PASSWORD).await.status,
        StatusCode::OK
    );
}

#[tokio::test]
async fn success_clears_username_failures() {
    let site = site();
    let router = site.router();
    for _ in 0..4 {
        attempt(&router, MEMBER, "wrong").await;
    }
    assert_eq!(
        attempt(&router, MEMBER, PASSWORD).await.status,
        StatusCode::OK
    );
    for _ in 0..5 {
        assert_eq!(
            attempt(&router, MEMBER, "wrong").await.status,
            StatusCode::UNAUTHORIZED
        );
    }
    assert_limited(&attempt(&router, MEMBER, PASSWORD).await);
}

#[tokio::test(flavor = "multi_thread")]
async fn concurrent_guesses_cannot_exceed_the_limit() {
    let site = site();
    let router = site.router();
    let attempts: Vec<_> = (0..12)
        .map(|_| {
            let router = router.clone();
            tokio::spawn(async move { attempt(&router, MEMBER, "wrong").await.status })
        })
        .collect();
    let mut verified = 0;
    for task in attempts {
        match task.await.unwrap() {
            StatusCode::UNAUTHORIZED => verified += 1,
            StatusCode::TOO_MANY_REQUESTS => {}
            other => panic!("unexpected {other}"),
        }
    }
    assert_eq!(verified, 5, "only five guesses may be checked");
}

#[tokio::test]
async fn cf_connecting_ip_is_trusted_only_from_loopback() {
    let site = site();
    let router = site.router();
    let login = |peer: &str, forwarded: &[&str], username: &str| {
        let mut request = login_request(username, "wrong");
        for value in forwarded {
            request
                .headers_mut()
                .append("cf-connecting-ip", value.parse().unwrap());
        }
        with_client(request, peer)
    };

    // Behind the tunnel (loopback peer), each visitor address has its own limit.
    for index in 0..30 {
        let forwarded = format!("198.51.100.{index}");
        let reply = send(
            &router,
            login("127.0.0.1:50000", &[&forwarded], &format!("user{index}")),
        )
        .await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{index}");
    }
    // One visitor address is still limited on its own.
    for index in 0..20 {
        let reply = send(
            &router,
            login(
                "127.0.0.1:50000",
                &["203.0.113.50"],
                &format!("same{index}"),
            ),
        )
        .await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{index}");
    }
    let reply = send(
        &router,
        login("127.0.0.1:50000", &["203.0.113.50"], "same-more"),
    )
    .await;
    assert_limited(&reply);
    let reply = send(
        &router,
        login("127.0.0.1:50000", &["203.0.113.51"], "same-more"),
    )
    .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    // Duplicate or unparsable headers are not trusted: the peer address counts.
    for forwarded in [&["203.0.113.60", "203.0.113.61"][..], &["not-an-ip"]] {
        let reply = send(&router, login("127.0.0.1:50000", forwarded, "dup")).await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    }

    // From any other peer the header is ignored: the peer address is the key.
    for index in 0..20 {
        let forwarded = format!("198.51.100.{index}");
        let reply = send(
            &router,
            login("203.0.113.9:40000", &[&forwarded], &format!("peer{index}")),
        )
        .await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{index}");
    }
    let reply = send(
        &router,
        login("203.0.113.9:40000", &["192.0.2.77"], "peer-more"),
    )
    .await;
    assert_limited(&reply);
}

// ---- Storage ----

#[tokio::test]
async fn database_holds_no_plaintext_passwords_or_tokens() {
    let site = site();
    let password = "s3cret-pass-phrase-7f3a";
    site.auth.create_member("keeper", password).unwrap();
    let router = site.router();
    let cookie = sign_in(router.clone(), "keeper", password).await;
    let token = cookie.split_once('=').unwrap().1.to_owned();
    assert_eq!(token.len(), 43);
    assert_eq!(me(&router, &cookie).await.status, StatusCode::OK);

    let mut checked = Vec::new();
    for entry in fs::read_dir(site.data_dir()).unwrap() {
        let path = entry.unwrap().path();
        let bytes = fs::read(&path).unwrap();
        for secret in [password, &token] {
            assert!(
                !bytes
                    .windows(secret.len())
                    .any(|window| window == secret.as_bytes()),
                "{} holds a secret",
                path.display()
            );
        }
        checked.push(path.file_name().unwrap().to_string_lossy().into_owned());
    }
    assert!(
        checked.iter().any(|name| name == "accounts.sqlite3"),
        "{checked:?}"
    );

    let database = Connection::open(site.data_dir().join("accounts.sqlite3")).unwrap();
    let lengths: Vec<i64> = database
        .prepare("SELECT length(token_hash) FROM sessions")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(lengths, [32]);
}

#[tokio::test]
async fn a_second_router_over_one_store_sees_the_same_sessions() {
    let site = site();
    let cookie = site.sign_in().await;
    assert_eq!(me(&site.router(), &cookie).await.status, StatusCode::OK);
}

// ---- Hiding Studio's code from signed-out visitors ----

const IMMUTABLE: &str = "public, max-age=31536000, immutable";

#[tokio::test]
async fn install_files_are_public_without_exposing_other_files() {
    let site = site();
    let dir = site.root.path().join("site");
    for (path, body) in [
        ("manifest.webmanifest", "manifest bytes"),
        ("emotiona-192.png", "192 bytes"),
        ("emotiona-512.png", "512 bytes"),
        ("emotiona-maskable-512.png", "maskable bytes"),
        ("emotiona-touch-192.png", "touch bytes"),
    ] {
        std::fs::write(dir.join(path), body).unwrap();
    }
    let router = site.router();
    for (path, body, content_type) in [
        (
            "/manifest.webmanifest",
            "manifest bytes",
            "application/manifest+json",
        ),
        ("/emotiona-192.png", "192 bytes", "image/png"),
        ("/emotiona-512.png", "512 bytes", "image/png"),
        ("/emotiona-maskable-512.png", "maskable bytes", "image/png"),
        ("/emotiona-touch-192.png", "touch bytes", "image/png"),
    ] {
        for method in [Method::GET, Method::HEAD] {
            let reply = get_as(&router, method.clone(), path, None).await;
            assert_eq!(reply.status, StatusCode::OK, "{method} {path}");
            assert_eq!(reply.header(CONTENT_TYPE), content_type, "{path}");
            assert_eq!(reply.header(CACHE_CONTROL), "no-cache", "{path}");
            if method == Method::GET {
                assert_eq!(reply.body, body, "{path}");
            } else {
                assert!(reply.body.is_empty(), "{path}");
            }
        }
    }
    std::fs::remove_file(dir.join("manifest.webmanifest")).unwrap();
    let missing = get_as(&router, Method::GET, "/manifest.webmanifest", None).await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    assert_no_studio_code(&missing, "missing manifest");
    let private = get_as(&router, Method::GET, "/overview.html", None).await;
    assert_eq!(private.body, SIGN_IN);
}

fn assert_no_studio_code(reply: &Reply, what: &str) {
    let text = String::from_utf8_lossy(&reply.body);
    for marker in STUDIO_MARKERS {
        assert!(!text.contains(marker), "{what} leaked {marker}");
    }
}

async fn get_as(router: &Router, method: Method, path: &str, cookie: Option<&str>) -> Reply {
    let mut builder = Request::builder().method(method).uri(path);
    if let Some(cookie) = cookie {
        builder = builder.header(COOKIE, cookie);
    }
    send(router, builder.body(Body::empty()).unwrap()).await
}

#[tokio::test]
async fn signed_out_pages_get_the_sign_in_page_and_never_studio_code() {
    let site = site();
    let router = site.router();
    for path in [
        "/",
        "/workspace",
        "/targets/abc",
        "/sign-in",
        "/sign-in?next=%2Fworkspace",
        "/overview.html",
        "/targets.html",
        "/index.html",
        "/sign-in.html",
        "/favicon.svg",
        "/nope.js",
        "//workspace",
        "/./workspace",
        "/%2e/overview.html",
        "/%6fverview.html",
        "/OVERVIEW.HTML",
        "/ASSETS/index-abc123.js",
        "/apiary",
        "/secret.txt",
        "/../secret.txt",
    ] {
        let reply = get_as(&router, Method::GET, path, None).await;
        assert_eq!(reply.status, StatusCode::OK, "{path}");
        assert_eq!(reply.body, SIGN_IN, "{path}");
        assert_eq!(reply.header(CACHE_CONTROL), "no-store", "{path}");
        assert_eq!(reply.header(VARY), "Cookie", "{path}");
        assert!(
            reply.header(CONTENT_TYPE).starts_with("text/html"),
            "{path}"
        );
        assert_no_studio_code(&reply, path);
    }
}

#[tokio::test]
async fn a_cookie_that_is_not_a_session_gets_the_sign_in_page() {
    let site = site();
    let router = site.router();
    for cookie in [
        "__Host-emotiona_session=short".to_owned(),
        format!("__Host-emotiona_session={}", "A".repeat(43)),
        "other=1".to_owned(),
    ] {
        let reply = get_as(&router, Method::GET, "/workspace", Some(&cookie)).await;
        assert_eq!(reply.body, SIGN_IN, "{cookie}");
    }
    // A session that has ended is a signed-out visitor too.
    let cookie = site.sign_in().await;
    site.advance(IDLE);
    let reply = get_as(&router, Method::GET, "/", Some(&cookie)).await;
    assert_eq!(reply.body, SIGN_IN);
}

#[tokio::test]
async fn signed_out_studio_assets_are_not_found_and_never_served() {
    let site = site();
    let router = site.router();
    for path in [
        "/assets/index-abc123.js",
        "/assets/index-ggg777.css",
        "/assets/lazy-fff666.js",
        "/assets/missing.js",
        "/assets",
        "/assets/",
        "/assets//index-abc123.js",
        "/assets/./index-abc123.js",
        "/assets/%69ndex-abc123.js",
        "/%61ssets/index-abc123.js",
        "/assets/sign-in-aaa111.js/../index-abc123.js",
        "/assets/nested/../index-abc123.js",
        "/assets/index-abc123.js/",
        "/assets/Index-abc123.js",
        "/assets/sign-in-aaa111.js.",
    ] {
        for method in [Method::GET, Method::HEAD] {
            let reply = get_as(&router, method.clone(), path, None).await;
            assert_eq!(reply.status, StatusCode::NOT_FOUND, "{method} {path}");
            assert_eq!(reply.header(CACHE_CONTROL), "no-store", "{method} {path}");
            assert_no_studio_code(&reply, path);
        }
    }
}

#[tokio::test]
async fn sign_in_files_and_their_shared_chunk_are_public_and_immutable() {
    let site = site();
    let router = site.router();
    for (path, body) in PUBLIC_FILES {
        let reply = get_as(&router, Method::GET, path, None).await;
        assert_eq!(reply.status, StatusCode::OK, "{path}");
        assert_eq!(reply.body, body, "{path}");
        assert_eq!(reply.header(CACHE_CONTROL), IMMUTABLE, "{path}");
        let head = get_as(&router, Method::HEAD, path, None).await;
        assert_eq!(head.status, StatusCode::OK, "HEAD {path}");
        assert_eq!(head.header(CACHE_CONTROL), IMMUTABLE, "HEAD {path}");
        assert!(head.body.is_empty(), "HEAD {path}");
    }
    // Studio's entry shares the chunk but is not itself public.
    assert_eq!(
        get_as(&router, Method::GET, "/assets/index-abc123.js", None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn the_vite_manifest_is_never_served() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    for path in [
        "/.vite/manifest.json",
        "/.vite",
        "/.vite/",
        "//.vite/manifest.json",
        "/./.vite/manifest.json",
        "/%2evite/manifest.json",
        "/.vite/../.vite/manifest.json",
    ] {
        for cookie in [None, Some(cookie.as_str())] {
            for method in [Method::GET, Method::HEAD] {
                let reply = get_as(&router, method.clone(), path, cookie).await;
                assert_eq!(
                    reply.status,
                    StatusCode::NOT_FOUND,
                    "{method} {path} {cookie:?}"
                );
                let text = String::from_utf8_lossy(&reply.body);
                assert!(!text.contains("isEntry"), "{path}");
            }
        }
    }
}

#[tokio::test]
async fn signed_in_pages_keep_todays_behavior_and_vary_on_the_cookie() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    for (path, body) in [
        ("/", INDEX),
        ("/workspace", INDEX),
        ("/targets/abc", INDEX),
        ("/index.html", INDEX),
        ("/overview.html", OVERVIEW),
        ("/targets.html", TARGETS),
        ("/favicon.svg", FAVICON),
    ] {
        let reply = get_as(&router, Method::GET, path, Some(&cookie)).await;
        assert_eq!(reply.status, StatusCode::OK, "{path}");
        assert_eq!(reply.body, body, "{path}");
        assert_eq!(reply.header(CACHE_CONTROL), "no-cache", "{path}");
        assert_eq!(reply.header(VARY), "Cookie", "{path}");
        let head = get_as(&router, Method::HEAD, path, Some(&cookie)).await;
        assert_eq!(head.status, StatusCode::OK, "HEAD {path}");
        assert_eq!(head.header(VARY), "Cookie", "HEAD {path}");
        assert!(head.body.is_empty(), "HEAD {path}");
    }
    // Studio's assets are served as before.
    for (path, body) in [
        ("/assets/index-abc123.js", ASSET),
        ("/assets/index-ggg777.css", STUDIO_CSS),
        ("/assets/lazy-fff666.js", STUDIO_LAZY),
    ] {
        let reply = get_as(&router, Method::GET, path, Some(&cookie)).await;
        assert_eq!(reply.status, StatusCode::OK, "{path}");
        assert_eq!(reply.body, body, "{path}");
        assert_eq!(reply.header(CACHE_CONTROL), IMMUTABLE, "{path}");
    }
    let reply = get_as(&router, Method::GET, "/assets/missing.js", Some(&cookie)).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
    assert_eq!(reply.header(CACHE_CONTROL), "no-store");

    // `/sign-in` is the sign-in page even when signed in; its script redirects.
    for path in ["/sign-in", "/sign-in?next=%2Fworkspace", "//sign-in"] {
        let reply = get_as(&router, Method::GET, path, Some(&cookie)).await;
        assert_eq!(reply.status, StatusCode::OK, "{path}");
        assert_eq!(reply.body, SIGN_IN, "{path}");
        assert_eq!(reply.header(VARY), "Cookie", "{path}");
    }
}

#[tokio::test]
async fn head_mirrors_get_for_the_sign_in_page() {
    let site = site();
    let router = site.router();
    let get = get_as(&router, Method::GET, "/workspace", None).await;
    let head = get_as(&router, Method::HEAD, "/workspace", None).await;
    assert_eq!(head.status, get.status);
    for name in [CACHE_CONTROL, VARY, CONTENT_TYPE] {
        assert_eq!(head.header(&name), get.header(&name));
    }
    assert!(head.body.is_empty());
    assert_eq!(
        head.header(axum::http::header::CONTENT_LENGTH),
        SIGN_IN.len().to_string()
    );
}

#[tokio::test]
async fn verify_page_is_public_and_independent_of_sessions() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    for path in [
        "/verify",
        "/verify?sample=v2",
        "/verify.html",
        "//verify",
        "/./verify",
        "/%76erify",
    ] {
        for session in [None, Some(cookie.as_str())] {
            let get = get_as(&router, Method::GET, path, session).await;
            assert_eq!(get.status, StatusCode::OK, "GET {path} {session:?}");
            assert_eq!(get.body, VERIFY, "GET {path} {session:?}");
            assert_eq!(
                get.header(CONTENT_TYPE),
                "text/html; charset=utf-8",
                "GET {path}"
            );
            assert_eq!(get.header(CACHE_CONTROL), "no-cache", "GET {path}");
            assert_no_studio_code(&get, path);

            let head = get_as(&router, Method::HEAD, path, session).await;
            assert_eq!(head.status, StatusCode::OK, "HEAD {path} {session:?}");
            assert!(head.body.is_empty(), "HEAD {path}");
            assert_eq!(
                head.header(CONTENT_TYPE),
                "text/html; charset=utf-8",
                "HEAD {path}"
            );
            assert_eq!(head.header(CACHE_CONTROL), "no-cache", "HEAD {path}");
            assert_eq!(
                head.header(axum::http::header::CONTENT_LENGTH),
                VERIFY.len().to_string(),
                "HEAD {path}"
            );
        }
    }
    // Dynamic imports declared on verify.html and Studio private chunks remain 404 when signed out.
    for private_asset in [
        "/assets/index-abc123.js",
        "/assets/index-ggg777.css",
        "/assets/lazy-fff666.js",
    ] {
        let reply = get_as(&router, Method::GET, private_asset, None).await;
        assert_eq!(reply.status, StatusCode::NOT_FOUND, "{private_asset}");
        assert_no_studio_code(&reply, private_asset);
    }
    // Subpaths under /verify are not the verifier page and stay gated behind sign-in.
    let subpath = get_as(&router, Method::GET, "/verify/private", None).await;
    assert_eq!(subpath.status, StatusCode::OK);
    assert_eq!(subpath.body, SIGN_IN);
    assert_no_studio_code(&subpath, "/verify/private");
}

#[tokio::test]
async fn other_methods_on_pages_keep_their_405() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    for path in [
        "/",
        "/sign-in",
        "/verify",
        "/verify.html",
        "/workspace",
        "/assets/index-abc123.js",
    ] {
        for method in [Method::POST, Method::PUT, Method::DELETE] {
            for session in [None, Some(cookie.as_str())] {
                let reply = get_as(&router, method.clone(), path, session).await;
                assert_eq!(
                    reply.status,
                    StatusCode::METHOD_NOT_ALLOWED,
                    "{method} {path} {session:?}"
                );
            }
        }
    }
}

#[tokio::test]
async fn page_requests_without_a_cookie_never_touch_the_database() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    // Break the sessions table: any lookup now fails.
    Connection::open(site.data_dir().join("accounts.sqlite3"))
        .unwrap()
        .execute_batch("DROP TABLE sessions")
        .unwrap();
    for path in [
        "/",
        "/workspace",
        "/sign-in",
        "/verify",
        "/verify.html",
        "/assets/index-abc123.js",
    ] {
        let reply = get_as(&router, Method::GET, path, None).await;
        assert_ne!(reply.status, StatusCode::INTERNAL_SERVER_ERROR, "{path}");
    }
    // /verify and /verify.html never touch SQLite even when a session cookie is sent.
    for path in ["/verify", "/verify.html"] {
        let reply = get_as(&router, Method::GET, path, Some(&cookie)).await;
        assert_eq!(reply.status, StatusCode::OK, "{path}");
        assert_eq!(reply.body, VERIFY, "{path}");
    }
    // Public entry files need no session lookup even with a cookie.
    for (path, body) in PUBLIC_FILES {
        let reply = get_as(&router, Method::GET, path, Some(&cookie)).await;
        assert_eq!(reply.status, StatusCode::OK, "{path}");
        assert_eq!(reply.body, body, "{path}");
    }
    // A request that carries a session cookie does need the lookup, and a
    // failing store is an error, not a signed-out answer.
    let reply = get_as(&router, Method::GET, "/workspace", Some(&cookie)).await;
    assert_eq!(reply.status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_no_studio_code(&reply, "a failed lookup");
}

#[tokio::test]
async fn an_api_only_service_has_no_pages() {
    let site = site().without_static();
    let router = site.router();
    let reply = get_as(&router, Method::GET, "/", None).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
    let reply = get_as(&router, Method::GET, "/sign-in", None).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
    let reply = get_as(&router, Method::GET, "/verify", None).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
}
