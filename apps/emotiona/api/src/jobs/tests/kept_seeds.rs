//! The latest kept seeds, their award split, and replaying one mid-run.

use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
    time::Duration,
};

use axum::{
    Router,
    body::Body,
    http::{
        Request,
        header::{COOKIE, HOST},
    },
};
use emotiona_contract::{
    Amount,
    compute::ComputePool,
    generation::{AwardSplit, KeptSeed, MAX_LATEST_KEPT, RetentionPolicy, Settings},
};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use tokio::sync::Semaphore;
use tower::ServiceExt as _;

use super::super::{
    Error, generation, store,
    worker::{self, Checkpoints, tick_with_cache},
};
use super::{Store, account, checkpoint, id, result};

/// One Free Spins run, recorded before progress listed kept seeds: its frozen
/// input, the checkpoint and progress at 4,096 seeds, the finished result, and
/// the SHA-256 of the archive exported from it.
const SAVED: &str = include_str!(
    "../../../../../../libs/emotiona/contract/tests/fixtures/saved-free-spins-run.json"
);
/// What the API reports for that run now: the lists in progress at 4,096 seeds
/// and the kept-seeds document. Studio's decoder reads the same file.
const REPORTED: &str = include_str!(
    "../../../../../../libs/emotiona/contract/tests/fixtures/kept-seeds-free-spins-run.json"
);
const JOB: usize = 1;

/// Random entries and retriggers, so rounds range from one spin to many.
fn free_spins() -> Value {
    let mut draft: Value = serde_json::from_str(include_str!(
        "../../../../../../libs/emotiona/contract/tests/fixtures/free-spins-v5.json"
    ))
    .unwrap();
    draft["modes"][0]["independentWeights"] = json!([["a", 3], ["star", 2]]);
    draft["modes"][0].as_object_mut().unwrap().remove("strips");
    draft["freeSpins"]["entryThreshold"] = json!(8);
    draft
}

/// Rare payouts keep the run unsaturated throughout.
fn enqueue(auth: &crate::Auth, account: &crate::auth::CurrentAccount, seed_budget: u32) {
    let payouts = [
        1_000_000u64,
        3_000_000,
        4_000_000,
        16_000_000,
        37_000_000,
        862_000_000,
        5_000_000_000,
    ];
    let plan = serde_json::from_value(json!({
        "cap": "5000000000",
        "exacts": payouts.map(|payout| json!({
            "payout": payout.to_string(),
            "probability": {"numerator": "1", "denominator": "7"},
        })),
        "ranges": []
    }))
    .unwrap();
    let settings = Settings {
        seed_prefix: [0x2d; 24],
        seed_budget,
        evidence_seeds: 0,
        enumeration_limit: 1,
        max_retained: 84,
        retention_policy: RetentionPolicy::PerBucket,
    };
    let draft = serde_json::value::to_raw_value(&free_spins()).unwrap();
    let prepared = generation::prepare(Some(&draft), None, plan, settings, None).unwrap();
    store::enqueue_run(auth, account, &id(JOB), prepared, None).unwrap();
}

fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn saved() -> Value {
    serde_json::from_str(SAVED).unwrap()
}

fn text<'a>(saved: &'a Value, part: &str) -> &'a str {
    saved[part].as_str().unwrap()
}

fn parse(bytes: &[u8]) -> Value {
    serde_json::from_slice(bytes).unwrap()
}

/// A server with one run slot, as production runs on a small host.
struct Server {
    router: Router,
    run_limit: Arc<Semaphore>,
    cache: Arc<Checkpoints>,
    cookie: String,
}

impl Server {
    fn new(store: &Store, user: &str) -> Self {
        let cache = Arc::new(Checkpoints::default());
        let run_limit = Arc::new(Semaphore::new(1));
        let mut config = crate::Config::new(store.auth.clone());
        config.run_limit = run_limit.clone();
        let session = store.auth.sign_in(user, "test", "127.0.0.1").unwrap();
        Self {
            router: crate::app_with_checkpoints(config, cache.clone()).unwrap(),
            run_limit,
            cache,
            cookie: format!("__Host-emotiona_session={}", session.token),
        }
    }

    fn get(&self, resource: &str) -> impl Future<Output = (u16, Vec<u8>)> + Send + 'static {
        let request = Request::builder()
            .uri(format!("/api/generation/jobs/{}/{resource}", id(JOB)))
            .header(HOST, "127.0.0.1:4173")
            .header(COOKIE, &self.cookie)
            .body(Body::empty())
            .unwrap();
        let response = self.router.clone().oneshot(request);
        async move {
            let response = response.await.unwrap();
            let status = response.status().as_u16();
            let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            (status, bytes.to_vec())
        }
    }

    async fn json(&self, resource: &str) -> Value {
        let (status, bytes) = self.get(resource).await;
        assert_eq!(
            status,
            200,
            "{resource}: {}",
            String::from_utf8_lossy(&bytes)
        );
        parse(&bytes)
    }
}

/// `payout -> [(ordinal, seed tag, base, feature)]` as a document lists it.
type Listed = BTreeMap<String, Vec<(u64, String, u64, u64)>>;

fn listed(buckets: &Value) -> Listed {
    buckets
        .as_array()
        .unwrap()
        .iter()
        .filter(|bucket| bucket.get("latestKept").is_some())
        .map(|bucket| {
            let payout = bucket["payout"].as_str().unwrap();
            let seeds = bucket["latestKept"]
                .as_array()
                .unwrap()
                .iter()
                .map(|seed| {
                    assert_eq!(seed["payout"], payout);
                    let part = |name: &str| seed["split"][name].as_str().unwrap().parse().unwrap();
                    (
                        seed["ordinal"].as_u64().unwrap(),
                        seed["seedTag"].as_str().unwrap().to_owned(),
                        part("base"),
                        part("feature"),
                    )
                })
                .collect();
            (payout.to_owned(), seeds)
        })
        .collect()
}

/// Read a split off a replayed ledger by following feature entries and exits.
fn ledger_split(trace: &Value) -> (u64, u64) {
    let mut open_features = 0;
    let (mut base, mut feature) = (0, 0);
    for event in trace["events"].as_array().unwrap() {
        let delta: u64 = event["delta"].as_str().unwrap().parse().unwrap();
        match event["payload"]["kind"].as_str().unwrap() {
            "feature-entered" => open_features += 1,
            "feature-exited" => open_features -= 1,
            "award-applied" if open_features > 0 => feature += delta,
            "award-applied" => base += delta,
            _ => {}
        }
    }
    (base, feature)
}

/// The list a finished result implies once `searched` seeds had been scanned.
async fn expected(server: &Server, result: &Value, searched: u64) -> Listed {
    let mut expected = Listed::new();
    for bucket in result["pool"]["buckets"].as_array().unwrap() {
        let mut seeds = Vec::new();
        for outcome in bucket["outcomes"].as_array().unwrap().iter().rev() {
            let ordinal = outcome["ordinal"].as_u64().unwrap();
            if ordinal >= searched || seeds.len() == 8 {
                continue;
            }
            let tag: String = outcome["seed"].as_array().unwrap()[..4]
                .iter()
                .map(|byte| format!("{:02x}", byte.as_u64().unwrap()))
                .collect();
            let (base, feature) = ledger_split(&server.json(&format!("trace/{ordinal}")).await);
            assert_eq!((base + feature).to_string(), bucket["payout"]);
            seeds.push((ordinal, tag, base, feature));
        }
        if !seeds.is_empty() {
            expected.insert(bucket["payout"].as_str().unwrap().to_owned(), seeds);
        }
    }
    expected
}

fn without_latest_kept(mut progress: Value) -> Value {
    for bucket in progress["pool"]["buckets"].as_array_mut().unwrap() {
        bucket.as_object_mut().unwrap().remove("latestKept");
    }
    progress
}

fn export(store: &Store, cache: &Checkpoints, input: &[u8], result: &[u8]) -> Vec<u8> {
    let account = account(&store.auth);
    let evidence = store::evidence(&store.auth, &account, &id(JOB)).unwrap();
    let verified = cache.verified(&store.auth, &account, evidence).unwrap();
    let kind = emotiona_export::Kind::Verified;
    let origin = emotiona_export::Origin {
        run_id: id(JOB),
        revision_id: None,
        input_digest: sha(input),
        result_digest: sha(result),
    };
    let (origin, package) = verified
        .stage_package(kind, origin, Default::default(), None, 32 << 20)
        .unwrap();
    verified
        .check_package(
            &package,
            kind,
            &origin,
            Default::default(),
            None,
            &ComputePool::single_threaded(),
        )
        .unwrap();
    package
}

#[tokio::test]
async fn kept_seeds_agree_from_the_search_through_the_result_and_reopening() {
    let store = Store::new();
    let account = account(&store.auth);
    let owner = store.owner("a");
    let before = saved();
    enqueue(&store.auth, &account, 6_000);
    let server = Server::new(&store, "a");

    tick_with_cache(&store.auth, false, &server.cache, || true).unwrap();
    let (cursor, ordinals, _, _) = checkpoint(&store.auth, owner, JOB);
    assert_eq!(cursor, 4_096);
    let middle = server.json("progress").await;
    assert_eq!(server.get("kept-seeds").await.0, 404, "no result yet");

    tick_with_cache(&store.auth, false, &server.cache, || true).unwrap();
    let (_, _, state, _) = checkpoint(&store.auth, owner, JOB);
    assert_eq!(state, "succeeded");
    let finished = result(&store.auth, owner, JOB);
    let outcome = parse(&finished);

    // Everything saved or exported is what the previous version wrote.
    let input = store::evidence(&store.auth, &account, &id(JOB))
        .unwrap()
        .input;
    assert_eq!(String::from_utf8_lossy(&input), text(&before, "input"));
    assert_eq!(
        String::from_utf8_lossy(&ordinals),
        text(&before, "checkpoint")
    );
    assert!(finished == text(&before, "result").as_bytes());
    assert_eq!(
        without_latest_kept(middle.clone()),
        parse(text(&before, "progress").as_bytes())
    );
    assert_eq!(
        sha(&export(&store, &server.cache, &input, &finished)),
        text(&before, "packageSha256")
    );

    // Progress and the result both list what the finished evidence implies.
    let halfway = expected(&server, &outcome, 4_096).await;
    assert_eq!(listed(&middle["pool"]["buckets"]), halfway);
    let end = expected(&server, &outcome, 6_000).await;
    assert_ne!(halfway, end);
    assert_eq!(
        listed(&server.json("progress").await["pool"]["buckets"]),
        end
    );
    let (status, warm) = server.get("kept-seeds").await;
    assert_eq!(status, 200);
    assert_eq!(listed(&parse(&warm)["buckets"]), end);
    assert_eq!(parse(&warm)["resultDigest"], sha(&finished));
    let in_progress: Vec<_> = middle["pool"]["buckets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|bucket| bucket["latestKept"].clone())
        .collect();
    assert_eq!(
        json!({ "progress": in_progress, "keptSeeds": parse(&warm) }),
        serde_json::from_str::<Value>(REPORTED).unwrap()
    );
    assert!(end.values().all(|seeds| seeds.len() <= 8));
    assert!(end.values().any(|seeds| seeds.len() == 8));
    let parts: BTreeSet<_> = end
        .values()
        .flatten()
        .map(|&(_, _, base, feature)| (base > 0, feature > 0))
        .collect();
    assert_eq!(
        parts,
        BTreeSet::from([(true, false), (false, true), (true, true)])
    );

    // A restarted server replays the listed seeds alone, for the same bytes.
    let reopened = Server::new(&store, "a");
    assert!(reopened.get("kept-seeds").await == (200, warm));
    let digest = store::evidence(&store.auth, &account, &id(JOB))
        .unwrap()
        .checkpoint_digest;
    assert!(!reopened.cache.is_warm(&digest));
}

#[test]
fn a_run_saved_before_kept_seeds_resumes_to_the_same_result() {
    let before = saved();
    let pool = ComputePool::single_threaded();
    let checkpoint = text(&before, "checkpoint").as_bytes();
    let (progress, _) = generation::evaluate(
        text(&before, "input").as_bytes(),
        text(&before, "snapshotHash"),
        6_000,
        4_096,
        checkpoint,
        None,
        &pool,
    )
    .unwrap();
    assert!(progress.result.unwrap() == text(&before, "result").as_bytes());
}

#[test]
fn a_paused_run_resumes_to_the_uninterrupted_result() {
    let store = Store::new();
    let account = account(&store.auth);
    let owner = store.owner("a");
    enqueue(&store.auth, &account, 6_000);
    tick_with_cache(&store.auth, false, &Checkpoints::default(), || true).unwrap();
    store::pause(&store.auth, &account, &id(JOB), true).unwrap();
    tick_with_cache(&store.auth, false, &Checkpoints::default(), || true).unwrap();
    assert_eq!(checkpoint(&store.auth, owner, JOB).0, 4_096);
    store::pause(&store.auth, &account, &id(JOB), false).unwrap();
    tick_with_cache(&store.auth, false, &Checkpoints::default(), || true).unwrap();
    assert!(result(&store.auth, owner, JOB) == text(&saved(), "result").as_bytes());
}

/// The same fingerprint a finished result stores for the round.
fn trace_hash(trace: &[u8]) -> String {
    let mut digest = Sha256::new_with_prefix(b"emotiona-lines-trace-v1\0");
    digest.update(trace);
    format!("{:x}", digest.finalize())
}

fn trace_hashes(result: &[u8]) -> BTreeMap<u64, String> {
    parse(result)["pool"]["buckets"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|bucket| bucket["outcomes"].as_array().unwrap())
        .map(|outcome| {
            (
                outcome["ordinal"].as_u64().unwrap(),
                outcome["traceHash"].as_str().unwrap().to_owned(),
            )
        })
        .collect()
}

async fn until_waiting(server: &Server, replays: usize) {
    tokio::time::timeout(Duration::from_secs(10), async {
        while server.cache.waiting_replays() < replays {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    })
    .await
    .expect("a replay never waited for the slot");
}

#[tokio::test]
async fn a_replay_waits_for_the_batch_that_holds_the_only_slot() {
    let store = Store::new();
    store.auth.create_member("b", "test").unwrap();
    let account = account(&store.auth);
    enqueue(&store.auth, &account, 6_000);
    let server = Server::new(&store, "a");
    let other = Server::new(&store, "b");
    tick_with_cache(&store.auth, false, &server.cache, || true).unwrap();
    let hashes = trace_hashes(text(&saved(), "result").as_bytes());

    // The second batch takes the slot, and publishes while the replay waits.
    let batch = server.run_limit.clone().acquire_owned().await.unwrap();
    let waiting = tokio::spawn(server.get("trace/2717"));
    until_waiting(&server, 1).await;
    // Seeds the run has not kept, and other members' runs, never wait.
    assert_eq!(server.get("trace/14").await.0, 404);
    assert_eq!(server.get("trace/5999").await.0, 404);
    let held = other.run_limit.clone().acquire_owned().await.unwrap();
    assert_eq!(other.get("trace/2717").await.0, 404);
    assert_eq!(other.get("kept-seeds").await.0, 404);
    drop(held);
    tick_with_cache(&store.auth, false, &server.cache, || true).unwrap();
    assert!(!waiting.is_finished());
    drop(batch);
    let (status, trace) = waiting.await.unwrap();
    assert_eq!(status, 200);
    assert_eq!(trace_hash(&trace), hashes[&2717]);
    assert!(server.get("trace/2717").await == (200, trace));
    assert_eq!(server.run_limit.available_permits(), 1);
}

#[tokio::test]
async fn a_replay_without_a_warm_checkpoint_plays_one_round() {
    let store = Store::new();
    let account = account(&store.auth);
    enqueue(&store.auth, &account, 6_000);
    tick_with_cache(&store.auth, false, &Checkpoints::default(), || true).unwrap();
    let hashes = trace_hashes(text(&saved(), "result").as_bytes());
    let restarted = Server::new(&store, "a");
    let (status, trace) = restarted.get("trace/3915").await;
    assert_eq!(status, 200);
    assert_eq!(trace_hash(&trace), hashes[&3915]);
    // Restoring the search would have left its checkpoint warm.
    let digest = store::evidence(&store.auth, &account, &id(JOB))
        .unwrap()
        .checkpoint_digest;
    assert!(!restarted.cache.is_warm(&digest));
}

#[tokio::test]
async fn only_a_few_replays_wait_and_the_rest_are_refused() {
    let store = Store::new();
    let account = account(&store.auth);
    enqueue(&store.auth, &account, 6_000);
    let server = Server::new(&store, "a");
    tick_with_cache(&store.auth, false, &server.cache, || true).unwrap();
    let batch = server.run_limit.clone().acquire_owned().await.unwrap();
    let waiting: Vec<_> = (0..8)
        .map(|_| tokio::spawn(server.get("trace/0")))
        .collect();
    until_waiting(&server, 8).await;
    let (status, refused) = server.get("trace/0").await;
    assert_eq!(status, 429);
    assert_eq!(parse(&refused)["error"]["path"], "worker_slots");
    drop(batch);
    for replay in waiting {
        assert_eq!(replay.await.unwrap().0, 200);
    }
    assert_eq!(server.cache.waiting_replays(), 0);
}

#[tokio::test(start_paused = true)]
async fn a_replay_stops_waiting_once_a_batch_outlives_its_lease() {
    let cache = Checkpoints::default();
    let run_limit = Arc::new(Semaphore::new(1));
    let _batch = run_limit.clone().acquire_owned().await.unwrap();
    let started = tokio::time::Instant::now();
    assert!(matches!(
        cache.replay_slot(&run_limit).await,
        Err(Error::Limit("worker_slots"))
    ));
    assert_eq!(started.elapsed(), Duration::from_secs(30));
    assert_eq!(cache.waiting_replays(), 0);
}

/// The real worker and a reader share one slot for a whole run.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn listed_seeds_replay_throughout_a_run_with_one_slot() {
    const BUDGET: u32 = 8 * 4_096;
    let store = Store::new();
    let account = account(&store.auth);
    let owner = store.owner("a");
    enqueue(&store.auth, &account, BUDGET);
    let server = Server::new(&store, "a");
    let worker = tokio::spawn(worker::run(
        store.auth.clone(),
        server.run_limit.clone(),
        false,
        server.cache.clone(),
    ));
    let mut replayed = BTreeMap::new();
    let mut cursors = BTreeSet::new();
    loop {
        let (cursor, _, state, failure) = checkpoint(&store.auth, owner, JOB);
        if state == "succeeded" {
            break;
        }
        assert!(
            matches!(state.as_str(), "queued" | "running"),
            "{state} {failure:?}"
        );
        tokio::time::sleep(Duration::from_millis(5)).await;
        let (status, progress) = server.get("progress").await;
        if status == 429 {
            // A publish replaced this checkpoint between the two reads.
            continue;
        }
        assert_eq!(status, 200);
        let newest = listed(&parse(&progress)["pool"]["buckets"])
            .into_values()
            .map(|seeds| seeds[0].0)
            .max();
        let Some(ordinal) = newest else { continue };
        let (status, trace) = server.get(&format!("trace/{ordinal}")).await;
        assert_eq!(status, 200, "{}", String::from_utf8_lossy(&trace));
        replayed.insert(ordinal, trace_hash(&trace));
        cursors.insert(cursor);
    }
    worker.abort();
    assert!(cursors.len() >= 3, "replayed only at {cursors:?}");
    let hashes = trace_hashes(&result(&store.auth, owner, JOB));
    for (ordinal, hash) in replayed {
        assert_eq!(hash, hashes[&ordinal], "seed {ordinal}");
    }
}

/// The largest lists any snapshot can carry: every payout a plan may freeze,
/// a full list for each, and every field at its widest.
#[test]
fn the_lists_in_a_progress_snapshot_stay_under_1_4_mb() {
    const PAYOUTS: usize = 1_024;
    let widest = KeptSeed {
        ordinal: emotiona_contract::generation::MAX_SEED_BUDGET - 1,
        seed_tag: "ffffffff".into(),
        payout: Amount(u64::MAX),
        split: AwardSplit {
            base: Amount(u64::MAX),
            feature: Amount(u64::MAX),
        },
    };
    let list = json!({ "latestKept": vec![widest; MAX_LATEST_KEPT] });
    assert_eq!(MAX_LATEST_KEPT, 8);
    let bytes = serde_json::to_vec(&list).unwrap().len() * PAYOUTS;
    println!("largest kept lists: {bytes} bytes");
    assert!(bytes < 1_400_000, "{bytes}");
}
