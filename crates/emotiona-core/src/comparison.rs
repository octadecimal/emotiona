//! Comparison of evaluated runs.

use std::collections::HashSet;

use crate::{BUCKETS, Metrics, RunResult, percent};

#[derive(Debug, PartialEq)]
pub struct Comparison {
    pub candidates: MetricsDelta,
    pub retained: MetricsDelta,
    pub active: RunSupply,
    pub baseline: RunSupply,
    pub shared_seed_count: usize,
    /// Shared IDs as a percentage of the active retained count.
    pub shared_seed_percent: Option<f64>,
}

/// Active minus baseline, with rate differences in percentage points.
#[derive(Debug, PartialEq)]
pub struct MetricsDelta {
    pub counts: [i64; BUCKETS],
    pub count: i64,
    /// Difference in total payout, measured in half-stakes.
    pub twice_payout: i128,
    pub rtp_pp: Option<f64>,
    pub hit_pp: Option<f64>,
    pub sigma: Option<f64>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct RunSupply {
    pub estimated_draws: u64,
    pub last_fill_at: Option<u32>,
    /// Candidate count minus this run's quota for each bucket.
    pub candidate_supply: [i64; BUCKETS],
}

/// Compare two evaluated runs, including runs that did not fill their quotas.
pub fn compare(active: &RunResult, baseline: &RunResult) -> Comparison {
    let mut baseline_seeds: HashSet<_> = baseline.shuffled_seeds.iter().copied().collect();
    let shared_seed_count = active
        .shuffled_seeds
        .iter()
        .filter(|&seed| baseline_seeds.remove(seed))
        .count();

    Comparison {
        candidates: metrics_delta(&active.candidates, &baseline.candidates),
        retained: metrics_delta(&active.retained, &baseline.retained),
        active: supply(active),
        baseline: supply(baseline),
        shared_seed_count,
        shared_seed_percent: percent(shared_seed_count as f64, active.retained.count),
    }
}

fn metrics_delta(active: &Metrics, baseline: &Metrics) -> MetricsDelta {
    let delta = |active: Option<f64>, baseline| Some(active? - baseline?);
    MetricsDelta {
        counts: std::array::from_fn(|bucket| {
            i64::from(active.counts[bucket]) - i64::from(baseline.counts[bucket])
        }),
        count: i64::from(active.count) - i64::from(baseline.count),
        twice_payout: i128::from(active.twice_payout) - i128::from(baseline.twice_payout),
        rtp_pp: delta(active.rtp_percent, baseline.rtp_percent),
        hit_pp: delta(active.hit_percent, baseline.hit_percent),
        sigma: delta(active.sigma, baseline.sigma),
    }
}

fn supply(run: &RunResult) -> RunSupply {
    RunSupply {
        estimated_draws: run.plan.estimated_draws,
        last_fill_at: run.last_fill_at,
        candidate_supply: std::array::from_fn(|bucket| {
            i64::from(run.candidates.counts[bucket]) - i64::from(run.plan.quotas[bucket])
        }),
    }
}
