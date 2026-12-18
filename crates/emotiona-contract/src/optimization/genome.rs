use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

use crate::{
    Amount, Award,
    composed::{self, FeatureBehavior, MAX_REELS, MAX_STEPS_V8, ModeSource, StepOn},
    free_spins, grid_effects, independent, lines,
    resolution::{ResolvedSnapshot, encode_composed_math, read_canonical_lines},
    round::MAX_STEPS,
    win_rules::{self, WinRules},
};

use super::{
    AwardBounds, AwardEdit, CountEdit, PPM, Rejection, StopLock,
    genetic::{DeterministicRng, GeneticSettings},
    parameters::rebuild,
    variants::{ArrangementLimit, StripPatch, normalized_weights, respects_limits_with_rows},
};

pub(super) const MAX_V2_AWARDS: usize = 256;
pub(super) const MAX_V2_RULE_AWARDS: usize = 256;
pub(super) const MAX_V2_COUNTS: usize = MAX_REELS * 64;
pub(super) const MAX_V2_WEIGHTS: usize = 128;
pub(super) const MAX_V2_COLLECT_ACTIONS: usize = 8;
pub(super) const MAX_V2_ARRANGEMENTS: usize = MAX_REELS;
pub(super) const MAX_V2_AWARD_ORDER: usize = 1024;
pub(super) const MAX_V2_TIES: usize = 256;

/// Explicit per-section inheritance flags for a feature mode relative to the base mode.
/// `Some(true)` propagates base mutations into the feature mode; `Some(false)` preserves
/// the feature mode's own independent override (even if it currently equals base).
/// Omitted (`None`) sections fall back to the initial snapshot's sparse canonical override
/// presence (never re-inferred after mutations).
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModeInheritanceFlags {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub awards: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lines: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub win_rules: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid_effects: Option<bool>,
}

impl ModeInheritanceFlags {
    pub const fn all_inherited() -> Self {
        Self {
            source: Some(true),
            awards: Some(true),
            lines: Some(true),
            win_rules: Some(true),
            grid_effects: Some(true),
        }
    }
}

fn first_additive_feature(
    comp: &composed::Resolved,
) -> Option<(
    usize,
    &composed::FeatureConfig,
    &composed::ComposedModeDefinition,
)> {
    comp.features.iter().enumerate().find_map(|(idx, feat)| {
        matches!(feat.behavior, FeatureBehavior::Additive { .. }).then(|| {
            let mode = comp
                .mode(&feat.mode_id)
                .expect("validated composed feature mode");
            (idx, feat, mode)
        })
    })
}

fn is_false(value: &bool) -> bool {
    !*value
}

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
    #[serde(default, skip_serializing_if = "is_false")]
    pub rule_awards: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub grid_refill_weights: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub grid_collect_weights: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub free_spins_rules: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocked_reason: Option<SupportBlockReason>,
}

impl GeneSupport {
    /// Enforce the Gene × Evaluator support matrix deterministically.
    /// All four Maximum Return policies (`HardStop`, `CappedContinuation`,
    /// `NaturalLimit`, and `PoolExclusion`) are supported in `lines-optimizer-v2`.
    pub fn for_snapshot(source: &ResolvedSnapshot) -> Self {
        if let Some(comp) = source.composed() {
            let base_is_independent = matches!(comp.base.source, ModeSource::Independent(_));
            let first_additive = first_additive_feature(comp);
            let feature_has_independent = first_additive
                .is_some_and(|(_, _, mode)| matches!(mode.source, ModeSource::Independent(_)));
            let rule_awards = comp.base.win_rules.has_non_line_awards();
            let grid_refill_weights = comp
                .base
                .grid_effects
                .as_ref()
                .is_some_and(grid_effects::Config::uses_refill);
            let grid_collect_weights = comp
                .base
                .grid_effects
                .as_ref()
                .is_some_and(grid_effects::Config::has_collect_actions);
            let free_spins_rules = first_additive.is_some();
            return Self {
                awards: !comp.base.awards.is_empty(),
                reel_counts: !base_is_independent,
                base_weights: base_is_independent,
                feature_weights: feature_has_independent,
                strip_arrangement: !base_is_independent,
                rule_awards,
                grid_refill_weights,
                grid_collect_weights,
                free_spins_rules,
                blocked_reason: None,
            };
        }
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
                rule_awards: false,
                grid_refill_weights: false,
                grid_collect_weights: false,
                free_spins_rules: false,
                blocked_reason: None,
            };
        }
        let base_is_independent = source.snapshot().definition.independent_weights.is_some();
        let feature_has_independent = source
            .free_spins()
            .is_some_and(|fs| fs.definition.independent_weights.is_some());
        let rule_awards = source
            .win_rules()
            .is_some_and(WinRules::has_non_line_awards);
        let grid_refill_weights = source.grid_effects().is_some();
        let grid_collect_weights = source
            .grid_effects()
            .is_some_and(grid_effects::Config::has_collect_actions);
        let free_spins_rules = source.free_spins().is_some();
        Self {
            awards: true,
            reel_counts: !base_is_independent,
            base_weights: base_is_independent,
            feature_weights: feature_has_independent,
            strip_arrangement: !base_is_independent,
            rule_awards,
            grid_refill_weights,
            grid_collect_weights,
            free_spins_rules,
            blocked_reason: None,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuleAwardKey {
    pub rule_id: String,
    pub count: usize,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuleAwardBounds {
    pub rule_id: String,
    pub count: usize,
    pub min: Amount,
    pub max: Amount,
    pub increment: Amount,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleAwardEdit {
    pub rule_id: String,
    pub count: usize,
    pub amount: Amount,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GridCoinWeightBounds {
    pub amount: Amount,
    pub min: u32,
    pub max: u32,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GridCollectWeightsSpec {
    pub action_id: String,
    /// Raw pre-normalization baseline `(amount, weight)` pairs sorted by ascending `amount`.
    pub baseline: Vec<(Amount, u32)>,
    /// Adjustable coin weight bounds referring to amounts present in `baseline`.
    pub bounds: Vec<GridCoinWeightBounds>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GridCoinWeightEdit {
    pub action_id: String,
    pub amount: Amount,
    pub weight: u32,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct U32Bounds {
    pub min: u32,
    pub max: u32,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FreeSpinsRuleBounds {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initial_spins: Option<U32Bounds>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retrigger_spins: Option<U32Bounds>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initial_multiplier: Option<U32Bounds>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub multiplier_increment: Option<U32Bounds>,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeSpinsRuleGenome {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initial_spins: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retrigger_spins: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initial_multiplier: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub multiplier_increment: Option<u32>,
}

impl FreeSpinsRuleGenome {
    pub fn count(&self) -> usize {
        usize::from(self.initial_spins.is_some())
            + usize::from(self.retrigger_spins.is_some())
            + usize::from(self.initial_multiplier.is_some())
            + usize::from(self.multiplier_increment.is_some())
    }

    pub fn is_empty(&self) -> bool {
        self.count() == 0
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
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rule_awards: Vec<RuleAwardEdit>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub grid_refill_weights: Vec<WeightEdit>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub grid_collect_weights: Vec<GridCoinWeightEdit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub free_spins_rules: Option<FreeSpinsRuleGenome>,
}

impl GeneticEdits {
    pub fn len(&self) -> usize {
        self.awards.len()
            + self.counts.len()
            + self.base_weights.len()
            + self.feature_weights.len()
            + self.strip_arrangements.len()
            + self.rule_awards.len()
            + self.grid_refill_weights.len()
            + self.grid_collect_weights.len()
            + self
                .free_spins_rules
                .as_ref()
                .map_or(0, FreeSpinsRuleGenome::count)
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
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rule_awards: Vec<Amount>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub grid_refill_weights: Vec<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub grid_collect_weights: Vec<Vec<u32>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub free_spins_rules: Option<FreeSpinsRuleGenome>,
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
        new_strips: Option<&[Vec<String>]>,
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
                let strips_5: &[Vec<String>; 5] =
                    strips.try_into().map_err(|_| Rejection::InvalidSnapshot)?;
                serde_json::value::to_raw_value(strips_5).map_err(|_| Rejection::InvalidSnapshot)?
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

#[derive(Clone, Copy, Debug)]
struct ResolvedModeInheritance {
    source: bool,
    awards: bool,
    lines: bool,
    win_rules: bool,
    grid_effects: bool,
}

fn resolve_inheritance_flag(explicit: Option<bool>, initially_equal_to_base: bool) -> Option<bool> {
    match explicit {
        Some(true) => initially_equal_to_base.then_some(true),
        Some(false) => Some(false),
        None => Some(initially_equal_to_base),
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
    Composed {
        first_additive_index: Option<usize>,
        first_additive_mode_id: Option<String>,
        mode_inheritance: Vec<ResolvedModeInheritance>,
    },
}

struct MaterializePatch<'a> {
    base_strips: Option<&'a [Vec<String>]>,
    base_weights: Option<&'a [(String, u32)]>,
    feature_weights: Option<&'a [(String, u32)]>,
    awards: Option<&'a [Amount]>,
    win_rules: Option<&'a WinRules>,
    grid_effects: Option<&'a grid_effects::Config>,
    free_spins_config: Option<&'a free_spins::Config>,
    composed_free_spins_rules: Option<FreeSpinsRuleGenome>,
}

impl<'a> CanonicalPatcher<'a> {
    fn parse(
        source: &'a ResolvedSnapshot,
        has_feature_weight_gene: bool,
        mirror_feature_source: Option<bool>,
        inherited_from_base: &BTreeMap<String, ModeInheritanceFlags>,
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
            inherited_from_base,
        )?;
        Some(Self {
            maximum_return,
            inner,
        })
    }

    fn materialize(
        &self,
        source: &ResolvedSnapshot,
        patch: &MaterializePatch<'_>,
    ) -> Result<ResolvedSnapshot, Rejection> {
        let inner_bytes = self.inner.materialize_bytes(source, patch)?;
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
        inherited_from_base: &BTreeMap<String, ModeInheritanceFlags>,
    ) -> Option<Self> {
        if bytes.starts_with(br#"["emotiona-maximum-return-math","#) {
            return None;
        }
        if bytes.starts_with(br#"["emotiona-composed-math","#) {
            let comp = source.composed()?;
            if !inherited_from_base
                .keys()
                .all(|mode_id| comp.feature_modes.iter().any(|m| &m.mode_id == mode_id))
            {
                return None;
            }
            let first_additive = first_additive_feature(comp);
            let first_additive_index = first_additive.map(|(idx, _, _)| idx);
            let first_additive_mode_id = first_additive.map(|(_, feat, _)| feat.mode_id.clone());
            let mut mode_inheritance = Vec::with_capacity(comp.feature_modes.len());
            for mode in &comp.feature_modes {
                let explicit = inherited_from_base.get(&mode.mode_id).copied();
                let init_source = mode.source == comp.base.source;
                let init_awards = mode.awards == comp.base.awards;
                let init_lines = mode.lines == comp.base.lines;
                let init_win_rules = mode.win_rules == comp.base.win_rules;
                let init_grid_effects = mode.grid_effects == comp.base.grid_effects;
                let is_first_additive =
                    first_additive_mode_id.as_deref() == Some(mode.mode_id.as_str());
                let inherit_source = if has_feature_weight_gene && is_first_additive {
                    false
                } else if let Some(flag) = explicit.and_then(|f| f.source) {
                    resolve_inheritance_flag(Some(flag), init_source)?
                } else if is_first_additive && let Some(flag) = mirror_feature_source {
                    resolve_inheritance_flag(Some(flag), init_source)?
                } else {
                    init_source
                };
                mode_inheritance.push(ResolvedModeInheritance {
                    source: inherit_source,
                    awards: resolve_inheritance_flag(explicit.and_then(|f| f.awards), init_awards)?,
                    lines: resolve_inheritance_flag(explicit.and_then(|f| f.lines), init_lines)?,
                    win_rules: resolve_inheritance_flag(
                        explicit.and_then(|f| f.win_rules),
                        init_win_rules,
                    )?,
                    grid_effects: resolve_inheritance_flag(
                        explicit.and_then(|f| f.grid_effects),
                        init_grid_effects,
                    )?,
                });
            }
            return Some(Self::Composed {
                first_additive_index,
                first_additive_mode_id,
                mode_inheritance,
            });
        }
        if bytes.starts_with(br#"["emotiona-grid-effects-math","#) {
            if !inherited_from_base.is_empty() {
                return None;
            }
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
            let base_def = &source.snapshot().definition;
            let feat_def = &source.free_spins()?.definition;
            if !inherited_from_base
                .keys()
                .all(|mode_id| mode_id == &feat_def.mode_id)
            {
                return None;
            }
            let explicit = inherited_from_base.get(&feat_def.mode_id).copied();
            let init_awards = base.awards.get() == feature.awards.get();
            let mirror_awards =
                resolve_inheritance_flag(explicit.and_then(|f| f.awards), init_awards)?;
            let same_source_kind =
                base_def.independent_weights.is_some() == feat_def.independent_weights.is_some();
            let explicit_source = explicit.and_then(|f| f.source);
            if let (Some(es), Some(ms)) = (explicit_source, mirror_feature_source)
                && es != ms
            {
                return None;
            }
            let source_hint = explicit_source.or(mirror_feature_source);
            let mirror_source = if has_feature_weight_gene || !same_source_kind {
                false
            } else if base_def.independent_weights.is_none() {
                source_hint.unwrap_or(base_def.strips == feat_def.strips)
            } else {
                source_hint.unwrap_or(base_def.independent_weights == feat_def.independent_weights)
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
            if !inherited_from_base.is_empty() {
                return None;
            }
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
        if !inherited_from_base.is_empty() {
            return None;
        }
        Some(Self::Classic(LinesMathParts::parse(bytes)?))
    }

    fn materialize_bytes(
        &self,
        source: &ResolvedSnapshot,
        patch: &MaterializePatch<'_>,
    ) -> Result<Vec<u8>, Rejection> {
        if let Self::Composed {
            first_additive_index,
            first_additive_mode_id,
            mode_inheritance,
        } = self
        {
            if patch.free_spins_config.is_some() {
                return Err(Rejection::InvalidSnapshot);
            }
            let comp = source.composed().ok_or(Rejection::InvalidSnapshot)?;
            let mut base = comp.base.clone();
            let mut feature_modes = comp.feature_modes.clone();
            let mut features = comp.features.clone();

            match (patch.base_strips, patch.base_weights) {
                (Some(strips), None) => {
                    base.source = ModeSource::Cyclic(strips.to_vec());
                }
                (None, Some(weights)) => {
                    base.source = ModeSource::Independent(weights.to_vec());
                }
                (None, None) => {}
                (Some(_), Some(_)) => return Err(Rejection::InvalidSnapshot),
            }
            if let Some(values) = patch.awards {
                if values.len() != base.awards.len() {
                    return Err(Rejection::InvalidSnapshot);
                }
                for (award, &amount) in base.awards.iter_mut().zip(values) {
                    award.amount = amount;
                }
            }
            if let Some(updated_rules) = patch.win_rules {
                base.win_rules = updated_rules.clone();
            } else if patch.awards.is_some() {
                base.win_rules
                    .normalize_for_v8(
                        &base.symbols,
                        &base.lines,
                        &base.awards,
                        comp.dimensions,
                        comp.layout.as_ref(),
                        1,
                    )
                    .map_err(|_| Rejection::InvalidSnapshot)?;
            }
            if let Some(updated_grid) = patch.grid_effects {
                base.grid_effects = Some(updated_grid.clone());
            }

            let base_source_changed = patch.base_strips.is_some() || patch.base_weights.is_some();
            for (feat_mode, inh) in feature_modes.iter_mut().zip(mode_inheritance) {
                if first_additive_mode_id.as_deref() == Some(feat_mode.mode_id.as_str())
                    && let Some(fw) = patch.feature_weights
                {
                    feat_mode.source = ModeSource::Independent(fw.to_vec());
                } else if inh.source && base_source_changed {
                    feat_mode.source = base.source.clone();
                }
                if inh.awards && patch.awards.is_some() {
                    feat_mode.awards = base.awards.clone();
                }
                let _ = inh.lines;
                if inh.win_rules && patch.win_rules.is_some() {
                    feat_mode.win_rules = base.win_rules.clone();
                }
                if inh.grid_effects && patch.grid_effects.is_some() {
                    feat_mode.grid_effects = base.grid_effects.clone();
                }
            }

            if let Some(fs_patch) = patch.composed_free_spins_rules {
                let idx = (*first_additive_index).ok_or(Rejection::InvalidSnapshot)?;
                let FeatureBehavior::Additive {
                    initial_spins,
                    retrigger_spins,
                    multiplier,
                    ..
                } = &mut features[idx].behavior
                else {
                    return Err(Rejection::InvalidSnapshot);
                };
                if let Some(v) = fs_patch.initial_spins {
                    *initial_spins = v;
                }
                if let Some(v) = fs_patch.retrigger_spins {
                    *retrigger_spins = v;
                }
                if let Some(v) = fs_patch.initial_multiplier {
                    multiplier.initial = v;
                }
                if let Some(v) = fs_patch.multiplier_increment {
                    multiplier.increment = v;
                }
            }

            composed::normalize_features(
                &mut features,
                &base,
                &mut feature_modes,
                comp.dimensions,
                comp.layout.as_ref(),
            )
            .map_err(|_| Rejection::InvalidSnapshot)?;

            let next_resolved = composed::Resolved {
                dimensions: comp.dimensions,
                layout: comp.layout.clone(),
                base,
                feature_modes,
                features,
                fast: std::sync::OnceLock::new(),
            };
            return encode_composed_math(&next_resolved, source.stream_version())
                .map_err(|_| Rejection::InvalidSnapshot);
        }

        if patch.composed_free_spins_rules.is_some() {
            return Err(Rejection::InvalidSnapshot);
        }
        let base_def = &source.snapshot().definition;
        let award_tuples: Option<Vec<(&str, usize, Amount)>> = patch.awards.map(|values| {
            base_def
                .awards
                .iter()
                .zip(values)
                .map(|(award, &amount)| (award.symbol_id.as_str(), award.count, amount))
                .collect()
        });
        let award_slice = award_tuples.as_deref();
        match self {
            Self::Composed { .. } => unreachable!(),
            Self::Classic(parts) => {
                if patch.win_rules.is_some()
                    || patch.grid_effects.is_some()
                    || patch.free_spins_config.is_some()
                {
                    return Err(Rejection::InvalidSnapshot);
                }
                let raw =
                    parts.serialize_raw(patch.base_strips, patch.base_weights, award_slice)?;
                Ok(raw.get().as_bytes().to_vec())
            }
            Self::WinRules {
                tag,
                version,
                base,
                rules,
            } => {
                if patch.grid_effects.is_some() || patch.free_spins_config.is_some() {
                    return Err(Rejection::InvalidSnapshot);
                }
                let inner =
                    base.serialize_raw(patch.base_strips, patch.base_weights, award_slice)?;
                let rules_raw: Box<RawValue> = match patch.win_rules {
                    Some(updated) => serde_json::value::to_raw_value(updated)
                        .map_err(|_| Rejection::InvalidSnapshot)?,
                    None => (*rules).to_owned(),
                };
                serde_json::to_vec(&(tag, version, inner, rules_raw))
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
                if patch.grid_effects.is_some() {
                    return Err(Rejection::InvalidSnapshot);
                }
                let inner_base =
                    base.serialize_raw(patch.base_strips, patch.base_weights, award_slice)?;
                let rules_raw: Box<RawValue> = match patch.win_rules {
                    Some(updated) => serde_json::value::to_raw_value(updated)
                        .map_err(|_| Rejection::InvalidSnapshot)?,
                    None => (*rules).to_owned(),
                };
                let base_wrapped = serde_json::value::to_raw_value(&(
                    base_tag,
                    base_version,
                    inner_base,
                    rules_raw,
                ))
                .map_err(|_| Rejection::InvalidSnapshot)?;
                let (feat_strips, feat_weights) = if let Some(fw) = patch.feature_weights {
                    (None, Some(fw))
                } else if *mirror_source {
                    (patch.base_strips, patch.base_weights)
                } else {
                    (None, None)
                };
                let feat_awards = if *mirror_awards { award_slice } else { None };
                let feature_raw = feature.serialize_raw(feat_strips, feat_weights, feat_awards)?;
                let config_raw: Box<RawValue> = match patch.free_spins_config {
                    Some(updated) => serde_json::value::to_raw_value(updated)
                        .map_err(|_| Rejection::InvalidSnapshot)?,
                    None => (*config).to_owned(),
                };
                serde_json::to_vec(&(tag, version, base_wrapped, feature_raw, config_raw))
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
                if patch.free_spins_config.is_some() {
                    return Err(Rejection::InvalidSnapshot);
                }
                let inner_base =
                    base.serialize_raw(patch.base_strips, patch.base_weights, award_slice)?;
                let rules_raw: Box<RawValue> = match patch.win_rules {
                    Some(updated) => serde_json::value::to_raw_value(updated)
                        .map_err(|_| Rejection::InvalidSnapshot)?,
                    None => (*rules).to_owned(),
                };
                let base_wrapped = serde_json::value::to_raw_value(&(
                    base_tag,
                    base_version,
                    inner_base,
                    rules_raw,
                ))
                .map_err(|_| Rejection::InvalidSnapshot)?;
                let config_raw: Box<RawValue> = match patch.grid_effects {
                    Some(updated) => serde_json::value::to_raw_value(updated)
                        .map_err(|_| Rejection::InvalidSnapshot)?,
                    None => (*config).to_owned(),
                };
                serde_json::to_vec(&(tag, version, base_wrapped, config_raw))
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

#[derive(Clone, Debug)]
struct GridCoinWeightRule {
    baseline_index: usize,
    amount: Amount,
    min: u32,
    max: u32,
    baseline: u32,
}

#[derive(Clone, Debug)]
struct GridCollectGeneSpace {
    action_id: String,
    baseline: Vec<(Amount, u32)>,
    rules: Vec<GridCoinWeightRule>,
}

#[derive(Clone, Copy, Debug)]
struct FreeSpinsRuleAxis {
    min: u32,
    max: u32,
    baseline: u32,
}

#[derive(Clone, Copy, Debug, Default)]
struct FreeSpinsRuleSpace {
    initial_spins: Option<FreeSpinsRuleAxis>,
    retrigger_spins: Option<FreeSpinsRuleAxis>,
    initial_multiplier: Option<FreeSpinsRuleAxis>,
    multiplier_increment: Option<FreeSpinsRuleAxis>,
}

impl FreeSpinsRuleSpace {
    fn active_count(&self) -> usize {
        usize::from(self.initial_spins.is_some())
            + usize::from(self.retrigger_spins.is_some())
            + usize::from(self.initial_multiplier.is_some())
            + usize::from(self.multiplier_increment.is_some())
    }

    fn baseline(&self) -> FreeSpinsRuleGenome {
        FreeSpinsRuleGenome {
            initial_spins: self.initial_spins.map(|a| a.baseline),
            retrigger_spins: self.retrigger_spins.map(|a| a.baseline),
            initial_multiplier: self.initial_multiplier.map(|a| a.baseline),
            multiplier_increment: self.multiplier_increment.map(|a| a.baseline),
        }
    }
}

#[derive(Clone, Copy, Debug)]
struct FreeSpinsRuleBaseline {
    initial_spins: u32,
    retrigger_spins: u32,
    initial_multiplier: u32,
    multiplier_increment: u32,
    max_spins: u32,
    mult_steps: u32,
}

fn free_spins_rule_baseline(source: &ResolvedSnapshot) -> Option<FreeSpinsRuleBaseline> {
    if let Some(comp) = source.composed() {
        let (_, feat, mode) = first_additive_feature(comp)?;
        let FeatureBehavior::Additive {
            initial_spins,
            retrigger_spins,
            multiplier,
            ..
        } = feat.behavior
        else {
            return None;
        };
        let cascade_limit = mode
            .grid_effects
            .as_ref()
            .map_or(0, grid_effects::Config::cascade_limit);
        let mult_steps = if multiplier.step_on == StepOn::Cascade && multiplier.reset_per_spin {
            u32::from(cascade_limit)
        } else {
            MAX_STEPS_V8
        };
        Some(FreeSpinsRuleBaseline {
            initial_spins,
            retrigger_spins,
            initial_multiplier: multiplier.initial,
            multiplier_increment: multiplier.increment,
            max_spins: MAX_STEPS_V8,
            mult_steps,
        })
    } else {
        let cfg = &source.free_spins()?.config;
        Some(FreeSpinsRuleBaseline {
            initial_spins: cfg.initial_spins,
            retrigger_spins: cfg.retrigger_spins,
            initial_multiplier: cfg.initial_multiplier,
            multiplier_increment: cfg.multiplier_increment,
            max_spins: MAX_STEPS,
            mult_steps: MAX_STEPS,
        })
    }
}

fn source_dimensions(source: &ResolvedSnapshot) -> (usize, usize) {
    if let Some(comp) = source.composed() {
        (comp.dimensions.reels, comp.dimensions.rows)
    } else {
        (5, 3)
    }
}

fn base_symbols(source: &ResolvedSnapshot) -> &[String] {
    if let Some(comp) = source.composed() {
        &comp.base.symbols
    } else {
        &source.snapshot().definition.symbols
    }
}

fn base_awards(source: &ResolvedSnapshot) -> &[Award] {
    if let Some(comp) = source.composed() {
        &comp.base.awards
    } else {
        &source.snapshot().definition.awards
    }
}

fn base_strips(source: &ResolvedSnapshot) -> Option<&[Vec<String>]> {
    if let Some(comp) = source.composed() {
        match &comp.base.source {
            ModeSource::Cyclic(strips) => Some(strips.as_slice()),
            ModeSource::Independent(_) => None,
        }
    } else {
        let def = &source.snapshot().definition;
        def.independent_weights
            .is_none()
            .then_some(def.strips.as_slice())
    }
}

fn base_independent_weights(source: &ResolvedSnapshot) -> Option<&[(String, u32)]> {
    if let Some(comp) = source.composed() {
        match &comp.base.source {
            ModeSource::Independent(weights) => Some(weights.as_slice()),
            ModeSource::Cyclic(_) => None,
        }
    } else {
        source.snapshot().definition.independent_weights.as_deref()
    }
}

type FeatureIndependentRef<'a> = (&'a [String], &'a [(String, u32)]);

fn feature_independent_source(source: &ResolvedSnapshot) -> Option<FeatureIndependentRef<'_>> {
    if let Some(comp) = source.composed() {
        let (_, _, mode) = first_additive_feature(comp)?;
        match &mode.source {
            ModeSource::Independent(weights) => Some((mode.symbols.as_slice(), weights.as_slice())),
            ModeSource::Cyclic(_) => None,
        }
    } else {
        let feat_def = &source.free_spins()?.definition;
        feat_def
            .independent_weights
            .as_deref()
            .map(|w| (feat_def.symbols.as_slice(), w))
    }
}

fn base_win_rules(source: &ResolvedSnapshot) -> Option<&WinRules> {
    if let Some(comp) = source.composed() {
        Some(&comp.base.win_rules)
    } else {
        source.win_rules()
    }
}

fn base_grid_effects(source: &ResolvedSnapshot) -> Option<&grid_effects::Config> {
    if let Some(comp) = source.composed() {
        comp.base.grid_effects.as_ref()
    } else {
        source.grid_effects()
    }
}

pub struct GeneSpace<'a> {
    source: &'a ResolvedSnapshot,
    support: GeneSupport,
    patcher: CanonicalPatcher<'a>,
    num_rows: usize,
    award_axes: Vec<AwardAxis>,
    /// Map from base `awards` index -> `award_axes` index (if adjustable).
    award_to_axis: Vec<Option<usize>>,
    award_order: Vec<(usize, usize)>,
    reel_counts: Vec<ReelCountGroup>,
    locked_stops: Vec<BTreeSet<usize>>,
    base_weights: Option<WeightGeneSpace>,
    feature_weights: Option<WeightGeneSpace>,
    strip_arrangements: Vec<ArrangementGeneSpace>,
    rule_award_entries: Vec<(String, usize, Amount)>,
    rule_award_axes: Vec<AwardAxis>,
    rule_award_to_axis: Vec<Option<usize>>,
    rule_award_order: Vec<(usize, usize)>,
    grid_refill_weights: Option<WeightGeneSpace>,
    grid_collect_weights: Vec<GridCollectGeneSpace>,
    free_spins_rules: Option<FreeSpinsRuleSpace>,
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
    awards: &[Award],
) -> Option<Option<AwardAxis>> {
    let baseline = awards[*group.first()?].amount.0;
    if group.iter().any(|&i| awards[i].amount.0 != baseline) {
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

fn build_weight_space(
    spec: &WeightGeneSpec,
    symbols: &[String],
    expected: &[(String, u32)],
) -> Option<WeightGeneSpace> {
    if spec.baseline.len() > symbols.len()
        || !spec.baseline.windows(2).all(|p| p[0].0 < p[1].0)
        || !spec
            .baseline
            .iter()
            .all(|(id, w)| symbols.contains(id) && *w <= independent::MAX_WEIGHT)
        || normalized_weights(&spec.baseline).as_deref() != Some(expected)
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

fn build_rule_award_axis(
    group: Vec<usize>,
    bounds: &BTreeMap<usize, &RuleAwardBounds>,
    entries: &[(String, usize, Amount)],
) -> Option<Option<AwardAxis>> {
    let baseline = entries[*group.first()?].2.0;
    if group.iter().any(|&i| entries[i].2.0 != baseline) {
        return None;
    }
    let (mut min, mut max, mut step) = (1_u64, u64::MAX, 1_u64);
    for index in &group {
        let Some(rule) = bounds.get(index) else {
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

fn build_grid_refill_weight_space(
    spec: &WeightGeneSpec,
    config: &grid_effects::Config,
) -> Option<WeightGeneSpace> {
    if !config.uses_refill() {
        return None;
    }
    let expected = config.refill();
    if spec.baseline.len() != expected.len() || !spec.baseline.windows(2).all(|p| p[0].0 < p[1].0) {
        return None;
    }
    let mut normalized = spec.baseline.clone();
    grid_effects::normalize_weights(&mut normalized).ok()?;
    if normalized != expected {
        return None;
    }
    let mut seen = BTreeSet::new();
    let mut rules = Vec::new();
    for bound in &spec.bounds {
        if !seen.insert(bound.symbol_id.as_str())
            || bound.min == 0
            || bound.min > bound.max
            || bound.max > grid_effects::MAX_WEIGHT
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
    Some(WeightGeneSpace {
        baseline: spec.baseline.clone(),
        rules,
        has_fixed_positive: true,
    })
}

fn build_grid_collect_weight_space(
    spec: &GridCollectWeightsSpec,
    config: &grid_effects::Config,
) -> Option<Option<GridCollectGeneSpace>> {
    let expected = config.collect_values(&spec.action_id)?;
    if spec.baseline.len() != expected.len() || !spec.baseline.windows(2).all(|p| p[0].0 < p[1].0) {
        return None;
    }
    let mut normalized = spec.baseline.clone();
    grid_effects::normalize_weights(&mut normalized).ok()?;
    if normalized != expected {
        return None;
    }
    let mut seen = BTreeSet::new();
    let mut rules = Vec::new();
    for bound in &spec.bounds {
        if !seen.insert(bound.amount)
            || bound.min == 0
            || bound.min > bound.max
            || bound.max > grid_effects::MAX_WEIGHT
        {
            return None;
        }
        let baseline_index = spec
            .baseline
            .binary_search_by_key(&bound.amount, |(amount, _)| *amount)
            .ok()?;
        let baseline_val = spec.baseline[baseline_index].1;
        if !(bound.min..=bound.max).contains(&baseline_val) {
            return None;
        }
        if bound.min < bound.max {
            rules.push(GridCoinWeightRule {
                baseline_index,
                amount: bound.amount,
                min: bound.min,
                max: bound.max,
                baseline: baseline_val,
            });
        }
    }
    rules.sort_unstable_by_key(|r| r.amount);
    Some((!rules.is_empty()).then_some(GridCollectGeneSpace {
        action_id: spec.action_id.clone(),
        baseline: spec.baseline.clone(),
        rules,
    }))
}

fn build_free_spins_rule_space(
    bounds: FreeSpinsRuleBounds,
    baseline: FreeSpinsRuleBaseline,
) -> Option<Option<FreeSpinsRuleSpace>> {
    let mut space = FreeSpinsRuleSpace::default();
    if let Some(b) = bounds.initial_spins {
        if b.min == 0
            || b.max > baseline.max_spins
            || !(b.min..=b.max).contains(&baseline.initial_spins)
        {
            return None;
        }
        if b.min < b.max {
            space.initial_spins = Some(FreeSpinsRuleAxis {
                min: b.min,
                max: b.max,
                baseline: baseline.initial_spins,
            });
        }
    }
    if let Some(b) = bounds.retrigger_spins {
        if b.min == 0
            || b.max > baseline.max_spins
            || !(b.min..=b.max).contains(&baseline.retrigger_spins)
        {
            return None;
        }
        if b.min < b.max {
            space.retrigger_spins = Some(FreeSpinsRuleAxis {
                min: b.min,
                max: b.max,
                baseline: baseline.retrigger_spins,
            });
        }
    }
    if let Some(b) = bounds.initial_multiplier {
        if b.min == 0 || !(b.min..=b.max).contains(&baseline.initial_multiplier) {
            return None;
        }
        if b.min < b.max {
            space.initial_multiplier = Some(FreeSpinsRuleAxis {
                min: b.min,
                max: b.max,
                baseline: baseline.initial_multiplier,
            });
        }
    }
    if let Some(b) = bounds.multiplier_increment {
        if b.max.checked_mul(baseline.mult_steps).is_none()
            || !(b.min..=b.max).contains(&baseline.multiplier_increment)
        {
            return None;
        }
        if b.min < b.max {
            space.multiplier_increment = Some(FreeSpinsRuleAxis {
                min: b.min,
                max: b.max,
                baseline: baseline.multiplier_increment,
            });
        }
    }
    Some((space.active_count() > 0).then_some(space))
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
            || (!support.rule_awards
                && (!settings.rule_awards.is_empty()
                    || !settings.rule_award_ties.is_empty()
                    || !settings.rule_award_order.is_empty()))
            || (!support.grid_refill_weights && settings.grid_refill_weights.is_some())
            || (!support.grid_collect_weights && !settings.grid_collect_weights.is_empty())
            || (!support.free_spins_rules && settings.free_spins_rules.is_some())
        {
            return None;
        }
        let patcher = CanonicalPatcher::parse(
            source,
            settings.feature_weights.is_some(),
            settings.mirror_feature_source,
            &settings.inherited_from_base,
        )?;
        let (num_reels, num_rows) = source_dimensions(source);
        let symbols = base_symbols(source);
        let awards_ref = base_awards(source);
        let strips_opt = base_strips(source);

        // 1. Awards
        let award_index = |symbol: &str, count: usize| {
            awards_ref
                .binary_search_by(|award| {
                    (award.symbol_id.as_str(), award.count).cmp(&(symbol, count))
                })
                .ok()
        };
        let mut award_bounds = BTreeMap::new();
        for award in &settings.awards {
            let i = award_index(&award.symbol_id, award.count)?;
            let current = awards_ref[i].amount.0;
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
            if let Some(axis) = build_award_axis(members.clone(), &award_bounds, awards_ref)? {
                axes_map.insert(members[0], axis);
            }
        }
        for i in award_bounds.keys().copied().filter(|i| !tied.contains(i)) {
            if let Some(axis) = build_award_axis(vec![i], &award_bounds, awards_ref)? {
                axes_map.insert(i, axis);
            }
        }
        let award_axes: Vec<AwardAxis> = axes_map.into_values().collect();
        let mut award_to_axis = vec![None; awards_ref.len()];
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
        // Preserve match progression for every symbol where the baseline is non-decreasing.
        for (i, pair) in awards_ref.windows(2).enumerate() {
            if pair[0].symbol_id == pair[1].symbol_id && pair[0].amount <= pair[1].amount {
                order.insert((i, i + 1));
            }
        }

        // 2. Stop locks and count locks
        let mut locked_stops: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); num_reels];
        for &StopLock { reel, stop } in &settings.stop_locks {
            if !support.reel_counts {
                return None;
            }
            let strips = strips_opt?;
            if stop >= strips.get(reel)?.len() || !locked_stops[reel].insert(stop) {
                return None;
            }
        }
        let mut locked_counts_map: BTreeMap<(usize, String), u32> = BTreeMap::new();
        for lock in &settings.count_locks {
            if !support.reel_counts {
                return None;
            }
            let strips = strips_opt?;
            let strip = strips.get(lock.reel)?;
            if symbols.binary_search(&lock.symbol_id).is_err()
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
            if arr.reel >= num_reels || !arrangement_reels.insert(arr.reel) {
                return None;
            }
            let strips = strips_opt?;
            let strip = strips.get(arr.reel)?;
            if !(1..=4096).contains(&arr.min_length)
                || !(arr.min_length..=4096).contains(&arr.max_length)
                || !(arr.min_length..=arr.max_length).contains(&strip.len())
                || arr.limits.len() > symbols.len()
                || !arr.limits.iter().all(|limit| {
                    symbols.contains(&limit.symbol_id)
                        && limit.min_separation < 4096
                        && (1..=4096).contains(&limit.max_stack)
                        && limit.max_visible <= num_rows
                })
                || !respects_limits_with_rows(strip, &arr.limits, num_rows)
            {
                return None;
            }
            let reel_count_locks: Vec<(String, u32)> = locked_counts_map
                .iter()
                .filter(|((r, _), _)| *r == arr.reel)
                .map(|((_, sym), &cnt)| (sym.clone(), cnt))
                .collect();
            let fill_symbols = if arr.fill_symbols.is_empty() {
                symbols
                    .iter()
                    .filter(|sym| !reel_count_locks.iter().any(|(locked, _)| locked == *sym))
                    .cloned()
                    .collect()
            } else {
                if !arr.fill_symbols.iter().all(|sym| symbols.contains(sym)) {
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
        let mut per_reel_counts: Vec<Vec<CountRule>> = vec![Vec::new(); num_reels];
        let mut count_keys = BTreeSet::new();
        for rule in &settings.counts {
            if arrangement_reels.contains(&rule.reel) {
                return None;
            }
            let strips = strips_opt?;
            let strip = strips.get(rule.reel)?;
            if symbols.binary_search(&rule.symbol_id).is_err()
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
            Some(spec) => Some(build_weight_space(
                spec,
                symbols,
                base_independent_weights(source)?,
            )?),
            None => None,
        };
        let feature_weights = match &settings.feature_weights {
            Some(spec) => {
                let (feat_symbols, feat_expected) = feature_independent_source(source)?;
                Some(build_weight_space(spec, feat_symbols, feat_expected)?)
            }
            None => None,
        };

        // 6. Non-line Win Rules awards (Scatter, Count, Ways, Pattern, Cluster)
        let rule_award_entries =
            base_win_rules(source).map_or_else(Vec::new, WinRules::non_line_awards);
        let rule_award_index = |rule_id: &str, count: usize| {
            rule_award_entries
                .binary_search_by(|(id, c, _)| (id.as_str(), *c).cmp(&(rule_id, count)))
                .ok()
        };
        let mut rule_award_bounds = BTreeMap::new();
        for award in &settings.rule_awards {
            let i = rule_award_index(&award.rule_id, award.count)?;
            let current = rule_award_entries[i].2.0;
            if award.min.0 == 0
                || !(award.min..=award.max).contains(&Amount(current))
                || award.increment.0 == 0
                || !current.is_multiple_of(award.increment.0)
                || rule_award_bounds.insert(i, award).is_some()
            {
                return None;
            }
        }
        let mut rule_tied = BTreeSet::new();
        let mut rule_axes_map = BTreeMap::new();
        for group in &settings.rule_award_ties {
            if group.len() < 2 {
                return None;
            }
            let mut members = Vec::new();
            for key in group {
                let i = rule_award_index(&key.rule_id, key.count)?;
                if !rule_tied.insert(i) {
                    return None;
                }
                members.push(i);
            }
            members.sort_unstable();
            if let Some(axis) =
                build_rule_award_axis(members.clone(), &rule_award_bounds, &rule_award_entries)?
            {
                rule_axes_map.insert(members[0], axis);
            }
        }
        for i in rule_award_bounds
            .keys()
            .copied()
            .filter(|i| !rule_tied.contains(i))
        {
            if let Some(axis) =
                build_rule_award_axis(vec![i], &rule_award_bounds, &rule_award_entries)?
            {
                rule_axes_map.insert(i, axis);
            }
        }
        let rule_award_axes: Vec<AwardAxis> = rule_axes_map.into_values().collect();
        let mut rule_award_to_axis = vec![None; rule_award_entries.len()];
        for (axis_idx, axis) in rule_award_axes.iter().enumerate() {
            for &entry_idx in &axis.indices {
                rule_award_to_axis[entry_idx] = Some(axis_idx);
            }
        }
        let mut rule_order = BTreeSet::new();
        for [low, high] in &settings.rule_award_order {
            let pair = (
                rule_award_index(&low.rule_id, low.count)?,
                rule_award_index(&high.rule_id, high.count)?,
            );
            if pair.0 == pair.1
                || rule_award_entries[pair.0].2 > rule_award_entries[pair.1].2
                || !rule_order.insert(pair)
            {
                return None;
            }
        }
        for (i, pair) in rule_award_entries.windows(2).enumerate() {
            if pair[0].0 == pair[1].0 && pair[0].2 <= pair[1].2 {
                rule_order.insert((i, i + 1));
            }
        }

        // 7. Grid Effects refill and opt-in Collect coin weights
        let grid_refill_weights = match &settings.grid_refill_weights {
            Some(spec) => Some(build_grid_refill_weight_space(
                spec,
                base_grid_effects(source)?,
            )?),
            None => None,
        };
        let mut grid_collect_weights = Vec::new();
        let mut collect_action_ids = BTreeSet::new();
        for spec in &settings.grid_collect_weights {
            if !collect_action_ids.insert(spec.action_id.as_str()) {
                return None;
            }
            if let Some(space) = build_grid_collect_weight_space(spec, base_grid_effects(source)?)?
            {
                grid_collect_weights.push(space);
            }
        }
        grid_collect_weights.sort_unstable_by(|a, b| a.action_id.cmp(&b.action_id));

        // 8. Opt-in Free Spins rules
        let free_spins_rules = match settings.free_spins_rules {
            Some(bounds) => build_free_spins_rule_space(bounds, free_spins_rule_baseline(source)?)?,
            None => None,
        };

        let eligible_edits = award_axes.iter().map(|a| a.indices.len()).sum::<usize>()
            + reel_counts.iter().map(|g| g.rules.len()).sum::<usize>()
            + base_weights.as_ref().map_or(0, |w| w.rules.len())
            + feature_weights.as_ref().map_or(0, |w| w.rules.len())
            + strip_arrangements.len()
            + rule_award_axes
                .iter()
                .map(|a| a.indices.len())
                .sum::<usize>()
            + grid_refill_weights.as_ref().map_or(0, |w| w.rules.len())
            + grid_collect_weights
                .iter()
                .map(|g| g.rules.len())
                .sum::<usize>()
            + free_spins_rules
                .as_ref()
                .map_or(0, FreeSpinsRuleSpace::active_count);

        Some(Self {
            source,
            support,
            patcher,
            num_rows,
            award_axes,
            award_to_axis,
            award_order: order.into_iter().collect(),
            reel_counts,
            locked_stops,
            base_weights,
            feature_weights,
            strip_arrangements,
            rule_award_entries,
            rule_award_axes,
            rule_award_to_axis,
            rule_award_order: rule_order.into_iter().collect(),
            grid_refill_weights,
            grid_collect_weights,
            free_spins_rules,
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
                    length: base_strips(self.source).expect("cyclic base strips")[a.reel].len(),
                    stops: Vec::new(),
                })
                .collect(),
            rule_awards: self
                .rule_award_axes
                .iter()
                .map(|a| Amount(a.baseline))
                .collect(),
            grid_refill_weights: self
                .grid_refill_weights
                .as_ref()
                .map_or_else(Vec::new, |w| w.rules.iter().map(|r| r.baseline).collect()),
            grid_collect_weights: self
                .grid_collect_weights
                .iter()
                .map(|g| g.rules.iter().map(|r| r.baseline).collect())
                .collect(),
            free_spins_rules: self
                .free_spins_rules
                .as_ref()
                .map(FreeSpinsRuleSpace::baseline),
        }
    }

    /// Deterministically repair a genome so it satisfies bounds, ties, award ordering,
    /// reel count sums, and positive weight sums whenever possible.
    pub fn repair(&self, genome: &mut CompactGenome, rng: &mut DeterministicRng) {
        // 1. Awards: snap to grid + bound-propagating monotone order projection.
        for (axis, amount) in self.award_axes.iter().zip(&mut genome.awards) {
            *amount = Amount(axis.snap(amount.0));
        }
        if !self.award_order.is_empty() && !self.award_axes.is_empty() {
            let mut values: Vec<u64> = base_awards(self.source)
                .iter()
                .map(|a| a.amount.0)
                .collect();
            for (axis, amount) in self.award_axes.iter().zip(&genome.awards) {
                for &idx in &axis.indices {
                    values[idx] = amount.0;
                }
            }
            repair_award_ladder(
                &mut values,
                &self.award_axes,
                &self.award_to_axis,
                &self.award_order,
            );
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

        // 4. Non-line rule awards: snap to grid + bound-propagating monotone order projection.
        for (axis, amount) in self.rule_award_axes.iter().zip(&mut genome.rule_awards) {
            *amount = Amount(axis.snap(amount.0));
        }
        if !self.rule_award_order.is_empty() && !self.rule_award_axes.is_empty() {
            let mut values: Vec<u64> = self.rule_award_entries.iter().map(|e| e.2.0).collect();
            for (axis, amount) in self.rule_award_axes.iter().zip(&genome.rule_awards) {
                for &idx in &axis.indices {
                    values[idx] = amount.0;
                }
            }
            repair_award_ladder(
                &mut values,
                &self.rule_award_axes,
                &self.rule_award_to_axis,
                &self.rule_award_order,
            );
            for (axis, amount) in self.rule_award_axes.iter().zip(&mut genome.rule_awards) {
                *amount = Amount(values[axis.indices[0]]);
            }
        }

        // 5. Grid Effects refill & Collect coin weights: clamp to [min, max] (all min >= 1).
        if let Some(space) = &self.grid_refill_weights {
            for (rule, val) in space.rules.iter().zip(&mut genome.grid_refill_weights) {
                *val = (*val).clamp(rule.min, rule.max);
            }
        }
        for (group, values) in self
            .grid_collect_weights
            .iter()
            .zip(&mut genome.grid_collect_weights)
        {
            for (rule, val) in group.rules.iter().zip(values.iter_mut()) {
                *val = (*val).clamp(rule.min, rule.max);
            }
        }

        // 6. Free Spins rule genes: clamp to [min, max] and avoid counter overflow.
        if let (Some(space), Some(rules)) = (&self.free_spins_rules, &mut genome.free_spins_rules) {
            if let (Some(a), Some(v)) = (space.initial_spins, &mut rules.initial_spins) {
                *v = (*v).clamp(a.min, a.max);
            }
            if let (Some(a), Some(v)) = (space.retrigger_spins, &mut rules.retrigger_spins) {
                *v = (*v).clamp(a.min, a.max);
            }
            if let (Some(a), Some(v)) = (space.initial_multiplier, &mut rules.initial_multiplier) {
                *v = (*v).clamp(a.min, a.max);
            }
            if let (Some(a), Some(v)) =
                (space.multiplier_increment, &mut rules.multiplier_increment)
            {
                *v = (*v).clamp(a.min, a.max);
            }
            if let Some(base_fs) = free_spins_rule_baseline(self.source) {
                let init = rules
                    .initial_multiplier
                    .unwrap_or(base_fs.initial_multiplier);
                let mut inc = rules
                    .multiplier_increment
                    .unwrap_or(base_fs.multiplier_increment);
                let steps = base_fs.mult_steps;
                if steps > 0
                    && inc
                        .checked_mul(steps)
                        .and_then(|d| init.checked_add(d))
                        .is_none()
                {
                    if let (Some(a), Some(v)) =
                        (space.multiplier_increment, &mut rules.multiplier_increment)
                    {
                        let max_inc = (u32::MAX - init) / steps;
                        *v = (*v).min(max_inc).clamp(a.min, a.max);
                        inc = *v;
                    }
                    if inc
                        .checked_mul(steps)
                        .and_then(|d| init.checked_add(d))
                        .is_none()
                        && let (Some(a), Some(v)) =
                            (space.initial_multiplier, &mut rules.initial_multiplier)
                    {
                        let max_init = u32::MAX.saturating_sub(inc.saturating_mul(steps));
                        *v = (*v).min(max_init).clamp(a.min, a.max);
                    }
                }
            }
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
                    let original = &base_strips(self.source).expect("cyclic base strips")[arr.reel];
                    let mut strip = original.clone();
                    let swaps = 1 + rng.gen_usize(3);
                    for _ in 0..swaps {
                        let _ = try_mutate_arrangement(&mut strip, arr, self.num_rows, rng);
                    }
                    strip_to_patch(original, &strip)
                })
                .collect(),
            rule_awards: self
                .rule_award_axes
                .iter()
                .map(|axis| {
                    let steps = axis.step_count();
                    let pick = rng.gen_u64(steps);
                    Amount(axis.value_at_step(pick))
                })
                .collect(),
            grid_refill_weights: self
                .grid_refill_weights
                .as_ref()
                .map_or_else(Vec::new, |space| {
                    space
                        .rules
                        .iter()
                        .map(|r| r.min + rng.gen_u32(r.max - r.min + 1))
                        .collect()
                }),
            grid_collect_weights: self
                .grid_collect_weights
                .iter()
                .map(|group| {
                    group
                        .rules
                        .iter()
                        .map(|r| r.min + rng.gen_u32(r.max - r.min + 1))
                        .collect()
                })
                .collect(),
            free_spins_rules: self.free_spins_rules.map(|space| FreeSpinsRuleGenome {
                initial_spins: space
                    .initial_spins
                    .map(|a| a.min + rng.gen_u32(a.max - a.min + 1)),
                retrigger_spins: space
                    .retrigger_spins
                    .map(|a| a.min + rng.gen_u32(a.max - a.min + 1)),
                initial_multiplier: space
                    .initial_multiplier
                    .map(|a| a.min + rng.gen_u32(a.max - a.min + 1)),
                multiplier_increment: space
                    .multiplier_increment
                    .map(|a| a.min + rng.gen_u32(a.max - a.min + 1)),
            }),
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

        let rule_awards = self
            .rule_award_axes
            .iter()
            .enumerate()
            .map(|(i, axis)| {
                let va = a.rule_awards[i].0;
                let vb = b.rule_awards[i].0;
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

        let grid_refill_weights =
            crossover_u32_vec(&a.grid_refill_weights, &b.grid_refill_weights, rng);
        let grid_collect_weights = self
            .grid_collect_weights
            .iter()
            .enumerate()
            .map(|(i, _)| {
                crossover_u32_vec(&a.grid_collect_weights[i], &b.grid_collect_weights[i], rng)
            })
            .collect();

        let free_spins_rules = match (a.free_spins_rules, b.free_spins_rules) {
            (Some(fa), Some(fb)) => Some(FreeSpinsRuleGenome {
                initial_spins: crossover_opt_u32(fa.initial_spins, fb.initial_spins, rng),
                retrigger_spins: crossover_opt_u32(fa.retrigger_spins, fb.retrigger_spins, rng),
                initial_multiplier: crossover_opt_u32(
                    fa.initial_multiplier,
                    fb.initial_multiplier,
                    rng,
                ),
                multiplier_increment: crossover_opt_u32(
                    fa.multiplier_increment,
                    fb.multiplier_increment,
                    rng,
                ),
            }),
            _ => None,
        };

        let mut child = CompactGenome {
            awards,
            reel_counts,
            base_weights,
            feature_weights,
            strip_arrangements,
            rule_awards,
            grid_refill_weights,
            grid_collect_weights,
            free_spins_rules,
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
            + self.strip_arrangements.len()
            + self.rule_award_axes.len()
            + self
                .grid_refill_weights
                .as_ref()
                .map_or(0, |w| w.rules.len())
            + self
                .grid_collect_weights
                .iter()
                .map(|g| g.rules.len())
                .sum::<usize>()
            + self
                .free_spins_rules
                .as_ref()
                .map_or(0, FreeSpinsRuleSpace::active_count);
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
                let original = &base_strips(self.source).expect("cyclic base strips")[arr.reel];
                if let Ok(mut strip) = apply_strip_patch(original, &child.strip_arrangements[i])
                    && try_mutate_arrangement(&mut strip, arr, self.num_rows, rng)
                {
                    child.strip_arrangements[i] = strip_to_patch(original, &strip);
                    mutated = true;
                }
            }
        }

        // 6. Non-line rule awards
        for (i, axis) in self.rule_award_axes.iter().enumerate() {
            if rng.gen_bool(eff_ppm) {
                child.rule_awards[i] =
                    Amount(mutate_award(axis, child.rule_awards[i].0, strength, rng));
                mutated = true;
            }
        }

        // 7. Grid Effects refill weights
        if let Some(space) = &self.grid_refill_weights {
            for (i, rule) in space.rules.iter().enumerate() {
                if rng.gen_bool(eff_ppm) {
                    child.grid_refill_weights[i] = mutate_u32_bound(
                        rule.min,
                        rule.max,
                        child.grid_refill_weights[i],
                        strength,
                        rng,
                    );
                    mutated = true;
                }
            }
        }

        // 8. Grid Effects Collect coin weights
        for (g_idx, group) in self.grid_collect_weights.iter().enumerate() {
            for (i, rule) in group.rules.iter().enumerate() {
                if rng.gen_bool(eff_ppm) {
                    child.grid_collect_weights[g_idx][i] = mutate_u32_bound(
                        rule.min,
                        rule.max,
                        child.grid_collect_weights[g_idx][i],
                        strength,
                        rng,
                    );
                    mutated = true;
                }
            }
        }

        // 9. Free Spins rules
        if let (Some(space), Some(rules)) = (&self.free_spins_rules, &mut child.free_spins_rules) {
            if let (Some(a), Some(v)) = (space.initial_spins, &mut rules.initial_spins)
                && rng.gen_bool(eff_ppm)
            {
                *v = mutate_u32_bound(a.min, a.max, *v, strength, rng);
                mutated = true;
            }
            if let (Some(a), Some(v)) = (space.retrigger_spins, &mut rules.retrigger_spins)
                && rng.gen_bool(eff_ppm)
            {
                *v = mutate_u32_bound(a.min, a.max, *v, strength, rng);
                mutated = true;
            }
            if let (Some(a), Some(v)) = (space.initial_multiplier, &mut rules.initial_multiplier)
                && rng.gen_bool(eff_ppm)
            {
                *v = mutate_u32_bound(a.min, a.max, *v, strength, rng);
                mutated = true;
            }
            if let (Some(a), Some(v)) =
                (space.multiplier_increment, &mut rules.multiplier_increment)
                && rng.gen_bool(eff_ppm)
            {
                *v = mutate_u32_bound(a.min, a.max, *v, strength, rng);
                mutated = true;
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
        let mut active_layers: Vec<u8> = Vec::with_capacity(9);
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
        if !self.rule_award_axes.is_empty() {
            active_layers.push(5);
        }
        if self
            .grid_refill_weights
            .as_ref()
            .is_some_and(|w| !w.rules.is_empty())
        {
            active_layers.push(6);
        }
        if !self.grid_collect_weights.is_empty() {
            active_layers.push(7);
        }
        if self.free_spins_rules.is_some() {
            active_layers.push(8);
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
            4 => {
                let i = rng.gen_usize(self.strip_arrangements.len());
                let arr = &self.strip_arrangements[i];
                let original = &base_strips(self.source).expect("cyclic base strips")[arr.reel];
                if let Ok(mut strip) = apply_strip_patch(original, &genome.strip_arrangements[i])
                    && try_mutate_arrangement(&mut strip, arr, self.num_rows, rng)
                {
                    genome.strip_arrangements[i] = strip_to_patch(original, &strip);
                }
            }
            5 => {
                let i = rng.gen_usize(self.rule_award_axes.len());
                genome.rule_awards[i] = Amount(mutate_award(
                    &self.rule_award_axes[i],
                    genome.rule_awards[i].0,
                    strength,
                    rng,
                ));
            }
            6 => {
                if let Some(space) = &self.grid_refill_weights {
                    let i = rng.gen_usize(space.rules.len());
                    let rule = &space.rules[i];
                    genome.grid_refill_weights[i] = mutate_u32_bound(
                        rule.min,
                        rule.max,
                        genome.grid_refill_weights[i],
                        strength,
                        rng,
                    );
                }
            }
            7 => {
                let g = rng.gen_usize(self.grid_collect_weights.len());
                let group = &self.grid_collect_weights[g];
                let i = rng.gen_usize(group.rules.len());
                let rule = &group.rules[i];
                genome.grid_collect_weights[g][i] = mutate_u32_bound(
                    rule.min,
                    rule.max,
                    genome.grid_collect_weights[g][i],
                    strength,
                    rng,
                );
            }
            _ => {
                if let (Some(space), Some(rules)) =
                    (&self.free_spins_rules, &mut genome.free_spins_rules)
                {
                    let mut fields: Vec<u8> = Vec::with_capacity(4);
                    if space.initial_spins.is_some() {
                        fields.push(0);
                    }
                    if space.retrigger_spins.is_some() {
                        fields.push(1);
                    }
                    if space.initial_multiplier.is_some() {
                        fields.push(2);
                    }
                    if space.multiplier_increment.is_some() {
                        fields.push(3);
                    }
                    if !fields.is_empty() {
                        match fields[rng.gen_usize(fields.len())] {
                            0 => {
                                if let (Some(a), Some(v)) =
                                    (space.initial_spins, &mut rules.initial_spins)
                                {
                                    *v = mutate_u32_bound(a.min, a.max, *v, strength, rng);
                                }
                            }
                            1 => {
                                if let (Some(a), Some(v)) =
                                    (space.retrigger_spins, &mut rules.retrigger_spins)
                                {
                                    *v = mutate_u32_bound(a.min, a.max, *v, strength, rng);
                                }
                            }
                            2 => {
                                if let (Some(a), Some(v)) =
                                    (space.initial_multiplier, &mut rules.initial_multiplier)
                                {
                                    *v = mutate_u32_bound(a.min, a.max, *v, strength, rng);
                                }
                            }
                            _ => {
                                if let (Some(a), Some(v)) =
                                    (space.multiplier_increment, &mut rules.multiplier_increment)
                                {
                                    *v = mutate_u32_bound(a.min, a.max, *v, strength, rng);
                                }
                            }
                        }
                    }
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
            || genome.rule_awards.len() != self.rule_award_axes.len()
            || genome.grid_refill_weights.len()
                != self
                    .grid_refill_weights
                    .as_ref()
                    .map_or(0, |w| w.rules.len())
            || genome.grid_collect_weights.len() != self.grid_collect_weights.len()
            || genome.free_spins_rules.is_some() != self.free_spins_rules.is_some()
        {
            return Err(Rejection::InvalidSnapshot);
        }

        let symbols = base_symbols(self.source);
        let awards_ref = base_awards(self.source);
        let mut edits = GeneticEdits::default();

        // 1. Awards
        let mut awards: Vec<Amount> = awards_ref.iter().map(|a| a.amount).collect();
        let mut awards_changed = false;
        for (axis, &amount) in self.award_axes.iter().zip(&genome.awards) {
            if !(axis.min..=axis.max).contains(&amount.0) || !amount.0.is_multiple_of(axis.step) {
                return Err(Rejection::AwardOrder);
            }
            for &idx in &axis.indices {
                awards[idx] = amount;
                if amount != awards_ref[idx].amount {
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
            for (&amount, award) in awards.iter().zip(awards_ref) {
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
        let mut strips: Vec<Vec<String>> =
            base_strips(self.source).map_or_else(Vec::new, <[Vec<String>]>::to_vec);
        let mut strips_changed = false;
        for (group, counts) in self.reel_counts.iter().zip(&genome.reel_counts) {
            if counts.len() != group.rules.len() {
                return Err(Rejection::ReelCountBounds);
            }
            let sum: u64 = counts.iter().map(|&c| u64::from(c)).sum();
            if sum != u64::from(group.slots) {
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
            let original = &base_strips(self.source).ok_or(Rejection::InvalidSnapshot)?[arr.reel];
            if !(arr.min_length..=arr.max_length).contains(&patch.length) {
                return Err(Rejection::ReelCountBounds);
            }
            let candidate = apply_strip_patch(original, patch)?;
            if !validate_arrangement(&candidate, original, arr, symbols, self.num_rows) {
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

        // 5. Non-line Win Rules awards
        let patched_win_rules = if !self.rule_award_axes.is_empty() {
            let mut values: Vec<Amount> = self.rule_award_entries.iter().map(|e| e.2).collect();
            let mut changed = false;
            for (axis, &amount) in self.rule_award_axes.iter().zip(&genome.rule_awards) {
                if !(axis.min..=axis.max).contains(&amount.0) || !amount.0.is_multiple_of(axis.step)
                {
                    return Err(Rejection::AwardOrder);
                }
                for &idx in &axis.indices {
                    values[idx] = amount;
                    if amount != self.rule_award_entries[idx].2 {
                        changed = true;
                    }
                }
            }
            if self
                .rule_award_order
                .iter()
                .any(|&(low, high)| values[low] > values[high])
            {
                return Err(Rejection::AwardOrder);
            }
            if changed {
                let mut updates = BTreeMap::new();
                for (&amount, (rule_id, count, baseline)) in
                    values.iter().zip(&self.rule_award_entries)
                {
                    if amount != *baseline {
                        edits.rule_awards.push(RuleAwardEdit {
                            rule_id: rule_id.clone(),
                            count: *count,
                            amount,
                        });
                        updates.insert((rule_id.clone(), *count), amount);
                    }
                }
                if let Some(comp) = self.source.composed() {
                    let next_awards: Vec<Award> = awards_ref
                        .iter()
                        .zip(&awards)
                        .map(|(a, &amount)| Award {
                            symbol_id: a.symbol_id.clone(),
                            count: a.count,
                            amount,
                        })
                        .collect();
                    Some(
                        comp.base
                            .win_rules
                            .with_patched_awards_v8(
                                &comp.base.symbols,
                                &comp.base.lines,
                                &next_awards,
                                comp.dimensions,
                                comp.layout.as_ref(),
                                &updates,
                            )
                            .map_err(|_| Rejection::InvalidSnapshot)?,
                    )
                } else {
                    let rules = self.source.win_rules().ok_or(Rejection::InvalidSnapshot)?;
                    Some(
                        rules
                            .with_patched_awards(&self.source.snapshot().definition, &updates)
                            .map_err(|_| Rejection::InvalidSnapshot)?,
                    )
                }
            } else {
                None
            }
        } else {
            None
        };

        // 6. Grid Effects refill & Collect coin weights
        let patched_grid_effects =
            if self.grid_refill_weights.is_some() || !self.grid_collect_weights.is_empty() {
                let mut refill_raw = None;
                if let Some(space) = &self.grid_refill_weights {
                    let mut raw = space.baseline.clone();
                    let mut changed = false;
                    for (rule, &value) in space.rules.iter().zip(&genome.grid_refill_weights) {
                        if !(rule.min..=rule.max).contains(&value) {
                            return Err(Rejection::InvalidSnapshot);
                        }
                        raw[rule.baseline_index].1 = value;
                        if value != rule.baseline {
                            changed = true;
                            edits.grid_refill_weights.push(WeightEdit {
                                symbol_id: rule.symbol.clone(),
                                weight: value,
                            });
                        }
                    }
                    if changed {
                        refill_raw = Some(raw);
                    }
                }
                let mut collect_updates = Vec::new();
                for (group, values) in self
                    .grid_collect_weights
                    .iter()
                    .zip(&genome.grid_collect_weights)
                {
                    if values.len() != group.rules.len() {
                        return Err(Rejection::InvalidSnapshot);
                    }
                    let mut raw = group.baseline.clone();
                    let mut changed = false;
                    for (rule, &value) in group.rules.iter().zip(values) {
                        if !(rule.min..=rule.max).contains(&value) {
                            return Err(Rejection::InvalidSnapshot);
                        }
                        raw[rule.baseline_index].1 = value;
                        if value != rule.baseline {
                            changed = true;
                            edits.grid_collect_weights.push(GridCoinWeightEdit {
                                action_id: group.action_id.clone(),
                                amount: rule.amount,
                                weight: value,
                            });
                        }
                    }
                    if changed {
                        collect_updates.push((group.action_id.clone(), raw));
                    }
                }
                if refill_raw.is_some() || !collect_updates.is_empty() {
                    if let Some(comp) = self.source.composed() {
                        let config = comp
                            .base
                            .grid_effects
                            .as_ref()
                            .ok_or(Rejection::InvalidSnapshot)?;
                        Some(
                            config
                                .with_patched_weights_v8(
                                    &comp.base.symbols,
                                    comp.dimensions,
                                    comp.layout.as_ref(),
                                    refill_raw,
                                    &collect_updates,
                                )
                                .map_err(|_| Rejection::InvalidSnapshot)?,
                        )
                    } else {
                        let config = self
                            .source
                            .grid_effects()
                            .ok_or(Rejection::InvalidSnapshot)?;
                        let active_rules = patched_win_rules
                            .as_ref()
                            .or_else(|| self.source.win_rules())
                            .ok_or(Rejection::InvalidSnapshot)?;
                        Some(
                            config
                                .with_patched_weights(
                                    &self.source.snapshot().definition,
                                    active_rules,
                                    refill_raw,
                                    &collect_updates,
                                )
                                .map_err(|_| Rejection::InvalidSnapshot)?,
                        )
                    }
                } else {
                    None
                }
            } else {
                None
            };

        // 7. Free Spins rule genes
        let (patched_free_spins, patched_composed_free_spins) = if let (Some(space), Some(values)) =
            (&self.free_spins_rules, &genome.free_spins_rules)
        {
            if values.initial_spins.is_some() != space.initial_spins.is_some()
                || values.retrigger_spins.is_some() != space.retrigger_spins.is_some()
                || values.initial_multiplier.is_some() != space.initial_multiplier.is_some()
                || values.multiplier_increment.is_some() != space.multiplier_increment.is_some()
            {
                return Err(Rejection::InvalidSnapshot);
            }
            let mut fs_edit = FreeSpinsRuleGenome::default();
            if let (Some(a), Some(v)) = (space.initial_spins, values.initial_spins) {
                if !(a.min..=a.max).contains(&v) {
                    return Err(Rejection::InvalidSnapshot);
                }
                if v != a.baseline {
                    fs_edit.initial_spins = Some(v);
                }
            }
            if let (Some(a), Some(v)) = (space.retrigger_spins, values.retrigger_spins) {
                if !(a.min..=a.max).contains(&v) {
                    return Err(Rejection::InvalidSnapshot);
                }
                if v != a.baseline {
                    fs_edit.retrigger_spins = Some(v);
                }
            }
            if let (Some(a), Some(v)) = (space.initial_multiplier, values.initial_multiplier) {
                if !(a.min..=a.max).contains(&v) {
                    return Err(Rejection::InvalidSnapshot);
                }
                if v != a.baseline {
                    fs_edit.initial_multiplier = Some(v);
                }
            }
            if let (Some(a), Some(v)) = (space.multiplier_increment, values.multiplier_increment) {
                if !(a.min..=a.max).contains(&v) {
                    return Err(Rejection::InvalidSnapshot);
                }
                if v != a.baseline {
                    fs_edit.multiplier_increment = Some(v);
                }
            }
            if !fs_edit.is_empty() {
                edits.free_spins_rules = Some(fs_edit);
                if self.source.composed().is_some() {
                    (None, Some(fs_edit))
                } else {
                    let base_cfg = &self
                        .source
                        .free_spins()
                        .ok_or(Rejection::InvalidSnapshot)?
                        .config;
                    let mut next = base_cfg.clone();
                    if let Some(v) = fs_edit.initial_spins {
                        next.initial_spins = v;
                    }
                    if let Some(v) = fs_edit.retrigger_spins {
                        next.retrigger_spins = v;
                    }
                    if let Some(v) = fs_edit.initial_multiplier {
                        next.initial_multiplier = v;
                    }
                    if let Some(v) = fs_edit.multiplier_increment {
                        next.multiplier_increment = v;
                    }
                    (Some(next), None)
                }
            } else {
                (None, None)
            }
        } else {
            (None, None)
        };

        let snapshot = self.patcher.materialize(
            self.source,
            &MaterializePatch {
                base_strips: strips_changed.then_some(strips.as_slice()),
                base_weights: base_weights_norm
                    .as_deref()
                    .filter(|_| !edits.base_weights.is_empty()),
                feature_weights: feature_weights_norm
                    .as_deref()
                    .filter(|_| !edits.feature_weights.is_empty()),
                awards: awards_changed.then_some(&awards),
                win_rules: patched_win_rules.as_ref(),
                grid_effects: patched_grid_effects.as_ref(),
                free_spins_config: patched_free_spins.as_ref(),
                composed_free_spins_rules: patched_composed_free_spins,
            },
        )?;
        Ok((snapshot, edits))
    }
}

type MaterializedWeights = (Vec<(String, u32)>, Vec<WeightEdit>);

/// Propagate feasible lower/upper bounds across ordering edges (including locked
/// awards and tied groups), clamp into feasible bounds, and project monotonically
/// without oscillation.
fn repair_award_ladder(
    values: &mut [u64],
    axes: &[AwardAxis],
    to_axis: &[Option<usize>],
    order: &[(usize, usize)],
) {
    let n = values.len();
    let mut lower = vec![0_u64; n];
    let mut upper = vec![u64::MAX; n];
    for i in 0..n {
        if let Some(ax) = to_axis[i] {
            lower[i] = axes[ax].ceil_grid(axes[ax].min);
            upper[i] = axes[ax].floor_grid(axes[ax].max);
        } else {
            lower[i] = values[i];
            upper[i] = values[i];
        }
    }
    let max_passes = (axes.len() + 2).min(64);
    for _ in 0..max_passes {
        let mut changed = false;
        for &(low, high) in order {
            if upper[low] > upper[high]
                && let Some(ax) = to_axis[low]
            {
                let cap = axes[ax].floor_grid(upper[high]);
                let next_u = upper[low].min(cap);
                if next_u < upper[low] {
                    for &idx in &axes[ax].indices {
                        upper[idx] = next_u;
                    }
                    changed = true;
                }
            }
            if lower[high] < lower[low]
                && let Some(ax) = to_axis[high]
            {
                let floor = axes[ax].ceil_grid(lower[low]);
                let next_l = lower[high].max(floor);
                if next_l > lower[high] {
                    for &idx in &axes[ax].indices {
                        lower[idx] = next_l;
                    }
                    changed = true;
                }
            }
        }
        if !changed {
            break;
        }
    }
    for axis in axes {
        let rep = axis.indices[0];
        let lo = lower[rep];
        let hi = upper[rep].max(lo);
        let clamped = axis.snap(values[rep].clamp(lo, hi));
        let final_val = if clamped < lo {
            axis.ceil_grid(lo)
        } else if clamped > hi {
            axis.floor_grid(hi)
        } else {
            clamped
        };
        for &idx in &axis.indices {
            values[idx] = final_val;
        }
    }
    // Monotone lifting pass: because values[low] <= upper[low] <= upper[high],
    // lifting high to ceil_grid(values[low]) never exceeds upper[high] and converges.
    for _ in 0..max_passes {
        let mut changed = false;
        for &(low, high) in order {
            if values[low] > values[high] {
                if let Some(ax) = to_axis[high] {
                    let lifted = axes[ax].ceil_grid(values[low]).min(upper[high]);
                    if lifted > values[high] {
                        for &idx in &axes[ax].indices {
                            values[idx] = lifted;
                        }
                        changed = true;
                    }
                }
                if values[low] > values[high]
                    && let Some(ax) = to_axis[low]
                {
                    let lowered = axes[ax].floor_grid(values[high]).max(lower[low]);
                    if lowered < values[low] {
                        for &idx in &axes[ax].indices {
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
}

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

fn crossover_opt_u32(a: Option<u32>, b: Option<u32>, rng: &mut DeterministicRng) -> Option<u32> {
    match (a, b) {
        (Some(va), Some(vb)) => Some(match rng.gen_u32(3) {
            0 => va,
            1 => vb,
            _ => va.midpoint(vb),
        }),
        _ => None,
    }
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
    num_rows: usize,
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
        && respects_limits_with_rows(candidate, &arr.limits, num_rows)
}

fn try_mutate_arrangement(
    strip: &mut Vec<String>,
    arr: &ArrangementGeneSpace,
    num_rows: usize,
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
            if respects_limits_with_rows(strip, &arr.limits, num_rows) {
                return true;
            }
            strip.pop();
        } else if can_shrink {
            let removed = strip.pop().expect("non-empty strip");
            if respects_limits_with_rows(strip, &arr.limits, num_rows) {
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
        if respects_limits_with_rows(strip, &arr.limits, num_rows) {
            return true;
        }
        strip.swap(a, b);
    }
    false
}
