use crate::symbols::{
    self,
    model::{MAX_SYMBOLS, binomial, limit},
};

use super::{
    Direction, Error, FORECAST_SAMPLES, Rules, RunError, RunSpec, SEARCH_TRIAL_SAMPLES,
    ValidatedModel,
    model::{MAX_STOPS, validate_rearrangement},
};

const EXACT_STATES: u128 = 250_000;
const EXACT_WORK: u128 = 20_000_000;
const MAX_WORK: u64 = 250_000_000;
const MAX_STORAGE: u64 = 72 * 1024 * 1024;
const SEARCH_CANDIDATES: u128 = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Algorithm {
    Grouped,
    Counts,
    Sampled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Admission {
    pub algorithm: Algorithm,
    pub denominator: u128,
    pub key_slots: usize,
    pub reserved_work: u64,
    pub reserved_bytes: u64,
}

#[derive(Clone, Copy)]
struct ExactCost {
    states: u128,
    work: u128,
    bytes: u128,
}

impl ExactCost {
    fn fits(self, shared: u128) -> bool {
        self.states <= EXACT_STATES
            && self.work <= EXACT_WORK
            && self.bytes + shared <= u128::from(MAX_STORAGE)
    }
}

impl ValidatedModel {
    pub fn admit_forecast(&self) -> Result<Admission, Error> {
        self.admission(0, 0, false, 0, 0)
    }

    pub fn admit_run(&self, spec: &RunSpec) -> Result<Admission, RunError> {
        self.admit_job(spec, false, 0, 0)
    }

    pub fn admit_search(&self, spec: &RunSpec) -> Result<Admission, RunError> {
        self.admit_job(spec, true, 0, 0)
    }

    fn admit_job(
        &self,
        spec: &RunSpec,
        search: bool,
        extra_work: u128,
        other_bytes: u64,
    ) -> Result<Admission, RunError> {
        check_range(spec.seed, spec.budget)?;
        if spec.pool_size == 0 {
            return Err(Error::from(symbols::Error::EmptyPool).into());
        }
        limit(
            "/poolSize",
            "pool places",
            spec.pool_size.into(),
            symbols::MAX_POOL.into(),
            "Reduce the pool size.",
        )
        .map_err(Error::from)?;
        if search && spec.budget < spec.pool_size {
            return Err(symbols::RunError::BudgetBelowPool.into());
        }
        let extra_work = if let Some(basis) = &spec.fit_basis {
            validate_rearrangement(&self.model().strips, &basis.strips).map_err(|_| {
                RunError::InvalidFitBasis {
                    path: "/fitBasis/strips",
                }
            })?;
            extra_work + self.basis_work(spec)
        } else {
            extra_work
        };
        Ok(self.admission(spec.budget, spec.pool_size, search, extra_work, other_bytes)?)
    }

    fn basis_work(&self, spec: &RunSpec) -> u128 {
        if spec
            .fit_basis
            .as_ref()
            .is_some_and(|basis| basis.strips != self.model().strips)
        {
            self.forecast_reserve()
        } else {
            0
        }
    }

    fn admission(
        &self,
        budget: u32,
        pool_size: u32,
        search: bool,
        extra_work: u128,
        other_bytes: u64,
    ) -> Result<Admission, Error> {
        let width = self.model().columns as u128;
        let trial_samples = if search {
            u128::from(SEARCH_TRIAL_SAMPLES)
        } else {
            0
        };
        let common_bytes = 128 * MAX_STOPS as u128 * width
            + 512 * self.key_slots as u128
            + 64 * trial_samples
            + 2 * u128::from(budget)
            + 8 * u128::from(pool_size.min(budget));
        cap(
            "",
            "reserved bytes",
            common_bytes,
            MAX_STORAGE,
            "Reduce the job's draw or pool budget.",
        )?;
        let per_grid = self.evaluation_cost();
        let states = self
            .windows
            .iter()
            .map(|windows| windows.len() as u128)
            .product();
        let grouped = ExactCost {
            states,
            work: states * (per_grid + width),
            bytes: 0,
        };
        let counts = matches!(self.model().rules, Rules::Any).then(|| self.count_cost());
        let (algorithm, work, temporary) = if let Some(cost) = counts
            && cost.fits(common_bytes)
            && (!grouped.fits(common_bytes) || cost.work <= grouped.work)
        {
            (Algorithm::Counts, cost.work, cost.bytes)
        } else if grouped.fits(common_bytes) {
            (Algorithm::Grouped, grouped.work, grouped.bytes)
        } else {
            (
                Algorithm::Sampled,
                self.sample_work(FORECAST_SAMPLES.into()),
                0,
            )
        };
        let work = work
            + self.marginal_work()
            + self.sample_work(budget.into())
            + extra_work
            + self.sample_work(SEARCH_CANDIDATES * trial_samples)
            + if search {
                2 * self.forecast_reserve()
            } else {
                0
            };
        let bytes = (common_bytes + temporary).max(u128::from(other_bytes));
        cap(
            "",
            "work units",
            work,
            MAX_WORK,
            "Reduce the draw budget or simplify the reel model.",
        )?;
        cap(
            "",
            "reserved bytes",
            bytes,
            MAX_STORAGE,
            "Reduce the job's draw or pool budget.",
        )?;
        Ok(Admission {
            algorithm,
            denominator: self.denominator,
            key_slots: self.key_slots,
            reserved_work: work as u64,
            reserved_bytes: bytes as u64,
        })
    }

    fn count_cost(&self) -> ExactCost {
        let mut active = 0u16;
        let mut previous = 1;
        let mut peak = 1;
        let mut adjacent = 1;
        let mut work = 0;
        for (column, (windows, strip)) in self.windows.iter().zip(&self.model().strips).enumerate()
        {
            for &symbol in strip {
                active |= 1 << symbol;
            }
            let symbols = active.count_ones() as usize;
            let cells = (column + 1) * self.model().rows;
            let expanded = previous * windows.len() as u128;
            work += expanded * MAX_SYMBOLS as u128;
            let bound = expanded.min(u128::from(binomial(cells + symbols - 1, symbols - 1)));
            peak = peak.max(bound);
            adjacent = adjacent.max(previous + bound);
            previous = bound;
        }
        ExactCost {
            states: peak,
            work: work + previous * MAX_SYMBOLS as u128,
            bytes: 128 * adjacent,
        }
    }

    fn evaluation_cost(&self) -> u128 {
        let width = self.model().columns as u128;
        let cells = self.cells() as u128;
        match &self.model().rules {
            Rules::Any => 2 * cells + MAX_SYMBOLS as u128,
            Rules::Lines { direction, paths } => {
                cells
                    + width
                        * paths.len() as u128
                        * if *direction == Direction::Both { 2 } else { 1 }
            }
        }
    }

    fn marginal_work(&self) -> u128 {
        let width = self.model().columns as u128;
        let rows = self.model().rows as u128;
        let symbols = self.model().symbols.len() as u128;
        match &self.model().rules {
            Rules::Any => symbols * width * (256 * rows + 41 * (rows + 1)),
            Rules::Lines {
                direction: Direction::Both,
                ..
            } => 16 * width * (symbols + (symbols * (width - 1)).pow(2)),
            Rules::Lines { .. } => 16 * width * symbols * width,
        }
    }

    fn sample_work(&self, grids: u128) -> u128 {
        grids * (self.evaluation_cost() + 8 * self.model().columns as u128)
    }

    fn forecast_reserve(&self) -> u128 {
        self.marginal_work() + EXACT_WORK.max(self.sample_work(FORECAST_SAMPLES.into()))
    }
}

/// Price two reel runs as one comparison. Each leg uses its own geometry and
/// storage, and runs sequentially.
pub fn admit_comparison(
    active: (&ValidatedModel, &RunSpec),
    baseline: (&ValidatedModel, &RunSpec),
) -> Result<Admission, RunError> {
    let (active, active_spec) = active;
    let (baseline, baseline_spec) = baseline;
    let other = baseline.admit_run(baseline_spec)?;
    let extra = active.forecast_reserve()
        + baseline.forecast_reserve()
        + baseline.sample_work(baseline_spec.budget.into())
        + baseline.basis_work(baseline_spec);
    active.admit_job(active_spec, false, extra, other.reserved_bytes)
}

pub(super) fn check_range(seed: u32, budget: u32) -> Result<(), Error> {
    limit(
        "/budget",
        "draws",
        budget.into(),
        symbols::MAX_BUDGET.into(),
        "Reduce the draw budget.",
    )?;
    if budget > 0 && seed.checked_add(budget - 1).is_none() {
        return Err(symbols::Error::SeedRangeOverflow.into());
    }
    Ok(())
}

fn cap(
    path: &'static str,
    bound: &'static str,
    required: u128,
    maximum: u64,
    repair: &'static str,
) -> Result<(), Error> {
    limit(
        path,
        bound,
        u64::try_from(required).unwrap_or(u64::MAX),
        maximum,
        repair,
    )?;
    Ok(())
}

impl ValidatedModel {
    pub(super) fn admission_for_draws(&self, budget: u32) -> Result<(), Error> {
        cap(
            "",
            "work units",
            self.sample_work(budget.into()),
            MAX_WORK,
            "Reduce the draw budget or simplify the reel model.",
        )
    }
}
