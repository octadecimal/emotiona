//! Plays the drafts Studio builds from a description, and checks their targets,
//! as the Lines feasibility route does. Studio's `new-game.test.ts` writes the
//! fixture and fails when a built draft differs from it.

use emotiona_contract::{
    composed::{ForcedComposedOptions, forced_composed_round},
    feasibility::{Blocker, PlanInput, assess, inspect_support},
    resolution::resolve_lines,
    round::{Payload, play_resolved_round},
};
use serde::Deserialize;
use serde_json::{Value, value::RawValue};

const GAMES: &str = include_str!("../fixtures/chat-new-games.jsonl");
const ROUNDS: u64 = 4_000;
/// Rounds forced into Free Spins, so a long feature is played often.
const FORCED_ROUNDS: u64 = 200;

#[derive(Deserialize)]
struct Game<'a> {
    name: String,
    #[serde(borrow)]
    draft: &'a RawValue,
    plan: PlanInput,
}

#[test]
fn described_games_play_and_start_their_features() {
    for line in GAMES.lines() {
        let game: Game = serde_json::from_str(line).unwrap();
        let name = game.name;
        let snapshot = resolve_lines(game.draft.get()).unwrap();
        let definition: Value = serde_json::from_str(game.draft.get()).unwrap();
        let features = definition["features"].as_array().map_or(0, Vec::len);
        let (mut wins, mut entries) = (0, 0);
        for ordinal in 0..ROUNDS {
            let mut seed = [7_u8; 32];
            seed[24..].copy_from_slice(&ordinal.to_be_bytes());
            let round = play_resolved_round(&snapshot, seed, snapshot.default_rules(None))
                .unwrap_or_else(|error| panic!("{name}, round {ordinal}: {error:?}"));
            wins += u32::from(round.total().0 > 0);
            entries += usize::from(
                round
                    .events()
                    .iter()
                    .any(|event| matches!(event.payload, Payload::FeatureEntered)),
            );
        }
        assert!(wins > 0, "{name} never won");
        assert_eq!(
            features > 0,
            entries > 0,
            "{name}: {entries} feature rounds"
        );

        if game.draft.get().contains("free-spins") {
            let options = ForcedComposedOptions {
                force_enter_features: vec!["free-spins".into()],
                ..Default::default()
            };
            for ordinal in 0..FORCED_ROUNDS {
                let mut seed = [11_u8; 32];
                seed[24..].copy_from_slice(&ordinal.to_be_bytes());
                let rules = snapshot.default_rules(None);
                forced_composed_round(&snapshot, seed, rules, None, options.clone())
                    .unwrap_or_else(|error| panic!("{name}, forced {ordinal}: {error:?}"));
            }
        }

        let evidence = inspect_support(&snapshot, game.plan.cap, 100_000, &[], 0).unwrap();
        let blockers = assess(&snapshot, &game.plan, &evidence).blockers;
        let conflicts: Vec<_> = blockers
            .iter()
            .filter(|blocker| {
                !matches!(
                    blocker,
                    Blocker::RangeNeedsEvidence { .. } | Blocker::RtpNeedsEvidence { .. }
                )
            })
            .collect();
        assert!(conflicts.is_empty(), "{name}: {conflicts:?}");
    }
}
