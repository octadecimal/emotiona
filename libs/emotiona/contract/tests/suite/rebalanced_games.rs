//! Checks games that Studio rebalanced against their volatility profile, as the
//! Lines feasibility route does. Studio's `payable-payouts.test.ts` writes the
//! fixture and fails when a rebalanced game differs from it.

use emotiona_contract::{
    feasibility::{Blocker, NaturalSupport, PlanInput, assess, inspect_support},
    resolution::resolve_lines,
};
use serde::Deserialize;
use serde_json::value::RawValue;

const GAMES: &str = include_str!("../fixtures/rebalanced-games.jsonl");

#[derive(Deserialize)]
struct Game<'a> {
    name: String,
    #[serde(borrow)]
    draft: &'a RawValue,
    plan: PlanInput,
}

#[test]
fn rebalanced_games_can_pay_their_plans() {
    let mut enumerated = 0;
    for line in GAMES.lines() {
        let Game { name, draft, plan } = serde_json::from_str(line).unwrap();
        let snapshot = resolve_lines(draft.get()).unwrap();
        let evidence = inspect_support(&snapshot, plan.cap, 100_000, &[], 0).unwrap();
        enumerated += usize::from(matches!(
            evidence.natural(),
            NaturalSupport::Enumerated { .. }
        ));
        let conflicts: Vec<_> = assess(&snapshot, &plan, &evidence)
            .blockers
            .into_iter()
            .filter(|blocker| {
                !matches!(
                    blocker,
                    Blocker::RangeNeedsEvidence { .. } | Blocker::RtpNeedsEvidence { .. }
                )
            })
            .collect();
        assert!(conflicts.is_empty(), "{name}: {conflicts:?}");
    }
    // Games without features are proved from every stop combination.
    assert_eq!(enumerated, 28);
}
