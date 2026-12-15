use super::{Result, StoreError, StoredJson, read};
use crate::{
    ApiError,
    bundle::{self, Regenerated, WireSpec, kind_for},
    games::protocol::{MAX_RUNS, RunModel},
    request, response,
    v2::bundle as symbols,
    v3::bundle as reels,
};
use rusqlite::{OptionalExtension as _, Row, Transaction};
use serde::Serialize;
use serde_json::{Value, json};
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
    #[serde(skip_serializing_if = "Option::is_none")]
    model: Option<&'static str>,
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
    let schema_version = row.get(4)?;
    let engine_version = row.get(5)?;
    Ok(RunSummary {
        run_id: row.get(0)?,
        ordinal: row.get(1)?,
        origin: row.get(2)?,
        source_run_id: row.get(3)?,
        schema_version,
        engine_version,
        model: RunModel::stored(schema_version, engine_version)
            .filter(|model| *model != RunModel::Fixed)
            .map(RunModel::name),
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
        "SELECT id, ordinal, origin, source_id, schema_version, engine_version, kind, fingerprint,
         CASE WHEN length(CAST(summary AS BLOB)) <= {MAX_SUMMARY_BYTES} AND json_valid(summary)
              THEN summary ELSE 'null' END
         FROM workspace_runs WHERE game_id = ?1 AND ordinal > ?2 ORDER BY ordinal LIMIT ?3"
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
        |row| run_detail(row, game_id, revision),
    ).optional()?.ok_or(StoreError::Missing)
}

pub(super) fn historical_run(
    tx: &Transaction<'_>,
    game_id: &str,
    run_id: &str,
    revision: i64,
) -> Result<RunDetail> {
    tx.query_row(
        &format!(
            "SELECT {SUMMARY}, spec, swaps, evidence FROM workspace_run_history
             WHERE game_id = ?1 AND id = ?2 AND revision <= ?3 ORDER BY revision DESC LIMIT 1"
        ),
        (game_id, run_id, revision),
        |row| run_detail(row, game_id, revision),
    )
    .optional()?
    .ok_or(StoreError::Missing)
}

fn run_detail(row: &Row<'_>, game_id: &str, revision: i64) -> rusqlite::Result<RunDetail> {
    Ok(RunDetail {
        game_id: game_id.to_owned(),
        revision,
        run: summary(row)?,
        spec: StoredJson(row.get(9)?),
        swaps: StoredJson(row.get(10)?),
        evidence: StoredJson(row.get(11)?),
    })
}

pub(super) fn accessible_revision(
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

pub(super) fn require_run(tx: &Transaction<'_>, game_id: &str, run_id: &str) -> Result<()> {
    if !run_exists(tx, game_id, run_id)? {
        return Err(StoreError::Missing);
    }
    Ok(())
}

pub(super) fn run_exists(tx: &Transaction<'_>, game_id: &str, run_id: &str) -> Result<bool> {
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

impl RunDetail {
    pub(super) fn revision(&self) -> i64 {
        self.revision
    }

    pub(super) fn verify(&self, traced: bool) -> Result<Verified> {
        let model = RunModel::stored(self.run.schema_version, self.run.engine_version)
            .ok_or(StoreError::RunUnavailable)?;
        let spec_limit = if model == RunModel::Fixed {
            MAX_SPEC_BYTES
        } else {
            crate::MAX_REQUEST_BYTES
        };
        if self.spec.0.len() > spec_limit
            || self.swaps.0.len() > MAX_SWAPS_BYTES
            || self.evidence.0.len() > MAX_EVIDENCE_BYTES
            || self.run.summary.0.len() > MAX_SUMMARY_BYTES
        {
            return Err(StoreError::RunUnavailable);
        }
        if model == RunModel::Reels {
            let calculation = || -> std::result::Result<reels::Regenerated, ApiError> {
                let raw = request::json_body(self.spec.0.as_bytes())?;
                let swaps =
                    crate::v3::request::swaps(request::json_body(self.swaps.0.as_bytes())?)?;
                reels::Regenerated::new(raw, swaps)
            };
            let verified = calculation().map_err(|_| StoreError::RunUnavailable)?;
            if verified.kind() != self.run.kind
                || verified.fingerprint != self.run.fingerprint
                || !json_matches(&self.evidence, &verified.evidence())
                || !json_matches(&self.run.summary, &verified.summary())
            {
                return Err(StoreError::RunUnavailable);
            }
            return Ok(Verified::Reels(Box::new(verified)));
        }
        if model == RunModel::Symbols {
            let calculation = || -> std::result::Result<symbols::Regenerated, ApiError> {
                let raw = request::json_body(self.spec.0.as_bytes())?;
                let swaps = crate::v2::request::swaps(
                    request::json_body(self.swaps.0.as_bytes())?,
                    "/swaps",
                )?;
                symbols::Regenerated::new(raw, swaps)
            };
            let verified = calculation().map_err(|_| StoreError::RunUnavailable)?;
            if verified.kind() != self.run.kind
                || verified.fingerprint != self.run.fingerprint
                || !json_matches(&self.evidence, &verified.evidence())
                || !json_matches(&self.run.summary, &verified.summary())
            {
                return Err(StoreError::RunUnavailable);
            }
            return Ok(Verified::Symbols(Box::new(verified)));
        }
        let calculation = || -> std::result::Result<Regenerated, ApiError> {
            let spec = request::run_spec(request::json_body(self.spec.0.as_bytes())?)?;
            let swaps = request::swaps(
                request::json_body(self.swaps.0.as_bytes())?,
                bundle::MAX_SWAPS,
            )?;
            Regenerated::new(spec, swaps, traced)
        };
        let verified = calculation().map_err(|_| StoreError::RunUnavailable)?;
        if kind_for(verified.run.checks).as_str() != self.run.kind
            || verified.fingerprint != self.run.fingerprint
            || !json_matches(&self.evidence, &evidence(&verified))
            || !json_matches(&self.run.summary, &summary_values(&verified))
        {
            return Err(StoreError::RunUnavailable);
        }
        Ok(Verified::Fixed(Box::new(verified)))
    }

    pub(super) fn hydrate(
        self,
        regenerated: Result<Verified>,
    ) -> std::result::Result<HydratedRun, ApiError> {
        Ok(match regenerated {
            Ok(Verified::Fixed(verified)) => HydratedRun::Available {
                record: self,
                run: response::Run::new(verified.run, verified.trace),
            },
            Ok(Verified::Symbols(verified)) => HydratedRun::Symbol {
                record: self,
                run: verified.wire_run()?,
            },
            Ok(Verified::Reels(verified)) => HydratedRun::Reel {
                record: self,
                run: verified.wire_run()?,
                edited_shuffled_seeds: verified.wire_order()?,
                run_fingerprint: verified.run_fingerprint,
            },
            Err(_) => HydratedRun::Unavailable {
                game_id: self.game_id,
                revision: self.revision,
                run_id: self.run.run_id,
                ordinal: self.run.ordinal,
            },
        })
    }
}

pub(super) enum Verified {
    Fixed(Box<Regenerated>),
    Symbols(Box<symbols::Regenerated>),
    Reels(Box<reels::Regenerated>),
}

impl Verified {
    pub(super) fn replace_swaps(
        &mut self,
        model: RunModel,
        swaps: Vec<emotiona_core::swaps::Swap>,
    ) -> std::result::Result<(), ApiError> {
        match (self, model) {
            (Self::Fixed(run), RunModel::Fixed) => run.replace_swaps(swaps),
            (Self::Symbols(run), RunModel::Symbols) => run.replace_swaps(swaps),
            (Self::Reels(run), RunModel::Reels) => run.replace_swaps(swaps),
            _ => Err(ApiError::invalid_spec("/model")),
        }
    }
}

#[derive(Serialize)]
#[serde(
    tag = "availability",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
#[allow(clippy::large_enum_variant)]
pub(in crate::games) enum HydratedRun {
    Available {
        #[serde(flatten)]
        record: RunDetail,
        run: response::Run,
    },
    #[serde(rename = "available")]
    Symbol {
        #[serde(flatten)]
        record: RunDetail,
        run: Value,
    },
    #[serde(rename = "available")]
    Reel {
        #[serde(flatten)]
        record: RunDetail,
        run: Value,
        edited_shuffled_seeds: Option<String>,
        run_fingerprint: String,
    },
    Unavailable {
        game_id: String,
        revision: i64,
        run_id: String,
        ordinal: i64,
    },
}

fn json_matches(stored: &StoredJson, regenerated: &Value) -> bool {
    request::json_body(stored.0.as_bytes())
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(raw.get()).ok())
        .is_some_and(|value| &value == regenerated)
}

fn summary_values(verified: &Regenerated) -> Value {
    json!({
        "poolSize": verified.spec.pool_size,
        "retained": verified.run.retained.count,
        "missingSeeds": verified.spec.pool_size - verified.run.retained.count,
        "drawBudget": verified.spec.budget,
        "swapCount": verified.swaps.len(),
        "checks": response::Checks::from(verified.run.checks),
    })
}

fn evidence(verified: &Regenerated) -> Value {
    // The fingerprint identifies the specification and ordered swap inputs.
    // Independently commit to every seed and its slot in the sampled result.
    let mut digest = Sha256::new();
    for seed in verified.sampling_order() {
        digest.update(seed.to_le_bytes());
    }
    json!({
        "checks": response::Checks::from(verified.run.checks),
        "editedOrderDigest": format!("{:x}", digest.finalize()),
    })
}

pub(super) struct Append {
    pub(super) origin: &'static str,
    pub(super) source_run_id: Option<String>,
    pub(super) spec: StoredJson,
    pub(super) kind: &'static str,
    pub(super) model: RunModel,
}

pub(super) struct Record {
    pub(super) append: Option<Append>,
    fingerprint: String,
    swaps: StoredJson,
    evidence: StoredJson,
    summary: StoredJson,
}

impl Record {
    pub(super) fn from_verified(
        verified: &Verified,
        append: Option<(&'static str, Option<String>)>,
    ) -> Result<Self> {
        match verified {
            Verified::Fixed(run) => Self::fixed(run, append),
            Verified::Symbols(run) => {
                let append = append
                    .map(|(origin, source_run_id)| -> Result<_> {
                        Ok(Append {
                            origin,
                            source_run_id,
                            kind: run.kind(),
                            spec: bounded_json(&run.raw_spec, crate::MAX_REQUEST_BYTES)?,
                            model: RunModel::Symbols,
                        })
                    })
                    .transpose()?;
                Self::new(
                    append,
                    run.fingerprint.clone(),
                    &run.wire_swaps(),
                    &run.evidence(),
                    &run.summary(),
                )
            }
            Verified::Reels(run) => {
                let append = append
                    .map(|(origin, source_run_id)| -> Result<_> {
                        Ok(Append {
                            origin,
                            source_run_id,
                            kind: run.kind(),
                            spec: bounded_json(&run.raw_spec, crate::MAX_REQUEST_BYTES)?,
                            model: RunModel::Reels,
                        })
                    })
                    .transpose()?;
                Self::new(
                    append,
                    run.fingerprint.clone(),
                    &run.wire_swaps(),
                    &run.evidence(),
                    &run.summary(),
                )
            }
        }
    }

    fn fixed(
        verified: &Regenerated,
        append: Option<(&'static str, Option<String>)>,
    ) -> Result<Self> {
        let append = append
            .map(|(origin, source_run_id)| -> Result<_> {
                Ok(Append {
                    origin,
                    source_run_id,
                    kind: kind_for(verified.run.checks).as_str(),
                    spec: bounded_json(&WireSpec::from(verified.spec), MAX_SPEC_BYTES)?,
                    model: RunModel::Fixed,
                })
            })
            .transpose()?;
        Self::new(
            append,
            verified.fingerprint.clone(),
            &verified.wire_swaps(),
            &evidence(verified),
            &summary_values(verified),
        )
    }

    fn new(
        append: Option<Append>,
        fingerprint: String,
        swaps: &impl Serialize,
        evidence: &impl Serialize,
        summary: &impl Serialize,
    ) -> Result<Self> {
        Ok(Self {
            append,
            fingerprint,
            swaps: bounded_json(swaps, MAX_SWAPS_BYTES)?,
            evidence: bounded_json(evidence, MAX_EVIDENCE_BYTES)?,
            summary: bounded_json(summary, MAX_SUMMARY_BYTES)?,
        })
    }

    pub(super) fn store(&self, tx: &Transaction<'_>, game: &str, run: &str) -> Result<()> {
        if let Some(append) = &self.append {
            if run_exists(tx, game, run)? {
                return Err(StoreError::Invalid);
            }
            if let Some(source) = &append.source_run_id {
                require_run(tx, game, source)?;
                if append.model != RunModel::Fixed {
                    let (schema, engine) = append.model.versions();
                    let supported: bool = tx.query_row(
                        "SELECT schema_version = ?3 AND engine_version = ?4
                         FROM workspace_runs WHERE game_id = ?1 AND id = ?2",
                        (game, source, schema, engine),
                        |row| row.get(0),
                    )?;
                    if !supported {
                        return Err(StoreError::RunUnavailable);
                    }
                }
            }
            let ordinal: i64 = tx.query_row(
                "SELECT coalesce(max(ordinal), 0) + 1 FROM workspace_runs WHERE game_id = ?1",
                [game],
                |row| row.get(0),
            )?;
            if ordinal > MAX_RUNS {
                return Err(StoreError::Limit);
            }
            let (schema, engine) = append.model.versions();
            tx.execute(
                "INSERT INTO workspace_runs
                 (game_id, id, ordinal, origin, source_id, schema_version, engine_version, kind,
                  fingerprint, spec, swaps, evidence, summary)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                (
                    game,
                    run,
                    ordinal,
                    append.origin,
                    &append.source_run_id,
                    schema,
                    engine,
                    append.kind,
                    &self.fingerprint,
                    &append.spec.0,
                    &self.swaps.0,
                    &self.evidence.0,
                    &self.summary.0,
                ),
            )?;
            super::set_selection(tx, game, append.model.name(), super::View::Run, Some(run))?;
        } else {
            let changed = tx.execute(
                "UPDATE workspace_runs SET fingerprint = ?3, swaps = ?4, evidence = ?5, summary = ?6
                 WHERE game_id = ?1 AND id = ?2",
                (game, run, &self.fingerprint, &self.swaps.0, &self.evidence.0, &self.summary.0),
            )?;
            if changed == 0 {
                return Err(StoreError::Missing);
            }
        }
        Ok(())
    }
}

fn bounded_json(value: &impl Serialize, limit: usize) -> Result<StoredJson> {
    let serialized = serde_json::to_string(value).map_err(|_| StoreError::Invalid)?;
    if serialized.len() > limit {
        return Err(StoreError::Limit);
    }
    Ok(StoredJson(serialized))
}
