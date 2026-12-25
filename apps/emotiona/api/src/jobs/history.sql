CREATE TABLE IF NOT EXISTS generation_bookmarks (
    owner INTEGER NOT NULL,
    job_id TEXT NOT NULL,
    PRIMARY KEY (owner, job_id),
    FOREIGN KEY (owner, job_id) REFERENCES generation_jobs(owner, id) ON DELETE CASCADE
) STRICT;
CREATE TABLE IF NOT EXISTS generation_read_leases (
    owner INTEGER NOT NULL,
    job_id TEXT NOT NULL,
    lease_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (owner, job_id, lease_id),
    FOREIGN KEY (owner, job_id) REFERENCES generation_jobs(owner, id) ON DELETE CASCADE
) STRICT;
CREATE TABLE IF NOT EXISTS artifact_reservations (
    owner INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    bytes INTEGER NOT NULL CHECK (bytes > 0),
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (owner, key)
) STRICT;
CREATE TABLE IF NOT EXISTS artifact_reservation_leases (
    owner INTEGER NOT NULL,
    reservation_key TEXT NOT NULL,
    lease_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (owner, reservation_key, lease_id),
    FOREIGN KEY (owner, reservation_key)
        REFERENCES artifact_reservations(owner, key) ON DELETE CASCADE
) STRICT;
-- Sweep coordinates are descriptive metadata. The worker's immutable input
-- contract and checkpoint digests must survive rolling back the binary.
CREATE TABLE IF NOT EXISTS generation_sweep_points (
    owner INTEGER NOT NULL,
    job_id TEXT NOT NULL,
    details TEXT NOT NULL CHECK (json_valid(details)),
    PRIMARY KEY (owner, job_id),
    FOREIGN KEY (owner, job_id) REFERENCES generation_runs(owner, job_id) ON DELETE CASCADE
) STRICT;
DROP VIEW IF EXISTS generation_live_history;
CREATE VIEW generation_live_history AS
SELECT j.owner, j.id, j.created_at, j.expires_at,
       CASE WHEN r.paused = 1 AND j.expires_at IS NULL THEN 'paused' ELSE j.state END AS state,
       j.snapshot_hash, j.seed_count, j.cursor, j.failure,
       CASE WHEN json_valid(CAST(i.bytes AS TEXT)) THEN
           json_object(
               'revision', json_extract(CAST(i.bytes AS TEXT), '$.revision'),
               'targetHash', json_extract(CAST(i.bytes AS TEXT), '$.targetHash'),
               'planHash', json_extract(CAST(i.bytes AS TEXT), '$.planHash'),
               'sourceJob', json_extract(CAST(i.bytes AS TEXT), '$.sourceJob'),
               'sweep', json(s.details)
           )
       END AS provenance,
       i.digest AS artifact_input_digest, o.digest AS result_digest,
       i.size + coalesce(o.size, 0) + length(j.retained) + coalesce(length(s.details), 0) AS bytes,
       b.job_id IS NOT NULL AS bookmarked,
       j.game_id
FROM generation_runs r
JOIN generation_jobs j ON j.owner = r.owner AND j.id = r.job_id
JOIN generation_artifacts i ON i.owner = j.owner AND i.job_id = j.id AND i.kind = 'input'
LEFT JOIN generation_artifacts o ON o.owner = j.owner AND o.job_id = j.id AND o.kind = 'result'
LEFT JOIN generation_sweep_points s ON s.owner = j.owner AND s.job_id = j.id
LEFT JOIN generation_bookmarks b ON b.owner = j.owner AND b.job_id = j.id
WHERE j.ephemeral = 0 AND j.purged = 0;
CREATE TABLE IF NOT EXISTS generation_expired_history (
    owner INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    state TEXT NOT NULL,
    snapshot_hash TEXT NOT NULL,
    seed_count INTEGER NOT NULL,
    cursor INTEGER NOT NULL,
    failure TEXT,
    provenance TEXT,
    game_id TEXT,
    PRIMARY KEY (owner, id)
) STRICT;
CREATE INDEX IF NOT EXISTS generation_history_age
    ON generation_expired_history(owner, created_at DESC, id DESC);
CREATE TRIGGER IF NOT EXISTS trim_generation_expired_history
AFTER INSERT ON generation_expired_history
BEGIN
    DELETE FROM generation_expired_history
    WHERE owner = new.owner AND id IN (
        SELECT id FROM generation_expired_history WHERE owner = new.owner
        ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET 256
    );
END;
DROP TRIGGER IF EXISTS archive_generation_history;
CREATE TRIGGER archive_generation_history
BEFORE DELETE ON generation_jobs
WHEN old.purged = 0
BEGIN
    INSERT INTO generation_expired_history
        (owner, id, created_at, expires_at, state, snapshot_hash, seed_count, cursor, failure, provenance, game_id)
    SELECT owner, id, created_at, expires_at, state, snapshot_hash, seed_count, cursor, failure, provenance, game_id
    FROM generation_live_history WHERE owner = old.owner AND id = old.id AND expires_at IS NOT NULL;
END;
