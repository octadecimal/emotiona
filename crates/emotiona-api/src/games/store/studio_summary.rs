use super::{Result, StoreError};
use crate::games::protocol::{Scope, StudioSummaryRef};
use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{One, Signed, ToPrimitive, Zero};
use rusqlite::{OptionalExtension as _, Row, Transaction};
use serde_json::value::RawValue;

#[derive(Serialize)]
pub(in crate::games) struct Batch {
    games: Vec<SummaryEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SummaryEntry {
    #[serde(flatten)]
    game: StudioSummaryRef,
    studio_summary: StudioSummary,
}

pub(super) fn batch(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    scope: Scope,
    games: Vec<StudioSummaryRef>,
) -> Result<Batch> {
    let archived = match scope {
        Scope::Owned => false,
        Scope::Archived => true,
        Scope::Public => return Err(StoreError::Invalid),
    };
    // Probe only the requested page's IDs. Scope, owner, and the list row's
    // revision and edit time must still agree before reading the draft.
    let mut read = tx.prepare_cached(
        "SELECT d.definition, e.source, EXISTS (
             SELECT 1 FROM generation_jobs j
             JOIN generation_runs r ON r.owner = j.owner AND r.job_id = j.id
             JOIN generation_artifacts i ON i.owner = j.owner AND i.job_id = j.id AND i.kind = 'input'
             JOIN generation_artifacts o ON o.owner = j.owner AND o.job_id = j.id AND o.kind = 'result'
             LEFT JOIN generation_bookmarks b ON b.owner = j.owner AND b.job_id = j.id
             WHERE j.owner = g.owner_id AND j.game_id = g.id AND j.ephemeral = 0 AND j.purged = 0
               AND j.driver = 'lines-generation-v1'
               AND j.cursor > 0 AND j.cursor <= j.seed_count
               AND (j.state = 'succeeded'
                    OR (j.state = 'failed' AND j.failure IN ('seed_budget', 'retained_outcomes')))
               AND ((j.expires_at > ?6 AND i.expires_at > ?6 AND o.expires_at > ?6)
                    OR b.job_id IS NOT NULL)
         )
         FROM workspace_games g
         JOIN workspace_versioned_drafts d ON d.game_id = g.id
         LEFT JOIN workspace_draft_editor e ON e.game_id = d.game_id
         WHERE g.id = ?1 AND g.owner_id = ?2 AND (g.archived_at IS NOT NULL) = ?3
           AND g.content_revision = ?4 AND g.saved_at = ?5",
    )?;
    let mut entries = Vec::with_capacity(games.len());
    for game in games {
        let details = read
            .query_row(
                (
                    &game.game_id,
                    member,
                    archived,
                    game.content_revision,
                    game.saved_at,
                    now,
                ),
                |row| {
                    Ok(StudioSummary::read(
                        row_text(row, 0)?.unwrap_or_default(),
                        row_text(row, 1)?,
                        row.get(2)?,
                    ))
                },
            )
            .optional()?
            .flatten();
        if let Some(studio_summary) = details {
            entries.push(SummaryEntry {
                game,
                studio_summary,
            });
        }
    }
    Ok(Batch { games: entries })
}

fn row_text<'a>(row: &'a Row<'_>, column: usize) -> rusqlite::Result<Option<&'a str>> {
    let value = row.get_ref(column)?;
    value.as_str_or_null().map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(column, value.data_type(), Box::new(error))
    })
}

use emotiona_contract::{Amount, composed::GridDimensions, win_rules::Kind};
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
    cost: Amount,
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
struct Editor<'a> {
    #[serde(borrow, default, deserialize_with = "present_value")]
    targets: Option<&'a RawValue>,
    #[serde(borrow, default)]
    wager_targets: HashMap<String, &'a RawValue>,
}

// An absent target uses Studio's starter mix. A stored null is invalid.
fn present_value<'de, D, T>(deserializer: D) -> std::result::Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}

#[derive(Deserialize)]
struct Mix {
    cap: Integer,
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
    #[serde(default, deserialize_with = "present_value")]
    mean: Option<Ratio>,
}

#[derive(Deserialize)]
struct Integer {
    integer: String,
}

impl Integer {
    fn digits(&self) -> Option<&str> {
        let digits = self.integer.strip_prefix('-').unwrap_or(&self.integer);
        (!digits.is_empty() && digits.len() <= 1024 && digits.bytes().all(|b| b.is_ascii_digit()))
            .then_some(digits)
    }

    fn payout(&self) -> Option<u64> {
        let digits = self.digits()?;
        let value = digits.parse().ok()?;
        (value == 0 || !self.integer.starts_with('-')).then_some(value)
    }

    fn big(&self) -> Option<BigInt> {
        self.digits()?;
        self.integer.parse().ok()
    }
}

#[derive(Deserialize)]
struct Ratio {
    numerator: Integer,
    denominator: Integer,
}

impl Ratio {
    fn value(&self) -> Option<BigRational> {
        let numerator = self.numerator.big()?;
        let denominator = self.denominator.big()?;
        (!numerator.is_negative() && denominator.is_positive())
            .then(|| BigRational::new(numerator, denominator))
    }
}

#[derive(Deserialize)]
struct Share {
    kind: ShareKind,
    value: Ratio,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum ShareKind {
    Locked,
    Flexible,
}

type Contribution = (Option<BigRational>, ShareKind, BigRational);

impl Share {
    fn weighted(&self, mean: Option<BigRational>) -> Option<Contribution> {
        let share = self.value.value()?;
        (share <= BigRational::one()).then_some((mean, self.kind, share))
    }
}

const WAGER_UNITS: u64 = 1_000_000;
const DEFAULT_CAP: u64 = 5_000 * WAGER_UNITS;
const DEFAULT_RTP_PERCENT: u64 = 96;

// The editor accepts integers of up to 1024 decimal digits. Bound intermediate
// growth when a draft combines many independent large denominators.
fn bounded(value: BigRational) -> Option<BigRational> {
    const MAX_BITS: u64 = 65_536;
    (value.numer().bits().max(value.denom().bits()) <= MAX_BITS).then_some(value)
}

fn ratio(numerator: u64, denominator: u64) -> BigRational {
    BigRational::new(numerator.into(), denominator.into())
}

// Invalid budgets return None. Valid budgets with a missing mean or
// unallocated probability return Some(None), which a zero parent share can omit.
fn expectation(items: impl IntoIterator<Item = Contribution>) -> Option<Option<BigRational>> {
    let mut locked = BigRational::zero();
    let mut flexible = BigRational::zero();
    let mut locked_value = BigRational::zero();
    let mut flexible_value = BigRational::zero();
    let (mut unknown_locked, mut unknown_flexible) = (false, false);
    let one = BigRational::one();
    for (mean, kind, weight) in items {
        if weight.is_zero() {
            continue;
        }
        let (total, value, unknown) = match kind {
            ShareKind::Locked => (&mut locked, &mut locked_value, &mut unknown_locked),
            ShareKind::Flexible => (&mut flexible, &mut flexible_value, &mut unknown_flexible),
        };
        *total = bounded(&*total + &weight)?;
        if let Some(mean) = mean {
            *value = bounded(&*value + weight * mean)?;
        } else {
            *unknown = true;
        }
    }
    if locked > one {
        return None;
    }
    let residual = one - locked;
    if unknown_locked {
        Some(None)
    } else if residual.is_zero() {
        Some(Some(locked_value))
    } else if flexible.is_zero() || unknown_flexible {
        Some(None)
    } else {
        Some(Some(bounded(
            locked_value + residual * flexible_value / flexible,
        )?))
    }
}

impl Range {
    fn contribution(&self, first: u64, last: u64) -> Option<Contribution> {
        let mut keys = HashSet::with_capacity(self.exacts.len());
        let mut items = Vec::with_capacity(self.exacts.len() + 1);
        for exact in &self.exacts {
            let payout = exact.payout.payout()?;
            if payout < first || payout > last || !keys.insert(payout) {
                return None;
            }
            items.push(exact.share.weighted(Some(ratio(payout, WAGER_UNITS)))?);
        }
        let supplied = self.remainder.mean.as_ref().map(Ratio::value);
        let mean = if let Some(first_remaining) = (first..=last).find(|key| !keys.contains(key)) {
            let last_remaining = (first_remaining..=last)
                .rev()
                .find(|key| !keys.contains(key))?;
            let lower = ratio(first_remaining, WAGER_UNITS);
            let upper = ratio(last_remaining, WAGER_UNITS);
            match supplied {
                Some(value) => {
                    let value = value?;
                    if value < lower || value > upper {
                        return None;
                    }
                    Some(value)
                }
                None if first_remaining == last_remaining => Some(lower),
                None => None,
            }
        } else {
            // Even an unused remainder must be valid. Flexible weight in a
            // fully carved-out range contributes zero effective probability.
            let (_, kind, share) = self.remainder.share.weighted(None)?;
            if supplied.is_some() || (kind == ShareKind::Locked && !share.is_zero()) {
                return None;
            }
            return self.share.weighted(expectation(items)?);
        };
        items.push(self.remainder.share.weighted(mean)?);
        self.share.weighted(expectation(items)?)
    }
}

impl Mix {
    fn return_and_cap(&self) -> Option<(BigRational, u64)> {
        let cap = self.cap.payout()?;
        if self.zero.share.kind != ShareKind::Locked || (cap > 0 && self.ranges.is_empty()) {
            return None;
        }
        let mut items = Vec::with_capacity(self.ranges.len() + 1);
        items.push(self.zero.share.weighted(Some(BigRational::zero()))?);
        let mut next = 1;
        for (index, range) in self.ranges.iter().enumerate() {
            let first = range.lower.payout()?;
            let upper = range.upper.payout()?;
            let final_range = index + 1 == self.ranges.len();
            if first != next
                || upper < first
                || (final_range && upper != cap)
                || (!final_range && upper == first)
            {
                return None;
            }
            let last = if final_range { upper } else { upper - 1 };
            items.push(range.contribution(first, last)?);
            next = upper;
        }
        Some((expectation(items)??, cap))
    }
}

fn default_wager_feasible(cap: u64, wager: u64) -> bool {
    // Studio's medium default uses 35% hits. The buy-bonus builder tries
    // 95%, 98%, then 100% as the cap tightens. The constructed anchors bracket
    // the required mean whenever the cap reaches it. Natural-limit bypasses
    // the preliminary cap check, but checkedMix still requires the same exact
    // total and the highest anchor is still the cap.
    let hit_percent = if wager >= 5 * WAGER_UNITS { 100 } else { 35 };
    u128::from(cap) * hit_percent >= u128::from(wager) * u128::from(DEFAULT_RTP_PERCENT)
}

fn target_rtp(editor: &str, wager: Option<Wager<'_>>) -> Option<f64> {
    let editor: Editor<'_> = serde_json::from_str(editor).ok()?;
    let default = ratio(DEFAULT_RTP_PERCENT, 100);
    let (base_return, cap) = match editor.targets {
        Some(raw) => serde_json::from_str::<Mix>(raw.get())
            .ok()?
            .return_and_cap()?,
        None => (default.clone(), DEFAULT_CAP),
    };
    let result = match wager {
        Some(wager) => {
            let Amount(cost) = wager.cost;
            if !(WAGER_UNITS..=10_000 * WAGER_UNITS).contains(&cost) {
                return None;
            }
            let scale = ratio(WAGER_UNITS, cost);
            if let Some(raw) = editor.wager_targets.get(wager.id) {
                serde_json::from_str::<Mix>(raw.get())
                    .ok()?
                    .return_and_cap()?
                    .0
                    * scale
            } else if default_wager_feasible(cap, cost) {
                default
            } else {
                base_return * scale
            }
        }
        None => base_return,
    };
    result.to_f64().filter(|value| value.is_finite())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn share(kind: &str, numerator: &str, denominator: &str) -> Value {
        json!({
            "kind": kind,
            "value": {"numerator": {"integer": numerator}, "denominator": {"integer": denominator}}
        })
    }

    fn mix(cap: u64, payout: u64) -> Value {
        json!({
            "cap": {"integer": cap.to_string()},
            "zero": {"share": share("locked", "1", "2")},
            "ranges": [{
                "lower": {"integer": "1"}, "upper": {"integer": cap.to_string()},
                "share": share("flexible", "1", "1"),
                "exacts": [{"payout": {"integer": payout.to_string()}, "share": share("locked", "1", "1")}],
                "remainder": {"share": share("flexible", "1", "1")}
            }]
        })
    }

    #[test]
    fn target_uses_the_active_custom_default_or_fallback_mix_at_its_wager() {
        let ante = || {
            Some(Wager {
                id: "ante-bet",
                cost: Amount(1_250_000),
            })
        };
        let buy = || {
            Some(Wager {
                id: "buy-bonus",
                cost: Amount(100_000_000),
            })
        };
        let rtp = |editor: Value, wager| target_rtp(&editor.to_string(), wager);
        let capped = mix(2_000_000, 1_500_000);
        assert_eq!(rtp(json!({"targets": capped}), None), Some(0.75));
        assert_eq!(rtp(json!({"targets": capped}), ante()), Some(0.60));
        assert_eq!(
            rtp(json!({"targets": mix(4_000_000, 1_500_000)}), ante()),
            Some(0.96)
        );
        assert_eq!(
            rtp(
                json!({
                    "targets": capped,
                    "wagerTargets": {"ante-bet": mix(2_000_000, 2_000_000)}
                }),
                ante()
            ),
            Some(0.80)
        );
        assert_eq!(
            rtp(json!({"targets": mix(97_000_000, 1_500_000)}), buy()),
            Some(0.96)
        );
        assert_eq!(
            rtp(json!({"targets": mix(95_999_999, 1_500_000)}), buy()),
            Some(0.0075)
        );
        assert_eq!(rtp(json!({}), ante()), Some(0.96));
        assert_eq!(rtp(json!({"targets": null}), ante()), None);

        let mut unresolved = mix(4_000_000, 1_500_000);
        unresolved["ranges"][0]["exacts"] = json!([]);
        assert_eq!(rtp(json!({"targets": unresolved}), None), None);
        assert_eq!(rtp(json!({"targets": unresolved}), ante()), None);
    }

    #[test]
    fn target_requires_exact_partitions_and_valid_shares_even_with_zero_effective_weight() {
        let read = |value| target_rtp(&json!({"targets": value}).to_string(), None);
        let valid = mix(2_000_000, 1_500_000);
        for (path, bad) in [
            ("/ranges/0/lower", json!({"integer":"2"})),
            ("/ranges/0/upper", json!({"integer":"2000001"})),
            ("/ranges/0/exacts/0/payout", json!({"integer":"0"})),
            ("/ranges/0/remainder/share", share("flexible", "2", "1")),
            ("/ranges/0/remainder/share", share("flexible", "1e2", "100")),
        ] {
            let mut invalid = valid.clone();
            *invalid
                .pointer_mut(path)
                .unwrap_or_else(|| panic!("{path}")) = bad;
            assert_eq!(read(invalid), None, "{path}");
        }
        let mut duplicate = valid.clone();
        duplicate["ranges"][0]["exacts"] = json!([
            valid["ranges"][0]["exacts"][0],
            valid["ranges"][0]["exacts"][0]
        ]);
        assert_eq!(read(duplicate), None);
        let mut overlocked = valid.clone();
        overlocked["ranges"][0]["remainder"]["share"] = share("locked", "1", "1000");
        assert_eq!(read(overlocked), None);
        let mut null_mean = valid.clone();
        null_mean["ranges"][0]["remainder"]["mean"] = Value::Null;
        assert_eq!(read(null_mean), None);

        let mut fully_exact = mix(1, 1);
        assert_eq!(read(fully_exact.clone()), Some(0.0000005));
        fully_exact["ranges"][0]["remainder"]["mean"] =
            json!({"numerator":{"integer":"1"},"denominator":{"integer":"1000000"}});
        assert_eq!(read(fully_exact), None);

        let mut big = valid;
        let zeros = "0".repeat(309);
        big["zero"]["share"] = share("locked", &format!("1{zeros}1"), &format!("2{zeros}1"));
        assert_eq!(read(big.clone()), Some(0.75));
        big["zero"]["share"] = share("locked", &"1".repeat(1025), "2");
        assert_eq!(read(big), None);
    }
}
