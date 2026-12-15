use emotiona_core::{
    BUCKETS, Checks as CoreChecks, Metrics as CoreMetrics, Plan as CorePlan, RunResult,
    comparison::{
        Comparison as CoreComparison, MetricsDelta as CoreMetricsDelta, RunSupply as CoreRunSupply,
    },
    search::{GenerationResult, SearchCandidate, SearchResult},
};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Plan {
    quotas: [u32; BUCKETS],
    target_sigma: f64,
    keep_percent: Option<f64>,
    estimated_draws: String,
    limiting_bucket: usize,
    rtp_contribution_points: [f64; BUCKETS],
}

impl From<CorePlan> for Plan {
    fn from(plan: CorePlan) -> Self {
        Self {
            quotas: plan.quotas,
            target_sigma: plan.target_sigma,
            keep_percent: plan.keep_percent,
            estimated_draws: plan.estimated_draws.to_string(),
            limiting_bucket: plan.limiting_bucket,
            rtp_contribution_points: plan
                .rtp_contribution_points()
                .expect("planned pool is nonempty"),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Run {
    plan: Plan,
    candidates: Metrics,
    retained: Metrics,
    checks: Checks,
    draw_buckets: Vec<u8>,
    shuffled_seeds: Vec<u32>,
    bucket_fill_at: [Option<u32>; BUCKETS],
    last_fill_at: Option<u32>,
}

impl Run {
    pub(crate) fn new(run: RunResult, draw_buckets: Vec<u8>) -> Self {
        Self {
            plan: run.plan.into(),
            candidates: run.candidates.into(),
            retained: run.retained.into(),
            checks: run.checks.into(),
            draw_buckets,
            shuffled_seeds: run.shuffled_seeds,
            bucket_fill_at: run.bucket_fill_at,
            last_fill_at: run.last_fill_at,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Metrics {
    counts: [u32; BUCKETS],
    count: u32,
    twice_payout: u64,
    rtp_percent: Option<f64>,
    hit_percent: Option<f64>,
    sigma: Option<f64>,
}

impl From<CoreMetrics> for Metrics {
    fn from(metrics: CoreMetrics) -> Self {
        Self {
            counts: metrics.counts,
            count: metrics.count,
            twice_payout: metrics.twice_payout,
            rtp_percent: metrics.rtp_percent,
            hit_percent: metrics.hit_percent,
            sigma: metrics.sigma,
        }
    }
}

#[derive(Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Checks {
    rtp: bool,
    hit_rate: bool,
    volatility: bool,
    pool_size: bool,
    quotas: bool,
}

impl From<CoreChecks> for Checks {
    fn from(checks: CoreChecks) -> Self {
        Self {
            rtp: checks.rtp,
            hit_rate: checks.hit_rate,
            volatility: checks.volatility,
            pool_size: checks.pool_size,
            quotas: checks.quotas,
        }
    }
}

#[derive(Serialize)]
pub(crate) struct Search {
    generations: Vec<Generation>,
    selected: Generation,
    proportional: Candidate,
}

impl From<SearchResult> for Search {
    fn from(result: SearchResult) -> Self {
        Self {
            generations: result
                .generations
                .into_iter()
                .map(Generation::from)
                .collect(),
            selected: result.selected.into(),
            proportional: result.proportional.into(),
        }
    }
}

#[derive(Serialize)]
struct Generation {
    generation: usize,
    candidate: Candidate,
}

impl From<GenerationResult> for Generation {
    fn from(result: GenerationResult) -> Self {
        Self {
            generation: result.generation,
            candidate: result.candidate.into(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Candidate {
    score: f64,
    estimated_draws: String,
    limiting_bucket: usize,
    thresholds: [f64; BUCKETS],
}

impl From<SearchCandidate> for Candidate {
    fn from(candidate: SearchCandidate) -> Self {
        Self {
            score: candidate.score,
            estimated_draws: candidate.estimated_draws.to_string(),
            limiting_bucket: candidate.limiting_bucket,
            thresholds: candidate.thresholds,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Swaps {
    pub(crate) shuffled_seeds: Vec<u32>,
    pub(crate) fingerprint: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Comparison {
    active: RunSupply,
    baseline: RunSupply,
    candidates: MetricsDelta,
    retained: MetricsDelta,
    shared_seed_count: usize,
    shared_seed_percent: Option<f64>,
}

impl Comparison {
    pub(crate) fn new(
        comparison: CoreComparison,
        active: &RunResult,
        baseline: &RunResult,
    ) -> Self {
        Self {
            active: RunSupply::new(comparison.active, active),
            baseline: RunSupply::new(comparison.baseline, baseline),
            candidates: comparison.candidates.into(),
            retained: comparison.retained.into(),
            shared_seed_count: comparison.shared_seed_count,
            shared_seed_percent: comparison.shared_seed_percent,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RunSupply {
    estimated_draws: String,
    last_fill_at: Option<u32>,
    shortage: u32,
    candidate_supply: [i64; BUCKETS],
}

impl RunSupply {
    fn new(supply: CoreRunSupply, run: &RunResult) -> Self {
        Self {
            estimated_draws: supply.estimated_draws.to_string(),
            last_fill_at: supply.last_fill_at,
            shortage: run.plan.quotas.iter().sum::<u32>() - run.retained.count,
            candidate_supply: supply.candidate_supply,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MetricsDelta {
    counts: [i64; BUCKETS],
    count: i64,
    twice_payout: i128,
    rtp_pp: Option<f64>,
    hit_pp: Option<f64>,
    sigma: Option<f64>,
}

impl From<CoreMetricsDelta> for MetricsDelta {
    fn from(delta: CoreMetricsDelta) -> Self {
        Self {
            counts: delta.counts,
            count: delta.count,
            twice_payout: delta.twice_payout,
            rtp_pp: delta.rtp_pp,
            hit_pp: delta.hit_pp,
            sigma: delta.sigma,
        }
    }
}
