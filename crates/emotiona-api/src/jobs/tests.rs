use std::{
    env, fs,
    path::Path,
    process::{Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicI64, Ordering},
    },
    thread,
    time::{Duration, Instant, UNIX_EPOCH},
};

use serde_json::{Value, json};
use tokio::sync::{Semaphore, oneshot};

use crate::{Auth, Clock};

use super::{
    Error, Result,
    input::Submission,
    retention::RETENTION_SECONDS,
    store::{self, write},
    worker::{self, LEASE_SECONDS, Lease, evaluate, publish, run},
};

const START: i64 = 1_800_000_000;
const RECOVERY_BUFFER: &str = "EMOTIONA_GENERATION_TEST_DATA";

fn open(dir: &Path, now: impl Fn() -> i64 + Send + Sync + 'static) -> Auth {
    Auth::open(dir).unwrap().with_clock(Clock::new(move || {
        UNIX_EPOCH + Duration::from_secs(now().try_into().unwrap())
    }))
}

struct Store {
    dir: tempfile::TempDir,
    clock: Arc<AtomicI64>,
    auth: Auth,
}

impl Store {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let clock = Arc::new(AtomicI64::new(START));
        let time = clock.clone();
        let auth = open(dir.path(), move || time.load(Ordering::SeqCst));
        auth.create_member("a", "test").unwrap();
        Self { dir, clock, auth }
    }

    fn reopen(&self) -> Auth {
        let time = self.clock.clone();
        open(self.dir.path(), move || time.load(Ordering::SeqCst))
    }

    fn advance(&self, seconds: i64) {
        self.clock.fetch_add(seconds, Ordering::SeqCst);
    }

    fn owner(&self, name: &str) -> i64 {
        self.auth
            .db()
            .query_row(
                "SELECT id FROM accounts WHERE username = ?1",
                [name],
                |row| row.get(0),
            )
            .unwrap()
    }
}

fn id(n: usize) -> String {
    format!("{n:032x}")
}

fn input(seeds: u32, symbol: &str, stops: usize) -> Value {
    let strip = vec![symbol; stops];
    json!({
        "version": 1,
        "owner": "a",
        "id": id(1),
        "draft": {
            "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
            "id": "demo", "modeId": "base",
            "modes": [{
                "id": "base", "symbols": [symbol],
                "strips": [strip, strip, strip, strip, strip],
                "lines": [{"id": "middle", "rows": [1,1,1,1,1]}],
                "awards": [{"symbolId": symbol, "count": 5, "amount": ["2"], "quantize": "exact"}]
            }]
        },
        "settings": {"firstSeed": 8, "seedCount": seeds, "retainModulo": 4}
    })
}

fn submit(auth: &Auth, owner: i64, job: usize, input: &Value) -> Result<store::Job> {
    let submission: Submission = serde_json::from_str(&input.to_string())?;
    let prepared = submission.prepare()?;
    write(auth, |tx, now| {
        store::insert(tx, owner, &id(job), prepared, now)
    })
}

fn claim(auth: &Auth) -> Result<Option<Lease>> {
    worker::claim(auth, || true)
}

fn tick(auth: &Auth) -> Result<()> {
    worker::tick(auth, || true)
}

fn checkpoint(auth: &Auth, owner: i64, job: usize) -> (u32, Vec<u8>, String, Option<String>) {
    auth.db().query_row(
        "SELECT cursor, retained, state, failure FROM generation_jobs WHERE owner = ?1 AND id = ?2",
        (owner, id(job)),
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    ).unwrap()
}

fn result(auth: &Auth, owner: i64, job: usize) -> Vec<u8> {
    auth.db().query_row(
        "SELECT bytes FROM generation_artifacts WHERE owner = ?1 AND job_id = ?2 AND kind = 'result'",
        (owner, id(job)), |row| row.get(0),
    ).unwrap()
}

#[test]
#[ignore = "entry point for the crash-recovery test subprocess"]
fn worker_process_entry() {
    let data = env::var_os(RECOVERY_BUFFER).unwrap();
    let data = Path::new(&data);
    let auth = open(data, || START);
    tick(&auth).unwrap();
    let lost = claim(&auth).unwrap().unwrap();
    assert_eq!(lost.cursor, 64);
    fs::write(data.join("checkpoint-saved"), []).unwrap();
    loop {
        thread::park();
    }
}

#[test]
fn hard_kill_recovers_exact_stream_position_and_result() {
    let store = Store::new();
    let owner = store.owner("a");
    let draft = input(130, "A", 1);
    submit(&store.auth, owner, 1, &draft).unwrap();
    let mut child = Command::new(env::current_exe().unwrap())
        .args(["--ignored", "--exact", "jobs::tests::worker_process_entry"])
        .env(RECOVERY_BUFFER, store.dir.path())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(15);
    let ready = loop {
        if store.dir.path().join("checkpoint-saved").exists() {
            break true;
        }
        if child.try_wait().unwrap().is_some() || Instant::now() >= deadline {
            break false;
        }
        thread::sleep(Duration::from_millis(10));
    };
    if child.try_wait().unwrap().is_none() {
        child.kill().unwrap();
    }
    assert!(!child.wait().unwrap().success());
    assert!(
        ready,
        "worker never committed the checkpoint and acquired the lost lease"
    );

    let reopened = store.reopen();
    assert_eq!(checkpoint(&reopened, owner, 1).0, 64);
    assert!(claim(&reopened).unwrap().is_none());
    store.advance(LEASE_SECONDS);
    tick(&reopened).unwrap();
    assert_eq!(checkpoint(&reopened, owner, 1).0, 128);
    tick(&reopened).unwrap();

    submit(&reopened, owner, 2, &draft).unwrap();
    for _ in 0..3 {
        tick(&reopened).unwrap();
    }
    let resumed = result(&reopened, owner, 1);
    assert_eq!(resumed, result(&reopened, owner, 2));
    let evidence: Value = serde_json::from_slice(&resumed).unwrap();
    assert_eq!(evidence["cursor"], 130);
    let expected: Vec<_> = (2..=34).map(|index| index * 4).collect();
    assert_eq!(evidence["retainedIds"], json!(expected));
}

#[tokio::test]
async fn idle_poll_keeps_the_only_run_slot_free_and_reclaims_expired_jobs() {
    let store = Store::new();
    let owner = store.owner("a");
    submit(&store.auth, owner, 1, &input(1, "A", 1)).unwrap();
    tick(&store.auth).unwrap();
    store.advance(RETENTION_SECONDS);

    let limit = Arc::new(Semaphore::new(1));
    let slots = limit.clone();
    let time = store.clock.clone();
    let (send, receive) = oneshot::channel();
    let first_poll = std::sync::Mutex::new(Some(send));
    let auth = store.auth.clone().with_clock(Clock::new(move || {
        if let Some(send) = first_poll.lock().unwrap().take() {
            let _ = send.send(slots.available_permits());
        }
        UNIX_EPOCH + Duration::from_secs(time.load(Ordering::SeqCst).try_into().unwrap())
    }));
    let task = tokio::spawn(run(auth, limit));
    let free_slots = tokio::time::timeout(Duration::from_secs(5), receive)
        .await
        .unwrap()
        .unwrap();
    // The first poll samples time inside its database transaction, so querying
    // through the same connection waits for that poll to commit cleanup.
    let jobs: i64 = store
        .auth
        .db()
        .query_row("SELECT count(*) FROM generation_jobs", [], |row| row.get(0))
        .unwrap();
    task.abort();
    let _ = task.await;

    assert_eq!(jobs, 0);
    assert_eq!(free_slots, 1, "an idle poll occupied the only run slot");
}

#[tokio::test]
async fn contended_worker_cleans_up_and_queues_for_the_next_run_slot() {
    let store = Store::new();
    let owner = store.owner("a");
    let draft = input(1, "A", 1);
    submit(&store.auth, owner, 1, &draft).unwrap();
    tick(&store.auth).unwrap();
    submit(&store.auth, owner, 2, &draft).unwrap();
    store.advance(RETENTION_SECONDS);

    let limit = Arc::new(Semaphore::new(1));
    let held = limit.try_acquire().unwrap();
    let time = store.clock.clone();
    let (send, receive) = oneshot::channel();
    let second_poll = std::sync::Mutex::new(Some(send));
    let polls = AtomicI64::new(0);
    let auth = store.auth.clone().with_clock(Clock::new(move || {
        if polls.fetch_add(1, Ordering::SeqCst) == 1 {
            let _ = second_poll.lock().unwrap().take().unwrap().send(());
        }
        UNIX_EPOCH + Duration::from_secs(time.load(Ordering::SeqCst).try_into().unwrap())
    }));
    let task = tokio::spawn(run(auth, limit.clone()));
    tokio::time::timeout(Duration::from_secs(5), receive)
        .await
        .unwrap()
        .unwrap();
    let jobs: i64 = store
        .auth
        .db()
        .query_row("SELECT count(*) FROM generation_jobs", [], |row| row.get(0))
        .unwrap();
    assert_eq!(jobs, 1);
    assert_eq!(checkpoint(&store.auth, owner, 2).2, "queued");

    drop(held);
    assert!(
        limit.try_acquire().is_err(),
        "a new request skipped the waiting worker"
    );
    let _slot = tokio::time::timeout(Duration::from_secs(5), limit.acquire())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(checkpoint(&store.auth, owner, 2).2, "succeeded");
    task.abort();
    let _ = task.await;
}

#[test]
fn password_reset_preserves_an_active_batch() {
    let store = Store::new();
    let owner = store.owner("a");
    submit(&store.auth, owner, 1, &input(1, "A", 1)).unwrap();
    let lease = claim(&store.auth).unwrap().unwrap();

    store.auth.reset_password("a", "test").unwrap();

    assert!(publish(&store.auth, &lease, evaluate(&lease)).unwrap());
    assert_eq!(checkpoint(&store.auth, owner, 1).2, "succeeded");
}

#[test]
fn cancelling_a_claimed_job_frees_queue_capacity_but_fences_its_batch() {
    let store = Store::new();
    let auth = &store.auth;
    let owner = store.owner("a");
    let session = auth.sign_in("a", "test", "127.0.0.1").unwrap();
    let account = auth.authenticate(&session.token).unwrap().unwrap();
    let draft = input(1, "A", 1);
    for job in 1..=4 {
        submit(auth, owner, job, &draft).unwrap();
    }
    let limit = Semaphore::new(1);
    let mut permit = None;
    let lease = worker::claim(auth, || {
        permit = limit.try_acquire().ok();
        permit.is_some()
    })
    .unwrap()
    .unwrap();

    let cancelled = store::cancel(auth, &account, &lease.id).unwrap();
    assert_eq!(
        (cancelled.state.as_str(), cancelled.cursor),
        ("cancelled", 0)
    );
    submit(auth, owner, 5, &draft).unwrap();
    assert!(!publish(auth, &lease, evaluate(&lease)).unwrap());
    assert!(
        worker::claim(auth, || limit.try_acquire().is_ok())
            .unwrap()
            .is_none()
    );
    let (owner_batches, _) = write(auth, |tx, now| Ok(store::work_usage(tx, owner, now)?)).unwrap();
    assert_eq!(owner_batches, 1);

    drop(permit);
    assert_eq!(limit.available_permits(), 1);
    tick(auth).unwrap();
    assert_eq!(checkpoint(auth, owner, 2).2, "succeeded");
}

#[test]
fn expired_writer_is_fenced_before_and_after_reclaim() {
    let store = Store::new();
    let owner = store.owner("a");
    submit(&store.auth, owner, 1, &input(70, "A", 1)).unwrap();
    let first = claim(&store.auth).unwrap().unwrap();
    let other = store.reopen();
    store.advance(LEASE_SECONDS);
    assert!(!publish(&store.auth, &first, evaluate(&first)).unwrap());
    let second = claim(&other).unwrap().unwrap();
    assert_eq!(second.cursor, 0);
    assert!(publish(&other, &second, evaluate(&second)).unwrap());
    assert!(!publish(&store.auth, &first, evaluate(&first)).unwrap());
    assert_eq!(checkpoint(&other, owner, 1).0, 64);
}

#[test]
fn result_registration_failure_rolls_back_final_cursor_and_evidence() {
    let store = Store::new();
    let owner = store.owner("a");
    submit(&store.auth, owner, 1, &input(70, "A", 1)).unwrap();
    tick(&store.auth).unwrap();
    let before = checkpoint(&store.auth, owner, 1);
    store
        .auth
        .db()
        .execute_batch(
            "CREATE TEMP TRIGGER reject_result BEFORE INSERT ON generation_artifacts
         WHEN NEW.kind = 'result' BEGIN SELECT RAISE(ABORT, 'test disk failure'); END;",
        )
        .unwrap();
    assert!(matches!(tick(&store.auth), Err(Error::Storage(_))));
    assert_eq!(checkpoint(&store.auth, owner, 1), before);
    store.advance(LEASE_SECONDS);
    let reopened = store.reopen();
    tick(&reopened).unwrap();
    assert_eq!(checkpoint(&reopened, owner, 1).2, "succeeded");
    assert!(!result(&reopened, owner, 1).is_empty());
}

#[test]
fn corrupted_inputs_and_disabled_accounts_cannot_publish() {
    let store = Store::new();
    store.auth.create_member("b", "test").unwrap();
    let a = store.owner("a");
    let b = store.owner("b");
    let draft = input(130, "A", 1);
    submit(&store.auth, a, 1, &draft).unwrap();
    submit(&store.auth, b, 1, &draft).unwrap();
    tick(&store.auth).unwrap();
    let lease = claim(&store.auth).unwrap().unwrap();
    assert_eq!(lease.owner, b);
    store.auth.set_disabled("b", true).unwrap();
    store
        .auth
        .db()
        .execute(
            "UPDATE generation_artifacts SET bytes = X'7B7D' WHERE owner = ?1 AND kind = 'input'",
            [a],
        )
        .unwrap();
    let reopened = store.reopen();
    assert!(!publish(&reopened, &lease, evaluate(&lease)).unwrap());
    assert_eq!(
        checkpoint(&reopened, b, 1).3.as_deref(),
        Some("owner_disabled")
    );
    tick(&reopened).unwrap();
    let (cursor, _, state, failure) = checkpoint(&reopened, a, 1);
    assert_eq!(
        (cursor, state.as_str(), failure.as_deref()),
        (64, "failed", Some("invalid_checkpoint"))
    );
}

#[test]
fn limits_concurrent_leases_per_account_and_across_connections() {
    let store = Store::new();
    for name in ["b", "c"] {
        store.auth.create_member(name, "test").unwrap();
    }
    let a = store.owner("a");
    let b = store.owner("b");
    let c = store.owner("c");
    let draft = input(1, "A", 1);
    for n in 1..=4 {
        submit(&store.auth, a, n, &draft).unwrap();
    }
    assert!(matches!(
        submit(&store.auth, a, 5, &draft),
        Err(Error::Limit("queue"))
    ));
    submit(&store.auth, b, 1, &draft).unwrap();
    submit(&store.auth, c, 1, &draft).unwrap();
    let reopened = store.reopen();
    let first = claim(&store.auth).unwrap().unwrap();
    let second = claim(&reopened).unwrap().unwrap();
    assert_eq!((first.owner, second.owner), (a, b));
    assert!(claim(&store.auth).unwrap().is_none());
    assert!(publish(&reopened, &second, evaluate(&second)).unwrap());
    assert_eq!(claim(&store.auth).unwrap().unwrap().owner, c);
}

#[test]
fn interrupted_batches_debit_persisted_budget_and_end_without_progress() {
    let store = Store::new();
    let a = store.owner("a");
    submit(&store.auth, a, 1, &input(1, "A", 1)).unwrap();
    for _ in 0..5 {
        let reopened = store.reopen();
        assert_eq!(claim(&reopened).unwrap().unwrap().cursor, 0);
        store.advance(LEASE_SECONDS);
    }
    assert!(claim(&store.reopen()).unwrap().is_none());
    assert_eq!(
        checkpoint(&store.auth, a, 1).3.as_deref(),
        Some("work_limit")
    );
}

#[test]
fn owner_work_budget_refuses_admission_until_next_minute() {
    let store = Store::new();
    let owner = store.owner("a");
    for job in 1..=2 {
        submit(&store.auth, owner, job, &input(4096, "A", 1)).unwrap();
        for _ in 0..64 {
            tick(&store.auth).unwrap();
        }
        assert_eq!(checkpoint(&store.auth, owner, job).2, "succeeded");
    }
    let reopened = store.reopen();
    let short = input(1, "A", 1);
    assert!(matches!(
        submit(&reopened, owner, 3, &short),
        Err(Error::Limit("worker_budget"))
    ));
    store.advance(60);
    submit(&reopened, owner, 3, &short).unwrap();
    tick(&reopened).unwrap();
    assert_eq!(checkpoint(&reopened, owner, 3).2, "succeeded");
}

#[test]
fn byte_quota_recovers_at_expiry_but_preserves_leased_input() {
    let store = Store::new();
    let owner = store.owner("a");
    let other_name = "b";
    store.auth.create_member(other_name, "test").unwrap();
    let b = store.owner(other_name);
    let draft = input(1, &"A".repeat(64), 700);
    for job in 1..=8 {
        submit(&store.auth, owner, job, &draft).unwrap();
        tick(&store.auth).unwrap();
    }
    assert!(matches!(
        submit(&store.auth, owner, 9, &draft),
        Err(Error::Limit("storage_bytes"))
    ));
    store.advance(RETENTION_SECONDS - 1);
    submit(&store.auth, b, 1, &draft).unwrap();
    let lease = claim(&store.auth).unwrap().unwrap();
    assert_eq!(lease.owner, b);
    store.advance(1);
    submit(&store.auth, owner, 9, &draft).unwrap();
    let (a_rows, b_rows): (i64, i64) = store
        .auth
        .db()
        .query_row(
            "SELECT count(*) FILTER (WHERE owner = ?1), count(*) FILTER (WHERE owner = ?2)
         FROM generation_artifacts",
            (owner, b),
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert_eq!((a_rows, b_rows), (1, 1));
    assert!(publish(&store.auth, &lease, evaluate(&lease)).unwrap());
}
