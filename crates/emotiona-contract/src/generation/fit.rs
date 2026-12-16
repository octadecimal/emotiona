use super::{
    Bucket, Discovery, Error, Generation, Outcome,
    discovery::revealed_grid,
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
    fn validate(&self) -> Result<(), Error> {
        if self.priorities.values().any(|&value| value > 5)
            || !self.priorities.values().any(|&value| value > 0)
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
    pub unallocatable: u32,
    pub matching: u32,
    pub rows: Vec<Residual>,
    pub experiences: Vec<Experience>,
    pub repetition: Repetition,
    pub fit_available: bool,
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
                Err(error) if error.is_unclassified_attempt(self.snapshot) => continue,
                Err(crate::round::RoundError::LedgerLimit) => continue,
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
        for outcome in &bucket.outcomes {
            let round = self
                .replay_bounded(outcome, REFERENCE_LEDGER_BYTES)
                .map_err(|error| match error {
                    Error::Replay(crate::round::RoundError::LedgerLimit) => {
                        Error::InvalidDiversityFit(
                            "A retained round exceeds the comparison replay limit.",
                        )
                    }
                    other => other,
                })?;
            rows.push(self.metrics(outcome, &round)?);
        }
        let pins = self.pattern_pins.get(&payout).cloned().unwrap_or_default();
        let pin_mass: u64 = pins.values().copied().map(u64::from).sum();
        let fit_available = completed == REFERENCE_ROUNDS && matching > 0 && pin_mass < FULL_SHARE;
        let fit = preferences.map(|preferences| {
            if !fit_available {
                return Err(Error::InvalidDiversityFit(
                    "Fitting needs complete reference observations for this payout and positive unpinned mass.",
                ));
            }
            preferences.validate()?;
            solver::fit(bucket, &rows, &reference, matching, &pins, preferences)
        }).transpose()?;
        let current = composition(bucket.conditional_shares(), &rows);
        let fitted = fit
            .as_ref()
            .map(|fit| {
                fitted_shares(&bucket.outcomes, &pins, fit)
                    .map(|shares| composition(shares.iter().cloned(), &rows))
            })
            .transpose()?;
        let (rows, repetition) = residuals(reference, &current, fitted.as_ref(), matching);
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
                unallocatable,
                matching,
                rows,
                experiences,
                repetition,
                fit_available,
            },
            fit,
        ))
    }

    fn metrics(&self, outcome: &Outcome, round: &GeneratedRound) -> Result<Vec<Metric>, Error> {
        let mut metrics = BTreeSet::new();
        let grid = revealed_grid(round).ok_or(Error::InvalidTrace)?;
        let layout = self.snapshot.win_rules().and_then(|rules| rules.layout());
        for (column, cells) in grid.iter().enumerate() {
            let active = |row| layout.is_none_or(|layout| layout.is_active([column, row]));
            for (row, symbol) in cells.iter().enumerate().filter(|(row, _)| active(*row)) {
                metrics.insert(Metric(
                    Family::Symbols,
                    format!("Reel {} · {symbol}", column + 1),
                ));
                if row > 0 && active(row - 1) && cells[row - 1] == *symbol {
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
                    let line = if self.snapshot.win_rules().is_none() {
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
