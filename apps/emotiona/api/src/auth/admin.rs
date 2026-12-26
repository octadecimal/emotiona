//! Account management for the root account, and changing one's own password.

use super::{
    AccountSummary, Auth, AuthError, LoginRecord, Role,
    http::{client_address, no_store, rejection},
    sessions::{ChangePasswordError, CurrentAccount},
};
use crate::ApiError;
use axum::{
    Extension, Json,
    body::to_bytes,
    extract::{Path, Request, State, rejection::PathRejection},
    http::{HeaderValue, StatusCode, header::ALLOW},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};

const MAX_BODY_BYTES: usize = 4 * 1024;

/// One recorded login as the API shows it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LoginBody<'a> {
    logged_in_at: i64,
    client: &'a str,
}

impl<'a> From<&'a LoginRecord> for LoginBody<'a> {
    fn from(login: &'a LoginRecord) -> Self {
        Self {
            logged_in_at: login.logged_in_at,
            client: &login.client,
        }
    }
}

/// An account as the API shows it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AccountBody<'a> {
    username: &'a str,
    role: &'static str,
    disabled: bool,
    created_at: i64,
    sessions: i64,
    recent_logins: Vec<LoginBody<'a>>,
}

impl<'a> From<&'a AccountSummary> for AccountBody<'a> {
    fn from(account: &'a AccountSummary) -> Self {
        Self {
            username: &account.username,
            role: account.role.as_str(),
            disabled: account.disabled,
            created_at: account.created_at,
            sessions: account.sessions,
            recent_logins: account.recent_logins.iter().map(LoginBody::from).collect(),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewMember {
    username: String,
    password: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewPassword {
    password: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NoFields {}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct PasswordChange {
    current_password: String,
    new_password: String,
}

/// A request body that is a JSON object with exactly the fields of `T`, at
/// most 4 KiB. Anything else, an array included, is `invalid_request`.
pub(crate) async fn read_body<T: DeserializeOwned>(request: Request) -> Result<T, ApiError> {
    let body = to_bytes(request.into_body(), MAX_BODY_BYTES)
        .await
        .map_err(|_| ApiError::invalid_request())?;
    if body.trim_ascii_start().first() != Some(&b'{') {
        return Err(ApiError::invalid_request());
    }
    serde_json::from_slice(&body).map_err(|_| ApiError::invalid_request())
}

/// The root check that the guard already made, repeated so that these handlers
/// stay safe if the guard changes.
pub(crate) fn require_root(current: &CurrentAccount) -> Result<(), ApiError> {
    if current.role == Role::Root {
        Ok(())
    } else {
        Err(ApiError::forbidden())
    }
}

/// Runs a store call off the async runtime. Storage failures are logged as
/// `<operation> failed: <error>`, which never holds a password or a token.
async fn store<T: Send + 'static>(
    operation: &'static str,
    call: impl FnOnce() -> Result<T, AuthError> + Send + 'static,
) -> Result<T, ApiError> {
    match tokio::task::spawn_blocking(call).await {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(error)) => Err(api_error(operation, error)),
        Err(_) => Err(ApiError::internal()),
    }
}

fn api_error(operation: &str, error: AuthError) -> ApiError {
    match error {
        AuthError::InvalidUsername => ApiError::invalid_username(),
        AuthError::InvalidPassword => ApiError::invalid_password(),
        AuthError::UsernameTaken => ApiError::username_taken(),
        AuthError::NoSuchAccount => ApiError::account_not_found(),
        AuthError::RootProtected => ApiError::root_protected(),
        AuthError::RootExists | AuthError::Storage(_) => {
            eprintln!("{operation} failed: {error}");
            ApiError::internal()
        }
    }
}

fn change_error(error: ChangePasswordError) -> ApiError {
    match error {
        ChangePasswordError::Limited(seconds) => ApiError::too_many_attempts(seconds),
        ChangePasswordError::IncorrectPassword => ApiError::incorrect_password(),
        ChangePasswordError::InvalidPassword => ApiError::invalid_password(),
        ChangePasswordError::CredentialsChanged => ApiError::credentials_changed(),
        ChangePasswordError::Storage(error) => api_error("password change", error),
    }
}

/// The `{username}` segment, or `account_not_found` when it cannot be read: a
/// percent-escape that is not UTF-8 gets the same answer as an unknown name,
/// never axum's plain-text rejection.
fn path_username(segment: Result<Path<String>, PathRejection>) -> Result<String, ApiError> {
    segment
        .map(|Path(username)| username)
        .map_err(|_| ApiError::account_not_found())
}

/// The answer to any other method on a route that only reads.
pub(crate) async fn get_only() -> Response {
    method_not_allowed("Send a GET request to this endpoint.", "GET, HEAD")
}

/// The answer to any other method on a route that only creates or changes.
pub(crate) async fn post_only() -> Response {
    method_not_allowed("Send a POST request to this endpoint.", "POST")
}

/// The answer to any other method on a route that lists and creates.
pub(crate) async fn get_or_post_only() -> Response {
    method_not_allowed(
        "Send a GET or POST request to this endpoint.",
        "GET, HEAD, POST",
    )
}

fn method_not_allowed(message: &'static str, allow: &'static str) -> Response {
    let mut response = rejection(ApiError::new(
        StatusCode::METHOD_NOT_ALLOWED,
        "method_not_allowed",
        message,
        None,
    ));
    response
        .headers_mut()
        .insert(ALLOW, HeaderValue::from_static(allow));
    response
}

/// `no-store` for a success and the error response for a failure.
pub(crate) fn finish(result: Result<Response, ApiError>) -> Response {
    match result {
        Ok(response) => no_store(response),
        Err(error) => rejection(error),
    }
}

fn account_response(status: StatusCode, account: &AccountSummary) -> Response {
    (status, Json(AccountBody::from(account))).into_response()
}

pub(crate) async fn list(
    State(auth): State<Auth>,
    Extension(current): Extension<CurrentAccount>,
) -> Response {
    finish(
        async {
            require_root(&current)?;
            let accounts = store("account list", move || auth.list_accounts()).await?;
            let accounts: Vec<_> = accounts.iter().map(AccountBody::from).collect();
            Ok(Json(serde_json::json!({ "accounts": accounts })).into_response())
        }
        .await,
    )
}

pub(crate) async fn create(
    State(auth): State<Auth>,
    Extension(current): Extension<CurrentAccount>,
    request: Request,
) -> Response {
    finish(
        async {
            require_root(&current)?;
            let member: NewMember = read_body(request).await?;
            let account = store("account create", move || {
                auth.create_member(&member.username, &member.password)?;
                auth.account(&member.username)
            })
            .await?;
            Ok(account_response(StatusCode::CREATED, &account))
        }
        .await,
    )
}

pub(crate) async fn disable(
    state: State<Auth>,
    current: Extension<CurrentAccount>,
    username: Result<Path<String>, PathRejection>,
    request: Request,
) -> Response {
    set_disabled(state, current, username, request, true).await
}

pub(crate) async fn enable(
    state: State<Auth>,
    current: Extension<CurrentAccount>,
    username: Result<Path<String>, PathRejection>,
    request: Request,
) -> Response {
    set_disabled(state, current, username, request, false).await
}

async fn set_disabled(
    State(auth): State<Auth>,
    Extension(current): Extension<CurrentAccount>,
    username: Result<Path<String>, PathRejection>,
    request: Request,
    disabled: bool,
) -> Response {
    finish(
        async {
            require_root(&current)?;
            let NoFields {} = read_body(request).await?;
            let username = path_username(username)?;
            let account = store("account update", move || {
                auth.set_disabled(&username, disabled)
            })
            .await?;
            Ok(account_response(StatusCode::OK, &account))
        }
        .await,
    )
}

pub(crate) async fn reset_password(
    State(auth): State<Auth>,
    Extension(current): Extension<CurrentAccount>,
    username: Result<Path<String>, PathRejection>,
    request: Request,
) -> Response {
    finish(
        async {
            require_root(&current)?;
            let NewPassword { password } = read_body(request).await?;
            let username = path_username(username)?;
            let account = store("password reset", move || {
                auth.reset_password(&username, &password)
            })
            .await?;
            Ok(account_response(StatusCode::OK, &account))
        }
        .await,
    )
}

pub(crate) async fn revoke_sessions(
    State(auth): State<Auth>,
    Extension(current): Extension<CurrentAccount>,
    username: Result<Path<String>, PathRejection>,
    request: Request,
) -> Response {
    finish(
        async {
            require_root(&current)?;
            let NoFields {} = read_body(request).await?;
            let username = path_username(username)?;
            let account = store("session revoke", move || auth.revoke_sessions(&username)).await?;
            Ok(account_response(StatusCode::OK, &account))
        }
        .await,
    )
}

/// Changes the password of the signed-in account. Its other sessions end.
pub(crate) async fn change_password(
    State(auth): State<Auth>,
    Extension(current): Extension<CurrentAccount>,
    request: Request,
) -> Response {
    finish(
        async {
            let client = client_address(&request);
            let change: PasswordChange = read_body(request).await?;
            let changed = tokio::task::spawn_blocking(move || {
                auth.change_password(
                    &current,
                    &change.current_password,
                    &change.new_password,
                    &client,
                )
            })
            .await;
            match changed {
                Ok(Ok(())) => Ok(StatusCode::NO_CONTENT.into_response()),
                Ok(Err(error)) => Err(change_error(error)),
                Err(_) => Err(ApiError::internal()),
            }
        }
        .await,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credentials_changed_is_a_409_with_its_own_code() {
        let error = change_error(ChangePasswordError::CredentialsChanged);
        assert_eq!(error.status, StatusCode::CONFLICT);
        assert_eq!(error.body.code, "credentials_changed");
        assert_eq!(
            error.body.message,
            "The password or account changed during this request. Sign in again."
        );
        let response = rejection(error);
        assert_eq!(response.status(), StatusCode::CONFLICT);
        assert_eq!(response.headers()["cache-control"], "no-store");
    }
}
