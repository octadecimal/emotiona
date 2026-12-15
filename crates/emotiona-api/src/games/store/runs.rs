use super::{
    Receipt, Result, StoreError, StoredJson, authorized, read, update_content, with_receipt,
};
use crate::{
    Auth,
    auth::CurrentAccount,
    games::protocol::{Audience, MAX_RUNS, valid_key},
    request::valid_game_id,
};
use rusqlite::{OptionalExtension as _, Row, Transaction};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest as _, Sha256};

const MAX_SUMMARY_BYTES: usize = 4 * 1024;
const MAX_SPEC_BYTES: usize = 16 * 1024;
const MAX_SWAPS_BYTES: usize = 64 * 1024;
const MAX_EVIDENCE_BYTES: usize = 16 * 1024;

#[cfg(test)]
#[path = "run_tests.rs"]
mod tests;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RunSummary {
    run_id: String,
    ordinal: i64,
    origin: String,
    source_run_id: Option<String>,
    schema_version: i64,
    engine_version: i64,
    kind: String,
    fingerprint: String,
    summary: StoredJson,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::games) struct RunDetail {
    game_id: String,
    revision: i64,
    #[serde(flatten)]
    run: RunSummary,
    spec: StoredJson,
    swaps: StoredJson,
    evidence: StoredJson,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::games) struct RunPage {
    game_id: String,
    revision: i64,
    runs: Vec<RunSummary>,
    next_ordinal: Option<i64>,
}

const SUMMARY: &str =
    "id, ordinal, origin, source_id, schema_version, engine_version, kind, fingerprint, summary";

fn summary(row: &Row<'_>) -> rusqlite::Result<RunSummary> {
    Ok(RunSummary {
        run_id: row.get(0)?,
        ordinal: row.get(1)?,
        origin: row.get(2)?,
        source_run_id: row.get(3)?,
        schema_version: row.get(4)?,
        engine_version: row.get(5)?,
        kind: row.get(6)?,
        fingerprint: row.get(7)?,
        summary: StoredJson(row.get(8)?),
    })
}

pub(super) fn page(
    tx: &Transaction<'_>,
    member: i64,
    game_id: &str,
    limit: u8,
    after: Option<i64>,
    expected: Option<i64>,
) -> Result<RunPage> {
    let revision = accessible_revision(tx, member, game_id, expected)?;
    let mut query = tx.prepare(&format!(
        "SELECT {SUMMARY} FROM workspace_runs WHERE game_id = ?1 AND ordinal > ?2 ORDER BY ordinal LIMIT ?3"
    ))?;
    let mut runs = query
        .query_map((game_id, after.unwrap_or(0), i64::from(limit) + 1), summary)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let next_ordinal = if runs.len() > usize::from(limit) {
        runs.pop();
        runs.last().map(|run| run.ordinal)
    } else {
        None
    };
    Ok(RunPage {
        game_id: game_id.to_owned(),
        revision,
        runs,
        next_ordinal,
    })
}

pub(super) fn detail(
    tx: &Transaction<'_>,
    member: i64,
    game_id: &str,
    run_id: &str,
    expected: Option<i64>,
) -> Result<RunDetail> {
    let revision = accessible_revision(tx, member, game_id, expected)?;
    tx.query_row(
        &format!(
            "SELECT {SUMMARY}, spec, swaps, evidence FROM workspace_runs WHERE game_id = ?1 AND id = ?2"
        ),
        (game_id, run_id),
        |row| Ok(RunDetail {
            game_id: game_id.to_owned(), revision, run: summary(row)?,
            spec: StoredJson(row.get(9)?), swaps: StoredJson(row.get(10)?), evidence: StoredJson(row.get(11)?),
        }),
    ).optional()?.ok_or(StoreError::Missing)
}

fn accessible_revision(
    tx: &Transaction<'_>,
    member: i64,
    game_id: &str,
    expected: Option<i64>,
) -> Result<i64> {
    let revision = read::accessible_game(tx, member, game_id)?.revision_for(member);
    if expected.is_some_and(|expected| revision != expected) {
        return Err(StoreError::Revision);
    }
    Ok(revision)
}

pub(super) fn copy_source(
    tx: &Transaction<'_>,
    member: i64,
    game_id: &str,
    run_id: &str,
) -> Result<()> {
    read::accessible_game(tx, member, game_id)?;
    require_run(tx, game_id, run_id)
}

pub(super) fn require_run(tx: &Transaction<'_>, game_id: &str, run_id: &str) -> Result<()> {
    if !run_exists(tx, game_id, run_id)? {
        return Err(StoreError::Missing);
    }
    Ok(())
}

fn run_exists(tx: &Transaction<'_>, game_id: &str, run_id: &str) -> Result<bool> {
    Ok(tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM workspace_runs WHERE game_id = ?1 AND id = ?2)",
        (game_id, run_id),
        |row| row.get(0),
    )?)
}

pub(super) fn has_runs(tx: &Transaction<'_>, game_id: &str) -> Result<bool> {
    Ok(tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM workspace_runs WHERE game_id = ?1)",
        [game_id],
        |row| row.get(0),
    )?)
}

// The verification pipeline in saved-games/2 will call this store boundary.
// It is deliberately separate from the deserializable HTTP operations.
#[allow(dead_code)]
mod commit {
    use super::*;

    #[derive(Serialize)]
    pub(in crate::games) struct RunWrite<'a> {
        pub(in crate::games) operation_id: &'a str,
        pub(in crate::games) game_id: &'a str,
        pub(in crate::games) run_id: &'a str,
        pub(in crate::games) expected_content_revision: i64,
        pub(in crate::games) expected_audience: Audience,
        pub(in crate::games) change: VerifiedChange<'a>,
    }

    #[derive(Serialize)]
    pub(in crate::games) enum VerifiedChange<'a> {
        Append {
            origin: &'a str,
            source_run_id: Option<&'a str>,
            schema_version: i64,
            engine_version: i64,
            kind: &'a str,
            spec: &'a Value,
            result: VerifiedResult<'a>,
        },
        Edit(VerifiedResult<'a>),
    }

    #[derive(Serialize)]
    pub(in crate::games) struct VerifiedResult<'a> {
        pub(in crate::games) fingerprint: &'a str,
        pub(in crate::games) swaps: &'a Value,
        pub(in crate::games) evidence: &'a Value,
        pub(in crate::games) summary: &'a Value,
    }

    impl VerifiedChange<'_> {
        fn result(&self) -> &VerifiedResult<'_> {
            match self {
                Self::Append { result, .. } | Self::Edit(result) => result,
            }
        }

        fn encoded_spec(&self) -> Result<Option<String>> {
            let Self::Append {
                origin,
                source_run_id,
                schema_version,
                engine_version,
                kind,
                spec,
                ..
            } = self
            else {
                return Ok(None);
            };
            if !valid_key(origin)
                || !valid_key(kind)
                || *schema_version < 1
                || *engine_version < 1
                || !source_run_id.is_none_or(valid_game_id)
                || !spec.is_object()
            {
                return Err(StoreError::Invalid);
            }
            bounded_json(spec, MAX_SPEC_BYTES).map(Some)
        }
    }

    /// The caller completes replay verification outside the connection lock.
    /// Authorization and both revisions are checked again before any row changes.
    pub(in crate::games) fn save(
        auth: &Auth,
        account: &CurrentAccount,
        context: &str,
        write: &RunWrite<'_>,
    ) -> Result<Receipt> {
        if !valid_key(write.operation_id)
            || !valid_game_id(write.game_id)
            || !valid_game_id(write.run_id)
            || write.expected_content_revision <= 0
            || write.expected_audience.visibility_revision <= 0
        {
            return Err(StoreError::Invalid);
        }
        let spec = write.change.encoded_spec()?;
        let result = write.change.result();
        let encoded = EncodedResult::new(result)?;
        let digest =
            Sha256::digest(serde_json::to_vec(write).map_err(|_| StoreError::Invalid)?).into();
        let member = account.account_id;
        authorized(auth, account, Some(context), true, |tx, now| {
            with_receipt(tx, member, write.operation_id, &digest, || {
                let mut game = read::owned_game(tx, member, write.game_id)?;
                if game.audience != write.expected_audience {
                    return Err(StoreError::Audience(game.audience));
                }
                game.check_content(write.expected_content_revision)?;
                store_run(tx, write, spec.as_deref(), &encoded)?;
                update_content(tx, &mut game, now, true)?;
                Ok(Receipt::new(&game))
            })
        })
    }

    struct EncodedResult<'a> {
        fingerprint: &'a str,
        swaps: String,
        evidence: String,
        summary: String,
    }

    impl<'a> EncodedResult<'a> {
        fn new(result: &VerifiedResult<'a>) -> Result<Self> {
            if !valid_key(result.fingerprint)
                || !result.swaps.is_array()
                || !result.evidence.is_object()
                || !result.summary.is_object()
            {
                return Err(StoreError::Invalid);
            }
            Ok(Self {
                fingerprint: result.fingerprint,
                swaps: bounded_json(result.swaps, MAX_SWAPS_BYTES)?,
                evidence: bounded_json(result.evidence, MAX_EVIDENCE_BYTES)?,
                summary: bounded_json(result.summary, MAX_SUMMARY_BYTES)?,
            })
        }
    }

    fn bounded_json(value: &Value, limit: usize) -> Result<String> {
        let serialized = serde_json::to_string(value).map_err(|_| StoreError::Invalid)?;
        if serialized.len() > limit {
            return Err(StoreError::Limit);
        }
        Ok(serialized)
    }

    fn store_run(
        tx: &Transaction<'_>,
        write: &RunWrite<'_>,
        spec: Option<&str>,
        result: &EncodedResult<'_>,
    ) -> Result<()> {
        let game = write.game_id;
        let run = write.run_id;
        match write.change {
            VerifiedChange::Append {
                origin,
                source_run_id,
                schema_version,
                engine_version,
                kind,
                ..
            } => {
                if run_exists(tx, game, run)? {
                    return Err(StoreError::Invalid);
                }
                if let Some(source) = source_run_id {
                    require_run(tx, game, source)?;
                }
                let ordinal: i64 = tx.query_row(
                    "SELECT coalesce(max(ordinal), 0) + 1 FROM workspace_runs WHERE game_id = ?1",
                    [game],
                    |row| row.get(0),
                )?;
                if ordinal > MAX_RUNS {
                    return Err(StoreError::Limit);
                }
                tx.execute(
                    "INSERT INTO workspace_runs
                     (game_id, id, ordinal, origin, source_id, schema_version, engine_version, kind,
                      fingerprint, spec, swaps, evidence, summary)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                    (
                        game,
                        run,
                        ordinal,
                        origin,
                        source_run_id,
                        schema_version,
                        engine_version,
                        kind,
                        result.fingerprint,
                        spec,
                        &result.swaps,
                        &result.evidence,
                        &result.summary,
                    ),
                )?;
                tx.execute(
                    "UPDATE workspace_working SET view = 'run', selected_run_id = ?2 WHERE game_id = ?1",
                    (game, run),
                )?;
            }
            VerifiedChange::Edit(_) => {
                require_run(tx, game, run)?;
                tx.execute(
                    "UPDATE workspace_runs SET fingerprint = ?3, swaps = ?4, evidence = ?5, summary = ?6
                     WHERE game_id = ?1 AND id = ?2",
                    (game, run, result.fingerprint, &result.swaps, &result.evidence, &result.summary),
                )?;
            }
        }
        Ok(())
    }
}
