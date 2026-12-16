use crate::{
    Amount, Definition,
    independent::{CELLS, CellDraws},
    lines::{LINES_EVALUATOR_VERSION, LinesEvaluator, cyclic_window},
    resolution::{ResolvedSnapshot, valid_id},
    stream::{DrawStream, Seed, StreamError},
    win_rules::{Candidate, EVALUATOR_VERSION as WIN_RULES_VERSION, RuleRound},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    mem::discriminant,
    num::NonZeroU32,
};

pub const ROUND_VERSION: u32 = 1;
pub const MAX_STEPS: u32 = 4096;
pub const MAX_FEATURE_DEPTH: usize = 16;

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Rules {
    pub step_limit: u32,
    pub cap: Option<Amount>,
}

impl Default for Rules {
    fn default() -> Self {
        Self {
            step_limit: MAX_STEPS,
            cap: None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RoundError {
    InvalidRules,
    UnsupportedEvaluatorVersion,
    Evaluation(&'static str),
    Stream(StreamError),
    StepLimit,
    Unfinished,
    FeatureDepth,
    NoActiveFeature,
    InactiveScope,
    VariableTypeMismatch,
    InvalidId,
    InvalidStop,
    ZeroAward,
    DuplicateAward,
    AwardOverflow,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Scope {
    Round,
    Feature,
    Spin,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "type", content = "value", rename_all = "kebab-case")]
pub enum Variable {
    Flag(bool),
    Counter(u32),
    Amount(Amount),
}

#[derive(Debug)]
pub enum Effect {
    BeginSpin,
    Draw {
        id: String,
        bound: NonZeroU32,
    },
    RevealLines {
        stops: [u32; 5],
    },
    RevealCells {
        tickets: [u32; CELLS],
    },
    EvaluateWinRules {
        candidates: Vec<Candidate>,
    },
    SetVariable {
        scope: Scope,
        id: String,
        value: Variable,
    },
    EnterFeature {
        mode: String,
    },
    ExitFeature,
    Credit {
        id: String,
        amount: Amount,
    },
    Finish,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Completion {
    Finished,
    HardCap,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum Payload {
    RoundStarted,
    SpinStarted,
    Drawn {
        id: String,
        bound: u32,
        value: u32,
        rejected: u32,
    },
    GridRevealed {
        stops: [u32; 5],
        columns: Box<[[String; 3]; 5]>,
    },
    CellsRevealed {
        columns: Box<[[String; 3]; 5]>,
    },
    WinRulesEvaluated {
        candidates: Vec<Candidate>,
    },
    VariableSet {
        scope: Scope,
        id: String,
        previous: Option<Variable>,
        value: Variable,
    },
    FeatureEntered,
    FeatureExited,
    AwardApplied {
        id: String,
        requested: Amount,
    },
    RoundCompleted {
        reason: Completion,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub sequence: usize,
    pub mode_path: Vec<String>,
    pub delta: Amount,
    pub running_total: Amount,
    pub payload: Payload,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedRound {
    version: u32,
    stream_version: u32,
    evaluator_version: u32,
    snapshot_id: String,
    seed: Seed,
    wager: Amount,
    rules: Rules,
    total: Amount,
    events: Vec<Event>,
}

impl GeneratedRound {
    pub fn events(&self) -> &[Event] {
        &self.events
    }

    pub fn total(&self) -> Amount {
        self.total
    }
}

pub struct Context<'a> {
    state: &'a State<'a>,
}

impl Context<'_> {
    pub fn definition(&self) -> &Definition {
        self.state.active_definition()
    }

    pub fn events(&self) -> &[Event] {
        &self.state.events
    }

    pub fn running_total(&self) -> Amount {
        self.state.total
    }

    pub fn mode_path(&self) -> impl Iterator<Item = &str> {
        self.state.mode_path()
    }

    pub fn variable(&self, scope: Scope, id: &str) -> Option<Variable> {
        self.state.variables(scope)?.get(id).copied()
    }
}

/// A trusted implementation must derive each effect from the supplied context
/// and the executable rules for its version.
pub trait Evaluation {
    fn version(&self) -> u32;
    fn step(&self, context: &Context<'_>) -> Result<Option<Effect>, &'static str>;
}

/// Play the resolved snapshot with the production evaluator registered for its version.
pub fn play_resolved_round(
    resolved: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
) -> Result<GeneratedRound, RoundError> {
    let snapshot = resolved.snapshot();
    match snapshot.evaluator_version {
        LINES_EVALUATOR_VERSION | crate::independent::EVALUATOR_VERSION => play_round(
            resolved,
            seed,
            rules,
            &LinesEvaluator::new(&snapshot.definition),
        ),
        WIN_RULES_VERSION => play_round(
            resolved,
            seed,
            rules,
            &RuleRound::new(
                &snapshot.definition,
                resolved
                    .win_rules()
                    .ok_or(RoundError::UnsupportedEvaluatorVersion)?,
            ),
        ),
        crate::free_spins::EVALUATOR_VERSION => crate::free_spins::play(resolved, seed, rules),
        _ => Err(RoundError::UnsupportedEvaluatorVersion),
    }
}

pub fn play_round(
    resolved: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
    evaluator: &(impl Evaluation + ?Sized),
) -> Result<GeneratedRound, RoundError> {
    validate_rules(rules)?;
    let version = evaluator.version();
    if version != resolved.snapshot().evaluator_version {
        return Err(RoundError::UnsupportedEvaluatorVersion);
    }
    play_identified_round(
        resolved,
        resolved.math_hash(),
        seed,
        rules,
        evaluator,
        version,
    )
}

pub(crate) fn play_mode_round(
    resolved: &ResolvedSnapshot,
    snapshot_id: &str,
    seed: Seed,
    rules: Rules,
    evaluator: &crate::modes::ModeEvaluator<'_>,
) -> Result<GeneratedRound, RoundError> {
    validate_rules(rules)?;
    // Mode evaluator v2 consumes the resolved Lines v1 input contract.
    if resolved.snapshot().evaluator_version != 1 {
        return Err(RoundError::UnsupportedEvaluatorVersion);
    }
    play_identified_round(
        resolved,
        snapshot_id,
        seed,
        rules,
        evaluator,
        evaluator.version(),
    )
}

fn validate_rules(rules: Rules) -> Result<(), RoundError> {
    if !(1..=MAX_STEPS).contains(&rules.step_limit) || rules.cap == Some(Amount(0)) {
        return Err(RoundError::InvalidRules);
    }
    Ok(())
}

fn play_identified_round(
    resolved: &ResolvedSnapshot,
    snapshot_id: &str,
    seed: Seed,
    rules: Rules,
    evaluator: &(impl Evaluation + ?Sized),
    evaluator_version: u32,
) -> Result<GeneratedRound, RoundError> {
    let stream_version = resolved.stream_version();
    let mut state = State {
        definition: &resolved.snapshot().definition,
        free_spins_definition: resolved.free_spins().map(|feature| &feature.definition),
        stream: DrawStream::new(stream_version, seed).map_err(RoundError::Stream)?,
        cap: rules.cap,
        total: Amount(0),
        awards: HashSet::new(),
        round: Variables::new(),
        spin: None,
        features: Vec::new(),
        events: Vec::new(),
    };
    state.record(Amount(0), Payload::RoundStarted);
    for _ in 0..rules.step_limit {
        let effect = evaluator
            .step(&Context { state: &state })
            .map_err(RoundError::Evaluation)?
            .ok_or(RoundError::Unfinished)?;
        if let Some(reason) = state.apply(effect)? {
            state.record(Amount(0), Payload::RoundCompleted { reason });
            return Ok(GeneratedRound {
                version: ROUND_VERSION,
                stream_version,
                evaluator_version,
                snapshot_id: snapshot_id.into(),
                seed,
                wager: Amount(1_000_000),
                rules,
                total: state.total,
                events: state.events,
            });
        }
    }
    Err(RoundError::StepLimit)
}

type Variables = HashMap<String, Variable>;

struct Feature {
    mode: String,
    variables: Variables,
}

struct State<'a> {
    definition: &'a Definition,
    free_spins_definition: Option<&'a Definition>,
    stream: DrawStream,
    cap: Option<Amount>,
    total: Amount,
    awards: HashSet<String>,
    round: Variables,
    spin: Option<Variables>,
    features: Vec<Feature>,
    events: Vec<Event>,
}

impl State<'_> {
    fn active_definition(&self) -> &Definition {
        match (self.features.last(), self.free_spins_definition) {
            (Some(frame), Some(definition)) if frame.mode == definition.mode_id => definition,
            _ => self.definition,
        }
    }

    fn variables(&self, scope: Scope) -> Option<&Variables> {
        match scope {
            Scope::Round => Some(&self.round),
            Scope::Feature => self.features.last().map(|feature| &feature.variables),
            Scope::Spin => self.spin.as_ref(),
        }
    }

    fn variables_mut(&mut self, scope: Scope) -> Result<&mut Variables, RoundError> {
        match scope {
            Scope::Round => Some(&mut self.round),
            Scope::Feature => self
                .features
                .last_mut()
                .map(|feature| &mut feature.variables),
            Scope::Spin => self.spin.as_mut(),
        }
        .ok_or(RoundError::InactiveScope)
    }

    fn mode_path(&self) -> impl Iterator<Item = &str> {
        std::iter::once(self.definition.mode_id.as_str())
            .chain(self.features.iter().map(|feature| feature.mode.as_str()))
    }

    fn record(&mut self, delta: Amount, payload: Payload) {
        self.events.push(Event {
            sequence: self.events.len(),
            mode_path: self.mode_path().map(str::to_owned).collect(),
            delta,
            running_total: self.total,
            payload,
        });
    }

    fn apply(&mut self, effect: Effect) -> Result<Option<Completion>, RoundError> {
        let mut delta = Amount(0);
        let payload = match effect {
            Effect::BeginSpin => {
                self.spin = Some(Variables::new());
                Payload::SpinStarted
            }
            Effect::Draw { id, bound } => {
                check_id(&id)?;
                let draw = self.stream.draw(bound).map_err(RoundError::Stream)?;
                Payload::Drawn {
                    id,
                    bound: bound.get(),
                    value: draw.value,
                    rejected: draw.rejected,
                }
            }
            Effect::RevealLines { stops } => self.reveal(stops)?,
            Effect::RevealCells { tickets } => {
                let columns = CellDraws::new(self.active_definition())
                    .and_then(|draws| draws.grid(tickets))
                    .ok_or(RoundError::Evaluation("invalid independent cell tickets"))?
                    .map(|column| column.map(str::to_owned));
                Payload::CellsRevealed {
                    columns: Box::new(columns),
                }
            }
            Effect::EvaluateWinRules { candidates } => Payload::WinRulesEvaluated { candidates },
            Effect::SetVariable { scope, id, value } => {
                check_id(&id)?;
                let variables = self.variables_mut(scope)?;
                let previous = variables.get(&id).copied();
                if previous.is_some_and(|old| discriminant(&old) != discriminant(&value)) {
                    return Err(RoundError::VariableTypeMismatch);
                }
                variables.insert(id.clone(), value);
                Payload::VariableSet {
                    scope,
                    id,
                    previous,
                    value,
                }
            }
            Effect::EnterFeature { mode } => {
                check_id(&mode)?;
                if self.features.len() == MAX_FEATURE_DEPTH {
                    return Err(RoundError::FeatureDepth);
                }
                self.spin = None;
                self.features.push(Feature {
                    mode,
                    variables: Variables::new(),
                });
                Payload::FeatureEntered
            }
            Effect::ExitFeature => {
                if self.features.is_empty() {
                    return Err(RoundError::NoActiveFeature);
                }
                self.record(delta, Payload::FeatureExited);
                self.features.pop();
                self.spin = None;
                return Ok(None);
            }
            Effect::Credit { id, amount } => {
                delta = self.credit(&id, amount)?;
                Payload::AwardApplied {
                    id,
                    requested: amount,
                }
            }
            Effect::Finish => {
                if !self.features.is_empty() {
                    return Err(RoundError::Unfinished);
                }
                return Ok(Some(Completion::Finished));
            }
        };
        self.record(delta, payload);
        Ok((self.cap == Some(self.total)).then_some(Completion::HardCap))
    }

    fn credit(&mut self, id: &str, amount: Amount) -> Result<Amount, RoundError> {
        check_id(id)?;
        if amount.0 == 0 {
            return Err(RoundError::ZeroAward);
        }
        if !self.awards.insert(id.to_owned()) {
            return Err(RoundError::DuplicateAward);
        }
        let credited = match self.cap {
            Some(cap) => amount.0.min(cap.0 - self.total.0),
            None => amount.0,
        };
        self.total = Amount(
            self.total
                .0
                .checked_add(credited)
                .ok_or(RoundError::AwardOverflow)?,
        );
        Ok(Amount(credited))
    }

    fn reveal(&self, stops: [u32; 5]) -> Result<Payload, RoundError> {
        let columns =
            cyclic_window(self.active_definition(), stops)?.map(|column| column.map(str::to_owned));
        Ok(Payload::GridRevealed {
            stops,
            columns: Box::new(columns),
        })
    }
}

fn check_id(id: &str) -> Result<(), RoundError> {
    valid_id(id).then_some(()).ok_or(RoundError::InvalidId)
}
