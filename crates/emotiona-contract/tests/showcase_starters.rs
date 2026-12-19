use emotiona_contract::{
    Amount,
    composed::{self, HoldScope, MAX_STEPS_V8},
    feasibility::{
        DiversityMinima, ExactTarget, NaturalSupport, PlanInput, RangeTarget, Share, assess,
        inspect_support,
    },
    generation::{Generation, RetentionPolicy, Settings},
    maximum_return::FastRoundOutcome,
    optimization::{GeneSupport, GeneticSearch, GeneticSettings, derive_seeds},
    resolution::{ResolvedSnapshot, read_canonical_lines, resolve_lines},
    round::{GeneratedRound, Payload, Rules, Scope, Variable, play_resolved_round},
    stream::Seed,
};
use serde_json::{Value, json};

const SOLAR_WAYS_JSON: &str = include_str!("fixtures/solar-ways.json");
const CASCADE_TEMPLE_JSON: &str = include_str!("fixtures/cascade-temple.json");
const PRISM_CLUSTERS_JSON: &str = include_str!("fixtures/prism-clusters.json");
const VAULT_HOLD_SPIN_JSON: &str = include_str!("fixtures/vault-hold-spin.json");

// Pinned canonical mathHash parity with TypeScript `resolveLines`.
const SOLAR_WAYS_HASH: &str = "6071fe7ea4a751b4d72cd924ccc032b3982c1126dc28028ed69d686afa8c5367";
const CASCADE_TEMPLE_HASH: &str =
    "47ed7cbd7b66f2280b8cd0c698fac13c68b007eb1fe6dab51e7ef78c81e6b55b";
const PRISM_CLUSTERS_HASH: &str =
    "df70f18f374fdd2cef81f5ffcee762543b159c32facd268c008a4314c632b95f";
const VAULT_HOLD_SPIN_HASH: &str =
    "dfd2bcbd934d9ed54399174399b892bc37d0a911e5d7270861fc1c19864e1db8";

fn share(numerator: u64, denominator: u64) -> Share {
    Share::new(numerator, denominator).unwrap()
}

fn seed_with_prefix(prefix: [u8; 24], ordinal: u64) -> Seed {
    let mut seed = [0_u8; 32];
    seed[..24].copy_from_slice(&prefix);
    seed[24..].copy_from_slice(&ordinal.to_be_bytes());
    seed
}

fn outcome_from_round(round: &GeneratedRound) -> (FastRoundOutcome, u64) {
    let draws = round
        .events()
        .iter()
        .filter(|e| matches!(e.payload, Payload::Drawn { .. }))
        .count() as u64;
    let outcome = match round.maximum_return() {
        Some(mr) => FastRoundOutcome {
            raw_award: mr.raw_award,
            credited_award: mr.credited_award,
            pool_eligible: mr.pool_eligible,
        },
        None => FastRoundOutcome {
            raw_award: round.total(),
            credited_award: round.total(),
            pool_eligible: true,
        },
    };
    (outcome, draws)
}

fn assert_fast_matches_play(snapshot: &ResolvedSnapshot, seed: Seed, cap: Amount) {
    let rules = Rules {
        step_limit: MAX_STEPS_V8,
        cap: Some(cap),
    };
    let round = play_resolved_round(snapshot, seed, rules).unwrap();
    let (fast, fast_draws) = composed::fast_outcome_with_draws(snapshot, seed, cap).unwrap();
    let (expected, play_draws) = outcome_from_round(&round);
    assert_eq!(fast, expected, "outcome mismatch for seed {seed:?}");
    assert_eq!(
        fast_draws, play_draws,
        "RNG draw count mismatch for seed {seed:?}"
    );
}

fn ten_x_plan() -> PlanInput {
    PlanInput {
        cap: Amount(10_000_000),
        hit_rate: Some(share(7, 20)),
        rtp: Some(share(24, 25)),
        exacts: vec![
            ExactTarget {
                payout: Amount(0),
                probability: share(13, 20),
                minima: DiversityMinima {
                    distinct_seeds: 40,
                    ..Default::default()
                },
            },
            ExactTarget {
                payout: Amount(500_000),
                probability: share(3, 25),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(1_000_000),
                probability: share(2, 25),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(2_000_000),
                probability: share(17, 200),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(10_000_000),
                probability: share(13, 200),
                minima: DiversityMinima::default(),
            },
        ],
        ranges: vec![
            RangeTarget {
                lower: Amount(1),
                upper: Amount(999_999),
                probability: share(0, 1),
                mean: None,
                minima: DiversityMinima::default(),
                range_minima: DiversityMinima {
                    distinct_seeds: 8,
                    ..Default::default()
                },
            },
            RangeTarget {
                lower: Amount(1_000_000),
                upper: Amount(1_999_999),
                probability: share(0, 1),
                mean: None,
                minima: DiversityMinima::default(),
                range_minima: DiversityMinima {
                    distinct_seeds: 8,
                    ..Default::default()
                },
            },
            RangeTarget {
                lower: Amount(2_000_000),
                upper: Amount(4_999_999),
                probability: share(0, 1),
                mean: None,
                minima: DiversityMinima::default(),
                range_minima: DiversityMinima {
                    distinct_seeds: 8,
                    ..Default::default()
                },
            },
            RangeTarget {
                lower: Amount(5_000_000),
                upper: Amount(10_000_000),
                probability: share(0, 1),
                mean: None,
                minima: DiversityMinima::default(),
                range_minima: DiversityMinima {
                    distinct_seeds: 6,
                    ..Default::default()
                },
            },
        ],
    }
}

fn eight_x_plan() -> PlanInput {
    PlanInput {
        cap: Amount(8_000_000),
        hit_rate: Some(share(7, 20)),
        rtp: Some(share(24, 25)),
        exacts: vec![
            ExactTarget {
                payout: Amount(0),
                probability: share(13, 20),
                minima: DiversityMinima {
                    distinct_seeds: 40,
                    ..Default::default()
                },
            },
            ExactTarget {
                payout: Amount(500_000),
                probability: share(3, 25),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(1_000_000),
                probability: share(7, 100),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(2_000_000),
                probability: share(3, 40),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(8_000_000),
                probability: share(17, 200),
                minima: DiversityMinima::default(),
            },
        ],
        ranges: vec![
            RangeTarget {
                lower: Amount(1),
                upper: Amount(999_999),
                probability: share(0, 1),
                mean: None,
                minima: DiversityMinima::default(),
                range_minima: DiversityMinima {
                    distinct_seeds: 8,
                    ..Default::default()
                },
            },
            RangeTarget {
                lower: Amount(1_000_000),
                upper: Amount(1_999_999),
                probability: share(0, 1),
                mean: None,
                minima: DiversityMinima::default(),
                range_minima: DiversityMinima {
                    distinct_seeds: 8,
                    ..Default::default()
                },
            },
            RangeTarget {
                lower: Amount(2_000_000),
                upper: Amount(3_999_999),
                probability: share(0, 1),
                mean: None,
                minima: DiversityMinima::default(),
                range_minima: DiversityMinima {
                    distinct_seeds: 8,
                    ..Default::default()
                },
            },
            RangeTarget {
                lower: Amount(4_000_000),
                upper: Amount(8_000_000),
                probability: share(0, 1),
                mean: None,
                minima: DiversityMinima::default(),
                range_minima: DiversityMinima {
                    distinct_seeds: 6,
                    ..Default::default()
                },
            },
        ],
    }
}

fn sample_seed_array() -> Value {
    json!((1_u8..=32_u8).collect::<Vec<u8>>())
}

fn small_ga_config_wire() -> Value {
    json!({
        "preset": "quick",
        "generations": 2,
        "populationSize": 6,
        "trainingRounds": 32,
        "holdoutRounds": 256,
        "holdoutTopK": 3
    })
}

#[test]
fn canonical_math_hash_and_round_trip_parity() {
    let cases = [
        ("solar-ways", SOLAR_WAYS_JSON, SOLAR_WAYS_HASH),
        ("cascade-temple", CASCADE_TEMPLE_JSON, CASCADE_TEMPLE_HASH),
        ("prism-clusters", PRISM_CLUSTERS_JSON, PRISM_CLUSTERS_HASH),
        (
            "vault-hold-spin",
            VAULT_HOLD_SPIN_JSON,
            VAULT_HOLD_SPIN_HASH,
        ),
    ];

    for (name, json_str, expected_hash) in cases {
        let snapshot = resolve_lines(json_str).expect("resolve_lines must succeed");
        let canonical: Value = serde_json::from_slice(snapshot.canonical_math()).unwrap();
        assert_eq!(
            canonical[0],
            json!("emotiona-composed-math"),
            "{name} must emit emotiona-composed-math"
        );
        assert_eq!(canonical[1], json!(8), "{name} must resolve to Evaluator 8");
        assert_eq!(
            snapshot.math_hash(),
            expected_hash,
            "{name} Rust mathHash must match pinned TypeScript resolveLines hash"
        );
        let reopened = read_canonical_lines(snapshot.canonical_math())
            .expect("read_canonical_lines must round-trip");
        assert_eq!(
            reopened.math_hash(),
            expected_hash,
            "{name} canonical round-trip hash mismatch"
        );
    }
}

#[test]
fn fast_outcome_matches_play_resolved_round_bit_for_bit() {
    let cases = [
        ("solar-ways", SOLAR_WAYS_JSON, Amount(10_000_000)),
        ("cascade-temple", CASCADE_TEMPLE_JSON, Amount(10_000_000)),
        ("prism-clusters", PRISM_CLUSTERS_JSON, Amount(8_000_000)),
        ("vault-hold-spin", VAULT_HOLD_SPIN_JSON, Amount(10_000_000)),
    ];

    for (name, json_str, cap) in cases {
        let snapshot = resolve_lines(json_str).unwrap();
        let prefix = [0x53_u8; 24];
        for ordinal in 0..64_u64 {
            let seed = seed_with_prefix(prefix, ordinal);
            assert_fast_matches_play(&snapshot, seed, cap);
        }
        // Also verify with a generous cap so full uncapped multi-spin paths match bit-for-bit.
        for ordinal in 0..16_u64 {
            let seed = seed_with_prefix([0xA7_u8; 24], ordinal);
            assert_fast_matches_play(&snapshot, seed, Amount(500_000_000));
        }
        let _ = name;
    }
}

#[test]
fn preview_512_feasibility_generation_pool_and_signature_mechanics() {
    let cases = [
        ("solar-ways", SOLAR_WAYS_JSON, ten_x_plan()),
        ("cascade-temple", CASCADE_TEMPLE_JSON, ten_x_plan()),
        ("prism-clusters", PRISM_CLUSTERS_JSON, eight_x_plan()),
        ("vault-hold-spin", VAULT_HOLD_SPIN_JSON, ten_x_plan()),
    ];

    for (name, json_str, plan) in cases {
        let snapshot = resolve_lines(json_str).unwrap();

        // Verify 512-seed Preview generation passes reliably across 10 independent seed prefixes.
        for p in 0..10_u8 {
            let mut prefix = [p.wrapping_mul(37).wrapping_add(11); 24];
            prefix[0] = p;
            let settings = Settings {
                seed_prefix: prefix,
                seed_budget: 512,
                evidence_seeds: 64,
                enumeration_limit: 10_000,
                max_retained: 512,
                retention_policy: RetentionPolicy::PerBucket,
            };
            let seeds: Vec<_> = (0..settings.evidence_seeds)
                .map(|idx| seed_with_prefix(prefix, u64::from(idx)))
                .collect();
            let support = inspect_support(
                &snapshot,
                plan.cap,
                settings.enumeration_limit,
                &seeds,
                settings.seed_budget as usize,
            )
            .unwrap();
            assert!(
                matches!(support.natural(), NaturalSupport::Seeded),
                "{name} must use NaturalSupport::Seeded"
            );

            let assessment = assess(&snapshot, &plan, &support);
            assert!(
                assessment.blockers.is_empty(),
                "{name} prefix {p} had blockers: {:?}",
                assessment.blockers
            );
            let allocation = assessment.allocation.expect("feasible allocation");
            assert_eq!(allocation.rtp(), &share(24, 25));
            assert_eq!(allocation.hit_rate(), &share(7, 20));

            let generation = Generation::from_allocation(&snapshot, allocation, settings).unwrap();
            let mut discovery = generation.start();
            generation.scan(&mut discovery, 0..512).unwrap();

            let pool = generation.build_pool(&discovery).unwrap();
            assert!(
                pool.is_complete(),
                "{name} prefix {p} incomplete: missing={:?}, shortfalls={:?}",
                pool.missing_probability(),
                pool.shortfalls()
            );
            assert!(pool.missing_probability().is_zero());
            assert!(pool.shortfalls().is_empty());
            assert_eq!(pool.assigned_rtp(), &share(24, 25));
            assert_eq!(pool.assigned_hit_rate(), &share(7, 20));

            // On prefix 0 also verify breakdown and deterministic pool sampling.
            if p == 0 {
                let report = generation.breakdown(&discovery, None).unwrap();
                assert!(report.missing.is_zero());
                assert_eq!(report.credited_rtp, share(24, 25));
                let sampled = generation.sample(&pool, [0x77; 32]).unwrap();
                let replayed = generation.replay(sampled).unwrap();
                assert_eq!(replayed.allocation_payout(), Some(sampled.payout));
            }
        }
    }

    // Prove signature mechanics fire in real natural rounds within 512 seeds for each starter:
    // 1. Solar 243 Ways: Ways wild 2x substitution + Sticky-Wild Free Spins.
    {
        let snapshot = resolve_lines(SOLAR_WAYS_JSON).unwrap();
        let mut saw_ways_wild_2x = false;
        let mut saw_sticky_wild_hold = false;
        let mut saw_sticky_wild_persisted = false;
        for ordinal in 0..512_u64 {
            let round = play_resolved_round(
                &snapshot,
                seed_with_prefix([0x11; 24], ordinal),
                Rules {
                    step_limit: MAX_STEPS_V8,
                    cap: Some(Amount(10_000_000)),
                },
            )
            .unwrap();
            for event in round.events() {
                match &event.payload {
                    Payload::WinRulesEvaluated { candidates } => {
                        for cand in candidates {
                            if cand.accepted()
                                && cand.ways.is_some()
                                && cand.amount.0 == cand.base.0 * 2
                            {
                                saw_ways_wild_2x = true;
                            }
                        }
                    }
                    Payload::GridTransformed(t)
                        if event.mode_path.as_slice() == ["base", "free-spins"]
                            && t.operation == "hold"
                            && t.held_cells.iter().any(|hc| hc.scope == HoldScope::Feature) =>
                    {
                        saw_sticky_wild_hold = true;
                    }
                    Payload::GridRevealed { held_cells, .. }
                        if event.mode_path.as_slice() == ["base", "free-spins"]
                            && held_cells.iter().any(|hc| hc.scope == HoldScope::Feature) =>
                    {
                        saw_sticky_wild_persisted = true;
                    }
                    _ => {}
                }
            }
            if saw_ways_wild_2x && saw_sticky_wild_hold && saw_sticky_wild_persisted {
                break;
            }
        }
        assert!(saw_ways_wild_2x, "solar-ways must hit 2x wild Ways wins");
        assert!(
            saw_sticky_wild_hold && saw_sticky_wild_persisted,
            "solar-ways must hold and persist sticky wilds in Free Spins"
        );
    }

    // 2. Cascade Temple: base cascades + accumulated-scatter Free Spins with escalating cascade multiplier.
    {
        let snapshot = resolve_lines(CASCADE_TEMPLE_JSON).unwrap();
        let mut saw_base_cascade = false;
        let mut saw_fs_entry = false;
        let mut saw_fs_escalating_mult = false;
        for ordinal in 0..512_u64 {
            let round = play_resolved_round(
                &snapshot,
                seed_with_prefix([0x22; 24], ordinal),
                Rules {
                    step_limit: MAX_STEPS_V8,
                    cap: Some(Amount(10_000_000)),
                },
            )
            .unwrap();
            for event in round.events() {
                match &event.payload {
                    Payload::GridTransformed(t)
                        if event.mode_path.as_slice() == ["base"] && t.operation == "cascade" =>
                    {
                        saw_base_cascade = true;
                    }
                    Payload::FeatureEntered
                        if event.mode_path.as_slice() == ["base", "free-spins"] =>
                    {
                        saw_fs_entry = true;
                    }
                    Payload::VariableSet {
                        scope: Scope::Feature,
                        id,
                        value: Variable::Counter(v),
                        ..
                    } if event.mode_path.as_slice() == ["base", "free-spins"]
                        && id == "current-multiplier"
                        && *v >= 2 =>
                    {
                        saw_fs_escalating_mult = true;
                    }
                    _ => {}
                }
            }
            if saw_base_cascade && saw_fs_entry && saw_fs_escalating_mult {
                break;
            }
        }
        assert!(saw_base_cascade, "cascade-temple must cascade in base game");
        assert!(
            saw_fs_entry && saw_fs_escalating_mult,
            "cascade-temple must enter Free Spins and step progressive cascade multiplier"
        );
    }

    // 3. Prism Clusters: orthogonal Clusters + Mystery + Collect + Refill + Cascades.
    {
        let snapshot = resolve_lines(PRISM_CLUSTERS_JSON).unwrap();
        let mut saw_cluster = false;
        let mut saw_mystery = false;
        let mut saw_collect = false;
        let mut saw_refill = false;
        let mut saw_cascade = false;
        for ordinal in 0..512_u64 {
            let round = play_resolved_round(
                &snapshot,
                seed_with_prefix([0x33; 24], ordinal),
                Rules {
                    step_limit: MAX_STEPS_V8,
                    cap: Some(Amount(8_000_000)),
                },
            )
            .unwrap();
            for event in round.events() {
                match &event.payload {
                    Payload::WinRulesEvaluated { candidates } => {
                        if candidates
                            .iter()
                            .any(|c| c.accepted() && c.positions.len() >= 4)
                        {
                            saw_cluster = true;
                        }
                    }
                    Payload::GridTransformed(t) => match t.operation {
                        "mystery" => saw_mystery = true,
                        "collect" if t.collected.0 > 0 => saw_collect = true,
                        "refill" => saw_refill = true,
                        "cascade" => saw_cascade = true,
                        _ => {}
                    },
                    _ => {}
                }
            }
            if saw_cluster && saw_mystery && saw_collect && saw_refill && saw_cascade {
                break;
            }
        }
        assert!(
            saw_cluster,
            "prism-clusters must hit 4+ orthogonal clusters"
        );
        assert!(saw_mystery, "prism-clusters must trigger Mystery transform");
        assert!(saw_collect, "prism-clusters must trigger Coin Collect");
        assert!(saw_refill, "prism-clusters must trigger Refill");
        assert!(saw_cascade, "prism-clusters must trigger Cascades");
    }

    // 4. Vault Hold & Spin: carry-lock + lock + counter reset + deferred coin settlement + zero stray line wins.
    {
        let snapshot = resolve_lines(VAULT_HOLD_SPIN_JSON).unwrap();
        let mut saw_carry_lock = false;
        let mut saw_new_lock = false;
        let mut saw_reset_to_three = false;
        let mut saw_deferred_coin_settlement = false;
        for ordinal in 0..512_u64 {
            let round = play_resolved_round(
                &snapshot,
                seed_with_prefix([0x44; 24], ordinal),
                Rules {
                    step_limit: MAX_STEPS_V8,
                    cap: Some(Amount(10_000_000)),
                },
            )
            .unwrap();
            let mut hs_entry_seq: Option<usize> = None;
            let mut saw_decrement = false;
            for event in round.events() {
                let in_hs = event.mode_path.as_slice() == ["base", "hold-spin"];
                match &event.payload {
                    Payload::FeatureEntered if in_hs => {
                        hs_entry_seq = Some(event.sequence);
                        saw_decrement = false;
                    }
                    Payload::WinRulesEvaluated { candidates } if in_hs => {
                        assert!(
                            candidates.iter().all(|c| !c.accepted()),
                            "vault-hold-spin must have zero stray line wins inside Hold & Spin"
                        );
                    }
                    Payload::GridTransformed(t) if in_hs => {
                        if t.operation == "carry-lock" && !t.locked_values.is_empty() {
                            saw_carry_lock = true;
                        }
                        if t.operation == "lock" && !t.locked_values.is_empty() {
                            saw_new_lock = true;
                        }
                    }
                    Payload::VariableSet {
                        scope: Scope::Feature,
                        id,
                        value: Variable::Counter(v),
                        ..
                    } if in_hs && id == "spins-remaining" => {
                        if *v < 3 {
                            saw_decrement = true;
                        } else if *v == 3 && saw_decrement {
                            saw_reset_to_three = true;
                        }
                    }
                    Payload::AwardApplied { id, requested } if in_hs => {
                        if let Some(entry_seq) = hs_entry_seq
                            && id.starts_with(&format!("feat-{entry_seq}-lock-"))
                            && requested.0 > 0
                        {
                            saw_deferred_coin_settlement = true;
                        }
                    }
                    _ => {}
                }
            }
            if saw_carry_lock && saw_new_lock && saw_reset_to_three && saw_deferred_coin_settlement
            {
                break;
            }
        }
        assert!(
            saw_carry_lock,
            "vault-hold-spin must carry trigger coins via carry-lock"
        );
        assert!(
            saw_new_lock && saw_reset_to_three,
            "vault-hold-spin must lock new coins and reset spins-remaining to 3"
        );
        assert!(
            saw_deferred_coin_settlement,
            "vault-hold-spin must settle locked coins via deferred credits"
        );
    }
}

fn all_reel_counts(reels: usize, symbols: &[&str], max_len: usize) -> Value {
    let mut entries = Vec::new();
    for reel in 0..reels {
        for &sym in symbols {
            entries.push(json!({
                "reel": reel,
                "symbolId": sym,
                "min": 0,
                "max": max_len
            }));
        }
    }
    Value::Array(entries)
}

#[test]
fn genetic_optimizer_wire_shape_and_candidate_round_trip() {
    let solar_syms = [
        "ember", "moon", "nova", "comet", "aura", "crown", "eclipse", "sun",
    ];
    let temple_syms = ["leaf", "scroll", "chalice", "trident", "scarab", "idol"];
    let prism_syms = ["ruby", "emerald", "sapphire", "prism", "coin", "mystery"];
    let vault_base_syms = ["key", "shield", "vault", "diamond", "crown", "coin"];

    // Wire JSON payloads matching exact TypeScript `fitGeneticSettings` output for each starter.
    let solar_wire = json!({
        "config": small_ga_config_wire(),
        "maxSeconds": 120,
        "sampleSeed": sample_seed_array(),
        "cap": "10000000",
        "targetRtp": "960000",
        "targetHitPpm": 350000,
        "priority": { "rtp": 10, "hit": 5, "edits": 1, "diversity": 2 },
        "awards": [],
        "ties": [],
        "awardOrder": [],
        "counts": all_reel_counts(5, &solar_syms, 16),
        "stopLocks": [],
        "countLocks": [],
        "stripArrangements": [],
        "ruleAwards": [
            { "ruleId": "ways-low", "count": 3, "min": "100000", "max": "2000000", "increment": "100000" },
            { "ruleId": "ways-mid", "count": 3, "min": "200000", "max": "4000000", "increment": "100000" },
            { "ruleId": "ways-high", "count": 3, "min": "500000", "max": "8000000", "increment": "100000" }
        ],
        "freeSpinsRules": {
            "initialSpins": { "min": 2, "max": 11 },
            "retriggerSpins": { "min": 1, "max": 6 },
            "initialMultiplier": { "min": 1, "max": 4 },
            "multiplierIncrement": { "min": 0, "max": 2 }
        },
        "modeGenes": {
            "free-spins": {
                "counts": all_reel_counts(5, &solar_syms, 16)
            }
        },
        "mirrorFeatureSource": false,
        "inheritedFromBase": {
            "free-spins": {
                "source": false,
                "awards": true,
                "lines": true,
                "winRules": true,
                "gridEffects": false
            }
        },
        "constraints": { "requiredPayouts": [] }
    });

    let cascade_wire = json!({
        "config": small_ga_config_wire(),
        "maxSeconds": 120,
        "sampleSeed": sample_seed_array(),
        "cap": "10000000",
        "targetRtp": "960000",
        "targetHitPpm": 350000,
        "priority": { "rtp": 10, "hit": 5, "edits": 1, "diversity": 2 },
        "awards": [
            { "symbolId": "leaf", "count": 3, "min": "100000", "max": "10000000", "increment": "100000" },
            { "symbolId": "chalice", "count": 3, "min": "100000", "max": "10000000", "increment": "100000" }
        ],
        "ties": [],
        "awardOrder": [
            [{ "symbolId": "leaf", "count": 3 }, { "symbolId": "chalice", "count": 3 }]
        ],
        "counts": all_reel_counts(5, &temple_syms, 12),
        "stopLocks": [],
        "countLocks": [],
        "stripArrangements": [],
        "gridRefillWeights": {
            "baseline": [
                ["chalice", 4],
                ["idol", 2],
                ["leaf", 6],
                ["scarab", 2],
                ["scroll", 5],
                ["trident", 3]
            ],
            "bounds": [
                { "symbolId": "chalice", "min": 1, "max": 60 },
                { "symbolId": "leaf", "min": 1, "max": 60 }
            ]
        },
        "freeSpinsRules": {
            "initialSpins": { "min": 2, "max": 11 },
            "retriggerSpins": { "min": 1, "max": 6 },
            "initialMultiplier": { "min": 1, "max": 4 },
            "multiplierIncrement": { "min": 0, "max": 3 }
        },
        "modeGenes": {
            "free-spins": {
                "awards": [
                    { "symbolId": "leaf", "count": 3, "min": "100000", "max": "10000000", "increment": "100000" },
                    { "symbolId": "idol", "count": 5, "min": "100000", "max": "10000000", "increment": "100000" }
                ],
                "counts": all_reel_counts(5, &temple_syms, 12)
            }
        },
        "mirrorFeatureSource": false,
        "inheritedFromBase": {
            "free-spins": {
                "source": false,
                "awards": false,
                "lines": true,
                "winRules": true,
                "gridEffects": true
            }
        },
        "constraints": { "requiredPayouts": [] }
    });

    let prism_wire = json!({
        "config": small_ga_config_wire(),
        "maxSeconds": 120,
        "sampleSeed": sample_seed_array(),
        "cap": "8000000",
        "targetRtp": "960000",
        "targetHitPpm": 350000,
        "priority": { "rtp": 10, "hit": 5, "edits": 1, "diversity": 2 },
        "awards": [],
        "ties": [],
        "awardOrder": [],
        "counts": all_reel_counts(5, &prism_syms, 16),
        "stopLocks": [],
        "countLocks": [],
        "stripArrangements": [],
        "ruleAwards": [
            { "ruleId": "cluster-ruby", "count": 4, "min": "100000", "max": "2000000", "increment": "100000" },
            { "ruleId": "cluster-emerald", "count": 4, "min": "200000", "max": "4000000", "increment": "100000" }
        ],
        "gridRefillWeights": {
            "baseline": [
                ["emerald", 4],
                ["prism", 2],
                ["ruby", 5],
                ["sapphire", 3]
            ],
            "bounds": [
                { "symbolId": "emerald", "min": 1, "max": 60 },
                { "symbolId": "ruby", "min": 1, "max": 60 }
            ]
        },
        "gridCollectWeights": [
            {
                "actionId": "collect-coins",
                "baseline": [
                    ["500000", 5],
                    ["1000000", 3],
                    ["2000000", 2]
                ],
                "bounds": [
                    { "amount": "500000", "min": 1, "max": 20 },
                    { "amount": "1000000", "min": 1, "max": 20 },
                    { "amount": "2000000", "min": 1, "max": 20 }
                ]
            }
        ],
        "constraints": { "requiredPayouts": [] }
    });

    let vault_wire = json!({
        "config": small_ga_config_wire(),
        "maxSeconds": 120,
        "sampleSeed": sample_seed_array(),
        "cap": "10000000",
        "targetRtp": "960000",
        "targetHitPpm": 350000,
        "priority": { "rtp": 10, "hit": 5, "edits": 1, "diversity": 2 },
        "awards": [
            { "symbolId": "key", "count": 3, "min": "100000", "max": "10000000", "increment": "100000" },
            { "symbolId": "vault", "count": 3, "min": "100000", "max": "10000000", "increment": "100000" }
        ],
        "ties": [],
        "awardOrder": [
            [{ "symbolId": "key", "count": 3 }, { "symbolId": "vault", "count": 3 }]
        ],
        "counts": all_reel_counts(5, &vault_base_syms, 12),
        "stopLocks": [],
        "countLocks": [
            { "reel": 0, "symbolId": "blank", "count": 0 },
            { "reel": 1, "symbolId": "blank", "count": 0 },
            { "reel": 2, "symbolId": "blank", "count": 0 },
            { "reel": 3, "symbolId": "blank", "count": 0 },
            { "reel": 4, "symbolId": "blank", "count": 0 }
        ],
        "stripArrangements": [],
        "modeGenes": {
            "hold-spin": {
                "weights": {
                    "baseline": [
                        ["blank", 44],
                        ["coin", 6],
                        ["crown", 0],
                        ["diamond", 0],
                        ["key", 0],
                        ["shield", 0],
                        ["vault", 0]
                    ],
                    "bounds": [
                        { "symbolId": "blank", "min": 0, "max": 60 },
                        { "symbolId": "coin", "min": 0, "max": 60 }
                    ]
                },
                "gridCoinWeights": [
                    {
                        "actionId": "lock-coins",
                        "baseline": [
                            ["1000000", 5],
                            ["2000000", 3],
                            ["5000000", 1]
                        ],
                        "bounds": [
                            { "amount": "1000000", "min": 1, "max": 20 },
                            { "amount": "2000000", "min": 1, "max": 20 },
                            { "amount": "5000000", "min": 1, "max": 20 }
                        ]
                    }
                ],
                "holdSpinRules": {
                    "initialSpins": { "min": 2, "max": 6 },
                    "fullGridBonus": { "min": "2000000", "max": "10000000", "increment": "1000000" }
                }
            }
        },
        "inheritedFromBase": {
            "hold-spin": {
                "source": false,
                "awards": false,
                "lines": true,
                "winRules": true,
                "gridEffects": false
            }
        },
        "constraints": { "requiredPayouts": [] }
    });

    let cases = [
        ("solar-ways", SOLAR_WAYS_JSON, solar_wire),
        ("cascade-temple", CASCADE_TEMPLE_JSON, cascade_wire),
        ("prism-clusters", PRISM_CLUSTERS_JSON, prism_wire),
        ("vault-hold-spin", VAULT_HOLD_SPIN_JSON, vault_wire),
    ];

    for (name, fixture_json, wire) in cases {
        let snapshot = resolve_lines(fixture_json).unwrap();
        let support = GeneSupport::for_snapshot(&snapshot);
        assert!(
            support.blocked_reason.is_none(),
            "{name} optimizer unexpectedly blocked: {:?}",
            support.blocked_reason
        );

        // Verify key per-archetype gene support flags.
        match name {
            "solar-ways" => {
                assert!(support.rule_awards);
                assert!(support.free_spins_rules);
                assert!(support.modes["free-spins"].reel_counts);
                assert!(!support.modes["free-spins"].grid_refill_weights);
            }
            "cascade-temple" => {
                assert!(support.awards);
                assert!(support.grid_refill_weights);
                assert!(support.free_spins_rules);
                assert!(support.modes["free-spins"].awards);
                assert!(support.modes["free-spins"].reel_counts);
            }
            "prism-clusters" => {
                assert!(support.rule_awards);
                assert!(support.grid_refill_weights);
                assert!(support.grid_collect_weights);
                assert!(support.modes.is_empty());
            }
            "vault-hold-spin" => {
                assert!(support.awards);
                assert!(!support.free_spins_rules);
                assert!(!support.modes["hold-spin"].awards);
                assert!(support.modes["hold-spin"].weights);
                assert!(support.modes["hold-spin"].grid_coin_weights);
                assert!(support.modes["hold-spin"].hold_spin_rules);
            }
            _ => unreachable!(),
        }

        let settings: GeneticSettings =
            serde_json::from_value(wire).unwrap_or_else(|e| panic!("{name} wire decode: {e}"));
        let search = GeneticSearch::new(&snapshot, &settings)
            .unwrap_or_else(|| panic!("{name} GeneticSearch::new returned None"));
        let state = search.run_all();
        let report = search.report(&state, None, false);
        assert!(
            report.holdout_verified,
            "{name} GA report must be holdout_verified"
        );
        assert!(
            !report.ranked.is_empty(),
            "{name} GA report must rank at least one candidate"
        );
        assert!(
            report
                .ranked
                .iter()
                .any(|cand| cand.snapshot_hash != snapshot.math_hash()),
            "{name} GA search must produce at least one mutated candidate"
        );
        for cand in &report.ranked {
            let (rebuilt, _) = search.snapshot_for(&cand.genome).unwrap();
            assert_eq!(rebuilt.math_hash(), cand.snapshot_hash);
            let reopened = read_canonical_lines(rebuilt.canonical_math()).unwrap();
            assert_eq!(reopened.math_hash(), cand.snapshot_hash);
            if name == "vault-hold-spin" {
                let canonical: Value = serde_json::from_slice(rebuilt.canonical_math()).unwrap();
                let base_strips = canonical[5][2].as_array().expect("base strips");
                for strip in base_strips {
                    assert!(
                        !strip
                            .as_array()
                            .unwrap()
                            .iter()
                            .any(|sym| sym.as_str() == Some("blank")),
                        "vault-hold-spin mutated candidate leaked `blank` onto base strips"
                    );
                }
            }
        }
        let (champ, _) = search.snapshot_for(&report.ranked[0].genome).unwrap();
        for seed in derive_seeds(b"showcase-ga-parity", [0x5A; 32], 8) {
            assert_fast_matches_play(&champ, seed, settings.cap);
        }
    }
}
