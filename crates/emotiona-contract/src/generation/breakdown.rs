use super::{Discovery, Error, Generation, Outcome};
use crate::{
    Amount,
    feasibility::Share,
    lines::{MatchDisposition, trace_grid},
    round::{Event, GeneratedRound, MAX_STEPS, Payload, RoundError, Scope, Variable},
    win_rules::Candidate,
};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

const MAX_LEDGER_BYTES: usize = 8 * 1024 * 1024;
const MAX_EVENTS: usize = 500_000;
const MAX_OVERSIZED_LEDGERS: usize = 4;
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
    pub events: Vec<ExperienceSeed>,
}

#[derive(Serialize)]
pub struct ExperienceSeed {
    pub ordinal: u32,
    pub sequence: Option<usize>,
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

struct InspectionBudget {
    events: usize,
    ledger_bytes: usize,
    oversized_ledgers: usize,
}

impl InspectionBudget {
    fn replay(
        &mut self,
        generation: &Generation<'_>,
        outcome: &Outcome,
    ) -> Result<Option<GeneratedRound>, Error> {
        if self.events == 0 || self.oversized_ledgers == 0 {
            return Ok(None);
        }
        match generation.replay_bounded(outcome, self.ledger_bytes) {
            Ok(round) if round.events().len() <= self.events => {
                self.events -= round.events().len();
                Ok(Some(round))
            }
            Ok(_) => {
                self.events = 0;
                Ok(None)
            }
            Err(Error::Replay(RoundError::LedgerLimit)) => {
                // A failed replay returns no event count. Charge the maximum
                // possible ledger length and separately bound these large attempts.
                self.events = self.events.saturating_sub(MAX_STEPS as usize + 2);
                self.oversized_ledgers -= 1;
                Ok(None)
            }
            Err(error) => Err(error),
        }
    }
}

impl Generation<'_> {
    pub fn breakdown(
        &self,
        discovery: &Discovery,
        payout: Option<Amount>,
    ) -> Result<Breakdown, Error> {
        self.breakdown_with_budget(
            discovery,
            payout,
            InspectionBudget {
                events: MAX_EVENTS,
                ledger_bytes: MAX_LEDGER_BYTES,
                oversized_ledgers: MAX_OVERSIZED_LEDGERS,
            },
        )
    }

    fn breakdown_with_budget(
        &self,
        discovery: &Discovery,
        payout: Option<Amount>,
        mut budget: InspectionBudget,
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
                let sequence = if let Some(round) = budget.replay(self, outcome)? {
                    Some(record_round(
                        self,
                        &round,
                        outcome.ordinal,
                        &weight,
                        &mut awards,
                        &mut tags,
                        &mut features,
                    )?)
                } else {
                    unexamined = &unexamined + &weight;
                    unexamined_rtp = &unexamined_rtp + &rtp;
                    None
                };
                experience.events.push(ExperienceSeed {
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
            Payload::GridRevealed { columns, .. } | Payload::CellsRevealed { columns, .. } => {
                first_grid.get_or_insert(event.sequence);
                grid_sequence = event.sequence;
                grid = std::array::from_fn(|reel| {
                    std::array::from_fn(|row| {
                        columns
                            .get(reel)
                            .and_then(|c| c.get(row))
                            .and_then(|cell| cell.as_deref())
                    })
                });
                if generation.snapshot.win_rules().is_none() {
                    let columns: [[&str; 3]; 5] = std::array::from_fn(|reel| {
                        std::array::from_fn(|row| grid[reel][row].unwrap_or(""))
                    });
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
                grid = std::array::from_fn(|reel| {
                    std::array::from_fn(|row| {
                        change
                            .after
                            .get(reel)
                            .and_then(|c| c.get(row))
                            .and_then(|cell| cell.as_deref())
                    })
                });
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        feasibility::{DiversityMinima, ExactTarget, PlanInput},
        generation::Settings,
        resolution::resolve_lines,
    };

    fn share(numerator: u64, denominator: u64) -> Share {
        Share::new(numerator, denominator).unwrap()
    }

    #[test]
    fn pinned_awards_and_unexamined_rtp_conserve_their_weight() {
        let snapshot =
            resolve_lines(include_str!("../../tests/fixtures/seeded-lines-v1.json")).unwrap();
        let payout = Amount(5_000_000);
        let run = Generation::prepare(
            &snapshot,
            &PlanInput {
                cap: Amount(7_000_000),
                hit_rate: None,
                rtp: None,
                exacts: vec![ExactTarget {
                    payout,
                    probability: share(1, 1),
                    minima: DiversityMinima::default(),
                }],
                ranges: vec![],
            },
            Settings {
                seed_prefix: [0; 24],
                seed_budget: 128,
                evidence_seeds: 0,
                enumeration_limit: 72,
                max_retained: 128,
                retention_policy: Default::default(),
            },
        )
        .unwrap();
        let mut discovered = run.start();
        run.scan(&mut discovered, 0..128).unwrap();
        let first = discovered.outcomes().next().unwrap();
        let second = discovered
            .outcomes()
            .find(|other| other.pattern_hash != first.pattern_hash)
            .unwrap();
        let mut selected = run.start();
        for outcome in [first, second] {
            run.scan(&mut selected, outcome.ordinal..outcome.ordinal + 1)
                .unwrap();
        }
        let first_ledger_length = run.replay(first).unwrap().events().len();
        let run = run.with_pattern_pins(BTreeMap::from([(
            payout,
            BTreeMap::from([(first.pattern_hash.clone(), 7_500)]),
        )]));

        // The two 5× awards pay on different lines. The pinned seed carries
        // 75% of the payout's probability and the other seed carries 25%.
        let full = run.breakdown(&selected, None).unwrap();
        let mut credits: Vec<_> = full.awards.into_iter().map(|(_, row)| row.rtp).collect();
        credits.sort();
        assert_eq!(credits, [share(5, 4), share(15, 4)]);

        let partial = run
            .breakdown_with_budget(
                &selected,
                None,
                InspectionBudget {
                    events: first_ledger_length,
                    ledger_bytes: MAX_LEDGER_BYTES,
                    oversized_ledgers: MAX_OVERSIZED_LEDGERS,
                },
            )
            .unwrap();
        assert_eq!(partial.coverage, share(1, 1));
        assert_eq!(partial.missing, share(0, 1));
        assert_eq!(partial.credited_rtp, share(5, 1));
        assert_eq!(partial.unexamined, share(1, 4));
        assert_eq!(partial.unexamined_rtp, share(5, 4));
        assert_eq!(partial.awards.len(), 1);
        assert_eq!(partial.awards[0].1.rtp, share(15, 4));
        let unavailable = partial
            .experiences
            .iter()
            .flat_map(|experience| &experience.events)
            .find(|seed| seed.ordinal == second.ordinal)
            .unwrap();
        assert_eq!(unavailable.sequence, None);

        let mut budget = InspectionBudget {
            events: MAX_EVENTS,
            ledger_bytes: 1,
            oversized_ledgers: 1,
        };
        assert!(budget.replay(&run, first).unwrap().is_none());
        assert_eq!(budget.events, MAX_EVENTS - MAX_STEPS as usize - 2);
        // Even a replay that fits the ledger limit cannot start once the
        // budget for failed attempts is exhausted.
        budget.ledger_bytes = MAX_LEDGER_BYTES;
        assert!(budget.replay(&run, second).unwrap().is_none());
    }
}
