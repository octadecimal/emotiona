use emotiona_contract::chat::{
    self, ChatError, ChatResponse, ChatState, RetryReason, WorkerMessage, WorkerState,
};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

fn file(name: &str) -> Value {
    let path = format!("{}/chat/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn code(value: impl serde::Serialize) -> String {
    serde_json::to_value(value)
        .unwrap()
        .as_str()
        .unwrap()
        .to_owned()
}

fn body(sample: &Value) -> String {
    if let Some(raw) = sample["raw"].as_str() {
        return raw.to_owned();
    }
    let mut request = sample["request"].clone();
    if let Some(fill) = sample.get("fill") {
        let text = fill["character"]
            .as_str()
            .unwrap()
            .repeat(fill["count"].as_u64().unwrap() as usize);
        let exchange = json!({ "message": text, "reply": "Done." });
        request["history"] = vec![exchange; fill["exchanges"].as_u64().unwrap() as usize].into();
    }
    request.to_string()
}

#[test]
fn accepts_every_sample_request_and_keeps_its_content() {
    for (name, sample) in file("samples/requests.json").as_object().unwrap() {
        let request = chat::read_request(sample.to_string().as_bytes())
            .unwrap_or_else(|refusal| panic!("{name}: {}", refusal.detail));
        assert_eq!(&serde_json::to_value(&request).unwrap(), sample, "{name}");
    }
}

#[test]
fn refuses_every_bad_request_with_its_reason() {
    for sample in file("samples/bad-requests.json").as_array().unwrap() {
        let name = &sample["name"];
        let refusal = chat::read_request(body(sample).as_bytes())
            .err()
            .unwrap_or_else(|| panic!("{name} was accepted"));
        assert_eq!(json!(code(refusal.problem)), sample["problem"], "{name}");
        assert!(!refusal.detail.is_empty(), "{name}");
    }
}

#[test]
fn relays_every_sample_reply_as_it_came() {
    for sample in file("samples/replies.json").as_array().unwrap() {
        let name = &sample["name"];
        let raw = match sample["raw"].as_str() {
            Some(raw) => raw.to_owned(),
            None => sample["reply"].to_string(),
        };
        let messages = [
            json!({
                "version": 1, "status": "reply", "source": "subscription",
                "reply": raw, "model": null, "cost": null,
            }),
            json!({ "version": 1, "status": "reply", "reply": raw, "model": null }),
        ];
        let [browser, worker] = messages.map(|message| message.to_string());
        let browser: ChatResponse = serde_json::from_str(&browser).unwrap();
        let worker: WorkerMessage = serde_json::from_str(&worker).unwrap();
        let ChatResponse::Reply { reply, .. } = &browser else {
            panic!("{name} is not a reply");
        };
        assert_eq!(reply, &raw, "{name}");
        let WorkerMessage::Reply { reply, .. } = &worker else {
            panic!("{name} is not a reply");
        };
        assert_eq!(reply, &raw, "{name}");
        for written in [
            serde_json::to_value(&browser).unwrap(),
            serde_json::to_value(&worker).unwrap(),
        ] {
            assert_eq!(written["reply"], json!(raw), "{name}");
        }
    }
}

fn check<T: DeserializeOwned + serde::Serialize>(kind: &str) {
    for sample in file("samples/messages.json")[kind].as_array().unwrap() {
        let name = &sample["name"];
        let read = serde_json::from_value::<T>(sample["message"].clone());
        assert_eq!(
            read.is_ok(),
            sample["valid"].as_bool().unwrap(),
            "{kind}: {name}"
        );
        if let Ok(read) = read {
            assert_eq!(
                serde_json::to_value(read).unwrap(),
                sample["message"],
                "{name}"
            );
        }
    }
}

#[test]
fn reads_the_sample_messages() {
    check::<ChatResponse>("response");
    check::<ChatState>("state");
    check::<WorkerMessage>("worker");
}

#[test]
fn names_the_same_errors_and_states_as_the_schemas() {
    let response = file("response.schema.json");
    let errors = response["anyOf"][1]["properties"]["error"]["enum"]
        .as_array()
        .unwrap();
    assert_eq!(errors.len(), ChatError::ALL.len());
    for (error, known) in errors.iter().zip(ChatError::ALL) {
        assert_eq!(error, &json!(code(known)));
    }
    let state = file("state.schema.json");
    let states = &state["properties"]["sources"]["items"]["anyOf"][0]["properties"]["state"];
    for state in states["enum"].as_array().unwrap() {
        serde_json::from_value::<WorkerState>(state.clone()).unwrap();
    }
}

#[test]
fn gives_the_server_its_own_words_for_each_retry_reason() {
    let wordings = file("retry-reasons.json");
    assert_eq!(wordings.as_object().unwrap().len(), RetryReason::ALL.len());
    for reason in RetryReason::ALL {
        assert_eq!(wordings[code(reason)], json!(chat::retry_wording(reason)));
    }
}

#[test]
fn holds_the_limits_the_server_and_worker_enforce() {
    let limits = file("limits.json");
    for (name, value) in [
        ("version", chat::CHAT_VERSION as usize),
        ("messageCharacters", chat::MESSAGE_CHARACTERS),
        ("replySummaryCharacters", chat::REPLY_SUMMARY_CHARACTERS),
        ("exchanges", chat::EXCHANGES),
        ("requestBytes", chat::REQUEST_BYTES),
        ("replyBytes", chat::REPLY_BYTES),
    ] {
        assert_eq!(limits[name], json!(value), "{name}");
    }
}

#[test]
fn reads_an_older_workers_version_without_knowing_its_shape() {
    let older = br#"{"version":0,"status":"something else"}"#;
    assert_eq!(chat::worker_version(older), Some(0));
    assert_eq!(chat::worker_version(b"not JSON"), None);
}
