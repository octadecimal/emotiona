use emotiona_contract::{
    Amount,
    feasibility::{
        CoverageScope, DiversityMinima, ExactTarget, PayoutStatus, PlanInput, RangeTarget, Share,
    },
    generation::{
        Error, Family, FitBlock, FitPreferences, Generation, MAX_SEED_BUDGET, Outcome, Settings,
    },
    resolution::{ResolvedSnapshot, resolve_lines},
    round::Payload,
};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

fn fixture() -> ResolvedSnapshot {
    resolve_lines(include_str!("fixtures/seeded-lines-v1.json")).unwrap()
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
        serde_json::from_str(include_str!("fixtures/free-spins-v5.json")).unwrap();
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
        serde_json::from_str(include_str!("fixtures/free-spins-v5.json")).unwrap();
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
        serde_json::from_str(include_str!("fixtures/seeded-lines-v1.json")).unwrap();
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
        let stops = round
            .events()
            .iter()
            .find_map(|event| match event.payload {
                Payload::GridRevealed { stops, .. } => Some(stops),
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
        serde_json::from_str(include_str!("fixtures/seeded-lines-v1.json")).unwrap();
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
