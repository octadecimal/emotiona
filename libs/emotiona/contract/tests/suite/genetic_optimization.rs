use std::collections::BTreeMap;

use emotiona_contract::{
    Amount,
    maximum_return::{PolicyKind, RoundAward},
    optimization::{
        ArrangementLimit, AwardBounds, AwardKey, Constraints, CountBounds, ExactLoss,
        FreeSpinsRuleBounds, GeneSpace, GeneSupport, GeneticConfig, GeneticPreset, GeneticSearch,
        GeneticSettings, GridCoinWeightBounds, GridCollectWeightsSpec, Method, Metrics,
        ModeGeneSupport, PriorityWeights, Rejection, RuleAwardBounds, RuleAwardKey,
        Search as V1Search, Settings as V1Settings, StopLock, StopReason, StripArrangementBounds,
        TargetStopConfig, U32Bounds, WeightBounds, WeightGeneSpec, derive_seeds,
        measure_seeds_fast, metrics_hit_ppm, metrics_rtp_ppm,
    },
    resolution::{ResolvedSnapshot, resolve_lines},
    round::{RoundError, Rules, play_resolved_round},
};
use serde_json::{Value, json};

const ORCHARD_FREE_SPINS_JSON: &str = include_str!("../fixtures/orchard-free-spins.json");

fn orchard_settings(seed_byte: u8, config: GeneticConfig) -> GeneticSettings {
    let source = resolve_lines(ORCHARD_FREE_SPINS_JSON).unwrap();
    let def = &source.snapshot().definition;
    let tier_rank = |sym: &str| match sym {
        "cherry" => 0,
        "lemon" => 1,
        "bell" => 2,
        "star" => 2, // exempt from cross-tier order below
        "diamond" => 3,
        "seven" => 3,
        _ => 0,
    };

    let awards: Vec<AwardBounds> = def
        .awards
        .iter()
        .map(|a| AwardBounds {
            symbol_id: a.symbol_id.clone(),
            count: a.count,
            min: Amount(500_000),
            max: Amount(10_000_000),
            increment: Amount(500_000),
        })
        .collect();

    // Cross-tier award ordering, exempting active Free Spins trigger symbol (`star`).
    let mut award_order = Vec::new();
    for (i, a) in def.awards.iter().enumerate() {
        if a.symbol_id == "star" {
            continue;
        }
        for b in &def.awards[i + 1..] {
            if b.symbol_id == "star" || a.symbol_id == b.symbol_id || a.count != b.count {
                continue;
            }
            let ra = tier_rank(&a.symbol_id);
            let rb = tier_rank(&b.symbol_id);
            if ra < rb {
                award_order.push([
                    AwardKey {
                        symbol_id: a.symbol_id.clone(),
                        count: a.count,
                    },
                    AwardKey {
                        symbol_id: b.symbol_id.clone(),
                        count: b.count,
                    },
                ]);
            } else if rb < ra {
                award_order.push([
                    AwardKey {
                        symbol_id: b.symbol_id.clone(),
                        count: b.count,
                    },
                    AwardKey {
                        symbol_id: a.symbol_id.clone(),
                        count: a.count,
                    },
                ]);
            }
        }
    }

    let mut counts = Vec::new();
    for (reel, strip) in def.strips.iter().enumerate() {
        for sym in &def.symbols {
            counts.push(CountBounds {
                reel,
                symbol_id: sym.clone(),
                min: 0,
                max: strip.len() as u32,
            });
        }
    }

    let fs_baseline = vec![
        ("bell".to_owned(), 40),
        ("cherry".to_owned(), 16),
        ("diamond".to_owned(), 16),
        ("lemon".to_owned(), 12),
        ("seven".to_owned(), 12),
        ("star".to_owned(), 4),
    ];
    let fs_bounds = fs_baseline
        .iter()
        .map(|(sym, _)| WeightBounds {
            symbol_id: sym.clone(),
            min: 0,
            max: 60,
        })
        .collect();

    GeneticSettings {
        config,
        max_seconds: Some(60),
        sample_seed: [seed_byte; 32],
        cap: Amount(10_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: Some(350_000),
        priority: PriorityWeights::prioritize_rtp(),
        awards,
        counts,
        ties: Vec::new(),
        award_order,
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: None,
        feature_weights: Some(WeightGeneSpec {
            baseline: fs_baseline,
            bounds: fs_bounds,
        }),
        strip_arrangements: Vec::new(),
        rule_awards: Vec::new(),
        rule_award_ties: Vec::new(),
        rule_award_order: Vec::new(),
        grid_refill_weights: None,
        grid_collect_weights: Vec::new(),
        free_spins_rules: None,
        mirror_feature_source: None,
        inherited_from_base: BTreeMap::new(),
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Default::default(),
    }
}

fn minimal_classic_cyclic() -> ResolvedSnapshot {
    resolve_lines(
        &json!({
            "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
            "id": "classic-cyclic", "modeId": "base",
            "modes": [{
                "id": "base", "symbols": ["A", "B"],
                "strips": [["A","B","B"], ["A","B"], ["A","B"], ["A"], ["A"]],
                "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
                "awards": [
                    {"symbolId":"A","count":3,"amount":["1"],"quantize":"exact"},
                    {"symbolId":"A","count":4,"amount":["2"],"quantize":"exact"},
                    {"symbolId":"A","count":5,"amount":["3"],"quantize":"exact"}
                ]
            }]
        })
        .to_string(),
    )
    .unwrap()
}

fn minimal_classic_independent() -> ResolvedSnapshot {
    resolve_lines(
        &json!({
            "version": 1, "evaluatorVersion": 3, "streamVersion": 1,
            "id": "classic-indep", "modeId": "base",
            "modes": [{
                "id": "base", "symbols": ["A", "B"],
                "independentWeights": [["A", 2], ["B", 4]],
                "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
                "awards": [
                    {"symbolId":"A","count":3,"amount":["2"],"quantize":"exact"},
                    {"symbolId":"A","count":5,"amount":["5"],"quantize":"exact"}
                ]
            }]
        })
        .to_string(),
    )
    .unwrap()
}

#[test]
fn gene_support_matrix_enforced_across_all_evaluators() {
    // 1. Classic Cyclic Lines
    let cyclic = minimal_classic_cyclic();
    assert_eq!(
        GeneSupport::for_snapshot(&cyclic),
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
            wager_cost: false,
            modes: BTreeMap::new(),
            blocked_reason: None,
        }
    );
    // Rejects base_weights on cyclic source.
    let mut bad_settings = GeneticSettings {
        config: GeneticConfig::quick(),
        max_seconds: None,
        sample_seed: [1; 32],
        cap: Amount(5_000_000),
        target_rtp: Some(Amount(950_000)),
        target_hit_ppm: Some(300_000),
        priority: PriorityWeights::prioritize_rtp(),
        awards: Vec::new(),
        counts: Vec::new(),
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: Some(WeightGeneSpec {
            baseline: vec![("A".into(), 1), ("B".into(), 1)],
            bounds: vec![WeightBounds {
                symbol_id: "A".into(),
                min: 1,
                max: 10,
            }],
        }),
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
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Default::default(),
    };
    assert!(GeneSpace::new(&cyclic, &bad_settings).is_none());

    // Rejects mutual exclusion: ReelCounts and StripArrangement on the same reel.
    bad_settings.base_weights = None;
    bad_settings.counts = vec![
        CountBounds {
            reel: 0,
            symbol_id: "A".into(),
            min: 0,
            max: 3,
        },
        CountBounds {
            reel: 0,
            symbol_id: "B".into(),
            min: 0,
            max: 3,
        },
    ];
    bad_settings.strip_arrangements = vec![StripArrangementBounds {
        reel: 0,
        min_length: 2,
        max_length: 4,
        limits: Vec::new(),
        fill_symbols: Vec::new(),
    }];
    assert!(GeneSpace::new(&cyclic, &bad_settings).is_none());
    // Allowed on different reels!
    bad_settings.strip_arrangements[0].reel = 1;
    assert!(GeneSpace::new(&cyclic, &bad_settings).is_some());

    // 2. Classic Independent Lines
    let indep = minimal_classic_independent();
    assert_eq!(
        GeneSupport::for_snapshot(&indep),
        GeneSupport {
            awards: true,
            reel_counts: false,
            base_weights: true,
            feature_weights: false,
            strip_arrangement: false,
            rule_awards: false,
            grid_refill_weights: false,
            grid_collect_weights: false,
            free_spins_rules: false,
            wager_cost: false,
            modes: BTreeMap::new(),
            blocked_reason: None,
        }
    );
    assert!(GeneSpace::new(&indep, &bad_settings).is_none());

    // 3. Free Spins (Orchard Free Spins: cyclic base + independent FS override)
    let orchard = resolve_lines(ORCHARD_FREE_SPINS_JSON).unwrap();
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
            wager_cost: false,
            modes: BTreeMap::from([(
                "free-spins".into(),
                ModeGeneSupport {
                    awards: true,
                    reel_counts: false,
                    weights: true,
                    strip_arrangement: false,
                    grid_refill_weights: false,
                    grid_coin_weights: false,
                    free_spins_rules: true,
                    hold_spin_rules: false,
                },
            )]),
            blocked_reason: None,
        }
    );

    // 4. Free Spins without FS weight override (inherited cyclic strips)
    let mut inherited_fs: Value = serde_json::from_str(ORCHARD_FREE_SPINS_JSON).unwrap();
    inherited_fs["modes"][1]
        .as_object_mut()
        .unwrap()
        .remove("independentWeights");
    let inherited_fs = resolve_lines(&inherited_fs.to_string()).unwrap();
    assert_eq!(
        GeneSupport::for_snapshot(&inherited_fs),
        GeneSupport {
            awards: true,
            reel_counts: true,
            base_weights: false,
            feature_weights: false,
            strip_arrangement: true,
            rule_awards: false,
            grid_refill_weights: false,
            grid_collect_weights: false,
            free_spins_rules: true,
            wager_cost: false,
            modes: BTreeMap::from([(
                "free-spins".into(),
                ModeGeneSupport {
                    awards: true,
                    reel_counts: true,
                    weights: false,
                    strip_arrangement: true,
                    grid_refill_weights: false,
                    grid_coin_weights: false,
                    free_spins_rules: true,
                    hold_spin_rules: false,
                },
            )]),
            blocked_reason: None,
        }
    );

    // 5. Win Rules (v4 cyclic)
    let win_rules = resolve_lines(
        &json!({
            "version": 1, "evaluatorVersion": 4, "streamVersion": 1,
            "id": "wr", "modeId": "base",
            "winRules": {
                "between": "sum", "stack": "highest", "wilds": [], "multipliers": [],
                "rules": [{
                    "id": "rule-1", "kind": "line", "direction": "left-to-right",
                    "minimum": 1, "priority": 0, "exclusive": false, "overlap": true,
                    "within": "highest-per-path", "symbols": [], "awards": []
                }]
            },
            "modes": [{
                "id": "base", "symbols": ["A", "B"],
                "strips": [["A","B"], ["A"], ["A"], ["A"], ["A"]],
                "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
                "awards": [{"symbolId":"A","count":3,"amount":["2"],"quantize":"exact"}]
            }]
        })
        .to_string(),
    )
    .unwrap();
    assert_eq!(
        GeneSupport::for_snapshot(&win_rules),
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
            wager_cost: false,
            modes: BTreeMap::new(),
            blocked_reason: None,
        }
    );

    // 6. Grid Effects (v7 cyclic)
    let grid_effects = resolve_lines(
        &json!({
            "version": 1, "evaluatorVersion": 7, "streamVersion": 1,
            "id": "ge", "modeId": "base",
            "winRules": {
                "between": "sum", "stack": "highest", "wilds": [], "multipliers": [],
                "rules": [{
                    "id": "rule-1", "kind": "line", "direction": "left-to-right",
                    "minimum": 1, "priority": 0, "exclusive": false, "overlap": true,
                    "within": "highest-per-path", "symbols": [], "awards": []
                }]
            },
            "gridEffects": {
                "repeat": "cascade", "limit": 2,
                "refill": [["A", 1], ["B", 1]],
                "actions": []
            },
            "modes": [{
                "id": "base", "symbols": ["A", "B"],
                "strips": [["A","B"], ["A"], ["A"], ["A"], ["A"]],
                "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
                "awards": [{"symbolId":"A","count":3,"amount":["2"],"quantize":"exact"}]
            }]
        })
        .to_string(),
    )
    .unwrap();
    assert_eq!(
        GeneSupport::for_snapshot(&grid_effects),
        GeneSupport {
            awards: true,
            reel_counts: true,
            base_weights: false,
            feature_weights: false,
            strip_arrangement: true,
            rule_awards: false,
            grid_refill_weights: true,
            grid_collect_weights: false,
            free_spins_rules: false,
            wager_cost: false,
            modes: BTreeMap::new(),
            blocked_reason: None,
        }
    );

    // 7. All non-HardStop MaximumReturnPolicy kinds are supported in lines-optimizer-v2,
    //    while lines-optimizer-v1 continues to reject them.
    for (kind_str, expected_kind) in [
        ("capped-continuation", PolicyKind::CappedContinuation),
        ("natural-limit", PolicyKind::NaturalLimit),
        ("pool-exclusion", PolicyKind::PoolExclusion),
    ] {
        let mut mrp: Value = serde_json::from_str(ORCHARD_FREE_SPINS_JSON).unwrap();
        mrp["maximumReturnPolicy"] = json!({"version": 1, "kind": kind_str});
        let mrp = resolve_lines(&mrp.to_string()).unwrap();
        assert_eq!(mrp.maximum_return_policy().unwrap().kind, expected_kind);
        assert_eq!(
            GeneSupport::for_snapshot(&mrp),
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
                wager_cost: false,
                modes: BTreeMap::from([(
                    "free-spins".into(),
                    ModeGeneSupport {
                        awards: true,
                        reel_counts: false,
                        weights: true,
                        strip_arrangement: false,
                        grid_refill_weights: false,
                        grid_coin_weights: false,
                        free_spins_rules: true,
                        hold_spin_rules: false,
                    },
                )]),
                blocked_reason: None,
            }
        );
        let settings = orchard_settings(7, GeneticConfig::quick());
        assert!(GeneticSearch::new(&mrp, &settings).is_some());

        // Legacy lines-optimizer-v1 must still reject MaximumReturnPolicy drafts.
        let v1_settings = V1Settings {
            iterations: 8,
            max_seconds: None,
            samples: 16,
            sample_seed: [7; 32],
            cap: Amount(10_000_000),
            target_rtp: Some(Amount(960_000)),
            target_hit_ppm: None,
            awards: Vec::new(),
            counts: Vec::new(),
            ties: Vec::new(),
            award_order: Vec::new(),
            stop_locks: Vec::new(),
            count_locks: Vec::new(),
            variants: None,
            constraints: Default::default(),
        };
        assert!(V1Search::new(&mrp, &v1_settings).is_none());
    }
}

#[test]
fn inherited_free_spins_mirroring_matches_studio_math_hash_byte_for_byte() {
    // Part A: Orchard Free Spins (independent FS weights + inherited base awards).
    let source = resolve_lines(ORCHARD_FREE_SPINS_JSON).unwrap();
    let settings = orchard_settings(42, GeneticConfig::quick());
    let space = GeneSpace::new(&source, &settings).unwrap();
    let mut genome = space.baseline_genome();

    // Mutate awards (increase seven 5-of-a-kind from 3.5 -> 5.0, cherry 3-of-a-kind from 0.5 -> 1.0)
    // Mutate reel 0 counts (swap 1 cherry -> 1 star)
    // Mutate FS weights (bell 40 -> 28, star 4 -> 8)
    let def = &source.snapshot().definition;
    let mut edited_authoring: Value = serde_json::from_str(ORCHARD_FREE_SPINS_JSON).unwrap();

    // Adjust genome awards cleanly (keep monotone order valid)
    for (idx, award) in def.awards.iter().enumerate() {
        if award.symbol_id == "seven" && award.count == 5 {
            genome.awards[idx] = Amount(5_000_000);
        }
    }
    // Reel 0 symbols in sorted order: bell, cherry, diamond, lemon, seven, star
    // Baseline on reel 0: bell=2, cherry=4, diamond=1, lemon=3, seven=1, star=1
    // Change cherry 4 -> 3, star 1 -> 2
    genome.reel_counts[0] = vec![2, 3, 1, 3, 1, 2];
    // FS weights sorted: bell=40, cherry=16, diamond=16, lemon=12, seven=12, star=4
    genome.feature_weights = vec![28, 16, 16, 12, 12, 8];

    let (patched, edits) = space.snapshot_for(&genome).unwrap();
    assert!(!edits.awards.is_empty());
    assert!(!edits.counts.is_empty());
    assert!(!edits.feature_weights.is_empty());

    // Apply the exact same edits to Studio's authoring JSON and resolve via `resolve_lines`.
    for entry in edited_authoring["modes"][0]["awards"]
        .as_array_mut()
        .unwrap()
    {
        if entry["symbolId"] == "seven" && entry["count"] == 5 {
            entry["amount"] = json!(["5"]);
        }
    }
    // Use the materialized reel 0 strip (which follows the exact rightmost-unlocked rebuild algorithm)
    edited_authoring["modes"][0]["strips"][0] = json!(patched.snapshot().definition.strips[0]);
    edited_authoring["modes"][1]["independentWeights"] = json!([
        ["bell", 28],
        ["cherry", 16],
        ["diamond", 16],
        ["lemon", 12],
        ["seven", 12],
        ["star", 8]
    ]);

    let studio_resolved = resolve_lines(&edited_authoring.to_string()).unwrap();
    assert_eq!(patched.math_hash(), studio_resolved.math_hash());
    assert_eq!(patched.canonical_math(), studio_resolved.canonical_math());

    // Part B: Free Spins WITHOUT feature weight override (inherits BOTH base awards AND base strips).
    let mut inherited_json: Value = serde_json::from_str(ORCHARD_FREE_SPINS_JSON).unwrap();
    inherited_json["modes"][1]
        .as_object_mut()
        .unwrap()
        .remove("independentWeights");
    let inherited_source = resolve_lines(&inherited_json.to_string()).unwrap();
    let mut inherited_settings = orchard_settings(42, GeneticConfig::quick());
    inherited_settings.feature_weights = None;
    let inherited_space = GeneSpace::new(&inherited_source, &inherited_settings).unwrap();
    let mut inh_genome = inherited_space.baseline_genome();
    for (idx, award) in inherited_source
        .snapshot()
        .definition
        .awards
        .iter()
        .enumerate()
    {
        if award.symbol_id == "seven" && award.count == 5 {
            inh_genome.awards[idx] = Amount(4_500_000);
        }
    }
    inh_genome.reel_counts[0] = vec![2, 3, 1, 3, 1, 2];

    let (inh_patched, _) = inherited_space.snapshot_for(&inh_genome).unwrap();
    for entry in inherited_json["modes"][0]["awards"].as_array_mut().unwrap() {
        if entry["symbolId"] == "seven" && entry["count"] == 5 {
            entry["amount"] = json!(["4.5"]);
        }
    }
    inherited_json["modes"][0]["strips"][0] = json!(inh_patched.snapshot().definition.strips[0]);
    let studio_inherited = resolve_lines(&inherited_json.to_string()).unwrap();
    assert_eq!(inh_patched.math_hash(), studio_inherited.math_hash());
    assert_eq!(
        inh_patched.canonical_math(),
        studio_inherited.canonical_math()
    );
}

#[test]
fn fast_payout_matches_play_resolved_round_on_orchard_free_spins() {
    let source = resolve_lines(ORCHARD_FREE_SPINS_JSON).unwrap();
    let seeds = derive_seeds(b"parity-check-v2", [9; 32], 500);
    let cap = Amount(10_000_000);

    let (fast_metrics, _conf, fast_payouts) = measure_seeds_fast(&source, &seeds, cap).unwrap();
    let mut ref_total = 0_u128;
    let mut ref_hits = 0_u32;
    let mut ref_payouts = std::collections::BTreeSet::new();
    for &seed in &seeds {
        let round = play_resolved_round(
            &source,
            seed,
            Rules {
                cap: Some(cap),
                ..Rules::default()
            },
        )
        .unwrap();
        let payout = round.allocation_payout().unwrap();
        ref_total += u128::from(payout.0);
        ref_hits += u32::from(payout.0 != 0);
        ref_payouts.insert(RoundAward::from(payout));
    }

    assert_eq!(fast_metrics.rounds, 500);
    assert_eq!(fast_metrics.total_units, ref_total);
    assert_eq!(fast_metrics.hits, ref_hits);
    assert_eq!(fast_metrics.distinct_payouts, ref_payouts.len());
    assert_eq!(fast_payouts, ref_payouts);
}

#[test]
fn exact_loss_matches_fit_ranking_rational_math() {
    // 100 rounds, 91.00% RTP (91_000_000 total units), 30% hit rate (30 hits), 8 distinct payouts,
    // 2 edits out of 10 eligible, target RTP 96.00% (gap = 5pp -> loss = 1), target hit 35.0% (gap = 5pp -> loss = 1).
    // edits loss = 2/10 = 1/5; diversity loss = (16 - 8)/16 = 1/2.
    // Prioritize RTP weights: rtp=85, hit=25, edits=10, diversity=10 (total=130).
    // Weighted = (85*1 + 25*1 + 10*(1/5) + 10*(1/2)) / 130 = (85 + 25 + 2 + 5) / 130 = 117 / 130 = 9 / 10!
    let metrics = Metrics::basic(100, 30, 91_000_000, 8);
    let loss = ExactLoss::compute(
        &metrics,
        2,
        10,
        Some(Amount(960_000)),
        Some(350_000),
        PriorityWeights::prioritize_rtp(),
    );
    assert_eq!(loss, ExactLoss::new(9, 10));
    assert_eq!(loss.to_ppm(), 900_000);

    // Without target RTP, active total = 25 + 10 + 10 = 45.
    // Weighted = (25*1 + 2 + 5) / 45 = 32 / 45.
    let no_rtp = ExactLoss::compute(
        &metrics,
        2,
        10,
        None,
        Some(350_000),
        PriorityWeights::prioritize_rtp(),
    );
    assert_eq!(no_rtp, ExactLoss::new(32, 45));

    // Breakthrough check (>= 2% improvement).
    assert!(ExactLoss::is_breakthrough(
        ExactLoss::new(100, 100),
        ExactLoss::new(98, 100)
    ));
    assert!(!ExactLoss::is_breakthrough(
        ExactLoss::new(100, 100),
        ExactLoss::new(99, 100)
    ));
}

#[test]
fn snapshot_hash_deduplication_keeps_fewest_edits_for_gcd_equivalent_weights() {
    let source = minimal_classic_independent();
    let settings = GeneticSettings {
        config: GeneticConfig {
            preset: GeneticPreset::Custom,
            generations: 4,
            population_size: 16,
            training_rounds: 64,
            holdout_rounds: 256,
            holdout_top_k: 4,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: None,
        },
        max_seconds: None,
        sample_seed: [3; 32],
        cap: Amount(5_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: Some(300_000),
        priority: PriorityWeights::prioritize_edits(),
        awards: Vec::new(),
        counts: Vec::new(),
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: Some(WeightGeneSpec {
            baseline: vec![("A".into(), 2), ("B".into(), 4)],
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
        }),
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
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Default::default(),
    };
    let search = GeneticSearch::new(&source, &settings).unwrap();

    // Verify GCD-equivalent raw weights produce the exact same snapshot_hash.
    let g_base = search.space().baseline_genome(); // [2, 4] -> 0 edits
    let mut g_scaled = g_base.clone();
    g_scaled.base_weights = vec![4, 8]; // 2 edits, same normalized [1, 2]
    let (s_base, e_base) = search.snapshot_for(&g_base).unwrap();
    let (s_scaled, e_scaled) = search.snapshot_for(&g_scaled).unwrap();
    assert_eq!(s_base.math_hash(), s_scaled.math_hash());
    assert_eq!(e_base.len(), 0);
    assert_eq!(e_scaled.len(), 2);

    // Run GA and verify unique snapshot hashes in ranked output & baseline has 0 edits.
    let state = search.run_all();
    let report = search.report(&state, None, false);
    let mut seen = BTreeMap::new();
    for c in &report.ranked {
        assert!(
            seen.insert(c.snapshot_hash.clone(), c.edit_count).is_none(),
            "duplicate snapshot_hash in ranked output"
        );
    }
    if let Some(&edits) = seen.get(source.math_hash()) {
        assert_eq!(edits, 0);
    }
}

#[test]
fn deterministic_across_batch_and_checkpoint_boundaries() {
    let source = resolve_lines(ORCHARD_FREE_SPINS_JSON).unwrap();
    let config = GeneticConfig {
        preset: GeneticPreset::Custom,
        generations: 4,
        population_size: 8,
        training_rounds: 64,
        holdout_rounds: 256,
        holdout_top_k: 4,
        elitism_count: None,
        tournament_size: None,
        crossover_rate_ppm: None,
        mutation_rate_ppm: None,
        target_stop: None,
    };
    let settings = orchard_settings(17, config);
    let search = GeneticSearch::new(&source, &settings).unwrap();
    assert_eq!(search.total_steps(), 4 + 1 + 1);

    // Run A: uninterrupted.
    let state_a = search.run_all();
    let report_a = search.report(&state_a, Some("deadbeef".into()), false);

    // Run B: checkpoint & deserialize every single step.
    let mut state_b = search.initial_checkpoint();
    while search.step(&mut state_b) {
        let bytes = serde_json::to_vec(&state_b).unwrap();
        state_b = serde_json::from_slice(&bytes).unwrap();
    }
    let report_b = search.report(&state_b, Some("deadbeef".into()), false);

    // Run C: checkpoint every 2 steps (matching OPTIMIZER_V2_BATCH = 2).
    let mut state_c = search.initial_checkpoint();
    loop {
        let mut progressed = false;
        for _ in 0..2 {
            if search.step(&mut state_c) {
                progressed = true;
            }
        }
        if !progressed {
            break;
        }
        let bytes = serde_json::to_vec(&state_c).unwrap();
        state_c = serde_json::from_slice(&bytes).unwrap();
    }
    let report_c = search.report(&state_c, Some("deadbeef".into()), false);

    assert_eq!(
        serde_json::to_vec(&state_a).unwrap(),
        serde_json::to_vec(&state_b).unwrap()
    );
    assert_eq!(
        serde_json::to_vec(&state_a).unwrap(),
        serde_json::to_vec(&state_c).unwrap()
    );
    assert_eq!(
        serde_json::to_vec(&report_a).unwrap(),
        serde_json::to_vec(&report_b).unwrap()
    );
    assert_eq!(
        serde_json::to_vec(&report_a).unwrap(),
        serde_json::to_vec(&report_c).unwrap()
    );

    // Every ranked candidate must reconstruct to its exact snapshot_hash via snapshot_for(&genome).
    assert!(report_a.holdout_verified);
    assert!(!report_a.ranked.is_empty());
    for candidate in &report_a.ranked {
        let (rebuilt, edits) = search.snapshot_for(&candidate.genome).unwrap();
        assert_eq!(rebuilt.math_hash(), candidate.snapshot_hash);
        assert_eq!(edits, candidate.edits);
        assert_eq!(edits.len() as u32, candidate.edit_count);
    }
}

#[test]
fn exact_enumeration_and_strip_arrangement_work_cleanly() {
    // Small classic cyclic draft uses exact enumeration and skips holdout.
    let source = minimal_classic_cyclic();
    let settings = GeneticSettings {
        config: GeneticConfig {
            preset: GeneticPreset::Custom,
            generations: 4,
            population_size: 8,
            training_rounds: 64,
            holdout_rounds: 256,
            holdout_top_k: 4,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: None,
        },
        max_seconds: None,
        sample_seed: [5; 32],
        cap: Amount(5_000_000),
        target_rtp: Some(Amount(950_000)),
        target_hit_ppm: Some(400_000),
        priority: PriorityWeights::prioritize_rtp(),
        awards: vec![
            AwardBounds {
                symbol_id: "A".into(),
                count: 3,
                min: Amount(500_000),
                max: Amount(3_000_000),
                increment: Amount(500_000),
            },
            AwardBounds {
                symbol_id: "A".into(),
                count: 4,
                min: Amount(1_000_000),
                max: Amount(4_000_000),
                increment: Amount(500_000),
            },
            AwardBounds {
                symbol_id: "A".into(),
                count: 5,
                min: Amount(1_500_000),
                max: Amount(5_000_000),
                increment: Amount(500_000),
            },
        ],
        counts: vec![
            CountBounds {
                reel: 0,
                symbol_id: "A".into(),
                min: 0,
                max: 3,
            },
            CountBounds {
                reel: 0,
                symbol_id: "B".into(),
                min: 0,
                max: 3,
            },
        ],
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: vec![StopLock { reel: 0, stop: 0 }],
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
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Default::default(),
    };
    let search = GeneticSearch::new(&source, &settings).unwrap();
    assert_eq!(search.method(), Method::Exact);
    assert_eq!(search.holdout_steps(), 0);
    assert_eq!(search.holdout_rounds(), 0);
    assert_eq!(search.total_steps(), 5);
    let state = search.run_all();
    let report = search.report(&state, None, false);
    assert!(!report.holdout_verified);
    assert_eq!(report.method, Method::Exact);
    assert!(!report.ranked.is_empty());
    // Stop lock (reel 0, stop 0 == "A") must be preserved on every candidate.
    for candidate in &report.ranked {
        let (rebuilt, _) = search.snapshot_for(&candidate.genome).unwrap();
        assert_eq!(rebuilt.snapshot().definition.strips[0][0], "A");
    }

    // StripArrangement respects limits and stop locks.
    let mut arr_settings = settings;
    arr_settings.counts.clear();
    arr_settings.strip_arrangements = vec![StripArrangementBounds {
        reel: 0,
        min_length: 3,
        max_length: 4,
        limits: vec![ArrangementLimit {
            symbol_id: "A".into(),
            min_separation: 0,
            max_stack: 1,
            max_visible: 3,
        }],
        fill_symbols: vec!["B".into()],
    }];
    let arr_search = GeneticSearch::new(&source, &arr_settings).unwrap();
    let arr_state = arr_search.run_all();
    let arr_report = arr_search.report(&arr_state, None, false);
    for candidate in &arr_report.ranked {
        let (rebuilt, _) = arr_search.snapshot_for(&candidate.genome).unwrap();
        let strip0 = &rebuilt.snapshot().definition.strips[0];
        assert!((3..=4).contains(&strip0.len()));
        assert_eq!(strip0[0], "A");
    }
}

#[test]
fn orchard_free_spins_ga_beats_baseline_on_independent_held_out_seeds() {
    let source = resolve_lines(ORCHARD_FREE_SPINS_JSON).unwrap();
    // Standard preset (24 gens × 24 pop, 512 training rounds, 16,384 holdout rounds)
    // with the deterministic Orchard Free Spins tour seed.
    let mut settings = orchard_settings(0, GeneticConfig::standard());
    settings.sample_seed = [
        0x4f, 0x72, 0x63, 0x68, 0x61, 0x72, 0x64, 0x46, 0x72, 0x65, 0x65, 0x53, 0x70, 0x69, 0x6e,
        0x73, 0x54, 0x6f, 0x75, 0x72, 0x56, 0x31, 0x00, 0x01, 0, 0, 0, 0, 0, 0, 0, 0,
    ];
    let search = GeneticSearch::new(&source, &settings).unwrap();
    assert_eq!(search.method(), Method::Sampled);
    assert_eq!(search.holdout_steps(), 1);
    assert_eq!(search.holdout_rounds(), 16_384);

    let state = search.run_all();
    let report = search.report(&state, None, false);

    assert!(report.holdout_verified);
    assert_eq!(report.generations.len(), 25); // Gen 0..=24
    assert!(!report.ranked.is_empty());

    let champion = &report.ranked[0];
    let baseline_holdout = report
        .baseline_metrics
        .as_ref()
        .expect("baseline holdout metrics");
    let baseline_holdout_loss = ExactLoss::compute(
        baseline_holdout,
        0,
        report.eligible_edits,
        settings.target_rtp,
        settings.target_hit_ppm,
        settings.priority,
    );
    let champ_holdout = champion
        .holdout_metrics
        .as_ref()
        .expect("champion holdout metrics");
    let champ_conf = champion
        .holdout_confidence
        .expect("champion holdout confidence");
    let champ_rtp_ppm = metrics_rtp_ppm(champ_holdout);
    let champ_hit_ppm = metrics_hit_ppm(champ_holdout);
    assert!(champ_conf.rtp_low_ppm <= champ_rtp_ppm && champ_rtp_ppm <= champ_conf.rtp_high_ppm);
    assert!(champ_conf.hit_low_ppm <= champ_hit_ppm && champ_hit_ppm <= champ_conf.hit_high_ppm);

    // Champion strictly beats baseline on the holdout bank.
    assert!(
        champion.effective_loss() < baseline_holdout_loss,
        "expected champion holdout loss {:?} < baseline {:?}",
        champion.effective_loss(),
        baseline_holdout_loss
    );

    // Reconstruct champion via snapshot_for(&genome) and evaluate BOTH baseline and champion
    // on a completely unseen 16,384-round independent verification bank!
    let (champ_snapshot, _) = search.snapshot_for(&champion.genome).unwrap();
    assert_eq!(champ_snapshot.math_hash(), champion.snapshot_hash);

    let unseen_seeds = derive_seeds(b"emotiona-acceptance-unseen-v2", [0x99; 32], 16_384);
    let (base_unseen, _, _) = measure_seeds_fast(&source, &unseen_seeds, settings.cap).unwrap();
    let (champ_unseen, _, _) =
        measure_seeds_fast(&champ_snapshot, &unseen_seeds, settings.cap).unwrap();

    let base_unseen_loss = ExactLoss::compute(
        &base_unseen,
        0,
        report.eligible_edits,
        settings.target_rtp,
        settings.target_hit_ppm,
        settings.priority,
    );
    let champ_unseen_loss = ExactLoss::compute(
        &champ_unseen,
        champion.edit_count as usize,
        report.eligible_edits,
        settings.target_rtp,
        settings.target_hit_ppm,
        settings.priority,
    );

    assert!(
        champ_unseen_loss < base_unseen_loss,
        "expected champion unseen loss {:?} (RTP={}ppm, hit={}ppm) < baseline {:?} (RTP={}ppm, hit={}ppm)",
        champ_unseen_loss,
        metrics_rtp_ppm(&champ_unseen),
        metrics_hit_ppm(&champ_unseen),
        base_unseen_loss,
        metrics_rtp_ppm(&base_unseen),
        metrics_hit_ppm(&base_unseen),
    );
}

#[test]
fn maximum_return_policy_canonical_patching_matches_studio_math_hash() {
    for kind in ["capped-continuation", "natural-limit", "pool-exclusion"] {
        // 1. Orchard Free Spins with award + reel count + feature weight edits
        let mut authoring: Value = serde_json::from_str(ORCHARD_FREE_SPINS_JSON).unwrap();
        authoring["maximumReturnPolicy"] = json!({"version": 1, "kind": kind});
        let source = resolve_lines(&authoring.to_string()).unwrap();
        let settings = orchard_settings(11, GeneticConfig::quick());
        let space = GeneSpace::new(&source, &settings).unwrap();
        let mut genome = space.baseline_genome();

        for (idx, award) in source.snapshot().definition.awards.iter().enumerate() {
            if award.symbol_id == "seven" && award.count == 5 {
                genome.awards[idx] = Amount(5_000_000);
            }
        }
        genome.reel_counts[0] = vec![2, 3, 1, 3, 1, 2];
        genome.feature_weights = vec![28, 16, 16, 12, 12, 8];

        let (patched, edits) = space.snapshot_for(&genome).unwrap();
        assert_eq!(
            patched.maximum_return_policy(),
            source.maximum_return_policy()
        );
        assert!(!edits.awards.is_empty());
        assert!(!edits.counts.is_empty());
        assert!(!edits.feature_weights.is_empty());

        for entry in authoring["modes"][0]["awards"].as_array_mut().unwrap() {
            if entry["symbolId"] == "seven" && entry["count"] == 5 {
                entry["amount"] = json!(["5"]);
            }
        }
        authoring["modes"][0]["strips"][0] = json!(patched.snapshot().definition.strips[0]);
        authoring["modes"][1]["independentWeights"] = json!([
            ["bell", 28],
            ["cherry", 16],
            ["diamond", 16],
            ["lemon", 12],
            ["seven", 12],
            ["star", 8]
        ]);
        let studio = resolve_lines(&authoring.to_string()).unwrap();
        assert_eq!(patched.math_hash(), studio.math_hash());
        assert_eq!(patched.canonical_math(), studio.canonical_math());

        // 2. Classic cyclic draft with award + reel count edits
        let mut classic = json!({
            "version": 1,
            "id": "classic-mrp",
            "modeId": "base",
            "evaluatorVersion": 1,
            "streamVersion": 1,
            "maximumReturnPolicy": {"version": 1, "kind": kind},
            "modes": [{
                "id": "base",
                "symbols": ["A", "B"],
                "strips": [["A","B","B"], ["A","B"], ["A","B"], ["A","B"], ["A","B"]],
                "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
                "awards": [
                    {"symbolId":"A","count":3,"amount":["1.5"],"quantize":"exact"},
                    {"symbolId":"A","count":4,"amount":["2.5"],"quantize":"exact"},
                    {"symbolId":"A","count":5,"amount":["4"],"quantize":"exact"}
                ]
            }]
        });
        let classic_source = resolve_lines(&classic.to_string()).unwrap();
        let classic_settings = GeneticSettings {
            config: GeneticConfig::quick(),
            max_seconds: None,
            sample_seed: [1; 32],
            cap: Amount(3_000_000),
            target_rtp: Some(Amount(960_000)),
            target_hit_ppm: None,
            priority: PriorityWeights::prioritize_rtp(),
            awards: vec![AwardBounds {
                symbol_id: "A".into(),
                count: 5,
                min: Amount(3_000_000),
                max: Amount(6_000_000),
                increment: Amount(500_000),
            }],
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
            mode_genes: BTreeMap::new(),
            wager_cost: None,
            constraints: Default::default(),
        };
        let classic_space = GeneSpace::new(&classic_source, &classic_settings).unwrap();
        let mut classic_genome = classic_space.baseline_genome();
        classic_genome.awards[0] = Amount(5_500_000);
        let (classic_patched, _) = classic_space.snapshot_for(&classic_genome).unwrap();
        classic["modes"][0]["awards"][2]["amount"] = json!(["5.5"]);
        let classic_studio = resolve_lines(&classic.to_string()).unwrap();
        assert_eq!(classic_patched.math_hash(), classic_studio.math_hash());
        assert_eq!(
            classic_patched.canonical_math(),
            classic_studio.canonical_math()
        );

        // 3. Grid Effects v7 (with Topology layout) + MaximumReturnPolicy + reel count edits
        let mut grid_draft: Value = serde_json::from_str::<Value>(include_str!(
            "../fixtures/grid-effects-v7-identity.json"
        ))
        .unwrap()["draft"]
            .clone();
        grid_draft["maximumReturnPolicy"] = json!({"version": 1, "kind": kind});
        let grid_source = resolve_lines(&grid_draft.to_string()).unwrap();
        let grid_settings = GeneticSettings {
            config: GeneticConfig::quick(),
            max_seconds: None,
            sample_seed: [2; 32],
            cap: Amount(5_000_000),
            target_rtp: Some(Amount(960_000)),
            target_hit_ppm: None,
            priority: PriorityWeights::prioritize_rtp(),
            awards: Vec::new(),
            counts: vec![
                CountBounds {
                    reel: 0,
                    symbol_id: "a".into(),
                    min: 0,
                    max: 2,
                },
                CountBounds {
                    reel: 0,
                    symbol_id: "star".into(),
                    min: 0,
                    max: 2,
                },
            ],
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
            mode_genes: BTreeMap::new(),
            wager_cost: None,
            constraints: Default::default(),
        };
        let grid_space = GeneSpace::new(&grid_source, &grid_settings).unwrap();
        let mut grid_genome = grid_space.baseline_genome();
        // Reel 0 symbols in sorted order: ["a", "star"]; baseline is [1, 1] -> mutate to [2, 0]
        grid_genome.reel_counts[0] = vec![2, 0];
        let (grid_patched, grid_edits) = grid_space.snapshot_for(&grid_genome).unwrap();
        assert!(!grid_edits.counts.is_empty());
        assert_eq!(
            grid_patched.maximum_return_policy(),
            grid_source.maximum_return_policy()
        );
        grid_draft["modes"][0]["strips"][0] = json!(grid_patched.snapshot().definition.strips[0]);
        let grid_studio = resolve_lines(&grid_draft.to_string()).unwrap();
        assert_eq!(grid_patched.math_hash(), grid_studio.math_hash());
        assert_eq!(grid_patched.canonical_math(), grid_studio.canonical_math());
    }
}

#[test]
fn fast_outcome_matches_play_resolved_round_across_all_maximum_return_policies() {
    let seeds = derive_seeds(b"mrp-parity-v2", [23; 32], 300);
    // Low cap (2.0x wager) deliberately triggers clipped/overLimit/excluded rounds.
    let cap = Amount(2_000_000);

    for policy_kind in [
        None,
        Some("capped-continuation"),
        Some("natural-limit"),
        Some("pool-exclusion"),
    ] {
        // Test Orchard Free Spins, Classic Independent, and Grid Effects.
        let mut orchard: Value = serde_json::from_str(ORCHARD_FREE_SPINS_JSON).unwrap();
        let mut indep = json!({
            "version": 1,
            "id": "indep-mrp",
            "modeId": "base",
            "evaluatorVersion": 3,
            "streamVersion": 1,
            "modes": [{
                "id": "base",
                "symbols": ["A", "B"],
                "independentWeights": [["A", 2], ["B", 1]],
                "lines": [{"id":"middle","rows":[1,1,1,1,1]}, {"id":"top","rows":[0,0,0,0,0]}],
                "awards": [
                    {"symbolId":"A","count":3,"amount":["1.5"],"quantize":"exact"},
                    {"symbolId":"A","count":4,"amount":["2.5"],"quantize":"exact"},
                    {"symbolId":"A","count":5,"amount":["4"],"quantize":"exact"}
                ]
            }]
        });
        let mut grid: Value = serde_json::from_str::<Value>(include_str!(
            "../fixtures/grid-effects-v7-identity.json"
        ))
        .unwrap()["draft"]
            .clone();

        if let Some(kind) = policy_kind {
            let pol = json!({"version": 1, "kind": kind});
            orchard["maximumReturnPolicy"] = pol.clone();
            indep["maximumReturnPolicy"] = pol.clone();
            grid["maximumReturnPolicy"] = pol;
        }

        for (label, draft) in [
            ("orchard-free-spins", orchard),
            ("independent", indep),
            ("grid-effects", grid),
        ] {
            let snapshot = resolve_lines(&draft.to_string()).unwrap();
            let (fast_metrics, _conf, fast_payouts) =
                measure_seeds_fast(&snapshot, &seeds, cap).unwrap();

            let mut ref_total = 0_u128;
            let mut ref_hits = 0_u32;
            let mut ref_eligible = 0_u32;
            let mut ref_clipped = 0_u32;
            let mut ref_over_limit = 0_u32;
            let mut ref_excluded = 0_u32;
            let mut ref_unclassified = 0_u32;
            let mut ref_max: Option<RoundAward> = None;
            let mut ref_payouts = std::collections::BTreeSet::new();

            for &seed in &seeds {
                let round = match play_resolved_round(
                    &snapshot,
                    seed,
                    Rules {
                        cap: Some(cap),
                        ..Rules::default()
                    },
                ) {
                    Ok(round) => round,
                    Err(RoundError::GridRepeatLimit | RoundError::StepLimit) => {
                        ref_unclassified += 1;
                        continue;
                    }
                    Err(other) => panic!("{label} unexpected error: {other:?}"),
                };
                if let Some(mr) = round.maximum_return() {
                    ref_over_limit += u32::from(mr.raw_award.0 > u128::from(cap.0));
                    ref_clipped += u32::from(mr.raw_award.0 > mr.credited_award.0);
                    ref_excluded += u32::from(!mr.pool_eligible);
                    ref_max = ref_max.max(Some(mr.raw_award));
                    if !mr.pool_eligible {
                        continue;
                    }
                    ref_eligible += 1;
                    ref_total += mr.credited_award.0;
                    ref_hits += u32::from(mr.credited_award.0 != 0);
                    ref_payouts.insert(mr.credited_award);
                } else {
                    ref_eligible += 1;
                    ref_total += round.total().0;
                    ref_hits += u32::from(round.total().0 != 0);
                    ref_payouts.insert(round.total());
                }
            }

            assert_eq!(fast_metrics.rounds, 300, "{label} {policy_kind:?}");
            assert_eq!(
                fast_metrics.total_units, ref_total,
                "{label} {policy_kind:?}"
            );
            assert_eq!(fast_metrics.hits, ref_hits, "{label} {policy_kind:?}");
            assert_eq!(
                fast_metrics.distinct_payouts,
                ref_payouts.len(),
                "{label} {policy_kind:?}"
            );
            assert_eq!(fast_payouts, ref_payouts, "{label} {policy_kind:?}");
            assert_eq!(
                fast_metrics.unclassified, ref_unclassified,
                "{label} {policy_kind:?}"
            );
            if policy_kind.is_some() {
                assert_eq!(
                    fast_metrics.eligible_rounds,
                    Some(ref_eligible),
                    "{label} {policy_kind:?}"
                );
                assert_eq!(fast_metrics.clipped, ref_clipped, "{label} {policy_kind:?}");
                assert_eq!(
                    fast_metrics.over_limit, ref_over_limit,
                    "{label} {policy_kind:?}"
                );
                assert_eq!(
                    fast_metrics.excluded, ref_excluded,
                    "{label} {policy_kind:?}"
                );
                assert_eq!(fast_metrics.max_payout, ref_max, "{label} {policy_kind:?}");
            } else if ref_unclassified == 0 {
                assert_eq!(fast_metrics.eligible_rounds, None);
                assert_eq!(fast_metrics.max_payout, None);
            }
        }
    }
}

#[test]
fn maximum_return_policy_training_holdout_and_all_excluded_rejection() {
    // Small classic cyclic game (2 × 1 × 1 × 1 × 1 = 2 exact stops):
    // stop [0,0,0,0,0] -> "A" × 5 on middle line -> raw 5.0x
    // stop [1,0,0,0,0] -> "B" on reel 0 -> raw 0.0x
    // With cap = 2.0x:
    // - CappedContinuation: credited [2.0, 0.0] -> total 2.0, eligible 2, clipped 1, over_limit 1, max 5.0 -> RTP 1.0x
    // - NaturalLimit:       credited [5.0, 0.0] -> total 5.0, eligible 2, clipped 0, over_limit 1, max 5.0 -> RTP 2.5x
    // - PoolExclusion:      eligible [0.0] only -> total 0.0, eligible 1, excluded 1, over_limit 1, max 5.0 -> RTP 0.0x
    let make_classic = |policy: Option<&str>, reel0: Value| {
        let mut v = json!({
            "version": 1,
            "id": "classic-policy-test",
            "modeId": "base",
            "evaluatorVersion": 1,
            "streamVersion": 1,
            "modes": [{
                "id": "base",
                "symbols": ["A", "B"],
                "strips": [reel0, ["A"], ["A"], ["A"], ["A"]],
                "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
                "awards": [
                    {"symbolId":"A","count":3,"amount":["2"],"quantize":"exact"},
                    {"symbolId":"A","count":4,"amount":["3"],"quantize":"exact"},
                    {"symbolId":"A","count":5,"amount":["5"],"quantize":"exact"}
                ]
            }]
        });
        if let Some(kind) = policy {
            v["maximumReturnPolicy"] = json!({"version": 1, "kind": kind});
        }
        resolve_lines(&v.to_string()).unwrap()
    };

    let base_settings = |cap: Amount| GeneticSettings {
        config: GeneticConfig {
            preset: GeneticPreset::Custom,
            generations: 2,
            population_size: 4,
            training_rounds: 32,
            holdout_rounds: 256,
            holdout_top_k: 2,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: None,
        },
        max_seconds: None,
        sample_seed: [9; 32],
        cap,
        target_rtp: Some(Amount(1_000_000)),
        target_hit_ppm: None,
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
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Default::default(),
    };

    // 1. HardStop omits all additive JSON fields for backward compatibility.
    let hs = make_classic(None, json!(["A", "B"]));
    let hs_settings = base_settings(Amount(2_000_000));
    let hs_search = GeneticSearch::new(&hs, &hs_settings).unwrap();
    let hs_report = hs_search.report(&hs_search.run_all(), None, false);
    let hs_json: Value = serde_json::to_value(&hs_report).unwrap();
    assert!(hs_json.get("maximumReturnPolicy").is_none());
    let hs_bm = hs_json["baselineMetrics"].as_object().unwrap();
    assert!(!hs_bm.contains_key("eligibleRounds"));
    assert!(!hs_bm.contains_key("clipped"));
    assert!(!hs_bm.contains_key("overLimit"));
    assert!(!hs_bm.contains_key("excluded"));
    assert!(!hs_bm.contains_key("unclassified"));
    assert!(!hs_bm.contains_key("maxPayout"));

    // 2. CappedContinuation exact enumeration
    let cc = make_classic(Some("capped-continuation"), json!(["A", "B"]));
    let cc_settings = base_settings(Amount(2_000_000));
    let cc_search = GeneticSearch::new(&cc, &cc_settings).unwrap();
    let cc_report = cc_search.report(&cc_search.run_all(), None, false);
    assert_eq!(
        cc_report.maximum_return_policy.unwrap().kind,
        PolicyKind::CappedContinuation
    );
    let cc_bm = cc_report.baseline_metrics.as_ref().unwrap();
    assert_eq!(cc_bm.rounds, 2);
    assert_eq!(cc_bm.eligible_rounds, Some(2));
    assert_eq!(cc_bm.total_units, 2_000_000);
    assert_eq!(cc_bm.hits, 1);
    assert_eq!(cc_bm.clipped, 1);
    assert_eq!(cc_bm.over_limit, 1);
    assert_eq!(cc_bm.excluded, 0);
    assert_eq!(cc_bm.max_payout, Some(RoundAward(5_000_000)));
    assert_eq!(metrics_rtp_ppm(cc_bm), 1_000_000);

    // 3. NaturalLimit exact enumeration (uncapped total = 5.0x -> RTP = 2.5x)
    let nl = make_classic(Some("natural-limit"), json!(["A", "B"]));
    let nl_settings = base_settings(Amount(2_000_000));
    let nl_search = GeneticSearch::new(&nl, &nl_settings).unwrap();
    let nl_report = nl_search.report(&nl_search.run_all(), None, false);
    let nl_bm = nl_report.baseline_metrics.as_ref().unwrap();
    assert_eq!(nl_bm.total_units, 5_000_000);
    assert_eq!(nl_bm.clipped, 0);
    assert_eq!(nl_bm.over_limit, 1);
    assert_eq!(nl_bm.max_payout, Some(RoundAward(5_000_000)));
    assert_eq!(metrics_rtp_ppm(nl_bm), 2_500_000);

    // 4. PoolExclusion exact enumeration (1 excluded, 1 eligible 0.0x -> RTP = 0.0x, hit = 0%)
    let pe = make_classic(Some("pool-exclusion"), json!(["A", "B"]));
    let pe_settings = base_settings(Amount(2_000_000));
    let pe_search = GeneticSearch::new(&pe, &pe_settings).unwrap();
    let pe_report = pe_search.report(&pe_search.run_all(), None, false);
    let pe_bm = pe_report.baseline_metrics.as_ref().unwrap();
    assert_eq!(pe_bm.rounds, 2);
    assert_eq!(pe_bm.eligible_rounds, Some(1));
    assert_eq!(pe_bm.excluded, 1);
    assert_eq!(pe_bm.over_limit, 1);
    assert_eq!(pe_bm.total_units, 0);
    assert_eq!(pe_bm.hits, 0);
    assert_eq!(pe_bm.max_payout, Some(RoundAward(5_000_000)));
    assert_eq!(metrics_rtp_ppm(pe_bm), 0);
    assert_eq!(metrics_hit_ppm(pe_bm), 0);

    // 5. PoolExclusion where ALL rounds are excluded -> eligibleRounds == 0 -> rejected!
    let pe_all = make_classic(Some("pool-exclusion"), json!(["A"]));
    let pe_all_settings = base_settings(Amount(2_000_000));
    let pe_all_search = GeneticSearch::new(&pe_all, &pe_all_settings).unwrap();
    let pe_all_report = pe_all_search.report(&pe_all_search.run_all(), None, false);
    assert!(pe_all_report.ranked.is_empty());
    assert!(
        pe_all_report
            .rejections
            .get(&Rejection::IncompleteNaturalEvidence)
            .copied()
            .unwrap_or(0)
            >= 1
    );
    let pe_all_bm = pe_all_report.baseline_metrics.as_ref().unwrap();
    assert_eq!(pe_all_bm.eligible_rounds, Some(0));
    assert_eq!(pe_all_bm.excluded, 1);

    // 6. Sampled GA + holdout run under PoolExclusion on Orchard Free Spins with cap = 2.0x
    let mut orchard_pe: Value = serde_json::from_str(ORCHARD_FREE_SPINS_JSON).unwrap();
    orchard_pe["maximumReturnPolicy"] = json!({"version": 1, "kind": "pool-exclusion"});
    let orchard_pe = resolve_lines(&orchard_pe.to_string()).unwrap();
    let mut pe_ga_settings = orchard_settings(
        5,
        GeneticConfig {
            preset: GeneticPreset::Custom,
            generations: 3,
            population_size: 8,
            training_rounds: 64,
            holdout_rounds: 256,
            holdout_top_k: 4,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: None,
        },
    );
    pe_ga_settings.cap = Amount(2_000_000);
    let pe_ga_search = GeneticSearch::new(&orchard_pe, &pe_ga_settings).unwrap();
    let pe_ga_report = pe_ga_search.report(&pe_ga_search.run_all(), None, false);
    assert!(pe_ga_report.holdout_verified);
    assert_eq!(
        pe_ga_report.maximum_return_policy.unwrap().kind,
        PolicyKind::PoolExclusion
    );
    let bm = pe_ga_report.baseline_metrics.as_ref().unwrap();
    assert!(bm.excluded > 0);
    assert_eq!(bm.eligible_rounds, Some(bm.rounds - bm.excluded));
    assert!(!pe_ga_report.ranked.is_empty());
}

#[test]
fn unclassified_step_limit_and_grid_repeat_limit_rejected_as_incomplete_natural_evidence() {
    // 1. Free Spins StepLimit: 100% scatter trigger + 100% retrigger every spin -> StepLimit on every seed.
    //    Test both HardStop (cap above step-limited payout) and CappedContinuation (small cap, continues past cap).
    let mut fs_loop: Value =
        serde_json::from_str(include_str!("../fixtures/free-spins-v5.json")).unwrap();
    fs_loop["modes"][0]["strips"] = json!([["star"], ["star"], ["star"], ["star"], ["star"]]);
    fs_loop["modes"][1]["strips"] = json!([["star"], ["star"], ["star"], ["star"], ["star"]]);
    fs_loop["freeSpins"]["entryThreshold"] = json!(1);
    fs_loop["freeSpins"]["retriggerThreshold"] = json!(1);
    fs_loop["freeSpins"]["initialSpins"] = json!(10);
    fs_loop["freeSpins"]["retriggerSpins"] = json!(10);
    let fs_snapshot = resolve_lines(&fs_loop.to_string()).unwrap();

    let mut fs_settings = GeneticSettings {
        config: GeneticConfig {
            preset: GeneticPreset::Custom,
            generations: 2,
            population_size: 4,
            training_rounds: 32,
            holdout_rounds: 256,
            holdout_top_k: 2,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: None,
        },
        max_seconds: None,
        sample_seed: [1; 32],
        cap: Amount(1_000_000_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: None,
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
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Default::default(),
    };
    assert_eq!(
        play_resolved_round(
            &fs_snapshot,
            [0; 32],
            Rules {
                cap: Some(fs_settings.cap),
                ..Rules::default()
            }
        )
        .unwrap_err(),
        RoundError::StepLimit
    );
    let fs_search = GeneticSearch::new(&fs_snapshot, &fs_settings).unwrap();
    let fs_report = fs_search.report(&fs_search.run_all(), None, false);
    assert!(fs_report.ranked.is_empty());
    assert!(!fs_report.holdout_verified);
    assert!(
        fs_report
            .rejections
            .get(&Rejection::IncompleteNaturalEvidence)
            .copied()
            .unwrap_or(0)
            >= 1
    );
    let fs_bm = fs_report.baseline_metrics.as_ref().unwrap();
    assert_eq!(fs_bm.unclassified, 32);
    assert_eq!(fs_bm.eligible_rounds, Some(0));

    // Under CappedContinuation, even a small cap continues spinning and hits StepLimit!
    let mut fs_cc = fs_loop.clone();
    fs_cc["maximumReturnPolicy"] = json!({"version": 1, "kind": "capped-continuation"});
    let fs_cc_snapshot = resolve_lines(&fs_cc.to_string()).unwrap();
    fs_settings.cap = Amount(5_000_000);
    assert_eq!(
        play_resolved_round(
            &fs_cc_snapshot,
            [0; 32],
            Rules {
                cap: Some(fs_settings.cap),
                ..Rules::default()
            }
        )
        .unwrap_err(),
        RoundError::StepLimit
    );
    let fs_cc_search = GeneticSearch::new(&fs_cc_snapshot, &fs_settings).unwrap();
    let fs_cc_report = fs_cc_search.report(&fs_cc_search.run_all(), None, false);
    assert!(fs_cc_report.ranked.is_empty());
    assert_eq!(
        fs_cc_report.baseline_metrics.as_ref().unwrap().unclassified,
        32
    );

    // 2. Grid Effects GridRepeatLimit: cascade refills the winning symbol indefinitely past limit=1.
    let mut ge_loop: Value =
        serde_json::from_str(include_str!("../fixtures/free-spins-v5.json")).unwrap();
    ge_loop["evaluatorVersion"] = json!(7);
    ge_loop.as_object_mut().unwrap().remove("freeSpins");
    ge_loop["winRules"]["rules"]
        .as_array_mut()
        .unwrap()
        .truncate(1);
    ge_loop["gridEffects"] = json!({
        "repeat": "cascade",
        "limit": 1,
        "refill": [["star", 1]],
        "actions": []
    });
    let ge_snapshot = resolve_lines(&ge_loop.to_string()).unwrap();
    assert_eq!(
        play_resolved_round(&ge_snapshot, [0; 32], Rules::default()).unwrap_err(),
        RoundError::GridRepeatLimit
    );

    let ge_search = GeneticSearch::new(&ge_snapshot, &fs_settings).unwrap();
    let ge_report = ge_search.report(&ge_search.run_all(), None, false);
    assert!(ge_report.ranked.is_empty());
    assert!(!ge_report.holdout_verified);
    assert!(
        ge_report
            .rejections
            .get(&Rejection::IncompleteNaturalEvidence)
            .copied()
            .unwrap_or(0)
            >= 1
    );
    let ge_bm = ge_report.baseline_metrics.as_ref().unwrap();
    assert_eq!(ge_bm.unclassified, 32);
    assert_eq!(ge_bm.eligible_rounds, Some(0));
}

#[test]
fn holdout_rejections_preserve_report_invariants_and_never_promote_unverified_candidates() {
    // Part A (H1 reproduction): HardStop Orchard Free Spins with adjustable genes and an
    // unobserved required payout -> holdout executes, nothing verifies, baseline_metrics
    // stays on training_rounds (matching holdout_verified = false) and baseline_holdout_metrics
    // preserves holdout diagnostics.
    let orchard = resolve_lines(ORCHARD_FREE_SPINS_JSON).unwrap();
    let mut h1_settings = orchard_settings(
        7,
        GeneticConfig {
            preset: GeneticPreset::Custom,
            generations: 2,
            population_size: 4,
            training_rounds: 32,
            holdout_rounds: 256,
            holdout_top_k: 2,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: None,
        },
    );
    h1_settings.constraints = Constraints {
        required_payouts: vec![Amount(9_999_999)],
        ..Constraints::default()
    };
    let h1_search = GeneticSearch::new(&orchard, &h1_settings).unwrap();
    assert_eq!(h1_search.holdout_steps(), 1);
    let h1_report = h1_search.report(&h1_search.run_all(), None, false);
    assert!(!h1_report.holdout_verified);
    assert!(h1_report.ranked.is_empty());
    assert_eq!(h1_report.baseline_metrics.as_ref().unwrap().rounds, 32);
    assert_eq!(
        h1_report.baseline_holdout_metrics.as_ref().unwrap().rounds,
        256
    );
    assert!(h1_report.baseline_holdout_confidence.is_none());
    assert!(h1_report.generations[0].best_metrics.is_none());

    // Part B (M2): A GridEffects draft with adjustable awards where a rare cascade repeat limit
    // misses all 32 training seeds (so candidates enter the archive) but triggers during the
    // 256-round holdout pass -> holdout rejects every finalist, ranked stays empty (never falls
    // back to unverified training archive), and holdout rejections are recorded.
    let mut rare_ge: Value =
        serde_json::from_str(include_str!("../fixtures/free-spins-v5.json")).unwrap();
    rare_ge["evaluatorVersion"] = json!(7);
    rare_ge.as_object_mut().unwrap().remove("freeSpins");
    rare_ge["winRules"]["rules"]
        .as_array_mut()
        .unwrap()
        .truncate(1);
    let mut reel0 = vec![json!("a"); 99];
    reel0.push(json!("star"));
    rare_ge["modes"][0]["strips"] = json!([reel0, ["a"], ["a"], ["a"], ["a"]]);
    rare_ge["modes"][0]["lines"] = json!([{"id": "middle", "rows": [1, 1, 1, 1, 1]}]);
    rare_ge["modes"][0]["awards"] = json!([
        {"symbolId": "a", "count": 3, "amount": ["1"], "quantize": "exact"}
    ]);
    rare_ge["winRules"]["rules"][0] = json!({
        "id": "star-scatter",
        "kind": "scatter",
        "direction": "left-to-right",
        "minimum": 1,
        "priority": 1,
        "exclusive": false,
        "overlap": true,
        "within": "highest",
        "symbols": ["star"],
        "awards": [{"count": 1, "amount": "1000000"}]
    });
    rare_ge["gridEffects"] = json!({
        "repeat": "cascade",
        "limit": 1,
        "refill": [["star", 1]],
        "actions": []
    });
    let rare_snapshot = resolve_lines(&rare_ge.to_string()).unwrap();
    // Pick a deterministic seed where 32 training seeds have 0 unclassified rounds and 256 holdout
    // seeds have >= 1 unclassified round.
    let rare_seed = (0_u8..=255)
        .map(|b| [b; 32])
        .find(|&seed| {
            let train = derive_seeds(b"emotiona-ga-train-v2", seed, 32);
            let holdout = derive_seeds(b"emotiona-ga-holdout-v2", seed, 256);
            let (tm, _, _) =
                measure_seeds_fast(&rare_snapshot, &train, Amount(50_000_000)).unwrap();
            let (hm, _, _) =
                measure_seeds_fast(&rare_snapshot, &holdout, Amount(50_000_000)).unwrap();
            tm.unclassified == 0 && hm.unclassified > 0
        })
        .expect("deterministic seed with clean training and unclassified holdout");

    let rare_settings = GeneticSettings {
        config: GeneticConfig {
            preset: GeneticPreset::Custom,
            generations: 2,
            population_size: 4,
            training_rounds: 32,
            holdout_rounds: 256,
            holdout_top_k: 2,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: None,
        },
        max_seconds: None,
        sample_seed: rare_seed,
        cap: Amount(50_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: None,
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
        rule_awards: vec![RuleAwardBounds {
            rule_id: "star-scatter".into(),
            count: 1,
            min: Amount(500_000),
            max: Amount(2_000_000),
            increment: Amount(500_000),
        }],
        rule_award_ties: Vec::new(),
        rule_award_order: Vec::new(),
        grid_refill_weights: None,
        grid_collect_weights: Vec::new(),
        free_spins_rules: None,
        mirror_feature_source: None,
        inherited_from_base: BTreeMap::new(),
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Default::default(),
    };
    let rare_search = GeneticSearch::new(&rare_snapshot, &rare_settings).unwrap();
    assert_eq!(rare_search.holdout_steps(), 1);
    let rare_state = rare_search.run_all();
    assert!(
        !rare_state.generations.is_empty() && rare_state.generations[0].best_metrics.is_some(),
        "training passed cleanly so archive was populated"
    );
    let rare_report = rare_search.report(&rare_state, None, false);
    assert!(!rare_report.holdout_verified);
    assert!(
        rare_report.ranked.is_empty(),
        "must never fall back to unverified training candidates when holdout rejects all finalists"
    );
    assert_eq!(rare_report.baseline_metrics.as_ref().unwrap().rounds, 32);
    let rare_bh = rare_report.baseline_holdout_metrics.as_ref().unwrap();
    assert_eq!(rare_bh.rounds, 256);
    assert!(rare_bh.unclassified > 0);
    assert!(
        rare_report
            .rejections
            .get(&Rejection::IncompleteNaturalEvidence)
            .copied()
            .unwrap_or(0)
            >= 1
    );

    // Part C (H2 + L1): All-unclassified Free Spins baseline WITH adjustable reel counts so
    // holdout runs and Gen 0 has empty best_metrics while preserving baseline diagnostics.
    let mut fs_bad: Value =
        serde_json::from_str(include_str!("../fixtures/free-spins-v5.json")).unwrap();
    fs_bad["modes"][0]["strips"] =
        json!([["star", "star"], ["star"], ["star"], ["star"], ["star"]]);
    fs_bad["modes"][1]["strips"] = json!([["star"], ["star"], ["star"], ["star"], ["star"]]);
    fs_bad["freeSpins"]["entryThreshold"] = json!(1);
    fs_bad["freeSpins"]["retriggerThreshold"] = json!(1);
    fs_bad["freeSpins"]["initialSpins"] = json!(10);
    fs_bad["freeSpins"]["retriggerSpins"] = json!(10);
    let fs_bad_snapshot = resolve_lines(&fs_bad.to_string()).unwrap();
    let fs_bad_settings = GeneticSettings {
        config: GeneticConfig {
            preset: GeneticPreset::Custom,
            generations: 2,
            population_size: 4,
            training_rounds: 32,
            holdout_rounds: 256,
            holdout_top_k: 2,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: None,
        },
        max_seconds: None,
        sample_seed: [3; 32],
        cap: Amount(1_000_000_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: None,
        priority: PriorityWeights::prioritize_rtp(),
        awards: Vec::new(),
        counts: vec![
            CountBounds {
                reel: 0,
                symbol_id: "a".into(),
                min: 0,
                max: 2,
            },
            CountBounds {
                reel: 0,
                symbol_id: "star".into(),
                min: 0,
                max: 2,
            },
        ],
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
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Default::default(),
    };
    let fs_bad_search = GeneticSearch::new(&fs_bad_snapshot, &fs_bad_settings).unwrap();
    assert_eq!(fs_bad_search.holdout_steps(), 1);
    let fs_bad_report = fs_bad_search.report(&fs_bad_search.run_all(), None, false);
    assert_eq!(
        fs_bad_report
            .baseline_training_metrics
            .as_ref()
            .unwrap()
            .unclassified,
        32
    );
    assert_eq!(
        fs_bad_report
            .baseline_training_metrics
            .as_ref()
            .unwrap()
            .eligible_rounds,
        Some(0)
    );
    assert_eq!(
        fs_bad_report
            .baseline_training_metrics
            .as_ref()
            .unwrap()
            .distinct_payouts,
        0
    );
    // Gen 0 had only unsafe baseline/mutants (or safe mutants found via reel-count change);
    // verify no unsafe candidate with unclassified > 0 ever ranked.
    for candidate in &fs_bad_report.ranked {
        assert_eq!(candidate.training_metrics.unclassified, 0);
        if let Some(hm) = &candidate.holdout_metrics {
            assert_eq!(hm.unclassified, 0);
        }
    }

    // Part D (L1 nit): Verify an all-rejected Gen 0 does NOT poison `best_loss_so_far` to 0:
    // Use an exact classic game where Gen 0 only evaluates unsafe/rejected candidates (via
    // PoolExclusion cap=2.0x on an all-5x baseline) and later generations discover progressively
    // better valid awards, asserting a genuine breakthrough (`is_breakthrough == true`) fires.
    let mut recover_json = json!({
        "version": 1,
        "id": "recover-breakthrough",
        "modeId": "base",
        "evaluatorVersion": 1,
        "streamVersion": 1,
        "maximumReturnPolicy": {"version": 1, "kind": "pool-exclusion"},
        "modes": [{
            "id": "base",
            "symbols": ["A"],
            "strips": [["A"], ["A"], ["A"], ["A"], ["A"]],
            "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
            "awards": [
                {"symbolId":"A","count":3,"amount":["1"],"quantize":"exact"},
                {"symbolId":"A","count":4,"amount":["2"],"quantize":"exact"},
                {"symbolId":"A","count":5,"amount":["50"],"quantize":"exact"}
            ]
        }]
    });
    let recover_snap = resolve_lines(&recover_json.to_string()).unwrap();
    // Pick a deterministic seed where Gen 0 has best_metrics == None (all rejected) and a later
    // generation finds a valid candidate followed by a >= 2% breakthrough improvement.
    let recover_settings_for = |seed_byte: u8| GeneticSettings {
        config: GeneticConfig {
            preset: GeneticPreset::Custom,
            generations: 16,
            population_size: 4,
            training_rounds: 32,
            holdout_rounds: 256,
            holdout_top_k: 2,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: None,
        },
        max_seconds: None,
        sample_seed: [seed_byte; 32],
        cap: Amount(5_000_000),
        target_rtp: Some(Amount(1_000_000)),
        target_hit_ppm: None,
        priority: PriorityWeights::prioritize_rtp(),
        awards: vec![AwardBounds {
            symbol_id: "A".into(),
            count: 5,
            min: Amount(1_000_000),
            max: Amount(50_000_000),
            increment: Amount(250_000),
        }],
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
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Default::default(),
    };
    let mut saw_unpoisoned_breakthrough = false;
    for seed_byte in 0_u8..=64 {
        let s = recover_settings_for(seed_byte);
        let search = GeneticSearch::new(&recover_snap, &s).unwrap();
        let report = search.report(&search.run_all(), None, false);
        if report.generations[0].best_metrics.is_none()
            && report.generations.iter().skip(1).any(|g| g.is_breakthrough)
        {
            saw_unpoisoned_breakthrough = true;
            break;
        }
    }
    assert!(
        saw_unpoisoned_breakthrough,
        "an all-rejected Gen 0 must not poison best_loss_so_far and suppress later breakthroughs"
    );
    let _ = &mut recover_json;
}

#[test]
fn natural_limit_allows_constraints_above_cap_and_single_eligible_round_omits_confidence() {
    // M1: NaturalLimit accepts min_rtp, max_rtp, and required_payouts above cap, while
    // HardStop, CappedContinuation, and PoolExclusion reject them.
    let make = |policy: Option<&str>| {
        let mut v = json!({
            "version": 1,
            "id": "natural-constraints",
            "modeId": "base",
            "evaluatorVersion": 1,
            "streamVersion": 1,
            "modes": [{
                "id": "base",
                "symbols": ["A", "B"],
                "strips": [["A", "B"], ["A"], ["A"], ["A"], ["A"]],
                "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
                "awards": [
                    {"symbolId":"A","count":3,"amount":["2"],"quantize":"exact"},
                    {"symbolId":"A","count":4,"amount":["3"],"quantize":"exact"},
                    {"symbolId":"A","count":5,"amount":["5"],"quantize":"exact"}
                ]
            }]
        });
        if let Some(kind) = policy {
            v["maximumReturnPolicy"] = json!({"version": 1, "kind": kind});
        }
        resolve_lines(&v.to_string()).unwrap()
    };

    let settings = GeneticSettings {
        config: GeneticConfig::quick(),
        max_seconds: None,
        sample_seed: [4; 32],
        cap: Amount(2_000_000),
        target_rtp: Some(Amount(2_500_000)),
        target_hit_ppm: None,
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
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Constraints {
            min_rtp: Some(Amount(2_100_000)),
            max_rtp: Some(Amount(2_600_000)),
            min_hit_ppm: None,
            max_hit_ppm: None,
            required_payouts: vec![Amount(5_000_000)],
        },
    };

    let nl = make(Some("natural-limit"));
    let nl_search = GeneticSearch::new(&nl, &settings).expect("NaturalLimit accepts bounds > cap");
    let nl_report = nl_search.report(&nl_search.run_all(), None, false);
    assert_eq!(nl_report.ranked.len(), 1);
    assert_eq!(nl_report.ranked[0].training_metrics.total_units, 5_000_000);

    for other in [None, Some("capped-continuation"), Some("pool-exclusion")] {
        let snap = make(other);
        assert!(
            GeneticSearch::new(&snap, &settings).is_none(),
            "policy {other:?} must reject constraints above cap"
        );
    }

    // L2: PoolExclusion with exactly 1 eligible round omits HoldoutConfidence instead of
    // returning a fake zero-width interval.
    let pe = make(Some("pool-exclusion"));
    let seeds = derive_seeds(b"single-eligible", [1; 32], 32);
    // Find 2 seeds: one yielding "A" (excluded at cap 2.0x) and one yielding "B" (eligible 0.0x).
    let mut excluded_seed = None;
    let mut eligible_seed = None;
    for &seed in &seeds {
        let (m, _, _) = measure_seeds_fast(&pe, &[seed], Amount(2_000_000)).unwrap();
        if m.excluded == 1 && excluded_seed.is_none() {
            excluded_seed = Some(seed);
        } else if m.eligible_rounds == Some(1) && eligible_seed.is_none() {
            eligible_seed = Some(seed);
        }
    }
    let pair = [excluded_seed.unwrap(), eligible_seed.unwrap()];
    let (m1, conf1, _) = measure_seeds_fast(&pe, &pair, Amount(2_000_000)).unwrap();
    assert_eq!(m1.rounds, 2);
    assert_eq!(m1.eligible_rounds, Some(1));
    assert_eq!(m1.excluded, 1);
    assert!(conf1.is_none());

    let triple = [
        excluded_seed.unwrap(),
        eligible_seed.unwrap(),
        eligible_seed.unwrap(),
    ];
    let (m2, conf2, _) = measure_seeds_fast(&pe, &triple, Amount(2_000_000)).unwrap();
    assert_eq!(m2.eligible_rounds, Some(2));
    assert!(conf2.is_some());
}

#[test]
fn non_line_win_rules_ways_and_clusters_evolve_with_exact_math_hash_parity() {
    for policy in [
        None,
        Some("capped-continuation"),
        Some("natural-limit"),
        Some("pool-exclusion"),
    ] {
        // 1. Ways + Scatter Win Rules (v6 Topology) with ties & cross-rule ordering
        let mut ways_draft = json!({
            "version": 1,
            "evaluatorVersion": 6,
            "streamVersion": 1,
            "id": "ways-scatter-v6",
            "modeId": "base",
            "winRules": {
                "between": "sum",
                "stack": "highest",
                "wilds": [],
                "multipliers": [],
                "layout": {
                    "heights": [3, 3, 3, 3, 3],
                    "inactive": []
                },
                "rules": [
                    {
                        "id": "ways-a",
                        "kind": "ways",
                        "direction": "left-to-right",
                        "minimum": 3,
                        "priority": 1,
                        "exclusive": false,
                        "overlap": true,
                        "within": "sum",
                        "symbols": ["A"],
                        "awards": [
                            {"count": 3, "amount": "500000"},
                            {"count": 4, "amount": "1500000"},
                            {"count": 5, "amount": "3000000"}
                        ]
                    },
                    {
                        "id": "scatter-star",
                        "kind": "scatter",
                        "direction": "left-to-right",
                        "minimum": 3,
                        "priority": 0,
                        "exclusive": false,
                        "overlap": true,
                        "within": "highest",
                        "symbols": ["S"],
                        "awards": [
                            {"count": 3, "amount": "1500000"},
                            {"count": 4, "amount": "4000000"}
                        ]
                    }
                ]
            },
            "modes": [{
                "id": "base",
                "symbols": ["A", "B", "S"],
                "strips": [
                    ["A", "B", "S", "B", "A", "B"],
                    ["A", "B", "S", "B", "A", "B"],
                    ["A", "B", "S", "B", "A", "B"],
                    ["A", "B", "S", "B", "A", "B"],
                    ["A", "B", "S", "B", "A", "B"]
                ],
                "lines": [],
                "awards": []
            }]
        });
        if let Some(kind) = policy {
            ways_draft["maximumReturnPolicy"] = json!({"version": 1, "kind": kind});
        }
        let ways_source = resolve_lines(&ways_draft.to_string()).unwrap();
        let support = GeneSupport::for_snapshot(&ways_source);
        assert!(support.rule_awards);
        assert!(!support.grid_refill_weights);
        assert!(!support.free_spins_rules);

        let settings = GeneticSettings {
            config: GeneticConfig {
                preset: GeneticPreset::Custom,
                generations: 3,
                population_size: 8,
                training_rounds: 64,
                holdout_rounds: 256,
                holdout_top_k: 4,
                elitism_count: None,
                tournament_size: None,
                crossover_rate_ppm: None,
                mutation_rate_ppm: None,
                target_stop: None,
            },
            max_seconds: None,
            sample_seed: [13; 32],
            cap: Amount(20_000_000),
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
            rule_awards: vec![
                RuleAwardBounds {
                    rule_id: "ways-a".into(),
                    count: 3,
                    min: Amount(250_000),
                    max: Amount(2_000_000),
                    increment: Amount(250_000),
                },
                RuleAwardBounds {
                    rule_id: "ways-a".into(),
                    count: 4,
                    min: Amount(500_000),
                    max: Amount(4_000_000),
                    increment: Amount(250_000),
                },
                RuleAwardBounds {
                    rule_id: "ways-a".into(),
                    count: 5,
                    min: Amount(1_000_000),
                    max: Amount(6_000_000),
                    increment: Amount(500_000),
                },
                RuleAwardBounds {
                    rule_id: "scatter-star".into(),
                    count: 3,
                    min: Amount(500_000),
                    max: Amount(4_000_000),
                    increment: Amount(250_000),
                },
                RuleAwardBounds {
                    rule_id: "scatter-star".into(),
                    count: 4,
                    min: Amount(1_000_000),
                    max: Amount(8_000_000),
                    increment: Amount(500_000),
                },
            ],
            // Tie ways-a count 4 with scatter-star count 3 (both start at 1_500_000)
            rule_award_ties: vec![vec![
                RuleAwardKey {
                    rule_id: "ways-a".into(),
                    count: 4,
                },
                RuleAwardKey {
                    rule_id: "scatter-star".into(),
                    count: 3,
                },
            ]],
            rule_award_order: vec![[
                RuleAwardKey {
                    rule_id: "ways-a".into(),
                    count: 3,
                },
                RuleAwardKey {
                    rule_id: "scatter-star".into(),
                    count: 3,
                },
            ]],
            grid_refill_weights: None,
            grid_collect_weights: Vec::new(),
            free_spins_rules: None,
            mirror_feature_source: None,
            inherited_from_base: BTreeMap::new(),
            mode_genes: BTreeMap::new(),
            wager_cost: None,
            constraints: Default::default(),
        };

        let search = GeneticSearch::new(&ways_source, &settings).unwrap();
        let state = search.run_all();
        let report = search.report(&state, None, false);
        assert!(report.holdout_verified);
        assert!(!report.ranked.is_empty());

        // Verify byte-for-byte math_hash parity against Studio authoring JSON for every edited candidate.
        let mut saw_rule_award_edit = false;
        for candidate in &report.ranked {
            let (rebuilt, edits) = search.snapshot_for(&candidate.genome).unwrap();
            assert_eq!(rebuilt.math_hash(), candidate.snapshot_hash);
            if !edits.rule_awards.is_empty() {
                saw_rule_award_edit = true;
                let mut authoring = ways_draft.clone();
                for edit in &edits.rule_awards {
                    for rule in authoring["winRules"]["rules"].as_array_mut().unwrap() {
                        if rule["id"] == edit.rule_id {
                            for award in rule["awards"].as_array_mut().unwrap() {
                                if award["count"] == edit.count {
                                    award["amount"] = json!(edit.amount.0.to_string());
                                }
                            }
                        }
                    }
                }
                let studio = resolve_lines(&authoring.to_string()).unwrap();
                assert_eq!(rebuilt.math_hash(), studio.math_hash());
                assert_eq!(rebuilt.canonical_math(), studio.canonical_math());
            }
        }
        assert!(saw_rule_award_edit);
    }

    // 2. Topology + Clusters (v6) with irregular heights & inactive cell
    let mut cluster_draft = json!({
        "version": 1,
        "evaluatorVersion": 6,
        "streamVersion": 1,
        "id": "clusters-v6",
        "modeId": "base",
        "winRules": {
            "between": "sum",
            "stack": "highest",
            "wilds": [],
            "multipliers": [],
            "layout": {
                "heights": [3, 2, 3, 2, 3],
                "inactive": [[2, 1]]
            },
            "rules": [{
                "id": "cluster-a",
                "kind": "cluster",
                "direction": "left-to-right",
                "minimum": 4,
                "priority": 0,
                "exclusive": false,
                "overlap": true,
                "within": "sum",
                "symbols": ["A"],
                "adjacency": "orthogonal",
                "awards": [
                    {"count": 4, "amount": "1000000"},
                    {"count": 5, "amount": "2500000"}
                ]
            }]
        },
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
    let cluster_source = resolve_lines(&cluster_draft.to_string()).unwrap();
    assert!(GeneSupport::for_snapshot(&cluster_source).rule_awards);
    let cluster_settings = GeneticSettings {
        config: GeneticConfig::quick(),
        max_seconds: None,
        sample_seed: [19; 32],
        cap: Amount(20_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: None,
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
        rule_awards: vec![
            RuleAwardBounds {
                rule_id: "cluster-a".into(),
                count: 4,
                min: Amount(500_000),
                max: Amount(3_000_000),
                increment: Amount(500_000),
            },
            RuleAwardBounds {
                rule_id: "cluster-a".into(),
                count: 5,
                min: Amount(1_000_000),
                max: Amount(6_000_000),
                increment: Amount(500_000),
            },
        ],
        rule_award_ties: Vec::new(),
        rule_award_order: Vec::new(),
        grid_refill_weights: None,
        grid_collect_weights: Vec::new(),
        free_spins_rules: None,
        mirror_feature_source: None,
        inherited_from_base: BTreeMap::new(),
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Default::default(),
    };
    let cluster_space = GeneSpace::new(&cluster_source, &cluster_settings).unwrap();
    let mut genome = cluster_space.baseline_genome();
    genome.rule_awards = vec![Amount(1_500_000), Amount(4_000_000)];
    let (patched, edits) = cluster_space.snapshot_for(&genome).unwrap();
    assert_eq!(edits.rule_awards.len(), 2);
    cluster_draft["winRules"]["rules"][0]["awards"][0]["amount"] = json!("1500000");
    cluster_draft["winRules"]["rules"][0]["awards"][1]["amount"] = json!("4000000");
    let studio = resolve_lines(&cluster_draft.to_string()).unwrap();
    assert_eq!(patched.math_hash(), studio.math_hash());
    assert_eq!(patched.canonical_math(), studio.canonical_math());
}

#[test]
fn grid_effects_refill_and_collect_weights_evolve_with_gcd_parity_across_policies() {
    for policy in [
        None,
        Some("capped-continuation"),
        Some("natural-limit"),
        Some("pool-exclusion"),
    ] {
        let mut draft: Value = serde_json::from_str::<Value>(include_str!(
            "../fixtures/grid-effects-v7-identity.json"
        ))
        .unwrap()["draft"]
            .clone();
        // Keep cascades safe (refill favors "star", limit = 4) while exercising refill + Collect + scatter rule awards!
        draft["gridEffects"]["limit"] = json!(4);
        if let Some(kind) = policy {
            draft["maximumReturnPolicy"] = json!({"version": 1, "kind": kind});
        }
        let source = resolve_lines(&draft.to_string()).unwrap();
        let support = GeneSupport::for_snapshot(&source);
        assert!(support.rule_awards);
        assert!(support.grid_refill_weights);
        assert!(support.grid_collect_weights);
        assert!(!support.free_spins_rules);

        // Baseline refill in fixture: [["star", 6], ["a", 2]] -> sorted raw: [("a", 2), ("star", 6)]
        // Baseline coin action "coin" values: [["3000000", 2], ["5000000", 6]]
        let settings = GeneticSettings {
            config: GeneticConfig {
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
            },
            max_seconds: None,
            sample_seed: [29; 32],
            cap: Amount(20_000_000),
            target_rtp: Some(Amount(960_000)),
            target_hit_ppm: None,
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
            rule_awards: vec![RuleAwardBounds {
                rule_id: "a-pay".into(),
                count: 3,
                min: Amount(500_000),
                max: Amount(3_000_000),
                increment: Amount(500_000),
            }],
            rule_award_ties: Vec::new(),
            rule_award_order: Vec::new(),
            grid_refill_weights: Some(WeightGeneSpec {
                baseline: vec![("a".into(), 2), ("star".into(), 6)],
                bounds: vec![
                    WeightBounds {
                        symbol_id: "a".into(),
                        min: 1,
                        max: 10,
                    },
                    WeightBounds {
                        symbol_id: "star".into(),
                        min: 1,
                        max: 20,
                    },
                ],
            }),
            grid_collect_weights: vec![GridCollectWeightsSpec {
                action_id: "coin".into(),
                baseline: vec![(Amount(3_000_000), 2), (Amount(5_000_000), 6)],
                bounds: vec![
                    GridCoinWeightBounds {
                        amount: Amount(3_000_000),
                        min: 1,
                        max: 10,
                    },
                    GridCoinWeightBounds {
                        amount: Amount(5_000_000),
                        min: 1,
                        max: 10,
                    },
                ],
            }],
            free_spins_rules: None,
            mirror_feature_source: None,
            inherited_from_base: BTreeMap::new(),
            mode_genes: BTreeMap::new(),
            wager_cost: None,
            constraints: Default::default(),
        };

        // Reject zero min weight on GridEffects refill (grid_effects requires >= 1).
        let mut zero_min = settings.clone();
        zero_min.grid_refill_weights.as_mut().unwrap().bounds[0].min = 0;
        assert!(GeneSpace::new(&source, &zero_min).is_none());

        let space = GeneSpace::new(&source, &settings).unwrap();
        // Verify GCD-equivalent refill weights produce identical math_hash to baseline.
        let g_base = space.baseline_genome();
        let mut g_scaled = g_base.clone();
        g_scaled.grid_refill_weights = vec![4, 12]; // same 1:3 ratio as [2, 6]
        let (s_base, e_base) = space.snapshot_for(&g_base).unwrap();
        let (s_scaled, e_scaled) = space.snapshot_for(&g_scaled).unwrap();
        assert_eq!(s_base.math_hash(), s_scaled.math_hash());
        assert_eq!(e_base.len(), 0);
        assert_eq!(e_scaled.grid_refill_weights.len(), 2);

        // Mutate rule award + refill weights + Collect coin weights simultaneously and verify math_hash parity!
        let mut g_mut = g_base.clone();
        g_mut.rule_awards = vec![Amount(2_500_000)];
        g_mut.grid_refill_weights = vec![3, 7];
        g_mut.grid_collect_weights = vec![vec![5, 3]];
        let (patched, edits) = space.snapshot_for(&g_mut).unwrap();
        assert_eq!(edits.rule_awards.len(), 1);
        assert_eq!(edits.grid_refill_weights.len(), 2);
        assert_eq!(edits.grid_collect_weights.len(), 2);

        let mut studio_draft = draft.clone();
        studio_draft["winRules"]["rules"][0]["awards"][0]["amount"] = json!("2500000");
        studio_draft["gridEffects"]["refill"] = json!([["a", 3], ["star", 7]]);
        studio_draft["gridEffects"]["actions"][1]["values"] =
            json!([["3000000", 5], ["5000000", 3]]);
        let studio = resolve_lines(&studio_draft.to_string()).unwrap();
        assert_eq!(patched.math_hash(), studio.math_hash());
        assert_eq!(patched.canonical_math(), studio.canonical_math());

        // Checkpoint round-trip determinism across step boundaries.
        let search = GeneticSearch::new(&source, &settings).unwrap();
        let state_a = search.run_all();
        let mut state_b = search.initial_checkpoint();
        while search.step(&mut state_b) {
            let bytes = serde_json::to_vec(&state_b).unwrap();
            state_b = serde_json::from_slice(&bytes).unwrap();
        }
        assert_eq!(
            serde_json::to_vec(&state_a).unwrap(),
            serde_json::to_vec(&state_b).unwrap()
        );
    }
}

#[test]
fn free_spins_rule_genes_evolve_with_math_hash_parity_and_overflow_rejection() {
    for policy in [
        None,
        Some("capped-continuation"),
        Some("natural-limit"),
        Some("pool-exclusion"),
    ] {
        let mut authoring: Value = serde_json::from_str(ORCHARD_FREE_SPINS_JSON).unwrap();
        if let Some(kind) = policy {
            authoring["maximumReturnPolicy"] = json!({"version": 1, "kind": kind});
        }
        let source = resolve_lines(&authoring.to_string()).unwrap();
        assert!(GeneSupport::for_snapshot(&source).free_spins_rules);

        let mut settings = orchard_settings(
            31,
            GeneticConfig {
                preset: GeneticPreset::Custom,
                generations: 2,
                population_size: 6,
                training_rounds: 64,
                holdout_rounds: 256,
                holdout_top_k: 3,
                elitism_count: None,
                tournament_size: None,
                crossover_rate_ppm: None,
                mutation_rate_ppm: None,
                target_stop: None,
            },
        );
        settings.free_spins_rules = Some(FreeSpinsRuleBounds {
            initial_spins: Some(U32Bounds { min: 4, max: 14 }),
            retrigger_spins: Some(U32Bounds { min: 2, max: 10 }),
            initial_multiplier: Some(U32Bounds { min: 1, max: 5 }),
            multiplier_increment: Some(U32Bounds { min: 0, max: 3 }),
        });

        let space = GeneSpace::new(&source, &settings).unwrap();
        let mut genome = space.baseline_genome();
        let fs = genome.free_spins_rules.as_mut().unwrap();
        fs.initial_spins = Some(10);
        fs.retrigger_spins = Some(6);
        fs.initial_multiplier = Some(4);
        fs.multiplier_increment = Some(2);
        let (patched, edits) = space.snapshot_for(&genome).unwrap();
        let fs_edits = edits.free_spins_rules.expect("free spins rule edits");
        assert_eq!(fs_edits.initial_spins, Some(10));
        assert_eq!(fs_edits.retrigger_spins, Some(6));
        assert_eq!(fs_edits.initial_multiplier, Some(4));
        assert_eq!(fs_edits.multiplier_increment, Some(2));

        let mut studio_draft = authoring.clone();
        studio_draft["features"][0]["behavior"]["initialSpins"] = json!(10);
        studio_draft["features"][0]["behavior"]["retriggerSpins"] = json!(6);
        studio_draft["features"][0]["behavior"]["multiplier"]["initial"] = json!(4);
        studio_draft["features"][0]["behavior"]["multiplier"]["increment"] = json!(2);
        let studio = resolve_lines(&studio_draft.to_string()).unwrap();
        assert_eq!(patched.math_hash(), studio.math_hash());
        assert_eq!(patched.canonical_math(), studio.canonical_math());

        // Full GA + holdout run + checkpoint determinism.
        let search = GeneticSearch::new(&source, &settings).unwrap();
        let state_a = search.run_all();
        let mut state_b = search.initial_checkpoint();
        while search.step(&mut state_b) {
            let bytes = serde_json::to_vec(&state_b).unwrap();
            state_b = serde_json::from_slice(&bytes).unwrap();
        }
        assert_eq!(
            serde_json::to_vec(&state_a).unwrap(),
            serde_json::to_vec(&state_b).unwrap()
        );
        let report = search.report(&state_a, None, false);
        assert!(report.holdout_verified);
        assert!(!report.ranked.is_empty());
        for candidate in &report.ranked {
            let (rebuilt, _) = search.snapshot_for(&candidate.genome).unwrap();
            assert_eq!(rebuilt.math_hash(), candidate.snapshot_hash);
        }
    }

    // Overflow validation: huge rule award × huge initialMultiplier exceeds WinRules::normalize_with_multiplier
    // and is safely rejected by snapshot_for(&genome) as Rejection::InvalidSnapshot.
    let mut big_fs: Value =
        serde_json::from_str(include_str!("../fixtures/free-spins-v5.json")).unwrap();
    big_fs["winRules"]["rules"][0]["awards"][0]["amount"] = json!("1000000000000000"); // 10^15 units
    let big_source = resolve_lines(&big_fs.to_string()).unwrap();
    let big_settings = GeneticSettings {
        config: GeneticConfig::quick(),
        max_seconds: None,
        sample_seed: [7; 32],
        cap: Amount(u64::MAX),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: None,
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
        free_spins_rules: Some(FreeSpinsRuleBounds {
            initial_spins: None,
            retrigger_spins: None,
            initial_multiplier: Some(U32Bounds {
                min: 1,
                max: 1_000_000,
            }),
            multiplier_increment: None,
        }),
        mirror_feature_source: None,
        inherited_from_base: BTreeMap::new(),
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Default::default(),
    };
    let big_space = GeneSpace::new(&big_source, &big_settings).unwrap();
    let mut overflow_genome = big_space.baseline_genome();
    overflow_genome
        .free_spins_rules
        .as_mut()
        .unwrap()
        .initial_multiplier = Some(1_000_000);
    assert_eq!(
        big_space.snapshot_for(&overflow_genome).unwrap_err(),
        Rejection::InvalidSnapshot
    );
}

#[test]
fn locked_top_award_repair_non_ascending_line_baseline_and_malformed_counts_safety() {
    // M1: 8-award scatter ladder with locked top award (count 10 locked at 4.0x) and tie
    // on counts 5 & 6 -> repaired random/crossover/mutated genomes have 0 AwardOrder rejections.
    let ladder_draft = json!({
        "version": 1,
        "evaluatorVersion": 4,
        "streamVersion": 1,
        "id": "locked-top-ladder",
        "modeId": "base",
        "winRules": {
            "between": "sum",
            "stack": "highest",
            "wilds": [],
            "multipliers": [],
            "rules": [{
                "id": "scatter-ladder",
                "kind": "scatter",
                "direction": "left-to-right",
                "minimum": 3,
                "priority": 0,
                "exclusive": false,
                "overlap": true,
                "within": "highest",
                "symbols": ["A"],
                "awards": [
                    {"count": 3, "amount": "500000"},
                    {"count": 4, "amount": "1000000"},
                    {"count": 5, "amount": "1500000"},
                    {"count": 6, "amount": "1500000"},
                    {"count": 7, "amount": "2000000"},
                    {"count": 8, "amount": "2500000"},
                    {"count": 9, "amount": "3000000"},
                    {"count": 10, "amount": "4000000"}
                ]
            }]
        },
        "modes": [{
            "id": "base",
            "symbols": ["A", "B"],
            "strips": [["A", "B"], ["A", "B"], ["A", "B"], ["A", "B"], ["A", "B"]],
            "lines": [{"id": "middle", "rows": [1, 1, 1, 1, 1]}],
            // M3: deliberately non-ascending line paytable baseline (5x then 2x)
            "awards": [
                {"symbolId": "A", "count": 3, "amount": ["5"], "quantize": "exact"},
                {"symbolId": "A", "count": 4, "amount": ["2"], "quantize": "exact"}
            ]
        }]
    });
    let ladder_source = resolve_lines(&ladder_draft.to_string()).unwrap();

    // Adjustable counts 3..=9 with upper bound 20x (way above locked count 10 = 4.0x!)
    let rule_awards: Vec<RuleAwardBounds> = (3..=9)
        .map(|count| RuleAwardBounds {
            rule_id: "scatter-ladder".into(),
            count,
            min: Amount(100_000),
            max: Amount(20_000_000),
            increment: Amount(100_000),
        })
        .collect();
    let settings = GeneticSettings {
        config: GeneticConfig::quick(),
        max_seconds: None,
        sample_seed: [41; 32],
        cap: Amount(50_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: None,
        priority: PriorityWeights::prioritize_rtp(),
        awards: Vec::new(),
        counts: vec![
            CountBounds {
                reel: 0,
                symbol_id: "A".into(),
                min: 0,
                max: 2,
            },
            CountBounds {
                reel: 0,
                symbol_id: "B".into(),
                min: 0,
                max: 2,
            },
        ],
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: None,
        feature_weights: None,
        strip_arrangements: Vec::new(),
        rule_awards,
        rule_award_ties: vec![vec![
            RuleAwardKey {
                rule_id: "scatter-ladder".into(),
                count: 5,
            },
            RuleAwardKey {
                rule_id: "scatter-ladder".into(),
                count: 6,
            },
        ]],
        rule_award_order: Vec::new(),
        grid_refill_weights: None,
        grid_collect_weights: Vec::new(),
        free_spins_rules: None,
        mirror_feature_source: None,
        inherited_from_base: BTreeMap::new(),
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Default::default(),
    };

    // L1: Explicit rule_award_order violated by baseline is rejected in GeneSpace::new.
    let mut bad_order = settings.clone();
    bad_order.rule_award_order = vec![[
        RuleAwardKey {
            rule_id: "scatter-ladder".into(),
            count: 7,
        },
        RuleAwardKey {
            rule_id: "scatter-ladder".into(),
            count: 3,
        },
    ]];
    assert!(GeneSpace::new(&ladder_source, &bad_order).is_none());

    let space = GeneSpace::new(&ladder_source, &settings).unwrap();
    // M3: Baseline succeeds despite non-ascending line paytable.
    assert!(space.snapshot_for(&space.baseline_genome()).is_ok());

    // M1: 200 random + 200 crossover + 200 mutated genomes must ALL pass snapshot_for!
    let mut rng = emotiona_contract::optimization::DeterministicRng::new([77; 32]);
    let mut prev = space.baseline_genome();
    for _ in 0..200 {
        let r = space.random_genome(&mut rng);
        assert!(
            space.snapshot_for(&r).is_ok(),
            "random genome failed repair"
        );
        let c = space.crossover(&prev, &r, &mut rng);
        assert!(
            space.snapshot_for(&c).is_ok(),
            "crossover genome failed repair"
        );
        let m = space.mutate(&c, &mut rng, 1.0, 500_000, true);
        assert!(
            space.snapshot_for(&m).is_ok(),
            "mutated genome failed repair"
        );
        prev = r;
    }

    // L2: Malformed reel_counts summing past u32::MAX rejects cleanly without debug panic.
    let mut overflow_counts = space.baseline_genome();
    overflow_counts.reel_counts[0] = vec![u32::MAX, 2];
    assert_eq!(
        space.snapshot_for(&overflow_counts).unwrap_err(),
        Rejection::ReelCountBounds
    );
}

#[test]
fn until_target_exact_reaches_target_and_validates_config() {
    // Small 2x2x2x2x2 = 32 stop classic cyclic draft -> Method::Exact!
    let draft = json!({
        "version": 1,
        "evaluatorVersion": 1,
        "streamVersion": 1,
        "id": "exact-until-target",
        "modeId": "base",
        "modes": [{
            "id": "base",
            "symbols": ["cherry", "lemon"],
            "strips": [
                ["cherry", "lemon"],
                ["cherry", "lemon"],
                ["cherry", "lemon"],
                ["cherry", "lemon"],
                ["cherry", "lemon"]
            ],
            "lines": [{"id": "middle", "rows": [1, 1, 1, 1, 1]}],
            "awards": [
                {"symbolId": "cherry", "count": 3, "amount": ["1"], "quantize": "exact"},
                {"symbolId": "lemon", "count": 3, "amount": ["1"], "quantize": "exact"}
            ]
        }]
    });
    let source = resolve_lines(&draft.to_string()).unwrap();

    // Exact RTP for 3-of-a-kind on 1 middle line with 2-stop reels:
    // Each symbol matches 3+ on 1/8 of stops -> P(cherry >= 3) = 1/8, P(lemon >= 3) = 1/8.
    // Setting cherry=4.0x and lemon=3.68x gives exact RTP = (4.0 + 3.68) / 8 = 0.9600 (96.00%)!
    let base_settings = GeneticSettings {
        config: GeneticConfig {
            preset: GeneticPreset::UntilTarget,
            generations: 200,
            population_size: 16,
            training_rounds: 64,
            holdout_rounds: 256,
            holdout_top_k: 4,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: Some(TargetStopConfig {
                rtp_tolerance_ppm: Some(1_000), // ±0.10pp
                hit_tolerance_ppm: None,
                confirm_rounds: None,
            }),
        },
        max_seconds: Some(600),
        sample_seed: [42; 32],
        cap: Amount(20_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: Some(250_000),
        priority: PriorityWeights::prioritize_rtp(),
        awards: vec![
            AwardBounds {
                symbol_id: "cherry".into(),
                count: 3,
                min: Amount(1_000_000),
                max: Amount(6_000_000),
                increment: Amount(40_000),
            },
            AwardBounds {
                symbol_id: "lemon".into(),
                count: 3,
                min: Amount(1_000_000),
                max: Amount(6_000_000),
                increment: Amount(40_000),
            },
        ],
        counts: vec![],
        ties: vec![],
        award_order: vec![],
        stop_locks: vec![],
        count_locks: vec![],
        base_weights: None,
        feature_weights: None,
        strip_arrangements: vec![],
        rule_awards: vec![],
        rule_award_ties: vec![],
        rule_award_order: vec![],
        grid_refill_weights: None,
        grid_collect_weights: vec![],
        free_spins_rules: None,
        mirror_feature_source: None,
        inherited_from_base: BTreeMap::new(),
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Constraints::default(),
    };

    // Validation checks for TargetStopConfig bounds.
    let mut bad_empty = base_settings.clone();
    bad_empty.config.target_stop = Some(TargetStopConfig {
        rtp_tolerance_ppm: None,
        hit_tolerance_ppm: None,
        confirm_rounds: None,
    });
    assert!(GeneticSearch::new(&source, &bad_empty).is_none());

    let mut bad_too_tight = base_settings.clone();
    bad_too_tight.config.target_stop = Some(TargetStopConfig {
        rtp_tolerance_ppm: Some(50), // below 100 ppm minimum
        hit_tolerance_ppm: None,
        confirm_rounds: None,
    });
    assert!(GeneticSearch::new(&source, &bad_too_tight).is_none());

    let mut bad_confirm = base_settings.clone();
    bad_confirm.config.target_stop = Some(TargetStopConfig {
        rtp_tolerance_ppm: Some(1_000),
        hit_tolerance_ppm: None,
        confirm_rounds: Some(1_000), // below 32_000 minimum
    });
    assert!(GeneticSearch::new(&source, &bad_confirm).is_none());

    let search = GeneticSearch::new(&source, &base_settings).expect("valid until-target search");
    assert_eq!(search.method(), Method::Exact);
    assert!(search.is_until_target());

    let state = search.run_all();
    let report = search.report(&state, None, false);
    assert_eq!(report.stop_reason, StopReason::TargetReached);
    assert!(
        report.generations_completed < 200,
        "exact until-target should terminate well before the 200-gen safety cap, took {}",
        report.generations_completed
    );
    let best = report.ranked.first().expect("ranked candidate");
    assert!(
        search.within_target(&best.training_metrics),
        "winning exact candidate RTP {} must be within ±1,000 ppm of 960,000",
        metrics_rtp_ppm(&best.training_metrics)
    );
}

#[test]
fn until_target_sampled_funnel_compaction_determinism_and_early_finalize() {
    let source = resolve_lines(ORCHARD_FREE_SPINS_JSON).unwrap();

    // 1. Sampled run with fast 32k deep confirm and reachable tolerance should reach target
    //    deterministically across checkpoint boundaries and preserve 32k metrics on winner.
    let settings_hit = orchard_settings(
        73,
        GeneticConfig {
            preset: GeneticPreset::UntilTarget,
            generations: 80,
            population_size: 16,
            training_rounds: 256,
            holdout_rounds: 2_048,
            holdout_top_k: 4,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: Some(TargetStopConfig {
                rtp_tolerance_ppm: Some(50_000),
                hit_tolerance_ppm: Some(50_000),
                confirm_rounds: Some(32_000),
            }),
        },
    );
    let search_hit = GeneticSearch::new(&source, &settings_hit).unwrap();
    let state_a = search_hit.run_all();
    let mut state_b = search_hit.initial_checkpoint();
    while search_hit.step(&mut state_b) {
        let bytes = serde_json::to_vec(&state_b).unwrap();
        state_b = serde_json::from_slice(&bytes).unwrap();
    }
    assert_eq!(
        serde_json::to_vec(&state_a).unwrap(),
        serde_json::to_vec(&state_b).unwrap(),
        "until-target sampled search must be byte-deterministic across checkpoints"
    );
    let report_hit = search_hit.report(&state_a, None, false);
    assert_eq!(report_hit.stop_reason, StopReason::TargetReached);
    assert!(report_hit.holdout_verified);
    assert_eq!(report_hit.confirm_rounds, Some(32_000));
    assert!(
        report_hit.confirmation_checks.unwrap_or(0) >= 1,
        "at least one confirmation check must run before TargetReached"
    );
    assert!(
        report_hit.ranked.iter().any(|c| c
            .holdout_metrics
            .as_ref()
            .is_some_and(|m| m.rounds == 32_000)),
        "confirmed winner must preserve its deep 32,000-round holdout metrics in report.ranked"
    );

    // 2. Early graceful finalize (UserStopped) runs holdout verification and emits valid report.
    let settings_stop = orchard_settings(
        79,
        GeneticConfig {
            preset: GeneticPreset::UntilTarget,
            generations: 80,
            population_size: 8,
            training_rounds: 64,
            holdout_rounds: 512,
            holdout_top_k: 3,
            elitism_count: None,
            tournament_size: None,
            crossover_rate_ppm: None,
            mutation_rate_ppm: None,
            target_stop: Some(TargetStopConfig {
                rtp_tolerance_ppm: Some(100),
                hit_tolerance_ppm: Some(500),
                confirm_rounds: Some(32_000),
            }),
        },
    );
    let search_stop = GeneticSearch::new(&source, &settings_stop).unwrap();
    let mut state_stop = search_stop.initial_checkpoint();
    assert!(search_stop.step(&mut state_stop)); // Gen 0
    assert!(search_stop.step(&mut state_stop)); // Gen 1
    assert!(search_stop.finalize_early(&mut state_stop, StopReason::UserStopped));
    assert!(search_stop.is_complete(&state_stop));
    let report_stop = search_stop.report(&state_stop, None, false);
    assert_eq!(report_stop.stop_reason, StopReason::UserStopped);
    assert!(report_stop.holdout_verified);
    assert!(!report_stop.ranked.is_empty());

    // 3. Long run > 64 generations compacts checkpoint generations to <= 64 and hits SafetyLimit.
    let mut settings_compact = settings_stop;
    settings_compact.config.generations = 70;
    settings_compact.config.population_size = 4;
    settings_compact.config.training_rounds = 32;
    settings_compact.config.holdout_rounds = 256;
    settings_compact.target_rtp = Some(Amount(10_000)); // unreachable 1% RTP to exercise safety cap
    settings_compact.config.target_stop = Some(TargetStopConfig {
        rtp_tolerance_ppm: Some(100),
        hit_tolerance_ppm: None,
        confirm_rounds: Some(32_000),
    });
    let search_compact = GeneticSearch::new(&source, &settings_compact).unwrap();
    let state_compact = search_compact.run_all();
    assert!(
        state_compact.generations.len() <= 64,
        "checkpoint generations must compact to <= 64, got {}",
        state_compact.generations.len()
    );
    assert_eq!(state_compact.generations[0].generation, 0);
    assert_eq!(state_compact.completed_generation_count(), 70);
    let report_compact = search_compact.report(&state_compact, None, false);
    assert_eq!(report_compact.stop_reason, StopReason::SafetyLimit);
    assert_eq!(report_compact.generations_completed, 70);
    assert!(report_compact.holdout_verified);
}
