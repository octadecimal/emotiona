//! What the service needs to reach OpenRouter for a member.

use super::{
    Stop,
    keys::{ApiKey, KeySecret, Keys},
    models::ModelList,
    outbound::Outbound,
};
use crate::Auth;
use axum::{
    body::Bytes,
    http::{
        Request,
        header::{CONTENT_TYPE, USER_AGENT},
    },
};
use http_body_util::Full;
use serde::Deserialize;
use serde_json::json;
use std::{io, time::Duration};
use tokio::time::timeout;

const ORIGIN: &str = "https://openrouter.ai";
/// How long OpenRouter has to answer an exchange, connecting included.
const EXCHANGE_TIME: Duration = Duration::from_secs(20);

/// The members' keys and the client to use them with. It exists only when the
/// service has a secret to keep keys with.
#[derive(Debug)]
pub(super) struct OpenRouter {
    pub(super) origin: String,
    pub(super) keys: Keys,
    pub(super) models: ModelList,
    pub(super) outbound: Outbound,
}

impl OpenRouter {
    pub(super) fn new(auth: Auth, secret: KeySecret, stand_in: Option<String>) -> io::Result<Self> {
        Ok(Self {
            origin: stand_in.unwrap_or_else(|| ORIGIN.into()),
            keys: Keys::new(auth, secret),
            models: ModelList::default(),
            outbound: Outbound::new(super::CONNECT_TIME)?,
        })
    }

    /// Exchanges a sign-in code for the member's key. An error is a cause for
    /// the log, and never holds what was sent or answered.
    pub(super) async fn exchange(
        &self,
        code: &str,
        verifier: &str,
        stop: &Stop,
    ) -> Result<ApiKey, String> {
        #[derive(Deserialize)]
        struct Answer {
            key: String,
        }
        let body = json!({
            "code": code,
            "code_verifier": verifier,
            "code_challenge_method": "S256",
        });
        let request = Request::post(format!("{}/api/v1/auth/keys", self.origin))
            .header(CONTENT_TYPE, "application/json")
            .header(USER_AGENT, "emotiona-api")
            .body(Full::new(Bytes::from(body.to_string())))
            .map_err(|_| "bad-address")?;
        let response = tokio::select! {
            () = stop.stopped() => return Err("restarting".into()),
            sent = timeout(EXCHANGE_TIME, self.outbound.send(request)) => sent
                .map_err(|_| "timed-out")?
                .map_err(|error| format!("{error:?}"))?,
        };
        if !response.status().is_success() {
            return Err(format!("status-{}", response.status().as_u16()));
        }
        serde_json::from_slice::<Answer>(response.body())
            .ok()
            .and_then(|answer| ApiKey::new(answer.key))
            .ok_or_else(|| "no-usable-key".into())
    }
}
