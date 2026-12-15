use std::num::NonZeroU64;

use super::*;
use crate::symbols::Quotas;

fn forecast(raw: &[u64], masses: &[u32], method: ForecastMethod) -> Forecast {
    let entries = raw
        .iter()
        .zip(masses)
        .map(|(&amount, &mass)| ForecastEntry {
            key: PayoutKey::new(amount, NonZeroU64::new(100).unwrap()),
            mass: mass.into(),
            sparse: method == ForecastMethod::Estimated && (1..30).contains(&mass),
        })
        .collect();
    Forecast {
        entries,
        method,
        denominator: masses.iter().sum::<u32>().into(),
        expected_rtp: Fraction::reduced(0u32.into(), 1u32.into()),
        hit_rate: Fraction::reduced(0u32.into(), 1u32.into()),
        every_grid_pays: false,
        revision: 1,
        sample_size: (method == ForecastMethod::Estimated).then_some(100_000),
    }
}

fn spec(pool: u32, hit: u32, rtp: u64) -> RunSpec {
    RunSpec {
        seed: 0,
        budget: 0,
        pool_size: pool,
        rtp_micros: rtp,
        hit_micros: hit,
        quotas: Quotas::Fitted,
        volatility: Volatility::Low,
    }
}

#[test]
fn medium_repairs_the_initial_overpayment_by_moving_1985_hits() {
    let raw = [0, 100, 200, 500_000];
    let odds = forecast(&raw, &[74_999, 20_000, 5_000, 1], ForecastMethod::Estimated);
    let input = FitInput::new(&spec(100_000, 30_000_000, 96_000_000), 1);
    let denominator = u64::from(input.hits) * MICROS;
    let [_, medium, _] = profile_shares(
        &raw[1..],
        &odds.entries[1..],
        input.goal.into(),
        denominator,
    );
    let mut initial = round_hits(medium, input.hits).unwrap();
    assert_eq!(initial, [11_995, 17_995, 10]);
    let before = Moments::from_counts(&raw[1..], &initial);
    assert_eq!(input.residual_in_stakes(before.total).to_string(), "1985/1");
    assert!(!repair(&raw[1..], &mut initial, input));
    assert_eq!(initial, [13_980, 16_010, 10]);
    let fitted = fit(&odds, &raw, Volatility::Medium, input).unwrap();
    assert_eq!(fitted.counts, [70_000, 13_980, 16_010, 10]);
    assert_eq!(
        Moments::from_counts(&raw, &fitted.counts)
            .metrics(fitted.counts, 1)
            .rtp_percent
            .unwrap()
            .to_string(),
        "96/1"
    );
}

#[test]
fn high_recovers_from_all_1x_to_all_2x_and_discloses_coincidence() {
    let raw = [0, 100, 200, 15_000];
    let odds = forecast(&raw, &[5, 1, 1, 1], ForecastMethod::Exact);
    let input = FitInput::new(&spec(100, 30_000_000, 60_000_000), 1);
    let [_, _, high] = profile_shares(
        &raw[1..],
        &odds.entries[1..],
        input.goal.into(),
        30 * MICROS,
    );
    assert_eq!(round_hits(high, 30).unwrap(), [30, 0, 0]);
    let fitted = fit(&odds, &raw, Volatility::High, input).unwrap();
    assert_eq!(fitted.counts, [70, 0, 30, 0]);
    assert!(fitted.coincident);
    assert!(!fitted.exhausted);
}

#[test]
fn equal_remainders_go_to_lower_return_at_a_half_hit() {
    let raw = [0, 100, 200];
    let odds = forecast(&raw, &[5, 1, 1], ForecastMethod::Exact);
    let input = FitInput::new(&spec(2, 25_000_000, 75_000_000), 1);
    assert_eq!(input.hits, 1);
    let fitted = fit(&odds, &raw, Volatility::Low, input).unwrap();
    // The target total is 1.5 stakes. Moving the sole hit from 1x to 2x
    // would leave the same absolute error, so the lower-return tie persists.
    assert_eq!(fitted.counts, [1, 1, 0]);
    assert!(!fitted.exhausted);
}

#[test]
fn repair_stops_after_eight_improvements_and_keeps_remaining_error() {
    let raw: Vec<_> = (1..=11).map(|award| 100 * award).collect();
    let mut counts = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0];
    let input = FitInput::new(&spec(10, 100_000_000, 1_100_000_000), 1);
    assert!(repair(&raw, &mut counts, input));
    assert_eq!(counts, [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 8]);
    let residual = input.residual_in_stakes(Moments::from_counts(&raw, &counts).total);
    assert_eq!(residual.to_string(), "-3/1");
}

#[test]
fn all_loss_sample_can_only_prove_lack_of_evidence_for_hits() {
    let raw = [0];
    let input = FitInput::new(&spec(10, 100_000_000, 100_000_000), 1);
    let result = fit(
        &forecast(&raw, &[100_000], ForecastMethod::Estimated),
        &raw,
        Volatility::Low,
        input,
    );
    assert!(matches!(
        result,
        Err(RunError::InsufficientSampleSupport(
            TargetIssue::MissingHits
        ))
    ));
}
