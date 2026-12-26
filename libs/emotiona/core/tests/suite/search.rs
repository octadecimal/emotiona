use emotiona_core::{
    Quotas, RunError, RunSpec, Volatility, evaluate, plan,
    search::{SearchError, search},
};

const FIXTURE: &str = include_str!("../../../../../docs/emotiona/solar-ridge/reference/runs.json");

fn fixture_thresholds(run: &str) -> [f64; 9] {
    let (_, run) = FIXTURE.split_once(&format!("\"{run}\"")).unwrap();
    let (_, thresholds) = run.split_once("\"thresholds\": [").unwrap();
    let (values, _) = thresholds.split_once(']').unwrap();
    values
        .split(',')
        .map(|value| value.trim().parse().unwrap())
        .collect::<Vec<_>>()
        .try_into()
        .unwrap()
}

fn tight_spec() -> RunSpec {
    RunSpec {
        seed: 48_291,
        budget: 110_000,
        pool_size: 100_000,
        rtp_percent: 96.0,
        hit_percent: 30.0,
        volatility: Volatility::Medium,
        quotas: Quotas::Fitted,
        thresholds: fixture_thresholds("tight"),
    }
}

#[test]
fn search_matches_the_reference_trajectory_and_replays_the_variant() {
    let spec = tight_spec();
    let baseline = evaluate(&spec).unwrap();
    let result = search(&spec).unwrap();
    assert_eq!(
        result
            .generations
            .iter()
            .map(|entry| entry.generation)
            .collect::<Vec<_>>(),
        (0..=32).collect::<Vec<_>>()
    );
    assert_eq!(result.generations[0].candidate.thresholds, spec.thresholds);
    assert_eq!(result.generations[0].candidate.estimated_draws, 196_667);
    assert_eq!(result.generations[0].candidate.limiting_bucket, 8);
    assert_eq!(result.generations[1].candidate.estimated_draws, 140_798);
    assert_eq!(result.generations[2].candidate.estimated_draws, 111_474);
    assert_eq!(result.generations[16].candidate.estimated_draws, 100_898);
    assert!(
        result
            .generations
            .windows(2)
            .all(|pair| pair[0].candidate.score <= pair[1].candidate.score)
    );
    assert_eq!(result.selected, result.generations[32]);
    let selected = result.selected.candidate;
    assert_eq!(selected.estimated_draws, 100_348);
    assert_eq!(selected.limiting_bucket, 0);
    assert!((selected.score - 0.996_539_611_940_987_3).abs() < 1e-12);
    assert_eq!(result.proportional.score, 1.0);
    assert_eq!(result.proportional.estimated_draws, 100_000);
    assert_eq!(
        result.proportional.thresholds,
        [
            0.7, 0.83869, 0.91859, 0.96059, 0.9816, 0.99291, 0.99811, 0.99941, 1.0
        ]
    );
    for entry in &result.generations {
        let replay_plan = plan(&RunSpec {
            thresholds: entry.candidate.thresholds,
            ..spec
        })
        .unwrap();
        assert_eq!(replay_plan.estimated_draws, entry.candidate.estimated_draws);
        assert_eq!(replay_plan.limiting_bucket, entry.candidate.limiting_bucket);
    }

    let saved = fixture_thresholds("variant-g32");
    for (actual, expected) in selected.thresholds.into_iter().zip(saved) {
        assert!((actual - expected).abs() <= 1e-12, "{actual} vs {expected}");
    }
    let reference_run = evaluate(&RunSpec {
        thresholds: saved,
        ..spec
    })
    .unwrap();
    assert_eq!(reference_run.last_fill_at, Some(101_960));

    let replay = evaluate(&RunSpec {
        thresholds: selected.thresholds,
        ..spec
    })
    .unwrap();
    assert_eq!(replay, reference_run);
    assert_eq!(search(&spec).unwrap(), result);
    assert_eq!(evaluate(&spec).unwrap(), baseline);
}

#[test]
fn search_uses_fixed_quotas_and_exposes_the_theoretical_optimum() {
    let quotas = [3, 1, 0, 0, 0, 0, 0, 0, 0];
    let spec = RunSpec {
        seed: u32::MAX - 3,
        budget: 4,
        pool_size: 4,
        rtp_percent: 25.0,
        hit_percent: 50.0,
        quotas: Quotas::Fixed(quotas),
        thresholds: [0.75, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
        ..tight_spec()
    };
    let result = search(&spec).unwrap();
    assert_eq!(result.generations.len(), 33);
    for entry in result.generations.into_iter().map(|entry| entry.candidate) {
        assert_eq!(entry.thresholds, spec.thresholds);
        assert_eq!(entry.estimated_draws, 4);
        assert_eq!(entry.limiting_bucket, 0);
        assert_eq!(entry.score, 1.0);
    }
    assert_eq!(result.proportional.thresholds, spec.thresholds);
    assert_eq!(result.proportional.estimated_draws, 4);
    assert_eq!(result.proportional.limiting_bucket, 0);
    assert_eq!(result.proportional.score, 1.0);
    let replay = evaluate(&RunSpec {
        thresholds: result.selected.candidate.thresholds,
        ..spec
    })
    .unwrap();
    assert_eq!(replay.plan.quotas, quotas);
    assert_eq!(replay.plan.target_sigma, 0.25);
}

#[test]
fn search_generations_replay_with_a_required_bucket_near_one() {
    let spec = RunSpec {
        seed: 1_728_314,
        budget: 16,
        pool_size: 16,
        rtp_percent: 3.125,
        hit_percent: 6.25,
        quotas: Quotas::Fixed([15, 0, 1, 0, 0, 0, 0, 0, 0]),
        thresholds: [
            0.285,
            1.0_f64.next_down(),
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
        ],
        ..tight_spec()
    };
    let result = search(&spec).unwrap();
    assert_eq!(result.generations.len(), 33);
    for entry in result.generations {
        assert_eq!(entry.candidate.thresholds[2..], [1.0; 7]);
        let replay = evaluate(&RunSpec {
            thresholds: entry.candidate.thresholds,
            ..spec
        });
        assert!(
            replay.is_ok(),
            "generation {}: {replay:?}",
            entry.generation
        );
    }
}

#[test]
fn search_reports_impossible_budget_and_propagates_input_errors() {
    let spec = tight_spec();
    assert_eq!(
        search(&RunSpec {
            budget: 99_999,
            ..spec
        }),
        Err(SearchError::BudgetBelowPool {
            budget: 99_999,
            pool_size: 100_000
        })
    );
    assert_eq!(
        search(&RunSpec {
            thresholds: [0.5; 9],
            ..spec
        }),
        Err(SearchError::InvalidRun(RunError::InvalidThresholds))
    );
    assert_eq!(
        search(&RunSpec {
            quotas: Quotas::Fixed([0; 9]),
            ..spec
        }),
        Err(SearchError::InvalidRun(RunError::InvalidQuotaTotal))
    );
}
