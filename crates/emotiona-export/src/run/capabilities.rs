use crate::{invalid, require};
use emotiona_contract::{
    free_spins, grid_effects, independent, lines,
    round::{Event, Payload},
    win_rules,
};
use serde::{Deserialize, Serialize};
use std::io;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum EventCapability {
    FeatureTransitions,
    ScopedVariables,
    TopologyWinRules,
    GridTransformations,
}

/// Event capabilities a seeded archive must declare for this evaluator.
pub fn required_event_capabilities(version: u32) -> io::Result<&'static [EventCapability]> {
    use EventCapability::*;
    Ok(match version {
        lines::LINES_EVALUATOR_VERSION
        | independent::EVALUATOR_VERSION
        | win_rules::EVALUATOR_VERSION => &[],
        free_spins::EVALUATOR_VERSION => &[FeatureTransitions, ScopedVariables],
        win_rules::TOPOLOGY_EVALUATOR_VERSION => &[TopologyWinRules],
        // Grid effects can run with either kind of win-rule layout.
        grid_effects::EVALUATOR_VERSION => &[TopologyWinRules, GridTransformations],
        _ => {
            return Err(invalid(
                "evaluator is unsupported by the seeded archive event contract",
            ));
        }
    })
}

pub(super) fn check_events(capabilities: &[EventCapability], events: &[Event]) -> io::Result<()> {
    use EventCapability::*;
    for event in events {
        let required = match &event.payload {
            Payload::FeatureEntered | Payload::FeatureExited => Some(FeatureTransitions),
            Payload::VariableSet { .. } => Some(ScopedVariables),
            Payload::GridTransformed(_) => Some(GridTransformations),
            Payload::RoundStarted { .. }
            | Payload::SpinStarted
            | Payload::Drawn { .. }
            | Payload::GridRevealed { .. }
            | Payload::CellsRevealed { .. }
            | Payload::WinRulesEvaluated { .. }
            | Payload::AwardApplied { .. }
            | Payload::RoundCompleted { .. } => None,
        };
        require(
            required.is_none_or(|capability| capabilities.contains(&capability)),
            "event requires an undeclared capability",
        )?;
    }
    Ok(())
}
