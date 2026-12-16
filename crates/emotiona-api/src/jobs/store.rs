use rusqlite::{OptionalExtension as _, Row, Transaction, TransactionBehavior};
use serde::Serialize;

use crate::{Auth, auth::CurrentAccount};

use super::{
    Error, Result,
    input::{Prepared, checkpoint_digest, digest, input_digest},
    retention::{RETENTION_SECONDS, expire, register},
};

const OWNER_QUEUED: i64 = 4;
const TOTAL_QUEUED: i64 = 32;
const OWNER_ROWS: i64 = 64;
const TOTAL_ROWS: i64 = 512;
const OWNER_BYTES: i64 = 2 * 1024 * 1024;
const TOTAL_BYTES: i64 = 16 * 1024 * 1024;
pub(super) const OWNER_BATCHES_PER_MINUTE: i64 = 128;
pub(super) const TOTAL_BATCHES_PER_MINUTE: i64 = 512;
const OWNER_INPUTS_PER_MINUTE: i64 = 32;
const TOTAL_INPUTS_PER_MINUTE: i64 = 128;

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
    })
}

fn find(tx: &Transaction<'_>, owner: i64, id: &str, now: i64) -> Result<Option<Job>> {
    Ok(tx
        .query_row(
            "SELECT id, state, input_digest, snapshot_hash, seed_count, cursor, expires_at, failure
         FROM generation_jobs WHERE owner = ?1 AND id = ?2
          AND (expires_at IS NULL OR expires_at > ?3)",
            (owner, id, now),
            view,
        )
        .optional()?)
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

fn read<T>(auth: &Auth, operation: impl FnOnce(&Transaction<'_>, i64) -> Result<T>) -> Result<T> {
    let mut db = auth.db();
    let tx = db.transaction()?;
    operation(&tx, auth.now_secs())
}

struct Usage {
    owner_jobs: i64,
    jobs: i64,
    owner_rows: i64,
    rows: i64,
    owner_bytes: i64,
    bytes: i64,
}

fn capacity(tx: &Transaction<'_>, owner: i64, reservation: i64, now: i64) -> Result<()> {
    let usage = tx.query_row(
        "SELECT count(*) FILTER (WHERE owner = ?1 AND expires_at IS NULL),
                count(*) FILTER (WHERE expires_at IS NULL),
                count(*) FILTER (WHERE owner = ?1), count(*),
                coalesce(sum(reserved_bytes) FILTER (WHERE owner = ?1), 0),
                coalesce(sum(reserved_bytes), 0)
         FROM generation_jobs",
        [owner],
        |row| {
            Ok(Usage {
                owner_jobs: row.get(0)?,
                jobs: row.get(1)?,
                owner_rows: row.get(2)?,
                rows: row.get(3)?,
                owner_bytes: row.get(4)?,
                bytes: row.get(5)?,
            })
        },
    )?;
    if usage.owner_jobs >= OWNER_QUEUED || usage.jobs >= TOTAL_QUEUED {
        return Err(Error::Limit("queue"));
    }
    if usage.owner_rows >= OWNER_ROWS || usage.rows >= TOTAL_ROWS {
        return Err(Error::Limit("retained_jobs"));
    }
    if reservation > OWNER_BYTES - usage.owner_bytes || reservation > TOTAL_BYTES - usage.bytes {
        return Err(Error::Limit("storage_bytes"));
    }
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
) -> Result<Job> {
    write(auth, |tx, now| {
        authorize(tx, account, now)?;
        insert(tx, account.account_id, id, prepared, now)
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

pub(super) fn insert(
    tx: &Transaction<'_>,
    owner: i64,
    id: &str,
    prepared: Prepared,
    now: i64,
) -> Result<Job> {
    expire(tx, now)?;
    let input_digest = input_digest(owner, id, &prepared.bytes);
    if let Some(existing) = find(tx, owner, id, now)? {
        return if existing.input_digest == input_digest {
            Ok(existing)
        } else {
            Err(Error::Conflict)
        };
    }
    let reservation =
        i64::try_from(prepared.reservation).map_err(|_| Error::Limit("storage_bytes"))?;
    capacity(tx, owner, reservation, now)?;
    let initial_digest = checkpoint_digest(&input_digest, 0, INITIAL_IDS);
    tx.execute(
        "INSERT INTO generation_jobs (
            owner, id, state, input_digest, snapshot_hash, seed_count, cursor, retained,
            checkpoint_digest, reserved_bytes, created_at
         ) VALUES (?1, ?2, 'queued', ?3, ?4, ?5, 0, ?6, ?7, ?8, ?9)",
        (
            owner,
            id,
            &input_digest,
            &prepared.input.snapshot_hash,
            prepared.input.settings.seed_count,
            INITIAL_IDS,
            initial_digest,
            reservation,
            now,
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

fn authorize(tx: &Transaction<'_>, account: &CurrentAccount, now: i64) -> Result<()> {
    if !account.is_active(tx, now)? {
        return Err(Error::Unauthenticated);
    }
    Ok(())
}

pub(super) fn get(auth: &Auth, account: &CurrentAccount, id: &str) -> Result<Job> {
    read(auth, |tx, now| {
        authorize(tx, account, now)?;
        find(tx, account.account_id, id, now)?.ok_or(Error::Missing)
    })
}

pub(super) fn artifact(
    auth: &Auth,
    account: &CurrentAccount,
    id: &str,
    kind: &str,
) -> Result<(String, Vec<u8>)> {
    let (hash, bytes): (String, Vec<u8>) = read(auth, |tx, now| {
        authorize(tx, account, now)?;
        tx.query_row(
            "SELECT digest, bytes FROM generation_artifacts WHERE owner = ?1 AND job_id = ?2
             AND kind = ?3 AND (expires_at IS NULL OR expires_at > ?4)",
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

pub(super) fn cancel(auth: &Auth, account: &CurrentAccount, id: &str) -> Result<Job> {
    write(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        let job = find(tx, owner, id, now)?.ok_or(Error::Missing)?;
        match job.state.as_str() {
            "cancelled" => Ok(job),
            "queued" | "running" => {
                finish(tx, owner, id, "cancelled", None, now)?;
                find(tx, owner, id, now)?.ok_or(Error::Missing)
            }
            _ => Err(Error::Conflict),
        }
    })
}

pub(super) fn finish(
    tx: &Transaction<'_>,
    owner: i64,
    id: &str,
    state: &str,
    failure: Option<&str>,
    now: i64,
) -> Result<()> {
    let expiry = now.saturating_add(RETENTION_SECONDS);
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
