use std::{sync::Arc, time::Duration};

use rusqlite::{OptionalExtension as _, Transaction};
use serde::Serialize;
use tokio::sync::Semaphore;

use crate::Auth;

use super::{
    Result,
    input::{BATCH, Input, checkpoint_digest, digest, input_digest},
    retention::{RETENTION_SECONDS, expire, register},
    store::{OWNER_BATCHES_PER_MINUTE, TOTAL_BATCHES_PER_MINUTE, finish, work_usage, write},
};

pub(super) const LEASE_SECONDS: i64 = 5;
const INSTALLATION_SLOTS: i64 = 2;
const INTERRUPTED_BATCHES: u32 = 4;

pub(super) struct Lease {
    pub(super) owner: i64,
    pub(super) id: String,
    epoch: i64,
    credential_version: i64,
    pub(super) cursor: u32,
    seed_count: u32,
    snapshot_hash: String,
    input_digest: String,
    input: Option<Vec<u8>>,
    ids: Vec<u8>,
    checkpoint_digest: String,
}

pub(super) fn claim(auth: &Auth) -> Result<Option<Lease>> {
    write(auth, |tx, now| {
        expire(tx, now)?;

        // Disabling a member revokes background execution as well as sessions.
        let disabled = tx
            .query_row(
                "SELECT j.owner, j.id FROM generation_jobs j JOIN accounts a ON a.id = j.owner
             WHERE j.expires_at IS NULL AND a.disabled = 1 LIMIT 1",
                [],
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
                "SELECT j.owner, j.id, j.lease_epoch + 1, a.credential_version, j.cursor,
                    j.seed_count, j.snapshot_hash, j.input_digest, i.bytes,
                    j.retained, j.checkpoint_digest, j.batches
             FROM generation_jobs j
             JOIN accounts a ON a.id = j.owner
             LEFT JOIN generation_artifacts i
              ON i.owner = j.owner AND i.job_id = j.id AND i.kind = 'input'
             LEFT JOIN generation_work_usage u ON u.owner = j.owner AND u.minute = ?2
             WHERE j.expires_at IS NULL AND (j.lease_until IS NULL OR j.lease_until <= ?1)
                AND a.disabled = 0 AND coalesce(u.batches, 0) < ?3
                AND NOT EXISTS (SELECT 1 FROM generation_jobs active
                    WHERE active.owner = j.owner AND active.lease_until > ?1)
             ORDER BY j.last_claim, j.created_at, j.owner, j.id LIMIT 1",
                (now, now / 60, OWNER_BATCHES_PER_MINUTE),
                |row| {
                    Ok((
                        Lease {
                            owner: row.get(0)?,
                            id: row.get(1)?,
                            epoch: row.get(2)?,
                            credential_version: row.get(3)?,
                            cursor: row.get(4)?,
                            seed_count: row.get(5)?,
                            snapshot_hash: row.get(6)?,
                            input_digest: row.get(7)?,
                            input: row.get(8)?,
                            ids: row.get(9)?,
                            checkpoint_digest: row.get(10)?,
                        },
                        row.get::<_, u32>(11)?,
                    ))
                },
            )
            .optional()?;
        let Some((lease, batches)) = candidate else {
            return Ok(None);
        };
        if batches >= lease.seed_count.div_ceil(BATCH) + INTERRUPTED_BATCHES {
            finish(
                tx,
                lease.owner,
                &lease.id,
                "failed",
                Some("work_limit"),
                now,
            )?;
            return Ok(None);
        }
        // Debit before leaving the transaction, including attempts interrupted
        // by a crash. A batch does at most BATCH stub evaluations and one
        // validation pass over the bounded input and checkpoint.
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
    })
}

pub(super) fn tick(auth: &Auth) -> Result<()> {
    if let Some(lease) = claim(auth)? {
        let progress = evaluate(&lease);
        publish(auth, &lease, progress)?;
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

pub(super) struct Progress {
    cursor: u32,
    ids: Vec<u8>,
    result: Option<Vec<u8>>,
}

pub(super) fn evaluate(lease: &Lease) -> Option<Progress> {
    let bytes = lease.input.as_deref()?;
    if input_digest(lease.owner, &lease.id, bytes) != lease.input_digest
        || checkpoint_digest(&lease.input_digest, lease.cursor, &lease.ids)
            != lease.checkpoint_digest
    {
        return None;
    }
    let input = Input::reopen(bytes, &lease.snapshot_hash)?;
    let settings = input.settings;
    if settings.seed_count != lease.seed_count || lease.cursor >= lease.seed_count {
        return None;
    }
    let mut ids: Vec<u32> = serde_json::from_slice(&lease.ids).ok()?;
    let cursor = (lease.cursor + BATCH).min(settings.seed_count);
    // The synthetic driver v1 visits the ascending stream and retains every
    // retainModulo-th seed. Real evaluator work is bound in a later slice.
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
    })
}

fn still_owned(
    tx: &Transaction<'_>,
    lease: &Lease,
    now: i64,
) -> rusqlite::Result<Option<(i64, bool, i64)>> {
    tx.query_row(
        "SELECT j.reserved_bytes, a.disabled, a.credential_version
         FROM generation_jobs j JOIN accounts a ON a.id = j.owner
         WHERE j.owner = ?1 AND j.id = ?2 AND j.state = 'running'
           AND j.lease_epoch = ?3 AND j.cursor = ?4 AND j.lease_until > ?5",
        (lease.owner, &lease.id, lease.epoch, lease.cursor, now),
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .optional()
}

pub(super) fn publish(auth: &Auth, lease: &Lease, progress: Option<Progress>) -> Result<bool> {
    write(auth, |tx, now| {
        let Some((reserved, disabled, credentials)) = still_owned(tx, lease, now)? else {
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
        if credentials != lease.credential_version {
            tx.execute(
                "UPDATE generation_jobs SET lease_until = NULL WHERE owner = ?1 AND id = ?2",
                (lease.owner, &lease.id),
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
            register(
                tx,
                lease.owner,
                &lease.id,
                "result",
                &digest(&result),
                &result,
                Some(now.saturating_add(RETENTION_SECONDS)),
            )?;
            finish(tx, lease.owner, &lease.id, "succeeded", None, now)?;
        }
        Ok(true)
    })
}

pub(crate) async fn run(auth: Auth, run_limit: Arc<Semaphore>) {
    loop {
        if let Ok(permit) = run_limit.clone().try_acquire_owned() {
            let auth = auth.clone();
            match tokio::task::spawn_blocking(move || {
                let _permit = permit;
                tick(&auth)
            })
            .await
            {
                Ok(Ok(())) => {}
                Ok(Err(error)) => eprintln!("generation worker: {error:?}"),
                Err(error) => eprintln!("generation worker task: {error}"),
            }
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}
