//! The owner's subscription worker on the owner's PC. Only the root account has
//! this source, whoever else is offered the chat.

use super::{
    outbound::{Outbound, OutboundError},
    source::{Answer, Failure, Source, SourceFuture},
};
use crate::{Role, auth::CurrentAccount};
use axum::{
    body::Bytes,
    http::{
        HeaderValue, Method, Request, StatusCode,
        header::{AUTHORIZATION, CONNECTION, CONTENT_TYPE},
    },
};
use emotiona_contract::chat::{
    CHAT_VERSION, ChatError, ChatRequest, Source as Kind, SourceState, WorkerFailure, WorkerHealth,
    WorkerMessage, WorkerState, worker_version,
};
use http_body_util::Full;
use std::{
    io,
    net::{IpAddr, SocketAddr},
    time::Duration,
};
use tokio::time::timeout;

/// How long the worker has to say how it is, connecting included.
const STATE_TIME: Duration = Duration::from_secs(5);
const SECRET_CHARACTERS: usize = 32;

/// Where the worker is, and the secret it shares with this service.
#[derive(Clone, Debug)]
pub struct WorkerAccess {
    address: SocketAddr,
    /// `Bearer` and the secret, marked so that it is never printed.
    authorization: HeaderValue,
}

/// Plain HTTP carries the secret, so it goes no further than this machine or
/// the tailnet, which encrypts it.
fn is_private(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(v4) => {
            let [first, second, ..] = v4.octets();
            v4.is_loopback() || first == 100 && second & 0b1100_0000 == 64
        }
        IpAddr::V6(v6) => v6.is_loopback() || v6.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0],
    }
}

impl WorkerAccess {
    /// Reads `EMOTIONA_CHAT_WORKER_URL` and `EMOTIONA_CHAT_WORKER_SECRET`. The
    /// error names the setting and never repeats its value.
    pub fn parse(url: &str, secret: &str) -> Result<Self, String> {
        let address = url
            .strip_prefix("http://")
            .and_then(|address| address.parse::<SocketAddr>().ok())
            .filter(|address| is_private(address.ip()))
            .ok_or(
                "invalid EMOTIONA_CHAT_WORKER_URL: expected http:// with a local or tailnet \
                 address and a port",
            )?;
        let mut authorization = Some(secret)
            .filter(|secret| {
                secret.len() >= SECRET_CHARACTERS
                    && secret.bytes().all(|byte| byte.is_ascii_graphic())
            })
            .and_then(|secret| HeaderValue::from_str(&format!("Bearer {secret}")).ok())
            .ok_or(
                "invalid EMOTIONA_CHAT_WORKER_SECRET: expected at least 32 characters without \
                 spaces",
            )?;
        authorization.set_sensitive(true);
        Ok(Self {
            address,
            authorization,
        })
    }
}

#[derive(Debug)]
pub(super) struct WorkerSource {
    access: WorkerAccess,
    outbound: Outbound,
}

impl WorkerSource {
    pub(super) fn new(access: WorkerAccess) -> io::Result<Self> {
        Ok(Self {
            access,
            outbound: Outbound::new(super::CONNECT_TIME)?,
        })
    }

    /// Asks the worker and reads its answer, whatever its status.
    async fn ask(
        &self,
        method: Method,
        path: &str,
        body: Vec<u8>,
    ) -> Result<WorkerMessage, ChatError> {
        let request = Request::builder()
            .method(method)
            .uri(format!("http://{}{path}", self.access.address))
            .header(AUTHORIZATION, self.access.authorization.clone())
            .header(CONTENT_TYPE, "application/json")
            // A kept connection to a worker that restarted would look broken.
            .header(CONNECTION, "close")
            .body(Full::new(Bytes::from(body)))
            .map_err(|_| ChatError::Failed)?;
        let response = self
            .outbound
            .send(request)
            .await
            .map_err(|error| match error {
                // It is off, or was stopped during the message.
                OutboundError::Unreachable | OutboundError::Broken => ChatError::Off,
                OutboundError::ReplyTooLarge => ChatError::ReplyTooLarge,
            })?;
        if response.status() == StatusCode::UNAUTHORIZED {
            eprintln!("chat: the worker refused EMOTIONA_CHAT_WORKER_SECRET");
            return Err(ChatError::Failed);
        }
        serde_json::from_slice(response.body()).map_err(|_| match worker_version(response.body()) {
            Some(version) if version < CHAT_VERSION => ChatError::TooOld,
            _ => ChatError::Failed,
        })
    }
}

impl Source for WorkerSource {
    fn kind(&self) -> Kind {
        Kind::Subscription
    }

    fn serves(&self, account: &CurrentAccount) -> bool {
        account.role == Role::Root
    }

    fn state<'a>(&'a self, _account: &'a CurrentAccount) -> SourceFuture<'a, SourceState> {
        Box::pin(async {
            let asked = self.ask(Method::GET, "/v1/state", Vec::new());
            let state = match timeout(STATE_TIME, asked).await {
                Err(_) => WorkerState::Slow,
                Ok(Ok(WorkerMessage::State { state, .. })) => match state {
                    WorkerHealth::Ready => WorkerState::Ready,
                    WorkerHealth::Busy => WorkerState::Busy,
                    WorkerHealth::Failed => WorkerState::Failed,
                    WorkerHealth::OutOfQuota => WorkerState::OutOfQuota,
                    WorkerHealth::UntestedVersion => WorkerState::UntestedVersion,
                },
                Ok(Err(ChatError::Off)) => WorkerState::Off,
                Ok(Err(ChatError::TooOld)) => WorkerState::TooOld,
                Ok(_) => WorkerState::Failed,
            };
            SourceState::Subscription { state }
        })
    }

    /// Dropping this closes the connection, which cancels the message there.
    fn answer<'a>(
        &'a self,
        _account: &'a CurrentAccount,
        request: &'a ChatRequest,
    ) -> SourceFuture<'a, Result<Answer, Failure>> {
        Box::pin(async {
            let body = serde_json::to_vec(request).map_err(|_| ChatError::Failed)?;
            match self.ask(Method::POST, "/v1/message", body).await? {
                WorkerMessage::Reply { reply, model, .. } => Ok(Answer {
                    reply,
                    model,
                    cost: None,
                }),
                WorkerMessage::Error { error, .. } => Err(match error {
                    WorkerFailure::Busy => ChatError::Busy,
                    WorkerFailure::Slow => ChatError::Slow,
                    WorkerFailure::Failed => ChatError::Failed,
                    WorkerFailure::OutOfQuota => ChatError::OutOfQuota,
                    WorkerFailure::UntestedVersion => ChatError::UntestedVersion,
                }
                .into()),
                WorkerMessage::State { .. } => Err(ChatError::Failed.into()),
            }
        })
    }
}
