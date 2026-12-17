use super::Outcome;
use crate::{
    Amount,
    feasibility::{DiversityMinima, FrozenAllocation, Share},
};
use serde::{Deserialize, Serialize};
use std::{
    cmp::{Ordering, Reverse},
    collections::{BTreeMap, BTreeSet, BinaryHeap},
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RetentionPolicy {
    /// Retain every matching outcome until `max_retained` is exceeded, then
    /// abort with `Error::RetentionLimit`. Used for legacy v1 inputs and
    /// historical archives that omit `retentionPolicy`.
    #[default]
    GlobalLimit,
    /// Derive deterministic per-bucket retention caps from the frozen
    /// allocation and `max_retained`. Discard additional hits to saturated
    /// buckets without aborting, and allow early completion once every bucket
    /// is saturated and all exact, remainder, and whole-range minima are met.
    PerBucket,
}

impl RetentionPolicy {
    pub fn is_global_limit(&self) -> bool {
        matches!(self, Self::GlobalLimit)
    }
}

#[derive(Clone, Debug)]
struct BucketRule {
    payout: Amount,
    cap: u32,
    floor: u32,
    exact_minima: DiversityMinima,
    /// `(range_index, is_in_remainder)` memberships for this payout.
    ranges: Vec<(usize, bool)>,
}

#[derive(Clone, Debug)]
struct RangeRule {
    remainder_minima: DiversityMinima,
    whole_minima: DiversityMinima,
}

#[derive(Clone, Debug)]
pub(super) struct RetentionPlan {
    max_retained: u32,
    has_zero_key_minima: bool,
    buckets: Vec<BucketRule>,
    ranges: Vec<RangeRule>,
}

impl RetentionPlan {
    pub(super) fn new(allocation: &FrozenAllocation, max_retained: u32) -> Self {
        let has_zero_key_minima = allocation
            .exacts()
            .iter()
            .any(|key| key.probability.is_zero() && key.minima != DiversityMinima::default());
        let positive: Vec<_> = allocation
            .exacts()
            .iter()
            .filter(|key| !key.probability.is_zero())
            .collect();
        let weights: Vec<u128> = positive
            .iter()
            .map(|key| sqrt_weight(&key.probability))
            .collect();
        let mut raw_floors: Vec<u32> = positive
            .iter()
            .map(|key| required_seeds(key.minima).max(1))
            .collect();
        let mut bucket_ranges: Vec<Vec<(usize, bool)>> = vec![Vec::new(); positive.len()];
        let mut ranges = Vec::with_capacity(allocation.ranges().len());

        for (range_idx, range) in allocation.ranges().iter().enumerate() {
            let target = range.target();
            let mut rem_indices = Vec::new();
            let mut whole_indices = Vec::new();
            for (bucket_idx, key) in positive.iter().enumerate() {
                let in_whole = target.lower <= key.payout && key.payout <= target.upper;
                let in_remainder = range.allocated_keys().binary_search(&key.payout).is_ok();
                if in_whole || in_remainder {
                    bucket_ranges[bucket_idx].push((range_idx, in_remainder));
                }
                if in_remainder {
                    rem_indices.push(bucket_idx);
                }
                if in_whole {
                    whole_indices.push(bucket_idx);
                }
            }
            top_up_floors(
                &mut raw_floors,
                &weights,
                &rem_indices,
                required_seeds(target.minima),
            );
            top_up_floors(
                &mut raw_floors,
                &weights,
                &whole_indices,
                required_seeds(target.range_minima),
            );
            ranges.push(RangeRule {
                remainder_minima: target.minima,
                whole_minima: target.range_minima,
            });
        }

        let caps = compute_caps(&raw_floors, &weights, max_retained);
        let buckets = positive
            .into_iter()
            .enumerate()
            .map(|(index, key)| BucketRule {
                payout: key.payout,
                cap: caps[index],
                floor: raw_floors[index].min(caps[index]),
                exact_minima: key.minima,
                ranges: std::mem::take(&mut bucket_ranges[index]),
            })
            .collect();

        Self {
            max_retained,
            has_zero_key_minima,
            buckets,
            ranges,
        }
    }

    pub(super) fn cap(&self, bucket: usize) -> u32 {
        self.buckets[bucket].cap
    }

    pub(super) fn caps_by_payout(&self) -> BTreeMap<Amount, u32> {
        self.buckets
            .iter()
            .map(|bucket| (bucket.payout, bucket.cap))
            .collect()
    }
}

#[derive(Clone, Debug)]
struct DiversityCounters {
    required: DiversityMinima,
    seeds: u64,
    grids: Option<BTreeSet<String>>,
    patterns: Option<BTreeSet<String>>,
    experiences: Option<BTreeSet<String>>,
    satisfied: bool,
}

impl DiversityCounters {
    fn new(required: DiversityMinima) -> Self {
        let satisfied = required == DiversityMinima::default();
        Self {
            required,
            seeds: 0,
            grids: (required.grids > 0).then(BTreeSet::new),
            patterns: (required.patterns > 0).then(BTreeSet::new),
            experiences: (required.experiences > 0).then(BTreeSet::new),
            satisfied,
        }
    }

    fn observe(&mut self, outcome: &Outcome) {
        if self.satisfied {
            return;
        }
        self.seeds += 1;
        if let Some(grids) = &mut self.grids {
            grids.insert(outcome.grid_hash.clone());
        }
        if let Some(patterns) = &mut self.patterns {
            patterns.insert(outcome.pattern_hash.clone());
        }
        if let Some(experiences) = &mut self.experiences {
            experiences.insert(outcome.experience_hash.clone());
        }
        let grids_ok = self
            .grids
            .as_ref()
            .is_none_or(|set| set.len() as u64 >= self.required.grids);
        let patterns_ok = self
            .patterns
            .as_ref()
            .is_none_or(|set| set.len() as u64 >= self.required.patterns);
        let experiences_ok = self
            .experiences
            .as_ref()
            .is_none_or(|set| set.len() as u64 >= self.required.experiences);
        if self.seeds >= self.required.distinct_seeds && grids_ok && patterns_ok && experiences_ok {
            self.satisfied = true;
            self.grids = None;
            self.patterns = None;
            self.experiences = None;
        }
    }
}

#[derive(Clone, Debug)]
pub(super) struct RetentionTracker {
    counts: Vec<u32>,
    reserved_total: u32,
    exact_diversity: Vec<DiversityCounters>,
    remainder_diversity: Vec<DiversityCounters>,
    whole_diversity: Vec<DiversityCounters>,
}

impl RetentionTracker {
    pub(super) fn new(plan: &RetentionPlan) -> Self {
        let reserved_total: u32 = plan.buckets.iter().map(|bucket| bucket.floor).sum();
        Self {
            counts: vec![0; plan.buckets.len()],
            reserved_total,
            exact_diversity: plan
                .buckets
                .iter()
                .map(|bucket| DiversityCounters::new(bucket.exact_minima))
                .collect(),
            remainder_diversity: plan
                .ranges
                .iter()
                .map(|range| DiversityCounters::new(range.remainder_minima))
                .collect(),
            whole_diversity: plan
                .ranges
                .iter()
                .map(|range| DiversityCounters::new(range.whole_minima))
                .collect(),
        }
    }

    fn needs_diversity(&self, plan: &RetentionPlan, bucket: usize) -> bool {
        if !self.exact_diversity[bucket].satisfied {
            return true;
        }
        plan.buckets[bucket]
            .ranges
            .iter()
            .any(|&(range_idx, is_remainder)| {
                !self.whole_diversity[range_idx].satisfied
                    || (is_remainder && !self.remainder_diversity[range_idx].satisfied)
            })
    }

    pub(super) fn is_bucket_saturated(&self, plan: &RetentionPlan, bucket: usize) -> bool {
        let count = self.counts[bucket];
        let rule = &plan.buckets[bucket];
        if count < rule.floor {
            return false;
        }
        if self.reserved_total >= plan.max_retained {
            return true;
        }
        if count < rule.cap {
            return false;
        }
        !self.needs_diversity(plan, bucket)
    }

    pub(super) fn can_retain(&self, plan: &RetentionPlan, bucket: usize) -> bool {
        !self.is_bucket_saturated(plan, bucket)
    }

    pub(super) fn record(&mut self, plan: &RetentionPlan, bucket: usize, outcome: &Outcome) {
        let previous = self.counts[bucket];
        self.counts[bucket] = previous + 1;
        if previous >= plan.buckets[bucket].floor {
            self.reserved_total += 1;
        }
        self.exact_diversity[bucket].observe(outcome);
        for &(range_idx, is_remainder) in &plan.buckets[bucket].ranges {
            self.whole_diversity[range_idx].observe(outcome);
            if is_remainder {
                self.remainder_diversity[range_idx].observe(outcome);
            }
        }
    }

    pub(super) fn is_all_saturated(&self, plan: &RetentionPlan) -> bool {
        if plan.has_zero_key_minima || plan.buckets.is_empty() {
            return false;
        }
        (0..plan.buckets.len())
            .all(|bucket| self.counts[bucket] > 0 && self.is_bucket_saturated(plan, bucket))
            && self.exact_diversity.iter().all(|counter| counter.satisfied)
            && self
                .remainder_diversity
                .iter()
                .all(|counter| counter.satisfied)
            && self.whole_diversity.iter().all(|counter| counter.satisfied)
    }
}

fn required_seeds(minima: DiversityMinima) -> u32 {
    let required = minima
        .distinct_seeds
        .max(minima.grids)
        .max(minima.patterns)
        .max(minima.experiences);
    u32::try_from(required).unwrap_or(u32::MAX)
}

fn sqrt_weight(probability: &Share) -> u128 {
    // Scale probability by 2^128 before integer square root for a deterministic,
    // float-free sublinear weight in [1, 2^64].
    let scaled = (probability.numerator() << 128u32) / probability.denominator();
    let root = scaled.sqrt();
    let weight: u128 = root
        .try_into()
        .expect("sqrt(probability * 2^128) <= 2^64 fits in u128");
    weight.max(1)
}

fn top_up_floors(floors: &mut [u32], weights: &[u128], indices: &[usize], required: u32) {
    if indices.is_empty() || required == 0 {
        return;
    }
    let current: u64 = indices.iter().map(|&idx| u64::from(floors[idx])).sum();
    if u64::from(required) <= current {
        return;
    }
    let deficit = (u64::from(required) - current).min(u64::from(super::MAX_RETAINED_SEEDS)) as u32;
    let subset_weights: Vec<u128> = indices.iter().map(|&idx| weights[idx]).collect();
    let added = apportion_sainte_lague(&subset_weights, None, deficit);
    for (&idx, extra) in indices.iter().zip(added) {
        floors[idx] = floors[idx].saturating_add(extra);
    }
}

fn compute_caps(raw_floors: &[u32], weights: &[u128], max_retained: u32) -> Vec<u32> {
    let count = weights.len();
    let mut caps = vec![0u32; count];
    if count == 0 || max_retained == 0 {
        return caps;
    }
    let mut remaining = max_retained;

    // Stage 1: guarantee at least one slot per positive bucket (coverage).
    if remaining >= count as u32 {
        caps.fill(1);
        remaining -= count as u32;
    } else {
        let mut order: Vec<usize> = (0..count).collect();
        order.sort_by(|&a, &b| weights[b].cmp(&weights[a]).then_with(|| a.cmp(&b)));
        for &idx in order.iter().take(remaining as usize) {
            caps[idx] = 1;
        }
        return caps;
    }

    // Stage 2: satisfy mandatory diversity floors across buckets.
    let extras: Vec<u32> = raw_floors
        .iter()
        .zip(&caps)
        .map(|(&floor, &cap)| floor.saturating_sub(cap))
        .collect();
    let total_extra: u64 = extras.iter().map(|&extra| u64::from(extra)).sum();
    if u64::from(remaining) >= total_extra {
        for (cap, extra) in caps.iter_mut().zip(extras) {
            *cap += extra;
        }
        remaining -= total_extra as u32;
    } else if remaining > 0 {
        let floor_weights: Vec<u128> = extras.iter().map(|&extra| u128::from(extra)).collect();
        let added = apportion_sainte_lague(&floor_weights, Some(&extras), remaining);
        for (cap, extra) in caps.iter_mut().zip(added) {
            *cap += extra;
        }
        return caps;
    }

    // Stage 3: allocate remaining capacity sublinearly by sqrt(probability).
    if remaining > 0 {
        let surplus = apportion_sainte_lague(weights, None, remaining);
        for (cap, extra) in caps.iter_mut().zip(surplus) {
            *cap += extra;
        }
    }
    caps
}

#[derive(Clone, Copy, Eq, PartialEq)]
struct SeatPriority {
    weight: u128,
    divisor: u128,
    index: usize,
}

impl Ord for SeatPriority {
    fn cmp(&self, other: &Self) -> Ordering {
        // Exact rational comparison: self.weight / self.divisor vs other.weight / other.divisor.
        // weight <= 2^64 and divisor <= 2 * u32::MAX + 1 < 2^34, so products fit in u128.
        let lhs = self.weight * other.divisor;
        let rhs = other.weight * self.divisor;
        lhs.cmp(&rhs)
            .then_with(|| Reverse(self.index).cmp(&Reverse(other.index)))
    }
}

impl PartialOrd for SeatPriority {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// House-monotone Sainte-Laguë (Webster) apportionment using exact `u128`
/// cross-multiplication. Tie-breaks deterministically by smallest bucket index.
fn apportion_sainte_lague(weights: &[u128], limits: Option<&[u32]>, seats: u32) -> Vec<u32> {
    let mut allocated = vec![0u32; weights.len()];
    if seats == 0 || weights.is_empty() {
        return allocated;
    }
    let mut heap = BinaryHeap::with_capacity(weights.len());
    for (index, &weight) in weights.iter().enumerate() {
        if weight == 0 {
            continue;
        }
        if limits.is_some_and(|cap| cap[index] == 0) {
            continue;
        }
        heap.push(SeatPriority {
            weight,
            divisor: 1,
            index,
        });
    }
    for _ in 0..seats {
        let Some(mut best) = heap.pop() else {
            break;
        };
        allocated[best.index] += 1;
        let at_limit = limits.is_some_and(|cap| allocated[best.index] >= cap[best.index]);
        if !at_limit {
            best.divisor = 2 * u128::from(allocated[best.index]) + 1;
            heap.push(best);
        }
    }
    allocated
}

#[cfg(test)]
mod tests {
    use super::*;

    fn share(numerator: u64, denominator: u64) -> Share {
        Share::new(numerator, denominator).unwrap()
    }

    #[test]
    fn sqrt_weights_prevent_common_payouts_from_starving_rare_tiers() {
        let weights = [sqrt_weight(&share(999, 1000)), sqrt_weight(&share(1, 1000))];
        let caps = compute_caps(&[1, 1], &weights, 1_000);
        assert_eq!(caps.iter().sum::<u32>(), 1_000);
        // Under linear weighting the rare bucket would get 1 seed; sqrt gives ~31.
        assert!(caps[1] >= 25 && caps[1] <= 40, "rare cap was {}", caps[1]);
        assert_eq!(caps[0] + caps[1], 1_000);
    }

    #[test]
    fn cap_allocation_is_house_monotone_across_max_retained() {
        let weights = [
            sqrt_weight(&share(6500, 10_000)),
            sqrt_weight(&share(1500, 10_000)),
            sqrt_weight(&share(1700, 10_000)),
            sqrt_weight(&share(250, 10_000)),
            sqrt_weight(&share(45, 10_000)),
            sqrt_weight(&share(5, 10_000)),
        ];
        let floors = [1, 2, 1, 5, 3, 4];
        let mut previous = compute_caps(&floors, &weights, 0);
        for max_retained in 1..=200 {
            let current = compute_caps(&floors, &weights, max_retained);
            assert_eq!(current.iter().sum::<u32>(), max_retained);
            for (prev, curr) in previous.iter().zip(&current) {
                assert!(
                    curr >= prev,
                    "monotonicity violated at max_retained={max_retained}: {previous:?} -> {current:?}"
                );
            }
            if max_retained >= floors.iter().sum::<u32>() {
                for (&cap, &floor) in current.iter().zip(&floors) {
                    assert!(cap >= floor);
                }
            }
            previous = current;
        }
    }

    #[test]
    fn extreme_probability_weights_fit_without_overflow() {
        let one = sqrt_weight(&share(1, 1));
        assert_eq!(one, 1u128 << 64);
        let tiny = sqrt_weight(&share(1, 1_000_000_000_000));
        assert!(tiny >= 1);
        let caps = compute_caps(&[1, 1], &[one, tiny], 10_000);
        assert_eq!(caps.iter().sum::<u32>(), 10_000);
        assert!(caps[1] >= 1);
    }
}
