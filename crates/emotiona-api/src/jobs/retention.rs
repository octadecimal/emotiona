use rusqlite::{Connection, OptionalExtension as _, Transaction, TransactionBehavior};

use super::{Error, Result};

pub(super) const RETENTION_SECONDS: i64 = 24 * 60 * 60;
pub(super) const EPHEMERAL_RETENTION_SECONDS: i64 = 10 * 60;
pub(crate) const OWNER_BYTES: i64 = 64 * 1024 * 1024;
pub(crate) const TOTAL_BYTES: i64 = 512 * 1024 * 1024;
pub(crate) const EPHEMERAL_OWNER_BYTES: i64 = 16 * 1024 * 1024;
pub(crate) const EPHEMERAL_TOTAL_BYTES: i64 = 64 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum QuotaScope {
    Real,
    Stub,
    Ephemeral,
}

impl QuotaScope {
    pub(super) fn for_job(driver: &str, ephemeral: bool) -> Self {
        if driver == "seed-stub-v1" {
            Self::Stub
        } else if ephemeral {
            Self::Ephemeral
        } else {
            Self::Real
        }
    }
}

const GENERATION_JOBS_SCHEMA_COLUMNS: &str = "
    owner INTEGER NOT NULL REFERENCES accounts(id),
    id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'succeeded', 'cancelled', 'failed')),
    input_digest TEXT NOT NULL,
    snapshot_hash TEXT NOT NULL,
    seed_count INTEGER NOT NULL CHECK (seed_count BETWEEN 1 AND 500000),
    cursor INTEGER NOT NULL CHECK (cursor BETWEEN 0 AND seed_count),
    retained BLOB NOT NULL,
    checkpoint_digest TEXT NOT NULL,
    reserved_bytes INTEGER NOT NULL CHECK (reserved_bytes > 0),
    batches INTEGER NOT NULL DEFAULT 0,
    lease_epoch INTEGER NOT NULL DEFAULT 0,
    lease_until INTEGER,
    created_at INTEGER NOT NULL,
    last_claim INTEGER,
    expires_at INTEGER,
    failure TEXT,
    driver TEXT,
    ephemeral INTEGER NOT NULL DEFAULT 0 CHECK (ephemeral IN (0, 1)),
    stop_requested INTEGER NOT NULL DEFAULT 0 CHECK (stop_requested IN (0, 1)),
    game_id TEXT,
    purged INTEGER NOT NULL DEFAULT 0 CHECK (purged IN (0, 1)),
    PRIMARY KEY (owner, id),
    CHECK (lease_until IS NULL OR state = 'running'),
    CHECK ((expires_at IS NULL) = (state IN ('queued', 'running'))),
    CHECK ((failure IS NOT NULL) = (state = 'failed')),
    CHECK (state <> 'succeeded' OR cursor = seed_count OR (driver IN ('lines-generation-v1', 'lines-optimizer-v2') AND cursor > 0))
";

const GENERATION_JOBS_COLUMNS: &str = "owner, id, state, input_digest, snapshot_hash, seed_count, \
    cursor, retained, checkpoint_digest, reserved_bytes, batches, lease_epoch, lease_until, \
    created_at, last_claim, expires_at, failure, driver, ephemeral, stop_requested, game_id, purged";

fn needs_generation_jobs_rebuild(conn: &Connection) -> rusqlite::Result<bool> {
    let sql: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'generation_jobs'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    Ok(sql.is_some_and(|ddl| {
        !ddl.contains("BETWEEN 1 AND 500000")
            || !ddl
                .contains("driver IN ('lines-generation-v1', 'lines-optimizer-v2') AND cursor > 0")
            || !ddl.contains("stop_requested")
    }))
}

pub(crate) fn migrate(db: &mut Connection) -> rusqlite::Result<()> {
    let rebuild = needs_generation_jobs_rebuild(db)?;
    if rebuild {
        // SQLite requires foreign_keys = OFF outside a transaction before
        // rebuilding a parent table referenced by child foreign keys.
        db.execute_batch("PRAGMA foreign_keys = OFF;")?;
        let result = migrate_in_transaction(db, true);
        let restore = db.execute_batch("PRAGMA foreign_keys = ON;");
        result?;
        restore
    } else {
        migrate_in_transaction(db, false)
    }
}

fn migrate_in_transaction(db: &mut Connection, allow_rebuild: bool) -> rusqlite::Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch(&format!(
        "CREATE TABLE IF NOT EXISTS generation_jobs ({GENERATION_JOBS_SCHEMA_COLUMNS}) STRICT;
        CREATE TABLE IF NOT EXISTS generation_artifacts (
            owner INTEGER NOT NULL,
            job_id TEXT NOT NULL,
            kind TEXT NOT NULL CHECK (kind IN ('input', 'result')),
            digest TEXT NOT NULL,
            bytes BLOB NOT NULL,
            size INTEGER GENERATED ALWAYS AS (length(bytes)) STORED,
            expires_at INTEGER,
            PRIMARY KEY (owner, job_id, kind),
            FOREIGN KEY (owner, job_id) REFERENCES generation_jobs(owner, id) ON DELETE CASCADE
        ) STRICT;
        CREATE TABLE IF NOT EXISTS generation_work_usage (
            owner INTEGER PRIMARY KEY REFERENCES accounts(id),
            batches INTEGER NOT NULL CHECK (batches > 0),
            minute INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS generation_input_usage (
            owner INTEGER PRIMARY KEY REFERENCES accounts(id),
            submissions INTEGER NOT NULL CHECK (submissions > 0),
            minute INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS generation_runs (
            owner INTEGER NOT NULL,
            job_id TEXT NOT NULL,
            execution_key TEXT NOT NULL,
            paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
            PRIMARY KEY (owner, job_id),
            FOREIGN KEY (owner, job_id) REFERENCES generation_jobs(owner, id) ON DELETE CASCADE
        ) STRICT;
        CREATE INDEX IF NOT EXISTS generation_runs_compatibility
            ON generation_runs(owner, execution_key, job_id);"
    ))?;
    let has_driver: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info('generation_jobs') WHERE name = 'driver')",
        [],
        |row| row.get(0),
    )?;
    if !has_driver {
        tx.execute_batch(
            "ALTER TABLE generation_jobs ADD COLUMN driver TEXT;
             UPDATE generation_jobs SET driver = (
                 SELECT CASE WHEN json_valid(CAST(i.bytes AS TEXT))
                        THEN json_extract(CAST(i.bytes AS TEXT), '$.driver') END
                 FROM generation_artifacts i
                 WHERE i.owner = generation_jobs.owner AND i.job_id = generation_jobs.id AND i.kind = 'input'
             );",
        )?;
    }
    let has_ephemeral: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info('generation_jobs') WHERE name = 'ephemeral')",
        [],
        |row| row.get(0),
    )?;
    if !has_ephemeral {
        tx.execute_batch(
            "ALTER TABLE generation_jobs ADD COLUMN ephemeral INTEGER NOT NULL DEFAULT 0 CHECK (ephemeral IN (0, 1));",
        )?;
    }
    let has_stop_requested: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info('generation_jobs') WHERE name = 'stop_requested')",
        [],
        |row| row.get(0),
    )?;
    if !has_stop_requested {
        tx.execute_batch(
            "ALTER TABLE generation_jobs ADD COLUMN stop_requested INTEGER NOT NULL DEFAULT 0 CHECK (stop_requested IN (0, 1));",
        )?;
    }
    let has_game_id: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info('generation_jobs') WHERE name = 'game_id')",
        [],
        |row| row.get(0),
    )?;
    if !has_game_id {
        tx.execute_batch("ALTER TABLE generation_jobs ADD COLUMN game_id TEXT;")?;
    }
    let has_purged: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info('generation_jobs') WHERE name = 'purged')",
        [],
        |row| row.get(0),
    )?;
    if !has_purged {
        tx.execute_batch(
            "ALTER TABLE generation_jobs ADD COLUMN purged INTEGER NOT NULL DEFAULT 0 CHECK (purged IN (0, 1));",
        )?;
    }
    let rebuilt = allow_rebuild && needs_generation_jobs_rebuild(&tx)?;
    if rebuilt {
        tx.execute_batch(&format!(
            "DROP TRIGGER IF EXISTS archive_generation_history;
             DROP VIEW IF EXISTS generation_live_history;
             DROP TABLE IF EXISTS generation_jobs_v2;
             CREATE TABLE generation_jobs_v2 ({GENERATION_JOBS_SCHEMA_COLUMNS}) STRICT;
             INSERT INTO generation_jobs_v2 ({GENERATION_JOBS_COLUMNS})
             SELECT {GENERATION_JOBS_COLUMNS} FROM generation_jobs;
             DROP TABLE generation_jobs;
             ALTER TABLE generation_jobs_v2 RENAME TO generation_jobs;"
        ))?;
    }
    tx.execute_batch(
        "CREATE INDEX IF NOT EXISTS generation_jobs_game
             ON generation_jobs(owner, game_id) WHERE game_id IS NOT NULL;",
    )?;
    let has_expired_history: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'generation_expired_history')",
        [],
        |row| row.get(0),
    )?;
    if has_expired_history {
        let has_expired_game_id: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM pragma_table_info('generation_expired_history') WHERE name = 'game_id')",
            [],
            |row| row.get(0),
        )?;
        if !has_expired_game_id {
            tx.execute_batch("ALTER TABLE generation_expired_history ADD COLUMN game_id TEXT;")?;
        }
    }
    tx.execute_batch(include_str!("history.sql"))?;
    tx.execute_batch(
        "CREATE INDEX IF NOT EXISTS generation_expired_history_game
             ON generation_expired_history(owner, game_id) WHERE game_id IS NOT NULL;",
    )?;
    if rebuilt {
        let violation: Option<String> = tx
            .query_row("PRAGMA foreign_key_check", [], |row| row.get(0))
            .optional()?;
        if let Some(table) = violation {
            return Err(rusqlite::Error::SqliteFailure(
                rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CONSTRAINT_FOREIGNKEY),
                Some(format!(
                    "foreign key check failed on {table} after generation_jobs rebuild"
                )),
            ));
        }
    }
    tx.commit()
}

pub(super) fn expire(tx: &Transaction<'_>, now: i64) -> rusqlite::Result<()> {
    tx.execute(
        "DELETE FROM generation_read_leases WHERE expires_at <= ?1",
        [now],
    )?;
    tx.execute(
        "DELETE FROM artifact_reservation_leases WHERE expires_at <= ?1",
        [now],
    )?;
    tx.execute(
        "DELETE FROM artifact_reservations
         WHERE expires_at <= ?1 AND NOT EXISTS (
             SELECT 1 FROM artifact_reservation_leases l
             WHERE l.owner = artifact_reservations.owner AND l.reservation_key = artifact_reservations.key
         )",
        [now],
    )?;
    tx.execute(
        "DELETE FROM generation_jobs WHERE expires_at <= ?1
          AND (lease_until IS NULL OR lease_until <= ?1)
          AND NOT EXISTS (SELECT 1 FROM generation_bookmarks b
              WHERE b.owner = generation_jobs.owner AND b.job_id = generation_jobs.id)
          AND NOT EXISTS (SELECT 1 FROM generation_read_leases l
              WHERE l.owner = generation_jobs.owner AND l.job_id = generation_jobs.id)
          AND NOT EXISTS (
            SELECT 1 FROM generation_artifacts a
            WHERE a.owner = generation_jobs.owner AND a.job_id = generation_jobs.id
              AND (a.expires_at IS NULL OR a.expires_at > ?1)
          )",
        [now],
    )?;
    tx.execute(
        "DELETE FROM generation_work_usage WHERE minute < ?1",
        [now / 60],
    )?;
    tx.execute(
        "DELETE FROM generation_input_usage WHERE minute < ?1",
        [now / 60],
    )?;
    Ok(())
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ReclaimSummary {
    pub(crate) reclaimed_jobs: u64,
    pub(crate) deferred_jobs: u64,
    pub(crate) reclaimed_exports: u64,
    pub(crate) deferred_exports: u64,
}

pub(crate) fn reclaim_for_game(
    tx: &Transaction<'_>,
    owner: i64,
    game_id: &str,
    now: i64,
) -> rusqlite::Result<ReclaimSummary> {
    let mut live_stmt = tx.prepare(
        "SELECT j.id FROM generation_jobs j
         WHERE j.owner = ?1
           AND (
               j.game_id = ?2
               OR EXISTS (
                   SELECT 1 FROM generation_artifacts i
                   WHERE i.owner = j.owner AND i.job_id = j.id AND i.kind = 'input'
                     AND json_valid(CAST(i.bytes AS TEXT))
                     AND json_extract(CAST(i.bytes AS TEXT), '$.revision.gameId') = ?2
               )
           )",
    )?;
    let live_job_ids: Vec<String> = live_stmt
        .query_map((owner, game_id), |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    drop(live_stmt);

    let mut expired_stmt = tx.prepare(
        "SELECT id FROM generation_expired_history
         WHERE owner = ?1
           AND (
               game_id = ?2
               OR (json_valid(provenance) AND json_extract(provenance, '$.revision.gameId') = ?2)
           )",
    )?;
    let expired_job_ids: Vec<String> = expired_stmt
        .query_map((owner, game_id), |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    drop(expired_stmt);

    let has_exports: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'export_packages')",
        [],
        |row| row.get(0),
    )?;
    let mut export_keys = Vec::new();
    if has_exports {
        let mut export_stmt = tx
            .prepare("SELECT reservation_key FROM export_packages WHERE owner = ?1 AND run = ?2")?;
        for run_id in live_job_ids.iter().chain(expired_job_ids.iter()) {
            let keys = export_stmt
                .query_map((owner, run_id), |row| row.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for key in keys {
                if !export_keys.contains(&key) {
                    export_keys.push(key);
                }
            }
        }
    }

    for job_id in &live_job_ids {
        tx.execute(
            "UPDATE generation_jobs SET purged = 1 WHERE owner = ?1 AND id = ?2",
            (owner, job_id),
        )?;
        tx.execute(
            "DELETE FROM generation_bookmarks WHERE owner = ?1 AND job_id = ?2",
            (owner, job_id),
        )?;
        tx.execute(
            "UPDATE generation_jobs
             SET state = 'cancelled', lease_until = NULL, expires_at = ?3
             WHERE owner = ?1 AND id = ?2 AND state IN ('queued', 'running')",
            (owner, job_id, now),
        )?;
        tx.execute(
            "UPDATE generation_jobs SET expires_at = ?3 WHERE owner = ?1 AND id = ?2",
            (owner, job_id, now),
        )?;
        tx.execute(
            "UPDATE generation_artifacts SET expires_at = ?3 WHERE owner = ?1 AND job_id = ?2",
            (owner, job_id, now),
        )?;
    }

    for key in &export_keys {
        tx.execute(
            "UPDATE export_packages
             SET state = 'revoked', bytes = NULL, sha256 = NULL, binding = NULL
             WHERE owner = ?1 AND reservation_key = ?2",
            (owner, key),
        )?;
        tx.execute(
            "UPDATE artifact_reservations SET expires_at = ?3 WHERE owner = ?1 AND key = ?2",
            (owner, key, now),
        )?;
    }

    expire(tx, now)?;

    let mut summary = ReclaimSummary::default();
    for job_id in &live_job_ids {
        let alive: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM generation_jobs WHERE owner = ?1 AND id = ?2)",
            (owner, job_id),
            |row| row.get(0),
        )?;
        if alive {
            summary.deferred_jobs += 1;
        } else {
            summary.reclaimed_jobs += 1;
        }
    }
    for key in &export_keys {
        let alive: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM artifact_reservations WHERE owner = ?1 AND key = ?2)",
            (owner, key),
            |row| row.get(0),
        )?;
        if alive {
            summary.deferred_exports += 1;
        } else {
            summary.reclaimed_exports += 1;
        }
    }

    tx.execute(
        "DELETE FROM generation_expired_history
         WHERE owner = ?1
           AND (
               game_id = ?2
               OR (json_valid(provenance) AND json_extract(provenance, '$.revision.gameId') = ?2)
           )",
        (owner, game_id),
    )?;

    Ok(summary)
}

pub(super) fn reserved(
    tx: &Transaction<'_>,
    owner: i64,
    scope: QuotaScope,
) -> rusqlite::Result<(i64, i64)> {
    match scope {
        QuotaScope::Real => tx.query_row(
            "SELECT coalesce(sum(bytes) FILTER (WHERE owner = ?1), 0), coalesce(sum(bytes), 0)
             FROM (
                 SELECT owner, reserved_bytes AS bytes
                 FROM generation_jobs WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 0
                 UNION ALL SELECT owner, bytes FROM artifact_reservations
             )",
            [owner],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ),
        QuotaScope::Stub => tx.query_row(
            "SELECT coalesce(sum(reserved_bytes) FILTER (WHERE owner = ?1), 0),
                    coalesce(sum(reserved_bytes), 0)
             FROM generation_jobs WHERE driver IS 'seed-stub-v1'",
            [owner],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ),
        QuotaScope::Ephemeral => tx.query_row(
            "SELECT coalesce(sum(reserved_bytes) FILTER (WHERE owner = ?1), 0),
                    coalesce(sum(reserved_bytes), 0)
             FROM generation_jobs WHERE driver IS NOT 'seed-stub-v1' AND ephemeral = 1",
            [owner],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ),
    }
}

pub(super) fn check_bytes(scope: QuotaScope, own: i64, total: i64, requested: i64) -> Result<()> {
    let (owner_cap, total_cap) = match scope {
        QuotaScope::Real | QuotaScope::Stub => (OWNER_BYTES, TOTAL_BYTES),
        QuotaScope::Ephemeral => (EPHEMERAL_OWNER_BYTES, EPHEMERAL_TOTAL_BYTES),
    };
    if requested > owner_cap - own || requested > total_cap - total {
        return Err(Error::Limit("storage_bytes"));
    }
    Ok(())
}

// Export stages external artifacts in the transaction that reserves their bytes.
#[allow(dead_code)]
pub(crate) fn reserve(
    tx: &Transaction<'_>,
    owner: i64,
    key: &str,
    bytes: i64,
    expires_at: i64,
    now: i64,
) -> Result<()> {
    if bytes <= 0 || expires_at <= now {
        return Err(Error::Invalid);
    }
    expire(tx, now)?;
    let prior: Option<(i64, i64)> = tx
        .query_row(
            "SELECT bytes, expires_at FROM artifact_reservations WHERE owner = ?1 AND key = ?2",
            (owner, key),
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    if let Some(prior) = prior {
        return if prior == (bytes, expires_at) {
            Ok(())
        } else {
            Err(Error::Conflict)
        };
    }
    let (own, total) = reserved(tx, owner, QuotaScope::Real)?;
    check_bytes(QuotaScope::Real, own, total, bytes)?;
    tx.execute(
        "INSERT INTO artifact_reservations VALUES (?1, ?2, ?3, ?4)",
        (owner, key, bytes, expires_at),
    )?;
    Ok(())
}

#[allow(dead_code)]
pub(crate) fn release_reservation(
    tx: &Transaction<'_>,
    owner: i64,
    key: &str,
) -> rusqlite::Result<()> {
    tx.execute(
        "DELETE FROM artifact_reservations WHERE owner = ?1 AND key = ?2 AND NOT EXISTS (
            SELECT 1 FROM artifact_reservation_leases WHERE owner = ?1 AND reservation_key = ?2
         )",
        (owner, key),
    )?;
    Ok(())
}

#[allow(dead_code)]
pub(crate) fn acquire_reservation_lease(
    tx: &Transaction<'_>,
    owner: i64,
    key: &str,
    lease_id: &str,
    expires_at: i64,
    now: i64,
) -> Result<()> {
    if expires_at <= now {
        return Err(Error::Invalid);
    }
    let changed = tx.execute(
        "INSERT INTO artifact_reservation_leases
         SELECT owner, key, ?3, ?4 FROM artifact_reservations
         WHERE owner = ?1 AND key = ?2 AND expires_at > ?5
         ON CONFLICT DO NOTHING",
        (owner, key, lease_id, expires_at, now),
    )?;
    if changed != 1 {
        return Err(Error::Missing);
    }
    Ok(())
}

#[allow(dead_code)]
pub(crate) fn release_reservation_lease(
    tx: &Transaction<'_>,
    owner: i64,
    key: &str,
    lease_id: &str,
) -> rusqlite::Result<()> {
    tx.execute(
        "DELETE FROM artifact_reservation_leases WHERE owner = ?1 AND reservation_key = ?2 AND lease_id = ?3",
        (owner, key, lease_id),
    )?;
    Ok(())
}

pub(crate) fn acquire_run_lease(
    tx: &Transaction<'_>,
    owner: i64,
    job_id: &str,
    lease_id: &str,
    expires_at: i64,
    now: i64,
) -> Result<()> {
    if expires_at <= now {
        return Err(Error::Invalid);
    }
    let changed = tx.execute(
        "INSERT INTO generation_read_leases
         SELECT j.owner, j.id, ?3, ?4
         FROM generation_runs r
         JOIN generation_jobs j ON j.owner = r.owner AND j.id = r.job_id
         LEFT JOIN generation_bookmarks b ON b.owner = j.owner AND b.job_id = j.id
         WHERE j.owner = ?1 AND j.id = ?2
           AND (j.expires_at IS NULL OR j.expires_at > ?5 OR b.job_id IS NOT NULL)
         ON CONFLICT DO NOTHING",
        (owner, job_id, lease_id, expires_at, now),
    )?;
    if changed != 1 {
        return Err(Error::Missing);
    }
    Ok(())
}

pub(crate) fn release_run_lease(
    tx: &Transaction<'_>,
    owner: i64,
    job_id: &str,
    lease_id: &str,
) -> rusqlite::Result<()> {
    tx.execute(
        "DELETE FROM generation_read_leases WHERE owner = ?1 AND job_id = ?2 AND lease_id = ?3",
        (owner, job_id, lease_id),
    )?;
    Ok(())
}

pub(super) fn register(
    tx: &Transaction<'_>,
    owner: i64,
    id: &str,
    kind: &str,
    digest: &str,
    bytes: &[u8],
    expires_at: Option<i64>,
) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO generation_artifacts (owner, job_id, kind, digest, bytes, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        (owner, id, kind, digest, bytes, expires_at),
    )?;
    Ok(())
}
