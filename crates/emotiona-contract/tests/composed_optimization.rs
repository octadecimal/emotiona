use std::collections::BTreeMap;

use emotiona_contract::{
    Amount,
    composed::{self, MAX_STEPS_V8},
    optimization::{
        ArrangementLimit, AwardBounds, AwardKey, CHECKPOINT_VERSION, Constraints, CountBounds,
        FreeSpinsRuleBounds, GeneSpace, GeneSupport, GeneticCheckpoint, GeneticConfig,
        GeneticPreset, GeneticSearch, GeneticSettings, GridCoinWeightBounds,
        GridCollectWeightsSpec, ModeInheritanceFlags, PriorityWeights, Rejection, RuleAwardBounds,
        StopReason, StripArrangementBounds, TargetStopConfig, U32Bounds, WeightBounds,
        WeightGeneSpec, derive_seeds, measure_seeds_fast,
    },
    resolution::{read_canonical_lines, resolve_lines},
    round::{RoundError, play_resolved_round},
};
use serde_json::{Value, json};

fn classic_line_win_rules() -> Value {
    json!({
        "between": "sum",
        "stack": "highest",
        "rules": [{
            "id": "lines",
            "kind": "line",
            "direction": "left-to-right",
            "minimum": 3,
            "priority": 10,
            "exclusive": false,
            "overlap": true,
            "within": "highest-per-path",
            "symbols": [],
            "awards": []
        }],
        "wilds": [],
        "multipliers": []
    })
}

fn ways_win_rules(symbol: &str, awards: Value) -> Value {
    json!({
        "between": "sum",
        "stack": "highest",
        "rules": [{
            "id": "ways-a",
            "kind": "ways",
            "direction": "left-to-right",
            "minimum": 3,
            "priority": 10,
            "exclusive": false,
            "overlap": true,
            "within": "sum",
            "symbols": [symbol],
            "awards": awards
        }],
        "wilds": [],
        "multipliers": []
    })
}

fn orchard_v8_json(policy: Option<&str>) -> Value {
    let mut doc = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "orchard-free-spins-v8",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": classic_line_win_rules(),
        "modes": [
            {
                "id": "base",
                "symbols": ["bell", "cherry", "diamond", "lemon", "seven", "star"],
                "strips": [
                    ["cherry", "lemon", "bell", "star", "cherry", "diamond", "lemon", "seven"],
                    ["lemon", "cherry", "star", "bell", "lemon", "cherry", "diamond", "seven"],
                    ["cherry", "bell", "lemon", "star", "cherry", "seven", "lemon", "diamond"],
                    ["lemon", "cherry", "bell", "cherry", "star", "lemon", "diamond", "seven"],
                    ["cherry", "lemon", "bell", "star", "cherry", "diamond", "seven", "lemon"]
                ],
                "lines": [
                    { "id": "middle", "rows": [1, 1, 1, 1, 1] },
                    { "id": "top", "rows": [0, 0, 0, 0, 0] },
                    { "id": "bottom", "rows": [2, 2, 2, 2, 2] }
                ],
                "awards": [
                    { "symbolId": "bell", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "bell", "count": 4, "amount": ["4"], "quantize": "exact" },
                    { "symbolId": "bell", "count": 5, "amount": ["8"], "quantize": "exact" },
                    { "symbolId": "cherry", "count": 3, "amount": ["1"], "quantize": "exact" },
                    { "symbolId": "cherry", "count": 4, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "cherry", "count": 5, "amount": ["4"], "quantize": "exact" },
                    { "symbolId": "diamond", "count": 3, "amount": ["3"], "quantize": "exact" },
                    { "symbolId": "diamond", "count": 5, "amount": ["10"], "quantize": "exact" },
                    { "symbolId": "lemon", "count": 3, "amount": ["1.5"], "quantize": "exact" },
                    { "symbolId": "lemon", "count": 5, "amount": ["5"], "quantize": "exact" },
                    { "symbolId": "seven", "count": 3, "amount": ["4"], "quantize": "exact" },
                    { "symbolId": "seven", "count": 5, "amount": ["12"], "quantize": "exact" },
                    { "symbolId": "star", "count": 3, "amount": ["1"], "quantize": "exact" }
                ]
            },
            {
                "id": "free-spins",
                "parent": "base",
                "independentWeights": [
                    ["bell", 30],
                    ["cherry", 16],
                    ["diamond", 18],
                    ["lemon", 14],
                    ["seven", 18],
                    ["star", 4]
                ]
            }
        ],
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "star",
                "from": ["base"],
                "entryThreshold": 3,
                "timing": "initial"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 6,
                "retriggerThreshold": 3,
                "retriggerSpins": 4,
                "multiplier": {
                    "initial": 2,
                    "increment": 1,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    });
    if let Some(kind) = policy {
        doc["maximumReturnPolicy"] = json!({ "version": 1, "kind": kind });
    }
    doc
}

fn pocket_v8_json(feature_matches_base: bool, policy: Option<&str>) -> Value {
    let feat_weights = if feature_matches_base {
        json!([["A", 2], ["B", 4], ["S", 2]])
    } else {
        json!([["A", 4], ["B", 2], ["S", 2]])
    };
    let mut doc = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "pocket-free-spins-v8",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": classic_line_win_rules(),
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "S"],
                "independentWeights": [["A", 2], ["B", 4], ["S", 2]],
                "lines": [{ "id": "middle", "rows": [1, 1, 1, 1, 1] }],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "A", "count": 4, "amount": ["4"], "quantize": "exact" },
                    { "symbolId": "A", "count": 5, "amount": ["8"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["1"], "quantize": "exact" },
                    { "symbolId": "B", "count": 5, "amount": ["3"], "quantize": "exact" }
                ]
            },
            {
                "id": "free-spins",
                "parent": "base",
                "independentWeights": feat_weights
            }
        ],
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "S",
                "from": ["base"],
                "entryThreshold": 4,
                "timing": "initial"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 5,
                "retriggerThreshold": 5,
                "retriggerSpins": 3,
                "multiplier": {
                    "initial": 2,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    });
    if let Some(kind) = policy {
        doc["maximumReturnPolicy"] = json!({ "version": 1, "kind": kind });
    }
    doc
}

fn grid_effects_v8_json(repeat: &str, include_mystery: bool, policy: Option<&str>) -> Value {
    let mut actions = vec![json!({
        "id": "coin",
        "kind": "collect",
        "select": { "kind": "symbol", "id": "C" },
        "values": [["2000000", 2], ["5000000", 6]]
    })];
    if include_mystery {
        actions.push(json!({
            "id": "myst",
            "kind": "mystery",
            "select": { "kind": "symbol", "id": "B" }
        }));
    }
    let mut grid_effects = json!({
        "repeat": repeat,
        "limit": if repeat == "none" { 0 } else { 3 },
        "actions": actions
    });
    if repeat != "none" || include_mystery {
        grid_effects["refill"] = json!([["A", 4], ["B", 4], ["C", 2]]);
    }
    let mut doc = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "grid-effects-v8",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": ways_win_rules(
            "A",
            json!([
                { "count": 3, "amount": "1000000" },
                { "count": 4, "amount": "2000000" },
                { "count": 5, "amount": "4000000" }
            ]),
        ),
        "gridEffects": grid_effects,
        "modes": [{
            "id": "base",
            "symbols": ["A", "B", "C"],
            "strips": [
                ["A", "B", "C", "A", "B", "A"],
                ["B", "A", "C", "B", "A", "B"],
                ["A", "C", "B", "A", "B", "C"],
                ["B", "A", "B", "C", "A", "B"],
                ["A", "B", "A", "C", "B", "A"]
            ],
            "lines": [],
            "awards": []
        }]
    });
    if let Some(kind) = policy {
        doc["maximumReturnPolicy"] = json!({ "version": 1, "kind": kind });
    }
    doc
}

fn cascading_free_spins_v8_json(policy: Option<&str>) -> Value {
    let mut doc = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "cascading-fs-v8",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": classic_line_win_rules(),
        "gridEffects": {
            "repeat": "cascade",
            "limit": 3,
            "refill": [["A", 4], ["B", 4], ["S", 2]],
            "actions": []
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "S"],
                "strips": [
                    ["A", "B", "S", "A", "B", "A"],
                    ["B", "A", "S", "B", "A", "B"],
                    ["A", "S", "B", "A", "B", "A"],
                    ["B", "A", "B", "S", "A", "B"],
                    ["A", "B", "A", "S", "B", "A"]
                ],
                "lines": [{ "id": "middle", "rows": [1, 1, 1, 1, 1] }],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "A", "count": 4, "amount": ["4"], "quantize": "exact" },
                    { "symbolId": "A", "count": 5, "amount": ["8"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["1"], "quantize": "exact" }
                ]
            },
            {
                "id": "free-spins",
                "parent": "base",
                "independentWeights": [["A", 10], ["B", 8], ["S", 1]]
            }
        ],
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "S",
                "from": ["base"],
                "entryThreshold": 3,
                "timing": "accumulated"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 5,
                "retriggerThreshold": 5,
                "retriggerSpins": 2,
                "multiplier": {
                    "initial": 1,
                    "increment": 1,
                    "stepOn": "cascade",
                    "resetPerSpin": true,
                    "multiplyCoins": false
                }
            }
        }]
    });
    if let Some(kind) = policy {
        doc["maximumReturnPolicy"] = json!({ "version": 1, "kind": kind });
    }
    doc
}

fn hold_spin_v8_json(policy: Option<&str>) -> Value {
    let mut doc = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "hold-spin-v8",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": classic_line_win_rules(),
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "C"],
                "strips": [
                    ["A", "B", "C", "A", "B", "C"],
                    ["B", "A", "C", "B", "A", "C"],
                    ["A", "C", "B", "A", "C", "B"],
                    ["B", "A", "B", "C", "A", "B"],
                    ["A", "B", "A", "C", "B", "A"]
                ],
                "lines": [{ "id": "middle", "rows": [1, 1, 1, 1, 1] }],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "A", "count": 5, "amount": ["6"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["1"], "quantize": "exact" }
                ]
            },
            {
                "id": "hold-spin",
                "parent": "base",
                "independentWeights": [["A", 4], ["B", 4], ["C", 2]],
                "gridEffects": {
                    "repeat": "none",
                    "limit": 0,
                    "actions": [{
                        "id": "lock-coins",
                        "kind": "lock",
                        "select": { "kind": "symbol", "id": "C" },
                        "values": [["1000000", 3], ["3000000", 1]],
                        "scope": "feature"
                    }]
                }
            }
        ],
        "features": [{
            "modeId": "hold-spin",
            "priority": 10,
            "trigger": {
                "symbolId": "C",
                "from": ["base"],
                "entryThreshold": 3,
                "timing": "initial"
            },
            "behavior": {
                "kind": "reset",
                "initialSpins": 3,
                "carryTriggerHolds": true,
                "fullGridBonus": "20000000",
                "multiplier": {
                    "initial": 1,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    });
    if let Some(kind) = policy {
        doc["maximumReturnPolicy"] = json!({ "version": 1, "kind": kind });
    }
    doc
}

fn topology_v8_json(policy: Option<&str>) -> Value {
    let mut doc = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "topology-ways-v8",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "layout": {
            "heights": [2, 3, 3, 3, 2],
            "inactive": []
        },
        "winRules": ways_win_rules(
            "A",
            json!([
                { "count": 3, "amount": "1000000" },
                { "count": 4, "amount": "2500000" },
                { "count": 5, "amount": "5000000" }
            ]),
        ),
        "modes": [{
            "id": "base",
            "symbols": ["A", "B"],
            "strips": [
                ["A", "B", "A", "B"],
                ["A", "B", "A", "B"],
                ["A", "B", "A", "B"],
                ["A", "B", "A", "B"],
                ["A", "B", "A", "B"]
            ],
            "lines": [],
            "awards": []
        }]
    });
    if let Some(kind) = policy {
        doc["maximumReturnPolicy"] = json!({ "version": 1, "kind": kind });
    }
    doc
}

fn small_ga_config() -> GeneticConfig {
    GeneticConfig {
        preset: GeneticPreset::Custom,
        generations: 2,
        population_size: 6,
        training_rounds: 32,
        holdout_rounds: 256,
        holdout_top_k: 3,
        elitism_count: None,
        tournament_size: None,
        crossover_rate_ppm: None,
        mutation_rate_ppm: None,
        target_stop: None,
    }
}

fn empty_settings(seed_byte: u8, config: GeneticConfig) -> GeneticSettings {
    GeneticSettings {
        config,
        max_seconds: Some(60),
        sample_seed: [seed_byte; 32],
        cap: Amount(50_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: Some(300_000),
        priority: PriorityWeights::prioritize_rtp(),
        awards: Vec::new(),
        counts: Vec::new(),
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: None,
        feature_weights: None,
        strip_arrangements: Vec::new(),
        rule_awards: Vec::new(),
        rule_award_ties: Vec::new(),
        rule_award_order: Vec::new(),
        grid_refill_weights: None,
        grid_collect_weights: Vec::new(),
        free_spins_rules: None,
        mirror_feature_source: None,
        inherited_from_base: BTreeMap::new(),
        constraints: Constraints::default(),
    }
}

#[test]
fn v8_gene_support_matrix_and_repeat_none_omits_refill() {
    // 1. Orchard Free Spins v8
    let orchard = resolve_lines(&orchard_v8_json(None).to_string()).unwrap();
    assert_eq!(
        GeneSupport::for_snapshot(&orchard),
        GeneSupport {
            awards: true,
            reel_counts: true,
            base_weights: false,
            feature_weights: true,
            strip_arrangement: true,
            rule_awards: false,
            grid_refill_weights: false,
            grid_collect_weights: false,
            free_spins_rules: true,
            blocked_reason: None,
        }
    );

    // 2. Pocket Free Spins v8
    let pocket = resolve_lines(&pocket_v8_json(false, None).to_string()).unwrap();
    assert_eq!(
        GeneSupport::for_snapshot(&pocket),
        GeneSupport {
            awards: true,
            reel_counts: false,
            base_weights: true,
            feature_weights: true,
            strip_arrangement: false,
            rule_awards: false,
            grid_refill_weights: false,
            grid_collect_weights: false,
            free_spins_rules: true,
            blocked_reason: None,
        }
    );

    // 3. Grid Effects v8 with repeat: "cascade"
    let grid_cascade =
        resolve_lines(&grid_effects_v8_json("cascade", false, None).to_string()).unwrap();
    assert_eq!(
        GeneSupport::for_snapshot(&grid_cascade),
        GeneSupport {
            awards: false,
            reel_counts: true,
            base_weights: false,
            feature_weights: false,
            strip_arrangement: true,
            rule_awards: true,
            grid_refill_weights: true,
            grid_collect_weights: true,
            free_spins_rules: false,
            blocked_reason: None,
        }
    );

    // 4. Grid Effects v8 with repeat: "none" and NO mystery/refill strictly omits grid_refill_weights
    let grid_none = resolve_lines(&grid_effects_v8_json("none", false, None).to_string()).unwrap();
    let support_none = GeneSupport::for_snapshot(&grid_none);
    assert!(!support_none.grid_refill_weights);
    assert!(support_none.grid_collect_weights);
    assert!(support_none.rule_awards);
    let mut bad_refill = empty_settings(1, small_ga_config());
    bad_refill.grid_refill_weights = Some(WeightGeneSpec {
        baseline: vec![("A".into(), 2), ("B".into(), 2), ("C".into(), 1)],
        bounds: vec![WeightBounds {
            symbol_id: "A".into(),
            min: 1,
            max: 10,
        }],
    });
    assert!(
        GeneSpace::new(&grid_none, &bad_refill).is_none(),
        "repeat: none without mystery/refill must reject grid_refill_weights"
    );

    // 5. Grid Effects v8 with repeat: "none" WITH mystery enables grid_refill_weights
    let grid_none_mystery =
        resolve_lines(&grid_effects_v8_json("none", true, None).to_string()).unwrap();
    assert!(GeneSupport::for_snapshot(&grid_none_mystery).grid_refill_weights);

    // 6. Topology v8
    let topo = resolve_lines(&topology_v8_json(None).to_string()).unwrap();
    assert_eq!(
        GeneSupport::for_snapshot(&topo),
        GeneSupport {
            awards: false,
            reel_counts: true,
            base_weights: false,
            feature_weights: false,
            strip_arrangement: true,
            rule_awards: true,
            grid_refill_weights: false,
            grid_collect_weights: false,
            free_spins_rules: false,
            blocked_reason: None,
        }
    );

    // 7. Hold & Spin v8 (Reset feature only: no Additive feature)
    let hold_spin = resolve_lines(&hold_spin_v8_json(None).to_string()).unwrap();
    assert_eq!(
        GeneSupport::for_snapshot(&hold_spin),
        GeneSupport {
            awards: true,
            reel_counts: true,
            base_weights: false,
            feature_weights: false,
            strip_arrangement: true,
            rule_awards: false,
            grid_refill_weights: false,
            grid_collect_weights: false,
            free_spins_rules: false,
            blocked_reason: None,
        }
    );
}

#[test]
fn v8_all_game_archetypes_optimize_across_all_four_policies() {
    let policies = [
        None,
        Some("capped-continuation"),
        Some("natural-limit"),
        Some("pool-exclusion"),
    ];

    for policy in policies {
        // 1. Orchard Free Spins v8 (awards + counts + feature_weights + free_spins_rules)
        {
            let source = resolve_lines(&orchard_v8_json(policy).to_string()).unwrap();
            let mut settings = empty_settings(11, small_ga_config());
            settings.awards = vec![
                AwardBounds {
                    symbol_id: "bell".into(),
                    count: 3,
                    min: Amount(1_000_000),
                    max: Amount(4_000_000),
                    increment: Amount(500_000),
                },
                AwardBounds {
                    symbol_id: "seven".into(),
                    count: 5,
                    min: Amount(8_000_000),
                    max: Amount(20_000_000),
                    increment: Amount(1_000_000),
                },
            ];
            settings.counts = vec![
                CountBounds {
                    reel: 0,
                    symbol_id: "cherry".into(),
                    min: 1,
                    max: 4,
                },
                CountBounds {
                    reel: 0,
                    symbol_id: "lemon".into(),
                    min: 1,
                    max: 4,
                },
            ];
            settings.feature_weights = Some(WeightGeneSpec {
                baseline: vec![
                    ("bell".into(), 30),
                    ("cherry".into(), 16),
                    ("diamond".into(), 18),
                    ("lemon".into(), 14),
                    ("seven".into(), 18),
                    ("star".into(), 4),
                ],
                bounds: vec![
                    WeightBounds {
                        symbol_id: "bell".into(),
                        min: 10,
                        max: 50,
                    },
                    WeightBounds {
                        symbol_id: "star".into(),
                        min: 1,
                        max: 12,
                    },
                ],
            });
            settings.free_spins_rules = Some(FreeSpinsRuleBounds {
                initial_spins: Some(U32Bounds { min: 4, max: 10 }),
                retrigger_spins: Some(U32Bounds { min: 2, max: 6 }),
                initial_multiplier: Some(U32Bounds { min: 1, max: 4 }),
                multiplier_increment: Some(U32Bounds { min: 0, max: 2 }),
            });
            settings.inherited_from_base.insert(
                "free-spins".into(),
                ModeInheritanceFlags {
                    source: Some(false),
                    awards: Some(true),
                    lines: Some(true),
                    win_rules: Some(true),
                    grid_effects: Some(true),
                },
            );

            let search = GeneticSearch::new(&source, &settings).expect("valid v8 orchard search");
            let state = search.run_all();
            assert_eq!(state.version, CHECKPOINT_VERSION);
            let report = search.report(&state, None, false);
            assert!(report.holdout_verified);
            assert!(!report.ranked.is_empty());
            for cand in &report.ranked {
                let (rebuilt, _) = search.snapshot_for(&cand.genome).unwrap();
                assert_eq!(rebuilt.math_hash(), cand.snapshot_hash);
                let reopened = read_canonical_lines(rebuilt.canonical_math()).unwrap();
                assert_eq!(reopened.math_hash(), cand.snapshot_hash);
            }
            // Verify composed::fast_outcome matches play_resolved_round on the champion.
            let (champ, _) = search.snapshot_for(&report.ranked[0].genome).unwrap();
            for seed in derive_seeds(b"v8-opt-parity", [42; 32], 12) {
                let fast = composed::fast_outcome(&champ, seed, settings.cap).unwrap();
                let full =
                    play_resolved_round(&champ, seed, champ.default_rules(Some(settings.cap)))
                        .unwrap();
                let expected = full.allocation_payout().map(|a| u128::from(a.0));
                if fast.pool_eligible {
                    assert_eq!(Some(fast.credited_award.0), expected);
                } else {
                    assert_eq!(expected, None);
                }
            }
        }

        // 2. Pocket Free Spins v8 (base_weights + feature_weights)
        {
            let source = resolve_lines(&pocket_v8_json(false, policy).to_string()).unwrap();
            let mut settings = empty_settings(12, small_ga_config());
            settings.base_weights = Some(WeightGeneSpec {
                baseline: vec![("A".into(), 2), ("B".into(), 4), ("S".into(), 2)],
                bounds: vec![
                    WeightBounds {
                        symbol_id: "A".into(),
                        min: 1,
                        max: 10,
                    },
                    WeightBounds {
                        symbol_id: "B".into(),
                        min: 1,
                        max: 10,
                    },
                ],
            });
            settings.feature_weights = Some(WeightGeneSpec {
                baseline: vec![("A".into(), 4), ("B".into(), 2), ("S".into(), 2)],
                bounds: vec![WeightBounds {
                    symbol_id: "A".into(),
                    min: 1,
                    max: 10,
                }],
            });
            let search = GeneticSearch::new(&source, &settings).expect("valid v8 pocket search");
            let state = search.run_all();
            let report = search.report(&state, None, false);
            assert!(report.holdout_verified);
            assert!(!report.ranked.is_empty());
        }

        // 3. Cascading Free Spins v8 (cascade + refill + free spins rules)
        {
            let source = resolve_lines(&cascading_free_spins_v8_json(policy).to_string()).unwrap();
            let mut settings = empty_settings(13, small_ga_config());
            settings.grid_refill_weights = Some(WeightGeneSpec {
                baseline: vec![("A".into(), 4), ("B".into(), 4), ("S".into(), 2)],
                bounds: vec![
                    WeightBounds {
                        symbol_id: "A".into(),
                        min: 1,
                        max: 10,
                    },
                    WeightBounds {
                        symbol_id: "B".into(),
                        min: 1,
                        max: 10,
                    },
                ],
            });
            settings.free_spins_rules = Some(FreeSpinsRuleBounds {
                initial_spins: Some(U32Bounds { min: 3, max: 8 }),
                retrigger_spins: None,
                initial_multiplier: Some(U32Bounds { min: 1, max: 3 }),
                multiplier_increment: Some(U32Bounds { min: 0, max: 2 }),
            });
            let search =
                GeneticSearch::new(&source, &settings).expect("valid v8 cascading FS search");
            let state = search.run_all();
            let report = search.report(&state, None, false);
            assert!(report.holdout_verified);
            assert!(!report.ranked.is_empty());
        }

        // 4. Grid Effects v8 (cascade + collect + rule_awards) AND repeat: "none" + collect
        {
            let source =
                resolve_lines(&grid_effects_v8_json("cascade", false, policy).to_string()).unwrap();
            let mut settings = empty_settings(14, small_ga_config());
            settings.rule_awards = vec![RuleAwardBounds {
                rule_id: "ways-a".into(),
                count: 3,
                min: Amount(500_000),
                max: Amount(2_000_000),
                increment: Amount(500_000),
            }];
            settings.grid_refill_weights = Some(WeightGeneSpec {
                baseline: vec![("A".into(), 4), ("B".into(), 4), ("C".into(), 2)],
                bounds: vec![WeightBounds {
                    symbol_id: "C".into(),
                    min: 1,
                    max: 8,
                }],
            });
            settings.grid_collect_weights = vec![GridCollectWeightsSpec {
                action_id: "coin".into(),
                baseline: vec![(Amount(2_000_000), 2), (Amount(5_000_000), 6)],
                bounds: vec![GridCoinWeightBounds {
                    amount: Amount(5_000_000),
                    min: 1,
                    max: 12,
                }],
            }];
            let search =
                GeneticSearch::new(&source, &settings).expect("valid v8 grid effects search");
            let state = search.run_all();
            let report = search.report(&state, None, false);
            assert!(report.holdout_verified);
            assert!(!report.ranked.is_empty());

            // repeat: "none" + collect (grid_refill_weights omitted)
            let source_none =
                resolve_lines(&grid_effects_v8_json("none", false, policy).to_string()).unwrap();
            let mut settings_none = empty_settings(15, small_ga_config());
            settings_none.grid_collect_weights = settings.grid_collect_weights.clone();
            let search_none =
                GeneticSearch::new(&source_none, &settings_none).expect("valid v8 repeat=none");
            let state_none = search_none.run_all();
            assert!(
                !search_none
                    .report(&state_none, None, false)
                    .ranked
                    .is_empty()
            );
        }

        // 5. Topology Ways v8 (rule_awards + strip_arrangements)
        {
            let source = resolve_lines(&topology_v8_json(policy).to_string()).unwrap();
            let mut settings = empty_settings(16, small_ga_config());
            settings.rule_awards = vec![RuleAwardBounds {
                rule_id: "ways-a".into(),
                count: 3,
                min: Amount(500_000),
                max: Amount(2_000_000),
                increment: Amount(500_000),
            }];
            settings.strip_arrangements = vec![StripArrangementBounds {
                reel: 0,
                min_length: 4,
                max_length: 6,
                limits: vec![],
                fill_symbols: vec!["A".into(), "B".into()],
            }];
            let search = GeneticSearch::new(&source, &settings).expect("valid v8 topology search");
            let state = search.run_all();
            let report = search.report(&state, None, false);
            assert!(report.holdout_verified);
            assert!(!report.ranked.is_empty());
        }

        // 6. Hold & Spin v8 (Reset + Lock + carryTriggerHolds + fullGridBonus)
        {
            let source = resolve_lines(&hold_spin_v8_json(policy).to_string()).unwrap();
            let mut settings = empty_settings(17, small_ga_config());
            settings.awards = vec![AwardBounds {
                symbol_id: "A".into(),
                count: 3,
                min: Amount(1_000_000),
                max: Amount(4_000_000),
                increment: Amount(500_000),
            }];
            settings.counts = vec![
                CountBounds {
                    reel: 0,
                    symbol_id: "A".into(),
                    min: 1,
                    max: 3,
                },
                CountBounds {
                    reel: 0,
                    symbol_id: "B".into(),
                    min: 1,
                    max: 3,
                },
            ];
            let search =
                GeneticSearch::new(&source, &settings).expect("valid v8 hold & spin search");
            let state = search.run_all();
            let report = search.report(&state, None, false);
            assert!(report.holdout_verified);
            assert!(!report.ranked.is_empty());
        }
    }
}

#[test]
fn v8_explicit_inherited_from_base_propagates_only_inherited_and_never_clobbers_equal_override() {
    // Construct a v8 Free Spins draft where `free-spins` initially has the exact same
    // strips and awards as `base` (so canonical bytes elide both overrides).
    let doc = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "equal-override-v8",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": classic_line_win_rules(),
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "S"],
                "strips": [
                    ["A", "B", "S", "A", "B"],
                    ["B", "A", "S", "B", "A"],
                    ["A", "S", "B", "A", "B"],
                    ["B", "A", "B", "S", "A"],
                    ["A", "B", "A", "S", "B"]
                ],
                "lines": [{ "id": "middle", "rows": [1, 1, 1, 1, 1] }],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["1"], "quantize": "exact" }
                ]
            },
            {
                "id": "free-spins",
                "parent": "base"
            }
        ],
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "S",
                "from": ["base"],
                "entryThreshold": 3,
                "timing": "initial"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 5,
                "retriggerThreshold": 3,
                "retriggerSpins": 3,
                "multiplier": {
                    "initial": 2,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    });
    let source = resolve_lines(&doc.to_string()).unwrap();

    // Case A: awards is explicitly overridden (even though currently equal to base!),
    // while source is explicitly inherited.
    let mut settings_a = empty_settings(21, small_ga_config());
    settings_a.awards = vec![AwardBounds {
        symbol_id: "A".into(),
        count: 3,
        min: Amount(1_000_000),
        max: Amount(5_000_000),
        increment: Amount(1_000_000),
    }];
    settings_a.counts = vec![
        CountBounds {
            reel: 0,
            symbol_id: "A".into(),
            min: 1,
            max: 3,
        },
        CountBounds {
            reel: 0,
            symbol_id: "B".into(),
            min: 1,
            max: 3,
        },
    ];
    settings_a.inherited_from_base.insert(
        "free-spins".into(),
        ModeInheritanceFlags {
            source: Some(true),
            awards: Some(false),
            lines: Some(true),
            win_rules: Some(true),
            grid_effects: Some(true),
        },
    );
    let space_a = GeneSpace::new(&source, &settings_a).expect("valid space A");
    let mut genome_a = space_a.baseline_genome();
    genome_a.awards[0] = Amount(4_000_000);
    genome_a.reel_counts[0] = vec![3, 1];
    let (mutated_a, _) = space_a.snapshot_for(&genome_a).unwrap();
    let comp_a = mutated_a.composed().unwrap();
    let fs_a = comp_a.mode("free-spins").unwrap();
    assert_eq!(comp_a.base.awards[0].amount, Amount(4_000_000));
    assert_eq!(
        fs_a.awards[0].amount,
        Amount(2_000_000),
        "explicit awards=false override must never be clobbered by base award mutation"
    );
    assert_eq!(
        fs_a.source, comp_a.base.source,
        "explicit source=true must propagate base strip mutations into feature mode"
    );

    // Case B: awards is inherited, source is explicitly overridden (even though equal to base!).
    let mut settings_b = settings_a.clone();
    settings_b.inherited_from_base.insert(
        "free-spins".into(),
        ModeInheritanceFlags {
            source: Some(false),
            awards: Some(true),
            lines: Some(true),
            win_rules: Some(true),
            grid_effects: Some(true),
        },
    );
    let space_b = GeneSpace::new(&source, &settings_b).expect("valid space B");
    let (mutated_b, _) = space_b.snapshot_for(&genome_a).unwrap();
    let comp_b = mutated_b.composed().unwrap();
    let fs_b = comp_b.mode("free-spins").unwrap();
    assert_eq!(
        fs_b.awards[0].amount,
        Amount(4_000_000),
        "explicit awards=true must propagate base award mutations"
    );
    assert_eq!(
        fs_b.source,
        source.composed().unwrap().base.source,
        "explicit source=false override must never be clobbered by base strip mutation"
    );
    assert_ne!(fs_b.source, comp_b.base.source);

    // Case C: contradictory inheritedFromBase (claiming source: true when feature already differs).
    let divergent = resolve_lines(&pocket_v8_json(false, None).to_string()).unwrap();
    let mut bad_inh = empty_settings(22, small_ga_config());
    bad_inh.inherited_from_base.insert(
        "free-spins".into(),
        ModeInheritanceFlags {
            source: Some(true),
            awards: Some(true),
            lines: Some(true),
            win_rules: Some(true),
            grid_effects: Some(true),
        },
    );
    assert!(GeneSpace::new(&divergent, &bad_inh).is_none());

    // Case D: unknown modeId in inheritedFromBase is rejected.
    let mut unknown_mode = empty_settings(23, small_ga_config());
    unknown_mode
        .inherited_from_base
        .insert("nonexistent".into(), ModeInheritanceFlags::all_inherited());
    assert!(GeneSpace::new(&source, &unknown_mode).is_none());
}

#[test]
fn v8_canonical_elision_and_math_hash_parity_when_evolved_override_matches_base() {
    // Base has [["A", 2], ["B", 4], ["S", 2]] -> normalized [("A", 1), ("B", 2), ("S", 1)].
    // Feature starts overridden as [["A", 4], ["B", 2], ["S", 2]] -> normalized [("A", 2), ("B", 1), ("S", 1)].
    let source = resolve_lines(&pocket_v8_json(false, None).to_string()).unwrap();
    let mut settings = empty_settings(31, small_ga_config());
    settings.awards = vec![AwardBounds {
        symbol_id: "A".into(),
        count: 3,
        min: Amount(1_000_000),
        max: Amount(5_000_000),
        increment: Amount(1_000_000),
    }];
    settings.feature_weights = Some(WeightGeneSpec {
        baseline: vec![("A".into(), 4), ("B".into(), 2), ("S".into(), 2)],
        bounds: vec![
            WeightBounds {
                symbol_id: "A".into(),
                min: 1,
                max: 8,
            },
            WeightBounds {
                symbol_id: "B".into(),
                min: 1,
                max: 8,
            },
        ],
    });
    settings.inherited_from_base.insert(
        "free-spins".into(),
        ModeInheritanceFlags {
            source: Some(false),
            awards: Some(true),
            lines: Some(true),
            win_rules: Some(true),
            grid_effects: Some(true),
        },
    );

    let space = GeneSpace::new(&source, &settings).expect("valid pocket v8 space");
    let mut genome = space.baseline_genome();
    // Evolve feature_weights to [("A", 2), ("B", 4), ("S", 2)] which normalizes to
    // [("A", 1), ("B", 2), ("S", 1)] — identical to base!
    genome.awards[0] = Amount(3_000_000);
    genome.feature_weights = vec![2, 4];
    let (evolved, edits) = space
        .snapshot_for(&genome)
        .expect("evolved equal-to-base override must canonically elide cleanly");
    assert_eq!(edits.awards.len(), 1);
    assert_eq!(edits.feature_weights.len(), 2);

    // Verify canonical bytes elide `source` from feature_overrides and reopen cleanly.
    let canonical_json: Value = serde_json::from_slice(evolved.canonical_math()).unwrap();
    let feature_overrides = canonical_json[6].as_array().unwrap();
    assert_eq!(feature_overrides.len(), 1);
    assert_eq!(feature_overrides[0][0], "free-spins");
    assert_eq!(
        feature_overrides[0][1],
        json!({}),
        "equal-to-base evolved source must be elided from canonical sparse override"
    );
    let reopened = read_canonical_lines(evolved.canonical_math()).unwrap();
    assert_eq!(reopened.math_hash(), evolved.math_hash());

    // Build the exact same mutated authoring JSON directly and verify byte-identical mathHash!
    let mut expected_doc = pocket_v8_json(true, None);
    expected_doc["modes"][0]["awards"][0]["amount"] = json!(["3"]);
    let expected = resolve_lines(&expected_doc.to_string()).unwrap();
    assert_eq!(evolved.canonical_math(), expected.canonical_math());
    assert_eq!(evolved.math_hash(), expected.math_hash());
    assert_eq!(
        evolved.math_hash(),
        "7142734bba3799eb73ecd842661b6640f0148f05eee64872ace3610d8fe811ca",
        "pinned v8 evolved elided-override mathHash must match Studio resolveLines byte-for-byte"
    );
}

#[test]
fn v8_step_limit_unclassified_attempt_rejected_as_incomplete_natural_evidence() {
    // 100% trigger in base and 100% retrigger in free-spins guarantees StepLimit at MAX_STEPS_V8.
    let doc = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "infinite-retrigger-v8",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": classic_line_win_rules(),
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "S"],
                "strips": [["S"], ["S"], ["S"], ["S"], ["S"]],
                "lines": [{ "id": "middle", "rows": [1, 1, 1, 1, 1] }],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["1"], "quantize": "exact" },
                    { "symbolId": "S", "count": 3, "amount": ["1"], "quantize": "exact" }
                ]
            },
            {
                "id": "free-spins",
                "parent": "base"
            }
        ],
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "S",
                "from": ["base"],
                "entryThreshold": 3,
                "timing": "initial"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 10,
                "retriggerThreshold": 1,
                "retriggerSpins": 10,
                "multiplier": {
                    "initial": 1,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    });
    let source = resolve_lines(&doc.to_string()).unwrap();
    assert_eq!(source.default_step_limit(), MAX_STEPS_V8);

    // Direct fast_outcome hits StepLimit under CappedContinuation/HardStop with high cap.
    let seed = derive_seeds(b"v8-step-limit", [9; 32], 1)[0];
    let err = composed::fast_outcome(&source, seed, Amount(u64::MAX)).unwrap_err();
    assert_eq!(err, RoundError::StepLimit);

    let (metrics, _, _) =
        measure_seeds_fast(&source, &[seed], Amount(u64::MAX)).expect("measures unclassified");
    assert_eq!(metrics.unclassified, 1);
    assert_eq!(metrics.eligible_rounds, Some(0));

    let mut settings = empty_settings(41, small_ga_config());
    settings.cap = Amount(u64::MAX);
    settings.awards = vec![AwardBounds {
        symbol_id: "S".into(),
        count: 3,
        min: Amount(500_000),
        max: Amount(2_000_000),
        increment: Amount(500_000),
    }];
    let search = GeneticSearch::new(&source, &settings).unwrap();
    let state = search.run_all();
    let report = search.report(&state, None, false);
    assert!(
        report.ranked.is_empty(),
        "StepLimit candidates must never be admitted into ranked"
    );
    assert!(
        report
            .rejections
            .get(&Rejection::IncompleteNaturalEvidence)
            .copied()
            .unwrap_or(0)
            > 0
    );
    assert!(
        report.generations.iter().all(|g| g.best_metrics.is_none()),
        "StepLimit candidates must never appear as generation bestMetrics"
    );
}

#[test]
fn v8_until_target_confirmation_funnel_and_checkpoint_round_trip() {
    let source = resolve_lines(&pocket_v8_json(false, None).to_string()).unwrap();
    let mut settings = empty_settings(
        51,
        GeneticConfig {
            preset: GeneticPreset::UntilTarget,
            generations: 8,
            population_size: 8,
            training_rounds: 64,
            holdout_rounds: 256,
            holdout_top_k: 4,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: Some(TargetStopConfig {
                rtp_tolerance_ppm: Some(50_000),
                hit_tolerance_ppm: None,
                confirm_rounds: Some(32_000),
            }),
        },
    );
    settings.awards = vec![
        AwardBounds {
            symbol_id: "A".into(),
            count: 3,
            min: Amount(1_000_000),
            max: Amount(5_000_000),
            increment: Amount(500_000),
        },
        AwardBounds {
            symbol_id: "B".into(),
            count: 3,
            min: Amount(500_000),
            max: Amount(3_000_000),
            increment: Amount(500_000),
        },
    ];
    settings.base_weights = Some(WeightGeneSpec {
        baseline: vec![("A".into(), 2), ("B".into(), 4), ("S".into(), 2)],
        bounds: vec![WeightBounds {
            symbol_id: "A".into(),
            min: 1,
            max: 10,
        }],
    });

    let search = GeneticSearch::new(&source, &settings).unwrap();
    let state_a = search.run_all();
    assert_eq!(state_a.version, CHECKPOINT_VERSION);

    // Checkpoint JSON round-trip across every step must be byte-identical to uninterrupted run.
    let mut state_b = search.initial_checkpoint();
    assert_eq!(state_b.version, CHECKPOINT_VERSION);
    while search.step(&mut state_b) {
        let bytes = serde_json::to_vec(&state_b).unwrap();
        assert!(bytes.len() < 7 * 1024 * 1024);
        let parsed: GeneticCheckpoint = serde_json::from_slice(&bytes).unwrap();
        assert!(parsed.is_compatible(parsed.completed_steps, source.math_hash()));
        state_b = parsed;
    }
    assert_eq!(state_a, state_b);

    let report = search.report(&state_b, None, false);
    assert!(matches!(
        report.stop_reason,
        StopReason::TargetReached | StopReason::SafetyLimit
    ));
    assert!(report.holdout_verified);
    assert!(!report.ranked.is_empty());

    // Early graceful finalize also succeeds cleanly on v8.
    let mut state_early = search.initial_checkpoint();
    assert!(search.step(&mut state_early));
    assert!(search.finalize_early(&mut state_early, StopReason::UserStopped));
    let early_report = search.report(&state_early, None, false);
    assert!(matches!(
        early_report.stop_reason,
        StopReason::UserStopped | StopReason::TargetReached
    ));
    assert!(early_report.holdout_verified);
}

#[test]
fn v8_non_5x3_dimensions_optimize_with_counts_arrangements_and_rule_awards() {
    let doc = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "six-by-four-v8",
        "modeId": "base",
        "dimensions": { "reels": 6, "rows": 4 },
        "winRules": ways_win_rules(
            "A",
            json!([
                { "count": 3, "amount": "500000" },
                { "count": 6, "amount": "4000000" }
            ]),
        ),
        "modes": [{
            "id": "base",
            "symbols": ["A", "B", "C"],
            "strips": [
                ["A", "B", "C", "A", "B", "C"],
                ["B", "A", "C", "B", "A", "C"],
                ["C", "A", "B", "C", "A", "B"],
                ["A", "C", "B", "A", "C", "B"],
                ["B", "C", "A", "B", "C", "A"],
                ["C", "B", "A", "C", "B", "A"]
            ],
            "lines": [],
            "awards": []
        }]
    });
    let source = resolve_lines(&doc.to_string()).unwrap();
    let mut settings = empty_settings(61, small_ga_config());
    settings.counts = vec![
        CountBounds {
            reel: 5,
            symbol_id: "A".into(),
            min: 1,
            max: 3,
        },
        CountBounds {
            reel: 5,
            symbol_id: "B".into(),
            min: 1,
            max: 3,
        },
    ];
    settings.strip_arrangements = vec![StripArrangementBounds {
        reel: 0,
        min_length: 6,
        max_length: 8,
        limits: vec![ArrangementLimit {
            symbol_id: "A".into(),
            min_separation: 0,
            max_stack: 2,
            max_visible: 4,
        }],
        fill_symbols: vec!["A".into(), "B".into(), "C".into()],
    }];
    settings.rule_awards = vec![RuleAwardBounds {
        rule_id: "ways-a".into(),
        count: 3,
        min: Amount(250_000),
        max: Amount(1_500_000),
        increment: Amount(250_000),
    }];
    let search = GeneticSearch::new(&source, &settings).expect("6x4 v8 search");
    let state = search.run_all();
    let report = search.report(&state, None, false);
    assert!(report.holdout_verified);
    assert!(!report.ranked.is_empty());
    for cand in &report.ranked {
        let (rebuilt, _) = search.snapshot_for(&cand.genome).unwrap();
        assert_eq!(rebuilt.math_hash(), cand.snapshot_hash);
        assert_eq!(rebuilt.composed().unwrap().dimensions.reels, 6);
        assert_eq!(rebuilt.composed().unwrap().dimensions.rows, 4);
    }
}

#[test]
fn v8_award_order_and_stale_checkpoint_compatibility_checks() {
    let source = resolve_lines(&orchard_v8_json(None).to_string()).unwrap();
    let mut settings = empty_settings(71, small_ga_config());
    settings.awards = vec![
        AwardBounds {
            symbol_id: "cherry".into(),
            count: 3,
            min: Amount(500_000),
            max: Amount(3_000_000),
            increment: Amount(500_000),
        },
        AwardBounds {
            symbol_id: "bell".into(),
            count: 3,
            min: Amount(1_000_000),
            max: Amount(5_000_000),
            increment: Amount(500_000),
        },
    ];
    settings.award_order = vec![[
        AwardKey {
            symbol_id: "cherry".into(),
            count: 3,
        },
        AwardKey {
            symbol_id: "bell".into(),
            count: 3,
        },
    ]];
    let search = GeneticSearch::new(&source, &settings).unwrap();
    let mut state = search.initial_checkpoint();
    assert!(state.is_compatible(0, source.math_hash()));
    state.version = 1;
    assert!(
        !state.is_compatible(0, source.math_hash()),
        "stale v1 checkpoints must be rejected under CHECKPOINT_VERSION = 2"
    );
}
