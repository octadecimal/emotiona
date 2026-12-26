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

const SOLAR_WAYS_JSON: &str = include_str!("../fixtures/solar-ways.json");
const CASCADE_TEMPLE_JSON: &str = include_str!("../fixtures/cascade-temple.json");
const PRISM_CLUSTERS_JSON: &str = include_str!("../fixtures/prism-clusters.json");
const VAULT_HOLD_SPIN_JSON: &str = include_str!("../fixtures/vault-hold-spin.json");

const SOLAR_WAYS_OPTIMIZER_JSON: &str = include_str!("../fixtures/solar-ways.optimizer.json");
const CASCADE_TEMPLE_OPTIMIZER_JSON: &str =
    include_str!("../fixtures/cascade-temple.optimizer.json");
const PRISM_CLUSTERS_OPTIMIZER_JSON: &str =
    include_str!("../fixtures/prism-clusters.optimizer.json");
const VAULT_HOLD_SPIN_OPTIMIZER_JSON: &str =
    include_str!("../fixtures/vault-hold-spin.optimizer.json");

const SOLAR_WAYS_CHAMPION_JSON: &str = include_str!("../fixtures/solar-ways.champion.json");
const CASCADE_TEMPLE_CHAMPION_JSON: &str = include_str!("../fixtures/cascade-temple.champion.json");
const PRISM_CLUSTERS_CHAMPION_JSON: &str = include_str!("../fixtures/prism-clusters.champion.json");
const VAULT_HOLD_SPIN_CHAMPION_JSON: &str =
    include_str!("../fixtures/vault-hold-spin.champion.json");

// Pinned canonical mathHash parity with TypeScript `resolveLines`.
const SOLAR_WAYS_HASH: &str = "4b487c78f1ebf523576d84cd48cf9dc2e02e1df9bded0f0a25efcefd60c60acc";
const CASCADE_TEMPLE_HASH: &str =
    "2f49705adbc0df842a3752785949e29033445f45d5878a0e9ca1611cdab6976c";
const PRISM_CLUSTERS_HASH: &str =
    "cb30cf7feb000ad0b27ed13f8f8a13171e3be7f60ee4fdcc29e58880d4225971";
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

fn assert_fast_matches_play(name: &str, snapshot: &ResolvedSnapshot, seed: Seed, cap: Amount) {
    let rules = Rules {
        step_limit: MAX_STEPS_V8,
        cap: Some(cap),
    };
    let round = play_resolved_round(snapshot, seed, rules).unwrap();
    let (fast, fast_draws) = composed::fast_outcome_with_draws(snapshot, seed, cap).unwrap();
    let (expected, play_draws) = outcome_from_round(&round);
    assert_eq!(fast, expected, "{name} outcome mismatch for seed {seed:?}");
    assert_eq!(
        fast_draws, play_draws,
        "{name} RNG draw count mismatch for seed {seed:?}"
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
            assert_fast_matches_play(name, &snapshot, seed, cap);
        }
        // Also verify with a generous cap so full uncapped multi-spin paths match bit-for-bit.
        for ordinal in 0..16_u64 {
            let seed = seed_with_prefix([0xA7_u8; 24], ordinal);
            assert_fast_matches_play(name, &snapshot, seed, Amount(500_000_000));
        }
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

#[test]
fn genetic_optimizer_wire_shape_and_candidate_round_trip() {
    let cases = [
        (
            "solar-ways",
            SOLAR_WAYS_JSON,
            SOLAR_WAYS_OPTIMIZER_JSON,
            SOLAR_WAYS_CHAMPION_JSON,
        ),
        (
            "cascade-temple",
            CASCADE_TEMPLE_JSON,
            CASCADE_TEMPLE_OPTIMIZER_JSON,
            CASCADE_TEMPLE_CHAMPION_JSON,
        ),
        (
            "prism-clusters",
            PRISM_CLUSTERS_JSON,
            PRISM_CLUSTERS_OPTIMIZER_JSON,
            PRISM_CLUSTERS_CHAMPION_JSON,
        ),
        (
            "vault-hold-spin",
            VAULT_HOLD_SPIN_JSON,
            VAULT_HOLD_SPIN_OPTIMIZER_JSON,
            VAULT_HOLD_SPIN_CHAMPION_JSON,
        ),
    ];

    for (name, fixture_json, wire_json, champion_json) in cases {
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
            serde_json::from_str(wire_json).unwrap_or_else(|e| panic!("{name} wire decode: {e}"));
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
        let top_mutated = report
            .ranked
            .iter()
            .find(|cand| cand.snapshot_hash != snapshot.math_hash())
            .unwrap_or_else(|| panic!("{name} GA search must produce a mutated candidate"));
        let actual_champion = json!({
            "snapshotHash": top_mutated.snapshot_hash,
            "edits": top_mutated.edits,
        });
        let expected_champion: Value = serde_json::from_str(champion_json).unwrap();
        assert_eq!(
            actual_champion, expected_champion,
            "{name} deterministic mutated champion must match pinned TS<->Rust parity fixture"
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
            assert_fast_matches_play(name, &champ, seed, settings.cap);
        }
    }
}

#[test]
fn calibrated_natural_math_stays_balanced() {
    let cases = [
        (
            "solar-ways",
            SOLAR_WAYS_JSON,
            Amount(10_000_000),
            85.0,
            130.0,
        ),
        (
            "cascade-temple",
            CASCADE_TEMPLE_JSON,
            Amount(10_000_000),
            85.0,
            130.0,
        ),
        (
            "prism-clusters",
            PRISM_CLUSTERS_JSON,
            Amount(8_000_000),
            85.0,
            130.0,
        ),
        (
            "vault-hold-spin",
            VAULT_HOLD_SPIN_JSON,
            Amount(10_000_000),
            85.0,
            135.0,
        ),
    ];
    let rounds = 4096_u64;
    for (name, json_str, cap, min_rtp, max_rtp) in cases {
        let snapshot = resolve_lines(json_str).unwrap();
        let mut total_credited: u128 = 0;
        let mut hits: u64 = 0;
        for ordinal in 0..rounds {
            let seed = seed_with_prefix([0x42; 24], ordinal);
            let (fast, _) = composed::fast_outcome_with_draws(&snapshot, seed, cap).unwrap();
            total_credited += fast.credited_award.0;
            if fast.credited_award.0 > 0 {
                hits += 1;
            }
        }
        let rtp_pct = (total_credited as f64) / ((rounds as f64) * 1_000_000.0) * 100.0;
        let hit_pct = (hits as f64) / (rounds as f64) * 100.0;
        assert!(
            (min_rtp..=max_rtp).contains(&rtp_pct),
            "{name} natural RTP {rtp_pct:.2}% outside [{min_rtp:.1}%, {max_rtp:.1}%]"
        );
        assert!(
            (28.0..=45.0).contains(&hit_pct),
            "{name} natural hit rate {hit_pct:.2}% outside [28.0%, 45.0%]"
        );
    }
}
