mod common;

use axum::{body::Body, http::header::CACHE_CONTROL};
use common::{PASSWORD, same_origin, sign_in, signed_in, site};
use serde_json::{Value, json};
use tower::ServiceExt as _;

const PATH: &str = "/api/generation/jobs";
const ID: &str = "00000000000000000000000000000001";

fn submission() -> Value {
    json!({
        "version": 1,
        "owner": common::MEMBER,
        "id": ID,
        "draft": {
            "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
            "id": "demo", "modeId": "base",
            "modes": [{
                "id": "base", "symbols": ["A"], "strips": [["A"], ["A"], ["A"], ["A"], ["A"]],
                "lines": [{"id": "middle", "rows": [1,1,1,1,1]}],
                "awards": [{"symbolId": "A", "count": 5, "amount": ["2"], "quantize": "exact"}]
            }]
        },
        "settings": {"firstSeed": 8, "seedCount": 130, "retainModulo": 4}
    })
}

async fn call(router: axum::Router, method: &str, path: &str, body: Value) -> (u16, Value) {
    let response = router
        .oneshot(
            same_origin(method, path)
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status().as_u16();
    if matches!(status, 200 | 202) {
        assert_eq!(response.headers()[CACHE_CONTROL], "private, no-store");
    }
    let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn submission_survives_two_clients_leaving_and_is_private_after_reopen() {
    let site = site();
    site.auth.create_member("other", PASSWORD).unwrap();
    let mut config = site.config();
    config.generation_stub = true;
    let router = emotiona_api::app(config);
    let first = signed_in(router.clone(), &site.sign_in().await);
    let second = signed_in(router, &site.sign_in().await);
    let (status, submitted) = call(first, "POST", PATH, submission()).await;
    assert_eq!(status, 202, "{submitted}");
    assert_eq!(submitted["state"], "queued");
    let mut same_math = submission();
    same_math["draft"]["id"] = json!("renamed");
    let (status, replay) = call(second, "POST", PATH, same_math).await;
    assert_eq!(status, 202);
    assert_eq!(replay["inputDigest"], submitted["inputDigest"]);

    let reopened = emotiona_api::Auth::open(&site.data_dir()).unwrap();
    let mut config = emotiona_api::Config::new(reopened);
    config.generation_stub = true;
    let router = emotiona_api::app(config);
    let path = format!("{PATH}/{ID}");
    let other = sign_in(router.clone(), "other", PASSWORD).await;
    let other = signed_in(router.clone(), &other);
    assert_eq!(call(other.clone(), "GET", &path, Value::Null).await.0, 404);
    assert_eq!(
        call(
            other.clone(),
            "POST",
            &format!("{path}/cancel"),
            json!({"owner":"other"})
        )
        .await
        .0,
        404
    );
    assert_eq!(
        call(other.clone(), "GET", &format!("{path}/result"), Value::Null)
            .await
            .0,
        404
    );
    assert_eq!(call(other, "POST", PATH, submission()).await.0, 409);
    let owner = sign_in(router.clone(), common::MEMBER, PASSWORD).await;
    let owner = signed_in(router, &owner);
    let (status, found) = call(owner.clone(), "GET", &path, Value::Null).await;
    assert_eq!(status, 200);
    assert_eq!(found, submitted);
    let mut changed = submission();
    changed["settings"]["seedCount"] = json!(131);
    assert_eq!(call(owner.clone(), "POST", PATH, changed).await.0, 409);
    assert_eq!(
        call(
            owner,
            "POST",
            &format!("{path}/cancel"),
            json!({"owner":common::MEMBER})
        )
        .await
        .1["state"],
        "cancelled"
    );
}
#[tokio::test]
async fn matching_retry_at_queue_capacity_uses_input_budget_but_status_does_not() {
    let site = site();
    let mut config = site.config();
    config.generation_stub = true;
    let router = signed_in(emotiona_api::app(config), &site.sign_in().await);
    let mut input = submission();
    let (status, admitted) = call(router.clone(), "POST", PATH, input.clone()).await;
    assert_eq!(status, 202);
    for n in 2..=4 {
        input["id"] = json!(format!("{n:032x}"));
        assert_eq!(
            call(router.clone(), "POST", PATH, input.clone()).await.0,
            202
        );
    }
    input["id"] = json!(format!("{:032x}", 5));
    let (status, error) = call(router.clone(), "POST", PATH, input).await;
    assert_eq!(status, 429);
    assert_eq!(error["error"]["path"], "queue");

    for _ in 5..32 {
        let (status, retry) = call(router.clone(), "POST", PATH, submission()).await;
        assert_eq!(status, 202);
        assert_eq!(retry, admitted);
    }
    let (status, error) = call(router.clone(), "POST", PATH, submission()).await;
    assert_eq!(status, 429);
    assert_eq!(error["error"]["path"], "input_budget");

    let path = format!("{PATH}/{ID}");
    assert_eq!(
        call(router.clone(), "GET", &path, Value::Null).await,
        (200, admitted.clone())
    );
    site.advance(60);
    assert_eq!(
        call(router, "POST", PATH, submission()).await,
        (202, admitted)
    );
}

async fn tcp_request(
    address: std::net::SocketAddr,
    method: &str,
    path: &str,
    cookie: &str,
    body: &str,
) -> String {
    use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};

    let mut client = tokio::net::TcpStream::connect(address).await.unwrap();
    client.write_all(format!(
        "{method} {path} HTTP/1.1\r\nHost: {address}\r\nOrigin: http://{address}\r\nCookie: {cookie}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    ).as_bytes()).await.unwrap();
    let mut response = String::new();
    client.read_to_string(&mut response).await.unwrap();
    response
}

#[tokio::test]
async fn network_worker_finishes_after_both_connections_close() {
    use std::time::Duration;
    use tokio::{net::TcpListener, sync::oneshot};

    let site = site();
    let first = site.sign_in().await;
    let second = site.sign_in().await;
    let mut config = site.config();
    config.generation_stub = true;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (stop, shutdown) = oneshot::channel();
    let server = tokio::spawn(emotiona_api::serve(
        listener,
        config,
        async move {
            shutdown.await.unwrap();
        },
        Duration::from_secs(5),
    ));
    for cookie in [&first, &second] {
        let response = tcp_request(address, "POST", PATH, cookie, &submission().to_string()).await;
        assert!(response.starts_with("HTTP/1.1 202 "), "{response}");
    }
    let path = format!("{PATH}/{ID}/result");
    let evidence = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let response = tcp_request(address, "GET", &path, &first, "").await;
            if response.starts_with("HTTP/1.1 200 ") {
                let (_, body) = response.split_once("\r\n\r\n").unwrap();
                break serde_json::from_str::<Value>(body).unwrap();
            }
            assert!(response.starts_with("HTTP/1.1 404 "), "{response}");
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(evidence["cursor"], 130);
    assert_eq!(evidence["retainedIds"].as_array().unwrap().len(), 33);
    stop.send(()).unwrap();
    assert!(server.await.unwrap().unwrap());
}

#[tokio::test]
async fn optimizer_admission_is_opt_in_and_rejects_an_unsupported_source() {
    let site = site();
    let off = signed_in(emotiona_api::app(site.config()), &site.sign_in().await);
    let mut config = site.config();
    config.generation_stub = true;
    let router = signed_in(emotiona_api::app(config), &site.sign_in().await);
    let mut input = submission();
    input["driver"] = json!("lines-optimizer-v1");
    input["draft"]["modes"][0]["symbols"] = json!(["A", "B"]);
    input["draft"]["modes"][0]["strips"][0] = json!(["A", "B"]);
    input["settings"] = json!({
        "iterations": 16, "samples": 32, "sampleSeed": vec![0; 32], "cap": "5000000",
        "targetRtp": "1500000",
        "awards": [{"symbolId":"A", "count":5, "min":"1000000", "max":"4000000", "increment":"1000000"}]
    });
    assert_eq!(call(off, "POST", PATH, input.clone()).await.0, 404);
    let mut unsupported = input.clone();
    let mode = unsupported["draft"]["modes"][0].as_object_mut().unwrap();
    mode.remove("strips");
    mode.insert(
        "independentWeights".into(),
        json!(vec![json!({"A":1,"B":1}); 5]),
    );
    assert_eq!(call(router.clone(), "POST", PATH, unsupported).await.0, 400);
    let (status, body) = call(router, "POST", PATH, input).await;
    assert_eq!(status, 202, "{body}");
    assert_eq!(body["state"], "queued");
}
