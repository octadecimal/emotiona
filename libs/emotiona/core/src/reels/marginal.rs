use std::ops::Range;

use crate::symbols::{
    evaluate::prefer_right,
    model::{MAX_CELLS, MAX_SYMBOLS},
};

use super::{
    Direction, Error, Rules, Tier, UnreachableTier, ValidatedModel,
    forecast::{add, mul},
    model::MAX_ROWS,
};

type Reachability = [[bool; MAX_CELLS + 1]; MAX_SYMBOLS];

struct Marginal {
    moment: u128,
    reached: Reachability,
}

impl Default for Marginal {
    fn default() -> Self {
        Self {
            moment: 0,
            reached: [[false; MAX_CELLS + 1]; MAX_SYMBOLS],
        }
    }
}

impl Marginal {
    fn award(&mut self, symbol: usize, tier: Option<Tier>, mass: u128) -> Result<(), Error> {
        if let Some(tier) = tier.filter(|_| mass > 0) {
            self.reached[symbol][tier.count] = true;
            self.moment = add(self.moment, mul(u128::from(tier.award), mass)?)?;
        }
        Ok(())
    }
}

impl ValidatedModel {
    pub(super) fn marginal(&self) -> Result<(u128, Vec<UnreachableTier>), Error> {
        let marginal = match self.model().rules {
            Rules::Any => self.any_marginal()?,
            Rules::Lines { direction, .. } => self.line_marginal(direction)?,
        };
        let mut unreachable = Vec::new();
        for (index, symbol) in self.model().symbols.iter().enumerate() {
            for tier in &symbol.tiers {
                if !marginal.reached[index][tier.count] {
                    unreachable.push(UnreachableTier {
                        symbol_id: symbol.id.clone(),
                        count: tier.count,
                    });
                }
            }
        }
        Ok((marginal.moment, unreachable))
    }

    fn any_marginal(&self) -> Result<Marginal, Error> {
        let mut marginal = Marginal::default();
        let rows = self.model().rows;
        for symbol in 0..self.model().symbols.len() {
            if self.model().symbols[symbol].tiers.is_empty() {
                continue;
            }
            let mut hist = [0; MAX_CELLS + 1];
            hist[0] = 1;
            for (index, reel) in self.windows.iter().enumerate() {
                let mut occurrences = [0; MAX_ROWS + 1];
                for (window, &mass) in reel {
                    let count = window[..rows]
                        .iter()
                        .filter(|&&id| usize::from(id) == symbol)
                        .count();
                    occurrences[count] = add(occurrences[count], mass)?;
                }
                let mut next = [0; MAX_CELLS + 1];
                for (count, &prefix) in hist[..=rows * index].iter().enumerate() {
                    for (extra, &suffix) in occurrences[..=rows].iter().enumerate() {
                        next[count + extra] = add(next[count + extra], mul(prefix, suffix)?)?;
                    }
                }
                hist = next;
            }
            for (count, mass) in hist.into_iter().enumerate().skip(3) {
                marginal.award(symbol, self.tiers[symbol][count], mass)?;
            }
        }
        Ok(marginal)
    }

    fn line_marginal(&self, direction: Direction) -> Result<Marginal, Error> {
        let mut result = Marginal::default();
        let width = self.model().columns;
        let symbols = self.model().symbols.len();
        for symbol in 0..symbols {
            result.award(
                symbol,
                self.tiers[symbol][width],
                self.run_mass(0..width, symbol)?,
            )?;
        }
        match direction {
            Direction::Both => {
                for left in 1..width {
                    for right in 1..=width - left {
                        for first in 0..symbols {
                            let left_tier = self.tiers[first][left];
                            let prefix = self.run_mass(0..left, first)?;
                            if prefix == 0 {
                                continue;
                            }
                            for last in 0..symbols {
                                let right_tier = self.tiers[last][right];
                                let (symbol, tier) = if prefer_right(
                                    (left, left_tier.map_or(0, |tier| u64::from(tier.award))),
                                    (right, right_tier.map_or(0, |tier| u64::from(tier.award))),
                                ) {
                                    (last, right_tier)
                                } else {
                                    (first, left_tier)
                                };
                                if tier.is_none() {
                                    continue;
                                }
                                let suffix_start = width - right;
                                let suffix = self.run_mass(suffix_start..width, last)?;
                                let gap = self.gap_mass(left, suffix_start, first, last)?;
                                result.award(symbol, tier, mul(mul(prefix, suffix)?, gap)?)?;
                            }
                        }
                    }
                }
            }
            Direction::Left | Direction::Right => {
                for count in 3..width {
                    let (run, break_column, remaining) = if direction == Direction::Left {
                        (0..count, count, count + 1..width)
                    } else {
                        (
                            width - count..width,
                            width - count - 1,
                            0..width - count - 1,
                        )
                    };
                    let free = self.free_mass(remaining)?;
                    for symbol in 0..symbols {
                        let mass = mul(
                            self.run_mass(run.clone(), symbol)?,
                            self.length(break_column) - self.frequencies[break_column][symbol],
                        )?;
                        result.award(symbol, self.tiers[symbol][count], mul(mass, free)?)?;
                    }
                }
            }
        }
        // Each path has the same marginal even when it overlaps other paths.
        result.moment = mul(result.moment, self.stakes() as u128)?;
        Ok(result)
    }

    fn gap_mass(&self, start: usize, end: usize, left: usize, right: usize) -> Result<u128, Error> {
        match end - start {
            0 => Ok(u128::from(left != right)),
            1 => {
                let excluded = self.frequencies[start][left]
                    + if left == right {
                        0
                    } else {
                        self.frequencies[start][right]
                    };
                Ok(self.length(start) - excluded)
            }
            _ => mul(
                mul(
                    self.length(start) - self.frequencies[start][left],
                    self.length(end - 1) - self.frequencies[end - 1][right],
                )?,
                self.free_mass(start + 1..end - 1)?,
            ),
        }
    }

    fn run_mass(&self, range: Range<usize>, symbol: usize) -> Result<u128, Error> {
        self.frequencies[range]
            .iter()
            .try_fold(1, |mass, reel| mul(mass, reel[symbol]))
    }

    fn free_mass(&self, range: Range<usize>) -> Result<u128, Error> {
        self.model().strips[range]
            .iter()
            .try_fold(1, |mass, strip| mul(mass, strip.len() as u128))
    }

    fn length(&self, reel: usize) -> u128 {
        self.model().strips[reel].len() as u128
    }
}
