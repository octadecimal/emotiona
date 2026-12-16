//! Resolve a v1 Lines target ledger into exact, replay-compatible payout weights.
mod exact;
mod support;

pub use exact::Share;
pub use support::{
    MAX_SEARCH_SEEDS, NaturalSupport, PayoutStatus, SnapshotIdentity, SupportError,
    SupportEvidence, inspect_support,
};

use crate::{Amount, resolution::ResolvedSnapshot};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

const MAX_TARGET_BUCKETS: usize = 256;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct DiversityMinima {
    pub distinct_seeds: u64,
    pub grids: u64,
    pub patterns: u64,
    pub experiences: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExactTarget {
    pub payout: Amount,
    pub probability: Share,
    #[serde(default)]
    pub minima: DiversityMinima,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RangeTarget {
    pub lower: Amount,
    /// Inclusive. The editor subtracts one unit from an exclusive upper endpoint.
    pub upper: Amount,
    /// Unconditional mass remaining after the range's explicit exact payouts.
    pub probability: Share,
    /// Conditional mean of the remainder, in original wager multiples.
    pub mean: Option<Share>,
    #[serde(default)]
    pub minima: DiversityMinima,
    #[serde(default)]
    pub range_minima: DiversityMinima,
}

/// The evaluated ledger. Exact leaves (including zero-share carve-outs) and
/// range remainders are disjoint and contain unconditional mass.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlanInput {
    pub cap: Amount,
    pub hit_rate: Option<Share>,
    /// Target expected return in wager multiples (0.96 represents 96% RTP).
    pub rtp: Option<Share>,
    pub exacts: Vec<ExactTarget>,
    pub ranges: Vec<RangeTarget>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(
    tag = "code",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum Blocker {
    StaleEvidence,
    InvalidCap,
    TooManyBuckets {
        limit: usize,
    },
    InvalidExact {
        payout: Amount,
    },
    InvalidRange {
        lower: Amount,
        upper: Amount,
    },
    ProbabilityTotal {
        actual: Share,
    },
    HitRateConflict {
        requested: Share,
        actual: Share,
    },
    ImpossiblePayout {
        payout: Amount,
    },
    EmptyRange {
        lower: Amount,
        upper: Amount,
    },
    RangeMeanOutsideBounds {
        lower: Amount,
        requested: Share,
        minimum: Share,
        maximum: Share,
    },
    RtpOutsideBounds {
        requested: Share,
        minimum: Share,
        maximum: Share,
    },
    RangeNeedsEvidence {
        lower: Amount,
        upper: Amount,
        status: PayoutStatus,
    },
    RtpNeedsEvidence {
        requested: Share,
        minimum: Share,
        maximum: Share,
        status: PayoutStatus,
    },
    ImpossibleDiversity {
        lower: Amount,
        upper: Amount,
        required: DiversityMinima,
        stop_count_upper_bound: u64,
    },
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyEvidence {
    pub payout: Amount,
    pub reachability: PayoutStatus,
    pub replayed_seeds: usize,
}

/// Coverage observations are for discovery. Pool verification still has to
/// prove odds, replay and mandatory diversity against the actual retained pool.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverageGap {
    pub lower: Amount,
    pub upper: Amount,
    pub required_seeds: u64,
    pub replayed_seeds: u64,
    pub status: PayoutStatus,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Assessment {
    pub blockers: Vec<Blocker>,
    pub keys: Vec<KeyEvidence>,
    pub coverage_gaps: Vec<CoverageGap>,
    pub export: ExportStatus,
    pub allocation: Option<FrozenAllocation>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ExportStatus {
    Blocked,
    RequiresPoolVerification,
}

/// An owned immutable handoff. Generation uses the positive exact weights and
/// retains all explicit leaves and range-level requirements for verification.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrozenAllocation {
    version: u32,
    identity: SnapshotIdentity,
    exacts: Vec<ExactTarget>,
    ranges: Vec<FrozenRange>,
    hit_rate: Share,
    rtp: Share,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrozenRange {
    target: RangeTarget,
    allocated_keys: Vec<Amount>,
}

impl FrozenRange {
    pub fn target(&self) -> &RangeTarget {
        &self.target
    }

    pub fn allocated_keys(&self) -> &[Amount] {
        &self.allocated_keys
    }
}

impl FrozenAllocation {
    pub fn identity(&self) -> &SnapshotIdentity {
        &self.identity
    }

    pub fn exacts(&self) -> &[ExactTarget] {
        &self.exacts
    }

    pub fn ranges(&self) -> &[FrozenRange] {
        &self.ranges
    }

    pub fn hit_rate(&self) -> &Share {
        &self.hit_rate
    }

    pub fn rtp(&self) -> &Share {
        &self.rtp
    }

    /// A stable plan identity independent of search progress and distinct from
    /// the math hash. The versioned serialization includes all requirements.
    pub fn plan_hash(&self) -> String {
        let mut digest = Sha256::new();
        digest.update(b"emotiona-lines-allocation-v1\0");
        digest.update(serde_json::to_vec(self).expect("allocation uses serializable values"));
        format!("{:x}", digest.finalize())
    }

    pub fn matches(&self, snapshot: &ResolvedSnapshot, cap: Amount) -> bool {
        self.identity == SnapshotIdentity::new(snapshot, cap)
    }
}

impl Assessment {
    fn blocked(blockers: Vec<Blocker>, keys: Vec<KeyEvidence>) -> Self {
        Self {
            blockers,
            keys,
            coverage_gaps: Vec::new(),
            export: ExportStatus::Blocked,
            allocation: None,
        }
    }
}

fn validated_exacts(plan: &PlanInput) -> Result<BTreeMap<Amount, ExactTarget>, Box<Blocker>> {
    if plan.cap.0 == 0 {
        return Err(Box::new(Blocker::InvalidCap));
    }
    if plan.exacts.len().saturating_add(plan.ranges.len()) > MAX_TARGET_BUCKETS {
        return Err(Box::new(Blocker::TooManyBuckets {
            limit: MAX_TARGET_BUCKETS,
        }));
    }
    let mut exacts = BTreeMap::new();
    for exact in &plan.exacts {
        if exact.payout > plan.cap || exacts.insert(exact.payout, exact.clone()).is_some() {
            return Err(Box::new(Blocker::InvalidExact {
                payout: exact.payout,
            }));
        }
    }
    let mut upper = Amount(0);
    for range in &plan.ranges {
        if range.lower <= upper || range.lower > range.upper || range.upper > plan.cap {
            return Err(Box::new(Blocker::InvalidRange {
                lower: range.lower,
                upper: range.upper,
            }));
        }
        upper = range.upper;
    }
    let total = plan
        .exacts
        .iter()
        .map(|exact| &exact.probability)
        .chain(plan.ranges.iter().map(|range| &range.probability))
        .fold(Share::zero(), |sum, share| &sum + share);
    if total != Share::new(1, 1).expect("nonzero denominator") {
        return Err(Box::new(Blocker::ProbabilityTotal { actual: total }));
    }
    Ok(exacts)
}

#[derive(Clone)]
struct ContributionBounds {
    minimum: Share,
    maximum: Share,
}

impl ContributionBounds {
    fn point(point: Share) -> Self {
        Self {
            minimum: point.clone(),
            maximum: point,
        }
    }

    fn for_range(range: &RangeTarget, keys: (Amount, Amount)) -> Self {
        Self {
            minimum: &range.probability * &Share::wager(keys.0),
            maximum: &range.probability * &Share::wager(keys.1),
        }
    }

    fn contains(&self, value: &Share) -> bool {
        self.minimum <= *value && *value <= self.maximum
    }

    fn add(&mut self, other: &Self) {
        self.minimum = &self.minimum + &other.minimum;
        self.maximum = &self.maximum + &other.maximum;
    }
}

struct RangeAllocation<'a> {
    range: &'a RangeTarget,
    possible: ContributionBounds,
    witnessed: Option<(ContributionBounds, (Amount, Amount))>,
}

fn check_diversity(
    evidence: &SupportEvidence,
    lower: Amount,
    upper: Amount,
    excluded: &BTreeSet<Amount>,
    required: DiversityMinima,
    blockers: &mut Vec<Blocker>,
) {
    if let Some(count) = evidence.stop_count(lower, upper, excluded)
        && (required.exceeds_stop_count(count) || (count == 0 && required.distinct_seeds > 0))
    {
        blockers.push(Blocker::ImpossibleDiversity {
            lower,
            upper,
            required,
            stop_count_upper_bound: count,
        });
    }
}

fn assess_range<'a>(
    range: &'a RangeTarget,
    evidence: &SupportEvidence,
    excluded: &BTreeSet<Amount>,
    blockers: &mut Vec<Blocker>,
) -> Option<RangeAllocation<'a>> {
    check_diversity(
        evidence,
        range.lower,
        range.upper,
        excluded,
        range.minima,
        blockers,
    );
    check_diversity(
        evidence,
        range.lower,
        range.upper,
        &BTreeSet::new(),
        range.range_minima,
        blockers,
    );
    let bounds = evidence.bounds(range.lower, range.upper, excluded);
    if bounds.is_none()
        && (!range.probability.is_zero() || range.minima != DiversityMinima::default())
    {
        blockers.push(Blocker::EmptyRange {
            lower: range.lower,
            upper: range.upper,
        });
    }
    if range.probability.is_zero() {
        return None;
    }
    let bounds = bounds?;
    let mut possible = ContributionBounds::for_range(range, bounds);
    let mut witnessed = evidence
        .witnessed_bounds(range.lower, range.upper, excluded)
        .map(|keys| (ContributionBounds::for_range(range, keys), keys));
    if let Some(mean) = &range.mean {
        let contribution = &range.probability * mean;
        if !possible.contains(&contribution) {
            blockers.push(Blocker::RangeMeanOutsideBounds {
                lower: range.lower,
                requested: mean.clone(),
                minimum: Share::wager(bounds.0),
                maximum: Share::wager(bounds.1),
            });
            return None;
        }
        possible = ContributionBounds::point(contribution.clone());
        witnessed = witnessed.and_then(|(bounds, keys)| {
            bounds
                .contains(&contribution)
                .then(|| (ContributionBounds::point(contribution), keys))
        });
    }
    Some(RangeAllocation {
        range,
        possible,
        witnessed,
    })
}

fn key_evidence(evidence: &SupportEvidence, payout: Amount) -> KeyEvidence {
    KeyEvidence {
        payout,
        reachability: evidence.status(payout),
        replayed_seeds: evidence.replayed(payout),
    }
}

fn add_gap(
    evidence: &SupportEvidence,
    gaps: &mut Vec<CoverageGap>,
    scope: (Amount, Amount),
    excluded: &BTreeSet<Amount>,
    required_seeds: u64,
) {
    let (lower, upper) = scope;
    let replayed_seeds = evidence.replay_count(lower, upper, excluded);
    if replayed_seeds < required_seeds {
        gaps.push(CoverageGap {
            lower,
            upper,
            required_seeds,
            replayed_seeds,
            status: evidence.missing_status(),
        });
    }
}

/// Diagnose feasibility without changing any requested mass, contribution or
/// minimum. Unknown explicit keys may be searched. A range remainder needs actual
/// eligible keys from enumeration or replay before it can acquire exact weights.
pub fn assess(
    snapshot: &ResolvedSnapshot,
    plan: &PlanInput,
    evidence: &SupportEvidence,
) -> Assessment {
    let mut exacts = match validated_exacts(plan) {
        Ok(exacts) => exacts,
        Err(error) => return Assessment::blocked(vec![*error], Vec::new()),
    };
    let identity = SnapshotIdentity::new(snapshot, plan.cap);
    if evidence.identity() != &identity {
        return Assessment::blocked(vec![Blocker::StaleEvidence], Vec::new());
    }
    let excluded: BTreeSet<_> = exacts.keys().copied().collect();
    let keys: Vec<_> = excluded
        .iter()
        .map(|&payout| key_evidence(evidence, payout))
        .collect();
    let mut blockers = Vec::new();
    let hit_rate = &Share::new(1, 1).expect("nonzero denominator")
        - &exacts
            .get(&Amount(0))
            .map_or_else(Share::zero, |zero| zero.probability.clone());
    if let Some(requested) = &plan.hit_rate
        && requested != &hit_rate
    {
        blockers.push(Blocker::HitRateConflict {
            requested: requested.clone(),
            actual: hit_rate.clone(),
        });
    }
    let mut exact_rtp = Share::zero();
    for key in &keys {
        let exact = &exacts[&key.payout];
        if key.reachability == PayoutStatus::Impossible
            && (!exact.probability.is_zero() || exact.minima != DiversityMinima::default())
        {
            blockers.push(Blocker::ImpossiblePayout { payout: key.payout });
        }
        check_diversity(
            evidence,
            key.payout,
            key.payout,
            &BTreeSet::new(),
            exact.minima,
            &mut blockers,
        );
        exact_rtp = &exact_rtp + &(&exact.probability * &Share::wager(key.payout));
    }
    let ranges: Vec<_> = plan
        .ranges
        .iter()
        .filter_map(|range| assess_range(range, evidence, &excluded, &mut blockers))
        .collect();
    if !blockers.is_empty() {
        return Assessment::blocked(blockers, keys);
    }
    let mut possible = ContributionBounds::point(exact_rtp.clone());
    let mut witnessed = possible.clone();
    for allocation in &ranges {
        possible.add(&allocation.possible);
        if let Some((contribution, _)) = &allocation.witnessed {
            witnessed.add(contribution);
        } else {
            blockers.push(Blocker::RangeNeedsEvidence {
                lower: allocation.range.lower,
                upper: allocation.range.upper,
                status: evidence.missing_status(),
            });
        }
    }
    let rtp = plan
        .rtp
        .clone()
        .unwrap_or_else(|| witnessed.minimum.clone());
    if plan.rtp.is_some() && !possible.contains(&rtp) {
        blockers.push(Blocker::RtpOutsideBounds {
            requested: rtp.clone(),
            minimum: possible.minimum,
            maximum: possible.maximum,
        });
    } else if blockers.is_empty() && !witnessed.contains(&rtp) {
        blockers.push(Blocker::RtpNeedsEvidence {
            requested: rtp.clone(),
            minimum: witnessed.minimum.clone(),
            maximum: witnessed.maximum.clone(),
            status: evidence.missing_status(),
        });
    }
    if !blockers.is_empty() {
        return Assessment::blocked(blockers, keys);
    }

    let mut remaining = &rtp - &witnessed.minimum;
    let mut allocated_keys = BTreeMap::new();
    for allocation in ranges {
        let (bounds, (lower, upper)) = allocation.witnessed.expect("checked witnessed bounds");
        let extra = remaining.clone().min(&bounds.maximum - &bounds.minimum);
        remaining = &remaining - &extra;
        let contribution = &bounds.minimum + &extra;
        let keys = allocate_range(&mut exacts, allocation.range, (lower, upper), contribution);
        allocated_keys.insert(allocation.range.lower, keys);
    }
    debug_assert!(remaining.is_zero());

    let mut coverage_gaps = Vec::new();
    for exact in exacts.values() {
        let minimum = if exact.probability.is_zero() { 0 } else { 1 };
        add_gap(
            evidence,
            &mut coverage_gaps,
            (exact.payout, exact.payout),
            &BTreeSet::new(),
            exact.minima.distinct_seeds.max(minimum),
        );
    }
    for range in &plan.ranges {
        let scope = (range.lower, range.upper);
        add_gap(
            evidence,
            &mut coverage_gaps,
            scope,
            &excluded,
            range.minima.distinct_seeds,
        );
        add_gap(
            evidence,
            &mut coverage_gaps,
            scope,
            &BTreeSet::new(),
            range.range_minima.distinct_seeds,
        );
    }
    let keys = exacts
        .keys()
        .map(|&payout| key_evidence(evidence, payout))
        .collect();
    Assessment {
        blockers,
        keys,
        export: if coverage_gaps.is_empty() {
            ExportStatus::RequiresPoolVerification
        } else {
            ExportStatus::Blocked
        },
        coverage_gaps,
        allocation: Some(FrozenAllocation {
            version: 1,
            identity,
            exacts: exacts.into_values().collect(),
            ranges: plan
                .ranges
                .iter()
                .map(|target| FrozenRange {
                    target: target.clone(),
                    allocated_keys: allocated_keys.remove(&target.lower).unwrap_or_default(),
                })
                .collect(),
            hit_rate,
            rtp,
        }),
    }
}

fn allocate_range(
    exacts: &mut BTreeMap<Amount, ExactTarget>,
    range: &RangeTarget,
    (lower, upper): (Amount, Amount),
    contribution: Share,
) -> Vec<Amount> {
    let right = if lower == upper {
        Share::zero()
    } else {
        let base = &range.probability * &Share::wager(lower);
        (&contribution - &base).divide(&Share::wager(Amount(upper.0 - lower.0)))
    };
    let left = &range.probability - &right;
    let mut keys = Vec::new();
    for (payout, probability) in [(lower, left), (upper, right)] {
        if !probability.is_zero() {
            keys.push(payout);
            exacts.insert(
                payout,
                ExactTarget {
                    payout,
                    probability,
                    minima: DiversityMinima::default(),
                },
            );
        }
    }
    keys
}
