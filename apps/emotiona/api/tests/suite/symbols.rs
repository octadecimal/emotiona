use crate::common;

use axum::http::StatusCode;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{net::SocketAddr, sync::Mutex, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::oneshot,
};

const EXAMPLES: &str = include_str!("../../../../../docs/emotiona/symbol-model/v2/examples.json");
const VECTORS: &str = include_str!("../../../../../docs/emotiona/symbol-model/v2/vectors.json");
const V1_EXAMPLES: &str =
    include_str!("../../../../../docs/emotiona/solar-ridge/service/examples.json");
const WAIT: Duration = Duration::from_secs(30);
const JSON: &str = "application/json";
const LOCAL_ORIGIN: &str = "http://localhost";

struct Reply {
    status: u16,
    headers: String,
    body: Value,
    body_len: usize,
}

struct Server {
    address: SocketAddr,
    cookie: String,
    shutdown: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<std::io::Result<bool>>,
}

impl Server {
    async fn start(site: &common::TestSite) -> Self {
        let cookie = site.sign_in().await;
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (shutdown, stop) = oneshot::channel();
        let task = tokio::spawn(emotiona_api::serve(
            listener,
            site.config(),
            async move {
                let _ = stop.await;
            },
            WAIT,
        ));
        Self {
            address,
            cookie,
            shutdown,
            task,
        }
    }

    async fn post(&self, path: &str, body: &str, content_type: &str) -> (u16, Value) {
        let reply = self
            .exchange(
                path,
                body.as_bytes(),
                content_type,
                LOCAL_ORIGIN,
                &self.cookie,
            )
            .await;
        (reply.status, reply.body)
    }

    async fn exchange(
        &self,
        path: &str,
        body: &[u8],
        content_type: &str,
        origin: &str,
        cookie: &str,
    ) -> Reply {
        let mut client = self.send(path, body, content_type, origin, cookie).await;
        let mut bytes = Vec::new();
        tokio::time::timeout(WAIT, client.read_to_end(&mut bytes))
            .await
            .unwrap()
            .unwrap();
        let (headers, body) = std::str::from_utf8(&bytes)
            .unwrap()
            .split_once("\r\n\r\n")
            .unwrap();
        Reply {
            status: headers.split_whitespace().nth(1).unwrap().parse().unwrap(),
            headers: headers.to_ascii_lowercase(),
            body: serde_json::from_str(body).unwrap(),
            body_len: body.len(),
        }
    }

    async fn send(
        &self,
        path: &str,
        body: &[u8],
        content_type: &str,
        origin: &str,
        cookie: &str,
    ) -> TcpStream {
        let mut client = TcpStream::connect(self.address).await.unwrap();
        client
            .write_all(
                format!(
                    "POST {path} HTTP/1.1\r\nHost: localhost\r\nOrigin: {origin}\r\n\
             Cookie: {cookie}\r\nContent-Type: {content_type}\r\nConnection: close\r\n\
             Content-Length: {}\r\n\r\n",
                    body.len()
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        client.write_all(body).await.unwrap();
        client
    }

    async fn stop(self) {
        self.shutdown.send(()).unwrap();
        assert!(
            tokio::time::timeout(WAIT, self.task)
                .await
                .unwrap()
                .unwrap()
                .unwrap()
        );
    }
}

fn example(name: &str) -> Value {
    serde_json::from_str::<Vec<Value>>(EXAMPLES)
        .unwrap()
        .into_iter()
        .find(|exchange| exchange["name"] == name)
        .unwrap()["request"]["body"]
        .clone()
}

#[tokio::test]
async fn serves_shared_symbol_exchanges_over_http() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let examples: Vec<Value> = serde_json::from_str(EXAMPLES).unwrap();
    for exchange in examples {
        let name = exchange["name"].as_str().unwrap();
        let request = &exchange["request"];
        let path = request["path"].as_str().unwrap();
        if !matches!(
            path,
            "/api/v2/forecast"
                | "/api/v2/plan"
                | "/api/v2/runs"
                | "/api/v2/detail"
                | "/api/v2/swaps"
                | "/api/v2/search"
        ) && name != "unknown-route-version"
        {
            continue;
        }
        let body = request["rawBody"]
            .as_str()
            .map_or_else(|| request["body"].to_string(), str::to_owned);
        let (status, result) = server
            .post(
                path,
                &body,
                request["contentType"]
                    .as_str()
                    .unwrap_or("application/json"),
            )
            .await;
        assert_eq!(
            status,
            exchange["response"]["status"].as_u64().unwrap() as u16,
            "{name}: {result}"
        );
        let expected = &exchange["response"]["body"];
        if status == StatusCode::OK.as_u16() {
            assert_eq!(&result, expected, "{name}");
        } else {
            let mut received = result["error"].as_object().unwrap().clone();
            let mut expected = expected["error"].as_object().unwrap().clone();
            assert!(
                !received
                    .remove("message")
                    .unwrap()
                    .as_str()
                    .unwrap()
                    .is_empty()
            );
            expected.remove("message");
            assert_eq!(received, expected, "{name}");
        }
    }
    server.stop().await;
}

#[tokio::test]
async fn serves_shared_symbol_file_exchanges_over_http() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let examples: Vec<Value> = serde_json::from_str(EXAMPLES).unwrap();
    for exchange in examples {
        let request = &exchange["request"];
        let path = request["path"].as_str().unwrap();
        if !matches!(path, "/api/v2/export" | "/api/v2/replay") {
            continue;
        }
        let (status, result) = server.post(path, &request["body"].to_string(), JSON).await;
        assert_eq!(
            u64::from(status),
            exchange["response"]["status"],
            "{}: {result}",
            exchange["name"]
        );
        let expected = &exchange["response"]["body"];
        if status == 200 {
            assert_eq!(&result, expected, "{}", exchange["name"]);
        } else {
            assert_eq!(result["error"]["code"], expected["error"]["code"]);
            assert_eq!(result["error"]["path"], expected["error"]["path"]);
        }
    }
    server.stop().await;
}

#[tokio::test]
async fn rejects_symbol_files_with_tampered_inputs_or_evidence() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let file = example("replay-edited");
    let path = "/api/v2/replay";
    for (pointer, replacement, code, error_path) in [
        (
            "/spec/model/rules/paths/0/1",
            json!(1),
            "invalid_model",
            "/spec/model/rules/paths/0/1",
        ),
        (
            "/spec/model/symbols/0/weight",
            json!(2),
            "bundle_mismatch",
            "/fingerprint",
        ),
        (
            "/spec/model/symbols/0/tiers/0/award",
            json!(301),
            "bundle_mismatch",
            "/fingerprint",
        ),
        (
            "/spec/versions/estimator",
            json!(2),
            "unsupported_api_version",
            "/spec/versions",
        ),
        (
            "/swaps/0/replacementSeed",
            json!(1),
            "invalid_swap",
            "/swaps/0",
        ),
        ("/kind", json!("diagnostic"), "bundle_mismatch", "/kind"),
        ("/checks/rtp", json!(false), "bundle_mismatch", "/checks"),
        (
            "/plan/forecast/versions/estimator",
            json!(2),
            "unsupported_api_version",
            "/plan/forecast/versions",
        ),
        (
            "/plan/forecast/sampleSize",
            json!(100_000),
            "bundle_mismatch",
            "/plan",
        ),
    ] {
        let mut tampered = file.clone();
        *tampered.pointer_mut(pointer).unwrap() = replacement;
        let (status, error) = server.post(path, &tampered.to_string(), JSON).await;
        assert_eq!(status, 422, "{pointer}: {error}");
        assert_eq!(error["error"]["code"], code, "{pointer}");
        assert_eq!(error["error"]["path"], error_path, "{pointer}");
    }

    let mut tampered = file.clone();
    let mut bytes = STANDARD
        .decode(file["shuffledSeeds"].as_str().unwrap())
        .unwrap();
    let first_seed = <[u8; 4]>::try_from(&bytes[..4]).unwrap();
    bytes.copy_within(4..8, 0);
    bytes[4..8].copy_from_slice(&first_seed);
    tampered["shuffledSeeds"] = json!(STANDARD.encode(&bytes));
    let (status, error) = server.post(path, &tampered.to_string(), JSON).await;
    assert_eq!(status, 422, "{error}");
    assert_eq!(error["error"]["path"], "/shuffledSeeds");

    let mut changed_path = example("replay-sampled");
    changed_path["spec"]["model"]["rules"]["paths"][1][2] = json!(2);
    let (status, error) = server.post(path, &changed_path.to_string(), JSON).await;
    assert_eq!(status, 422, "{error}");
    assert_eq!(error["error"]["path"], "/fingerprint");

    tampered = file.clone();
    tampered["sourceRunId"] = json!("00000000-0000-4000-8000-000000000001");
    let (status, error) = server.post(path, &tampered.to_string(), JSON).await;
    assert_eq!(status, 422, "{error}");
    assert_eq!(error["error"]["path"], "/sourceRunId");

    let raw = serde_json::to_string_pretty(&file).unwrap();
    for malformed in [
        raw.replacen("\"plan\":", r#""\u0070lan":null,"plan":"#, 1),
        raw.replacen("\"title\":", r#""bad":"\uD800","title":"#, 1),
        format!("{raw} true"),
    ] {
        let (status, error) = server.post(path, &malformed, JSON).await;
        assert_eq!(status, 400, "{error}");
        assert_eq!(error["error"]["code"], "malformed_json");
    }

    // A reversed object member order and changed display metadata preserve the
    // fingerprint. Array order still matters where it affects the math.
    let mut equivalent = file.clone();
    equivalent["spec"]["model"]["symbols"]
        .as_array_mut()
        .unwrap()
        .reverse();
    equivalent["spec"]["model"]["symbols"][0]["name"] = json!("New name");
    equivalent["spec"]["model"]["symbols"][0]["art"] = json!("new_art");
    equivalent["title"] = json!("New title 🟠");
    let raw = equivalent
        .as_object()
        .unwrap()
        .iter()
        .rev()
        .map(|(key, value)| format!("\"{key}\": {value}"))
        .collect::<Vec<_>>()
        .join(",\n");
    let (status, replayed) = server.post(path, &format!(" {{\n{raw}\n}} "), JSON).await;
    assert_eq!(status, 200, "{replayed}");
    assert_eq!(replayed["spec"], equivalent["spec"]);
    assert_eq!(replayed["title"], equivalent["title"]);
    assert_eq!(replayed["fingerprint"], file["fingerprint"]);
    server.stop().await;
}

#[tokio::test]
async fn symbol_file_limits_count_bytes_and_replay_compacts_whitespace() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let export_path = "/api/v2/export";
    let replay_path = "/api/v2/replay";
    let mut request = example("export-edited");
    request["title"] = json!("Art 🟠");
    let mut raw = request.to_string();
    raw.push_str(&" ".repeat(65_536 - raw.len()));
    assert_eq!(server.post(export_path, &raw, JSON).await.0, 200);
    raw.push(' ');
    assert_eq!(server.post(export_path, &raw, JSON).await.0, 413);

    let file = example("replay-edited").to_string();
    let padding = " ".repeat(16_777_216 - file.len());
    let mut raw = file.replacen("\"swaps\":[", &format!("\"swaps\":[{padding}"), 1);
    assert_eq!(raw.len(), 16_777_216);
    let (status, replayed) = server.post(replay_path, &raw, JSON).await;
    assert_eq!(status, 200, "{replayed}");
    assert_eq!(replayed["swaps"], example("replay-edited")["swaps"]);
    raw.push(' ');
    assert_eq!(server.post(replay_path, &raw, JSON).await.0, 413);
    server.stop().await;
}

#[tokio::test]
async fn symbol_files_preserve_the_first_fit_even_when_fresh_fitting_differs() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let mut request = example("export-edited");
    request["swaps"] = json!([]);
    let counts = json!([
        {"key":"0/1","count":60}, {"key":"1/1","count":12},
        {"key":"2/1","count":6}, {"key":"3/1","count":22}
    ]);
    let mut source = example("ten-seed-fit-high");
    source["model"]["symbols"][1]["weight"] = json!(2);
    source["model"]["symbols"].as_array_mut().unwrap().reverse();
    source["budget"] = json!(500);
    source["poolSize"] = json!(100);
    source["rtpMicros"] = json!(90_000_000);
    let (status, search) = server
        .post("/api/v2/search", &source.to_string(), JSON)
        .await;
    assert_eq!(status, 200, "{search}");
    assert_eq!(search["selected"]["index"], 1);
    let spec = &search["selected"]["spec"];
    assert_eq!(spec["quotas"], json!({"mode":"explicit","counts":counts}));
    assert_eq!(
        spec["fitBasis"],
        json!({
            "weights":[{"id":"a","weight":1},{"id":"b","weight":2}],
            "quotas":counts
        })
    );
    let mut refit = spec.clone();
    refit.as_object_mut().unwrap().remove("fitBasis");
    let (status, fresh) = server.post("/api/v2/plan", &refit.to_string(), JSON).await;
    assert_eq!(status, 200, "{fresh}");
    assert_eq!(fresh["targetVariance"], "151/100");

    let (status, run) = server.post("/api/v2/runs", &spec.to_string(), JSON).await;
    assert_eq!(status, 200, "{run}");
    request["spec"] = spec.clone();
    let (status, file) = server
        .post("/api/v2/export", &request.to_string(), JSON)
        .await;
    assert_eq!(status, 200, "{file}");
    assert_eq!(file["spec"], *spec);
    assert_eq!(file["plan"]["targetVariance"], "153/100");
    assert_eq!(file["plan"]["quotas"], counts);
    assert_eq!(
        file["fingerprint"],
        "d96481b8e58c834fabcb7ddcb2b29ac8267ee9a5358674ea94def341cd3e969f"
    );
    let bytes = STANDARD
        .decode(file["shuffledSeeds"].as_str().unwrap())
        .unwrap();
    assert_eq!(
        format!("{:x}", Sha256::digest(bytes)),
        "dfd9396923d109334ef0d1a264627c7ad6389f257831396aa8227f81c2a9c165"
    );
    let (status, replayed) = server.post("/api/v2/replay", &file.to_string(), JSON).await;
    assert_eq!(status, 200, "{replayed}");
    assert_eq!(replayed["spec"], *spec);
    assert_eq!(replayed["run"], run);
    assert_eq!(replayed["run"]["plan"], file["plan"]);
    assert_eq!(replayed["run"]["lastFillAt"], 211);
    assert_eq!(
        replayed["run"]["retained"]["counts"],
        json!([60, 12, 6, 22])
    );
    let (status, second_search) = server
        .post("/api/v2/search", &replayed["spec"].to_string(), JSON)
        .await;
    assert_eq!(status, 200, "{second_search}");
    assert_eq!(second_search["selected"]["index"], 0);
    assert_eq!(second_search["selected"]["spec"], *spec);

    let mut spec = example("sampled-run-with-unseen-key");
    let counts = json!([
        {"key":"0/1","count":1}, {"key":"1/2","count":0}, {"key":"1/1","count":0}
    ]);
    spec["quotas"] = json!({"mode":"explicit","counts":counts});
    spec["fitBasis"] = json!({
        "weights":[{"id":"a","weight":2},{"id":"b","weight":13},{"id":"c","weight":1}],
        "quotas":counts
    });
    request["spec"] = spec.clone();
    let (status, file) = server
        .post("/api/v2/export", &request.to_string(), JSON)
        .await;
    assert_eq!(status, 200, "{file}");
    assert_eq!(file["spec"]["fitBasis"]["quotas"], counts);
    assert_eq!(
        file["plan"]["quotas"],
        json!([
            {"key":"0/1","count":1}, {"key":"1/2","count":0}
        ])
    );
    let (status, replayed) = server.post("/api/v2/replay", &file.to_string(), JSON).await;
    assert_eq!(status, 200, "{replayed}");
    assert_eq!(replayed["spec"], spec);
    assert_eq!(replayed["run"]["plan"], file["plan"]);
    server.stop().await;
}

#[tokio::test]
async fn searches_again_and_generates_without_refitting_the_first_allocation() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let mut spec = example("ten-seed-fit-high");
    spec["model"]["symbols"][1]["weight"] = json!(2);
    spec["model"]["symbols"].as_array_mut().unwrap().reverse();
    spec["budget"] = json!(500);
    spec["poolSize"] = json!(100);
    spec["rtpMicros"] = json!(90_000_000);
    let search = |spec: &Value| {
        let body = spec.to_string();
        let server = &server;
        async move {
            let (status, result) = server.post("/api/v2/search", &body, JSON).await;
            assert_eq!(status, 200, "{result}");
            result
        }
    };
    let first = search(&spec).await;
    assert_eq!(first, search(&spec).await);
    assert_eq!(first["source"]["estimatedDraws"], "1234");
    assert_eq!(first["selected"]["estimate"]["estimatedDraws"], "202");
    let variant = &first["selected"]["spec"];
    assert_eq!(variant["model"]["symbols"][0]["id"], "b");
    assert_eq!(
        variant["fitBasis"]["weights"],
        json!([{"id":"a","weight":1},{"id":"b","weight":2}])
    );
    let second = search(variant).await;
    assert_eq!(second["selected"]["index"], 0);
    assert_eq!(second["selected"]["spec"], *variant);

    let (status, run) = server
        .post("/api/v2/runs", &variant.to_string(), JSON)
        .await;
    assert_eq!(status, 200, "{run}");
    assert_eq!(run["plan"]["quotas"], variant["fitBasis"]["quotas"]);
    assert_eq!(run["plan"]["projected"]["counts"], json!([60, 12, 6, 22]));
    assert_eq!(run["plan"]["targetVariance"], "153/100");

    let mut refit = variant.clone();
    refit.as_object_mut().unwrap().remove("fitBasis");
    refit["quotas"] = json!({"mode":"fitted"});
    let (status, plan) = server.post("/api/v2/plan", &refit.to_string(), JSON).await;
    assert_eq!(status, 200, "{plan}");
    assert_eq!(plan["projected"]["counts"], json!([60, 11, 8, 21]));
    assert_eq!(plan["targetVariance"], "151/100");

    spec["swaps"] = json!([]);
    let (status, error) = server.post("/api/v2/search", &spec.to_string(), JSON).await;
    assert_eq!(status, 422, "{error}");
    assert_eq!(error["error"]["path"], "/swaps");
    server.stop().await;
}

#[tokio::test]
async fn first_supported_trial_wins_an_exact_tie() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let mut spec = example("fair-line-plan");
    spec["model"]["symbols"][0]["tiers"][0]["award"] = json!(100);
    spec["rtpMicros"] = json!(50_000_000);
    let (status, result) = server.post("/api/v2/search", &spec.to_string(), JSON).await;
    assert_eq!(status, 200, "{result}");
    assert_eq!(result["trials"].as_array().unwrap().len(), 3);
    assert_eq!(result["trials"][1]["estimate"]["score"], "2/3");
    assert_eq!(result["trials"][2]["estimate"]["score"], "2/3");
    assert_eq!(result["finalists"][0]["index"], 1);
    assert_eq!(result["selected"]["index"], 1);
    server.stop().await;
}

#[tokio::test]
async fn matches_both_starter_plans_and_embeds_the_same_plan_in_a_run() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let vectors: Value = serde_json::from_str(VECTORS).unwrap();
    for starter in vectors["starters"].as_array().unwrap() {
        let request = starter["spec"].to_string();
        let (status, plan) = server.post("/api/v2/plan", &request, JSON).await;
        assert_eq!(status, 200, "{}: {plan}", starter["name"]);
        assert_eq!(plan, starter["plan"], "{}", starter["name"]);
    }
    let spec = example("complete-with-later-discards").to_string();
    let (status, plan) = server.post("/api/v2/plan", &spec, JSON).await;
    assert_eq!(status, 200, "{plan}");
    let (status, run) = server.post("/api/v2/runs", &spec, JSON).await;
    assert_eq!(status, 200, "{run}");
    assert_eq!(plan, run["plan"]);
    server.stop().await;
}

#[tokio::test]
async fn detail_validates_targets_and_quotas_without_fitting() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    for (field, value, code, pointer) in [
        (
            "hitMicros",
            json!(100_000_001),
            "invalid_run_spec",
            "/spec/hitMicros",
        ),
        (
            "rtpMicros",
            json!(15_000_000_001u64),
            "invalid_run_spec",
            "/spec/rtpMicros",
        ),
        (
            "quotas",
            json!({"mode":"explicit","counts":[{"key":"0/1","count":2}]}),
            "invalid_quota_total",
            "/spec/quotas/counts",
        ),
        (
            "quotas",
            json!({"mode":"explicit","counts":[{"key":"1/1","count":0},{"key":"0/1","count":1}]}),
            "invalid_quotas",
            "/spec/quotas/counts",
        ),
    ] {
        let mut request = example("detail-shared-winning-lines");
        request["spec"][field] = value;
        let (status, result) = server
            .post("/api/v2/detail", &request.to_string(), JSON)
            .await;
        assert_eq!(status, 422, "{result}");
        assert_eq!(result["error"]["code"], code);
        assert_eq!(result["error"]["path"], pointer);
    }
    server.stop().await;
}

#[tokio::test]
async fn swaps_different_winners_by_exact_return_and_ignores_presentation_in_the_hash() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let mut spec = example("complete-with-later-discards");
    let (status, losing) = server
        .post(
            "/api/v2/detail",
            &json!({"spec":spec,"seed":0}).to_string(),
            JSON,
        )
        .await;
    assert_eq!(status, 200);
    assert_eq!(
        losing,
        json!({"seed":0,"cells":["a","b","b"],"awards":[],"stakes":1,"key":"0/1"})
    );

    spec["model"]["symbols"][0]["tiers"][0]["award"] = json!(100);
    spec["rtpMicros"] = json!(50_000_000);
    for (seed, id) in [(1, "a"), (29, "b")] {
        let (status, winning) = server
            .post(
                "/api/v2/detail",
                &json!({"spec":spec,"seed":seed}).to_string(),
                JSON,
            )
            .await;
        assert_eq!(status, 200, "{winning}");
        assert_eq!(winning["key"], "1/1");
        assert_eq!(winning["awards"][0]["symbolId"], id);
    }
    let swaps = json!([{"retainedSeed":1,"replacementSeed":29}]);
    let (status, edited) = server
        .post(
            "/api/v2/swaps",
            &json!({"spec":spec,"swaps":swaps}).to_string(),
            JSON,
        )
        .await;
    assert_eq!(status, 200, "{edited}");
    // Independent fixture arithmetic puts seed 1 in slot 3 of [0, 8, 2, 1].
    assert_eq!(edited["shuffledSeeds"], "AAAAAAAAAAgAAAACAAAAHQ==");
    assert_eq!(
        edited["fingerprint"],
        "7242ecc7209264f268f111bc641dff66448f69dfee7fd4294c820bc4498223f4"
    );
    spec["model"]["symbols"][0]["art"] = json!("different");
    spec["model"]["symbols"][0]["name"] = json!("Illustrated");
    spec["model"]["symbols"].as_array_mut().unwrap().reverse();
    let (status, renamed) = server
        .post(
            "/api/v2/swaps",
            &json!({"spec":spec,"swaps":swaps}).to_string(),
            JSON,
        )
        .await;
    assert_eq!(status, 200, "{renamed}");
    assert_eq!(edited, renamed);

    spec["model"]["rows"] = json!(2);
    spec["model"]["rules"]["paths"] = json!([[0, 0, 0], [0, 0, 1], [0, 1, 0], [1, 0, 0]]);
    spec["model"]["symbols"][0]["tiers"][0]["award"] = json!(101);
    spec["rtpMicros"] = json!(12_500_000);
    // The original order is [4, 13, 5, 2]. Seeds 2 and 0 return 1/4 and
    // 101/400 respectively, which both display as 0.25 at two decimals.
    for (seed, key) in [(2, "1/4"), (0, "101/400")] {
        let (status, detail) = server
            .post(
                "/api/v2/detail",
                &json!({"spec":spec,"seed":seed}).to_string(),
                JSON,
            )
            .await;
        assert_eq!(status, 200, "{detail}");
        assert_eq!(detail["key"], key);
    }
    let swaps = json!([{"retainedSeed":2,"replacementSeed":0}]);
    let (status, error) = server
        .post(
            "/api/v2/swaps",
            &json!({"spec":spec,"swaps":swaps}).to_string(),
            JSON,
        )
        .await;
    assert_eq!(status, 422, "{error}");
    assert_eq!(error["error"]["code"], "invalid_swap");
    assert_eq!(error["error"]["path"], "/swaps/0");
    server.stop().await;
}

#[tokio::test]
async fn keeps_the_source_variance_when_the_new_weights_change_the_fit() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let mut spec = example("fair-line-plan");
    spec["model"]["symbols"] = json!([
        {"id":"a","art":"a","name":"A","weight":2,"tiers":[{"count":3,"award":100}]},
        {"id":"b","art":"b","name":"B","weight":1,"tiers":[{"count":3,"award":200}]},
        {"id":"c","art":"c","name":"C","weight":1,"tiers":[{"count":3,"award":300}]},
        {"id":"d","art":"d","name":"D","weight":1,"tiers":[{"count":3,"award":400}]}
    ]);
    spec["poolSize"] = json!(40);
    spec["rtpMicros"] = json!(125_000_000);
    spec["volatility"] = json!("high");
    let counts = json!([
        {"key":"0/1","count":20},{"key":"1/1","count":5},{"key":"2/1","count":5},
        {"key":"3/1","count":5},{"key":"4/1","count":5}
    ]);
    spec["quotas"] = json!({"mode":"explicit","counts":counts});
    let (status, refit) = server.post("/api/v2/plan", &spec.to_string(), JSON).await;
    assert_eq!(status, 200, "{refit}");
    spec["fitBasis"] = json!({"weights":[
        {"id":"a","weight":1},{"id":"b","weight":1},{"id":"c","weight":1},{"id":"d","weight":1}
    ], "quotas":counts});
    let (status, frozen) = server.post("/api/v2/plan", &spec.to_string(), JSON).await;
    assert_eq!(status, 200, "{frozen}");
    // A uniform source fit at mean 2.5 uses five of each hit and twenty
    // losses. The second moment is 15/4, and the mean squared is 25/16.
    assert_eq!(frozen["targetVariance"], "35/16");
    assert_ne!(refit["targetVariance"], "35/16");
    assert_eq!(frozen["projected"]["variance"], "35/16");
    assert_eq!(frozen["forecast"], refit["forecast"]);
    assert_eq!(frozen["estimatedDraws"], "625");
    assert_eq!(frozen["limitingKey"], "2/1");
    assert_eq!(frozen["quotas"], counts);
    let (status, run) = server.post("/api/v2/runs", &spec.to_string(), JSON).await;
    assert_eq!(status, 200, "{run}");
    assert_eq!(frozen, run["plan"]);
    spec["fitBasis"]["weights"]
        .as_array_mut()
        .unwrap()
        .swap(0, 1);
    let (status, error) = server.post("/api/v2/plan", &spec.to_string(), JSON).await;
    assert_eq!(status, 422, "{error}");
    assert_eq!(error["error"]["code"], "invalid_fit_basis");
    assert_eq!(error["error"]["path"], "/fitBasis/weights");
    server.stop().await;
}

#[tokio::test]
async fn bounds_utf8_requests_and_rejects_invalid_tokens_and_decoded_duplicates() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let path = "/api/v2/forecast";
    let mut spec = example("fair-line-forecast");
    spec["model"]["symbols"][0]["name"] = json!("é😀");
    let mut body = spec.to_string();
    body.push_str(&" ".repeat(65_536 - body.len()));
    assert_eq!(server.post(path, &body, JSON).await.0, 200);
    body.push(' ');
    let (status, error) = server.post(path, &body, JSON).await;
    assert_eq!(status, 413, "{error}");
    assert_eq!(error["error"]["code"], "request_too_large");

    let body = spec.to_string();
    let bad_utf8 = body.replace('é', "a").replace('😀', "b");
    let mut bad_utf8 = bad_utf8.into_bytes();
    let name_index = bad_utf8
        .windows(4)
        .position(|chunk| chunk == b"\"ab\"")
        .unwrap();
    bad_utf8[name_index + 1] = 0xff;
    let reply = server
        .exchange(path, &bad_utf8, JSON, LOCAL_ORIGIN, &server.cookie)
        .await;
    assert_eq!(reply.status, 400);
    assert_eq!(reply.body["error"]["path"], "");

    for body in [
        body.replace("\"weight\":1", r#""weight":1,"\u0077eight":2"#),
        body.replace("é😀", r"\uD800"),
        body.clone() + "{}",
    ] {
        let (status, error) = server.post(path, &body, JSON).await;
        assert_eq!(status, 400, "{error}");
        assert_eq!(error["error"]["code"], "malformed_json");
        assert_eq!(error["error"]["path"], "");
    }
    for token in ["1.0", "1e0", "\"1\"", "true"] {
        let body = body.replacen("\"weight\":1", &format!("\"weight\":{token}"), 1);
        let (status, error) = server.post(path, &body, JSON).await;
        assert_eq!(status, 422, "{error}");
        assert_eq!(error["error"]["code"], "invalid_run_spec");
        assert_eq!(error["error"]["path"], "/model/symbols/0/weight");
    }
    spec["model"]["symbols"][0]["~wrong/field"] = json!(true);
    let (status, error) = server.post(path, &spec.to_string(), JSON).await;
    assert_eq!(status, 422);
    assert_eq!(error["error"]["path"], "/model/symbols/0/~0wrong~1field");
    spec["model"]["symbols"][0]
        .as_object_mut()
        .unwrap()
        .remove("~wrong/field");
    spec["model"]["symbols"][0]["x".repeat(1025)] = json!(true);
    let (status, error) = server.post(path, &spec.to_string(), JSON).await;
    assert_eq!(status, 422);
    assert_eq!(error["error"]["path"], "/model/symbols/0");
    server.stop().await;
}

#[tokio::test]
async fn guards_symbol_requests_before_validating_the_body() {
    let site = common::site();
    let server = Server::start(&site).await;
    for path in [
        "/api/v2/forecast",
        "/api/v2/plan",
        "/api/v2/runs",
        "/api/v2/detail",
        "/api/v2/swaps",
        "/api/v2/export",
        "/api/v2/replay",
    ] {
        let reply = server.exchange(path, b"{", JSON, LOCAL_ORIGIN, "").await;
        assert_eq!(reply.status, 401);
        assert_eq!(reply.body["error"]["code"], "unauthenticated");
        let reply = server
            .exchange(path, b"{", JSON, "http://elsewhere", &server.cookie)
            .await;
        assert_eq!(reply.status, 403);
        assert_eq!(reply.body["error"]["code"], "forbidden_origin");
        let (status, error) = server.post(path, "{", JSON).await;
        assert_eq!(status, 400);
        assert_eq!(error["error"]["code"], "malformed_json");
    }
    server.stop().await;
}

#[tokio::test]
async fn rejects_the_v1_contract_at_the_v2_route() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let exchanges: Vec<Value> = serde_json::from_str(V1_EXAMPLES).unwrap();
    let exchange = exchanges
        .iter()
        .find(|exchange| exchange["name"] == "unsupported-version")
        .unwrap();
    let request = &exchange["request"];
    let (status, error) = server
        .post(
            request["path"].as_str().unwrap(),
            &request["body"].to_string(),
            JSON,
        )
        .await;
    assert_eq!(status, 422, "{error}");
    assert_eq!(error["error"]["code"], "invalid_run_spec");
    assert_eq!(error["error"]["path"], "/versions");
    server.stop().await;
}

#[tokio::test]
async fn a_disconnected_forecast_keeps_the_shared_slot_until_manual_retry_can_succeed() {
    let mut site = common::site().without_static().runs(1);
    let (entered, ready) = oneshot::channel();
    let (release, released) = std::sync::mpsc::channel::<()>();
    let gate = Mutex::new(Some((entered, released)));
    site.gate = Some(emotiona_api::RunGate::new(move || {
        if let Some((entered, released)) = gate.lock().unwrap().take() {
            let _ = entered.send(());
            let _ = released.recv_timeout(WAIT);
        }
    }));
    let server = Server::start(&site).await;
    let forecast = example("sampled-sparse-forecast").to_string();
    let client = server
        .send(
            "/api/v2/forecast",
            forecast.as_bytes(),
            JSON,
            LOCAL_ORIGIN,
            &server.cookie,
        )
        .await;
    tokio::time::timeout(WAIT, ready).await.unwrap().unwrap();
    drop(client);

    let run = example("complete-with-later-discards").to_string();
    let reply = server
        .exchange(
            "/api/v2/runs",
            run.as_bytes(),
            JSON,
            LOCAL_ORIGIN,
            &server.cookie,
        )
        .await;
    assert_eq!(reply.status, 503);
    assert_eq!(reply.body["error"]["code"], "service_busy");
    assert!(reply.headers.lines().any(|line| line == "retry-after: 1"));

    release.send(()).unwrap();
    // Observing the slot return also waits for the detached forecast worker.
    drop(
        tokio::time::timeout(WAIT, site.run_limit.acquire())
            .await
            .unwrap()
            .unwrap(),
    );
    let (status, result) = server.post("/api/v2/runs", &run, JSON).await;
    assert_eq!(status, 200, "{result}");
    assert_eq!(result["lastFillAt"], 30);
    server.stop().await;
}

#[tokio::test]
async fn rejects_excess_draw_work_and_packs_both_maximum_arrays() {
    let site = common::site().without_static();
    let server = Server::start(&site).await;
    let mut spec = example("fair-line-plan");
    spec["budget"] = json!(500_000);
    spec["model"]["columns"] = json!(8);
    spec["model"]["rows"] = json!(5);
    spec["model"]["symbols"] = json!((0..12).map(|index| json!({
        "id": format!("symbol{index}"), "name": format!("Symbol {index}"), "art": "a", "weight": 1,
        "tiers": [{"count": 3,"award": 100}]
    })).collect::<Vec<_>>());
    spec["model"]["rules"]["paths"] = json!(
        (0..64)
            .map(|index| { vec![index % 5, (index / 5) % 5, index / 25, 0, 0, 0, 0, 0] })
            .collect::<Vec<_>>()
    );
    let (status, error) = server.post("/api/v2/runs", &spec.to_string(), JSON).await;
    assert_eq!(status, 422);
    assert_eq!(error["error"]["code"], "model_limit");
    assert_eq!(error["error"]["path"], "/budget");
    assert!(
        error["error"]["message"]
            .as_str()
            .unwrap()
            .contains("draw work units")
    );

    // Among five cells and two symbols exactly one symbol has at least three
    // occurrences. With the same award on both, every grid pays exactly 1×.
    spec["model"] = json!({"columns":5,"rows":1,"rules":{"mode":"any"},"symbols":[
        {"id":"a","art":"a","name":"A","weight":1,"tiers":[{"count":3,"award":100}]},
        {"id":"b","art":"b","name":"B","weight":1,"tiers":[{"count":3,"award":100}]}
    ]});
    let first_seed = u32::MAX - 499_999;
    spec["seed"] = json!(first_seed);
    spec["poolSize"] = json!(500_000);
    spec["rtpMicros"] = json!(100_000_000);
    spec["hitMicros"] = json!(100_000_000);
    let reply = server
        .exchange(
            "/api/v2/runs",
            spec.to_string().as_bytes(),
            JSON,
            LOCAL_ORIGIN,
            &server.cookie,
        )
        .await;
    assert_eq!(reply.status, 200, "{}", reply.body);
    assert!(reply.body_len < 8_388_608);
    let run = reply.body;
    assert_eq!(run["retained"]["count"], 500_000);
    assert_eq!(run["lastFillAt"], 500_000);
    assert_eq!(run["keys"], json!(["0/1", "1/1"]));
    let keys = run["drawKeys"].as_str().unwrap();
    let seeds = run["shuffledSeeds"].as_str().unwrap();
    assert_eq!(keys.len(), 1_333_336);
    assert_eq!(seeds.len(), 2_666_668);
    let keys = STANDARD.decode(keys).unwrap();
    assert_eq!(keys.len(), 1_000_000);
    assert!(keys.chunks_exact(2).all(|key| key == [0, 1]));
    let seeds = STANDARD.decode(seeds).unwrap();
    assert_eq!(seeds.len(), 2_000_000);
    let mut sorted: Vec<_> = seeds
        .chunks_exact(4)
        .map(|seed| u32::from_be_bytes(seed.try_into().unwrap()))
        .collect();
    sorted.sort_unstable();
    assert!(sorted.into_iter().eq(first_seed..=u32::MAX));
    server.stop().await;
}
