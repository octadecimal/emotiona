use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use emotiona_contract::compute::ComputePool;
use rusqlite::{OptionalExtension as _, Transaction, TransactionBehavior};
use serde::Serialize;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use crate::{Auth, auth::CurrentAccount};

use super::{
    Result, generation,
    input::{BATCH, Input, checkpoint_digest, input_digest},
    retention::expire,
    store::{
        Evidence, OWNER_BATCHES_PER_MINUTE, TOTAL_BATCHES_PER_MINUTE, evidence_is_current, finish,
        publish_result, work_usage, write,
    },
};

pub(super) const LEASE_SECONDS: i64 = 30;
/// The longest a batch can hold a slot and still publish.
const REPLAY_WAIT: Duration = Duration::from_secs(LEASE_SECONDS.unsigned_abs());
pub(super) const HEARTBEAT_TIMEOUT_SECONDS: i64 = 60;
pub(crate) const INSTALLATION_SLOTS: i64 = 2;
const INTERRUPTED_BATCHES: u32 = 4;
pub(crate) const WARM_CHECKPOINTS: usize = 8;
const WARM_PROGRESS_REPORTS: usize = 16;
/// Replays that may wait for a run slot at once. Each still runs only with a
/// slot, so this bounds held requests rather than adding compute.
const WAITING_REPLAYS: usize = 8;

type CachedProgress = (String, Arc<generation::VerifiedProgress>);
type CachedProgressReport = (String, Arc<[u8]>);

/// Point-in-time read-only snapshot of warm checkpoints, worker rates, and
/// client heartbeats. Always capture outside `Auth::db()` so lock ordering
/// stays consistent with `publish_cached` (which locks `Checkpoints` first).
#[derive(Clone, Debug, Default)]
pub(crate) struct CheckpointsSnapshot {
    pub(crate) warm_checkpoints: usize,
    pub(crate) rates: HashMap<String, u64>,
    pub(crate) heartbeats: HashMap<String, i64>,
}

#[derive(Default)]
struct CheckpointCache {
    entries: VecDeque<CachedProgress>,
    progress: VecDeque<CachedProgressReport>,
    rates: VecDeque<(String, u64)>,
    heartbeats: VecDeque<(String, i64)>,
}

/// Verified checkpoints, plus the process-wide pool that restores and extends
/// them. The pool sits outside the cache lock: reaching it never waits on the
/// cache, and engine work never runs while the cache is locked.
pub(crate) struct Checkpoints {
    cache: Mutex<CheckpointCache>,
    compute_pool: Arc<ComputePool>,
    waiting_replays: Semaphore,
}

impl Default for Checkpoints {
    fn default() -> Self {
        Self::new(Arc::new(ComputePool::single_threaded()))
    }
}

impl Checkpoints {
    pub(crate) fn new(compute_pool: Arc<ComputePool>) -> Self {
        Self {
            cache: Mutex::default(),
            compute_pool,
            waiting_replays: Semaphore::new(WAITING_REPLAYS),
        }
    }

    #[cfg(test)]
    pub(super) fn waiting_replays(&self) -> usize {
        WAITING_REPLAYS - self.waiting_replays.available_permits()
    }

    /// Take a run slot, queueing behind the batch that holds it. The worker
    /// queues in the same order, so neither side can starve the other.
    pub(super) async fn replay_slot(
        &self,
        run_limit: &Arc<Semaphore>,
    ) -> Result<OwnedSemaphorePermit> {
        let full = || super::Error::Limit("worker_slots");
        if let Ok(permit) = run_limit.clone().try_acquire_owned() {
            return Ok(permit);
        }
        let _waiting = self.waiting_replays.try_acquire().map_err(|_| full())?;
        tokio::time::timeout(REPLAY_WAIT, run_limit.clone().acquire_owned())
            .await
            .map_err(|_| full())?
            .map_err(|_| full())
    }

    pub(crate) fn compute_pool(&self) -> &Arc<ComputePool> {
        &self.compute_pool
    }

    pub(crate) fn telemetry_snapshot(&self) -> CheckpointsSnapshot {
        let cache = self.cache.lock().unwrap_or_else(PoisonError::into_inner);
        CheckpointsSnapshot {
            warm_checkpoints: cache.entries.len(),
            rates: cache.rates.iter().cloned().collect(),
            heartbeats: cache.heartbeats.iter().cloned().collect(),
        }
    }

    #[cfg(test)]
    pub(crate) fn with_lock<R>(&self, f: impl FnOnce() -> R) -> R {
        let _cache = self.cache.lock().unwrap_or_else(PoisonError::into_inner);
        f()
    }
    #[cfg(test)]
    pub(super) fn is_warm(&self, digest: &str) -> bool {
        self.cache
            .lock()
            .unwrap()
            .entries
            .iter()
            .any(|(key, _)| key == digest)
    }

    pub(super) fn get_warm(&self, digest: &str) -> Option<Arc<generation::VerifiedProgress>> {
        self.get(digest)
    }

    pub(super) fn get_progress(&self, digest: &str) -> Option<Arc<[u8]>> {
        let mut cache = self.cache.lock().unwrap();
        let index = cache.progress.iter().position(|(key, _)| key == digest)?;
        let entry = cache.progress.remove(index)?;
        let bytes = entry.1.clone();
        cache.progress.push_front(entry);
        Some(bytes)
    }

    pub(super) fn remember_progress(&self, digest: String, bytes: Vec<u8>) {
        let mut cache = self.cache.lock().unwrap();
        Self::insert_progress(&mut cache.progress, (digest, Arc::from(bytes)));
    }

    pub(super) fn rounds_per_second(&self, job_id: &str) -> Option<u64> {
        self.cache
            .lock()
            .unwrap()
            .rates
            .iter()
            .find_map(|(id, rate)| (id == job_id).then_some(*rate))
    }

    pub(super) fn touch_heartbeat(&self, job_id: &str, now: i64) {
        let mut cache = self.cache.lock().unwrap();
        cache.heartbeats.retain(|(id, _)| id != job_id);
        cache.heartbeats.push_front((job_id.to_owned(), now));
        cache.heartbeats.truncate(128);
    }

    pub(super) fn last_heartbeat(&self, job_id: &str) -> Option<i64> {
        self.cache
            .lock()
            .unwrap()
            .heartbeats
            .iter()
            .find_map(|(id, ts)| (id == job_id).then_some(*ts))
    }

    pub(super) fn forget_heartbeat(&self, job_id: &str) {
        self.cache
            .lock()
            .unwrap()
            .heartbeats
            .retain(|(id, _)| id != job_id);
    }

    fn get(&self, digest: &str) -> Option<Arc<generation::VerifiedProgress>> {
        let mut cache = self.cache.lock().unwrap();
        let index = cache.entries.iter().position(|(key, _)| key == digest)?;
        let entry = cache.entries.remove(index)?;
        let checkpoint = entry.1.clone();
        cache.entries.push_front(entry);
        Some(checkpoint)
    }

    fn remember(entries: &mut VecDeque<CachedProgress>, entry: CachedProgress) {
        entries.retain(|(key, _)| key != &entry.0);
        entries.push_front(entry);
        entries.truncate(WARM_CHECKPOINTS);
    }

    fn insert_progress(entries: &mut VecDeque<CachedProgressReport>, entry: CachedProgressReport) {
        entries.retain(|(key, _)| key != &entry.0);
        entries.push_front(entry);
        entries.truncate(WARM_PROGRESS_REPORTS);
    }

    fn remember_rate(rates: &mut VecDeque<(String, u64)>, job_id: String, rate: u64) {
        rates.retain(|(id, _)| id != &job_id);
        rates.push_front((job_id, rate));
        rates.truncate(64);
    }

    pub(super) fn evidence(
        &self,
        auth: &Auth,
        account: &CurrentAccount,
        evidence: Evidence,
        ordinal: Option<u32>,
    ) -> Result<Vec<u8>> {
        if let Some(ordinal) = ordinal {
            // Never restore the whole search to replay one of its seeds.
            return match self.get(&evidence.checkpoint_digest) {
                Some(verified) => verified.trace(ordinal),
                None => generation::trace_checkpoint(&evidence, ordinal),
            };
        }
        if let Some(bytes) = self.get_progress(&evidence.checkpoint_digest) {
            return Ok(bytes.to_vec());
        }
        let bytes = self.verified_ref(auth, account, &evidence)?.progress()?;
        let mut cache = self.cache.lock().unwrap();
        if evidence_is_current(auth, account, &evidence)? {
            Self::insert_progress(
                &mut cache.progress,
                (evidence.checkpoint_digest, Arc::from(bytes.as_slice())),
            );
        }
        Ok(bytes)
    }

    pub(super) fn verified(
        &self,
        auth: &Auth,
        account: &CurrentAccount,
        evidence: Evidence,
    ) -> Result<Arc<generation::VerifiedProgress>> {
        self.verified_ref(auth, account, &evidence)
    }

    fn verified_ref(
        &self,
        auth: &Auth,
        account: &CurrentAccount,
        evidence: &Evidence,
    ) -> Result<Arc<generation::VerifiedProgress>> {
        // The store checks the owner, expiry, and digests before a cache lookup.
        let verified = if let Some(verified) = self.get(&evidence.checkpoint_digest) {
            verified
        } else {
            let verified = Arc::new(generation::VerifiedProgress::restore_with_pool(
                &evidence.input,
                &evidence.job.snapshot_hash,
                evidence.job.cursor,
                &evidence.checkpoint,
                self.compute_pool(),
            )?);
            // A reader can finish restoring an old snapshot after a publish.
            // Check the persisted digest under the same lock used to publish.
            let mut cache = self.cache.lock().unwrap();
            if evidence_is_current(auth, account, evidence)? {
                Self::remember(
                    &mut cache.entries,
                    (evidence.checkpoint_digest.clone(), verified.clone()),
                );
            }
            verified
        };
        Ok(verified)
    }
}

pub(super) struct Lease {
    pub(super) owner: i64,
    pub(super) id: String,
    epoch: i64,
    pub(super) cursor: u32,
    seed_count: u32,
    snapshot_hash: String,
    input_digest: String,
    input: Option<Vec<u8>>,
    ids: Vec<u8>,
    checkpoint_digest: String,
    created_at: i64,
    claimed_at: i64,
    real: bool,
    driver: Option<String>,
    stop_requested: bool,
    allow_stub: bool,
}

pub(super) fn claim(
    auth: &Auth,
    allow_stub: bool,
    try_slot: impl FnOnce() -> bool,
) -> Result<Option<Lease>> {
    // Empty and paused queues need no write transaction. Recheck every
    // condition under the write lock before granting a lease.
    let mut db = auth.db();
    let now = auth.now_secs();
    let pending: bool = db.query_row(
        "SELECT EXISTS (
            SELECT 1 FROM generation_jobs j JOIN accounts a ON a.id = j.owner
            LEFT JOIN generation_runs r ON r.owner = j.owner AND r.job_id = j.id
            WHERE (j.expires_at <= ?1
                AND NOT EXISTS (SELECT 1 FROM generation_bookmarks b WHERE b.owner = j.owner AND b.job_id = j.id)
                AND NOT EXISTS (SELECT 1 FROM generation_read_leases l
                     WHERE l.owner = j.owner AND l.job_id = j.id AND l.expires_at > ?1)
            ) OR (j.expires_at IS NULL AND
                (?2 OR j.driver IS NOT 'seed-stub-v1') AND
                (a.disabled = 1 OR (coalesce(r.paused, 0) = 0 AND
                    (j.lease_until IS NULL OR j.lease_until <= ?1))))
        )",
        (now, allow_stub),
        |row| row.get(0),
    )?;
    if !pending && !super::history::has_expired_reservations(&db, now)? {
        return Ok(None);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let lease = claim_pending(&tx, now, allow_stub, try_slot)?;
    tx.commit()?;
    Ok(lease)
}

fn claim_pending(
    tx: &Transaction<'_>,
    now: i64,
    allow_stub: bool,
    try_slot: impl FnOnce() -> bool,
) -> Result<Option<Lease>> {
    expire(tx, now)?;

    // Disabling a member revokes background execution as well as sessions.
    let disabled = tx
        .query_row(
            "SELECT j.owner, j.id FROM generation_jobs j JOIN accounts a ON a.id = j.owner
             WHERE j.expires_at IS NULL AND a.disabled = 1
               AND (?1 OR j.driver IS NOT 'seed-stub-v1') LIMIT 1",
            [allow_stub],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?;
    if let Some((owner, id)) = disabled {
        finish(tx, owner, &id, "failed", Some("owner_disabled"), now)?;
        return Ok(None);
    }

    let (_, total) = work_usage(tx, 0, now)?;
    let active: i64 = tx.query_row(
        "SELECT count(*) FROM generation_jobs WHERE lease_until > ?1",
        [now],
        |row| row.get(0),
    )?;
    if active >= INSTALLATION_SLOTS || total >= TOTAL_BATCHES_PER_MINUTE {
        return Ok(None);
    }

    let candidate = tx
        .query_row(
            "SELECT j.owner, j.id, j.seed_count, j.batches, r.job_id IS NOT NULL, j.driver
                 FROM generation_jobs j
                 JOIN accounts a ON a.id = j.owner
                 LEFT JOIN generation_work_usage u ON u.owner = j.owner AND u.minute = ?2
                 LEFT JOIN generation_runs r ON r.owner = j.owner AND r.job_id = j.id
                 WHERE j.expires_at IS NULL AND (j.lease_until IS NULL OR j.lease_until <= ?1)
                    AND coalesce(r.paused, 0) = 0
                    AND (?4 OR j.driver IS NOT 'seed-stub-v1')
                    AND a.disabled = 0 AND coalesce(u.batches, 0) < ?3
                    AND NOT EXISTS (SELECT 1 FROM generation_jobs active
                        WHERE active.owner = j.owner AND active.lease_until > ?1)
                 ORDER BY j.last_claim, j.created_at, j.owner, j.id LIMIT 1",
            (now, now / 60, OWNER_BATCHES_PER_MINUTE, allow_stub),
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, u32>(2)?,
                    row.get::<_, u32>(3)?,
                    row.get::<_, bool>(4)?,
                    row.get::<_, Option<String>>(5)?,
                ))
            },
        )
        .optional()?;
    let Some((owner, id, seed_count, batches, is_real, driver)) = candidate else {
        return Ok(None);
    };
    let batch = if driver.as_deref() == Some(super::optimizer::OPTIMIZER_V2_DRIVER) {
        super::optimizer::OPTIMIZER_V2_BATCH
    } else if is_real {
        let per_bucket: bool = tx
            .query_row(
                "SELECT CASE WHEN json_valid(CAST(bytes AS TEXT))
                    THEN json_extract(CAST(bytes AS TEXT), '$.initialSettings.retentionPolicy') IS 'per-bucket'
                    ELSE 0 END
                 FROM generation_artifacts
                 WHERE owner = ?1 AND job_id = ?2 AND kind = 'input'",
                (owner, &id),
                |row| row.get(0),
            )
            .optional()?
            .unwrap_or(false);
        if per_bucket {
            generation::GENERATION_BATCH
        } else {
            BATCH
        }
    } else {
        BATCH
    };
    let max_batches = if driver.as_deref() == Some(super::optimizer::OPTIMIZER_V2_DRIVER) {
        seed_count.saturating_add(INTERRUPTED_BATCHES)
    } else {
        seed_count
            .div_ceil(batch)
            .saturating_add(INTERRUPTED_BATCHES)
    };
    if batches >= max_batches {
        finish(tx, owner, &id, "failed", Some("work_limit"), now)?;
        return Ok(None);
    }
    if !try_slot() {
        return Ok(None);
    }
    let lease = tx.query_row(
        "SELECT j.lease_epoch + 1, j.cursor, j.snapshot_hash, j.input_digest,
                    i.bytes, j.retained, j.checkpoint_digest, j.created_at,
                    r.job_id IS NOT NULL, j.stop_requested
             FROM generation_jobs j LEFT JOIN generation_artifacts i
              ON i.owner = j.owner AND i.job_id = j.id AND i.kind = 'input'
             LEFT JOIN generation_runs r ON r.owner = j.owner AND r.job_id = j.id
             WHERE j.owner = ?1 AND j.id = ?2",
        (owner, &id),
        |row| {
            Ok(Lease {
                owner,
                id: id.clone(),
                seed_count,
                epoch: row.get(0)?,
                cursor: row.get(1)?,
                snapshot_hash: row.get(2)?,
                input_digest: row.get(3)?,
                input: row.get(4)?,
                ids: row.get(5)?,
                checkpoint_digest: row.get(6)?,
                created_at: row.get(7)?,
                claimed_at: now,
                real: row.get(8)?,
                driver: driver.clone(),
                stop_requested: row.get(9)?,
                allow_stub,
            })
        },
    )?;
    // Debit before leaving the transaction, including attempts interrupted
    // by a crash. A generation batch validates the pinned input and
    // checkpoint before attempting up to BATCH new seed positions.
    tx.execute(
        "INSERT INTO generation_work_usage (owner, batches, minute) VALUES (?1, 1, ?2)
             ON CONFLICT (owner) DO UPDATE SET
               batches = CASE WHEN minute = excluded.minute THEN batches + 1 ELSE 1 END,
               minute = excluded.minute",
        (lease.owner, now / 60),
    )?;
    tx.execute(
        "UPDATE generation_jobs SET state = 'running', batches = batches + 1,
                lease_epoch = ?3, lease_until = ?4, last_claim = ?5
             WHERE owner = ?1 AND id = ?2",
        (
            lease.owner,
            &lease.id,
            lease.epoch,
            now.saturating_add(LEASE_SECONDS),
            now,
        ),
    )?;
    Ok(Some(lease))
}

#[cfg(test)]
pub(super) fn tick(auth: &Auth, allow_stub: bool, try_slot: impl FnOnce() -> bool) -> Result<()> {
    tick_with_cache(auth, allow_stub, &Checkpoints::default(), try_slot)
}

pub(super) struct Progress {
    pub(super) cursor: u32,
    pub(super) ids: Vec<u8>,
    pub(super) result: Option<Vec<u8>>,
    pub(super) failure: Option<&'static str>,
}

pub(super) fn tick_with_cache(
    auth: &Auth,
    allow_stub: bool,
    checkpoints: &Checkpoints,
    try_slot: impl FnOnce() -> bool,
) -> Result<()> {
    if let Some(lease) = claim(auth, allow_stub, try_slot)? {
        let (progress, verified, rate) = evaluate_with_rate(&lease, checkpoints);
        let finished = progress.as_ref().is_some_and(|p| p.result.is_some());
        let published = publish_cached(auth, &lease, checkpoints, progress, verified)?;
        if published {
            if finished {
                checkpoints.forget_heartbeat(&lease.id);
            }
            if let Some(rate) = rate {
                let mut cache = checkpoints.cache.lock().unwrap();
                Checkpoints::remember_rate(&mut cache.rates, lease.id.clone(), rate);
            }
        }
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Output<'a> {
    version: u8,
    driver: &'static str,
    snapshot_hash: &'a str,
    cursor: u32,
    retained_ids: &'a [u32],
}

#[cfg(test)]
pub(super) fn evaluate(lease: &Lease) -> Option<Progress> {
    evaluate_cached(lease, &Checkpoints::default()).0
}

#[cfg(test)]
pub(super) fn evaluate_cached(
    lease: &Lease,
    checkpoints: &Checkpoints,
) -> (
    Option<Progress>,
    Option<(String, generation::VerifiedProgress)>,
) {
    let (progress, verified, _) = evaluate_with_rate(lease, checkpoints);
    (progress, verified)
}

fn evaluate_with_rate(
    lease: &Lease,
    checkpoints: &Checkpoints,
) -> (
    Option<Progress>,
    Option<(String, generation::VerifiedProgress)>,
    Option<u64>,
) {
    let Some(bytes) = lease.input.as_deref() else {
        return (None, None, None);
    };
    if input_digest(lease.owner, &lease.id, bytes) != lease.input_digest
        || checkpoint_digest(&lease.input_digest, lease.cursor, &lease.ids)
            != lease.checkpoint_digest
    {
        return (None, None, None);
    }
    if lease.real {
        // A warm entry is usable only for the exact verified checkpoint.
        let verified = checkpoints
            .get(&lease.checkpoint_digest)
            .as_deref()
            .cloned();
        let Ok((progress, verified)) = generation::evaluate(
            bytes,
            &lease.snapshot_hash,
            lease.seed_count,
            lease.cursor,
            &lease.ids,
            verified,
            checkpoints.compute_pool(),
        ) else {
            return (None, None, None);
        };
        let digest = checkpoint_digest(&lease.input_digest, progress.cursor, &progress.ids);
        return (Some(progress), Some((digest, verified)), None);
    }
    if lease.driver.as_deref() == Some(super::optimizer::OPTIMIZER_V2_DRIVER) {
        let elapsed = lease.claimed_at.saturating_sub(lease.created_at).max(0) as u64;
        let last_seen = checkpoints
            .last_heartbeat(&lease.id)
            .unwrap_or(lease.created_at);
        let heartbeat_expired =
            lease.claimed_at.saturating_sub(last_seen) >= HEARTBEAT_TIMEOUT_SECONDS;
        return match super::optimizer::evaluate_v2(
            bytes,
            &lease.snapshot_hash,
            lease.seed_count,
            lease.cursor,
            &lease.ids,
            elapsed,
            lease.stop_requested,
            heartbeat_expired,
            checkpoints.compute_pool(),
        ) {
            Some((progress, rate)) => (Some(progress), None, rate),
            None => (None, None, None),
        };
    }
    (evaluate_legacy(lease, bytes), None, None)
}

fn evaluate_legacy(lease: &Lease, bytes: &[u8]) -> Option<Progress> {
    let stub = lease
        .allow_stub
        .then(|| Input::reopen(bytes, &lease.snapshot_hash))
        .flatten();
    let Some(input) = stub else {
        return super::optimizer::evaluate(
            bytes,
            &lease.snapshot_hash,
            lease.seed_count,
            lease.cursor,
            &lease.ids,
            lease.claimed_at.saturating_sub(lease.created_at).max(0) as u64,
        );
    };
    let settings = input.settings;
    if settings.seed_count != lease.seed_count || lease.cursor >= lease.seed_count {
        return None;
    }
    let mut ids: Vec<u32> = serde_json::from_slice(&lease.ids).ok()?;
    let cursor = (lease.cursor + BATCH).min(settings.seed_count);
    // The synthetic driver visits the ascending stream and retains every
    // retainModulo-th seed.
    ids.extend(
        (lease.cursor..cursor)
            .map(|offset| settings.first_seed + offset)
            .filter(|seed| seed.is_multiple_of(settings.retain_modulo)),
    );
    let result = if cursor == settings.seed_count {
        Some(
            serde_json::to_vec(&Output {
                version: 1,
                driver: "seed-stub-v1",
                snapshot_hash: &lease.snapshot_hash,
                cursor,
                retained_ids: &ids,
            })
            .ok()?,
        )
    } else {
        None
    };
    Some(Progress {
        cursor,
        ids: serde_json::to_vec(&ids).ok()?,
        result,
        failure: None,
    })
}

fn still_owned(
    tx: &Transaction<'_>,
    lease: &Lease,
    now: i64,
) -> rusqlite::Result<Option<(i64, bool)>> {
    tx.query_row(
        "SELECT j.reserved_bytes, a.disabled
         FROM generation_jobs j JOIN accounts a ON a.id = j.owner
         WHERE j.owner = ?1 AND j.id = ?2 AND j.state = 'running'
           AND j.lease_epoch = ?3 AND j.cursor = ?4 AND j.lease_until > ?5
           AND j.input_digest = ?6 AND j.created_at = ?7",
        (
            lease.owner,
            &lease.id,
            lease.epoch,
            lease.cursor,
            now,
            &lease.input_digest,
            lease.created_at,
        ),
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
}

pub(super) fn publish(auth: &Auth, lease: &Lease, progress: Option<Progress>) -> Result<bool> {
    write(auth, |tx, now| {
        let Some((reserved, disabled)) = still_owned(tx, lease, now)? else {
            return Ok(false);
        };
        if disabled {
            finish(
                tx,
                lease.owner,
                &lease.id,
                "failed",
                Some("owner_disabled"),
                now,
            )?;
            return Ok(false);
        }

        let Some(progress) = progress else {
            finish(
                tx,
                lease.owner,
                &lease.id,
                "failed",
                Some("invalid_checkpoint"),
                now,
            )?;
            return Ok(false);
        };
        let used = lease.input.as_ref().map_or(0, Vec::len)
            + progress.ids.len()
            + progress.result.as_ref().map_or(0, Vec::len);
        if usize::try_from(reserved).map_or(true, |reserved| used > reserved) {
            finish(
                tx,
                lease.owner,
                &lease.id,
                "failed",
                Some("storage_limit"),
                now,
            )?;
            return Ok(false);
        }

        let checkpoint_digest =
            checkpoint_digest(&lease.input_digest, progress.cursor, &progress.ids);
        tx.execute(
            "UPDATE generation_jobs SET cursor = ?3, retained = ?4,
                checkpoint_digest = ?5, lease_until = NULL WHERE owner = ?1 AND id = ?2",
            (
                lease.owner,
                &lease.id,
                progress.cursor,
                &progress.ids,
                checkpoint_digest,
            ),
        )?;
        if let Some(result) = progress.result {
            publish_result(tx, lease.owner, &lease.id, &result, progress.failure, now)?;
        }
        Ok(true)
    })
}

pub(super) fn publish_cached(
    auth: &Auth,
    lease: &Lease,
    checkpoints: &Checkpoints,
    progress: Option<Progress>,
    verified: Option<(String, generation::VerifiedProgress)>,
) -> Result<bool> {
    let Some((digest, checkpoint)) = verified else {
        return publish(auth, lease, progress);
    };
    let progress_bytes = checkpoint.progress().ok();
    let mut cache = checkpoints.cache.lock().unwrap();
    let published = publish(auth, lease, progress)?;
    if published {
        if let Some(rate) = checkpoint.rounds_per_second() {
            Checkpoints::remember_rate(&mut cache.rates, lease.id.clone(), rate);
        }
        cache
            .entries
            .retain(|(key, _)| key != &lease.checkpoint_digest);
        cache
            .progress
            .retain(|(key, _)| key != &lease.checkpoint_digest);
        if let Some(bytes) = progress_bytes {
            Checkpoints::insert_progress(&mut cache.progress, (digest.clone(), Arc::from(bytes)));
        }
        Checkpoints::remember(&mut cache.entries, (digest, Arc::new(checkpoint)));
    }
    Ok(published)
}

pub(crate) async fn run(
    auth: Auth,
    run_limit: Arc<Semaphore>,
    allow_stub: bool,
    checkpoints: Arc<Checkpoints>,
) {
    let poll_interval = Duration::from_millis(50);
    let mut waiting = None;
    let mut reserved = None;
    loop {
        let auth = auth.clone();
        let limit = run_limit.clone();
        let queued = waiting.is_some();
        let mut permit = reserved.take();
        let checkpoints = checkpoints.clone();
        let result = tokio::task::spawn_blocking(move || {
            let mut needs_slot = false;
            tick_with_cache(&auth, allow_stub, &checkpoints, || {
                if permit.is_none() && !queued {
                    permit = limit.try_acquire_owned().ok();
                }
                needs_slot = permit.is_none();
                !needs_slot
            })
            .map(|()| needs_slot)
        })
        .await;
        match result {
            Ok(Ok(true)) => {
                // Join the semaphore queue only for eligible work. Keep polling
                // while queued so cleanup runs and vanished work drops its waiter.
                let waiter =
                    waiting.get_or_insert_with(|| Box::pin(run_limit.clone().acquire_owned()));
                tokio::select! {
                    permit = waiter => {
                        waiting = None;
                        reserved = permit.ok();
                        if reserved.is_some() {
                            continue;
                        }
                    }
                    () = tokio::time::sleep(poll_interval) => continue,
                }
            }
            Ok(Ok(false)) => {}
            Ok(Err(error)) => eprintln!("generation worker: {error:?}"),
            Err(error) => eprintln!("generation worker task: {error}"),
        }
        waiting = None;
        tokio::time::sleep(poll_interval).await;
    }
}
