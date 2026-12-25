use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    num::NonZeroU64,
};

use num_bigint::BigUint;

use crate::{PAYOUTS, RunResult};

use super::{ForecastMethod, Fraction, Metrics, PayoutKey, Run, SignedFraction, metrics::Moments};

/// A regenerated run with the retained seed order after any validated edits.
pub struct ComparisonRun {
    keys: Vec<PayoutKey>,
    quotas: BTreeMap<PayoutKey, u32>,
    candidates: Metrics,
    retained: Metrics,
    ids: Vec<u32>,
    estimated_draws: BigUint,
    last_fill_at: Option<u32>,
    method: ForecastMethod,
}

impl From<RunResult> for ComparisonRun {
    fn from(run: RunResult) -> Self {
        let awards = PAYOUTS.map(|payout| (payout * 100.0) as u64);
        let keys: Vec<_> = awards
            .map(|award| PayoutKey::new(award, NonZeroU64::new(100).unwrap()))
            .into();
        let quotas = keys.iter().copied().zip(run.plan.quotas).collect();
        let metrics =
            |counts: &[u32]| Moments::from_counts(&awards, counts).metrics(counts.to_vec(), 1);
        Self {
            keys,
            quotas,
            candidates: metrics(&run.candidates.counts),
            retained: metrics(&run.retained.counts),
            ids: run.shuffled_seeds,
            estimated_draws: run.plan.estimated_draws.into(),
            last_fill_at: run.last_fill_at,
            method: ForecastMethod::Exact,
        }
    }
}

impl From<Run> for ComparisonRun {
    fn from(run: Run) -> Self {
        Self {
            keys: run.keys,
            quotas: run
                .plan
                .quotas
                .iter()
                .map(|quota| (quota.key, quota.count))
                .collect(),
            candidates: run.candidates,
            retained: run.retained,
            ids: run.shuffled_seeds,
            estimated_draws: run.plan.estimated_draws,
            last_fill_at: run.last_fill_at,
            method: run.plan.forecast.method,
        }
    }
}

impl From<crate::reels::Run> for ComparisonRun {
    fn from(run: crate::reels::Run) -> Self {
        Self {
            keys: run.keys,
            quotas: run
                .plan
                .quotas
                .into_iter()
                .map(|quota| (quota.key, quota.count))
                .collect(),
            candidates: run.candidates,
            retained: run.retained,
            ids: run.shuffled_seeds,
            estimated_draws: run.plan.estimated_draws,
            last_fill_at: run.last_fill_at,
            method: run.plan.forecast.method,
        }
    }
}

pub struct ComparisonPopulation {
    /// A missing quota has effective size zero but is outside this run's plan.
    pub quotas: Vec<Option<u32>>,
    pub candidates: Metrics,
    pub retained: Metrics,
    pub deficits: Vec<u32>,
    pub estimated_draws: BigUint,
    pub last_fill_at: Option<u32>,
    pub method: ForecastMethod,
}

impl ComparisonRun {
    fn aligned(mut self, keys: &[PayoutKey]) -> ComparisonPopulation {
        let indices: BTreeMap<_, _> = self
            .keys
            .into_iter()
            .enumerate()
            .map(|(i, key)| (key, i))
            .collect();
        let align = |counts: &[u32]| {
            keys.iter()
                .map(|key| indices.get(key).map_or(0, |&index| counts[index]))
                .collect()
        };
        self.candidates.counts = align(&self.candidates.counts);
        self.retained.counts = align(&self.retained.counts);
        let quotas: Vec<_> = keys
            .iter()
            .map(|key| self.quotas.get(key).copied())
            .collect();
        let deficits = quotas
            .iter()
            .zip(&self.retained.counts)
            .map(|(quota, &retained)| quota.unwrap_or_default().saturating_sub(retained))
            .collect();
        ComparisonPopulation {
            quotas,
            candidates: self.candidates,
            retained: self.retained,
            deficits,
            estimated_draws: self.estimated_draws,
            last_fill_at: self.last_fill_at,
            method: self.method,
        }
    }
}

pub struct RunComparison {
    pub keys: Vec<PayoutKey>,
    pub active: ComparisonPopulation,
    pub baseline: ComparisonPopulation,
    pub shared_seeds: usize,
    pub shared_percent: Option<Fraction>,
    pub candidate_rtp_delta: Option<SignedFraction>,
    pub retained_rtp_delta: Option<SignedFraction>,
}

pub fn compare(active: ComparisonRun, baseline: ComparisonRun) -> RunComparison {
    let keys: Vec<_> = active
        .keys
        .iter()
        .chain(&baseline.keys)
        .copied()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let baseline_ids: HashSet<_> = baseline.ids.iter().copied().collect();
    let shared_seeds = active
        .ids
        .iter()
        .filter(|id| baseline_ids.contains(id))
        .count();
    let shared_percent = (!active.ids.is_empty())
        .then(|| Fraction::reduced((100 * shared_seeds).into(), active.ids.len().into()));
    let candidate_rtp_delta = rtp_delta(&active.candidates, &baseline.candidates);
    let retained_rtp_delta = rtp_delta(&active.retained, &baseline.retained);
    RunComparison {
        active: active.aligned(&keys),
        baseline: baseline.aligned(&keys),
        keys,
        shared_seeds,
        shared_percent,
        candidate_rtp_delta,
        retained_rtp_delta,
    }
}

fn rtp_delta(active: &Metrics, baseline: &Metrics) -> Option<SignedFraction> {
    let a = active.rtp_percent.as_ref()?;
    let b = baseline.rtp_percent.as_ref()?;
    // RTP's numerator fits the raw payout total. Its denominator is at most
    // 64 stakes times 500,000 draws. The result uses i128 and u64 cross-products.
    let an = i128::try_from(a.numerator()).expect("bounded comparison payout");
    let bn = i128::try_from(b.numerator()).expect("bounded comparison payout");
    let ad = u64::try_from(a.denominator()).expect("bounded comparison stake");
    let bd = u64::try_from(b.denominator()).expect("bounded comparison stake");
    Some(SignedFraction::new(
        an * i128::from(bd) - bn * i128::from(ad),
        ad * bd,
    ))
}
