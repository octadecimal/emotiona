use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

use crate::{
    Amount, Definition, free_spins, grid_effects, independent, lines,
    resolution::{ResolvedSnapshot, read_canonical_lines},
    win_rules,
};

use super::{
    AwardBounds, AwardEdit, CountEdit, PPM, Rejection, StopLock,
    genetic::{DeterministicRng, GeneticSettings},
    parameters::rebuild,
    variants::{ArrangementLimit, StripPatch, normalized_weights, respects_limits},
};

pub(super) const MAX_V2_AWARDS: usize = 256;
pub(super) const MAX_V2_COUNTS: usize = 5 * 64;
pub(super) const MAX_V2_WEIGHTS: usize = 128;
pub(super) const MAX_V2_ARRANGEMENTS: usize = 5;
pub(super) const MAX_V2_AWARD_ORDER: usize = 1024;
pub(super) const MAX_V2_TIES: usize = 256;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum SupportBlockReason {
    MaximumReturnPolicy,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneSupport {
    pub awards: bool,
    pub reel_counts: bool,
    pub base_weights: bool,
    pub feature_weights: bool,
    pub strip_arrangement: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocked_reason: Option<SupportBlockReason>,
}

impl GeneSupport {
    /// Enforce the Gene × Evaluator support matrix deterministically.
    /// All four Maximum Return policies (`HardStop`, `CappedContinuation`,
    /// `NaturalLimit`, and `PoolExclusion`) are supported in `lines-optimizer-v2`.
    pub fn for_snapshot(source: &ResolvedSnapshot) -> Self {
        let version = source.snapshot().evaluator_version;
        let supported_evaluator = matches!(
            version,
            lines::LINES_EVALUATOR_VERSION
                | independent::EVALUATOR_VERSION
                | win_rules::EVALUATOR_VERSION
                | win_rules::TOPOLOGY_EVALUATOR_VERSION
                | free_spins::EVALUATOR_VERSION
                | grid_effects::EVALUATOR_VERSION
        );
        if !supported_evaluator {
            return Self {
                awards: false,
                reel_counts: false,
                base_weights: false,
                feature_weights: false,
                strip_arrangement: false,
                blocked_reason: None,
            };
        }
        let base_is_independent = source.snapshot().definition.independent_weights.is_some();
        let feature_has_independent = source
            .free_spins()
            .is_some_and(|fs| fs.definition.independent_weights.is_some());
        Self {
            awards: true,
            reel_counts: !base_is_independent,
            base_weights: base_is_independent,
            feature_weights: feature_has_independent,
            strip_arrangement: !base_is_independent,
            blocked_reason: None,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WeightBounds {
    pub symbol_id: String,
    pub min: u32,
    pub max: u32,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WeightGeneSpec {
    /// Raw pre-normalization baseline weights for all enabled symbols (sorted by `symbol_id`).
    pub baseline: Vec<(String, u32)>,
    /// Adjustable symbol weight bounds referring to symbols present in `baseline`.
    pub bounds: Vec<WeightBounds>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StripArrangementBounds {
    pub reel: usize,
    pub min_length: usize,
    pub max_length: usize,
    #[serde(default)]
    pub limits: Vec<ArrangementLimit>,
    #[serde(default)]
    pub fill_symbols: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeightEdit {
    pub symbol_id: String,
    pub weight: u32,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StripArrangementEdit {
    pub reel: usize,
    pub patch: StripPatch,
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneticEdits {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub awards: Vec<AwardEdit>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub counts: Vec<CountEdit>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub base_weights: Vec<WeightEdit>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub feature_weights: Vec<WeightEdit>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub strip_arrangements: Vec<StripArrangementEdit>,
}

impl GeneticEdits {
    pub fn len(&self) -> usize {
        self.awards.len()
            + self.counts.len()
            + self.base_weights.len()
            + self.feature_weights.len()
            + self.strip_arrangements.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// Compact full-genome representation persisted with archived champions so any
/// candidate can be deterministically reconstructed via `GeneSpace::snapshot_for`.
#[derive(Clone, Debug, Default, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompactGenome {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub awards: Vec<Amount>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reel_counts: Vec<Vec<u32>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub base_weights: Vec<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub feature_weights: Vec<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub strip_arrangements: Vec<StripPatch>,
}

struct LinesMathParts<'a> {
    header: [&'a RawValue; 7],
    source: &'a RawValue,
    lines: &'a RawValue,
    awards: &'a RawValue,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct IndependentSourceRef<'a> {
    independent_weights: &'a [(String, u32)],
}

impl<'a> LinesMathParts<'a> {
    fn parse(bytes: &'a [u8]) -> Option<Self> {
        let items: [&RawValue; 10] = serde_json::from_slice(bytes).ok()?;
        let [
            tag,
            version,
            def_version,
            eval_version,
            stream,
            mode_id,
            symbols,
            source,
            lines,
            awards,
        ] = items;
        if tag.get() != r#""emotiona-lines-math""# {
            return None;
        }
        Some(Self {
            header: [
                tag,
                version,
                def_version,
                eval_version,
                stream,
                mode_id,
                symbols,
            ],
            source,
            lines,
            awards,
        })
    }

    fn serialize_raw(
        &self,
        new_strips: Option<&[Vec<String>; 5]>,
        new_weights: Option<&[(String, u32)]>,
        new_awards: Option<&[(&str, usize, Amount)]>,
    ) -> Result<Box<RawValue>, Rejection> {
        let [
            tag,
            version,
            def_version,
            eval_version,
            stream,
            mode_id,
            symbols,
        ] = self.header;
        let source_raw: Box<RawValue> = match (new_strips, new_weights) {
            (Some(strips), None) => {
                serde_json::value::to_raw_value(strips).map_err(|_| Rejection::InvalidSnapshot)?
            }
            (None, Some(weights)) => serde_json::value::to_raw_value(&IndependentSourceRef {
                independent_weights: weights,
            })
            .map_err(|_| Rejection::InvalidSnapshot)?,
            (None, None) => self.source.to_owned(),
            (Some(_), Some(_)) => return Err(Rejection::InvalidSnapshot),
        };
        let awards_raw: Box<RawValue> = match new_awards {
            Some(awards) => {
                serde_json::value::to_raw_value(awards).map_err(|_| Rejection::InvalidSnapshot)?
            }
            None => self.awards.to_owned(),
        };
        serde_json::value::to_raw_value(&(
            tag,
            version,
            def_version,
            eval_version,
            stream,
            mode_id,
            symbols,
            source_raw,
            self.lines,
            awards_raw,
        ))
        .map_err(|_| Rejection::InvalidSnapshot)
    }
}

struct CanonicalPatcher<'a> {
    maximum_return: Option<(&'a RawValue, &'a RawValue)>,
    inner: InnerPatcher<'a>,
}

enum InnerPatcher<'a> {
    Classic(LinesMathParts<'a>),
    WinRules {
        tag: &'a RawValue,
        version: &'a RawValue,
        base: LinesMathParts<'a>,
        rules: &'a RawValue,
    },
    FreeSpins {
        tag: &'a RawValue,
        version: &'a RawValue,
        base_tag: &'a RawValue,
        base_version: &'a RawValue,
        base: LinesMathParts<'a>,
        rules: &'a RawValue,
        feature: LinesMathParts<'a>,
        config: &'a RawValue,
        mirror_awards: bool,
        mirror_source: bool,
    },
    GridEffects {
        tag: &'a RawValue,
        version: &'a RawValue,
        base_tag: &'a RawValue,
        base_version: &'a RawValue,
        base: LinesMathParts<'a>,
        rules: &'a RawValue,
        config: &'a RawValue,
    },
}

impl<'a> CanonicalPatcher<'a> {
    fn parse(
        source: &'a ResolvedSnapshot,
        has_feature_weight_gene: bool,
        mirror_feature_source: Option<bool>,
    ) -> Option<Self> {
        let bytes = source.canonical_math();
        let (maximum_return, inner_bytes) =
            if bytes.starts_with(br#"["emotiona-maximum-return-math","#) {
                let [mr_tag, inner_raw, policy_raw]: [&RawValue; 3] =
                    serde_json::from_slice(bytes).ok()?;
                (Some((mr_tag, policy_raw)), inner_raw.get().as_bytes())
            } else {
                (None, bytes)
            };
        let inner = InnerPatcher::parse(
            source,
            inner_bytes,
            has_feature_weight_gene,
            mirror_feature_source,
        )?;
        Some(Self {
            maximum_return,
            inner,
        })
    }

    fn materialize(
        &self,
        source: &ResolvedSnapshot,
        base_strips: Option<&[Vec<String>; 5]>,
        base_weights: Option<&[(String, u32)]>,
        feature_weights: Option<&[(String, u32)]>,
        awards: Option<&[Amount]>,
    ) -> Result<ResolvedSnapshot, Rejection> {
        let inner_bytes = self.inner.materialize_bytes(
            source,
            base_strips,
            base_weights,
            feature_weights,
            awards,
        )?;
        let bytes = if let Some((mr_tag, policy_raw)) = self.maximum_return {
            let inner_raw = serde_json::from_slice::<&RawValue>(&inner_bytes)
                .map_err(|_| Rejection::InvalidSnapshot)?;
            serde_json::to_vec(&(mr_tag, inner_raw, policy_raw))
                .map_err(|_| Rejection::InvalidSnapshot)?
        } else {
            inner_bytes
        };
        read_canonical_lines(&bytes).map_err(|_| Rejection::InvalidSnapshot)
    }
}

impl<'a> InnerPatcher<'a> {
    fn parse(
        source: &'a ResolvedSnapshot,
        bytes: &'a [u8],
        has_feature_weight_gene: bool,
        mirror_feature_source: Option<bool>,
    ) -> Option<Self> {
        if bytes.starts_with(br#"["emotiona-maximum-return-math","#) {
            return None;
        }
        if bytes.starts_with(br#"["emotiona-grid-effects-math","#) {
            let [tag, version, base_raw, config]: [&RawValue; 4] =
                serde_json::from_slice(bytes).ok()?;
            let [base_tag, base_version, inner_raw, rules]: [&RawValue; 4] =
                serde_json::from_slice(base_raw.get().as_bytes()).ok()?;
            let base = LinesMathParts::parse(inner_raw.get().as_bytes())?;
            return Some(Self::GridEffects {
                tag,
                version,
                base_tag,
                base_version,
                base,
                rules,
                config,
            });
        }
        if bytes.starts_with(br#"["emotiona-free-spins-math","#) {
            let [tag, version, base_raw, feature_raw, config]: [&RawValue; 5] =
                serde_json::from_slice(bytes).ok()?;
            let [base_tag, base_version, inner_raw, rules]: [&RawValue; 4] =
                serde_json::from_slice(base_raw.get().as_bytes()).ok()?;
            let base = LinesMathParts::parse(inner_raw.get().as_bytes())?;
            let feature = LinesMathParts::parse(feature_raw.get().as_bytes())?;
            let mirror_awards = base.awards.get() == feature.awards.get();
            let base_def = &source.snapshot().definition;
            let feat_def = &source.free_spins()?.definition;
            let same_source_kind =
                base_def.independent_weights.is_some() == feat_def.independent_weights.is_some();
            let mirror_source = if has_feature_weight_gene || !same_source_kind {
                false
            } else if base_def.independent_weights.is_none() {
                mirror_feature_source.unwrap_or(base_def.strips == feat_def.strips)
            } else {
                mirror_feature_source
                    .unwrap_or(base_def.independent_weights == feat_def.independent_weights)
            };
            return Some(Self::FreeSpins {
                tag,
                version,
                base_tag,
                base_version,
                base,
                rules,
                feature,
                config,
                mirror_awards,
                mirror_source,
            });
        }
        if bytes.starts_with(br#"["emotiona-win-rules-math","#) {
            let [tag, version, inner_raw, rules]: [&RawValue; 4] =
                serde_json::from_slice(bytes).ok()?;
            let base = LinesMathParts::parse(inner_raw.get().as_bytes())?;
            return Some(Self::WinRules {
                tag,
                version,
                base,
                rules,
            });
        }
        Some(Self::Classic(LinesMathParts::parse(bytes)?))
    }

    fn materialize_bytes(
        &self,
        source: &ResolvedSnapshot,
        base_strips: Option<&[Vec<String>; 5]>,
        base_weights: Option<&[(String, u32)]>,
        feature_weights: Option<&[(String, u32)]>,
        awards: Option<&[Amount]>,
    ) -> Result<Vec<u8>, Rejection> {
        let base_def = &source.snapshot().definition;
        let award_tuples: Option<Vec<(&str, usize, Amount)>> = awards.map(|values| {
            base_def
                .awards
                .iter()
                .zip(values)
                .map(|(award, &amount)| (award.symbol_id.as_str(), award.count, amount))
                .collect()
        });
        let award_slice = award_tuples.as_deref();
        match self {
            Self::Classic(parts) => {
                let raw = parts.serialize_raw(base_strips, base_weights, award_slice)?;
                Ok(raw.get().as_bytes().to_vec())
            }
            Self::WinRules {
                tag,
                version,
                base,
                rules,
            } => {
                let inner = base.serialize_raw(base_strips, base_weights, award_slice)?;
                serde_json::to_vec(&(tag, version, inner, rules))
                    .map_err(|_| Rejection::InvalidSnapshot)
            }
            Self::FreeSpins {
                tag,
                version,
                base_tag,
                base_version,
                base,
                rules,
                feature,
                config,
                mirror_awards,
                mirror_source,
            } => {
                let inner_base = base.serialize_raw(base_strips, base_weights, award_slice)?;
                let base_wrapped =
                    serde_json::value::to_raw_value(&(base_tag, base_version, inner_base, rules))
                        .map_err(|_| Rejection::InvalidSnapshot)?;
                let (feat_strips, feat_weights) = if let Some(fw) = feature_weights {
                    (None, Some(fw))
                } else if *mirror_source {
                    (base_strips, base_weights)
                } else {
                    (None, None)
                };
                let feat_awards = if *mirror_awards { award_slice } else { None };
                let feature_raw = feature.serialize_raw(feat_strips, feat_weights, feat_awards)?;
                serde_json::to_vec(&(tag, version, base_wrapped, feature_raw, config))
                    .map_err(|_| Rejection::InvalidSnapshot)
            }
            Self::GridEffects {
                tag,
                version,
                base_tag,
                base_version,
                base,
                rules,
                config,
            } => {
                let inner_base = base.serialize_raw(base_strips, base_weights, award_slice)?;
                let base_wrapped =
                    serde_json::value::to_raw_value(&(base_tag, base_version, inner_base, rules))
                        .map_err(|_| Rejection::InvalidSnapshot)?;
                serde_json::to_vec(&(tag, version, base_wrapped, config))
                    .map_err(|_| Rejection::InvalidSnapshot)
            }
        }
    }
}

#[derive(Clone, Debug)]
struct AwardAxis {
    indices: Vec<usize>,
    min: u64,
    max: u64,
    step: u64,
    baseline: u64,
}

impl AwardAxis {
    fn snap(&self, value: u64) -> u64 {
        let clamped = value.clamp(self.min, self.max);
        let rem = clamped % self.step;
        let down = clamped - rem;
        let up = down.saturating_add(self.step);
        if down < self.min {
            up.min(self.max)
        } else if up > self.max || clamped - down <= up - clamped {
            down
        } else {
            up
        }
    }

    fn ceil_grid(&self, lower: u64) -> u64 {
        let target = lower.max(self.min);
        let rem = target % self.step;
        let aligned = if rem == 0 {
            target
        } else {
            target.saturating_add(self.step - rem)
        };
        if aligned <= self.max {
            aligned
        } else {
            self.floor_grid(self.max)
        }
    }

    fn floor_grid(&self, upper: u64) -> u64 {
        let target = upper.min(self.max);
        let aligned = target - (target % self.step);
        if aligned >= self.min {
            aligned
        } else {
            self.ceil_grid(self.min)
        }
    }

    fn step_count(&self) -> u64 {
        let first = self.ceil_grid(self.min);
        let last = self.floor_grid(self.max);
        if last < first {
            1
        } else {
            (last - first) / self.step + 1
        }
    }

    fn value_at_step(&self, idx: u64) -> u64 {
        let first = self.ceil_grid(self.min);
        (first + idx.saturating_mul(self.step)).min(self.floor_grid(self.max))
    }
}

#[derive(Clone, Debug)]
struct CountRule {
    symbol: String,
    min: u32,
    max: u32,
    baseline: u32,
}

#[derive(Clone, Debug)]
struct ReelCountGroup {
    reel: usize,
    slots: u32,
    rules: Vec<CountRule>,
}

#[derive(Clone, Debug)]
struct WeightRule {
    baseline_index: usize,
    symbol: String,
    min: u32,
    max: u32,
    baseline: u32,
}

#[derive(Clone, Debug)]
struct WeightGeneSpace {
    baseline: Vec<(String, u32)>,
    rules: Vec<WeightRule>,
    has_fixed_positive: bool,
}

#[derive(Clone, Debug)]
struct ArrangementGeneSpace {
    reel: usize,
    min_length: usize,
    max_length: usize,
    limits: Vec<ArrangementLimit>,
    fill_symbols: Vec<String>,
    locked_stops: BTreeSet<usize>,
    count_locks: Vec<(String, u32)>,
}

pub struct GeneSpace<'a> {
    source: &'a ResolvedSnapshot,
    support: GeneSupport,
    patcher: CanonicalPatcher<'a>,
    award_axes: Vec<AwardAxis>,
    /// Map from `definition.awards` index -> `award_axes` index (if adjustable).
    award_to_axis: Vec<Option<usize>>,
    award_order: Vec<(usize, usize)>,
    reel_counts: Vec<ReelCountGroup>,
    locked_stops: [BTreeSet<usize>; 5],
    base_weights: Option<WeightGeneSpace>,
    feature_weights: Option<WeightGeneSpace>,
    strip_arrangements: Vec<ArrangementGeneSpace>,
    eligible_edits: usize,
}

fn gcd_u64(mut a: u64, mut b: u64) -> u64 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

fn build_award_axis(
    group: Vec<usize>,
    bounds: &BTreeMap<usize, &AwardBounds>,
    definition: &Definition,
) -> Option<Option<AwardAxis>> {
    let baseline = definition.awards[*group.first()?].amount.0;
    if group
        .iter()
        .any(|&i| definition.awards[i].amount.0 != baseline)
    {
        return None;
    }
    let (mut min, mut max, mut step) = (1_u64, u64::MAX, 1_u64);
    for index in &group {
        let Some(rule) = bounds.get(index) else {
            // A tie to a locked award fixes the entire group.
            return Some(None);
        };
        min = min.max(rule.min.0);
        max = max.min(rule.max.0);
        let g = gcd_u64(step, rule.increment.0);
        step = (step / g).checked_mul(rule.increment.0)?;
    }
    if !(min..=max).contains(&baseline) || !baseline.is_multiple_of(step) {
        return None;
    }
    let axis = AwardAxis {
        indices: group,
        min,
        max,
        step,
        baseline,
    };
    Some((axis.step_count() > 1).then_some(axis))
}

fn build_weight_space(spec: &WeightGeneSpec, definition: &Definition) -> Option<WeightGeneSpace> {
    let expected = definition.independent_weights.as_ref()?;
    if spec.baseline.len() > definition.symbols.len()
        || !spec.baseline.windows(2).all(|p| p[0].0 < p[1].0)
        || !spec
            .baseline
            .iter()
            .all(|(id, w)| definition.symbols.contains(id) && *w <= independent::MAX_WEIGHT)
        || normalized_weights(&spec.baseline).as_ref() != Some(expected)
    {
        return None;
    }
    let mut seen = BTreeSet::new();
    let mut rules = Vec::new();
    for bound in &spec.bounds {
        if !seen.insert(bound.symbol_id.as_str())
            || bound.min > bound.max
            || bound.max > independent::MAX_WEIGHT
        {
            return None;
        }
        let baseline_index = spec
            .baseline
            .binary_search_by(|(id, _)| id.as_str().cmp(bound.symbol_id.as_str()))
            .ok()?;
        let baseline_val = spec.baseline[baseline_index].1;
        if !(bound.min..=bound.max).contains(&baseline_val) {
            return None;
        }
        if bound.min < bound.max {
            rules.push(WeightRule {
                baseline_index,
                symbol: bound.symbol_id.clone(),
                min: bound.min,
                max: bound.max,
                baseline: baseline_val,
            });
        }
    }
    rules.sort_unstable_by(|a, b| a.symbol.cmp(&b.symbol));
    let adjustable_indices: BTreeSet<usize> = rules.iter().map(|r| r.baseline_index).collect();
    let has_fixed_positive = spec
        .baseline
        .iter()
        .enumerate()
        .any(|(i, (_, w))| !adjustable_indices.contains(&i) && *w > 0);
    if !has_fixed_positive && !rules.iter().any(|r| r.max > 0) {
        return None;
    }
    Some(WeightGeneSpace {
        baseline: spec.baseline.clone(),
        rules,
        has_fixed_positive,
    })
}

impl<'a> GeneSpace<'a> {
    pub fn new(source: &'a ResolvedSnapshot, settings: &GeneticSettings) -> Option<Self> {
        let support = GeneSupport::for_snapshot(source);
        if support.blocked_reason.is_some() {
            return None;
        }
        if (!support.awards && !settings.awards.is_empty())
            || (!support.reel_counts && !settings.counts.is_empty())
            || (!support.base_weights && settings.base_weights.is_some())
            || (!support.feature_weights && settings.feature_weights.is_some())
            || (!support.strip_arrangement && !settings.strip_arrangements.is_empty())
        {
            return None;
        }
        let patcher = CanonicalPatcher::parse(
            source,
            settings.feature_weights.is_some(),
            settings.mirror_feature_source,
        )?;
        let definition = &source.snapshot().definition;

        // 1. Awards
        let award_index = |symbol: &str, count: usize| {
            definition
                .awards
                .binary_search_by(|award| {
                    (award.symbol_id.as_str(), award.count).cmp(&(symbol, count))
                })
                .ok()
        };
        let mut award_bounds = BTreeMap::new();
        for award in &settings.awards {
            let i = award_index(&award.symbol_id, award.count)?;
            let current = definition.awards[i].amount.0;
            if award.min.0 == 0
                || !(award.min..=award.max).contains(&Amount(current))
                || award.increment.0 == 0
                || !current.is_multiple_of(award.increment.0)
                || award_bounds.insert(i, award).is_some()
            {
                return None;
            }
        }

        let mut tied = BTreeSet::new();
        let mut axes_map = BTreeMap::new();
        for group in &settings.ties {
            if group.len() < 2 {
                return None;
            }
            let mut members = Vec::new();
            for key in group {
                let i = award_index(&key.symbol_id, key.count)?;
                if !tied.insert(i) {
                    return None;
                }
                members.push(i);
            }
            members.sort_unstable();
            if let Some(axis) = build_award_axis(members.clone(), &award_bounds, definition)? {
                axes_map.insert(members[0], axis);
            }
        }
        for i in award_bounds.keys().copied().filter(|i| !tied.contains(i)) {
            if let Some(axis) = build_award_axis(vec![i], &award_bounds, definition)? {
                axes_map.insert(i, axis);
            }
        }
        let award_axes: Vec<AwardAxis> = axes_map.into_values().collect();
        let mut award_to_axis = vec![None; definition.awards.len()];
        for (axis_idx, axis) in award_axes.iter().enumerate() {
            for &award_idx in &axis.indices {
                award_to_axis[award_idx] = Some(axis_idx);
            }
        }

        let mut order = BTreeSet::new();
        for [low, high] in &settings.award_order {
            let pair = (
                award_index(&low.symbol_id, low.count)?,
                award_index(&high.symbol_id, high.count)?,
            );
            if pair.0 == pair.1 || !order.insert(pair) {
                return None;
            }
        }
        // Preserve match progression for every symbol.
        for (i, pair) in definition.awards.windows(2).enumerate() {
            if pair[0].symbol_id == pair[1].symbol_id {
                order.insert((i, i + 1));
            }
        }

        // 2. Stop locks and count locks
        let mut locked_stops: [BTreeSet<usize>; 5] = Default::default();
        for &StopLock { reel, stop } in &settings.stop_locks {
            if !support.reel_counts {
                return None;
            }
            if stop >= definition.strips.get(reel)?.len() || !locked_stops[reel].insert(stop) {
                return None;
            }
        }
        let mut locked_counts_map: BTreeMap<(usize, String), u32> = BTreeMap::new();
        for lock in &settings.count_locks {
            if !support.reel_counts {
                return None;
            }
            let strip = definition.strips.get(lock.reel)?;
            if definition.symbols.binary_search(&lock.symbol_id).is_err()
                || strip.iter().filter(|id| **id == lock.symbol_id).count() != lock.count as usize
                || locked_counts_map
                    .insert((lock.reel, lock.symbol_id.clone()), lock.count)
                    .is_some()
            {
                return None;
            }
        }

        // 3. Reel counts vs strip arrangements mutual exclusion per reel
        let mut arrangement_reels = BTreeSet::new();
        let mut strip_arrangements = Vec::new();
        for arr in &settings.strip_arrangements {
            if arr.reel >= 5 || !arrangement_reels.insert(arr.reel) {
                return None;
            }
            let strip = definition.strips.get(arr.reel)?;
            if !(1..=4096).contains(&arr.min_length)
                || !(arr.min_length..=4096).contains(&arr.max_length)
                || !(arr.min_length..=arr.max_length).contains(&strip.len())
                || arr.limits.len() > definition.symbols.len()
                || !arr.limits.iter().all(|limit| {
                    definition.symbols.contains(&limit.symbol_id)
                        && limit.min_separation < 4096
                        && (1..=4096).contains(&limit.max_stack)
                        && limit.max_visible <= 3
                })
                || !respects_limits(strip, &arr.limits)
            {
                return None;
            }
            let reel_count_locks: Vec<(String, u32)> = locked_counts_map
                .iter()
                .filter(|((r, _), _)| *r == arr.reel)
                .map(|((_, sym), &cnt)| (sym.clone(), cnt))
                .collect();
            let fill_symbols = if arr.fill_symbols.is_empty() {
                definition
                    .symbols
                    .iter()
                    .filter(|sym| !reel_count_locks.iter().any(|(locked, _)| locked == *sym))
                    .cloned()
                    .collect()
            } else {
                if !arr
                    .fill_symbols
                    .iter()
                    .all(|sym| definition.symbols.contains(sym))
                {
                    return None;
                }
                arr.fill_symbols.clone()
            };
            strip_arrangements.push(ArrangementGeneSpace {
                reel: arr.reel,
                min_length: arr.min_length,
                max_length: arr.max_length,
                limits: arr.limits.clone(),
                fill_symbols,
                locked_stops: locked_stops[arr.reel].clone(),
                count_locks: reel_count_locks,
            });
        }
        strip_arrangements.sort_unstable_by_key(|a| a.reel);

        // 4. Reel counts
        let mut per_reel_counts: [Vec<CountRule>; 5] = Default::default();
        let mut count_keys = BTreeSet::new();
        for rule in &settings.counts {
            if arrangement_reels.contains(&rule.reel) {
                return None;
            }
            let strip = definition.strips.get(rule.reel)?;
            if definition.symbols.binary_search(&rule.symbol_id).is_err()
                || !count_keys.insert((rule.reel, &rule.symbol_id))
                || rule.max as usize > strip.len()
            {
                return None;
            }
            let baseline = strip.iter().filter(|id| **id == rule.symbol_id).count() as u32;
            let fixed = locked_stops[rule.reel]
                .iter()
                .filter(|&&stop| strip[stop] == rule.symbol_id)
                .count() as u32;
            let min = rule.min.max(fixed);
            let max = rule.max;
            if !(min..=max).contains(&baseline) {
                return None;
            }
            if min != max && !locked_counts_map.contains_key(&(rule.reel, rule.symbol_id.clone())) {
                per_reel_counts[rule.reel].push(CountRule {
                    symbol: rule.symbol_id.clone(),
                    min,
                    max,
                    baseline,
                });
            }
        }
        let mut reel_counts = Vec::new();
        for (reel, mut rules) in per_reel_counts.into_iter().enumerate() {
            rules.sort_unstable_by(|a, b| a.symbol.cmp(&b.symbol));
            let slots: u32 = rules.iter().map(|r| r.baseline).sum();
            let min_sum: u32 = rules.iter().map(|r| r.min).sum();
            let max_sum: u32 = rules.iter().map(|r| r.max).sum();
            for rule in &mut rules {
                let other_min = min_sum - rule.min;
                let other_max = max_sum - rule.max;
                rule.min = rule.min.max(slots.saturating_sub(other_max));
                rule.max = rule.max.min(slots.saturating_sub(other_min));
            }
            rules.retain(|r| r.min < r.max);
            if rules.len() >= 2 {
                let adjusted_slots: u32 = rules.iter().map(|r| r.baseline).sum();
                reel_counts.push(ReelCountGroup {
                    reel,
                    slots: adjusted_slots,
                    rules,
                });
            }
        }

        // 5. Base & Feature independent weights
        let base_weights = match &settings.base_weights {
            Some(spec) => Some(build_weight_space(spec, definition)?),
            None => None,
        };
        let feature_weights = match &settings.feature_weights {
            Some(spec) => Some(build_weight_space(spec, &source.free_spins()?.definition)?),
            None => None,
        };

        let eligible_edits = award_axes.iter().map(|a| a.indices.len()).sum::<usize>()
            + reel_counts.iter().map(|g| g.rules.len()).sum::<usize>()
            + base_weights.as_ref().map_or(0, |w| w.rules.len())
            + feature_weights.as_ref().map_or(0, |w| w.rules.len())
            + strip_arrangements.len();

        Some(Self {
            source,
            support,
            patcher,
            award_axes,
            award_to_axis,
            award_order: order.into_iter().collect(),
            reel_counts,
            locked_stops,
            base_weights,
            feature_weights,
            strip_arrangements,
            eligible_edits,
        })
    }

    pub fn support(&self) -> GeneSupport {
        self.support
    }

    pub fn eligible_edits(&self) -> usize {
        self.eligible_edits
    }

    pub fn has_adjustable_genes(&self) -> bool {
        self.eligible_edits > 0
    }

    pub fn baseline_genome(&self) -> CompactGenome {
        CompactGenome {
            awards: self.award_axes.iter().map(|a| Amount(a.baseline)).collect(),
            reel_counts: self
                .reel_counts
                .iter()
                .map(|g| g.rules.iter().map(|r| r.baseline).collect())
                .collect(),
            base_weights: self
                .base_weights
                .as_ref()
                .map_or_else(Vec::new, |w| w.rules.iter().map(|r| r.baseline).collect()),
            feature_weights: self
                .feature_weights
                .as_ref()
                .map_or_else(Vec::new, |w| w.rules.iter().map(|r| r.baseline).collect()),
            strip_arrangements: self
                .strip_arrangements
                .iter()
                .map(|a| StripPatch {
                    length: self.source.snapshot().definition.strips[a.reel].len(),
                    stops: Vec::new(),
                })
                .collect(),
        }
    }

    /// Deterministically repair a genome so it satisfies bounds, ties, award ordering,
    /// reel count sums, and positive weight sums whenever possible.
    pub fn repair(&self, genome: &mut CompactGenome, rng: &mut DeterministicRng) {
        // 1. Awards: snap to grid + iterative monotone order projection.
        for (axis, amount) in self.award_axes.iter().zip(&mut genome.awards) {
            *amount = Amount(axis.snap(amount.0));
        }
        if !self.award_order.is_empty() && !self.award_axes.is_empty() {
            let def = &self.source.snapshot().definition;
            let mut values: Vec<u64> = def.awards.iter().map(|a| a.amount.0).collect();
            for (axis, amount) in self.award_axes.iter().zip(&genome.awards) {
                for &idx in &axis.indices {
                    values[idx] = amount.0;
                }
            }
            let max_passes = (self.award_axes.len() + 2).min(32);
            for _ in 0..max_passes {
                let mut changed = false;
                // Forward pass: lift high when adjustable, else push low down.
                for &(low, high) in &self.award_order {
                    if values[low] > values[high] {
                        if let Some(high_axis) = self.award_to_axis[high] {
                            let lifted = self.award_axes[high_axis].ceil_grid(values[low]);
                            if lifted != values[high] {
                                for &idx in &self.award_axes[high_axis].indices {
                                    values[idx] = lifted;
                                }
                                changed = true;
                            }
                        }
                        if values[low] > values[high]
                            && let Some(low_axis) = self.award_to_axis[low]
                        {
                            let lowered = self.award_axes[low_axis].floor_grid(values[high]);
                            if lowered != values[low] {
                                for &idx in &self.award_axes[low_axis].indices {
                                    values[idx] = lowered;
                                }
                                changed = true;
                            }
                        }
                    }
                }
                if !changed {
                    break;
                }
            }
            for (axis, amount) in self.award_axes.iter().zip(&mut genome.awards) {
                *amount = Amount(values[axis.indices[0]]);
            }
        }

        // 2. Reel counts: clamp to [min, max] and rebalance sum to `slots`.
        for (group, counts) in self.reel_counts.iter().zip(&mut genome.reel_counts) {
            for (rule, count) in group.rules.iter().zip(counts.iter_mut()) {
                *count = (*count).clamp(rule.min, rule.max);
            }
            let mut sum: u32 = counts.iter().sum();
            let n = counts.len();
            let mut guard = 0usize;
            while sum != group.slots && guard < 1024 {
                guard += 1;
                let start = rng.gen_usize(n);
                let mut adjusted = false;
                for offset in 0..n {
                    let i = (start + offset) % n;
                    if sum > group.slots && counts[i] > group.rules[i].min {
                        let diff = (counts[i] - group.rules[i].min).min(sum - group.slots);
                        let step = if diff > 1 { 1 + rng.gen_u32(diff) } else { 1 };
                        counts[i] -= step;
                        sum -= step;
                        adjusted = true;
                        break;
                    } else if sum < group.slots && counts[i] < group.rules[i].max {
                        let diff = (group.rules[i].max - counts[i]).min(group.slots - sum);
                        let step = if diff > 1 { 1 + rng.gen_u32(diff) } else { 1 };
                        counts[i] += step;
                        sum += step;
                        adjusted = true;
                        break;
                    }
                }
                if !adjusted {
                    break;
                }
            }
        }

        // 3. Base & Feature weights: clamp and ensure >= 1 positive weight.
        if let Some(space) = &self.base_weights {
            repair_weights(space, &mut genome.base_weights, rng);
        }
        if let Some(space) = &self.feature_weights {
            repair_weights(space, &mut genome.feature_weights, rng);
        }
    }

    pub fn random_genome(&self, rng: &mut DeterministicRng) -> CompactGenome {
        let mut genome = CompactGenome {
            awards: self
                .award_axes
                .iter()
                .map(|axis| {
                    let steps = axis.step_count();
                    let pick = rng.gen_u64(steps);
                    Amount(axis.value_at_step(pick))
                })
                .collect(),
            reel_counts: self
                .reel_counts
                .iter()
                .map(|group| {
                    group
                        .rules
                        .iter()
                        .map(|r| r.min + rng.gen_u32(r.max - r.min + 1))
                        .collect()
                })
                .collect(),
            base_weights: self.base_weights.as_ref().map_or_else(Vec::new, |space| {
                space
                    .rules
                    .iter()
                    .map(|r| r.min + rng.gen_u32(r.max - r.min + 1))
                    .collect()
            }),
            feature_weights: self
                .feature_weights
                .as_ref()
                .map_or_else(Vec::new, |space| {
                    space
                        .rules
                        .iter()
                        .map(|r| r.min + rng.gen_u32(r.max - r.min + 1))
                        .collect()
                }),
            strip_arrangements: self
                .strip_arrangements
                .iter()
                .map(|arr| {
                    let mut strip = self.source.snapshot().definition.strips[arr.reel].clone();
                    let swaps = 1 + rng.gen_usize(3);
                    for _ in 0..swaps {
                        let _ = try_mutate_arrangement(&mut strip, arr, rng);
                    }
                    strip_to_patch(&self.source.snapshot().definition.strips[arr.reel], &strip)
                })
                .collect(),
        };
        self.repair(&mut genome, rng);
        genome
    }

    pub fn crossover(
        &self,
        a: &CompactGenome,
        b: &CompactGenome,
        rng: &mut DeterministicRng,
    ) -> CompactGenome {
        let awards = self
            .award_axes
            .iter()
            .enumerate()
            .map(|(i, axis)| {
                let va = a.awards[i].0;
                let vb = b.awards[i].0;
                let choice = rng.gen_u32(4);
                let raw = match choice {
                    0 => va,
                    1 => vb,
                    2 => va.midpoint(vb),
                    _ => {
                        let lo = va.min(vb);
                        let hi = va.max(vb);
                        lo + rng.gen_u64(hi - lo + 1)
                    }
                };
                Amount(axis.snap(raw))
            })
            .collect();

        let reel_counts = self
            .reel_counts
            .iter()
            .enumerate()
            .map(|(i, _)| {
                let ca = &a.reel_counts[i];
                let cb = &b.reel_counts[i];
                match rng.gen_u32(3) {
                    0 => ca.clone(),
                    1 => cb.clone(),
                    _ => ca.iter().zip(cb).map(|(&x, &y)| x.midpoint(y)).collect(),
                }
            })
            .collect();

        let base_weights = crossover_u32_vec(&a.base_weights, &b.base_weights, rng);
        let feature_weights = crossover_u32_vec(&a.feature_weights, &b.feature_weights, rng);

        let strip_arrangements = self
            .strip_arrangements
            .iter()
            .enumerate()
            .map(|(i, _)| {
                if rng.gen_bool(500_000) {
                    a.strip_arrangements[i].clone()
                } else {
                    b.strip_arrangements[i].clone()
                }
            })
            .collect();

        let mut child = CompactGenome {
            awards,
            reel_counts,
            base_weights,
            feature_weights,
            strip_arrangements,
        };
        self.repair(&mut child, rng);
        child
    }

    /// Mutate a genome using annealed `strength` in `(0.0, 1.0]` and per-gene probability `rate_ppm`.
    /// Automatically scales per-gene probability by genome dimension (`1/L` rule) so high-dimensional
    /// multi-gene genomes mutate ~1–4 genes per offspring instead of scrambling every gene at once.
    pub fn mutate(
        &self,
        parent: &CompactGenome,
        rng: &mut DeterministicRng,
        strength: f64,
        rate_ppm: u32,
        force_change: bool,
    ) -> CompactGenome {
        let mut child = parent.clone();
        let mut mutated = false;

        let total_loci = self.award_axes.len()
            + self.reel_counts.len()
            + self.base_weights.as_ref().map_or(0, |w| w.rules.len())
            + self.feature_weights.as_ref().map_or(0, |w| w.rules.len())
            + self.strip_arrangements.len();
        let expected_genes = (1.5 + 2.5 * strength).max(1.0);
        let scaled_ppm = if total_loci > 0 {
            ((expected_genes / (total_loci as f64)) * f64::from(PPM)).round() as u32
        } else {
            rate_ppm
        };
        let eff_ppm = rate_ppm.min(scaled_ppm).max(20_000);

        // 1. Awards
        for (i, axis) in self.award_axes.iter().enumerate() {
            if rng.gen_bool(eff_ppm) {
                child.awards[i] = Amount(mutate_award(axis, child.awards[i].0, strength, rng));
                mutated = true;
            }
        }

        // 2. Reel counts: transfer delta between two symbols on the same reel (sum-preserving!).
        for (i, group) in self.reel_counts.iter().enumerate() {
            if rng.gen_bool(eff_ppm)
                && mutate_reel_counts(group, &mut child.reel_counts[i], strength, rng)
            {
                mutated = true;
            }
        }

        // 3. Base weights
        if let Some(space) = &self.base_weights {
            for (i, rule) in space.rules.iter().enumerate() {
                if rng.gen_bool(eff_ppm) {
                    child.base_weights[i] =
                        mutate_u32_bound(rule.min, rule.max, child.base_weights[i], strength, rng);
                    mutated = true;
                }
            }
        }

        // 4. Feature weights
        if let Some(space) = &self.feature_weights {
            for (i, rule) in space.rules.iter().enumerate() {
                if rng.gen_bool(eff_ppm) {
                    child.feature_weights[i] = mutate_u32_bound(
                        rule.min,
                        rule.max,
                        child.feature_weights[i],
                        strength,
                        rng,
                    );
                    mutated = true;
                }
            }
        }

        // 5. Strip arrangements
        for (i, arr) in self.strip_arrangements.iter().enumerate() {
            if rng.gen_bool(eff_ppm) {
                let original = &self.source.snapshot().definition.strips[arr.reel];
                if let Ok(mut strip) = apply_strip_patch(original, &child.strip_arrangements[i])
                    && try_mutate_arrangement(&mut strip, arr, rng)
                {
                    child.strip_arrangements[i] = strip_to_patch(original, &strip);
                    mutated = true;
                }
            }
        }

        // Guarantee at least one gene mutates when requested so we don't waste evals on clones.
        if force_change && !mutated && self.has_adjustable_genes() {
            self.mutate_one_random_gene(&mut child, strength, rng);
        }

        self.repair(&mut child, rng);
        child
    }

    fn mutate_one_random_gene(
        &self,
        genome: &mut CompactGenome,
        strength: f64,
        rng: &mut DeterministicRng,
    ) {
        let mut active_layers: Vec<u8> = Vec::with_capacity(5);
        if !self.award_axes.is_empty() {
            active_layers.push(0);
        }
        if !self.reel_counts.is_empty() {
            active_layers.push(1);
        }
        if self
            .base_weights
            .as_ref()
            .is_some_and(|w| !w.rules.is_empty())
        {
            active_layers.push(2);
        }
        if self
            .feature_weights
            .as_ref()
            .is_some_and(|w| !w.rules.is_empty())
        {
            active_layers.push(3);
        }
        if !self.strip_arrangements.is_empty() {
            active_layers.push(4);
        }
        if active_layers.is_empty() {
            return;
        }
        let layer = active_layers[rng.gen_usize(active_layers.len())];
        match layer {
            0 => {
                let i = rng.gen_usize(self.award_axes.len());
                genome.awards[i] = Amount(mutate_award(
                    &self.award_axes[i],
                    genome.awards[i].0,
                    strength,
                    rng,
                ));
            }
            1 => {
                let i = rng.gen_usize(self.reel_counts.len());
                let _ = mutate_reel_counts(
                    &self.reel_counts[i],
                    &mut genome.reel_counts[i],
                    strength,
                    rng,
                );
            }
            2 => {
                if let Some(space) = &self.base_weights {
                    let i = rng.gen_usize(space.rules.len());
                    let rule = &space.rules[i];
                    genome.base_weights[i] =
                        mutate_u32_bound(rule.min, rule.max, genome.base_weights[i], strength, rng);
                }
            }
            3 => {
                if let Some(space) = &self.feature_weights {
                    let i = rng.gen_usize(space.rules.len());
                    let rule = &space.rules[i];
                    genome.feature_weights[i] = mutate_u32_bound(
                        rule.min,
                        rule.max,
                        genome.feature_weights[i],
                        strength,
                        rng,
                    );
                }
            }
            _ => {
                let i = rng.gen_usize(self.strip_arrangements.len());
                let arr = &self.strip_arrangements[i];
                let original = &self.source.snapshot().definition.strips[arr.reel];
                if let Ok(mut strip) = apply_strip_patch(original, &genome.strip_arrangements[i])
                    && try_mutate_arrangement(&mut strip, arr, rng)
                {
                    genome.strip_arrangements[i] = strip_to_patch(original, &strip);
                }
            }
        }
    }

    /// Deterministically reconstruct and validate a `ResolvedSnapshot` and its `GeneticEdits`
    /// directly from any `CompactGenome`, independent of search order or iteration index.
    pub fn snapshot_for(
        &self,
        genome: &CompactGenome,
    ) -> Result<(ResolvedSnapshot, GeneticEdits), Rejection> {
        if genome.awards.len() != self.award_axes.len()
            || genome.reel_counts.len() != self.reel_counts.len()
            || genome.base_weights.len() != self.base_weights.as_ref().map_or(0, |w| w.rules.len())
            || genome.feature_weights.len()
                != self.feature_weights.as_ref().map_or(0, |w| w.rules.len())
            || genome.strip_arrangements.len() != self.strip_arrangements.len()
        {
            return Err(Rejection::InvalidSnapshot);
        }

        let definition = &self.source.snapshot().definition;
        let mut edits = GeneticEdits::default();

        // 1. Awards
        let mut awards: Vec<Amount> = definition.awards.iter().map(|a| a.amount).collect();
        let mut awards_changed = false;
        for (axis, &amount) in self.award_axes.iter().zip(&genome.awards) {
            if !(axis.min..=axis.max).contains(&amount.0) || !amount.0.is_multiple_of(axis.step) {
                return Err(Rejection::AwardOrder);
            }
            for &idx in &axis.indices {
                awards[idx] = amount;
                if amount != definition.awards[idx].amount {
                    awards_changed = true;
                }
            }
        }
        if self
            .award_order
            .iter()
            .any(|&(low, high)| awards[low] > awards[high])
        {
            return Err(Rejection::AwardOrder);
        }
        if awards_changed {
            for (&amount, award) in awards.iter().zip(&definition.awards) {
                if amount != award.amount {
                    edits.awards.push(AwardEdit {
                        symbol_id: award.symbol_id.clone(),
                        count: award.count,
                        amount,
                    });
                }
            }
        }

        // 2. Strips (Reel counts + Strip arrangements)
        let mut strips = definition.strips.clone();
        let mut strips_changed = false;
        for (group, counts) in self.reel_counts.iter().zip(&genome.reel_counts) {
            if counts.len() != group.rules.len() {
                return Err(Rejection::ReelCountBounds);
            }
            let sum: u32 = counts.iter().sum();
            if sum != group.slots {
                return Err(Rejection::ReelCountBounds);
            }
            let mut delta = BTreeMap::new();
            for (rule, &count) in group.rules.iter().zip(counts) {
                if !(rule.min..=rule.max).contains(&count) {
                    return Err(Rejection::ReelCountBounds);
                }
                if count != rule.baseline {
                    strips_changed = true;
                    edits.counts.push(CountEdit {
                        reel: group.reel,
                        symbol_id: rule.symbol.clone(),
                        count,
                    });
                    delta.insert(
                        rule.symbol.as_str(),
                        i64::from(count) - i64::from(rule.baseline),
                    );
                }
            }
            if !delta.is_empty() {
                rebuild(
                    &mut strips[group.reel],
                    &self.locked_stops[group.reel],
                    &mut delta,
                );
            }
        }

        for (arr, patch) in self
            .strip_arrangements
            .iter()
            .zip(&genome.strip_arrangements)
        {
            let original = &definition.strips[arr.reel];
            if !(arr.min_length..=arr.max_length).contains(&patch.length) {
                return Err(Rejection::ReelCountBounds);
            }
            let candidate = apply_strip_patch(original, patch)?;
            if !validate_arrangement(&candidate, original, arr, &definition.symbols) {
                return Err(Rejection::ReelCountBounds);
            }
            if candidate != *original {
                strips_changed = true;
                edits.strip_arrangements.push(StripArrangementEdit {
                    reel: arr.reel,
                    patch: strip_to_patch(original, &candidate),
                });
                strips[arr.reel] = candidate;
            }
        }

        // 3. Base weights
        let base_weights_norm = if let Some(space) = &self.base_weights {
            let (norm, weight_edits) = materialize_weights(space, &genome.base_weights)?;
            edits.base_weights = weight_edits;
            Some(norm)
        } else {
            None
        };

        // 4. Feature weights
        let feature_weights_norm = if let Some(space) = &self.feature_weights {
            let (norm, weight_edits) = materialize_weights(space, &genome.feature_weights)?;
            edits.feature_weights = weight_edits;
            Some(norm)
        } else {
            None
        };

        let snapshot = self.patcher.materialize(
            self.source,
            strips_changed.then_some(&strips),
            base_weights_norm
                .as_deref()
                .filter(|_| !edits.base_weights.is_empty()),
            feature_weights_norm
                .as_deref()
                .filter(|_| !edits.feature_weights.is_empty()),
            awards_changed.then_some(&awards),
        )?;
        Ok((snapshot, edits))
    }
}

type MaterializedWeights = (Vec<(String, u32)>, Vec<WeightEdit>);

fn materialize_weights(
    space: &WeightGeneSpace,
    values: &[u32],
) -> Result<MaterializedWeights, Rejection> {
    let mut raw = space.baseline.clone();
    let mut edits = Vec::new();
    for (rule, &value) in space.rules.iter().zip(values) {
        if !(rule.min..=rule.max).contains(&value) {
            return Err(Rejection::InvalidSnapshot);
        }
        raw[rule.baseline_index].1 = value;
        if value != rule.baseline {
            edits.push(WeightEdit {
                symbol_id: rule.symbol.clone(),
                weight: value,
            });
        }
    }
    let normalized = normalized_weights(&raw).ok_or(Rejection::InvalidSnapshot)?;
    Ok((normalized, edits))
}

fn repair_weights(space: &WeightGeneSpace, values: &mut [u32], rng: &mut DeterministicRng) {
    let mut any_positive = space.has_fixed_positive;
    for (rule, val) in space.rules.iter().zip(values.iter_mut()) {
        *val = (*val).clamp(rule.min, rule.max);
        if *val > 0 {
            any_positive = true;
        }
    }
    if !any_positive {
        let candidates: Vec<usize> = space
            .rules
            .iter()
            .enumerate()
            .filter_map(|(i, r)| (r.max > 0).then_some(i))
            .collect();
        if !candidates.is_empty() {
            let pick = candidates[rng.gen_usize(candidates.len())];
            values[pick] = 1.max(space.rules[pick].min);
        }
    }
}

fn crossover_u32_vec(a: &[u32], b: &[u32], rng: &mut DeterministicRng) -> Vec<u32> {
    a.iter()
        .zip(b)
        .map(|(&va, &vb)| match rng.gen_u32(3) {
            0 => va,
            1 => vb,
            _ => va.midpoint(vb),
        })
        .collect()
}

fn mutate_award(axis: &AwardAxis, current: u64, strength: f64, rng: &mut DeterministicRng) -> u64 {
    let steps = axis.step_count();
    if steps <= 1 {
        return current;
    }
    let first = axis.ceil_grid(axis.min);
    let cur_idx = current.saturating_sub(first) / axis.step;
    let max_delta = (((steps - 1) as f64 * 0.20 * strength).ceil() as u64).clamp(1, 4);
    let delta = 1 + rng.gen_u64(max_delta);
    let go_up = if cur_idx == 0 {
        true
    } else if cur_idx + 1 >= steps {
        false
    } else {
        rng.gen_bool(500_000)
    };
    let next_idx = if go_up {
        (cur_idx + delta).min(steps - 1)
    } else {
        cur_idx.saturating_sub(delta)
    };
    axis.value_at_step(next_idx)
}

fn mutate_u32_bound(
    min: u32,
    max: u32,
    current: u32,
    strength: f64,
    rng: &mut DeterministicRng,
) -> u32 {
    if min >= max {
        return min;
    }
    let span = max - min;
    let max_delta = ((f64::from(span) * 0.25 * strength).ceil() as u32).max(1);
    let delta = 1 + rng.gen_u32(max_delta);
    let go_up = if current <= min {
        true
    } else if current >= max {
        false
    } else {
        rng.gen_bool(500_000)
    };
    if go_up {
        current.saturating_add(delta).min(max)
    } else {
        current.saturating_sub(delta).max(min)
    }
}

fn mutate_reel_counts(
    group: &ReelCountGroup,
    counts: &mut [u32],
    strength: f64,
    rng: &mut DeterministicRng,
) -> bool {
    let n = group.rules.len();
    if n < 2 {
        return false;
    }
    let dec_candidates: Vec<usize> = (0..n).filter(|&i| counts[i] > group.rules[i].min).collect();
    let inc_candidates: Vec<usize> = (0..n).filter(|&i| counts[i] < group.rules[i].max).collect();
    if dec_candidates.is_empty() || inc_candidates.is_empty() {
        return false;
    }
    let from = dec_candidates[rng.gen_usize(dec_candidates.len())];
    let to_choices: Vec<usize> = inc_candidates.into_iter().filter(|&i| i != from).collect();
    if to_choices.is_empty() {
        return false;
    }
    let to = to_choices[rng.gen_usize(to_choices.len())];
    let avail = (counts[from] - group.rules[from].min).min(group.rules[to].max - counts[to]);
    if avail == 0 {
        return false;
    }
    let max_transfer = ((f64::from(avail) * 0.35 * strength).ceil() as u32)
        .clamp(1, 2)
        .min(avail);
    let transfer = 1 + rng.gen_u32(max_transfer);
    counts[from] -= transfer;
    counts[to] += transfer;
    true
}

fn apply_strip_patch(original: &[String], patch: &StripPatch) -> Result<Vec<String>, Rejection> {
    if patch.length == 0 || patch.length > 4096 || patch.stops.len() > 4096 {
        return Err(Rejection::InvalidSnapshot);
    }
    let mut strip: Vec<String> = (0..patch.length)
        .map(|i| original.get(i).cloned().unwrap_or_default())
        .collect();
    let mut seen = BTreeSet::new();
    for (stop, sym) in &patch.stops {
        if !seen.insert(*stop) || *stop >= patch.length {
            return Err(Rejection::InvalidSnapshot);
        }
        strip[*stop].clone_from(sym);
    }
    if strip.iter().any(String::is_empty) {
        return Err(Rejection::InvalidSnapshot);
    }
    Ok(strip)
}

fn strip_to_patch(original: &[String], candidate: &[String]) -> StripPatch {
    let stops = candidate
        .iter()
        .enumerate()
        .filter(|&(i, sym)| original.get(i) != Some(sym))
        .map(|(i, sym)| (i, sym.clone()))
        .collect();
    StripPatch {
        length: candidate.len(),
        stops,
    }
}

fn validate_arrangement(
    candidate: &[String],
    original: &[String],
    arr: &ArrangementGeneSpace,
    symbols: &[String],
) -> bool {
    (arr.min_length..=arr.max_length).contains(&candidate.len())
        && candidate.iter().all(|s| symbols.contains(s))
        && arr
            .locked_stops
            .iter()
            .all(|&stop| candidate.get(stop) == original.get(stop))
        && arr
            .count_locks
            .iter()
            .all(|(sym, count)| candidate.iter().filter(|s| *s == sym).count() == *count as usize)
        && respects_limits(candidate, &arr.limits)
}

fn try_mutate_arrangement(
    strip: &mut Vec<String>,
    arr: &ArrangementGeneSpace,
    rng: &mut DeterministicRng,
) -> bool {
    let can_shrink = strip.len() > arr.min_length
        && !arr.locked_stops.contains(&(strip.len() - 1))
        && arr
            .count_locks
            .iter()
            .all(|(sym, _)| sym != &strip[strip.len() - 1]);
    let can_grow = strip.len() < arr.max_length && !arr.fill_symbols.is_empty();

    // 25% chance to try length change if allowed, otherwise swap two unlocked stops.
    if (can_shrink || can_grow) && rng.gen_bool(250_000) {
        if can_grow && (!can_shrink || rng.gen_bool(500_000)) {
            let sym = arr.fill_symbols[rng.gen_usize(arr.fill_symbols.len())].clone();
            strip.push(sym);
            if respects_limits(strip, &arr.limits) {
                return true;
            }
            strip.pop();
        } else if can_shrink {
            let removed = strip.pop().expect("non-empty strip");
            if respects_limits(strip, &arr.limits) {
                return true;
            }
            strip.push(removed);
        }
    }

    let unlocked: Vec<usize> = (0..strip.len())
        .filter(|i| !arr.locked_stops.contains(i))
        .collect();
    if unlocked.len() < 2 {
        return false;
    }
    for _ in 0..8 {
        let a = unlocked[rng.gen_usize(unlocked.len())];
        let b = unlocked[rng.gen_usize(unlocked.len())];
        if a == b || strip[a] == strip[b] {
            continue;
        }
        strip.swap(a, b);
        if respects_limits(strip, &arr.limits) {
            return true;
        }
        strip.swap(a, b);
    }
    false
}
