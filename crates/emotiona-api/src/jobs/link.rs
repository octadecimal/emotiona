use rusqlite::{OptionalExtension as _, Transaction};
use serde::Serialize;

use super::{generation, store::OWNER_ROWS};

/// The most runs one request can link: every job an account can retain.
pub(crate) const MAX_LINKED_RUNS: usize = OWNER_ROWS as usize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum LinkResult {
    Linked,
    Refused,
    NotFound,
}

/// Links `owner`'s run to `game_id`, which the caller has checked is their own
/// active game. Accepts only a live generation run that run history lists and that
/// has no saved revision and no other game. A run never moves between games.
pub(crate) fn link_run(
    tx: &Transaction<'_>,
    owner: i64,
    game_id: &str,
    run: &str,
    now: i64,
) -> rusqlite::Result<LinkResult> {
    // The history view leaves out tour runs, purged runs and Optimize jobs.
    // Provenance is absent when the frozen input can't prove it has no revision.
    let listed: Option<(Option<String>, bool)> = tx
        .query_row(
            "SELECT h.game_id,
                    j.driver IS ?4
                    AND (h.expires_at IS NULL OR h.expires_at > ?3 OR h.bookmarked)
                    AND h.provenance IS NOT NULL
                    AND json_extract(h.provenance, '$.revision') IS NULL
             FROM generation_live_history h
             JOIN generation_jobs j ON j.owner = h.owner AND j.id = h.id
             WHERE h.owner = ?1 AND h.id = ?2
             UNION ALL
             SELECT game_id, 0 FROM generation_expired_history WHERE owner = ?1 AND id = ?2",
            (owner, run, now, generation::DRIVER),
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    match listed {
        Some((Some(linked), _)) if linked == game_id => Ok(LinkResult::Linked),
        Some((None, true)) => {
            tx.execute(
                "UPDATE generation_jobs SET game_id = ?3
                 WHERE owner = ?1 AND id = ?2 AND game_id IS NULL",
                (owner, run, game_id),
            )?;
            Ok(LinkResult::Linked)
        }
        Some(_) => Ok(LinkResult::Refused),
        None => {
            let exists: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM generation_jobs WHERE owner = ?1 AND id = ?2)",
                (owner, run),
                |row| row.get(0),
            )?;
            Ok(if exists {
                LinkResult::Refused
            } else {
                LinkResult::NotFound
            })
        }
    }
}
