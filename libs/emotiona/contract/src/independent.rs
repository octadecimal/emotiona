//! Weighted cell draws for the Lines v3 evaluator.
use crate::{Definition, require};
use std::num::NonZeroU32;

pub const EVALUATOR_VERSION: u32 = 3;
pub(crate) const CELLS: usize = 15;
pub(crate) const MAX_WEIGHT: u32 = 60;

pub(crate) fn validate(weights: &[(String, u32)], symbols: &[String]) -> Result<(), &'static str> {
    require(
        !weights.is_empty()
            && weights
                .iter()
                .all(|(id, weight)| (1..=MAX_WEIGHT).contains(weight) && symbols.contains(id))
            && weights.windows(2).all(|pair| pair[0].0 < pair[1].0),
        "invalid independent weights",
    )
}

pub(crate) fn normalize(weights: &mut [(String, u32)]) {
    fn gcd(mut a: u32, mut b: u32) -> u32 {
        while b != 0 {
            (a, b) = (b, a % b);
        }
        a
    }
    let divisor = weights
        .iter()
        .fold(0, |total, (_, weight)| gcd(total, *weight));
    for (_, weight) in weights {
        *weight /= divisor;
    }
}

pub(crate) struct CellDraws<'a> {
    weights: &'a [(String, u32)],
    pub(crate) bound: NonZeroU32,
}

impl<'a> CellDraws<'a> {
    pub(crate) fn new(definition: &'a Definition) -> Option<Self> {
        let weights = definition.independent_weights.as_deref()?;
        let bound = weights
            .iter()
            .try_fold(0u32, |sum, (_, weight)| sum.checked_add(*weight))?;
        Some(Self {
            weights,
            bound: NonZeroU32::new(bound)?,
        })
    }

    fn symbol(&self, mut ticket: u32) -> Option<&'a str> {
        for (symbol, weight) in self.weights {
            if ticket < *weight {
                return Some(symbol);
            }
            ticket -= weight;
        }
        None
    }

    pub(crate) fn grid(&self, tickets: [u32; CELLS]) -> Option<[[&'a str; 3]; 5]> {
        let mut grid = [[""; 3]; 5];
        for (cell, ticket) in grid.iter_mut().flatten().zip(tickets) {
            *cell = self.symbol(ticket)?;
        }
        Some(grid)
    }
}

pub(crate) struct NaturalCells<'a> {
    draws: CellDraws<'a>,
    active: [bool; CELLS],
    unused: usize,
}

impl<'a> NaturalCells<'a> {
    pub(crate) fn new(draws: CellDraws<'a>, definition: &Definition) -> Self {
        // Unused cells sum out of the natural distribution. A paid prefix
        // never needs a position beyond the largest qualifying match.
        let mut active = [false; CELLS];
        let prefix = definition
            .awards
            .iter()
            .map(|award| award.count)
            .max()
            .unwrap_or(0);
        for line in &definition.lines {
            for (column, row) in line.rows.iter().take(prefix).enumerate() {
                active[column * 3 + row] = true;
            }
        }
        let unused = active.iter().filter(|&&used| !used).count();
        Self {
            draws,
            active,
            unused,
        }
    }

    pub(crate) fn with_active_cells(draws: CellDraws<'a>, active: [bool; CELLS]) -> Self {
        // Inactive topology positions are outside the visible outcome.
        Self {
            draws,
            active,
            unused: 0,
        }
    }

    pub(crate) fn combinations(&self) -> u64 {
        u64::from(self.draws.bound.get())
            .saturating_pow(self.active.iter().filter(|&&used| used).count() as u32)
    }

    pub(crate) fn unused_completions(&self) -> u64 {
        (self.draws.weights.len() as u64).saturating_pow(self.unused as u32)
    }

    pub(crate) fn grid(&self, mut index: u64) -> [[&'a str; 3]; 5] {
        let bound = u64::from(self.draws.bound.get());
        let tickets = self.active.map(|used| {
            if !used {
                return 0;
            }
            let ticket = (index % bound) as u32;
            index /= bound;
            ticket
        });
        self.draws.grid(tickets).expect("tickets are within bound")
    }
}
