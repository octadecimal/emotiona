//! The process-wide compute pool: its environment setting, that every heavy
//! workload runs on it, and that the thread count never changes a response.

use crate::common;

use std::{
    collections::BTreeSet,
    io::{BufRead as _, BufReader, Read as _},
    net::SocketAddr,
    process::{Child, Command, Stdio},
    sync::{Arc, Barrier, Condvar, Mutex},
    thread,
    time::Duration,
};

use common::{MEMBER, TestSite, site};
use emotiona_contract::{
    Amount,
    compute::{ComputePool, MAX_COMPUTE_THREADS, default_compute_threads},
    resolution::resolve_lines,
    round::{play_resolved_round, play_resolved_round_bounded},
};
use emotiona_export::read_run_package_with_pool;
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use tokio::{
    io::{AsyncReadExt as _, AsyncWriteExt as _},
    net::{TcpListener, TcpStream},
    sync::oneshot,
    task::JoinHandle,
};

const JOBS: &str = "/api/generation/jobs";
const THREADS: [usize; 3] = [1, 2, 4];
const PATIENCE: Duration = Duration::from_secs(60);

fn id(value: u32) -> String {
    format!("{value:032x}")
}

struct Reply {
    status: u16,
    /// The strong `ETag` digest of an artifact, or empty.
    etag: String,
    body: Vec<u8>,
}

impl Reply {
    fn expect(self, status: u16) -> Self {
        let body = String::from_utf8_lossy(&self.body[..self.body.len().min(1024)]);
        assert_eq!(self.status, status, "{body}");
        self
    }

    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap()
    }
}

/// A signed-in browser talking to the service over TCP.
#[derive(Clone)]
struct Client {
    address: SocketAddr,
    cookie: String,
}

impl Client {
    async fn call(&self, method: &str, path: &str, value: Value) -> Reply {
        let body = if value.is_null() {
            String::new()
        } else {
            value.to_string()
        };
        let (address, cookie) = (self.address, &self.cookie);
        let request = format!(
            "{method} {path} HTTP/1.1\r\nHost: {address}\r\nOrigin: http://{address}\r\n\
             Cookie: {cookie}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\
             Connection: close\r\n\r\n{body}",
            body.len()
        );
        let mut stream = TcpStream::connect(address).await.unwrap();
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut response = Vec::new();
        stream.read_to_end(&mut response).await.unwrap();
        let split = response
            .windows(4)
            .position(|bytes| bytes == b"\r\n\r\n")
            .unwrap();
        let head = std::str::from_utf8(&response[..split]).unwrap();
        Reply {
            status: head.split(' ').nth(1).unwrap().parse().unwrap(),
            etag: head
                .lines()
                .find_map(|line| line.strip_prefix("etag: "))
                .unwrap_or_default()
                .trim_matches('"')
                .to_owned(),
            body: response[split + 4..].to_vec(),
        }
    }

    async fn get(&self, path: &str) -> Reply {
        self.call("GET", path, Value::Null).await
    }

    fn spawn(&self, method: &'static str, path: String, value: Value) -> JoinHandle<Reply> {
        let client = self.clone();
        tokio::spawn(async move { client.call(method, &path, value).await })
    }

    async fn result(&self, job: &str) -> Reply {
        tokio::time::timeout(PATIENCE, async {
            loop {
                let reply = self.get(&format!("{job}/result")).await;
                if reply.status == 200 {
                    return reply;
                }
                let reply = reply.expect(404);
                let state = self.get(job).await.json();
                assert!(
                    matches!(
                        state["state"].as_str(),
                        Some("queued" | "running" | "succeeded")
                    ),
                    "{state} {}",
                    reply.json()
                );
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("the job never finished")
    }
}

/// A running service whose config holds `pool`.
struct Service {
    client: Client,
    stop: oneshot::Sender<()>,
    server: JoinHandle<std::io::Result<bool>>,
}

impl Service {
    async fn start(site: &TestSite, pool: &Arc<ComputePool>) -> Self {
        let cookie = site.sign_in().await;
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (stop, shutdown) = oneshot::channel();
        let mut config = site.config();
        config.compute_pool = Some(pool.clone());
        let server = tokio::spawn(emotiona_api::serve(
            listener,
            config,
            async move {
                let _ = shutdown.await;
            },
            Duration::from_secs(5),
        ));
        Self {
            client: Client { address, cookie },
            stop,
            server,
        }
    }

    async fn stop(self) {
        self.stop.send(()).unwrap();
        assert!(self.server.await.unwrap().unwrap());
    }
}

/// Holds every worker of a pool until dropped, as a long engine workload would.
struct Saturated {
    release: Arc<(Mutex<bool>, Condvar)>,
    holder: Option<thread::JoinHandle<()>>,
}

impl Saturated {
    fn new(pool: &Arc<ComputePool>) -> Self {
        let workers = pool.threads();
        assert!(workers > 1, "a single-threaded pool has no workers to hold");
        let held = Arc::new(Barrier::new(workers + 1));
        let release = Arc::new((Mutex::new(false), Condvar::new()));
        let holder = {
            let (pool, held, release) = (pool.clone(), held.clone(), release.clone());
            thread::spawn(move || {
                pool.par_map_range(0..u32::try_from(workers).unwrap(), |_| {
                    held.wait();
                    let (released, signal) = &*release;
                    let mut released = released.lock().unwrap();
                    while !*released {
                        released = signal.wait(released).unwrap();
                    }
                });
            })
        };
        held.wait();
        Self {
            release,
            holder: Some(holder),
        }
    }
}

impl Drop for Saturated {
    fn drop(&mut self) {
        *self.release.0.lock().unwrap() = true;
        self.release.1.notify_all();
        let held = self.holder.take().unwrap().join();
        if !thread::panicking() {
            held.unwrap();
        }
    }
}

/// A 4x2 Hold & Spin game on evaluator 8.
fn hold_spin() -> Value {
    json!({
        "version": 1, "evaluatorVersion": 8, "streamVersion": 1,
        "id": "pool-hold-spin", "modeId": "base",
        "dimensions": {"reels": 4, "rows": 2},
        "modes": [
            {
                "id": "base", "symbols": ["A", "COIN"],
                "independentWeights": [["A", 2], ["COIN", 3]],
                "lines": [{"id": "top", "rows": [0, 0, 0, 0]}],
                "awards": [{"symbolId": "A", "count": 3, "amount": ["1"], "quantize": "exact"}],
                "winRules": {
                    "between": "sum", "stack": "highest", "wilds": [], "multipliers": [],
                    "rules": [{
                        "id": "paylines", "kind": "line", "direction": "left-to-right",
                        "minimum": 3, "priority": 10, "exclusive": false, "overlap": true,
                        "within": "highest-per-path", "symbols": ["A"], "awards": []
                    }]
                }
            },
            {
                "id": "hold-spin", "parent": "base",
                "independentWeights": [["A", 3], ["COIN", 7]],
                "awards": [{"symbolId": "A", "count": 3, "amount": ["5"], "quantize": "exact"}],
                "gridEffects": {
                    "repeat": "none", "limit": 0,
                    "actions": [{
                        "id": "lock-coins", "kind": "lock", "scope": "feature",
                        "select": {"kind": "symbol", "id": "COIN"}, "values": [["2000000", 1]]
                    }]
                }
            }
        ],
        "features": [{
            "modeId": "hold-spin", "priority": 10,
            "trigger": {
                "symbolId": "COIN", "from": ["base"], "entryThreshold": 3, "timing": "initial"
            },
            "behavior": {
                "kind": "reset", "initialSpins": 3, "carryTriggerHolds": true,
                "fullGridBonus": "10000000",
                "multiplier": {
                    "initial": 1, "increment": 0, "stepOn": "spin",
                    "resetPerSpin": false, "multiplyCoins": false
                }
            }
        }]
    })
}

/// A run over the hold-and-spin game whose plan covers every payout it finds.
fn generation(run: u32, seeds: u32) -> Value {
    let draft = hold_spin();
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let cap = Amount(200_000_000);
    let payouts: BTreeSet<Amount> = (0..u64::from(seeds))
        .map(|ordinal| {
            let mut seed = [0; 32];
            seed[24..].copy_from_slice(&ordinal.to_be_bytes());
            play_resolved_round(&snapshot, seed, snapshot.default_rules(Some(cap)))
                .unwrap()
                .allocation_payout()
                .unwrap()
        })
        .collect();
    let exacts: Vec<Value> = payouts
        .iter()
        .map(|payout| {
            json!({
                "payout": payout.0.to_string(),
                "probability": {"numerator": "1", "denominator": payouts.len().to_string()}
            })
        })
        .collect();
    json!({
        "version": 1, "driver": "lines-generation-v1", "id": id(run), "owner": MEMBER,
        "draft": draft,
        "plan": {"cap": cap.0.to_string(), "exacts": exacts, "ranges": []},
        "settings": {
            "seedPrefix": vec![0; 24], "seedBudget": seeds, "evidenceSeeds": seeds.min(64),
            "enumerationLimit": 0, "maxRetained": seeds
        }
    })
}

fn optimizer(run: u32) -> Value {
    json!({
        "version": 1, "driver": "lines-optimizer-v2", "id": id(run), "owner": MEMBER,
        "ephemeral": true, "draft": hold_spin(),
        "settings": {
            "config": {
                "preset": "custom", "generations": 2, "populationSize": 6,
                "trainingRounds": 64, "holdoutRounds": 256, "holdoutTopK": 3
            },
            "maxSeconds": 300, "sampleSeed": vec![9u8; 32], "cap": "200000000",
            "targetRtp": "960000", "targetHitPpm": 300_000,
            "priority": {"rtp": 85, "hit": 25, "edits": 10, "diversity": 10},
            "awards": [{
                "symbolId": "A", "count": 3,
                "min": "1000000", "max": "4000000", "increment": "500000"
            }]
        }
    })
}

/// The digests that name a finished run in later requests.
struct Finished {
    path: String,
    input: String,
    result: Reply,
}

impl Finished {
    async fn run(client: &Client, submission: Value) -> Self {
        let path = format!("{JOBS}/{}", submission["id"].as_str().unwrap());
        client.call("POST", JOBS, submission).await.expect(202);
        let result = client.result(&path).await;
        let input = client.get(&format!("{path}/input")).await.expect(200).etag;
        Self {
            path,
            input,
            result,
        }
    }

    fn selection(&self, extra: Value) -> Value {
        let mut selection = json!({
            "owner": MEMBER, "inputDigest": self.input, "resultDigest": self.result.etag
        });
        selection
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        selection
    }

    fn sample(&self, source: &str, rounds: u32) -> Value {
        self.selection(json!({"source": source, "seed": vec![3u8; 32], "rounds": rounds}))
    }
}

/// Starts the service binary with `threads` as `EMOTIONA_COMPUTE_THREADS`.
fn binary(data: &std::path::Path, threads: Option<&str>) -> Child {
    let mut command = Command::new(env!("CARGO_BIN_EXE_emotiona-api"));
    command
        .env("EMOTIONA_ADDR", "127.0.0.1:0")
        .env("EMOTIONA_DATA_DIR", data)
        .env_remove("EMOTIONA_STATIC_DIR")
        .env_remove("EMOTIONA_COMPUTE_THREADS")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    if let Some(threads) = threads {
        command.env("EMOTIONA_COMPUTE_THREADS", threads);
    }
    command.spawn().unwrap()
}

#[test]
fn the_service_reports_its_compute_threads_or_refuses_to_start() {
    let data = tempfile::tempdir().unwrap();
    let default = default_compute_threads().to_string();
    let maximum = MAX_COMPUTE_THREADS.to_string();
    for (setting, expected) in [
        (None, default.as_str()),
        (Some("1"), "1"),
        (Some("3"), "3"),
        (Some(maximum.as_str()), maximum.as_str()),
    ] {
        let mut child = binary(data.path(), setting);
        let mut first = String::new();
        BufReader::new(child.stderr.take().unwrap())
            .read_line(&mut first)
            .unwrap();
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(first.contains("listening on 127.0.0.1:"), "{first}");
        assert!(
            first.contains(&format!("compute threads {expected})")),
            "{setting:?}: {first}"
        );
    }
    for setting in ["0", "65", "-1", "two", "1.5", " 2", ""] {
        let mut child = binary(data.path(), Some(setting));
        let mut first = String::new();
        let mut stderr = BufReader::new(child.stderr.take().unwrap());
        stderr.read_line(&mut first).unwrap();
        if first.contains("listening on") {
            child.kill().unwrap();
        }
        stderr.read_to_string(&mut first).unwrap();
        let status = child.wait().unwrap();
        assert!(
            first.starts_with("error: invalid EMOTIONA_COMPUTE_THREADS: "),
            "{setting:?}: {first}"
        );
        assert_eq!(status.code(), Some(1), "{setting:?}");
    }
}

/// Every check runs on the test's single async thread, so any engine work on
/// it, or any request waiting for a pool worker, would stall the answers.
#[tokio::test]
async fn heavy_workloads_share_the_pool_while_http_and_sqlite_stay_responsive() {
    let site = site().runs(8);
    let pool = Arc::new(ComputePool::new(2).unwrap());
    let service = Service::start(&site, &pool).await;
    let client = &service.client;
    let run = Finished::run(client, generation(1, 24)).await;
    // A second process has no warm checkpoints, so its progress restores one.
    let cold = Service::start(&site, &pool).await;

    let saturated = Saturated::new(&pool);
    let heavy = [
        (
            "natural sample",
            client.spawn(
                "POST",
                format!("{}/sample", run.path),
                run.sample("natural", 300),
            ),
        ),
        (
            "export verification",
            client.spawn(
                "POST",
                format!("{}/package-readiness", run.path),
                run.selection(json!({})),
            ),
        ),
        (
            "cold restore",
            cold.client
                .spawn("GET", format!("{}/progress", run.path), Value::Null),
        ),
    ];
    client
        .call("POST", JOBS, generation(2, 24))
        .await
        .expect(202);
    let queued = format!("{JOBS}/{}", id(2));
    tokio::time::timeout(PATIENCE, async {
        while client.get(&queued).await.json()["state"] != "running" {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the worker never claimed the job");

    for _ in 0..40 {
        for path in ["/api/health", queued.as_str()] {
            let reply = tokio::time::timeout(Duration::from_secs(5), client.get(path))
                .await
                .unwrap_or_else(|_| panic!("{path} waited for the compute pool"))
                .expect(200);
            if path == queued {
                let job = reply.json();
                assert_eq!(
                    (&job["state"], &job["cursor"]),
                    (&json!("running"), &json!(0))
                );
            }
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    for (workload, request) in &heavy {
        assert!(
            !request.is_finished(),
            "{workload} finished without the shared pool"
        );
    }

    drop(saturated);
    for (workload, request) in heavy {
        let reply = tokio::time::timeout(PATIENCE, request)
            .await
            .unwrap_or_else(|_| panic!("{workload} never finished"));
        reply.unwrap().expect(200);
    }
    client.result(&queued).await;

    // The optimizer takes the same worker, so it gets its own turn.
    let saturated = Saturated::new(&pool);
    client.call("POST", JOBS, optimizer(3)).await.expect(202);
    let optimizing = format!("{JOBS}/{}", id(3));
    for _ in 0..40 {
        client.get("/api/health").await.expect(200);
        assert_eq!(
            client.get(&optimizing).await.expect(200).json()["cursor"],
            0
        );
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    drop(saturated);
    client.result(&optimizing).await;

    cold.stop().await;
    service.stop().await;
}

#[tokio::test]
async fn thread_counts_never_change_jobs_packages_or_samples() {
    let submission = generation(1, 300);
    let runs = THREADS.map(|threads| {
        let submission = submission.clone();
        tokio::spawn(async move {
            let site = site();
            let pool = Arc::new(ComputePool::new(threads).unwrap());
            let service = Service::start(&site, &pool).await;
            let client = &service.client;
            let run = Finished::run(client, submission).await;
            let mut seen = vec![("generation result", run.result.body.clone())];
            // 600 rounds cover two full sampling chunks and a partial one.
            for source in ["natural", "final"] {
                let sample = client
                    .call(
                        "POST",
                        &format!("{}/sample", run.path),
                        run.sample(source, 600),
                    )
                    .await
                    .expect(200);
                assert_eq!(sample.json()["draws"].as_array().unwrap().len(), 600);
                seen.push((source, sample.body));
            }
            let optimized = Finished::run(client, optimizer(2)).await;
            assert_eq!(optimized.result.json()["holdoutVerified"], true);
            seen.push(("optimizer result", optimized.result.body));
            client
                .call(
                    "POST",
                    &format!("{}/packages", run.path),
                    run.selection(json!({"id": id(0x20), "kind": "verified"})),
                )
                .await
                .expect(201);
            let package = client
                .get(&format!("{}/packages/{}", run.path, id(0x20)))
                .await
                .expect(200);
            seen.push(("package", package.body));
            service.stop().await;
            seen
        })
    });
    let mut seen = Vec::new();
    for run in runs {
        seen.push(run.await.unwrap());
    }
    for (threads, artifacts) in THREADS.iter().zip(&seen) {
        for ((artifact, expected), (_, actual)) in seen[0].iter().zip(artifacts) {
            assert!(
                actual == expected,
                "{artifact} differs at {threads} threads"
            );
        }
    }
    let (_, package) = seen[0].last().unwrap();
    let pool = ComputePool::new(4).unwrap();
    read_run_package_with_pool(package.as_slice(), None, &pool).unwrap();
}

/// A Free Spins round of well over 1,000 events, so a sample spends its budget of
/// 500,000 events at a known round beyond the first 256-round chunk.
fn long_free_spins() -> Value {
    let mut draft: Value = serde_json::from_str(include_str!(
        "../../../../../libs/emotiona/contract/tests/fixtures/free-spins-v5.json"
    ))
    .unwrap();
    draft["freeSpins"]["initialSpins"] = json!(75);
    draft["freeSpins"]["multiplierIncrement"] = json!(0);
    draft["freeSpins"]["retriggerThreshold"] = json!(15);
    let rules = draft["winRules"]["rules"].as_array_mut().unwrap();
    for copy in 0..6 {
        let mut rule = rules[1].clone();
        rule["id"] = json!(format!("a-pay-{copy}"));
        rules.push(rule);
    }
    draft
}

#[tokio::test]
async fn the_event_budget_stops_a_natural_sample_at_the_same_round_on_every_thread_count() {
    const MAX_EVENTS: usize = 500_000;
    let draft = long_free_spins();
    let cap = Amount(10_000_000_000);
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let rules = snapshot.default_rules(Some(cap));
    let play = |seed| play_resolved_round_bounded(&snapshot, seed, rules, usize::MAX).unwrap();
    let mut submission = generation(1, 1);
    submission["draft"] = draft.clone();
    submission["plan"] = json!({
        "cap": cap.0.to_string(), "ranges": [],
        "exacts": [{
            "payout": play([0; 32]).total(),
            "probability": {"numerator": "1", "denominator": "1"}
        }]
    });

    // Replays the documented sample stream to find the last affordable round.
    let mut spent = 0;
    let affordable = (0_u32..)
        .find(|index| {
            let seed = Sha256::new()
                .chain_update(b"emotiona-analysis-sampling-v1\0")
                .chain_update([3u8; 32])
                .chain_update(index.to_be_bytes())
                .finalize()
                .into();
            spent += play(seed).events().len();
            spent > MAX_EVENTS
        })
        .unwrap();
    assert!((257..512).contains(&affordable), "{affordable} rounds");

    let samples = THREADS.map(|threads| {
        let submission = submission.clone();
        tokio::spawn(async move {
            let site = site();
            let pool = Arc::new(ComputePool::new(threads).unwrap());
            let service = Service::start(&site, &pool).await;
            let client = &service.client;
            let run = Finished::run(client, submission).await;
            let path = format!("{}/sample", run.path);
            let within = client
                .call("POST", &path, run.sample("natural", affordable))
                .await
                .expect(200);
            let beyond = client
                .call("POST", &path, run.sample("natural", affordable + 1))
                .await
                .expect(422);
            service.stop().await;
            assert_eq!(
                beyond.json()["error"]["message"],
                "This sample exceeded its work budget. Try fewer rounds."
            );
            (within.body, beyond.body)
        })
    });
    let mut seen = Vec::new();
    for sample in samples {
        seen.push(sample.await.unwrap());
    }
    for (threads, sample) in THREADS.iter().zip(&seen) {
        assert!(
            *sample == seen[0],
            "the budget differs at {threads} threads"
        );
    }
}
