use emotiona_core::{
    Quotas, RunSpec, Volatility,
    comparison::{MetricsDelta, compare},
    evaluate,
};

// Tight and variant-g32 inputs from docs/emotiona/solar-ridge/reference/runs.json.
const TIGHT: RunSpec = RunSpec {
    seed: 48291,
    budget: 110_000,
    pool_size: 100_000,
    rtp_percent: 96.0,
    hit_percent: 30.0,
    volatility: Volatility::Medium,
    quotas: Quotas::Fitted,
    thresholds: [0.776, 0.87, 0.931, 0.969, 0.986, 0.995, 0.9986, 0.9997, 1.0],
};

const VARIANT: RunSpec = RunSpec {
    thresholds: [
        0.6975777283586911,
        0.8369083363849199,
        0.9169216632477497,
        0.9587768625976002,
        0.9799469260514218,
        0.9912809572615726,
        0.9970803265165521,
        0.9992207522564612,
        1.0,
    ],
    ..TIGHT
};

fn assert_near(actual: Option<f64>, expected: f64) {
    let actual = actual.expect("expected a comparison value");
    assert!((actual - expected).abs() < 1e-12, "{actual} != {expected}");
}

#[test]
fn saved_runs_compare_with_directional_deltas_and_active_seed_share() {
    let tight = evaluate(&TIGHT).unwrap();
    let variant = evaluate(&VARIANT).unwrap();

    let forward = compare(&variant, &tight);
    assert_eq!(forward.shared_seed_count, 92_217);
    assert_near(forward.shared_seed_percent, 100.0 * 92_217.0 / 100_000.0);
    assert_eq!(forward.candidates.count, 0);
    assert_eq!(
        forward.candidates.counts,
        [-8670, 5101, 2056, 365, 492, 245, 245, 96, 70]
    );
    assert_eq!(forward.candidates.twice_payout, 76_367);
    assert_near(forward.candidates.rtp_pp, 34.71227272727273);
    assert_eq!(
        format!("{:.2}", forward.candidates.rtp_pp.unwrap()),
        "34.71"
    );
    assert_near(forward.candidates.hit_pp, 7.881818181818183);
    assert_near(forward.candidates.sigma, 1.9318304272454014);
    assert_eq!(forward.retained.count, 5_442);
    assert_eq!(
        forward.retained.counts,
        [0, 3584, 1305, 46, 217, 148, 118, 0, 24]
    );
    assert_eq!(forward.retained.twice_payout, 29_709);
    assert_near(forward.retained.rtp_pp, 10.184387138052841);
    assert_near(forward.retained.hit_pp, 4.028638507582649);
    assert_near(forward.retained.sigma, 0.5765288013726977);
    assert_eq!(forward.active.estimated_draws, 100_348);
    assert_eq!(forward.active.last_fill_at, Some(101_960));
    assert_eq!(
        forward.active.candidate_supply,
        [6768, 1517, 751, 319, 275, 97, 127, 100, 46]
    );
    assert_eq!(forward.baseline.estimated_draws, 196_667);
    assert_eq!(forward.baseline.last_fill_at, None);
    assert_eq!(
        forward.baseline.candidate_supply,
        [15438, -3584, -1305, -46, -217, -148, -118, 4, -24]
    );

    let reverse = compare(&tight, &variant);
    assert_eq!(reverse.shared_seed_count, 92_217);
    assert_near(reverse.shared_seed_percent, 100.0 * 92_217.0 / 94_558.0);
    assert_near(reverse.candidates.rtp_pp, -34.71227272727273);
    assert_eq!(reverse.retained.count, -5_442);
    assert_eq!(reverse.active, forward.baseline);
    assert_eq!(reverse.baseline, forward.active);
}

#[test]
fn supply_uses_each_runs_own_quotas() {
    let active = evaluate(&RunSpec {
        pool_size: 10,
        quotas: Quotas::Fixed([10, 0, 0, 0, 0, 0, 0, 0, 0]),
        ..TIGHT
    })
    .unwrap();
    let baseline = evaluate(&RunSpec {
        pool_size: 10,
        quotas: Quotas::Fixed([0, 10, 0, 0, 0, 0, 0, 0, 0]),
        ..TIGHT
    })
    .unwrap();

    let compared = compare(&active, &baseline);
    assert_eq!(compared.active.candidate_supply[..2], [85_428, 10_285]);
    assert_eq!(compared.baseline.candidate_supply[..2], [85_438, 10_275]);
    assert_eq!(compared.shared_seed_count, 0);
    assert_eq!(compared.shared_seed_percent, Some(0.0));
}

#[test]
fn identical_input_has_zero_deltas_and_full_overlap() {
    let tight = evaluate(&TIGHT).unwrap();
    let compared = compare(&tight, &tight);
    let zero = MetricsDelta {
        counts: [0; 9],
        count: 0,
        twice_payout: 0,
        rtp_pp: Some(0.0),
        hit_pp: Some(0.0),
        sigma: Some(0.0),
    };
    assert_eq!(compared.candidates, zero);
    assert_eq!(compared.retained, zero);
    assert_eq!(compared.shared_seed_count, 94_558);
    assert_eq!(compared.shared_seed_percent, Some(100.0));
}

#[test]
fn empty_active_run_has_no_seed_share_or_rate_deltas() {
    let empty = evaluate(&RunSpec { budget: 0, ..TIGHT }).unwrap();
    let tight = evaluate(&TIGHT).unwrap();
    let compared = compare(&empty, &tight);

    assert_eq!(compared.shared_seed_count, 0);
    assert_eq!(compared.shared_seed_percent, None);
    assert_eq!(compared.candidates.count, -110_000);
    assert_eq!(compared.retained.count, -94_558);
    assert_eq!(compared.active.estimated_draws, 196_667);
    assert_eq!(compared.active.last_fill_at, None);
    let reverse = compare(&tight, &empty);
    assert_eq!(reverse.shared_seed_percent, Some(0.0));
    for comparison in [compared, reverse] {
        for metrics in [comparison.candidates, comparison.retained] {
            assert_eq!(metrics.rtp_pp, None);
            assert_eq!(metrics.hit_pp, None);
            assert_eq!(metrics.sigma, None);
        }
    }
}

#[test]
fn candidate_rates_remain_available_when_no_seeds_are_retained() {
    // The first draw is a 0.5× hit, and only 0× draws can be retained.
    let active = evaluate(&RunSpec {
        budget: 1,
        pool_size: 1,
        rtp_percent: 0.0,
        hit_percent: 0.0,
        ..TIGHT
    })
    .unwrap();
    let tight = evaluate(&TIGHT).unwrap();
    let compared = compare(&active, &tight);

    assert_eq!(compared.candidates.count, -109_999);
    assert_near(compared.candidates.rtp_pp, 50.0 - 74.00545454545454);
    assert_eq!(compared.retained.rtp_pp, None);
    assert_eq!(compared.shared_seed_percent, None);
}
