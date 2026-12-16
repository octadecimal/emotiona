use rusqlite::{Connection, Transaction, TransactionBehavior};

pub(super) const RETENTION_SECONDS: i64 = 24 * 60 * 60;

pub(crate) fn migrate(db: &mut Connection) -> rusqlite::Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS generation_jobs (
            owner INTEGER NOT NULL REFERENCES accounts(id),
            id TEXT NOT NULL,
            state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'succeeded', 'cancelled', 'failed')),
            input_digest TEXT NOT NULL,
            snapshot_hash TEXT NOT NULL,
            seed_count INTEGER NOT NULL CHECK (seed_count BETWEEN 1 AND 4096),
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
            PRIMARY KEY (owner, id),
            CHECK (lease_until IS NULL OR state = 'running'),
            CHECK ((expires_at IS NULL) = (state IN ('queued', 'running'))),
            CHECK ((failure IS NOT NULL) = (state = 'failed')),
            CHECK (state <> 'succeeded' OR cursor = seed_count)
        ) STRICT;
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
            ON generation_runs(owner, execution_key, job_id);",
    )?;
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
    tx.commit()
}

pub(super) fn expire(tx: &Transaction<'_>, now: i64) -> rusqlite::Result<()> {
    // Artifacts inherit their job's lease. SQLite deletes the ledger entries
    // with the expired job, in the same write transaction as any new admission.
    tx.execute(
        "DELETE FROM generation_jobs WHERE expires_at <= ?1
          AND (lease_until IS NULL OR lease_until <= ?1)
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
