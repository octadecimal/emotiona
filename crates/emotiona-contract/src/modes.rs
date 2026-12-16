use crate::{
    resolution::{ResolvedSnapshot, valid_id},
    round::{GeneratedRound, RoundError, Rules, Scope, Variable},
    stream::Seed,
};
use serde::Serialize;
use std::{collections::BTreeMap, num::NonZeroU32};

mod compile;
mod expression;
mod runtime;

pub(crate) use runtime::Evaluator as ModeEvaluator;

pub const MODE_EVALUATOR_VERSION: u32 = 2;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    Flag,
    Counter,
    Amount,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "op", content = "args", rename_all = "kebab-case")]
pub enum Expr {
    Literal(Variable),
    Read(Scope, String),
    IsSet(Scope, String),
    DrawValue(String),
    RunningTotal,
    Not(Box<Expr>),
    Binary(Binary, Box<Expr>, Box<Expr>),
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Binary {
    Add,
    Subtract,
    Multiply,
    Equal,
    LessThan,
    And,
    Or,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum On {
    RoundStart,
    SpinStart,
    GridRevealed,
    FeatureEnter,
    FeatureReturn,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "action", rename_all = "kebab-case")]
pub enum Action {
    Set {
        scope: Scope,
        id: String,
        value: Expr,
    },
    Draw {
        id: String,
        bound: NonZeroU32,
    },
    Credit {
        id: String,
        amount: Expr,
    },
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "control", content = "target", rename_all = "kebab-case")]
pub enum Control {
    BeginSpin,
    RevealLines(Box<[Expr; 5]>),
    Push(String),
    Return,
    Reset,
    Finish,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Trigger {
    pub on: On,
    pub priority: i32,
    pub when: Expr,
    pub actions: Vec<Action>,
    pub control: Option<Control>,
}

#[derive(Default)]
pub struct Mode {
    pub parent: Option<String>,
    pub overrides: BTreeMap<String, Option<Trigger>>,
}

impl Mode {
    pub fn revert_rule(&mut self, id: &str) -> bool {
        self.overrides.remove(id).is_some()
    }
}

pub struct Program {
    pub base: String,
    pub modes: BTreeMap<String, Mode>,
    pub variables: Vec<(Scope, String, Kind)>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum InvalidProgram {
    InvalidId,
    MissingMode,
    InheritanceCycle,
    PushCycle,
    Limit,
    DuplicateVariable,
    UnknownVariable,
    TypeMismatch,
    PushToBase,
}

#[derive(Debug)]
pub struct CompiledProgram {
    base: String,
    modes: BTreeMap<String, Vec<Rule>>,
    program_hash: [u8; 32],
}

#[derive(Debug, Serialize)]
struct Rule {
    id: String,
    trigger: Trigger,
}

impl Program {
    pub fn compile(&self) -> Result<CompiledProgram, InvalidProgram> {
        compile::program(self)
    }

    pub fn detach(&mut self, id: &str) -> Result<(), InvalidProgram> {
        let mut compiled = self.compile()?;
        let rules = compiled
            .modes
            .remove(id)
            .ok_or(InvalidProgram::MissingMode)?;
        let mode = self.modes.get_mut(id).ok_or(InvalidProgram::MissingMode)?;
        mode.overrides = rules
            .into_iter()
            .map(|rule| (rule.id, Some(rule.trigger)))
            .collect();
        mode.parent = None;
        Ok(())
    }
}

impl CompiledProgram {
    pub fn play(
        &self,
        resolved: &ResolvedSnapshot,
        seed: Seed,
        rules: Rules,
    ) -> Result<GeneratedRound, RoundError> {
        runtime::play(self, resolved, seed, rules)
    }
}

fn check_id(id: &str) -> Result<(), InvalidProgram> {
    valid_id(id).then_some(()).ok_or(InvalidProgram::InvalidId)
}
