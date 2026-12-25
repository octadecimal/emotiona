use std::collections::BTreeMap;

use crate::symbols::{
    self,
    forecast::Forecast as CommonForecast,
    model::{MAX_CELLS, MAX_SYMBOLS},
};

use super::{
    Algorithm, Award, Domain, Error, ForecastEntry, ForecastMethod, Fraction, PayoutKey, Rules,
    SAMPLE_SEED, ValidatedModel, model::Windows,
};

pub const ESTIMATOR_REVISION: u8 = 1;
pub const FORECAST_SAMPLES: u32 = 65_536;
pub const SEARCH_TRIAL_SAMPLES: u32 = 4_096;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnreachableTier {
    pub symbol_id: String,
    pub count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Forecast {
    pub algorithm: Algorithm,
    pub multi_line_hit_rate: Option<Fraction>,
    pub unreachable_tiers: Vec<UnreachableTier>,
    pub distribution: CommonForecast,
}

impl std::ops::Deref for Forecast {
    type Target = CommonForecast;

    fn deref(&self) -> &Self::Target {
        &self.distribution
    }
}

/// A reusable bank of the pinned trial stops. A same-length rearrangement
/// can score these stops without hashing again.
#[derive(Debug)]
pub struct TrialStops {
    lengths: Vec<usize>,
    stops: Vec<[u8; super::model::MAX_REELS]>,
}

impl ValidatedModel {
    pub fn trial_stops(&self) -> Result<TrialStops, Error> {
        self.admit_forecast()?;
        let lengths = self.model().strips.iter().map(Vec::len).collect();
        let stops = (0..SEARCH_TRIAL_SAMPLES)
            .map(|index| self.stops(Domain::Trial, SAMPLE_SEED + u64::from(index)))
            .collect::<Result<_, _>>()?;
        Ok(TrialStops { lengths, stops })
    }

    pub(super) fn trial_masses(
        &self,
        trials: &TrialStops,
    ) -> Result<BTreeMap<PayoutKey, u128>, Error> {
        if !self
            .model()
            .strips
            .iter()
            .map(Vec::len)
            .eq(trials.lengths.iter().copied())
        {
            return Err(crate::symbols::model::invalid(
                "/strips",
                "Trial stops require the source reel lengths.",
            )
            .into());
        }
        let mut histogram = BTreeMap::new();
        let scorer = self.scorer();
        let mut grid = [0; MAX_CELLS];
        for stops in &trials.stops {
            self.grid_at(stops, &mut grid);
            let total = scorer.total(&grid[..self.cells()]);
            let key = Award::from_total(total, self.stakes()).key();
            accumulate(&mut histogram, key, 1)?;
        }
        Ok(histogram)
    }
}

type Counts = [u8; MAX_SYMBOLS];

#[derive(Default)]
struct Histogram {
    masses: BTreeMap<u64, u128>,
    multiple_lines: u128,
}

impl Histogram {
    fn observe(&mut self, total: u64, wins: usize, mass: u128) -> Result<(), Error> {
        accumulate(&mut self.masses, total, mass)?;
        if wins >= 2 {
            self.multiple_lines = add(self.multiple_lines, mass)?;
        }
        Ok(())
    }
}

impl ValidatedModel {
    pub fn forecast(&self) -> Result<Forecast, Error> {
        self.forecast_using(self.admit_forecast()?.algorithm)
    }

    pub(super) fn forecast_using(&self, algorithm: Algorithm) -> Result<Forecast, Error> {
        match algorithm {
            Algorithm::Grouped => self.finish_forecast(algorithm, self.grouped()?, None),
            Algorithm::Counts => self.finish_forecast(algorithm, self.convolved()?, None),
            Algorithm::Sampled => self.finish_forecast(
                algorithm,
                self.sampled(Domain::Ordinary, FORECAST_SAMPLES)?,
                Some(FORECAST_SAMPLES),
            ),
        }
    }

    fn finish_forecast(
        &self,
        algorithm: Algorithm,
        mut histogram: Histogram,
        sample_size: Option<u32>,
    ) -> Result<Forecast, Error> {
        let denominator = sample_size.map_or(self.denominator, u128::from);
        let zero = *histogram.masses.entry(0).or_default();
        let stakes = self.stakes();
        let (moment, unreachable_tiers) = self.marginal()?;
        let mut joint_mass = 0;
        let mut joint_moment = 0;
        let mut entries = Vec::with_capacity(histogram.masses.len());
        for (total, mass) in histogram.masses {
            joint_mass = add(joint_mass, mass)?;
            joint_moment = add(joint_moment, mul(u128::from(total), mass)?)?;
            entries.push(ForecastEntry {
                key: Award::from_total(total, stakes).key(),
                mass: mass.into(),
                sparse: sample_size.is_some() && (1..30).contains(&mass),
            });
        }
        if joint_mass != denominator
            || (sample_size.is_none() && joint_moment != moment)
            || entries.len() > self.key_slots
        {
            return Err(symbols::Error::Arithmetic.into());
        }
        Ok(Forecast {
            algorithm,
            unreachable_tiers,
            multi_line_hit_rate: matches!(self.model().rules, Rules::Lines { .. }).then(|| {
                Fraction::reduced((100 * histogram.multiple_lines).into(), denominator.into())
            }),
            distribution: CommonForecast {
                revision: ESTIMATOR_REVISION,
                method: if sample_size.is_some() {
                    ForecastMethod::Estimated
                } else {
                    ForecastMethod::Exact
                },
                sample_size,
                denominator: denominator.into(),
                entries,
                expected_rtp: Fraction::reduced(
                    moment.into(),
                    mul(self.denominator, stakes as u128)?.into(),
                ),
                hit_rate: Fraction::reduced(
                    mul(100, denominator - zero)?.into(),
                    denominator.into(),
                ),
                every_grid_pays: sample_size.is_none() && zero == 0,
            },
        })
    }

    fn grouped(&self) -> Result<Histogram, Error> {
        let scorer = self.scorer();
        let mut histogram = Histogram::default();
        let model = self.model();
        walk_windows(
            &self.windows,
            0,
            model.rows,
            model.columns,
            &mut [0; MAX_CELLS],
            1,
            &mut |grid, mass| {
                let (total, wins) = scorer.joint_score(grid);
                histogram.observe(total, wins, mass)
            },
        )?;
        Ok(histogram)
    }

    fn convolved(&self) -> Result<Histogram, Error> {
        let mut states = BTreeMap::from([(Counts::default(), 1)]);
        for reel in &self.windows {
            let mut reel_counts = BTreeMap::new();
            for (window, &mass) in reel {
                let mut counts = Counts::default();
                for &symbol in &window[..self.model().rows] {
                    counts[usize::from(symbol)] += 1;
                }
                accumulate(&mut reel_counts, counts, mass)?;
            }
            let mut next = BTreeMap::new();
            for (prefix, left) in states {
                for (suffix, &right) in &reel_counts {
                    let mut combined = prefix;
                    for (count, extra) in combined.iter_mut().zip(suffix) {
                        *count += extra;
                    }
                    accumulate(&mut next, combined, mul(left, right)?)?;
                }
            }
            states = next;
        }
        let scorer = self.scorer();
        let mut histogram = Histogram::default();
        for (counts, mass) in states {
            histogram.observe(scorer.count_award(&counts), 0, mass)?;
        }
        Ok(histogram)
    }

    fn sampled(&self, domain: Domain, sample_size: u32) -> Result<Histogram, Error> {
        let scorer = self.scorer();
        let mut histogram = Histogram::default();
        let mut grid = [0; MAX_CELLS];
        for index in 0..sample_size {
            self.sample(domain, SAMPLE_SEED + u64::from(index), &mut grid)?;
            let (total, wins) = scorer.joint_score(&grid[..self.cells()]);
            histogram.observe(total, wins, 1)?;
        }
        Ok(histogram)
    }
}

fn walk_windows(
    windows: &Windows,
    column: usize,
    rows: usize,
    width: usize,
    grid: &mut [u8; MAX_CELLS],
    mass: u128,
    visit: &mut impl FnMut(&[u8], u128) -> Result<(), Error>,
) -> Result<(), Error> {
    let Some(reel) = windows.get(column) else {
        return visit(&grid[..rows * width], mass);
    };
    for (window, &multiplicity) in reel {
        for (row, &symbol) in window[..rows].iter().enumerate() {
            grid[row * width + column] = symbol;
        }
        walk_windows(
            windows,
            column + 1,
            rows,
            width,
            grid,
            mul(mass, multiplicity)?,
            visit,
        )?;
    }
    Ok(())
}

pub(super) fn add(left: u128, right: u128) -> Result<u128, Error> {
    left.checked_add(right)
        .ok_or_else(|| symbols::Error::Arithmetic.into())
}

pub(super) fn mul(left: u128, right: u128) -> Result<u128, Error> {
    left.checked_mul(right)
        .ok_or_else(|| symbols::Error::Arithmetic.into())
}

fn accumulate<K: Ord>(map: &mut BTreeMap<K, u128>, key: K, mass: u128) -> Result<(), Error> {
    let value = map.entry(key).or_default();
    *value = add(*value, mass)?;
    Ok(())
}
