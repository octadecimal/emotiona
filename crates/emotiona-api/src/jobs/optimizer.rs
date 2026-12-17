use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};

use emotiona_contract::{
    optimization::{Attempt, Candidate, Method, Metrics, Rejection, Search, Settings, StopReason},
    resolution::{read_canonical_lines, resolve_lines},
};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

use super::{
    Error, Result,
    input::{BATCH, MAX_INPUT, Prepared},
    worker::Progress,
};

const DRIVER: &str = "lines-optimizer-v1";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    driver: String,
    snapshot_hash: String,
    snapshot: Box<RawValue>,
    target_hash: Option<String>,
    settings: Settings,
}

pub(super) fn prepare(draft: &RawValue, settings: &RawValue, ephemeral: bool) -> Result<Prepared> {
    let source = resolve_lines(draft.get()).map_err(|_| Error::Invalid)?;
    let settings = serde_json::from_str(settings.get()).map_err(|_| Error::Invalid)?;
    let search = Search::new(&source, &settings).ok_or(Error::Invalid)?;
    let seed_count = search.iteration_count();
    let edit_limit = settings.awards.len() + settings.counts.len();
    let snapshot_hash = source.math_hash().to_owned();
    let input = Input {
        driver: DRIVER.into(),
        snapshot_hash: snapshot_hash.clone(),
        snapshot: serde_json::from_slice(source.canonical_math())?,
        target_hash: source.target_hash().map(str::to_owned),
        settings,
    };
    let bytes = serde_json::to_vec(&input)?;
    if bytes.len() > MAX_INPUT {
        return Err(Error::Limit("input_bytes"));
    }
    // Each checkpoint/result row has at most 32 edits with bounded IDs and
    // exact quantities; reserve both copies and the convergence/summary data.
    let attempt_bytes = 512 + 128 * edit_limit;
    let reservation = bytes.len() + 2 * attempt_bytes * seed_count as usize + 16 * 1024;
    Ok(Prepared {
        driver: DRIVER,
        snapshot_hash,
        seed_count,
        bytes,
        reservation,
        ephemeral,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Convergence {
    after_iteration: u32,
    snapshot_hash: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Output<'a> {
    version: u8,
    driver: &'static str,
    snapshot_hash: &'a str,
    target_hash: Option<&'a str>,
    method: Method,
    rounds_per_candidate: usize,
    iteration_budget: u32,
    max_seconds: Option<u32>,
    points_in_budget: u32,
    iterations_evaluated: u32,
    stop_reason: StopReason,
    baseline_metrics: Option<&'a Metrics>,
    ranked: Vec<&'a Candidate>,
    rejections: BTreeMap<Rejection, u32>,
    convergence: Vec<Convergence>,
}

pub(super) fn evaluate(
    bytes: &[u8],
    snapshot_hash: &str,
    iteration_count: u32,
    cursor: u32,
    checkpoint: &[u8],
    elapsed_seconds: u64,
) -> Option<Progress> {
    let started = Instant::now();
    if bytes.len() > MAX_INPUT || cursor >= iteration_count {
        return None;
    }
    let input: Input = serde_json::from_slice(bytes).ok()?;
    if input.driver != DRIVER
        || input.snapshot_hash != snapshot_hash
        || serde_json::to_vec(&input).ok()? != bytes
    {
        return None;
    }
    let source = read_canonical_lines(input.snapshot.get().as_bytes()).ok()?;
    if source.math_hash() != snapshot_hash {
        return None;
    }
    let search = Search::new(&source, &input.settings)?;
    if search.iteration_count() != iteration_count {
        return None;
    }
    let mut attempts: Vec<Attempt> = serde_json::from_slice(checkpoint).ok()?;
    if attempts.len() != cursor as usize {
        return None;
    }

    let remaining = input
        .settings
        .max_seconds
        .map(|seconds| Duration::from_secs(u64::from(seconds).saturating_sub(elapsed_seconds)));
    let mut timed_out = false;
    for iteration in cursor..(cursor + BATCH).min(iteration_count) {
        if remaining.is_some_and(|duration| started.elapsed() >= duration) {
            timed_out = true;
            break;
        }
        attempts.push(search.evaluate(iteration)?);
    }
    let cursor = attempts.len() as u32;
    let result = if timed_out || cursor == iteration_count {
        Some(serde_json::to_vec(&report(&input, &search, &attempts, timed_out)).ok()?)
    } else {
        None
    };
    Some(Progress {
        cursor,
        ids: serde_json::to_vec(&attempts).ok()?,
        result,
        failure: timed_out.then_some("time_limit"),
    })
}

fn report<'a>(
    input: &'a Input,
    search: &Search<'_>,
    attempts: &'a [Attempt],
    timed_out: bool,
) -> Output<'a> {
    let mut ranked = Vec::new();
    let mut best = None;
    let mut rejections = BTreeMap::new();
    let mut convergence = Vec::new();
    let baseline_metrics = attempts.first().and_then(|attempt| match attempt {
        Attempt::Eligible { candidate } => Some(&candidate.metrics),
        Attempt::Rejected { metrics, .. } => metrics.as_ref(),
    });
    for attempt in attempts {
        match attempt {
            Attempt::Rejected { reason, .. } => *rejections.entry(*reason).or_default() += 1,
            Attempt::Eligible { candidate } => {
                ranked.push(candidate);
                let key = search.rank_key(candidate);
                if best.is_none_or(|previous| key < previous) {
                    best = Some(key);
                    convergence.push(Convergence {
                        after_iteration: candidate.iteration,
                        snapshot_hash: candidate.snapshot_hash.clone(),
                    });
                }
            }
        }
    }
    ranked.sort_by_key(|candidate| search.rank_key(candidate));
    Output {
        version: 1,
        driver: DRIVER,
        snapshot_hash: &input.snapshot_hash,
        target_hash: input.target_hash.as_deref(),
        method: search.method(),
        rounds_per_candidate: search.rounds(),
        iteration_budget: input.settings.iterations,
        max_seconds: input.settings.max_seconds,
        points_in_budget: search.iteration_count(),
        iterations_evaluated: attempts.len() as u32,
        stop_reason: if timed_out {
            StopReason::TimeLimit
        } else {
            search.completed_reason()
        },
        baseline_metrics,
        ranked,
        rejections,
        convergence,
    }
}
