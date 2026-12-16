use super::{Discovery, Error, Generation, Outcome, is_zero, sampling::pick_seed};
use crate::{
    Amount,
    feasibility::{CoverageScope, DiversityMinima, PayoutStatus, Share},
    stream::Seed,
};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bucket {
    pub payout: Amount,
    pub probability: Share,
    pub conditional_share: Option<Share>,
    pub missing_status: Option<PayoutStatus>,
    pub diversity: DiversityMinima,
    pub outcomes: Vec<Outcome>,
}

impl Bucket {
    pub fn probability_per_outcome(&self) -> Option<Share> {
        self.conditional_share
            .as_ref()
            .map(|conditional| &self.probability * conditional)
    }
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiversityShortfall {
    pub scope: CoverageScope,
    pub lower: Amount,
    pub upper: Amount,
    pub required: DiversityMinima,
    pub actual: DiversityMinima,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pool {
    run_hash: String,
    plan_hash: String,
    searched: u32,
    #[serde(skip_serializing_if = "is_zero")]
    unclassified_attempts: u32,
    seed_budget: u32,
    buckets: Vec<Bucket>,
    missing_probability: Share,
    assigned_hit_rate: Share,
    assigned_rtp: Share,
    shortfalls: Vec<DiversityShortfall>,
}

impl Pool {
    pub fn buckets(&self) -> &[Bucket] {
        &self.buckets
    }

    pub fn unclassified_attempts(&self) -> u32 {
        self.unclassified_attempts
    }

    pub fn missing_probability(&self) -> &Share {
        &self.missing_probability
    }

    pub fn assigned_hit_rate(&self) -> &Share {
        &self.assigned_hit_rate
    }

    pub fn assigned_rtp(&self) -> &Share {
        &self.assigned_rtp
    }

    pub fn shortfalls(&self) -> &[DiversityShortfall] {
        &self.shortfalls
    }

    pub fn is_complete(&self) -> bool {
        self.missing_probability.is_zero() && self.shortfalls.is_empty()
    }
}

impl Generation<'_> {
    pub fn build_pool(&self, discovery: &Discovery) -> Result<Pool, Error> {
        self.check_discovery(discovery)?;
        let mut by_payout: BTreeMap<Amount, Vec<Outcome>> = BTreeMap::new();
        for outcome in discovery.outcomes() {
            by_payout
                .entry(outcome.payout)
                .or_default()
                .push(outcome.clone());
        }
        let searched = discovery.searched();
        let seed_budget = self.settings.seed_budget;
        let missing = if searched == seed_budget {
            PayoutStatus::Exhausted
        } else {
            PayoutStatus::Unsearched
        };
        let mut pool = Pool {
            run_hash: self.run_hash.clone(),
            plan_hash: self.plan_hash.clone(),
            searched,
            unclassified_attempts: discovery.unclassified_attempts(),
            seed_budget,
            buckets: Vec::new(),
            missing_probability: share(0, 1),
            assigned_hit_rate: share(0, 1),
            assigned_rtp: share(0, 1),
            shortfalls: Vec::new(),
        };
        for key in self.allocation.exacts() {
            let outcomes = by_payout.remove(&key.payout).unwrap_or_default();
            let diversity = count_diversity(outcomes.iter());
            pool.check_minima(
                CoverageScope::Exact,
                (key.payout, key.payout),
                key.minima,
                diversity,
            );
            if key.probability.is_zero() {
                continue;
            }
            let (conditional_share, missing_status) = if outcomes.is_empty() {
                pool.missing_probability = &pool.missing_probability + &key.probability;
                (None, Some(missing))
            } else {
                if key.payout.0 > 0 {
                    pool.assigned_hit_rate = &pool.assigned_hit_rate + &key.probability;
                }
                let contribution = &key.probability * &share(key.payout.0, 1_000_000);
                pool.assigned_rtp = &pool.assigned_rtp + &contribution;
                (Some(share(1, diversity.distinct_seeds)), None)
            };
            pool.buckets.push(Bucket {
                payout: key.payout,
                probability: key.probability.clone(),
                conditional_share,
                missing_status,
                diversity,
                outcomes,
            });
        }

        for range in self.allocation.ranges() {
            let target = range.target();
            let bounds = (target.lower, target.upper);
            let first = pool
                .buckets
                .partition_point(|bucket| bucket.payout < bounds.0);
            let last = pool
                .buckets
                .partition_point(|bucket| bucket.payout <= bounds.1);
            let buckets = &pool.buckets[first..last];
            let remainder = count_diversity(
                buckets
                    .iter()
                    .filter(|bucket| range.allocated_keys().binary_search(&bucket.payout).is_ok())
                    .flat_map(|bucket| &bucket.outcomes),
            );
            let whole = count_diversity(buckets.iter().flat_map(|bucket| &bucket.outcomes));
            pool.check_minima(CoverageScope::Remainder, bounds, target.minima, remainder);
            pool.check_minima(
                CoverageScope::WholeRange,
                bounds,
                target.range_minima,
                whole,
            );
        }
        Ok(pool)
    }

    /// Each play supplies fresh entropy. Two separate hash domains select the
    /// payout key and its uniform conditional outcome. Missing mass blocks
    /// sampling. Diversity shortfalls remain available for readiness policy.
    pub fn sample<'pool>(&self, pool: &'pool Pool, entropy: Seed) -> Result<&'pool Outcome, Error> {
        self.check_run(&pool.run_hash)?;
        if !pool.missing_probability.is_zero() {
            return Err(Error::IncompleteCoverage);
        }
        let bucket = &pool.buckets[self.weights.pick_key(entropy)?];
        Ok(&bucket.outcomes[pick_seed(entropy, bucket.outcomes.len())?])
    }
}

impl Pool {
    fn check_minima(
        &mut self,
        scope: CoverageScope,
        (lower, upper): (Amount, Amount),
        required: DiversityMinima,
        actual: DiversityMinima,
    ) {
        if actual.distinct_seeds < required.distinct_seeds
            || actual.grids < required.grids
            || actual.patterns < required.patterns
            || actual.experiences < required.experiences
        {
            self.shortfalls.push(DiversityShortfall {
                scope,
                lower,
                upper,
                required,
                actual,
            });
        }
    }
}

fn share(numerator: u64, denominator: u64) -> Share {
    Share::new(numerator, denominator).expect("nonzero pool denominator")
}

fn count_diversity<'a>(outcomes: impl Iterator<Item = &'a Outcome>) -> DiversityMinima {
    let mut seeds = 0;
    let mut grids = BTreeSet::new();
    let mut patterns = BTreeSet::new();
    let mut experiences = BTreeSet::new();
    for outcome in outcomes {
        seeds += 1;
        grids.insert(&outcome.grid_hash);
        patterns.insert(&outcome.pattern_hash);
        experiences.insert(&outcome.experience_hash);
    }
    DiversityMinima {
        distinct_seeds: seeds,
        grids: grids.len() as u64,
        patterns: patterns.len() as u64,
        experiences: experiences.len() as u64,
    }
}
