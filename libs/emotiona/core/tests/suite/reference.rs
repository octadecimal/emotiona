use emotiona_core::{
    BUCKETS, Checks, Metrics, PAYOUTS, Quotas, RunSpec, Volatility, evaluate, plan,
};
use std::{fmt::Debug, str::FromStr};

const FIXTURE: &str = include_str!("../../../../../docs/emotiona/solar-ridge/reference/runs.json");

// Only the known scalar and flat-array fields of the checked-in fixture are needed.
fn field<'a>(source: &'a str, name: &str) -> &'a str {
    source
        .split_once(&format!("\"{name}\""))
        .unwrap_or_else(|| panic!("missing fixture field {name}"))
        .1
        .trim_start()
        .strip_prefix(':')
        .unwrap()
        .trim_start()
}

fn scalar<T: FromStr<Err: Debug>>(source: &str, name: &str) -> T {
    field(source, name)
        .split([',', '}', '\n'])
        .next()
        .unwrap()
        .trim()
        .parse()
        .unwrap()
}

fn array<T: FromStr<Err: Debug> + Debug, const N: usize>(source: &str, name: &str) -> [T; N] {
    field(source, name)
        .strip_prefix('[')
        .unwrap()
        .split_once(']')
        .unwrap()
        .0
        .split(',')
        .map(|value| value.trim().parse().unwrap())
        .collect::<Vec<_>>()
        .try_into()
        .unwrap()
}

fn compare_metrics(actual: &Metrics, fixture: &str, name: &str) {
    let expected = field(fixture, name);
    assert_eq!(actual.counts, array(expected, "counts"), "{name} counts");
    assert_eq!(actual.count, scalar::<u32>(expected, "n"), "{name} total");
    assert_eq!(
        actual.twice_payout,
        scalar::<u64>(expected, "twicePayout"),
        "{name} half-stakes"
    );
    assert!(
        (actual.rtp_percent.unwrap() - scalar::<f64>(expected, "rtpPercent")).abs() < 1e-12,
        "{name} RTP"
    );
}

#[test]
fn reference_runs_match_all_three_vectors() {
    assert_eq!(PAYOUTS, array(FIXTURE, "payouts"));
    let vectors = field(FIXTURE, "runs");
    assert_eq!(vectors.matches("\"name\"").count(), 3);
    let cases = [
        (
            "initial",
            5.1970557,
            [
                90095, 148298, 131343, 111188, 124020, 126001, 142291, 106188, 208421,
            ]
            .map(Some),
            8,
        ),
        (
            "tight",
            4.6205269,
            [
                Some(90095),
                None,
                None,
                None,
                None,
                None,
                None,
                Some(106188),
                None,
            ],
            8,
        ),
        (
            "variant-g32",
            5.1970557,
            [
                100383, 99031, 100467, 101960, 95749, 101715, 89385, 64921, 58861,
            ]
            .map(Some),
            0,
        ),
    ];
    for (case, sigma, fills, limiting_bucket) in cases {
        let (_, fixture) = vectors.split_once(&format!("\"{case}\"")).unwrap();
        let spec = RunSpec {
            seed: scalar(FIXTURE, "seed"),
            budget: scalar(fixture, "budget"),
            pool_size: scalar(FIXTURE, "poolSize"),
            rtp_percent: scalar(FIXTURE, "rtpPercent"),
            hit_percent: scalar(FIXTURE, "hitPercent"),
            volatility: Volatility::Medium,
            quotas: Quotas::Fitted,
            thresholds: array(fixture, "thresholds"),
        };
        let run = evaluate(&spec).unwrap();
        compare_metrics(&run.candidates, fixture, "candidates");
        compare_metrics(&run.retained, fixture, "retained");
        let quotas = array::<u32, BUCKETS>(FIXTURE, "quotas");
        assert_eq!(run.plan.quotas, quotas, "{case} fitted quotas");
        assert_eq!(run.plan, plan(&spec).unwrap());
        assert_eq!(
            run.plan.estimated_draws,
            scalar::<u64>(fixture, "estimatedDraws")
        );
        assert_eq!(
            run.plan.limiting_bucket, limiting_bucket,
            "{case} limiting bucket"
        );
        let last_fill = (!field(fixture, "lastFillAt").starts_with("null"))
            .then(|| scalar(fixture, "lastFillAt"));
        assert_eq!(run.last_fill_at, last_fill);
        assert_eq!(run.bucket_fill_at, fills, "{case} bucket fill draws");
        assert_eq!(
            &run.shuffled_seeds[..5],
            &array::<u32, 5>(fixture, "firstFiveShuffledSeeds")
        );
        assert_eq!(run.shuffled_seeds.len(), run.retained.count as usize);
        assert!((run.retained.sigma.unwrap() - sigma).abs() < 1e-7);
        assert!((run.plan.target_sigma - 5.1970557).abs() < 1e-7);
        let filled = last_fill.is_some();
        assert_eq!(
            run.checks,
            Checks {
                rtp: filled,
                hit_rate: filled,
                volatility: filled,
                pool_size: filled,
                quotas: filled,
            }
        );
        let repeat = evaluate(&RunSpec {
            quotas: Quotas::Fixed(quotas),
            ..spec
        })
        .unwrap();
        assert_eq!(run, repeat, "{case} full order and all metrics repeat");

        if case == "initial" {
            assert_eq!(run.candidates.share_percent(8), Some(0.028));
            assert_eq!(run.retained.share_percent(8), Some(0.059));
            assert_eq!(run.retained.rtp_contribution_percent(8), Some(8.85));
            assert!((run.kept_percent(8).unwrap() - 42.142857142857146).abs() < 1e-12);
            assert!(run.shuffled_seeds.contains(&50430));

            let near = evaluate(&RunSpec {
                rtp_percent: 95.90,
                quotas: Quotas::Fixed(quotas),
                ..spec
            })
            .unwrap();
            assert_eq!(near.retained.rtp_percent, Some(96.0005));
            assert!(!near.checks.rtp, "96.0005% is outside 95.90% ± 0.10");
            assert!(near.checks.pool_size && near.checks.quotas);
        }
    }
}
