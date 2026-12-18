use super::{
    ComposedModeDefinition, EVALUATOR_VERSION, FeatureBehavior, GridDimensions, HeldCell,
    HoldScope, ModeSource, Resolved, StepOn, TriggerTiming,
};
use crate::{
    Amount,
    grid_effects::{Action, ActionKind, Repeat, Selection, Transformation},
    resolution::ResolvedSnapshot,
    round::{
        Context, Effect, Evaluation, ForcedRound, GeneratedRound, Payload, RoundError, Rules,
        Scope, Variable, play_round_with_event_budget,
    },
    stream::Seed,
};
use std::{cell::RefCell, collections::VecDeque, num::NonZeroU32};

pub(crate) const REMAINING: &str = "spins-remaining";
pub(crate) const COUNTER_MODE: &str = "counter-mode";
pub(crate) const CURRENT_MULTIPLIER: &str = "current-multiplier";
pub(crate) const NEXT_MULTIPLIER: &str = "next-multiplier";

type Position = [usize; 2];
type Grid = Vec<Vec<Option<String>>>;

/// Options for deterministic forced scenarios on `Evaluator 8` rounds.
#[derive(Clone, Debug, Default)]
pub struct ForcedComposedOptions {
    /// Overwrite all active cells on the initial base grid with this symbol
    /// via a `forced-grid` transformation right after the base reveal.
    pub forced_base_symbol: Option<String>,
    /// Force entry into these feature mode IDs (executed in canonical order)
    /// even if the base spin did not naturally meet their entry thresholds.
    pub force_enter_features: Vec<String>,
    /// For any Additive feature entered, force a single retrigger on its last
    /// originally awarded spin (suppressing natural retriggers while active).
    pub force_final_spin_retrigger: bool,
}

pub(crate) fn play(
    resolved: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
    event_bytes: Option<usize>,
) -> Result<GeneratedRound, RoundError> {
    play_inner(resolved, seed, rules, event_bytes, None)
}

/// Play a forced scenario on an `Evaluator 8` snapshot, returning its ledger
/// without replay identity.
pub fn forced_composed_round(
    resolved: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
    event_bytes: Option<usize>,
    options: ForcedComposedOptions,
) -> Result<ForcedRound, RoundError> {
    play_inner(resolved, seed, rules, event_bytes, Some(options)).map(ForcedRound)
}

fn play_inner(
    resolved: &ResolvedSnapshot,
    seed: Seed,
    rules: Rules,
    event_bytes: Option<usize>,
    forced: Option<ForcedComposedOptions>,
) -> Result<GeneratedRound, RoundError> {
    let composed = resolved
        .composed()
        .ok_or(RoundError::UnsupportedEvaluatorVersion)?;
    if composed
        .features
        .iter()
        .any(|feature| feature.behavior.is_reset())
    {
        return Err(RoundError::Evaluation(
            "Reset features are not yet supported",
        ));
    }
    if let Some(opts) = &forced {
        if let Some(symbol) = &opts.forced_base_symbol
            && !composed.base.symbols.contains(symbol)
        {
            return Err(RoundError::InvalidId);
        }
        for mode_id in &opts.force_enter_features {
            if !composed
                .features
                .iter()
                .any(|feature| feature.mode_id == *mode_id)
            {
                return Err(RoundError::InvalidId);
            }
        }
    }

    let mut inactive = 0_u64;
    if let Some(layout) = &composed.layout {
        for pos in composed.dimensions.positions() {
            if !layout.is_active(pos) {
                inactive |= composed.dimensions.bit(pos);
            }
        }
    }
    let feature_count = composed.features.len();
    let empty_grid = vec![vec![None; composed.dimensions.rows]; composed.dimensions.reels];

    let evaluator = ComposedRound {
        composed,
        forced,
        state: RefCell::new(EngineState {
            inactive,
            grid: empty_grid,
            spin_held: 0,
            feature_held: 0,
            spin_start_feature_held: 0,
            repeats: 0,
            active_feature: None,
            pending_features: VecDeque::new(),
            base_initial_counts: vec![0; feature_count],
            base_accumulated_counts: vec![0; feature_count],
            base_initial_grid: None,
            base_settled_grid: None,
            spins_remaining: 0,
            current_multiplier: 1,
            next_multiplier: 1,
            feature_initial_count: 0,
            feature_accumulated_count: 0,
            forced_retriggered: false,
            stage: Stage::SpinStart,
        }),
    };

    play_round_with_event_budget(resolved, seed, rules, &evaluator, event_bytes)
}

struct ComposedRound<'a> {
    composed: &'a Resolved,
    forced: Option<ForcedComposedOptions>,
    state: RefCell<EngineState<'a>>,
}

struct EngineState<'a> {
    inactive: u64,
    grid: Grid,
    spin_held: u64,
    feature_held: u64,
    spin_start_feature_held: u64,
    repeats: u8,
    active_feature: Option<usize>,
    pending_features: VecDeque<usize>,
    base_initial_counts: Vec<usize>,
    base_accumulated_counts: Vec<usize>,
    base_initial_grid: Option<Grid>,
    base_settled_grid: Option<Grid>,
    spins_remaining: u32,
    current_multiplier: u32,
    next_multiplier: u32,
    feature_initial_count: usize,
    feature_accumulated_count: usize,
    forced_retriggered: bool,
    stage: Stage<'a>,
}

impl EngineState<'_> {
    fn blocked_mask(&self) -> u64 {
        self.inactive | self.spin_held | self.feature_held
    }

    fn blocked(&self, dimensions: GridDimensions, pos: Position) -> bool {
        self.blocked_mask() & dimensions.bit(pos) != 0
    }
}

#[derive(Default)]
enum Stage<'a> {
    #[default]
    SpinStart,
    FeatureSpinMultiplier,
    RevealDraw {
        next_index: usize,
        draws: Vec<usize>,
        active_unheld: Vec<Position>,
    },
    ForcedBaseGrid,
    Action(usize),
    Select {
        action: usize,
        positions: Vec<Position>,
    },
    Work(Work<'a>),
    CollectCredit {
        next_action: usize,
        transform_seq: usize,
        amount: Amount,
    },
    CascadeMultiplierStep,
    CascadeNextMultiplierSync,
    Evaluate,
    Credit {
        trace: usize,
        next: usize,
    },
    SpinSettled,
    FeatureRetriggerCheck,
    FeatureConsume,
    NextFeature,
    FeatureInit(u8),
}

#[derive(Clone, Copy)]
enum Operation<'a> {
    Action(&'a Action),
    Repeat(Repeat),
}

struct Work<'a> {
    operation: Operation<'a>,
    positions: Vec<Position>,
    slots: Vec<Position>,
    has_random_draw: bool,
    drawn: Vec<usize>,
    next: usize,
}

fn weight_bound<T>(rows: &[(T, u32)]) -> NonZeroU32 {
    NonZeroU32::new(rows.iter().map(|(_, weight)| weight).sum()).expect("validated distribution")
}

fn pick<T>(rows: &[(T, u32)], mut ticket: u32) -> &T {
    for (value, weight) in rows {
        if ticket < *weight {
            return value;
        }
        ticket -= weight;
    }
    unreachable!("draw ticket is within validated bound")
}

fn draw_value(context: &Context<'_>, sequence: usize) -> Result<u32, &'static str> {
    match context.events().get(sequence).map(|event| &event.payload) {
        Some(Payload::Drawn { value, .. }) => Ok(*value),
        _ => Err("missing composed draw"),
    }
}

fn drop_symbols(grid: &mut [Vec<Option<String>>], barriers: u64, dimensions: GridDimensions) {
    for (col, column) in grid.iter_mut().enumerate() {
        let mut bottom = dimensions.rows;
        for row in (0..dimensions.rows).rev() {
            if barriers & dimensions.bit([col, row]) != 0 {
                bottom = row;
            } else if column[row].is_some() {
                bottom -= 1;
                column.swap(row, bottom);
            }
        }
    }
}

fn count_symbol(
    grid: &[Vec<Option<String>>],
    dimensions: GridDimensions,
    inactive: u64,
    exclude_mask: u64,
    symbol_id: &str,
) -> usize {
    let skip = inactive | exclude_mask;
    dimensions
        .positions()
        .filter(|&pos @ [col, row]| {
            skip & dimensions.bit(pos) == 0 && grid[col][row].as_deref() == Some(symbol_id)
        })
        .count()
}

fn held_positions(dimensions: GridDimensions, spin_held: u64, feature_held: u64) -> Vec<Position> {
    let combined = spin_held | feature_held;
    if combined == 0 {
        return Vec::new();
    }
    dimensions
        .positions()
        .filter(|&pos| combined & dimensions.bit(pos) != 0)
        .collect()
}

fn held_cells_list(dimensions: GridDimensions, spin_held: u64, feature_held: u64) -> Vec<HeldCell> {
    let combined = spin_held | feature_held;
    if combined == 0 {
        return Vec::new();
    }
    dimensions
        .positions()
        .filter_map(|pos| {
            let bit = dimensions.bit(pos);
            if feature_held & bit != 0 {
                Some(HeldCell {
                    position: pos,
                    scope: HoldScope::Feature,
                })
            } else if spin_held & bit != 0 {
                Some(HeldCell {
                    position: pos,
                    scope: HoldScope::Spin,
                })
            } else {
                None
            }
        })
        .collect()
}

fn set_counter(scope: Scope, id: &str, value: u32) -> Effect {
    Effect::SetVariable {
        scope,
        id: id.into(),
        value: Variable::Counter(value),
    }
}

fn set_text(scope: Scope, id: &str, value: &'static str) -> Effect {
    Effect::SetVariable {
        scope,
        id: id.into(),
        value: Variable::Text(value),
    }
}

impl<'a> ComposedRound<'a> {
    fn current_mode(&self, active_feature: Option<usize>) -> &'a ComposedModeDefinition {
        match active_feature {
            None => &self.composed.base,
            Some(idx) => {
                let mode_id = &self.composed.features[idx].mode_id;
                self.composed
                    .mode(mode_id)
                    .expect("validated feature mode exists")
            }
        }
    }

    fn record_initial_counts(&self, state: &mut EngineState<'a>) {
        let dims = self.composed.dimensions;
        if let Some(feat_idx) = state.active_feature {
            let sym = &self.composed.features[feat_idx].trigger.symbol_id;
            let count = count_symbol(
                &state.grid,
                dims,
                state.inactive,
                state.spin_start_feature_held,
                sym,
            );
            state.feature_initial_count = count;
            state.feature_accumulated_count = count;
        } else {
            state.base_initial_grid = Some(state.grid.clone());
            for (idx, feature) in self.composed.features.iter().enumerate() {
                let count = count_symbol(
                    &state.grid,
                    dims,
                    state.inactive,
                    0,
                    &feature.trigger.symbol_id,
                );
                state.base_initial_counts[idx] = count;
                state.base_accumulated_counts[idx] = count;
            }
        }
    }

    fn add_accumulated_symbols(&self, state: &mut EngineState<'a>, positions: &[Position]) {
        if let Some(feat_idx) = state.active_feature {
            let sym = self.composed.features[feat_idx].trigger.symbol_id.as_str();
            for &[col, row] in positions {
                if state.grid[col][row].as_deref() == Some(sym) {
                    state.feature_accumulated_count += 1;
                }
            }
        } else {
            for &[col, row] in positions {
                if let Some(actual) = state.grid[col][row].as_deref() {
                    for (idx, feature) in self.composed.features.iter().enumerate() {
                        if feature.trigger.symbol_id == actual {
                            state.base_accumulated_counts[idx] += 1;
                        }
                    }
                }
            }
        }
    }

    fn post_reveal_stage(&self, state: &EngineState<'a>) -> Stage<'a> {
        if state.active_feature.is_none()
            && self
                .forced
                .as_ref()
                .is_some_and(|opts| opts.forced_base_symbol.is_some())
        {
            return Stage::ForcedBaseGrid;
        }
        let mode = self.current_mode(state.active_feature);
        if mode.grid_effects.is_some() {
            Stage::Action(0)
        } else {
            Stage::Evaluate
        }
    }

    fn schedule_action_work(
        &self,
        action: &'a Action,
        index: usize,
        positions: Vec<Position>,
        has_random_draw: bool,
        drawn: Vec<usize>,
    ) -> Stage<'a> {
        let slots = match action.kind {
            ActionKind::Mystery | ActionKind::Refill | ActionKind::Collect => positions.clone(),
            ActionKind::Expand | ActionKind::Hold | ActionKind::Remove | ActionKind::Lock => {
                Vec::new()
            }
        };
        Stage::Work(Work {
            operation: Operation::Action(action),
            positions,
            slots,
            has_random_draw,
            drawn,
            next: index + 1,
        })
    }

    fn advance(
        &self,
        state: &mut EngineState<'a>,
        context: &Context<'_>,
    ) -> Result<Effect, &'static str> {
        let dims = self.composed.dimensions;
        let sequence = context.events().len();
        loop {
            let mode = self.current_mode(state.active_feature);
            match std::mem::take(&mut state.stage) {
                Stage::SpinStart => {
                    state.spin_held = 0;
                    state.repeats = 0;
                    state.spin_start_feature_held = state.feature_held;
                    if state.active_feature.is_some() {
                        state.stage = Stage::FeatureSpinMultiplier;
                    } else {
                        let active_unheld = match &mode.source {
                            ModeSource::Cyclic(_) => Vec::new(),
                            ModeSource::Independent(_) => dims
                                .positions()
                                .filter(|&pos| !state.blocked(dims, pos))
                                .collect(),
                        };
                        state.stage = Stage::RevealDraw {
                            next_index: 0,
                            draws: Vec::new(),
                            active_unheld,
                        };
                    }
                    return Ok(Effect::BeginSpin);
                }
                Stage::FeatureSpinMultiplier => {
                    let feat_idx = state
                        .active_feature
                        .ok_or("missing active feature for multiplier update")?;
                    let mult_cfg = self.composed.features[feat_idx].behavior.multiplier();
                    if mult_cfg.step_on == StepOn::Cascade && mult_cfg.reset_per_spin {
                        if state.next_multiplier != mult_cfg.initial {
                            state.next_multiplier = mult_cfg.initial;
                            state.stage = Stage::FeatureSpinMultiplier;
                            return Ok(set_counter(
                                Scope::Feature,
                                NEXT_MULTIPLIER,
                                state.next_multiplier,
                            ));
                        }
                        if state.current_multiplier != mult_cfg.initial {
                            state.current_multiplier = mult_cfg.initial;
                            let active_unheld = match &mode.source {
                                ModeSource::Cyclic(_) => Vec::new(),
                                ModeSource::Independent(_) => dims
                                    .positions()
                                    .filter(|&pos| !state.blocked(dims, pos))
                                    .collect(),
                            };
                            state.stage = Stage::RevealDraw {
                                next_index: 0,
                                draws: Vec::new(),
                                active_unheld,
                            };
                            return Ok(set_counter(
                                Scope::Feature,
                                CURRENT_MULTIPLIER,
                                state.current_multiplier,
                            ));
                        }
                    } else if state.current_multiplier != state.next_multiplier {
                        state.current_multiplier = state.next_multiplier;
                        let active_unheld = match &mode.source {
                            ModeSource::Cyclic(_) => Vec::new(),
                            ModeSource::Independent(_) => dims
                                .positions()
                                .filter(|&pos| !state.blocked(dims, pos))
                                .collect(),
                        };
                        state.stage = Stage::RevealDraw {
                            next_index: 0,
                            draws: Vec::new(),
                            active_unheld,
                        };
                        return Ok(set_counter(
                            Scope::Feature,
                            CURRENT_MULTIPLIER,
                            state.current_multiplier,
                        ));
                    }
                    let active_unheld = match &mode.source {
                        ModeSource::Cyclic(_) => Vec::new(),
                        ModeSource::Independent(_) => dims
                            .positions()
                            .filter(|&pos| !state.blocked(dims, pos))
                            .collect(),
                    };
                    state.stage = Stage::RevealDraw {
                        next_index: 0,
                        draws: Vec::new(),
                        active_unheld,
                    };
                }
                Stage::RevealDraw {
                    next_index,
                    mut draws,
                    active_unheld,
                } => match &mode.source {
                    ModeSource::Cyclic(strips) => {
                        if next_index < dims.reels {
                            let bound = NonZeroU32::new(strips[next_index].len() as u32)
                                .ok_or("empty composed strip")?;
                            draws.push(sequence);
                            state.stage = Stage::RevealDraw {
                                next_index: next_index + 1,
                                draws,
                                active_unheld,
                            };
                            return Ok(Effect::Draw {
                                id: format!("reel-{next_index}"),
                                bound,
                            });
                        }
                        let mut stops = Vec::with_capacity(dims.reels);
                        for &draw_seq in &draws {
                            stops.push(draw_value(context, draw_seq)?);
                        }
                        let mut new_grid = vec![vec![None; dims.rows]; dims.reels];
                        for (reel, strip) in strips.iter().enumerate() {
                            let stop = stops[reel] as usize;
                            for (row, cell) in new_grid[reel].iter_mut().enumerate() {
                                let bit = dims.bit([reel, row]);
                                if state.inactive & bit != 0 {
                                    *cell = None;
                                } else if state.feature_held & bit != 0 {
                                    *cell = state.grid[reel][row].clone();
                                } else {
                                    *cell = Some(strip[(stop + row) % strip.len()].clone());
                                }
                            }
                        }
                        state.grid = new_grid;
                        self.record_initial_counts(state);
                        let held_cells = held_cells_list(dims, state.spin_held, state.feature_held);
                        state.stage = self.post_reveal_stage(state);
                        return Ok(Effect::RevealComposedGrid {
                            stops,
                            columns: state.grid.clone(),
                            held_cells,
                            locked_values: Vec::new(),
                        });
                    }
                    ModeSource::Independent(weights) => {
                        if let Some(&[col, row]) = active_unheld.get(next_index) {
                            let bound = weight_bound(weights);
                            draws.push(sequence);
                            state.stage = Stage::RevealDraw {
                                next_index: next_index + 1,
                                draws,
                                active_unheld,
                            };
                            return Ok(Effect::Draw {
                                id: format!("cell-{col}-{row}"),
                                bound,
                            });
                        }
                        let mut new_grid = vec![vec![None; dims.rows]; dims.reels];
                        for pos @ [col, row] in dims.positions() {
                            if state.feature_held & dims.bit(pos) != 0 {
                                new_grid[col][row] = state.grid[col][row].clone();
                            }
                        }
                        for (&[col, row], &draw_seq) in active_unheld.iter().zip(&draws) {
                            let ticket = draw_value(context, draw_seq)?;
                            new_grid[col][row] = Some(pick(weights, ticket).clone());
                        }
                        state.grid = new_grid;
                        self.record_initial_counts(state);
                        let held_cells = held_cells_list(dims, state.spin_held, state.feature_held);
                        state.stage = self.post_reveal_stage(state);
                        return Ok(Effect::RevealComposedCells {
                            columns: state.grid.clone(),
                            held_cells,
                            locked_values: Vec::new(),
                        });
                    }
                },
                Stage::ForcedBaseGrid => {
                    let symbol = self
                        .forced
                        .as_ref()
                        .and_then(|opts| opts.forced_base_symbol.as_deref())
                        .ok_or("missing forced base symbol")?;
                    let before = state.grid.clone();
                    for pos @ [col, row] in dims.positions() {
                        if state.inactive & dims.bit(pos) == 0 {
                            state.grid[col][row] = Some(symbol.to_owned());
                        }
                    }
                    self.record_initial_counts(state);
                    let changed: Vec<Position> = dims
                        .positions()
                        .filter(|&[col, row]| before[col][row] != state.grid[col][row])
                        .collect();
                    state.stage = if mode.grid_effects.is_some() {
                        Stage::Action(0)
                    } else {
                        Stage::Evaluate
                    };
                    return Ok(Effect::TransformGrid(Box::new(Transformation {
                        action: "forced-grid".to_owned(),
                        operation: "forced-grid",
                        before,
                        after: state.grid.clone(),
                        positions: changed,
                        held: Vec::new(),
                        held_cells: Vec::new(),
                        locked_values: Vec::new(),
                        draw_sequences: Vec::new(),
                        collected: Amount(0),
                    })));
                }
                Stage::Action(index) => {
                    let Some(grid_cfg) = &mode.grid_effects else {
                        state.stage = Stage::Evaluate;
                        continue;
                    };
                    let Some(action) = grid_cfg.actions.get(index) else {
                        state.stage = Stage::Evaluate;
                        continue;
                    };
                    if action.kind == ActionKind::Lock {
                        return Err("Lock actions are not yet supported");
                    }
                    let positions: Vec<Position> = dims
                        .positions()
                        .filter(|&pos @ [col, row]| {
                            let symbol = &state.grid[col][row];
                            if state.blocked(dims, pos)
                                || (symbol.is_none() != matches!(action.kind, ActionKind::Refill))
                            {
                                return false;
                            }
                            match &action.select {
                                Selection::All | Selection::Random => true,
                                Selection::Symbol { id } => symbol.as_ref() == Some(id),
                                Selection::Position { column: c, row: r } => (col, row) == (*c, *r),
                            }
                        })
                        .collect();
                    if positions.is_empty() {
                        state.stage = Stage::Action(index + 1);
                    } else if matches!(action.select, Selection::Random) {
                        let bound =
                            NonZeroU32::new(positions.len() as u32).expect("eligible positions");
                        state.stage = Stage::Select {
                            action: index,
                            positions,
                        };
                        return Ok(Effect::Draw {
                            id: format!("grid-{sequence}-position"),
                            bound,
                        });
                    } else {
                        state.stage =
                            self.schedule_action_work(action, index, positions, false, Vec::new());
                    }
                }
                Stage::Select { action, positions } => {
                    let grid_cfg = mode
                        .grid_effects
                        .as_ref()
                        .ok_or("missing grid effects config")?;
                    let ticket = draw_value(context, sequence - 1)? as usize;
                    state.stage = self.schedule_action_work(
                        &grid_cfg.actions[action],
                        action,
                        vec![positions[ticket]],
                        true,
                        vec![sequence - 1],
                    );
                }
                Stage::Work(mut work) => {
                    let grid_cfg = mode
                        .grid_effects
                        .as_ref()
                        .ok_or("missing grid effects config")?;
                    let draw_start = usize::from(work.has_random_draw);
                    let coin_values = match work.operation {
                        Operation::Action(action) if action.kind == ActionKind::Collect => {
                            action.values.as_deref()
                        }
                        _ => None,
                    };
                    let drawn = &work.drawn[draw_start..];
                    if let Some(&[col, row]) = work.slots.get(drawn.len()) {
                        let bound = coin_values
                            .map_or_else(|| weight_bound(&grid_cfg.refill), weight_bound);
                        work.drawn.push(sequence);
                        state.stage = Stage::Work(work);
                        return Ok(Effect::Draw {
                            id: format!("grid-{sequence}-{col}-{row}"),
                            bound,
                        });
                    }

                    let mut after = state.grid.clone();
                    let mut collected = Amount(0);
                    let (op_name, action_id): (&'static str, &str) = match work.operation {
                        Operation::Repeat(Repeat::None) => {
                            return Err("repeat none cannot schedule repeat work");
                        }
                        Operation::Repeat(Repeat::Respin) => {
                            for (&[col, row], &draw_seq) in work.slots.iter().zip(drawn) {
                                let ticket = draw_value(context, draw_seq)?;
                                after[col][row] = Some(pick(&grid_cfg.refill, ticket).clone());
                            }
                            ("respin", "respin")
                        }
                        Operation::Repeat(Repeat::Cascade) => {
                            for &[col, row] in &work.positions {
                                after[col][row] = None;
                            }
                            let barriers = state.blocked_mask();
                            drop_symbols(&mut after, barriers, dims);
                            for (&[col, row], &draw_seq) in work.slots.iter().zip(drawn) {
                                let ticket = draw_value(context, draw_seq)?;
                                after[col][row] = Some(pick(&grid_cfg.refill, ticket).clone());
                            }
                            ("cascade", "cascade")
                        }
                        Operation::Action(action) => {
                            let op = match action.kind {
                                ActionKind::Mystery => {
                                    for (&[col, row], &draw_seq) in work.slots.iter().zip(drawn) {
                                        let ticket = draw_value(context, draw_seq)?;
                                        after[col][row] =
                                            Some(pick(&grid_cfg.refill, ticket).clone());
                                    }
                                    "mystery"
                                }
                                ActionKind::Refill => {
                                    for (&[col, row], &draw_seq) in work.slots.iter().zip(drawn) {
                                        let ticket = draw_value(context, draw_seq)?;
                                        after[col][row] =
                                            Some(pick(&grid_cfg.refill, ticket).clone());
                                    }
                                    "refill"
                                }
                                ActionKind::Hold => {
                                    let scope = action.scope.unwrap_or(HoldScope::Spin);
                                    for &pos in &work.positions {
                                        let bit = dims.bit(pos);
                                        match scope {
                                            HoldScope::Spin => state.spin_held |= bit,
                                            HoldScope::Feature => state.feature_held |= bit,
                                        }
                                    }
                                    "hold"
                                }
                                ActionKind::Remove => {
                                    for &[col, row] in &work.positions {
                                        after[col][row] = None;
                                    }
                                    "remove"
                                }
                                ActionKind::Collect => {
                                    let values = coin_values.ok_or("missing coin values")?;
                                    let mut base_sum = 0_u64;
                                    for (&[col, row], &draw_seq) in work.slots.iter().zip(drawn) {
                                        let ticket = draw_value(context, draw_seq)?;
                                        base_sum = base_sum
                                            .checked_add(pick(values, ticket).0)
                                            .ok_or("composed coin collection overflow")?;
                                        after[col][row] = None;
                                    }
                                    let coin_mult = match state.active_feature {
                                        Some(idx)
                                            if self.composed.features[idx]
                                                .behavior
                                                .multiplier()
                                                .multiply_coins =>
                                        {
                                            state.current_multiplier
                                        }
                                        _ => 1,
                                    };
                                    collected = Amount(
                                        base_sum
                                            .checked_mul(u64::from(coin_mult))
                                            .ok_or("composed coin collection overflow")?,
                                    );
                                    "collect"
                                }
                                ActionKind::Expand => {
                                    for (col, cells) in after.iter_mut().enumerate() {
                                        if let Some(&[_, first_row]) =
                                            work.positions.iter().find(|pos| pos[0] == col)
                                        {
                                            let symbol = &state.grid[col][first_row];
                                            for (row, cell) in cells.iter_mut().enumerate() {
                                                if !state.blocked(dims, [col, row]) {
                                                    cell.clone_from(symbol);
                                                }
                                            }
                                        }
                                    }
                                    "expand"
                                }
                                ActionKind::Lock => {
                                    return Err("Lock actions are not yet supported");
                                }
                            };
                            (op, action.id.as_str())
                        }
                    };

                    let before = std::mem::replace(&mut state.grid, after);
                    let changed: Vec<Position> = dims
                        .positions()
                        .filter(|&[col, row]| before[col][row] != state.grid[col][row])
                        .collect();

                    match work.operation {
                        Operation::Repeat(Repeat::Cascade | Repeat::Respin) => {
                            self.add_accumulated_symbols(state, &work.slots);
                        }
                        Operation::Action(action)
                            if matches!(action.kind, ActionKind::Mystery | ActionKind::Refill) =>
                        {
                            self.add_accumulated_symbols(state, &work.slots);
                        }
                        Operation::Action(action) if action.kind == ActionKind::Expand => {
                            self.add_accumulated_symbols(state, &changed);
                        }
                        _ => {}
                    }

                    let held = held_positions(dims, state.spin_held, state.feature_held);
                    let held_cells = held_cells_list(dims, state.spin_held, state.feature_held);

                    state.stage = if collected.0 > 0 {
                        Stage::CollectCredit {
                            next_action: work.next,
                            transform_seq: sequence,
                            amount: collected,
                        }
                    } else if matches!(work.operation, Operation::Repeat(Repeat::Cascade))
                        && let Some(feat_idx) = state.active_feature
                        && {
                            let mult = self.composed.features[feat_idx].behavior.multiplier();
                            mult.step_on == StepOn::Cascade && mult.increment > 0
                        }
                    {
                        Stage::CascadeMultiplierStep
                    } else {
                        Stage::Action(work.next)
                    };

                    return Ok(Effect::TransformGrid(Box::new(Transformation {
                        action: action_id.to_owned(),
                        operation: op_name,
                        before,
                        after: state.grid.clone(),
                        positions: changed,
                        held,
                        held_cells,
                        locked_values: Vec::new(),
                        draw_sequences: work.drawn,
                        collected,
                    })));
                }
                Stage::CollectCredit {
                    next_action,
                    transform_seq,
                    amount,
                } => {
                    state.stage = Stage::Action(next_action);
                    return Ok(Effect::Credit {
                        id: format!("grid-{transform_seq}.collection"),
                        amount,
                    });
                }
                Stage::CascadeMultiplierStep => {
                    let feat_idx = state
                        .active_feature
                        .ok_or("missing active feature for cascade multiplier")?;
                    let increment = self.composed.features[feat_idx]
                        .behavior
                        .multiplier()
                        .increment;
                    state.current_multiplier = state
                        .current_multiplier
                        .checked_add(increment)
                        .ok_or("composed multiplier overflow")?;
                    state.stage = Stage::CascadeNextMultiplierSync;
                    return Ok(set_counter(
                        Scope::Feature,
                        CURRENT_MULTIPLIER,
                        state.current_multiplier,
                    ));
                }
                Stage::CascadeNextMultiplierSync => {
                    state.next_multiplier = state.current_multiplier;
                    state.stage = Stage::Action(0);
                    return Ok(set_counter(
                        Scope::Feature,
                        NEXT_MULTIPLIER,
                        state.next_multiplier,
                    ));
                }
                Stage::Evaluate => {
                    let grid_refs: Vec<Vec<Option<&str>>> = state
                        .grid
                        .iter()
                        .map(|col| col.iter().map(|cell| cell.as_deref()).collect())
                        .collect();
                    let mut candidates = mode.win_rules.evaluate_composed(
                        &mode.lines,
                        &mode.awards,
                        dims,
                        self.composed.layout.as_ref(),
                        &grid_refs,
                    );
                    for candidate in &mut candidates {
                        candidate.id = format!("grid-{sequence}.{}", candidate.id);
                    }
                    state.stage = Stage::Credit {
                        trace: sequence,
                        next: 0,
                    };
                    return Ok(Effect::EvaluateWinRules { candidates });
                }
                Stage::Credit { trace, next } => {
                    let Payload::WinRulesEvaluated { candidates } =
                        &context.events()[trace].payload
                    else {
                        return Err("missing composed win trace");
                    };
                    if let Some((index, candidate)) = candidates
                        .iter()
                        .enumerate()
                        .skip(next)
                        .find(|(_, win)| win.accepted())
                    {
                        let mult = if state.active_feature.is_some() {
                            state.current_multiplier
                        } else {
                            1
                        };
                        let amount = candidate
                            .amount
                            .0
                            .checked_mul(u64::from(mult))
                            .ok_or("composed award overflow")?;
                        state.stage = Stage::Credit {
                            trace,
                            next: index + 1,
                        };
                        return Ok(Effect::Credit {
                            id: candidate.id.clone(),
                            amount: Amount(amount),
                        });
                    }

                    if let Some(grid_cfg) = &mode.grid_effects {
                        match grid_cfg.repeat {
                            Repeat::None => {
                                state.stage = Stage::SpinSettled;
                            }
                            Repeat::Cascade => {
                                let mut remove_mask = 0_u64;
                                for winner in candidates.iter().filter(|win| win.accepted()) {
                                    for &pos in &winner.positions {
                                        remove_mask |= dims.bit(pos);
                                    }
                                }
                                let barriers = state.blocked_mask();
                                let selected: Vec<Position> = dims
                                    .positions()
                                    .filter(|&pos| {
                                        let bit = dims.bit(pos);
                                        remove_mask & bit != 0 && barriers & bit == 0
                                    })
                                    .collect();
                                if selected.is_empty() || state.repeats >= grid_cfg.limit {
                                    // Reaching grid_effects.limit settles cleanly in v8.
                                    state.stage = Stage::SpinSettled;
                                } else {
                                    state.repeats += 1;
                                    let mut preview = state.grid.clone();
                                    for &[col, row] in &selected {
                                        preview[col][row] = None;
                                    }
                                    drop_symbols(&mut preview, barriers, dims);
                                    let slots: Vec<Position> = dims
                                        .positions()
                                        .filter(|&pos @ [col, row]| {
                                            barriers & dims.bit(pos) == 0
                                                && preview[col][row].is_none()
                                        })
                                        .collect();
                                    state.stage = Stage::Work(Work {
                                        operation: Operation::Repeat(Repeat::Cascade),
                                        positions: selected,
                                        slots,
                                        has_random_draw: false,
                                        drawn: Vec::new(),
                                        next: 0,
                                    });
                                }
                            }
                            Repeat::Respin => {
                                let selected: Vec<Position> = dims
                                    .positions()
                                    .filter(|&pos| !state.blocked(dims, pos))
                                    .collect();
                                if selected.is_empty() || state.repeats >= grid_cfg.limit {
                                    state.stage = Stage::SpinSettled;
                                } else {
                                    state.repeats += 1;
                                    state.stage = Stage::Work(Work {
                                        operation: Operation::Repeat(Repeat::Respin),
                                        slots: selected.clone(),
                                        positions: selected,
                                        has_random_draw: false,
                                        drawn: Vec::new(),
                                        next: 0,
                                    });
                                }
                            }
                        }
                    } else {
                        state.stage = Stage::SpinSettled;
                    }
                }
                Stage::SpinSettled => {
                    if let Some(feat_idx) = state.active_feature {
                        let mult = self.composed.features[feat_idx].behavior.multiplier();
                        if mult.step_on == StepOn::Spin && mult.increment > 0 {
                            state.next_multiplier = state
                                .next_multiplier
                                .checked_add(mult.increment)
                                .ok_or("composed multiplier overflow")?;
                            state.stage = Stage::FeatureRetriggerCheck;
                            return Ok(set_counter(
                                Scope::Feature,
                                NEXT_MULTIPLIER,
                                state.next_multiplier,
                            ));
                        }
                        state.stage = Stage::FeatureRetriggerCheck;
                    } else {
                        state.base_settled_grid = Some(state.grid.clone());
                        for (idx, feature) in self.composed.features.iter().enumerate() {
                            let count = match feature.trigger.timing {
                                TriggerTiming::Initial => state.base_initial_counts[idx],
                                TriggerTiming::Settled => count_symbol(
                                    &state.grid,
                                    dims,
                                    state.inactive,
                                    0,
                                    &feature.trigger.symbol_id,
                                ),
                                TriggerTiming::Accumulated => state.base_accumulated_counts[idx],
                            };
                            let forced_entry = self.forced.as_ref().is_some_and(|opts| {
                                opts.force_enter_features
                                    .iter()
                                    .any(|mode_id| mode_id == &feature.mode_id)
                            });
                            if forced_entry || count >= feature.trigger.entry_threshold {
                                state.pending_features.push_back(idx);
                            }
                        }
                        state.stage = Stage::NextFeature;
                    }
                }
                Stage::FeatureRetriggerCheck => {
                    let feat_idx = state
                        .active_feature
                        .ok_or("missing active feature for retrigger check")?;
                    let feature = &self.composed.features[feat_idx];
                    let FeatureBehavior::Additive {
                        retrigger_threshold,
                        retrigger_spins,
                        ..
                    } = feature.behavior
                    else {
                        return Err("Reset features are not yet supported");
                    };
                    let count = match feature.trigger.timing {
                        TriggerTiming::Initial => state.feature_initial_count,
                        TriggerTiming::Settled => count_symbol(
                            &state.grid,
                            dims,
                            state.inactive,
                            state.spin_start_feature_held,
                            &feature.trigger.symbol_id,
                        ),
                        TriggerTiming::Accumulated => state.feature_accumulated_count,
                    };
                    let retriggered = if self
                        .forced
                        .as_ref()
                        .is_some_and(|opts| opts.force_final_spin_retrigger)
                    {
                        state.spins_remaining == 0
                            && !std::mem::replace(&mut state.forced_retriggered, true)
                    } else {
                        count >= retrigger_threshold
                    };
                    if retriggered {
                        state.spins_remaining = state
                            .spins_remaining
                            .checked_add(retrigger_spins)
                            .ok_or("composed feature spins overflow")?;
                        state.stage = Stage::FeatureConsume;
                        return Ok(set_counter(
                            Scope::Feature,
                            REMAINING,
                            state.spins_remaining,
                        ));
                    }
                    state.stage = Stage::FeatureConsume;
                }
                Stage::FeatureConsume => {
                    if let Some(next_remaining) = state.spins_remaining.checked_sub(1) {
                        state.spins_remaining = next_remaining;
                        state.stage = Stage::SpinStart;
                        return Ok(set_counter(
                            Scope::Feature,
                            REMAINING,
                            state.spins_remaining,
                        ));
                    }
                    state.active_feature = None;
                    state.feature_held = 0;
                    state.spin_held = 0;
                    state.spin_start_feature_held = 0;
                    state.forced_retriggered = false;
                    state.stage = Stage::NextFeature;
                    return Ok(Effect::ExitFeature);
                }
                Stage::NextFeature => {
                    if let Some(feat_idx) = state.pending_features.pop_front() {
                        let feature = &self.composed.features[feat_idx];
                        let FeatureBehavior::Additive {
                            initial_spins,
                            multiplier,
                            ..
                        } = feature.behavior
                        else {
                            return Err("Reset features are not yet supported");
                        };
                        state.active_feature = Some(feat_idx);
                        state.spins_remaining = initial_spins;
                        state.current_multiplier = multiplier.initial;
                        state.next_multiplier = multiplier.initial;
                        state.feature_held = 0;
                        state.spin_held = 0;
                        state.spin_start_feature_held = 0;
                        state.forced_retriggered = false;
                        state.stage = Stage::FeatureInit(0);
                        return Ok(Effect::EnterFeature {
                            mode: feature.mode_id.clone(),
                        });
                    }
                    return Ok(Effect::Finish);
                }
                Stage::FeatureInit(step) => match step {
                    0 => {
                        state.stage = Stage::FeatureInit(1);
                        return Ok(set_counter(
                            Scope::Feature,
                            REMAINING,
                            state.spins_remaining,
                        ));
                    }
                    1 => {
                        state.stage = Stage::FeatureInit(2);
                        return Ok(set_text(Scope::Feature, COUNTER_MODE, "additive"));
                    }
                    2 => {
                        state.stage = Stage::FeatureInit(3);
                        return Ok(set_counter(
                            Scope::Feature,
                            NEXT_MULTIPLIER,
                            state.next_multiplier,
                        ));
                    }
                    _ => {
                        state.stage = Stage::FeatureConsume;
                        return Ok(set_counter(
                            Scope::Feature,
                            CURRENT_MULTIPLIER,
                            state.current_multiplier,
                        ));
                    }
                },
            }
        }
    }
}

impl Evaluation for ComposedRound<'_> {
    fn version(&self) -> u32 {
        EVALUATOR_VERSION
    }

    fn step(&self, context: &Context<'_>) -> Result<Option<Effect>, &'static str> {
        self.advance(&mut self.state.borrow_mut(), context)
            .map(Some)
    }
}
