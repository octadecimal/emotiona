//! What a model source gives the chat routes. Each source lives in its own file
//! and is listed in [`super::Chat::new`].

use crate::auth::CurrentAccount;
use emotiona_contract::chat::{ChatError, ChatRequest, Source as Kind, SourceState};
use std::{fmt, future::Future, pin::Pin};

pub(crate) type SourceFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// The model's text as it came. Nothing here reads it; Studio judges it.
#[derive(Debug)]
pub(crate) struct Answer {
    pub(crate) reply: String,
    pub(crate) model: Option<String>,
    /// US dollars, as a decimal.
    pub(crate) cost: Option<String>,
}

/// Why a message got no reply.
#[derive(Debug)]
pub(crate) struct Failure {
    pub(crate) error: ChatError,
    /// When a daily limit ends, for the browser.
    pub(crate) resets_at: Option<String>,
    /// Seconds for the `Retry-After` header.
    pub(crate) retry_after: Option<u32>,
}

impl From<ChatError> for Failure {
    fn from(error: ChatError) -> Self {
        Self {
            error,
            resets_at: None,
            retry_after: None,
        }
    }
}

pub(crate) trait Source: fmt::Debug + Send + Sync {
    fn kind(&self) -> Kind;

    /// Whether this account has the source at all. Cheap: no I/O.
    fn serves(&self, account: &CurrentAccount) -> bool;

    /// The source's state for an account it serves. It bounds its own waiting.
    fn state<'a>(&'a self, account: &'a CurrentAccount) -> SourceFuture<'a, SourceState>;

    /// One reply to one message. The route ends the message by dropping this
    /// future, so dropping it must cancel the work and free what it holds.
    fn answer<'a>(
        &'a self,
        account: &'a CurrentAccount,
        request: &'a ChatRequest,
    ) -> SourceFuture<'a, Result<Answer, Failure>>;
}
