use emotiona_core::{Checks, Quotas, RunError, RunSpec, Volatility, evaluate, plan};

fn two_buckets() -> RunSpec {
    RunSpec {
        seed: 0,
        budget: 8,
        pool_size: 4,
        rtp_percent: 25.0,
        hit_percent: 50.0,
        volatility: Volatility::Medium,
        quotas: Quotas::Fitted,
        thresholds: [0.5, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
    }
}

#[test]
fn earliest_seeds_fill_buckets_before_the_full_budget_ends() {
    let spec = two_buckets();
    let run = evaluate(&spec).unwrap();
    assert_eq!(run.plan.quotas, [2, 2, 0, 0, 0, 0, 0, 0, 0]);
    assert_eq!(run.plan.estimated_draws, 4);
    assert_eq!(run.plan.limiting_bucket, 0);
    assert_eq!(run.plan.keep_percent, Some(50.0));
    assert_eq!(
        run.bucket_fill_at,
        [Some(2), Some(5), None, None, None, None, None, None, None]
    );
    assert_eq!(run.last_fill_at, Some(5));
    assert_eq!(run.candidates.counts, [4, 4, 0, 0, 0, 0, 0, 0, 0]);
    assert_eq!(run.retained.twice_payout, 2);
    assert_eq!(run.retained.sigma, Some(0.25));
    let mut retained = run.shuffled_seeds.clone();
    retained.sort_unstable();
    assert_eq!(retained, [0, 1, 2, 4]);
    let at_fill = evaluate(&RunSpec { budget: 5, ..spec }).unwrap();
    assert_eq!(at_fill.shuffled_seeds, run.shuffled_seeds);
    assert_eq!(at_fill.bucket_fill_at, run.bucket_fill_at);
}

#[test]
fn equal_thresholds_have_zero_supply_and_strict_endpoints_skip_them() {
    let spec = RunSpec {
        budget: 1,
        pool_size: 1,
        hit_percent: 100.0,
        rtp_percent: 150.0,
        thresholds: [0.0, 0.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
        ..two_buckets()
    };
    let run = evaluate(&spec).unwrap();
    assert_eq!(run.candidates.counts, [0, 0, 1, 0, 0, 0, 0, 0, 0]);
    assert_eq!(run.last_fill_at, Some(1));
    assert_eq!(run.retained.rtp_percent, Some(150.0));
}

#[test]
fn short_budgets_report_shortages_and_unavailable_empty_denominators() {
    let spec = two_buckets();
    let short = evaluate(&RunSpec { budget: 3, ..spec }).unwrap();
    assert_eq!(short.candidates.count, 3);
    assert_eq!(short.retained.count, 3);
    assert_eq!(short.plan.keep_percent, Some(400.0 / 3.0));
    assert_eq!(short.last_fill_at, None);
    assert_eq!(short.bucket_fill_at[0], Some(2));
    assert_eq!(short.bucket_fill_at[1], None);

    let empty = evaluate(&RunSpec { budget: 0, ..spec }).unwrap();
    assert_eq!(empty.plan.keep_percent, None);
    assert_eq!(empty.last_fill_at, None);
    assert!(empty.shuffled_seeds.is_empty());
    for metrics in [&empty.candidates, &empty.retained] {
        assert_eq!(metrics.count, 0);
        assert_eq!(metrics.twice_payout, 0);
        assert_eq!(metrics.rtp_percent, None);
        assert_eq!(metrics.hit_percent, None);
        assert_eq!(metrics.sigma, None);
        assert_eq!(metrics.share_percent(0), None);
        assert_eq!(metrics.rtp_contribution_percent(0), None);
    }
    assert_eq!(empty.kept_percent(0), None);
    assert_eq!(
        empty.checks,
        Checks {
            rtp: false,
            hit_rate: false,
            volatility: false,
            pool_size: false,
            quotas: false,
        }
    );

    let no_keeps = evaluate(&RunSpec {
        budget: 1,
        quotas: Quotas::Fixed([0, 4, 0, 0, 0, 0, 0, 0, 0]),
        ..spec
    })
    .unwrap();
    assert_eq!(no_keeps.candidates.rtp_percent, Some(0.0));
    assert_eq!(no_keeps.retained.rtp_percent, None);
    assert_eq!(no_keeps.kept_percent(0), Some(0.0));
    assert_eq!(no_keeps.kept_percent(1), None);
}

#[test]
fn fixed_quotas_use_the_fitted_target_and_checks_remain_independent() {
    let spec = RunSpec {
        quotas: Quotas::Fixed([4, 0, 0, 0, 0, 0, 0, 0, 0]),
        ..two_buckets()
    };
    let run = evaluate(&spec).unwrap();
    assert_eq!(run.plan.target_sigma, 0.25);
    assert_eq!(run.retained.sigma, Some(0.0));
    assert_eq!(
        run.checks,
        Checks {
            rtp: false,
            hit_rate: false,
            volatility: false,
            pool_size: true,
            quotas: true,
        }
    );

    let short = evaluate(&RunSpec {
        budget: 1,
        rtp_percent: 0.0,
        hit_percent: 0.0,
        ..spec
    })
    .unwrap();
    assert_eq!(
        short.checks,
        Checks {
            rtp: true,
            hit_rate: true,
            volatility: true,
            pool_size: false,
            quotas: false,
        }
    );
}

#[test]
fn percentages_use_inclusive_tolerances_before_display_rounding() {
    let spec = RunSpec {
        rtp_percent: 25.10,
        hit_percent: 50.10,
        ..two_buckets()
    };
    let edge = evaluate(&spec).unwrap();
    assert_eq!(edge.retained.rtp_percent, Some(25.0));
    assert_eq!(edge.retained.hit_percent, Some(50.0));
    assert!(edge.checks.rtp);
    assert!(edge.checks.hit_rate);

    let outside_rtp = evaluate(&RunSpec {
        rtp_percent: 25.10001,
        ..spec
    })
    .unwrap();
    assert_eq!(
        format!("{:.2}", 25.10001),
        format!("{:.2}", spec.rtp_percent)
    );
    assert!(!outside_rtp.checks.rtp);
    assert!(outside_rtp.checks.hit_rate);

    let outside_hit = evaluate(&RunSpec {
        hit_percent: 50.10001,
        ..spec
    })
    .unwrap();
    assert!(outside_hit.checks.rtp);
    assert!(!outside_hit.checks.hit_rate);
    assert!(outside_hit.checks.volatility);
    assert!(outside_hit.checks.pool_size);
    assert!(outside_hit.checks.quotas);
}

#[test]
fn fitting_rounds_hit_and_payout_ties_up() {
    let fitted = plan(&RunSpec {
        hit_percent: 12.5,
        rtp_percent: 25.0,
        thresholds: [
            0.25, 0.5, 0.75, 0.875, 0.9375, 0.96875, 0.984375, 0.9921875, 1.0,
        ],
        ..two_buckets()
    })
    .unwrap();
    assert_eq!(fitted.quotas, [3, 0, 1, 0, 0, 0, 0, 0, 0]);
}

#[test]
fn low_and_high_profiles_fit_their_own_volatility_targets() {
    let spec = RunSpec {
        pool_size: 100000,
        rtp_percent: 96.0,
        hit_percent: 30.0,
        thresholds: [0.776, 0.87, 0.931, 0.969, 0.986, 0.995, 0.9986, 0.9997, 1.0],
        ..two_buckets()
    };
    let low = plan(&RunSpec {
        volatility: Volatility::Low,
        ..spec
    })
    .unwrap();
    let medium = plan(&spec).unwrap();
    let high = plan(&RunSpec {
        volatility: Volatility::High,
        ..spec
    })
    .unwrap();
    assert!(low.target_sigma < medium.target_sigma && medium.target_sigma < high.target_sigma);
    for fitted in [low, medium, high] {
        assert_eq!(fitted.quotas[0], 70000);
        assert_eq!(fitted.quotas.iter().sum::<u32>(), 100000);
    }
}

#[test]
fn input_errors_are_detected_before_generation() {
    let spec = two_buckets();
    let cases = [
        (
            RunSpec {
                pool_size: 0,
                ..spec
            },
            RunError::EmptyPool,
        ),
        (
            RunSpec {
                hit_percent: f64::NAN,
                ..spec
            },
            RunError::InfeasibleTargets,
        ),
        (
            RunSpec {
                hit_percent: 101.0,
                ..spec
            },
            RunError::InfeasibleTargets,
        ),
        (
            RunSpec {
                hit_percent: 0.0,
                ..spec
            },
            RunError::InfeasibleTargets,
        ),
        (
            RunSpec {
                rtp_percent: 1.0,
                ..spec
            },
            RunError::InfeasibleTargets,
        ),
        (
            RunSpec {
                rtp_percent: 7501.0,
                ..spec
            },
            RunError::InfeasibleTargets,
        ),
        (
            RunSpec {
                pool_size: 3,
                hit_percent: 100.0,
                rtp_percent: 9491.666666666666,
                ..spec
            },
            RunError::InfeasibleTargets,
        ),
        (
            RunSpec {
                quotas: Quotas::Fixed([u32::MAX; 9]),
                ..spec
            },
            RunError::InvalidQuotaTotal,
        ),
        (
            RunSpec {
                quotas: Quotas::Fixed([3, 0, 0, 0, 0, 0, 0, 0, 0]),
                ..spec
            },
            RunError::InvalidQuotaTotal,
        ),
        (
            RunSpec {
                thresholds: [1.0; 9],
                ..spec
            },
            RunError::UnsuppliedQuota { bucket: 1 },
        ),
        (
            RunSpec {
                thresholds: [0.5; 9],
                ..spec
            },
            RunError::InvalidThresholds,
        ),
        (
            RunSpec {
                thresholds: [f64::NAN, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
                ..spec
            },
            RunError::InvalidThresholds,
        ),
        (
            RunSpec {
                thresholds: [-0.1, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
                ..spec
            },
            RunError::InvalidThresholds,
        ),
        (
            RunSpec {
                thresholds: [0.5, 0.25, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
                ..spec
            },
            RunError::InvalidThresholds,
        ),
        (
            RunSpec {
                thresholds: [f64::MIN_POSITIVE, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
                ..spec
            },
            RunError::EstimateOverflow,
        ),
    ];
    for (input, error) in cases {
        assert_eq!(evaluate(&input), Err(error), "{input:?}");
    }
}

#[test]
fn seed_range_includes_the_last_u32_and_allows_an_empty_budget() {
    let spec = RunSpec {
        seed: u32::MAX,
        budget: 1,
        ..two_buckets()
    };
    let run = evaluate(&spec).unwrap();
    assert_eq!(run.shuffled_seeds, [u32::MAX]);
    assert_eq!(run.candidates.count, 1);
    assert_eq!(
        evaluate(&RunSpec { budget: 2, ..spec }),
        Err(RunError::SeedRangeOverflow)
    );
    assert_eq!(
        evaluate(&RunSpec { budget: 0, ..spec })
            .unwrap()
            .candidates
            .count,
        0
    );
}
