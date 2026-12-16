//! Seeded Free Spins over the same sources, Win Rules and scoped state as paid spins.
use crate::{
    Amount, Definition,
    independent::{CELLS, CellDraws},
    lines::spin_reveal_step,
    require,
    resolution::ResolvedSnapshot,
    round::{
        Context, Effect, Evaluation, Event, GeneratedRound, MAX_STEPS, Payload, RoundError, Rules,
        Scope, Variable, play_round_with_event_budget,
    },
    stream::Seed,
    win_rules::WinRules,
};
use serde::{Deserialize, Serialize};
use std::cell::Cell;

pub const EVALUATOR_VERSION: u32 = 5;
const REMAINING: &str = "spins-remaining";
const CURRENT: &str = "current-multiplier";
const NEXT: &str = "next-multiplier";

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Config {
    pub(crate) mode_id: String,
    symbol_id: String,
    entry_threshold: usize,
    retrigger_threshold: usize,
    initial_spins: u32,
    retrigger_spins: u32,
    initial_multiplier: u32,
    multiplier_increment: u32,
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

/// A test trace with no replay identity or seed record.
pub struct ForcedRound(GeneratedRound);

impl ForcedRound {
    pub fn events(&self) -> &[Event] {
        self.0.events()
    }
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
                let symbols = columns
                    .each_ref()
                    .map(|column| column.each_ref().map(String::as_str));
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
            .filter(|symbol| **symbol == self.config.symbol_id)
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

fn grid(payload: &Payload) -> Result<&[[String; 3]; 5], &'static str> {
    match payload {
        Payload::GridRevealed { columns, .. } | Payload::CellsRevealed { columns } => Ok(columns),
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
