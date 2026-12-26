use emotiona_contract::{
    Amount,
    feasibility::{
        CoverageScope, DiversityMinima, ExactTarget, MAX_SEARCH_SEEDS, PayoutStatus, PlanInput,
        RangeTarget, Share, SupportError, inspect_support,
    },
    generation::{
        Error, Family, FitBlock, FitPreferences, Generation, MAX_RETAINED_SEEDS, MAX_SEED_BUDGET,
        Outcome, RetentionPolicy, SeedDecisionReason, Settings,
    },
    resolution::{ResolvedSnapshot, resolve_lines},
    round::{Payload, play_resolved_round},
};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

fn fixture() -> ResolvedSnapshot {
    resolve_lines(include_str!("../fixtures/seeded-lines-v1.json")).unwrap()
}

fn share(numerator: u64, denominator: u64) -> Share {
    Share::new(numerator, denominator).unwrap()
}

fn plan(exacts: &[(u64, Share)]) -> PlanInput {
    PlanInput {
        cap: Amount(7_000_000),
        hit_rate: None,
        rtp: None,
        exacts: exacts
            .iter()
            .map(|(payout, probability)| ExactTarget {
                payout: Amount(*payout),
                probability: probability.clone(),
                minima: DiversityMinima::default(),
            })
            .collect(),
        ranges: vec![],
    }
}

fn settings(seed_budget: u32) -> Settings {
    Settings {
        seed_prefix: [0; 24],
        seed_budget,
        evidence_seeds: 0,
        enumeration_limit: 72,
        max_retained: seed_budget,
        retention_policy: Default::default(),
    }
}

#[test]
fn a_reachable_target_enters_discovery_without_a_replayed_seed() {
    let snapshot = fixture();
    let plan = plan(&[(0, share(99, 100)), (7_000_000, share(1, 100))]);
    let run = Generation::prepare(&snapshot, &plan, settings(1));
    assert!(run.is_ok(), "expected a frozen discovery run, got {run:?}");
}

const PRIZE: u64 = 7_000_000;

#[test]
fn breakdown_reconciles_shared_wilds_and_a_truncated_credit_at_exact_pool_weight() {
    let snapshot = resolve_lines(
        &json!({
            "version": 1, "evaluatorVersion": 4, "streamVersion": 1,
            "id": "breakdown", "modeId": "base",
            "modes": [{
                "id": "base", "symbols": ["a", "w", "x"],
                "strips": [["w"], ["a"], ["a"], ["x"], ["x"]],
                "lines": [
                    {"id": "middle", "rows": [1,1,1,1,1]},
                    {"id": "bend", "rows": [1,0,0,0,0]}
                ],
                "awards": [
                    {"symbolId": "a", "count": 3, "amount": ["3"], "quantize": "exact"}
                ]
            }],
            "winRules": {
                "between": "sum", "stack": "highest",
                "wilds": [{"symbolId": "w", "excludes": [], "ownPay": false}],
                "multipliers": [],
                "rules": [{
                    "id": "line", "kind": "line", "direction": "left-to-right",
                    "minimum": 3, "priority": 0, "exclusive": false, "overlap": true,
                    "within": "highest-per-path", "symbols": [], "awards": []
                }]
            }
        })
        .to_string(),
    )
    .unwrap();
    let mut plan = plan(&[(5_000_000, share(1, 1))]);
    plan.cap = Amount(5_000_000);
    let run = Generation::prepare(&snapshot, &plan, settings(4)).unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..4).unwrap();
    let report = run.breakdown(&discovery, None).unwrap();
    assert_eq!((report.seeds, report.grids, report.patterns), (4, 1, 1));
    assert_eq!(report.experiences.len(), 1);
    assert_eq!(report.experiences[0].events.len(), 4);
    assert_eq!(report.experiences[0].chance, share(1, 1));
    assert_eq!(report.credited_rtp, share(5, 1));
    assert_eq!(report.awards[0].1.rtp, share(3, 1));
    assert_eq!(report.awards[1].1.rtp, share(2, 1));
    assert_eq!(report.unexamined_rtp, share(0, 1));
    for (name, amount) in [
        ("Wild substitution", 5),
        ("Shared wild", 5),
        ("Truncated award", 2),
    ] {
        let tag = report.tags.iter().find(|tag| tag.0 == name).unwrap();
        assert_eq!(tag.1.rtp, share(amount, 1));
        let reference = tag.1.events[0];
        let round = run
            .replay(
                discovery
                    .outcomes()
                    .find(|outcome| outcome.ordinal == reference.ordinal)
                    .unwrap(),
            )
            .unwrap();
        let event = &round.events()[reference.sequence];
        assert!(
            matches!(event.payload, Payload::AwardApplied { requested, .. } if requested == Amount(3_000_000))
        );
        if name == "Truncated award" {
            assert_eq!(event.delta, Amount(2_000_000));
        }
    }
}

#[test]
fn breakdown_counts_retriggers_as_extensions_of_a_feature_visit() {
    let mut draft: Value =
        serde_json::from_str(include_str!("../fixtures/free-spins-v5.json")).unwrap();
    draft["freeSpins"]["multiplierIncrement"] = json!(0);
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    // The base credits 2× and each free spin pays 1×. A retrigger awards
    // three more spins, so 4× means none and 7× means exactly one.
    let mut plan = plan(&[(4_000_000, share(1, 2)), (7_000_000, share(1, 2))]);
    plan.cap = Amount(20_000_000);
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            evidence_seeds: 64,
            ..settings(128)
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..128).unwrap();
    let report = run.breakdown(&discovery, None).unwrap();
    assert_eq!(report.missing, share(0, 1));
    assert_eq!(report.credited_rtp, share(11, 2));
    let [(path, feature)] = report.features.as_slice() else {
        panic!("Expected one free-spin mode")
    };
    assert_eq!(path, &["base", "free-spins"]);
    assert_eq!(feature.entry_probability, share(1, 1));
    assert_eq!(feature.visits_per_round, share(1, 1));
    assert_eq!(feature.retriggers_per_round, share(1, 2));
    assert_eq!(feature.rtp, share(7, 2));
    let reference = feature.retriggers[0];
    let round = run
        .replay(
            discovery
                .outcomes()
                .find(|outcome| outcome.ordinal == reference.ordinal)
                .unwrap(),
        )
        .unwrap();
    assert!(matches!(&round.events()[reference.sequence].payload,
        Payload::VariableSet { id, .. } if id == "spins-remaining"
    ));
    let filtered = run.breakdown(&discovery, Some(Amount(7_000_000))).unwrap();
    assert_eq!(filtered.coverage, share(1, 2));
    assert_eq!(filtered.credited_rtp, share(7, 2));
    assert_eq!(filtered.features[0].1.entry_probability, share(1, 2));
    assert_eq!(filtered.features[0].1.retriggers_per_round, share(1, 2));
}

#[test]
fn independently_sampled_losing_composition_keeps_exact_locked_mass() {
    let snapshot = fixture();
    let payout = Amount(0);
    let run = Generation::prepare(&snapshot, &all_keys(), settings(512)).unwrap();
    let mut full = run.start();
    run.scan(&mut full, 0..512).unwrap();
    let loss = full
        .outcomes()
        .find(|outcome| outcome.payout == payout)
        .unwrap();
    let repeated = full
        .outcomes()
        .filter(|outcome| outcome.experience_hash == loss.experience_hash)
        .take(3)
        .map(|outcome| outcome.ordinal);
    let other = full
        .outcomes()
        .find(|outcome| outcome.payout == payout && outcome.grid_hash != loss.grid_hash)
        .unwrap();
    let mut biased = run.start();
    for ordinal in repeated.chain([other.ordinal]) {
        run.scan(&mut biased, ordinal..ordinal + 1).unwrap();
    }
    let balanced = {
        let mut discovery = run.start();
        for ordinal in [loss.ordinal, other.ordinal] {
            run.scan(&mut discovery, ordinal..ordinal + 1).unwrap();
        }
        discovery
    };
    let preferences = FitPreferences {
        priorities: BTreeMap::from([(Family::LosingGrids, 5)]),
        experience_minima: BTreeMap::new(),
    };
    let (comparison, fit) = run
        .compare_diversity(&biased, payout, Some(&preferences))
        .unwrap();
    let (even, _) = run.compare_diversity(&balanced, payout, None).unwrap();
    assert_eq!(comparison.completed, comparison.attempted);
    assert_eq!(comparison.matching, even.matching);
    assert_eq!(
        comparison.repetition.observed_ppm,
        even.repetition.observed_ppm
    );
    assert_eq!(comparison.repetition.current_ppm, 625_000);
    assert_eq!(even.repetition.current_ppm, 500_000);
    assert!(comparison.repetition.fitted_ppm.unwrap() < 625_000);
    let fit = fit.unwrap();
    let (again, _) = run.compare_diversity(&biased, payout, None).unwrap();
    assert_eq!(again.repetition.current_ppm, 625_000);
    let different_seed_prefix = Generation::prepare(
        &snapshot,
        &all_keys(),
        Settings {
            seed_prefix: [9; 24],
            ..settings(512)
        },
    )
    .unwrap();
    let mut other_search = different_seed_prefix.start();
    different_seed_prefix
        .scan(&mut other_search, 0..512)
        .unwrap();
    let (reference, _) = different_seed_prefix
        .compare_diversity(&other_search, payout, None)
        .unwrap();
    assert_eq!(reference.matching, comparison.matching);
    assert_eq!(
        reference.repetition.observed_ppm,
        comparison.repetition.observed_ppm
    );

    let old = run.build_pool(&biased).unwrap();
    let fitted = run
        .with_diversity_fits(BTreeMap::from([(payout, fit)]))
        .build_pool(&biased)
        .unwrap();
    let loss_bucket = &fitted.buckets()[0];
    let sum = loss_bucket
        .outcome_weights()
        .fold(share(0, 1), |sum, (_, mass)| &sum + &mass);
    assert_eq!(sum, share(1, 6));
    assert_eq!(loss_bucket.diversity, old.buckets()[0].diversity);
    assert_eq!(fitted.missing_probability(), old.missing_probability());
    assert_eq!(fitted.assigned_rtp(), old.assigned_rtp());
}

#[test]
fn comparison_uses_paid_line_and_feature_events_from_complete_rounds() {
    let snapshot = fixture();
    let run = Generation::prepare(&snapshot, &all_keys(), settings(24)).unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..24).unwrap();
    let (lines, _) = run
        .compare_diversity(&discovery, Amount(PRIZE), None)
        .unwrap();
    let multiline = lines
        .rows
        .iter()
        .find(|row| row.family == Family::Multiline)
        .unwrap();
    assert_eq!(multiline.observed, lines.matching);
    assert_eq!(multiline.current_ppm, 1_000_000);

    let mut draft: Value =
        serde_json::from_str(include_str!("../fixtures/free-spins-v5.json")).unwrap();
    // Every paid round enters free spins. The retrigger threshold is outside
    // the free-spin reel's possible star count, so each round credits 2 + 1 + 1.
    draft["freeSpins"]["retriggerThreshold"] = json!(6);
    draft["freeSpins"]["multiplierIncrement"] = json!(0);
    draft["modes"][1]["strips"][0] = json!(["a"]);
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let plan = plan(&[(4_000_000, share(1, 1))]);
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            evidence_seeds: 4,
            ..settings(4)
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..4).unwrap();
    let (features, _) = run
        .compare_diversity(&discovery, Amount(4_000_000), None)
        .unwrap();
    assert_eq!(features.matching, features.attempted);
    let feature = features
        .rows
        .iter()
        .find(|row| row.family == Family::Features)
        .unwrap();
    assert_eq!(feature.label, "free-spins");
    assert_eq!(feature.observed, features.attempted);
    assert_eq!(feature.current_ppm, 1_000_000);
    assert!(
        features
            .rows
            .iter()
            .any(|row| row.family == Family::Stacks && row.label == "Reel 1 · star")
    );
    assert!(
        features
            .rows
            .iter()
            .all(|row| row.family != Family::Multiline)
    );
}

#[test]
fn natural_reference_counts_completed_rounds_beyond_the_allocation_domain() {
    let mut draft: Value =
        serde_json::from_str(include_str!("../fixtures/seeded-lines-v1.json")).unwrap();
    draft["modes"][0]["awards"][0]["amount"] = json!(["18446744073709551615/1000000"]);
    draft["maximumReturnPolicy"] = json!({"version":1, "kind":"pool-exclusion"});
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let run = Generation::prepare(&snapshot, &plan(&[(0, share(1, 1))]), settings(96)).unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..96).unwrap();
    let (comparison, _) = run.compare_diversity(&discovery, Amount(0), None).unwrap();
    assert_eq!(comparison.completed, comparison.attempted);
    assert!(comparison.unallocatable > 0);
    assert!(
        comparison.matching > 0
            && comparison.matching + comparison.unallocatable <= comparison.completed
    );
    assert!(comparison.fit_block.is_none());
}

#[test]
fn compare_reports_rare_reference_evidence_without_fitting_it() {
    let mut strip = vec!["b"; 400];
    strip[0] = "a";
    let draft = json!({
        "version":1,"evaluatorVersion":1,"streamVersion":1,"id":"rare","modeId":"base",
        "modes":[{
            "id":"base","symbols":["a","b"],"strips":[strip,["a"],["a"],["a"],["a"]],
            "lines":[{"id":"middle","rows":[1,1,1,1,1]}],
            "awards":[{"symbolId":"a","count":5,"amount":["2"],"quantize":"exact"}]
        }]
    });
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let payout = Amount(2_000_000);
    let run = Generation::prepare(
        &snapshot,
        &plan(&[(payout.0, share(1, 1))]),
        Settings {
            enumeration_limit: 512,
            ..settings(4096)
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..4096).unwrap();
    let (comparison, fit) = run.compare_diversity(&discovery, payout, None).unwrap();
    assert!(fit.is_none());
    assert!(
        (1..=3).contains(&comparison.matching),
        "sampled {}",
        comparison.matching
    );
    assert_eq!(comparison.completed, 1024);
    assert_eq!(comparison.fit_block, Some(FitBlock::SparseReference));
    assert!(matches!(
        run.compare_diversity(&discovery, payout, Some(&FitPreferences {
            priorities: BTreeMap::from([(Family::Symbols, 1)]), experience_minima: BTreeMap::new(),
        })),
        Err(Error::InvalidDiversityFit(message)) if message.contains("at least 32"),
    ));
}

fn all_keys() -> PlanInput {
    // The full stop space has counts 12, 24, 24 and 12 out of 72.
    plan(&[
        (0, share(1, 6)),
        (2_000_000, share(1, 3)),
        (5_000_000, share(1, 3)),
        (PRIZE, share(1, 6)),
    ])
}

#[test]
fn classifies_every_fixture_stop_tuple_by_the_complete_earned_return() {
    let snapshot = fixture();
    let run = Generation::prepare(&snapshot, &all_keys(), settings(512)).unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..512).unwrap();
    // By hand, on first-reel a the second reel lets one or both paths pay 5.
    // On first-reel b, one or neither pay 2. No other reel affects the
    // winning amounts. The hard cap clips 5 + 5 to 7.
    let by_first_two_stops = [[5, 7, 5], [2, 0, 2]];
    let mut visited = BTreeSet::new();
    let mut counts = BTreeMap::new();
    for outcome in discovery.outcomes() {
        let round = run.replay(outcome).unwrap();
        let stops: [u32; 5] = round
            .events()
            .iter()
            .find_map(|event| match &event.payload {
                Payload::GridRevealed { stops, .. } => stops.as_slice().try_into().ok(),
                _ => None,
            })
            .unwrap();
        let expected = by_first_two_stops[stops[0] as usize][stops[1] as usize] * 1_000_000;
        assert_eq!(outcome.payout, Amount(expected), "{stops:?}");
        if visited.insert(stops) {
            *counts.entry(expected).or_insert(0) += 1;
        }
    }
    assert_eq!(visited.len(), 72);
    assert_eq!(
        counts,
        BTreeMap::from([(0, 12), (2_000_000, 24), (5_000_000, 24), (PRIZE, 12)])
    );
    let ordinal_zero = discovery.outcomes().next().unwrap();
    let round = run.replay(ordinal_zero).unwrap();
    let credits: Vec<_> = round
        .events()
        .iter()
        .filter_map(|event| match event.payload {
            Payload::AwardApplied { requested, .. } => Some((requested, event.delta)),
            _ => None,
        })
        .collect();
    assert_eq!(
        credits,
        [
            (Amount(5_000_000), Amount(5_000_000)),
            (Amount(5_000_000), Amount(2_000_000))
        ]
    );
    let pool = run.build_pool(&discovery).unwrap();
    assert!(pool.is_complete());
    assert_eq!(pool.assigned_hit_rate(), &share(5, 6));
    assert_eq!(pool.assigned_rtp(), &share(7, 2));
    for bucket in pool.buckets() {
        let expected = share(counts[&bucket.payout.0], 72);
        assert_eq!(bucket.probability, expected);
        assert_eq!(
            bucket.conditional_share,
            Some(share(1, bucket.outcomes.len() as u64))
        );
    }
}

#[test]
fn conditional_odds_multiply_and_rare_mass_does_not_expand_the_pool() {
    let snapshot = fixture();
    let one_percent = plan(&[(0, share(99, 100)), (PRIZE, share(1, 100))]);
    let run = Generation::prepare(&snapshot, &one_percent, settings(298)).unwrap();
    let mut discovered = run.start();
    run.scan(&mut discovered, 0..298).unwrap();
    let pool = run.build_pool(&discovered).unwrap();
    let prize = &pool.buckets()[1];
    assert_eq!(prize.outcomes.len(), 50);
    assert_eq!(prize.conditional_share, Some(share(2, 100)));
    assert_eq!(prize.probability_per_outcome(), Some(share(2, 10_000)));

    let rare = plan(&[
        (0, share(9_999_999, 10_000_000)),
        (PRIZE, share(1, 10_000_000)),
    ]);
    let run = Generation::prepare(&snapshot, &rare, settings(46)).unwrap();
    let mut discovered = run.start();
    run.scan(&mut discovered, 0..46).unwrap();
    let pool = run.build_pool(&discovered).unwrap();
    let prize = &pool.buckets()[1];
    assert_eq!(prize.outcomes.len(), 10);
    assert_eq!(
        pool.buckets()
            .iter()
            .map(|bucket| bucket.outcomes.len())
            .sum::<usize>(),
        12
    );
    assert_eq!(prize.probability_per_outcome(), Some(share(1, 100_000_000)));
    assert_eq!(pool.assigned_rtp(), &share(7, 10_000_000));
    assert!(pool.is_complete());
    assert_eq!(run.sample(&pool, [0; 32]).unwrap().payout, Amount(0));
}

#[test]
fn a_missing_key_blocks_sampling_and_never_lends_its_mass_to_another_key() {
    let snapshot = fixture();
    let run = Generation::prepare(
        &snapshot,
        &plan(&[(0, share(99, 100)), (PRIZE, share(1, 100))]),
        settings(2),
    )
    .unwrap();
    let mut discovered = run.start();
    run.scan(&mut discovered, 0..1).unwrap();
    assert_eq!(
        run.build_pool(&discovered).unwrap().buckets()[0].missing_status,
        Some(PayoutStatus::Unsearched)
    );
    run.scan(&mut discovered, 1..2).unwrap();
    let pool = run.build_pool(&discovered).unwrap();
    assert_eq!(pool.missing_probability(), &share(99, 100));
    assert_eq!(
        pool.buckets()[0].missing_status,
        Some(PayoutStatus::Exhausted)
    );
    assert_eq!(
        pool.buckets()[1].probability_per_outcome(),
        Some(share(1, 100))
    );
    assert_eq!(pool.assigned_hit_rate(), &share(1, 100));
    assert_eq!(pool.assigned_rtp(), &share(7, 100));
    let breakdown = run.breakdown(&discovered, None).unwrap();
    assert_eq!(breakdown.coverage, share(1, 100));
    assert_eq!(breakdown.missing, share(99, 100));
    assert_eq!(breakdown.credited_rtp, share(7, 100));
    let missing = run.breakdown(&discovered, Some(Amount(0))).unwrap();
    assert_eq!(missing.coverage, share(0, 1));
    assert_eq!(missing.missing, share(99, 100));
    assert!(missing.awards.is_empty());
    assert!(!pool.is_complete());
    assert!(matches!(
        run.sample(&pool, [0; 32]),
        Err(Error::IncompleteCoverage)
    ));
}

#[test]
fn disjoint_shards_and_a_restored_checkpoint_match_one_pass_byte_for_byte() {
    let snapshot = fixture();
    let plan = all_keys();
    let run = Generation::prepare(&snapshot, &plan, settings(46)).unwrap();
    let mut early = run.start();
    let mut late = run.start();
    run.scan(&mut late, 25..46).unwrap();
    run.scan(&mut early, 0..25).unwrap();
    let checkpoint = late.checkpoint().unwrap();
    let restarted = Generation::prepare(&snapshot, &plan, settings(46)).unwrap();
    let mut restored = restarted.restore(&checkpoint).unwrap();
    assert_eq!(restored.checkpoint().unwrap(), checkpoint);
    assert!(matches!(
        restarted.scan(&mut restored, 23..26),
        Err(Error::OverlappingRange)
    ));
    assert_eq!(restored.checkpoint().unwrap(), checkpoint);
    restarted.merge(&mut restored, early).unwrap();

    let mut one_pass = run.start();
    run.scan(&mut one_pass, 0..46).unwrap();
    assert_eq!(
        restored.checkpoint().unwrap(),
        one_pass.checkpoint().unwrap()
    );
    let restored_pool = restarted.build_pool(&restored).unwrap();
    let single_pool = run.build_pool(&one_pass).unwrap();
    assert_eq!(
        serde_json::to_vec(&restored_pool).unwrap(),
        serde_json::to_vec(&single_pool).unwrap()
    );

    let mut tampered: Value = serde_json::from_slice(&checkpoint).unwrap();
    tampered["retainedOrdinals"].as_array_mut().unwrap().pop();
    assert!(matches!(
        run.restore(&serde_json::to_vec(&tampered).unwrap()),
        Err(Error::InvalidCheckpoint)
    ));

    // Independent SHA-256 ticket vectors exercise both stages and all payouts.
    for (seed, payout, ordinal) in [(11, 0, 8), (13, 5, 39), (2, 7, 18), (0, 2, 17), (11, 0, 8)] {
        let outcome = run.sample(&single_pool, [seed; 32]).unwrap();
        assert_eq!(
            (outcome.payout, outcome.ordinal),
            (Amount(payout * 1_000_000), ordinal)
        );
    }
    let outcome = restored.outcomes().next().unwrap();
    let mut changed: Outcome =
        serde_json::from_value(serde_json::to_value(outcome).unwrap()).unwrap();
    changed.trace_hash = "substituted trace".into();
    assert!(matches!(run.replay(&changed), Err(Error::InvalidTrace)));
}

#[test]
fn bounded_probe_freezes_weighted_keys_even_after_other_payouts_are_witnessed() {
    let snapshot = fixture();
    let mut plan = plan(&[(0, share(1, 2))]);
    plan.ranges.push(RangeTarget {
        lower: Amount(1),
        upper: Amount(PRIZE),
        probability: share(1, 2),
        mean: None,
        minima: DiversityMinima::default(),
        range_minima: DiversityMinima::default(),
    });
    let settings = Settings {
        evidence_seeds: 1,
        enumeration_limit: 0,
        ..settings(46)
    };
    let run = Generation::prepare(&snapshot, &plan, settings).unwrap();
    let mut found = run.start();
    run.scan(&mut found, 0..23).unwrap();
    let checkpoint = found.checkpoint().unwrap();
    let mut resumed = run.restore(&checkpoint).unwrap();
    run.scan(&mut resumed, 23..46).unwrap();
    assert_eq!(
        run.allocation().ranges()[0].allocated_keys(),
        &[Amount(PRIZE)]
    );
    let pool = run.build_pool(&resumed).unwrap();
    assert_eq!(
        pool.buckets()
            .iter()
            .map(|bucket| bucket.payout.0)
            .collect::<Vec<_>>(),
        [0, PRIZE]
    );
    assert_eq!(pool.assigned_rtp(), &share(7, 2));

    let reassessed = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            evidence_seeds: 3,
            ..settings
        },
    )
    .unwrap();
    assert_ne!(reassessed.plan_hash(), run.plan_hash());
    assert!(matches!(
        reassessed.restore(&checkpoint),
        Err(Error::StaleIdentity)
    ));
    let reordered = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_budget: 45,
            max_retained: 45,
            ..settings
        },
    )
    .unwrap();
    assert_eq!(reordered.plan_hash(), run.plan_hash());
    assert!(matches!(
        reordered.restore(&checkpoint),
        Err(Error::StaleIdentity)
    ));

    let mut draft: Value =
        serde_json::from_str(include_str!("../fixtures/seeded-lines-v1.json")).unwrap();
    draft["modes"][0]["awards"][0]["amount"] = json!(["6"]);
    let changed = resolve_lines(&draft.to_string()).unwrap();
    let changed_run = Generation::prepare(&changed, &plan, settings).unwrap();
    assert!(matches!(
        changed_run.restore(&checkpoint),
        Err(Error::StaleIdentity)
    ));

    let allocation = serde_json::to_value(run.allocation()).unwrap();
    let previous_hash = run.run_hash().to_owned();
    let (extended, carried) = run.extend(resumed, 47, 47).unwrap();
    assert_ne!(extended.run_hash(), previous_hash);
    assert_eq!(
        serde_json::to_value(extended.allocation()).unwrap(),
        allocation
    );
    assert_eq!(carried.searched(), 46);
    let verified = extended.restore(&carried.checkpoint().unwrap()).unwrap();
    assert!(verified.outcomes().eq(carried.outcomes()));
}

#[test]
fn only_positive_keys_count_and_range_and_remainder_diversity_stay_separate() {
    let snapshot = fixture();
    let mut plan = plan(&[(0, share(1, 2)), (2_000_000, share(1, 5))]);
    plan.ranges.push(RangeTarget {
        lower: Amount(1),
        upper: Amount(PRIZE),
        probability: share(3, 10),
        mean: Some(share(7, 1)),
        minima: DiversityMinima {
            patterns: 2,
            ..DiversityMinima::default()
        },
        range_minima: DiversityMinima {
            distinct_seeds: 4,
            ..DiversityMinima::default()
        },
    });
    let run = Generation::prepare(&snapshot, &plan, settings(10)).unwrap();
    let mut found = run.start();
    run.scan(&mut found, 0..4).unwrap();
    run.scan(&mut found, 8..9).unwrap(); // cover zero without affecting the positive range
    let pool = run.build_pool(&found).unwrap();
    let ordinals: Vec<_> = found.outcomes().map(|outcome| outcome.ordinal).collect();
    assert_eq!(ordinals, [0, 2, 3, 8]); // ordinal 1 pays 5x, the zero-weight remainder key
    assert_eq!(pool.missing_probability(), &share(0, 1));
    assert!(!pool.is_complete());
    let prize = &pool.buckets()[2];
    assert_eq!(
        prize.diversity,
        DiversityMinima {
            distinct_seeds: 2,
            grids: 1,
            patterns: 1,
            experiences: 1
        }
    );
    assert_ne!(prize.outcomes[0].trace_hash, prize.outcomes[1].trace_hash);
    assert_eq!(pool.shortfalls().len(), 2);
    assert_eq!(pool.shortfalls()[0].scope, CoverageScope::Remainder);
    assert_eq!(pool.shortfalls()[0].actual, prize.diversity);
    assert_eq!(pool.shortfalls()[1].scope, CoverageScope::WholeRange);
    assert_eq!(pool.shortfalls()[1].actual.distinct_seeds, 3);
}

#[test]
fn seed_range_and_retention_limits_leave_the_last_checkpoint_intact() {
    let snapshot = fixture();
    let plan = all_keys();
    assert!(matches!(
        Generation::prepare(&snapshot, &plan, settings(MAX_SEED_BUDGET + 1)),
        Err(Error::SeedLimit)
    ));
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            max_retained: 1,
            ..settings(3)
        },
    )
    .unwrap();
    let mut found = run.start();
    let start = found.checkpoint().unwrap();
    assert!(matches!(
        run.scan(&mut found, 0..2),
        Err(Error::RetentionLimit)
    ));
    assert_eq!(found.checkpoint().unwrap(), start);
    assert!(matches!(
        run.scan(&mut found, 2..4),
        Err(Error::InvalidRange)
    ));
    run.scan(&mut found, 0..1).unwrap();
    let last_good = found.checkpoint().unwrap();
    let mut shard = run.start();
    run.scan(&mut shard, 1..2).unwrap();
    assert!(matches!(
        run.merge(&mut found, shard),
        Err(Error::RetentionLimit)
    ));
    assert_eq!(found.checkpoint().unwrap(), last_good);
    assert!(matches!(
        run.restore(&vec![b' '; 512 * 1024 + 1]),
        Err(Error::InvalidCheckpoint)
    ));
}

#[test]
fn ceilings_decouple_500k_seed_budget_and_10k_retained_from_feasibility_probe() {
    assert_eq!(MAX_SEED_BUDGET, 500_000);
    assert_eq!(MAX_RETAINED_SEEDS, 10_000);
    assert_eq!(MAX_SEARCH_SEEDS, 10_000);

    let snapshot = fixture();
    let plan = all_keys();

    let max_settings = Settings {
        seed_prefix: [1; 24],
        seed_budget: MAX_SEED_BUDGET,
        evidence_seeds: 0,
        enumeration_limit: 72,
        max_retained: MAX_RETAINED_SEEDS,
        retention_policy: RetentionPolicy::PerBucket,
    };
    let per_bucket = Generation::prepare(&snapshot, &plan, max_settings).unwrap();
    let legacy = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            retention_policy: RetentionPolicy::GlobalLimit,
            ..max_settings
        },
    )
    .unwrap();
    assert_eq!(per_bucket.plan_hash(), legacy.plan_hash());
    assert_ne!(per_bucket.run_hash(), legacy.run_hash());

    // Historical JSON without retentionPolicy decodes as GlobalLimit and
    // re-serializes without the field, preserving legacy run hashes.
    let legacy_json = serde_json::to_value(legacy.settings()).unwrap();
    assert!(legacy_json.get("retentionPolicy").is_none());
    let decoded_legacy: Settings = serde_json::from_value(legacy_json).unwrap();
    assert_eq!(
        decoded_legacy.retention_policy,
        RetentionPolicy::GlobalLimit
    );

    let per_bucket_json = serde_json::to_value(per_bucket.settings()).unwrap();
    assert_eq!(per_bucket_json["retentionPolicy"], json!("per-bucket"));
    let decoded_per_bucket: Settings = serde_json::from_value(per_bucket_json).unwrap();
    assert_eq!(
        decoded_per_bucket.retention_policy,
        RetentionPolicy::PerBucket
    );

    assert!(matches!(
        Generation::prepare(
            &snapshot,
            &plan,
            Settings {
                seed_budget: MAX_SEED_BUDGET + 1,
                ..max_settings
            },
        ),
        Err(Error::SeedLimit)
    ));
    assert!(matches!(
        Generation::prepare(
            &snapshot,
            &plan,
            Settings {
                max_retained: MAX_RETAINED_SEEDS + 1,
                ..max_settings
            },
        ),
        Err(Error::SeedLimit)
    ));
    assert!(matches!(
        Generation::prepare(
            &snapshot,
            &plan,
            Settings {
                evidence_seeds: MAX_SEARCH_SEEDS as u32 + 1,
                ..max_settings
            },
        ),
        Err(Error::SeedLimit)
    ));

    let support = inspect_support(&snapshot, plan.cap, 72, &[], MAX_SEED_BUDGET as usize).unwrap();
    assert_eq!(support.missing_status(), PayoutStatus::Unsearched);
    assert!(matches!(
        inspect_support(&snapshot, plan.cap, 72, &[], MAX_SEED_BUDGET as usize + 1),
        Err(SupportError::SearchLimit)
    ));
}

#[test]
fn per_bucket_100k_discovery_recovers_rare_payout_past_zero_saturation() {
    // 1/100 * 1/100 = 1/10,000 natural hit rate for 50x; 99.99% 0x losses.
    let mut strip = vec!["b"; 100];
    strip[0] = "a";
    let draft = json!({
        "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
        "id": "rare-100k", "modeId": "base",
        "modes": [{
            "id": "base",
            "symbols": ["a", "b"],
            "strips": [strip, strip, ["a"], ["a"], ["a"]],
            "lines": [{"id": "middle", "rows": [1, 1, 1, 1, 1]}],
            "awards": [{"symbolId": "a", "count": 5, "amount": ["50"], "quantize": "exact"}]
        }]
    });
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let plan = PlanInput {
        cap: Amount(50_000_000),
        hit_rate: None,
        rtp: None,
        exacts: vec![
            ExactTarget {
                payout: Amount(0),
                probability: share(999, 1_000),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(50_000_000),
                probability: share(1, 1_000),
                minima: DiversityMinima {
                    distinct_seeds: 2,
                    ..DiversityMinima::default()
                },
            },
        ],
        ranges: vec![],
    };
    let legacy_settings = Settings {
        seed_prefix: [7; 24],
        seed_budget: 100_000,
        evidence_seeds: 0,
        enumeration_limit: 10_000,
        max_retained: 200,
        retention_policy: RetentionPolicy::GlobalLimit,
    };
    let legacy = Generation::prepare(&snapshot, &plan, legacy_settings).unwrap();
    let mut legacy_discovery = legacy.start();
    assert!(matches!(
        legacy.scan(&mut legacy_discovery, 0..1_000),
        Err(Error::RetentionLimit)
    ));

    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            retention_policy: RetentionPolicy::PerBucket,
            ..legacy_settings
        },
    )
    .unwrap();
    let caps = run.retention_caps().unwrap();
    assert_eq!(caps.values().sum::<u32>(), 200);
    assert!(caps[&Amount(50_000_000)] >= 2);
    assert!(caps[&Amount(0)] < 200);

    let mut discovery = run.start();
    let mut cursor = 0;
    while cursor < 100_000 && !discovery.is_saturated() {
        let next = (cursor + 4_096).min(100_000);
        run.scan(&mut discovery, cursor..next).unwrap();
        cursor = discovery.searched();
    }
    let pool = run.build_pool(&discovery).unwrap();
    assert!(pool.is_complete(), "shortfalls: {:?}", pool.shortfalls());
    assert_eq!(pool.assigned_hit_rate(), &share(1, 1_000));
    assert_eq!(pool.assigned_rtp(), &share(50, 1_000));
    let zero_bucket = &pool.buckets()[0];
    let rare_bucket = &pool.buckets()[1];
    assert!(zero_bucket.saturated);
    assert_eq!(
        zero_bucket.outcomes.len(),
        zero_bucket.retention_cap.unwrap() as usize
    );
    assert!(rare_bucket.outcomes.len() >= 2);
    assert!(discovery.outcomes().len() <= 200);

    let checkpoint = discovery.checkpoint().unwrap();
    let restored = run.restore(&checkpoint).unwrap();
    assert_eq!(restored.checkpoint().unwrap(), checkpoint);
    assert_eq!(restored.is_saturated(), discovery.is_saturated());
}

#[test]
fn per_bucket_stops_early_only_after_saturation_and_all_exact_remainder_and_whole_range_minima() {
    let snapshot = fixture();
    let mut plan = PlanInput {
        cap: Amount(PRIZE),
        hit_rate: None,
        rtp: None,
        exacts: vec![
            ExactTarget {
                payout: Amount(0),
                probability: share(1, 4),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(2_000_000),
                probability: share(1, 4),
                minima: DiversityMinima {
                    grids: 2,
                    ..DiversityMinima::default()
                },
            },
        ],
        ranges: vec![RangeTarget {
            lower: Amount(1),
            upper: Amount(PRIZE),
            probability: share(1, 2),
            mean: None,
            minima: DiversityMinima {
                patterns: 2,
                ..DiversityMinima::default()
            },
            range_minima: DiversityMinima {
                distinct_seeds: 20,
                ..DiversityMinima::default()
            },
        }],
    };
    let settings = Settings {
        seed_prefix: [3; 24],
        seed_budget: 10_000,
        evidence_seeds: 0,
        enumeration_limit: 72,
        max_retained: 40,
        retention_policy: RetentionPolicy::PerBucket,
    };
    let run = Generation::prepare(&snapshot, &plan, settings).unwrap();

    let mut single_pass = run.start();
    run.scan(&mut single_pass, 0..10_000).unwrap();
    assert!(single_pass.is_saturated());
    assert!(run.is_saturated(&single_pass).unwrap());
    let stopped_at = single_pass.searched();
    assert!(stopped_at < 10_000);
    assert_eq!(single_pass.outcomes().len(), 40);

    // Batch size does not change the early-stop point or retained ordinals.
    let mut batched = run.start();
    let mut cursor = 0;
    while cursor < 10_000 && !batched.is_saturated() {
        let next = (cursor + 17).min(10_000);
        run.scan(&mut batched, cursor..next).unwrap();
        cursor = batched.searched();
    }
    assert_eq!(
        batched.checkpoint().unwrap(),
        single_pass.checkpoint().unwrap()
    );

    let pool = run.build_pool(&single_pass).unwrap();
    assert!(pool.is_complete());
    assert!(pool.is_saturated());
    assert!(
        pool.buckets()
            .iter()
            .all(|bucket| bucket.retention_cap.is_some() && bucket.saturated)
    );
    let pool_json = serde_json::to_value(&pool).unwrap();
    assert_eq!(pool_json["saturated"], json!(true));
    assert_eq!(pool_json["buckets"][0]["saturated"], json!(true));
    assert!(pool_json["buckets"][0]["retentionCap"].is_u64());

    // Scanning past early saturation is a no-op and never advances the range.
    let before = single_pass.checkpoint().unwrap();
    run.scan(&mut single_pass, stopped_at..(stopped_at + 10))
        .unwrap();
    assert_eq!(single_pass.checkpoint().unwrap(), before);

    // A forged checkpoint claiming ranges past the deterministic early-stop point is rejected.
    let mut forged: Value = serde_json::from_slice(&before).unwrap();
    forged["ranges"][0]["end"] = json!(stopped_at + 5);
    assert!(matches!(
        run.restore(&serde_json::to_vec(&forged).unwrap()),
        Err(Error::InvalidCheckpoint)
    ));

    // When max_retained cannot fund every positive bucket or mandatory floor,
    // per-bucket prepare fails explicitly with Error::RetentionLimit.
    assert!(matches!(
        Generation::prepare(
            &snapshot,
            &all_keys(),
            Settings {
                seed_budget: 200,
                max_retained: 3, // 4 positive buckets require at least 4 slots
                ..settings
            },
        ),
        Err(Error::RetentionLimit)
    ));
    plan.exacts[0].minima.distinct_seeds = 50;
    assert!(matches!(
        Generation::prepare(
            &snapshot,
            &plan,
            Settings {
                seed_budget: 200,
                max_retained: 20, // floors sum to > 50
                ..settings
            },
        ),
        Err(Error::RetentionLimit)
    ));
    // Range whole-range minimum also contributes to the required floor sum.
    plan.exacts[0].minima.distinct_seeds = 0;
    // Exact floors: 0x=1, 2x=2 (grids=2), remainder [5x,7x]=2 (patterns=2), whole [2x,5x,7x]=20 => total floor = 21.
    assert!(matches!(
        Generation::prepare(
            &snapshot,
            &plan,
            Settings {
                seed_budget: 200,
                max_retained: 20,
                ..settings
            },
        ),
        Err(Error::RetentionLimit)
    ));
    let exact_floor_run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_budget: 200,
            max_retained: 21,
            ..settings
        },
    )
    .unwrap();
    assert_eq!(
        exact_floor_run
            .retention_caps()
            .unwrap()
            .values()
            .sum::<u32>(),
        21
    );
}

#[test]
fn extending_per_bucket_run_preserves_identity_and_rescans_cleanly_across_cap_changes() {
    let snapshot = fixture();
    let plan = all_keys();
    let initial_settings = Settings {
        seed_prefix: [5; 24],
        seed_budget: 64,
        evidence_seeds: 0,
        enumeration_limit: 72,
        max_retained: 16,
        retention_policy: RetentionPolicy::PerBucket,
    };
    let run = Generation::prepare(&snapshot, &plan, initial_settings).unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..64).unwrap();
    let initial_ordinals: BTreeSet<u32> = discovery
        .outcomes()
        .map(|outcome| outcome.ordinal)
        .collect();
    let initial_caps = run.retention_caps().unwrap();
    let initial_plan_hash = run.plan_hash().to_owned();
    let initial_run_hash = run.run_hash().to_owned();

    // Budget-only extension keeps caps unchanged and carries progress without rescan.
    let (budget_only, carried_same_caps) = run.extend(discovery, 128, 16).unwrap();
    assert_eq!(budget_only.plan_hash(), initial_plan_hash);
    assert_ne!(budget_only.run_hash(), initial_run_hash);
    assert_eq!(budget_only.retention_caps().unwrap(), initial_caps);
    let checkpoint = carried_same_caps.checkpoint().unwrap();
    assert_eq!(
        budget_only
            .restore(&checkpoint)
            .unwrap()
            .checkpoint()
            .unwrap(),
        checkpoint
    );

    // Extending max_retained raises caps monotonically and rescans the scanned
    // prefix so restore() and fresh single-pass runs match byte-for-byte.
    let (wider, mut carried_wider) = budget_only.extend(carried_same_caps, 256, 48).unwrap();
    let wider_caps = wider.retention_caps().unwrap();
    for (payout, old_cap) in &initial_caps {
        assert!(wider_caps[payout] >= *old_cap);
    }
    let carried_ordinals: BTreeSet<u32> = carried_wider
        .outcomes()
        .map(|outcome| outcome.ordinal)
        .collect();
    assert!(initial_ordinals.is_subset(&carried_ordinals));
    let wider_checkpoint = carried_wider.checkpoint().unwrap();
    assert_eq!(
        wider
            .restore(&wider_checkpoint)
            .unwrap()
            .checkpoint()
            .unwrap(),
        wider_checkpoint
    );

    let cursor = carried_wider.searched();
    if cursor < 256 && !carried_wider.is_saturated() {
        wider.scan(&mut carried_wider, cursor..256).unwrap();
    }
    let fresh = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_budget: 256,
            max_retained: 48,
            ..initial_settings
        },
    )
    .unwrap();
    let mut one_pass = fresh.start();
    fresh.scan(&mut one_pass, 0..256).unwrap();
    assert_eq!(
        carried_wider.checkpoint().unwrap(),
        one_pass.checkpoint().unwrap()
    );
}

#[test]
fn per_bucket_retains_unbiased_earliest_matches_compatible_with_diversity_fitting() {
    let snapshot = fixture();
    let plan = all_keys();
    let settings = Settings {
        seed_prefix: [11; 24],
        seed_budget: 2_000,
        evidence_seeds: 0,
        enumeration_limit: 72,
        max_retained: 200,
        retention_policy: RetentionPolicy::PerBucket,
    };
    let run = Generation::prepare(&snapshot, &plan, settings).unwrap();
    let caps = run.retention_caps().unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..2_000).unwrap();
    assert!(discovery.is_saturated());
    let searched = discovery.searched();

    // Independently play 0..searched and take the earliest `cap` hits per payout.
    let mut expected_by_payout: BTreeMap<Amount, Vec<u32>> = BTreeMap::new();
    let rules = run.allocation().identity().rules();
    for ordinal in 0..searched {
        let mut seed = [0u8; 32];
        seed[..24].copy_from_slice(&settings.seed_prefix);
        seed[24..].copy_from_slice(&u64::from(ordinal).to_be_bytes());
        let round = play_resolved_round(&snapshot, seed, rules).unwrap();
        if let Some(payout) = round.allocation_payout() {
            let entry = expected_by_payout.entry(payout).or_default();
            if entry.len() < caps[&payout] as usize {
                entry.push(ordinal);
            }
        }
    }

    let pool = run.build_pool(&discovery).unwrap();
    assert!(pool.is_complete());
    assert!(pool.is_saturated());
    for bucket in pool.buckets() {
        let actual: Vec<u32> = bucket.outcomes.iter().map(|o| o.ordinal).collect();
        assert_eq!(actual, expected_by_payout[&bucket.payout]);
    }

    // Diversity fitting and breakdown operate cleanly on the unbiased per-bucket pool.
    let preferences = FitPreferences {
        priorities: BTreeMap::from([(Family::LosingGrids, 4)]),
        experience_minima: BTreeMap::new(),
    };
    let (comparison, fit) = run
        .compare_diversity(&discovery, Amount(0), Some(&preferences))
        .unwrap();
    assert!(comparison.fit_block.is_none());
    let fitted = run
        .with_diversity_fits(BTreeMap::from([(Amount(0), fit.unwrap())]))
        .build_pool(&discovery)
        .unwrap();
    assert_eq!(fitted.assigned_rtp(), pool.assigned_rtp());
    assert_eq!(fitted.assigned_hit_rate(), pool.assigned_hit_rate());
    let loss_mass = fitted.buckets()[0]
        .outcome_weights()
        .fold(share(0, 1), |sum, (_, weight)| &sum + &weight);
    assert_eq!(loss_mass, share(1, 6));
}

#[test]
fn per_bucket_hard_caps_stay_unbiased_prevent_starvation_and_reject_gapped_scans() {
    // 2 payouts: 0x (common, mostly one visible grid) and 5x (rare, 1/400).
    // With grids=4 on 0x and max_retained=8, 0x gets cap=5 and 5x gets cap=3.
    // Hard caps keep strictly the earliest `cap` hits per bucket without
    // over-retaining for diversity, reporting any unmet minimum as a shortfall.
    let mut r1 = vec!["b"; 20];
    r1[0] = "a";
    let mut r2 = vec!["c"; 20];
    r2[0] = "a";
    let draft = json!({
        "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
        "id": "hard-cap-diversity", "modeId": "base",
        "modes": [{
            "id": "base",
            "symbols": ["a", "b", "c"],
            "strips": [r1, r2, ["a"], ["a"], ["a"]],
            "lines": [{"id": "middle", "rows": [1, 1, 1, 1, 1]}],
            "awards": [{"symbolId": "a", "count": 5, "amount": ["5"], "quantize": "exact"}]
        }]
    });
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let plan = PlanInput {
        cap: Amount(5_000_000),
        hit_rate: None,
        rtp: None,
        exacts: vec![
            ExactTarget {
                payout: Amount(0),
                probability: share(1, 2),
                minima: DiversityMinima {
                    grids: 4,
                    ..DiversityMinima::default()
                },
            },
            ExactTarget {
                payout: Amount(5_000_000),
                probability: share(1, 2),
                minima: DiversityMinima {
                    distinct_seeds: 2,
                    ..DiversityMinima::default()
                },
            },
        ],
        ranges: vec![],
    };
    let settings = Settings {
        seed_prefix: [13; 24],
        seed_budget: 5_000,
        evidence_seeds: 0,
        enumeration_limit: 400,
        max_retained: 8,
        retention_policy: RetentionPolicy::PerBucket,
    };
    let run = Generation::prepare(&snapshot, &plan, settings).unwrap();
    let caps = run.retention_caps().unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..5_000).unwrap();
    assert!(discovery.is_saturated());
    let searched = discovery.searched();
    assert!(searched < 5_000);

    // Independently collect earliest `cap` ordinals per bucket and verify exact equality.
    let mut expected_by_payout: BTreeMap<Amount, Vec<u32>> = BTreeMap::new();
    let rules = run.allocation().identity().rules();
    for ordinal in 0..searched {
        let mut seed = [0u8; 32];
        seed[..24].copy_from_slice(&settings.seed_prefix);
        seed[24..].copy_from_slice(&u64::from(ordinal).to_be_bytes());
        let round = play_resolved_round(&snapshot, seed, rules).unwrap();
        if let Some(payout) = round.allocation_payout() {
            let entry = expected_by_payout.entry(payout).or_default();
            if entry.len() < caps[&payout] as usize {
                entry.push(ordinal);
            }
        }
    }

    let pool = run.build_pool(&discovery).unwrap();
    assert!(pool.is_saturated());
    assert!(!pool.is_complete());
    assert_eq!(pool.shortfalls().len(), 1);
    assert_eq!(pool.shortfalls()[0].scope, CoverageScope::Exact);
    assert_eq!(pool.shortfalls()[0].lower, Amount(0));
    assert!(pool.shortfalls()[0].actual.grids < 4);
    for bucket in pool.buckets() {
        let cap = bucket.retention_cap.unwrap() as usize;
        assert_eq!(bucket.outcomes.len(), cap);
        let actual: Vec<u32> = bucket.outcomes.iter().map(|o| o.ordinal).collect();
        assert_eq!(actual, expected_by_payout[&bucket.payout]);
    }
    let checkpoint = discovery.checkpoint().unwrap();
    assert_eq!(
        run.restore(&checkpoint).unwrap().checkpoint().unwrap(),
        checkpoint
    );

    // Non-zero-start, gapped, out-of-order scans and non-empty shard merges are rejected under PerBucket.
    let mut ordered = run.start();
    assert!(matches!(
        run.scan(&mut ordered, 10..20),
        Err(Error::InvalidRange)
    ));
    run.scan(&mut ordered, 0..10).unwrap();
    assert!(matches!(
        run.scan(&mut ordered, 20..30),
        Err(Error::InvalidRange)
    ));
    assert!(matches!(
        run.scan(&mut ordered, 5..15),
        Err(Error::OverlappingRange)
    ));
    let mut shard = run.start();
    run.scan(&mut shard, 0..10).unwrap();
    assert!(matches!(
        run.merge(&mut ordered, shard),
        Err(Error::InvalidRange)
    ));
}

#[test]
fn per_bucket_unmet_whole_range_patterns_never_starve_rare_bucket_cap() {
    // 0x (common), 1x (common, single pattern), and 50x (rare, single pattern).
    // A whole-range [1x, 50x] patterns minimum cannot be met, and 0x has an
    // unmet grids minimum. Hard caps stop 0x and 1x at their exact caps so the
    // rare 50x bucket still fills all the way to its cap (> floor).
    let mut strip = vec!["b"; 20];
    strip[0] = "a";
    strip[1] = "c";
    let draft = json!({
        "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
        "id": "no-starvation", "modeId": "base",
        "modes": [{
            "id": "base",
            "symbols": ["a", "b", "c"],
            "strips": [strip, ["a", "b"], ["a"], ["a"], ["a"]],
            "lines": [{"id": "middle", "rows": [1, 1, 1, 1, 1]}],
            "awards": [
                {"symbolId": "b", "count": 1, "amount": ["1"], "quantize": "exact"},
                {"symbolId": "a", "count": 5, "amount": ["50"], "quantize": "exact"}
            ]
        }]
    });
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let plan = PlanInput {
        cap: Amount(50_000_000),
        hit_rate: None,
        rtp: None,
        exacts: vec![
            ExactTarget {
                payout: Amount(0),
                probability: share(50, 100),
                minima: DiversityMinima {
                    grids: 3,
                    ..DiversityMinima::default()
                },
            },
            ExactTarget {
                payout: Amount(1_000_000),
                probability: share(49, 100),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(50_000_000),
                probability: share(1, 100),
                minima: DiversityMinima {
                    distinct_seeds: 1,
                    ..DiversityMinima::default()
                },
            },
        ],
        ranges: vec![RangeTarget {
            lower: Amount(1_000_000),
            upper: Amount(50_000_000),
            probability: share(0, 1),
            mean: None,
            minima: DiversityMinima::default(),
            range_minima: DiversityMinima {
                patterns: 5,
                ..DiversityMinima::default()
            },
        }],
    };
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_prefix: [19; 24],
            seed_budget: 10_000,
            evidence_seeds: 0,
            enumeration_limit: 0,
            max_retained: 60,
            retention_policy: RetentionPolicy::PerBucket,
        },
    )
    .unwrap();
    let caps = run.retention_caps().unwrap();
    assert!(
        caps[&Amount(50_000_000)] > 1,
        "rare cap should exceed floor"
    );

    let mut discovery = run.start();
    run.scan(&mut discovery, 0..10_000).unwrap();
    assert!(discovery.is_saturated());
    assert!(discovery.searched() < 10_000);

    let pool = run.build_pool(&discovery).unwrap();
    assert!(pool.is_saturated());
    assert!(!pool.is_complete());
    for bucket in pool.buckets() {
        let cap = bucket.retention_cap.unwrap() as usize;
        assert_eq!(
            bucket.outcomes.len(),
            cap,
            "bucket {:?} should fill exactly its cap",
            bucket.payout
        );
        assert!(bucket.saturated);
    }
    assert!(
        pool.shortfalls()
            .iter()
            .any(|gap| gap.scope == CoverageScope::WholeRange && gap.actual.patterns < 5)
    );
}

#[test]
fn recent_seed_decisions_reports_kept_saturated_unweighted_and_unclassified() {
    // 1) Kept, saturated, and unweighted decisions on a per-bucket run.
    let snapshot = fixture();
    // Fixture produces 0 and 7_000_000 (among other payouts). Allocate only 0 with cap 1
    // so the first 0 is Kept, subsequent 0s are Saturated, and non-zero payouts are Unweighted.
    let plan_zero_only = plan(&[(0, share(1, 1))]);
    let run = Generation::prepare(
        &snapshot,
        &plan_zero_only,
        Settings {
            seed_prefix: [7; 24],
            seed_budget: 256,
            evidence_seeds: 0,
            enumeration_limit: 72,
            max_retained: 2,
            retention_policy: RetentionPolicy::PerBucket,
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..256).unwrap();
    let tail = run.recent_seed_decisions(&discovery, 48).unwrap();
    assert!(!tail.is_empty());
    assert!(tail.len() <= 48);
    // Ascending ordinal order ending at searched - 1.
    assert!(tail.windows(2).all(|w| w[0].ordinal < w[1].ordinal));
    assert_eq!(tail.last().unwrap().ordinal + 1, discovery.searched());
    assert!(
        tail.iter()
            .any(|d| d.kept && d.reason == SeedDecisionReason::Kept && d.payout == Some(Amount(0)))
    );
    assert!(tail.iter().any(|d| {
        !d.kept && d.reason == SeedDecisionReason::Unweighted && d.payout != Some(Amount(0))
    }));

    // Force a frequent bucket (2_000_000) to saturate while waiting for a rarer bucket (0).
    let plan_two = plan(&[(0, share(90, 100)), (2_000_000, share(10, 100))]);
    let run_sat = Generation::prepare(
        &snapshot,
        &plan_two,
        Settings {
            seed_prefix: [7; 24],
            seed_budget: 256,
            evidence_seeds: 0,
            enumeration_limit: 72,
            max_retained: 10,
            retention_policy: RetentionPolicy::PerBucket,
        },
    )
    .unwrap();
    let mut discovery_sat = run_sat.start();
    run_sat.scan(&mut discovery_sat, 0..256).unwrap();
    let sat_tail = run_sat.recent_seed_decisions(&discovery_sat, 48).unwrap();
    assert!(
        sat_tail
            .iter()
            .any(|d| !d.kept && d.reason == SeedDecisionReason::Saturated && d.payout.is_some()),
        "expected saturated discard in {sat_tail:?}"
    );
    assert!(
        run_sat
            .recent_seed_decisions(&discovery_sat, 0)
            .unwrap()
            .is_empty()
    );

    // 2) Pool-excluded attempts have payout: None and reason: Unweighted.
    let mut draft: Value =
        serde_json::from_str(include_str!("../fixtures/seeded-lines-v1.json")).unwrap();
    draft["modes"][0]["awards"][0]["amount"] = json!(["18446744073709551615/1000000"]);
    draft["maximumReturnPolicy"] = json!({"version":1, "kind":"pool-exclusion"});
    let excluded_snapshot = resolve_lines(&draft.to_string()).unwrap();
    let run_excluded = Generation::prepare(
        &excluded_snapshot,
        &plan(&[(0, share(1, 1))]),
        Settings {
            seed_prefix: [3; 24],
            seed_budget: 64,
            evidence_seeds: 0,
            enumeration_limit: 72,
            max_retained: 64,
            retention_policy: RetentionPolicy::GlobalLimit,
        },
    )
    .unwrap();
    let mut discovery_excluded = run_excluded.start();
    run_excluded.scan(&mut discovery_excluded, 0..64).unwrap();
    let excluded_tail = run_excluded
        .recent_seed_decisions(&discovery_excluded, 48)
        .unwrap();
    assert_eq!(excluded_tail.len(), 48);
    assert!(
        excluded_tail.iter().any(|d| {
            !d.kept && d.reason == SeedDecisionReason::Unweighted && d.payout.is_none()
        }),
        "expected pool-excluded discard in {excluded_tail:?}"
    );
}
