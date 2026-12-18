use super::{Error, Generation, digest_hex, is_zero, retention::RetentionTracker};
use crate::{
    Amount,
    maximum_return::{MaximumReturnStats, RoundAward},
    round::{GeneratedRound, Payload, play_resolved_round_with_event_budget},
    stream::Seed,
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, ops::Range};

const MAX_CHECKPOINT_BYTES: usize = 512 * 1024;

/// Replay inputs and fingerprints. The trace hash binds the complete seeded
/// ledger, including draws and completion. Replay materializes it on demand.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Outcome {
    pub ordinal: u32,
    pub seed: Seed,
    pub payout: Amount,
    pub trace_hash: String,
    /// The visible cells, so different random inputs can show the same grid.
    pub grid_hash: String,
    /// The ordered set of credited Lines paths and their winning symbols.
    pub pattern_hash: String,
    /// The visible grid, credited pattern, requested and paid awards, and completion.
    pub experience_hash: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_award: Option<RoundAward>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SeedDecisionReason {
    Kept,
    Saturated,
    Unweighted,
    Unclassified,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeedDecision {
    pub ordinal: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payout: Option<Amount>,
    pub kept: bool,
    pub reason: SeedDecisionReason,
}

#[derive(Clone, Debug)]
pub struct Discovery {
    run_hash: String,
    ranges: Vec<Range<u32>>,
    outcomes: BTreeMap<u32, Outcome>,
    unclassified_attempts: u32,
    maximum_return: Option<MaximumReturnStats>,
    tracker: Option<RetentionTracker>,
    saturated: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Checkpoint {
    run_hash: String,
    ranges: Vec<Range<u32>>,
    retained_ordinals: Vec<u32>,
    #[serde(default, skip_serializing_if = "is_zero")]
    unclassified_attempts: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    maximum_return: Option<MaximumReturnStats>,
}

impl Discovery {
    pub fn scanned_ranges(&self) -> &[Range<u32>] {
        &self.ranges
    }

    pub fn searched(&self) -> u32 {
        self.ranges
            .iter()
            .map(|range| range.end - range.start)
            .sum()
    }

    pub fn outcomes(&self) -> impl ExactSizeIterator<Item = &Outcome> {
        self.outcomes.values()
    }

    pub fn outcome_by_ordinal(&self, ordinal: u32) -> Option<&Outcome> {
        self.outcomes.get(&ordinal)
    }

    pub fn unclassified_attempts(&self) -> u32 {
        self.unclassified_attempts
    }

    pub fn maximum_return(&self) -> Option<MaximumReturnStats> {
        self.maximum_return
    }

    /// True for a per-bucket run once every positive bucket has reached its
    /// retention cap.
    pub fn is_saturated(&self) -> bool {
        self.saturated
    }

    pub(super) fn tracker(&self) -> Option<&RetentionTracker> {
        self.tracker.as_ref()
    }

    /// Version and immutable inputs are bound by the run hash. Retained IDs
    /// and cursor ranges are persisted together by the caller.
    pub fn checkpoint(&self) -> Result<Vec<u8>, Error> {
        serde_json::to_vec(&Checkpoint {
            run_hash: self.run_hash.clone(),
            ranges: self.ranges.clone(),
            retained_ordinals: self.outcomes.keys().copied().collect(),
            unclassified_attempts: self.unclassified_attempts,
            maximum_return: self.maximum_return,
        })
        .map_err(Error::Encoding)
    }
}

impl Generation<'_> {
    pub fn start(&self) -> Discovery {
        Discovery {
            run_hash: self.run_hash.clone(),
            ranges: Vec::new(),
            outcomes: BTreeMap::new(),
            unclassified_attempts: 0,
            maximum_return: self.maximum_return_stats(),
            tracker: self.retention.as_ref().map(RetentionTracker::new),
            saturated: false,
        }
    }

    /// Scan a half-open range. A failed scan commits neither outcomes nor
    /// cursor, so a caller can safely retry it. Independently scanned shards
    /// can be joined in any completion order under the legacy global limit;
    /// per-bucket runs scan a contiguous zero-based prefix and stop early once
    /// every positive bucket has reached its retention cap.
    pub fn scan(&self, discovery: &mut Discovery, range: Range<u32>) -> Result<(), Error> {
        self.check_run(&discovery.run_hash)?;
        self.check_range(&range)?;
        let full_ranges = joined_ranges(&discovery.ranges, std::slice::from_ref(&range))?;
        let cap = self
            .allocation
            .identity()
            .rules()
            .cap
            .ok_or(Error::StaleIdentity)?;
        if let Some(plan) = &self.retention {
            let expected_start = discovery.ranges.last().map_or(0, |last| last.end);
            if range.start != expected_start {
                return Err(Error::InvalidRange);
            }
            if discovery.saturated {
                return Ok(());
            }
            let mut tracker = discovery
                .tracker
                .clone()
                .unwrap_or_else(|| RetentionTracker::new(plan));
            let mut retained = BTreeMap::new();
            let mut unclassified_attempts = 0;
            let mut maximum_return = self.maximum_return_stats();
            let mut scanned_end = range.start;
            for index in range.start..range.end {
                let round = match self.play(index, None) {
                    Ok(round) => round,
                    Err(Error::Replay(error)) if error.is_unclassified_attempt(self.snapshot) => {
                        unclassified_attempts += 1;
                        scanned_end = index + 1;
                        continue;
                    }
                    Err(error) => return Err(error),
                };
                scanned_end = index + 1;
                if let (Some(stats), Some(observation)) =
                    (&mut maximum_return, round.maximum_return())
                {
                    stats.observe(observation, cap);
                }
                if let Some((payout, bucket_idx)) = round.allocation_payout().and_then(|key| {
                    self.weights
                        .index_of(key)
                        .map(|bucket_idx| (key, bucket_idx))
                }) && tracker.can_retain(plan, bucket_idx)
                {
                    let outcome = self.describe(index, &round, payout)?;
                    tracker.record(plan, bucket_idx);
                    retained.insert(index, outcome);
                    if tracker.is_all_saturated(plan) {
                        break;
                    }
                }
            }
            let ranges = if scanned_end == range.end {
                full_ranges
            } else {
                joined_ranges(
                    &discovery.ranges,
                    std::slice::from_ref(&(range.start..scanned_end)),
                )?
            };
            discovery.outcomes.append(&mut retained);
            discovery.ranges = ranges;
            discovery.unclassified_attempts += unclassified_attempts;
            if let (Some(stats), Some(shard)) = (&mut discovery.maximum_return, maximum_return) {
                stats.merge(shard);
            }
            discovery.saturated = tracker.is_all_saturated(plan);
            discovery.tracker = Some(tracker);
            return Ok(());
        }
        let mut retained = BTreeMap::new();
        let mut unclassified_attempts = 0;
        let mut maximum_return = self.maximum_return_stats();
        for index in range {
            let round = match self.play(index, None) {
                Ok(round) => round,
                Err(Error::Replay(error)) if error.is_unclassified_attempt(self.snapshot) => {
                    unclassified_attempts += 1;
                    continue;
                }
                Err(error) => return Err(error),
            };
            if let (Some(stats), Some(observation)) = (&mut maximum_return, round.maximum_return())
            {
                stats.observe(observation, cap);
            }
            if let Some(payout) = round
                .allocation_payout()
                .filter(|key| self.weights.contains(*key))
            {
                self.check_retention(discovery.outcomes.len() + retained.len() + 1)?;
                retained.insert(index, self.describe(index, &round, payout)?);
            }
        }
        discovery.outcomes.append(&mut retained);
        discovery.ranges = full_ranges;
        discovery.unclassified_attempts += unclassified_attempts;
        if let (Some(stats), Some(shard)) = (&mut discovery.maximum_return, maximum_return) {
            stats.merge(shard);
        }
        Ok(())
    }

    pub fn merge(&self, discovery: &mut Discovery, shard: Discovery) -> Result<(), Error> {
        self.check_run(&discovery.run_hash)?;
        self.check_run(&shard.run_hash)?;
        if self.retention.is_some() {
            if shard.ranges.is_empty() {
                return Ok(());
            }
            if discovery.ranges.is_empty() {
                *discovery = shard;
                return Ok(());
            }
            return Err(Error::InvalidRange);
        }
        let ranges = joined_ranges(&discovery.ranges, &shard.ranges)?;
        self.check_retention(discovery.outcomes.len() + shard.outcomes.len())?;
        discovery.outcomes.extend(shard.outcomes);
        discovery.ranges = ranges;
        discovery.unclassified_attempts += shard.unclassified_attempts;
        if let (Some(stats), Some(shard)) = (&mut discovery.maximum_return, shard.maximum_return) {
            stats.merge(shard);
        }
        Ok(())
    }

    /// Restore only from canonical ranges and the same frozen run. Replaying
    /// the bounded scanned positions checks both retained IDs and omissions.
    pub fn restore(&self, bytes: &[u8]) -> Result<Discovery, Error> {
        if bytes.len() > MAX_CHECKPOINT_BYTES {
            return Err(Error::InvalidCheckpoint);
        }
        let checkpoint: Checkpoint = serde_json::from_slice(bytes).map_err(Error::Encoding)?;
        self.check_run(&checkpoint.run_hash)?;
        if checkpoint.ranges.len() > self.settings.seed_budget as usize
            || !checkpoint
                .ranges
                .windows(2)
                .all(|pair| pair[0].end < pair[1].start)
            || (self.retention.is_some()
                && !checkpoint.ranges.is_empty()
                && (checkpoint.ranges.len() != 1 || checkpoint.ranges[0].start != 0))
        {
            return Err(Error::InvalidCheckpoint);
        }
        for range in &checkpoint.ranges {
            self.check_range(range)?;
        }
        self.check_retention(checkpoint.retained_ordinals.len())?;
        let mut discovery = self.start();
        for range in &checkpoint.ranges {
            self.scan(&mut discovery, range.clone())?;
        }
        if discovery.ranges != checkpoint.ranges
            || discovery.unclassified_attempts != checkpoint.unclassified_attempts
            || discovery.maximum_return != checkpoint.maximum_return
            || !discovery
                .outcomes
                .keys()
                .copied()
                .eq(checkpoint.retained_ordinals)
        {
            return Err(Error::InvalidCheckpoint);
        }
        Ok(discovery)
    }

    /// Transfer already verified progress to a run with the same frozen
    /// allocation and seed ordering and budgets at least as large.
    pub fn extend(
        self,
        mut discovery: Discovery,
        seed_budget: u32,
        max_retained: u32,
    ) -> Result<(Self, Discovery), Error> {
        self.check_discovery(&discovery)?;
        let rescan = self.retention.is_some() && max_retained != self.settings.max_retained;
        let extended = self.with_budget(seed_budget, max_retained)?;
        if rescan {
            let mut rescanned = extended.start();
            for range in discovery.scanned_ranges() {
                extended.scan(&mut rescanned, range.clone())?;
            }
            return Ok((extended, rescanned));
        }
        discovery.run_hash.clone_from(&extended.run_hash);
        Ok((extended, discovery))
    }

    /// Materialize the complete ledger for a retained outcome and confirm
    /// its identity and fingerprints against a fresh execution.
    pub fn replay(&self, outcome: &Outcome) -> Result<GeneratedRound, Error> {
        self.replay_with_event_budget(outcome, None)
    }

    pub fn replay_bounded(
        &self,
        outcome: &Outcome,
        event_bytes: usize,
    ) -> Result<GeneratedRound, Error> {
        self.replay_with_event_budget(outcome, Some(event_bytes))
    }

    fn replay_with_event_budget(
        &self,
        outcome: &Outcome,
        event_bytes: Option<usize>,
    ) -> Result<GeneratedRound, Error> {
        if outcome.ordinal >= self.settings.seed_budget {
            return Err(Error::InvalidTrace);
        }
        let round = self.play(outcome.ordinal, event_bytes)?;
        if round.allocation_payout() != Some(outcome.payout)
            || !self.weights.contains(outcome.payout)
            || self.describe(outcome.ordinal, &round, outcome.payout)? != *outcome
        {
            return Err(Error::InvalidTrace);
        }
        Ok(round)
    }

    fn check_range(&self, range: &Range<u32>) -> Result<(), Error> {
        if range.start >= range.end || range.end > self.settings.seed_budget {
            return Err(Error::InvalidRange);
        }
        Ok(())
    }

    fn maximum_return_stats(&self) -> Option<MaximumReturnStats> {
        self.snapshot
            .maximum_return_policy()
            .map(MaximumReturnStats::new)
    }

    fn check_retention(&self, count: usize) -> Result<(), Error> {
        if count > self.settings.max_retained as usize {
            return Err(Error::RetentionLimit);
        }
        Ok(())
    }

    fn play(&self, index: u32, event_bytes: Option<usize>) -> Result<GeneratedRound, Error> {
        play_resolved_round_with_event_budget(
            self.snapshot,
            self.settings.seed(index),
            self.allocation.identity().rules(),
            event_bytes,
        )
        .map_err(Error::Replay)
    }

    pub(super) fn describe(
        &self,
        index: u32,
        round: &GeneratedRound,
        payout: Amount,
    ) -> Result<Outcome, Error> {
        let Some(Payload::RoundCompleted { reason }) =
            round.events().last().map(|event| &event.payload)
        else {
            return Err(Error::InvalidTrace);
        };
        if self.snapshot.composed().is_some() {
            return self.describe_composed(index, round, payout);
        }
        let grid = revealed_grid(round).ok_or(Error::InvalidTrace)?;
        if self.snapshot.free_spins().is_some() {
            return self.describe_free_spins(index, round, payout);
        }
        if self.snapshot.grid_effects().is_some() {
            return self.describe_grid_effects(index, round, &grid, payout);
        }
        let credits: Vec<_> = round
            .events()
            .iter()
            .filter_map(|event| match &event.payload {
                Payload::AwardApplied { id, requested } => {
                    Some((id.as_str(), *requested, event.delta))
                }
                _ => None,
            })
            .collect();
        let raw_award = round.maximum_return().map(|evidence| evidence.raw_award);
        if let Some(win_rules) = self.snapshot.win_rules() {
            let candidates = round
                .events()
                .iter()
                .find_map(|event| match &event.payload {
                    Payload::WinRulesEvaluated { candidates } => Some(candidates),
                    _ => None,
                })
                .ok_or(Error::InvalidTrace)?;
            let by_id: BTreeMap<_, _> = candidates
                .iter()
                .filter(|candidate| candidate.accepted())
                .map(|candidate| (candidate.id.as_str(), candidate))
                .collect();
            let pattern = credits
                .iter()
                .map(|&(id, _, _)| {
                    let candidate = by_id.get(id).ok_or(Error::InvalidTrace)?;
                    Ok((
                        &candidate.rule_id,
                        &candidate.line_id,
                        &candidate.symbol_id,
                        &candidate.positions,
                    ))
                })
                .collect::<Result<Vec<_>, Error>>()?;
            if let Some(active_grid) = win_rules.project_grid(&grid) {
                return Ok(Outcome {
                    ordinal: index,
                    seed: self.settings.seed(index),
                    payout,
                    raw_award,
                    trace_hash: digest_hex(b"emotiona-lines-trace-v1\0", round)?,
                    grid_hash: digest_hex(b"emotiona-topology-grid-v6\0", &active_grid)?,
                    pattern_hash: digest_hex(b"emotiona-topology-pattern-v6\0", &pattern)?,
                    experience_hash: digest_hex(
                        b"emotiona-topology-experience-v6\0",
                        &(active_grid, &pattern, &credits, reason),
                    )?,
                });
            }
            return Ok(Outcome {
                ordinal: index,
                seed: self.settings.seed(index),
                payout,
                raw_award,
                trace_hash: digest_hex(b"emotiona-lines-trace-v1\0", round)?,
                grid_hash: digest_hex(b"emotiona-lines-grid-v1\0", &grid)?,
                pattern_hash: digest_hex(b"emotiona-win-rules-pattern-v4\0", &pattern)?,
                experience_hash: digest_hex(
                    b"emotiona-win-rules-experience-v4\0",
                    &(&grid, &pattern, &credits, reason),
                )?,
            });
        }
        let lines = &self.snapshot.snapshot().definition.lines;
        let pattern = credits
            .iter()
            .map(|&(id, _, _)| {
                let index = lines
                    .binary_search_by(|line| line.id.as_str().cmp(id))
                    .map_err(|_| Error::InvalidTrace)?;
                Ok((id, &grid[0][lines[index].rows[0]]))
            })
            .collect::<Result<Vec<_>, Error>>()?;
        Ok(Outcome {
            ordinal: index,
            seed: self.settings.seed(index),
            payout,
            raw_award,
            trace_hash: digest_hex(b"emotiona-lines-trace-v1\0", round)?,
            grid_hash: digest_hex(b"emotiona-lines-grid-v1\0", &grid)?,
            pattern_hash: digest_hex(b"emotiona-lines-pattern-v1\0", &pattern)?,
            experience_hash: digest_hex(
                b"emotiona-lines-experience-v1\0",
                &(&grid, &pattern, &credits, reason),
            )?,
        })
    }

    fn describe_grid_effects(
        &self,
        index: u32,
        round: &GeneratedRound,
        initial: &[[String; 3]; 5],
        payout: Amount,
    ) -> Result<Outcome, Error> {
        let layout = self.snapshot.win_rules().and_then(|rules| rules.layout());
        let active = (0..5)
            .flat_map(|column| (0..3).map(move |row| [column, row]))
            .filter(|&cell| layout.is_none_or(|layout| layout.is_active(cell)))
            .collect::<Vec<_>>();
        let mut grids = vec![
            active
                .iter()
                .map(|&[column, row]| Some(initial[column][row].as_str()))
                .collect::<Vec<_>>(),
        ];
        let mut awards = BTreeMap::new();
        let mut credits = Vec::new();
        let mut patterns = Vec::new();
        let mut transforms = Vec::new();
        for event in round.events() {
            match &event.payload {
                Payload::GridTransformed(change) => {
                    grids.push(
                        active
                            .iter()
                            .map(|&[column, row]| change.after[column][row].as_deref())
                            .collect(),
                    );
                    transforms.push(&event.payload);
                    if change.collected.0 > 0 {
                        awards.insert(
                            format!("grid-{}.collection", event.sequence),
                            (
                                change.action.as_str(),
                                None,
                                None,
                                change.positions.as_slice(),
                                grids.len(),
                            ),
                        );
                    }
                }
                Payload::WinRulesEvaluated { candidates } => {
                    for win in candidates.iter().filter(|win| win.accepted()) {
                        awards.insert(
                            win.id.clone(),
                            (
                                win.rule_id.as_str(),
                                win.line_id.as_deref(),
                                Some(win.symbol_id.as_str()),
                                win.positions.as_slice(),
                                grids.len(),
                            ),
                        );
                    }
                }
                Payload::AwardApplied { id, requested } => {
                    patterns.push(awards.remove(id).ok_or(Error::InvalidTrace)?);
                    credits.push((requested, event.delta));
                }
                _ => {}
            }
        }
        Ok(Outcome {
            ordinal: index,
            seed: self.settings.seed(index),
            payout,
            raw_award: round.maximum_return().map(|evidence| evidence.raw_award),
            trace_hash: digest_hex(b"emotiona-lines-trace-v1\0", round)?,
            grid_hash: digest_hex(b"emotiona-effects-grids-v7\0", &grids)?,
            pattern_hash: digest_hex(b"emotiona-effects-pattern-v7\0", &patterns)?,
            experience_hash: digest_hex(
                b"emotiona-effects-experience-v7\0",
                &(
                    grids,
                    patterns,
                    credits,
                    transforms,
                    round.events().last().map(|event| &event.payload),
                ),
            )?,
        })
    }

    fn describe_free_spins(
        &self,
        index: u32,
        round: &GeneratedRound,
        payout: Amount,
    ) -> Result<Outcome, Error> {
        let mut grids = Vec::new();
        let mut candidates = BTreeMap::new();
        let mut pattern = Vec::new();
        let mut state = Vec::new();
        for event in round.events() {
            match &event.payload {
                Payload::GridRevealed { columns, .. } | Payload::CellsRevealed { columns, .. } => {
                    grids.push(columns);
                }
                Payload::WinRulesEvaluated {
                    candidates: evaluated,
                } => {
                    candidates.clear();
                    candidates.extend(
                        evaluated
                            .iter()
                            .filter(|win| win.accepted())
                            .map(|win| (win.id.as_str(), win)),
                    );
                }
                Payload::AwardApplied { id, requested } => {
                    let win = candidates.get(id.as_str()).ok_or(Error::InvalidTrace)?;
                    pattern.push((
                        grids.len(),
                        &win.rule_id,
                        &win.line_id,
                        &win.symbol_id,
                        &win.positions,
                        *requested,
                        event.delta,
                    ));
                }
                Payload::VariableSet { .. }
                | Payload::FeatureEntered
                | Payload::FeatureExited
                | Payload::RoundCompleted { .. } => {
                    state.push((grids.len(), &event.mode_path, &event.payload));
                }
                _ => {}
            }
        }
        // Keep credits separate from winning patterns so amounts alone do not
        // create new patterns. Spin ordinals associate wins with their grids.
        let positions: Vec<_> = pattern
            .iter()
            .map(|(spin, rule, line, symbol, cells, _, _)| (spin, rule, line, symbol, cells))
            .collect();
        Ok(Outcome {
            ordinal: index,
            seed: self.settings.seed(index),
            payout,
            raw_award: round.maximum_return().map(|evidence| evidence.raw_award),
            trace_hash: digest_hex(b"emotiona-lines-trace-v1\0", round)?,
            grid_hash: digest_hex(b"emotiona-free-spins-grids-v5\0", &grids)?,
            pattern_hash: digest_hex(b"emotiona-free-spins-pattern-v5\0", &positions)?,
            experience_hash: digest_hex(
                b"emotiona-free-spins-experience-v5\0",
                &(grids, &pattern, state),
            )?,
        })
    }

    fn describe_composed(
        &self,
        index: u32,
        round: &GeneratedRound,
        payout: Amount,
    ) -> Result<Outcome, Error> {
        type AwardSpec<'a> = (
            String,
            Option<String>,
            Option<String>,
            Vec<[usize; 2]>,
            Option<u64>,
            usize,
        );
        let mut grids: Vec<&[Vec<Option<String>>]> = Vec::new();
        let mut current_grid: Option<&[Vec<Option<String>>]> = None;
        let mut awards = BTreeMap::<String, AwardSpec<'_>>::new();
        let mut locked_actions = BTreeMap::<[usize; 2], String>::new();
        let mut entry_seqs: Vec<usize> = Vec::new();
        let mut pattern = Vec::new();
        let mut transforms = Vec::new();
        let mut state = Vec::new();
        for event in round.events() {
            match &event.payload {
                Payload::GridRevealed { columns, .. } | Payload::CellsRevealed { columns, .. } => {
                    grids.push(columns.as_slice());
                    current_grid = Some(columns.as_slice());
                    awards.clear();
                }
                Payload::GridTransformed(change) => {
                    grids.push(change.after.as_slice());
                    current_grid = Some(change.after.as_slice());
                    transforms.push(&event.payload);
                    for &(pos, _) in &change.locked_values {
                        locked_actions
                            .entry(pos)
                            .or_insert_with(|| change.action.clone());
                    }
                    if change.collected.0 > 0 {
                        awards.insert(
                            format!("grid-{}.collection", event.sequence),
                            (
                                change.action.clone(),
                                None,
                                None,
                                change.positions.clone(),
                                None,
                                grids.len(),
                            ),
                        );
                    }
                }
                Payload::WinRulesEvaluated { candidates } => {
                    for win in candidates.iter().filter(|win| win.accepted()) {
                        awards.insert(
                            win.id.clone(),
                            (
                                win.rule_id.clone(),
                                win.line_id.clone(),
                                Some(win.symbol_id.clone()),
                                win.positions.clone(),
                                win.ways,
                                grids.len(),
                            ),
                        );
                    }
                }
                Payload::FeatureEntered => {
                    entry_seqs.push(event.sequence);
                    locked_actions.clear();
                    state.push((grids.len(), &event.mode_path, &event.payload));
                }
                Payload::FeatureExited => {
                    entry_seqs.pop();
                    locked_actions.clear();
                    state.push((grids.len(), &event.mode_path, &event.payload));
                }
                Payload::VariableSet { .. } | Payload::RoundCompleted { .. } => {
                    state.push((grids.len(), &event.mode_path, &event.payload));
                }
                Payload::AwardApplied { id, requested } => {
                    let (rule, line, symbol, cells, ways, grid_idx) =
                        if let Some(award) = awards.remove(id) {
                            award
                        } else if let Some(entry_seq) = entry_seqs.last().copied() {
                            if let Some((rule, symbol, cells)) = parse_composed_feature_award(
                                id,
                                entry_seq,
                                &locked_actions,
                                current_grid,
                            ) {
                                (rule, None, symbol, cells, None, grids.len())
                            } else {
                                return Err(Error::InvalidTrace);
                            }
                        } else {
                            return Err(Error::InvalidTrace);
                        };
                    pattern.push((
                        grid_idx,
                        rule,
                        line,
                        symbol,
                        cells,
                        ways,
                        *requested,
                        event.delta,
                    ));
                }
                _ => {}
            }
        }
        if grids.is_empty() {
            return Err(Error::InvalidTrace);
        }
        let positions: Vec<_> = pattern
            .iter()
            .map(|(grid_idx, rule, line, symbol, cells, ways, _, _)| {
                (grid_idx, rule, line, symbol, cells, ways)
            })
            .collect();
        Ok(Outcome {
            ordinal: index,
            seed: self.settings.seed(index),
            payout,
            raw_award: round.maximum_return().map(|evidence| evidence.raw_award),
            trace_hash: digest_hex(b"emotiona-lines-trace-v1\0", round)?,
            grid_hash: digest_hex(b"emotiona-composed-grids-v8\0", &grids)?,
            pattern_hash: digest_hex(b"emotiona-composed-pattern-v8\0", &positions)?,
            experience_hash: digest_hex(
                b"emotiona-composed-experience-v8\0",
                &(grids, &pattern, transforms, state),
            )?,
        })
    }
}

pub(super) fn parse_composed_feature_award(
    id: &str,
    entry_seq: usize,
    locked_actions: &BTreeMap<[usize; 2], String>,
    current_grid: Option<&[Vec<Option<String>>]>,
) -> Option<(String, Option<String>, Vec<[usize; 2]>)> {
    let rest = id.strip_prefix("feat-")?;
    let rest = rest.strip_prefix(&entry_seq.to_string())?;
    if rest == "-full-grid" {
        return Some(("full-grid-bonus".to_owned(), None, Vec::new()));
    }
    let coords = rest.strip_prefix("-lock-")?;
    let (col_str, row_str) = coords.split_once('-')?;
    let col: usize = col_str.parse().ok()?;
    let row: usize = row_str.parse().ok()?;
    let action = locked_actions.get(&[col, row])?;
    let symbol = current_grid
        .and_then(|grid| grid.get(col))
        .and_then(|column| column.get(row))
        .and_then(|cell| cell.clone());
    Some((action.clone(), symbol, vec![[col, row]]))
}

pub(super) fn revealed_columns(round: &GeneratedRound) -> Option<&[Vec<Option<String>>]> {
    round
        .events()
        .iter()
        .find_map(|event| match &event.payload {
            Payload::GridRevealed { columns, .. } | Payload::CellsRevealed { columns, .. } => {
                Some(columns.as_slice())
            }
            _ => None,
        })
}

pub(super) fn revealed_grid(round: &GeneratedRound) -> Option<[[String; 3]; 5]> {
    round
        .events()
        .iter()
        .find_map(|event| match &event.payload {
            Payload::GridRevealed { columns, .. } | Payload::CellsRevealed { columns, .. } => {
                if columns.len() != 5 || columns.iter().any(|c| c.len() != 3) {
                    return None;
                }
                let mut out: [[String; 3]; 5] = Default::default();
                for (reel, col) in columns.iter().enumerate() {
                    for (row, cell) in col.iter().enumerate() {
                        out[reel][row] = cell.clone()?;
                    }
                }
                Some(out)
            }
            _ => None,
        })
}

fn joined_ranges(left: &[Range<u32>], right: &[Range<u32>]) -> Result<Vec<Range<u32>>, Error> {
    let mut ranges = [left, right].concat();
    ranges.sort_unstable_by_key(|range| range.start);
    let mut joined: Vec<Range<u32>> = Vec::with_capacity(ranges.len());
    for range in ranges {
        if let Some(previous) = joined.last_mut() {
            if range.start < previous.end {
                return Err(Error::OverlappingRange);
            }
            if range.start == previous.end {
                previous.end = range.end;
                continue;
            }
        }
        joined.push(range);
    }
    Ok(joined)
}

impl Generation<'_> {
    pub(super) fn check_discovery(&self, discovery: &Discovery) -> Result<(), Error> {
        self.check_run(&discovery.run_hash)
    }

    /// Deterministic decisions for the last `limit` scanned ordinals, used by
    /// both slim progress and terminal result responses.
    pub fn recent_seed_decisions(
        &self,
        discovery: &Discovery,
        limit: usize,
    ) -> Result<Vec<SeedDecision>, Error> {
        self.check_discovery(discovery)?;
        if limit == 0 || discovery.ranges.is_empty() {
            return Ok(Vec::new());
        }
        let mut ordinals = Vec::with_capacity(limit);
        let mut remaining = limit;
        for range in discovery.ranges.iter().rev() {
            if remaining == 0 {
                break;
            }
            let count = (range.end - range.start) as usize;
            let take = count.min(remaining);
            let start = range.end - take as u32;
            ordinals.extend(start..range.end);
            remaining -= take;
        }
        ordinals.sort_unstable();
        let caps = self.retention_caps();
        let mut decisions = Vec::with_capacity(ordinals.len());
        for ordinal in ordinals {
            if let Some(outcome) = discovery.outcome_by_ordinal(ordinal) {
                decisions.push(SeedDecision {
                    ordinal,
                    payout: Some(outcome.payout),
                    kept: true,
                    reason: SeedDecisionReason::Kept,
                });
                continue;
            }
            let round = match self.play(ordinal, None) {
                Ok(round) => round,
                Err(Error::Replay(error)) if error.is_unclassified_attempt(self.snapshot) => {
                    decisions.push(SeedDecision {
                        ordinal,
                        payout: None,
                        kept: false,
                        reason: SeedDecisionReason::Unclassified,
                    });
                    continue;
                }
                Err(error) => return Err(error),
            };
            let payout = round.allocation_payout();
            let has_quota = payout.is_some_and(|key| {
                caps.as_ref()
                    .map_or_else(|| self.weights.contains(key), |map| map.contains_key(&key))
            });
            let reason = if has_quota {
                SeedDecisionReason::Saturated
            } else {
                SeedDecisionReason::Unweighted
            };
            decisions.push(SeedDecision {
                ordinal,
                payout,
                kept: false,
                reason,
            });
        }
        Ok(decisions)
    }
}
