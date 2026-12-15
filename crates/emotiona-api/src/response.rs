use emotiona_core::{
    BUCKETS, Checks as CoreChecks, Metrics as CoreMetrics, Plan as CorePlan, RunResult,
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Checks {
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
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Swaps {
    pub(crate) shuffled_seeds: Vec<u32>,
    pub(crate) fingerprint: String,
}
