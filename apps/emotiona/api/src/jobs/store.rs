use std::collections::BTreeSet;

use emotiona_export::visual_kit::VisualKitBundle;
use rusqlite::{OptionalExtension as _, Row, Transaction, TransactionBehavior};
use serde::Serialize;

use crate::{
    Auth,
    auth::CurrentAccount,
    games::{VisualKitError, load_visual_kit_for_game},
};

use super::{
    Error, Result,
    generation::{PreparedRun, Revision},
    input::{Prepared, checkpoint_digest, digest, input_digest},
    retention::{
        self, EPHEMERAL_RETENTION_SECONDS, QuotaScope, RETENTION_SECONDS, expire, register,
    },
};

const OWNER_QUEUED: i64 = 4;
pub(crate) const TOTAL_QUEUED: i64 = 32;
pub(super) const OWNER_ROWS: i64 = 64;
pub(crate) const TOTAL_ROWS: i64 = 512;
const EPHEMERAL_OWNER_QUEUED: i64 = 2;
pub(crate) const EPHEMERAL_TOTAL_QUEUED: i64 = 16;
const EPHEMERAL_OWNER_ROWS: i64 = 16;
pub(crate) const EPHEMERAL_TOTAL_ROWS: i64 = 128;
pub(super) const OWNER_BATCHES_PER_MINUTE: i64 = 256;
pub(crate) const TOTAL_BATCHES_PER_MINUTE: i64 = 1024;
const OWNER_INPUTS_PER_MINUTE: i64 = 32;
pub(crate) const TOTAL_INPUTS_PER_MINUTE: i64 = 128;

const INITIAL_IDS: &[u8] = b"[]";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Job {
    pub(super) id: String,
    pub(super) state: String,
    pub(super) input_digest: String,
    pub(super) snapshot_hash: String,
    pub(super) seed_count: u32,
    pub(super) cursor: u32,
    pub(super) expires_at: Option<i64>,
    pub(super) failure: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) rounds_per_second: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) evals_per_second: Option<u64>,
    #[serde(skip_serializing)]
    pub(super) driver: Option<String>,
}

fn view(row: &Row<'_>) -> rusqlite::Result<Job> {
    Ok(Job {
        id: row.get(0)?,
        state: row.get(1)?,
        input_digest: row.get(2)?,
        snapshot_hash: row.get(3)?,
        seed_count: row.get(4)?,
        cursor: row.get(5)?,
        expires_at: row.get(6)?,
        failure: row.get(7)?,
        rounds_per_second: None,
        evals_per_second: None,
        driver: None,
    })
}

fn find_with_meta(
    tx: &Transaction<'_>,
    owner: i64,
    id: &str,
    now: i64,
) -> Result<Option<(Job, bool, Option<String>)>> {
    Ok(tx
        .query_row(
            "SELECT j.id, CASE WHEN r.paused = 1 AND j.expires_at IS NULL
                         THEN 'paused' ELSE j.state END,
                    j.input_digest, j.snapshot_hash, j.seed_count, j.cursor, j.expires_at, j.failure,
                    j.ephemeral, j.driver, j.game_id
             FROM generation_jobs j LEFT JOIN generation_runs r ON r.owner = j.owner AND r.job_id = j.id
             WHERE j.owner = ?1 AND j.id = ?2 AND (j.expires_at IS NULL OR j.expires_at > ?3
                 OR EXISTS (SELECT 1 FROM generation_bookmarks b WHERE b.owner = ?1 AND b.job_id = ?2))",
            (owner, id, now),
            |row| {
                let mut job = view(row)?;
                let ephemeral: bool = row.get(8)?;
                job.driver = row.get(9)?;
                let game_id: Option<String> = row.get(10)?;
                Ok((job, ephemeral, game_id))
            },
        )
        .optional()?)
}

fn find(tx: &Transaction<'_>, owner: i64, id: &str, now: i64) -> Result<Option<Job>> {
    Ok(find_with_meta(tx, owner, id, now)?.map(|(job, _, _)| job))
}

fn require_owned_active_game(tx: &Transaction<'_>, owner: i64, game_id: &str) -> Result<()> {
    let archived_at: Option<i64> = tx
        .query_row(
            "SELECT archived_at FROM workspace_games WHERE id = ?1 AND owner_id = ?2",
            (game_id, owner),
            |row| row.get(0),
        )
        .optional()?
        .ok_or(Error::Missing)?;
    if archived_at.is_some() {
        return Err(Error::GameArchived);
    }
    Ok(())
}

/// The saved game a run belongs to: the job's own link, else its frozen revision's.
pub(super) fn source_game_id(
    tx: &Transaction<'_>,
    owner: i64,
    job_id: &str,
    direct: Option<String>,
) -> Result<Option<String>> {
    if direct.is_some() {
        return Ok(direct);
    }
    Ok(tx
        .query_row(
            "SELECT CASE WHEN json_valid(CAST(bytes AS TEXT))
                    THEN json_extract(CAST(bytes AS TEXT), '$.revision.gameId') END
             FROM generation_artifacts
             WHERE owner = ?1 AND job_id = ?2 AND kind = 'input'",
            (owner, job_id),
            |row| row.get(0),
        )
        .optional()?
        .flatten())
}

pub(super) fn write<T>(
    auth: &Auth,
    operation: impl FnOnce(&Transaction<'_>, i64) -> Result<T>,
) -> Result<T> {
    let mut db = auth.db();
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let result = operation(&tx, auth.now_secs())?;
    tx.commit()?;
    Ok(result)
}

pub(super) fn read<T>(
    auth: &Auth,
    operation: impl FnOnce(&Transaction<'_>, i64) -> Result<T>,
) -> Result<T> {
    let mut db = auth.db();
    let tx = db.transaction()?;
    operation(&tx, auth.now_secs())
}

struct Usage {
    owner_jobs: i64,
    jobs: i64,
    owner_rows: i64,
    rows: i64,
}

fn capacity(
    tx: &Transaction<'_>,
    owner: i64,
    reservation: i64,
    now: i64,
    scope: QuotaScope,
) -> Result<()> {
    // A database reused with the test driver disabled can contain stub jobs
    // that will never run, and tour jobs run ephemerally. Give synthetic and
    // ephemeral jobs their own queue and storage limits.
    let read_usage = |row: &Row<'_>| {
        Ok(Usage {
            owner_jobs: row.get(0)?,
            jobs: row.get(1)?,
            owner_rows: row.get(2)?,
            rows: row.get(3)?,
        })
    };
    let usage = match scope {
        QuotaScope::Real => tx.query_row(
            "SELECT count(*) FILTER (WHERE owner = ?1 AND expires_at IS NULL),
                    count(*) FILTER (WHERE expires_at IS NULL),
                    count(*) FILTER (WHERE owner = ?1), count(*)
             FROM generation_jobs WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 0",
            [owner],
            read_usage,
        )?,
        QuotaScope::Stub => tx.query_row(
            "SELECT count(*) FILTER (WHERE owner = ?1 AND expires_at IS NULL),
                    count(*) FILTER (WHERE expires_at IS NULL),
                    count(*) FILTER (WHERE owner = ?1), count(*)
             FROM generation_jobs WHERE driver IS 'seed-stub-v1'",
            [owner],
            read_usage,
        )?,
        QuotaScope::Ephemeral => tx.query_row(
            "SELECT count(*) FILTER (WHERE owner = ?1 AND expires_at IS NULL),
                    count(*) FILTER (WHERE expires_at IS NULL),
                    count(*) FILTER (WHERE owner = ?1), count(*)
             FROM generation_jobs WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 1",
            [owner],
            read_usage,
        )?,
    };
    let (owner_queued, total_queued, owner_rows, total_rows) = match scope {
        QuotaScope::Real | QuotaScope::Stub => (OWNER_QUEUED, TOTAL_QUEUED, OWNER_ROWS, TOTAL_ROWS),
        QuotaScope::Ephemeral => (
            EPHEMERAL_OWNER_QUEUED,
            EPHEMERAL_TOTAL_QUEUED,
            EPHEMERAL_OWNER_ROWS,
            EPHEMERAL_TOTAL_ROWS,
        ),
    };
    if usage.owner_jobs >= owner_queued || usage.jobs >= total_queued {
        return Err(Error::Limit("queue"));
    }
    if usage.owner_rows >= owner_rows || usage.rows >= total_rows {
        return Err(Error::Limit("retained_jobs"));
    }
    let (own_bytes, bytes) = retention::reserved(tx, owner, scope)?;
    retention::check_bytes(scope, own_bytes, bytes, reservation)?;
    let (own, total) = work_usage(tx, owner, now)?;
    if own >= OWNER_BATCHES_PER_MINUTE || total >= TOTAL_BATCHES_PER_MINUTE {
        return Err(Error::Limit("worker_budget"));
    }
    Ok(())
}

pub(super) fn work_usage(
    tx: &Transaction<'_>,
    owner: i64,
    now: i64,
) -> rusqlite::Result<(i64, i64)> {
    tx.query_row(
        "SELECT coalesce(sum(batches) FILTER (WHERE owner = ?1), 0), coalesce(sum(batches), 0)
         FROM generation_work_usage WHERE minute = ?2",
        (owner, now / 60),
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
}

pub(super) fn enqueue(
    auth: &Auth,
    account: &CurrentAccount,
    id: &str,
    prepared: Prepared,
    game_id: Option<&str>,
) -> Result<Job> {
    write(auth, |tx, now| {
        authorize(tx, account, now)?;
        insert_checkpoint(
            tx,
            account.account_id,
            id,
            prepared,
            now,
            0,
            INITIAL_IDS,
            game_id,
        )
    })
}

pub(super) fn debit_input(auth: &Auth, account: &CurrentAccount) -> Result<()> {
    write(auth, |tx, now| {
        authorize(tx, account, now)?;
        let minute = now / 60;
        let (own, total): (i64, i64) = tx.query_row(
            "SELECT coalesce(sum(submissions) FILTER (WHERE owner = ?1), 0),
                    coalesce(sum(submissions), 0)
             FROM generation_input_usage WHERE minute = ?2",
            (account.account_id, minute),
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        if own >= OWNER_INPUTS_PER_MINUTE || total >= TOTAL_INPUTS_PER_MINUTE {
            return Err(Error::Limit("input_budget"));
        }
        tx.execute(
            "INSERT INTO generation_input_usage (owner, submissions, minute) VALUES (?1, 1, ?2)
             ON CONFLICT (owner) DO UPDATE SET
               submissions = CASE WHEN minute = excluded.minute THEN submissions + 1 ELSE 1 END,
               minute = excluded.minute",
            (account.account_id, minute),
        )?;
        Ok(())
    })
}

#[cfg(test)]
pub(super) fn insert(
    tx: &Transaction<'_>,
    owner: i64,
    id: &str,
    prepared: Prepared,
    now: i64,
) -> Result<Job> {
    insert_checkpoint(tx, owner, id, prepared, now, 0, INITIAL_IDS, None)
}

#[allow(clippy::too_many_arguments)]
fn insert_checkpoint(
    tx: &Transaction<'_>,
    owner: i64,
    id: &str,
    prepared: Prepared,
    now: i64,
    cursor: u32,
    checkpoint: &[u8],
    game_id: Option<&str>,
) -> Result<Job> {
    expire(tx, now)?;
    if tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM generation_expired_history WHERE owner = ?1 AND id = ?2)",
        (owner, id),
        |row| row.get::<_, bool>(0),
    )? {
        return Err(Error::Conflict);
    }
    let input_digest = input_digest(owner, id, &prepared.bytes);
    if let Some((existing, existing_ephemeral, existing_game_id)) =
        find_with_meta(tx, owner, id, now)?
    {
        return if existing.input_digest == input_digest
            && existing_ephemeral == prepared.ephemeral
            && existing_game_id.as_deref() == game_id
        {
            Ok(existing)
        } else {
            Err(Error::Conflict)
        };
    }
    if let Some(game_id) = game_id {
        require_owned_active_game(tx, owner, game_id)?;
    }
    let reservation =
        i64::try_from(prepared.reservation).map_err(|_| Error::Limit("storage_bytes"))?;
    capacity(
        tx,
        owner,
        reservation,
        now,
        QuotaScope::for_job(prepared.driver, prepared.ephemeral),
    )?;
    let initial_digest = checkpoint_digest(&input_digest, cursor, checkpoint);
    tx.execute(
        "INSERT INTO generation_jobs (
            owner, id, state, input_digest, snapshot_hash, seed_count, cursor, retained,
            checkpoint_digest, reserved_bytes, created_at, driver, ephemeral, game_id
         ) VALUES (?1, ?2, 'queued', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        (
            owner,
            id,
            &input_digest,
            &prepared.snapshot_hash,
            prepared.seed_count,
            cursor,
            checkpoint,
            initial_digest,
            reservation,
            now,
            prepared.driver,
            prepared.ephemeral,
            game_id,
        ),
    )?;
    register(
        tx,
        owner,
        id,
        "input",
        &digest(&prepared.bytes),
        &prepared.bytes,
        None,
    )?;
    find(tx, owner, id, now)?.ok_or(Error::Missing)
}

pub(super) fn enqueue_run(
    auth: &Auth,
    account: &CurrentAccount,
    id: &str,
    prepared: PreparedRun,
    source: Option<&Evidence>,
) -> Result<Job> {
    enqueue_run_for_game(auth, account, id, prepared, source, None)
}

pub(super) fn enqueue_run_for_game(
    auth: &Auth,
    account: &CurrentAccount,
    id: &str,
    mut prepared: PreparedRun,
    source: Option<&Evidence>,
    game_id: Option<&str>,
) -> Result<Job> {
    write(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        let (resolved_game_id, source_or_revision) = if let Some(source) = source {
            let (previous, source_ephemeral, direct_game_id) =
                find_with_meta(tx, owner, &source.job.id, now)?.ok_or(Error::Missing)?;
            if previous.expires_at.is_none()
                || previous.input_digest != source.job.input_digest
                || previous.expires_at != source.job.expires_at
                || previous.cursor != source.job.cursor
            {
                return Err(Error::Conflict);
            }
            prepared.job.ephemeral = source_ephemeral;
            let inherited = source_game_id(tx, owner, &source.job.id, direct_game_id)?;
            (inherited, true)
        } else if let Some(revision) = &prepared.revision {
            revision_material(tx, owner, revision)?;
            (Some(revision.game_id.clone()), true)
        } else {
            (game_id.map(str::to_owned), false)
        };
        let sweep = prepared
            .sweep
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        if let Some((existing, existing_ephemeral, existing_game_id)) =
            find_with_meta(tx, owner, id, now)?
        {
            let previous: Option<String> = tx
                .query_row(
                    "SELECT details FROM generation_sweep_points WHERE owner = ?1 AND job_id = ?2",
                    (owner, id),
                    |row| row.get(0),
                )
                .optional()?;
            // A run made before the first save can be linked before its request is resent.
            let game_matches = existing_game_id == resolved_game_id
                || resolved_game_id.is_none()
                || (existing_game_id.is_none()
                    && source_or_revision
                    && resolved_game_id.is_some()
                    && (source.is_some()
                        || source_game_id(tx, owner, id, None)? == resolved_game_id));
            return if existing.input_digest == input_digest(owner, id, &prepared.job.bytes)
                && previous == sweep
                && existing_ephemeral == prepared.job.ephemeral
                && game_matches
            {
                Ok(existing)
            } else {
                Err(Error::Conflict)
            };
        }
        if let Some(ref gid) = resolved_game_id {
            require_owned_active_game(tx, owner, gid)?;
        }
        let used = prepared.job.bytes.len()
            + prepared.checkpoint.len()
            + sweep.as_ref().map_or(0, String::len)
            + prepared
                .finished
                .as_ref()
                .and_then(|progress| progress.result.as_ref())
                .map_or(0, Vec::len);
        if used > prepared.job.reservation {
            return Err(Error::Limit("storage_bytes"));
        }
        insert_checkpoint(
            tx,
            owner,
            id,
            prepared.job,
            now,
            prepared.cursor,
            &prepared.checkpoint,
            resolved_game_id.as_deref(),
        )?;
        tx.execute(
            "INSERT INTO generation_runs(owner, job_id, execution_key) VALUES (?1, ?2, ?3)",
            (owner, id, prepared.execution_key),
        )?;
        if let Some(sweep) = sweep {
            tx.execute(
                "INSERT INTO generation_sweep_points(owner, job_id, details) VALUES (?1, ?2, ?3)",
                (owner, id, sweep),
            )?;
        }
        if let Some(progress) = prepared.finished {
            let result = progress.result.ok_or(Error::Corrupt)?;
            publish_result(tx, owner, id, &result, progress.failure, now)?;
        }
        find(tx, owner, id, now)?.ok_or(Error::Missing)
    })
}

fn revision_material(
    tx: &Transaction<'_>,
    owner: i64,
    revision: &Revision,
) -> Result<(String, Option<String>, bool)> {
    let (math_hash, canonical, target_hash, archived_at): (String, String, Option<String>, Option<i64>) = tx
        .query_row(
            "SELECT r.math_hash, m.canonical, json_extract(r.dependencies, '$.targetHash'), g.archived_at
         FROM workspace_named_revisions r
         JOIN workspace_games g ON g.id = r.game_id
         JOIN workspace_revision_math m ON m.game_id = r.game_id AND m.hash = r.math_hash
         WHERE g.owner_id = ?1 AND r.game_id = ?2 AND r.id = ?3",
            (owner, &revision.game_id, &revision.revision_id),
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()?
        .ok_or(Error::Missing)?;
    if revision.math_hash != math_hash {
        return Err(Error::Conflict);
    }
    Ok((canonical, target_hash, archived_at.is_some()))
}

pub(super) fn revision(
    auth: &Auth,
    account: &CurrentAccount,
    job_id: &str,
    revision: Revision,
) -> Result<(Revision, String, Option<String>)> {
    read(auth, |tx, now| {
        authorize(tx, account, now)?;
        let (math, target, archived) = revision_material(tx, account.account_id, &revision)?;
        if archived && find_with_meta(tx, account.account_id, job_id, now)?.is_none() {
            return Err(Error::GameArchived);
        }
        Ok((revision, math, target))
    })
}

pub(super) struct Evidence {
    pub(super) job: Job,
    pub(super) input: Vec<u8>,
    pub(super) checkpoint: Vec<u8>,
    pub(super) checkpoint_digest: String,
}

pub(super) struct OptimizerV2Snapshot {
    pub(super) job: Job,
    pub(super) input: Vec<u8>,
    pub(super) checkpoint: Vec<u8>,
    pub(super) stop_requested: bool,
}

pub(super) enum ProgressLookup {
    OptimizerV2(Box<OptimizerV2Snapshot>),
    OtherDriver,
    Missing,
}

type ProgressRow = (Job, Option<String>, Vec<u8>, Vec<u8>, String, bool);

/// Owner- and digest-verified read path for `lines-optimizer-v2` `/progress`.
/// Reads directly from `generation_jobs` and `generation_artifacts` without
/// joining `generation_runs` or consuming a worker semaphore permit.
pub(super) fn lookup_progress_driver(
    auth: &Auth,
    account: &CurrentAccount,
    id: &str,
) -> Result<ProgressLookup> {
    read(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        let row: Option<ProgressRow> = tx
            .query_row(
                "SELECT j.id, j.state, j.input_digest, j.snapshot_hash, j.seed_count,
                        j.cursor, j.expires_at, j.failure, j.driver,
                        i.bytes, j.retained, j.checkpoint_digest, j.stop_requested
                 FROM generation_jobs j
                 JOIN generation_artifacts i
                   ON i.owner = j.owner AND i.job_id = j.id AND i.kind = 'input'
                 WHERE j.owner = ?1 AND j.id = ?2
                   AND (j.expires_at IS NULL OR j.expires_at > ?3
                        OR EXISTS (SELECT 1 FROM generation_bookmarks b
                                   WHERE b.owner = ?1 AND b.job_id = ?2))",
                (owner, id, now),
                |row| {
                    let mut job = view(row)?;
                    let driver: Option<String> = row.get(8)?;
                    job.driver.clone_from(&driver);
                    Ok((
                        job,
                        driver,
                        row.get(9)?,
                        row.get(10)?,
                        row.get(11)?,
                        row.get(12)?,
                    ))
                },
            )
            .optional()?;
        let Some((job, driver, input, checkpoint, saved_digest, stop_requested)) = row else {
            return Ok(ProgressLookup::Missing);
        };
        if driver.as_deref() != Some(super::optimizer::OPTIMIZER_V2_DRIVER) {
            return Ok(ProgressLookup::OtherDriver);
        }
        if input_digest(owner, id, &input) != job.input_digest
            || checkpoint_digest(&job.input_digest, job.cursor, &checkpoint) != saved_digest
        {
            return Err(Error::Corrupt);
        }
        Ok(ProgressLookup::OptimizerV2(Box::new(OptimizerV2Snapshot {
            job,
            input,
            checkpoint,
            stop_requested,
        })))
    })
}

pub(super) fn evidence(auth: &Auth, account: &CurrentAccount, id: &str) -> Result<Evidence> {
    read(auth, |tx, now| read_evidence(tx, account, id, now))
}

pub(super) fn with_replay_lease<T>(
    auth: &Auth,
    account: &CurrentAccount,
    id: &str,
    inspect: impl FnOnce(Evidence) -> Result<T>,
) -> Result<T> {
    let mut token = [0u8; 16];
    getrandom::fill(&mut token).map_err(|error| Error::Storage(error.to_string()))?;
    let lease: String = token.iter().map(|byte| format!("{byte:02x}")).collect();
    let owner = account.account_id;
    let evidence = write(auth, |tx, now| {
        let evidence = read_evidence(tx, account, id, now)?;
        retention::acquire_run_lease(tx, owner, id, &lease, now.saturating_add(60), now)?;
        Ok(evidence)
    })?;
    let result = inspect(evidence);
    let (authorized, lease_active) = write(auth, |tx, now| {
        let authorized = account.is_active(tx, now)?;
        let active = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM generation_read_leases
             WHERE owner = ?1 AND job_id = ?2 AND lease_id = ?3 AND expires_at > ?4)",
            (owner, id, &lease, now),
            |row| row.get::<_, bool>(0),
        )?;
        retention::release_run_lease(tx, owner, id, &lease)?;
        expire(tx, now)?;
        Ok((authorized, active))
    })?;
    if !authorized {
        return Err(Error::Unauthenticated);
    }
    if !lease_active {
        return Err(Error::Missing);
    }
    result
}

fn read_evidence(
    tx: &Transaction<'_>,
    account: &CurrentAccount,
    id: &str,
    now: i64,
) -> Result<Evidence> {
    authorize(tx, account, now)?;
    let owner = account.account_id;
    let job = find(tx, owner, id, now)?.ok_or(Error::Missing)?;
    let (input, checkpoint, saved_digest): (Vec<u8>, Vec<u8>, String) = tx.query_row(
            "SELECT i.bytes, j.retained, j.checkpoint_digest
             FROM generation_runs r JOIN generation_jobs j ON j.owner = r.owner AND j.id = r.job_id
             JOIN generation_artifacts i ON i.owner = r.owner AND i.job_id = r.job_id AND i.kind = 'input'
             WHERE r.owner = ?1 AND r.job_id = ?2",
            (owner, id),
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).optional()?.ok_or(Error::Missing)?;
    if input_digest(owner, id, &input) != job.input_digest
        || checkpoint_digest(&job.input_digest, job.cursor, &checkpoint) != saved_digest
    {
        return Err(Error::Corrupt);
    }
    Ok(Evidence {
        job,
        input,
        checkpoint,
        checkpoint_digest: saved_digest,
    })
}

pub(super) fn evidence_is_current(
    auth: &Auth,
    account: &CurrentAccount,
    evidence: &Evidence,
) -> Result<bool> {
    Ok(auth.db().query_row(
        "SELECT EXISTS (SELECT 1 FROM generation_jobs WHERE owner = ?1 AND id = ?2
            AND checkpoint_digest = ?3 AND (expires_at IS NULL OR expires_at > ?4
                OR EXISTS (SELECT 1 FROM generation_bookmarks WHERE owner = ?1 AND job_id = ?2)))",
        (
            account.account_id,
            &evidence.job.id,
            &evidence.checkpoint_digest,
            auth.now_secs(),
        ),
        |row| row.get(0),
    )?)
}

pub(super) fn compatible(auth: &Auth, account: &CurrentAccount, id: &str) -> Result<Vec<Job>> {
    read(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        let (_, ephemeral, _) = find_with_meta(tx, owner, id, now)?.ok_or(Error::Missing)?;
        let key: String = tx
            .query_row(
                "SELECT execution_key FROM generation_runs WHERE owner = ?1 AND job_id = ?2",
                (owner, id),
                |row| row.get(0),
            )
            .optional()?
            .ok_or(Error::Missing)?;
        let mut query = tx.prepare(
            "SELECT j.id, j.state, j.input_digest, j.snapshot_hash, j.seed_count,
                    j.cursor, j.expires_at, j.failure
             FROM generation_runs r JOIN generation_jobs j ON j.owner = r.owner AND j.id = r.job_id
             WHERE r.owner = ?1 AND r.execution_key = ?2 AND j.ephemeral = ?5
               AND (j.expires_at > ?3 OR EXISTS (
                 SELECT 1 FROM generation_bookmarks b WHERE b.owner = j.owner AND b.job_id = j.id))
               AND j.cursor > 0 AND j.id <> ?4
             ORDER BY j.cursor DESC, j.id",
        )?;
        Ok(query
            .query_map((owner, key, now, id, ephemeral), view)?
            .collect::<rusqlite::Result<_>>()?)
    })
}

pub(super) fn pause(auth: &Auth, account: &CurrentAccount, id: &str, paused: bool) -> Result<Job> {
    write(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        let job = find(tx, owner, id, now)?.ok_or(Error::Missing)?;
        if job.expires_at.is_some() {
            return Err(Error::Conflict);
        }
        let changed = tx.execute(
            "UPDATE generation_runs SET paused = ?3 WHERE owner = ?1 AND job_id = ?2",
            (owner, id, paused),
        )?;
        if changed != 1 {
            return Err(Error::Missing);
        }
        if paused && job.state == "running" {
            // A pause can revoke a live lease without consuming a crash
            // attempt. The per-minute work ledger still charges every claim.
            tx.execute(
                "UPDATE generation_jobs SET state = 'queued',
                     batches = batches - CASE WHEN lease_until > ?3 THEN 1 ELSE 0 END,
                     lease_until = NULL
                 WHERE owner = ?1 AND id = ?2",
                (owner, id, now),
            )?;
        }
        find(tx, owner, id, now)?.ok_or(Error::Missing)
    })
}

fn require_visible(tx: &Transaction<'_>, owner: i64, id: &str, allow_stub: bool) -> Result<()> {
    if !allow_stub && tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM generation_jobs WHERE owner = ?1 AND id = ?2 AND driver = 'seed-stub-v1')",
        (owner, id),
        |row| row.get::<_, bool>(0),
    )? {
        return Err(Error::Missing);
    }
    Ok(())
}

pub(super) fn authorize(tx: &Transaction<'_>, account: &CurrentAccount, now: i64) -> Result<()> {
    if !account.is_active(tx, now)? {
        return Err(Error::Unauthenticated);
    }
    Ok(())
}

pub(super) fn get(
    auth: &Auth,
    account: &CurrentAccount,
    id: &str,
    allow_stub: bool,
) -> Result<Job> {
    read(auth, |tx, now| {
        authorize(tx, account, now)?;
        require_visible(tx, account.account_id, id, allow_stub)?;
        find(tx, account.account_id, id, now)?.ok_or(Error::Missing)
    })
}

pub(super) fn artifact(
    auth: &Auth,
    account: &CurrentAccount,
    id: &str,
    kind: &str,
    allow_stub: bool,
) -> Result<(String, Vec<u8>)> {
    let (hash, bytes): (String, Vec<u8>) = read(auth, |tx, now| {
        authorize(tx, account, now)?;
        require_visible(tx, account.account_id, id, allow_stub)?;
        tx.query_row(
            "SELECT digest, bytes FROM generation_artifacts WHERE owner = ?1 AND job_id = ?2
             AND kind = ?3 AND (expires_at IS NULL OR expires_at > ?4
                 OR EXISTS (SELECT 1 FROM generation_bookmarks WHERE owner = ?1 AND job_id = ?2))",
            (account.account_id, id, kind, now),
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?
        .ok_or(Error::Missing)
    })?;
    if digest(&bytes) != hash {
        return Err(Error::Corrupt);
    }
    Ok((hash, bytes))
}

/// Reauthorize the same immutable artifacts after analysis completes. Match
/// both digests in a single read if the original job expired and its ID was reused.
pub(super) fn confirm_analysis_artifacts(
    auth: &Auth,
    account: &CurrentAccount,
    id: &str,
    input_digest: &str,
    result_digest: &str,
) -> Result<()> {
    read(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        require_visible(tx, owner, id, false)?;
        let expires_at = find(tx, owner, id, now)?
            .and_then(|job| job.expires_at)
            .ok_or(Error::Missing)?;
        let matches = tx.query_row(
            "SELECT EXISTS (
                SELECT 1 FROM generation_artifacts i
                JOIN generation_artifacts r ON r.owner = i.owner AND r.job_id = i.job_id
                WHERE i.owner = ?1 AND i.job_id = ?2
                  AND i.kind = 'input' AND i.digest = ?3
                  AND r.kind = 'result' AND r.digest = ?4
                  AND i.expires_at = ?5 AND r.expires_at = ?5
            )",
            (owner, id, input_digest, result_digest, expires_at),
            |row| row.get::<_, bool>(0),
        )?;
        if matches { Ok(()) } else { Err(Error::Missing) }
    })
}

pub(super) struct ParSheetContext {
    pub(super) result: Vec<u8>,
    pub(super) saved_game_title: Option<String>,
    pub(super) checkpoint_digest: String,
    pub(super) game_id: Option<String>,
}

struct ParSheetRow {
    cursor: u32,
    checkpoint: Vec<u8>,
    saved_checkpoint_digest: String,
    bound_input: String,
    direct_game_id: Option<String>,
    actual_input: String,
    input_bytes: Vec<u8>,
    actual_result: String,
    result_bytes: Vec<u8>,
}

/// Loads and verifies the exportable run artifacts and resolves the authoritative
/// saved-game title (via [`source_game_id`] and [`crate::games::accessible_game_title`])
/// for a PAR sheet request.
pub(super) fn load_par_sheet_context(
    auth: &Auth,
    account: &CurrentAccount,
    run: &str,
    input_hash: &str,
    result_hash: &str,
    expected_checkpoint_digest: Option<&str>,
    leased: bool,
) -> Result<ParSheetContext> {
    read(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        let row = tx
            .query_row(
                "SELECT j.cursor, j.retained, j.checkpoint_digest, j.input_digest, j.game_id,
                        i.digest, i.bytes, o.digest, o.bytes
                 FROM generation_jobs j
                 JOIN generation_runs r ON r.owner = j.owner AND r.job_id = j.id
                 LEFT JOIN generation_bookmarks b ON b.owner = j.owner AND b.job_id = j.id
                 JOIN generation_artifacts i ON i.owner = j.owner AND i.job_id = j.id AND i.kind = 'input'
                 JOIN generation_artifacts o ON o.owner = j.owner AND o.job_id = j.id AND o.kind = 'result'
                 WHERE j.owner = ?1 AND j.id = ?2 AND j.driver = ?3
                   AND j.cursor > 0 AND j.cursor <= j.seed_count
                   AND ((j.expires_at > ?4 AND i.expires_at > ?4 AND o.expires_at > ?4)
                        OR b.job_id IS NOT NULL
                        OR (?5 AND EXISTS (SELECT 1 FROM generation_read_leases l
                                           WHERE l.owner = ?1 AND l.job_id = ?2 AND l.expires_at > ?4)))
                   AND (j.state = 'succeeded'
                        OR (j.state = 'failed' AND j.failure IN ('seed_budget', 'retained_outcomes')))",
                (owner, run, super::generation::DRIVER, now, leased),
                |row| {
                    Ok(ParSheetRow {
                        cursor: row.get(0)?,
                        checkpoint: row.get(1)?,
                        saved_checkpoint_digest: row.get(2)?,
                        bound_input: row.get(3)?,
                        direct_game_id: row.get(4)?,
                        actual_input: row.get(5)?,
                        input_bytes: row.get(6)?,
                        actual_result: row.get(7)?,
                        result_bytes: row.get(8)?,
                    })
                },
            )
            .optional()?;
        let Some(ParSheetRow {
            cursor,
            checkpoint,
            saved_checkpoint_digest,
            bound_input,
            direct_game_id,
            actual_input,
            input_bytes,
            actual_result,
            result_bytes,
        }) = row
        else {
            return Err(Error::Missing);
        };
        if input_hash != actual_input
            || result_hash != actual_result
            || expected_checkpoint_digest
                .is_some_and(|expected| expected != saved_checkpoint_digest)
        {
            return Err(Error::Conflict);
        }
        if digest(&input_bytes) != input_hash
            || digest(&result_bytes) != result_hash
            || input_digest(owner, run, &input_bytes) != bound_input
            || checkpoint_digest(&bound_input, cursor, &checkpoint) != saved_checkpoint_digest
        {
            return Err(Error::ExportBlocked(
                "The frozen run evidence is corrupt.".into(),
            ));
        }
        let game_id = source_game_id(tx, owner, run, direct_game_id)?;
        let saved_game_title = match &game_id {
            Some(game_id) => {
                crate::games::accessible_game_title(tx, owner, game_id).map_err(Error::Storage)?
            }
            None => None,
        };
        Ok(ParSheetContext {
            result: result_bytes,
            saved_game_title,
            checkpoint_digest: saved_checkpoint_digest,
            game_id,
        })
    })
}

/// Loads the saved visual kit behind a run, limited to `symbol_ids`. Reads the frozen
/// revision's editor when the run has one, otherwise the current draft's. Returns
/// `None` without a linked game that `account` owns, or without a saved editor.
pub(super) fn load_visual_kit(
    auth: &Auth,
    account: &CurrentAccount,
    game_id: Option<&str>,
    revision_id: Option<&str>,
    symbol_ids: &BTreeSet<String>,
) -> Result<Option<VisualKitBundle>> {
    let Some(game_id) = game_id else {
        return Ok(None);
    };
    read(auth, |tx, now| {
        authorize(tx, account, now)?;
        if !crate::games::owns_game(tx, account.account_id, game_id)? {
            return Ok(None);
        }
        load_visual_kit_for_game(tx, game_id, revision_id, symbol_ids).map_err(
            |error| match error {
                VisualKitError::Invalid(reason) => Error::ExportBlocked(format!(
                    "The saved game's visual kit is invalid: {reason}"
                )),
                VisualKitError::Storage(error) => Error::Storage(error),
            },
        )
    })
}

/// Post-verifies that the authenticated account is still active and the run's
/// `input`, `result`, and `checkpoint_digest` artifacts still match before
/// returning rendered PAR sheet bytes.
pub(super) fn confirm_par_sheet_artifacts(
    auth: &Auth,
    account: &CurrentAccount,
    run: &str,
    input_hash: &str,
    result_hash: &str,
    expected_checkpoint_digest: &str,
) -> Result<()> {
    read(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        let current: Option<(String, String, String)> = tx
            .query_row(
                "SELECT j.checkpoint_digest, i.digest, o.digest
                 FROM generation_jobs j
                 JOIN generation_runs r ON r.owner = j.owner AND r.job_id = j.id
                 LEFT JOIN generation_bookmarks b ON b.owner = j.owner AND b.job_id = j.id
                 JOIN generation_artifacts i ON i.owner = j.owner AND i.job_id = j.id AND i.kind = 'input'
                 JOIN generation_artifacts o ON o.owner = j.owner AND o.job_id = j.id AND o.kind = 'result'
                 WHERE j.owner = ?1 AND j.id = ?2 AND j.driver = ?3
                   AND j.cursor > 0 AND j.cursor <= j.seed_count
                   AND ((j.expires_at > ?4 AND i.expires_at > ?4 AND o.expires_at > ?4)
                        OR b.job_id IS NOT NULL
                        OR EXISTS (SELECT 1 FROM generation_read_leases l
                                   WHERE l.owner = ?1 AND l.job_id = ?2 AND l.expires_at > ?4))
                   AND (j.state = 'succeeded'
                        OR (j.state = 'failed' AND j.failure IN ('seed_budget', 'retained_outcomes')))",
                (owner, run, super::generation::DRIVER, now),
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        let Some((checkpoint_digest, actual_input, actual_result)) = current else {
            return Err(Error::Missing);
        };
        if checkpoint_digest != expected_checkpoint_digest
            || actual_input != input_hash
            || actual_result != result_hash
        {
            return Err(Error::Conflict);
        }
        Ok(())
    })
}

pub(super) fn stop_optimizer(auth: &Auth, account: &CurrentAccount, id: &str) -> Result<Job> {
    write(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        let job = find(tx, owner, id, now)?.ok_or(Error::Missing)?;
        if job.driver.as_deref() != Some(super::optimizer::OPTIMIZER_V2_DRIVER) {
            return Err(Error::Conflict);
        }
        match job.state.as_str() {
            "succeeded" => Ok(job),
            "queued" | "running" => {
                tx.execute(
                    "UPDATE generation_jobs SET stop_requested = 1 WHERE owner = ?1 AND id = ?2",
                    (owner, id),
                )?;
                find(tx, owner, id, now)?.ok_or(Error::Missing)
            }
            _ => Err(Error::Conflict),
        }
    })
}

pub(super) fn cancel(
    auth: &Auth,
    account: &CurrentAccount,
    id: &str,
    allow_stub: bool,
) -> Result<Job> {
    write(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        require_visible(tx, owner, id, allow_stub)?;
        let job = find(tx, owner, id, now)?.ok_or(Error::Missing)?;
        match job.state.as_str() {
            "cancelled" => Ok(job),
            "queued" | "running" | "paused" => {
                finish(tx, owner, id, "cancelled", None, now)?;
                find(tx, owner, id, now)?.ok_or(Error::Missing)
            }
            _ => Err(Error::Conflict),
        }
    })
}

fn retention_seconds(tx: &Transaction<'_>, owner: i64, id: &str) -> Result<i64> {
    let ephemeral: bool = tx
        .query_row(
            "SELECT ephemeral FROM generation_jobs WHERE owner = ?1 AND id = ?2",
            (owner, id),
            |row| row.get(0),
        )
        .optional()?
        .ok_or(Error::Missing)?;
    Ok(if ephemeral {
        EPHEMERAL_RETENTION_SECONDS
    } else {
        RETENTION_SECONDS
    })
}

pub(super) fn publish_result(
    tx: &Transaction<'_>,
    owner: i64,
    id: &str,
    result: &[u8],
    failure: Option<&str>,
    now: i64,
) -> Result<()> {
    let expiry = now.saturating_add(retention_seconds(tx, owner, id)?);
    register(
        tx,
        owner,
        id,
        "result",
        &digest(result),
        result,
        Some(expiry),
    )?;
    let state = if failure.is_some() {
        "failed"
    } else {
        "succeeded"
    };
    finish(tx, owner, id, state, failure, now)
}

pub(super) fn finish(
    tx: &Transaction<'_>,
    owner: i64,
    id: &str,
    state: &str,
    failure: Option<&str>,
    now: i64,
) -> Result<()> {
    let expiry = now.saturating_add(retention_seconds(tx, owner, id)?);
    tx.execute(
        "UPDATE generation_jobs SET state = ?3, lease_until = NULL, expires_at = ?4, failure = ?5
         WHERE owner = ?1 AND id = ?2",
        (owner, id, state, expiry, failure),
    )?;
    tx.execute(
        "UPDATE generation_artifacts SET expires_at = ?3 WHERE owner = ?1 AND job_id = ?2",
        (owner, id, expiry),
    )?;
    Ok(())
}
