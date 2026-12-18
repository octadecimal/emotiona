mod topology;

use topology::{Adjacency, present, read_layout};
pub use topology::{EVALUATOR_VERSION as TOPOLOGY_EVALUATOR_VERSION, Layout};

use crate::{
    Amount, Definition,
    independent::CellDraws,
    lines::{reveal_sequence, reveal_step},
    require,
    resolution::{Object, valid_id},
};
use serde::{Deserialize, Deserializer, Serialize};
use std::{
    cmp::Reverse,
    collections::{BTreeMap, BTreeSet},
};

pub const EVALUATOR_VERSION: u32 = 4;
const MAX_CANDIDATES: usize = 4_000;
type Grid<'a> = [[&'a str; 3]; 5];
type Position = [usize; 2];

macro_rules! choices {
    ($name:ident { $($variant:ident),+ $(,)? }) => {
        #[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
        #[serde(rename_all = "kebab-case")]
        enum $name { $($variant),+ }
    };
}

choices!(Between {
    Sum,
    Highest,
    Priority
});
choices!(Stack {
    Highest,
    AdditiveBonus,
    Product
});
choices!(Kind {
    Line,
    Scatter,
    Count,
    Ways,
    Pattern,
    Cluster
});
choices!(Direction {
    LeftToRight,
    RightToLeft,
    Both
});
choices!(Within {
    HighestPerPath,
    Highest,
    Sum
});
choices!(Scope {
    Match,
    Substitution,
    Grid
});

fn objects<'de, D: Deserializer<'de>, T: Deserialize<'de>>(input: D) -> Result<Vec<T>, D::Error> {
    Vec::<Object<T>>::deserialize(input)
        .map(|items| items.into_iter().map(|Object(item)| item).collect())
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WinRules {
    between: Between,
    stack: Stack,
    #[serde(deserialize_with = "objects")]
    wilds: Vec<Wild>,
    #[serde(deserialize_with = "objects")]
    multipliers: Vec<Multiplier>,
    #[serde(deserialize_with = "objects")]
    rules: Vec<Rule>,
    #[serde(
        default,
        deserialize_with = "read_layout",
        skip_serializing_if = "Option::is_none"
    )]
    layout: Option<Layout>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Wild {
    symbol_id: String,
    excludes: Vec<String>,
    own_pay: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Multiplier {
    symbol_id: String,
    factor: u32,
    scope: Scope,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Rule {
    id: String,
    kind: Kind,
    direction: Direction,
    minimum: usize,
    priority: u16,
    exclusive: bool,
    overlap: bool,
    within: Within,
    symbols: Vec<String>,
    #[serde(deserialize_with = "objects")]
    awards: Vec<GridAward>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    adjacency: Option<Adjacency>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    patterns: Option<Vec<Vec<Position>>>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct GridAward {
    count: usize,
    amount: Amount,
}

impl WinRules {
    pub fn layout(&self) -> Option<&Layout> {
        self.layout.as_ref()
    }

    pub(crate) fn has_non_line_awards(&self) -> bool {
        self.rules
            .iter()
            .any(|rule| rule.kind != Kind::Line && !rule.awards.is_empty())
    }

    /// Returns all non-line rule awards sorted by `(rule_id, count)`.
    pub(crate) fn non_line_awards(&self) -> Vec<(String, usize, Amount)> {
        let mut out = Vec::new();
        for rule in &self.rules {
            if rule.kind != Kind::Line {
                for award in &rule.awards {
                    out.push((rule.id.clone(), award.count, award.amount));
                }
            }
        }
        out.sort_unstable_by(|a, b| (a.0.as_str(), a.1).cmp(&(b.0.as_str(), b.1)));
        out
    }

    /// Clones these rules, updates matching non-line `rule.awards`, and re-normalizes.
    pub(crate) fn with_patched_awards(
        &self,
        definition: &Definition,
        updates: &BTreeMap<(String, usize), Amount>,
    ) -> Result<Self, &'static str> {
        let mut next = self.clone();
        for rule in &mut next.rules {
            if rule.kind != Kind::Line {
                for award in &mut rule.awards {
                    if let Some(&amount) = updates.get(&(rule.id.clone(), award.count)) {
                        award.amount = amount;
                    }
                }
            }
        }
        next.normalize(definition)?;
        Ok(next)
    }

    pub(crate) fn version(&self) -> u32 {
        if self.layout.is_some() {
            TOPOLOGY_EVALUATOR_VERSION
        } else {
            EVALUATOR_VERSION
        }
    }

    pub(crate) fn active_cells(&self) -> [bool; 15] {
        std::array::from_fn(|cell| {
            self.layout()
                .is_none_or(|layout| layout.is_active([cell / 3, cell % 3]))
        })
    }

    fn positions(&self) -> impl Iterator<Item = Position> + '_ {
        all_positions().filter(|&position| {
            self.layout()
                .is_none_or(|layout| layout.is_active(position))
        })
    }

    pub(crate) fn normalize(&mut self, definition: &Definition) -> Result<(), &'static str> {
        self.normalize_with_multiplier(definition, 1)
    }

    pub(crate) fn normalize_with_multiplier(
        &mut self,
        definition: &Definition,
        multiplier: u32,
    ) -> Result<(), &'static str> {
        if let Some(layout) = &mut self.layout {
            layout.normalize()?;
        }
        let cell_count = self.positions().count();
        let enabled = |id: &String| definition.symbols.contains(id);
        let references = |ids: &mut Vec<String>| {
            ids.sort_unstable();
            require(
                ids.windows(2).all(|pair| pair[0] != pair[1]) && ids.iter().all(enabled),
                "Win Rules need unique enabled symbols",
            )
        };
        self.wilds
            .sort_unstable_by(|a, b| a.symbol_id.cmp(&b.symbol_id));
        self.multipliers
            .sort_unstable_by(|a, b| a.symbol_id.cmp(&b.symbol_id));
        require(
            self.wilds
                .windows(2)
                .all(|pair| pair[0].symbol_id != pair[1].symbol_id)
                && self
                    .multipliers
                    .windows(2)
                    .all(|pair| pair[0].symbol_id != pair[1].symbol_id),
            "Duplicate wild or multiplier symbol",
        )?;
        for wild in &mut self.wilds {
            require(enabled(&wild.symbol_id), "Unknown wild symbol")?;
            references(&mut wild.excludes)?;
        }
        for bonus in &self.multipliers {
            require(
                enabled(&bonus.symbol_id) && (2..=16).contains(&bonus.factor),
                "Invalid multiplier symbol or factor (2–16)",
            )?;
        }
        require(
            (1..=8).contains(&self.rules.len()),
            "Configure one to eight win rules",
        )?;
        self.rules.sort_unstable_by(|a, b| {
            (Reverse(a.priority), &a.id).cmp(&(Reverse(b.priority), &b.id))
        });
        let mut ids = BTreeSet::new();
        for rule in &mut self.rules {
            require(
                valid_id(&rule.id) && ids.insert(rule.id.clone()),
                "Invalid or duplicate rule ID",
            )?;
            references(&mut rule.symbols)?;
            let limit = if matches!(rule.kind, Kind::Line | Kind::Ways) {
                5
            } else {
                cell_count
            };
            require(
                (1..=limit).contains(&rule.minimum),
                "Invalid minimum match count",
            )?;
            if rule.kind == Kind::Line {
                require(rule.awards.is_empty(), "Line rules use the paytable")?;
                require(
                    self.layout.as_ref().is_none_or(|layout| {
                        definition.lines.iter().all(|line| {
                            line.rows
                                .iter()
                                .enumerate()
                                .all(|(reel, &row)| layout.is_active([reel, row]))
                        })
                    }),
                    "Enabled paylines must use active cells",
                )?;
            } else {
                require(
                    !rule.symbols.is_empty()
                        && (rule.kind == Kind::Ways || rule.direction == Direction::LeftToRight)
                        && !rule.awards.is_empty(),
                    "Grid rules need qualifying symbols and awards",
                )?;
                rule.awards.sort_unstable_by_key(|award| award.count);
                require(
                    rule.awards
                        .windows(2)
                        .all(|pair| pair[0].count != pair[1].count)
                        && rule.awards.iter().all(|award| {
                            (rule.minimum..=limit).contains(&award.count) && award.amount.0 > 0
                        }),
                    "Grid awards need unique qualifying counts and positive amounts",
                )?;
            }
            rule.normalize_topology(self.layout.as_ref())?;
        }
        require(
            self.work(definition) <= MAX_CANDIDATES,
            "Win Rules exceed the 4000 candidate limit",
        )?;
        let factor = |grid: bool| {
            self.multipliers
                .iter()
                .filter(|bonus| !grid || bonus.scope == Scope::Grid)
                .map(|bonus| u128::from(bonus.factor))
                .max()
                .unwrap_or(1)
        };
        let grid_factor = factor(true);
        let match_factor = factor(false);
        let scale = |count: u32| match self.stack {
            Stack::Highest => match_factor,
            Stack::AdditiveBonus => {
                1 + u128::from(count) * (match_factor - 1)
                    + u128::from(cell_count as u32 - count) * (grid_factor - 1)
            }
            Stack::Product => match_factor.pow(count) * grid_factor.pow(cell_count as u32 - count),
        };
        require(
            self.rules.iter().all(|rule| {
                self.amounts(rule, definition).all(|(count, amount)| {
                    u128::from(amount.0) * scale(count as u32)
                        <= u128::from(u64::MAX / u64::from(multiplier))
                })
            }),
            "A multiplied award can exceed the exact payout limit",
        )
    }

    fn amounts<'a>(
        &'a self,
        rule: &'a Rule,
        definition: &'a Definition,
    ) -> impl Iterator<Item = (usize, Amount)> + 'a {
        definition
            .awards
            .iter()
            .filter(|award| {
                rule.kind == Kind::Line && line_qualifies(rule, &award.symbol_id, award.count)
            })
            .map(|award| (award.count, award.amount))
            .chain(rule.awards.iter().map(|award| (award.count, award.amount)))
    }

    pub(crate) fn work(&self, definition: &Definition) -> usize {
        self.rules
            .iter()
            .map(|rule| {
                if rule.kind == Kind::Line {
                    self.amounts(rule, definition).count()
                        * definition.lines.len()
                        * if rule.direction == Direction::Both {
                            2
                        } else {
                            1
                        }
                } else if rule.is_topology() {
                    rule.topology_work(self.layout().expect("validated topology layout"))
                } else {
                    rule.awards.len() * rule.symbols.len()
                }
            })
            .sum::<usize>()
            .max(1)
    }

    fn candidates<'a>(
        &'a self,
        definition: &'a Definition,
        grid: &Grid<'_>,
        rule: &'a Rule,
    ) -> Vec<Candidate> {
        if rule.is_topology() {
            return self.topology_candidates(
                self.layout().expect("validated topology layout"),
                grid,
                rule,
            );
        }
        let mut candidates = Vec::new();
        if rule.kind == Kind::Line {
            let mut lines: Vec<_> = definition.lines.iter().collect();
            lines.sort_unstable_by_key(|line| &line.id);
            for line in lines {
                for direction in [Direction::LeftToRight, Direction::RightToLeft] {
                    if rule.direction != Direction::Both && rule.direction != direction {
                        continue;
                    }
                    for award in &definition.awards {
                        let symbol = &award.symbol_id;
                        if !line_qualifies(rule, symbol, award.count) || !self.own_pay(symbol) {
                            continue;
                        }
                        let positions: Vec<_> = (0..award.count)
                            .map(|offset| {
                                let reel = if direction == Direction::LeftToRight {
                                    offset
                                } else {
                                    4 - offset
                                };
                                [reel, line.rows[reel]]
                            })
                            .collect();
                        if positions
                            .iter()
                            .all(|&[reel, row]| self.matches(grid[reel][row], symbol))
                        {
                            candidates.push(self.candidate(
                                rule,
                                grid,
                                Some(&line.id),
                                symbol,
                                positions,
                                award.amount,
                            ));
                        }
                    }
                }
            }
        } else {
            for symbol in &rule.symbols {
                if !self.own_pay(symbol) {
                    continue;
                }
                let positions: Vec<_> = self
                    .positions()
                    .filter(|&[reel, row]| grid[reel][row] == symbol)
                    .collect();
                for award in &rule.awards {
                    if positions.len() == award.count
                        || (rule.kind == Kind::Scatter && positions.len() > award.count)
                    {
                        candidates.push(self.candidate(
                            rule,
                            grid,
                            None,
                            symbol,
                            positions[..award.count].to_vec(),
                            award.amount,
                        ));
                    }
                }
            }
        }
        candidates
    }

    fn own_pay(&self, symbol: &str) -> bool {
        self.wilds
            .iter()
            .find(|wild| wild.symbol_id == symbol)
            .is_none_or(|wild| wild.own_pay)
    }

    fn matches(&self, actual: &str, symbol: &str) -> bool {
        actual == symbol
            || self.wilds.iter().any(|wild| {
                wild.symbol_id == actual && !wild.excludes.iter().any(|id| id == symbol)
            })
    }

    fn candidate(
        &self,
        rule: &Rule,
        grid: &Grid<'_>,
        line: Option<&String>,
        symbol: &str,
        positions: Vec<Position>,
        base: Amount,
    ) -> Candidate {
        let mask = mask(&positions);
        let mut bonuses = Vec::new();
        for position @ [reel, row] in self.positions() {
            let actual = grid[reel][row];
            let matched = mask & bit(position) != 0;
            if let Some(bonus) = self
                .multipliers
                .iter()
                .find(|bonus| bonus.symbol_id == actual)
            {
                let qualifies = match bonus.scope {
                    Scope::Grid => true,
                    Scope::Match => matched,
                    Scope::Substitution => matched && actual != symbol,
                };
                if qualifies {
                    bonuses.push(Bonus {
                        position,
                        factor: bonus.factor,
                    });
                }
            }
        }
        let factors = bonuses.iter().map(|bonus| u64::from(bonus.factor));
        let multiplier = match self.stack {
            Stack::Highest => factors.max().unwrap_or(1),
            Stack::AdditiveBonus => 1 + factors.map(|factor| factor - 1).sum::<u64>(),
            Stack::Product => factors.product(),
        };
        Candidate {
            id: String::new(),
            rule_id: rule.id.clone(),
            line_id: line.cloned(),
            symbol_id: symbol.to_owned(),
            positions,
            base,
            bonuses,
            multiplier: Amount(multiplier),
            amount: Amount(base.0 * multiplier),
            disposition: Disposition::Accepted,
        }
    }

    pub fn evaluate(&self, definition: &Definition, grid: &Grid<'_>) -> Vec<Candidate> {
        let mut trace = Vec::new();
        let mut used = Vec::<(usize, u16)>::new();
        for (rule_index, rule) in self.rules.iter().enumerate() {
            let mut candidates = self.candidates(definition, grid, rule);
            candidates.sort_by(|a, b| rank(a).cmp(&rank(b)));
            let mut best = BTreeMap::new();
            let mut matches = BTreeSet::new();
            let mut occupied = 0_u16;
            for candidate in &mut candidates {
                let cells = mask(&candidate.positions);
                let path = if rule.is_topology() {
                    ("", cells)
                } else {
                    (
                        candidate.line_id.as_deref().unwrap_or(&candidate.symbol_id),
                        0,
                    )
                };
                let group = if rule.within == Within::Highest {
                    ("", 0)
                } else {
                    path
                };
                candidate.disposition =
                    if !matches.insert((path, &candidate.symbol_id, cells, candidate.base)) {
                        Disposition::Duplicate
                    } else if let Some(&amount) = best.get(&group) {
                        if amount == candidate.amount {
                            Disposition::StableTie
                        } else {
                            Disposition::LowerAward
                        }
                    } else if used
                        .iter()
                        .any(|&(index, _)| rule.exclusive || self.rules[index].exclusive)
                    {
                        Disposition::Exclusive
                    } else if used.iter().any(|&(index, other)| {
                        (!rule.overlap || !self.rules[index].overlap) && other & cells != 0
                    }) || (!rule.overlap && occupied & cells != 0)
                    {
                        Disposition::Overlap
                    } else {
                        if rule.within != Within::Sum {
                            best.insert(group, candidate.amount);
                        }
                        occupied |= cells;
                        Disposition::Accepted
                    };
            }
            if occupied != 0 {
                used.push((rule_index, occupied));
            }
            trace.extend(candidates);
        }
        // Resolve across rules after within-rule selection and priority conflicts.
        let mut totals = vec![0_u128; self.rules.len()];
        for (rule_index, rule) in self.rules.iter().enumerate() {
            totals[rule_index] = trace
                .iter()
                .filter(|candidate| candidate.accepted() && candidate.rule_id == rule.id)
                .map(|candidate| u128::from(candidate.amount.0))
                .sum();
        }
        let paying_rules = totals.iter().enumerate().filter(|&(_, total)| *total > 0);
        let winner = match self.between {
            Between::Sum => None,
            Between::Priority => paying_rules.map(|(index, _)| index).next(),
            Between::Highest => paying_rules
                .max_by_key(|&(index, total)| (total, Reverse(index)))
                .map(|(index, _)| index),
        }
        .map(|index| &self.rules[index].id);
        for (index, candidate) in trace.iter_mut().enumerate() {
            candidate.id = format!("win-{index}");
            if candidate.accepted() && winner.is_some_and(|winner| winner != &candidate.rule_id) {
                candidate.disposition = Disposition::OtherRule;
            }
        }
        trace
    }
}

fn line_qualifies(rule: &Rule, symbol: &str, count: usize) -> bool {
    count >= rule.minimum && (rule.symbols.is_empty() || rule.symbols.iter().any(|id| id == symbol))
}

fn all_positions() -> impl Iterator<Item = Position> {
    (0..5).flat_map(|reel| (0..3).map(move |row| [reel, row]))
}

fn bit([reel, row]: Position) -> u16 {
    1 << (reel * 3 + row)
}

fn mask(positions: &[Position]) -> u16 {
    positions
        .iter()
        .fold(0, |mask, &position| mask | bit(position))
}

fn rank(candidate: &Candidate) -> (Reverse<Amount>, Reverse<usize>, &str, Option<&str>) {
    (
        Reverse(candidate.amount),
        Reverse(candidate.positions.len()),
        &candidate.symbol_id,
        candidate.line_id.as_deref(),
    )
}

choices!(Disposition {
    Accepted,
    Duplicate,
    StableTie,
    LowerAward,
    Exclusive,
    Overlap,
    OtherRule
});

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub id: String,
    pub rule_id: String,
    pub line_id: Option<String>,
    pub symbol_id: String,
    pub positions: Vec<Position>,
    pub base: Amount,
    bonuses: Vec<Bonus>,
    multiplier: Amount,
    pub amount: Amount,
    disposition: Disposition,
}

impl Candidate {
    pub fn accepted(&self) -> bool {
        self.disposition == Disposition::Accepted
    }
}

#[derive(Debug, Serialize)]
struct Bonus {
    position: Position,
    factor: u32,
}

pub(crate) struct RuleRound<'a> {
    rules: &'a WinRules,
    cells: Option<CellDraws<'a>>,
}

impl<'a> RuleRound<'a> {
    pub(crate) fn new(definition: &'a Definition, rules: &'a WinRules) -> Self {
        Self {
            rules,
            cells: CellDraws::new(definition),
        }
    }
}

impl crate::round::Evaluation for RuleRound<'_> {
    fn version(&self) -> u32 {
        self.rules.version()
    }

    fn step(
        &self,
        context: &crate::round::Context<'_>,
    ) -> Result<Option<crate::round::Effect>, &'static str> {
        use crate::round::{Effect, Payload};
        if let Some(effect) = reveal_step(context, self.cells.as_ref())? {
            return Ok(Some(effect));
        }
        let events = context.events();
        if let Payload::GridRevealed { columns, .. } | Payload::CellsRevealed { columns } =
            &events[events.len() - 1].payload
        {
            let grid = columns
                .each_ref()
                .map(|column| column.each_ref().map(String::as_str));
            return Ok(Some(Effect::EvaluateWinRules {
                candidates: self.rules.evaluate(context.definition(), &grid),
            }));
        }
        let Some(Payload::WinRulesEvaluated { candidates }) = events
            .get(reveal_sequence(self.cells.is_some()) + 1)
            .map(|event| &event.payload)
        else {
            return Err("missing Win Rules trace");
        };
        let next = match &events[events.len() - 1].payload {
            Payload::WinRulesEvaluated { .. } => 0,
            Payload::AwardApplied { id, .. } => {
                id.strip_prefix("win-")
                    .and_then(|index| index.parse::<usize>().ok())
                    .ok_or("invalid Win Rules credit")?
                    + 1
            }
            _ => return Err("unexpected Win Rules event"),
        };
        Ok(Some(
            candidates[next..]
                .iter()
                .find(|candidate| candidate.accepted())
                .map_or(Effect::Finish, |candidate| Effect::Credit {
                    id: candidate.id.clone(),
                    amount: candidate.amount,
                }),
        ))
    }
}

pub fn total(candidates: &[Candidate]) -> u128 {
    candidates
        .iter()
        .filter(|candidate| candidate.accepted())
        .map(|candidate| u128::from(candidate.amount.0))
        .sum()
}
