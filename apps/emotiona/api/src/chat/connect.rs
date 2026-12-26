//! Connecting a member's OpenRouter account.
//!
//! The browser opens OpenRouter in a new tab at the address `start` returns.
//! OpenRouter sends that tab to our public return page, which posts the code to
//! `finish` from our own site, so the request carries the session cookie.
//! Studio meanwhile asks for the state. The sign-in is OAuth with PKCE:
//! <https://openrouter.ai/docs/use-cases/oauth-pkce>.

use super::{
    Chat,
    keys::{self, ApiKey, Keys},
    openrouter::OpenRouter,
};
use crate::{
    ApiError, Auth, AuthError,
    auth::{CurrentAccount, admin},
};
use axum::{
    Extension, Json, Router,
    extract::Request,
    http::{HeaderMap, StatusCode, header::ORIGIN},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest as _, Sha256};
use std::{
    collections::HashMap,
    fmt,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

/// The public page that OpenRouter returns to.
const RETURN_PATH: &str = "/connect/openrouter";
/// How long after its start an attempt accepts a code.
const ATTEMPT_SECONDS: i64 = 600;
/// The prefilled spending limit, in US dollars, and life of the key. They cap a
/// mistake or a leak, and the member can change both at OpenRouter.
const LIMIT: &str = "5";
const EXPIRATION: &str = "90-days";

#[derive(Clone, Copy, PartialEq, Eq)]
enum Phase {
    Waiting,
    /// OpenRouter is being asked for the key.
    Exchanging,
    Connected,
    Refused,
    Failed,
}

struct Attempt {
    /// Comes back with the code, and tells this attempt from any other.
    state: String,
    /// Proves to OpenRouter that the code is ours. It never leaves the service
    /// for the browser.
    verifier: String,
    started_at: i64,
    credential_version: i64,
    phase: Phase,
}

/// How an account's latest attempt stands. A cancelled one is gone.
#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "kebab-case")]
enum AttemptState {
    None,
    Waiting,
    Connected,
    /// OpenRouter came back without a code.
    Refused,
    /// OpenRouter gave no key for the code.
    Failed,
    Expired,
}

/// What became of one return.
#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Outcome {
    Connected,
    Refused,
    Failed,
    /// It belongs to no attempt that is waiting: cancelled, replaced, used,
    /// too old, or another account's.
    Ended,
}

#[derive(Serialize)]
struct State {
    /// Whether this account can start to connect.
    available: bool,
    /// Whether a readable key is stored.
    connected: bool,
    attempt: AttemptState,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Return {
    code: Option<String>,
    state: Option<String>,
}

/// A return that its attempt has taken, for the one exchange of its code.
struct Claim {
    code: String,
    state: String,
    verifier: String,
}

pub(super) struct Connect {
    auth: Auth,
    /// None when connecting is off.
    openrouter: Option<Arc<OpenRouter>>,
    /// Each account's latest attempt. A restart ends them all. Held while a key
    /// is stored or deleted, so that neither can overtake the other.
    attempts: Mutex<HashMap<i64, Attempt>>,
}

impl fmt::Debug for Connect {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Connect(..)")
    }
}

fn random() -> Result<String, AuthError> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).map_err(|error| AuthError::Storage(error.to_string()))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

impl Connect {
    pub(super) fn new(auth: Auth, openrouter: Option<Arc<OpenRouter>>) -> Self {
        Self {
            auth,
            openrouter,
            attempts: Mutex::default(),
        }
    }

    fn attempts(&self) -> MutexGuard<'_, HashMap<i64, Attempt>> {
        self.attempts.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn expired(&self, attempt: &Attempt) -> bool {
        self.auth.now_secs().saturating_sub(attempt.started_at) >= ATTEMPT_SECONDS
    }

    fn credential_version(&self, account_id: i64) -> Result<i64, AuthError> {
        Ok(self.auth.db().query_row(
            "SELECT credential_version FROM accounts WHERE id = ?1",
            [account_id],
            |row| row.get(0),
        )?)
    }

    /// The account's attempt. One from before the account was disabled or its
    /// password changed is gone.
    fn current<'a>(
        &self,
        attempts: &'a mut HashMap<i64, Attempt>,
        account_id: i64,
    ) -> Result<Option<&'a mut Attempt>, AuthError> {
        if let Some(attempt) = attempts.get(&account_id)
            && attempt.credential_version != self.credential_version(account_id)?
        {
            attempts.remove(&account_id);
        }
        Ok(attempts.get_mut(&account_id))
    }

    /// Blocking.
    fn state(&self, account_id: i64, offered: bool) -> Result<State, AuthError> {
        let attempt = match self.current(&mut self.attempts(), account_id)? {
            None => AttemptState::None,
            Some(attempt) => match attempt.phase {
                Phase::Waiting if self.expired(attempt) => AttemptState::Expired,
                Phase::Waiting | Phase::Exchanging => AttemptState::Waiting,
                Phase::Connected => AttemptState::Connected,
                Phase::Refused => AttemptState::Refused,
                Phase::Failed => AttemptState::Failed,
            },
        };
        let connected = match &self.openrouter {
            Some(openrouter) => openrouter.keys.load(account_id)?.is_some(),
            None => false,
        };
        Ok(State {
            available: offered && self.openrouter.is_some(),
            connected,
            attempt,
        })
    }

    /// Starts an attempt in place of an earlier one, and returns the address to
    /// open. `studio` is the origin the browser has Studio open on. Blocking.
    fn start(
        &self,
        openrouter: &OpenRouter,
        account_id: i64,
        studio: &str,
    ) -> Result<String, AuthError> {
        let credential_version = self.credential_version(account_id)?;
        let (state, verifier) = (random()?, random()?);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier));
        let callback = format!("{studio}{RETURN_PATH}");
        let url = format!(
            "{}/auth?callback_url={}&code_challenge={challenge}&code_challenge_method=S256\
             &state={state}&key_label=Emotiona%20Studio&limit={LIMIT}&expiration={EXPIRATION}",
            openrouter.origin,
            utf8_percent_encode(&callback, NON_ALPHANUMERIC),
        );
        self.attempts().insert(
            account_id,
            Attempt {
                state,
                verifier,
                started_at: self.auth.now_secs(),
                credential_version,
                phase: Phase::Waiting,
            },
        );
        Ok(url)
    }

    /// Finds the attempt a return belongs to. That attempt then takes no other.
    /// Blocking.
    fn claim(&self, account_id: i64, back: Return) -> Result<Result<Claim, Outcome>, AuthError> {
        let mut attempts = self.attempts();
        let Some(attempt) = self
            .current(&mut attempts, account_id)?
            .filter(|attempt| attempt.phase == Phase::Waiting && !self.expired(attempt))
            .filter(|attempt| match &back.state {
                Some(state) => *state == attempt.state,
                // After a refusal OpenRouter may not say whose return it is.
                None => back.code.is_none(),
            })
        else {
            return Ok(Err(Outcome::Ended));
        };
        let Some(code) = back.code else {
            attempt.phase = Phase::Refused;
            return Ok(Err(Outcome::Refused));
        };
        attempt.phase = Phase::Exchanging;
        Ok(Ok(Claim {
            code,
            state: attempt.state.clone(),
            verifier: attempt.verifier.clone(),
        }))
    }

    /// Stores the key if the attempt with `state` still stands. Blocking.
    fn settle(
        &self,
        keys: &Keys,
        account_id: i64,
        state: &str,
        key: Option<&ApiKey>,
    ) -> Result<Outcome, AuthError> {
        let mut attempts = self.attempts();
        let Some(attempt) = attempts
            .get_mut(&account_id)
            .filter(|attempt| attempt.state == state)
        else {
            return Ok(Outcome::Ended);
        };
        attempt.phase = Phase::Failed;
        let Some(key) = key else {
            return Ok(Outcome::Failed);
        };
        if !keys.save(account_id, attempt.credential_version, key)? {
            attempts.remove(&account_id);
            return Ok(Outcome::Ended);
        }
        attempt.phase = Phase::Connected;
        Ok(Outcome::Connected)
    }

    /// Ends the attempt, and deletes the key too when `disconnect`. Blocking.
    fn end(&self, account_id: i64, disconnect: bool) -> Result<(), AuthError> {
        let mut attempts = self.attempts();
        attempts.remove(&account_id);
        if disconnect {
            keys::delete(&self.auth.db(), account_id)?;
        }
        Ok(())
    }
}

/// Runs `work` off the async runtime. A failure is logged without any value.
pub(super) async fn blocking<T: Send + 'static>(
    chat: &Arc<Chat>,
    work: impl FnOnce(&Chat) -> Result<T, AuthError> + Send + 'static,
) -> Result<T, ApiError> {
    let chat = chat.clone();
    match tokio::task::spawn_blocking(move || work(&chat)).await {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(error)) => {
            eprintln!("chat: openrouter connection failed: {error}");
            Err(ApiError::internal())
        }
        Err(_) => Err(ApiError::internal()),
    }
}

/// Refuses an account that isn't offered the chat, or when connecting is off.
pub(super) fn require_available(
    chat: &Chat,
    account: &CurrentAccount,
) -> Result<Arc<OpenRouter>, ApiError> {
    if !chat.is_offered_to(account) {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "chat_not_offered",
            "This account isn't offered the chat.",
            None,
        ));
    }
    chat.connect.openrouter.clone().ok_or_else(|| {
        ApiError::new(
            StatusCode::CONFLICT,
            "connecting_off",
            "Connecting OpenRouter is off on this service.",
            None,
        )
    })
}

pub(super) fn routes<S: Clone + Send + Sync + 'static>() -> Router<S> {
    let path = |action: &str| format!("{}/openrouter{action}", super::PATH);
    Router::new()
        .route(&path(""), get(state).fallback(admin::get_only))
        .route(&path("/start"), post(start).fallback(admin::post_only))
        .route(&path("/finish"), post(finish).fallback(admin::post_only))
        .route(&path("/cancel"), post(cancel).fallback(admin::post_only))
        .route(
            &path("/disconnect"),
            post(disconnect).fallback(admin::post_only),
        )
}

pub(super) type ChatHandle = Extension<Arc<Chat>>;
pub(super) type Account = Extension<CurrentAccount>;

async fn state(Extension(chat): ChatHandle, Extension(account): Account) -> Response {
    let state = blocking(&chat, move |chat| {
        chat.connect
            .state(account.account_id, chat.is_offered_to(&account))
    });
    admin::finish(state.await.map(|state| Json(state).into_response()))
}

async fn start(
    Extension(chat): ChatHandle,
    Extension(account): Account,
    headers: HeaderMap,
) -> Response {
    let started = async {
        let openrouter = require_available(&chat, &account)?;
        // The guard has checked that it is this service's own origin.
        let studio = headers
            .get(ORIGIN)
            .and_then(|origin| origin.to_str().ok())
            .ok_or_else(ApiError::forbidden_origin)?
            .to_owned();
        let url = blocking(&chat, move |chat| {
            chat.connect.start(&openrouter, account.account_id, &studio)
        })
        .await?;
        Ok(Json(json!({ "url": url })).into_response())
    };
    admin::finish(started.await)
}

async fn finish(
    Extension(chat): ChatHandle,
    Extension(account): Account,
    request: Request,
) -> Response {
    let finished = async {
        let openrouter = require_available(&chat, &account)?;
        let back: Return = admin::read_body(request).await?;
        // On its own task, so that a page closed early still connects.
        let outcome = tokio::spawn(take(chat, openrouter, account, back))
            .await
            .map_err(|_| ApiError::internal())??;
        Ok(Json(json!({ "result": outcome })).into_response())
    };
    admin::finish(finished.await)
}

/// Exchanges the code of a return and stores the key.
async fn take(
    chat: Arc<Chat>,
    openrouter: Arc<OpenRouter>,
    account: CurrentAccount,
    back: Return,
) -> Result<Outcome, ApiError> {
    let id = account.account_id;
    let mut cause = String::new();
    let outcome = match blocking(&chat, move |chat| chat.connect.claim(id, back)).await? {
        Err(outcome) => outcome,
        Ok(Claim {
            code,
            state,
            verifier,
        }) => {
            let key = openrouter
                .exchange(&code, &verifier, &chat.stop)
                .await
                .inspect_err(|error| cause = format!(" cause={error}"))
                .ok();
            blocking(&chat, move |chat| {
                chat.connect
                    .settle(&openrouter.keys, id, &state, key.as_ref())
            })
            .await?
        }
    };
    eprintln!(
        "chat: openrouter account={} result={}{cause}",
        account.username,
        super::name(outcome),
    );
    Ok(outcome)
}

async fn cancel(chat: ChatHandle, account: Account) -> Response {
    end(chat, account, false).await
}

async fn disconnect(chat: ChatHandle, account: Account) -> Response {
    end(chat, account, true).await
}

async fn end(
    Extension(chat): ChatHandle,
    Extension(account): Account,
    disconnect: bool,
) -> Response {
    let state = blocking(&chat, move |chat| {
        chat.connect.end(account.account_id, disconnect)?;
        chat.connect
            .state(account.account_id, chat.is_offered_to(&account))
    });
    admin::finish(state.await.map(|state| Json(state).into_response()))
}
