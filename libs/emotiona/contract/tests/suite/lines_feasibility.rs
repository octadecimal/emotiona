use emotiona_contract::{
    Amount,
    feasibility::{
        Blocker, DiversityMinima, ExactTarget, ExportStatus, NaturalSupport, PayoutStatus,
        PlanInput, RangeTarget, Share, SupportError, assess, inspect_support,
    },
    resolution::{ResolvedSnapshot, resolve_lines},
};
use serde_json::{Value, json};

const FIXTURE: &str = include_str!("../fixtures/seeded-lines-v1.json");
const CAP: Amount = Amount(7_000_000);

fn fixture() -> ResolvedSnapshot {
    resolve_lines(FIXTURE).unwrap()
}

fn share(numerator: u64, denominator: u64) -> Share {
    Share::new(numerator, denominator).unwrap()
}

fn exact(payout: u64, numerator: u64, denominator: u64) -> ExactTarget {
    ExactTarget {
        payout: Amount(payout),
        probability: share(numerator, denominator),
        minima: DiversityMinima::default(),
    }
}

fn range(lower: u64, upper: u64, probability: Share) -> RangeTarget {
    RangeTarget {
        lower: Amount(lower),
        upper: Amount(upper),
        probability,
        mean: None,
        minima: DiversityMinima::default(),
        range_minima: DiversityMinima::default(),
    }
}

#[test]
fn rejects_thirty_percent_hits_at_five_times_with_ninety_six_percent_rtp() {
    let snapshot = fixture();
    let targets = r#"{
      "cap":"7000000",
      "hitRate":{"numerator":"3","denominator":"10"},
      "rtp":{"numerator":"24","denominator":"25"},
      "exacts":[{"payout":"0","probability":{"numerator":"7","denominator":"10"}}],
      "ranges":[{"lower":"5000000","upper":"7000000",
                 "probability":{"numerator":"3","denominator":"10"}}]
    }"#;
    let plan = serde_json::from_str(targets).unwrap();
    let evidence = inspect_support(&snapshot, CAP, 72, &[], 0).unwrap();
    let assessment = assess(&snapshot, &plan, &evidence);
    assert_eq!(
        assessment.blockers,
        [Blocker::RtpOutsideBounds {
            requested: share(24, 25),
            minimum: share(3, 2),
            maximum: share(21, 10),
        }]
    );
    assert!(assessment.allocation.is_none());
}

#[test]
fn records_exact_weights_for_a_fractional_mean_without_using_carved_out_keys() {
    let snapshot = fixture();
    let evidence = inspect_support(&snapshot, CAP, 72, &[], 0).unwrap();
    let NaturalSupport::Enumerated {
        combinations,
        counts,
    } = evidence.natural()
    else {
        panic!("fixture should be enumerable");
    };
    assert_eq!(*combinations, 72);
    assert_eq!(
        counts
            .iter()
            .map(|(key, count)| (key.0, *count))
            .collect::<Vec<_>>(),
        [(0, 12), (2_000_000, 24), (5_000_000, 24), (7_000_000, 12)]
    );

    let mut remainder = range(1, CAP.0, share(7, 100));
    remainder.mean = Some(share(6, 1));
    remainder.range_minima.grids = 2;
    let mut explicit = exact(2_000_000, 1, 100);
    explicit.minima.distinct_seeds = 2;
    let plan = PlanInput {
        cap: CAP,
        hit_rate: Some(share(2, 25)),
        rtp: Some(share(11, 25)),
        exacts: vec![explicit.clone(), exact(0, 23, 25)],
        ranges: vec![remainder.clone()],
    };
    let assessment = assess(&snapshot, &plan, &evidence);
    let frozen = assessment.allocation.unwrap();
    assert_eq!(
        frozen.exacts(),
        [
            exact(0, 23, 25),
            explicit,
            exact(5_000_000, 7, 200),
            exact(7_000_000, 7, 200)
        ]
    );
    assert_eq!(frozen.ranges()[0].target(), &remainder);
    assert_eq!(
        frozen.ranges()[0].allocated_keys(),
        &[Amount(5_000_000), CAP]
    );
    assert_eq!(frozen.rtp(), &share(11, 25));
    assert_eq!(frozen.hit_rate(), &share(2, 25));
    assert_eq!(assessment.export, ExportStatus::Blocked);
    assert_eq!(assessment.coverage_gaps[1].required_seeds, 2);
    assert_eq!(
        serde_json::to_value(&frozen).unwrap()["exacts"][2]["probability"],
        json!({"numerator":"7","denominator":"200"})
    );
    let after_search = inspect_support(&snapshot, CAP, 72, &[[0; 32]], 1).unwrap();
    assert_eq!(
        assess(&snapshot, &plan, &after_search)
            .allocation
            .unwrap()
            .plan_hash(),
        frozen.plan_hash()
    );
    let mut changed = plan;
    changed.exacts[0].minima.distinct_seeds += 1;
    assert_ne!(
        assess(&snapshot, &changed, &evidence)
            .allocation
            .unwrap()
            .plan_hash(),
        frozen.plan_hash()
    );
}

#[test]
fn exact_rtp_couples_multiple_ranges_and_keeps_fixed_mass() {
    let snapshot = fixture();
    let evidence = inspect_support(&snapshot, CAP, 72, &[], 0).unwrap();
    let plan = PlanInput {
        cap: CAP,
        hit_rate: None,
        rtp: Some(share(5, 2)),
        exacts: vec![exact(0, 1, 2)],
        ranges: vec![
            range(1, 3_999_999, share(1, 5)),
            range(4_000_000, CAP.0, share(3, 10)),
        ],
    };
    let frozen = assess(&snapshot, &plan, &evidence).allocation.unwrap();
    assert_eq!(
        frozen.exacts(),
        [
            exact(0, 1, 2),
            exact(2_000_000, 1, 5),
            exact(7_000_000, 3, 10)
        ]
    );
    assert_eq!(frozen.rtp(), &share(5, 2));
}

#[test]
fn a_discrete_support_gap_cannot_consume_range_mass_or_supply_a_mean() {
    let snapshot = fixture();
    let evidence = inspect_support(&snapshot, CAP, 72, &[], 0).unwrap();
    let mut plan = PlanInput {
        cap: CAP,
        hit_rate: None,
        rtp: None,
        exacts: vec![exact(0, 9, 10)],
        ranges: vec![range(3_000_000, 4_999_999, share(1, 10))],
    };
    assert!(matches!(
        assess(&snapshot, &plan, &evidence).blockers.as_slice(),
        [Blocker::EmptyRange { .. }]
    ));
    plan.ranges[0].upper = Amount(5_000_000);
    plan.ranges[0].mean = Some(share(4, 1));
    assert_eq!(
        assess(&snapshot, &plan, &evidence).blockers,
        [Blocker::RangeMeanOutsideBounds {
            lower: Amount(3_000_000),
            requested: share(4, 1),
            minimum: share(5, 1),
            maximum: share(5, 1)
        }]
    );
    plan.ranges[0].mean = None;
    plan.exacts.push(exact(5_000_000, 0, 1));
    assert!(matches!(
        assess(&snapshot, &plan, &evidence).blockers.as_slice(),
        [Blocker::EmptyRange { .. }]
    ));
}

#[test]
fn rare_explicit_key_can_enter_discovery_with_export_coverage_blocked() {
    let mut draft: Value = serde_json::from_str(FIXTURE).unwrap();
    let mut strip = vec!["b"; 64];
    strip[0] = "a";
    draft["modes"][0]["strips"] = json!(vec![strip; 5]);
    draft["modes"][0]["lines"] = json!([{ "id": "top", "rows": [0,0,0,0,0] }]);
    draft["modes"][0]["awards"] = json!([
        { "symbolId": "a", "count": 5, "amount": ["1000"], "quantize": "exact" }
    ]);
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let cap = Amount(1_000_000_000);
    let mut plan = PlanInput {
        cap,
        hit_rate: None,
        rtp: Some(share(1, 10_000)),
        exacts: vec![exact(0, 9_999_999, 10_000_000), exact(cap.0, 1, 10_000_000)],
        ranges: vec![],
    };
    let before = inspect_support(&snapshot, cap, 1_000_000, &[], 1).unwrap();
    assert!(matches!(
        before.natural(),
        NaturalSupport::Bounded {
            combinations: 1_073_741_824,
            ..
        }
    ));
    assert_eq!(before.status(cap), PayoutStatus::Unsearched);
    assert_eq!(before.status(Amount(cap.0 - 1)), PayoutStatus::Impossible);
    let after = inspect_support(&snapshot, cap, 1_000_000, &[[0; 32]], 1).unwrap();
    let assessment = assess(&snapshot, &plan, &after);
    let frozen = assessment.allocation.unwrap();
    assert_eq!(frozen.exacts()[1].probability, share(1, 10_000_000));
    assert_eq!(after.status(cap), PayoutStatus::Exhausted);
    assert_eq!(assessment.export, ExportStatus::Blocked);
    let [gap] = assessment.coverage_gaps.as_slice() else {
        panic!("only the rare key should remain missing");
    };
    assert_eq!(
        (gap.lower, gap.status, gap.replayed_seeds),
        (cap, PayoutStatus::Exhausted, 0)
    );
    plan.exacts[1].payout = Amount(cap.0 - 1);
    plan.rtp = None;
    assert_eq!(
        assess(&snapshot, &plan, &after).blockers,
        [Blocker::ImpossiblePayout {
            payout: Amount(cap.0 - 1)
        }]
    );
}

#[test]
fn unknown_range_requires_replayed_support_even_if_one_key_fits() {
    let snapshot = fixture();
    let plan = PlanInput {
        cap: CAP,
        hit_rate: None,
        rtp: Some(share(7, 1)),
        exacts: vec![],
        ranges: vec![range(CAP.0, CAP.0, share(1, 1))],
    };
    let before = inspect_support(&snapshot, CAP, 0, &[], 1).unwrap();
    assert_eq!(
        assess(&snapshot, &plan, &before).blockers,
        [Blocker::RangeNeedsEvidence {
            lower: CAP,
            upper: CAP,
            status: PayoutStatus::Unsearched,
        }]
    );
    let after = inspect_support(&snapshot, CAP, 0, &[[0; 32]], 1).unwrap();
    let assessment = assess(&snapshot, &plan, &after);
    assert_eq!(
        assessment.allocation.unwrap().exacts(),
        [exact(CAP.0, 1, 1)]
    );
    assert_eq!(assessment.export, ExportStatus::RequiresPoolVerification);
    assert!(assessment.coverage_gaps.is_empty());
    assert!(matches!(
        inspect_support(&snapshot, CAP, 0, &[[0; 32], [0; 32]], 2),
        Err(SupportError::DuplicateSeed)
    ));
}

#[test]
fn distinguishes_unobserved_enumerated_key_from_an_impossible_key_and_checks_minima() {
    let snapshot = fixture();
    let mut plan = PlanInput {
        cap: CAP,
        hit_rate: None,
        rtp: None,
        ranges: vec![],
        exacts: vec![exact(2_000_000, 1, 1)],
    };
    let evidence = inspect_support(&snapshot, CAP, 72, &[[0; 32]], 1).unwrap();
    assert_eq!(evidence.status(Amount(2_000_000)), PayoutStatus::Reachable);
    assert_eq!(evidence.status(Amount(3_000_000)), PayoutStatus::Impossible);
    let assessment = assess(&snapshot, &plan, &evidence);
    assert!(assessment.allocation.is_some());
    assert_eq!(assessment.export, ExportStatus::Blocked);
    assert_eq!(assessment.coverage_gaps[0].status, PayoutStatus::Exhausted);
    plan.exacts[0].minima.grids = 25;
    assert!(matches!(
        assess(&snapshot, &plan, &evidence).blockers.as_slice(),
        [Blocker::ImpossibleDiversity {
            stop_count_upper_bound: 24,
            ..
        }]
    ));
}

#[test]
fn pay_and_cap_changes_invalidate_evidence_before_assessment() {
    let original = fixture();
    let evidence = inspect_support(&original, CAP, 72, &[[0; 32]], 1).unwrap();
    let mut plan = PlanInput {
        cap: CAP,
        hit_rate: None,
        rtp: None,
        ranges: vec![],
        exacts: vec![exact(CAP.0, 1, 1)],
    };
    let frozen = assess(&original, &plan, &evidence).allocation.unwrap();
    let mut draft: Value = serde_json::from_str(FIXTURE).unwrap();
    draft["modes"][0]["awards"][0]["amount"] = json!(["4"]);
    let changed = resolve_lines(&draft.to_string()).unwrap();
    assert_eq!(
        assess(&changed, &plan, &evidence).blockers,
        [Blocker::StaleEvidence]
    );
    assert!(!frozen.matches(&changed, CAP));
    assert!(frozen.matches(&original, CAP));
    plan.cap = Amount(8_000_000);
    assert_eq!(
        assess(&original, &plan, &evidence).blockers,
        [Blocker::StaleEvidence]
    );
    assert!(!frozen.matches(&original, plan.cap));
}

#[test]
fn malformed_probability_and_missing_probability_are_rejected() {
    let snapshot = fixture();
    let evidence = inspect_support(&snapshot, CAP, 72, &[], 0).unwrap();
    assert!(serde_json::from_value::<Share>(json!({"numerator":"1","denominator":"0"})).is_err());
    assert!(serde_json::from_value::<Share>(json!({"numerator":1,"denominator":"10"})).is_err());
    let plan = PlanInput {
        cap: CAP,
        hit_rate: None,
        rtp: None,
        ranges: vec![],
        exacts: vec![exact(CAP.0, 9, 10)],
    };
    assert_eq!(
        assess(&snapshot, &plan, &evidence).blockers,
        [Blocker::ProbabilityTotal {
            actual: share(9, 10)
        }]
    );
}

#[test]
fn an_interior_mean_keeps_middle_keys_for_diversity_and_coverage() {
    let snapshot = fixture();
    let evidence = inspect_support(&snapshot, CAP, 72, &[], 0).unwrap();
    let mut remainder = range(1, CAP.0, share(1, 2));
    remainder.mean = Some(share(5, 1));
    remainder.range_minima.grids = 40;
    let plan = PlanInput {
        cap: CAP,
        hit_rate: None,
        rtp: None,
        exacts: vec![exact(0, 1, 2)],
        ranges: vec![remainder],
    };
    let assessment = assess(&snapshot, &plan, &evidence);
    let frozen = assessment.allocation.unwrap();
    assert_eq!(
        frozen.exacts(),
        [
            exact(0, 1, 2),
            exact(2_000_000, 1, 7),
            exact(5_000_000, 1, 7),
            exact(7_000_000, 3, 14),
        ]
    );
    assert_eq!(frozen.rtp(), &share(5, 2));
    assert!(
        assessment
            .coverage_gaps
            .iter()
            .any(|gap| gap.lower == Amount(5_000_000))
    );
}

#[test]
fn boundary_mean_cannot_count_zero_weight_keys_toward_diversity() {
    let snapshot = fixture();
    let evidence = inspect_support(&snapshot, CAP, 72, &[], 0).unwrap();
    let mut remainder = range(1, CAP.0, share(1, 1));
    remainder.mean = Some(share(7, 1));
    remainder.range_minima.grids = 13;
    let plan = PlanInput {
        cap: CAP,
        hit_rate: None,
        rtp: None,
        exacts: vec![],
        ranges: vec![remainder],
    };
    let assessment = assess(&snapshot, &plan, &evidence);
    assert!(assessment.allocation.is_none());
    assert!(matches!(
        assessment.blockers.as_slice(),
        [Blocker::ImpossibleDiversity {
            stop_count_upper_bound: 12,
            ..
        }]
    ));
}

#[test]
fn empty_weighted_groups_block_mandatory_minima_even_with_bounded_support() {
    let snapshot = fixture();
    let evidence = inspect_support(&snapshot, CAP, 0, &[], 0).unwrap();
    let mut empty = range(3_100_000, 3_200_000, share(0, 1));
    empty.range_minima.distinct_seeds = 1;
    let plan = PlanInput {
        cap: CAP,
        hit_rate: None,
        rtp: None,
        exacts: vec![exact(0, 1, 1)],
        ranges: vec![empty],
    };
    let assessment = assess(&snapshot, &plan, &evidence);
    assert!(assessment.allocation.is_none());
    assert!(matches!(
        assessment.blockers.as_slice(),
        [Blocker::ImpossibleDiversity {
            stop_count_upper_bound: 0,
            ..
        }]
    ));
}

#[test]
fn rejects_a_large_combined_denominator_before_summing_the_plan() {
    let snapshot = fixture();
    let evidence = inspect_support(&snapshot, CAP, 72, &[], 0).unwrap();
    let exacts: Vec<_> = (0..40)
        .map(|payout| {
            json!({
                "payout":payout.to_string(),
                "probability":{"numerator":"1", "denominator": format!("1{:0127}", payout + 1)}
            })
        })
        .collect();
    let plan =
        serde_json::from_value(json!({"cap":"7000000", "exacts":exacts, "ranges":[]})).unwrap();
    let assessment = assess(&snapshot, &plan, &evidence);
    assert_eq!(
        serde_json::to_value(&assessment.blockers[0]).unwrap()["code"],
        "arithmetic-limit"
    );
}

#[test]
fn unweighted_and_carved_out_keys_cannot_fill_remainder_seed_minima() {
    let snapshot = fixture();
    let evidence = inspect_support(&snapshot, CAP, 72, &[[0; 32]], 1).unwrap();
    let mut remainder = range(1, CAP.0, share(1, 2));
    remainder.mean = Some(share(5, 1));
    remainder.minima.distinct_seeds = 1;
    remainder.range_minima.distinct_seeds = 1;
    let plan = PlanInput {
        cap: CAP,
        hit_rate: None,
        rtp: None,
        exacts: vec![exact(CAP.0, 1, 2)],
        ranges: vec![remainder],
    };
    let assessment = assess(&snapshot, &plan, &evidence);
    assert_eq!(
        assessment.allocation.unwrap().exacts(),
        [exact(5_000_000, 1, 2), exact(7_000_000, 1, 2),]
    );
    assert_eq!(
        assessment
            .coverage_gaps
            .iter()
            .map(|gap| (gap.lower, gap.upper, gap.replayed_seeds))
            .collect::<Vec<_>>(),
        [
            (Amount(5_000_000), Amount(5_000_000), 0),
            (Amount(1), CAP, 0)
        ]
    );
}

#[test]
fn an_unconstrained_range_uses_uniform_key_shares_not_natural_stop_frequencies() {
    let snapshot = fixture();
    let evidence = inspect_support(&snapshot, CAP, 72, &[], 0).unwrap();
    let plan = PlanInput {
        cap: CAP,
        hit_rate: None,
        rtp: None,
        exacts: vec![exact(0, 1, 2)],
        ranges: vec![range(1, CAP.0, share(1, 2))],
    };
    let frozen = assess(&snapshot, &plan, &evidence).allocation.unwrap();
    assert_eq!(
        frozen.exacts(),
        [
            exact(0, 1, 2),
            exact(2_000_000, 1, 6),
            exact(5_000_000, 1, 6),
            exact(7_000_000, 1, 6),
        ]
    );
    assert_eq!(frozen.rtp(), &share(7, 3));
}

#[test]
fn coverage_distinguishes_whole_range_and_remainder_with_identical_bounds() {
    let snapshot = fixture();
    let evidence = inspect_support(&snapshot, CAP, 72, &[], 0).unwrap();
    let mut remainder = range(1, CAP.0, share(1, 1));
    remainder.minima.distinct_seeds = 2;
    remainder.range_minima.distinct_seeds = 2;
    let plan = PlanInput {
        cap: CAP,
        hit_rate: None,
        rtp: None,
        exacts: vec![],
        ranges: vec![remainder],
    };
    let assessment = assess(&snapshot, &plan, &evidence);
    let scopes = assessment
        .coverage_gaps
        .iter()
        .filter(|gap| gap.lower == Amount(1) && gap.upper == CAP)
        .map(|gap| serde_json::to_value(gap).unwrap()["scope"].clone())
        .collect::<Vec<_>>();
    assert_eq!(scopes, [json!("remainder"), json!("whole-range")]);
}
