use super::{Discovery, Error, Generation};
use crate::{
    Amount,
    feasibility::Share,
    lines::{MatchDisposition, trace_grid},
    round::{Event, GeneratedRound, Payload, RoundError, Scope, Variable},
    win_rules::Candidate,
};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

const MAX_LEDGER_BYTES: usize = 8 * 1024 * 1024;
const MAX_EVENTS: usize = 500_000;
const EXAMPLES_PER_ROW: usize = 3;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Breakdown {
    pub coverage: Share,
    pub missing: Share,
    pub unexamined: Share,
    pub credited_rtp: Share,
    pub unexamined_rtp: Share,
    pub seeds: usize,
    pub grids: usize,
    pub patterns: usize,
    pub experiences: Vec<Experience>,
    pub awards: Vec<(Award, Contribution)>,
    pub tags: Vec<(&'static str, Contribution)>,
    pub features: Vec<(Vec<String>, Feature)>,
}

#[derive(Clone, Copy, Serialize)]
pub struct EventRef {
    pub ordinal: u32,
    pub sequence: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Experience {
    pub fingerprint: String,
    pub chance: Share,
    pub events: Vec<EventRef>,
}

#[derive(PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Award {
    mode: Vec<String>,
    rule: Option<String>,
    line: Option<String>,
    symbol: Option<String>,
}

#[derive(Serialize)]
pub struct Contribution {
    pub rtp: Share,
    pub events: Vec<EventRef>,
}

impl Default for Contribution {
    fn default() -> Self {
        Self {
            rtp: Share::zero(),
            events: Vec::new(),
        }
    }
}

impl Contribution {
    fn credit(&mut self, weight: &Share, amount: Amount, event: EventRef) {
        self.rtp = &self.rtp + &(weight * &Share::wager(amount));
        example(&mut self.events, event);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Feature {
    pub entry_probability: Share,
    pub visits_per_round: Share,
    pub retriggers_per_round: Share,
    pub rtp: Share,
    pub entries: Vec<EventRef>,
    pub retriggers: Vec<EventRef>,
}

impl Default for Feature {
    fn default() -> Self {
        Self {
            entry_probability: Share::zero(),
            visits_per_round: Share::zero(),
            retriggers_per_round: Share::zero(),
            rtp: Share::zero(),
            entries: Vec::new(),
            retriggers: Vec::new(),
        }
    }
}

fn example(examples: &mut Vec<EventRef>, event: EventRef) {
    if examples.len() < EXAMPLES_PER_ROW {
        examples.push(event);
    }
}

struct Credit<'a> {
    event: &'a Event,
    award: Award,
    requested: Amount,
    positions: Vec<[usize; 2]>,
    grid_sequence: usize,
    substitutes: Vec<[usize; 2]>,
}

impl Generation<'_> {
    pub fn breakdown(
        &self,
        discovery: &Discovery,
        payout: Option<Amount>,
    ) -> Result<Breakdown, Error> {
        let pool = self.build_pool(discovery)?;
        let mut awards = BTreeMap::<_, Contribution>::new();
        let mut tags = BTreeMap::<_, Contribution>::new();
        let mut features = BTreeMap::<_, Feature>::new();
        let mut grids = BTreeSet::new();
        let mut patterns = BTreeSet::new();
        let mut experiences = BTreeMap::new();
        let mut coverage = Share::zero();
        let mut missing = Share::zero();
        let mut unexamined = Share::zero();
        let mut credited_rtp = Share::zero();
        let mut unexamined_rtp = Share::zero();
        let mut seeds = 0;
        let mut events_left = MAX_EVENTS;
        let mut matched = payout.is_none();
        for bucket in pool
            .buckets()
            .iter()
            .filter(|bucket| payout.is_none_or(|payout| bucket.payout == payout))
        {
            matched = true;
            if bucket.outcomes.is_empty() {
                missing = &missing + &bucket.probability;
            }
            for (outcome, weight) in bucket.outcome_weights() {
                seeds += 1;
                grids.insert(&outcome.grid_hash);
                patterns.insert(&outcome.pattern_hash);
                coverage = &coverage + &weight;
                let rtp = &weight * &Share::wager(outcome.payout);
                credited_rtp = &credited_rtp + &rtp;
                let experience = experiences
                    .entry(&outcome.experience_hash)
                    .or_insert_with(|| Experience {
                        fingerprint: outcome.experience_hash.clone(),
                        chance: Share::zero(),
                        events: Vec::new(),
                    });
                experience.chance = &experience.chance + &weight;
                let round = if events_left == 0 {
                    None
                } else {
                    match self.replay_bounded(outcome, MAX_LEDGER_BYTES) {
                        Ok(round) if round.events().len() <= events_left => {
                            events_left -= round.events().len();
                            Some(round)
                        }
                        Ok(_) => {
                            events_left = 0;
                            None
                        }
                        Err(Error::Replay(RoundError::LedgerLimit)) => None,
                        Err(error) => return Err(error),
                    }
                };
                let sequence = if let Some(round) = round {
                    record_round(
                        self,
                        &round,
                        outcome.ordinal,
                        &weight,
                        &mut awards,
                        &mut tags,
                        &mut features,
                    )?
                } else {
                    unexamined = &unexamined + &weight;
                    unexamined_rtp = &unexamined_rtp + &rtp;
                    0
                };
                experience.events.push(EventRef {
                    ordinal: outcome.ordinal,
                    sequence,
                });
            }
        }
        if !matched {
            return Err(Error::InvalidRange);
        }
        if awards
            .values()
            .fold(unexamined_rtp.clone(), |sum, item| &sum + &item.rtp)
            != credited_rtp
            || (payout.is_none()
                && (&credited_rtp != pool.assigned_rtp() || &missing != pool.missing_probability()))
        {
            return Err(Error::InvalidTrace);
        }
        let mut experiences: Vec<_> = experiences.into_values().collect();
        experiences.sort_by(|a, b| {
            b.events
                .len()
                .cmp(&a.events.len())
                .then_with(|| b.chance.cmp(&a.chance))
                .then_with(|| a.fingerprint.cmp(&b.fingerprint))
        });
        Ok(Breakdown {
            coverage,
            missing,
            unexamined,
            credited_rtp,
            unexamined_rtp,
            seeds,
            grids: grids.len(),
            patterns: patterns.len(),
            experiences,
            awards: awards.into_iter().collect(),
            tags: tags.into_iter().collect(),
            features: features.into_iter().collect(),
        })
    }
}

fn record_round(
    generation: &Generation<'_>,
    round: &GeneratedRound,
    ordinal: u32,
    weight: &Share,
    awards: &mut BTreeMap<Award, Contribution>,
    tags: &mut BTreeMap<&'static str, Contribution>,
    features: &mut BTreeMap<Vec<String>, Feature>,
) -> Result<usize, Error> {
    let mut entries = BTreeSet::new();
    let mut credits = Vec::new();
    let mut classic = BTreeMap::new();
    let mut candidates: BTreeMap<&str, &Candidate> = BTreeMap::new();
    let mut collection = None;
    let mut grid = [[None; 3]; 5];
    let mut grid_sequence = 0;
    let mut first_grid = None;
    for event in round.events() {
        let reference = EventRef {
            ordinal,
            sequence: event.sequence,
        };
        match &event.payload {
            Payload::GridRevealed { columns, .. } | Payload::CellsRevealed { columns } => {
                first_grid.get_or_insert(event.sequence);
                grid_sequence = event.sequence;
                grid = columns
                    .each_ref()
                    .map(|column| column.each_ref().map(|cell| Some(cell.as_str())));
                if generation.snapshot.win_rules().is_none() {
                    let columns = columns
                        .each_ref()
                        .map(|column| column.each_ref().map(String::as_str));
                    classic = trace_grid(&generation.snapshot.snapshot().definition, &columns)
                        .into_iter()
                        .filter_map(|trace| {
                            trace
                                .matches
                                .into_iter()
                                .find(|item| item.disposition == MatchDisposition::Accepted)
                                .map(|item| (trace.line_id, item))
                        })
                        .collect();
                }
                candidates.clear();
                collection = None;
            }
            Payload::GridTransformed(change) => {
                grid_sequence = event.sequence;
                grid = change
                    .after
                    .each_ref()
                    .map(|column| column.each_ref().map(Option::as_deref));
                candidates.clear();
                collection = Some((format!("grid-{}.collection", event.sequence), change));
            }
            Payload::WinRulesEvaluated { candidates: wins } => {
                candidates = wins
                    .iter()
                    .filter(|win| win.accepted())
                    .map(|win| (win.id.as_str(), win))
                    .collect();
            }
            Payload::FeatureEntered => {
                let feature = features.entry(event.mode_path.clone()).or_default();
                feature.visits_per_round = &feature.visits_per_round + weight;
                if entries.insert(&event.mode_path) {
                    feature.entry_probability = &feature.entry_probability + weight;
                }
                example(&mut feature.entries, reference);
            }
            Payload::VariableSet {
                scope: Scope::Feature,
                id,
                previous: Some(Variable::Counter(previous)),
                value: Variable::Counter(next),
            } if generation.snapshot.free_spins().is_some()
                && id == crate::free_spins::REMAINING
                && next > previous =>
            {
                let feature = features
                    .get_mut(&event.mode_path)
                    .ok_or(Error::InvalidTrace)?;
                feature.retriggers_per_round = &feature.retriggers_per_round + weight;
                example(&mut feature.retriggers, reference);
            }
            Payload::AwardApplied { id, requested } => {
                let (rule, line, symbol, positions) = if let Some(win) = candidates.get(id.as_str())
                {
                    (
                        Some(win.rule_id.as_str()),
                        win.line_id.as_deref(),
                        Some(win.symbol_id.as_str()),
                        win.positions.as_slice(),
                    )
                } else if let Some(win) = classic.get(id.as_str()) {
                    (
                        None,
                        Some(id.as_str()),
                        Some(win.symbol_id),
                        win.positions.as_slice(),
                    )
                } else if let Some((_, change)) = collection.as_ref().filter(|(key, _)| key == id) {
                    (
                        Some(change.action.as_str()),
                        None,
                        None,
                        change.positions.as_slice(),
                    )
                } else {
                    return Err(Error::InvalidTrace);
                };
                let substitutes = positions
                    .iter()
                    .copied()
                    .filter(|&[column, row]| {
                        symbol.is_some_and(|symbol| {
                            grid[column][row].is_some_and(|cell| cell != symbol)
                        })
                    })
                    .collect();
                credits.push(Credit {
                    event,
                    award: Award {
                        mode: event.mode_path.clone(),
                        rule: rule.map(str::to_owned),
                        line: line.map(str::to_owned),
                        symbol: symbol.map(str::to_owned),
                    },
                    requested: *requested,
                    positions: positions.to_vec(),
                    grid_sequence,
                    substitutes,
                });
                if let Some(feature) = features.get_mut(&event.mode_path) {
                    feature.rtp = &feature.rtp + &(weight * &Share::wager(event.delta));
                }
            }
            _ => {}
        }
    }
    let mut uses = BTreeMap::<_, usize>::new();
    for credit in credits.iter().filter(|credit| credit.event.delta.0 > 0) {
        for &cell in &credit.positions {
            *uses.entry((credit.grid_sequence, cell)).or_default() += 1;
        }
    }
    for credit in credits {
        let Credit {
            event,
            award,
            requested,
            grid_sequence,
            substitutes,
            ..
        } = credit;
        let reference = EventRef {
            ordinal,
            sequence: event.sequence,
        };
        let delta = event.delta;
        awards
            .entry(award)
            .or_default()
            .credit(weight, delta, reference);
        let shared_wild = substitutes.iter().any(|&cell| {
            uses.get(&(grid_sequence, cell))
                .is_some_and(|&count| count > 1)
        });
        for (applies, tag) in [
            (!substitutes.is_empty(), "Wild substitution"),
            (delta.0 > 0 && shared_wild, "Shared wild"),
            (delta < requested, "Truncated award"),
        ] {
            if applies {
                tags.entry(tag)
                    .or_default()
                    .credit(weight, delta, reference);
            }
        }
    }
    first_grid.ok_or(Error::InvalidTrace)
}
