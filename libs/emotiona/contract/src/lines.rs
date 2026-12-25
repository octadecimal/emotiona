//! Lines payout rules and the natural distributions of supported sources.
use crate::{
    Amount, Award, Definition, Line,
    independent::{CELLS, CellDraws, NaturalCells},
    maximum_return::RoundAward,
    resolution::ResolvedSnapshot,
    round::{Context, Effect, Evaluation, Payload, RoundError},
};
use serde::Serialize;
use std::{
    array,
    collections::{BTreeMap, HashMap},
    num::NonZeroU32,
};

pub const LINES_EVALUATOR_VERSION: u32 = 1;
pub const MAX_EXACT_COMBINATIONS: u64 = 1_000_000;
pub const MAX_EXACT_PATH_CHECKS: u64 = 10_000_000;

type Grid<'a> = [[&'a str; 3]; 5];

pub(crate) fn cyclic_window(
    definition: &Definition,
    stops: [u32; 5],
) -> Result<Grid<'_>, RoundError> {
    if stops
        .iter()
        .zip(&definition.strips)
        .any(|(&stop, strip)| stop as usize >= strip.len())
    {
        return Err(RoundError::InvalidStop);
    }
    Ok(array::from_fn(|reel| {
        let strip = &definition.strips[reel];
        let stop = stops[reel] as usize;
        array::from_fn(|row| strip[(stop + row) % strip.len()].as_str())
    }))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum MatchDisposition {
    Accepted,
    LowerAward,
    StableTie,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchTrace<'a> {
    pub amount: Amount,
    pub positions: Vec<[usize; 2]>,
    pub disposition: MatchDisposition,
    pub symbol_id: &'a str,
    pub count: usize,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineTrace<'a> {
    pub line_id: &'a str,
    pub matched_prefix: usize,
    pub matches: Vec<MatchTrace<'a>>,
}

/// Explain all qualifying matches before the round cap is applied.
pub fn trace_stops(
    snapshot: &ResolvedSnapshot,
    stops: [u32; 5],
) -> Result<Vec<LineTrace<'_>>, RoundError> {
    let definition = &snapshot.snapshot().definition;
    let grid = cyclic_window(definition, stops)?;
    Ok(trace_grid(definition, &grid))
}

/// A rule check on a painted grid. It carries no seed or natural stop evidence.
#[derive(Debug, Serialize)]
pub struct Scenario<'a> {
    pub total: Amount,
    pub trace: Vec<LineTrace<'a>>,
}

pub fn evaluate_scenario<'a>(
    snapshot: &'a ResolvedSnapshot,
    columns: Grid<'_>,
) -> Result<Scenario<'a>, &'static str> {
    if snapshot.composed().is_some() {
        return Err("Evaluator 8 scenarios are not yet supported.");
    }
    let definition = &snapshot.snapshot().definition;
    if columns
        .iter()
        .flatten()
        .any(|symbol| !definition.symbols.iter().any(|enabled| enabled == symbol))
    {
        return Err("Paint every position with an enabled symbol.");
    }
    let trace = trace_grid(definition, &columns);
    let total = trace
        .iter()
        .flat_map(|line| &line.matches)
        .filter(|candidate| candidate.disposition == MatchDisposition::Accepted)
        .try_fold(0_u64, |sum, candidate| sum.checked_add(candidate.amount.0))
        .ok_or("The scenario award exceeds the exact payout limit.")?;
    Ok(Scenario {
        total: Amount(total),
        trace,
    })
}

pub(crate) fn trace_grid<'a>(definition: &'a Definition, grid: &Grid<'_>) -> Vec<LineTrace<'a>> {
    let evaluator = CyclicLines::new(definition);
    evaluator
        .lines
        .iter()
        .map(|line| {
            let (matched_prefix, candidates) = evaluator.candidates(line, grid);
            let winner = highest(candidates);
            let matches = candidates
                .iter()
                .map(|award| MatchTrace {
                    amount: award.amount,
                    positions: line.rows[..award.count]
                        .iter()
                        .copied()
                        .enumerate()
                        .map(|(reel, row)| [reel, row])
                        .collect(),
                    disposition: match winner {
                        Some(best) if best.count == award.count => MatchDisposition::Accepted,
                        Some(best) if best.amount == award.amount => MatchDisposition::StableTie,
                        _ => MatchDisposition::LowerAward,
                    },
                    symbol_id: &award.symbol_id,
                    count: award.count,
                })
                .collect();
            LineTrace {
                line_id: &line.id,
                matched_prefix,
                matches,
            }
        })
        .collect()
}

#[derive(Debug, PartialEq, Eq)]
pub enum EnumerationError {
    InvalidCap,
    CombinationLimit { combinations: u64, limit: u64 },
    AwardOverflow,
    MultiSpin,
    UnsupportedEvaluator,
}

#[derive(Debug, PartialEq, Eq)]
pub struct ExactDistribution {
    pub combinations: u64,
    pub counts: BTreeMap<Amount, u64>,
}

/// Count equally likely stop tuples, including those that reveal identical grids.
/// Each payout's exact probability is its count divided by `combinations`.
pub fn enumerate(
    snapshot: &ResolvedSnapshot,
    cap: Option<Amount>,
    max_combinations: u64,
) -> Result<ExactDistribution, EnumerationError> {
    let wide = enumerate_round_awards(snapshot, cap, max_combinations)?;
    let counts = wide
        .counts
        .into_iter()
        .map(|(payout, count)| {
            Ok((
                payout.as_amount().ok_or(EnumerationError::AwardOverflow)?,
                count,
            ))
        })
        .collect::<Result<_, _>>()?;
    Ok(ExactDistribution {
        combinations: wide.combinations,
        counts,
    })
}

pub struct RoundAwardDistribution {
    pub combinations: u64,
    pub counts: BTreeMap<RoundAward, u64>,
}

/// Count exact round awards, including those beyond the allocation range.
pub fn enumerate_round_awards(
    snapshot: &ResolvedSnapshot,
    cap: Option<Amount>,
    max_combinations: u64,
) -> Result<RoundAwardDistribution, EnumerationError> {
    if cap == Some(Amount(0)) {
        return Err(EnumerationError::InvalidCap);
    }
    if snapshot.is_multi_spin() {
        return Err(EnumerationError::MultiSpin);
    }
    if snapshot.composed().is_some() {
        return Err(EnumerationError::UnsupportedEvaluator);
    }
    let definition = &snapshot.snapshot().definition;
    // Resolution bounds each of the five strip lengths at 4,096, so this fits u64.
    let lengths = definition.strips.each_ref().map(|strip| strip.len() as u32);
    let win_rules = snapshot.win_rules();
    let cells = natural_cells(snapshot);
    let work = win_rules.map_or(definition.lines.len().max(1), |rules| {
        rules.work(definition)
    });
    let combinations = cells.as_ref().map_or_else(
        || lengths.into_iter().map(u64::from).product::<u64>(),
        NaturalCells::combinations,
    );
    let limit = max_combinations
        .min(MAX_EXACT_COMBINATIONS)
        .min(MAX_EXACT_PATH_CHECKS / work as u64);
    if combinations > limit {
        return Err(EnumerationError::CombinationLimit {
            combinations,
            limit,
        });
    }
    let evaluator = CyclicLines::new(definition);
    let mut stops = [0; 5];
    let mut counts = BTreeMap::new();
    for index in 0..combinations {
        let grid = cells.as_ref().map_or_else(
            || cyclic_window(definition, stops).expect("internal stops are in bounds"),
            |cells| cells.grid(index),
        );
        let total = if let Some(rules) = win_rules {
            crate::win_rules::total(&rules.evaluate(definition, &grid))
        } else {
            evaluator.total_on_grid(&grid)
        };
        let amount = RoundAward(cap.map_or(total, |amount| total.min(u128::from(amount.0))));
        *counts.entry(amount).or_default() += 1;
        for (stop, length) in stops.iter_mut().zip(lengths).rev() {
            *stop += 1;
            if *stop < length {
                break;
            }
            *stop = 0;
        }
    }
    Ok(RoundAwardDistribution {
        combinations,
        counts,
    })
}

pub(crate) fn natural_cells(snapshot: &ResolvedSnapshot) -> Option<NaturalCells<'_>> {
    if snapshot.composed().is_some() {
        return None;
    }
    let definition = &snapshot.snapshot().definition;
    let draws = CellDraws::new(definition)?;
    Some(if let Some(rules) = snapshot.win_rules() {
        NaturalCells::with_active_cells(draws, rules.active_cells())
    } else {
        NaturalCells::new(draws, definition)
    })
}

pub(crate) struct CyclicLines<'a> {
    lines: Vec<&'a Line>,
    awards: HashMap<&'a str, Vec<&'a Award>>,
}

impl<'a> CyclicLines<'a> {
    pub(crate) fn total_at(
        &self,
        definition: &Definition,
        stops: [u32; 5],
        cap: Option<Amount>,
    ) -> Result<Amount, EnumerationError> {
        let grid = cyclic_window(definition, stops).expect("internal stops are in bounds");
        let sum = self.total_on_grid(&grid);
        let total = RoundAward(cap.map_or(sum, |amount| sum.min(u128::from(amount.0))));
        total.as_amount().ok_or(EnumerationError::AwardOverflow)
    }

    pub(crate) fn raw_total_at(&self, definition: &Definition, stops: [u32; 5]) -> u128 {
        let grid = cyclic_window(definition, stops).expect("internal stops are in bounds");
        self.total_on_grid(&grid)
    }

    fn total_on_grid(&self, grid: &Grid<'_>) -> u128 {
        self.lines
            .iter()
            .filter_map(|line| self.winner(line, grid))
            .map(|award| u128::from(award.amount.0))
            .sum()
    }

    pub(crate) fn new(definition: &'a Definition) -> Self {
        let mut lines: Vec<_> = definition.lines.iter().collect();
        lines.sort_unstable_by_key(|line| &line.id);
        let mut awards: HashMap<&str, Vec<_>> = HashMap::new();
        for award in &definition.awards {
            awards.entry(&award.symbol_id).or_default().push(award);
        }
        for entries in awards.values_mut() {
            entries.sort_unstable_by_key(|award| award.count);
        }
        Self { lines, awards }
    }

    fn candidates(&self, line: &Line, grid: &Grid<'_>) -> (usize, &[&'a Award]) {
        let symbol = grid[0][line.rows[0]];
        let prefix = grid
            .iter()
            .zip(line.rows)
            .take_while(|(column, row)| column[*row] == symbol)
            .count();
        let awards = self.awards.get(symbol).map_or(&[][..], Vec::as_slice);
        (
            prefix,
            &awards[..awards.partition_point(|award| award.count <= prefix)],
        )
    }

    fn winner(&self, line: &Line, grid: &Grid<'_>) -> Option<&'a Award> {
        highest(self.candidates(line, grid).1)
    }
}

fn highest<'a>(candidates: &[&'a Award]) -> Option<&'a Award> {
    candidates
        .iter()
        .copied()
        .max_by_key(|award| (award.amount, award.count))
}

pub(crate) struct LinesEvaluator<'a> {
    cells: Option<CellDraws<'a>>,
    payouts: CyclicLines<'a>,
}

impl<'a> LinesEvaluator<'a> {
    pub(crate) fn new(definition: &'a Definition) -> Self {
        Self {
            cells: CellDraws::new(definition),
            payouts: CyclicLines::new(definition),
        }
    }
}

impl Evaluation for LinesEvaluator<'_> {
    fn version(&self) -> u32 {
        if self.cells.is_some() {
            crate::independent::EVALUATOR_VERSION
        } else {
            LINES_EVALUATOR_VERSION
        }
    }

    fn step(&self, context: &Context<'_>) -> Result<Option<Effect>, &'static str> {
        let reveal = reveal_sequence(self.cells.is_some());
        if let Some(effect) = reveal_step(context, self.cells.as_ref())? {
            return Ok(Some(effect));
        }
        let events = context.events();
        let columns = match &events[reveal].payload {
            Payload::GridRevealed { columns, .. } | Payload::CellsRevealed { columns, .. } => {
                columns
            }
            _ => return Err("missing Lines grid"),
        };
        let grid: [[&str; 3]; 5] = array::from_fn(|reel| {
            array::from_fn(|row| {
                columns
                    .get(reel)
                    .and_then(|col| col.get(row))
                    .and_then(|cell| cell.as_deref())
                    .unwrap_or("")
            })
        });
        let next = match &events[events.len() - 1].payload {
            Payload::GridRevealed { .. } | Payload::CellsRevealed { .. } => 0,
            Payload::AwardApplied { id, .. } => {
                self.payouts.lines.partition_point(|line| line.id <= *id)
            }
            _ => return Err("unexpected Lines event"),
        };
        let effect = self.payouts.lines[next..]
            .iter()
            .find_map(|line| {
                self.payouts
                    .winner(line, &grid)
                    .map(|award| Effect::Credit {
                        id: line.id.clone(),
                        amount: award.amount,
                    })
            })
            .unwrap_or(Effect::Finish);
        Ok(Some(effect))
    }
}

pub(crate) fn reveal_sequence(independent: bool) -> usize {
    2 + if independent { CELLS } else { 5 }
}

pub(crate) fn reveal_step(
    context: &Context<'_>,
    cells: Option<&CellDraws<'_>>,
) -> Result<Option<Effect>, &'static str> {
    spin_reveal_step(context.definition(), cells, &context.events()[1..])
}

/// The slice starts with the spin event, or is empty before starting the spin.
pub(crate) fn spin_reveal_step(
    definition: &Definition,
    cells: Option<&CellDraws<'_>>,
    events: &[crate::round::Event],
) -> Result<Option<Effect>, &'static str> {
    let reveal = reveal_sequence(cells.is_some()) - 1;
    let effect = match events.len() {
        0 => Effect::BeginSpin,
        step if step < reveal => {
            let reel = step - 1;
            if let Some(cells) = cells {
                return Ok(Some(Effect::Draw {
                    id: format!("cell-{}-{}", reel / 3, reel % 3),
                    bound: cells.bound,
                }));
            }
            let length = definition.strips[reel].len();
            Effect::Draw {
                id: format!("reel-{reel}"),
                bound: NonZeroU32::new(length as u32).ok_or("empty Lines strip")?,
            }
        }
        step if step == reveal => {
            let mut draws = [0; CELLS];
            for (draw, event) in draws.iter_mut().zip(&events[1..reveal]) {
                let Payload::Drawn { value, .. } = event.payload else {
                    return Err("missing Lines draw");
                };
                *draw = value;
            }
            if cells.is_some() {
                Effect::RevealCells { tickets: draws }
            } else {
                Effect::RevealLines {
                    stops: draws[..5].try_into().expect("five stops"),
                }
            }
        }
        _ => return Ok(None),
    };
    Ok(Some(effect))
}
