use super::{Candidate, Direction, Grid, Kind, Position, Rule, WinRules, all_positions};
use crate::{require, resolution::Object};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeSet;

pub const EVALUATOR_VERSION: u32 = 6;
const MAX_PATTERNS: usize = 32;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Layout {
    heights: [usize; 5],
    inactive: Vec<Position>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum Adjacency {
    Orthogonal,
    Diagonal,
}

pub(super) fn read_layout<'de, D: Deserializer<'de>>(input: D) -> Result<Option<Layout>, D::Error> {
    Object::deserialize(input).map(|Object(layout)| Some(layout))
}

pub(super) fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    input: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(input).map(Some)
}

impl Layout {
    pub fn is_active(&self, [reel, row]: Position) -> bool {
        self.heights.get(reel).is_some_and(|&height| row < height)
            && !self.inactive.contains(&[reel, row])
    }

    pub(super) fn positions(&self) -> impl Iterator<Item = Position> + '_ {
        all_positions().filter(|&position| self.is_active(position))
    }

    pub(super) fn normalize(&mut self) -> Result<(), &'static str> {
        require(
            self.heights.iter().all(|height| (1..=3).contains(height)),
            "Use one to three rows on each of five reels",
        )?;
        self.inactive.sort_unstable();
        require(
            self.inactive.windows(2).all(|pair| pair[0] != pair[1])
                && self
                    .inactive
                    .iter()
                    .all(|&[reel, row]| self.heights.get(reel).is_some_and(|&height| row < height)),
            "Inactive cells must be unique and inside the layout",
        )?;
        require(
            (0..5).all(|reel| self.positions().any(|[column, _]| reel == column)),
            "Keep at least one active cell on each reel",
        )
    }

    pub(super) fn directional_counts(&self, direction: Direction) -> [usize; 5] {
        reels(direction).map(|reel| self.positions().filter(|&[col, _]| col == reel).count())
    }
}

impl Rule {
    pub(super) fn is_topology(&self) -> bool {
        matches!(self.kind, Kind::Ways | Kind::Pattern | Kind::Cluster)
    }

    pub(super) fn normalize_topology(
        &mut self,
        layout: Option<&Layout>,
    ) -> Result<(), &'static str> {
        require(
            (self.kind == Kind::Pattern) == self.patterns.is_some()
                && (self.kind == Kind::Cluster) == self.adjacency.is_some(),
            "Patterns need geometry and clusters need explicit adjacency",
        )?;
        if self.is_topology() {
            require(layout.is_some(), "Topology rules require an active layout")?;
        }
        if let Some(patterns) = &mut self.patterns {
            let layout = layout.ok_or("Patterns require an active layout")?;
            require(
                (1..=MAX_PATTERNS).contains(&patterns.len()),
                "Configure 1–32 patterns per rule",
            )?;
            for cells in patterns.iter_mut() {
                cells.sort_unstable();
                require(
                    !cells.is_empty()
                        && cells.iter().all(|&cell| layout.is_active(cell))
                        && cells.windows(2).all(|pair| pair[0] != pair[1])
                        && self.awards.iter().any(|award| award.count == cells.len()),
                    "Each pattern needs distinct active cells and an award at its size",
                )?;
            }
            patterns.sort_unstable();
            require(
                patterns.windows(2).all(|pair| pair[0] != pair[1]),
                "Duplicate pattern geometry",
            )?;
        }
        Ok(())
    }

    pub(super) fn topology_work(&self, layout: &Layout) -> usize {
        let per_symbol = match self.kind {
            Kind::Ways => directions(self.direction)
                .map(|direction| {
                    let counts = layout.directional_counts(direction);
                    self.awards
                        .iter()
                        .map(|award| counts[..award.count].iter().product::<usize>())
                        .sum::<usize>()
                })
                .sum(),
            Kind::Cluster => self
                .awards
                .iter()
                .map(|award| layout.positions().count() / award.count)
                .sum(),
            Kind::Pattern => self.patterns.as_ref().map_or(0, Vec::len),
            _ => unreachable!("only topology rules have topology work"),
        };
        per_symbol * self.symbols.len()
    }
}

fn reels(direction: Direction) -> [usize; 5] {
    if direction == Direction::RightToLeft {
        [4, 3, 2, 1, 0]
    } else {
        [0, 1, 2, 3, 4]
    }
}

fn directions(configured: Direction) -> impl Iterator<Item = Direction> {
    [Direction::LeftToRight, Direction::RightToLeft]
        .into_iter()
        .filter(move |&direction| configured == Direction::Both || configured == direction)
}

impl WinRules {
    pub(super) fn topology_candidates(
        &self,
        layout: &Layout,
        grid: &Grid<'_>,
        rule: &Rule,
    ) -> Vec<Candidate> {
        let mut candidates = Vec::new();
        for symbol in rule.symbols.iter().filter(|symbol| self.own_pay(symbol)) {
            let matches = |[reel, row]: Position| self.matches(grid[reel][row], symbol);
            let matched: Vec<_> = layout.positions().filter(|&cell| matches(cell)).collect();
            let mut add = |cells, amount| {
                candidates.push(self.candidate(rule, grid, None, symbol, cells, amount));
            };
            match rule.kind {
                Kind::Ways => {
                    for direction in directions(rule.direction) {
                        let columns = reels(direction).map(|reel| {
                            matched
                                .iter()
                                .copied()
                                .filter(|cell| cell[0] == reel)
                                .collect::<Vec<_>>()
                        });
                        let span = columns
                            .iter()
                            .take_while(|column| !column.is_empty())
                            .count();
                        if let Some(award) =
                            rule.awards.iter().rev().find(|award| award.count <= span)
                        {
                            ways(&columns[..award.count], &mut Vec::new(), &mut |cells| {
                                add(cells, award.amount)
                            });
                        }
                    }
                }
                Kind::Pattern => {
                    for cells in rule
                        .patterns
                        .iter()
                        .flatten()
                        .filter(|cells| cells.iter().all(|&cell| matches(cell)))
                    {
                        if let Some(award) =
                            rule.awards.iter().find(|award| award.count == cells.len())
                        {
                            add(cells.clone(), award.amount);
                        }
                    }
                }
                Kind::Cluster => {
                    let adjacency = rule.adjacency.expect("validated cluster adjacency");
                    for cells in components(&matched, adjacency) {
                        if let Some(award) =
                            rule.awards.iter().find(|award| award.count == cells.len())
                        {
                            add(cells, award.amount);
                        }
                    }
                }
                _ => unreachable!("only topology rules generate topology candidates"),
            }
        }
        candidates
    }

    pub(crate) fn project_grid<'a>(
        &self,
        grid: &'a [[String; 3]; 5],
    ) -> Option<[[Option<&'a str>; 3]; 5]> {
        let layout = self.layout()?;
        Some(std::array::from_fn(|reel| {
            std::array::from_fn(|row| {
                layout
                    .is_active([reel, row])
                    .then_some(grid[reel][row].as_str())
            })
        }))
    }
}

fn ways(
    columns: &[Vec<Position>],
    selected: &mut Vec<Position>,
    add: &mut impl FnMut(Vec<Position>),
) {
    if let Some((column, rest)) = columns.split_first() {
        for &cell in column {
            selected.push(cell);
            ways(rest, selected, add);
            selected.pop();
        }
    } else {
        add(selected.clone());
    }
}

fn components(matched: &[Position], adjacency: Adjacency) -> Vec<Vec<Position>> {
    let mut remaining: BTreeSet<_> = matched.iter().copied().collect();
    let mut components = Vec::new();
    while let Some(first) = remaining.pop_first() {
        let mut component = vec![first];
        let mut index = 0;
        while let Some(&[reel, row]) = component.get(index) {
            remaining.retain(|&cell @ [column, position]| {
                let dx = reel.abs_diff(column);
                let dy = row.abs_diff(position);
                let adjacent = match adjacency {
                    Adjacency::Orthogonal => dx + dy == 1,
                    Adjacency::Diagonal => dx.max(dy) == 1,
                };
                if adjacent {
                    component.push(cell);
                }
                !adjacent
            });
            index += 1;
        }
        component.sort_unstable();
        components.push(component);
    }
    components
}
