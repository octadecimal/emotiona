use crate::common;

use axum::{
    Router,
    body::Body,
    extract::ConnectInfo,
    http::{
        HeaderMap, Request, StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE, RETRY_AFTER, SET_COOKIE},
    },
};
use common::{HOST_NAME, MEMBER, PASSWORD, TestSite, authed, body_bytes, same_origin, site};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::net::SocketAddr;
use tower::ServiceExt;

const ROOT: &str = "studio-root";
const ROOT_PASSWORD: &str = "rootpw";
const FORBIDDEN_MESSAGE: &str = "Only the root account can manage accounts.";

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

    fn no_store(&self) -> bool {
        self.headers.get(CACHE_CONTROL).map(|v| v.as_bytes()) == Some(b"no-store")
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

fn get(path: &str, cookie: &str) -> Request<Body> {
    authed(Request::get(path), cookie)
        .body(Body::empty())
        .unwrap()
}

fn post(path: &str, cookie: &str, body: &str) -> Request<Body> {
    authed(Request::post(path), cookie)
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_owned()))
        .unwrap()
}

async fn login(router: &Router, username: &str, password: &str) -> Reply {
    send(router, common::login_request(username, password)).await
}

fn site_with_root() -> TestSite {
    let site = site();
    site.auth.create_root(ROOT, ROOT_PASSWORD).unwrap();
    site
}

async fn root_cookie(site: &TestSite) -> String {
    common::sign_in(site.router(), ROOT, ROOT_PASSWORD).await
}

async fn list(router: &Router, cookie: &str) -> Vec<Value> {
    let reply = send(router, get("/api/admin/accounts", cookie)).await;
    assert_eq!(reply.status, StatusCode::OK);
    reply.json()["accounts"].as_array().unwrap().clone()
}

fn account<'a>(accounts: &'a [Value], username: &str) -> &'a Value {
    accounts
        .iter()
        .find(|account| account["username"] == username)
        .unwrap_or_else(|| panic!("no {username} in {accounts:?}"))
}

fn session_rows(site: &TestSite) -> i64 {
    Connection::open(site.data_dir().join("accounts.sqlite3"))
        .unwrap()
        .query_row("SELECT count(*) FROM sessions", [], |row| row.get(0))
        .unwrap()
}

const ACTIONS: [&str; 4] = ["disable", "enable", "password", "sessions/revoke"];

// ---- Access ----

/// The documented body of an admin action.
fn action_body(action: &str) -> &'static str {
    if action == "password" {
        r#"{"password":"new-pass"}"#
    } else {
        "{}"
    }
}

#[tokio::test]
async fn members_get_403_on_every_admin_path() {
    let site = site_with_root();
    site.auth.create_member("other", "otherpw").unwrap();
    let router = site.router();
    let cookie = site.sign_in().await;
    let other = common::sign_in(site.router(), "other", "otherpw").await;
    let root = root_cookie(&site).await;

    let mut requests: Vec<(String, Request<Body>)> = vec![
        (
            "GET /api/admin/accounts".into(),
            get("/api/admin/accounts", &cookie),
        ),
        (
            "POST /api/admin/accounts".into(),
            post(
                "/api/admin/accounts",
                &cookie,
                r#"{"username":"intruder","password":"new-pass"}"#,
            ),
        ),
        ("GET /api/admin".into(), get("/api/admin", &cookie)),
        ("GET /api/admin/".into(), get("/api/admin/", &cookie)),
        (
            "GET /api/admin/unknown".into(),
            get("/api/admin/unknown", &cookie),
        ),
        (
            "GET /%61pi/admin/accounts".into(),
            get("/%61pi/admin/accounts", &cookie),
        ),
        ("GET //api/admin".into(), get("//api/admin", &cookie)),
        (
            "GET /./api/admin/accounts".into(),
            get("/./api/admin/accounts", &cookie),
        ),
        (
            "POST /%61pi/admin/accounts".into(),
            post(
                "/%61pi/admin/accounts",
                &cookie,
                r#"{"username":"intruder","password":"new-pass"}"#,
            ),
        ),
    ];
    for action in ACTIONS {
        for name in [ROOT, "other", MEMBER, "ghost"] {
            let path = format!("/api/admin/accounts/{name}/{action}");
            requests.push((
                format!("POST {path}"),
                post(&path, &cookie, action_body(action)),
            ));
        }
    }
    for (label, request) in requests {
        let reply = send(&router, request).await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "{label}");
        assert_eq!(reply.code(), "forbidden", "{label}");
        assert_eq!(
            reply.json()["error"]["message"],
            FORBIDDEN_MESSAGE,
            "{label}"
        );
        assert!(reply.no_store(), "{label}");
    }

    // Nothing changed: the accounts, their state and their sessions are as before.
    let accounts = list(&router, &root).await;
    let names: Vec<_> = accounts
        .iter()
        .map(|a| a["username"].as_str().unwrap())
        .collect();
    assert_eq!(names, [ROOT, "other", MEMBER], "no member was created");
    for (name, sessions) in [(ROOT, 1), ("other", 1), (MEMBER, 1)] {
        let account = account(&accounts, name);
        assert_eq!(account["disabled"], false, "{name}");
        assert_eq!(account["sessions"], sessions, "{name}");
    }
    for session in [&cookie, &other, &root] {
        assert_eq!(
            send(&router, get("/api/auth/me", session)).await.status,
            200
        );
    }
    for (name, password) in [
        (ROOT, ROOT_PASSWORD),
        ("other", "otherpw"),
        (MEMBER, PASSWORD),
    ] {
        assert_eq!(login(&router, name, password).await.status, 200, "{name}");
    }
    for name in [ROOT, "other", MEMBER] {
        let reply = login(&router, name, "new-pass").await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{name}");
    }
}

#[tokio::test]
async fn signed_out_requests_to_admin_paths_get_401() {
    let site = site_with_root();
    let router = site.router();
    for path in [
        "/api/admin",
        "/api/admin/accounts",
        "/%61pi/admin/accounts",
        "//api/admin/accounts",
        "/api/admin/accounts/tester/disable",
        "/api/admin/unknown",
        "/api/auth/password",
    ] {
        let reply = send(
            &router,
            same_origin("POST", path).body(Body::from("{}")).unwrap(),
        )
        .await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "POST {path}");
        assert_eq!(reply.code(), "unauthenticated", "POST {path}");
        assert!(reply.no_store(), "POST {path}");
        let reply = send(&router, Request::get(path).body(Body::empty()).unwrap()).await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "GET {path}");
    }
}

#[tokio::test]
async fn admin_posts_still_need_same_origin_json() {
    let site = site_with_root();
    let router = site.router();
    let cookie = root_cookie(&site).await;
    for path in [
        "/api/admin/accounts",
        "/api/admin/accounts/tester/disable",
        "/api/admin/accounts/tester/enable",
        "/api/admin/accounts/tester/password",
        "/api/admin/accounts/tester/sessions/revoke",
        "/api/auth/password",
    ] {
        let cross = Request::post(path)
            .header("host", HOST_NAME)
            .header("origin", "http://evil.test")
            .header("cookie", &cookie)
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap();
        let reply = send(&router, cross).await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "{path}");
        assert_eq!(reply.code(), "forbidden_origin", "{path}");

        let text = authed(Request::post(path), &cookie)
            .header(CONTENT_TYPE, "text/plain")
            .body(Body::from("{}"))
            .unwrap();
        let reply = send(&router, text).await;
        assert_eq!(reply.status, StatusCode::UNSUPPORTED_MEDIA_TYPE, "{path}");
    }
    assert_eq!(list(&router, &cookie).await.len(), 2);
}

// ---- Listing and creating ----

#[tokio::test]
async fn root_lists_accounts() {
    let site = site_with_root();
    site.auth.create_member("alice", "alicepw").unwrap();
    site.auth.set_disabled("alice", true).unwrap();
    let router = site.router();
    let _member = site.sign_in().await;
    let _second = site.sign_in().await;
    let cookie = root_cookie(&site).await;
    let reply = send(&router, get("/api/admin/accounts", &cookie)).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert!(reply.no_store());
    let body = reply.json();
    assert_eq!(body.as_object().unwrap().len(), 1);
    let accounts = body["accounts"].as_array().unwrap();
    let names: Vec<_> = accounts
        .iter()
        .map(|a| a["username"].as_str().unwrap())
        .collect();
    assert_eq!(names, [ROOT, "alice", "tester"]);
    let created = common::START;
    assert_eq!(
        accounts[0],
        json!({
            "username": ROOT,
            "role": "root",
            "disabled": false,
            "createdAt": created,
            "sessions": 1,
            "recentLogins": [{"loggedInAt": created, "client": "unknown"}]
        })
    );
    assert_eq!(
        accounts[1],
        json!({
            "username": "alice",
            "role": "member",
            "disabled": true,
            "createdAt": created,
            "sessions": 0,
            "recentLogins": []
        })
    );
    assert_eq!(
        accounts[2],
        json!({
            "username": "tester",
            "role": "member",
            "disabled": false,
            "createdAt": created,
            "sessions": 2,
            "recentLogins": [
                {"loggedInAt": created, "client": "unknown"},
                {"loggedInAt": created, "client": "unknown"}
            ]
        })
    );
}

#[tokio::test]
async fn root_creates_a_member_who_can_sign_in() {
    let site = site_with_root();
    let router = site.router();
    let cookie = root_cookie(&site).await;
    let reply = send(
        &router,
        post(
            "/api/admin/accounts",
            &cookie,
            r#"{"username":"New.Member","password":"fresh"}"#,
        ),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CREATED);
    assert!(reply.no_store());
    assert_eq!(
        reply.json(),
        json!({"username": "new.member", "role": "member", "disabled": false,
               "createdAt": common::START, "sessions": 0, "recentLogins": []})
    );
    let reply = login(&router, "new.member", "fresh").await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(
        reply.json(),
        json!({"username": "new.member", "role": "member"})
    );
    assert_eq!(
        account(&list(&router, &cookie).await, "new.member")["sessions"],
        1
    );
}

#[tokio::test]
async fn create_member_validates_and_refuses_duplicates() {
    let site = site_with_root();
    let router = site.router();
    let cookie = root_cookie(&site).await;
    let create = |body: String| post("/api/admin/accounts", &cookie, &body);

    for name in ["-bad", "has space", "", &"a".repeat(33), "ü"] {
        let reply = send(
            &router,
            create(json!({"username": name, "password": "pw"}).to_string()),
        )
        .await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY, "{name}");
        assert_eq!(reply.code(), "invalid_username", "{name}");
        assert!(reply.no_store());
    }
    for password in [String::new(), "p".repeat(1025)] {
        let reply = send(
            &router,
            create(json!({"username": "fine", "password": password}).to_string()),
        )
        .await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(reply.code(), "invalid_password");
    }
    let reply = send(
        &router,
        create(json!({"username": "ok", "password": "p".repeat(1024)}).to_string()),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CREATED);

    for name in ["TESTER", "tester", ROOT, "OK"] {
        let reply = send(
            &router,
            create(json!({"username": name, "password": "pw"}).to_string()),
        )
        .await;
        assert_eq!(reply.status, StatusCode::CONFLICT, "{name}");
        assert_eq!(reply.code(), "username_taken", "{name}");
        assert_eq!(
            reply.json()["error"]["message"],
            "That username is already taken."
        );
    }

    let oversized = json!({"username": "big", "password": "p".repeat(5000)}).to_string();
    for body in [
        String::new(),
        "not json".into(),
        "{}".into(),
        "[]".into(),
        r#"["fine","pw"]"#.into(),
        "null".into(),
        r#"{"username":"fine"}"#.into(),
        r#"{"password":"pw"}"#.into(),
        r#"{"username":"fine","password":"pw","role":"root"}"#.into(),
        r#"{"username":"fine","password":"pw","password":"pw"}"#.into(),
        r#"{"username":1,"password":"pw"}"#.into(),
        r#"{"username":"fine","password":null}"#.into(),
        oversized,
    ] {
        let reply = send(&router, create(body.clone())).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{body:.60}");
        assert_eq!(reply.code(), "invalid_request", "{body:.60}");
        assert_eq!(
            reply.json()["error"]["message"],
            "Send a JSON object with exactly the documented fields."
        );
        assert!(reply.no_store());
    }
    let names: Vec<_> = list(&router, &cookie)
        .await
        .iter()
        .map(|a| a["username"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(names, [ROOT, "ok", "tester"]);
}

// ---- Disable, enable, reset, revoke ----

#[tokio::test]
async fn disabling_signs_the_member_out_on_their_next_request_and_enable_restores_sign_in() {
    let site = site_with_root();
    let router = site.router();
    let root = root_cookie(&site).await;
    let member = site.sign_in().await;
    let other = site.sign_in().await;
    assert_eq!(
        send(&router, get("/api/auth/me", &member)).await.status,
        200
    );

    let reply = send(
        &router,
        post("/api/admin/accounts/Tester/disable", &root, "{}"),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK);
    assert!(reply.no_store());
    assert_eq!(
        reply.json(),
        json!({
            "username": "tester",
            "role": "member",
            "disabled": true,
            "createdAt": common::START,
            "sessions": 0,
            "recentLogins": [
                {"loggedInAt": common::START, "client": "unknown"},
                {"loggedInAt": common::START, "client": "unknown"}
            ]
        })
    );
    assert_eq!(session_rows(&site), 1, "only the root session remains");
    for cookie in [&member, &other] {
        let reply = send(&router, get("/api/auth/me", cookie)).await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    }
    assert_eq!(
        login(&router, MEMBER, PASSWORD).await.status,
        StatusCode::UNAUTHORIZED
    );

    let reply = send(
        &router,
        post("/api/admin/accounts/tester/enable", &root, "{}"),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(reply.json()["disabled"], false);
    assert_eq!(reply.json()["sessions"], 0);
    // Enabling does not revive the old sessions, but the member can sign in.
    assert_eq!(
        send(&router, get("/api/auth/me", &member)).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(login(&router, MEMBER, PASSWORD).await.status, 200);
}

#[tokio::test]
async fn reset_password_revokes_the_targets_sessions() {
    let site = site_with_root();
    let router = site.router();
    let root = root_cookie(&site).await;
    let member = site.sign_in().await;
    let reply = send(
        &router,
        post(
            "/api/admin/accounts/tester/password",
            &root,
            r#"{"password":"brand-new"}"#,
        ),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK);
    assert!(reply.no_store());
    assert_eq!(reply.json()["username"], "tester");
    assert_eq!(reply.json()["sessions"], 0);
    assert_eq!(
        send(&router, get("/api/auth/me", &member)).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        login(&router, MEMBER, PASSWORD).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(login(&router, MEMBER, "brand-new").await.status, 200);

    for body in [
        r#"{"password":""}"#.to_owned(),
        json!({"password": "p".repeat(1025)}).to_string(),
    ] {
        let reply = send(
            &router,
            post("/api/admin/accounts/tester/password", &root, &body),
        )
        .await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(reply.code(), "invalid_password");
    }
    for body in ["{}", r#"{"password":"x","extra":1}"#, "[]", "nope"] {
        let reply = send(
            &router,
            post("/api/admin/accounts/tester/password", &root, body),
        )
        .await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(reply.code(), "invalid_request", "{body}");
    }
    // A failed reset left the new password in place.
    assert_eq!(login(&router, MEMBER, "brand-new").await.status, 200);
}

#[tokio::test]
async fn revoke_sessions_signs_the_member_out_everywhere() {
    let site = site_with_root();
    site.auth.create_member("bystander", "pw").unwrap();
    let router = site.router();
    let root = root_cookie(&site).await;
    let first = site.sign_in().await;
    let second = site.sign_in().await;
    let bystander = common::sign_in(site.router(), "bystander", "pw").await;
    assert_eq!(
        account(&list(&router, &root).await, "tester")["sessions"],
        2
    );

    let reply = send(
        &router,
        post("/api/admin/accounts/tester/sessions/revoke", &root, "{}"),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK);
    assert!(reply.no_store());
    assert_eq!(reply.json()["sessions"], 0);
    assert_eq!(reply.json()["disabled"], false);
    for cookie in [&first, &second] {
        assert_eq!(
            send(&router, get("/api/auth/me", cookie)).await.status,
            StatusCode::UNAUTHORIZED
        );
    }
    assert_eq!(
        send(&router, get("/api/auth/me", &bystander)).await.status,
        StatusCode::OK
    );
    assert_eq!(login(&router, MEMBER, PASSWORD).await.status, 200);

    for body in [r#"{"extra":1}"#, "[]", "x"] {
        let reply = send(
            &router,
            post("/api/admin/accounts/tester/sessions/revoke", &root, body),
        )
        .await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{body}");
    }
}

#[tokio::test]
async fn root_account_cannot_be_disabled_reset_or_revoked() {
    let site = site_with_root();
    let router = site.router();
    let root = root_cookie(&site).await;
    for action in ACTIONS {
        // The reset takes a password and the other actions take no fields.
        let body = if action == "password" {
            r#"{"password":"hijack"}"#
        } else {
            "{}"
        };
        for name in [ROOT, "STUDIO-ROOT"] {
            let reply = send(
                &router,
                post(&format!("/api/admin/accounts/{name}/{action}"), &root, body),
            )
            .await;
            assert_eq!(reply.status, StatusCode::CONFLICT, "{name} {action}");
            assert_eq!(reply.code(), "root_protected", "{name} {action}");
            assert_eq!(
                reply.json()["error"]["message"],
                "The root account cannot be changed here."
            );
            assert!(reply.no_store());
        }
    }
    // The session still works, the role is unchanged and the password too.
    assert_eq!(send(&router, get("/api/auth/me", &root)).await.status, 200);
    let accounts = list(&router, &root).await;
    let root_account = account(&accounts, ROOT);
    assert_eq!(root_account["role"], "root");
    assert_eq!(root_account["disabled"], false);
    assert_eq!(login(&router, ROOT, ROOT_PASSWORD).await.status, 200);
    assert_eq!(
        login(&router, ROOT, "hijack").await.status,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn unknown_and_invalid_usernames_get_404() {
    let site = site_with_root();
    let router = site.router();
    let root = root_cookie(&site).await;
    for name in ["ghost", "-bad", "has%20space", "%C3%BC", &"a".repeat(33)] {
        for action in ACTIONS {
            let reply = send(
                &router,
                post(
                    &format!("/api/admin/accounts/{name}/{action}"),
                    &root,
                    r#"{"password":"valid"}"#,
                ),
            )
            .await;
            // The disable, enable and revoke bodies take no fields.
            if action == "password" {
                assert_eq!(reply.status, StatusCode::NOT_FOUND, "{name} {action}");
                assert_eq!(reply.code(), "account_not_found", "{name} {action}");
                assert_eq!(
                    reply.json()["error"]["message"],
                    "No account has that username."
                );
                assert!(reply.no_store());
            } else {
                assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{name} {action}");
            }
        }
        for action in ["disable", "enable", "sessions/revoke"] {
            let reply = send(
                &router,
                post(&format!("/api/admin/accounts/{name}/{action}"), &root, "{}"),
            )
            .await;
            assert_eq!(reply.status, StatusCode::NOT_FOUND, "{name} {action}");
            assert_eq!(reply.code(), "account_not_found", "{name} {action}");
        }
    }
    // An unknown admin path is a JSON 404 for the root account.
    let reply = send(&router, get("/api/admin/unknown", &root)).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
    // A wrong method on an existing admin route is a 405.
    let reply = send(&router, get("/api/admin/accounts/tester/disable", &root)).await;
    assert_eq!(reply.status, StatusCode::METHOD_NOT_ALLOWED);
    let reply = send(
        &router,
        authed(Request::put("/api/admin/accounts"), &root)
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(reply.status, StatusCode::METHOD_NOT_ALLOWED);
}

// ---- Changing one's own password ----

fn change(cookie: &str, current: &str, new: &str) -> Request<Body> {
    post(
        "/api/auth/password",
        cookie,
        &json!({"currentPassword": current, "newPassword": new}).to_string(),
    )
}

#[tokio::test]
async fn change_password_needs_the_current_password() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;

    let reply = send(&router, change(&cookie, "wrong", "next")).await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN);
    assert_eq!(reply.code(), "incorrect_password");
    assert_eq!(
        reply.json()["error"]["message"],
        "The current password is incorrect."
    );
    assert!(reply.no_store());
    assert!(!reply.headers.contains_key(SET_COOKIE));
    assert_eq!(login(&router, MEMBER, PASSWORD).await.status, 200);

    for new in [String::new(), "p".repeat(1025)] {
        let reply = send(&router, change(&cookie, PASSWORD, &new)).await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(reply.code(), "invalid_password");
        assert!(reply.no_store());
    }
    // An invalid new password changes nothing.
    assert_eq!(login(&router, MEMBER, PASSWORD).await.status, 200);

    let oversized = json!({"currentPassword": "x", "newPassword": "p".repeat(5000)}).to_string();
    for body in [
        String::new(),
        "{}".into(),
        "[]".into(),
        r#"["test","next"]"#.into(),
        r#"{"currentPassword":"test"}"#.into(),
        r#"{"newPassword":"next"}"#.into(),
        r#"{"currentPassword":"test","newPassword":"next","extra":1}"#.into(),
        r#"{"currentPassword":1,"newPassword":"next"}"#.into(),
        oversized,
    ] {
        let reply = send(&router, post("/api/auth/password", &cookie, &body)).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{body:.60}");
        assert_eq!(reply.code(), "invalid_request", "{body:.60}");
        assert!(reply.no_store());
    }
    let reply = send(&router, get("/api/auth/password", &cookie)).await;
    assert_eq!(reply.status, StatusCode::METHOD_NOT_ALLOWED);
}

#[tokio::test]
async fn change_password_keeps_this_session_and_ends_the_others() {
    let site = site_with_root();
    let router = site.router();
    let this = site.sign_in().await;
    let other = site.sign_in().await;
    let root = root_cookie(&site).await;

    let reply = send(&router, change(&this, PASSWORD, "next-pass")).await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT);
    assert!(reply.body.is_empty());
    assert!(reply.no_store());
    assert!(!reply.headers.contains_key(SET_COOKIE));

    assert_eq!(send(&router, get("/api/auth/me", &this)).await.status, 200);
    assert_eq!(
        send(&router, get("/api/auth/me", &other)).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&router, get("/api/auth/me", &root)).await.status,
        StatusCode::OK,
        "another account's session is untouched"
    );
    assert_eq!(
        login(&router, MEMBER, PASSWORD).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(login(&router, MEMBER, "next-pass").await.status, 200);

    // Root changes its own password the same way.
    let reply = send(&router, change(&root, ROOT_PASSWORD, "root-next")).await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT);
    assert_eq!(login(&router, ROOT, "root-next").await.status, 200);
    let accounts = list(&router, &root).await;
    assert_eq!(account(&accounts, ROOT)["role"], "root");
}

fn from_client(mut request: Request<Body>, peer: &str) -> Request<Body> {
    let address: SocketAddr = peer.parse().unwrap();
    request.extensions_mut().insert(ConnectInfo(address));
    request
}

#[tokio::test]
async fn change_password_attempts_are_limited() {
    let site = site();
    let router = site.router();
    let cookie = site.sign_in().await;
    for attempt in 0..5 {
        let reply = send(
            &router,
            from_client(change(&cookie, "wrong", "next"), "203.0.113.9:4000"),
        )
        .await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "attempt {attempt}");
    }
    // The sixth is limited even with the right password, and changes nothing.
    let reply = send(
        &router,
        from_client(change(&cookie, PASSWORD, "next"), "203.0.113.9:4000"),
    )
    .await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(reply.code(), "too_many_attempts");
    assert!(reply.no_store());
    let wait: u64 = reply.headers[RETRY_AFTER]
        .to_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!((1..=900).contains(&wait), "{wait}");
    // The failures are the username's, so sign-in is limited too.
    assert_eq!(
        login(&router, MEMBER, PASSWORD).await.status,
        StatusCode::TOO_MANY_REQUESTS
    );

    // After the window the right password works.
    site.advance(901);
    let reply = send(
        &router,
        from_client(change(&cookie, PASSWORD, "next"), "203.0.113.9:4000"),
    )
    .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn admin_responses_are_not_cached() {
    let site = site_with_root();
    let router = site.router();
    let root = root_cookie(&site).await;
    let member = site.sign_in().await;
    let requests = vec![
        ("list", get("/api/admin/accounts", &root), 200),
        (
            "create",
            post(
                "/api/admin/accounts",
                &root,
                r#"{"username":"cached","password":"pw"}"#,
            ),
            201,
        ),
        (
            "conflict",
            post(
                "/api/admin/accounts",
                &root,
                r#"{"username":"cached","password":"pw"}"#,
            ),
            409,
        ),
        (
            "disable",
            post("/api/admin/accounts/cached/disable", &root, "{}"),
            200,
        ),
        (
            "protected",
            post(&format!("/api/admin/accounts/{ROOT}/disable"), &root, "{}"),
            409,
        ),
        (
            "missing",
            post("/api/admin/accounts/ghost/enable", &root, "{}"),
            404,
        ),
        ("bad body", post("/api/admin/accounts", &root, "[]"), 400),
        ("forbidden", get("/api/admin/accounts", &member), 403),
        ("incorrect", change(&member, "wrong", "next"), 403),
        ("change", change(&member, PASSWORD, "next"), 204),
        (
            "signed out",
            Request::get("/api/admin/accounts")
                .body(Body::empty())
                .unwrap(),
            401,
        ),
    ];
    for (label, request, status) in requests {
        let reply = send(&router, request).await;
        assert_eq!(reply.status.as_u16(), status, "{label}");
        assert!(reply.no_store(), "{label}");
    }
}

// ---- Error contract ----

/// The reply is a JSON error that no cache may keep.
fn assert_json_error(reply: &Reply, status: StatusCode, code: &str, label: &str) {
    assert_eq!(reply.status, status, "{label}");
    assert_eq!(
        reply.headers.get(CONTENT_TYPE).map(|v| v.as_bytes()),
        Some(&b"application/json"[..]),
        "{label}"
    );
    assert!(reply.no_store(), "{label}");
    assert_eq!(reply.code(), code, "{label}");
}

#[tokio::test]
async fn wrong_methods_get_a_json_405_that_is_not_cached() {
    let site = site_with_root();
    let router = site.router();
    let root = root_cookie(&site).await;
    let wrong = |method: &str, path: &str| {
        authed(Request::builder().method(method).uri(path), &root)
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap()
    };
    let mut cases = vec![
        ("PUT", "/api/admin/accounts".to_owned()),
        ("DELETE", "/api/admin/accounts".to_owned()),
        ("PATCH", "/api/admin/accounts".to_owned()),
        ("GET", "/api/auth/password".to_owned()),
        ("PUT", "/api/auth/password".to_owned()),
        ("DELETE", "/api/auth/password".to_owned()),
    ];
    for action in ACTIONS {
        for method in ["GET", "PUT", "DELETE"] {
            cases.push((method, format!("/api/admin/accounts/tester/{action}")));
        }
    }
    for (method, path) in cases {
        let label = format!("{method} {path}");
        let reply = send(&router, wrong(method, &path)).await;
        assert_json_error(
            &reply,
            StatusCode::METHOD_NOT_ALLOWED,
            "method_not_allowed",
            &label,
        );
        assert!(reply.headers.contains_key("allow"), "{label}");
    }
    // The allowed methods still work after those refusals.
    assert_eq!(list(&router, &root).await.len(), 2);
}

#[tokio::test]
async fn undecodable_or_invalid_username_segments_get_a_json_404() {
    let site = site_with_root();
    let router = site.router();
    let root = root_cookie(&site).await;
    for segment in [
        "%FF", "%C3", "a%FFb", "%80%80", "%2F", "%00", "-bad", "a%20b",
    ] {
        for action in ACTIONS {
            let path = format!("/api/admin/accounts/{segment}/{action}");
            let reply = send(&router, post(&path, &root, action_body(action))).await;
            assert_json_error(&reply, StatusCode::NOT_FOUND, "account_not_found", &path);
        }
    }
    // The state is unchanged.
    assert_eq!(login(&router, ROOT, ROOT_PASSWORD).await.status, 200);
}
