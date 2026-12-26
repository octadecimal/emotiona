//! Replies through a member's OpenRouter account, with a stand-in for
//! OpenRouter. Its answers follow OpenRouter's documentation, and its models are
//! a few entries of the public list.

use crate::common;

use axum::{
    Router,
    body::Body,
    extract::State,
    http::{HeaderMap, Request, StatusCode, header},
    response::{IntoResponse, Response},
};
use common::{MEMBER, PASSWORD, START, TestSite, authed, body_bytes, site};
use emotiona_api::{ChatConfig, KeySecret, app};
use emotiona_contract::chat::{INSTRUCTIONS, REPLY_SCHEMA};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::{
    net::TcpListener,
    sync::Semaphore,
    time::{advance, pause, resume, timeout},
};
use tower::ServiceExt as _;

const CHAT: &str = "/api/studio/chat";
const OPENROUTER: &str = "/api/studio/chat/openrouter";
const SETTINGS: &str = "/api/studio/chat/openrouter/settings";
const MODELS: &str = "/api/studio/chat/openrouter/models";
const SECRET: &str = "00112233445566778899aabbccddeeff0123456789abcdef0123456789abcdef";
const ROOT_KEY: &str = "sk-or-v1-the-root-key";
const MEMBER_KEY: &str = "sk-or-v1-the-members-key";
const LIST: &str = include_str!("../fixtures/openrouter-models.json");
/// The default, which the fixture leaves out: see [`StandIn::list_terra`].
const TERRA: &str = "openai/gpt-6.1-terra";
/// The newest model in the fixture that is free and fits, so the default there.
const DEFAULT: &str = "prime-intellect/intellect-4:free";
const OTHER_FREE: &str = "z-ai/glm-5.3:free";
const PAID: &str = "moonshotai/kimi-k3.2-flash";
const WAIT: Duration = Duration::from_secs(10);

/// One answer of the stand-in.
#[derive(Clone)]
struct Act {
    status: u16,
    headers: Vec<(&'static str, String)>,
    body: String,
}

impl Act {
    fn new(status: u16, body: impl ToString) -> Self {
        Self {
            status,
            headers: Vec::new(),
            body: body.to_string(),
        }
    }

    fn with(mut self, name: &'static str, value: impl ToString) -> Self {
        self.headers.push((name, value.to_string()));
        self
    }
}

struct Asked {
    key: String,
    body: Value,
}

/// OpenRouter as far as the chat goes.
struct StandIn {
    origin: String,
    /// What the next exchange hands out.
    key: Mutex<String>,
    list: Mutex<Act>,
    lists: AtomicUsize,
    /// A list passes this gate, so that a test can make it slow.
    list_gate: Semaphore,
    list_arrived: Semaphore,
    reply: Mutex<Act>,
    /// Every message it was sent.
    asked: Mutex<Vec<Asked>>,
    /// A message passes this gate, so that a test can hold it.
    gate: Semaphore,
    arrived: Semaphore,
    /// Messages whose connection was closed before they were answered.
    dropped: Semaphore,
}

/// Counts a message as dropped unless it is answered.
struct Open {
    stand_in: Arc<StandIn>,
    answered: bool,
}

impl Drop for Open {
    fn drop(&mut self) {
        if !self.answered {
            self.stand_in.dropped.add_permits(1);
        }
    }
}

impl StandIn {
    async fn start() -> Arc<Self> {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let stand_in = Arc::new(Self {
            origin: format!("http://{}", listener.local_addr().unwrap()),
            key: Mutex::default(),
            list: Mutex::new(Act::new(200, LIST)),
            lists: AtomicUsize::new(0),
            list_gate: Semaphore::new(1),
            list_arrived: Semaphore::new(0),
            reply: Mutex::new(completion("{}", json!(0))),
            asked: Mutex::default(),
            gate: Semaphore::new(1),
            arrived: Semaphore::new(0),
            dropped: Semaphore::new(0),
        });
        let router = Router::new().fallback(answer).with_state(stand_in.clone());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        stand_in
    }

    fn reply(&self, act: Act) {
        *self.reply.lock().unwrap() = act;
    }

    /// Serves only the models of the fixture that `keep` picks.
    fn list(&self, keep: impl Fn(&str) -> bool) {
        let mut list: Value = serde_json::from_str(LIST).unwrap();
        list["data"]
            .as_array_mut()
            .unwrap()
            .retain(|model| keep(model["id"].as_str().unwrap()));
        *self.list.lock().unwrap() = Act::new(200, list);
    }

    /// Serves the fixture and the default model, at made-up prices.
    fn list_terra(&self) {
        let mut list: Value = serde_json::from_str(LIST).unwrap();
        let models = list["data"].as_array_mut().unwrap();
        let mut terra = models[0].clone();
        terra["id"] = json!(TERRA);
        terra["created"] = json!(1);
        terra["pricing"] = json!({"prompt": "0.0000005", "completion": "0.000002"});
        models.push(terra);
        *self.list.lock().unwrap() = Act::new(200, list);
    }

    fn lists(&self) -> usize {
        self.lists.load(Ordering::SeqCst)
    }

    fn messages(&self) -> usize {
        self.asked.lock().unwrap().len()
    }

    /// The key and body of the latest message.
    fn last(&self) -> (String, Value) {
        let asked = self.asked.lock().unwrap();
        let last = asked.last().unwrap();
        (last.key.clone(), last.body.clone())
    }

    /// Makes messages wait for [`Self::release`].
    fn hold(&self) {
        assert_eq!(self.gate.forget_permits(1), 1);
        self.arrived.forget_permits(usize::MAX >> 4);
    }

    fn release(&self) {
        self.gate.add_permits(1);
    }

    async fn arrival(&self) {
        let arrived = timeout(WAIT, self.arrived.acquire()).await;
        arrived.expect("a message arrives").unwrap().forget();
    }

    /// Returns once the connection of a waiting message is closed.
    async fn drop_of_one(&self) {
        let dropped = timeout(WAIT, self.dropped.acquire()).await;
        dropped.expect("the connection is closed").unwrap().forget();
    }
}

async fn answer(State(stand_in): State<Arc<StandIn>>, request: Request<Body>) -> Response {
    let (head, body) = request.into_parts();
    let key = head
        .headers
        .get(header::AUTHORIZATION)
        .map(|key| key.to_str().unwrap().to_owned());
    let act = match head.uri.path() {
        "/api/v1/auth/keys" => {
            let key = stand_in.key.lock().unwrap().clone();
            Act::new(200, json!({ "key": key }))
        }
        "/api/v1/models" => {
            assert_eq!(key, None, "the public list is asked for without a key");
            stand_in.lists.fetch_add(1, Ordering::SeqCst);
            stand_in.list_arrived.add_permits(1);
            drop(stand_in.list_gate.acquire().await.unwrap());
            stand_in.list.lock().unwrap().clone()
        }
        "/api/v1/chat/completions" => {
            let mut open = Open {
                stand_in: stand_in.clone(),
                answered: false,
            };
            let body = serde_json::from_slice(&body_bytes(body).await).unwrap();
            stand_in.asked.lock().unwrap().push(Asked {
                key: key.unwrap(),
                body,
            });
            stand_in.arrived.add_permits(1);
            drop(stand_in.gate.acquire().await.unwrap());
            open.answered = true;
            stand_in.reply.lock().unwrap().clone()
        }
        path => panic!("OpenRouter is asked for {path}"),
    };
    let mut headers = HeaderMap::new();
    for (name, value) in act.headers {
        headers.insert(name, value.parse().unwrap());
    }
    let status = StatusCode::from_u16(act.status).unwrap();
    (status, headers, act.body).into_response()
}

/// A reply as OpenRouter wraps it.
fn completion(content: &str, cost: Value) -> Act {
    Act::new(
        200,
        json!({
            "id": "gen-1", "object": "chat.completion", "created": 1, "model": "vendor/answered",
            "choices": [{
                "index": 0, "finish_reason": "stop",
                "message": {"role": "assistant", "content": content, "reasoning": "thinking"}
            }],
            "usage": {
                "prompt_tokens": 194, "completion_tokens": 2, "total_tokens": 196, "cost": cost,
                "cost_details": {"upstream_inference_cost": 19}
            }
        }),
    )
}

fn problem(code: u16, message: &str, metadata: Value) -> Act {
    Act::new(
        code,
        json!({"error": {"code": code, "message": message, "metadata": metadata}}),
    )
}

/// A refusal with OpenRouter's typed code.
fn typed(code: u16, kind: &str) -> Act {
    problem(code, "Provider returned error", json!({"error_type": kind}))
}

/// A refusal for a limit that `source` names.
fn limited(code: u16, source: &str) -> Act {
    problem(code, "Limit exceeded", json!({"limit_source": source}))
}

fn plain(code: u16) -> Act {
    problem(code, "Error", json!({}))
}

/// No provider of the model takes the request, as the two documented statuses
/// say it.
fn no_provider() -> [Act; 2] {
    [
        problem(
            404,
            "No endpoints found that can handle the requested parameters",
            json!({}),
        ),
        problem(
            503,
            "There is no available model provider that meets your routing requirements",
            json!({}),
        ),
    ]
}

/// The service with a stand-in, and the cookies of the root account and a member.
struct Service {
    site: TestSite,
    openrouter: Arc<StandIn>,
    router: Router,
    root: String,
    member: String,
}

impl Service {
    async fn new() -> Self {
        let site = site();
        site.auth.create_root("root", PASSWORD).unwrap();
        let openrouter = StandIn::start().await;
        let router = router(&site, &openrouter.origin, true);
        let root = common::sign_in(router.clone(), "root", PASSWORD).await;
        let member = common::sign_in(router.clone(), MEMBER, PASSWORD).await;
        Self {
            site,
            openrouter,
            router,
            root,
            member,
        }
    }

    /// A service whose root account is connected.
    async fn connected() -> Self {
        let service = Self::new().await;
        service.connect(&service.root, ROOT_KEY).await;
        service
    }

    async fn call(&self, request: Request<Body>) -> (StatusCode, Value) {
        answered(self.router.clone().oneshot(request).await.unwrap()).await
    }

    async fn get(&self, cookie: &str, path: &str) -> (StatusCode, Value) {
        let request = authed(Request::get(path), cookie).body(Body::empty());
        self.call(request.unwrap()).await
    }

    async fn post(&self, cookie: &str, path: &str, body: Value) -> (StatusCode, Value) {
        self.call(post(cookie, path, &body)).await
    }

    async fn connect(&self, cookie: &str, key: &str) {
        *self.openrouter.key.lock().unwrap() = key.into();
        let (_, started) = self
            .post(cookie, &format!("{OPENROUTER}/start"), json!({}))
            .await;
        let url = started["url"].as_str().unwrap();
        let state = url.split("&state=").nth(1).unwrap();
        let state = state.split('&').next().unwrap();
        let back = json!({"code": "code", "state": state});
        let finished = self
            .post(cookie, &format!("{OPENROUTER}/finish"), back)
            .await;
        assert_eq!(finished, (StatusCode::OK, json!({"result": "connected"})));
    }

    async fn disconnect(&self, cookie: &str) {
        let path = format!("{OPENROUTER}/disconnect");
        assert_eq!(self.post(cookie, &path, json!({})).await.0, StatusCode::OK);
    }

    async fn choose(&self, cookie: &str, model: Option<&str>, private: bool) {
        let settings = json!({"model": model, "privateOnly": private});
        assert_eq!(
            self.post(cookie, SETTINGS, settings.clone()).await,
            (StatusCode::OK, settings)
        );
    }

    async fn send(&self, cookie: &str, body: Value) -> (StatusCode, Value) {
        self.post(cookie, CHAT, body).await
    }

    fn database(&self) -> Connection {
        Connection::open(self.site.data_dir().join("accounts.sqlite3")).unwrap()
    }
}

fn router(site: &TestSite, openrouter: &str, open_to_members: bool) -> Router {
    let mut config = site.config();
    config.chat = ChatConfig::default();
    config.chat.open_to_members = open_to_members;
    config.chat.key_secret = KeySecret::parse(SECRET);
    config.chat.openrouter_stand_in = Some(openrouter.into());
    app(config)
}

fn post(cookie: &str, path: &str, body: &Value) -> Request<Body> {
    authed(Request::post(path), cookie)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

/// The status and body of an answer, which no cache may keep and which never
/// shows a key.
async fn answered(response: Response) -> (StatusCode, Value) {
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let status = response.status();
    let bytes = body_bytes(response.into_body()).await;
    let text = String::from_utf8(bytes.to_vec()).unwrap();
    assert!(!text.contains("sk-or-"), "{text}");
    (status, serde_json::from_str(&text).unwrap())
}

fn message(words: &str) -> Value {
    json!({
        "version": 1, "source": "openrouter", "message": words,
        "history": [], "game": null, "retry": null
    })
}

fn error(name: &str) -> Value {
    json!({"version": 1, "status": "error", "error": name, "resetsAt": null})
}

fn reply(text: &str, model: &str, cost: Value) -> Value {
    json!({
        "version": 1, "status": "reply", "source": "openrouter",
        "reply": text, "model": model, "cost": cost
    })
}

#[tokio::test]
async fn a_message_is_answered_on_the_accounts_own_openrouter() {
    let service = Service::connected().await;
    let samples: Value = serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/chat/samples/requests.json"
    ))
    .unwrap();
    let mut asked = samples["orchard"].clone();
    asked["source"] = json!("openrouter");
    asked["retry"] = json!("digits");
    let text = r#"{"reply":1}"#;
    service.openrouter.reply(completion(text, json!(0.00095)));
    assert_eq!(
        service.send(&service.root, asked.clone()).await,
        (StatusCode::OK, reply(text, DEFAULT, json!("0.00095")))
    );

    let (key, sent) = service.openrouter.last();
    assert_eq!(key, format!("Bearer {ROOT_KEY}"));
    assert_eq!(sent["model"], DEFAULT);
    let format = &sent["response_format"];
    assert_eq!(format["type"], "json_schema");
    assert_eq!(format["json_schema"]["strict"], true);
    let schema: Value = serde_json::from_str(REPLY_SCHEMA).unwrap();
    assert_eq!(format["json_schema"]["schema"], schema);
    assert_eq!(
        sent["provider"],
        json!({
            "require_parameters": true,
            "max_price": {"prompt": 0.0, "completion": 0.0, "request": 0.0}
        })
    );
    assert_eq!(sent["reasoning"], json!({"effort": "low"}));
    assert_eq!(sent["max_tokens"], 16_384);
    // No search that the account may have turned on for all its requests.
    assert_eq!(sent["plugins"], json!([{"id": "web", "enabled": false}]));
    // One model and nothing to fall back to.
    assert_eq!(sent.get("models"), None);

    let messages = sent["messages"].as_array().unwrap();
    assert_eq!(messages.len(), 2);
    assert_eq!(
        messages[0],
        json!({"role": "system", "content": INSTRUCTIONS})
    );
    // The model gets the request as it came, with our words for the reason.
    assert_eq!(messages[1]["role"], "user");
    let content: Value = serde_json::from_str(messages[1]["content"].as_str().unwrap()).unwrap();
    let words = content["retry"].as_str().unwrap();
    assert!(
        words.starts_with("Your last reply wrote a number"),
        "{words}"
    );
    asked["retry"] = content["retry"].clone();
    assert_eq!(content, asked);
}

/// A model writes the fields of its reply in the order of the schema.
#[tokio::test]
async fn the_reply_format_keeps_the_order_of_its_fields() {
    let service = Service::connected().await;
    let sent = Arc::new(Mutex::new(String::new()));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let seen = sent.clone();
    let stand_in = Router::new().fallback(move |request: Request<Body>| async move {
        if request.uri().path() == "/api/v1/models" {
            return LIST.to_owned();
        }
        let body = body_bytes(request.into_body()).await;
        *seen.lock().unwrap() = String::from_utf8(body.to_vec()).unwrap();
        completion("{}", json!(0)).body
    });
    tokio::spawn(async move { axum::serve(listener, stand_in).await.unwrap() });
    let request = post(&service.root, CHAT, &message("hello"));
    let router = router(&service.site, &origin, true);
    let (status, _) = answered(router.oneshot(request).await.unwrap()).await;
    assert_eq!(status, StatusCode::OK);
    let compact = |text: &str| text.split_whitespace().collect::<String>();
    assert!(compact(&sent.lock().unwrap()).contains(&compact(REPLY_SCHEMA)));
}

/// The security rule of the key store: a key is found by the session's account
/// alone.
#[tokio::test]
async fn one_account_never_uses_another_accounts_key() {
    let service = Service::connected().await;
    // The root account's key doesn't stand in for a member's.
    let not_connected = (StatusCode::CONFLICT, error("not-connected"));
    assert_eq!(
        service.send(&service.member, message("hello")).await,
        not_connected
    );
    assert_eq!(service.openrouter.messages(), 0);

    service.connect(&service.member, MEMBER_KEY).await;
    for (cookie, key) in [
        (&service.root, ROOT_KEY),
        (&service.member, MEMBER_KEY),
        (&service.root, ROOT_KEY),
    ] {
        assert_eq!(service.send(cookie, message("a")).await.0, StatusCode::OK);
        assert_eq!(service.openrouter.last().0, format!("Bearer {key}"));
    }

    // At the same moment too.
    service.openrouter.hold();
    let both = async {
        service.openrouter.arrival().await;
        service.openrouter.arrival().await;
        service.openrouter.release();
    };
    let (first, second, ()) = tokio::join!(
        service.send(&service.root, message("from the root account")),
        service.send(&service.member, message("from the member")),
        both
    );
    assert_eq!((first.0, second.0), (StatusCode::OK, StatusCode::OK));
    for asked in &service.openrouter.asked.lock().unwrap()[3..] {
        let content = asked.body["messages"][1]["content"].as_str().unwrap();
        let member = content.contains("from the member");
        let key = if member { MEMBER_KEY } else { ROOT_KEY };
        assert_eq!(asked.key, format!("Bearer {key}"));
    }

    // The root account's row under the member's name opens nothing.
    let moved = service
        .database()
        .execute(
            "UPDATE openrouter_keys SET (nonce, sealed) = \
             (SELECT k.nonce, k.sealed FROM openrouter_keys k JOIN accounts a \
              ON a.id = k.account_id WHERE a.username = 'root') \
             WHERE account_id = (SELECT id FROM accounts WHERE username = ?1)",
            [MEMBER],
        )
        .unwrap();
    assert_eq!(moved, 1);
    assert_eq!(
        service.send(&service.member, message("hello")).await,
        not_connected
    );
    assert_eq!(service.openrouter.messages(), 5);
}

#[tokio::test]
async fn the_state_says_whether_the_account_is_connected() {
    let service = Service::connected().await;
    let state = |state: &str| {
        json!({
            "version": 1, "offered": true,
            "sources": [{"source": "openrouter", "state": state}]
        })
    };
    assert_eq!(service.get(&service.root, CHAT).await.1, state("ready"));
    assert_eq!(
        service.get(&service.member, CHAT).await.1,
        state("not-connected")
    );
    service.disconnect(&service.root).await;
    assert_eq!(
        service.get(&service.root, CHAT).await.1,
        state("not-connected")
    );
    assert_eq!(
        service.send(&service.root, message("hello")).await.1,
        error("not-connected")
    );
    assert_eq!(service.openrouter.messages(), 0);
}

#[tokio::test]
async fn private_models_only_is_the_accounts_own_setting() {
    let service = Service::connected().await;
    service.connect(&service.member, MEMBER_KEY).await;
    let defaults = json!({"model": null, "privateOnly": false});
    assert_eq!(
        service.get(&service.root, SETTINGS).await,
        (StatusCode::OK, defaults.clone())
    );
    service.choose(&service.root, None, true).await;
    assert_eq!(service.get(&service.member, SETTINGS).await.1, defaults);

    service.send(&service.root, message("hello")).await;
    let collection = || service.openrouter.last().1["provider"]["data_collection"].clone();
    assert_eq!(collection(), "deny");
    service.send(&service.member, message("hello")).await;
    assert_eq!(collection(), Value::Null);

    // Connecting again never turns it off.
    service.disconnect(&service.root).await;
    service.connect(&service.root, ROOT_KEY).await;
    assert_eq!(
        service.get(&service.root, SETTINGS).await.1,
        json!({"model": null, "privateOnly": true})
    );
}

#[tokio::test]
async fn the_chosen_model_is_kept_and_used() {
    let mut service = Service::connected().await;
    service.choose(&service.root, Some(PAID), false).await;
    service.router = router(&service.site, &service.openrouter.origin, true);
    service
        .openrouter
        .reply(completion("{}", json!(0.000_000_1)));
    assert_eq!(
        service.send(&service.root, message("hello")).await,
        (StatusCode::OK, reply("{}", PAID, json!("0.0000001")))
    );
    let (_, sent) = service.openrouter.last();
    assert_eq!(sent["model"], PAID);
    // The list has one provider's prices. No dearer one may answer. These are for
    // a million tokens.
    assert_eq!(
        sent["provider"]["max_price"],
        json!({"prompt": 0.3, "completion": 1.2, "request": 0.0})
    );
    service.choose(&service.root, None, false).await;
    service.send(&service.root, message("hello")).await;
    assert_eq!(service.openrouter.last().1["model"], DEFAULT);
}

#[tokio::test]
async fn the_live_list_offers_the_models_that_fit_with_their_prices() {
    let service = Service::new().await;
    let (status, body) = service.get(&service.member, MODELS).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["defaultModel"], DEFAULT);
    let models = body["models"].as_array().unwrap();
    let ids: Vec<&str> = models
        .iter()
        .map(|model| model["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        ids,
        [PAID, DEFAULT, "particle-ai/particle-1:free", OTHER_FREE]
    );
    assert_eq!(
        models[0],
        json!({
            "id": PAID, "name": "MoonshotAI: Kimi K3.2 Flash", "free": false,
            "promptPrice": "0.0000003", "completionPrice": "0.0000012", "requestPrice": "0"
        })
    );
    assert_eq!(models[1]["free"], true);
    let added = body["addedCharacters"].as_u64().unwrap();
    assert!((10_000..20_000).contains(&added), "{added}");

    // One list serves every account for five minutes.
    service.get(&service.root, MODELS).await;
    assert_eq!(service.openrouter.lists(), 1);
    pause();
    advance(Duration::from_secs(301)).await;
    resume();
    service.get(&service.root, MODELS).await;
    assert_eq!(service.openrouter.lists(), 2);
}

#[tokio::test]
async fn an_empty_list_has_no_free_model() {
    let service = Service::connected().await;
    service.openrouter.list(|_| false);
    assert_eq!(
        service.send(&service.root, message("hello")).await,
        (StatusCode::SERVICE_UNAVAILABLE, error("no-free-model"))
    );
    let (status, body) = service.get(&service.root, MODELS).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["defaultModel"], Value::Null);
    assert_eq!(body["models"], json!([]));
    assert_eq!(service.openrouter.messages(), 0);
}

#[tokio::test]
async fn the_default_model_is_paid_and_a_choice_replaces_it() {
    let service = Service::connected().await;
    service.openrouter.list_terra();
    let (_, offer) = service.get(&service.root, MODELS).await;
    assert_eq!(offer["defaultModel"], TERRA);
    service.openrouter.reply(completion("{}", json!(0.0011)));
    assert_eq!(
        service.send(&service.root, message("hello")).await,
        (StatusCode::OK, reply("{}", TERRA, json!("0.0011")))
    );
    let (_, sent) = service.openrouter.last();
    assert_eq!(sent["model"], TERRA);
    assert_eq!(sent.get("models"), None);
    assert_eq!(
        sent["provider"]["max_price"],
        json!({"prompt": 0.5, "completion": 2.0, "request": 0.0})
    );

    // Without credit nothing is sent to a free model instead.
    service.openrouter.reply(plain(402));
    assert_eq!(
        service.send(&service.root, message("hello")).await.1,
        error("no-credit")
    );
    assert_eq!(service.openrouter.messages(), 2);
    service.choose(&service.root, Some(OTHER_FREE), false).await;
    service.send(&service.root, message("hello")).await;
    assert_eq!(service.openrouter.last().1["model"], OTHER_FREE);
}

/// The list can't tell whether it has a private provider, so OpenRouter does.
#[tokio::test]
async fn the_default_model_keeps_private_models_only() {
    let service = Service::connected().await;
    service.openrouter.list_terra();
    service.choose(&service.root, None, true).await;
    service.send(&service.root, message("hello")).await;
    let private = |sent: &Value| {
        assert_eq!(sent["model"], TERRA);
        assert_eq!(sent["provider"]["data_collection"], "deny");
    };
    private(&service.openrouter.last().1);
    for (count, act) in no_provider().into_iter().enumerate() {
        service.openrouter.reply(act);
        assert_eq!(
            service.send(&service.root, message("hello")).await.1,
            error("no-private-provider")
        );
        // Once, and to no other model.
        assert_eq!(service.openrouter.messages(), count + 2);
        private(&service.openrouter.last().1);
    }
}

/// Nor is a router, which picks a model by itself, or one priced by the request.
#[tokio::test]
async fn another_paid_model_is_never_the_default() {
    let service = Service::connected().await;
    let free = [DEFAULT, "particle-ai/particle-1:free", OTHER_FREE];
    service.openrouter.list(|id| !free.contains(&id));
    assert_eq!(
        service.send(&service.root, message("hello")).await.1,
        error("no-free-model")
    );
    assert_eq!(service.openrouter.messages(), 0);
}

#[tokio::test]
async fn a_vanished_choice_is_said_and_never_replaced() {
    let service = Service::connected().await;
    service.choose(&service.root, Some(OTHER_FREE), false).await;
    service.openrouter.list(|id| id != OTHER_FREE);
    assert_eq!(
        service.send(&service.root, message("hello")).await,
        (StatusCode::SERVICE_UNAVAILABLE, error("model-gone"))
    );
    assert_eq!(
        service.get(&service.root, SETTINGS).await.1["model"],
        OTHER_FREE
    );
    // One that is still there but takes no reply format says that instead.
    let unfit = "google/gemma-4-31b-it:free";
    service.choose(&service.root, Some(unfit), false).await;
    assert_eq!(
        service.send(&service.root, message("hello")).await.1,
        error("format-unsupported")
    );
    assert_eq!(service.openrouter.messages(), 0);
}

/// The list may be a few minutes old, so a refusal is checked against a new one.
#[tokio::test]
async fn a_model_that_vanishes_after_the_list_was_read_is_gone() {
    for (code, text) in [
        (404, "No endpoints found"),
        (400, "vendor/model is not a valid model ID"),
    ] {
        let service = Service::connected().await;
        service.choose(&service.root, Some(OTHER_FREE), true).await;
        service.get(&service.root, MODELS).await;
        service.openrouter.list(|id| id != OTHER_FREE);
        service.openrouter.reply(problem(code, text, json!({})));
        assert_eq!(
            service.send(&service.root, message("hello")).await.1,
            error("model-gone"),
            "{code}"
        );
        assert_eq!(service.openrouter.messages(), 1);
    }
}

/// What a refusal is called, and its `Retry-After`.
type Case = (Act, &'static str, Option<&'static str>);

fn refusals() -> Vec<Case> {
    let routed = |text: &str| problem(404, text, json!({}));
    let [no_endpoint, no_routing] = no_provider();
    let inside =
        |error: Value| json!({"choices": [{"message": {"content": "{\"re"}, "error": error}]});
    vec![
        // The key.
        (
            problem(401, "API key expired", json!({})),
            "key-rejected",
            None,
        ),
        (
            problem(401, "User not found.", json!({})),
            "key-rejected",
            None,
        ),
        // Money.
        (plain(402), "no-credit", None),
        (limited(402, "openrouter_key_limit"), "no-credit", None),
        (limited(403, "openrouter_key_limit"), "no-credit", None),
        (
            limited(403, "openrouter_workspace_budget"),
            "no-credit",
            None,
        ),
        // Earlier costs still settle, which passes by itself.
        (
            limited(402, "openrouter_in_flight_budget").with("retry-after", 7),
            "model-busy",
            Some("7"),
        ),
        // Requests a minute, which free models limit too.
        (
            plain(429).with("x-ratelimit-reset", (START + 40) * 1000),
            "model-busy",
            Some("40"),
        ),
        (typed(429, "rate_limit_exceeded"), "model-busy", None),
        (plain(429).with("retry-after", 12), "model-busy", Some("12")),
        (typed(503, "provider_overloaded"), "model-busy", None),
        (plain(529), "model-busy", None),
        // The account's own privacy setting at OpenRouter can rule all out.
        (
            routed("No endpoints found matching your data policy"),
            "no-private-provider",
            None,
        ),
        // The format.
        (no_endpoint, "format-unsupported", None),
        (no_routing, "format-unsupported", None),
        (typed(400, "invalid_request"), "format-unsupported", None),
        (plain(422), "format-unsupported", None),
        (
            Act::new(400, r#"{"error":"no"}"#),
            "format-unsupported",
            None,
        ),
        // Size and time.
        (typed(400, "context_length_exceeded"), "too-large", None),
        (plain(413), "too-large", None),
        (plain(408), "timed-out", None),
        (plain(524), "timed-out", None),
        // A guardrail or a filter.
        (plain(403), "failed", None),
        (typed(403, "refusal"), "failed", None),
        // OpenRouter or the provider is down.
        (plain(500), "outage", None),
        (typed(502, "provider_unavailable"), "outage", None),
        (
            problem(503, "Service temporarily unavailable", json!({})),
            "outage",
            None,
        ),
        (Act::new(502, "<html>"), "outage", None),
        (Act::new(200, "<html>"), "outage", None),
        (Act::new(200, "{}"), "outage", None),
        (
            Act::new(307, "").with("location", "http://127.0.0.1:9/"),
            "outage",
            None,
        ),
        // A refusal can come under the status of a reply.
        (
            Act::new(200, typed(429, "rate_limit_exceeded").body),
            "model-busy",
            None,
        ),
        (
            Act::new(200, inside(json!({"code": 502, "message": ""}))),
            "outage",
            None,
        ),
    ]
}

#[tokio::test]
async fn each_refusal_keeps_its_own_result_and_is_not_tried_again() {
    let service = Service::connected().await;
    for (count, (act, expected, after)) in refusals().into_iter().enumerate() {
        let name = format!("{} {} {:?}", act.status, act.body, act.headers);
        service.openrouter.reply(act);
        let request = post(&service.root, CHAT, &message("hello"));
        let response = service.router.clone().oneshot(request).await.unwrap();
        let retry_after = response.headers().get(header::RETRY_AFTER).cloned();
        let retry_after = retry_after.as_ref().map(|value| value.to_str().unwrap());
        assert_eq!(retry_after, after, "{name}");
        assert_eq!(answered(response).await.1, error(expected), "{name}");
        // No second try, and no other model.
        assert_eq!(service.openrouter.messages(), count + 1, "{name}");
        // An account may send ten messages a minute.
        pause();
        advance(Duration::from_secs(7)).await;
        resume();
    }
}

#[tokio::test]
async fn the_daily_free_limit_says_when_it_ends() {
    let service = Service::connected().await;
    // The test clock starts on Nov 14, 2023 at 22:13:20 UTC.
    let midnight = 1_700_006_400_000_u64;
    let limit = plain(429)
        .with("x-ratelimit-limit", 50)
        .with("x-ratelimit-remaining", 0)
        .with("x-ratelimit-reset", midnight);
    service.openrouter.reply(limit);
    let mut daily = error("daily-limit");
    daily["resetsAt"] = json!("2023-11-15T00:00:00Z");
    assert_eq!(
        service.send(&service.root, message("hello")).await,
        (StatusCode::TOO_MANY_REQUESTS, daily)
    );
    // Only free models have that limit.
    service.choose(&service.root, Some(PAID), false).await;
    assert_eq!(
        service.send(&service.root, message("hello")).await.1,
        error("model-busy")
    );
}

/// OpenRouter says which limit it is, and where it says when that ends varies.
#[tokio::test]
async fn a_limit_is_told_by_its_name_when_it_has_one() {
    let service = Service::connected().await;
    let day = "Rate limit exceeded: free-models-per-day. Add 10 credits to unlock more";
    let minute = "Rate limit exceeded: free-models-per-min. ";
    let soon = (START + 30) * 1000;
    let later = (START + 6400) * 1000;
    let inside = |name: &str, reset: Value| json!({"headers": {name: reset}});
    let named = |text: &str, metadata: Value| problem(429, text, metadata);
    let embedded = |act: Act| Act::new(200, act.body);
    let inside_choice = |text: &str, metadata: Value| {
        let error = json!({"code": 429, "message": text, "metadata": metadata});
        Act::new(200, json!({"choices": [{"error": error}]}))
    };
    let daily = |time: &str| {
        let mut daily = error("daily-limit");
        daily["resetsAt"] = json!(time);
        daily
    };
    let (at_soon, at_later) = ("2023-11-14T22:13:50Z", "2023-11-15T00:00:00Z");
    let mut unknown = error("daily-limit");
    unknown["resetsAt"] = Value::Null;
    for (act, expected, after) in [
        // Just before midnight the day's limit ends within seconds.
        (
            named(day, json!({})).with("x-ratelimit-reset", soon),
            daily(at_soon),
            None,
        ),
        (
            named(day, inside("X-RateLimit-Reset", json!(soon.to_string()))),
            daily(at_soon),
            None,
        ),
        (
            embedded(named(day, inside("X-RateLimit-Reset", json!(later)))),
            daily(at_later),
            None,
        ),
        (
            inside_choice(day, inside("x-ratelimit-reset", json!(later.to_string()))),
            daily(at_later),
            None,
        ),
        (named(day, json!({})), unknown.clone(), None),
        (
            named(day, inside("X-RateLimit-Reset", json!("soon"))),
            unknown,
            None,
        ),
        // Without a name the time tells.
        (
            embedded(named(
                "",
                inside("X-RateLimit-Reset", json!(later.to_string())),
            )),
            daily(at_later),
            None,
        ),
        // A minute's limit is one however far its end seems.
        (
            named(minute, json!({})).with("x-ratelimit-reset", later),
            error("model-busy"),
            Some("6400"),
        ),
        (
            embedded(named(
                minute,
                inside("X-RateLimit-Reset", json!(soon.to_string())),
            )),
            error("model-busy"),
            Some("30"),
        ),
        (
            embedded(named("", inside("Retry-After", json!(9)))),
            error("model-busy"),
            Some("9"),
        ),
    ] {
        let name = format!("{} {} {:?}", act.status, act.body, act.headers);
        service.openrouter.reply(act);
        let request = post(&service.root, CHAT, &message("hello"));
        let response = service.router.clone().oneshot(request).await.unwrap();
        let retry_after = response.headers().get(header::RETRY_AFTER).cloned();
        let retry_after = retry_after.as_ref().map(|value| value.to_str().unwrap());
        assert_eq!(retry_after, after, "{name}");
        // The whole body, so none of OpenRouter's words are in it.
        assert_eq!(answered(response).await.1, expected, "{name}");
        pause();
        advance(Duration::from_secs(7)).await;
        resume();
    }
}

/// The list can take ten seconds. What the account decides meanwhile counts.
#[tokio::test]
async fn a_change_during_a_slow_list_counts() {
    enum Change {
        Private,
        Model,
        Key,
        Disconnect,
        Disable,
        ResetPassword,
    }
    for change in [
        Change::Private,
        Change::Model,
        Change::Key,
        Change::Disconnect,
        Change::Disable,
        Change::ResetPassword,
    ] {
        let service = Service::new().await;
        let member = &service.member;
        service.connect(member, MEMBER_KEY).await;
        let list = service.openrouter.list_gate.acquire().await.unwrap();
        let request = post(member, CHAT, &message("hello"));
        let waiting = tokio::spawn(service.router.clone().oneshot(request));
        let arrived = timeout(WAIT, service.openrouter.list_arrived.acquire()).await;
        arrived.expect("the list is asked for").unwrap().forget();

        let accounts = &service.site.auth;
        let sent = match change {
            Change::Private => {
                service.choose(member, None, true).await;
                Some((MEMBER_KEY, DEFAULT, json!("deny")))
            }
            Change::Model => {
                service.choose(member, Some(OTHER_FREE), false).await;
                Some((MEMBER_KEY, OTHER_FREE, Value::Null))
            }
            Change::Key => {
                service.connect(member, "sk-or-v1-another-key").await;
                Some(("sk-or-v1-another-key", DEFAULT, Value::Null))
            }
            Change::Disconnect => {
                service.disconnect(member).await;
                None
            }
            Change::Disable => {
                accounts.set_disabled(MEMBER, true).unwrap();
                None
            }
            Change::ResetPassword => {
                accounts.reset_password(MEMBER, PASSWORD).unwrap();
                None
            }
        };
        drop(list);
        let (status, body) = answered(waiting.await.unwrap().unwrap()).await;
        if let Some((key, model, collection)) = sent {
            assert_eq!(status, StatusCode::OK, "{body}");
            let (used, asked) = service.openrouter.last();
            assert_eq!(used, format!("Bearer {key}"));
            assert_eq!(asked["model"], model);
            assert_eq!(asked["provider"]["data_collection"], collection);
        } else {
            assert_eq!(body, error("not-connected"));
            assert_eq!(service.openrouter.messages(), 0);
        }
    }
}

#[tokio::test]
async fn an_account_that_is_not_connected_waits_for_no_list() {
    let service = Service::new().await;
    assert_eq!(
        service.send(&service.root, message("hello")).await.1,
        error("not-connected")
    );
    assert_eq!(service.openrouter.lists(), 0);
}

#[tokio::test]
async fn no_private_provider_is_said_and_the_setting_stays() {
    let service = Service::connected().await;
    service.choose(&service.root, None, true).await;
    for (count, act) in no_provider().into_iter().enumerate() {
        service.openrouter.reply(act);
        assert_eq!(
            service.send(&service.root, message("hello")).await,
            (
                StatusCode::SERVICE_UNAVAILABLE,
                error("no-private-provider")
            )
        );
        assert_eq!(service.openrouter.messages(), count + 1);
    }
    assert_eq!(
        service.get(&service.root, SETTINGS).await.1["privateOnly"],
        true
    );
}

/// Studio judges the reply and asks for the one retry, so it gets the text as it
/// came, whatever it is, with what it cost.
#[tokio::test]
async fn a_reply_that_ignores_the_schema_is_passed_on() {
    let service = Service::connected().await;
    for (content, cost, expected) in [
        ("Sure! 5 cherries now pay 10x.", json!(0.95), json!("0.95")),
        (r#"{"reply":{"kind":"unheard-of"}}"#, json!(0), json!("0")),
        ("", Value::Null, Value::Null),
        ("<img src=x>", json!(-1), Value::Null),
        ("{}", json!("0.5"), Value::Null),
    ] {
        service.openrouter.reply(completion(content, cost));
        assert_eq!(
            service.send(&service.root, message("hello")).await,
            (StatusCode::OK, reply(content, DEFAULT, expected))
        );
    }
    // A model that spent its whole reply on thinking, or declined, says nothing.
    let empty = json!({
        "choices": [{"finish_reason": "length", "message": {"content": null}}],
        "usage": {"cost": 0.25}
    });
    service.openrouter.reply(Act::new(200, empty));
    assert_eq!(
        service.send(&service.root, message("hello")).await.1,
        reply("", DEFAULT, json!("0.25"))
    );
}

#[tokio::test]
async fn an_oversized_answer_is_refused() {
    let service = Service::connected().await;
    let long = "a".repeat(256 * 1024);
    service.openrouter.reply(completion(&long, json!(0)));
    assert_eq!(
        service.send(&service.root, message("hello")).await.1,
        error("reply-too-large")
    );
}

#[tokio::test]
async fn an_openrouter_that_is_down_is_an_outage() {
    let service = Service::connected().await;
    let outage = (StatusCode::SERVICE_UNAVAILABLE, error("outage"));
    // A list of another shape is no empty list.
    for list in [Act::new(500, "{}"), Act::new(200, r#"{"models":[]}"#)] {
        *service.openrouter.list.lock().unwrap() = list;
        assert_eq!(service.send(&service.root, message("hello")).await, outage);
        let (status, body) = service.get(&service.root, MODELS).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body["error"]["code"], "openrouter_unavailable");
    }

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let nowhere = format!("http://{}", listener.local_addr().unwrap());
    drop(listener);
    let router = router(&service.site, &nowhere, true);
    let request = post(&service.root, CHAT, &message("hello"));
    assert_eq!(
        answered(router.oneshot(request).await.unwrap()).await,
        outage
    );
}

#[tokio::test]
async fn a_cancelled_message_ends_the_request_to_openrouter() {
    let service = Service::connected().await;
    service.openrouter.hold();
    let request = post(&service.root, CHAT, &message("hello"));
    let waiting = tokio::spawn(service.router.clone().oneshot(request));
    service.openrouter.arrival().await;
    waiting.abort();
    service.openrouter.drop_of_one().await;
    // The account can send again at once.
    service.openrouter.release();
    assert_eq!(
        service.send(&service.root, message("hello")).await.0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn a_silent_model_is_given_up_before_the_services_own_limit() {
    let service = Service::connected().await;
    service.openrouter.hold();
    let request = post(&service.root, CHAT, &message("hello"));
    let waiting = tokio::spawn(service.router.clone().oneshot(request));
    service.openrouter.arrival().await;
    pause();
    let started = tokio::time::Instant::now();
    let response = waiting.await.unwrap().unwrap();
    assert!(started.elapsed() <= Duration::from_secs(61));
    resume();
    assert_eq!(
        answered(response).await,
        (StatusCode::SERVICE_UNAVAILABLE, error("timed-out"))
    );
    service.openrouter.drop_of_one().await;
}

#[tokio::test]
async fn an_account_without_the_chat_reaches_none_of_it() {
    let mut service = Service::connected().await;
    service.connect(&service.member, MEMBER_KEY).await;
    service.router = router(&service.site, &service.openrouter.origin, false);
    let settings = json!({"model": null, "privateOnly": false});
    for (status, body) in [
        service.get(&service.member, SETTINGS).await,
        service.get(&service.member, MODELS).await,
        service.post(&service.member, SETTINGS, settings).await,
    ] {
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["error"]["code"], "chat_not_offered");
    }
    assert_eq!(
        service.send(&service.member, message("hello")).await.1,
        error("not-offered")
    );
    assert_eq!(service.openrouter.messages(), 0);
    assert_eq!(service.openrouter.lists(), 0);
}

#[tokio::test]
async fn settings_of_another_shape_are_refused() {
    let service = Service::new().await;
    let long = "m".repeat(201);
    for body in [
        json!({}),
        json!({"model": null}),
        json!({"privateOnly": true}),
        json!({"model": "", "privateOnly": true}),
        json!({"model": "a b", "privateOnly": true}),
        json!({"model": long, "privateOnly": true}),
        json!({"model": null, "privateOnly": 1}),
        json!({"model": null, "privateOnly": true, "account": "root"}),
    ] {
        let (status, answer) = service.post(&service.root, SETTINGS, body.clone()).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(answer["error"]["code"], "invalid_request");
    }
    let allowed = json!({"model": null, "privateOnly": true});
    let mut request = post(&service.root, SETTINGS, &allowed);
    let other = header::HeaderValue::from_static("http://other.test");
    request.headers_mut().insert(header::ORIGIN, other);
    assert_eq!(service.call(request).await.0, StatusCode::FORBIDDEN);
    assert_eq!(
        service.get(&service.root, SETTINGS).await.1,
        json!({"model": null, "privateOnly": false})
    );
}

/// The release before this one checks these versions at start and refuses any
/// other. It never looks at a table it doesn't know.
#[tokio::test]
async fn the_previous_release_can_open_the_database() {
    let service = Service::connected().await;
    service.choose(&service.root, Some(PAID), true).await;
    let database = service.database();
    let number = |sql: &str| -> i64 { database.query_row(sql, [], |row| row.get(0)).unwrap() };
    assert_eq!(number("PRAGMA user_version"), 4);
    assert_eq!(number("SELECT version FROM chat_key_schema"), 1);
    let others = number(
        "SELECT count(*) FROM sqlite_schema WHERE sql LIKE '%openrouter_choices%' \
         AND name <> 'openrouter_choices'",
    );
    assert_eq!(others, 0, "nothing the previous release uses points here");
}
