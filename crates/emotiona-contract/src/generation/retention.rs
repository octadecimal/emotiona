use super::Error;
use crate::{
    Amount,
    feasibility::{DiversityMinima, FrozenAllocation, Share},
};
use serde::{Deserialize, Serialize};
use std::{
    cmp::{Ordering, Reverse},
    collections::{BTreeMap, BinaryHeap},
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RetentionPolicy {
    /// Retain every matching outcome until `max_retained` is exceeded, then
    /// abort with `Error::RetentionLimit`. Used for legacy v1 inputs and
    /// historical archives that omit `retentionPolicy`.
    #[default]
    GlobalLimit,
    /// Derive deterministic hard per-bucket retention caps from the frozen
    /// allocation and `max_retained`. Each bucket keeps exactly its earliest
    /// `cap` matches, discarding additional hits without aborting, and the run
    /// stops early once every positive bucket has reached its cap.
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
}

#[derive(Clone, Debug)]
pub(super) struct RetentionPlan {
    buckets: Vec<BucketRule>,
}

impl RetentionPlan {
    pub(super) fn new(allocation: &FrozenAllocation, max_retained: u32) -> Result<Self, Error> {
        let positive: Vec<_> = allocation
            .exacts()
            .iter()
            .filter(|key| !key.probability.is_zero())
            .collect();
        if positive.is_empty() || u64::from(max_retained) < positive.len() as u64 {
            return Err(Error::RetentionLimit);
        }
        let weights: Vec<u128> = positive
            .iter()
            .map(|key| sqrt_weight(&key.probability))
            .collect();
        let mut raw_floors = Vec::with_capacity(positive.len());
        let mut total_floors = 0u64;
        for key in &positive {
            let floor = required_seeds_u64(key.minima).max(1);
            total_floors = total_floors.saturating_add(floor);
            if total_floors > u64::from(max_retained) {
                return Err(Error::RetentionLimit);
            }
            raw_floors.push(floor as u32);
        }

        for range in allocation.ranges() {
            let target = range.target();
            let mut rem_indices = Vec::new();
            let mut whole_indices = Vec::new();
            for (bucket_idx, key) in positive.iter().enumerate() {
                if range.allocated_keys().binary_search(&key.payout).is_ok() {
                    rem_indices.push(bucket_idx);
                }
                if target.lower <= key.payout && key.payout <= target.upper {
                    whole_indices.push(bucket_idx);
                }
            }
            top_up_floors(
                &mut raw_floors,
                &mut total_floors,
                max_retained,
                &weights,
                &rem_indices,
                required_seeds_u64(target.minima),
            )?;
            top_up_floors(
                &mut raw_floors,
                &mut total_floors,
                max_retained,
                &weights,
                &whole_indices,
                required_seeds_u64(target.range_minima),
            )?;
        }

        let caps = compute_caps(&raw_floors, &weights, max_retained);
        let buckets = positive
            .into_iter()
            .zip(caps)
            .map(|(key, cap)| BucketRule {
                payout: key.payout,
                cap,
            })
            .collect();

        Ok(Self { buckets })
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
pub(super) struct RetentionTracker {
    counts: Vec<u32>,
    saturated_buckets: usize,
}

impl RetentionTracker {
    pub(super) fn new(plan: &RetentionPlan) -> Self {
        Self {
            counts: vec![0; plan.buckets.len()],
            saturated_buckets: 0,
        }
    }

    pub(super) fn is_bucket_saturated(&self, plan: &RetentionPlan, bucket: usize) -> bool {
        self.counts[bucket] >= plan.buckets[bucket].cap
    }

    pub(super) fn can_retain(&self, plan: &RetentionPlan, bucket: usize) -> bool {
        self.counts[bucket] < plan.buckets[bucket].cap
    }

    pub(super) fn record(&mut self, plan: &RetentionPlan, bucket: usize) {
        let next = self.counts[bucket] + 1;
        self.counts[bucket] = next;
        if next == plan.buckets[bucket].cap {
            self.saturated_buckets += 1;
        }
    }

    pub(super) fn is_all_saturated(&self, plan: &RetentionPlan) -> bool {
        !plan.buckets.is_empty() && self.saturated_buckets == plan.buckets.len()
    }
}

fn required_seeds_u64(minima: DiversityMinima) -> u64 {
    minima
        .distinct_seeds
        .max(minima.grids)
        .max(minima.patterns)
        .max(minima.experiences)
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

fn top_up_floors(
    floors: &mut [u32],
    total_floors: &mut u64,
    max_retained: u32,
    weights: &[u128],
    indices: &[usize],
    required: u64,
) -> Result<(), Error> {
    if indices.is_empty() || required == 0 {
        return Ok(());
    }
    let current: u64 = indices.iter().map(|&idx| u64::from(floors[idx])).sum();
    if required <= current {
        return Ok(());
    }
    let deficit = required - current;
    let next_total = total_floors.saturating_add(deficit);
    if next_total > u64::from(max_retained) {
        return Err(Error::RetentionLimit);
    }
    let subset_weights: Vec<u128> = indices.iter().map(|&idx| weights[idx]).collect();
    let added = apportion_sainte_lague(&subset_weights, deficit as u32);
    for (&idx, extra) in indices.iter().zip(added) {
        floors[idx] += extra;
    }
    *total_floors = next_total;
    Ok(())
}

fn compute_caps(floors: &[u32], weights: &[u128], max_retained: u32) -> Vec<u32> {
    let mut caps = floors.to_vec();
    let floor_total: u32 = floors.iter().sum();
    let remaining = max_retained.saturating_sub(floor_total);
    // Allocate remaining capacity sublinearly by sqrt(probability).
    if remaining > 0 {
        let surplus = apportion_sainte_lague(weights, remaining);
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
fn apportion_sainte_lague(weights: &[u128], seats: u32) -> Vec<u32> {
    let mut allocated = vec![0u32; weights.len()];
    if seats == 0 || weights.is_empty() {
        return allocated;
    }
    let mut heap = BinaryHeap::with_capacity(weights.len());
    for (index, &weight) in weights.iter().enumerate() {
        if weight == 0 {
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
        best.divisor = 2 * u128::from(allocated[best.index]) + 1;
        heap.push(best);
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
        let floor_sum: u32 = floors.iter().sum();
        let mut previous = compute_caps(&floors, &weights, floor_sum);
        assert_eq!(previous, floors);
        for max_retained in (floor_sum + 1)..=200 {
            let current = compute_caps(&floors, &weights, max_retained);
            assert_eq!(current.iter().sum::<u32>(), max_retained);
            for (prev, curr) in previous.iter().zip(&current) {
                assert!(
                    curr >= prev,
                    "monotonicity violated at max_retained={max_retained}: {previous:?} -> {current:?}"
                );
            }
            for (&cap, &floor) in current.iter().zip(&floors) {
                assert!(cap >= floor);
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
