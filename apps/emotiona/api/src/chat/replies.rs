//! Replies through a member's own OpenRouter account.
//!
//! The request follows OpenRouter's documentation for
//! [structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs)
//! and [provider routing](https://openrouter.ai/docs/guides/routing/provider-selection),
//! and a refusal its [errors](https://openrouter.ai/docs/api_reference/errors-and-debugging)
//! and [limits](https://openrouter.ai/docs/api_reference/limits). It names one
//! model and no other to fall back to, and is never sent twice.

use super::{
    choice::Choice,
    keys::ApiKey,
    models::{Model, REPLY_TOKENS},
    openrouter::OpenRouter,
    outbound::OutboundError,
    source::{Answer, Failure, Source, SourceFuture},
};
use crate::{AuthError, auth::CurrentAccount};
use axum::{
    body::Bytes,
    http::{
        HeaderMap, HeaderName, HeaderValue, Request, Response,
        header::{AUTHORIZATION, CONTENT_TYPE, RETRY_AFTER, USER_AGENT},
    },
};
use emotiona_contract::chat::{
    ChatError, ChatRequest, INSTRUCTIONS, OpenRouterState, REPLY_SCHEMA, Source as Kind,
    SourceState, retry_wording,
};
use http_body_util::Full;
use serde::Serialize;
use serde_json::{Value, value::RawValue};
use std::{sync::Arc, time::Duration};
use tokio::time::timeout;

/// How long a model has to reply. With the time for the model list it stays
/// within the 75 seconds of a message.
const REPLY_TIME: Duration = Duration::from_secs(60);
/// OpenRouter limits its free models by the minute and by the day. A limit that
/// ends later than this is the day's. Our clock may be a little off.
const MINUTE_LIMIT_SECONDS: i64 = 120;
const DAY_LIMIT_SECONDS: i64 = 2 * 86_400;
/// How OpenRouter's message names those limits, in lower case.
const FREE_LIMIT: &str = "free-models-per-";
const DAILY_FREE_LIMIT: &str = "free-models-per-day";
/// When one of OpenRouter's own limits ends, in milliseconds.
const RATE_LIMIT_RESET: HeaderName = HeaderName::from_static("x-ratelimit-reset");

#[derive(Debug)]
pub(super) struct OpenRouterSource(pub(super) Arc<OpenRouter>);

#[derive(Serialize)]
struct Completion<'a> {
    model: &'a str,
    messages: [Message<'a>; 2],
    max_tokens: u64,
    response_format: Format<'a>,
    provider: Routing,
    plugins: [Plugin; 1],
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning: Option<Reasoning>,
}

#[derive(Serialize)]
struct Message<'a> {
    role: &'static str,
    content: &'a str,
}

#[derive(Serialize)]
struct Format<'a> {
    r#type: &'static str,
    json_schema: Schema<'a>,
}

#[derive(Serialize)]
struct Schema<'a> {
    name: &'static str,
    strict: bool,
    /// As it is written: a model fills in the fields in this order.
    schema: &'a RawValue,
}

/// Which of the model's providers may answer.
#[derive(Serialize)]
struct Routing {
    /// None that would ignore the reply format.
    require_parameters: bool,
    /// None that may store or train on a message.
    #[serde(skip_serializing_if = "Option::is_none")]
    data_collection: Option<&'static str>,
    max_price: MaxPrice,
}

/// The prices that Studio shows, which are one provider's. No dearer one may
/// answer.
#[derive(Serialize)]
struct MaxPrice {
    prompt: f64,
    completion: f64,
    request: f64,
}

impl MaxPrice {
    fn of(model: &Model) -> Self {
        // OpenRouter takes the price of a million tokens. Rounding keeps a
        // binary fraction from falling just below the provider's own price.
        let million = |price: f64| (price * 1e12).round() / 1e6;
        let [prompt, completion, request] = model.prices;
        Self {
            prompt: million(prompt),
            completion: million(completion),
            request,
        }
    }
}

/// One of OpenRouter's own additions to a request.
#[derive(Serialize)]
struct Plugin {
    id: &'static str,
    enabled: bool,
}

/// Models that think may do it for long by default, and a message has little
/// time.
#[derive(Serialize)]
struct Reasoning {
    effort: &'static str,
}

/// The request as the model gets it: with our words for a retry's reason.
fn content(request: &ChatRequest) -> serde_json::Result<String> {
    let mut content = serde_json::to_value(request)?;
    content["retry"] = request
        .retry
        .map_or(Value::Null, |reason| retry_wording(reason).into());
    Ok(content.to_string())
}

fn body(request: &ChatRequest, model: &Model, private: bool) -> serde_json::Result<Vec<u8>> {
    serde_json::to_vec(&Completion {
        model: &model.id,
        messages: [
            Message {
                role: "system",
                content: INSTRUCTIONS,
            },
            Message {
                role: "user",
                content: &content(request)?,
            },
        ],
        max_tokens: REPLY_TOKENS,
        response_format: Format {
            r#type: "json_schema",
            json_schema: Schema {
                name: "reply",
                strict: true,
                schema: serde_json::from_str(REPLY_SCHEMA)?,
            },
        },
        provider: Routing {
            require_parameters: true,
            data_collection: private.then_some("deny"),
            max_price: MaxPrice::of(model),
        },
        // A search costs extra, and an account can have it on for every request.
        plugins: [Plugin {
            id: "web",
            enabled: false,
        }],
        reasoning: model.thinks_briefly.then_some(Reasoning { effort: "low" }),
    })
}

/// Why OpenRouter gave no reply.
#[derive(Debug)]
enum Refusal {
    Known(Failure),
    /// It refused the model or what was asked of it, which is this error unless
    /// the model is no longer listed.
    Model(ChatError),
}

impl From<ChatError> for Refusal {
    fn from(error: ChatError) -> Self {
        Self::Known(error.into())
    }
}

/// What the meaning of a refusal depends on beside OpenRouter's answer.
struct Asked {
    free: bool,
    private: bool,
    /// The time of the answer.
    now: i64,
}

/// A time as the contract writes it, such as `2026-12-26T00:00:00Z`. Years are
/// counted from March here, so that a leap day comes last.
fn utc(seconds: i64) -> String {
    let (days, time) = (seconds.div_euclid(86_400), seconds.rem_euclid(86_400));
    let days = days + 719_468;
    let (era, day) = (days.div_euclid(146_097), days.rem_euclid(146_097));
    let year = (day - day / 1460 + day / 36_524 - day / 146_096) / 365;
    let day = day - (365 * year + year / 4 - year / 100);
    let month = (5 * day + 2) / 153;
    let date = day - (153 * month + 2) / 5 + 1;
    let (month, next) = if month < 10 {
        (month + 3, 0)
    } else {
        (month - 9, 1)
    };
    format!(
        "{:04}-{month:02}-{date:02}T{:02}:{:02}:{:02}Z",
        era * 400 + year + next,
        time / 3600,
        time / 60 % 60,
        time % 60
    )
}

fn number(headers: &HeaderMap, name: HeaderName) -> Option<i64> {
    headers.get(name)?.to_str().ok()?.parse().ok()
}

/// Seconds until one of OpenRouter's own limits ends. A provider's limit has no
/// such header.
fn limit_ends_in(headers: &HeaderMap, now: i64) -> Option<i64> {
    let reset = number(headers, RATE_LIMIT_RESET)?;
    Some(reset.div_euclid(1000).saturating_sub(now)).filter(|wait| *wait > 0)
}

/// OpenRouter's headers about a limit. A refusal can carry them in its body
/// instead.
fn limit_headers(headers: &HeaderMap, error: &Value) -> HeaderMap {
    let mut found = HeaderMap::new();
    let inside = error["metadata"]["headers"].as_object();
    for name in [RETRY_AFTER, RATE_LIMIT_RESET] {
        let given = headers.get(&name).cloned().or_else(|| {
            let mut inside = inside?.iter();
            let (_, value) = inside.find(|(key, _)| key.eq_ignore_ascii_case(name.as_str()))?;
            let text = value
                .as_str()
                .map_or_else(|| value.to_string(), str::to_owned);
            HeaderValue::from_str(&text).ok()
        });
        if let Some(value) = given {
            found.insert(name, value);
        }
    }
    found
}

/// A state that passes by itself, with how long OpenRouter says to wait.
fn busy(headers: &HeaderMap, now: i64) -> Refusal {
    let wait = number(headers, RETRY_AFTER)
        .filter(|wait| *wait > 0)
        .or_else(|| limit_ends_in(headers, now));
    Refusal::Known(Failure {
        retry_after: wait.and_then(|wait| u32::try_from(wait).ok()),
        ..ChatError::ModelBusy.into()
    })
}

/// Too many requests, of which only a free model's daily limit lasts. OpenRouter
/// mostly names the limit in `words`, and otherwise its end tells.
fn too_many(words: &str, headers: &HeaderMap, asked: &Asked) -> Refusal {
    let wait = limit_ends_in(headers, asked.now).filter(|wait| *wait <= DAY_LIMIT_SECONDS);
    let daily = if words.contains(FREE_LIMIT) {
        words.contains(DAILY_FREE_LIMIT)
    } else {
        asked.free && wait.is_some_and(|wait| wait >= MINUTE_LIMIT_SECONDS)
    };
    if !daily {
        return busy(headers, asked.now);
    }
    Refusal::Known(Failure {
        resets_at: wait.map(|wait| utc(asked.now + wait)),
        ..ChatError::DailyLimit.into()
    })
}

/// What a refusal means to the member. `code` is the status, or the code in the
/// body when the status was that of a reply.
fn refusal(code: u16, error: &Value, headers: &HeaderMap, asked: &Asked) -> Refusal {
    let text = |value: &Value| value.as_str().unwrap_or_default().to_ascii_lowercase();
    let kind = text(&error["metadata"]["error_type"]);
    let limit = text(&error["metadata"]["limit_source"]);
    let words = text(&error["message"]);
    // The account's own privacy settings at OpenRouter can rule out all
    // providers too.
    let no_provider = if asked.private || words.contains("data policy") {
        ChatError::NoPrivateProvider
    } else {
        ChatError::FormatUnsupported
    };
    match code {
        401 => ChatError::KeyRejected.into(),
        // Earlier costs still settle.
        402 if limit == "openrouter_in_flight_budget" => busy(headers, asked.now),
        402 => ChatError::NoCredit.into(),
        403 if limit == "openrouter_key_limit" || limit.ends_with("_budget") => {
            ChatError::NoCredit.into()
        }
        404 => Refusal::Model(no_provider),
        503 if words.contains("routing requirements") => Refusal::Model(no_provider),
        413 => ChatError::TooLarge.into(),
        400 if kind == "context_length_exceeded" => ChatError::TooLarge.into(),
        400 | 422 => Refusal::Model(ChatError::FormatUnsupported),
        408 | 504 | 524 => ChatError::TimedOut.into(),
        429 => too_many(&words, headers, asked),
        529 => busy(headers, asked.now),
        503 if kind == "provider_overloaded" || headers.contains_key(RETRY_AFTER) => {
            busy(headers, asked.now)
        }
        // Such as a filter or a guardrail of the account.
        400..=499 => ChatError::Failed.into(),
        _ => ChatError::Outage.into(),
    }
}

/// Reads OpenRouter's answer. The model's text is passed on as it came, an empty
/// one too, because Studio alone judges a reply. The cost is what OpenRouter
/// says it charged.
fn read(response: &Response<Bytes>, model: &Model, asked: &Asked) -> Result<Answer, Refusal> {
    let status = response.status();
    let body: Value = serde_json::from_slice(response.body()).unwrap_or_default();
    let choice = &body["choices"][0];
    // A refusal can come under the status of a reply, and beside part of one.
    let error = [&body["error"], &choice["error"]]
        .into_iter()
        .find(|error| !error.is_null());
    if status.is_success() && error.is_none() && choice.is_object() {
        let text = choice["message"]["content"].as_str();
        let cost = body["usage"]["cost"].as_f64();
        return Ok(Answer {
            reply: text.unwrap_or_default().to_owned(),
            model: Some(model.id.clone()),
            cost: cost
                .filter(|cost| *cost >= 0.0)
                .map(|cost| cost.to_string()),
        });
    }
    let error = error.unwrap_or(&Value::Null);
    let code = if status.is_success() {
        let code = error["code"].as_u64();
        code.and_then(|code| u16::try_from(code).ok()).unwrap_or(0)
    } else {
        status.as_u16()
    };
    // Only the number: the words are not ours and could repeat a message.
    eprintln!("chat: openrouter refused a message: code={code}");
    let headers = limit_headers(response.headers(), error);
    Err(refusal(code, error, &headers, asked))
}

impl OpenRouterSource {
    /// The account's own key and settings. The id is the session's, so nothing a
    /// request says can reach another account's key.
    async fn account(&self, account_id: i64) -> Result<(ApiKey, Choice), ChatError> {
        let openrouter = self.0.clone();
        let load = move || -> Result<_, AuthError> {
            let Some(key) = openrouter.keys.load(account_id)? else {
                return Ok(None);
            };
            let choice = Choice::load(openrouter.keys.auth(), account_id)?;
            Ok(Some((key, choice)))
        };
        match tokio::task::spawn_blocking(load).await {
            Ok(Ok(account)) => account.ok_or(ChatError::NotConnected),
            Ok(Err(error)) => {
                eprintln!("chat: reading an OpenRouter account failed: {error}");
                Err(ChatError::Failed)
            }
            Err(_) => Err(ChatError::Failed),
        }
    }

    async fn ask(&self, account_id: i64, request: &ChatRequest) -> Result<Answer, Failure> {
        // Without a key there is no need to wait for the list.
        self.account(account_id).await?;
        let models = self.0.models(false).await?;
        // Read last: the account can change while the list is on its way.
        let (key, choice) = self.account(account_id).await?;
        let model = models.pick(choice.model.as_deref())?;
        let body = body(request, model, choice.private_only).map_err(|_| ChatError::Failed)?;
        let request = Request::post(format!("{}/api/v1/chat/completions", self.0.origin))
            .header(AUTHORIZATION, key.authorization())
            .header(CONTENT_TYPE, "application/json")
            .header(USER_AGENT, "emotiona-api")
            .body(Full::new(Bytes::from(body)))
            .map_err(|_| ChatError::Failed)?;
        let response = timeout(REPLY_TIME, self.0.outbound.send(request))
            .await
            .map_err(|_| ChatError::TimedOut)?
            .map_err(|error| match error {
                OutboundError::Unreachable | OutboundError::Broken => ChatError::Outage,
                OutboundError::ReplyTooLarge => ChatError::ReplyTooLarge,
            })?;
        let asked = Asked {
            free: model.free,
            private: choice.private_only,
            now: self.0.keys.auth().now_secs(),
        };
        match read(&response, model, &asked) {
            Ok(answer) => Ok(answer),
            Err(Refusal::Known(failure)) => Err(failure),
            Err(Refusal::Model(error)) => {
                let now = self.0.models(true).await?;
                Err(now.pick(Some(&model.id)).err().unwrap_or(error).into())
            }
        }
    }
}

impl Source for OpenRouterSource {
    fn kind(&self) -> Kind {
        Kind::Openrouter
    }

    fn serves(&self, _account: &CurrentAccount) -> bool {
        true
    }

    fn state<'a>(&'a self, account: &'a CurrentAccount) -> SourceFuture<'a, SourceState> {
        Box::pin(async {
            let state = match self.account(account.account_id).await {
                Ok(_) => OpenRouterState::Ready,
                Err(_) => OpenRouterState::NotConnected,
            };
            SourceState::OpenRouter { state }
        })
    }

    /// Dropping this closes the connection.
    fn answer<'a>(
        &'a self,
        account: &'a CurrentAccount,
        request: &'a ChatRequest,
    ) -> SourceFuture<'a, Result<Answer, Failure>> {
        Box::pin(self.ask(account.account_id, request))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_time_is_written_as_the_contract_writes_it() {
        for (seconds, text) in [
            (0, "1970-01-01T00:00:00Z"),
            (951_782_399, "2000-02-28T23:59:59Z"),
            (951_782_400, "2000-02-29T00:00:00Z"),
            (951_868_800, "2000-03-01T00:00:00Z"),
            (1_798_243_200, "2026-12-26T00:00:00Z"),
            (1_798_761_599, "2026-12-31T23:59:59Z"),
            (1_798_761_600, "2027-01-01T00:00:00Z"),
            (4_107_542_400, "2100-03-01T00:00:00Z"),
        ] {
            assert_eq!(utc(seconds), text);
        }
    }
}
