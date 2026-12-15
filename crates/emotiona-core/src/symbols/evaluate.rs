use std::num::NonZeroU64;

use super::model::{MAX_CELLS, MAX_SYMBOLS};
use super::stream::Domain;
use super::{Direction, Error, PayoutKey, Rules, Tier, ValidatedModel};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Edge {
    Left,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WinningRule {
    Any,
    Line { path: usize, edge: Edge },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Award {
    hundredths: u64,
    stakes: usize,
}

impl Award {
    pub(super) fn from_total(hundredths: u64, stakes: usize) -> Self {
        Self { hundredths, stakes }
    }

    pub fn hundredths(self) -> u64 {
        self.hundredths
    }

    pub fn stakes(self) -> usize {
        self.stakes
    }

    pub fn key(self) -> PayoutKey {
        PayoutKey::new(
            self.hundredths,
            NonZeroU64::new(100 * self.stakes as u64).unwrap(),
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Win<'a> {
    pub symbol_id: &'a str,
    pub count: usize,
    pub tier: Tier,
    pub rule: WinningRule,
    /// Zero-based [row, column] pairs in evaluation order.
    pub cells: Vec<[usize; 2]>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Detail<'a> {
    pub seed: u32,
    /// Symbol IDs in row-major order.
    pub cells: Vec<&'a str>,
    pub wins: Vec<Win<'a>>,
    pub award: Award,
}

#[derive(Clone, Copy)]
struct Match {
    symbol: usize,
    count: usize,
    tier: Tier,
}

impl ValidatedModel {
    /// Evaluate one complete row-major grid. Each cell is an index into
    /// the canonical symbol list, obtainable through [Self::symbol_index].
    pub fn evaluate_grid(&self, grid: &[u8]) -> Result<Award, Error> {
        if grid.len() != self.cells()
            || grid
                .iter()
                .any(|&symbol| usize::from(symbol) >= self.model().symbols.len())
        {
            return Err(Error::InvalidGrid);
        }
        Ok(Award::from_total(self.total_award(grid), self.stakes()))
    }

    /// Stream actual draws with one scratch grid. The callback runs in draw
    /// order, with the first draw at seed. A zero budget invokes no callbacks.
    pub fn draw_awards(
        &self,
        seed: u32,
        budget: u32,
        visit: impl FnMut(u32, Award),
    ) -> Result<(), Error> {
        self.preflight(seed, budget, 0)?;
        let stakes = self.stakes();
        let mut visit = visit;
        self.stream_awards(Domain::Actual, seed, budget, |seed, raw| {
            visit(seed, Award::from_total(raw, stakes));
        })
    }

    /// Recreate the actual seed's grid and only the winning evidence.
    pub fn inspect_seed(&self, seed: u32) -> Result<Detail<'_>, Error> {
        let mut grid = [0; MAX_CELLS];
        let grid = &mut grid[..self.cells()];
        self.sample(Domain::Actual, seed.into(), grid)?;
        let columns = self.model().columns;
        let coordinate = |index| [index / columns, index % columns];
        let id = |index: usize| self.model().symbols[index].id.as_str();
        let mut wins = Vec::new();
        let total = self.evaluate(grid, |matched, rule| {
            let cells = match rule {
                WinningRule::Any => grid
                    .iter()
                    .enumerate()
                    .filter(|&(_, &symbol)| usize::from(symbol) == matched.symbol)
                    .map(|(index, _)| coordinate(index))
                    .collect(),
                WinningRule::Line {
                    path,
                    edge: Edge::Left,
                } => self.paths[path]
                    .iter()
                    .take(matched.count)
                    .map(|&index| coordinate(index))
                    .collect(),
                WinningRule::Line {
                    path,
                    edge: Edge::Right,
                } => self.paths[path]
                    .iter()
                    .rev()
                    .take(matched.count)
                    .map(|&index| coordinate(index))
                    .collect(),
            };
            wins.push(Win {
                symbol_id: id(matched.symbol),
                count: matched.count,
                tier: matched.tier,
                rule,
                cells,
            });
        });
        Ok(Detail {
            seed,
            cells: grid.iter().map(|&symbol| id(usize::from(symbol))).collect(),
            wins,
            award: Award::from_total(total, self.stakes()),
        })
    }

    pub(super) fn stream_awards(
        &self,
        domain: Domain,
        seed: u32,
        budget: u32,
        mut visit: impl FnMut(u32, u64),
    ) -> Result<(), Error> {
        let mut scratch = [0; MAX_CELLS];
        let grid = &mut scratch[..self.cells()];
        for offset in 0..budget {
            let draw_seed = seed + offset;
            self.sample(domain, draw_seed.into(), grid)?;
            visit(draw_seed, self.total_award(grid));
        }
        Ok(())
    }

    pub(super) fn total_award(&self, grid: &[u8]) -> u64 {
        self.evaluate(grid, |_, _| {})
    }

    pub(super) fn tier_award(&self, symbol: usize, count: usize) -> u64 {
        self.tiers[symbol][count].map_or(0, |tier| u64::from(tier.award))
    }

    // Only a compact winner is produced per component. The hot path's visitor
    // is a no-op, so it never builds winning coordinate arrays or retains grids.
    fn evaluate(&self, grid: &[u8], mut visit: impl FnMut(Match, WinningRule)) -> u64 {
        let mut total = 0;
        match self.model().rules {
            Rules::Any => {
                let mut counts = [0; MAX_SYMBOLS];
                for &symbol in grid {
                    counts[usize::from(symbol)] += 1;
                }
                for (symbol, &count) in counts.iter().take(self.model().symbols.len()).enumerate() {
                    if let Some(tier) = self.tiers[symbol][count] {
                        total += u64::from(tier.award);
                        visit(
                            Match {
                                symbol,
                                count,
                                tier,
                            },
                            WinningRule::Any,
                        );
                    }
                }
            }
            Rules::Lines { direction, .. } => {
                for (path, cells) in self.paths.iter().enumerate() {
                    if let Some((matched, edge)) = self.line_winner(grid, cells, direction) {
                        total += u64::from(matched.tier.award);
                        visit(matched, WinningRule::Line { path, edge });
                    }
                }
            }
        }
        total
    }

    fn line_winner(
        &self,
        grid: &[u8],
        path: &[usize],
        direction: Direction,
    ) -> Option<(Match, Edge)> {
        let left = || self.edge_match(grid, path.iter().copied());
        let right = || self.edge_match(grid, path.iter().rev().copied());
        match direction {
            Direction::Left => left().map(|matched| (matched, Edge::Left)),
            Direction::Right => right().map(|matched| (matched, Edge::Right)),
            Direction::Both => {
                let left = left();
                if let Some(matched) = left.filter(|matched| matched.count == path.len()) {
                    return Some((matched, Edge::Left));
                }
                let right = right();
                match (left, right) {
                    (Some(left), Some(right))
                        if prefer_right(
                            (left.count, u64::from(left.tier.award)),
                            (right.count, u64::from(right.tier.award)),
                        ) =>
                    {
                        Some((right, Edge::Right))
                    }
                    (Some(left), _) => Some((left, Edge::Left)),
                    (None, right) => right.map(|matched| (matched, Edge::Right)),
                }
            }
        }
    }

    fn edge_match(&self, grid: &[u8], mut cells: impl Iterator<Item = usize>) -> Option<Match> {
        let symbol = usize::from(grid[cells.next().unwrap()]);
        let count = 1 + cells
            .take_while(|&cell| usize::from(grid[cell]) == symbol)
            .count();
        self.tiers[symbol][count].map(|tier| Match {
            symbol,
            count,
            tier,
        })
    }
}

/// Payable ends compete on actual run length, then award, then left.
pub(super) fn prefer_right(left: (usize, u64), right: (usize, u64)) -> bool {
    right.1 > 0 && (left.1 == 0 || right > left)
}
