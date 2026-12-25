use super::{Result, StoreError, read};
use rusqlite::Transaction;
use std::collections::BTreeMap;

pub(super) fn check_base(
    tx: &Transaction<'_>,
    member: i64,
    game_id: &str,
    base: i64,
) -> Result<()> {
    let game = read::owned_game(tx, member, game_id)?;
    let floor: i64 = tx.query_row(
        "SELECT revision FROM workspace_history_floor WHERE game_id = ?1",
        [game_id],
        |row| row.get(0),
    )?;
    if !(floor..=game.content_revision).contains(&base) {
        return Err(StoreError::Revision);
    }
    let recorded: i64 = tx.query_row(
        "SELECT count(*) FROM workspace_history_revisions
         WHERE game_id = ?1 AND revision BETWEEN ?2 AND ?3",
        (game_id, floor, base),
        |row| row.get(0),
    )?;
    if recorded != base - floor + 1 {
        return Err(StoreError::Revision);
    }
    Ok(())
}

pub(super) fn initial_copy_revision(tx: &Transaction<'_>, game: &str) -> Result<()> {
    tx.execute(
        "UPDATE workspace_history_floor SET revision = 2 WHERE game_id = ?1",
        [game],
    )?;
    Ok(())
}

pub(super) fn run_ids(tx: &Transaction<'_>, game: &str, base: i64) -> Result<Vec<String>> {
    let mut query = tx.prepare(
        "SELECT DISTINCT id FROM workspace_run_history WHERE game_id = ?1 AND revision <= ?2",
    )?;
    Ok(query
        .query_map((game, base), |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?)
}

/// Copy immutable base rows in indexed SQL. Untouched runs and dormant drafts
/// remain opaque, so recovering a lazy history never simulates it.
pub(super) fn copy_base(
    tx: &Transaction<'_>,
    source: &str,
    revision: i64,
    target: &str,
    ids: &BTreeMap<String, String>,
) -> Result<()> {
    let mapping = serde_json::to_string(ids).map_err(|_| StoreError::Invalid)?;
    tx.execute(
        "WITH mapped AS MATERIALIZED (SELECT key AS old_id, value AS new_id FROM json_each(?4))
         INSERT INTO workspace_runs
            (game_id, id, ordinal, origin, source_id, schema_version, engine_version, kind,
             fingerprint, spec, swaps, evidence, summary)
         SELECT ?3, m.new_id, r.ordinal, r.origin, s.new_id, r.schema_version, r.engine_version,
                r.kind, r.fingerprint, r.spec, r.swaps, r.evidence, r.summary
         FROM mapped m JOIN workspace_run_history r
           ON r.game_id = ?1 AND r.id = m.old_id AND r.revision = (
               SELECT max(revision) FROM workspace_run_history
               WHERE game_id = ?1 AND id = m.old_id AND revision <= ?2
           )
         LEFT JOIN mapped s ON s.old_id = r.source_id",
        (source, revision, target, &mapping),
    )?;
    tx.execute(
        "UPDATE workspace_working SET (active_model, view, selected_run_id) = (
             SELECT w.active_model, w.view,
                    (SELECT value FROM json_each(?4) WHERE key = w.selected_run_id)
             FROM workspace_working_history w
             WHERE w.game_id = ?1 AND w.revision <= ?2 ORDER BY w.revision DESC LIMIT 1
         ) WHERE game_id = ?3",
        (source, revision, target, &mapping),
    )?;
    tx.execute(
        "INSERT INTO workspace_drafts (game_id, model, draft)
         SELECT ?3, h.model, h.draft FROM workspace_draft_history h
         JOIN (
             SELECT model, max(revision) AS revision FROM workspace_draft_history
             WHERE game_id = ?1 AND revision <= ?2 GROUP BY model
         ) latest ON h.model = latest.model AND h.revision = latest.revision
         WHERE h.game_id = ?1 AND h.draft IS NOT NULL",
        (source, revision, target),
    )?;
    Ok(())
}
