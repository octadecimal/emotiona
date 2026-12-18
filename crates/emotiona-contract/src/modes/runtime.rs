use super::{Action, CompiledProgram, Control, MODE_EVALUATOR_VERSION, On, expression::Inputs};
use crate::{
    resolution::ResolvedSnapshot,
    round::{
        Context, Effect, Evaluation, GeneratedRound, Payload, RoundError, Rules, play_mode_round,
    },
    stream::Seed,
};
use sha2::{Digest, Sha256};
use std::{
    cell::RefCell,
    collections::{BTreeMap, VecDeque},
};

pub(super) fn play(
    program: &CompiledProgram,
    resolved: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
) -> Result<GeneratedRound, RoundError> {
    if resolved.snapshot().definition.mode_id != program.base {
        return Err(RoundError::Evaluation(
            "mode program base does not match snapshot",
        ));
    }
    let mut hash = Sha256::new();
    hash.update(b"emotiona-mode-round-v1\0");
    hash.update(MODE_EVALUATOR_VERSION.to_be_bytes());
    hash.update(resolved.math_hash());
    hash.update(program.program_hash);
    let id = format!("{:x}", hash.finalize());
    let evaluator = Evaluator {
        program,
        cursor: RefCell::default(),
    };
    play_mode_round(resolved, &id, seed, rules, &evaluator)
}

pub(crate) struct Evaluator<'p> {
    program: &'p CompiledProgram,
    cursor: RefCell<Cursor<'p>>,
}

#[derive(Default)]
struct Cursor<'p> {
    actions: VecDeque<&'p Action>,
    control: Option<&'p Control>,
    resetting: bool,
    draws: Option<BTreeMap<String, u32>>,
}

impl Evaluation for Evaluator<'_> {
    fn version(&self) -> u32 {
        MODE_EVALUATOR_VERSION
    }

    fn step(&self, context: &Context<'_>) -> Result<Option<Effect>, &'static str> {
        self.cursor.borrow_mut().step(self.program, context)
    }
}

impl<'p> Cursor<'p> {
    fn step(
        &mut self,
        program: &'p CompiledProgram,
        context: &Context<'_>,
    ) -> Result<Option<Effect>, &'static str> {
        let event = context.events().last().ok_or("missing round event")?;
        match &event.payload {
            Payload::SpinStarted => self.draws = Some(BTreeMap::new()),
            Payload::FeatureEntered | Payload::FeatureExited => self.draws = None,
            Payload::Drawn { id, value, .. } => {
                self.draws
                    .as_mut()
                    .ok_or("draw outside a spin")?
                    .insert(id.clone(), *value);
            }
            _ => {}
        }

        let in_feature = context.mode_path().nth(1).is_some();
        if self.resetting {
            if in_feature {
                return Ok(Some(Effect::ExitFeature));
            }
            self.resetting = false;
        }

        let inputs = Inputs {
            context,
            draws: self.draws.as_ref(),
        };
        if self.control.is_none() {
            let on = match event.payload {
                Payload::RoundStarted { .. } => On::RoundStart,
                Payload::SpinStarted => On::SpinStart,
                Payload::GridRevealed { .. } => On::GridRevealed,
                Payload::FeatureEntered => On::FeatureEnter,
                Payload::FeatureExited => On::FeatureReturn,
                _ => return Err("unexpected mode event"),
            };
            let mode = context.mode_path().last().ok_or("missing active mode")?;
            let rules = program.modes.get(mode).ok_or("unknown active mode")?;
            for rule in rules.iter().filter(|rule| rule.trigger.on == on) {
                let trigger = &rule.trigger;
                if inputs.flag(&trigger.when)? {
                    if let Some(control) = &trigger.control
                        && self.control.replace(control).is_some()
                    {
                        return Err("conflicting mode controls");
                    }
                    self.actions.extend(&trigger.actions);
                }
            }
            let control = self.control.ok_or("missing mode control")?;
            match control {
                Control::Return | Control::Reset if !in_feature => {
                    return Err("no active mode frame");
                }
                Control::Finish if in_feature => return Err("cannot finish inside a feature"),
                _ => {}
            }
        }

        if let Some(action) = self.actions.pop_front() {
            return action.effect(&inputs).map(Some);
        }
        let effect = match self.control.take().ok_or("missing mode control")? {
            Control::BeginSpin => Effect::BeginSpin,
            Control::RevealLines(stops) => {
                if self.draws.is_none() {
                    return Err("reveal outside a spin");
                }
                let mut evaluated = [0; 5];
                for (value, stop) in evaluated.iter_mut().zip(stops.iter()) {
                    *value = inputs.counter(stop)?;
                }
                Effect::RevealLines { stops: evaluated }
            }
            Control::Push(mode) => Effect::EnterFeature { mode: mode.clone() },
            Control::Return => Effect::ExitFeature,
            Control::Reset => {
                self.resetting = true;
                Effect::ExitFeature
            }
            Control::Finish => Effect::Finish,
        };
        Ok(Some(effect))
    }
}

impl Action {
    fn effect(&self, inputs: &Inputs<'_, '_>) -> Result<Effect, &'static str> {
        match self {
            Self::Set { scope, id, value } => Ok(Effect::SetVariable {
                scope: *scope,
                id: id.clone(),
                value: inputs.evaluate(value)?,
            }),
            Self::Draw { id, bound } => {
                if inputs.draws.is_none() {
                    return Err("draw outside a spin");
                }
                Ok(Effect::Draw {
                    id: id.clone(),
                    bound: *bound,
                })
            }
            Self::Credit { id, amount } => Ok(Effect::Credit {
                id: format!("{id}.{}", inputs.context.events().len()),
                amount: inputs.amount(amount)?,
            }),
        }
    }
}
