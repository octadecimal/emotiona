use emotiona_contract::{
    Amount,
    feasibility::{
        Blocker, DiversityMinima, ExactTarget, PlanInput, Share, assess, inspect_support,
    },
    lines::{enumerate, evaluate_scenario},
    resolution::{read_canonical_lines, resolve_lines},
    round::{Rules, play_resolved_round},
};
use emotiona_contract::{
    generation::{Generation, Settings},
    optimization::Search,
};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[test]
fn discovery_resumes_replays_and_checks_diversity_for_weighted_cells() {
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/independent-lines.json")).unwrap();
    let snapshot = resolve_lines(&fixture["authoring"].to_string()).unwrap();
    let plan = PlanInput {
        cap: Amount(2_000_000),
        hit_rate: None,
        rtp: None,
        ranges: vec![],
        exacts: [(0, 1), (1_000_000, 4), (2_000_000, 4)]
            .into_iter()
            .map(|(payout, count)| ExactTarget {
                payout: Amount(payout),
                probability: Share::new(count, 9).unwrap(),
                minima: DiversityMinima {
                    grids: 3,
                    patterns: if payout == 1_000_000 { 2 } else { 0 },
                    ..DiversityMinima::default()
                },
            })
            .collect(),
    };
    let settings = Settings {
        seed_prefix: [0; 24],
        seed_budget: 128,
        evidence_seeds: 1,
        enumeration_limit: 100,
        max_retained: 128,
        retention_policy: Default::default(),
    };
    let run = Generation::prepare(&snapshot, &plan, settings).unwrap();
    let mut partial = run.start();
    run.scan(&mut partial, 0..53)
        .expect("weighted outcomes can be indexed");
    let reopened = read_canonical_lines(snapshot.canonical_math()).unwrap();
    let restarted = Generation::prepare(&reopened, &plan, settings).unwrap();
    let mut restored = restarted.restore(&partial.checkpoint().unwrap()).unwrap();
    restarted.scan(&mut restored, 53..128).unwrap();
    let mut full = run.start();
    run.scan(&mut full, 0..128).unwrap();
    assert_eq!(restored.checkpoint().unwrap(), full.checkpoint().unwrap());
    let pool = restarted.build_pool(&restored).unwrap();
    assert!(pool.is_complete(), "{:?}", pool.shortfalls());
    let zero_seed = restored.outcomes().next().unwrap();
    let round = json!(restarted.replay(zero_seed).unwrap());
    assert_eq!(zero_seed.seed, [0; 32]);
    assert_eq!(zero_seed.payout, Amount(2_000_000));
    assert_eq!(
        round["events"][17]["payload"]["columns"],
        fixture["zeroSeedColumns"]
    );
    let mut tampered = zero_seed.clone();
    tampered.grid_hash = "0".repeat(64);
    assert!(restarted.replay(&tampered).is_err());
}

#[test]
fn optimizer_rejects_independent_math_even_when_an_ancestor_has_cyclic_strips() {
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/independent-lines.json")).unwrap();
    let mut authoring = fixture["authoring"].clone();
    let weighted = resolve_lines(&authoring.to_string()).unwrap();
    let settings = serde_json::from_value(json!({
        "iterations": 4, "samples": 4, "sampleSeed": vec![0; 32],
        "cap": "2000000", "targetHitPpm": 500_000,
        "counts": [
            {"reel": 0, "symbolId": "a", "min": 1, "max": 3},
            {"reel": 0, "symbolId": "b", "min": 1, "max": 3}
        ]
    }))
    .unwrap();
    assert!(Search::new(&weighted, &settings).is_none());
    authoring["evaluatorVersion"] = json!(1);
    authoring["modes"][1]
        .as_object_mut()
        .unwrap()
        .remove("independentWeights");
    let cyclic = resolve_lines(&authoring.to_string()).unwrap();
    let search = Search::new(&cyclic, &settings).expect("cyclic source supports candidate fitting");
    assert!(search.iteration_count() > 1);
}

#[test]
fn active_source_controls_natural_odds_and_seeded_replay() {
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/independent-lines.json")).unwrap();
    let mut draft = fixture["authoring"].clone();
    draft["evaluatorVersion"] = json!(1);
    draft["modeId"] = json!("base");
    let clustered = resolve_lines(&draft.to_string()).unwrap();
    draft["modes"][0]["strips"][0] = json!(["a", "b", "a", "b"]);
    let spaced = resolve_lines(&draft.to_string()).unwrap();
    assert_eq!(
        enumerate(&clustered, None, 100).unwrap().counts,
        BTreeMap::from([
            (Amount(0), 1),
            (Amount(1_000_000), 2),
            (Amount(2_000_000), 1)
        ])
    );
    assert_eq!(
        enumerate(&spaced, None, 100).unwrap().counts,
        BTreeMap::from([(Amount(1_000_000), 4)])
    );

    let mut draft = fixture["authoring"].clone();
    let weighted = resolve_lines(&draft.to_string()).expect("child supplies independent weights");
    assert_eq!(weighted.math_hash(), fixture["mathHash"]);
    let exact = enumerate(&weighted, None, 100).unwrap();
    // AA, AB/BA, BB have 4, 4, 1 tickets respectively in two independent cells.
    assert_eq!(exact.combinations, 9);
    assert_eq!(
        exact.counts,
        BTreeMap::from([
            (Amount(0), 1),
            (Amount(1_000_000), 4),
            (Amount(2_000_000), 4)
        ])
    );
    let mut cyclic_source = draft.clone();
    cyclic_source["evaluatorVersion"] = json!(1);
    cyclic_source["modes"][1]
        .as_object_mut()
        .unwrap()
        .remove("independentWeights");
    let cyclic_source = resolve_lines(&cyclic_source.to_string()).unwrap();
    let mut only_b = draft.clone();
    only_b["modes"][1]["independentWeights"] = json!([["b", 1]]);
    let only_b = resolve_lines(&only_b.to_string()).unwrap();
    let painted = [["a"; 3]; 5];
    let cyclic_scenario = evaluate_scenario(&cyclic_source, painted).unwrap();
    let weighted_scenario = evaluate_scenario(&only_b, painted).unwrap();
    assert_eq!(cyclic_scenario.total, Amount(2_000_000));
    assert_eq!(json!(cyclic_scenario), json!(weighted_scenario));
    let cap = Amount(2_000_000);
    let prior_evidence = inspect_support(&cyclic_source, cap, 100, &[[0; 32]], 1).unwrap();
    let plan = PlanInput {
        cap,
        hit_rate: None,
        rtp: None,
        exacts: vec![ExactTarget {
            payout: Amount(0),
            probability: Share::new(1, 1).unwrap(),
            minima: DiversityMinima {
                grids: 3,
                ..DiversityMinima::default()
            },
        }],
        ranges: vec![],
    };
    assert_eq!(
        assess(&weighted, &plan, &prior_evidence).blockers,
        [Blocker::StaleEvidence]
    );
    let weighted_evidence = inspect_support(&weighted, cap, 100, &[], 0).unwrap();
    let weighted_assessment = assess(&weighted, &plan, &weighted_evidence);
    assert!(weighted_assessment.blockers.is_empty());
    assert_eq!(weighted_assessment.coverage_gaps[0].required_seeds, 3);
    draft["modes"][0]["strips"][0] = json!(["b"]);
    assert_eq!(
        weighted.math_hash(),
        resolve_lines(&draft.to_string()).unwrap().math_hash()
    );
    let reopened = read_canonical_lines(weighted.canonical_math()).unwrap();
    let preview = json!(play_resolved_round(&reopened, [0; 32], Rules::default()).unwrap());
    let events = preview["events"].as_array().unwrap();
    for (index, event) in events[2..17].iter().enumerate() {
        let draw = &event["payload"];
        assert_eq!(draw["id"], format!("cell-{}-{}", index / 3, index % 3));
        assert_eq!(draw["bound"], 3);
        assert_eq!(draw["value"], fixture["zeroSeedTickets"][index]);
        assert_eq!(draw["rejected"], 0);
    }
    assert_eq!(
        events[17]["payload"],
        json!({
            "kind": "cells-revealed", "columns": fixture["zeroSeedColumns"]
        })
    );
    assert_eq!(
        preview,
        json!(play_resolved_round(&weighted, [0; 32], Rules::default()).unwrap())
    );

    draft["evaluatorVersion"] = json!(1);
    assert!(resolve_lines(&draft.to_string()).is_err());
    draft["modes"][1]["strips"] = json!([["a"], ["a"], ["a"], ["a"], ["a"]]);
    assert!(resolve_lines(&draft.to_string()).is_err());
    draft["modes"][1]
        .as_object_mut()
        .unwrap()
        .remove("independentWeights");
    assert!(resolve_lines(&draft.to_string()).is_ok());

    let mut draft = fixture["authoring"].clone();
    let base = &mut draft["modes"][0];
    base.as_object_mut().unwrap().remove("strips");
    base["independentWeights"] = json!([["a", 1]]);
    draft["modes"][1]
        .as_object_mut()
        .unwrap()
        .remove("independentWeights");
    draft["modes"][1]["strips"] = json!([["b"], ["b"], ["b"], ["b"], ["b"]]);
    draft["evaluatorVersion"] = json!(1);
    let overridden = resolve_lines(&draft.to_string()).unwrap();
    assert_eq!(
        enumerate(&overridden, None, 100).unwrap().counts,
        BTreeMap::from([(Amount(0), 1)])
    );
}
