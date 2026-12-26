use emotiona_contract::{
    resolution::resolve_lines,
    round::{Rules, play_resolved_round},
};
use serde_json::{Value, json};

fn draft() -> Value {
    json!({
        "version": 1, "evaluatorVersion": 4, "streamVersion": 1,
        "id": "test", "modeId": "base",
        "modes": [{
            "id": "base", "symbols": ["a", "b", "w", "x"],
            "strips": [["w"], ["w"], ["a"], ["x"], ["x"]],
            "lines": [{"id": "middle", "rows": [1,1,1,1,1]}],
            "awards": [
                {"symbolId": "a", "count": 3, "amount": ["10"], "quantize": "exact"},
                {"symbolId": "b", "count": 3, "amount": ["10"], "quantize": "exact"},
                {"symbolId": "w", "count": 3, "amount": ["10"], "quantize": "exact"}
            ]
        }],
        "winRules": {
            "between": "sum", "stack": "highest",
            "wilds": [{"symbolId": "w", "excludes": [], "ownPay": false}],
            "multipliers": [{"symbolId": "w", "factor": 2, "scope": "substitution"}],
            "rules": [{
                "id": "line", "kind": "line", "direction": "left-to-right",
                "minimum": 3, "priority": 0, "exclusive": false, "overlap": true,
                "within": "highest-per-path", "symbols": [], "awards": []
            }]
        }
    })
}

#[test]
fn seeded_bonuses_use_the_two_substituting_positions() {
    let mut input = draft();
    for (stack, payout) in [("highest", 20), ("additive-bonus", 30), ("product", 40)] {
        input["winRules"]["stack"] = json!(stack);
        let resolved = resolve_lines(&input.to_string())
            .unwrap_or_else(|error| panic!("evaluator v4 should resolve with {stack}: {error}"));
        let round = play_resolved_round(&resolved, [0; 32], Rules::default()).unwrap();
        assert_eq!(round.total().0, payout * 1_000_000);
    }
}
fn trace(input: &Value, columns: [[&str; 3]; 5]) -> Vec<Value> {
    let snapshot = resolve_lines(&input.to_string()).unwrap();
    let candidates = snapshot
        .win_rules()
        .unwrap()
        .evaluate(&snapshot.snapshot().definition, &columns);
    serde_json::to_value(candidates)
        .unwrap()
        .as_array()
        .unwrap()
        .clone()
}

fn with_scatter(mut input: Value) -> Value {
    input["winRules"]["rules"]
        .as_array_mut()
        .unwrap()
        .push(json!({
            "id": "scatter", "kind": "scatter", "direction": "left-to-right",
            "minimum": 1, "priority": 0, "exclusive": false, "overlap": true,
            "within": "highest-per-path", "symbols": ["a"],
            "awards": [{ "count": 1, "amount": "6000000" }]
        }));
    input
}

#[test]
fn competes_for_an_overlapping_scatter_with_stable_priority() {
    let grid = [
        ["x", "w", "x"],
        ["x", "w", "x"],
        ["x", "a", "x"],
        ["x"; 3],
        ["x"; 3],
    ];
    let mut input = with_scatter(draft());
    let both = trace(&input, grid);
    assert_eq!(both[0]["amount"], "20000000");
    assert_eq!(both[1]["amount"], "6000000");
    assert_eq!(both[1]["positions"], json!([[2, 1]]));
    assert_eq!(both[1]["disposition"], "accepted");
    input["winRules"]["rules"][1]["overlap"] = json!(false);
    assert_eq!(trace(&input, grid)[1]["disposition"], "overlap");
    let mut alternate = grid;
    alternate[4][2] = "a";
    let blocked = trace(&input, alternate);
    assert_eq!(blocked[1]["positions"], json!([[2, 1]]));
    assert_eq!(blocked[1]["disposition"], "overlap");
    input["winRules"]["rules"][1]["priority"] = json!(10);
    assert_eq!(trace(&input, grid)[1]["disposition"], "overlap");
    input["winRules"]["rules"][1]["exclusive"] = json!(true);
    assert_eq!(trace(&input, grid)[1]["disposition"], "exclusive");

    input["winRules"]["rules"][1]["exclusive"] = json!(false);
    input["winRules"]["rules"][1]["overlap"] = json!(true);
    input["winRules"]["between"] = json!("priority");
    assert_eq!(trace(&input, grid)[1]["disposition"], "other-rule");
    input["winRules"]["between"] = json!("highest");
    assert_eq!(trace(&input, grid)[0]["disposition"], "other-rule");

    // An exact count requires precisely one natural A. A scatter still
    // qualifies when a second A lands outside the paying line.
    let mut extra = grid;
    extra[4][2] = "a";
    assert_eq!(trace(&input, extra).len(), 2);
    input["winRules"]["rules"][1]["kind"] = json!("count");
    assert_eq!(trace(&input, extra).len(), 1);
}

#[test]
fn all_wild_ties_respect_exclusions_and_own_pay() {
    let mut input = draft();
    input["winRules"]["multipliers"] = json!([]);
    input["winRules"]["rules"][0]["direction"] = json!("both");
    let grid = [["w"; 3], ["w"; 3], ["w"; 3], ["x"; 3], ["x"; 3]];
    let ties = trace(&input, grid);
    assert_eq!(ties[0]["symbolId"], "a");
    assert_eq!(ties[0]["disposition"], "accepted");
    assert_eq!(ties[1]["symbolId"], "b");
    assert_eq!(ties[1]["disposition"], "stable-tie");
    assert_eq!(ties.len(), 2);

    input["winRules"]["wilds"][0]["excludes"] = json!(["a", "b"]);
    assert!(trace(&input, grid).is_empty());
    input["winRules"]["wilds"][0]["ownPay"] = json!(true);
    let wild = trace(&input, grid);
    assert_eq!(wild[0]["symbolId"], "w");
    assert_eq!(wild[0]["amount"], "10000000");
    input["winRules"]["rules"][0]["direction"] = json!("right-to-left");
    assert!(trace(&input, grid).is_empty());
    let reverse = trace(&input, [["x"; 3], ["x"; 3], ["w"; 3], ["w"; 3], ["w"; 3]]);
    assert_eq!(reverse[0]["positions"], json!([[4, 1], [3, 1], [2, 1]]));
}

#[test]
fn chooses_one_path_or_sums_distinct_awards_and_deduplicates_reverse() {
    let mut input = draft();
    input["winRules"]["multipliers"] = json!([]);
    input["winRules"]["rules"][0]["direction"] = json!("both");
    input["winRules"]["rules"][0]["symbols"] = json!(["a"]);
    input["modes"][0]["lines"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id": "top", "rows": [0,0,0,0,0]}));
    input["modes"][0]["awards"]
        .as_array_mut()
        .unwrap()
        .push(json!({"symbolId": "a", "count": 5, "amount": ["4"], "quantize": "exact"}));
    let grid = [["a"; 3]; 5];
    for (within, expected) in [("highest", 10), ("highest-per-path", 20), ("sum", 48)] {
        input["winRules"]["rules"][0]["within"] = json!(within);
        let candidates = trace(&input, grid);
        let paid: u64 = candidates
            .iter()
            .filter(|entry| entry["disposition"] == "accepted")
            .map(|entry| entry["amount"].as_str().unwrap().parse::<u64>().unwrap())
            .sum();
        assert_eq!(paid, expected * 1_000_000);
        assert_eq!(
            candidates
                .iter()
                .filter(|entry| entry["disposition"] == "duplicate")
                .count(),
            2
        );
    }
}

#[test]
fn seeded_discovery_replays_the_same_identity_and_credited_pattern() {
    use emotiona_contract::{
        Amount,
        feasibility::{DiversityMinima, ExactTarget, PlanInput, Share},
        generation::{Generation, Settings},
        resolution::read_canonical_lines,
        round::Payload,
    };
    let mut input = with_scatter(draft());
    let resolved = resolve_lines(&input.to_string()).unwrap();
    let reopened = read_canonical_lines(resolved.canonical_math()).unwrap();
    assert_eq!(reopened.math_hash(), resolved.math_hash());
    let plan = PlanInput {
        cap: Amount(50_000_000),
        hit_rate: None,
        rtp: None,
        exacts: vec![ExactTarget {
            payout: Amount(26_000_000),
            probability: Share::new(1, 1).unwrap(),
            minima: DiversityMinima::default(),
        }],
        ranges: vec![],
    };
    let run = Generation::prepare(
        &reopened,
        &plan,
        Settings {
            seed_prefix: [0; 24],
            seed_budget: 2,
            evidence_seeds: 1,
            enumeration_limit: 1,
            max_retained: 2,
            retention_policy: Default::default(),
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..2).unwrap();
    let outcomes: Vec<_> = discovery.outcomes().collect();
    assert_eq!(outcomes.len(), 2);
    assert_eq!(outcomes[0].pattern_hash, outcomes[1].pattern_hash);
    assert_ne!(outcomes[0].trace_hash, outcomes[1].trace_hash);
    let replay = run.replay(outcomes[0]).unwrap();
    assert_eq!(replay.total(), Amount(26_000_000).into());
    assert!(matches!(
        replay.events()[8].payload,
        Payload::WinRulesEvaluated { .. }
    ));
    input["winRules"]["rules"].as_array_mut().unwrap().reverse();
    assert_eq!(
        resolve_lines(&input.to_string()).unwrap().math_hash(),
        resolved.math_hash()
    );
    input["winRules"]["rules"][1]["minimum"] = json!(4);
    assert_ne!(
        resolve_lines(&input.to_string()).unwrap().math_hash(),
        resolved.math_hash()
    );
    input["evaluatorVersion"] = json!(1);
    assert!(resolve_lines(&input.to_string()).is_err());
    input["winRules"] = Value::Null;
    assert!(resolve_lines(&input.to_string()).is_err());
}

#[test]
fn seeded_rule_round_matches_the_shared_capped_playback_vector() {
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/win-rules-v4.json")).unwrap();
    let snapshot = resolve_lines(&fixture["draft"].to_string()).unwrap();
    let round = play_resolved_round(
        &snapshot,
        [0; 32],
        Rules {
            cap: Some(emotiona_contract::Amount(15_000_000)),
            ..Rules::default()
        },
    )
    .unwrap();
    assert_eq!(serde_json::to_value(round).unwrap(), fixture["round"]);
}

#[test]
fn exact_support_uses_rule_awards_and_falls_back_without_false_exclusions() {
    use emotiona_contract::{
        Amount,
        feasibility::{NaturalSupport, PayoutStatus, inspect_support},
    };
    let resolved = resolve_lines(&with_scatter(draft()).to_string()).unwrap();
    let exact = inspect_support(&resolved, Amount(50_000_000), 1, &[], 1).unwrap();
    assert!(matches!(
        exact.natural(),
        NaturalSupport::Enumerated {
            combinations: 1,
            ..
        }
    ));
    assert_eq!(exact.status(Amount(26_000_000)), PayoutStatus::Reachable);
    assert_eq!(exact.status(Amount(20_000_000)), PayoutStatus::Impossible);

    let bounded = inspect_support(&resolved, Amount(25_000_000), 0, &[], 1).unwrap();
    assert!(matches!(
        bounded.natural(),
        NaturalSupport::Bounded {
            combinations: 1,
            limit: 0,
            ..
        }
    ));
    assert_eq!(bounded.status(Amount(25_000_000)), PayoutStatus::Unsearched);
    let replayed = inspect_support(&resolved, Amount(25_000_000), 0, &[[0; 32]], 1).unwrap();
    assert_eq!(replayed.status(Amount(25_000_000)), PayoutStatus::Reachable);
}

#[test]
fn multiplier_scopes_check_actual_use_of_the_symbol() {
    let mut input = draft();
    input["winRules"]["multipliers"][0]["symbolId"] = json!("a");
    let on_line = [
        ["x", "w", "x"],
        ["x", "w", "x"],
        ["x", "a", "x"],
        ["x"; 3],
        ["x"; 3],
    ];
    let matched = trace(&input, on_line);
    assert_eq!(matched[0]["amount"], "10000000");
    input["winRules"]["multipliers"][0]["scope"] = json!("match");
    assert_eq!(trace(&input, on_line)[0]["amount"], "20000000");

    input["winRules"]["multipliers"][0]["symbolId"] = json!("b");
    let mut elsewhere = on_line;
    elsewhere[4][0] = "b";
    assert_eq!(trace(&input, elsewhere)[0]["amount"], "10000000");
    input["winRules"]["multipliers"][0]["scope"] = json!("grid");
    let bonus = trace(&input, elsewhere);
    assert_eq!(bonus[0]["amount"], "20000000");
    assert_eq!(
        bonus[0]["bonuses"],
        json!([{ "factor": 2, "position": [4, 0] }])
    );
}

#[test]
fn admission_bounds_products_by_the_scope_of_each_multiplier() {
    let mut input = draft();
    input["winRules"]["stack"] = json!("product");
    input["winRules"]["multipliers"][0]["factor"] = json!(16);
    let snapshot = resolve_lines(&input.to_string()).unwrap();
    let round = play_resolved_round(&snapshot, [0; 32], Rules::default()).unwrap();
    assert_eq!(round.total().0, 2_560_000_000);
    input["winRules"]["multipliers"][0]["scope"] = json!("grid");
    assert!(
        resolve_lines(&input.to_string())
            .unwrap_err()
            .contains("exact payout limit")
    );
}

#[test]
fn both_sources_credit_the_same_oracle_grid_and_keep_source_identity() {
    use emotiona_contract::{
        Amount,
        feasibility::{DiversityMinima, ExactTarget, PlanInput, Share},
        generation::{Generation, Settings},
        round::Payload,
    };
    let oracle: Value =
        serde_json::from_str(include_str!("../fixtures/independent-lines.json")).unwrap();
    let columns: [[String; 3]; 5] =
        serde_json::from_value(oracle["zeroSeedColumns"].clone()).unwrap();
    let grid = columns
        .each_ref()
        .map(|column| column.each_ref().map(String::as_str));
    let tickets: [usize; 15] = serde_json::from_value(oracle["zeroSeedTickets"].clone()).unwrap();
    let mut weighted = oracle["authoring"].clone();
    weighted["evaluatorVersion"] = json!(4);
    weighted["winRules"] = json!({
        "between": "sum", "stack": "highest", "wilds": [], "multipliers": [],
        "rules": [
            { "id": "line", "kind": "line", "direction": "left-to-right", "minimum": 1, "priority": 0,
              "exclusive": false, "overlap": true, "within": "highest-per-path", "symbols": [], "awards": [] },
            { "id": "scatter", "kind": "scatter", "direction": "left-to-right", "minimum": 3, "priority": 0,
              "exclusive": false, "overlap": true, "within": "highest-per-path", "symbols": ["b"],
              "awards": [{ "count": 3, "amount": "5000000" }] }
        ]
    });
    let mut cyclic = weighted.clone();
    cyclic["modes"][1]
        .as_object_mut()
        .unwrap()
        .remove("independentWeights");
    // Both streams draw the same first five tickets with bound 3. Rotate the
    // authored strips so those five tickets reveal the independently supplied grid.
    cyclic["modes"][1]["strips"] = json!(std::array::from_fn::<_, 5, _>(|reel| {
        std::array::from_fn::<_, 3, _>(|index| grid[reel][(index + 3 - tickets[reel]) % 3])
    }));

    let plan = PlanInput {
        cap: Amount(7_000_000),
        hit_rate: None,
        rtp: None,
        exacts: vec![ExactTarget {
            payout: Amount(7_000_000),
            probability: Share::new(1, 1).unwrap(),
            minima: DiversityMinima::default(),
        }],
        ranges: vec![],
    };
    let settings = Settings {
        seed_prefix: [0; 24],
        seed_budget: 1,
        evidence_seeds: 1,
        enumeration_limit: 0,
        max_retained: 1,
        retention_policy: Default::default(),
    };
    let evaluate = |draft: Value, cells: bool| {
        let resolved = resolve_lines(&draft.to_string()).unwrap();
        let reopened =
            emotiona_contract::resolution::read_canonical_lines(resolved.canonical_math()).unwrap();
        let painted = resolved
            .win_rules()
            .unwrap()
            .evaluate(&resolved.snapshot().definition, &grid);
        assert_eq!(emotiona_contract::win_rules::total(&painted), 7_000_000);
        let run = Generation::prepare(&reopened, &plan, settings).unwrap();
        let mut discovery = run.start();
        run.scan(&mut discovery, 0..1).unwrap();
        let checkpoint = discovery.checkpoint().unwrap();
        let recovered = run.restore(&checkpoint).unwrap();
        assert_eq!(recovered.scanned_ranges().len(), 1);
        assert_eq!(recovered.scanned_ranges().first(), Some(&(0..1)));
        assert_eq!(
            discovery.outcomes().collect::<Vec<_>>(),
            recovered.outcomes().collect::<Vec<_>>()
        );
        let outcome = recovered.outcomes().next().unwrap();
        let replay = run.replay(outcome).unwrap();
        assert_eq!(replay.total(), Amount(7_000_000).into());
        let revealed = if cells { 17 } else { 7 };
        match &replay.events()[revealed].payload {
            Payload::CellsRevealed {
                columns: actual, ..
            } if cells => {
                let actual: Vec<Vec<&str>> = actual
                    .iter()
                    .map(|col| col.iter().map(|c| c.as_deref().unwrap_or("")).collect())
                    .collect();
                assert_eq!(actual, columns)
            }
            Payload::GridRevealed {
                columns: actual, ..
            } if !cells => {
                let actual: Vec<Vec<&str>> = actual
                    .iter()
                    .map(|col| col.iter().map(|c| c.as_deref().unwrap_or("")).collect())
                    .collect();
                assert_eq!(actual, columns)
            }
            _ => panic!("unexpected reveal"),
        }
        let Payload::WinRulesEvaluated { candidates } = &replay.events()[revealed + 1].payload
        else {
            panic!("missing rule trace");
        };
        assert_eq!(
            serde_json::to_value(candidates).unwrap(),
            serde_json::to_value(painted).unwrap()
        );
        (resolved.math_hash().to_owned(), outcome.clone())
    };
    let (cyclic_id, cyclic) = evaluate(cyclic, false);
    let (cells_id, cells) = evaluate(weighted, true);
    assert_eq!(
        cells_id,
        "896b2db16ac3014168ca6aa390305904a7356a84f000adb83b752ee1189b895d"
    );
    assert_ne!(cyclic_id, cells_id);
    assert_eq!(cyclic.grid_hash, cells.grid_hash);
    assert_eq!(cyclic.pattern_hash, cells.pattern_hash);
    assert_eq!(cyclic.experience_hash, cells.experience_hash);
    assert_ne!(cyclic.trace_hash, cells.trace_hash);
}

#[test]
fn weighted_exact_counts_include_scatter_cells_outside_every_path() {
    use emotiona_contract::{Amount, lines::enumerate};
    let mut input = with_scatter(draft());
    input["winRules"]["rules"].as_array_mut().unwrap().remove(0);
    input["winRules"]["rules"][0]["kind"] = json!("count");
    let mode = input["modes"][0].as_object_mut().unwrap();
    mode.remove("strips");
    mode.insert("independentWeights".into(), json!([["a", 1], ["b", 1]]));
    let resolved = resolve_lines(&input.to_string()).unwrap();
    let exact = enumerate(&resolved, None, 32_768).unwrap();
    assert_eq!(exact.combinations, 32_768);
    // Each cell can be the sole A, with all fourteen other cells B.
    assert_eq!(exact.counts.len(), 2);
    assert_eq!(exact.counts[&Amount(6_000_000)], 15);
    assert_eq!(exact.counts[&Amount(0)], 32_753);
}

#[test]
fn scatter_sum_stacks_thresholds_and_checks_uncapped_overflow() {
    use emotiona_contract::{
        Amount,
        round::{Completion, Payload, RoundError},
    };
    let mut input = with_scatter(draft());
    input["winRules"]["rules"].as_array_mut().unwrap().remove(0);
    input["winRules"]["multipliers"] = json!([]);
    input["modes"][0]["strips"] = json!([["a"], ["a"], ["a"], ["a"], ["a"]]);
    input["winRules"]["rules"][0]["awards"] = json!([
        { "count": 3, "amount": "2000000" }, { "count": 4, "amount": "5000000" },
        { "count": 5, "amount": "10000000" }
    ]);
    let columns = [["a", "x", "x"]; 5];
    let award = |input: &Value| {
        let snapshot = resolve_lines(&input.to_string()).unwrap();
        emotiona_contract::win_rules::total(
            &snapshot
                .win_rules()
                .unwrap()
                .evaluate(&snapshot.snapshot().definition, &columns),
        )
    };
    assert_eq!(award(&input), 10_000_000);
    input["winRules"]["rules"][0]["within"] = json!("sum");
    assert_eq!(award(&input), 17_000_000);

    input["winRules"]["rules"][0]["awards"][0]["amount"] = json!(u64::MAX.to_string());
    let resolved = resolve_lines(&input.to_string()).unwrap();
    assert_eq!(
        play_resolved_round(&resolved, [0; 32], Rules::default()).unwrap_err(),
        RoundError::AwardOverflow
    );
    let capped = play_resolved_round(
        &resolved,
        [0; 32],
        Rules {
            cap: Some(Amount(20_000_000)),
            ..Rules::default()
        },
    )
    .unwrap();
    assert_eq!(capped.total(), Amount(20_000_000).into());
    assert_eq!(capped.events()[9].delta, Amount(20_000_000));
    assert!(matches!(
        capped.events()[9].payload,
        Payload::AwardApplied {
            requested: Amount(u64::MAX),
            ..
        }
    ));
    assert!(matches!(
        capped.events()[10].payload,
        Payload::RoundCompleted {
            reason: Completion::HardCap
        }
    ));
}
