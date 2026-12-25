//! Recorded replies, for tests and local previews only. The service refuses to
//! start with it when a release is configured.

use super::source::{Answer, Failure, Source, SourceFuture};
use crate::auth::CurrentAccount;
use emotiona_contract::chat::{ChatRequest, RecordedState, Source as Kind, SourceState};
use serde::Deserialize;
use serde_json::Value;

const RECORDED: &str = include_str!("recorded.json");

#[derive(Debug, Deserialize)]
struct Recording {
    fallback: Value,
    messages: Vec<Recorded>,
}

#[derive(Debug, Deserialize)]
struct Recorded {
    message: String,
    /// An object is sent as JSON, a string as it stands.
    reply: Value,
}

#[derive(Debug)]
pub(super) struct RecordedSource(Recording);

impl RecordedSource {
    pub(super) fn new() -> Self {
        Self(serde_json::from_str(RECORDED).expect("the recorded replies are JSON"))
    }

    fn reply_to(&self, message: &str) -> String {
        let message = message.trim();
        let reply = self
            .0
            .messages
            .iter()
            .find(|recorded| recorded.message.eq_ignore_ascii_case(message))
            .map_or(&self.0.fallback, |recorded| &recorded.reply);
        match reply {
            Value::String(text) => text.clone(),
            object => object.to_string(),
        }
    }
}

impl Source for RecordedSource {
    fn kind(&self) -> Kind {
        Kind::Recorded
    }

    fn serves(&self, _account: &CurrentAccount) -> bool {
        true
    }

    fn state<'a>(&'a self, _account: &'a CurrentAccount) -> SourceFuture<'a, SourceState> {
        Box::pin(async {
            SourceState::Recorded {
                state: RecordedState::Ready,
            }
        })
    }

    fn answer<'a>(
        &'a self,
        _account: &'a CurrentAccount,
        request: &'a ChatRequest,
    ) -> SourceFuture<'a, Result<Answer, Failure>> {
        Box::pin(async {
            Ok(Answer {
                reply: self.reply_to(&request.message),
                model: None,
                cost: None,
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Studio validates the contract's samples, so a recorded reply that is one
    /// of them, or shaped like one, is one Studio accepts.
    #[test]
    fn recorded_replies_are_the_contract_samples() {
        let samples: Vec<Value> = serde_json::from_str(include_str!(
            "../../../../../libs/emotiona/contract/chat/samples/replies.json"
        ))
        .unwrap();
        let accepted: Vec<&Value> = samples
            .iter()
            .filter(|sample| sample["problem"].is_null())
            .map(|sample| &sample["reply"])
            .collect();
        let source = RecordedSource::new();
        for recorded in &source.0.messages {
            if recorded.reply.is_object() {
                assert!(accepted.contains(&&recorded.reply), "{}", recorded.message);
            }
        }
        let fallback = &source.0.fallback["reply"];
        assert_eq!(fallback["kind"], "cant");
        assert!(
            accepted
                .iter()
                .any(|sample| sample["reply"]["kind"] == "cant"
                    && sample["reply"]["reason"] == fallback["reason"])
        );
    }
}
