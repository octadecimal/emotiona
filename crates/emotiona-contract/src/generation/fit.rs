use super::{
    Bucket, Discovery, Error, Generation, Outcome,
    discovery::revealed_columns,
    pool::{FULL_SHARE, share},
};
use crate::{
    Amount,
    feasibility::Share,
    round::{GeneratedRound, Payload, play_resolved_round_with_event_budget},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

mod solver;

pub const FIT_UNITS: u32 = 1_000_000;
const REFERENCE_ROUNDS: u32 = 1024;
const MIN_REFERENCE_MATCHES: u32 = 32;
const REFERENCE_LEDGER_BYTES: usize = 512 * 1024;
const MINIMA_LIMIT: usize = 16;

pub type DiversityFits = BTreeMap<Amount, DiversityFit>;

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiversityFit {
    pub preferences: FitPreferences,
    /// Share units within the automatic residual, indexed by retained ordinal.
    pub units: BTreeMap<u32, u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FitPreferences {
    pub priorities: BTreeMap<Family, u8>,
    /// Mandatory exact-payout shares in basis points, by experience fingerprint.
    pub experience_minima: BTreeMap<String, u16>,
}

impl FitPreferences {
    fn normalized(&self) -> Self {
        let mut normalized = self.clone();
        normalized.priorities.retain(|_, value| *value != 0);
        normalized
    }

    fn validate(&self) -> Result<(), Error> {
        if self
            .priorities
            .values()
            .any(|&value| !(1..=5).contains(&value))
            || self.priorities.is_empty()
            || self.experience_minima.len() > MINIMA_LIMIT
            || self
                .experience_minima
                .values()
                .any(|&value| value == 0 || u64::from(value) > FULL_SHARE)
        {
            return Err(Error::InvalidDiversityFit(
                "Use priorities from 0 to 5 and at most 16 positive experience minima.",
            ));
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Family {
    Symbols,
    Stacks,
    Multiline,
    LosingGrids,
    Features,
    Patterns,
    Experiences,
}

#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
struct Metric(Family, String);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub attempted: u32,
    pub completed: u32,
    pub evaluator_unclassified: u32,
    pub ledger_truncated: u32,
    pub retained_truncated: u32,
    pub unallocatable: u32,
    pub matching: u32,
    pub rows: Vec<Residual>,
    pub experiences: Vec<Experience>,
    pub repetition: Repetition,
    pub minimum_matches: u32,
    pub fit_block: Option<FitBlock>,
    pub fit_diagnostics: Option<FitDiagnostics>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum FitBlock {
    IncompleteReference,
    RetainedReplayLimit,
    SparseReference,
    NoAutomaticMass,
}

impl FitBlock {
    fn message(self) -> &'static str {
        match self {
            Self::IncompleteReference => {
                "Some natural draws could not complete replay. Their composition is unknown."
            }
            Self::RetainedReplayLimit => "Some retained rounds exceed the comparison replay limit.",
            Self::SparseReference => {
                "Fitting needs at least 32 natural draws matching this payout."
            }
            Self::NoAutomaticMass => {
                "All of this payout's weight is pinned. Leave unpinned share to fit."
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum FitStop {
    NoImprovingTransfer,
    TransferBudget,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FitDiagnostics {
    pub transfers: u32,
    pub transfer_budget: u32,
    pub stop: FitStop,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Residual {
    pub family: Family,
    pub label: String,
    pub observed: u32,
    pub current_ppm: u32,
    pub fitted_ppm: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Experience {
    pub id: String,
    pub example: u32,
    pub seeds: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Repetition {
    pub observed_ppm: Option<u32>,
    pub current_ppm: u32,
    pub fitted_ppm: Option<u32>,
}

impl Generation<'_> {
    /// Compare a fixed-size independent natural sample with one frozen payout.
    /// No target allocations or retention filters select the sample. Matching
    /// is applied only after the evaluator completes the entire credited round.
    pub fn compare_diversity(
        &self,
        discovery: &Discovery,
        payout: Amount,
        preferences: Option<&FitPreferences>,
    ) -> Result<(Comparison, Option<DiversityFit>), Error> {
        let preferences = preferences.map(FitPreferences::normalized);
        if let Some(preferences) = &preferences {
            preferences.validate()?;
        }
        let pool = self.build_pool(discovery)?;
        let bucket = pool
            .buckets()
            .iter()
            .find(|bucket| bucket.payout == payout)
            .filter(|bucket| !bucket.outcomes.is_empty())
            .ok_or(Error::InvalidDiversityFit(
                "Choose an exact payout with retained seeds.",
            ))?;
        let mut reference = BTreeMap::new();
        let mut completed = 0;
        let mut matching = 0;
        let mut unallocatable = 0;
        let mut evaluator_unclassified = 0;
        let mut ledger_truncated = 0;
        for ordinal in 0..REFERENCE_ROUNDS {
            let seed = Sha256::new()
                .chain_update(b"emotiona-lines-natural-diversity-v1\0")
                .chain_update(self.snapshot.math_hash().as_bytes())
                .chain_update(ordinal.to_be_bytes())
                .finalize()
                .into();
            let round = match play_resolved_round_with_event_budget(
                self.snapshot,
                seed,
                self.allocation.identity().rules(),
                Some(REFERENCE_LEDGER_BYTES),
            ) {
                Ok(round) => round,
                Err(error) if error.is_unclassified_attempt(self.snapshot) => {
                    evaluator_unclassified += 1;
                    continue;
                }
                Err(crate::round::RoundError::LedgerLimit) => {
                    ledger_truncated += 1;
                    continue;
                }
                Err(error) => return Err(Error::Replay(error)),
            };
            completed += 1;
            unallocatable += u32::from(round.allocation_payout().is_none());
            if round.total().as_amount() == Some(payout) {
                matching += 1;
                let outcome = self.describe(ordinal, &round, payout)?;
                for metric in self.metrics(&outcome, &round)? {
                    *reference.entry(metric).or_insert(0u32) += 1;
                }
            }
        }

        let mut rows = Vec::with_capacity(bucket.outcomes.len());
        let mut retained_truncated = 0;
        for outcome in &bucket.outcomes {
            match self.replay_bounded(outcome, REFERENCE_LEDGER_BYTES) {
                Ok(round) => rows.push(self.metrics(outcome, &round)?),
                Err(Error::Replay(crate::round::RoundError::LedgerLimit)) => {
                    retained_truncated += 1;
                    rows.push(vec![Metric(
                        Family::Experiences,
                        outcome.experience_hash.clone(),
                    )]);
                }
                Err(error) => return Err(error),
            }
        }
        let pins = self.pattern_pins.get(&payout).cloned().unwrap_or_default();
        let pin_mass: u64 = pins.values().copied().map(u64::from).sum();
        let fit_block = fit_block(completed, matching, pin_mass, retained_truncated);
        let (fit, fit_diagnostics) = if let Some(preferences) = &preferences {
            if let Some(block) = fit_block {
                return Err(Error::InvalidDiversityFit(block.message()));
            }
            let (fit, diagnostics) =
                solver::fit(bucket, &rows, &reference, matching, &pins, preferences)?;
            (Some(fit), Some(diagnostics))
        } else {
            (None, None)
        };
        let current = composition(bucket.conditional_shares(), &rows);
        let fitted = fit
            .as_ref()
            .map(|fit| {
                fitted_shares(&bucket.outcomes, &pins, fit)
                    .map(|shares| composition(shares.iter().cloned(), &rows))
            })
            .transpose()?;
        let (mut rows, repetition) = residuals(reference, &current, fitted.as_ref(), matching);
        if retained_truncated > 0 {
            rows.retain(|row| row.family == Family::Experiences);
        }
        let mut experiences = BTreeMap::new();
        for outcome in &bucket.outcomes {
            let item = experiences
                .entry(&outcome.experience_hash)
                .or_insert(Experience {
                    id: outcome.experience_hash.clone(),
                    example: outcome.ordinal,
                    seeds: 0,
                });
            item.seeds += 1;
        }
        let mut experiences: Vec<_> = experiences.into_values().collect();
        experiences.sort_by_key(|item| item.example);
        Ok((
            Comparison {
                attempted: REFERENCE_ROUNDS,
                completed,
                evaluator_unclassified,
                ledger_truncated,
                retained_truncated,
                unallocatable,
                matching,
                rows,
                experiences,
                repetition,
                minimum_matches: MIN_REFERENCE_MATCHES,
                fit_block,
                fit_diagnostics,
            },
            fit,
        ))
    }

    fn metrics(&self, outcome: &Outcome, round: &GeneratedRound) -> Result<Vec<Metric>, Error> {
        let mut metrics = BTreeSet::new();
        let grid = revealed_columns(round)
            .or_else(|| {
                round
                    .events()
                    .iter()
                    .find_map(|event| match &event.payload {
                        Payload::GridTransformed(change) if change.operation == "carry-lock" => {
                            Some(change.after.as_slice())
                        }
                        _ => None,
                    })
            })
            .ok_or(Error::InvalidTrace)?;
        let layout = self
            .snapshot
            .composed()
            .and_then(|composed| composed.layout.as_ref())
            .or_else(|| self.snapshot.win_rules().and_then(|rules| rules.layout()));
        let is_classic = self.snapshot.win_rules().is_none() && self.snapshot.composed().is_none();
        for (column, cells) in grid.iter().enumerate() {
            let active = |row| layout.is_none_or(|layout| layout.is_active([column, row]));
            for (row, cell) in cells.iter().enumerate().filter(|(row, _)| active(*row)) {
                let Some(symbol) = cell.as_deref() else {
                    continue;
                };
                metrics.insert(Metric(
                    Family::Symbols,
                    format!("Reel {} · {symbol}", column + 1),
                ));
                if row > 0 && active(row - 1) && cells[row - 1].as_deref() == Some(symbol) {
                    metrics.insert(Metric(
                        Family::Stacks,
                        format!("Reel {} · {symbol}", column + 1),
                    ));
                }
            }
        }
        let mut lines = BTreeSet::new();
        let mut candidates = BTreeMap::new();
        for event in round.events() {
            match &event.payload {
                Payload::SpinStarted | Payload::GridTransformed(_) => {
                    lines.clear();
                    candidates.clear();
                    if let Payload::GridTransformed(change) = &event.payload {
                        metrics.insert(Metric(Family::Features, change.action.clone()));
                    }
                }
                Payload::WinRulesEvaluated {
                    candidates: evaluated,
                } => {
                    candidates.clear();
                    candidates.extend(evaluated.iter().filter_map(|win| {
                        win.line_id.as_deref().map(|line| (win.id.as_str(), line))
                    }));
                }
                Payload::AwardApplied { id, .. } if event.delta.0 > 0 => {
                    let line = if is_classic {
                        Some(id.as_str())
                    } else {
                        candidates.get(id.as_str()).copied()
                    };
                    if let Some(line) = line {
                        lines.insert(line);
                    }
                    if lines.len() > 1 {
                        metrics.insert(Metric(
                            Family::Multiline,
                            "Multiple credited lines on one grid".into(),
                        ));
                    }
                }
                Payload::FeatureEntered => {
                    if let Some(feature) = event.mode_path.last() {
                        metrics.insert(Metric(Family::Features, feature.clone()));
                    }
                }
                _ => {}
            }
        }
        if outcome.payout.0 == 0 {
            metrics.insert(Metric(Family::LosingGrids, outcome.grid_hash.clone()));
        }
        metrics.insert(Metric(Family::Patterns, outcome.pattern_hash.clone()));
        metrics.insert(Metric(Family::Experiences, outcome.experience_hash.clone()));
        Ok(metrics.into_iter().collect())
    }
}

fn fit_block(
    completed: u32,
    matching: u32,
    pin_mass: u64,
    retained_truncated: u32,
) -> Option<FitBlock> {
    if completed != REFERENCE_ROUNDS {
        Some(FitBlock::IncompleteReference)
    } else if retained_truncated > 0 {
        Some(FitBlock::RetainedReplayLimit)
    } else if matching < MIN_REFERENCE_MATCHES {
        Some(FitBlock::SparseReference)
    } else if pin_mass == FULL_SHARE {
        Some(FitBlock::NoAutomaticMass)
    } else {
        None
    }
}

fn composition(
    weights: impl Iterator<Item = Share>,
    rows: &[Vec<Metric>],
) -> BTreeMap<Metric, Share> {
    let mut result = BTreeMap::new();
    for (weight, row) in weights.zip(rows) {
        for metric in row {
            let mass = result.entry(metric.clone()).or_insert_with(|| share(0, 1));
            *mass = &*mass + &weight;
        }
    }
    result
}

pub(super) fn ppm(value: &Share) -> u32 {
    ((value.numerator() * FIT_UNITS) / value.denominator())
        .try_into()
        .expect("conditional probability fits in ppm")
}

fn residuals(
    reference: BTreeMap<Metric, u32>,
    current: &BTreeMap<Metric, Share>,
    fitted: Option<&BTreeMap<Metric, Share>>,
    matching: u32,
) -> (Vec<Residual>, Repetition) {
    let reference_pairs: u64 = reference
        .iter()
        .filter(|(key, _)| key.0 == Family::Experiences)
        .map(|(_, &count)| u64::from(count) * u64::from(count - 1))
        .sum();
    let repeat = |values: &BTreeMap<Metric, Share>| {
        ppm(&values
            .iter()
            .filter(|(key, _)| key.0 == Family::Experiences)
            .fold(share(0, 1), |mass, (_, value)| &mass + &(value * value)))
    };
    let repetition = Repetition {
        observed_ppm: (matching > 1).then(|| {
            ppm(&share(
                reference_pairs,
                u64::from(matching) * u64::from(matching - 1),
            ))
        }),
        current_ppm: repeat(current),
        fitted_ppm: fitted.map(repeat),
    };

    let keys: BTreeSet<_> = reference.keys().chain(current.keys()).collect();
    let mut rows: Vec<_> = keys
        .into_iter()
        .map(|key| Residual {
            family: key.0,
            label: key.1.clone(),
            observed: reference.get(key).copied().unwrap_or(0),
            current_ppm: current.get(key).map_or(0, ppm),
            fitted_ppm: fitted.map(|values| values.get(key).map_or(0, ppm)),
        })
        .collect();
    // Bound the report, but keep the largest remaining mismatches visible.
    rows.sort_by_key(|row| {
        let natural = u64::from(row.observed) * u64::from(FIT_UNITS) / u64::from(matching.max(1));
        let gap = natural.abs_diff(u64::from(row.fitted_ppm.unwrap_or(row.current_ppm)));
        (row.family, std::cmp::Reverse(gap))
    });
    let mut counts = BTreeMap::new();
    rows.retain(|row| {
        let count = counts.entry(row.family).or_insert(0);
        *count += 1;
        *count <= 8
    });
    (rows, repetition)
}

/// Rebuild exact shares from the saved fit, independently of the optimizer
/// and of any row weights supplied by a caller or present in an archive.
pub(super) fn fitted_shares(
    outcomes: &[Outcome],
    pins: &BTreeMap<String, u16>,
    fit: &DiversityFit,
) -> Result<Vec<Share>, Error> {
    fit.preferences.validate()?;
    let (pin_shares, remainder) = super::pool::pin_shares(outcomes, pins)?;
    let invalid =
        Error::InvalidDiversityFit("Fit units must cover every unpinned seed and sum to one.");
    if fit
        .units
        .values()
        .map(|&units| u64::from(units))
        .sum::<u64>()
        != u64::from(FIT_UNITS)
        || fit.units.len()
            != outcomes
                .iter()
                .filter(|outcome| !pins.contains_key(&outcome.pattern_hash))
                .count()
        || remainder == 0
    {
        return Err(invalid);
    }
    let mut shares = Vec::with_capacity(outcomes.len());
    let mut experience_mass = BTreeMap::new();
    for outcome in outcomes {
        let weight = match pin_shares.get(&outcome.pattern_hash) {
            Some(weight) => weight.clone(),
            None => {
                let units = fit
                    .units
                    .get(&outcome.ordinal)
                    .copied()
                    .filter(|&units| units > 0)
                    .ok_or(Error::InvalidDiversityFit(
                        "Every unpinned seed must keep positive mass.",
                    ))?;
                share(
                    remainder * u64::from(units),
                    FULL_SHARE * u64::from(FIT_UNITS),
                )
            }
        };
        if fit
            .preferences
            .experience_minima
            .contains_key(&outcome.experience_hash)
        {
            let mass = experience_mass
                .entry(&outcome.experience_hash)
                .or_insert_with(|| share(0, 1));
            *mass = &*mass + &weight;
        }
        shares.push(weight);
    }
    for (id, &minimum) in &fit.preferences.experience_minima {
        if experience_mass
            .get(id)
            .is_none_or(|mass| mass < &share(u64::from(minimum), FULL_SHARE))
        {
            return Err(Error::InvalidDiversityFit(
                "The fit violates a mandatory experience minimum.",
            ));
        }
    }
    Ok(shares)
}

#[cfg(test)]
mod reference_tests {
    use super::*;

    #[test]
    fn sparse_and_incomplete_samples_cannot_authorize_a_fit() {
        for matching in [0, 1, 2, 3, MIN_REFERENCE_MATCHES - 1] {
            assert_eq!(
                fit_block(REFERENCE_ROUNDS, matching, 0, 0),
                Some(FitBlock::SparseReference)
            );
        }
        assert_eq!(
            fit_block(REFERENCE_ROUNDS - 1, 64, 0, 0),
            Some(FitBlock::IncompleteReference)
        );
        assert_eq!(
            fit_block(REFERENCE_ROUNDS, MIN_REFERENCE_MATCHES, FULL_SHARE, 0),
            Some(FitBlock::NoAutomaticMass)
        );
        assert_eq!(
            fit_block(REFERENCE_ROUNDS, MIN_REFERENCE_MATCHES, 0, 1),
            Some(FitBlock::RetainedReplayLimit)
        );
        assert_eq!(
            fit_block(REFERENCE_ROUNDS, MIN_REFERENCE_MATCHES, 0, 0),
            None
        );
    }
}
