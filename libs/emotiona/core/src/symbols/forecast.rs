use std::{collections::BTreeMap, fmt};

use num_bigint::BigUint;

use super::evaluate::prefer_right;
use super::model::{MAX_CELLS, MAX_MOMENT_BITS, binomial};
use super::stream::Domain;
use super::{Award, Direction, Error, ExactMethod, PayoutKey, Rules, ValidatedModel};

pub const ESTIMATOR_REVISION: u8 = 1;
pub const FORECAST_SAMPLES: u32 = 100_000;
pub const SEARCH_TRIAL_SAMPLES: u32 = 25_000;
const SPARSE_BELOW: u32 = 30;

type Masses = BTreeMap<u64, BigUint>;

/// A reduced nonnegative fraction used for exact percentage-point rates.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fraction {
    numerator: BigUint,
    denominator: BigUint,
}

impl Fraction {
    pub(crate) fn reduced(numerator: BigUint, denominator: BigUint) -> Self {
        let (mut a, mut b) = (numerator.clone(), denominator.clone());
        while b.bits() != 0 {
            let remainder = a % &b;
            (a, b) = (b, remainder);
        }
        Self {
            numerator: numerator / &a,
            denominator: denominator / a,
        }
    }

    pub fn numerator(&self) -> &BigUint {
        &self.numerator
    }

    pub fn denominator(&self) -> &BigUint {
        &self.denominator
    }
}

impl fmt::Display for Fraction {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}/{}", self.numerator, self.denominator)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ForecastMethod {
    Exact,
    Estimated,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ForecastEntry {
    pub key: PayoutKey,
    /// Integer mass over the forecast's common denominator.
    pub mass: BigUint,
    pub sparse: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Support {
    Supported { sparse: bool },
    Unseen,
    Impossible,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Forecast {
    pub revision: u8,
    pub method: ForecastMethod,
    pub sample_size: Option<u32>,
    pub denominator: BigUint,
    /// Ordered by exact key, including zero even when its mass is zero.
    pub entries: Vec<ForecastEntry>,
    /// Exact marginal expectation, even for an estimated table.
    pub expected_rtp: Fraction,
    /// Percentage points from the exact or estimated table.
    pub hit_rate: Fraction,
    /// True only when proven by the model.
    pub every_grid_pays: bool,
}

impl Forecast {
    pub fn entry(&self, key: PayoutKey) -> Option<&ForecastEntry> {
        self.entries
            .binary_search_by_key(&key, |entry| entry.key)
            .ok()
            .map(|index| &self.entries[index])
    }

    pub fn support(&self, key: PayoutKey) -> Support {
        if let Some(entry) = self.entry(key).filter(|entry| entry.mass.bits() != 0) {
            Support::Supported {
                sparse: entry.sparse,
            }
        } else if self.method == ForecastMethod::Exact
            || (key == PayoutKey::ZERO && self.every_grid_pays)
        {
            Support::Impossible
        } else {
            Support::Unseen
        }
    }
}

impl ValidatedModel {
    /// Ordinary forecast. The exact/estimated decision is made during admission.
    pub fn forecast(&self) -> Result<Forecast, Error> {
        self.distribution(Domain::Forecast, FORECAST_SAMPLES)
    }

    /// Trial forecast. Exact models keep their exact distribution. Estimated
    /// trials use the independent search domain and its pinned sample size.
    pub fn search_trial_forecast(&self) -> Result<Forecast, Error> {
        self.distribution(Domain::SearchTrial, SEARCH_TRIAL_SAMPLES)
    }

    fn distribution(&self, domain: Domain, samples: u32) -> Result<Forecast, Error> {
        let admission = self.forecast_admission();
        let denominator_exact = BigUint::from(self.weight_sum()).pow(self.cells() as u32);
        let moment = self.marginal();
        if denominator_exact.bits() > MAX_MOMENT_BITS || moment.bits() > MAX_MOMENT_BITS {
            return Err(Error::Arithmetic);
        }
        let expected_rtp = Fraction::reduced(moment.clone(), &denominator_exact * self.stakes());
        let (mut masses, denominator, method, sample_size) = match admission.exact_method {
            Some(method) => {
                let masses = match method {
                    ExactMethod::JointGrids => self.exact_lines(),
                    ExactMethod::MultinomialCounts => self.exact_any(),
                };
                let from_mass: BigUint = masses.iter().map(|(&award, mass)| mass * award).sum();
                if from_mass != moment {
                    return Err(Error::Arithmetic);
                }
                (masses, denominator_exact, ForecastMethod::Exact, None)
            }
            None => {
                let mut counts = BTreeMap::<u64, u32>::new();
                self.stream_awards(domain, 0, samples, |_, award| {
                    *counts.entry(award).or_default() += 1;
                })?;
                (
                    counts
                        .into_iter()
                        .map(|(award, count)| (award, count.into()))
                        .collect(),
                    samples.into(),
                    ForecastMethod::Estimated,
                    Some(samples),
                )
            }
        };
        masses.entry(0).or_default();
        if masses.len() > admission.key_slots || masses.values().sum::<BigUint>() != denominator {
            return Err(Error::Arithmetic);
        }
        let losses = &masses[&0];
        if !self.loss_possible && losses.bits() != 0 {
            return Err(Error::Arithmetic);
        }
        let hit_rate = Fraction::reduced((&denominator - losses) * 100u32, denominator.clone());
        let sparse_below = BigUint::from(SPARSE_BELOW);
        let entries = masses
            .into_iter()
            .map(|(award, mass)| ForecastEntry {
                key: Award::from_total(award, self.stakes()).key(),
                sparse: sample_size.is_some() && mass.bits() != 0 && mass < sparse_below,
                mass,
            })
            .collect();
        Ok(Forecast {
            revision: ESTIMATOR_REVISION,
            method,
            sample_size,
            denominator,
            entries,
            expected_rtp,
            hit_rate,
            every_grid_pays: !self.loss_possible,
        })
    }

    fn exact_lines(&self) -> Masses {
        let mut scratch = [0; MAX_CELLS];
        let grid = &mut scratch[..self.cells()];
        let mut totals = Masses::new();
        self.enumerate_grids(grid, 0, BigUint::from(1u32), &mut totals);
        totals
    }

    fn enumerate_grids(&self, grid: &mut [u8], cell: usize, mass: BigUint, totals: &mut Masses) {
        if cell == grid.len() {
            *totals.entry(self.total_award(grid)).or_default() += mass;
            return;
        }
        for (index, symbol) in self.model().symbols.iter().enumerate() {
            grid[cell] = index as u8;
            self.enumerate_grids(grid, cell + 1, &mass * symbol.weight, totals);
        }
    }

    fn exact_any(&self) -> Masses {
        let weights: Vec<_> = self
            .model()
            .symbols
            .iter()
            .map(|symbol| powers(symbol.weight, self.cells()))
            .collect();
        let mut totals = Masses::new();
        self.enumerate_counts(
            &weights,
            0,
            self.cells(),
            0,
            BigUint::from(1u32),
            &mut totals,
        );
        totals
    }

    fn enumerate_counts(
        &self,
        weights: &[Vec<BigUint>],
        symbol: usize,
        remaining: usize,
        award: u64,
        mass: BigUint,
        totals: &mut Masses,
    ) {
        if symbol + 1 == weights.len() {
            *totals
                .entry(award + self.tier_award(symbol, remaining))
                .or_default() += mass * &weights[symbol][remaining];
            return;
        }
        for count in 0..=remaining {
            let next_mass = &mass * &weights[symbol][count] * binomial(remaining, count);
            let next_award = award + self.tier_award(symbol, count);
            self.enumerate_counts(
                weights,
                symbol + 1,
                remaining - count,
                next_award,
                next_mass,
                totals,
            );
        }
    }

    // Numerator of expected summed award over W^C, where C is the cell count.
    fn marginal(&self) -> BigUint {
        let sum = self.weight_sum();
        match self.model().rules {
            Rules::Any => self.marginal_any(sum),
            Rules::Lines { direction, .. } => {
                let columns = self.model().columns;
                let path_moment = if direction == Direction::Both {
                    self.marginal_both(sum, columns)
                } else {
                    // IID cells give either single edge the same distribution.
                    self.marginal_one_edge(sum, columns)
                };
                path_moment
                    * self.stakes()
                    * BigUint::from(sum).pow((self.cells() - columns) as u32)
            }
        }
    }

    fn marginal_any(&self, sum: u32) -> BigUint {
        let cells = self.cells();
        let mut moment = BigUint::default();
        for (index, symbol) in self.model().symbols.iter().enumerate() {
            let success = powers(symbol.weight, cells);
            let failure = powers(sum - symbol.weight, cells);
            for count in 3..=cells {
                let award = self.tier_award(index, count);
                if award != 0 {
                    moment +=
                        &success[count] * &failure[cells - count] * binomial(cells, count) * award;
                }
            }
        }
        moment
    }

    fn marginal_one_edge(&self, sum: u32, columns: usize) -> BigUint {
        let free = powers(sum, columns);
        let mut moment = BigUint::default();
        for (index, symbol) in self.model().symbols.iter().enumerate() {
            let weights = powers(symbol.weight, columns);
            moment += &weights[columns] * self.tier_award(index, columns);
            for count in 3..columns {
                let award = self.tier_award(index, count);
                moment +=
                    &weights[count] * &free[columns - count - 1] * (sum - symbol.weight) * award;
            }
        }
        moment
    }

    fn marginal_both(&self, sum: u32, columns: usize) -> BigUint {
        let symbols = &self.model().symbols;
        let weights: Vec<_> = symbols
            .iter()
            .map(|symbol| powers(symbol.weight, columns))
            .collect();
        let mut moment = BigUint::default();
        for (left, left_symbol) in symbols.iter().enumerate() {
            // A full match is the same paying result from either edge.
            moment += &weights[left][columns] * self.tier_award(left, columns);
            for (right, right_symbol) in symbols.iter().enumerate() {
                for a in 1..columns {
                    for b in 1..=columns - a {
                        let left_end = (a, self.tier_award(left, a));
                        let right_end = (b, self.tier_award(right, b));
                        let award = if prefer_right(left_end, right_end) {
                            right_end.1
                        } else {
                            left_end.1
                        };
                        if award == 0 {
                            continue;
                        }
                        // The cells immediately beyond the two maximal runs
                        // must break each run, possibly at the same position.
                        let gap = columns - a - b;
                        let gap_mass = match gap {
                            0 => BigUint::from(u32::from(left != right)),
                            1 => BigUint::from(
                                sum - left_symbol.weight
                                    - if left == right {
                                        0
                                    } else {
                                        right_symbol.weight
                                    },
                            ),
                            _ => {
                                BigUint::from(sum).pow((gap - 2) as u32)
                                    * (sum - left_symbol.weight)
                                    * (sum - right_symbol.weight)
                            }
                        };
                        moment += &weights[left][a] * &weights[right][b] * gap_mass * award;
                    }
                }
            }
        }
        moment
    }
}

fn powers(base: u32, degree: usize) -> Vec<BigUint> {
    let mut values = Vec::with_capacity(degree + 1);
    values.push(BigUint::from(1u32));
    for i in 0..degree {
        values.push(&values[i] * base);
    }
    values
}
