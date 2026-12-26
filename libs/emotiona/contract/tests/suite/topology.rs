use emotiona_contract::{
    lines::{EnumerationError, enumerate},
    resolution::{read_canonical_lines, resolve_lines},
    round::{Rules, play_resolved_round},
    win_rules::total,
};
use serde_json::{Value, json};

fn draft(kind: &str, count: usize) -> Value {
    let mut draft: Value =
        serde_json::from_str(include_str!("../fixtures/seeded-lines-v1.json")).unwrap();
    draft["evaluatorVersion"] = json!(6);
    draft["winRules"] = json!({
        "between": "sum", "stack": "highest", "wilds": [], "multipliers": [],
        "layout": {"heights": [3, 2, 3, 1, 1], "inactive": [[0, 1]]},
        "rules": [{
            "id": "topology", "kind": kind, "direction": "left-to-right",
            "minimum": count, "priority": 0, "exclusive": false, "overlap": true,
            "within": "highest-per-path", "symbols": ["a"],
            "awards": [{"count": count, "amount": "2000000"}]
        }]
    });
    draft
}

fn award(draft: &Value, grid: [[&str; 3]; 5]) -> u128 {
    let resolved = resolve_lines(&draft.to_string()).expect("topology draft resolves");
    total(
        &resolved
            .win_rules()
            .unwrap()
            .evaluate(&resolved.snapshot().definition, &grid),
    )
}

#[test]
fn ways_multiply_consecutive_reel_matches_and_skip_inactive_cells() {
    let draft = draft("ways", 3);
    let grid = [["a"; 3], ["a"; 3], ["a", "b", "b"], ["b"; 3], ["a"; 3]];
    // Two active A's on reel one, two on reel two, and one on reel three.
    assert_eq!(award(&draft, grid), 8_000_000);
    let mut broken = grid;
    broken[1] = ["b", "b", "a"];
    assert_eq!(award(&draft, broken), 0);
}

#[test]
fn diagonal_adjacency_is_explicit_and_patterns_resolve_overlap() {
    let grid = [
        ["a", "a", "b"],
        ["b", "a", "b"],
        ["b", "b", "a"],
        ["b"; 3],
        ["b"; 3],
    ];
    let mut cluster = draft("cluster", 2);
    cluster["winRules"]["rules"][0]["adjacency"] = json!("orthogonal");
    assert_eq!(award(&cluster, grid), 0);
    cluster["winRules"]["rules"][0]["adjacency"] = json!("diagonal");
    cluster["winRules"]["rules"][0]["minimum"] = json!(3);
    cluster["winRules"]["rules"][0]["awards"][0]["count"] = json!(3);
    assert_eq!(award(&cluster, grid), 2_000_000);

    let mut pattern = draft("pattern", 2);
    pattern["winRules"]["rules"][0]["patterns"] = json!([[[0, 0], [1, 1]], [[1, 1], [2, 2]]]);
    assert_eq!(award(&pattern, grid), 4_000_000);
    pattern["winRules"]["rules"][0]["overlap"] = json!(false);
    assert_eq!(award(&pattern, grid), 2_000_000);
    pattern["winRules"]["rules"][0]["patterns"][1] = json!([[1, 1], [0, 0]]);
    assert!(
        resolve_lines(&pattern.to_string())
            .unwrap_err()
            .contains("Duplicate pattern")
    );
}

#[test]
fn topology_binds_seeded_and_exact_math_without_inactive_bonuses() {
    let mut draft = draft("ways", 3);
    draft["winRules"]["multipliers"] = json!([{"symbolId":"b","factor":2,"scope":"grid"}]);
    let grid = [
        ["a", "b", "a"],
        ["a", "a", "b"],
        ["a"; 3],
        ["a", "b", "b"],
        ["a", "b", "b"],
    ];
    assert_eq!(award(&draft, grid), 24_000_000);
    draft["modes"][0]["strips"] = json!([["a"], ["a"], ["a"], ["a"], ["a"]]);
    let resolved = resolve_lines(&draft.to_string()).unwrap();
    let reopened = read_canonical_lines(resolved.canonical_math()).unwrap();
    assert_eq!(resolved.math_hash(), reopened.math_hash());
    let round = play_resolved_round(&reopened, [0; 32], Rules::default()).unwrap();
    let exact = enumerate(&reopened, None, 100).unwrap();
    assert_eq!(round.total().0, 24_000_000);
    assert_eq!(
        exact.counts.get(&round.allocation_payout().unwrap()),
        Some(&1)
    );

    draft["modes"][0].as_object_mut().unwrap().remove("strips");
    draft["modes"][0]["independentWeights"] = json!([["a", 1], ["b", 1]]);
    let independent = resolve_lines(&draft.to_string()).unwrap();
    let exact = enumerate(&independent, None, 1024).unwrap();
    assert_eq!(exact.combinations, 512);
    assert_eq!(
        enumerate(&independent, None, 100),
        Err(EnumerationError::CombinationLimit {
            combinations: 512,
            limit: 100
        })
    );
}

#[test]
fn rejects_worst_case_ways_product_before_evaluation() {
    let mut draft = draft("ways", 5);
    draft["winRules"]["layout"] = json!({"heights":[3,3,3,3,3],"inactive":[]});
    let rule = draft["winRules"]["rules"][0].clone();
    draft["winRules"]["rules"] = Value::Array(
        (0..5)
            .map(|id| {
                let mut rule = rule.clone();
                rule["id"] = json!(format!("ways-{id}"));
                rule["symbols"] = json!(["a", "b"]);
                rule["direction"] = json!("both");
                rule
            })
            .collect(),
    );
    assert!(
        resolve_lines(&draft.to_string())
            .unwrap_err()
            .contains("4000")
    );
}

#[test]
fn inactive_symbols_do_not_create_seeded_diversity() {
    use emotiona_contract::{
        Amount,
        feasibility::{DiversityMinima, ExactTarget, PlanInput, Share},
        generation::{Generation, Settings},
        round::Payload,
    };
    use std::collections::BTreeSet;

    let mut draft = draft("ways", 3);
    draft["winRules"]["layout"] = json!({"heights":[1,1,1,1,1],"inactive":[]});
    draft["winRules"]["rules"][0]["direction"] = json!("right-to-left");
    draft["modes"][0]["strips"] = json!([["a", "b", "a", "a"], ["a"], ["a"], ["a"], ["a"]]);
    let resolved = resolve_lines(&draft.to_string()).unwrap();
    let run = Generation::prepare(
        &resolved,
        &PlanInput {
            cap: Amount(10_000_000),
            hit_rate: None,
            rtp: None,
            exacts: vec![ExactTarget {
                payout: Amount(2_000_000),
                probability: Share::new(1, 1).unwrap(),
                minima: DiversityMinima::default(),
            }],
            ranges: vec![],
        },
        Settings {
            seed_prefix: [0; 24],
            seed_budget: 32,
            evidence_seeds: 1,
            enumeration_limit: 4,
            max_retained: 32,
            retention_policy: Default::default(),
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..32).unwrap();
    let mut raw_columns = BTreeSet::new();
    let mut grids = BTreeSet::new();
    let mut experiences = BTreeSet::new();
    for outcome in discovery.outcomes() {
        let replay = run.replay(outcome).unwrap();
        let Payload::GridRevealed { columns, .. } = &replay.events()[7].payload else {
            panic!("expected a real cyclic reveal");
        };
        if columns[0][0].as_deref() == Some("a") {
            raw_columns.insert(columns[0].clone());
            grids.insert(&outcome.grid_hash);
            experiences.insert(&outcome.experience_hash);
        }
    }
    assert_eq!(raw_columns.len(), 3);
    assert_eq!(grids.len(), 1);
    assert_eq!(experiences.len(), 1);
}

#[test]
fn topology_rejects_mismatched_versions_and_inactive_line_geometry() {
    let mut draft = draft("ways", 3);
    draft["evaluatorVersion"] = json!(4);
    assert!(
        resolve_lines(&draft.to_string())
            .unwrap_err()
            .contains("Evaluator 6")
    );
    draft["evaluatorVersion"] = json!(6);
    draft["winRules"]["layout"]["inactive"] = json!([[0, 0]]);
    draft["winRules"]["rules"][0]["kind"] = json!("line");
    draft["winRules"]["rules"][0]["awards"] = json!([]);
    assert!(
        resolve_lines(&draft.to_string())
            .unwrap_err()
            .contains("Enabled paylines")
    );
}

#[test]
fn reverse_ways_deduplicate_identical_paths_without_dropping_distinct_wins() {
    let mut draft = draft("ways", 5);
    draft["winRules"]["rules"][0]["direction"] = json!("both");
    draft["winRules"]["rules"][0]["within"] = json!("sum");
    assert_eq!(award(&draft, [["a"; 3]; 5]), 24_000_000);
}
