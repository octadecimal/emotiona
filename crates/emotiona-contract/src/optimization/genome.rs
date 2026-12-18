//! Composable multi-gene genome space, constraint repair, and unified canonical
//! math patching for `lines-optimizer-v2`.
use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

use crate::{
    Amount, Definition, independent,
    resolution::{ResolvedSnapshot, read_canonical_lines},
};

use super::{
    AwardBounds, AwardKey, CountBounds, CountLock, Rejection, StopLock,
    parameters::{AwardEdit, CountEdit, rebuild},
    variants::{ArrangementLimit, keeps_arrangement_scope, normalized_weights, respects_limits},
};

pub(super) const MAX_GENETIC_AWARDS: usize = 128;
pub(super) const MAX_GENETIC_COUNTS: usize = 256;
pub(super) const MAX_GENETIC_TIES: usize = 128;
pub(super) const MAX_GENETIC_ORDER: usize = 512;

/// Explicit Free Spins mode inheritance metadata supplied by authoring.
/// Prevents mutating an explicit Free Spins override when its initial values
/// happen to equal the base mode's values.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FeatureInheritance {
    #[serde(default = "default_true")]
    pub awards: bool,
    #[serde(default)]
    pub strips: bool,
    #[serde(default)]
    pub base_weights: bool,
}

fn default_true() -> bool {
    true
}

impl Default for FeatureInheritance {
    fn default() -> Self {
        Self {
            awards: true,
            strips: false,
            base_weights: false,
        }
    }
}

/// Editable raw symbol weights for an independent-weight mode (base or Free Spins).
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WeightGeneScope {
    /// Complete baseline raw weights sorted strictly by `symbol_id`.
    /// Must normalize to the target mode's canonical `independent_weights`.
    pub baseline: Vec<(String, u32)>,
    /// Adjustable symbol weight bounds.
    pub bounds: Vec<WeightBounds>,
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
pub struct StripArrangementGene {
    pub reel: usize,
    pub min_length: usize,
    pub max_length: usize,
    #[serde(default)]
    pub limits: Vec<ArrangementLimit>,
}

/// Compact serializable diff for one cyclic strip reel.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReelStripPatch {
    pub reel: usize,
    pub length: usize,
    pub stops: Vec<(usize, String)>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeightEdit {
    pub symbol_id: String,
    pub weight: u32,
}

/// Full diff between a candidate genome and the baseline draft across all active gene families.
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
    pub strip_arrangements: Vec<ReelStripPatch>,
}

impl GeneticEdits {
    pub fn count(&self) -> usize {
        self.awards.len()
            + self.counts.len()
            + self.base_weights.len()
            + self.feature_weights.len()
            + self.strip_arrangements.len()
    }
}

/// Compact full genome persisted per champion and reconstructed deterministically
/// via `GeneticSearch::snapshot_for(&genome)`.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompactGenome {
    /// Exact award amounts indexed by `GeneSpace::award_groups`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub award_groups: Vec<Amount>,
    /// Per-reel symbol counts indexed by `GeneSpace::count_reels`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reel_counts: Vec<Vec<u32>>,
    /// Raw pre-normalization weights indexed by `GeneSpace::base_weights`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub base_weights: Vec<u32>,
    /// Raw pre-normalization weights indexed by `GeneSpace::feature_weights`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub feature_weights: Vec<u32>,
    /// Strip patches indexed by `GeneSpace::strip_arrangements`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub strip_patches: Vec<ReelStripPatch>,
}

/// Explicit Gene × Evaluator support report for a resolved snapshot.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneSupport {
    pub awards: bool,
    pub reel_counts: bool,
    pub base_weights: bool,
    pub feature_weights: bool,
    pub strip_arrangement: bool,
}

impl GeneSupport {
    pub fn for_snapshot(source: &ResolvedSnapshot) -> Self {
        if source.maximum_return_policy().is_some() {
            return Self {
                awards: false,
                reel_counts: false,
                base_weights: false,
                feature_weights: false,
                strip_arrangement: false,
            };
        }
        let base_def = &source.snapshot().definition;
        let base_is_independent = base_def.independent_weights.is_some();
        let has_line_awards = !base_def.awards.is_empty()
            && source
                .win_rules()
                .is_none_or(|rules| rules.has_line_rules());
        let feature_weights = source
            .free_spins()
            .is_some_and(|fs| fs.definition.independent_weights.is_some());
        Self {
            awards: has_line_awards,
            reel_counts: !base_is_independent,
            base_weights: base_is_independent,
            feature_weights,
            strip_arrangement: !base_is_independent,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct AwardDomain {
    pub(super) min: u64,
    pub(super) max: u64,
    pub(super) baseline: u64,
    pub(super) step: u64,
}

impl AwardDomain {
    pub(super) fn steps_count(self) -> u64 {
        (self.max - self.min) / self.step + 1
    }

    pub(super) fn snap_clamped(self, value: u64) -> u64 {
        let clamped = value.clamp(self.min, self.max);
        let offset = clamped - self.min;
        let rounded = ((offset + self.step / 2) / self.step) * self.step;
        (self.min + rounded).clamp(self.min, self.max)
    }

    pub(super) fn ceil_step(self, target: u64) -> Option<u64> {
        if target <= self.min {
            return Some(self.min);
        }
        if target > self.max {
            return None;
        }
        let offset = target - self.min;
        let snapped = self.min + offset.div_ceil(self.step) * self.step;
        (snapped <= self.max).then_some(snapped)
    }

    pub(super) fn floor_step(self, target: u64) -> Option<u64> {
        if target < self.min {
            return None;
        }
        let clamped = target.min(self.max);
        let offset = clamped - self.min;
        let snapped = self.min + (offset / self.step) * self.step;
        (snapped >= self.min).then_some(snapped)
    }
}

#[derive(Clone, Debug)]
pub(super) struct AwardGroup {
    pub(super) indices: Vec<usize>,
    pub(super) domain: AwardDomain,
}

#[derive(Clone, Debug)]
pub(super) struct CountSymbolSpec {
    pub(super) symbol: String,
    pub(super) min: u32,
    pub(super) max: u32,
    pub(super) baseline: u32,
}

#[derive(Clone, Debug)]
pub(super) struct CountReelSpec {
    pub(super) reel: usize,
    pub(super) slots: u32,
    pub(super) symbols: Vec<CountSymbolSpec>,
}

#[derive(Clone, Debug)]
pub(super) struct WeightGeneSpec {
    pub(super) baseline_index: usize,
    pub(super) symbol_id: String,
    pub(super) baseline: u32,
    pub(super) min: u32,
    pub(super) max: u32,
}

#[derive(Clone, Debug)]
pub(super) struct WeightSpace {
    pub(super) baseline: Vec<(String, u32)>,
    pub(super) genes: Vec<WeightGeneSpec>,
}

#[derive(Clone, Debug)]
pub(super) struct StripArrangementSpec {
    pub(super) reel: usize,
    pub(super) min_length: usize,
    pub(super) max_length: usize,
    pub(super) limits: Vec<ArrangementLimit>,
    pub(super) original: Vec<String>,
    pub(super) unlocked_positions: Vec<usize>,
}

/// Descriptive metadata for each gene cell (used by UI Genome Strips).
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneDescriptor {
    pub id: String,
    pub family: GeneFamily,
    pub label: String,
    pub baseline: u64,
    pub min: u64,
    pub max: u64,
    pub step: u64,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum GeneFamily {
    Award,
    ReelCount,
    BaseWeight,
    FeatureWeight,
    StripArrangement,
}

/// Unified canonical math template that patches any supported Studio 1.x draft
/// (`lines`, `independent`, `win-rules`, `topology`, `free-spins`, `grid-effects`)
/// and mirrors inherited base awards/strips into Free Spins modes so `math_hash`
/// matches Studio draft resolution byte-for-byte.
#[derive(Clone, Debug)]
struct FreeSpinsTemplate {
    tag: String,
    version: u32,
    base_tag: String,
    base_evaluator_version: u32,
    base_lines: LinesTemplate,
    base_rules: String,
    feature_lines: LinesTemplate,
    config: String,
    mirror_awards: bool,
    mirror_strips: bool,
    mirror_base_weights: bool,
}

#[derive(Clone, Debug)]
enum CanonicalTemplate {
    Lines(LinesTemplate),
    WinRules {
        tag: String,
        evaluator_version: u32,
        base: LinesTemplate,
        rules: String,
    },
    FreeSpins(Box<FreeSpinsTemplate>),
    GridEffects {
        tag: String,
        version: u32,
        base_tag: String,
        base_evaluator_version: u32,
        base_lines: LinesTemplate,
        base_rules: String,
        config: String,
    },
}

#[derive(Clone, Debug)]
struct LinesTemplate {
    header: [String; 7],
    source: String,
    lines: String,
    awards_meta: Vec<(String, usize)>,
    awards_raw: String,
}

impl LinesTemplate {
    fn parse(bytes: &[u8]) -> Option<Self> {
        let items: [&RawValue; 10] = serde_json::from_slice(bytes).ok()?;
        let [
            tag,
            version,
            def_ver,
            eval_ver,
            stream,
            mode,
            symbols,
            source,
            lines,
            awards,
        ] = items;
        if tag.get() != r#""emotiona-lines-math""# {
            return None;
        }
        let parsed_awards: Vec<(String, usize, Amount)> =
            serde_json::from_str(awards.get()).ok()?;
        let awards_meta = parsed_awards
            .into_iter()
            .map(|(sym, count, _)| (sym, count))
            .collect();
        Some(Self {
            header: [
                tag.get().to_owned(),
                version.get().to_owned(),
                def_ver.get().to_owned(),
                eval_ver.get().to_owned(),
                stream.get().to_owned(),
                mode.get().to_owned(),
                symbols.get().to_owned(),
            ],
            source: source.get().to_owned(),
            lines: lines.get().to_owned(),
            awards_meta,
            awards_raw: awards.get().to_owned(),
        })
    }

    fn render(
        &self,
        strips: Option<&[Vec<String>; 5]>,
        weights: Option<&[(String, u32)]>,
        awards: Option<&[Amount]>,
    ) -> Result<Box<RawValue>, Rejection> {
        let source_raw = match (strips, weights) {
            (Some(strips), None) => {
                serde_json::value::to_raw_value(strips).map_err(|_| Rejection::InvalidSnapshot)?
            }
            (None, Some(weights)) => {
                #[derive(Serialize)]
                struct Indep<'a> {
                    #[serde(rename = "independentWeights")]
                    weights: &'a [(String, u32)],
                }
                serde_json::value::to_raw_value(&Indep { weights })
                    .map_err(|_| Rejection::InvalidSnapshot)?
            }
            (None, None) => RawValue::from_string(self.source.clone())
                .map_err(|_| Rejection::InvalidSnapshot)?,
            (Some(_), Some(_)) => return Err(Rejection::InvalidSnapshot),
        };
        let awards_raw = match awards {
            Some(amounts) => {
                if amounts.len() != self.awards_meta.len() {
                    return Err(Rejection::InvalidSnapshot);
                }
                let entries: Vec<_> = self
                    .awards_meta
                    .iter()
                    .zip(amounts)
                    .map(|((sym, count), amount)| (sym, *count, amount))
                    .collect();
                serde_json::value::to_raw_value(&entries).map_err(|_| Rejection::InvalidSnapshot)?
            }
            None => RawValue::from_string(self.awards_raw.clone())
                .map_err(|_| Rejection::InvalidSnapshot)?,
        };
        let raw =
            |s: &str| RawValue::from_string(s.to_owned()).map_err(|_| Rejection::InvalidSnapshot);
        let h0 = raw(&self.header[0])?;
        let h1 = raw(&self.header[1])?;
        let h2 = raw(&self.header[2])?;
        let h3 = raw(&self.header[3])?;
        let h4 = raw(&self.header[4])?;
        let h5 = raw(&self.header[5])?;
        let h6 = raw(&self.header[6])?;
        let lines = raw(&self.lines)?;
        serde_json::value::to_raw_value(&(
            h0, h1, h2, h3, h4, h5, h6, source_raw, lines, awards_raw,
        ))
        .map_err(|_| Rejection::InvalidSnapshot)
    }
}

impl CanonicalTemplate {
    fn parse(
        source: &ResolvedSnapshot,
        has_feature_weights_scope: bool,
        feature_inheritance: Option<FeatureInheritance>,
    ) -> Option<Self> {
        let bytes = source.canonical_math();
        if bytes.starts_with(br#"["emotiona-maximum-return-math","#) {
            return None;
        }
        if bytes.starts_with(br#"["emotiona-grid-effects-math","#) {
            let (tag, version, base, config): (String, u32, &RawValue, &RawValue) =
                serde_json::from_slice(bytes).ok()?;
            let (base_tag, base_evaluator_version, base_lines_raw, base_rules): (
                String,
                u32,
                &RawValue,
                &RawValue,
            ) = serde_json::from_str(base.get()).ok()?;
            let base_lines = LinesTemplate::parse(base_lines_raw.get().as_bytes())?;
            return Some(Self::GridEffects {
                tag,
                version,
                base_tag,
                base_evaluator_version,
                base_lines,
                base_rules: base_rules.get().to_owned(),
                config: config.get().to_owned(),
            });
        }
        if bytes.starts_with(br#"["emotiona-free-spins-math","#) {
            let (tag, version, base, feature, config): (
                String,
                u32,
                &RawValue,
                &RawValue,
                &RawValue,
            ) = serde_json::from_slice(bytes).ok()?;
            let (base_tag, base_evaluator_version, base_lines_raw, base_rules): (
                String,
                u32,
                &RawValue,
                &RawValue,
            ) = serde_json::from_str(base.get()).ok()?;
            let base_lines = LinesTemplate::parse(base_lines_raw.get().as_bytes())?;
            let feature_lines = LinesTemplate::parse(feature.get().as_bytes())?;
            let base_def = &source.snapshot().definition;
            let fs_def = &source.free_spins()?.definition;
            let (mirror_awards, mirror_strips, mirror_base_weights) = match feature_inheritance {
                Some(inh) => (
                    inh.awards && awards_equal(&base_def.awards, &fs_def.awards),
                    inh.strips
                        && base_def.independent_weights.is_none()
                        && fs_def.independent_weights.is_none()
                        && base_def.strips == fs_def.strips,
                    inh.base_weights
                        && !has_feature_weights_scope
                        && base_def.independent_weights.is_some()
                        && fs_def.independent_weights.is_some()
                        && base_def.independent_weights == fs_def.independent_weights,
                ),
                None => (
                    awards_equal(&base_def.awards, &fs_def.awards),
                    base_def.independent_weights.is_none()
                        && fs_def.independent_weights.is_none()
                        && base_def.strips == fs_def.strips,
                    // Never infer base-weight inheritance implicitly: an explicit
                    // Free Spins weight override often starts as a copy of base weights.
                    false,
                ),
            };
            return Some(Self::FreeSpins(Box::new(FreeSpinsTemplate {
                tag,
                version,
                base_tag,
                base_evaluator_version,
                base_lines,
                base_rules: base_rules.get().to_owned(),
                feature_lines,
                config: config.get().to_owned(),
                mirror_awards,
                mirror_strips,
                mirror_base_weights,
            })));
        }
        if bytes.starts_with(br#"["emotiona-win-rules-math","#) {
            let (tag, evaluator_version, base_lines_raw, rules): (
                String,
                u32,
                &RawValue,
                &RawValue,
            ) = serde_json::from_slice(bytes).ok()?;
            let base = LinesTemplate::parse(base_lines_raw.get().as_bytes())?;
            return Some(Self::WinRules {
                tag,
                evaluator_version,
                base,
                rules: rules.get().to_owned(),
            });
        }
        Some(Self::Lines(LinesTemplate::parse(bytes)?))
    }

    fn materialize(
        &self,
        base_strips: Option<&[Vec<String>; 5]>,
        base_weights: Option<&[(String, u32)]>,
        base_awards: Option<&[Amount]>,
        feature_weights: Option<&[(String, u32)]>,
    ) -> Result<ResolvedSnapshot, Rejection> {
        let raw =
            |s: &str| RawValue::from_string(s.to_owned()).map_err(|_| Rejection::InvalidSnapshot);
        let bytes = match self {
            Self::Lines(base) => {
                let rendered = base.render(base_strips, base_weights, base_awards)?;
                rendered.get().as_bytes().to_vec()
            }
            Self::WinRules {
                tag,
                evaluator_version,
                base,
                rules,
            } => {
                let base_raw = base.render(base_strips, base_weights, base_awards)?;
                let rules_raw = raw(rules)?;
                serde_json::to_vec(&(tag, evaluator_version, base_raw, rules_raw))
                    .map_err(|_| Rejection::InvalidSnapshot)?
            }
            Self::FreeSpins(fs) => {
                let FreeSpinsTemplate {
                    tag,
                    version,
                    base_tag,
                    base_evaluator_version,
                    base_lines,
                    base_rules,
                    feature_lines,
                    config,
                    mirror_awards,
                    mirror_strips,
                    mirror_base_weights,
                } = fs.as_ref();
                let base_lines_raw = base_lines.render(base_strips, base_weights, base_awards)?;
                let base_rules_raw = raw(base_rules)?;
                let base_win_rules_raw = serde_json::value::to_raw_value(&(
                    base_tag,
                    base_evaluator_version,
                    base_lines_raw,
                    base_rules_raw,
                ))
                .map_err(|_| Rejection::InvalidSnapshot)?;

                let fs_strips = mirror_strips.then_some(base_strips).flatten();
                let fs_weights = if feature_weights.is_some() {
                    feature_weights
                } else if *mirror_base_weights {
                    base_weights
                } else {
                    None
                };
                let fs_awards = mirror_awards.then_some(base_awards).flatten();
                let feature_raw = feature_lines.render(fs_strips, fs_weights, fs_awards)?;
                let config_raw = raw(config)?;
                serde_json::to_vec(&(tag, version, base_win_rules_raw, feature_raw, config_raw))
                    .map_err(|_| Rejection::InvalidSnapshot)?
            }
            Self::GridEffects {
                tag,
                version,
                base_tag,
                base_evaluator_version,
                base_lines,
                base_rules,
                config,
            } => {
                let base_lines_raw = base_lines.render(base_strips, base_weights, base_awards)?;
                let base_rules_raw = raw(base_rules)?;
                let base_win_rules_raw = serde_json::value::to_raw_value(&(
                    base_tag,
                    base_evaluator_version,
                    base_lines_raw,
                    base_rules_raw,
                ))
                .map_err(|_| Rejection::InvalidSnapshot)?;
                let config_raw = raw(config)?;
                serde_json::to_vec(&(tag, version, base_win_rules_raw, config_raw))
                    .map_err(|_| Rejection::InvalidSnapshot)?
            }
        };
        read_canonical_lines(&bytes).map_err(|_| Rejection::InvalidSnapshot)
    }
}

fn awards_equal(left: &[crate::Award], right: &[crate::Award]) -> bool {
    left.len() == right.len()
        && left
            .iter()
            .zip(right)
            .all(|(a, b)| a.symbol_id == b.symbol_id && a.count == b.count && a.amount == b.amount)
}

/// Validated, immutable multi-gene search space derived from `(source, settings)`.
#[derive(Clone, Debug)]
pub struct GeneSpace {
    pub(super) support: GeneSupport,
    template: CanonicalTemplate,
    pub(super) award_groups: Vec<AwardGroup>,
    pub(super) award_to_group: Vec<Option<usize>>,
    pub(super) award_order: Vec<(usize, usize)>,
    pub(super) count_reels: Vec<CountReelSpec>,
    pub(super) locked_stops: [BTreeSet<usize>; 5],
    pub(super) count_locks: Vec<CountLock>,
    pub(super) base_weights: Option<WeightSpace>,
    pub(super) feature_weights: Option<WeightSpace>,
    pub(super) strip_arrangements: Vec<StripArrangementSpec>,
    eligible_edits: usize,
}

#[derive(Clone, Debug)]
pub(super) struct GeneScopeInput<'a> {
    pub(super) awards: &'a [AwardBounds],
    pub(super) ties: &'a [Vec<AwardKey>],
    pub(super) award_order: &'a [[AwardKey; 2]],
    pub(super) counts: &'a [CountBounds],
    pub(super) stop_locks: &'a [StopLock],
    pub(super) count_locks: &'a [CountLock],
    pub(super) base_weights: Option<&'a WeightGeneScope>,
    pub(super) feature_weights: Option<&'a WeightGeneScope>,
    pub(super) feature_inheritance: Option<FeatureInheritance>,
    pub(super) strip_arrangements: &'a [StripArrangementGene],
}

impl GeneSpace {
    pub(super) fn new(source: &ResolvedSnapshot, input: GeneScopeInput<'_>) -> Option<Self> {
        let support = GeneSupport::for_snapshot(source);
        if source.maximum_return_policy().is_some() {
            return None;
        }
        if (!input.awards.is_empty() && !support.awards)
            || (!input.counts.is_empty() && !support.reel_counts)
            || (input.base_weights.is_some() && !support.base_weights)
            || (input.feature_weights.is_some() && !support.feature_weights)
            || (!input.strip_arrangements.is_empty() && !support.strip_arrangement)
        {
            return None;
        }
        if input.awards.len() > MAX_GENETIC_AWARDS
            || input.counts.len() > MAX_GENETIC_COUNTS
            || input.ties.len() > MAX_GENETIC_TIES
            || input.ties.iter().map(Vec::len).sum::<usize>() > MAX_GENETIC_TIES * 2
            || input.award_order.len() > MAX_GENETIC_ORDER
            || input.stop_locks.len() > 5 * 4096
            || input.count_locks.len() > 5 * 128
            || input.strip_arrangements.len() > 5
        {
            return None;
        }

        let definition = &source.snapshot().definition;
        let template = CanonicalTemplate::parse(
            source,
            input.feature_weights.is_some(),
            input.feature_inheritance,
        )?;

        // 1. Awards & ties & order
        let find_award = |symbol: &str, count: usize| {
            definition
                .awards
                .binary_search_by(|award| {
                    (award.symbol_id.as_str(), award.count).cmp(&(symbol, count))
                })
                .ok()
        };
        let mut award_bounds = BTreeMap::new();
        for award in input.awards {
            let i = find_award(&award.symbol_id, award.count)?;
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
        let mut group_map = BTreeMap::new();
        for group in input.ties {
            if group.len() < 2 {
                return None;
            }
            let mut members = Vec::with_capacity(group.len());
            for key in group {
                let i = find_award(&key.symbol_id, key.count)?;
                if !tied.insert(i) {
                    return None;
                }
                members.push(i);
            }
            members.sort_unstable();
            if let Some(award_group) =
                build_award_group(members.clone(), &award_bounds, definition)?
            {
                group_map.insert(members[0], award_group);
            }
        }
        for i in award_bounds.keys().copied().filter(|i| !tied.contains(i)) {
            if let Some(award_group) = build_award_group(vec![i], &award_bounds, definition)? {
                group_map.insert(i, award_group);
            }
        }
        let award_groups: Vec<AwardGroup> = group_map.into_values().collect();
        let mut award_to_group = vec![None; definition.awards.len()];
        for (group_idx, group) in award_groups.iter().enumerate() {
            for &award_idx in &group.indices {
                award_to_group[award_idx] = Some(group_idx);
            }
        }

        let mut order = BTreeSet::new();
        for [low, high] in input.award_order {
            let pair = (
                find_award(&low.symbol_id, low.count)?,
                find_award(&high.symbol_id, high.count)?,
            );
            if pair.0 == pair.1 || !order.insert(pair) {
                return None;
            }
        }
        // Same-symbol match progression must always hold.
        for (i, pair) in definition.awards.windows(2).enumerate() {
            if pair[0].symbol_id == pair[1].symbol_id {
                order.insert((i, i + 1));
            }
        }

        // 2. Stop locks and count locks
        let mut locked_stops: [BTreeSet<usize>; 5] = Default::default();
        for &StopLock { reel, stop } in input.stop_locks {
            if stop >= definition.strips.get(reel)?.len() || !locked_stops[reel].insert(stop) {
                return None;
            }
        }
        let mut locked_counts = BTreeSet::new();
        for lock in input.count_locks {
            let strip = definition.strips.get(lock.reel)?;
            if definition.symbols.binary_search(&lock.symbol_id).is_err()
                || strip.iter().filter(|id| **id == lock.symbol_id).count() != lock.count as usize
                || !locked_counts.insert((lock.reel, lock.symbol_id.as_str()))
            {
                return None;
            }
        }

        // 3. Reel counts
        let mut per_reel: [Vec<CountSymbolSpec>; 5] = Default::default();
        let mut count_keys = BTreeSet::new();
        let mut count_reel_set = BTreeSet::new();
        for rule in input.counts {
            let strip = definition.strips.get(rule.reel)?;
            if definition.symbols.binary_search(&rule.symbol_id).is_err()
                || !count_keys.insert((rule.reel, rule.symbol_id.as_str()))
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
            if min != max && !locked_counts.contains(&(rule.reel, rule.symbol_id.as_str())) {
                per_reel[rule.reel].push(CountSymbolSpec {
                    symbol: rule.symbol_id.clone(),
                    min,
                    max,
                    baseline,
                });
            }
        }
        let mut count_reels = Vec::new();
        for (reel, mut rules) in per_reel.into_iter().enumerate() {
            rules.sort_unstable_by(|a, b| a.symbol.cmp(&b.symbol));
            let slots: u32 = rules.iter().map(|r| r.baseline).sum();
            let min_sum: u32 = rules.iter().map(|r| r.min).sum();
            let max_sum: u32 = rules.iter().map(|r| r.max).sum();
            for rule in &mut rules {
                let other_min = min_sum - rule.min;
                let other_max = max_sum - rule.max;
                rule.min = rule.min.max(slots.saturating_sub(other_max));
                rule.max = rule.max.min(slots - other_min);
            }
            rules.retain(|r| r.min < r.max);
            if rules.len() >= 2 {
                let slots: u32 = rules.iter().map(|r| r.baseline).sum();
                count_reel_set.insert(reel);
                count_reels.push(CountReelSpec {
                    reel,
                    slots,
                    symbols: rules,
                });
            }
        }

        // 4. Independent weights (base & feature)
        let base_weights = match input.base_weights {
            Some(scope) => Some(build_weight_space(definition, scope)?),
            None => None,
        };
        let feature_weights = match input.feature_weights {
            Some(scope) => {
                let fs_def = &source.free_spins()?.definition;
                Some(build_weight_space(fs_def, scope)?)
            }
            None => None,
        };

        // 5. Strip arrangements (mutually exclusive with count_reels on same reel)
        let mut strip_arrangements = Vec::new();
        let mut arr_reels = BTreeSet::new();
        for gene in input.strip_arrangements {
            if !arr_reels.insert(gene.reel) || count_reel_set.contains(&gene.reel) {
                return None;
            }
            let strip = definition.strips.get(gene.reel)?;
            if !(1..=4096).contains(&gene.min_length)
                || !(gene.min_length..=4096).contains(&gene.max_length)
                || !(gene.min_length..=gene.max_length).contains(&strip.len())
                || gene.limits.len() > definition.symbols.len()
                || !gene.limits.iter().all(|limit| {
                    definition.symbols.contains(&limit.symbol_id)
                        && limit.min_separation < 4096
                        && (1..=4096).contains(&limit.max_stack)
                        && limit.max_visible <= 3
                })
                || !respects_limits(strip, &gene.limits)
            {
                return None;
            }
            let unlocked_positions: Vec<usize> = (0..strip.len())
                .filter(|pos| !locked_stops[gene.reel].contains(pos))
                .collect();
            let distinct_unlocked: BTreeSet<&str> = unlocked_positions
                .iter()
                .map(|&pos| strip[pos].as_str())
                .collect();
            if distinct_unlocked.len() >= 2 || gene.min_length < gene.max_length {
                strip_arrangements.push(StripArrangementSpec {
                    reel: gene.reel,
                    min_length: gene.min_length,
                    max_length: gene.max_length,
                    limits: gene.limits.clone(),
                    original: strip.clone(),
                    unlocked_positions,
                });
            }
        }

        let award_cell_count: usize = award_groups.iter().map(|g| g.indices.len()).sum();
        let count_cell_count: usize = count_reels.iter().map(|r| r.symbols.len()).sum();
        let base_wt_count = base_weights.as_ref().map_or(0, |w| w.genes.len());
        let feat_wt_count = feature_weights.as_ref().map_or(0, |w| w.genes.len());
        let arr_count = strip_arrangements.len();
        let eligible_edits =
            award_cell_count + count_cell_count + base_wt_count + feat_wt_count + arr_count;
        if eligible_edits == 0 {
            return None;
        }

        Some(Self {
            support,
            template,
            award_groups,
            award_to_group,
            award_order: order.into_iter().collect(),
            count_reels,
            locked_stops,
            count_locks: input.count_locks.to_vec(),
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

    pub fn gene_count(&self) -> usize {
        self.award_groups.len()
            + self.count_reels.len()
            + self.base_weights.as_ref().map_or(0, |w| w.genes.len())
            + self.feature_weights.as_ref().map_or(0, |w| w.genes.len())
            + self.strip_arrangements.len()
    }

    pub fn allows_strip_length_changes(&self) -> bool {
        self.strip_arrangements
            .iter()
            .any(|spec| spec.min_length != spec.max_length)
    }

    pub fn baseline_genome(&self) -> CompactGenome {
        CompactGenome {
            award_groups: self
                .award_groups
                .iter()
                .map(|g| Amount(g.domain.baseline))
                .collect(),
            reel_counts: self
                .count_reels
                .iter()
                .map(|r| r.symbols.iter().map(|s| s.baseline).collect())
                .collect(),
            base_weights: self
                .base_weights
                .as_ref()
                .map(|w| w.genes.iter().map(|g| g.baseline).collect())
                .unwrap_or_default(),
            feature_weights: self
                .feature_weights
                .as_ref()
                .map(|w| w.genes.iter().map(|g| g.baseline).collect())
                .unwrap_or_default(),
            strip_patches: self
                .strip_arrangements
                .iter()
                .map(|spec| ReelStripPatch {
                    reel: spec.reel,
                    length: spec.original.len(),
                    stops: Vec::new(),
                })
                .collect(),
        }
    }

    pub fn gene_descriptors(&self, definition: &Definition) -> Vec<GeneDescriptor> {
        let mut out = Vec::new();
        for (idx, group) in self.award_groups.iter().enumerate() {
            let label = if group.indices.len() == 1 {
                let a = &definition.awards[group.indices[0]];
                format!("{} {}×", a.symbol_id, a.count)
            } else {
                let names: Vec<_> = group
                    .indices
                    .iter()
                    .map(|&i| {
                        let a = &definition.awards[i];
                        format!("{} {}×", a.symbol_id, a.count)
                    })
                    .collect();
                names.join("+")
            };
            out.push(GeneDescriptor {
                id: format!("aw-{idx}"),
                family: GeneFamily::Award,
                label,
                baseline: group.domain.baseline,
                min: group.domain.min,
                max: group.domain.max,
                step: group.domain.step,
            });
        }
        for reel_spec in &self.count_reels {
            for sym in &reel_spec.symbols {
                out.push(GeneDescriptor {
                    id: format!("rl-{}-{}", reel_spec.reel, sym.symbol),
                    family: GeneFamily::ReelCount,
                    label: format!("R{} {}", reel_spec.reel + 1, sym.symbol),
                    baseline: u64::from(sym.baseline),
                    min: u64::from(sym.min),
                    max: u64::from(sym.max),
                    step: 1,
                });
            }
        }
        if let Some(bw) = &self.base_weights {
            for g in &bw.genes {
                out.push(GeneDescriptor {
                    id: format!("bw-{}", g.symbol_id),
                    family: GeneFamily::BaseWeight,
                    label: format!("Base {}", g.symbol_id),
                    baseline: u64::from(g.baseline),
                    min: u64::from(g.min),
                    max: u64::from(g.max),
                    step: 1,
                });
            }
        }
        if let Some(fw) = &self.feature_weights {
            for g in &fw.genes {
                out.push(GeneDescriptor {
                    id: format!("fw-{}", g.symbol_id),
                    family: GeneFamily::FeatureWeight,
                    label: format!("FS {}", g.symbol_id),
                    baseline: u64::from(g.baseline),
                    min: u64::from(g.min),
                    max: u64::from(g.max),
                    step: 1,
                });
            }
        }
        for spec in &self.strip_arrangements {
            out.push(GeneDescriptor {
                id: format!("arr-{}", spec.reel),
                family: GeneFamily::StripArrangement,
                label: format!("R{} order", spec.reel + 1),
                baseline: spec.original.len() as u64,
                min: spec.min_length as u64,
                max: spec.max_length as u64,
                step: 1,
            });
        }
        out
    }

    /// Deterministically repair award ordering, reel count balance, and positive
    /// weight sums after crossover/mutation. Does not fabricate invalid coordinates:
    /// any remaining violation is caught and rejected cleanly in `materialize`.
    pub(super) fn repair(&self, definition: &Definition, genome: &mut CompactGenome) {
        // 1. Clamp & snap award groups, then relax award_order constraints.
        if genome.award_groups.len() == self.award_groups.len() {
            for (value, group) in genome.award_groups.iter_mut().zip(&self.award_groups) {
                value.0 = group.domain.snap_clamped(value.0);
            }
            if !self.award_order.is_empty() && !self.award_groups.is_empty() {
                let mut awards: Vec<u64> = definition.awards.iter().map(|a| a.amount.0).collect();
                for (val, group) in genome.award_groups.iter().zip(&self.award_groups) {
                    for &idx in &group.indices {
                        awards[idx] = val.0;
                    }
                }
                let max_passes = self.award_order.len().min(32);
                for _ in 0..max_passes {
                    let mut changed = false;
                    for &(low, high) in &self.award_order {
                        if awards[low] <= awards[high] {
                            continue;
                        }
                        let low_group = self.award_to_group[low];
                        let high_group = self.award_to_group[high];
                        let raise_high = high_group.and_then(|g| {
                            self.award_groups[g]
                                .domain
                                .ceil_step(awards[low])
                                .map(|v| (g, v, v - awards[high]))
                        });
                        let lower_low = low_group.and_then(|g| {
                            self.award_groups[g]
                                .domain
                                .floor_step(awards[high])
                                .map(|v| (g, v, awards[low] - v))
                        });
                        match (raise_high, lower_low) {
                            (Some((g, v, d_hi)), Some((g2, v2, d_lo))) => {
                                let (pick_g, pick_v) = if d_hi <= d_lo { (g, v) } else { (g2, v2) };
                                genome.award_groups[pick_g] = Amount(pick_v);
                                for &idx in &self.award_groups[pick_g].indices {
                                    awards[idx] = pick_v;
                                }
                                changed = true;
                            }
                            (Some((g, v, _)), None) | (None, Some((g, v, _))) => {
                                genome.award_groups[g] = Amount(v);
                                for &idx in &self.award_groups[g].indices {
                                    awards[idx] = v;
                                }
                                changed = true;
                            }
                            (None, None) => {}
                        }
                    }
                    if !changed {
                        break;
                    }
                }
            }
        }

        // 2. Repair reel counts to preserve exact slot sum and symbol bounds.
        if genome.reel_counts.len() == self.count_reels.len() {
            for (counts, spec) in genome.reel_counts.iter_mut().zip(&self.count_reels) {
                if counts.len() != spec.symbols.len() {
                    continue;
                }
                for (c, sym) in counts.iter_mut().zip(&spec.symbols) {
                    *c = (*c).clamp(sym.min, sym.max);
                }
                let mut sum: i64 = counts.iter().map(|&c| i64::from(c)).sum();
                let target = i64::from(spec.slots);
                // Deterministic cyclic adjustment until balanced.
                let n = counts.len();
                let mut guard = (sum - target).unsigned_abs() as usize + n;
                let mut cursor = 0;
                while sum != target && guard > 0 {
                    guard -= 1;
                    let idx = cursor % n;
                    cursor += 1;
                    if sum > target && counts[idx] > spec.symbols[idx].min {
                        counts[idx] -= 1;
                        sum -= 1;
                    } else if sum < target && counts[idx] < spec.symbols[idx].max {
                        counts[idx] += 1;
                        sum += 1;
                    }
                }
            }
        }

        // 3. Repair independent weights (clamp + ensure positive total).
        if let Some(bw) = &self.base_weights {
            repair_weights(bw, &mut genome.base_weights);
        }
        if let Some(fw) = &self.feature_weights {
            repair_weights(fw, &mut genome.feature_weights);
        }
    }

    /// Materialize a `CompactGenome` against `source` into a validated canonical
    /// `ResolvedSnapshot` and exact `GeneticEdits`, independent of search history.
    pub fn materialize(
        &self,
        source: &ResolvedSnapshot,
        genome: &CompactGenome,
    ) -> Result<(ResolvedSnapshot, GeneticEdits), Rejection> {
        let definition = &source.snapshot().definition;
        let mut edits = GeneticEdits::default();

        // Validate genome shape
        if genome.award_groups.len() != self.award_groups.len()
            || genome.reel_counts.len() != self.count_reels.len()
            || genome.base_weights.len() != self.base_weights.as_ref().map_or(0, |w| w.genes.len())
            || genome.feature_weights.len()
                != self.feature_weights.as_ref().map_or(0, |w| w.genes.len())
            || genome.strip_patches.len() != self.strip_arrangements.len()
        {
            return Err(Rejection::InvalidSnapshot);
        }

        // 1. Awards
        let patched_awards = if self.award_groups.is_empty() {
            None
        } else {
            let mut awards: Vec<Amount> = definition.awards.iter().map(|a| a.amount).collect();
            for (&amount, group) in genome.award_groups.iter().zip(&self.award_groups) {
                let d = group.domain;
                if amount.0 < d.min
                    || amount.0 > d.max
                    || !(amount.0 - d.min).is_multiple_of(d.step)
                {
                    return Err(Rejection::InvalidSnapshot);
                }
                for &idx in &group.indices {
                    awards[idx] = amount;
                }
            }
            if self
                .award_order
                .iter()
                .any(|&(low, high)| awards[low] > awards[high])
            {
                return Err(Rejection::AwardOrder);
            }
            for (&amount, orig) in awards.iter().zip(&definition.awards) {
                if amount != orig.amount {
                    edits.awards.push(AwardEdit {
                        symbol_id: orig.symbol_id.clone(),
                        count: orig.count,
                        amount,
                    });
                }
            }
            Some(awards)
        };

        // 2. Strips (reel counts + strip arrangements)
        let patched_strips = if self.count_reels.is_empty() && self.strip_arrangements.is_empty() {
            None
        } else {
            let mut strips = definition.strips.clone();
            for (counts, spec) in genome.reel_counts.iter().zip(&self.count_reels) {
                if counts.len() != spec.symbols.len() {
                    return Err(Rejection::ReelCountBounds);
                }
                let mut total: u64 = 0;
                for (&c, sym) in counts.iter().zip(&spec.symbols) {
                    if c < sym.min || c > sym.max {
                        return Err(Rejection::ReelCountBounds);
                    }
                    total += u64::from(c);
                }
                if total != u64::from(spec.slots) {
                    return Err(Rejection::ReelCountBounds);
                }
                let mut delta = BTreeMap::new();
                for (sym, &count) in spec.symbols.iter().zip(counts) {
                    if count != sym.baseline {
                        edits.counts.push(CountEdit {
                            reel: spec.reel,
                            symbol_id: sym.symbol.clone(),
                            count,
                        });
                        delta.insert(
                            sym.symbol.as_str(),
                            i64::from(count) - i64::from(sym.baseline),
                        );
                    }
                }
                if !delta.is_empty() {
                    rebuild(
                        &mut strips[spec.reel],
                        &self.locked_stops[spec.reel],
                        &mut delta,
                    );
                }
            }

            for (patch, spec) in genome.strip_patches.iter().zip(&self.strip_arrangements) {
                if patch.reel != spec.reel
                    || !(spec.min_length..=spec.max_length).contains(&patch.length)
                {
                    return Err(Rejection::ReelCountBounds);
                }
                if patch.length == spec.original.len() && patch.stops.is_empty() {
                    continue;
                }
                let mut strip = spec.original.clone();
                strip.resize(patch.length, String::new());
                let mut seen = BTreeSet::new();
                for (stop, symbol) in &patch.stops {
                    if !seen.insert(*stop)
                        || *stop >= strip.len()
                        || definition.symbols.binary_search(symbol).is_err()
                    {
                        return Err(Rejection::InvalidSnapshot);
                    }
                    strip[*stop].clone_from(symbol);
                }
                if strip.iter().any(String::is_empty) {
                    return Err(Rejection::InvalidSnapshot);
                }
                if !keeps_arrangement_scope(&spec.original, &strip)
                    || !respects_limits(&strip, &spec.limits)
                    || self.locked_stops[spec.reel]
                        .iter()
                        .any(|&stop| strip.get(stop) != spec.original.get(stop))
                    || self.count_locks.iter().any(|lock| {
                        lock.reel == spec.reel
                            && strip.iter().filter(|id| **id == lock.symbol_id).count()
                                != lock.count as usize
                    })
                {
                    return Err(Rejection::ReelCountBounds);
                }
                if strip != spec.original {
                    edits.strip_arrangements.push(canonical_strip_patch(
                        spec.reel,
                        &spec.original,
                        &strip,
                    ));
                    strips[spec.reel] = strip;
                }
            }
            Some(strips)
        };

        // 3. Base independent weights
        let patched_base_weights = match &self.base_weights {
            Some(space) => {
                let (normalized, wt_edits) = apply_weights(space, &genome.base_weights)?;
                edits.base_weights = wt_edits;
                Some(normalized)
            }
            None => None,
        };

        // 4. Feature independent weights
        let patched_feature_weights = match &self.feature_weights {
            Some(space) => {
                let (normalized, wt_edits) = apply_weights(space, &genome.feature_weights)?;
                edits.feature_weights = wt_edits;
                Some(normalized)
            }
            None => None,
        };

        let snapshot = self.template.materialize(
            patched_strips.as_ref(),
            patched_base_weights.as_deref(),
            patched_awards.as_deref(),
            patched_feature_weights.as_deref(),
        )?;
        Ok((snapshot, edits))
    }
}

pub(super) fn canonical_strip_patch(
    reel: usize,
    original: &[String],
    candidate: &[String],
) -> ReelStripPatch {
    let mut stops = Vec::new();
    for (idx, sym) in candidate.iter().enumerate() {
        if original.get(idx) != Some(sym) {
            stops.push((idx, sym.clone()));
        }
    }
    ReelStripPatch {
        reel,
        length: candidate.len(),
        stops,
    }
}

fn build_award_group(
    indices: Vec<usize>,
    bounds: &BTreeMap<usize, &AwardBounds>,
    definition: &Definition,
) -> Option<Option<AwardGroup>> {
    let baseline = definition.awards[*indices.first()?].amount.0;
    if indices
        .iter()
        .any(|&i| definition.awards[i].amount.0 != baseline)
    {
        return None;
    }
    let (mut min, mut max, mut step) = (1_u64, u64::MAX, 1_u64);
    for index in &indices {
        let Some(rule) = bounds.get(index) else {
            // Tied to a locked award fixes the entire group.
            return Some(None);
        };
        min = min.max(rule.min.0);
        max = max.min(rule.max.0);
        let g = gcd_u64(step, rule.increment.0);
        step = (step / g).checked_mul(rule.increment.0)?;
    }
    if step == 0 || !baseline.is_multiple_of(step) {
        return None;
    }
    // Align min up and max down onto the common grid.
    let aligned_min = min.div_ceil(step).checked_mul(step)?;
    let aligned_max = (max / step) * step;
    if aligned_min > baseline || baseline > aligned_max {
        return None;
    }
    let domain = AwardDomain {
        min: aligned_min,
        max: aligned_max,
        baseline,
        step,
    };
    Some((domain.steps_count() > 1).then_some(AwardGroup { indices, domain }))
}

fn build_weight_space(definition: &Definition, scope: &WeightGeneScope) -> Option<WeightSpace> {
    if scope.baseline.len() > definition.symbols.len()
        || !scope.baseline.windows(2).all(|pair| pair[0].0 < pair[1].0)
        || !scope.baseline.iter().all(|(id, w)| {
            definition.symbols.binary_search(id).is_ok() && *w <= independent::MAX_WEIGHT
        })
        || normalized_weights(&scope.baseline).as_ref() != definition.independent_weights.as_ref()
    {
        return None;
    }
    let mut seen = BTreeSet::new();
    let mut genes = Vec::new();
    for bound in &scope.bounds {
        if !seen.insert(bound.symbol_id.as_str()) || bound.max > independent::MAX_WEIGHT {
            return None;
        }
        let baseline_index = scope
            .baseline
            .binary_search_by(|(id, _)| id.as_str().cmp(bound.symbol_id.as_str()))
            .ok()?;
        let baseline = scope.baseline[baseline_index].1;
        if !(bound.min..=bound.max).contains(&baseline) {
            return None;
        }
        if bound.min < bound.max {
            genes.push(WeightGeneSpec {
                baseline_index,
                symbol_id: bound.symbol_id.clone(),
                baseline,
                min: bound.min,
                max: bound.max,
            });
        }
    }
    genes.sort_unstable_by(|a, b| a.symbol_id.cmp(&b.symbol_id));
    Some(WeightSpace {
        baseline: scope.baseline.clone(),
        genes,
    })
}

fn repair_weights(space: &WeightSpace, values: &mut [u32]) {
    if values.len() != space.genes.len() {
        return;
    }
    for (val, gene) in values.iter_mut().zip(&space.genes) {
        *val = (*val).clamp(gene.min, gene.max);
    }
    let mut raw = space.baseline.clone();
    for (gene, &val) in space.genes.iter().zip(values.iter()) {
        raw[gene.baseline_index].1 = val;
    }
    if raw.iter().all(|(_, w)| *w == 0)
        && let Some((idx, gene)) = space.genes.iter().enumerate().find(|(_, g)| g.max > 0)
    {
        values[idx] = gene.min.max(1);
    }
}

type NormalizedWeights = Vec<(String, u32)>;

fn apply_weights(
    space: &WeightSpace,
    values: &[u32],
) -> Result<(NormalizedWeights, Vec<WeightEdit>), Rejection> {
    if values.len() != space.genes.len() {
        return Err(Rejection::InvalidSnapshot);
    }
    let mut raw = space.baseline.clone();
    let mut edits = Vec::new();
    for (gene, &val) in space.genes.iter().zip(values) {
        if val < gene.min || val > gene.max {
            return Err(Rejection::InvalidSnapshot);
        }
        raw[gene.baseline_index].1 = val;
        if val != gene.baseline {
            edits.push(WeightEdit {
                symbol_id: gene.symbol_id.clone(),
                weight: val,
            });
        }
    }
    let normalized = normalized_weights(&raw).ok_or(Rejection::InvalidSnapshot)?;
    Ok((normalized, edits))
}

fn gcd_u64(mut a: u64, mut b: u64) -> u64 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}
