use emotiona_contract::{
    Amount,
    feasibility::{DiversityMinima, ExactTarget, PlanInput, Share},
    generation::{Generation, Settings},
    resolution::{read_canonical_lines, resolve_lines},
    round::{RoundError, Rules, play_resolved_round},
};
use serde_json::{Value, json, to_value};

fn draft(loop_kind: &str, refill: &str, actions: Value) -> Value {
    let mut draft: Value =
        serde_json::from_str(include_str!("../fixtures/free-spins-v5.json")).unwrap();
    draft["evaluatorVersion"] = json!(7);
    draft.as_object_mut().unwrap().remove("freeSpins");
    draft["gridEffects"] = json!({
        "repeat": loop_kind,
        "limit": 1,
        "refill": [[refill, 1]],
        "actions": actions,
    });
    draft
}

#[test]
fn topology_and_normalized_grid_choices_match_the_shared_identity() {
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/grid-effects-v7-identity.json")).unwrap();
    let snapshot = resolve_lines(&fixture["draft"].to_string()).unwrap();
    assert_eq!(snapshot.math_hash(), fixture["hash"].as_str().unwrap());
    let math: Value = serde_json::from_slice(snapshot.canonical_math()).unwrap();
    assert_eq!(math[2][1], 6);
    assert_eq!(math[3]["refill"], json!([["a", 1], ["star", 3]]));
    assert_eq!(
        math[3]["actions"][1]["values"],
        json!([["3000000", 1], ["5000000", 3]])
    );
    let reopened = read_canonical_lines(snapshot.canonical_math()).unwrap();
    assert_eq!(reopened.math_hash(), snapshot.math_hash());
}

#[test]
fn cascades_remove_wins_and_replay_the_refill_from_canonical_math() {
    let mut input = draft("cascade", "a", json!([]));
    input["winRules"]["rules"]
        .as_array_mut()
        .unwrap()
        .truncate(1);
    let snapshot = resolve_lines(&input.to_string()).unwrap();
    let replay = play_resolved_round(&snapshot, [0; 32], Rules::default()).unwrap();
    assert_eq!(replay.total(), Amount(2_000_000).into());
    let inspected = to_value(&replay).unwrap();
    let transformed = inspected["events"]
        .as_array()
        .unwrap()
        .iter()
        .find(|event| event["payload"]["action"] == "cascade")
        .unwrap();
    assert_eq!(
        transformed["payload"]["before"][0],
        json!(["star", "star", "star"])
    );
    assert_eq!(transformed["payload"]["after"][0], json!(["a", "a", "a"]));
    assert_eq!(
        transformed["payload"]["drawSequences"]
            .as_array()
            .unwrap()
            .len(),
        15
    );
    let reopened = read_canonical_lines(snapshot.canonical_math()).unwrap();
    assert_eq!(
        inspected,
        to_value(play_resolved_round(&reopened, [0; 32], Rules::default()).unwrap()).unwrap()
    );
}

#[test]
fn maximum_return_wraps_grid_effects_and_settles_through_the_last_transform() {
    let mut input = draft("cascade", "a", json!([]));
    input["winRules"]["rules"]
        .as_array_mut()
        .unwrap()
        .truncate(1);
    let rules = Rules {
        cap: Some(Amount(1_000_000)),
        ..Rules::default()
    };
    let baseline = resolve_lines(&input.to_string()).unwrap();
    let hard_stop = play_resolved_round(&baseline, [0; 32], rules).unwrap();
    let capped = json!({"version":1,"kind":"capped-continuation"});
    input["maximumReturnPolicy"] = capped.clone();
    let snapshot = resolve_lines(&input.to_string()).unwrap();
    let canonical: Value = serde_json::from_slice(snapshot.canonical_math()).unwrap();
    assert_eq!(canonical[0], "emotiona-maximum-return-math");
    assert_eq!(canonical[1][0], "emotiona-grid-effects-math");
    assert_eq!(canonical[2], capped);
    assert_ne!(baseline.math_hash(), snapshot.math_hash());

    let reopened = read_canonical_lines(snapshot.canonical_math()).unwrap();
    let replay = play_resolved_round(&reopened, [0; 32], rules).unwrap();
    assert!(replay.events().len() > hard_stop.events().len());
    let evidence = to_value(&replay).unwrap();
    assert_eq!(evidence["evaluatorVersion"], 7);
    assert_eq!(
        evidence["maximumReturn"],
        json!({
            "policy": capped, "rawAward": "2000000", "creditedAward": "1000000", "poolEligible": true
        })
    );
    assert_eq!(
        evidence,
        to_value(play_resolved_round(&snapshot, [0; 32], rules).unwrap()).unwrap()
    );
}

#[test]
fn respins_keep_sticky_cells_and_credit_weighted_coins_once() {
    let snapshot = resolve_lines(
        &draft(
            "respin",
            "a",
            json!([
                {"id":"hold", "kind":"hold", "select":{"kind":"position","column":0,"row":0}},
                {"id":"coin", "kind":"collect", "select":{"kind":"random"},
                    "values":[["3000000",1],["5000000",3]]}
            ]),
        )
        .to_string(),
    )
    .unwrap();
    let replay = play_resolved_round(&snapshot, [0; 32], Rules::default()).unwrap();
    let ledger = to_value(replay).unwrap();
    let events = ledger["events"].as_array().unwrap();
    let respin = events
        .iter()
        .find(|event| event["payload"]["action"] == "respin")
        .unwrap();
    assert_eq!(respin["payload"]["after"][0], json!(["star", "a", "a"]));
    let coin = events
        .iter()
        .find(|event| event["payload"]["action"] == "coin")
        .unwrap();
    let draws = coin["payload"]["drawSequences"].as_array().unwrap();
    assert_eq!(draws.len(), 2);
    let ticket = events[draws[1].as_u64().unwrap() as usize]["payload"]["value"]
        .as_u64()
        .unwrap();
    assert_eq!(
        coin["payload"]["collected"],
        if ticket == 0 { "3000000" } else { "5000000" }
    );
}

#[test]
fn a_cascade_exceeding_its_limit_remains_unclassified() {
    let mut input = draft("cascade", "star", json!([]));
    input["winRules"]["rules"]
        .as_array_mut()
        .unwrap()
        .truncate(1);
    let snapshot = resolve_lines(&input.to_string()).unwrap();
    assert!(matches!(
        play_resolved_round(&snapshot, [0; 32], Rules::default()),
        Err(RoundError::GridRepeatLimit)
    ));
    let run = generation(&snapshot, 4_000_000);
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..2).unwrap();
    assert_eq!(discovery.unclassified_attempts(), 2);
    assert_eq!(discovery.outcomes().count(), 0);
    let decisions = run.recent_seed_decisions(&discovery, 48).unwrap();
    assert_eq!(decisions.len(), 2);
    assert!(decisions.iter().all(|d| {
        !d.kept
            && d.payout.is_none()
            && d.reason == emotiona_contract::generation::SeedDecisionReason::Unclassified
    }));
}

fn generation(
    snapshot: &emotiona_contract::resolution::ResolvedSnapshot,
    payout: u64,
) -> Generation<'_> {
    Generation::prepare(
        snapshot,
        &PlanInput {
            cap: Amount(20_000_000),
            hit_rate: None,
            rtp: None,
            exacts: vec![ExactTarget {
                payout: Amount(payout),
                probability: Share::new(1, 1).unwrap(),
                minima: DiversityMinima::default(),
            }],
            ranges: vec![],
        },
        Settings {
            seed_prefix: [0; 24],
            seed_budget: 2,
            evidence_seeds: 2,
            enumeration_limit: 100,
            max_retained: 2,
            retention_policy: Default::default(),
        },
    )
    .unwrap()
}

#[test]
fn actions_compose_in_order_and_topology_keeps_inactive_cells_fixed() {
    let mut input = draft(
        "respin",
        "a",
        json!([
            {"id":"mystery", "kind":"mystery", "select":{"kind":"position","column":0,"row":0}},
            {"id":"expand", "kind":"expand", "select":{"kind":"symbol","id":"a"}},
            {"id":"remove", "kind":"remove", "select":{"kind":"position","column":0,"row":2}},
            {"id":"refill", "kind":"refill", "select":{"kind":"all"}}
        ]),
    );
    input["winRules"]["layout"] = json!({"heights":[3,3,3,3,3],"inactive":[[0,1]]});
    input["winRules"]["rules"].as_array_mut().unwrap().remove(0);
    let snapshot = resolve_lines(&input.to_string()).unwrap();
    let ledger =
        to_value(play_resolved_round(&snapshot, [0; 32], Rules::default()).unwrap()).unwrap();
    let first_grid_changes: Vec<_> = ledger["events"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|event| event["payload"]["kind"] == "grid-transformed")
        .take(5)
        .map(|event| event["payload"]["after"][0].clone())
        .collect();
    assert_eq!(
        first_grid_changes,
        [
            json!(["a", "star", "star"]),
            json!(["a", "star", "a"]),
            json!(["a", "star", null]),
            json!(["a", "star", "a"]),
            json!(["a", "star", "a"]),
        ]
    );
}
