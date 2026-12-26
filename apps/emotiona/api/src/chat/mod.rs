//! The chat routes: which source an account has, one message to it, and how a
//! member connects OpenRouter. The server stores no conversation and never edits
//! a game.
//!
//! A message answers with the contract's `ChatResponse` under every status, so
//! Studio reads the body. The status is for logs and proxies, and is never 502
//! or 504, whose bodies a proxy may replace.

mod choice;
mod connect;
mod keys;
mod limits;
mod models;
mod openrouter;
mod outbound;
mod recorded;
mod replies;
mod source;
mod worker;

#[cfg(test)]
mod tests;

use crate::{
    Auth, AuthError, Role,
    auth::{CurrentAccount, admin},
};
use axum::{
    Extension, Json, Router,
    body::to_bytes,
    extract::Request,
    http::{
        HeaderValue, StatusCode,
        header::{CACHE_CONTROL, RETRY_AFTER},
    },
    response::{IntoResponse, Response},
    routing::get,
};
use connect::Connect;
use emotiona_contract::chat::{
    ChatError, ChatResponse, ChatState, REPLY_BYTES, REQUEST_BYTES, RequestedSource,
    Source as Kind, Version, read_request,
};
pub use keys::KeySecret;
pub(crate) use keys::delete as delete_key;
use limits::{Limits, MESSAGE_TIME};
use openrouter::OpenRouter;
use source::{Failure, Source};
use std::{error::Error as _, sync::Arc, thread, time::Duration};
use tokio::{
    sync::watch,
    time::{Instant, timeout_at},
};
pub use worker::WorkerAccess;

const PATH: &str = "/api/studio/chat";
/// How long anything the service sends to has to accept the connection.
const CONNECT_TIME: Duration = Duration::from_millis(2500);

/// Creates the chat's tables: the members' keys, and what they chose to use them
/// with.
pub(crate) fn migrate_keys(connection: &mut rusqlite::Connection) -> Result<(), AuthError> {
    keys::migrate(connection)?;
    choice::migrate(connection)
}

/// How the chat is assembled.
#[derive(Clone, Debug, Default)]
pub struct ChatConfig {
    /// Offers the chat to every account, not only the root account. For tests
    /// and local previews.
    pub open_to_members: bool,
    /// Answers from recorded replies. For tests and local previews.
    pub recorded: bool,
    /// What members' OpenRouter keys are encrypted with. Without it no account
    /// can be connected or answered through OpenRouter, and everything else
    /// works. Recorded replies leave OpenRouter's out.
    pub key_secret: Option<KeySecret>,
    /// The origin to use in place of OpenRouter's, for tests and local previews.
    pub openrouter_stand_in: Option<String>,
    /// The owner's subscription worker, for the root account only. Recorded
    /// replies leave it out.
    pub worker: Option<WorkerAccess>,
    /// How the running service ends waiting messages.
    pub(crate) stop: Stop,
    /// Stand-in sources for this crate's tests.
    #[cfg(test)]
    pub(crate) sources: Vec<Arc<dyn Source>>,
}

/// Says that the service is stopping.
#[derive(Clone, Debug)]
pub(crate) struct Stop(Arc<watch::Sender<bool>>);

impl Default for Stop {
    fn default() -> Self {
        Self(Arc::new(watch::Sender::new(false)))
    }
}

impl Stop {
    /// Ends every waiting message with "restarting", and each later one.
    pub(crate) fn stop(&self) {
        self.0.send_replace(true);
    }

    async fn stopped(&self) {
        // The sender lives as long as `self`, so this waits for a stop.
        let _ = self.0.subscribe().wait_for(|stopped| *stopped).await;
    }
}

#[derive(Debug)]
struct Chat {
    open_to_members: bool,
    sources: Vec<Arc<dyn Source>>,
    limits: Limits,
    stop: Stop,
    connect: Connect,
}

impl Chat {
    fn new(config: ChatConfig, auth: Auth) -> Self {
        let openrouter = config.key_secret.and_then(|secret| {
            OpenRouter::new(auth.clone(), secret, config.openrouter_stand_in)
                .inspect_err(|error| eprintln!("chat: connecting OpenRouter is off: {error}"))
                .ok()
                .map(Arc::new)
        });
        let mut sources: Vec<Arc<dyn Source>> = Vec::new();
        #[cfg(test)]
        sources.extend(config.sources);
        if config.recorded {
            sources.push(Arc::new(recorded::RecordedSource::new()));
        } else {
            if let Some(access) = config.worker {
                match worker::WorkerSource::new(access) {
                    Ok(source) => sources.push(Arc::new(source)),
                    Err(error) => eprintln!("chat: the subscription worker is off: {error}"),
                }
            }
            if let Some(openrouter) = &openrouter {
                sources.push(Arc::new(replies::OpenRouterSource(openrouter.clone())));
            }
        }
        Self {
            open_to_members: config.open_to_members,
            sources,
            limits: Limits::default(),
            connect: Connect::new(auth, openrouter),
            stop: config.stop,
        }
    }

    fn is_offered_to(&self, account: &CurrentAccount) -> bool {
        self.open_to_members || account.role == Role::Root
    }

    async fn state(&self, account: &CurrentAccount) -> ChatState {
        let offered = self.is_offered_to(account);
        let mut sources = Vec::new();
        if offered {
            for source in self.sources.iter().filter(|source| source.serves(account)) {
                sources.push(source.state(account).await);
            }
        }
        ChatState {
            version: Version,
            offered,
            sources,
        }
    }

    /// The account's source that was asked for, or its first. The recorded
    /// source stands in for any.
    fn source_for(
        &self,
        account: &CurrentAccount,
        requested: Option<RequestedSource>,
    ) -> Option<&Arc<dyn Source>> {
        self.sources.iter().find(|source| {
            source.serves(account)
                && matches!(
                    (requested, source.kind()),
                    (None, _)
                        | (_, Kind::Recorded)
                        | (Some(RequestedSource::Subscription), Kind::Subscription)
                        | (Some(RequestedSource::Openrouter), Kind::Openrouter)
                )
        })
    }

    async fn answer(
        &self,
        account: &CurrentAccount,
        request: Request,
        record: &mut Record,
    ) -> Result<ChatResponse, Failure> {
        if !self.is_offered_to(account) {
            return Err(ChatError::NotOffered.into());
        }
        let arrived = record.arrived;
        let body = timeout_at(
            arrived + MESSAGE_TIME,
            to_bytes(request.into_body(), REQUEST_BYTES),
        )
        .await
        .map_err(|_| ChatError::TimedOut)?
        .map_err(|error| {
            if error
                .source()
                .is_some_and(|cause| cause.is::<http_body_util::LengthLimitError>())
            {
                ChatError::TooLarge
            } else {
                ChatError::InvalidRequest
            }
        })?;
        let request = read_request(&body).map_err(|refusal| refusal.problem)?;
        let source = self
            .source_for(account, request.source)
            .ok_or(ChatError::NotConnected)?;
        record.source = Some(source.kind());
        let (_slot, end) = self.limits.admit(
            account.account_id,
            &request.message,
            request.retry.is_some(),
            arrived,
        )?;
        let answer = timeout_at(end, source.answer(account, &request))
            .await
            .map_err(|_| ChatError::TimedOut)??;
        if answer.reply.len() > REPLY_BYTES {
            return Err(ChatError::ReplyTooLarge.into());
        }
        Ok(ChatResponse::Reply {
            version: Version,
            source: source.kind(),
            reply: answer.reply,
            model: answer.model,
            cost: answer.cost,
        })
    }
}

/// The one log line of a message: who, which source, how long and how it ended.
/// It can hold nothing else, so no message, game or secret reaches a log. A
/// message dropped before it ends is still logged.
#[derive(Debug)]
struct Record {
    account: String,
    source: Option<Kind>,
    arrived: Instant,
    result: Option<Result<(), ChatError>>,
}

/// A contract name as it is written in a message.
fn name(value: impl serde::Serialize) -> String {
    serde_json::to_value(value)
        .ok()
        .and_then(|value| value.as_str().map(str::to_owned))
        .unwrap_or_default()
}

impl Drop for Record {
    fn drop(&mut self) {
        let source = self.source.map_or_else(|| "none".into(), name);
        let result = match self.result {
            Some(Ok(())) => "reply".into(),
            Some(Err(error)) => name(error),
            None if thread::panicking() => "panicked".into(),
            None => "cancelled".into(),
        };
        eprintln!(
            "chat: account={} source={source} ms={} result={result}",
            self.account,
            self.arrived.elapsed().as_millis(),
        );
    }
}

pub(crate) fn routes<S: Clone + Send + Sync + 'static>(
    config: ChatConfig,
    auth: Auth,
) -> Router<S> {
    Router::new()
        .route(
            PATH,
            get(state).post(send).fallback(admin::get_or_post_only),
        )
        .merge(connect::routes())
        .merge(choice::routes())
        .route_layer(Extension(Arc::new(Chat::new(config, auth))))
}

async fn state(
    Extension(chat): Extension<Arc<Chat>>,
    Extension(account): Extension<CurrentAccount>,
) -> Response {
    tokio::select! {
        biased;
        () = chat.stop.stopped() => refused(ChatError::Restarting.into()),
        state = chat.state(&account) => no_store(Json(state).into_response()),
    }
}

/// Dropping this future, as when the browser leaves, cancels the message and
/// frees its slots.
async fn send(
    Extension(chat): Extension<Arc<Chat>>,
    Extension(account): Extension<CurrentAccount>,
    request: Request,
) -> Response {
    let mut record = Record {
        account: account.username.clone(),
        source: None,
        arrived: Instant::now(),
        result: None,
    };
    let outcome = tokio::select! {
        biased;
        () = chat.stop.stopped() => Err(ChatError::Restarting.into()),
        outcome = chat.answer(&account, request, &mut record) => outcome,
    };
    record.result = Some(
        outcome
            .as_ref()
            .map(|_| ())
            .map_err(|failure| failure.error),
    );
    match outcome {
        Ok(reply) => no_store(Json(reply).into_response()),
        Err(failure) => refused(failure),
    }
}

fn no_store(mut response: Response) -> Response {
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn status(error: ChatError) -> StatusCode {
    match error {
        ChatError::InvalidRequest | ChatError::MessageTooLong => StatusCode::BAD_REQUEST,
        ChatError::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
        ChatError::NotOffered => StatusCode::FORBIDDEN,
        ChatError::RateLimited | ChatError::DailyLimit => StatusCode::TOO_MANY_REQUESTS,
        ChatError::AlreadyAnswering | ChatError::NotConnected => StatusCode::CONFLICT,
        _ => StatusCode::SERVICE_UNAVAILABLE,
    }
}

fn refused(failure: Failure) -> Response {
    let mut response = no_store(
        (
            status(failure.error),
            Json(ChatResponse::Error {
                version: Version,
                error: failure.error,
                resets_at: failure.resets_at,
            }),
        )
            .into_response(),
    );
    if let Some(seconds) = failure.retry_after {
        response.headers_mut().insert(RETRY_AFTER, seconds.into());
    }
    response
}
