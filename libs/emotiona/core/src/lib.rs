//! Core library for Emotiona.

pub mod comparison;

pub const BUCKETS: usize = 9;
pub const PAYOUTS: [f64; BUCKETS] = [0.0, 0.5, 1.5, 3.0, 7.0, 14.0, 32.0, 65.0, 150.0];

const POSITIVE_BUCKETS: usize = BUCKETS - 1;
const BASE_WEIGHTS: [f64; POSITIVE_BUCKETS] =
    [13859.0, 8000.0, 4200.0, 2101.0, 1131.0, 520.0, 130.0, 59.0];
const VOLATILITY_BANDS: [f64; POSITIVE_BUCKETS] = [0.0, 0.0, -1.0, -1.0, -1.0, 1.0, 1.0, 1.0];
const MIXER_RANGE: f64 = (1_u64 << u32::BITS) as f64;

pub mod reels;
pub mod search;
pub mod swaps;
pub mod symbols;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Volatility {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Quotas {
    Fitted,
    Fixed([u32; BUCKETS]),
}

#[derive(Debug, Clone, Copy)]
pub struct RunSpec {
    pub seed: u32,
    pub budget: u32,
    pub pool_size: u32,
    pub rtp_percent: f64,
    pub hit_percent: f64,
    pub volatility: Volatility,
    pub quotas: Quotas,
    /// Nondecreasing cumulative probabilities ending at 1.
    pub thresholds: [f64; BUCKETS],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunError {
    EmptyPool,
    InfeasibleTargets,
    InvalidQuotaTotal,
    InvalidThresholds,
    UnsuppliedQuota { bucket: usize },
    EstimateOverflow,
    SeedRangeOverflow,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    pub quotas: [u32; BUCKETS],
    pub target_sigma: f64,
    /// Requested pool size as a percentage of the draw budget.
    pub keep_percent: Option<f64>,
    pub estimated_draws: u64,
    pub limiting_bucket: usize,
}

impl Plan {
    /// Planned RTP contribution in percentage points for each bucket.
    pub fn rtp_contribution_points(&self) -> Option<[f64; BUCKETS]> {
        let count: u64 = self.quotas.into_iter().map(u64::from).sum();
        (count != 0).then(|| {
            std::array::from_fn(|bucket| {
                100.0 * (f64::from(self.quotas[bucket]) * PAYOUTS[bucket]) / count as f64
            })
        })
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Metrics {
    pub counts: [u32; BUCKETS],
    pub count: u32,
    pub twice_payout: u64,
    pub rtp_percent: Option<f64>,
    pub hit_percent: Option<f64>,
    pub sigma: Option<f64>,
}

impl Metrics {
    fn from_counts(counts: [u32; BUCKETS]) -> Self {
        let count = counts.iter().sum();
        let mut twice_payout = 0;
        let mut squared_half_stakes = 0;
        for (payout, bucket_count) in PAYOUTS.into_iter().zip(counts) {
            let half_stakes = (payout * 2.0) as u64;
            twice_payout += u64::from(bucket_count) * half_stakes;
            squared_half_stakes += u64::from(bucket_count) * half_stakes.pow(2);
        }
        let sigma = (count != 0).then(|| {
            let mean = twice_payout as f64 / (2.0 * f64::from(count));
            let mean_square = squared_half_stakes as f64 / (4.0 * f64::from(count));
            (mean_square - mean * mean).max(0.0).sqrt()
        });
        Self {
            counts,
            count,
            twice_payout,
            rtp_percent: percent(twice_payout as f64 / 2.0, count),
            hit_percent: percent(f64::from(count - counts[0]), count),
            sigma,
        }
    }

    pub fn share_percent(&self, bucket: usize) -> Option<f64> {
        percent(f64::from(*self.counts.get(bucket)?), self.count)
    }

    pub fn rtp_contribution_percent(&self, bucket: usize) -> Option<f64> {
        percent(
            f64::from(*self.counts.get(bucket)?) * PAYOUTS[bucket],
            self.count,
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Checks {
    pub rtp: bool,
    pub hit_rate: bool,
    pub volatility: bool,
    pub pool_size: bool,
    pub quotas: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RunResult {
    pub plan: Plan,
    pub candidates: Metrics,
    pub retained: Metrics,
    /// One-based draw at which each positive quota filled. Zero quotas have no fill event.
    pub bucket_fill_at: [Option<u32>; BUCKETS],
    pub last_fill_at: Option<u32>,
    pub shuffled_seeds: Vec<u32>,
    pub checks: Checks,
}

impl RunResult {
    pub fn kept_percent(&self, bucket: usize) -> Option<f64> {
        percent(
            f64::from(*self.retained.counts.get(bucket)?),
            self.candidates.counts[bucket],
        )
    }
}

pub fn plan(spec: &RunSpec) -> Result<Plan, RunError> {
    if spec.budget != 0 && spec.seed.checked_add(spec.budget - 1).is_none() {
        return Err(RunError::SeedRangeOverflow);
    }
    let fitted = fit_quotas(spec)?;
    let quotas = match spec.quotas {
        Quotas::Fitted => fitted,
        Quotas::Fixed(counts) => {
            let total: u64 = counts.into_iter().map(u64::from).sum();
            if total != u64::from(spec.pool_size) {
                return Err(RunError::InvalidQuotaTotal);
            }
            counts
        }
    };
    let (estimated_draws, limiting_bucket) = estimate(&quotas, &spec.thresholds)?;
    Ok(Plan {
        quotas,
        target_sigma: Metrics::from_counts(fitted)
            .sigma
            .expect("fitted pool is nonempty"),
        keep_percent: percent(f64::from(spec.pool_size), spec.budget),
        estimated_draws,
        limiting_bucket,
    })
}

pub fn evaluate(spec: &RunSpec) -> Result<RunResult, RunError> {
    evaluate_with_trace(spec, |_| {})
}

/// Evaluates a run and reports each draw's zero-based bucket in draw order.
pub fn evaluate_with_trace(
    spec: &RunSpec,
    mut on_draw: impl FnMut(u8),
) -> Result<RunResult, RunError> {
    let plan = plan(spec)?;
    let mut candidate_counts = [0; BUCKETS];
    let mut retained_counts = [0; BUCKETS];
    let mut retained_by_bucket: [Vec<u32>; BUCKETS] = std::array::from_fn(|_| Vec::new());
    let mut bucket_fill_at = [None; BUCKETS];
    for offset in 0..spec.budget {
        let seed = spec.seed + offset;
        let bucket = bucket_for_seed(spec, seed);
        on_draw(bucket as u8);
        candidate_counts[bucket] += 1;

        let quota = plan.quotas[bucket];
        if retained_counts[bucket] < quota {
            retained_by_bucket[bucket].push(seed);
            retained_counts[bucket] += 1;
            if retained_counts[bucket] == quota {
                bucket_fill_at[bucket] = Some(offset + 1);
            }
        }
    }

    let mut shuffled_seeds: Vec<_> = retained_by_bucket.into_iter().flatten().collect();
    shuffle(&mut shuffled_seeds, spec.seed);

    let retained = Metrics::from_counts(retained_counts);
    let checks = Checks {
        rtp: within(retained.rtp_percent, spec.rtp_percent, 0.10),
        hit_rate: within(retained.hit_percent, spec.hit_percent, 0.10),
        volatility: within(retained.sigma, plan.target_sigma, 0.05),
        pool_size: retained.count == spec.pool_size,
        quotas: retained.counts == plan.quotas,
    };
    let last_fill_at = if checks.quotas {
        bucket_fill_at.iter().flatten().copied().max()
    } else {
        None
    };

    Ok(RunResult {
        plan,
        candidates: Metrics::from_counts(candidate_counts),
        retained,
        bucket_fill_at,
        last_fill_at,
        shuffled_seeds,
        checks,
    })
}

fn bucket_for_seed(spec: &RunSpec, seed: u32) -> usize {
    let fraction = f64::from(mix(seed)) / MIXER_RANGE;
    spec.thresholds
        .partition_point(|&threshold| threshold <= fraction)
}

fn percent(numerator: f64, denominator: u32) -> Option<f64> {
    (denominator != 0).then(|| 100.0 * numerator / f64::from(denominator))
}

fn fit_quotas(spec: &RunSpec) -> Result<[u32; BUCKETS], RunError> {
    if spec.pool_size == 0 {
        return Err(RunError::EmptyPool);
    }
    if !(0.0..=100.0).contains(&spec.hit_percent)
        || !(0.0..=100.0 * PAYOUTS[BUCKETS - 1]).contains(&spec.rtp_percent)
    {
        return Err(RunError::InfeasibleTargets);
    }

    let pool = f64::from(spec.pool_size);
    let hits = round_ties_up(spec.hit_percent * pool / 100.0) as u32;
    let target_payout = spec.rtp_percent * pool / 100.0;
    let min_payout = PAYOUTS[1] * f64::from(hits);
    let max_payout = PAYOUTS[BUCKETS - 1] * f64::from(hits);
    if !(min_payout..=max_payout).contains(&target_payout) {
        return Err(RunError::InfeasibleTargets);
    }
    let mut counts = [0; BUCKETS];
    counts[0] = spec.pool_size - hits;
    if hits == 0 {
        return Ok(counts);
    }

    let tilt = match spec.volatility {
        Volatility::Low => -0.64,
        Volatility::Medium => 0.0,
        Volatility::High => 0.48,
    };
    let target_hit_payout = target_payout / f64::from(hits);
    let (mut lower, mut upper) = (-6.0, 6.0);
    let mut weights = [0.0; POSITIVE_BUCKETS];
    for _ in 0..48 {
        let exponent = (lower + upper) / 2.0;
        weights = std::array::from_fn(|i| {
            BASE_WEIGHTS[i] * (exponent * PAYOUTS[i + 1].ln() + tilt * VOLATILITY_BANDS[i]).exp()
        });
        let weighted_payout: f64 = weights.iter().zip(&PAYOUTS[1..]).map(|(w, p)| w * p).sum();
        if weighted_payout / weights.iter().sum::<f64>() < target_hit_payout {
            lower = exponent;
        } else {
            upper = exponent;
        }
    }

    let weight_sum: f64 = weights.iter().sum();
    let mut positive = weights.map(|w| round_ties_up(f64::from(hits) * w / weight_sum) as i64);
    positive[0] += i64::from(hits) - positive.iter().sum::<i64>();
    if positive[0] < 0 {
        return Err(RunError::InfeasibleTargets);
    }
    let actual_payout: f64 = positive
        .iter()
        .zip(&PAYOUTS[1..])
        .map(|(&n, p)| n as f64 * p)
        .sum();
    let correction = round_ties_up(target_payout - actual_payout) as i64;
    let moved_hits = correction.clamp(-positive[1], positive[0]);
    positive[0] -= moved_hits;
    positive[1] += moved_hits;
    counts[1..].copy_from_slice(&positive.map(|n| n as u32));
    Ok(counts)
}

fn estimate(
    quotas: &[u32; BUCKETS],
    thresholds: &[f64; BUCKETS],
) -> Result<(u64, usize), RunError> {
    if thresholds[BUCKETS - 1] != 1.0
        || thresholds.iter().any(|t| !(0.0..=1.0).contains(t))
        || thresholds.windows(2).any(|pair| pair[0] > pair[1])
    {
        return Err(RunError::InvalidThresholds);
    }
    let mut previous = 0.0;
    let mut largest = 0.0;
    let mut limiting_bucket = 0;
    for (bucket, (&threshold, &quota)) in thresholds.iter().zip(quotas).enumerate() {
        let probability = threshold - previous;
        previous = threshold;
        if quota == 0 {
            continue;
        }
        if probability == 0.0 {
            return Err(RunError::UnsuppliedQuota { bucket });
        }
        let draws = f64::from(quota) / probability;
        if draws > largest {
            largest = draws;
            limiting_bucket = bucket;
        }
    }
    let rounded = largest.ceil();
    if rounded >= u64::MAX as f64 {
        return Err(RunError::EstimateOverflow);
    }
    Ok((rounded as u64, limiting_bucket))
}

fn mix(mut x: u32) -> u32 {
    x = (x ^ (x >> 16)).wrapping_mul(0x7feb352d);
    x = (x ^ (x >> 15)).wrapping_mul(0x846ca68b);
    x ^ (x >> 16)
}

fn shuffle(seeds: &mut [u32], seed: u32) {
    for j in (1..seeds.len()).rev() {
        let mixed = u64::from(mix(j as u32 ^ seed ^ 0xaaa45));
        // Integer scaling gives floor(fraction * (j + 1)) exactly.
        let swap_with = (mixed * (j as u64 + 1)) >> u32::BITS;
        seeds.swap(j, swap_with as usize);
    }
}

fn round_ties_up(value: f64) -> f64 {
    let lower = value.floor();
    lower + f64::from(value - lower >= 0.5)
}

fn within(observed: Option<f64>, target: f64, tolerance: f64) -> bool {
    observed.is_some_and(|value| (target - tolerance..=target + tolerance).contains(&value))
}

#[cfg(test)]
mod tests {
    use super::{
        Quotas, RunSpec, Volatility, evaluate, evaluate_with_trace, round_ties_up, within,
    };

    #[test]
    fn trace_keeps_early_fills_and_later_discards_in_draw_order() {
        let spec = RunSpec {
            seed: 0,
            budget: 8,
            pool_size: 4,
            rtp_percent: 25.0,
            hit_percent: 50.0,
            volatility: Volatility::Medium,
            quotas: Quotas::Fixed([1, 3, 0, 0, 0, 0, 0, 0, 0]),
            thresholds: [0.5, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
        };
        let mut trace = Vec::new();
        let run = evaluate_with_trace(&spec, |bucket| trace.push(bucket)).unwrap();
        assert_eq!(trace, [0, 0, 1, 0, 1, 0, 1, 1]);
        assert_eq!(run, evaluate(&spec).unwrap());
        assert_eq!(run.last_fill_at, Some(7));
        assert_eq!(
            run.plan.rtp_contribution_points(),
            Some([0.0, 37.5, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0])
        );
    }

    #[test]
    fn rounding_moves_signed_ties_toward_positive_infinity() {
        assert_eq!(round_ties_up(-1.5), -1.0);
        assert_eq!(round_ties_up(-0.5), 0.0);
        assert_eq!(round_ties_up(0.5), 1.0);
        assert_eq!(round_ties_up(1.5), 2.0);
        assert_eq!(round_ties_up(0.5_f64.next_down()), 0.0);
        assert_eq!(round_ties_up((-0.5_f64).next_down()), -1.0);
    }

    #[test]
    fn sigma_tolerance_includes_edges_and_excludes_adjacent_outside_values() {
        assert!(within(Some(5.05), 5.0, 0.05));
        assert!(within(Some(4.95), 5.0, 0.05));
        assert!(!within(Some(5.05_f64.next_up()), 5.0, 0.05));
        assert!(!within(Some(4.95_f64.next_down()), 5.0, 0.05));
        assert!(!within(None, 5.0, 0.05));
    }
}
