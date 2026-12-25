use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};

use emotiona_contract::{
    compute::ComputePool,
    optimization::{
        Attempt, CHECKPOINT_VERSION, Candidate, ConfirmationStatus, DRIVER_V2, GenerationSnapshot,
        GeneticCheckpoint, GeneticSearch, GeneticSettings, Method, Metrics, Rejection, Search,
        Settings, StopReason, TargetStopConfig,
    },
    resolution::{read_canonical_lines, resolve_lines},
};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

use super::{
    Error, Result,
    input::{BATCH, MAX_INPUT, Prepared},
    store::OptimizerV2Snapshot,
    worker::Progress,
};

const DRIVER: &str = "lines-optimizer-v1";
pub(super) const OPTIMIZER_V2_DRIVER: &str = DRIVER_V2;
pub(super) const OPTIMIZER_V2_BATCH: u32 = 2;
const OPTIMIZER_V2_UNTIL_TARGET_BATCH: u32 = 12;
const OPTIMIZER_V2_UNTIL_TARGET_SLICE_MS: u64 = 450;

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

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InputV2 {
    driver: String,
    snapshot_hash: String,
    snapshot: Box<RawValue>,
    target_hash: Option<String>,
    settings: GeneticSettings,
}

pub(super) fn prepare_v2(
    draft: &RawValue,
    settings: &RawValue,
    ephemeral: bool,
) -> Result<Prepared> {
    let source = resolve_lines(draft.get()).map_err(|_| Error::Invalid)?;
    let settings: GeneticSettings =
        serde_json::from_str(settings.get()).map_err(|_| Error::Invalid)?;
    let search = GeneticSearch::new(&source, &settings).ok_or(Error::Invalid)?;
    let seed_count = search.total_steps();
    let snapshot_hash = source.math_hash().to_owned();
    let eligible_edits = search.space().eligible_edits();
    let archive_limit = search.archive_limit();
    let is_until_target = search.is_until_target();
    let report_ranked_limit =
        if search.holdout_steps() > 0 && (is_until_target || settings.max_seconds.is_none()) {
            settings.config.holdout_top_k as usize + 1
        } else {
            archive_limit + 1
        };
    let gen_count = if is_until_target {
        64
    } else {
        (search.total_generations() + 1) as usize
    };
    let pop = settings.config.population_size as usize;
    let strip_arr_count = settings.strip_arrangements.len()
        + settings
            .mode_genes
            .values()
            .map(|m| m.strip_arrangements.len())
            .sum::<usize>();
    let input = InputV2 {
        driver: OPTIMIZER_V2_DRIVER.into(),
        snapshot_hash: snapshot_hash.clone(),
        snapshot: serde_json::from_slice(source.canonical_math())?,
        target_hash: source.target_hash().map(str::to_owned),
        settings,
    };
    let bytes = serde_json::to_vec(&input)?;
    if bytes.len() > MAX_INPUT {
        return Err(Error::Limit("input_bytes"));
    }
    // Bound input + GeneticCheckpoint + terminal GeneticReport within ephemeral (7 MiB)
    // and durable (12 MiB) reservation limits, rejecting oversized configurations up front.
    let edit_budget = 112 * eligible_edits.max(1) + strip_arr_count * 2048;
    let gen_bytes = 768 + edit_budget + pop * 280;
    let eval_cache_entries = if is_until_target {
        2_048
    } else {
        gen_count * pop
    };
    let eval_cache_bytes = eval_cache_entries * 220;
    let archive_bytes = archive_limit * (1024 + edit_budget);
    let screened_bytes = if is_until_target {
        32 * (1024 + edit_budget) + 64 * 1024
    } else {
        0
    };
    let report_ranked_bytes = report_ranked_limit * (1024 + edit_budget);
    let checkpoint_est =
        gen_count * gen_bytes + eval_cache_bytes + archive_bytes + screened_bytes + 64 * 1024;
    let report_est = gen_count * gen_bytes + report_ranked_bytes + 64 * 1024;
    let max_reservation = if ephemeral {
        7 * 1024 * 1024
    } else {
        12 * 1024 * 1024
    };
    let reservation = bytes.len() + checkpoint_est + report_est;
    if reservation > max_reservation {
        return Err(Error::Limit("storage_bytes"));
    }
    Ok(Prepared {
        driver: OPTIMIZER_V2_DRIVER,
        snapshot_hash,
        seed_count,
        bytes,
        reservation,
        ephemeral,
    })
}

#[allow(clippy::too_many_arguments)]
pub(super) fn evaluate_v2(
    bytes: &[u8],
    snapshot_hash: &str,
    step_count: u32,
    cursor: u32,
    checkpoint: &[u8],
    elapsed_seconds: u64,
    stop_requested: bool,
    heartbeat_expired: bool,
    pool: &ComputePool,
) -> Option<(Progress, Option<u64>)> {
    let started = Instant::now();
    if bytes.len() > MAX_INPUT || cursor >= step_count {
        return None;
    }
    let input: InputV2 = serde_json::from_slice(bytes).ok()?;
    if input.driver != OPTIMIZER_V2_DRIVER
        || input.snapshot_hash != snapshot_hash
        || serde_json::to_vec(&input).ok()? != bytes
    {
        return None;
    }
    let source = read_canonical_lines(input.snapshot.get().as_bytes()).ok()?;
    if source.math_hash() != snapshot_hash {
        return None;
    }
    let search = GeneticSearch::new(&source, &input.settings)?;
    if search.total_steps() != step_count {
        return None;
    }
    let mut state: GeneticCheckpoint = if cursor == 0 && checkpoint == b"[]" {
        search.initial_checkpoint()
    } else {
        let parsed: GeneticCheckpoint = serde_json::from_slice(checkpoint).ok()?;
        if !parsed.is_compatible(cursor, snapshot_hash) {
            return None;
        }
        parsed
    };

    let remaining = input
        .settings
        .max_seconds
        .map(|seconds| Duration::from_secs(u64::from(seconds).saturating_sub(elapsed_seconds)));
    let evals_before = state.total_evaluated;

    if search.is_until_target() {
        if stop_requested || heartbeat_expired {
            search.finalize_early_with_pool(&mut state, StopReason::UserStopped, pool);
        } else if remaining.is_some_and(|duration| started.elapsed() >= duration) {
            search.finalize_early_with_pool(&mut state, StopReason::SafetyLimit, pool);
        } else {
            let slice = Duration::from_millis(OPTIMIZER_V2_UNTIL_TARGET_SLICE_MS);
            for step_idx in 0..OPTIMIZER_V2_UNTIL_TARGET_BATCH {
                if search.is_complete(&state) {
                    break;
                }
                if remaining.is_some_and(|duration| started.elapsed() >= duration) {
                    search.finalize_early_with_pool(&mut state, StopReason::SafetyLimit, pool);
                    break;
                }
                if step_idx > 0 && started.elapsed() >= slice {
                    break;
                }
                if !search.step_with_pool(&mut state, pool) {
                    break;
                }
            }
        }

        let elapsed_secs = started.elapsed().as_secs_f64();
        let evals_delta = state.total_evaluated.saturating_sub(evals_before);
        let evals_per_second = if evals_delta > 0 && elapsed_secs > 0.0 {
            Some(((f64::from(evals_delta) / elapsed_secs).round() as u64).max(1))
        } else {
            None
        };
        let next_cursor = state.completed_steps;
        let result = if search.is_complete(&state) {
            let report = search.report(&state, input.target_hash.clone(), false);
            Some(serde_json::to_vec(&report).ok()?)
        } else {
            None
        };
        return Some((
            Progress {
                cursor: next_cursor,
                ids: serde_json::to_vec(&state).ok()?,
                result,
                failure: None,
            },
            evals_per_second,
        ));
    }

    let mut timed_out = false;
    for _ in 0..OPTIMIZER_V2_BATCH {
        if state.completed_steps >= step_count {
            break;
        }
        if remaining.is_some_and(|duration| started.elapsed() >= duration) {
            timed_out = true;
            break;
        }
        if !search.step_with_pool(&mut state, pool) {
            break;
        }
    }

    let elapsed_secs = started.elapsed().as_secs_f64();
    let evals_delta = state.total_evaluated.saturating_sub(evals_before);
    let evals_per_second = if evals_delta > 0 && elapsed_secs > 0.0 {
        Some(((f64::from(evals_delta) / elapsed_secs).round() as u64).max(1))
    } else {
        None
    };

    let next_cursor = state.completed_steps;
    let result = if timed_out || next_cursor == step_count {
        let report = search.report(&state, input.target_hash.clone(), timed_out);
        Some(serde_json::to_vec(&report).ok()?)
    } else {
        None
    };
    Some((
        Progress {
            cursor: next_cursor,
            ids: serde_json::to_vec(&state).ok()?,
            result,
            failure: timed_out.then_some("time_limit"),
        },
        evals_per_second,
    ))
}

fn is_false(v: &bool) -> bool {
    !*v
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressV2<'a> {
    version: u8,
    driver: &'static str,
    id: &'a str,
    state: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    failure: Option<&'a str>,
    phase: &'static str,
    snapshot_hash: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    target_hash: Option<&'a str>,
    cursor: u32,
    seed_count: u32,
    since: u32,
    method: Method,
    training_rounds: usize,
    holdout_rounds: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    confirm_rounds: Option<usize>,
    #[serde(skip_serializing_if = "is_false")]
    until_target: bool,
    #[serde(skip_serializing_if = "is_false")]
    stop_requested: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    target_stop: Option<TargetStopConfig>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_confirmation: Option<&'a ConfirmationStatus>,
    #[serde(skip_serializing_if = "Option::is_none")]
    best_screened_rtp_ppm: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    best_screened_hit_ppm: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    training_epoch: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    active_training_rounds: Option<u32>,
    total_generations: u32,
    generations_completed: u32,
    holdout_steps: u32,
    population_size: u32,
    total_evaluated: u32,
    unique_evaluated: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    evals_per_second: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    baseline_training_metrics: Option<&'a Metrics>,
    rejections: &'a BTreeMap<Rejection, u32>,
    generations: Vec<&'a GenerationSnapshot>,
}

#[derive(Deserialize)]
struct CheckpointVersionHeader {
    version: Option<u8>,
}

pub(super) fn progress_v2(
    snapshot: &OptimizerV2Snapshot,
    since: Option<u32>,
    evals_per_second: Option<u64>,
) -> Result<Vec<u8>> {
    let input: InputV2 = serde_json::from_slice(&snapshot.input).map_err(|_| Error::Corrupt)?;
    if input.driver != OPTIMIZER_V2_DRIVER || input.snapshot_hash != snapshot.job.snapshot_hash {
        return Err(Error::Corrupt);
    }
    let source =
        read_canonical_lines(input.snapshot.get().as_bytes()).map_err(|_| Error::Corrupt)?;
    if source.math_hash() != snapshot.job.snapshot_hash {
        return Err(Error::Corrupt);
    }
    let search = GeneticSearch::new(&source, &input.settings).ok_or(Error::Corrupt)?;
    let state: GeneticCheckpoint = if snapshot.job.cursor == 0 && snapshot.checkpoint == b"[]" {
        search.initial_checkpoint()
    } else {
        if let Ok(header) = serde_json::from_slice::<CheckpointVersionHeader>(&snapshot.checkpoint)
            && let Some(version) = header.version
            && version != CHECKPOINT_VERSION
        {
            return Err(Error::IncompatibleCheckpoint);
        }
        let parsed: GeneticCheckpoint =
            serde_json::from_slice(&snapshot.checkpoint).map_err(|_| Error::Corrupt)?;
        if parsed.version != CHECKPOINT_VERSION {
            return Err(Error::IncompatibleCheckpoint);
        }
        if !parsed.is_compatible(snapshot.job.cursor, &snapshot.job.snapshot_hash) {
            return Err(Error::Corrupt);
        }
        parsed
    };
    let since_gen = since.unwrap_or(0);
    let total_generations = search.total_generations();
    let holdout_steps = search.holdout_steps();
    let gen_steps = total_generations + 1;
    let is_until = search.is_until_target();
    let phase = match snapshot.job.state.as_str() {
        "succeeded" => "complete",
        "cancelled" => "cancelled",
        "failed" if snapshot.job.failure.as_deref() == Some("time_limit") => "time-limit",
        "failed" => "failed",
        "queued" if snapshot.job.cursor == 0 => "queued",
        _ if holdout_steps > 0
            && (snapshot.job.cursor >= gen_steps
                || (is_until && (snapshot.stop_requested || state.target_reached))) =>
        {
            "holdout"
        }
        _ => "evolving",
    };
    let generations: Vec<&GenerationSnapshot> = state
        .generations
        .iter()
        .filter(|entry| entry.generation >= since_gen)
        .collect();
    let active_training_rounds =
        (is_until && state.fine_tune_rounds > 0).then_some(state.fine_tune_rounds);
    let best_screened = is_until.then(|| state.best_screened_summary()).flatten();
    let payload = ProgressV2 {
        version: 2,
        driver: OPTIMIZER_V2_DRIVER,
        id: &snapshot.job.id,
        state: &snapshot.job.state,
        failure: snapshot.job.failure.as_deref(),
        phase,
        snapshot_hash: &snapshot.job.snapshot_hash,
        target_hash: input.target_hash.as_deref(),
        cursor: snapshot.job.cursor,
        seed_count: snapshot.job.seed_count,
        since: since_gen,
        method: search.method(),
        training_rounds: search.training_rounds(),
        holdout_rounds: search.holdout_rounds(),
        confirm_rounds: is_until.then(|| search.confirm_rounds()).filter(|&r| r > 0),
        until_target: is_until,
        stop_requested: is_until && snapshot.stop_requested,
        target_stop: search.target_stop(),
        last_confirmation: is_until
            .then_some(state.last_confirmation.as_ref())
            .flatten(),
        best_screened_rtp_ppm: best_screened.map(|(rtp, _)| rtp),
        best_screened_hit_ppm: best_screened.map(|(_, hit)| hit),
        training_epoch: (is_until && state.training_epoch > 0).then_some(state.training_epoch),
        active_training_rounds,
        total_generations,
        generations_completed: state.completed_generation_count(),
        holdout_steps,
        population_size: input.settings.config.population_size,
        total_evaluated: state.total_evaluated,
        unique_evaluated: state.unique_evaluated,
        evals_per_second,
        baseline_training_metrics: state.baseline_training_metrics.as_ref(),
        rejections: &state.total_rejections,
        generations,
    };
    Ok(serde_json::to_vec(&payload)?)
}
