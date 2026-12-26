use crate::common;

use axum::{
    Router,
    body::Body,
    http::{
        Request, StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE, COOKIE, RETRY_AFTER, SET_COOKIE, VARY},
    },
    response::Response,
};
use common::{body_bytes, same_origin, site};
use serde_json::Value;
use tower::ServiceExt;

const PATH: &str = "/api/changelog";

async fn feed(router: &Router, cookie: Option<&str>, status: StatusCode) -> Response {
    let mut request = Request::builder()
        .uri(PATH)
        .header("sec-fetch-site", "same-origin");
    if let Some(cookie) = cookie {
        request = request.header(COOKIE, cookie);
    }
    let response = router
        .clone()
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), status);
    assert_eq!(response.headers()[CACHE_CONTROL], "private, no-store");
    assert_eq!(response.headers()[VARY], "Cookie");
    assert_eq!(response.headers()[CONTENT_TYPE], "application/json");
    response
}

async fn response_json(response: Response) -> Value {
    serde_json::from_slice(&body_bytes(response.into_body()).await).unwrap()
}

#[tokio::test]
async fn polling_requires_a_session_and_never_extends_idle_expiry() {
    let test = site();
    let cookie = test.sign_in().await;
    let router = test.router();
    let no_session = feed(&router, None, StatusCode::UNAUTHORIZED).await;
    assert_eq!(
        response_json(no_session).await["error"]["code"],
        "unauthenticated"
    );
    test.advance(43_199);
    let unavailable = feed(&router, Some(&cookie), StatusCode::SERVICE_UNAVAILABLE).await;
    assert_eq!(unavailable.headers()[RETRY_AFTER], "1");
    assert_eq!(
        response_json(unavailable).await["error"]["code"],
        "changelog_unavailable"
    );
    test.advance(1);
    let expired = feed(&router, Some(&cookie), StatusCode::UNAUTHORIZED).await;
    assert!(
        expired.headers()[SET_COOKIE]
            .to_str()
            .unwrap()
            .contains("Max-Age=0")
    );
    assert_eq!(
        response_json(expired).await["error"]["code"],
        "unauthenticated"
    );
}

#[tokio::test]
async fn explicit_cross_origin_requests_are_rejected_without_exposing_history() {
    let test = site();
    let cookie = test.sign_in().await;
    let router = test.router();
    for request in [
        Request::builder()
            .uri(PATH)
            .header("sec-fetch-site", "none"),
        Request::builder()
            .uri(PATH)
            .header("sec-fetch-site", "same-site"),
        Request::builder()
            .uri(PATH)
            .header("origin", "https://another.test")
            .header("host", common::HOST_NAME),
        same_origin("GET", PATH).header("sec-fetch-site", "cross-site"),
    ] {
        let response = router
            .clone()
            .oneshot(request.header(COOKIE, &cookie).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert_eq!(response.headers()[CACHE_CONTROL], "private, no-store");
        assert_eq!(response.headers()[VARY], "Cookie");
        assert_eq!(
            response_json(response).await["error"]["code"],
            "forbidden_origin"
        );
    }
}

#[cfg(unix)]
mod deployment {
    use super::*;
    use common::{TestSite, write_static_site};
    use emotiona_api::app;
    use serde_json::json;
    use std::{
        fs,
        os::unix::fs::symlink,
        path::{Path, PathBuf},
    };

    const SHA: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const PREVIOUS: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const DIGEST: &str = "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd";

    fn history() -> Value {
        json!({
            "runtimeDigest": DIGEST,
            "entries": [
                {"sha": SHA, "version": "0.1.1", "date": "2026-12-14",
                 "summary": "Fix <script> rendering", "pr": 53, "subjects": ["first", "second"]},
                {"sha": PREVIOUS, "version": "0.1.0", "date": "2026-12-13",
                 "summary": "Initial test release", "subjects": []}
            ]
        })
    }

    fn install(test: &TestSite, id: &str, history: Option<&Value>) -> PathBuf {
        let dir = test.root.path().join("releases").join(id);
        let web = dir.join("web");
        write_static_site(&web);
        if let Some(history) = history {
            fs::write(web.join(".vite/release-history.json"), history.to_string()).unwrap();
        }
        dir
    }

    fn point_current(test: &TestSite, release: &Path) {
        let current = test.root.path().join("current");
        if current.is_symlink() {
            fs::remove_file(&current).unwrap();
        }
        symlink(release, current).unwrap();
    }

    fn router(test: &TestSite) -> Router {
        let mut config = test.config();
        config.static_dir = Some(test.root.path().join("current/web"));
        config.release = SHA.into();
        app(config)
    }

    #[tokio::test]
    async fn only_the_verified_artifact_pinned_at_startup_is_served() {
        let test = site();
        let cookie = test.sign_in().await;
        let first_id = format!("{SHA}-42");
        let second_id = format!("{SHA}-43");
        let snapshot = history();
        let first = install(&test, &first_id, Some(&snapshot));
        let mut replacement = snapshot.clone();
        replacement["entries"][0]["summary"] = "Rebuilt artifact".into();
        let second = install(&test, &second_id, Some(&replacement));
        let marker = test.root.path().join("ready-release");
        point_current(&test, &first);
        let original = router(&test);

        feed(&original, Some(&cookie), StatusCode::SERVICE_UNAVAILABLE).await;
        fs::write(&marker, &first_id).unwrap();
        feed(&original, Some(&cookie), StatusCode::SERVICE_UNAVAILABLE).await;
        fs::write(&marker, format!("{first_id}\n")).unwrap();
        let ready = feed(&original, Some(&cookie), StatusCode::OK).await;
        assert_eq!(response_json(ready).await, snapshot);

        let direct_file = original
            .clone()
            .oneshot(
                same_origin("GET", "/.vite/release-history.json")
                    .header(COOKIE, &cookie)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(direct_file.status(), StatusCode::NOT_FOUND);

        point_current(&test, &second);
        feed(&original, Some(&cookie), StatusCode::SERVICE_UNAVAILABLE).await;
        fs::write(&marker, format!("{second_id}\n")).unwrap();
        feed(&original, Some(&cookie), StatusCode::SERVICE_UNAVAILABLE).await;
        let restarted = router(&test);
        let ready = feed(&restarted, Some(&cookie), StatusCode::OK).await;
        assert_eq!(response_json(ready).await, replacement);
        test.advance(43_199);
        feed(&restarted, Some(&cookie), StatusCode::OK).await;
        test.advance(1);
        feed(&restarted, Some(&cookie), StatusCode::UNAUTHORIZED).await;
    }

    #[tokio::test]
    async fn malformed_or_older_packaged_history_stays_unavailable() {
        let test = site();
        let cookie = test.sign_in().await;
        let id = format!("{SHA}-42");
        let dir = install(&test, &id, None);
        point_current(&test, &dir);
        fs::write(test.root.path().join("ready-release"), format!("{id}\n")).unwrap();
        feed(
            &router(&test),
            Some(&cookie),
            StatusCode::SERVICE_UNAVAILABLE,
        )
        .await;
        for (pointer, invalid) in [
            ("/runtimeDigest", json!(SHA)),
            (
                "/entries/0/sha",
                json!("cccccccccccccccccccccccccccccccccccccccc"),
            ),
            (
                "/entries/1/sha",
                json!("BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"),
            ),
            ("/entries/0/version", json!("latest")),
            ("/entries/1/version", json!("0.2.0")),
            ("/entries/0/date", json!("2026-02-29")),
            ("/entries/0/pr", json!("53")),
            ("/entries/0/pr", Value::Null),
            ("/entries/0/subjects", json!("first")),
            ("/entries", json!([])),
        ] {
            let mut snapshot = history();
            *snapshot.pointer_mut(pointer).unwrap() = invalid;
            fs::write(
                dir.join("web/.vite/release-history.json"),
                snapshot.to_string(),
            )
            .unwrap();
            feed(
                &router(&test),
                Some(&cookie),
                StatusCode::SERVICE_UNAVAILABLE,
            )
            .await;
        }
    }
}
