use emotiona_contract::{composed::GridDimensions, win_rules::Kind};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct StudioSummary {
    reels: usize,
    rows: usize,
    win_model: WinModel,
    #[serde(skip_serializing_if = "Option::is_none")]
    feature: Option<Feature>,
    target_rtp: Option<f64>,
    generated: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DraftDefinition<'a> {
    #[serde(default)]
    dimensions: GridDimensions,
    win_rules: Option<Rules>,
    #[serde(default)]
    features: Vec<FeatureConfig>,
    #[serde(borrow)]
    grid_effects: Option<&'a serde_json::value::RawValue>,
    #[serde(borrow)]
    wager_mode: Option<Wager<'a>>,
}

#[derive(Deserialize)]
struct Wager<'a> {
    id: &'a str,
    cost: &'a str,
}

#[derive(Deserialize)]
struct Rules {
    rules: Vec<Rule>,
}

#[derive(Deserialize)]
struct Rule {
    kind: Kind,
}

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum WinModel {
    Lines,
    Ways,
    Clusters,
    Patterns,
    Counts,
    Mixed,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Feature {
    FreeSpins,
    HoldSpin,
    Cascades,
    Mixed,
    #[serde(other)]
    Other,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FeatureConfig {
    mode_id: Feature,
}

fn common<T: Copy + PartialEq>(values: impl IntoIterator<Item = T>, mixed: T) -> Option<T> {
    let mut values = values.into_iter();
    let first = values.next()?;
    Some(if values.all(|value| value == first) {
        first
    } else {
        mixed
    })
}

impl StudioSummary {
    pub(super) fn read(definition: &str, editor: Option<&str>, generated: bool) -> Option<Self> {
        let draft: DraftDefinition<'_> = serde_json::from_str(definition).ok()?;
        draft.dimensions.validate().ok()?;
        // Scatter triggers can accompany any payout model.
        let win_model = draft
            .win_rules
            .as_ref()
            .map(|rules| {
                common(
                    rules.rules.iter().filter_map(|rule| match rule.kind {
                        Kind::Line => Some(WinModel::Lines),
                        Kind::Ways => Some(WinModel::Ways),
                        Kind::Cluster => Some(WinModel::Clusters),
                        Kind::Pattern => Some(WinModel::Patterns),
                        Kind::Count => Some(WinModel::Counts),
                        Kind::Scatter => None,
                    }),
                    WinModel::Mixed,
                )
                .unwrap_or(WinModel::Counts)
            })
            .unwrap_or(WinModel::Lines);
        let cascades = draft
            .grid_effects
            .and_then(|raw| serde_json::from_str::<GridEffects>(raw.get()).ok())
            .is_some_and(|effects| effects.repeat == "cascade");
        let feature = common(
            draft
                .features
                .iter()
                .filter_map(|entry| match entry.mode_id {
                    Feature::Other => None,
                    feature => Some(feature),
                })
                .chain(cascades.then_some(Feature::Cascades)),
            Feature::Mixed,
        );
        Some(Self {
            reels: draft.dimensions.reels,
            rows: draft.dimensions.rows,
            win_model,
            feature,
            target_rtp: editor.and_then(|editor| target_rtp(editor, draft.wager_mode)),
            generated,
        })
    }
}

#[derive(Deserialize)]
struct GridEffects<'a> {
    repeat: &'a str,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Editor {
    targets: Option<Mix>,
    #[serde(default)]
    wager_targets: HashMap<String, Mix>,
}

#[derive(Deserialize)]
struct Mix {
    zero: Bucket,
    ranges: Vec<Range>,
}

#[derive(Deserialize)]
struct Bucket {
    share: Share,
}

#[derive(Deserialize)]
struct Range {
    share: Share,
    lower: Integer,
    upper: Integer,
    exacts: Vec<Exact>,
    remainder: Remainder,
}

#[derive(Deserialize)]
struct Exact {
    share: Share,
    payout: Integer,
}

#[derive(Deserialize)]
struct Remainder {
    share: Share,
    mean: Option<Ratio>,
}

#[derive(Deserialize)]
struct Integer {
    integer: String,
}

#[derive(Deserialize)]
struct Ratio {
    numerator: Integer,
    denominator: Integer,
}

impl Ratio {
    fn value(&self) -> Option<f64> {
        let numerator = self.numerator.integer.parse::<f64>().ok()?;
        let denominator = self.denominator.integer.parse::<f64>().ok()?;
        let ratio = numerator / denominator;
        (numerator.is_finite()
            && denominator.is_finite()
            && denominator > 0.0
            && ratio.is_finite()
            && ratio >= 0.0)
            .then_some(ratio)
    }
}

#[derive(Deserialize)]
struct Share {
    kind: ShareKind,
    value: Ratio,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum ShareKind {
    Locked,
    Flexible,
}

const WAGER_UNITS: f64 = 1_000_000.0;

// Flatten each budget to its contribution to the display-only expected return.
// A positive share without a resolved mean leaves the target unknown.
fn expectation<'a>(items: impl IntoIterator<Item = (Option<f64>, &'a Share)>) -> Option<f64> {
    let (mut locked, mut flexible) = (0.0, 0.0);
    let (mut locked_value, mut flexible_value) = (0.0, 0.0);
    let mut unknown_flexible = false;
    for (mean, share) in items {
        let weight = share.value.value()?;
        if weight > 1.0 {
            return None;
        }
        if weight == 0.0 {
            continue;
        }
        match share.kind {
            ShareKind::Locked => {
                locked += weight;
                locked_value += weight * mean?;
            }
            ShareKind::Flexible => {
                flexible += weight;
                flexible_value += weight * mean.unwrap_or_default();
                unknown_flexible |= mean.is_none();
            }
        }
    }
    let residual = 1.0 - locked;
    // Decimal share inputs are exact in Studio. Tolerate accumulation error
    // around a fully allocated budget at this display boundary.
    if residual.abs() <= 1e-12 {
        Some(locked_value)
    } else if residual > 0.0 && flexible > 0.0 && !unknown_flexible {
        Some(locked_value + residual * flexible_value / flexible)
    } else {
        None
    }
}

impl Range {
    fn mean(&self, last: bool) -> Option<f64> {
        let first = self.lower.integer.parse::<u64>().ok()?;
        let upper = self.upper.integer.parse::<u64>().ok()?;
        let last = if last { upper } else { upper.checked_sub(1)? };
        let keys = self
            .exacts
            .iter()
            .map(|exact| exact.payout.integer.parse::<u64>().ok())
            .collect::<Option<HashSet<_>>>()?;
        if first > last
            || keys.len() != self.exacts.len()
            || keys.iter().any(|key| *key < first || *key > last)
        {
            return None;
        }
        let remaining = (first..=last).find(|key| !keys.contains(key));
        let exacts = self.exacts.iter().map(|exact| {
            (
                exact
                    .payout
                    .integer
                    .parse::<u64>()
                    .ok()
                    .map(|payout| payout as f64 / WAGER_UNITS),
                &exact.share,
            )
        });
        let Some(first_remaining) = remaining else {
            if matches!(self.remainder.share.kind, ShareKind::Locked)
                && self.remainder.share.value.value()? > 0.0
            {
                return None;
            }
            return expectation(exacts);
        };
        let last_remaining = (first_remaining..=last)
            .rev()
            .find(|key| !keys.contains(key))?;
        let fallback_mean =
            (first_remaining == last_remaining).then_some(first_remaining as f64 / WAGER_UNITS);
        let mean = match &self.remainder.mean {
            Some(mean) => {
                let mean = mean.value()?;
                if mean < first_remaining as f64 / WAGER_UNITS
                    || mean > last_remaining as f64 / WAGER_UNITS
                {
                    return None;
                }
                Some(mean)
            }
            None => fallback_mean,
        };
        expectation(exacts.chain([(mean, &self.remainder.share)]))
    }
}

fn target_rtp(editor: &str, wager: Option<Wager<'_>>) -> Option<f64> {
    let editor: Editor = serde_json::from_str(editor).ok()?;
    let (mix, wager) = match wager {
        Some(wager) => (
            editor.wager_targets.get(wager.id)?,
            wager.cost.parse::<u64>().ok()? as f64,
        ),
        None => (editor.targets.as_ref()?, WAGER_UNITS),
    };
    let means = mix
        .ranges
        .iter()
        .enumerate()
        .map(|(index, range)| (range.mean(index + 1 == mix.ranges.len()), &range.share));
    let result =
        expectation([(Some(0.0), &mix.zero.share)].into_iter().chain(means))? * WAGER_UNITS / wager;
    (result.is_finite() && result >= 0.0).then_some(result)
}
