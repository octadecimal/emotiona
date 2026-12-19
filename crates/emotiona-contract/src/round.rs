use crate::{
    Amount, Definition,
    composed::{GridDimensions, HeldCell, MAX_STEPS_V8, WagerMode},
    independent::{CELLS, CellDraws},
    lines::{LINES_EVALUATOR_VERSION, LinesEvaluator, cyclic_window},
    maximum_return::{PolicyKind, RoundAward, RoundMaximumReturn},
    resolution::{ResolvedSnapshot, valid_id},
    stream::{DrawStream, Seed, StreamError},
    win_rules::{
        Candidate, EVALUATOR_VERSION as WIN_RULES_VERSION, RuleRound, TOPOLOGY_EVALUATOR_VERSION,
    },
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    io,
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
    GridRepeatLimit,
    LedgerLimit,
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

impl RoundError {
    pub(crate) fn is_unclassified_attempt(self, snapshot: &ResolvedSnapshot) -> bool {
        self == Self::GridRepeatLimit
            || (self == Self::StepLimit
                && matches!(
                    snapshot.snapshot().evaluator_version,
                    crate::free_spins::EVALUATOR_VERSION
                        | crate::grid_effects::EVALUATOR_VERSION
                        | crate::composed::EVALUATOR_VERSION
                ))
    }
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
    Text(&'static str),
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
    RevealComposedGrid {
        stops: Vec<u32>,
        columns: Vec<Vec<Option<String>>>,
        held_cells: Vec<HeldCell>,
        locked_values: Vec<([usize; 2], Amount)>,
    },
    RevealComposedCells {
        columns: Vec<Vec<Option<String>>>,
        held_cells: Vec<HeldCell>,
        locked_values: Vec<([usize; 2], Amount)>,
    },
    EvaluateWinRules {
        candidates: Vec<Candidate>,
    },
    TransformGrid(Box<crate::grid_effects::Transformation>),
    GridRepeatLimit,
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
    RoundStarted {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        dimensions: Option<GridDimensions>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        wager_mode: Option<WagerMode>,
    },
    SpinStarted,
    Drawn {
        id: String,
        bound: u32,
        value: u32,
        rejected: u32,
    },
    GridRevealed {
        stops: Vec<u32>,
        columns: Vec<Vec<Option<String>>>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        held_cells: Vec<HeldCell>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        locked_values: Vec<([usize; 2], Amount)>,
    },
    CellsRevealed {
        columns: Vec<Vec<Option<String>>>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        held_cells: Vec<HeldCell>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        locked_values: Vec<([usize; 2], Amount)>,
    },
    WinRulesEvaluated {
        candidates: Vec<Candidate>,
    },
    GridTransformed(Box<crate::grid_effects::Transformation>),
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
    pub running_total: RoundAward,
    pub payload: Payload,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedRound {
    version: u32,
    stream_version: u32,
    evaluator_version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    dimensions: Option<GridDimensions>,
    snapshot_id: String,
    seed: Seed,
    wager: Amount,
    rules: Rules,
    total: RoundAward,
    events: Vec<Event>,
    #[serde(skip_serializing_if = "Option::is_none")]
    maximum_return: Option<RoundMaximumReturn>,
}

impl GeneratedRound {
    pub fn dimensions(&self) -> Option<GridDimensions> {
        self.dimensions
    }

    pub fn wager(&self) -> Amount {
        self.wager
    }
    pub fn events(&self) -> &[Event] {
        &self.events
    }

    pub fn total(&self) -> RoundAward {
        self.total
    }

    pub fn maximum_return(&self) -> Option<RoundMaximumReturn> {
        self.maximum_return
    }

    pub fn pool_eligible(&self) -> bool {
        self.maximum_return
            .is_none_or(|evidence| evidence.pool_eligible)
    }

    /// Complete credited total usable as an allocation key, if eligible and in range.
    pub fn allocation_payout(&self) -> Option<Amount> {
        self.pool_eligible()
            .then(|| self.total.as_amount())
            .flatten()
    }
}

/// The settlement ledger for a forced test, without a replay identity.
pub struct ForcedRound(pub(crate) GeneratedRound);

impl ForcedRound {
    pub fn events(&self) -> &[Event] {
        self.0.events()
    }

    pub fn maximum_return(&self) -> Option<RoundMaximumReturn> {
        self.0.maximum_return()
    }
}

impl AsRef<[Event]> for ForcedRound {
    fn as_ref(&self) -> &[Event] {
        self.events()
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

    pub fn running_total(&self) -> RoundAward {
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
    play_resolved_round_with_event_budget(resolved, seed, rules, None)
}

/// Limit the serialized events retained in memory. The caller still checks
/// the complete response size, which includes the round metadata.
pub fn play_resolved_round_bounded(
    resolved: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
    event_bytes: usize,
) -> Result<GeneratedRound, RoundError> {
    play_resolved_round_with_event_budget(resolved, seed, rules, Some(event_bytes))
}

pub(crate) fn play_resolved_round_with_event_budget(
    resolved: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
    event_bytes: Option<usize>,
) -> Result<GeneratedRound, RoundError> {
    let snapshot = resolved.snapshot();
    match snapshot.evaluator_version {
        LINES_EVALUATOR_VERSION | crate::independent::EVALUATOR_VERSION => {
            play_round_with_event_budget(
                resolved,
                seed,
                rules,
                &LinesEvaluator::new(&snapshot.definition),
                event_bytes,
            )
        }
        WIN_RULES_VERSION | TOPOLOGY_EVALUATOR_VERSION => play_round_with_event_budget(
            resolved,
            seed,
            rules,
            &RuleRound::new(
                &snapshot.definition,
                resolved
                    .win_rules()
                    .ok_or(RoundError::UnsupportedEvaluatorVersion)?,
            ),
            event_bytes,
        ),
        crate::free_spins::EVALUATOR_VERSION => {
            crate::free_spins::play(resolved, seed, rules, event_bytes)
        }
        crate::grid_effects::EVALUATOR_VERSION => {
            crate::grid_effects::play(resolved, seed, rules, event_bytes, None)
        }
        crate::composed::EVALUATOR_VERSION => {
            crate::composed::play(resolved, seed, rules, event_bytes)
        }
        _ => Err(RoundError::UnsupportedEvaluatorVersion),
    }
}

pub fn play_round(
    resolved: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
    evaluator: &(impl Evaluation + ?Sized),
) -> Result<GeneratedRound, RoundError> {
    play_round_with_event_budget(resolved, seed, rules, evaluator, None)
}

pub(crate) fn play_round_with_event_budget(
    resolved: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
    evaluator: &(impl Evaluation + ?Sized),
    event_bytes: Option<usize>,
) -> Result<GeneratedRound, RoundError> {
    validate_rules_for(rules, resolved.default_step_limit())?;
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
        event_bytes,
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
        None,
    )
}

fn validate_rules(rules: Rules) -> Result<(), RoundError> {
    validate_rules_for(rules, MAX_STEPS)
}

fn validate_rules_for(rules: Rules, max_steps: u32) -> Result<(), RoundError> {
    let cap_limit = max_steps.clamp(MAX_STEPS, MAX_STEPS_V8);
    if !(1..=cap_limit).contains(&rules.step_limit) || rules.cap == Some(Amount(0)) {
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
    event_bytes: Option<usize>,
) -> Result<GeneratedRound, RoundError> {
    let stream_version = resolved.stream_version();
    let policy = resolved.maximum_return_policy();
    let mut state = State {
        definition: &resolved.snapshot().definition,
        free_spins_definition: resolved.free_spins().map(|feature| &feature.definition),
        stream: DrawStream::new(stream_version, seed).map_err(RoundError::Stream)?,
        cap: match policy.map(|policy| policy.kind) {
            Some(PolicyKind::NaturalLimit | PolicyKind::PoolExclusion) => None,
            _ => rules.cap,
        },
        stop_at_cap: policy.is_none(),
        total: RoundAward::default(),
        raw_award: RoundAward::default(),
        awards: HashSet::new(),
        round: Variables::new(),
        spin: None,
        features: Vec::new(),
        events: Vec::new(),
        event_budget: event_bytes.map(EventBudget),
    };
    let dimensions = resolved.composed().map(|composed| composed.dimensions);
    let wager_mode = resolved.wager_mode().cloned();
    state.record(
        Amount(0),
        Payload::RoundStarted {
            dimensions,
            wager_mode,
        },
    )?;
    for _ in 0..rules.step_limit {
        let effect = evaluator
            .step(&Context { state: &state })
            .map_err(RoundError::Evaluation)?
            .ok_or(RoundError::Unfinished)?;
        if let Some(reason) = state.apply(effect)? {
            state.record(Amount(0), Payload::RoundCompleted { reason })?;
            return Ok(GeneratedRound {
                version: ROUND_VERSION,
                stream_version,
                evaluator_version,
                dimensions,
                snapshot_id: snapshot_id.into(),
                seed,
                wager: resolved.wager(),
                rules,
                total: state.total,
                events: state.events,
                maximum_return: policy.map(|policy| RoundMaximumReturn {
                    policy,
                    raw_award: state.raw_award,
                    credited_award: state.total,
                    pool_eligible: policy.kind != PolicyKind::PoolExclusion
                        || rules.cap.is_none_or(|cap| state.total <= cap.into()),
                }),
            });
        }
    }
    Err(RoundError::StepLimit)
}

type Variables = HashMap<String, Variable>;

struct EventBudget(usize);

impl io::Write for EventBudget {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0 = self
            .0
            .checked_sub(bytes.len())
            .ok_or_else(|| io::Error::other("round events exceed their byte budget"))?;
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

struct Feature {
    mode: String,
    variables: Variables,
}

struct State<'a> {
    definition: &'a Definition,
    free_spins_definition: Option<&'a Definition>,
    stream: DrawStream,
    cap: Option<Amount>,
    stop_at_cap: bool,
    total: RoundAward,
    raw_award: RoundAward,
    awards: HashSet<String>,
    round: Variables,
    spin: Option<Variables>,
    features: Vec<Feature>,
    events: Vec<Event>,
    event_budget: Option<EventBudget>,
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

    fn record(&mut self, delta: Amount, payload: Payload) -> Result<(), RoundError> {
        let event = Event {
            sequence: self.events.len(),
            mode_path: self.mode_path().map(str::to_owned).collect(),
            delta,
            running_total: self.total,
            payload,
        };
        if let Some(budget) = &mut self.event_budget {
            // Account for a separator per event. The envelope is checked by the caller.
            budget.0 = budget.0.checked_sub(1).ok_or(RoundError::LedgerLimit)?;
            serde_json::to_writer(budget, &event).map_err(|_| RoundError::LedgerLimit)?;
        }
        self.events.push(event);
        Ok(())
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
                    .into_iter()
                    .map(|column| column.into_iter().map(|s| Some(s.to_owned())).collect())
                    .collect();
                Payload::CellsRevealed {
                    columns,
                    held_cells: Vec::new(),
                    locked_values: Vec::new(),
                }
            }
            Effect::RevealComposedGrid {
                stops,
                columns,
                held_cells,
                locked_values,
            } => Payload::GridRevealed {
                stops,
                columns,
                held_cells,
                locked_values,
            },
            Effect::RevealComposedCells {
                columns,
                held_cells,
                locked_values,
            } => Payload::CellsRevealed {
                columns,
                held_cells,
                locked_values,
            },
            Effect::EvaluateWinRules { candidates } => Payload::WinRulesEvaluated { candidates },
            Effect::TransformGrid(transformation) => Payload::GridTransformed(transformation),
            Effect::GridRepeatLimit => return Err(RoundError::GridRepeatLimit),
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
                self.record(delta, Payload::FeatureExited)?;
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
        self.record(delta, payload)?;
        Ok(
            (self.stop_at_cap && self.cap.map(RoundAward::from) == Some(self.total))
                .then_some(Completion::HardCap),
        )
    }

    fn credit(&mut self, id: &str, amount: Amount) -> Result<Amount, RoundError> {
        check_id(id)?;
        if amount.0 == 0 {
            return Err(RoundError::ZeroAward);
        }
        if !self.awards.insert(id.to_owned()) {
            return Err(RoundError::DuplicateAward);
        }
        self.raw_award.0 += u128::from(amount.0);
        // Each credit is a u64 and the step budget bounds the number of credits.
        let after = self.total.0 + u128::from(amount.0);
        let total = RoundAward(self.cap.map_or(after, |cap| after.min(u128::from(cap.0))));
        if self.stop_at_cap && total.as_amount().is_none() {
            return Err(RoundError::AwardOverflow);
        }
        let credited = Amount((total.0 - self.total.0) as u64);
        self.total = total;
        Ok(credited)
    }

    fn reveal(&self, stops: [u32; 5]) -> Result<Payload, RoundError> {
        let columns = cyclic_window(self.active_definition(), stops)?
            .into_iter()
            .map(|column| column.into_iter().map(|s| Some(s.to_owned())).collect())
            .collect();
        Ok(Payload::GridRevealed {
            stops: stops.to_vec(),
            columns,
            held_cells: Vec::new(),
            locked_values: Vec::new(),
        })
    }
}

fn check_id(id: &str) -> Result<(), RoundError> {
    valid_id(id).then_some(()).ok_or(RoundError::InvalidId)
}
