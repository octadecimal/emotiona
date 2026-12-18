use emotiona_contract::{
    Amount,
    optimization::{
        ArrangementLimit, AwardBounds, AwardKey, CompactGenome, Constraints, CountBounds,
        FeatureInheritance, GeneSupport, GeneticConfig, GeneticSearch, GeneticSettings, Method,
        Metrics, PriorityWeights, Rejection, StepOutcome, StopLock, StripArrangementGene,
        WeightBounds, WeightGeneScope, exact_weighted_loss,
    },
    resolution::{read_canonical_lines, resolve_lines},
    round::{Rules, play_resolved_round},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::time::Instant;

fn orchard_draft() -> Value {
    serde_json::from_str(include_str!("fixtures/orchard-free-spins.json")).unwrap()
}

fn orchard_settings(seed_byte: u8, config: GeneticConfig) -> GeneticSettings {
    // Unlock Awards (0.1x steps, Star exempt from cross-tier order, same-symbol
    // progression enforced automatically by GeneSpace), Base Reel Counts (keeping
    // 1 Star stop locked per reel), and Free Spins independent weights.
    let draft = orchard_draft();
    let base = &draft["modes"][0];
    let strips = base["strips"].as_array().unwrap();

    let mut stop_locks = Vec::new();
    let mut counts = Vec::new();
    for (reel, strip_val) in strips.iter().enumerate() {
        let strip: Vec<&str> = strip_val
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        for (stop, &sym) in strip.iter().enumerate() {
            if sym == "star" {
                stop_locks.push(StopLock { reel, stop });
            }
        }
        // Keep star fixed at 1 via stop lock; let cherry/lemon/bell/diamond/seven vary.
        for sym in ["cherry", "lemon", "bell", "diamond", "seven"] {
            counts.push(CountBounds {
                reel,
                symbol_id: sym.to_owned(),
                min: 1,
                max: 6,
            });
        }
    }

    let awards = vec![
        AwardBounds {
            symbol_id: "cherry".into(),
            count: 3,
            min: Amount(200_000),
            max: Amount(1_500_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "cherry".into(),
            count: 4,
            min: Amount(500_000),
            max: Amount(2_000_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "cherry".into(),
            count: 5,
            min: Amount(1_000_000),
            max: Amount(3_000_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "lemon".into(),
            count: 3,
            min: Amount(500_000),
            max: Amount(2_000_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "lemon".into(),
            count: 4,
            min: Amount(1_000_000),
            max: Amount(3_000_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "lemon".into(),
            count: 5,
            min: Amount(1_500_000),
            max: Amount(4_000_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "bell".into(),
            count: 3,
            min: Amount(1_000_000),
            max: Amount(3_500_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "bell".into(),
            count: 4,
            min: Amount(1_500_000),
            max: Amount(4_500_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "bell".into(),
            count: 5,
            min: Amount(2_000_000),
            max: Amount(5_500_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "star".into(),
            count: 3,
            min: Amount(500_000),
            max: Amount(2_500_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "star".into(),
            count: 4,
            min: Amount(1_000_000),
            max: Amount(3_000_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "star".into(),
            count: 5,
            min: Amount(1_500_000),
            max: Amount(4_000_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "diamond".into(),
            count: 3,
            min: Amount(1_500_000),
            max: Amount(4_000_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "diamond".into(),
            count: 4,
            min: Amount(2_000_000),
            max: Amount(5_000_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "diamond".into(),
            count: 5,
            min: Amount(2_500_000),
            max: Amount(6_000_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "seven".into(),
            count: 3,
            min: Amount(1_500_000),
            max: Amount(5_000_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "seven".into(),
            count: 4,
            min: Amount(2_000_000),
            max: Amount(6_000_000),
            increment: Amount(100_000),
        },
        AwardBounds {
            symbol_id: "seven".into(),
            count: 5,
            min: Amount(2_500_000),
            max: Amount(7_000_000),
            increment: Amount(100_000),
        },
    ];

    // Cross-tier order for non-scatter symbols (star is exempt as FS trigger).
    let tiers = ["cherry", "lemon", "bell", "diamond", "seven"];
    let mut award_order = Vec::new();
    for count in [3, 4, 5] {
        for pair in tiers.windows(2) {
            award_order.push([
                AwardKey {
                    symbol_id: pair[0].into(),
                    count,
                },
                AwardKey {
                    symbol_id: pair[1].into(),
                    count,
                },
            ]);
        }
    }

    let feature_weights = Some(WeightGeneScope {
        baseline: vec![
            ("bell".into(), 40),
            ("cherry".into(), 16),
            ("diamond".into(), 16),
            ("lemon".into(), 12),
            ("seven".into(), 12),
            ("star".into(), 4),
        ],
        bounds: vec![
            WeightBounds {
                symbol_id: "bell".into(),
                min: 8,
                max: 60,
            },
            WeightBounds {
                symbol_id: "cherry".into(),
                min: 4,
                max: 48,
            },
            WeightBounds {
                symbol_id: "diamond".into(),
                min: 4,
                max: 48,
            },
            WeightBounds {
                symbol_id: "lemon".into(),
                min: 4,
                max: 48,
            },
            WeightBounds {
                symbol_id: "seven".into(),
                min: 4,
                max: 48,
            },
            WeightBounds {
                symbol_id: "star".into(),
                min: 1,
                max: 16,
            },
        ],
    });

    GeneticSettings {
        config,
        sample_seed: [seed_byte; 32],
        cap: Amount(10_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: Some(350_000),
        priority: PriorityWeights::default(),
        awards,
        counts,
        ties: vec![vec![
            AwardKey {
                symbol_id: "lemon".into(),
                count: 4,
            },
            AwardKey {
                symbol_id: "star".into(),
                count: 4,
            },
        ]],
        award_order,
        stop_locks,
        count_locks: Vec::new(),
        base_weights: None,
        feature_weights,
        feature_inheritance: None,
        strip_arrangements: Vec::new(),
        constraints: Constraints::default(),
    }
}

#[test]
fn orchard_free_spins_canonical_patcher_matches_studio_resolution_byte_for_byte() {
    let mut draft = orchard_draft();
    let source = resolve_lines(&draft.to_string()).unwrap();
    let settings = orchard_settings(
        7,
        GeneticConfig {
            generations: 2,
            population_size: 8,
            training_rounds: 32,
            holdout_rounds: 128,
            ..GeneticConfig::default()
        },
    );
    let search = GeneticSearch::new(&source, &settings).unwrap();
    let space = search.gene_space();

    // Start from baseline genome and mutate Awards (Cherry 3x is group index 3 because
    // awards are sorted alphabetically: bell 3/4/5, cherry 3/4/5, ...),
    // Base Reel Counts (reel 0), and Free Spins Weights simultaneously.
    let mut genome = space.baseline_genome();
    genome.award_groups[3] = Amount(700_000); // cherry 3x: 0.5x -> 0.7x
    // Transfer 1 stop on Reel 0 from lemon to cherry (symbols sorted: bell, cherry, diamond, lemon, seven)
    genome.reel_counts[0][1] += 1; // cherry: 4 -> 5
    genome.reel_counts[0][3] -= 1; // lemon: 3 -> 2
    // Adjust FS weights: bell 40 -> 32, star 4 -> 6
    genome.feature_weights[0] = 32; // bell
    genome.feature_weights[5] = 6; // star

    let (patched, edits) = search.snapshot_for(&genome).unwrap();
    assert!(!edits.awards.is_empty());
    assert!(!edits.counts.is_empty());
    assert!(!edits.feature_weights.is_empty());

    // Apply the exact same edits to the Studio authoring JSON and resolve through resolve_lines.
    let base_mode = &mut draft["modes"][0];
    base_mode["strips"] = json!(patched.snapshot().definition.strips);
    for award in base_mode["awards"].as_array_mut().unwrap() {
        if award["symbolId"] == "cherry" && award["count"] == 3 {
            award["amount"] = json!(["0.7"]);
        }
    }
    draft["modes"][1]["independentWeights"] = json!([
        ["bell", 32],
        ["cherry", 16],
        ["diamond", 16],
        ["lemon", 12],
        ["seven", 12],
        ["star", 6]
    ]);

    let studio_resolved = resolve_lines(&draft.to_string()).unwrap();
    assert_eq!(patched.canonical_math(), studio_resolved.canonical_math());
    assert_eq!(patched.math_hash(), studio_resolved.math_hash());
    assert_eq!(
        read_canonical_lines(patched.canonical_math())
            .unwrap()
            .math_hash(),
        studio_resolved.math_hash()
    );
}

#[test]
fn free_spins_without_override_mirrors_base_strips_and_awards_byte_for_byte() {
    let mut draft = orchard_draft();
    // Remove independentWeights override from free-spins mode so it inherits base cyclic strips.
    draft["modes"][1]
        .as_object_mut()
        .unwrap()
        .remove("independentWeights");
    let source = resolve_lines(&draft.to_string()).unwrap();
    let support = GeneSupport::for_snapshot(&source);
    assert!(support.awards);
    assert!(support.reel_counts);
    assert!(!support.feature_weights);

    let mut settings = orchard_settings(
        9,
        GeneticConfig {
            generations: 2,
            population_size: 6,
            training_rounds: 32,
            holdout_rounds: 128,
            ..GeneticConfig::default()
        },
    );
    settings.feature_weights = None;
    settings.feature_inheritance = Some(FeatureInheritance {
        awards: true,
        strips: true,
        base_weights: false,
    });

    let search = GeneticSearch::new(&source, &settings).unwrap();
    let mut genome = search.gene_space().baseline_genome();
    genome.award_groups[3] = Amount(600_000); // cherry 3x: 0.5x -> 0.6x
    genome.reel_counts[0][1] += 1; // cherry +1
    genome.reel_counts[0][3] -= 1; // lemon -1

    let (patched, _) = search.snapshot_for(&genome).unwrap();
    draft["modes"][0]["strips"] = json!(patched.snapshot().definition.strips);
    for award in draft["modes"][0]["awards"].as_array_mut().unwrap() {
        if award["symbolId"] == "cherry" && award["count"] == 3 {
            award["amount"] = json!(["0.6"]);
        }
    }
    let studio_resolved = resolve_lines(&draft.to_string()).unwrap();
    assert_eq!(patched.canonical_math(), studio_resolved.canonical_math());
    assert_eq!(patched.math_hash(), studio_resolved.math_hash());
}

#[test]
fn gene_support_matrix_blocks_incompatible_scopes_and_maximum_return_policy() {
    // 1. MaximumReturnPolicy is blocked in Slice 1.
    let mut capped = orchard_draft();
    capped["maximumReturnPolicy"] = json!({"version": 1, "kind": "natural-limit"});
    let capped_source = resolve_lines(&capped.to_string()).unwrap();
    let support = GeneSupport::for_snapshot(&capped_source);
    assert!(!support.awards && !support.reel_counts && !support.feature_weights);
    let settings = orchard_settings(
        1,
        GeneticConfig {
            generations: 2,
            population_size: 6,
            training_rounds: 32,
            holdout_rounds: 128,
            ..GeneticConfig::default()
        },
    );
    assert!(GeneticSearch::new(&capped_source, &settings).is_none());

    // 2. Classic cyclic blocks base_weights and feature_weights, and blocks counts + strip_arrangement on same reel.
    let classic = resolve_lines(
        &json!({
            "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
            "id": "classic", "modeId": "base",
            "modes": [{
                "id": "base", "symbols": ["A", "B"],
                "strips": [["A","B","A"], ["A","B"], ["A","B"], ["A"], ["A"]],
                "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
                "awards": [{"symbolId":"A","count":3,"amount":["2"],"quantize":"exact"}]
            }]
        })
        .to_string(),
    )
    .unwrap();
    let conflict = GeneticSettings {
        config: GeneticConfig {
            generations: 2,
            population_size: 6,
            training_rounds: 16,
            holdout_rounds: 0,
            ..GeneticConfig::default()
        },
        sample_seed: [2; 32],
        cap: Amount(5_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: Some(350_000),
        priority: PriorityWeights::default(),
        awards: Vec::new(),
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
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: None,
        feature_weights: None,
        feature_inheritance: None,
        strip_arrangements: vec![StripArrangementGene {
            reel: 0,
            min_length: 3,
            max_length: 3,
            limits: vec![ArrangementLimit {
                symbol_id: "B".into(),
                min_separation: 0,
                max_stack: 1,
                max_visible: 3,
            }],
        }],
        constraints: Constraints::default(),
    };
    assert!(GeneticSearch::new(&classic, &conflict).is_none());

    // Valid when counts and strip_arrangements target different reels.
    let mut valid_split = conflict;
    valid_split.strip_arrangements[0].reel = 1;
    valid_split.strip_arrangements[0].min_length = 2;
    valid_split.strip_arrangements[0].max_length = 2;
    let search = GeneticSearch::new(&classic, &valid_split).unwrap();
    assert_eq!(search.method(), Method::Exact);
    assert_eq!(search.holdout_steps(), 0);
}

#[test]
fn exact_weighted_loss_matches_fit_ranking_fractions_and_deduplicates_gcd_weights() {
    // Check exact arithmetic against fit-ranking.ts formula:
    // rtp = 950_000 / 1_000_000 = 0.95, target_rtp = 0.96 -> gap = 0.01 -> /0.05 = 1/5
    // hit = 35 / 100 = 0.35, target_hit = 0.35 -> gap = 0
    // edits = 2 / 10 = 1/5
    // diversity = (16 - 8) / 16 = 1/2
    // weights = { rtp: 85, hit: 25, edits: 10, diversity: 10 }, total = 130
    // weighted = (85*(1/5) + 25*0 + 10*(1/5) + 10*(1/2)) / 130 = (17 + 2 + 5) / 130 = 24 / 130 = 12 / 65
    let metrics = Metrics {
        rounds: 100,
        hits: 35,
        total_units: 95_000_000,
        distinct_payouts: 8,
    };
    let loss = exact_weighted_loss(
        &metrics,
        2,
        10,
        Some(Amount(960_000)),
        Some(350_000),
        PriorityWeights {
            rtp: 85,
            hit: 25,
            edits: 10,
            diversity: 10,
        },
    );
    assert_eq!(loss.numerator, 12);
    assert_eq!(loss.denominator, 65);

    // GCD-equivalent independent weights must produce identical snapshot_hash
    // and deduplicate cleanly in the archive.
    let indep = resolve_lines(
        &json!({
            "version": 1, "evaluatorVersion": 3, "streamVersion": 1,
            "id": "indep", "modeId": "base",
            "modes": [{
                "id": "base", "symbols": ["A", "B"],
                "independentWeights": [["A", 2], ["B", 4]],
                "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
                "awards": [{"symbolId":"A","count":3,"amount":["2"],"quantize":"exact"}]
            }]
        })
        .to_string(),
    )
    .unwrap();
    let settings = GeneticSettings {
        config: GeneticConfig {
            generations: 4,
            population_size: 8,
            training_rounds: 32,
            holdout_rounds: 128,
            ..GeneticConfig::default()
        },
        sample_seed: [11; 32],
        cap: Amount(5_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: Some(350_000),
        priority: PriorityWeights::default(),
        awards: Vec::new(),
        counts: Vec::new(),
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: Some(WeightGeneScope {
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
        feature_inheritance: None,
        strip_arrangements: Vec::new(),
        constraints: Constraints::default(),
    };
    let search = GeneticSearch::new(&indep, &settings).unwrap();
    let g1 = CompactGenome {
        base_weights: vec![1, 2], // 2 edits, GCD-equivalent to baseline [2, 4]
        ..CompactGenome::default()
    };
    let g2 = CompactGenome {
        base_weights: vec![2, 4], // 0 edits
        ..CompactGenome::default()
    };
    let (s1, e1) = search.snapshot_for(&g1).unwrap();
    let (s2, e2) = search.snapshot_for(&g2).unwrap();
    assert_eq!(s1.math_hash(), s2.math_hash());
    assert_eq!(e1.count(), 2);
    assert_eq!(e2.count(), 0);

    let checkpoint = search.run_to_completion();
    let hashes: Vec<&str> = checkpoint
        .archive
        .iter()
        .map(|c| c.snapshot_hash.as_str())
        .collect();
    let unique: std::collections::BTreeSet<&str> = hashes.iter().copied().collect();
    assert_eq!(
        hashes.len(),
        unique.len(),
        "archive must deduplicate by snapshot_hash"
    );
}

#[test]
fn checkpoints_and_reports_are_byte_identical_across_batch_boundaries() {
    let source = resolve_lines(&orchard_draft().to_string()).unwrap();
    let settings = orchard_settings(
        42,
        GeneticConfig {
            generations: 5,
            population_size: 8,
            training_rounds: 32,
            holdout_rounds: 128,
            holdout_top_k: 4,
            ..GeneticConfig::default()
        },
    );
    let search = GeneticSearch::new(&source, &settings).unwrap();
    assert_eq!(search.total_steps(), 6);

    // Run 1: uninterrupted run_to_completion
    let full_cp = search.run_to_completion();
    let full_cp_bytes = serde_json::to_vec(&full_cp).unwrap();
    let full_report_bytes = serde_json::to_vec(&search.report(&full_cp, false)).unwrap();

    // Run 2: step-by-step with JSON checkpoint round-trip after every single step
    let mut stepped_cp = search.initial_checkpoint();
    for expected_step in 1..=search.total_steps() {
        let progressed = search.step(&mut stepped_cp);
        assert!(progressed);
        assert_eq!(stepped_cp.completed_steps, expected_step);
        let bytes = serde_json::to_vec(&stepped_cp).unwrap();
        stepped_cp = serde_json::from_slice(&bytes).unwrap();
    }
    assert!(!search.step(&mut stepped_cp));
    assert_eq!(serde_json::to_vec(&stepped_cp).unwrap(), full_cp_bytes);
    assert_eq!(
        serde_json::to_vec(&search.report(&stepped_cp, false)).unwrap(),
        full_report_bytes
    );
}

#[test]
fn rejections_are_accounted_honestly_without_fabricating_swarm_coordinates() {
    let source = resolve_lines(&orchard_draft().to_string()).unwrap();
    let mut settings = orchard_settings(
        13,
        GeneticConfig {
            generations: 3,
            population_size: 6,
            training_rounds: 24,
            holdout_rounds: 128,
            ..GeneticConfig::default()
        },
    );
    // Require an impossible/unobserved exact payout so trials get rejected honestly.
    settings.constraints.required_payouts = vec![Amount(9_999_999)];
    let search = GeneticSearch::new(&source, &settings).unwrap();
    let cp = search.run_to_completion();
    assert!(
        cp.total_rejections
            .get(&Rejection::RequiredPayoutUnobserved)
            .copied()
            .unwrap_or(0)
            > 0
    );
    for snapshot in &cp.generations {
        assert!(
            snapshot.population.is_empty(),
            "rejected trials must never fabricate Swarm coordinates"
        );
    }
}

#[test]
fn orchard_free_spins_ga_champion_beats_baseline_on_independent_holdout() {
    let source = resolve_lines(&orchard_draft().to_string()).unwrap();
    let settings = orchard_settings(
        0x4f,
        GeneticConfig {
            generations: 16,
            population_size: 16,
            elite_count: 2,
            tournament_k: 3,
            crossover_pct: 75,
            mutation_pct: 35,
            training_rounds: 512,
            holdout_rounds: 8_192,
            holdout_top_k: 8,
            max_seconds: Some(120),
        },
    );
    let search = GeneticSearch::new(&source, &settings).unwrap();
    let checkpoint = search.run_to_completion();
    let report = search.report(&checkpoint, false);

    assert!(report.holdout_verified);
    let base_holdout = report
        .baseline_holdout
        .as_ref()
        .expect("baseline holdout metrics present");
    assert_eq!(base_holdout.metrics.rounds, 8_192);
    assert!(base_holdout.rtp_ci95_half_ppm > 0);
    assert!(base_holdout.hit_ci95_low_ppm < base_holdout.hit_ci95_high_ppm);

    let champion = report
        .ranked
        .first()
        .expect("at least one holdout-verified champion");
    let (reconstructed, _) = search.snapshot_for(&champion.genome).unwrap();
    assert_eq!(reconstructed.math_hash(), champion.snapshot_hash);

    let base_holdout_loss = exact_weighted_loss(
        &base_holdout.metrics,
        0,
        report.eligible_edits,
        settings.target_rtp,
        settings.target_hit_ppm,
        settings.priority,
    );
    let champ_holdout_loss = champion.holdout_loss.expect("champion has holdout_loss");
    assert!(
        champ_holdout_loss < base_holdout_loss,
        "expected holdout-verified champion loss ({:.4}) to beat baseline holdout loss ({:.4})",
        champ_holdout_loss.to_f64(),
        base_holdout_loss.to_f64()
    );
}

#[test]
fn mutation_pct_never_panics_across_low_values_and_single_generation() {
    let source = resolve_lines(&orchard_draft().to_string()).unwrap();
    for pct in 1..=25 {
        for generations in [1, 4] {
            let settings = orchard_settings(
                pct as u8,
                GeneticConfig {
                    generations,
                    population_size: 6,
                    elite_count: 1,
                    mutation_pct: pct,
                    training_rounds: 16,
                    holdout_rounds: 128,
                    holdout_top_k: 2,
                    ..GeneticConfig::default()
                },
            );
            let search = GeneticSearch::new(&source, &settings).unwrap();
            let cp = search.run_to_completion();
            assert_eq!(cp.completed_steps, search.total_steps());
        }
    }
}

#[test]
fn explicit_free_spins_weight_override_does_not_leak_base_weight_edits() {
    let mut draft = orchard_draft();
    // Base uses independentWeights and Free Spins has an explicit override that
    // initially copies the exact same weights (matching Studio's Override button).
    let base_obj = draft["modes"][0].as_object_mut().unwrap();
    base_obj.remove("strips");
    base_obj.insert(
        "independentWeights".into(),
        json!([
            ["bell", 20],
            ["cherry", 20],
            ["diamond", 20],
            ["lemon", 20],
            ["seven", 10],
            ["star", 10]
        ]),
    );
    draft["modes"][1]["independentWeights"] = json!([
        ["bell", 20],
        ["cherry", 20],
        ["diamond", 20],
        ["lemon", 20],
        ["seven", 10],
        ["star", 10]
    ]);
    let source = resolve_lines(&draft.to_string()).unwrap();
    let settings = GeneticSettings {
        config: GeneticConfig {
            generations: 2,
            population_size: 6,
            training_rounds: 16,
            holdout_rounds: 128,
            ..GeneticConfig::default()
        },
        sample_seed: [33; 32],
        cap: Amount(10_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: Some(350_000),
        priority: PriorityWeights::default(),
        awards: Vec::new(),
        counts: Vec::new(),
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: Some(WeightGeneScope {
            baseline: vec![
                ("bell".into(), 20),
                ("cherry".into(), 20),
                ("diamond".into(), 20),
                ("lemon".into(), 20),
                ("seven".into(), 10),
                ("star".into(), 10),
            ],
            bounds: vec![WeightBounds {
                symbol_id: "bell".into(),
                min: 5,
                max: 40,
            }],
        }),
        feature_weights: None,
        feature_inheritance: None,
        strip_arrangements: Vec::new(),
        constraints: Constraints::default(),
    };
    let search = GeneticSearch::new(&source, &settings).unwrap();
    let mut genome = search.gene_space().baseline_genome();
    genome.base_weights[0] = 35; // mutate base bell weight only
    let (patched, edits) = search.snapshot_for(&genome).unwrap();
    assert_eq!(edits.base_weights.len(), 1);
    assert!(edits.feature_weights.is_empty());

    // Update ONLY base mode in Studio draft and verify math_hash matches byte-for-byte.
    draft["modes"][0]["independentWeights"] = json!([
        ["bell", 35],
        ["cherry", 20],
        ["diamond", 20],
        ["lemon", 20],
        ["seven", 10],
        ["star", 10]
    ]);
    let studio_resolved = resolve_lines(&draft.to_string()).unwrap();
    assert_eq!(patched.math_hash(), studio_resolved.math_hash());
}

#[test]
fn unplayable_baseline_never_reports_holdout_verified() {
    let mut draft = orchard_draft();
    // Guaranteed infinite retrigger with zero payouts hits StepLimit on every round
    // (removing star line awards prevents HardCap from stopping the loop early).
    draft["freeSpins"]["entryThreshold"] = json!(1);
    draft["freeSpins"]["retriggerThreshold"] = json!(1);
    draft["freeSpins"]["initialSpins"] = json!(10);
    draft["freeSpins"]["retriggerSpins"] = json!(10);
    draft["modes"][0]["awards"]
        .as_array_mut()
        .unwrap()
        .retain(|a| a["symbolId"] != "star");
    draft["modes"][0]["strips"] = json!([
        ["star", "star", "star"],
        ["star", "star", "star"],
        ["star", "star", "star"],
        ["star", "star", "star"],
        ["star", "star", "star"]
    ]);
    draft["modes"][1]["independentWeights"] = json!([["star", 1]]);
    let source = resolve_lines(&draft.to_string()).unwrap();
    let settings = GeneticSettings {
        config: GeneticConfig {
            generations: 2,
            population_size: 4,
            elite_count: 1,
            training_rounds: 16,
            holdout_rounds: 128,
            holdout_top_k: 2,
            ..GeneticConfig::default()
        },
        sample_seed: [77; 32],
        cap: Amount(10_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: Some(350_000),
        priority: PriorityWeights::default(),
        awards: vec![AwardBounds {
            symbol_id: "cherry".into(),
            count: 3,
            min: Amount(200_000),
            max: Amount(1_500_000),
            increment: Amount(100_000),
        }],
        counts: Vec::new(),
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: None,
        feature_weights: None,
        feature_inheritance: None,
        strip_arrangements: Vec::new(),
        constraints: Constraints::default(),
    };
    let search = GeneticSearch::new(&source, &settings).unwrap();
    let cp = search.run_to_completion();
    let report = search.report(&cp, false);
    assert!(!report.holdout_verified);
    assert!(report.baseline_holdout.is_none());
    assert!(report.ranked.is_empty());
    assert!(
        report
            .rejections
            .get(&Rejection::IncompleteNaturalEvidence)
            .copied()
            .unwrap_or(0)
            > 0
    );
}

#[test]
fn strip_arrangement_search_explores_shrink_grow_and_swap_lengths() {
    let source = resolve_lines(
        &json!({
            "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
            "id": "arr-len", "modeId": "base",
            "modes": [{
                "id": "base", "symbols": ["A", "B", "C"],
                "strips": [
                    ["A", "B", "C", "A", "B", "C"],
                    ["A", "B", "C", "A", "B", "C"],
                    ["A", "B", "C", "A", "B", "C"],
                    ["A", "B", "C", "A", "B", "C"],
                    ["A", "B", "C", "A", "B", "C"]
                ],
                "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
                "awards": [
                    {"symbolId":"A","count":3,"amount":["2"],"quantize":"exact"},
                    {"symbolId":"B","count":3,"amount":["1"],"quantize":"exact"}
                ]
            }]
        })
        .to_string(),
    )
    .unwrap();

    for (min_length, max_length, expect_shorter, expect_longer) in
        [(3, 6, true, false), (6, 9, false, true), (3, 9, true, true)]
    {
        let settings = GeneticSettings {
            config: GeneticConfig {
                generations: 8,
                population_size: 16,
                elite_count: 2,
                mutation_pct: 60,
                training_rounds: 32,
                holdout_rounds: 128,
                holdout_top_k: 4,
                ..GeneticConfig::default()
            },
            sample_seed: [55; 32],
            cap: Amount(5_000_000),
            target_rtp: Some(Amount(960_000)),
            target_hit_ppm: Some(350_000),
            priority: PriorityWeights::default(),
            awards: Vec::new(),
            counts: Vec::new(),
            ties: Vec::new(),
            award_order: Vec::new(),
            stop_locks: Vec::new(),
            count_locks: Vec::new(),
            base_weights: None,
            feature_weights: None,
            feature_inheritance: None,
            strip_arrangements: vec![StripArrangementGene {
                reel: 0,
                min_length,
                max_length,
                limits: Vec::new(),
            }],
            constraints: Constraints::default(),
        };
        let search = GeneticSearch::new(&source, &settings).unwrap();
        let cp = search.run_to_completion();
        let lengths: Vec<usize> = cp
            .archive
            .iter()
            .map(|c| c.genome.strip_patches[0].length)
            .collect();
        if expect_shorter {
            assert!(
                lengths.iter().any(|&len| len < 6),
                "expected shrink below 6 for range {min_length}..={max_length}, saw {lengths:?}"
            );
        }
        if expect_longer {
            assert!(
                lengths.iter().any(|&len| len > 6),
                "expected grow above 6 for range {min_length}..={max_length}, saw {lengths:?}"
            );
        }
    }
}

#[test]
fn config_defaults_work_caps_bounds_and_deadline_are_enforced() {
    let empty_cfg: GeneticConfig = serde_json::from_value(json!({})).unwrap();
    assert_eq!(empty_cfg, GeneticConfig::default());
    assert_eq!(empty_cfg.max_seconds, Some(60));

    let source = resolve_lines(&orchard_draft().to_string()).unwrap();

    // holdout_top_k > 8 rejected
    let mut bad_top_k = orchard_settings(
        1,
        GeneticConfig {
            holdout_top_k: 9,
            training_rounds: 32,
            holdout_rounds: 128,
            ..GeneticConfig::default()
        },
    );
    assert!(GeneticSearch::new(&source, &bad_top_k).is_none());

    // holdout_rounds == 0 rejected on sampled run
    bad_top_k.config.holdout_top_k = 4;
    bad_top_k.config.holdout_rounds = 0;
    assert!(GeneticSearch::new(&source, &bad_top_k).is_none());

    // Excessive training work rejected (64 * 64 * 4096 = 16.7M > 2.5M cap)
    bad_top_k.config.holdout_rounds = 128;
    bad_top_k.config.generations = 64;
    bad_top_k.config.population_size = 64;
    bad_top_k.config.training_rounds = 4096;
    assert!(GeneticSearch::new(&source, &bad_top_k).is_none());

    // Hard RTP bounds on sampled runs return IncompleteNaturalEvidence (matching v1)
    let mut bounded = orchard_settings(
        5,
        GeneticConfig {
            generations: 2,
            population_size: 4,
            elite_count: 1,
            training_rounds: 16,
            holdout_rounds: 128,
            holdout_top_k: 2,
            ..GeneticConfig::default()
        },
    );
    bounded.constraints.min_rtp = Some(Amount(900_000));
    let search = GeneticSearch::new(&source, &bounded).unwrap();
    let cp = search.run_to_completion();
    assert!(
        cp.total_rejections
            .get(&Rejection::IncompleteNaturalEvidence)
            .copied()
            .unwrap_or(0)
            > 0
    );

    // Expired deadline stops cleanly without mutating checkpoint
    let normal = orchard_settings(
        6,
        GeneticConfig {
            generations: 2,
            population_size: 4,
            elite_count: 1,
            training_rounds: 16,
            holdout_rounds: 128,
            holdout_top_k: 2,
            ..GeneticConfig::default()
        },
    );
    let search = GeneticSearch::new(&source, &normal).unwrap();
    let mut cp = search.initial_checkpoint();
    assert_eq!(
        search.step_with_deadline(&mut cp, Some(Instant::now())),
        StepOutcome::TimedOut
    );
    assert_eq!(cp.completed_steps, 0);
}

#[test]
fn win_rules_topology_and_grid_effects_patch_canonically() {
    // 1. Win Rules v4
    let wr_fixture: Value =
        serde_json::from_str(include_str!("fixtures/win-rules-v4.json")).unwrap();
    let mut win_rules: Value = wr_fixture["draft"].clone();
    let wr_source = resolve_lines(&win_rules.to_string()).unwrap();
    let first_award = &wr_source.snapshot().definition.awards[0];
    let wr_settings = GeneticSettings {
        config: GeneticConfig {
            generations: 1,
            population_size: 4,
            elite_count: 1,
            training_rounds: 16,
            holdout_rounds: 128,
            holdout_top_k: 2,
            ..GeneticConfig::default()
        },
        sample_seed: [21; 32],
        cap: Amount(10_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: Some(350_000),
        priority: PriorityWeights::default(),
        awards: vec![AwardBounds {
            symbol_id: first_award.symbol_id.clone(),
            count: first_award.count,
            min: first_award.amount,
            max: Amount(first_award.amount.0 + 1_000_000),
            increment: Amount(500_000),
        }],
        counts: Vec::new(),
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: None,
        feature_weights: None,
        feature_inheritance: None,
        strip_arrangements: Vec::new(),
        constraints: Constraints::default(),
    };
    let wr_search = GeneticSearch::new(&wr_source, &wr_settings).unwrap();
    let mut wr_genome = wr_search.gene_space().baseline_genome();
    wr_genome.award_groups[0] = Amount(first_award.amount.0 + 500_000);
    let (wr_patched, _) = wr_search.snapshot_for(&wr_genome).unwrap();
    for award in win_rules["modes"][0]["awards"].as_array_mut().unwrap() {
        if award["symbolId"] == first_award.symbol_id && award["count"] == first_award.count {
            let next_str = format!(
                "{:.6}",
                (first_award.amount.0 + 500_000) as f64 / 1_000_000.0
            );
            award["amount"] = json!([next_str.trim_end_matches('0').trim_end_matches('.')]);
        }
    }
    assert_eq!(
        wr_patched.math_hash(),
        resolve_lines(&win_rules.to_string()).unwrap().math_hash()
    );

    // 2. Topology v6 (non-line-only blocks line awards, allows reel counts)
    let mut topo: Value =
        serde_json::from_str(include_str!("fixtures/seeded-lines-v1.json")).unwrap();
    topo["evaluatorVersion"] = json!(6);
    topo["winRules"] = json!({
        "between": "sum", "stack": "highest", "wilds": [], "multipliers": [],
        "layout": {"heights": [3, 2, 3, 1, 1], "inactive": [[0, 1]]},
        "rules": [{
            "id": "topology", "kind": "ways", "direction": "left-to-right",
            "minimum": 3, "priority": 0, "exclusive": false, "overlap": true,
            "within": "highest-per-path", "symbols": ["a"],
            "awards": [{"count": 3, "amount": "2000000"}]
        }]
    });
    let topo_source = resolve_lines(&topo.to_string()).unwrap();
    let topo_support = GeneSupport::for_snapshot(&topo_source);
    assert!(topo_support.reel_counts);
    assert!(!topo_support.awards);
    let strip0 = &topo_source.snapshot().definition.strips[0];
    let syms: Vec<String> = topo_source.snapshot().definition.symbols.clone();
    if syms.len() >= 2 {
        let topo_settings = GeneticSettings {
            config: GeneticConfig {
                generations: 1,
                population_size: 4,
                elite_count: 1,
                training_rounds: 16,
                holdout_rounds: 128,
                holdout_top_k: 2,
                ..GeneticConfig::default()
            },
            sample_seed: [22; 32],
            cap: Amount(10_000_000),
            target_rtp: Some(Amount(960_000)),
            target_hit_ppm: Some(350_000),
            priority: PriorityWeights::default(),
            awards: Vec::new(),
            counts: syms
                .iter()
                .map(|s| CountBounds {
                    reel: 0,
                    symbol_id: s.clone(),
                    min: 0,
                    max: strip0.len() as u32,
                })
                .collect(),
            ties: Vec::new(),
            award_order: Vec::new(),
            stop_locks: Vec::new(),
            count_locks: Vec::new(),
            base_weights: None,
            feature_weights: None,
            feature_inheritance: None,
            strip_arrangements: Vec::new(),
            constraints: Constraints::default(),
        };
        let topo_search = GeneticSearch::new(&topo_source, &topo_settings).unwrap();
        let mut topo_genome = topo_search.gene_space().baseline_genome();
        if let Some(donor) = topo_genome.reel_counts[0].iter().position(|&c| c > 0) {
            let receiver = (donor + 1) % topo_genome.reel_counts[0].len();
            topo_genome.reel_counts[0][donor] -= 1;
            topo_genome.reel_counts[0][receiver] += 1;
            let (topo_patched, _) = topo_search.snapshot_for(&topo_genome).unwrap();
            topo["modes"][0]["strips"] = json!(topo_patched.snapshot().definition.strips);
            assert_eq!(
                topo_patched.math_hash(),
                resolve_lines(&topo.to_string()).unwrap().math_hash()
            );
        }
    }

    // 3. Grid Effects v7
    let ge_fixture: Value =
        serde_json::from_str(include_str!("fixtures/grid-effects-v7-identity.json")).unwrap();
    let mut ge: Value = ge_fixture["draft"].clone();
    let ge_source = resolve_lines(&ge.to_string()).unwrap();
    let ge_strip0 = &ge_source.snapshot().definition.strips[0];
    let ge_syms = &ge_source.snapshot().definition.symbols;
    let ge_settings = GeneticSettings {
        config: GeneticConfig {
            generations: 1,
            population_size: 4,
            elite_count: 1,
            training_rounds: 16,
            holdout_rounds: 128,
            holdout_top_k: 2,
            ..GeneticConfig::default()
        },
        sample_seed: [23; 32],
        cap: Amount(10_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: Some(350_000),
        priority: PriorityWeights::default(),
        awards: Vec::new(),
        counts: ge_syms
            .iter()
            .map(|s| CountBounds {
                reel: 0,
                symbol_id: s.clone(),
                min: 0,
                max: ge_strip0.len() as u32,
            })
            .collect(),
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: None,
        feature_weights: None,
        feature_inheritance: None,
        strip_arrangements: Vec::new(),
        constraints: Constraints::default(),
    };
    let ge_search = GeneticSearch::new(&ge_source, &ge_settings).unwrap();
    let mut ge_genome = ge_search.gene_space().baseline_genome();
    let donor = ge_genome.reel_counts[0]
        .iter()
        .position(|&c| c > 0)
        .unwrap();
    let receiver = (donor + 1) % ge_genome.reel_counts[0].len();
    ge_genome.reel_counts[0][donor] -= 1;
    ge_genome.reel_counts[0][receiver] += 1;
    let (ge_patched, _) = ge_search.snapshot_for(&ge_genome).unwrap();
    ge["modes"][0]["strips"] = json!(ge_patched.snapshot().definition.strips);
    assert_eq!(
        ge_patched.math_hash(),
        resolve_lines(&ge.to_string()).unwrap().math_hash()
    );
}

#[test]
fn multi_seed_orchard_holdout_never_ranks_worse_than_baseline_and_generalizes() {
    let source = resolve_lines(&orchard_draft().to_string()).unwrap();
    let eval_rounds = 4_096_u32;
    let third_bank_seeds: Vec<[u8; 32]> = (0..eval_rounds)
        .map(|i| {
            Sha256::new()
                .chain_update(b"emotiona-third-bank-eval")
                .chain_update(i.to_be_bytes())
                .finalize()
                .into()
        })
        .collect();
    let eval_third = |snapshot: &emotiona_contract::resolution::ResolvedSnapshot,
                      edits: usize,
                      eligible: usize,
                      settings: &GeneticSettings| {
        let mut total_units = 0_u128;
        let mut hits = 0_u32;
        let mut payouts = std::collections::BTreeSet::new();
        let rules = Rules {
            cap: Some(settings.cap),
            ..Rules::default()
        };
        for &seed in &third_bank_seeds {
            let round = play_resolved_round(snapshot, seed, rules).unwrap();
            let payout = round.allocation_payout().unwrap();
            total_units += u128::from(payout.0);
            hits += u32::from(payout.0 != 0);
            payouts.insert(payout);
        }
        let metrics = Metrics {
            rounds: eval_rounds,
            hits,
            total_units,
            distinct_payouts: payouts.len(),
        };
        exact_weighted_loss(
            &metrics,
            edits,
            eligible,
            settings.target_rtp,
            settings.target_hit_ppm,
            settings.priority,
        )
    };

    let mut third_bank_wins = 0;
    for seed_byte in [0_u8, 2, 5, 6] {
        let settings = orchard_settings(
            seed_byte,
            GeneticConfig {
                generations: 12,
                population_size: 16,
                elite_count: 2,
                tournament_k: 3,
                crossover_pct: 75,
                mutation_pct: 30,
                training_rounds: 512,
                holdout_rounds: 4_096,
                holdout_top_k: 8,
                max_seconds: Some(120),
            },
        );
        let search = GeneticSearch::new(&source, &settings).unwrap();
        let cp = search.run_to_completion();
        let report = search.report(&cp, false);
        assert!(report.holdout_verified);
        let base_hl = report.baseline_holdout_loss.expect("baseline holdout loss");
        // Every ranked candidate MUST strictly beat baseline on holdout.
        for cand in &report.ranked {
            assert_eq!(cand.beats_baseline, Some(true));
            assert!(cand.holdout_loss.unwrap() < base_hl);
        }
        if let Some(best) = report.ranked.first() {
            let (snap, _) = search.snapshot_for(&best.genome).unwrap();
            let base_third = eval_third(&source, 0, report.eligible_edits, &settings);
            let champ_third = eval_third(
                &snap,
                best.edit_count as usize,
                report.eligible_edits,
                &settings,
            );
            if champ_third < base_third {
                third_bank_wins += 1;
            }
        }
    }
    assert!(
        third_bank_wins >= 3,
        "expected holdout-verified champions to generalize on third bank for >= 3 of 4 seeds, got {third_bank_wins}"
    );
}
