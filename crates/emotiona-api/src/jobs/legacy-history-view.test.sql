CREATE VIEW IF NOT EXISTS generation_live_history AS
SELECT j.owner, j.id, j.created_at, j.expires_at,
       CASE WHEN r.paused = 1 AND j.expires_at IS NULL THEN 'paused' ELSE j.state END AS state,
       j.snapshot_hash, j.seed_count, j.cursor, j.failure,
       CASE WHEN json_valid(CAST(i.bytes AS TEXT)) THEN
           json_object(
               'revision', json_extract(CAST(i.bytes AS TEXT), '$.revision'),
               'targetHash', json_extract(CAST(i.bytes AS TEXT), '$.targetHash'),
               'planHash', json_extract(CAST(i.bytes AS TEXT), '$.planHash'),
               'sourceJob', json_extract(CAST(i.bytes AS TEXT), '$.sourceJob')
           )
       END AS provenance,
       i.digest AS artifact_input_digest, o.digest AS result_digest,
       i.size + coalesce(o.size, 0) + length(j.retained) AS bytes,
       b.job_id IS NOT NULL AS bookmarked
FROM generation_runs r
JOIN generation_jobs j ON j.owner = r.owner AND j.id = r.job_id
JOIN generation_artifacts i ON i.owner = j.owner AND i.job_id = j.id AND i.kind = 'input'
LEFT JOIN generation_artifacts o ON o.owner = j.owner AND o.job_id = j.id AND o.kind = 'result'
LEFT JOIN generation_bookmarks b ON b.owner = j.owner AND b.job_id = j.id;
