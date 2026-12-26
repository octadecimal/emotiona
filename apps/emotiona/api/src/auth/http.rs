//! The sign-in endpoints and the middleware that guards every API path.

use super::{
    Auth, Role,
    sessions::{CurrentAccount, SignInError},
};
use crate::{ApiError, Site, api_path, normalized_path, require_json};
use axum::{
    Extension, Json,
    body::to_bytes,
    extract::{ConnectInfo, Request, State},
    http::{
        HeaderMap, HeaderValue, Method, StatusCode, Uri,
        header::{CACHE_CONTROL, COOKIE, HOST, ORIGIN, SET_COOKIE},
    },
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::json;
use std::{
    net::{IpAddr, SocketAddr},
    sync::Arc,
};

const COOKIE_NAME: &str = "__Host-emotiona_session";
const MAX_LOGIN_BYTES: usize = 4 * 1024;
const HEALTH_PATH: &str = "/api/health";
const ADMIN_PATH: &str = "/api/admin";
const LOGIN_PATH: &str = "/api/auth/login";
/// The client address of a request that carries no connection information.
pub(crate) const UNKNOWN_CLIENT: &str = "unknown";

fn session_cookie(token: &str) -> HeaderValue {
    let max_age = super::sessions::ABSOLUTE_SECONDS;
    HeaderValue::from_str(&format!(
        "{COOKIE_NAME}={token}; Path=/; Max-Age={max_age}; HttpOnly; Secure; SameSite=Strict"
    ))
    .expect("a base64url token is a valid header value")
}

fn clearing_cookie() -> HeaderValue {
    HeaderValue::from_str(&format!(
        "{COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict"
    ))
    .expect("a constant is a valid header value")
}

/// Marks a response as one that no cache may keep.
pub(super) fn no_store(mut response: Response) -> Response {
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

pub(super) fn rejection(error: ApiError) -> Response {
    no_store(error.into_response())
}

/// What the guard needs: the accounts, and the site when Studio is served.
#[derive(Clone)]
pub(crate) struct Guard {
    auth: Auth,
    site: Option<Arc<Site>>,
}

impl Guard {
    pub(crate) fn new(auth: Auth, site: Option<Arc<Site>>) -> Self {
        Self { auth, site }
    }
}

/// Whether the guard found a valid session for `request`. Only requests for
/// pages and Studio's files are looked up; sign-in's own files never are.
pub(crate) fn has_session(request: &Request) -> bool {
    request.extensions().get::<CurrentAccount>().is_some()
}

/// Requires a session for every API path except health, the root account for
/// `/api/admin`, and a same-origin JSON request for every unsafe method. For
/// the pages of a served Studio it only finds out whether a session exists, and
/// the file server decides what that means. Other paths pass through untouched.
pub(crate) async fn guard(
    State(Guard { auth, site }): State<Guard>,
    mut request: Request,
    next: Next,
) -> Response {
    let path = request.uri().path();
    if path == HEALTH_PATH {
        return next.run(request).await;
    }
    let api = api_path(path);
    if api.is_none() {
        let reads = matches!(*request.method(), Method::GET | Method::HEAD);
        if let Some(site) = site
            && reads
        {
            let normalized = normalized_path(path);
            if !site.is_public(&normalized)
                && !Site::is_verify_page(&normalized)
                && !Site::is_connect_page(&normalized)
            {
                // A request with no cookie cannot be signed in, so skip the database.
                if let (_, Some(token)) = cookie_token(request.headers()) {
                    let client = client_address(&request);
                    match lookup(auth, token, client, true).await {
                        Ok(Some(current)) => {
                            request.extensions_mut().insert(current);
                        }
                        Ok(None) => {}
                        Err(()) => return rejection(ApiError::internal()),
                    }
                }
            }
        }
        return next.run(request).await;
    }
    let is_login = path == LOGIN_PATH;
    let is_admin = api.as_deref().is_some_and(is_admin_path);

    if !matches!(
        *request.method(),
        Method::GET | Method::HEAD | Method::OPTIONS
    ) {
        if !is_same_origin(request.headers(), request.uri()) {
            return rejection(ApiError::forbidden_origin());
        }
        if let Err(error) = require_json(request.headers()) {
            return rejection(error);
        }
    }
    if is_login {
        return next.run(request).await;
    }

    let is_reads = matches!(*request.method(), Method::GET | Method::HEAD);
    let is_changelog = path == crate::changelog::PATH;
    let is_admin_ops_read = is_reads && api.as_deref() == Some(crate::ops::PATH);
    if is_changelog || is_admin_ops_read {
        let headers = request.headers();
        // Browser GETs may omit Origin. When the browser supplies origin
        // information, require it to describe this origin.
        if !same_origin_fetch_site(headers)
            || (headers.contains_key(ORIGIN) && !is_same_origin(headers, request.uri()))
        {
            return rejection(ApiError::forbidden_origin());
        }
    }

    let (sent, token) = cookie_token(request.headers());
    let client = client_address(&request);
    let touch = !(is_changelog || is_admin_ops_read);
    let current = match token {
        Some(token) => match lookup(auth, token, client, touch).await {
            Ok(current) => current,
            Err(()) => return rejection(ApiError::internal()),
        },
        None => None,
    };
    match current {
        Some(current) if is_admin && current.role != Role::Root => rejection(ApiError::forbidden()),
        Some(current) => {
            request.extensions_mut().insert(current);
            next.run(request).await
        }
        None => {
            let mut response = rejection(ApiError::unauthenticated());
            if sent {
                response.headers_mut().insert(SET_COOKIE, clearing_cookie());
            }
            response
        }
    }
}

/// Whether the normalized API path `path` is `/api/admin` or below it.
fn is_admin_path(path: &str) -> bool {
    path.strip_prefix(ADMIN_PATH)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// The account behind `token`, off the async runtime. `Err` means the store
/// failed, which is logged.
async fn lookup(
    auth: Auth,
    token: String,
    client: String,
    touch: bool,
) -> Result<Option<CurrentAccount>, ()> {
    match tokio::task::spawn_blocking(move || {
        if touch {
            auth.authenticate_from(&token, &client)
        } else {
            auth.authenticate_passive(&token)
        }
    })
    .await
    {
        Ok(Ok(current)) => Ok(current),
        Ok(Err(error)) => {
            eprintln!("session lookup failed: {error}");
            Err(())
        }
        Err(_) => Err(()),
    }
}

/// Whether the request came from a page on its own origin.
///
/// `Origin` must appear once as `http://` or `https://` plus an authority and
/// nothing else, and the authority must be the `Host`. A `Sec-Fetch-Site`, when
/// sent, must say `same-origin`.
fn is_same_origin(headers: &HeaderMap, uri: &Uri) -> bool {
    let mut origins = headers.get_all(ORIGIN).iter();
    let (Some(origin), None) = (origins.next(), origins.next()) else {
        return false;
    };
    let Ok(origin) = origin.to_str() else {
        return false;
    };
    let Some(authority) = origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
    else {
        return false;
    };
    if authority.is_empty()
        || authority.chars().any(|c| {
            c.is_whitespace() || c.is_control() || matches!(c, '/' | '?' | '#' | '@' | '\\')
        })
    {
        return false;
    }

    let mut hosts = headers.get_all(HOST).iter();
    let host = match (hosts.next(), hosts.next()) {
        (Some(host), None) => host.to_str().ok(),
        (None, _) => uri.authority().map(|authority| authority.as_str()),
        _ => None,
    };
    if !host.is_some_and(|host| host.eq_ignore_ascii_case(authority)) {
        return false;
    }

    same_origin_fetch_site(headers)
}

fn same_origin_fetch_site(headers: &HeaderMap) -> bool {
    headers
        .get_all("sec-fetch-site")
        .iter()
        .all(|value| value.as_bytes().eq_ignore_ascii_case(b"same-origin"))
}

/// Whether a session cookie was sent, and its value when exactly one was.
fn cookie_token(headers: &HeaderMap) -> (bool, Option<String>) {
    let mut found = headers
        .get_all(COOKIE)
        .iter()
        .filter_map(|header| header.to_str().ok())
        .flat_map(|header| header.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .filter(|(name, _)| *name == COOKIE_NAME)
        .map(|(_, value)| value);
    match (found.next(), found.next()) {
        (None, _) => (false, None),
        (Some(value), None) => (true, Some(value.to_owned())),
        (Some(_), Some(_)) => (true, None),
    }
}

/// Where a request came from, for the attempt limit. Behind the tunnel the peer
/// is loopback and `CF-Connecting-IP` names the visitor; from any other peer
/// that header could be forged and is ignored.
pub(super) fn client_address(request: &Request) -> String {
    let Some(ConnectInfo(peer)) = request.extensions().get::<ConnectInfo<SocketAddr>>() else {
        return UNKNOWN_CLIENT.into();
    };
    let peer = peer.ip().to_canonical();
    if peer.is_loopback() {
        let mut values = request.headers().get_all("cf-connecting-ip").iter();
        if let (Some(value), None) = (values.next(), values.next())
            && let Some(visitor) = value
                .to_str()
                .ok()
                .and_then(|text| text.trim().parse::<IpAddr>().ok())
        {
            return visitor.to_canonical().to_string();
        }
    }
    peer.to_string()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Credentials {
    username: String,
    password: String,
}

pub(crate) async fn login(State(auth): State<Auth>, request: Request) -> Response {
    let client = client_address(&request);
    let credentials = match to_bytes(request.into_body(), MAX_LOGIN_BYTES).await {
        Ok(body) => serde_json::from_slice::<Credentials>(&body).ok(),
        Err(_) => None,
    };
    let Some(credentials) = credentials else {
        return rejection(ApiError::invalid_login());
    };
    let attempt = tokio::task::spawn_blocking(move || {
        auth.sign_in(&credentials.username, &credentials.password, &client)
    })
    .await;
    match attempt {
        Ok(Ok(session)) => {
            let mut response = Json(json!({
                "username": session.username,
                "role": session.role.as_str(),
            }))
            .into_response();
            response
                .headers_mut()
                .insert(SET_COOKIE, session_cookie(&session.token));
            no_store(response)
        }
        Ok(Err(SignInError::Limited(seconds))) => rejection(ApiError::too_many_attempts(seconds)),
        Ok(Err(SignInError::InvalidCredentials)) => rejection(ApiError::invalid_credentials()),
        Ok(Err(SignInError::Storage(error))) => {
            eprintln!("sign-in failed: {error}");
            rejection(ApiError::internal())
        }
        Err(_) => rejection(ApiError::internal()),
    }
}

pub(crate) async fn logout(
    State(auth): State<Auth>,
    Extension(current): Extension<CurrentAccount>,
) -> Response {
    let ended = tokio::task::spawn_blocking(move || auth.sign_out(&current.token_hash)).await;
    if !matches!(ended, Ok(Ok(()))) {
        return rejection(ApiError::internal());
    }
    let mut response = StatusCode::NO_CONTENT.into_response();
    response.headers_mut().insert(SET_COOKIE, clearing_cookie());
    no_store(response)
}

pub(crate) async fn me(Extension(current): Extension<CurrentAccount>) -> Response {
    no_store(
        Json(json!({
            "username": current.username,
            "role": current.role.as_str(),
        }))
        .into_response(),
    )
}
