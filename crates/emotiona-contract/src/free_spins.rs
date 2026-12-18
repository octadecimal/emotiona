//! Seeded Free Spins over the same sources, Win Rules and scoped state as paid spins.
use crate::{
    Amount, Definition,
    independent::{CELLS, CellDraws},
    lines::spin_reveal_step,
    maximum_return::{FastRoundOutcome, PolicyKind, RoundAward},
    require,
    resolution::ResolvedSnapshot,
    round::{
        Context, Effect, Evaluation, GeneratedRound, MAX_STEPS, Payload, RoundError, Rules, Scope,
        Variable, play_round_with_event_budget,
    },
    stream::Seed,
    win_rules::WinRules,
};
use serde::{Deserialize, Serialize};
use std::cell::Cell;

pub use crate::round::ForcedRound;

pub const EVALUATOR_VERSION: u32 = 5;
pub(crate) const REMAINING: &str = "spins-remaining";
const CURRENT: &str = "current-multiplier";
const NEXT: &str = "next-multiplier";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Config {
    pub(crate) mode_id: String,
    symbol_id: String,
    entry_threshold: usize,
    retrigger_threshold: usize,
    pub(crate) initial_spins: u32,
    pub(crate) retrigger_spins: u32,
    pub(crate) initial_multiplier: u32,
    pub(crate) multiplier_increment: u32,
}

#[derive(Debug)]
pub(crate) struct Resolved {
    pub(crate) config: Config,
    pub(crate) definition: Definition,
}

impl Config {
    pub(crate) fn validate(
        &self,
        base: &Definition,
        feature: &Definition,
    ) -> Result<u32, &'static str> {
        require(
            self.mode_id == feature.mode_id
                && self.mode_id != base.mode_id
                && base.symbols.contains(&self.symbol_id)
                && feature.symbols.contains(&self.symbol_id),
            "Free Spins require a distinct mode and a trigger symbol in both modes",
        )?;
        require(
            (1..=CELLS).contains(&self.entry_threshold)
                && (1..=CELLS).contains(&self.retrigger_threshold),
            "Invalid Free Spins scatter threshold",
        )?;
        require(
            (1..=MAX_STEPS).contains(&self.initial_spins)
                && (1..=MAX_STEPS).contains(&self.retrigger_spins)
                && self.initial_multiplier > 0,
            "Invalid Free Spins spin award or starting multiplier",
        )?;
        self.multiplier_increment
            .checked_mul(MAX_STEPS)
            .and_then(|increase| self.initial_multiplier.checked_add(increase))
            .ok_or("Free Spins multiplier can exceed the counter limit")
    }
}

pub(crate) fn play(
    snapshot: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
    event_bytes: Option<usize>,
) -> Result<GeneratedRound, RoundError> {
    play_with_trigger_policy(snapshot, seed, rules, event_bytes, TriggerPolicy::Natural)
}

/// Force entry and one retrigger on the last originally awarded spin.
/// Natural retriggers are suppressed for the duration of this scenario.
pub fn test_final_spin_retrigger(
    snapshot: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
    event_bytes: usize,
) -> Result<ForcedRound, RoundError> {
    play_with_trigger_policy(
        snapshot,
        seed,
        rules,
        Some(event_bytes),
        TriggerPolicy::ForceFinal {
            retriggered: Cell::new(false),
        },
    )
    .map(ForcedRound)
}

enum TriggerPolicy {
    Natural,
    ForceFinal { retriggered: Cell<bool> },
}

fn play_with_trigger_policy(
    snapshot: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
    event_bytes: Option<usize>,
    trigger_policy: TriggerPolicy,
) -> Result<GeneratedRound, RoundError> {
    let config = &snapshot
        .free_spins()
        .ok_or(RoundError::UnsupportedEvaluatorVersion)?
        .config;
    let evaluator = FreeSpins {
        config,
        trigger_policy,
        wins: snapshot
            .win_rules()
            .ok_or(RoundError::UnsupportedEvaluatorVersion)?,
        phase: Cell::new(Phase::Reveal { start: 1 }),
    };
    play_round_with_event_budget(snapshot, seed, rules, &evaluator, event_bytes)
}

#[derive(Clone, Copy)]
enum Phase {
    Reveal { start: usize },
    Current { reveal: usize },
    Credit { reveal: usize, next: usize },
    Trigger { reveal: usize },
    InitialSpins,
    InitialMultiplier,
    Consume,
    Begin,
    Finish,
}

struct FreeSpins<'a> {
    config: &'a Config,
    trigger_policy: TriggerPolicy,
    wins: &'a WinRules,
    phase: Cell<Phase>,
}

impl Evaluation for FreeSpins<'_> {
    fn version(&self) -> u32 {
        EVALUATOR_VERSION
    }

    fn step(&self, context: &Context<'_>) -> Result<Option<Effect>, &'static str> {
        let events = context.events();
        let in_feature = context.mode_path().nth(1).is_some();
        let (phase, effect) = match self.phase.get() {
            Phase::Reveal { start } => {
                let definition = context.definition();
                let cells = CellDraws::new(definition);
                if let Some(effect) =
                    spin_reveal_step(definition, cells.as_ref(), &events[start..])?
                {
                    return Ok(Some(effect));
                }
                let reveal = events.len() - 1;
                let columns = grid(&events[reveal].payload)?;
                let symbols: [[&str; 3]; 5] = std::array::from_fn(|col| {
                    std::array::from_fn(|row| {
                        columns
                            .get(col)
                            .and_then(|c| c.get(row))
                            .and_then(|s| s.as_deref())
                            .unwrap_or("")
                    })
                });
                let mut candidates = self.wins.evaluate(definition, &symbols);
                for candidate in &mut candidates {
                    candidate.id = format!("spin-{reveal}.{}", candidate.id);
                }
                let phase = if in_feature {
                    Phase::Current { reveal }
                } else {
                    Phase::Credit { reveal, next: 0 }
                };
                (phase, Effect::EvaluateWinRules { candidates })
            }
            Phase::Current { reveal } => (
                Phase::Credit { reveal, next: 0 },
                set(
                    Scope::Spin,
                    CURRENT,
                    counter(context, Scope::Feature, NEXT)?,
                ),
            ),
            Phase::Credit { reveal, next } => {
                let Payload::WinRulesEvaluated { candidates } = &events[reveal + 1].payload else {
                    return Err("missing Free Spins win evaluation");
                };
                let current = if in_feature {
                    counter(context, Scope::Spin, CURRENT)?
                } else {
                    1
                };
                if let Some((index, candidate)) = candidates
                    .iter()
                    .enumerate()
                    .skip(next)
                    .find(|(_, win)| win.accepted())
                {
                    let amount = candidate
                        .amount
                        .0
                        .checked_mul(u64::from(current))
                        .ok_or("Free Spins award overflow")?;
                    (
                        Phase::Credit {
                            reveal,
                            next: index + 1,
                        },
                        Effect::Credit {
                            id: candidate.id.clone(),
                            amount: Amount(amount),
                        },
                    )
                } else if in_feature {
                    let next = current
                        .checked_add(self.config.multiplier_increment)
                        .ok_or("Free Spins multiplier overflow")?;
                    (Phase::Trigger { reveal }, set(Scope::Feature, NEXT, next))
                } else {
                    self.trigger(context, reveal, false)?
                }
            }
            Phase::Trigger { reveal } => self.trigger(context, reveal, true)?,
            Phase::InitialSpins => (
                Phase::InitialMultiplier,
                set(Scope::Feature, REMAINING, self.config.initial_spins),
            ),
            Phase::InitialMultiplier => (
                Phase::Consume,
                set(Scope::Feature, NEXT, self.config.initial_multiplier),
            ),
            Phase::Consume => consume(context)?,
            Phase::Begin => (
                Phase::Reveal {
                    start: events.len(),
                },
                Effect::BeginSpin,
            ),
            Phase::Finish => (Phase::Finish, Effect::Finish),
        };
        self.phase.set(phase);
        Ok(Some(effect))
    }
}

impl FreeSpins<'_> {
    fn trigger(
        &self,
        context: &Context<'_>,
        reveal: usize,
        in_feature: bool,
    ) -> Result<(Phase, Effect), &'static str> {
        let count = grid(&context.events()[reveal].payload)?
            .iter()
            .flatten()
            .filter(|symbol| symbol.as_deref() == Some(self.config.symbol_id.as_str()))
            .count();
        if !in_feature {
            return Ok(
                if matches!(self.trigger_policy, TriggerPolicy::ForceFinal { .. })
                    || count >= self.config.entry_threshold
                {
                    (
                        Phase::InitialSpins,
                        Effect::EnterFeature {
                            mode: self.config.mode_id.clone(),
                        },
                    )
                } else {
                    (Phase::Finish, Effect::Finish)
                },
            );
        }
        let remaining = counter(context, Scope::Feature, REMAINING)?;
        let retrigger = match &self.trigger_policy {
            TriggerPolicy::Natural => count >= self.config.retrigger_threshold,
            TriggerPolicy::ForceFinal { retriggered } => {
                remaining == 0 && !retriggered.replace(true)
            }
        };
        if retrigger {
            let remaining = remaining
                .checked_add(self.config.retrigger_spins)
                .ok_or("Free Spins counter overflow")?;
            return Ok((Phase::Consume, set(Scope::Feature, REMAINING, remaining)));
        }
        consume(context)
    }
}

fn consume(context: &Context<'_>) -> Result<(Phase, Effect), &'static str> {
    let remaining = counter(context, Scope::Feature, REMAINING)?;
    Ok(match remaining.checked_sub(1) {
        Some(next) => (Phase::Begin, set(Scope::Feature, REMAINING, next)),
        None => (Phase::Finish, Effect::ExitFeature),
    })
}

fn grid(payload: &Payload) -> Result<&[Vec<Option<String>>], &'static str> {
    match payload {
        Payload::GridRevealed { columns, .. } | Payload::CellsRevealed { columns, .. } => {
            Ok(columns)
        }
        _ => Err("missing Free Spins grid"),
    }
}

fn counter(context: &Context<'_>, scope: Scope, id: &str) -> Result<u32, &'static str> {
    match context.variable(scope, id) {
        Some(Variable::Counter(value)) => Ok(value),
        _ => Err("missing Free Spins counter"),
    }
}

fn set(scope: Scope, id: &str, value: u32) -> Effect {
    Effect::SetVariable {
        scope,
        id: id.into(),
        value: Variable::Counter(value),
    }
}

/// Fast policy-aware Free Spins evaluation used by the optimizer. Produces
/// bit-for-bit identical outcomes to [`play`] across all four Maximum Return
/// policies while avoiding per-spin event ledger allocations, falling back to
/// [`play`] whenever a round approaches `MAX_STEPS`.
pub(crate) fn fast_outcome(
    snapshot: &ResolvedSnapshot,
    seed: Seed,
    cap: Amount,
) -> Result<FastRoundOutcome, RoundError> {
    if cap.0 == 0 {
        return Err(RoundError::InvalidRules);
    }
    let resolved_fs = snapshot
        .free_spins()
        .ok_or(RoundError::UnsupportedEvaluatorVersion)?;
    let config = &resolved_fs.config;
    let base_def = &snapshot.snapshot().definition;
    let feat_def = &resolved_fs.definition;
    let wins = snapshot
        .win_rules()
        .ok_or(RoundError::UnsupportedEvaluatorVersion)?;

    let policy = snapshot.maximum_return_policy();
    let stop_at_cap = policy.is_none();
    let apply_cap = matches!(
        policy.map(|p| p.kind),
        None | Some(PolicyKind::CappedContinuation)
    );

    let base_cells = CellDraws::new(base_def);
    let feat_cells = CellDraws::new(feat_def);
    let base_lengths = base_cells.is_none().then(|| {
        base_def.strips.each_ref().map(|strip| {
            std::num::NonZeroU32::new(strip.len() as u32).expect("validated strip lengths")
        })
    });
    let feat_lengths = feat_cells.is_none().then(|| {
        feat_def.strips.each_ref().map(|strip| {
            std::num::NonZeroU32::new(strip.len() as u32).expect("validated strip lengths")
        })
    });

    let mut stream = crate::stream::DrawStream::new(snapshot.stream_version(), seed)
        .map_err(RoundError::Stream)?;
    let cap_u128 = u128::from(cap.0);
    let mut raw = 0_u128;
    let mut credited = 0_u128;
    let mut steps = 1_u32;

    let base_grid = if let Some(cells) = &base_cells {
        let mut tickets = [0_u32; CELLS];
        for ticket in &mut tickets {
            *ticket = stream.draw(cells.bound).map_err(RoundError::Stream)?.value;
        }
        steps += CELLS as u32 + 2;
        cells
            .grid(tickets)
            .ok_or(RoundError::Evaluation("invalid independent cell tickets"))?
    } else {
        let lengths = base_lengths.expect("cyclic strips");
        let mut stops = [0_u32; 5];
        for (stop, bound) in stops.iter_mut().zip(lengths) {
            *stop = stream.draw(bound).map_err(RoundError::Stream)?.value;
        }
        steps += 7;
        crate::lines::cyclic_window(base_def, stops)?
    };

    let candidates = wins.evaluate(base_def, &base_grid);
    for candidate in &candidates {
        if candidate.accepted() {
            steps += 1;
            let amt = u128::from(candidate.amount.0);
            raw += amt;
            credited = if apply_cap {
                (credited + amt).min(cap_u128)
            } else {
                credited + amt
            };
            if stop_at_cap && credited == cap_u128 {
                return Ok(FastRoundOutcome {
                    raw_award: RoundAward(credited),
                    credited_award: RoundAward(credited),
                    pool_eligible: true,
                });
            }
        }
    }

    let base_scatters = base_grid
        .iter()
        .flatten()
        .filter(|symbol| **symbol == config.symbol_id)
        .count();
    if base_scatters < config.entry_threshold {
        let pool_eligible =
            policy.map(|p| p.kind) != Some(PolicyKind::PoolExclusion) || credited <= cap_u128;
        return Ok(FastRoundOutcome {
            raw_award: RoundAward(if stop_at_cap { credited } else { raw }),
            credited_award: RoundAward(credited),
            pool_eligible,
        });
    }

    let mut remaining = config.initial_spins;
    let mut next_mult = config.initial_multiplier;
    steps += 4;

    let fallback = || -> Result<FastRoundOutcome, RoundError> {
        let round = play(
            snapshot,
            seed,
            Rules {
                cap: Some(cap),
                ..Rules::default()
            },
            None,
        )?;
        Ok(match round.maximum_return() {
            Some(mr) => FastRoundOutcome {
                raw_award: mr.raw_award,
                credited_award: mr.credited_award,
                pool_eligible: mr.pool_eligible,
            },
            None => FastRoundOutcome {
                raw_award: round.total(),
                credited_award: round.total(),
                pool_eligible: true,
            },
        })
    };

    while remaining > 0 {
        if steps > MAX_STEPS - 256 {
            return fallback();
        }
        remaining -= 1;
        let current = next_mult;
        steps += 2;

        let feat_grid = if let Some(cells) = &feat_cells {
            let mut tickets = [0_u32; CELLS];
            for ticket in &mut tickets {
                *ticket = stream.draw(cells.bound).map_err(RoundError::Stream)?.value;
            }
            steps += CELLS as u32 + 3;
            cells
                .grid(tickets)
                .ok_or(RoundError::Evaluation("invalid independent cell tickets"))?
        } else {
            let lengths = feat_lengths.expect("cyclic strips");
            let mut stops = [0_u32; 5];
            for (stop, bound) in stops.iter_mut().zip(lengths) {
                *stop = stream.draw(bound).map_err(RoundError::Stream)?.value;
            }
            steps += 8;
            crate::lines::cyclic_window(feat_def, stops)?
        };

        let candidates = wins.evaluate(feat_def, &feat_grid);
        for candidate in &candidates {
            if candidate.accepted() {
                steps += 1;
                if steps >= MAX_STEPS - 64 {
                    return fallback();
                }
                let amount = candidate
                    .amount
                    .0
                    .checked_mul(u64::from(current))
                    .ok_or(RoundError::Evaluation("Free Spins award overflow"))?;
                let amt = u128::from(amount);
                raw += amt;
                credited = if apply_cap {
                    (credited + amt).min(cap_u128)
                } else {
                    credited + amt
                };
                if stop_at_cap && credited == cap_u128 {
                    return Ok(FastRoundOutcome {
                        raw_award: RoundAward(credited),
                        credited_award: RoundAward(credited),
                        pool_eligible: true,
                    });
                }
            }
        }

        next_mult = current
            .checked_add(config.multiplier_increment)
            .ok_or(RoundError::Evaluation("Free Spins multiplier overflow"))?;
        steps += 2;

        let feat_scatters = feat_grid
            .iter()
            .flatten()
            .filter(|symbol| **symbol == config.symbol_id)
            .count();
        if feat_scatters >= config.retrigger_threshold {
            remaining = remaining
                .checked_add(config.retrigger_spins)
                .ok_or(RoundError::Evaluation("Free Spins counter overflow"))?;
            steps += 1;
        }
    }

    if steps >= MAX_STEPS {
        return fallback();
    }

    let pool_eligible =
        policy.map(|p| p.kind) != Some(PolicyKind::PoolExclusion) || credited <= cap_u128;
    Ok(FastRoundOutcome {
        raw_award: RoundAward(if stop_at_cap { credited } else { raw }),
        credited_award: RoundAward(credited),
        pool_eligible,
    })
}
