use std::{fmt, num::NonZeroU64};

use crate::{
    swaps::Swap,
    symbols::{self, edits::edit_trace, model::MAX_CELLS, run::collect_trace},
};

use super::{
    Award, Checks, Detail, Domain, Error, Metrics, PayoutKey, Plan, RunError, RunSpec,
    ValidatedModel, admission::check_range, sample_index,
};

pub const MAX_EDITS: usize = 1_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Run {
    pub plan: Plan,
    /// Ascending union of forecast and observed keys.
    pub keys: Vec<PayoutKey>,
    /// One key index per draw, in seed order.
    pub draw_keys: Vec<u16>,
    /// Original Playback order, preserved through edits.
    pub shuffled_seeds: Vec<u32>,
    pub key_fill_at: Vec<Option<u32>>,
    pub last_fill_at: Option<u32>,
    pub candidates: Metrics,
    pub retained: Metrics,
    pub checks: Checks,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SwapError {
    Limit,
    InvalidPair { index: usize },
}

impl fmt::Display for SwapError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Limit => write!(formatter, "Supply at most {MAX_EDITS} ordered edits."),
            Self::InvalidPair { index } => write!(
                formatter,
                "Edit {index} must exchange a retained seed with a discarded seed of equal return."
            ),
        }
    }
}

impl std::error::Error for SwapError {}

impl ValidatedModel {
    pub fn run(&self, spec: &RunSpec) -> Result<Run, RunError> {
        let admission = self.admit_run(spec)?;
        let plan = self.plan_admitted(spec, admission)?;
        let trace = collect_trace(
            &spec.fit_inputs(),
            &plan.quotas,
            &plan.target_variance,
            self.stakes(),
            admission.key_slots,
            |visit| self.stream_awards(spec.seed, spec.budget, visit),
            |seeds| shuffle(seeds, spec.seed),
        )?;
        Ok(Run {
            plan,
            keys: trace.keys,
            draw_keys: trace.draw_keys,
            shuffled_seeds: trace.shuffled_seeds,
            key_fill_at: trace.key_fill_at,
            last_fill_at: trace.last_fill_at,
            candidates: trace.candidates,
            retained: trace.retained,
            checks: trace.checks,
        })
    }

    /// Inspect one seed strictly within the submitted draw range.
    pub fn inspect_draw(&self, spec: &RunSpec, seed: u32) -> Result<Detail<'_>, Error> {
        check_range(spec.seed, spec.budget)?;
        if seed
            .checked_sub(spec.seed)
            .is_none_or(|offset| offset >= spec.budget)
        {
            return Err(Error::SeedOutOfRange);
        }
        self.inspect_seed(seed)
    }

    pub fn draw_awards(
        &self,
        seed: u32,
        budget: u32,
        visit: impl FnMut(u32, Award),
    ) -> Result<(), Error> {
        check_range(seed, budget)?;
        self.admission_for_draws(budget)?;
        self.stream_awards(seed, budget, visit)
    }

    fn stream_awards(
        &self,
        seed: u32,
        budget: u32,
        mut visit: impl FnMut(u32, Award),
    ) -> Result<(), Error> {
        let mut grid = [0; MAX_CELLS];
        let scorer = self.scorer();
        for offset in 0..budget {
            let seed = seed + offset;
            self.sample(Domain::Generation, seed.into(), &mut grid)?;
            let raw = scorer.total(&grid[..self.cells()]);
            visit(seed, Award::from_total(raw, self.stakes()));
        }
        Ok(())
    }
}

/// Stage ordered changes without modifying the original run or trace.
pub fn edited_order(spec: &RunSpec, run: &Run, swaps: &[Swap]) -> Result<Vec<u32>, SwapError> {
    if swaps.len() > MAX_EDITS {
        return Err(SwapError::Limit);
    }
    edit_trace(spec.seed, &run.shuffled_seeds, &run.draw_keys, swaps).map_err(|error| match error {
        crate::swaps::SwapError::InvalidPair { index } => SwapError::InvalidPair { index },
        crate::swaps::SwapError::Run(_) => unreachable!("trace editing does not generate draws"),
    })
}

fn shuffle(seeds: &mut [u32], seed: u32) -> Result<(), Error> {
    for index in (1..seeds.len()).rev() {
        let lane = u32::try_from(index).map_err(|_| symbols::Error::Arithmetic)?;
        let bound = NonZeroU64::new(index as u64 + 1).unwrap();
        let other = sample_index(Domain::Shuffle, seed.into(), lane, bound)?;
        seeds.swap(index, other as usize);
    }
    Ok(())
}
