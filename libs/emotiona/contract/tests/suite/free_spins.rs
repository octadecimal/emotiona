use emotiona_contract::{
    Amount,
    feasibility::{
        DiversityMinima, ExactTarget, NaturalSupport, PayoutStatus, PlanInput, Share,
        inspect_support,
    },
    free_spins::test_final_spin_retrigger,
    generation::{AwardSplit, Error, Generation, Settings},
    lines::{EnumerationError, enumerate},
    resolution::{read_canonical_lines, resolve_lines},
    round::{Completion, Payload, RoundError, Rules, Scope, Variable, play_resolved_round},
};
use serde_json::{Value, json, to_vec};

const DRAFT: &str = include_str!("../fixtures/free-spins-v5.json");

fn seed() -> [u8; 32] {
    let mut seed = [0; 32];
    seed[31] = 3;
    seed
}

#[test]
fn forced_triggers_use_the_same_bounded_steps_without_changing_seeded_play() {
    let mut input: Value = serde_json::from_str(DRAFT).unwrap();
    input["freeSpins"]["symbolId"] = json!("a");
    input["freeSpins"]["entryThreshold"] = json!(15);
    input["freeSpins"]["retriggerThreshold"] = json!(1);
    let snapshot = resolve_lines(&input.to_string()).unwrap();
    let rules = Rules::default();
    let natural = play_resolved_round(&snapshot, seed(), rules).unwrap();
    assert_eq!(natural.total(), Amount(2_000_000).into());

    let forced = test_final_spin_retrigger(&snapshot, seed(), rules, 1_000_000).unwrap();
    let remaining: Vec<_> = forced
        .events()
        .iter()
        .filter_map(|event| match &event.payload {
            Payload::VariableSet {
                id,
                scope: Scope::Feature,
                value: Variable::Counter(count),
                ..
            } if id == "spins-remaining" => Some(*count),
            _ => None,
        })
        .collect();
    assert_eq!(remaining, [2, 1, 0, 3, 2, 1, 0]);
    assert_eq!(
        forced.events().last().unwrap().running_total,
        Amount(17_000_000).into()
    );
    assert_eq!(
        play_resolved_round(&snapshot, seed(), rules)
            .unwrap()
            .total(),
        natural.total()
    );
}

#[test]
fn the_last_spin_retriggers_and_the_next_multiplier_does_not_apply_early() {
    let snapshot = resolve_lines(DRAFT).expect("resolve the Free Spins definition");
    let round = play_resolved_round(&snapshot, seed(), Rules::default()).unwrap();
    let mut checkpoints = Vec::new();
    for event in round.events() {
        match &event.payload {
            Payload::AwardApplied { .. } => checkpoints.push(("credit", event.delta.0 / 1_000_000)),
            Payload::FeatureEntered => checkpoints.push(("enter", 0)),
            Payload::FeatureExited => checkpoints.push(("exit", 0)),
            Payload::VariableSet {
                scope: Scope::Feature,
                id,
                value: Variable::Counter(value),
                ..
            }
            | Payload::VariableSet {
                scope: Scope::Spin,
                id,
                value: Variable::Counter(value),
                ..
            } => checkpoints.push((id.as_str(), u64::from(*value))),
            _ => {}
        }
    }
    assert_eq!(
        checkpoints,
        [
            ("credit", 2),
            ("enter", 0),
            ("spins-remaining", 2),
            ("next-multiplier", 1),
            ("spins-remaining", 1),
            ("current-multiplier", 1),
            ("credit", 1),
            ("next-multiplier", 2),
            ("spins-remaining", 0),
            ("current-multiplier", 2),
            ("credit", 2),
            ("next-multiplier", 3),
            ("spins-remaining", 3),
            ("spins-remaining", 2),
            ("current-multiplier", 3),
            ("credit", 3),
            ("next-multiplier", 4),
            ("spins-remaining", 1),
            ("current-multiplier", 4),
            ("credit", 4),
            ("next-multiplier", 5),
            ("spins-remaining", 0),
            ("current-multiplier", 5),
            ("credit", 5),
            ("next-multiplier", 6),
            ("exit", 0),
        ]
    );
    assert_eq!(round.total(), Amount(17_000_000).into());
}

/// By hand from the ledger above: the entry pays 2x in the base game, then the
/// five free spins pay 1x to 5x. A cap takes its cut from the last credit.
#[test]
fn a_kept_round_splits_its_payout_between_the_base_game_and_the_feature() {
    let snapshot = resolve_lines(DRAFT).unwrap();
    for (cap, base, feature) in [
        (20_000_000, 2_000_000, 15_000_000),
        (17_000_000, 2_000_000, 15_000_000),
        (4_500_000, 2_000_000, 2_500_000),
        (1_500_000, 1_500_000, 0),
    ] {
        let run = Generation::prepare(
            &snapshot,
            &PlanInput {
                cap: Amount(cap),
                hit_rate: None,
                rtp: None,
                exacts: vec![ExactTarget {
                    payout: Amount(base + feature),
                    probability: Share::new(1, 1).unwrap(),
                    minima: DiversityMinima::default(),
                }],
                ranges: vec![],
            },
            Settings {
                seed_prefix: [0; 24],
                seed_budget: 4,
                evidence_seeds: 0,
                enumeration_limit: 0,
                max_retained: 4,
                retention_policy: Default::default(),
            },
        )
        .unwrap();
        let mut discovery = run.start();
        run.scan(&mut discovery, 0..4).unwrap();
        // Ordinal 3 is the seed of the ledger above.
        assert_eq!(
            discovery.split(3),
            Some(AwardSplit {
                base: Amount(base),
                feature: Amount(feature),
            }),
            "cap {cap}"
        );
    }
}

#[test]
fn stops_at_the_exact_cap_before_the_entry_or_next_multiplier() {
    let snapshot = resolve_lines(DRAFT).unwrap();
    for (cap, requested, credit, mode) in [
        (2_000_000, 2_000_000, 2_000_000, "base"),
        (1_500_000, 2_000_000, 1_500_000, "base"),
        (4_500_000, 2_000_000, 1_500_000, "free-spins"),
    ] {
        let round = play_resolved_round(
            &snapshot,
            seed(),
            Rules {
                cap: Some(Amount(cap)),
                ..Rules::default()
            },
        )
        .unwrap();
        assert_eq!(round.total(), Amount(cap).into());
        let [award, end] = &round.events()[round.events().len() - 2..] else {
            panic!()
        };
        assert!(
            matches!(award.payload, Payload::AwardApplied { requested: amount, .. } if amount == Amount(requested))
        );
        assert_eq!(award.delta, Amount(credit));
        assert_eq!(end.mode_path.last().unwrap(), mode);
        assert!(matches!(
            end.payload,
            Payload::RoundCompleted {
                reason: Completion::HardCap
            }
        ));
        assert_eq!(
            round
                .events()
                .iter()
                .filter(|event| matches!(event.payload, Payload::FeatureEntered))
                .count(),
            usize::from(mode == "free-spins"),
        );
    }
}

#[test]
fn maximum_return_policies_settle_a_scheduled_spin_and_keep_raw_awards() {
    let mut draft: Value = serde_json::from_str(DRAFT).unwrap();
    draft["winRules"]["rules"][0]["awards"][0]["amount"] = json!("4800000000");
    draft["winRules"]["rules"][1]["awards"][0]["amount"] = json!("700000000");
    draft["freeSpins"]["retriggerThreshold"] = json!(15);
    draft["freeSpins"]["multiplierIncrement"] = json!(0);
    let rules = Rules {
        cap: Some(Amount(5_000_000_000)),
        ..Rules::default()
    };
    let hard =
        play_resolved_round(&resolve_lines(&draft.to_string()).unwrap(), seed(), rules).unwrap();
    assert_eq!(hard.total(), Amount(5_000_000_000).into());
    assert_eq!(hard.events().len(), 25);
    assert!(hard.pool_eligible());
    assert!(hard.maximum_return().is_none());
    assert!(matches!(
        hard.events().last().unwrap().payload,
        Payload::RoundCompleted {
            reason: Completion::HardCap
        }
    ));

    for (kind, credits, eligible) in [
        ("capped-continuation", [4800, 200, 0], true),
        ("natural-limit", [4800, 700, 700], true),
        ("pool-exclusion", [4800, 700, 700], false),
    ] {
        let policy = json!({"version": 1, "kind": kind});
        draft["maximumReturnPolicy"] = policy.clone();
        let snapshot = resolve_lines(&draft.to_string()).unwrap();
        let round = play_resolved_round(&snapshot, seed(), rules).unwrap();
        let awarded: Vec<_> = round
            .events()
            .iter()
            .filter_map(|event| {
                matches!(event.payload, Payload::AwardApplied { .. })
                    .then_some(event.delta.0 / 1_000_000)
            })
            .collect();
        assert_eq!(awarded, credits);
        assert_eq!(round.events().len(), 39);
        assert_eq!(
            serde_json::to_value(&round).unwrap()["maximumReturn"],
            json!({
                "policy": policy,
                "rawAward": "6200000000",
                "creditedAward": (credits.iter().sum::<u64>() * 1_000_000).to_string(),
                "poolEligible": eligible
            })
        );
        let reopened = read_canonical_lines(snapshot.canonical_math()).unwrap();
        let replay = play_resolved_round(&reopened, seed(), rules).unwrap();
        assert_eq!(to_vec(&round).unwrap(), to_vec(&replay).unwrap());
        assert_ne!(
            snapshot.math_hash(),
            resolve_lines(DRAFT).unwrap().math_hash()
        );
        let cap = rules.cap.unwrap().0;
        let target = round.allocation_payout().map_or(0, |payout| payout.0);
        let run = Generation::prepare(
            &snapshot,
            &plan(cap, target),
            Settings {
                evidence_seeds: 0,
                ..settings()
            },
        )
        .unwrap();
        let mut discovery = run.start();
        run.scan(&mut discovery, 3..4).unwrap();
        let stats = discovery.maximum_return().unwrap();
        assert_eq!(stats.at_or_above_limit, 1);
        assert_eq!(stats.over_limit, 1);
        assert_eq!(stats.clipped, u32::from(kind == "capped-continuation"));
        assert_eq!(stats.excluded, u32::from(!eligible));
        assert_eq!(discovery.outcomes().len(), usize::from(eligible));
    }
}

#[test]
fn an_unenumerated_natural_limit_needs_evidence_and_rejects_unknown_versions() {
    let mut draft: Value = serde_json::from_str(DRAFT).unwrap();
    draft["evaluatorVersion"] = json!(4);
    draft.as_object_mut().unwrap().remove("freeSpins");
    draft["maximumReturnPolicy"] = json!({"version": 1, "kind": "natural-limit"});
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let cap = Amount(1_000_000);
    let observed = inspect_support(&snapshot, cap, 0, &[seed()], 1).unwrap();
    assert_eq!(observed.natural(), &NaturalSupport::Seeded);
    assert_eq!(observed.replayed(Amount(2_000_000)), 1);
    assert_eq!(observed.replayed(cap), 0);

    draft["maximumReturnPolicy"]["version"] = json!(2);
    assert!(
        resolve_lines(&draft.to_string())
            .unwrap_err()
            .contains("policy version")
    );
    let tampered = std::str::from_utf8(snapshot.canonical_math())
        .unwrap()
        .replace(
            r#""version":1,"kind":"natural-limit""#,
            r#""version":2,"kind":"natural-limit""#,
        );
    assert!(
        read_canonical_lines(tampered.as_bytes())
            .unwrap_err()
            .contains("policy version")
    );
}

#[test]
fn full_free_spins_draft_binds_the_policy_and_rejects_extra_or_duplicate_fields() {
    let mut draft: Value = serde_json::from_str(DRAFT).unwrap();
    draft["presentation"] = json!({"label": "Maximum return", "layout": "test"});
    draft["targetHash"] = json!("a".repeat(64));
    draft["maximumReturnPolicy"] = json!({"version": 1, "kind": "capped-continuation"});
    assert_eq!(draft.as_object().unwrap().len(), 11);
    assert_eq!(
        resolve_lines(&draft.to_string()).unwrap().math_hash(),
        "aeec975ba13fb18d751678d033af024b37f04d9fd0e429cf270653837502101b",
    );
    let duplicate = draft.to_string().replacen(
        '{',
        r#"{"maximumReturnPolicy":{"version":1,"kind":"capped-continuation"},"#,
        1,
    );
    assert!(
        resolve_lines(&duplicate)
            .unwrap_err()
            .contains("duplicate field")
    );
    draft["unexpected"] = json!(true);
    assert!(
        resolve_lines(&draft.to_string())
            .unwrap_err()
            .contains("unknown field")
    );
}

#[test]
fn exact_step_budget_includes_completion_and_interruptions_never_settle() {
    let snapshot = resolve_lines(DRAFT).unwrap();
    let round = play_resolved_round(&snapshot, seed(), Rules::default()).unwrap();
    let limit = u32::try_from(round.events().len() - 1).unwrap();
    let rules = |step_limit| Rules {
        step_limit,
        cap: None,
    };
    assert!(matches!(
        play_resolved_round(&snapshot, seed(), rules(limit - 1)),
        Err(RoundError::StepLimit)
    ));
    assert_eq!(
        play_resolved_round(&snapshot, seed(), rules(limit))
            .unwrap()
            .total(),
        round.total()
    );
    assert!(matches!(
        play_resolved_round(&snapshot, seed(), rules(30)),
        Err(RoundError::StepLimit)
    ));
}

fn settings() -> Settings {
    Settings {
        seed_prefix: [0; 24],
        seed_budget: 4,
        evidence_seeds: 4,
        enumeration_limit: 100,
        max_retained: 4,
        retention_policy: Default::default(),
    }
}

fn plan(cap: u64, payout: u64) -> PlanInput {
    PlanInput {
        cap: Amount(cap),
        hit_rate: None,
        rtp: None,
        exacts: vec![ExactTarget {
            payout: Amount(payout),
            probability: Share::new(1, 1).unwrap(),
            minima: DiversityMinima::default(),
        }],
        ranges: vec![],
    }
}

#[test]
fn excluded_observations_neither_cover_the_loss_bucket_nor_vanish_from_statistics() {
    let mut draft: Value = serde_json::from_str(DRAFT).unwrap();
    draft["maximumReturnPolicy"] = json!({"version": 1, "kind": "pool-exclusion"});
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let run = Generation::prepare(
        &snapshot,
        &plan(2_000_000, 0),
        Settings {
            evidence_seeds: 0,
            ..settings()
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 3..4).unwrap();
    assert_eq!(discovery.outcomes().len(), 0);
    let pool = run.build_pool(&discovery).unwrap();
    assert_eq!(pool.missing_probability(), &Share::new(1, 1).unwrap());
    assert!(matches!(
        run.sample(&pool, seed()),
        Err(Error::IncompleteCoverage)
    ));
    let checkpoint = discovery.checkpoint().unwrap();
    let mut changed: Value = serde_json::from_slice(&checkpoint).unwrap();
    assert_eq!(
        changed["maximumReturn"],
        json!({
            "policy": {"version": 1, "kind": "pool-exclusion"},
            "atOrAboveLimit": 1, "overLimit": 1, "clipped": 0, "excluded": 1,
            "rawMaximum": "17000000", "creditedMaximum": "17000000"
        })
    );
    changed["maximumReturn"]["excluded"] = json!(0);
    assert!(matches!(
        run.restore(&to_vec(&changed).unwrap()),
        Err(Error::InvalidCheckpoint)
    ));
    assert_eq!(
        run.restore(&checkpoint).unwrap().checkpoint().unwrap(),
        checkpoint
    );

    draft["maximumReturnPolicy"]["kind"] = json!("natural-limit");
    let natural = resolve_lines(&draft.to_string()).unwrap();
    let natural_run =
        Generation::prepare(&natural, &plan(2_000_000, 17_000_000), settings()).unwrap();
    assert!(matches!(
        natural_run.restore(&checkpoint),
        Err(Error::StaleIdentity)
    ));
    let mut natural_discovery = natural_run.start();
    natural_run.scan(&mut natural_discovery, 3..4).unwrap();
    assert_eq!(
        natural_discovery.outcomes().next().unwrap().payout,
        Amount(17_000_000)
    );
}

#[test]
fn discovery_classifies_the_whole_round_and_replay_reopens_identical_events() {
    let snapshot = resolve_lines(DRAFT).unwrap();
    assert_eq!(
        enumerate(&snapshot, None, 100),
        Err(EnumerationError::MultiSpin)
    );
    let reopened = read_canonical_lines(snapshot.canonical_math()).unwrap();
    assert_eq!(snapshot.math_hash(), reopened.math_hash());
    let target = plan(20_000_000, 17_000_000);
    let run = Generation::prepare(&snapshot, &target, settings()).unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..4).unwrap();
    let outcome = discovery
        .outcomes()
        .find(|outcome| outcome.ordinal == 3)
        .unwrap();
    assert_eq!(outcome.payout, Amount(17_000_000));
    let generated = run.replay(outcome).unwrap();
    let replayed =
        play_resolved_round(&reopened, seed(), run.allocation().identity().rules()).unwrap();
    assert_eq!(to_vec(&generated).unwrap(), to_vec(&replayed).unwrap());
    let restored = Generation::prepare(&reopened, &target, settings())
        .unwrap()
        .restore(&discovery.checkpoint().unwrap())
        .unwrap();
    assert!(restored.outcomes().eq(discovery.outcomes()));
}

#[test]
fn interrupted_ordinals_are_counted_and_verified_across_shards() {
    let mut draft: Value = serde_json::from_str(DRAFT).unwrap();
    draft["freeSpins"]["retriggerThreshold"] = json!(1);
    draft["freeSpins"]["retriggerSpins"] = json!(4);
    draft["freeSpins"]["multiplierIncrement"] = json!(0);
    draft["modes"][1]["strips"][0] = json!(["star", "a", "a", "a", "a", "a", "a", "a", "a", "a"]);
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let run = Generation::prepare(
        &snapshot,
        &plan(10_000_000_000, 4_000_000),
        Settings {
            seed_budget: 192,
            evidence_seeds: 4,
            max_retained: 192,
            ..settings()
        },
    )
    .unwrap();
    let mut full = run.start();
    run.scan(&mut full, 0..192).unwrap();

    let mut early = run.start();
    run.scan(&mut early, 0..64).unwrap();
    let mut late = run.start();
    run.scan(&mut late, 64..192).unwrap();
    run.merge(&mut late, early).unwrap();
    let checkpoint = late.checkpoint().unwrap();
    assert_eq!(checkpoint, full.checkpoint().unwrap());
    assert_eq!(
        run.restore(&checkpoint).unwrap().checkpoint().unwrap(),
        checkpoint
    );

    let mut tampered: Value = serde_json::from_slice(&checkpoint).unwrap();
    assert!(tampered["unclassifiedAttempts"].as_u64().unwrap() > 0);
    tampered["unclassifiedAttempts"] = json!(0);
    assert!(matches!(
        run.restore(&to_vec(&tampered).unwrap()),
        Err(Error::InvalidCheckpoint)
    ));

    let limited = Generation::prepare(
        &snapshot,
        &plan(10_000_000_000, 4_000_000),
        Settings {
            max_retained: 1,
            ..run.settings()
        },
    )
    .unwrap();
    let mut discovery = limited.start();
    let before = discovery.checkpoint().unwrap();
    assert!(matches!(
        limited.scan(&mut discovery, 0..192),
        Err(Error::RetentionLimit)
    ));
    assert_eq!(before, discovery.checkpoint().unwrap());
}

#[test]
fn the_evidence_probe_counts_interruptions_without_witnessing_a_payout() {
    let mut draft: Value = serde_json::from_str(DRAFT).unwrap();
    draft["freeSpins"]["retriggerThreshold"] = json!(1);
    draft["freeSpins"]["multiplierIncrement"] = json!(0);
    draft["modes"][1]["strips"][0] = json!(["star"]);
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let cap = Amount(10_000_000_000);
    let evidence = inspect_support(&snapshot, cap, 100, &[[0; 32], seed()], 2).unwrap();
    assert_eq!(evidence.natural(), &NaturalSupport::Seeded);
    assert_eq!(evidence.searched(), 2);
    assert_eq!(evidence.unclassified_attempts(), 2);
    assert_eq!(evidence.replayed(Amount(0)), 0);
    assert_eq!(evidence.status(Amount(0)), PayoutStatus::Exhausted);
    assert_eq!(evidence.status(cap), PayoutStatus::Exhausted);
}

#[test]
fn feature_source_and_threshold_are_bound_to_replay_identity() {
    let mut draft: Value = serde_json::from_str(DRAFT).unwrap();
    let original = resolve_lines(DRAFT).unwrap();
    draft["freeSpins"]["entryThreshold"] = json!(14);
    let changed = resolve_lines(&draft.to_string()).unwrap();
    assert_ne!(original.math_hash(), changed.math_hash());
    draft["modes"][0]["strips"][0] = json!(["a"]);
    let no_trigger = resolve_lines(&draft.to_string()).unwrap();
    let round = play_resolved_round(&no_trigger, seed(), Rules::default()).unwrap();
    assert!(
        !round
            .events()
            .iter()
            .any(|event| matches!(event.payload, Payload::FeatureEntered))
    );
    // Give the feature its own weighted source. The base still draws reels.
    draft["modes"][0]["strips"][0] = json!(["star"]);
    draft["modes"][1]["strips"] = Value::Null;
    draft["modes"][1]["independentWeights"] = json!([["a", 1]]);
    let weighted = resolve_lines(&draft.to_string()).unwrap();
    assert_ne!(changed.math_hash(), weighted.math_hash());
    let round = play_resolved_round(&weighted, seed(), Rules::default()).unwrap();
    assert_eq!(round.total(), Amount(5_000_000).into());
    assert_eq!(
        round
            .events()
            .iter()
            .filter(|event| matches!(event.payload, Payload::CellsRevealed { .. }))
            .count(),
        2
    );
    draft["freeSpins"]["modeId"] = json!("base");
    assert!(resolve_lines(&draft.to_string()).is_err());
}

#[test]
fn free_spins_and_topology_cannot_share_an_evaluator_contract() {
    use serde_json::value::RawValue;

    let mut draft: Value = serde_json::from_str(DRAFT).unwrap();
    draft["winRules"]["layout"] = json!({"heights": [3, 3, 3, 3, 3], "inactive": []});
    assert!(
        resolve_lines(&draft.to_string())
            .unwrap_err()
            .contains("original grid")
    );
    draft["evaluatorVersion"] = json!(6);
    assert!(
        resolve_lines(&draft.to_string())
            .unwrap_err()
            .contains("unsupported version")
    );

    draft.as_object_mut().unwrap().remove("freeSpins");
    let topology = resolve_lines(&draft.to_string()).unwrap();
    let free_spins = resolve_lines(DRAFT).unwrap();
    let (tag, version, _, feature, config): (&str, u32, &RawValue, &RawValue, &RawValue) =
        serde_json::from_slice(free_spins.canonical_math()).unwrap();
    let topology = serde_json::from_slice::<&RawValue>(topology.canonical_math()).unwrap();
    let mixed = to_vec(&(tag, version, topology, feature, config)).unwrap();
    assert!(
        read_canonical_lines(&mixed)
            .unwrap_err()
            .contains("Free Spins require evaluator 4 Win Rules")
    );
}

#[test]
fn pins_resolved_feature_source_hashes_and_replays_both_sources() {
    let vector: Value =
        serde_json::from_str(include_str!("../fixtures/free-spins-v5-identity.json")).unwrap();
    for weighted in [false, true] {
        let mut draft = vector["draft"].clone();
        if weighted {
            // Studio omits zero weights before sending the authoring document.
            let weights: Vec<_> = vector["featureWeights"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|row| row[1].as_u64().unwrap() > 0)
                .cloned()
                .collect();
            draft["modes"][1]["independentWeights"] = json!(weights);
        }
        let snapshot = resolve_lines(&draft.to_string()).unwrap();
        let key = if weighted {
            "weightedHash"
        } else {
            "inheritedHash"
        };
        assert_eq!(snapshot.math_hash(), vector[key].as_str().unwrap());
        let restored = read_canonical_lines(snapshot.canonical_math()).unwrap();
        let round = play_resolved_round(&restored, seed(), Rules::default()).unwrap();
        assert_eq!(round.total(), Amount(4_000_000).into());
        assert_eq!(
            round
                .events()
                .iter()
                .filter(|event| matches!(event.payload, Payload::CellsRevealed { .. }))
                .count(),
            if weighted { 2 } else { 0 }
        );
        let replay = play_resolved_round(&snapshot, seed(), Rules::default()).unwrap();
        assert_eq!(to_vec(&round).unwrap(), to_vec(&replay).unwrap());
    }
}
