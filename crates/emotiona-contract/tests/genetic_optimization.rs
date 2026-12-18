use std::collections::BTreeMap;

use emotiona_contract::{
    Amount,
    optimization::{
        ArrangementLimit, AwardBounds, AwardKey, CountBounds, ExactLoss, GeneSpace, GeneSupport,
        GeneticConfig, GeneticPreset, GeneticSearch, GeneticSettings, Method, Metrics,
        PriorityWeights, StopLock, StripArrangementBounds, SupportBlockReason, WeightBounds,
        WeightGeneSpec, derive_seeds, measure_seeds_fast, metrics_hit_ppm, metrics_rtp_ppm,
    },
    resolution::{ResolvedSnapshot, resolve_lines},
    round::{Rules, play_resolved_round},
};
use serde_json::{Value, json};

const ORCHARD_FREE_SPINS_JSON: &str = include_str!("fixtures/orchard-free-spins.json");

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
        mirror_feature_source: None,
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
        mirror_feature_source: None,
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
            blocked_reason: None,
        }
    );

    // 7. MaximumReturnPolicy blocks all genes
    let mut mrp: Value = serde_json::from_str(ORCHARD_FREE_SPINS_JSON).unwrap();
    mrp["maximumReturnPolicy"] = json!({"version": 1, "kind": "natural-limit"});
    let mrp = resolve_lines(&mrp.to_string()).unwrap();
    assert_eq!(
        GeneSupport::for_snapshot(&mrp),
        GeneSupport {
            awards: false,
            reel_counts: false,
            base_weights: false,
            feature_weights: false,
            strip_arrangement: false,
            blocked_reason: Some(SupportBlockReason::MaximumReturnPolicy),
        }
    );
    let settings = orchard_settings(7, GeneticConfig::quick());
    assert!(GeneticSearch::new(&mrp, &settings).is_none());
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
        ref_payouts.insert(payout);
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
    let metrics = Metrics {
        rounds: 100,
        hits: 30,
        total_units: 91_000_000,
        distinct_payouts: 8,
    };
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
        mirror_feature_source: None,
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
        mirror_feature_source: None,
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
