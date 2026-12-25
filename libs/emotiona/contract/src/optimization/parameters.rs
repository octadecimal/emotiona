use std::collections::{BTreeMap, BTreeSet, VecDeque};

use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

use crate::{
    Amount, Definition,
    resolution::{ResolvedSnapshot, read_canonical_lines},
};

use super::{Rejection, Settings};

#[derive(Clone, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AwardKey {
    pub symbol_id: String,
    pub count: usize,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AwardBounds {
    pub symbol_id: String,
    pub count: usize,
    pub min: Amount,
    pub max: Amount,
    pub increment: Amount,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CountBounds {
    pub reel: usize,
    pub symbol_id: String,
    pub min: u32,
    pub max: u32,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(deny_unknown_fields)]
pub struct StopLock {
    pub reel: usize,
    pub stop: usize,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CountLock {
    pub reel: usize,
    pub symbol_id: String,
    pub count: u32,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AwardEdit {
    pub symbol_id: String,
    pub count: usize,
    pub amount: Amount,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CountEdit {
    pub reel: usize,
    pub symbol_id: String,
    pub count: u32,
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Edits {
    pub awards: Vec<AwardEdit>,
    pub counts: Vec<CountEdit>,
}

/// Freeze the v1 cyclic wire shape explicitly. An alternate or tagged source
/// needs its own admission and evaluation path before it can be optimized.
pub(super) struct CyclicMath<'a> {
    header: [&'a RawValue; 7],
    lines: &'a RawValue,
}

impl<'a> CyclicMath<'a> {
    pub(super) fn read(source: &'a ResolvedSnapshot) -> Option<Self> {
        let items: [&RawValue; 10] = serde_json::from_slice(source.canonical_math()).ok()?;
        let [
            tag,
            snapshot,
            definition,
            evaluator,
            stream,
            mode,
            symbols,
            strips,
            lines,
            _,
        ] = items;
        if tag.get() != r#""emotiona-lines-math""# || !strips.get().starts_with('[') {
            return None;
        }
        Some(Self {
            header: [tag, snapshot, definition, evaluator, stream, mode, symbols],
            lines,
        })
    }

    fn materialize(
        &self,
        source: &ResolvedSnapshot,
        strips: &[Vec<String>; 5],
        awards: &[Amount],
    ) -> Result<ResolvedSnapshot, Rejection> {
        let [tag, snapshot, definition, evaluator, stream, mode, symbols] = self.header;
        let awards: Vec<_> = source
            .snapshot()
            .definition
            .awards
            .iter()
            .zip(awards)
            .map(|(award, amount)| (&award.symbol_id, award.count, amount))
            .collect();
        let bytes = serde_json::to_vec(&(
            tag, snapshot, definition, evaluator, stream, mode, symbols, strips, self.lines, awards,
        ))
        .map_err(|_| Rejection::InvalidSnapshot)?;
        read_canonical_lines(&bytes).map_err(|_| Rejection::InvalidSnapshot)
    }
}

#[derive(Clone, Copy)]
struct Domain {
    min: u64,
    max: u64,
    baseline: u64,
    step: u64,
}

impl Domain {
    fn len(self) -> u64 {
        self.below() + self.above() + 1
    }

    fn below(self) -> u64 {
        (self.baseline - self.min) / self.step
    }

    fn above(self) -> u64 {
        (self.max - self.baseline) / self.step
    }

    fn value(self, rank: u64) -> u64 {
        let below = self.below();
        let above = self.above();
        let paired = below.min(above) * 2;
        match rank {
            0 => self.baseline,
            rank if rank <= paired && rank % 2 == 1 => self.baseline - rank.div_ceil(2) * self.step,
            rank if rank <= paired => self.baseline + (rank / 2) * self.step,
            rank if below > above => self.baseline - (rank - above) * self.step,
            rank => self.baseline + (rank - below) * self.step,
        }
    }
}

enum Parameter {
    Awards(Vec<usize>),
    ReelCount { reel: usize, index: usize },
}

struct Axis {
    parameter: Parameter,
    domain: Domain,
}

struct Count {
    symbol: String,
    domain: Domain,
}

pub(super) struct Parameters {
    axes: Vec<Axis>,
    counts: [Vec<Count>; 5],
    locked: [BTreeSet<usize>; 5],
    order: Vec<(usize, usize)>,
}

fn award_axis(
    group: Vec<usize>,
    bounds: &BTreeMap<usize, &AwardBounds>,
    definition: &Definition,
) -> Option<Option<Axis>> {
    let baseline = definition.awards[*group.first()?].amount.0;
    if group
        .iter()
        .any(|&i| definition.awards[i].amount.0 != baseline)
    {
        return None;
    }
    let (mut min, mut max, mut step) = (1, u64::MAX, 1);
    for index in &group {
        let Some(rule) = bounds.get(index) else {
            // A tie to a locked award fixes the whole group.
            return Some(None);
        };
        min = min.max(rule.min.0);
        max = max.min(rule.max.0);
        let (mut left, mut right) = (step, rule.increment.0);
        while right != 0 {
            (left, right) = (right, left % right);
        }
        step = (step / left).checked_mul(rule.increment.0)?;
    }
    let domain = Domain {
        min,
        max,
        step,
        baseline,
    };
    Some((domain.len() > 1).then_some(Axis {
        parameter: Parameter::Awards(group),
        domain,
    }))
}

impl Parameters {
    pub(super) fn new(definition: &Definition, settings: &Settings) -> Option<Self> {
        let index = |symbol: &str, count: usize| {
            definition
                .awards
                .binary_search_by(|award| {
                    (award.symbol_id.as_str(), award.count).cmp(&(symbol, count))
                })
                .ok()
        };
        let mut bounds = BTreeMap::new();
        for award in &settings.awards {
            let i = index(&award.symbol_id, award.count)?;
            let current = definition.awards[i].amount.0;
            if award.min.0 == 0
                || !(award.min..=award.max).contains(&Amount(current))
                || award.increment.0 == 0
                || !current.is_multiple_of(award.increment.0)
                || bounds.insert(i, award).is_some()
            {
                return None;
            }
        }

        let mut tied = BTreeSet::new();
        let mut awards = BTreeMap::new();
        for group in &settings.ties {
            if group.len() < 2 {
                return None;
            }
            let mut members = Vec::new();
            for key in group {
                let i = index(&key.symbol_id, key.count)?;
                if !tied.insert(i) {
                    return None;
                }
                members.push(i);
            }
            members.sort_unstable();
            if let Some(axis) = award_axis(members.clone(), &bounds, definition)? {
                awards.insert(members[0], axis);
            }
        }
        for i in bounds.keys().copied().filter(|i| !tied.contains(i)) {
            if let Some(axis) = award_axis(vec![i], &bounds, definition)? {
                awards.insert(i, axis);
            }
        }
        let mut axes: Vec<_> = awards.into_values().collect();

        let mut order = BTreeSet::new();
        for [low, high] in &settings.award_order {
            let pair = (
                index(&low.symbol_id, low.count)?,
                index(&high.symbol_id, high.count)?,
            );
            if pair.0 == pair.1 || !order.insert(pair) {
                return None;
            }
        }
        // Match rows must keep their progression.
        for (i, pair) in definition.awards.windows(2).enumerate() {
            if pair[0].symbol_id == pair[1].symbol_id {
                order.insert((i, i + 1));
            }
        }
        let mut locked: [BTreeSet<usize>; 5] = Default::default();
        for &StopLock { reel, stop } in &settings.stop_locks {
            if stop >= definition.strips.get(reel)?.len() || !locked[reel].insert(stop) {
                return None;
            }
        }
        let mut counts: [Vec<Count>; 5] = Default::default();
        let mut locked_counts = BTreeSet::new();
        for lock in &settings.count_locks {
            let strip = definition.strips.get(lock.reel)?;
            if definition.symbols.binary_search(&lock.symbol_id).is_err()
                || strip.iter().filter(|id| **id == lock.symbol_id).count() != lock.count as usize
                || !locked_counts.insert((lock.reel, &lock.symbol_id))
            {
                return None;
            }
        }
        let mut count_keys = BTreeSet::new();
        for rule in &settings.counts {
            let strip = definition.strips.get(rule.reel)?;
            if definition.symbols.binary_search(&rule.symbol_id).is_err()
                || !count_keys.insert((rule.reel, &rule.symbol_id))
                || rule.max as usize > strip.len()
            {
                return None;
            }
            let baseline = strip.iter().filter(|id| **id == rule.symbol_id).count() as u64;
            let fixed = locked[rule.reel]
                .iter()
                .filter(|&&stop| strip[stop] == rule.symbol_id)
                .count() as u64;
            let min = u64::from(rule.min).max(fixed);
            let max = u64::from(rule.max);
            if !(min..=max).contains(&baseline) {
                return None;
            }
            // Counts with a single permitted value need no balancing axis.
            if min != max && !locked_counts.contains(&(rule.reel, &rule.symbol_id)) {
                counts[rule.reel].push(Count {
                    symbol: rule.symbol_id.clone(),
                    domain: Domain {
                        min,
                        max,
                        baseline,
                        step: 1,
                    },
                });
            }
        }
        for (reel, rules) in counts.iter_mut().enumerate() {
            rules.sort_unstable_by(|a, b| a.symbol.cmp(&b.symbol));
            let slots: u64 = rules.iter().map(|rule| rule.domain.baseline).sum();
            let min_sum: u64 = rules.iter().map(|rule| rule.domain.min).sum();
            let max_sum: u64 = rules.iter().map(|rule| rule.domain.max).sum();
            for rule in rules.iter_mut() {
                let domain = &mut rule.domain;
                let other_min = min_sum - domain.min;
                domain.min = domain.min.max(slots.saturating_sub(max_sum - domain.max));
                domain.max = domain.max.min(slots - other_min);
            }
            rules.retain(|rule| rule.domain.len() > 1);
            for (index, rule) in rules.iter().enumerate().take(rules.len().saturating_sub(1)) {
                axes.push(Axis {
                    parameter: Parameter::ReelCount { reel, index },
                    domain: rule.domain,
                });
            }
        }
        Some(Self {
            axes,
            counts,
            locked,
            order: order.into_iter().collect(),
        })
    }

    pub(super) fn points(&self, limit: u32) -> Vec<Vec<u64>> {
        // Walk the lattice in increasing distance from the baseline. A point
        // is reached by incrementing axes in order, so it has a single parent.
        let mut queue = VecDeque::from([(vec![0; self.axes.len()], 0)]);
        let mut points = Vec::new();
        while let Some((point, first_axis)) = queue.pop_front() {
            if points.len() + queue.len() + 1 < limit as usize {
                for (axis, spec) in self.axes.iter().enumerate().skip(first_axis) {
                    if point[axis] + 1 < spec.domain.len() {
                        let mut next = point.clone();
                        next[axis] += 1;
                        queue.push_back((next, axis));
                        if points.len() + queue.len() + 1 == limit as usize {
                            break;
                        }
                    }
                }
            }
            points.push(point);
        }
        points
    }

    pub(super) fn materialize(
        &self,
        source: &ResolvedSnapshot,
        canonical: &CyclicMath<'_>,
        point: &[u64],
    ) -> Result<(ResolvedSnapshot, Edits), Rejection> {
        let definition = &source.snapshot().definition;
        let mut awards: Vec<_> = definition.awards.iter().map(|award| award.amount).collect();
        let mut totals = self.counts.each_ref().map(|rules| {
            rules
                .iter()
                .map(|rule| rule.domain.baseline as u32)
                .collect::<Vec<_>>()
        });
        for (axis, &rank) in self.axes.iter().zip(point) {
            let value = axis.domain.value(rank);
            match &axis.parameter {
                Parameter::Awards(indices) => {
                    for &i in indices {
                        awards[i] = Amount(value);
                    }
                }
                Parameter::ReelCount { reel, index } => totals[*reel][*index] = value as u32,
            }
        }
        if self
            .order
            .iter()
            .any(|&(low, high)| awards[low] > awards[high])
        {
            return Err(Rejection::AwardOrder);
        }

        let mut strips = definition.strips.clone();
        let mut edits = Edits::default();
        for (reel, ((rules, totals), strip)) in self
            .counts
            .iter()
            .zip(&mut totals)
            .zip(&mut strips)
            .enumerate()
        {
            let Some((balance, inputs)) = totals.split_last_mut() else {
                continue;
            };
            let balance_rule = &rules[inputs.len()].domain;
            let slots: u32 = rules.iter().map(|rule| rule.domain.baseline as u32).sum();
            *balance = slots
                .checked_sub(inputs.iter().sum())
                .filter(|&count| (balance_rule.min..=balance_rule.max).contains(&u64::from(count)))
                .ok_or(Rejection::ReelCountBounds)?;

            let mut delta = BTreeMap::new();
            for (rule, &count) in rules.iter().zip(totals.iter()) {
                if u64::from(count) != rule.domain.baseline {
                    edits.counts.push(CountEdit {
                        reel,
                        symbol_id: rule.symbol.clone(),
                        count,
                    });
                    delta.insert(
                        rule.symbol.as_str(),
                        i64::from(count) - rule.domain.baseline as i64,
                    );
                }
            }
            rebuild(strip, &self.locked[reel], &mut delta);
        }
        for (&amount, award) in awards.iter().zip(&definition.awards) {
            if amount != award.amount {
                edits.awards.push(AwardEdit {
                    symbol_id: award.symbol_id.clone(),
                    count: award.count,
                    amount,
                });
            }
        }
        let snapshot = canonical.materialize(source, &strips, &awards)?;
        Ok((snapshot, edits))
    }
}

pub(super) fn rebuild(
    strip: &mut [String],
    locks: &BTreeSet<usize>,
    delta: &mut BTreeMap<&str, i64>,
) {
    let mut replacements = Vec::new();
    for (stop, id) in strip.iter().enumerate().rev() {
        if !locks.contains(&stop)
            && let Some(change) = delta.get_mut(id.as_str())
            && *change < 0
        {
            *change += 1;
            replacements.push(stop);
        }
    }
    for (&id, &count) in delta.iter() {
        for _ in 0..count {
            let stop = replacements.pop().expect("balanced unlocked count edits");
            strip[stop] = id.to_owned();
        }
    }
    debug_assert!(replacements.is_empty());
}
