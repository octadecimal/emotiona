use rusqlite::Row;
use serde::Serialize;
use serde_json::Value;

use crate::{Auth, auth::CurrentAccount};

use super::{
    Error, Result,
    retention::{OWNER_BYTES, QuotaScope, RETENTION_SECONDS, TOTAL_BYTES, expire, reserved},
    store::{authorize, read, write},
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Run {
    id: String,
    created_at: i64,
    expires_at: Option<i64>,
    state: String,
    snapshot_hash: String,
    seed_count: u32,
    cursor: u32,
    failure: Option<String>,
    provenance: Value,
    input_digest: Option<String>,
    result_digest: Option<String>,
    bytes: i64,
    bookmarked: bool,
    available: bool,
    game_id: Option<String>,
}

fn summary(row: &Row<'_>) -> rusqlite::Result<Run> {
    let source: Option<String> = row.get(8)?;
    let provenance = source
        .and_then(|source| serde_json::from_str(&source).ok())
        .unwrap_or(Value::Null);
    let available = row.get(13)?;
    Ok(Run {
        id: row.get(0)?,
        created_at: row.get(1)?,
        expires_at: row.get(2)?,
        state: row.get(3)?,
        snapshot_hash: row.get(4)?,
        seed_count: row.get(5)?,
        cursor: row.get(6)?,
        failure: row.get(7)?,
        provenance,
        input_digest: if available { row.get(9)? } else { None },
        result_digest: if available { row.get(10)? } else { None },
        bytes: row.get(11)?,
        bookmarked: row.get(12)?,
        available,
        game_id: row.get(14)?,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct History {
    runs: Vec<Run>,
    measured_bytes: i64,
    reserved_bytes: i64,
    owner_quota_bytes: i64,
    installation_quota_bytes: i64,
    retention_seconds: i64,
}

pub(super) fn list(auth: &Auth, account: &CurrentAccount) -> Result<History> {
    read(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        let (reserved_bytes, _) = reserved(tx, owner, QuotaScope::Real)?;
        let measured_bytes = tx.query_row(
            "SELECT (
                 SELECT coalesce(sum(a.size), 0) FROM generation_artifacts a
                 JOIN generation_jobs j ON j.owner = a.owner AND j.id = a.job_id
                 WHERE a.owner = ?1 AND j.driver IS NOT 'seed-stub-v1' AND j.ephemeral = 0
             ) + (
                 SELECT coalesce(sum(length(retained)), 0) FROM generation_jobs
                 WHERE owner = ?1 AND driver IS NOT 'seed-stub-v1' AND ephemeral = 0
             ) + (
                 SELECT coalesce(sum(length(s.details)), 0) FROM generation_sweep_points s
                 JOIN generation_jobs j ON j.owner = s.owner AND j.id = s.job_id
                 WHERE s.owner = ?1 AND j.driver IS NOT 'seed-stub-v1' AND j.ephemeral = 0
             )",
            [owner],
            |row| row.get(0),
        )?;
        let mut query = tx.prepare(
            "SELECT id, created_at, expires_at, state, snapshot_hash, seed_count, cursor, failure, provenance,
                    artifact_input_digest, result_digest, bytes, bookmarked,
                    expires_at IS NULL OR expires_at > ?2 OR bookmarked, game_id
             FROM generation_live_history WHERE owner = ?1
             UNION ALL
             SELECT id, created_at, expires_at, state, snapshot_hash, seed_count, cursor, failure, provenance,
                    NULL, NULL, 0, 0, 0, game_id
             FROM generation_expired_history WHERE owner = ?1
             ORDER BY created_at DESC, id DESC",
        )?;
        let runs = query
            .query_map((owner, now), summary)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(History {
            runs,
            measured_bytes,
            reserved_bytes,
            owner_quota_bytes: OWNER_BYTES,
            installation_quota_bytes: TOTAL_BYTES,
            retention_seconds: RETENTION_SECONDS,
        })
    })
}

pub(super) fn bookmark(auth: &Auth, account: &CurrentAccount, id: &str, keep: bool) -> Result<()> {
    write(auth, |tx, now| {
        authorize(tx, account, now)?;
        let owner = account.account_id;
        if keep {
            let eligible = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM generation_live_history
                    WHERE owner = ?1 AND id = ?2 AND result_digest IS NOT NULL
                      AND (expires_at > ?3 OR bookmarked))",
                (owner, id, now),
                |row| row.get::<_, bool>(0),
            )?;
            if !eligible {
                return Err(Error::Missing);
            }
            tx.execute(
                "INSERT INTO generation_bookmarks VALUES (?1, ?2) ON CONFLICT DO NOTHING",
                (owner, id),
            )?;
        } else {
            tx.execute(
                "DELETE FROM generation_bookmarks WHERE owner = ?1 AND job_id = ?2",
                (owner, id),
            )?;
        }
        expire(tx, now)?;
        Ok(())
    })
}

pub(super) fn has_expired_reservations(
    tx: &rusqlite::Connection,
    now: i64,
) -> rusqlite::Result<bool> {
    tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM artifact_reservations a WHERE expires_at <= ?1
             AND NOT EXISTS (SELECT 1 FROM artifact_reservation_leases l
                 WHERE l.owner = a.owner AND l.reservation_key = a.key AND l.expires_at > ?1))
         OR EXISTS (SELECT 1 FROM artifact_reservation_leases WHERE expires_at <= ?1)
         OR EXISTS (SELECT 1 FROM generation_read_leases WHERE expires_at <= ?1)",
        [now],
        |row| row.get(0),
    )
}
