//! OpenRouter's live model list, and which of its models can answer.
//!
//! Only the default is named here. The list is public, so it is asked for without
//! a key:
//! <https://openrouter.ai/docs/guides/overview/models>.

use super::openrouter::OpenRouter;
use axum::{
    body::Bytes,
    http::{Request, header::USER_AGENT},
};
use emotiona_contract::chat::{ChatError, INSTRUCTIONS, REPLY_SCHEMA, REQUEST_BYTES};
use http_body_util::Full;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{cmp::Reverse, sync::Arc, time::Duration};
use tokio::{
    sync::Mutex,
    time::{Instant, timeout},
};

/// Who answers an account that chose no model. It is paid from the account's own
/// credit, about a tenth of a cent a message, and did far better in the chat's
/// evaluation than the free models.
const DEFAULT_MODEL: &str = "openai/gpt-6.1-terra";
/// The most a model may write for one reply, its thinking included. It caps
/// what a runaway reply can cost the member.
pub(super) const REPLY_TOKENS: u64 = 16_384;
/// How long OpenRouter has to send the list, waiting for a turn included.
const LIST_TIME: Duration = Duration::from_secs(10);
/// How long a list serves everyone.
const FRESH: Duration = Duration::from_secs(300);
/// The list is about 1 MB today.
const LIST_BYTES: usize = 4 * 1024 * 1024;
/// Free entries have this ending, and no paid provider ever answers for one:
/// <https://openrouter.ai/docs/guides/routing/model-variants/free>.
const FREE: &str = ":free";
/// What a request needs its model to take.
const NEEDED: [&str; 2] = ["structured_outputs", "max_tokens"];
/// The parts of a price that no message can cause: it has no picture or sound,
/// turns the web search off and asks for no hour-long cache. A discount only
/// lowers the rest.
const NOT_CAUSED: [&str; 9] = [
    "image",
    "image_token",
    "image_output",
    "audio",
    "audio_output",
    "input_audio_cache",
    "web_search",
    "input_cache_write_1h",
    "discount",
];
/// When a price of `overrides` applies.
const FROM_TOKEN: [&str; 2] = ["min_prompt_tokens", "min_unit_index"];
const AT_TIME: [&str; 3] = ["utc_start", "utc_end", "utc_days"];

/// A model that can answer, as Studio shows it. Prices are US dollars, as
/// decimals: the most that one token in, one token out and one request can cost.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Model {
    pub(super) id: String,
    name: String,
    pub(super) free: bool,
    prompt_price: String,
    completion_price: String,
    request_price: String,
    /// The same three as numbers.
    #[serde(skip)]
    pub(super) prices: [f64; 3],
    /// Whether it can be asked to think briefly.
    #[serde(skip)]
    pub(super) thinks_briefly: bool,
    #[serde(skip)]
    created: i64,
}

#[derive(Debug, Default)]
pub(super) struct Models {
    /// The models that can answer, the newest first.
    pub(super) fit: Vec<Model>,
    /// The models that are listed and can't answer.
    unfit: Vec<String>,
}

/// One entry of OpenRouter's list, as far as it is read.
#[derive(Deserialize)]
struct Entry {
    id: String,
    name: String,
    created: i64,
    context_length: Option<u64>,
    architecture: Architecture,
    pricing: Map<String, Value>,
    top_provider: Provider,
    supported_parameters: Vec<String>,
    endpoints: Option<Vec<String>>,
    reasoning: Option<Reasoning>,
}

#[derive(Deserialize)]
struct Architecture {
    input_modalities: Vec<String>,
    output_modalities: Vec<String>,
    tokenizer: Option<String>,
}

#[derive(Deserialize)]
struct Provider {
    max_completion_tokens: Option<u64>,
}

#[derive(Deserialize)]
struct Reasoning {
    supported_efforts: Option<Vec<String>>,
}

/// How much the service adds to each message: the instructions and the reply
/// format.
pub(super) fn added_characters() -> usize {
    let format = REPLY_SCHEMA.chars().filter(|c| !c.is_whitespace());
    INSTRUCTIONS.chars().count() + format.count()
}

/// A price. A router's is -1, for "it depends", which is none.
fn price(value: &Value) -> Option<f64> {
    let price: f64 = value.as_str()?.parse().ok()?;
    (price.is_finite() && price >= 0.0).then_some(price)
}

/// The most tokens a message can have. One is at least one byte, so counting
/// bytes is safe.
fn largest_message() -> u64 {
    (REQUEST_BYTES + added_characters()) as u64
}

/// The most that one token in, one token out and one request can cost, whatever
/// the time and the size of a message. None when a part of the
/// [price](https://openrouter.ai/docs/guides/overview/models) isn't understood.
fn most(pricing: &Map<String, Value>) -> Option<[f64; 3]> {
    if !pricing.contains_key("prompt") || !pricing.contains_key("completion") {
        return None;
    }
    let overrides: Vec<Map<String, Value>> = match pricing.get("overrides") {
        Some(overrides) => Deserialize::deserialize(overrides).ok()?,
        None => Vec::new(),
    };
    let out_of_reach = |prices: &&Map<String, Value>| {
        let from = FROM_TOKEN
            .iter()
            .filter_map(|name| prices.get(*name)?.as_u64());
        from.max().is_some_and(|from| from >= largest_message())
    };
    let mut most = [0.0_f64; 3];
    for (name, value) in overrides
        .iter()
        .filter(|prices| !out_of_reach(prices))
        .flatten()
        .chain(pricing)
    {
        let part = match name.as_str() {
            // Some providers cache a prompt without being asked.
            "prompt" | "input_cache_read" | "input_cache_write" => &mut most[0],
            // Thinking counts as output, at its own price if it has one.
            "completion" | "internal_reasoning" => &mut most[1],
            "request" => &mut most[2],
            "overrides" => continue,
            name if NOT_CAUSED.contains(&name) => continue,
            name if FROM_TOKEN.contains(&name) || AT_TIME.contains(&name) => continue,
            _ if price(value) == Some(0.0) => continue,
            _ => return None,
        };
        *part = part.max(price(value)?);
    }
    Some(most)
}

impl Entry {
    /// Room for the largest message and its reply.
    fn has_room(&self) -> bool {
        let most = self.top_provider.max_completion_tokens;
        self.context_length
            .is_some_and(|room| room >= largest_message() + REPLY_TOKENS)
            && most.is_none_or(|most| most >= REPLY_TOKENS)
    }

    /// Whether it may search the web unasked, for a price of its own.
    fn sells_searches(&self) -> bool {
        let search = self.pricing.get("web_search");
        search.is_some_and(|search| price(search) != Some(0.0))
            && self
                .supported_parameters
                .iter()
                .any(|name| name == "web_search_options")
    }

    /// A router answers with a model of its own choice, so it never fits.
    fn can_answer(&self) -> bool {
        let has = |list: &[String], name: &str| list.iter().any(|given| given == name);
        has(&self.architecture.input_modalities, "text")
            && self.architecture.output_modalities == ["text"]
            && self.architecture.tokenizer.as_deref() != Some("Router")
            && self
                .endpoints
                .as_ref()
                .is_none_or(|paths| has(paths, "/api/v1/chat/completions"))
            && NEEDED
                .iter()
                .all(|name| has(&self.supported_parameters, name))
            && self.has_room()
            && !self.sells_searches()
    }

    /// The model, or the id of one that can't answer.
    fn into_model(self) -> Result<Model, String> {
        let Some(prices) = most(&self.pricing) else {
            return Err(self.id);
        };
        if !self.can_answer() {
            return Err(self.id);
        }
        let [prompt, completion, request] = prices;
        Ok(Model {
            prices,
            free: self.id.ends_with(FREE)
                && self.pricing.values().all(|value| price(value) == Some(0.0)),
            thinks_briefly: self
                .reasoning
                .and_then(|reasoning| reasoning.supported_efforts)
                .is_some_and(|efforts| efforts.iter().any(|effort| effort == "low")),
            id: self.id,
            name: self.name,
            // Rust writes these without an exponent.
            prompt_price: prompt.to_string(),
            completion_price: completion.to_string(),
            request_price: request.to_string(),
            created: self.created,
        })
    }
}

impl Models {
    /// Reads OpenRouter's list. An entry of another shape is left out.
    fn read(list: &[u8]) -> Option<Self> {
        #[derive(Deserialize)]
        struct List {
            data: Vec<Value>,
        }
        let list: List = serde_json::from_slice(list).ok()?;
        let mut models = Self::default();
        for entry in list.data {
            match Entry::deserialize(entry).map(Entry::into_model) {
                Ok(Ok(model)) => models.fit.push(model),
                Ok(Err(id)) => models.unfit.push(id),
                Err(_) => {}
            }
        }
        models.fit.sort_by_key(|model| Reverse(model.created));
        Some(models)
    }

    /// The model named above, or the newest free one while that can't answer.
    pub(super) fn default_model(&self) -> Option<&Model> {
        let named = self.fit.iter().find(|model| model.id == DEFAULT_MODEL);
        named.or_else(|| self.fit.iter().find(|model| model.free))
    }

    /// The model that was chosen, or the default. Nothing stands in for a
    /// choice.
    pub(super) fn pick(&self, choice: Option<&str>) -> Result<&Model, ChatError> {
        let Some(id) = choice else {
            return self.default_model().ok_or(ChatError::NoFreeModel);
        };
        let chosen = self.fit.iter().find(|model| model.id == id);
        chosen.ok_or(if self.unfit.iter().any(|unfit| unfit == id) {
            ChatError::FormatUnsupported
        } else {
            ChatError::ModelGone
        })
    }
}

/// The latest list. Whoever asks while it is being read waits for it.
#[derive(Debug, Default)]
pub(super) struct ModelList(Mutex<Option<(Instant, Arc<Models>)>>);

impl OpenRouter {
    /// The list, at most five minutes old, or a new one when `now`.
    pub(super) async fn models(&self, now: bool) -> Result<Arc<Models>, ChatError> {
        timeout(LIST_TIME, async {
            let mut latest = self.models.0.lock().await;
            if let Some((read, models)) = &*latest
                && !now
                && read.elapsed() < FRESH
            {
                return Ok(models.clone());
            }
            let request = Request::get(format!("{}/api/v1/models", self.origin))
                .header(USER_AGENT, "emotiona-api")
                .body(Full::<Bytes>::default())
                .map_err(|_| ChatError::Failed)?;
            let response = self.outbound.send_within(request, LIST_BYTES).await;
            let models = response
                .ok()
                .filter(|response| response.status().is_success())
                .and_then(|response| Models::read(response.body()))
                .map(Arc::new)
                .ok_or(ChatError::Outage)?;
            *latest = Some((Instant::now(), models.clone()));
            Ok(models)
        })
        .await
        .unwrap_or(Err(ChatError::Outage))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A free model that fits.
    fn entry() -> Value {
        json!({
            "id": "vendor/model:free", "name": "Model", "created": 10,
            "context_length": 200_000,
            "architecture": {
                "input_modalities": ["text", "image"], "output_modalities": ["text"],
                "tokenizer": "Other"
            },
            "pricing": {"prompt": "0", "completion": "0"},
            "top_provider": {"max_completion_tokens": 16_384},
            "supported_parameters": ["max_tokens", "structured_outputs"],
            "endpoints": ["/api/v1/chat/completions"]
        })
    }

    fn with(path: &str, value: Value) -> Value {
        let mut entry = entry();
        *entry.pointer_mut(path).unwrap() = value;
        entry
    }

    fn read(entries: &[Value]) -> Models {
        Models::read(json!({ "data": entries }).to_string().as_bytes()).unwrap()
    }

    fn named(id: &str, created: i64) -> Value {
        let mut entry = with("/id", json!(id));
        entry["created"] = json!(created);
        entry
    }

    #[test]
    fn the_default_is_the_named_model_when_it_can_answer() {
        let mut terra = named("openai/gpt-6.1-terra", 5);
        terra["pricing"]["prompt"] = json!("0.0000005");
        let free = named("vendor/new:free", 30);
        let models = read(&[free.clone(), terra.clone()]);
        let default = models.pick(None).unwrap();
        assert_eq!(default.id, "openai/gpt-6.1-terra");
        assert!(!default.free);
        // A choice stays one.
        let chosen = models.pick(Some("vendor/new:free")).unwrap();
        assert_eq!(chosen.id, "vendor/new:free");

        terra["supported_parameters"] = json!(["max_tokens"]);
        let models = read(&[terra.clone(), free]);
        assert_eq!(models.pick(None).unwrap().id, "vendor/new:free");
        assert_eq!(
            read(&[terra]).pick(None).unwrap_err(),
            ChatError::NoFreeModel
        );
    }

    #[test]
    fn otherwise_the_default_is_the_newest_free_model() {
        let mut paid = named("vendor/paid", 40);
        paid["pricing"]["prompt"] = json!("0.000001");
        let models = read(&[
            named("vendor/old:free", 10),
            named("vendor/new:free", 30),
            paid,
            named("vendor/middle:free", 20),
        ]);
        assert_eq!(models.default_model().unwrap().id, "vendor/new:free");
        assert_eq!(models.fit[0].id, "vendor/paid");
        assert_eq!(models.pick(Some("vendor/paid")).unwrap().id, "vendor/paid");
    }

    #[test]
    fn a_model_that_cannot_answer_is_left_out() {
        for (path, value) in [
            ("/supported_parameters", json!(["max_tokens"])),
            ("/supported_parameters", json!(["structured_outputs"])),
            ("/architecture/output_modalities", json!(["text", "audio"])),
            ("/architecture/input_modalities", json!(["audio"])),
            ("/architecture/tokenizer", json!("Router")),
            ("/endpoints", json!(["/api/v1/batches"])),
            ("/context_length", json!(64_000)),
            ("/context_length", Value::Null),
            ("/top_provider/max_completion_tokens", json!(16_383)),
            ("/pricing/prompt", json!("-1")),
            ("/pricing/completion", json!("much")),
        ] {
            let models = read(&[with(path, value.clone())]);
            assert!(models.fit.is_empty(), "{path} {value}");
            assert_eq!(
                models.pick(Some("vendor/model:free")).unwrap_err(),
                ChatError::FormatUnsupported
            );
            assert_eq!(models.pick(None).unwrap_err(), ChatError::NoFreeModel);
        }
        let fit = read(&[
            with("/top_provider/max_completion_tokens", Value::Null),
            with("/architecture/tokenizer", Value::Null),
            with("/endpoints", Value::Null),
        ]);
        assert_eq!(fit.fit.len(), 3);
    }

    /// Even one whose every byte is a token of its own.
    #[test]
    fn the_largest_request_has_room() {
        let least = REQUEST_BYTES as u64 + added_characters() as u64 + REPLY_TOKENS;
        let fit = |room: u64| read(&[with("/context_length", json!(room))]).fit.len();
        assert_eq!((fit(least), fit(least - 1)), (1, 0));
    }

    #[test]
    fn only_a_model_with_no_price_at_all_is_free() {
        let priced = |name: &str, price: Value| {
            let mut entry = entry();
            entry["pricing"][name] = price;
            entry
        };
        for entry in [
            with("/id", json!("vendor/model")),
            priced("request", json!("0.1")),
            priced("internal_reasoning", json!("0.1")),
            priced("overrides", json!([{"prompt": "0.1"}])),
        ] {
            let models = read(&[entry]);
            assert_eq!(models.fit.len(), 1);
            assert!(models.default_model().is_none(), "{:?}", models.fit[0]);
        }
    }

    /// The prices that Studio shows for the first model.
    fn shown(models: &Models) -> [&str; 3] {
        let model = &models.fit[0];
        [
            &model.prompt_price,
            &model.completion_price,
            &model.request_price,
        ]
    }

    /// The model with these prices, where `pricing` names what it charges.
    fn priced(pricing: Value) -> Models {
        read(&[with("/pricing", pricing)])
    }

    #[test]
    fn a_shown_price_covers_every_part_that_a_message_can_cause() {
        for (pricing, expected) in [
            // Thinking is written too, and a prompt can be cached unasked.
            (
                json!({"prompt": "0", "completion": "0", "internal_reasoning": "0.000003"}),
                ["0", "0.000003", "0"],
            ),
            (
                json!({"prompt": "0.000002", "completion": "0.00001", "internal_reasoning": "0.000001",
                    "input_cache_read": "0.0000002", "input_cache_write": "0.0000025"}),
                ["0.0000025", "0.00001", "0"],
            ),
            // The dearest hour of the day, whatever the time is now.
            (
                json!({"prompt": "0.000001", "completion": "0.000002", "overrides": [
                    {"utc_start": 30, "utc_end": 1630, "prompt": "0.000001", "completion": "0.000002"},
                    {"utc_start": 1630, "utc_end": 30, "utc_days": ["monday"],
                        "prompt": "0.000004", "internal_reasoning": "0.000008", "request": "0.01"}
                ]}),
                ["0.000004", "0.000008", "0.01"],
            ),
            // A step that a message can reach, and ones that none can.
            (
                json!({"prompt": "0.000001", "completion": "0.000002", "overrides": [
                    {"min_prompt_tokens": 32_000, "prompt": "0.000003"},
                    {"min_prompt_tokens": 200_000, "prompt": "0.1", "completion": "0.1"},
                    {"min_unit_index": 200_000, "prompt": "0.1"}
                ]}),
                ["0.000003", "0.000002", "0"],
            ),
            // What only a picture, a sound, a search or an hour-long cache costs.
            (
                json!({"prompt": "0.000001", "completion": "0.000002", "image": "0.1",
                    "image_token": "0.1", "image_output": "0.1", "audio": "0.1",
                    "audio_output": "0.1", "input_audio_cache": "0.1", "web_search": "0.1",
                    "input_cache_write_1h": "0.1", "discount": 0.1}),
                ["0.000001", "0.000002", "0"],
            ),
        ] {
            let models = priced(pricing.clone());
            assert_eq!(models.fit.len(), 1, "{pricing}");
            assert_eq!(shown(&models), expected, "{pricing}");
            assert!(models.default_model().is_none(), "{pricing}");
        }
    }

    #[test]
    fn a_model_whose_price_is_not_understood_is_left_out() {
        for pricing in [
            json!({"prompt": "0"}),
            json!({"completion": "0"}),
            json!({"prompt": "0", "completion": "0", "small_talk": "0.1"}),
            json!({"prompt": "0", "completion": "0", "internal_reasoning": "-1"}),
            json!({"prompt": "0", "completion": "0", "input_cache_write": "much"}),
            json!({"prompt": "0", "completion": "0", "overrides": "many"}),
            json!({"prompt": "0", "completion": "0", "overrides": [{"when": "raining", "prompt": "1"}]}),
        ] {
            assert!(priced(pricing.clone()).fit.is_empty(), "{pricing}");
        }
        // A part that costs nothing changes nothing.
        let models = priced(json!({"prompt": "0", "completion": "0", "small_talk": "0"}));
        assert_eq!(shown(&models), ["0", "0", "0"]);
    }

    /// It could search unasked, as often as it likes.
    #[test]
    fn a_model_with_a_paid_search_of_its_own_is_left_out() {
        let mut entry = with("/pricing/prompt", json!("0.000001"));
        entry["pricing"]["web_search"] = json!("0.005");
        assert_eq!(read(std::slice::from_ref(&entry)).fit.len(), 1);
        entry["supported_parameters"]
            .as_array_mut()
            .unwrap()
            .push(json!("web_search_options"));
        assert_eq!(read(std::slice::from_ref(&entry)).fit.len(), 0);
    }

    /// The ordinary paid models of the public list, once nothing but their price
    /// could rule them out.
    #[test]
    fn ordinary_paid_models_stay_with_their_prices() {
        let list = include_str!("../../tests/fixtures/openrouter-models.json");
        let mut list: Value = serde_json::from_str(list).unwrap();
        for entry in list["data"].as_array_mut().unwrap() {
            entry["endpoints"] = Value::Null;
            entry["supported_parameters"] = json!(NEEDED);
        }
        let models = Models::read(list.to_string().as_bytes()).unwrap();
        let paid: Vec<_> = models
            .fit
            .iter()
            .filter(|model| !model.free && model.request_price == "0")
            .map(|model| (model.prompt_price.as_str(), model.completion_price.as_str()))
            .collect();
        assert_eq!(
            paid,
            [
                ("0.0000003", "0.0000012"),
                ("0.0000025", "0.00001"),
                ("0.00000025", "0.000002"),
            ]
        );
    }

    #[test]
    fn an_entry_of_another_shape_spoils_no_other() {
        let models = read(&[json!({"id": "vendor/odd"}), json!(1), entry()]);
        assert_eq!(models.fit.len(), 1);
        assert_eq!(
            models.pick(Some("vendor/odd")).unwrap_err(),
            ChatError::ModelGone
        );
        assert!(Models::read(b"{}").is_none());
        assert!(Models::read(b"<html>").is_none());
    }
}
