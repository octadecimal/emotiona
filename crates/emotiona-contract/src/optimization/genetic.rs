//! Deterministic, multi-gene Genetic Algorithm (`lines-optimizer-v2`) with
//! exact rational fitness matching Studio's `fit-ranking.ts`, `snapshot_hash`
//! deduplication, compact checkpointing, and independent holdout verification.
use std::{
    cmp::Ordering,
    collections::{BTreeMap, BTreeSet},
    num::NonZeroU32,
    time::Instant,
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{
    Amount,
    lines::{CyclicLines, LINES_EVALUATOR_VERSION},
    resolution::ResolvedSnapshot,
    round::{Rules, play_resolved_round},
    stream::{DrawStream, Seed},
};

use super::{
    AwardBounds, AwardKey, Constraints, CountBounds, CountLock, MAX_EXACT_STOPS, MAX_PATH_CHECKS,
    Method, Metrics, PPM, Rejection, StopLock, StopReason,
    genome::{
        CompactGenome, FeatureInheritance, GeneDescriptor, GeneScopeInput, GeneSpace, GeneSupport,
        GeneticEdits, ReelStripPatch, StripArrangementGene, WeightGeneScope, canonical_strip_patch,
    },
    variants::respects_limits,
};

const MAX_GENERATIONS: u32 = 64;
const MAX_POPULATION: u32 = 64;
const MIN_POPULATION: u32 = 4;
const MAX_ELITES: u32 = 8;
const MAX_TOURNAMENT_K: u32 = 6;
const MAX_TRAINING_ROUNDS: u32 = 4_096;
const MIN_TRAINING_ROUNDS: u32 = 16;
const MAX_HOLDOUT_ROUNDS: u32 = 32_768;
const MIN_HOLDOUT_ROUNDS: u32 = 128;
const MAX_HOLDOUT_TOP_K: u32 = 8;
const MAX_TRAINING_WORK: u64 = 2_500_000;
const MAX_HOLDOUT_WORK: u64 = 512_000;
const MAX_ARCHIVE_SIZE: usize = 32;
const ODDS_GAP_SCALE_DEN: u128 = 50_000; // 1_000_000 * (5 / 100)
const DIVERSITY_GOAL: u128 = 16;
const Z_95: f64 = 1.959_963_984_540_054;
const BREAKTHROUGH_PCT: u128 = 2;

/// Outcome of a single incremental step with an optional wall-clock deadline.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum StepOutcome {
    Progressed,
    Completed,
    TimedOut,
}

/// Hyperparameters for `lines-optimizer-v2`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GeneticConfig {
    #[serde(default = "default_generations")]
    pub generations: u32,
    #[serde(default = "default_population_size")]
    pub population_size: u32,
    #[serde(default = "default_elite_count")]
    pub elite_count: u32,
    #[serde(default = "default_tournament_k")]
    pub tournament_k: u32,
    #[serde(default = "default_crossover_pct")]
    pub crossover_pct: u32,
    #[serde(default = "default_mutation_pct")]
    pub mutation_pct: u32,
    #[serde(default = "default_training_rounds")]
    pub training_rounds: u32,
    #[serde(default = "default_holdout_rounds")]
    pub holdout_rounds: u32,
    #[serde(default = "default_holdout_top_k")]
    pub holdout_top_k: u32,
    #[serde(
        default = "default_max_seconds",
        skip_serializing_if = "Option::is_none"
    )]
    pub max_seconds: Option<u32>,
}

fn default_generations() -> u32 {
    24
}
fn default_population_size() -> u32 {
    24
}
fn default_elite_count() -> u32 {
    2
}
fn default_tournament_k() -> u32 {
    3
}
fn default_crossover_pct() -> u32 {
    75
}
fn default_mutation_pct() -> u32 {
    30
}
fn default_training_rounds() -> u32 {
    512
}
fn default_holdout_rounds() -> u32 {
    16_384
}
fn default_holdout_top_k() -> u32 {
    8
}
fn default_max_seconds() -> Option<u32> {
    Some(60)
}

impl Default for GeneticConfig {
    fn default() -> Self {
        Self {
            generations: default_generations(),
            population_size: default_population_size(),
            elite_count: default_elite_count(),
            tournament_k: default_tournament_k(),
            crossover_pct: default_crossover_pct(),
            mutation_pct: default_mutation_pct(),
            training_rounds: default_training_rounds(),
            holdout_rounds: default_holdout_rounds(),
            holdout_top_k: default_holdout_top_k(),
            max_seconds: default_max_seconds(),
        }
    }
}

impl GeneticConfig {
    fn valid(&self) -> bool {
        let train_work = u64::from(self.generations)
            .saturating_mul(u64::from(self.population_size))
            .saturating_mul(u64::from(self.training_rounds));
        let holdout_work =
            u64::from(self.holdout_top_k + 1).saturating_mul(u64::from(self.holdout_rounds));
        (1..=MAX_GENERATIONS).contains(&self.generations)
            && (MIN_POPULATION..=MAX_POPULATION).contains(&self.population_size)
            && (1..=MAX_ELITES).contains(&self.elite_count)
            && self.elite_count < self.population_size
            && (2..=MAX_TOURNAMENT_K).contains(&self.tournament_k)
            && self.crossover_pct <= 100
            && (1..=100).contains(&self.mutation_pct)
            && (MIN_TRAINING_ROUNDS..=MAX_TRAINING_ROUNDS).contains(&self.training_rounds)
            && (self.holdout_rounds == 0
                || (MIN_HOLDOUT_ROUNDS..=MAX_HOLDOUT_ROUNDS).contains(&self.holdout_rounds))
            && (1..=MAX_HOLDOUT_TOP_K).contains(&self.holdout_top_k)
            && train_work <= MAX_TRAINING_WORK
            && holdout_work <= MAX_HOLDOUT_WORK
            && self
                .max_seconds
                .is_none_or(|seconds| (1..=300).contains(&seconds))
    }
}

/// Priority weights frozen into `GeneticSettings`, matching `fit-ranking.ts`.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PriorityWeights {
    pub rtp: u32,
    pub hit: u32,
    pub edits: u32,
    pub diversity: u32,
}

impl Default for PriorityWeights {
    fn default() -> Self {
        // Matches `fitPresets.rtp` in apps/studio/src/studio-preview/fit-ranking.ts.
        Self {
            rtp: 85,
            hit: 25,
            edits: 10,
            diversity: 10,
        }
    }
}

impl PriorityWeights {
    pub fn total(self, has_rtp: bool, has_hit: bool) -> u32 {
        (if has_rtp { self.rtp } else { 0 })
            + (if has_hit { self.hit } else { 0 })
            + self.edits
            + self.diversity
    }

    fn valid(self, has_rtp: bool, has_hit: bool) -> bool {
        self.rtp <= 100
            && self.hit <= 100
            && self.edits <= 100
            && self.diversity <= 100
            && self.total(has_rtp, has_hit) > 0
    }
}

/// Complete validated input settings for `lines-optimizer-v2`.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GeneticSettings {
    #[serde(default)]
    pub config: GeneticConfig,
    pub sample_seed: Seed,
    pub cap: Amount,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_rtp: Option<Amount>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_hit_ppm: Option<u32>,
    #[serde(default)]
    pub priority: PriorityWeights,
    #[serde(default)]
    pub awards: Vec<AwardBounds>,
    #[serde(default)]
    pub counts: Vec<CountBounds>,
    #[serde(default)]
    pub ties: Vec<Vec<AwardKey>>,
    #[serde(default)]
    pub award_order: Vec<[AwardKey; 2]>,
    #[serde(default)]
    pub stop_locks: Vec<StopLock>,
    #[serde(default)]
    pub count_locks: Vec<CountLock>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_weights: Option<WeightGeneScope>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feature_weights: Option<WeightGeneScope>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feature_inheritance: Option<FeatureInheritance>,
    #[serde(default)]
    pub strip_arrangements: Vec<StripArrangementGene>,
    #[serde(default)]
    pub constraints: Constraints,
}

impl GeneticSettings {
    fn valid(&self) -> bool {
        let c = &self.constraints;
        self.config.valid()
            && self.cap.0 > 0
            && (self.target_rtp.is_some() || self.target_hit_ppm.is_some())
            && self.target_hit_ppm.is_none_or(|hit| hit <= PPM)
            && self
                .priority
                .valid(self.target_rtp.is_some(), self.target_hit_ppm.is_some())
            && c.min_rtp.unwrap_or(Amount(0)) <= c.max_rtp.unwrap_or(self.cap)
            && c.max_rtp.is_none_or(|rtp| rtp <= self.cap)
            && c.min_hit_ppm.unwrap_or(0) <= c.max_hit_ppm.unwrap_or(PPM)
            && c.max_hit_ppm.is_none_or(|hit| hit <= PPM)
            && c.required_payouts.len() <= 32
            && c.required_payouts.iter().all(|payout| *payout <= self.cap)
    }
}

/// Exact non-negative rational loss (`numerator / denominator`), matching
/// `weightedFitLoss` in `apps/studio/src/studio-preview/fit-ranking.ts`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ExactLoss {
    pub numerator: u128,
    pub denominator: u128,
}

impl ExactLoss {
    pub fn zero() -> Self {
        Self {
            numerator: 0,
            denominator: 1,
        }
    }

    pub fn new(numerator: u128, denominator: u128) -> Self {
        assert!(denominator > 0, "exact loss denominator must be non-zero");
        if numerator == 0 {
            return Self::zero();
        }
        let g = gcd_u128(numerator, denominator);
        Self {
            numerator: numerator / g,
            denominator: denominator / g,
        }
    }

    pub fn sum(self, other: Self) -> Self {
        let g = gcd_u128(self.denominator, other.denominator);
        let left_scale = other.denominator / g;
        let right_scale = self.denominator / g;
        let num = self.numerator.checked_mul(left_scale).and_then(|a| {
            other
                .numerator
                .checked_mul(right_scale)
                .and_then(|b| a.checked_add(b))
        });
        let den = self.denominator.checked_mul(left_scale);
        match (num, den) {
            (Some(n), Some(d)) => Self::new(n, d),
            // Saturating fallback for extreme synthetic caps near u64::MAX:
            // scale down to 10^12 precision so ordering remains monotonic.
            _ => {
                let scale = 1_000_000_000_000_u128;
                let approx = ((self.to_f64() + other.to_f64()) * scale as f64).round() as u128;
                Self::new(approx, scale)
            }
        }
    }

    pub fn mul_u32(self, factor: u32) -> Self {
        if factor == 0 || self.numerator == 0 {
            return Self::zero();
        }
        let f = u128::from(factor);
        let g = gcd_u128(f, self.denominator);
        let num = self.numerator.saturating_mul(f / g);
        Self::new(num, self.denominator / g)
    }

    pub fn div_u32(self, divisor: u32) -> Self {
        assert!(divisor > 0);
        if self.numerator == 0 {
            return Self::zero();
        }
        let d = u128::from(divisor);
        let g = gcd_u128(self.numerator, d);
        let den = self.denominator.saturating_mul(d / g);
        Self::new(self.numerator / g, den)
    }

    pub fn to_f64(self) -> f64 {
        self.numerator as f64 / self.denominator as f64
    }

    /// Quantize exact rational loss to micro-units (`1_000_000 == 1.000000`)
    /// using exact integer rounding so checkpoints serialize byte-identically
    /// across platforms and JSON round-trips.
    pub fn to_micro(self) -> u64 {
        let scaled = mul_u128_wide(self.numerator, 1_000_000);
        // Fast exact path when numerator * 1_000_000 fits in u128.
        if scaled.0 == 0 {
            let num = scaled.1.saturating_add(self.denominator / 2);
            (num / self.denominator).min(u128::from(u64::MAX)) as u64
        } else {
            (self.to_f64() * 1_000_000.0)
                .round()
                .clamp(0.0, u64::MAX as f64) as u64
        }
    }

    /// True if `self` improves over `previous` by at least `pct` percent
    /// (i.e., `self * 100 <= previous * (100 - pct)` and `self < previous`).
    pub fn improved_by_pct(self, previous: Self, pct: u128) -> bool {
        if self >= previous {
            return false;
        }
        let lhs = mul_u128_wide(self.numerator, previous.denominator);
        let lhs = mul_u256_u128(lhs, 100);
        let rhs = mul_u128_wide(previous.numerator, self.denominator);
        let rhs = mul_u256_u128(rhs, 100_u128.saturating_sub(pct));
        lhs <= rhs
    }
}

impl Ord for ExactLoss {
    fn cmp(&self, other: &Self) -> Ordering {
        mul_u128_wide(self.numerator, other.denominator)
            .cmp(&mul_u128_wide(other.numerator, self.denominator))
    }
}

impl PartialOrd for ExactLoss {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Serialize for ExactLoss {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Wire {
            numerator: String,
            denominator: String,
        }
        Wire {
            numerator: self.numerator.to_string(),
            denominator: self.denominator.to_string(),
        }
        .serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for ExactLoss {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        use serde::de::Error as _;
        #[derive(Deserialize)]
        struct Wire {
            numerator: String,
            denominator: String,
        }
        let wire = Wire::deserialize(deserializer)?;
        let numerator = wire.numerator.parse::<u128>().map_err(D::Error::custom)?;
        let denominator = wire.denominator.parse::<u128>().map_err(D::Error::custom)?;
        if denominator == 0 {
            return Err(D::Error::custom("exact loss denominator must be non-zero"));
        }
        Ok(Self::new(numerator, denominator))
    }
}

/// Compute exact rational weighted loss matching `apps/studio/src/studio-preview/fit-ranking.ts`.
pub fn exact_weighted_loss(
    metrics: &Metrics,
    edits: usize,
    eligible_edits: usize,
    target_rtp: Option<Amount>,
    target_hit_ppm: Option<u32>,
    weights: PriorityWeights,
) -> ExactLoss {
    let rounds = u128::from(metrics.rounds.max(1));
    let total_weight = weights.total(target_rtp.is_some(), target_hit_ppm.is_some());
    if total_weight == 0 {
        return ExactLoss::zero();
    }
    let mut acc = ExactLoss::zero();

    if let Some(target) = target_rtp
        && weights.rtp > 0
    {
        let target_total = u128::from(target.0) * rounds;
        let diff = metrics.total_units.abs_diff(target_total);
        let rtp_loss = ExactLoss::new(diff, rounds * ODDS_GAP_SCALE_DEN);
        acc = acc.sum(rtp_loss.mul_u32(weights.rtp));
    }

    if let Some(target_hit) = target_hit_ppm
        && weights.hit > 0
    {
        let hit_scaled = u128::from(metrics.hits) * u128::from(PPM);
        let target_scaled = u128::from(target_hit) * rounds;
        let diff = hit_scaled.abs_diff(target_scaled);
        let hit_loss = ExactLoss::new(diff, rounds * ODDS_GAP_SCALE_DEN);
        acc = acc.sum(hit_loss.mul_u32(weights.hit));
    }

    if weights.edits > 0 && eligible_edits > 0 {
        let edit_loss = ExactLoss::new(edits as u128, eligible_edits as u128);
        acc = acc.sum(edit_loss.mul_u32(weights.edits));
    }

    if weights.diversity > 0 {
        let gap = DIVERSITY_GOAL.saturating_sub(metrics.distinct_payouts as u128);
        let div_loss = ExactLoss::new(gap, DIVERSITY_GOAL);
        acc = acc.sum(div_loss.mul_u32(weights.diversity));
    }

    acc.div_u32(total_weight)
}

/// Counter-based SHA-256 deterministic PRNG serialized cleanly in checkpoints.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RngState {
    pub seed: Seed,
    pub counter: u64,
}

impl RngState {
    pub fn new(seed: Seed) -> Self {
        Self { seed, counter: 0 }
    }

    fn next_u64(&mut self) -> u64 {
        let digest = Sha256::new()
            .chain_update(b"emotiona-ga-rng-v2")
            .chain_update(self.seed)
            .chain_update(self.counter.to_be_bytes())
            .finalize();
        self.counter = self.counter.wrapping_add(1);
        u64::from_be_bytes(digest[..8].try_into().expect("sha256 has >= 8 bytes"))
    }

    fn gen_range_u64(&mut self, bound: u64) -> u64 {
        if bound <= 1 {
            return 0;
        }
        let zone = u64::MAX - (u64::MAX % bound);
        loop {
            let v = self.next_u64();
            if v < zone {
                return v % bound;
            }
        }
    }

    fn gen_range_usize(&mut self, bound: usize) -> usize {
        self.gen_range_u64(bound as u64) as usize
    }

    fn chance_pct(&mut self, pct: u32) -> bool {
        if pct == 0 {
            return false;
        }
        if pct >= 100 {
            return true;
        }
        self.gen_range_u64(100) < u64::from(pct)
    }

    /// Triangular-distributed signed delta in `-radius..=radius` (concentrated
    /// near 0 so local refinements happen smoothly while still allowing jumps).
    fn triangular_delta(&mut self, radius: u64) -> i64 {
        if radius == 0 {
            return 0;
        }
        let span = radius.saturating_add(1);
        let a = self.gen_range_u64(span) as i64;
        let b = self.gen_range_u64(span) as i64;
        a - b
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum IndividualOrigin {
    Baseline,
    Elite,
    Crossover,
    Mutation,
}

/// Compact 2D point for one eligible individual plotted on the Swarm.
/// Rejected trials are never emitted here; they appear strictly in `rejections`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SwarmPoint {
    pub index: u32,
    pub origin: IndividualOrigin,
    pub snapshot_hash: String,
    pub rtp_ppm: u64,
    pub hit_ppm: u32,
    pub loss_micro: u64,
    pub edits: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_rtp_ppm: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_hit_ppm: Option<u32>,
}

/// Per-generation telemetry snapshot streamed via `/progress?since=<gen>`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerationSnapshot {
    pub generation: u32,
    pub population: Vec<SwarmPoint>,
    pub best_loss_micro: u64,
    pub median_loss_micro: u64,
    pub p25_loss_micro: u64,
    pub p75_loss_micro: u64,
    pub worst_loss_micro: u64,
    pub best_rtp_ppm: u64,
    pub best_hit_ppm: u32,
    pub best_edits: u32,
    pub best_distinct_payouts: usize,
    pub best_snapshot_hash: String,
    pub champion_genome: CompactGenome,
    pub unique_evaluated: u32,
    pub rejected_count: u32,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub rejections: BTreeMap<Rejection, u32>,
    pub breakthrough: bool,
}

/// Holdout-verified metrics with nominal 95% confidence intervals (normal CI
/// for RTP payout mean, Wilson score interval for binomial hit rate).
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HoldoutMetrics {
    pub metrics: Metrics,
    pub rtp_se_ppm: u32,
    pub rtp_ci95_half_ppm: u32,
    pub hit_ci95_low_ppm: u32,
    pub hit_ci95_high_ppm: u32,
}

/// Archived or final-ranked champion with full genome and optional holdout proof.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneticCandidate {
    pub generation: u32,
    pub origin: IndividualOrigin,
    pub snapshot_hash: String,
    pub genome: CompactGenome,
    pub edits: GeneticEdits,
    pub edit_count: u32,
    pub training_metrics: Metrics,
    pub training_loss: ExactLoss,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub holdout: Option<HoldoutMetrics>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub holdout_loss: Option<ExactLoss>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub holdout_rejection: Option<Rejection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub beats_baseline: Option<bool>,
}

/// Active individual carried between generations in the checkpoint.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct ActiveIndividual {
    genome: CompactGenome,
    snapshot_hash: String,
    rtp_ppm: u64,
    hit_ppm: u32,
    loss: ExactLoss,
    edits: u32,
    origin: IndividualOrigin,
}

/// Compact resumable checkpoint for `lines-optimizer-v2`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneticCheckpoint {
    pub version: u8,
    pub completed_steps: u32,
    pub rng: RngState,
    pub baseline_metrics: Option<Metrics>,
    pub baseline_loss: Option<ExactLoss>,
    pub baseline_holdout: Option<HoldoutMetrics>,
    pub baseline_holdout_loss: Option<ExactLoss>,
    pub last_breakthrough_loss: Option<ExactLoss>,
    pub generations: Vec<GenerationSnapshot>,
    pub archive: Vec<GeneticCandidate>,
    pub verified: Vec<GeneticCandidate>,
    pub total_rejections: BTreeMap<Rejection, u32>,
    pub seen_hash_prefixes: Vec<u64>,
    pub holdout_done: bool,
    #[serde(default)]
    pub holdout_failed: bool,
    population: Vec<ActiveIndividual>,
}

/// Final report emitted by `lines-optimizer-v2`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneticReport {
    pub version: u8,
    pub driver: String,
    pub snapshot_hash: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_hash: Option<String>,
    pub method: Method,
    pub support: GeneSupport,
    pub genes: Vec<GeneDescriptor>,
    pub eligible_edits: usize,
    pub training_rounds: usize,
    pub holdout_rounds: usize,
    pub total_generations: u32,
    pub generations_evaluated: u32,
    pub unique_evaluated: u32,
    pub priority: PriorityWeights,
    pub stop_reason: StopReason,
    pub holdout_verified: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline_metrics: Option<Metrics>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline_loss: Option<ExactLoss>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline_holdout: Option<HoldoutMetrics>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline_holdout_loss: Option<ExactLoss>,
    pub ranked: Vec<GeneticCandidate>,
    pub rejections: BTreeMap<Rejection, u32>,
    pub generations: Vec<GenerationSnapshot>,
}

enum EvalBank {
    /// Exact enumeration of all cyclic strip stop tuples (zero sampling variance).
    ExactCyclic(Vec<[u32; 5]>),
    /// Fast sampled cyclic strip stop tuples pre-drawn from deterministic seeds.
    SampledCyclic {
        training: Vec<[u32; 5]>,
        holdout: Vec<[u32; 5]>,
    },
    /// General seeded round playback (`independent`, `win-rules`, `free-spins`,
    /// `topology`, `grid-effects`, or variable-length strip arrangements).
    Seeded {
        training: Vec<Seed>,
        holdout: Vec<Seed>,
    },
}

/// Deterministic multi-gene Genetic Algorithm search engine.
pub struct GeneticSearch<'a> {
    source: &'a ResolvedSnapshot,
    settings: &'a GeneticSettings,
    space: GeneSpace,
    bank: EvalBank,
}

impl<'a> GeneticSearch<'a> {
    pub fn new(source: &'a ResolvedSnapshot, settings: &'a GeneticSettings) -> Option<Self> {
        if source.maximum_return_policy().is_some() || !settings.valid() {
            return None;
        }
        let space = GeneSpace::new(
            source,
            GeneScopeInput {
                awards: &settings.awards,
                ties: &settings.ties,
                award_order: &settings.award_order,
                counts: &settings.counts,
                stop_locks: &settings.stop_locks,
                count_locks: &settings.count_locks,
                base_weights: settings.base_weights.as_ref(),
                feature_weights: settings.feature_weights.as_ref(),
                feature_inheritance: settings.feature_inheritance,
                strip_arrangements: &settings.strip_arrangements,
            },
        )?;

        let definition = &source.snapshot().definition;
        let bank = if source.snapshot().evaluator_version == LINES_EVALUATOR_VERSION
            && !space.allows_strip_length_changes()
        {
            let lengths = definition
                .strips
                .each_ref()
                .map(|strip| NonZeroU32::new(strip.len() as u32).expect("validated strip lengths"));
            let combinations = lengths
                .iter()
                .map(|length| u64::from(length.get()))
                .try_fold(1_u64, u64::checked_mul);
            let paths = definition.lines.len().max(1) as u64;
            let exact_cap = MAX_EXACT_STOPS.min(MAX_PATH_CHECKS / paths);
            if let Some(combos) = combinations
                && combos <= exact_cap
            {
                let stops = (0..combos)
                    .map(|mut index| {
                        let mut tuple = [0_u32; 5];
                        for (stop, length) in tuple.iter_mut().zip(lengths).rev() {
                            *stop = (index % u64::from(length.get())) as u32;
                            index /= u64::from(length.get());
                        }
                        tuple
                    })
                    .collect();
                EvalBank::ExactCyclic(stops)
            } else {
                if settings.config.holdout_rounds == 0 {
                    return None;
                }
                let train_seeds = derive_seeds(
                    b"emotiona-ga-train-v2",
                    settings.sample_seed,
                    settings.config.training_rounds,
                );
                let holdout_seeds = derive_seeds(
                    b"emotiona-ga-holdout-v2",
                    settings.sample_seed,
                    settings.config.holdout_rounds,
                );
                let training = draw_cyclic_tuples(source.stream_version(), lengths, &train_seeds)?;
                let holdout = draw_cyclic_tuples(source.stream_version(), lengths, &holdout_seeds)?;
                EvalBank::SampledCyclic { training, holdout }
            }
        } else {
            if settings.config.holdout_rounds == 0 {
                return None;
            }
            let training = derive_seeds(
                b"emotiona-ga-train-v2",
                settings.sample_seed,
                settings.config.training_rounds,
            );
            let holdout = derive_seeds(
                b"emotiona-ga-holdout-v2",
                settings.sample_seed,
                settings.config.holdout_rounds,
            );
            EvalBank::Seeded { training, holdout }
        };

        Some(Self {
            source,
            settings,
            space,
            bank,
        })
    }

    pub fn gene_space(&self) -> &GeneSpace {
        &self.space
    }

    pub fn method(&self) -> Method {
        match &self.bank {
            EvalBank::ExactCyclic(_) => Method::Exact,
            EvalBank::SampledCyclic { .. } | EvalBank::Seeded { .. } => Method::Sampled,
        }
    }

    pub fn training_rounds(&self) -> usize {
        match &self.bank {
            EvalBank::ExactCyclic(stops) => stops.len(),
            EvalBank::SampledCyclic { training, .. } => training.len(),
            EvalBank::Seeded { training, .. } => training.len(),
        }
    }

    pub fn holdout_rounds(&self) -> usize {
        match &self.bank {
            EvalBank::ExactCyclic(_) => 0,
            EvalBank::SampledCyclic { holdout, .. } => holdout.len(),
            EvalBank::Seeded { holdout, .. } => holdout.len(),
        }
    }

    pub fn total_generations(&self) -> u32 {
        self.settings.config.generations
    }

    /// `1` when holdout verification will run on sampled runs, `0` on exact runs.
    pub fn holdout_steps(&self) -> u32 {
        u32::from(self.holdout_rounds() > 0)
    }

    /// Total worker progress steps (`total_generations + holdout_steps`).
    pub fn total_steps(&self) -> u32 {
        self.total_generations() + self.holdout_steps()
    }

    pub fn eligible_edits(&self) -> usize {
        self.space.eligible_edits()
    }

    /// Reconstruct and verify any candidate genome directly against `source`.
    pub fn snapshot_for(
        &self,
        genome: &CompactGenome,
    ) -> Result<(ResolvedSnapshot, GeneticEdits), Rejection> {
        self.space.materialize(self.source, genome)
    }

    pub fn initial_checkpoint(&self) -> GeneticCheckpoint {
        GeneticCheckpoint {
            version: 2,
            completed_steps: 0,
            rng: RngState::new(self.settings.sample_seed),
            baseline_metrics: None,
            baseline_loss: None,
            baseline_holdout: None,
            baseline_holdout_loss: None,
            last_breakthrough_loss: None,
            generations: Vec::new(),
            archive: Vec::new(),
            verified: Vec::new(),
            total_rejections: BTreeMap::new(),
            seen_hash_prefixes: Vec::new(),
            holdout_done: false,
            holdout_failed: false,
            population: Vec::new(),
        }
    }

    /// Advance the checkpoint by exactly one step without a wall-clock deadline.
    /// Returns `true` if a step was executed, `false` if already complete.
    pub fn step(&self, checkpoint: &mut GeneticCheckpoint) -> bool {
        matches!(
            self.step_with_deadline(checkpoint, None),
            StepOutcome::Progressed
        )
    }

    /// Advance the checkpoint by one step, checking `deadline` between candidate
    /// evaluations so long sampled generations or holdout passes honor `max_seconds`.
    /// When `TimedOut` is returned, `checkpoint` retains its previous completed state.
    pub fn step_with_deadline(
        &self,
        checkpoint: &mut GeneticCheckpoint,
        deadline: Option<Instant>,
    ) -> StepOutcome {
        if checkpoint.completed_steps >= self.total_steps() {
            return StepOutcome::Completed;
        }
        if deadline.is_some_and(|limit| Instant::now() >= limit) {
            return StepOutcome::TimedOut;
        }
        let mut working = checkpoint.clone();
        let completed = if working.completed_steps < self.total_generations() {
            if working.generations.is_empty() {
                self.evaluate_baseline_gen0(&mut working);
                if deadline.is_some_and(|limit| Instant::now() >= limit) {
                    return StepOutcome::TimedOut;
                }
            }
            let gen_index = working.completed_steps + 1;
            self.evolve_generation(&mut working, gen_index, deadline)
        } else {
            self.run_holdout_verification(&mut working, deadline)
        };
        if !completed {
            return StepOutcome::TimedOut;
        }
        working.completed_steps += 1;
        *checkpoint = working;
        StepOutcome::Progressed
    }

    pub fn run_to_completion(&self) -> GeneticCheckpoint {
        let mut checkpoint = self.initial_checkpoint();
        while self.step(&mut checkpoint) {}
        checkpoint
    }

    pub fn report(&self, checkpoint: &GeneticCheckpoint, timed_out: bool) -> GeneticReport {
        let generations_evaluated = checkpoint
            .generations
            .last()
            .map_or(0, |snap| snap.generation);
        let holdout_verified = checkpoint.holdout_done && checkpoint.baseline_holdout.is_some();
        let ranked = if checkpoint.holdout_failed {
            Vec::new()
        } else if holdout_verified {
            let mut candidates: Vec<GeneticCandidate> = checkpoint
                .verified
                .iter()
                .filter(|c| c.holdout_rejection.is_none() && c.beats_baseline == Some(true))
                .cloned()
                .collect();
            candidates.sort_by(|a, b| {
                a.holdout_loss
                    .cmp(&b.holdout_loss)
                    .then_with(|| a.snapshot_hash.cmp(&b.snapshot_hash))
            });
            candidates
        } else if matches!(self.method(), Method::Exact) {
            let mut candidates: Vec<GeneticCandidate> = checkpoint
                .archive
                .iter()
                .filter(|c| c.snapshot_hash != self.source.math_hash())
                .map(|c| {
                    let mut cand = c.clone();
                    cand.beats_baseline =
                        checkpoint.baseline_loss.map(|bl| cand.training_loss < bl);
                    cand
                })
                .filter(|c| c.beats_baseline != Some(false))
                .collect();
            candidates.sort_by(|a, b| {
                a.training_loss
                    .cmp(&b.training_loss)
                    .then_with(|| a.snapshot_hash.cmp(&b.snapshot_hash))
            });
            candidates
        } else {
            // Sampled run that timed out before holdout verification completed:
            // never present unverified training candidates as holdout-verified champions.
            Vec::new()
        };

        GeneticReport {
            version: 2,
            driver: "lines-optimizer-v2".to_owned(),
            snapshot_hash: self.source.math_hash().to_owned(),
            target_hash: self.source.target_hash().map(str::to_owned),
            method: self.method(),
            support: self.space.support(),
            genes: self
                .space
                .gene_descriptors(&self.source.snapshot().definition),
            eligible_edits: self.space.eligible_edits(),
            training_rounds: self.training_rounds(),
            holdout_rounds: self.holdout_rounds(),
            total_generations: self.total_generations(),
            generations_evaluated,
            unique_evaluated: checkpoint.seen_hash_prefixes.len() as u32,
            priority: self.settings.priority,
            stop_reason: if timed_out {
                StopReason::TimeLimit
            } else {
                StopReason::IterationLimit
            },
            holdout_verified,
            baseline_metrics: checkpoint.baseline_metrics.clone(),
            baseline_loss: checkpoint.baseline_loss,
            baseline_holdout: checkpoint.baseline_holdout.clone(),
            baseline_holdout_loss: checkpoint.baseline_holdout_loss,
            ranked,
            rejections: checkpoint.total_rejections.clone(),
            generations: checkpoint.generations.clone(),
        }
    }

    fn evaluate_baseline_gen0(&self, checkpoint: &mut GeneticCheckpoint) {
        let baseline = self.space.baseline_genome();
        let mut gen_rejections: BTreeMap<Rejection, u32> = BTreeMap::new();
        let mut population = Vec::new();
        let mut active = Vec::new();

        match self.evaluate_genome(&baseline, 0, IndividualOrigin::Baseline, None, checkpoint) {
            Ok((candidate, point, indiv)) => {
                checkpoint.baseline_metrics = Some(candidate.training_metrics.clone());
                checkpoint.baseline_loss = Some(candidate.training_loss);
                checkpoint.last_breakthrough_loss = Some(candidate.training_loss);
                population.push(point);
                active.push(indiv);
                upsert_archive(&mut checkpoint.archive, candidate);
            }
            Err((reason, maybe_metrics)) => {
                *gen_rejections.entry(reason).or_default() += 1;
                *checkpoint.total_rejections.entry(reason).or_default() += 1;
                if let Some(metrics) = maybe_metrics {
                    let loss = self.loss_for(&metrics, 0);
                    checkpoint.baseline_metrics = Some(metrics.clone());
                    checkpoint.baseline_loss = Some(loss);
                    checkpoint.last_breakthrough_loss = Some(loss);
                }
            }
        }

        let (best_loss_micro, best_rtp_ppm, best_hit_ppm, best_distinct) =
            if let Some(m) = &checkpoint.baseline_metrics {
                let l = checkpoint
                    .baseline_loss
                    .map_or(1_000_000, ExactLoss::to_micro);
                (l, rtp_ppm(m), hit_ppm(m), m.distinct_payouts)
            } else {
                (1_000_000, 0, 0, 0)
            };

        checkpoint.generations.push(GenerationSnapshot {
            generation: 0,
            population,
            best_loss_micro,
            median_loss_micro: best_loss_micro,
            p25_loss_micro: best_loss_micro,
            p75_loss_micro: best_loss_micro,
            worst_loss_micro: best_loss_micro,
            best_rtp_ppm,
            best_hit_ppm,
            best_edits: 0,
            best_distinct_payouts: best_distinct,
            best_snapshot_hash: self.source.math_hash().to_owned(),
            champion_genome: baseline,
            unique_evaluated: checkpoint.seen_hash_prefixes.len() as u32,
            rejected_count: gen_rejections.values().sum(),
            rejections: gen_rejections,
            breakthrough: false,
        });
        checkpoint.population = active;
    }

    fn evolve_generation(
        &self,
        checkpoint: &mut GeneticCheckpoint,
        generation: u32,
        deadline: Option<Instant>,
    ) -> bool {
        let cfg = &self.settings.config;
        let pop_size = cfg.population_size as usize;
        let progress = if cfg.generations <= 1 {
            1.0
        } else {
            f64::from(generation - 1) / f64::from(cfg.generations - 1)
        };
        let min_mut = (cfg.mutation_pct / 3).max(1);
        let mut_pct = (f64::from(cfg.mutation_pct)
            - progress * f64::from(cfg.mutation_pct.saturating_sub(min_mut)))
        .round()
        .clamp(1.0, 100.0) as u32;
        let radius_scale = 1.0 - 0.72 * progress;

        let prev_pop = checkpoint.population.clone();
        let baseline_genome = self.space.baseline_genome();
        let base_rtp = checkpoint.baseline_metrics.as_ref().map(rtp_ppm);
        let base_hit = checkpoint.baseline_metrics.as_ref().map(hit_ppm);

        let mut next_active: Vec<ActiveIndividual> = Vec::with_capacity(pop_size);
        let mut swarm_points: Vec<SwarmPoint> = Vec::with_capacity(pop_size);
        let mut gen_rejections: BTreeMap<Rejection, u32> = BTreeMap::new();
        let mut eval_cache: BTreeMap<String, (Metrics, ExactLoss, GeneticEdits)> = BTreeMap::new();
        for cand in &checkpoint.archive {
            eval_cache.insert(
                cand.snapshot_hash.clone(),
                (
                    cand.training_metrics.clone(),
                    cand.training_loss,
                    cand.edits.clone(),
                ),
            );
        }

        // 1. Elitism: carry top distinct individuals from previous generation
        // (tie-breaking strictly by snapshot_hash, matching fit-ranking.ts).
        let mut sorted_prev = prev_pop.clone();
        sorted_prev.sort_by(|a, b| {
            a.loss
                .cmp(&b.loss)
                .then_with(|| a.snapshot_hash.cmp(&b.snapshot_hash))
        });

        let mut carried_hashes = BTreeSet::new();
        let elite_cap = if generation == 1 {
            1
        } else {
            cfg.elite_count as usize
        };
        for elite in &sorted_prev {
            if next_active.len() >= elite_cap {
                break;
            }
            if !carried_hashes.insert(elite.snapshot_hash.clone()) {
                continue;
            }
            let slot = next_active.len() as u32;
            swarm_points.push(SwarmPoint {
                index: slot,
                origin: IndividualOrigin::Elite,
                snapshot_hash: elite.snapshot_hash.clone(),
                rtp_ppm: elite.rtp_ppm,
                hit_ppm: elite.hit_ppm,
                loss_micro: elite.loss.to_micro(),
                edits: elite.edits,
                parent_rtp_ppm: Some(elite.rtp_ppm),
                parent_hit_ppm: Some(elite.hit_ppm),
            });
            let mut copy = elite.clone();
            copy.origin = IndividualOrigin::Elite;
            next_active.push(copy);
        }

        // 2. Generate offspring for the remaining slots.
        let definition = &self.source.snapshot().definition;
        let total_genes = self.space.gene_count().max(1);
        let scaled_mut_pct = ((mut_pct as usize * 12) / total_genes)
            .min(mut_pct as usize)
            .max(1) as u32;
        let mut gen_hashes: BTreeSet<String> = carried_hashes;
        let mut attempts_left = pop_size * 3;
        while next_active.len() < pop_size && attempts_left > 0 {
            if deadline.is_some_and(|limit| Instant::now() >= limit) {
                return false;
            }
            attempts_left -= 1;
            let slot = next_active.len() as u32;
            let (mut child, origin, parent_coords) = if generation == 1 || prev_pop.len() < 2 {
                let mut g = baseline_genome.clone();
                // Stratified Gen 1 initialization: sparse local (1-3 genes),
                // coordinated medium, and broader exploratory perturbations.
                let bucket = (slot as usize * 10) / pop_size.max(1);
                if bucket < 4 {
                    let count = 1 + (slot as usize % 3);
                    for _ in 0..count {
                        self.force_single_mutation(&mut g, &mut checkpoint.rng, 0.45);
                    }
                } else if bucket < 8 {
                    let pct = ((20 * 8) / total_genes).clamp(6, 28) as u32;
                    self.mutate_genome(&mut g, &mut checkpoint.rng, pct, 0.65, true);
                } else {
                    let pct = ((40 * 8) / total_genes).clamp(10, 45) as u32;
                    self.mutate_genome(&mut g, &mut checkpoint.rng, pct, 0.90, true);
                }
                (g, IndividualOrigin::Mutation, base_rtp.zip(base_hit))
            } else if slot as usize + 1 == pop_size {
                // Inject 1 fresh explorer from baseline each generation
                // to prevent premature convergence to a single local basin.
                let mut g = baseline_genome.clone();
                let count = 2 + (generation as usize % 4);
                for _ in 0..count {
                    self.force_single_mutation(&mut g, &mut checkpoint.rng, 0.75);
                }
                (g, IndividualOrigin::Mutation, base_rtp.zip(base_hit))
            } else {
                let parent_a =
                    tournament_select(&prev_pop, cfg.tournament_k as usize, &mut checkpoint.rng);
                if checkpoint.rng.chance_pct(cfg.crossover_pct) {
                    let parent_b = tournament_select(
                        &prev_pop,
                        cfg.tournament_k as usize,
                        &mut checkpoint.rng,
                    );
                    let mut g = self.crossover_genomes(
                        &parent_a.genome,
                        &parent_b.genome,
                        &mut checkpoint.rng,
                    );
                    if checkpoint.rng.chance_pct(mut_pct) {
                        self.mutate_genome(
                            &mut g,
                            &mut checkpoint.rng,
                            scaled_mut_pct,
                            radius_scale,
                            false,
                        );
                    }
                    (
                        g,
                        IndividualOrigin::Crossover,
                        Some((parent_a.rtp_ppm, parent_a.hit_ppm)),
                    )
                } else {
                    let mut g = parent_a.genome.clone();
                    self.mutate_genome(
                        &mut g,
                        &mut checkpoint.rng,
                        scaled_mut_pct,
                        radius_scale,
                        true,
                    );
                    (
                        g,
                        IndividualOrigin::Mutation,
                        Some((parent_a.rtp_ppm, parent_a.hit_ppm)),
                    )
                }
            };

            self.space.repair(definition, &mut child);

            match self.evaluate_genome_cached(
                &child,
                generation,
                origin,
                parent_coords,
                slot,
                checkpoint,
                &mut eval_cache,
            ) {
                Ok((candidate, point, indiv)) => {
                    // Always upsert into archive BEFORE population duplicate filtering
                    // so a lower-edit GCD-equivalent genome is never discarded.
                    upsert_archive(&mut checkpoint.archive, candidate);
                    if !gen_hashes.insert(indiv.snapshot_hash.clone()) && attempts_left > pop_size {
                        continue;
                    }
                    swarm_points.push(point);
                    next_active.push(indiv);
                }
                Err(reason) => {
                    *gen_rejections.entry(reason).or_default() += 1;
                    *checkpoint.total_rejections.entry(reason).or_default() += 1;
                    if gen_rejections.values().sum::<u32>() as usize >= pop_size * 2 {
                        break;
                    }
                }
            }
        }

        // Summarize generation telemetry.
        let mut losses: Vec<u64> = swarm_points.iter().map(|p| p.loss_micro).collect();
        losses.sort_unstable();
        let (median_loss_micro, p25_loss_micro, p75_loss_micro, worst_loss_micro) =
            if losses.is_empty() {
                let fallback = checkpoint
                    .generations
                    .last()
                    .map_or(1_000_000, |g| g.best_loss_micro);
                (fallback, fallback, fallback, fallback)
            } else {
                (
                    percentile_u64(&losses, 50),
                    percentile_u64(&losses, 25),
                    percentile_u64(&losses, 75),
                    *losses.last().unwrap_or(&1_000_000),
                )
            };

        // Best overall candidate so far from archive (monotone champion ribbon).
        let best_cand = checkpoint.archive.first();
        let (
            best_loss_exact,
            best_rtp_ppm,
            best_hit_ppm,
            best_edits,
            best_distinct,
            best_hash,
            champion_genome,
        ) = if let Some(cand) = best_cand {
            (
                cand.training_loss,
                rtp_ppm(&cand.training_metrics),
                hit_ppm(&cand.training_metrics),
                cand.edit_count,
                cand.training_metrics.distinct_payouts,
                cand.snapshot_hash.clone(),
                cand.genome.clone(),
            )
        } else {
            let prev = checkpoint.generations.last();
            (
                checkpoint.baseline_loss.unwrap_or(ExactLoss::new(1, 1)),
                prev.map_or(0, |g| g.best_rtp_ppm),
                prev.map_or(0, |g| g.best_hit_ppm),
                prev.map_or(0, |g| g.best_edits),
                prev.map_or(0, |g| g.best_distinct_payouts),
                prev.map_or_else(
                    || self.source.math_hash().to_owned(),
                    |g| g.best_snapshot_hash.clone(),
                ),
                prev.map_or_else(|| baseline_genome.clone(), |g| g.champion_genome.clone()),
            )
        };

        let breakthrough = match checkpoint.last_breakthrough_loss {
            Some(prev) => best_loss_exact.improved_by_pct(prev, BREAKTHROUGH_PCT),
            None => best_cand.is_some(),
        };
        if breakthrough {
            checkpoint.last_breakthrough_loss = Some(best_loss_exact);
        }

        checkpoint.generations.push(GenerationSnapshot {
            generation,
            population: swarm_points,
            best_loss_micro: best_loss_exact.to_micro(),
            median_loss_micro,
            p25_loss_micro,
            p75_loss_micro,
            worst_loss_micro,
            best_rtp_ppm,
            best_hit_ppm,
            best_edits,
            best_distinct_payouts: best_distinct,
            best_snapshot_hash: best_hash,
            champion_genome,
            unique_evaluated: checkpoint.seen_hash_prefixes.len() as u32,
            rejected_count: gen_rejections.values().sum(),
            rejections: gen_rejections,
            breakthrough,
        });
        if !next_active.is_empty() {
            checkpoint.population = next_active;
        }
        true
    }

    fn run_holdout_verification(
        &self,
        checkpoint: &mut GeneticCheckpoint,
        deadline: Option<Instant>,
    ) -> bool {
        if self.holdout_rounds() == 0 {
            checkpoint.holdout_done = true;
            return true;
        }
        if deadline.is_some_and(|limit| Instant::now() >= limit) {
            return false;
        }

        // 1. Evaluate Baseline on independent holdout bank. Without valid baseline
        // holdout evidence, never claim holdout verification succeeded.
        let Some((base_holdout, _)) = self.measure_holdout(self.source) else {
            *checkpoint
                .total_rejections
                .entry(Rejection::IncompleteNaturalEvidence)
                .or_default() += 1;
            checkpoint.holdout_failed = true;
            checkpoint.holdout_done = false;
            return true;
        };
        let base_loss = self.loss_for(&base_holdout.metrics, 0);
        checkpoint.baseline_holdout = Some(base_holdout);
        checkpoint.baseline_holdout_loss = Some(base_loss);

        // 2. Reconstruct & verify top K structurally diverse non-baseline archive finalists.
        // Reserve up to 2 slots for conservative / hit-rate-accurate Pareto finalists
        // so high-variance RTP spikes on a finite training bank cannot crowd out
        // genuine hit-rate and low-edit improvements.
        let top_k = self.settings.config.holdout_top_k as usize;
        let non_baseline: Vec<&GeneticCandidate> = checkpoint
            .archive
            .iter()
            .filter(|c| c.snapshot_hash != self.source.math_hash())
            .collect();
        let mut finalists: Vec<GeneticCandidate> = Vec::with_capacity(top_k);

        let pareto_reserve = if top_k >= 4 { 2 } else { 0 };
        let primary_cap = top_k.saturating_sub(pareto_reserve);

        // Pass 1: structurally diverse top training-loss finalists.
        for cand in &non_baseline {
            if finalists.len() >= primary_cap {
                break;
            }
            let distinct_lineage = finalists
                .iter()
                .all(|chosen| genome_distance(&chosen.genome, &cand.genome) >= 3);
            if distinct_lineage {
                finalists.push((*cand).clone());
            }
        }

        // Pass 2: add best hit-rate accuracy and best low-edit finalists not yet chosen.
        if let Some(target_hit) = self.settings.target_hit_ppm
            && finalists.len() < top_k
            && let Some(best_hit) = non_baseline
                .iter()
                .filter(|c| !finalists.iter().any(|f| f.snapshot_hash == c.snapshot_hash))
                .min_by(|a, b| {
                    let ga = hit_ppm(&a.training_metrics).abs_diff(target_hit);
                    let gb = hit_ppm(&b.training_metrics).abs_diff(target_hit);
                    ga.cmp(&gb)
                        .then_with(|| a.edit_count.cmp(&b.edit_count))
                        .then_with(|| a.snapshot_hash.cmp(&b.snapshot_hash))
                })
        {
            finalists.push((*best_hit).clone());
        }
        if finalists.len() < top_k
            && let Some(low_edit) = non_baseline
                .iter()
                .filter(|c| !finalists.iter().any(|f| f.snapshot_hash == c.snapshot_hash))
                .min_by(|a, b| {
                    a.edit_count
                        .cmp(&b.edit_count)
                        .then_with(|| a.training_loss.cmp(&b.training_loss))
                        .then_with(|| a.snapshot_hash.cmp(&b.snapshot_hash))
                })
        {
            finalists.push((*low_edit).clone());
        }

        // Pass 3: fill any remaining holdout slots by exact training rank.
        if finalists.len() < top_k {
            for cand in &non_baseline {
                if finalists.len() >= top_k {
                    break;
                }
                if !finalists
                    .iter()
                    .any(|f| f.snapshot_hash == cand.snapshot_hash)
                {
                    finalists.push((*cand).clone());
                }
            }
        }

        let mut verified = Vec::with_capacity(finalists.len());
        for mut candidate in finalists {
            if deadline.is_some_and(|limit| Instant::now() >= limit) {
                return false;
            }
            let Ok((snapshot, edits)) = self.snapshot_for(&candidate.genome) else {
                candidate.holdout_rejection = Some(Rejection::InvalidSnapshot);
                candidate.beats_baseline = Some(false);
                verified.push(candidate);
                continue;
            };
            if snapshot.math_hash() != candidate.snapshot_hash {
                candidate.holdout_rejection = Some(Rejection::InvalidSnapshot);
                candidate.beats_baseline = Some(false);
                verified.push(candidate);
                continue;
            }
            candidate.edits = edits;
            candidate.edit_count = candidate.edits.count() as u32;
            match self.measure_holdout(&snapshot) {
                Some((holdout, payouts)) => {
                    let rejection = self.check_constraints(&holdout.metrics, &payouts);
                    let loss = self.loss_for(&holdout.metrics, candidate.edit_count as usize);
                    candidate.beats_baseline = Some(rejection.is_none() && loss < base_loss);
                    candidate.holdout = Some(holdout);
                    candidate.holdout_loss = Some(loss);
                    candidate.holdout_rejection = rejection;
                }
                None => {
                    candidate.holdout_rejection = Some(Rejection::IncompleteNaturalEvidence);
                    candidate.beats_baseline = Some(false);
                }
            }
            verified.push(candidate);
        }

        verified.sort_by(|a, b| {
            a.holdout_rejection
                .is_some()
                .cmp(&b.holdout_rejection.is_some())
                .then_with(|| a.holdout_loss.cmp(&b.holdout_loss))
                .then_with(|| a.snapshot_hash.cmp(&b.snapshot_hash))
        });

        checkpoint.verified = verified;
        checkpoint.holdout_done = true;
        true
    }

    fn evaluate_genome(
        &self,
        genome: &CompactGenome,
        generation: u32,
        origin: IndividualOrigin,
        parent: Option<(u64, u32)>,
        checkpoint: &mut GeneticCheckpoint,
    ) -> Result<(GeneticCandidate, SwarmPoint, ActiveIndividual), (Rejection, Option<Metrics>)>
    {
        let (snapshot, edits) = match self.space.materialize(self.source, genome) {
            Ok(v) => v,
            Err(reason) => {
                let maybe = (generation == 0)
                    .then(|| self.measure_training(self.source).map(|(m, _)| m))
                    .flatten();
                return Err((reason, maybe));
            }
        };
        let hash = snapshot.math_hash().to_owned();
        record_seen_hash(&mut checkpoint.seen_hash_prefixes, &hash);
        let Some((metrics, payouts)) = self.measure_training(&snapshot) else {
            return Err((Rejection::IncompleteNaturalEvidence, None));
        };
        if let Some(reason) = self.check_constraints(&metrics, &payouts) {
            return Err((reason, (generation == 0).then_some(metrics)));
        }
        let edit_count = edits.count() as u32;
        let loss = self.loss_for(&metrics, edit_count as usize);
        let rtp = rtp_ppm(&metrics);
        let hit = hit_ppm(&metrics);

        let candidate = GeneticCandidate {
            generation,
            origin,
            snapshot_hash: hash.clone(),
            genome: genome.clone(),
            edits,
            edit_count,
            training_metrics: metrics,
            training_loss: loss,
            holdout: None,
            holdout_loss: None,
            holdout_rejection: None,
            beats_baseline: None,
        };
        let point = SwarmPoint {
            index: 0,
            origin,
            snapshot_hash: hash.clone(),
            rtp_ppm: rtp,
            hit_ppm: hit,
            loss_micro: loss.to_micro(),
            edits: edit_count,
            parent_rtp_ppm: parent.map(|p| p.0),
            parent_hit_ppm: parent.map(|p| p.1),
        };
        let indiv = ActiveIndividual {
            genome: genome.clone(),
            snapshot_hash: hash,
            rtp_ppm: rtp,
            hit_ppm: hit,
            loss,
            edits: edit_count,
            origin,
        };
        Ok((candidate, point, indiv))
    }

    #[allow(clippy::too_many_arguments)]
    fn evaluate_genome_cached(
        &self,
        genome: &CompactGenome,
        generation: u32,
        origin: IndividualOrigin,
        parent: Option<(u64, u32)>,
        slot: u32,
        checkpoint: &mut GeneticCheckpoint,
        cache: &mut BTreeMap<String, (Metrics, ExactLoss, GeneticEdits)>,
    ) -> Result<(GeneticCandidate, SwarmPoint, ActiveIndividual), Rejection> {
        let (snapshot, edits) = self.space.materialize(self.source, genome)?;
        let hash = snapshot.math_hash().to_owned();
        record_seen_hash(&mut checkpoint.seen_hash_prefixes, &hash);
        let edit_count = edits.count() as u32;

        let (metrics, loss) = if let Some((cached_metrics, _, _)) = cache.get(&hash) {
            // Recompute exact loss with this genome's edit_count (handles GCD-equivalent
            // independent weights that share snapshot_hash with different edit counts).
            let loss = self.loss_for(cached_metrics, edit_count as usize);
            (cached_metrics.clone(), loss)
        } else {
            let Some((metrics, payouts)) = self.measure_training(&snapshot) else {
                return Err(Rejection::IncompleteNaturalEvidence);
            };
            if let Some(reason) = self.check_constraints(&metrics, &payouts) {
                return Err(reason);
            }
            let loss = self.loss_for(&metrics, edit_count as usize);
            cache.insert(hash.clone(), (metrics.clone(), loss, edits.clone()));
            (metrics, loss)
        };

        let rtp = rtp_ppm(&metrics);
        let hit = hit_ppm(&metrics);
        let candidate = GeneticCandidate {
            generation,
            origin,
            snapshot_hash: hash.clone(),
            genome: genome.clone(),
            edits,
            edit_count,
            training_metrics: metrics,
            training_loss: loss,
            holdout: None,
            holdout_loss: None,
            holdout_rejection: None,
            beats_baseline: None,
        };
        let point = SwarmPoint {
            index: slot,
            origin,
            snapshot_hash: hash.clone(),
            rtp_ppm: rtp,
            hit_ppm: hit,
            loss_micro: loss.to_micro(),
            edits: edit_count,
            parent_rtp_ppm: parent.map(|p| p.0),
            parent_hit_ppm: parent.map(|p| p.1),
        };
        let indiv = ActiveIndividual {
            genome: genome.clone(),
            snapshot_hash: hash,
            rtp_ppm: rtp,
            hit_ppm: hit,
            loss,
            edits: edit_count,
            origin,
        };
        Ok((candidate, point, indiv))
    }

    fn loss_for(&self, metrics: &Metrics, edits: usize) -> ExactLoss {
        exact_weighted_loss(
            metrics,
            edits,
            self.space.eligible_edits(),
            self.settings.target_rtp,
            self.settings.target_hit_ppm,
            self.settings.priority,
        )
    }

    fn measure_training(&self, snapshot: &ResolvedSnapshot) -> Option<(Metrics, BTreeSet<Amount>)> {
        match &self.bank {
            EvalBank::ExactCyclic(stops)
            | EvalBank::SampledCyclic {
                training: stops, ..
            } => measure_cyclic_stops(snapshot, stops, self.settings.cap),
            EvalBank::Seeded { training, .. } => {
                measure_seeded(snapshot, training, self.settings.cap)
            }
        }
    }

    fn measure_holdout(
        &self,
        snapshot: &ResolvedSnapshot,
    ) -> Option<(HoldoutMetrics, BTreeSet<Amount>)> {
        match &self.bank {
            EvalBank::ExactCyclic(_) => None,
            EvalBank::SampledCyclic { holdout, .. } => {
                measure_cyclic_holdout(snapshot, holdout, self.settings.cap)
            }
            EvalBank::Seeded { holdout, .. } => {
                measure_seeded_holdout(snapshot, holdout, self.settings.cap)
            }
        }
    }

    fn check_constraints(
        &self,
        metrics: &Metrics,
        payouts: &BTreeSet<Amount>,
    ) -> Option<Rejection> {
        let c = &self.settings.constraints;
        let rounds = u128::from(metrics.rounds);
        let any_bound = c.min_rtp.is_some()
            || c.max_rtp.is_some()
            || c.min_hit_ppm.is_some()
            || c.max_hit_ppm.is_some();
        let exact = matches!(self.method(), Method::Exact);
        // Preserve v1 contract: hard RTP and hit-rate bounds require exact enumeration.
        if !exact && any_bound {
            return Some(Rejection::IncompleteNaturalEvidence);
        }
        if c.min_rtp
            .is_some_and(|min| metrics.total_units < u128::from(min.0) * rounds)
            || c.max_rtp
                .is_some_and(|max| metrics.total_units > u128::from(max.0) * rounds)
        {
            return Some(Rejection::RtpBounds);
        }
        let hits = u128::from(metrics.hits) * u128::from(PPM);
        if c.min_hit_ppm
            .is_some_and(|min| hits < u128::from(min) * rounds)
            || c.max_hit_ppm
                .is_some_and(|max| hits > u128::from(max) * rounds)
        {
            return Some(Rejection::HitBounds);
        }
        if c.required_payouts
            .iter()
            .any(|payout| !payouts.contains(payout))
        {
            return Some(if exact {
                Rejection::RequiredPayoutMissing
            } else {
                Rejection::RequiredPayoutUnobserved
            });
        }
        None
    }

    fn crossover_genomes(
        &self,
        a: &CompactGenome,
        b: &CompactGenome,
        rng: &mut RngState,
    ) -> CompactGenome {
        // 1. Awards: mix uniform & arithmetic midpoint crossover.
        let award_groups = a
            .award_groups
            .iter()
            .zip(&b.award_groups)
            .zip(&self.space.award_groups)
            .map(|((va, vb), group)| {
                let mode = rng.gen_range_u64(3);
                let val = match mode {
                    0 => va.0,
                    1 => vb.0,
                    _ => group
                        .domain
                        .snap_clamped(va.0 / 2 + vb.0 / 2 + (va.0 & vb.0 & 1)),
                };
                Amount(val)
            })
            .collect();

        // 2. Reel counts: per-reel either inherit A, inherit B, or blend + repair.
        let reel_counts = a
            .reel_counts
            .iter()
            .zip(&b.reel_counts)
            .map(|(ra, rb)| match rng.gen_range_u64(3) {
                0 => ra.clone(),
                1 => rb.clone(),
                _ => ra.iter().zip(rb).map(|(&x, &y)| (x + y) / 2).collect(),
            })
            .collect();

        // 3. Weights: uniform or arithmetic average.
        let base_weights = crossover_u32_vec(&a.base_weights, &b.base_weights, rng);
        let feature_weights = crossover_u32_vec(&a.feature_weights, &b.feature_weights, rng);

        // 4. Strip arrangements: inherit per reel.
        let strip_patches = a
            .strip_patches
            .iter()
            .zip(&b.strip_patches)
            .map(|(pa, pb)| {
                if rng.gen_range_u64(2) == 0 {
                    pa.clone()
                } else {
                    pb.clone()
                }
            })
            .collect();

        CompactGenome {
            award_groups,
            reel_counts,
            base_weights,
            feature_weights,
            strip_patches,
        }
    }

    fn mutate_genome(
        &self,
        genome: &mut CompactGenome,
        rng: &mut RngState,
        mut_pct: u32,
        radius_scale: f64,
        ensure_change: bool,
    ) {
        let mut changed = false;

        // 1. Mutate award groups
        for (val, group) in genome.award_groups.iter_mut().zip(&self.space.award_groups) {
            if !rng.chance_pct(mut_pct) {
                continue;
            }
            let d = group.domain;
            let total_steps = (d.max - d.min) / d.step;
            let max_jump = ((total_steps as f64 * 0.35 * radius_scale).ceil() as u64)
                .clamp(1, total_steps.max(1));
            let delta_steps = rng.triangular_delta(max_jump);
            let cur_step = (val.0 - d.min) / d.step;
            let next_step = (cur_step as i128 + i128::from(delta_steps))
                .clamp(0, i128::from(total_steps)) as u64;
            let next_val = d.min + next_step * d.step;
            if next_val != val.0 {
                val.0 = next_val;
                changed = true;
            }
        }

        // 2. Mutate reel counts via sum-preserving stop transfers (at most 5 reels,
        // so use a healthy per-reel probability independent of large paytables).
        let reel_mut_pct = mut_pct.clamp(25, 60);
        for (counts, spec) in genome.reel_counts.iter_mut().zip(&self.space.count_reels) {
            if !rng.chance_pct(reel_mut_pct) {
                continue;
            }
            let transfers = if radius_scale > 0.55 { 2 } else { 1 };
            for _ in 0..transfers {
                if transfer_reel_stop(counts, spec, rng) {
                    changed = true;
                }
            }
        }

        // 3. Mutate base weights
        if let Some(space) = &self.space.base_weights
            && mutate_weights(space, &mut genome.base_weights, rng, mut_pct, radius_scale)
        {
            changed = true;
        }

        // 4. Mutate feature weights
        if let Some(space) = &self.space.feature_weights
            && mutate_weights(
                space,
                &mut genome.feature_weights,
                rng,
                mut_pct,
                radius_scale,
            )
        {
            changed = true;
        }

        // 5. Mutate strip arrangements
        for (patch, spec) in genome
            .strip_patches
            .iter_mut()
            .zip(&self.space.strip_arrangements)
        {
            if !rng.chance_pct(mut_pct) {
                continue;
            }
            if mutate_strip_arrangement(
                patch,
                spec,
                &self.source.snapshot().definition.symbols,
                &self.space.locked_stops[spec.reel],
                &self.space.count_locks,
                rng,
            ) {
                changed = true;
            }
        }

        // Guarantee at least one mutation when requested (e.g. pure mutation offspring).
        if ensure_change && !changed {
            self.force_single_mutation(genome, rng, radius_scale);
        }
    }

    fn force_single_mutation(
        &self,
        genome: &mut CompactGenome,
        rng: &mut RngState,
        radius_scale: f64,
    ) {
        let mut families: Vec<u8> = Vec::with_capacity(5);
        if !self.space.award_groups.is_empty() {
            families.push(0);
        }
        if !self.space.count_reels.is_empty() {
            families.push(1);
        }
        if self
            .space
            .base_weights
            .as_ref()
            .is_some_and(|w| !w.genes.is_empty())
        {
            families.push(2);
        }
        if self
            .space
            .feature_weights
            .as_ref()
            .is_some_and(|w| !w.genes.is_empty())
        {
            families.push(3);
        }
        if !self.space.strip_arrangements.is_empty() {
            families.push(4);
        }
        if families.is_empty() {
            return;
        }
        let pick = families[rng.gen_range_usize(families.len())];
        match pick {
            0 => {
                let idx = rng.gen_range_usize(self.space.award_groups.len());
                let d = self.space.award_groups[idx].domain;
                let total_steps = (d.max - d.min) / d.step;
                let cur_step = (genome.award_groups[idx].0 - d.min) / d.step;
                let max_jump = ((total_steps as f64 * 0.35 * radius_scale).ceil() as u64)
                    .clamp(1, total_steps.max(1));
                let mut delta = rng.triangular_delta(max_jump);
                if delta == 0 {
                    delta = if rng.gen_range_u64(2) == 0 { 1 } else { -1 };
                }
                let next_step =
                    (cur_step as i128 + i128::from(delta)).clamp(0, i128::from(total_steps)) as u64;
                let next_step = if next_step == cur_step {
                    if cur_step < total_steps {
                        cur_step + 1
                    } else {
                        cur_step.saturating_sub(1)
                    }
                } else {
                    next_step
                };
                genome.award_groups[idx] = Amount(d.min + next_step * d.step);
            }
            1 => {
                let idx = rng.gen_range_usize(self.space.count_reels.len());
                transfer_reel_stop(
                    &mut genome.reel_counts[idx],
                    &self.space.count_reels[idx],
                    rng,
                );
            }
            2 => {
                if let Some(space) = &self.space.base_weights {
                    force_weight_mutation(space, &mut genome.base_weights, rng, radius_scale);
                }
            }
            3 => {
                if let Some(space) = &self.space.feature_weights {
                    force_weight_mutation(space, &mut genome.feature_weights, rng, radius_scale);
                }
            }
            4 => {
                let idx = rng.gen_range_usize(self.space.strip_arrangements.len());
                let spec = &self.space.strip_arrangements[idx];
                mutate_strip_arrangement(
                    &mut genome.strip_patches[idx],
                    spec,
                    &self.source.snapshot().definition.symbols,
                    &self.space.locked_stops[spec.reel],
                    &self.space.count_locks,
                    rng,
                );
            }
            _ => {}
        }
    }
}

fn transfer_reel_stop(
    counts: &mut [u32],
    spec: &super::genome::CountReelSpec,
    rng: &mut RngState,
) -> bool {
    let donors: Vec<usize> = counts
        .iter()
        .enumerate()
        .filter(|&(i, &c)| c > spec.symbols[i].min)
        .map(|(i, _)| i)
        .collect();
    let receivers: Vec<usize> = counts
        .iter()
        .enumerate()
        .filter(|&(i, &c)| c < spec.symbols[i].max)
        .map(|(i, _)| i)
        .collect();
    if donors.is_empty() || receivers.is_empty() {
        return false;
    }
    let from = donors[rng.gen_range_usize(donors.len())];
    let other_receivers: Vec<usize> = receivers.into_iter().filter(|&r| r != from).collect();
    if other_receivers.is_empty() {
        return false;
    }
    let to = other_receivers[rng.gen_range_usize(other_receivers.len())];
    counts[from] -= 1;
    counts[to] += 1;
    true
}

fn crossover_u32_vec(a: &[u32], b: &[u32], rng: &mut RngState) -> Vec<u32> {
    a.iter()
        .zip(b)
        .map(|(&x, &y)| match rng.gen_range_u64(3) {
            0 => x,
            1 => y,
            _ => x / 2 + y / 2 + (x & y & 1),
        })
        .collect()
}

fn mutate_weights(
    space: &super::genome::WeightSpace,
    values: &mut [u32],
    rng: &mut RngState,
    mut_pct: u32,
    radius_scale: f64,
) -> bool {
    let mut changed = false;
    for (val, gene) in values.iter_mut().zip(&space.genes) {
        if !rng.chance_pct(mut_pct) {
            continue;
        }
        let span = u64::from(gene.max - gene.min);
        let radius = ((span as f64 * 0.35 * radius_scale).ceil() as u64).clamp(1, span.max(1));
        let delta = rng.triangular_delta(radius);
        let next = (i64::from(*val) + delta).clamp(i64::from(gene.min), i64::from(gene.max)) as u32;
        if next != *val {
            *val = next;
            changed = true;
        }
    }
    changed
}

fn force_weight_mutation(
    space: &super::genome::WeightSpace,
    values: &mut [u32],
    rng: &mut RngState,
    radius_scale: f64,
) {
    if space.genes.is_empty() {
        return;
    }
    let idx = rng.gen_range_usize(space.genes.len());
    let gene = &space.genes[idx];
    let span = u64::from(gene.max - gene.min);
    let radius = ((span as f64 * 0.35 * radius_scale).ceil() as u64).clamp(1, span.max(1));
    let mut delta = rng.triangular_delta(radius);
    if delta == 0 {
        delta = if rng.gen_range_u64(2) == 0 { 1 } else { -1 };
    }
    let mut next =
        (i64::from(values[idx]) + delta).clamp(i64::from(gene.min), i64::from(gene.max)) as u32;
    if next == values[idx] {
        next = if values[idx] < gene.max {
            values[idx] + 1
        } else {
            values[idx].saturating_sub(1)
        };
    }
    values[idx] = next;
}

fn mutate_strip_arrangement(
    patch: &mut ReelStripPatch,
    spec: &super::genome::StripArrangementSpec,
    symbols: &[String],
    locked_stops: &BTreeSet<usize>,
    count_locks: &[CountLock],
    rng: &mut RngState,
) -> bool {
    let mut strip = spec.original.clone();
    strip.resize(patch.length, String::new());
    for (stop, sym) in &patch.stops {
        if *stop < strip.len() {
            strip[*stop].clone_from(sym);
        }
    }
    let valid_candidate = |candidate: &[String]| {
        respects_limits(candidate, &spec.limits)
            && locked_stops
                .iter()
                .all(|&stop| candidate.get(stop) == spec.original.get(stop))
            && count_locks.iter().all(|lock| {
                lock.reel != spec.reel
                    || candidate.iter().filter(|id| **id == lock.symbol_id).count()
                        == lock.count as usize
            })
    };

    // Resize mutations (both shrink below original and grow above original).
    // `keeps_arrangement_scope` requires preserving `original[..shared]` when
    // length differs from original, so start from the canonical prefix if swapped.
    if spec.min_length < spec.max_length && rng.chance_pct(45) {
        let mut base = if strip.len() == spec.original.len() && strip != spec.original {
            spec.original.clone()
        } else {
            strip.clone()
        };
        let can_grow = base.len() < spec.max_length && !symbols.is_empty();
        let can_shrink = base.len() > spec.min_length;
        let grow = match (can_grow, can_shrink) {
            (true, true) => rng.gen_range_u64(2) == 0,
            (true, false) => true,
            (false, true) => false,
            (false, false) => return false,
        };
        if grow {
            if base.len() < spec.original.len() {
                // Growing back toward original length restores the next original stop.
                base.push(spec.original[base.len()].clone());
                if valid_candidate(&base) {
                    *patch = canonical_strip_patch(spec.reel, &spec.original, &base);
                    return true;
                }
            } else {
                for _ in 0..8 {
                    let sym = symbols[rng.gen_range_usize(symbols.len())].clone();
                    let mut candidate = base.clone();
                    candidate.push(sym);
                    if valid_candidate(&candidate) {
                        *patch = canonical_strip_patch(spec.reel, &spec.original, &candidate);
                        return true;
                    }
                }
            }
        } else {
            let mut candidate = base;
            candidate.pop();
            if valid_candidate(&candidate) {
                *patch = canonical_strip_patch(spec.reel, &spec.original, &candidate);
                return true;
            }
        }
    }

    // Tail symbol mutation when strip is longer than original.
    if strip.len() > spec.original.len() && !symbols.is_empty() {
        let tail_start = spec.original.len();
        let tail_len = strip.len() - tail_start;
        for _ in 0..8 {
            let pos = tail_start + rng.gen_range_usize(tail_len);
            let sym = symbols[rng.gen_range_usize(symbols.len())].clone();
            if strip[pos] == sym {
                continue;
            }
            let prev = std::mem::replace(&mut strip[pos], sym);
            if valid_candidate(&strip) {
                *patch = canonical_strip_patch(spec.reel, &spec.original, &strip);
                return true;
            }
            strip[pos] = prev;
        }
    }

    // Same-length swap of two unlocked stops with different symbols (also allows
    // returning from a resized strip to a swapped original-length strip).
    let mut swap_strip = if strip.len() == spec.original.len() {
        strip
    } else {
        spec.original.clone()
    };
    if spec.unlocked_positions.len() >= 2 {
        for _ in 0..8 {
            let i = spec.unlocked_positions[rng.gen_range_usize(spec.unlocked_positions.len())];
            let j = spec.unlocked_positions[rng.gen_range_usize(spec.unlocked_positions.len())];
            if i == j || swap_strip[i] == swap_strip[j] {
                continue;
            }
            swap_strip.swap(i, j);
            if valid_candidate(&swap_strip) {
                *patch = canonical_strip_patch(spec.reel, &spec.original, &swap_strip);
                return true;
            }
            swap_strip.swap(i, j);
        }
    }
    false
}

fn tournament_select<'a>(
    pop: &'a [ActiveIndividual],
    k: usize,
    rng: &mut RngState,
) -> &'a ActiveIndividual {
    let mut best = &pop[rng.gen_range_usize(pop.len())];
    for _ in 1..k.min(pop.len()) {
        let challenger = &pop[rng.gen_range_usize(pop.len())];
        let cmp = challenger
            .loss
            .cmp(&best.loss)
            .then_with(|| challenger.snapshot_hash.cmp(&best.snapshot_hash));
        if cmp == Ordering::Less {
            best = challenger;
        }
    }
    best
}

fn genome_distance(a: &CompactGenome, b: &CompactGenome) -> usize {
    let aw = a
        .award_groups
        .iter()
        .zip(&b.award_groups)
        .filter(|(x, y)| x != y)
        .count();
    let rl = a
        .reel_counts
        .iter()
        .zip(&b.reel_counts)
        .filter(|(x, y)| x != y)
        .count()
        * 2;
    let bw = a
        .base_weights
        .iter()
        .zip(&b.base_weights)
        .filter(|(x, y)| x != y)
        .count();
    let fw = a
        .feature_weights
        .iter()
        .zip(&b.feature_weights)
        .filter(|(x, y)| x != y)
        .count();
    let arr = a
        .strip_patches
        .iter()
        .zip(&b.strip_patches)
        .filter(|(x, y)| x != y)
        .count()
        * 2;
    aw + rl + bw + fw + arr
}

fn upsert_archive(archive: &mut Vec<GeneticCandidate>, candidate: GeneticCandidate) {
    if let Some(existing) = archive
        .iter_mut()
        .find(|entry| entry.snapshot_hash == candidate.snapshot_hash)
    {
        // Deduplicate by snapshot_hash, preferring strictly fewer edits (e.g.
        // GCD-equivalent independent weights) or better training loss.
        if (candidate.edit_count, candidate.training_loss)
            < (existing.edit_count, existing.training_loss)
        {
            *existing = candidate;
        }
    } else {
        archive.push(candidate);
    }
    archive.sort_by(|a, b| {
        a.training_loss
            .cmp(&b.training_loss)
            .then_with(|| a.snapshot_hash.cmp(&b.snapshot_hash))
    });
    // Niche by 0.5pp (RTP, Hit) grid cells so near-identical tweaks of a single
    // lineage cannot crowd out alternative basins in the bounded archive.
    let mut per_niche: BTreeMap<(u64, u32), usize> = BTreeMap::new();
    archive.retain(|entry| {
        let key = (
            rtp_ppm(&entry.training_metrics) / 5_000,
            hit_ppm(&entry.training_metrics) / 5_000,
        );
        let count = per_niche.entry(key).or_default();
        *count += 1;
        *count <= 2
    });
    archive.truncate(MAX_ARCHIVE_SIZE);
}

fn record_seen_hash(prefixes: &mut Vec<u64>, hash: &str) {
    let prefix = u64::from_str_radix(&hash[..hash.len().min(16)], 16).unwrap_or(0);
    if let Err(pos) = prefixes.binary_search(&prefix) {
        prefixes.insert(pos, prefix);
    }
}

fn derive_seeds(domain: &[u8], sample_seed: Seed, count: u32) -> Vec<Seed> {
    (0..count)
        .map(|index| {
            Sha256::new()
                .chain_update(domain)
                .chain_update(sample_seed)
                .chain_update(index.to_be_bytes())
                .finalize()
                .into()
        })
        .collect()
}

fn draw_cyclic_tuples(
    stream_version: u32,
    lengths: [NonZeroU32; 5],
    seeds: &[Seed],
) -> Option<Vec<[u32; 5]>> {
    let mut tuples = Vec::with_capacity(seeds.len());
    for &seed in seeds {
        let mut stream = DrawStream::new(stream_version, seed).ok()?;
        let mut tuple = [0_u32; 5];
        for (stop, length) in tuple.iter_mut().zip(lengths) {
            *stop = stream.draw(length).ok()?.value;
        }
        tuples.push(tuple);
    }
    Some(tuples)
}

fn measure_cyclic_stops(
    snapshot: &ResolvedSnapshot,
    stops: &[[u32; 5]],
    cap: Amount,
) -> Option<(Metrics, BTreeSet<Amount>)> {
    let definition = &snapshot.snapshot().definition;
    let evaluator = CyclicLines::new(definition);
    let (mut total_units, mut hits) = (0_u128, 0_u32);
    let mut payouts = BTreeSet::new();
    for &tuple in stops {
        let payout = evaluator.total_at(definition, tuple, Some(cap)).ok()?;
        total_units += u128::from(payout.0);
        hits += u32::from(payout.0 != 0);
        payouts.insert(payout);
    }
    Some((
        Metrics {
            rounds: stops.len() as u32,
            hits,
            total_units,
            distinct_payouts: payouts.len(),
        },
        payouts,
    ))
}

fn measure_cyclic_holdout(
    snapshot: &ResolvedSnapshot,
    stops: &[[u32; 5]],
    cap: Amount,
) -> Option<(HoldoutMetrics, BTreeSet<Amount>)> {
    let definition = &snapshot.snapshot().definition;
    let evaluator = CyclicLines::new(definition);
    let mut stats = OnlineStats::new();
    let mut payouts = BTreeSet::new();
    for &tuple in stops {
        let payout = evaluator.total_at(definition, tuple, Some(cap)).ok()?;
        stats.push(payout.0);
        payouts.insert(payout);
    }
    Some((stats.finish(payouts.len()), payouts))
}

fn measure_seeded(
    snapshot: &ResolvedSnapshot,
    seeds: &[Seed],
    cap: Amount,
) -> Option<(Metrics, BTreeSet<Amount>)> {
    let (mut total_units, mut hits) = (0_u128, 0_u32);
    let mut payouts = BTreeSet::new();
    let rules = Rules {
        cap: Some(cap),
        ..Rules::default()
    };
    for &seed in seeds {
        let round = play_resolved_round(snapshot, seed, rules).ok()?;
        let payout = round.allocation_payout()?;
        total_units += u128::from(payout.0);
        hits += u32::from(payout.0 != 0);
        payouts.insert(payout);
    }
    Some((
        Metrics {
            rounds: seeds.len() as u32,
            hits,
            total_units,
            distinct_payouts: payouts.len(),
        },
        payouts,
    ))
}

fn measure_seeded_holdout(
    snapshot: &ResolvedSnapshot,
    seeds: &[Seed],
    cap: Amount,
) -> Option<(HoldoutMetrics, BTreeSet<Amount>)> {
    let mut stats = OnlineStats::new();
    let mut payouts = BTreeSet::new();
    let rules = Rules {
        cap: Some(cap),
        ..Rules::default()
    };
    for &seed in seeds {
        let round = play_resolved_round(snapshot, seed, rules).ok()?;
        let payout = round.allocation_payout()?;
        stats.push(payout.0);
        payouts.insert(payout);
    }
    Some((stats.finish(payouts.len()), payouts))
}

/// Welford's online variance accumulator + exact integer totals for holdout CI.
struct OnlineStats {
    rounds: u32,
    hits: u32,
    total_units: u128,
    mean: f64,
    m2: f64,
}

impl OnlineStats {
    fn new() -> Self {
        Self {
            rounds: 0,
            hits: 0,
            total_units: 0,
            mean: 0.0,
            m2: 0.0,
        }
    }

    fn push(&mut self, payout: u64) {
        self.rounds += 1;
        self.total_units += u128::from(payout);
        self.hits += u32::from(payout != 0);
        let x = payout as f64;
        let delta = x - self.mean;
        self.mean += delta / f64::from(self.rounds);
        let delta2 = x - self.mean;
        self.m2 += delta * delta2;
    }

    fn finish(self, distinct_payouts: usize) -> HoldoutMetrics {
        let n = f64::from(self.rounds.max(1));
        let variance = if self.rounds > 1 {
            self.m2 / f64::from(self.rounds - 1)
        } else {
            0.0
        };
        let se = (variance / n).sqrt();
        let rtp_se_ppm = se.round().clamp(0.0, f64::from(u32::MAX)) as u32;
        let rtp_ci95_half_ppm = (Z_95 * se).round().clamp(0.0, f64::from(u32::MAX)) as u32;

        // Wilson score 95% confidence interval for binomial hit proportion.
        let p = f64::from(self.hits) / n;
        let z2 = Z_95 * Z_95;
        let denom = 1.0 + z2 / n;
        let center = (p + z2 / (2.0 * n)) / denom;
        let margin = (Z_95 / denom) * ((p * (1.0 - p) / n) + (z2 / (4.0 * n * n))).sqrt();
        let hit_ci95_low_ppm = ((center - margin).clamp(0.0, 1.0) * f64::from(PPM)).round() as u32;
        let hit_ci95_high_ppm = ((center + margin).clamp(0.0, 1.0) * f64::from(PPM)).round() as u32;

        HoldoutMetrics {
            metrics: Metrics {
                rounds: self.rounds,
                hits: self.hits,
                total_units: self.total_units,
                distinct_payouts,
            },
            rtp_se_ppm,
            rtp_ci95_half_ppm,
            hit_ci95_low_ppm,
            hit_ci95_high_ppm,
        }
    }
}

fn rtp_ppm(metrics: &Metrics) -> u64 {
    if metrics.rounds == 0 {
        return 0;
    }
    let rounds = u128::from(metrics.rounds);
    ((metrics.total_units + rounds / 2) / rounds).min(u128::from(u64::MAX)) as u64
}

fn hit_ppm(metrics: &Metrics) -> u32 {
    if metrics.rounds == 0 {
        return 0;
    }
    let rounds = u128::from(metrics.rounds);
    let num = u128::from(metrics.hits) * u128::from(PPM);
    ((num + rounds / 2) / rounds).min(u128::from(PPM)) as u32
}

fn percentile_u64(sorted: &[u64], pct: usize) -> u64 {
    if sorted.is_empty() {
        return 0;
    }
    let idx = ((sorted.len() - 1) * pct) / 100;
    sorted[idx]
}

fn gcd_u128(mut a: u128, mut b: u128) -> u128 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

/// Exact 128×128 -> 256-bit unsigned product `(high, low)`.
fn mul_u128_wide(a: u128, b: u128) -> (u128, u128) {
    let a_lo = a & 0xffff_ffff_ffff_ffff;
    let a_hi = a >> 64;
    let b_lo = b & 0xffff_ffff_ffff_ffff;
    let b_hi = b >> 64;

    let p0 = a_lo * b_lo;
    let p1 = a_lo * b_hi;
    let p2 = a_hi * b_lo;
    let p3 = a_hi * b_hi;

    let mid = (p0 >> 64) + (p1 & 0xffff_ffff_ffff_ffff) + (p2 & 0xffff_ffff_ffff_ffff);
    let lo = (p0 & 0xffff_ffff_ffff_ffff) | (mid << 64);
    let hi = p3 + (p1 >> 64) + (p2 >> 64) + (mid >> 64);
    (hi, lo)
}

/// Exact 256×128 -> 384-bit unsigned product `(top, mid, low)` for exact comparisons.
fn mul_u256_u128((hi, lo): (u128, u128), factor: u128) -> (u128, u128, u128) {
    let (c0, r0) = mul_u128_wide(lo, factor);
    let (c1, r1) = mul_u128_wide(hi, factor);
    let (mid, carry) = r1.overflowing_add(c0);
    let top = c1 + u128::from(carry);
    (top, mid, r0)
}
