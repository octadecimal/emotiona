//! Exact rational distribution statistics matching `apps/emotiona/studio/src/analysis/report.ts`.

use std::collections::BTreeMap;

use emotiona_contract::{Amount, Share, composed::BASE_WAGER, maximum_return::RoundAward};
use num_bigint::{BigInt, BigUint, Sign};
use num_rational::Ratio;
use num_traits::{CheckedSub, One, ToPrimitive, Zero};
use serde::Serialize;

/// Exact millionths of one wager unit (`1× = 1_000_000`).
pub const WAGER: u128 = 1_000_000;

/// 95% two-sided normal z-score used by the classic PAR Volatility Index (`VI = 1.96 × SD`).
pub const PAR_VOLATILITY_Z: f64 = 1.96;

const TAIL_THRESHOLDS: [(&str, u128, bool); 10] = [
    (">0×", 0, false),
    (">=1×", WAGER, true),
    (">1×", WAGER, false),
    (">=5×", 5 * WAGER, true),
    (">=10×", 10 * WAGER, true),
    (">=20×", 20 * WAGER, true),
    (">=50×", 50 * WAGER, true),
    (">=100×", 100 * WAGER, true),
    (">=500×", 500 * WAGER, true),
    (">=1000×", 1000 * WAGER, true),
];

const PAYOUT_BANDS: [(&str, u128, Option<u128>); 6] = [
    ("0×", 0, Some(1)),
    ("<1×", 1, Some(WAGER)),
    ("1–5×", WAGER, Some(5 * WAGER)),
    ("5–20×", 5 * WAGER, Some(20 * WAGER)),
    ("20–100×", 20 * WAGER, Some(100 * WAGER)),
    ("100×+", 100 * WAGER, None),
];

fn tail_thresholds_for_wager(wager: u128) -> [(&'static str, u128, bool); 10] {
    if wager == WAGER {
        TAIL_THRESHOLDS
    } else {
        [
            (">0×", 0, false),
            (">=1× cost", wager, true),
            (">1× cost", wager, false),
            (">=5× cost", 5 * wager, true),
            (">=10× cost", 10 * wager, true),
            (">=20× cost", 20 * wager, true),
            (">=50× cost", 50 * wager, true),
            (">=100× cost", 100 * wager, true),
            (">=500× cost", 500 * wager, true),
            (">=1000× cost", 1000 * wager, true),
        ]
    }
}

fn payout_bands_for_wager(wager: u128) -> [(&'static str, u128, Option<u128>); 6] {
    if wager == WAGER {
        PAYOUT_BANDS
    } else {
        [
            ("0×", 0, Some(1)),
            ("<1× cost", 1, Some(wager)),
            ("1–5× cost", wager, Some(5 * wager)),
            ("5–20× cost", 5 * wager, Some(20 * wager)),
            ("20–100× cost", 20 * wager, Some(100 * wager)),
            ("100×+ cost", 100 * wager, None),
        ]
    }
}

/// Exact weighted outcome used as input to [`summarize_distribution`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WeightedOutcome {
    pub payout: u128,
    pub probability: Share,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Quantiles {
    pub p50: RoundAward,
    pub p95: RoundAward,
    pub p99: RoundAward,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TailOdd {
    pub label: String,
    pub threshold: RoundAward,
    pub inclusive: bool,
    pub probability: Share,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub one_in: Option<Share>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PayoutBand {
    pub label: String,
    pub lower: RoundAward,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upper_exclusive: Option<RoundAward>,
    pub outcome_count: usize,
    pub probability: Share,
    pub rtp: Share,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mean: Option<Share>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub variance_share: Option<Share>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PayoutLedgerEntry {
    pub payout: RoundAward,
    pub multiple: String,
    pub probability: Share,
    pub one_in: Share,
    pub rtp: Share,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub variance_share: Option<Share>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DistributionSummary {
    pub coverage: Share,
    pub missing: Share,
    pub rtp: Share,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mean: Option<Share>,
    pub hit_rate: Share,
    pub profit_rate: Share,
    pub break_even_rate: Share,
    pub partial_return_rate: Share,
    pub zero_win_rate: Share,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub variance: Option<Share>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub standard_deviation: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub volatility_index: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub coefficient_of_variation: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skewness: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quantiles: Option<Quantiles>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_observed_payout: Option<RoundAward>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_observed_multiple: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cap_frequency: Option<Share>,
    pub tail_odds: Vec<TailOdd>,
    pub payout_bands: Vec<PayoutBand>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payout_ledger: Option<Vec<PayoutLedgerEntry>>,
}

/// Format an exact millionths-of-wager amount as a trimmed `×` multiple (e.g. `1.5×`).
pub fn format_wager_multiple(millionths: u128) -> String {
    let whole = millionths / WAGER;
    let frac = millionths % WAGER;
    if frac == 0 {
        format!("{whole}×")
    } else {
        let frac_str = format!("{frac:06}");
        let trimmed = frac_str.trim_end_matches('0');
        format!("{whole}.{trimmed}×")
    }
}

/// Construct an exact nonnegative [`Share`] from big integers, panicking only on zero denominator.
pub(crate) fn ratio(numerator: BigUint, denominator: BigUint) -> Share {
    Share::from_biguint(numerator, denominator).expect("nonzero rational denominator")
}

/// Exact multiplicative inverse `1 / p` when `p > 0`, else `None`.
pub(crate) fn inverse_share(probability: &Share) -> Option<Share> {
    if probability.is_zero() {
        None
    } else {
        Share::from_biguint(
            probability.denominator().clone(),
            probability.numerator().clone(),
        )
    }
}

/// Least common multiple of two positive integers via `Ratio` reduction.
pub(crate) fn combine_denominators(left: &BigUint, right: &BigUint) -> BigUint {
    if (left % right).is_zero() {
        left.clone()
    } else {
        let reduced = Ratio::new(left.clone(), right.clone());
        reduced.numer() * right
    }
}

fn leading_53(value: &BigUint) -> (f64, i64) {
    let bits = value.bits();
    let shift = bits.saturating_sub(53);
    let top: BigUint = value >> shift;
    let mantissa = top.to_u64().expect("leading 53 bits fit u64") as f64;
    (mantissa, shift as i64)
}

fn pow2_exact(exp: i32) -> f64 {
    debug_assert!((-1022..=1022).contains(&exp));
    f64::from_bits(((exp + 1023) as u64) << 52)
}

fn scale_pow2(mut value: f64, mut exp2: i64) -> f64 {
    if value == 0.0 || exp2 == 0 {
        return value;
    }
    if exp2 > 1100 {
        return f64::INFINITY;
    }
    if exp2 < -1100 {
        return 0.0;
    }
    while exp2 > 1022 {
        value *= pow2_exact(1022);
        exp2 -= 1022;
    }
    while exp2 < -1022 {
        value *= pow2_exact(-1022);
        exp2 += 1022;
    }
    value * pow2_exact(exp2 as i32)
}

/// Convert a positive big-integer ratio to `f64` using leading-53-bit binary scaling.
pub fn ratio_to_f64(numerator: &BigUint, denominator: &BigUint) -> f64 {
    if numerator.is_zero() {
        return 0.0;
    }
    let (n, n_shift) = leading_53(numerator);
    let (d, d_shift) = leading_53(denominator);
    scale_pow2(n / d, n_shift - d_shift)
}

/// Convert an exact [`Share`] to `f64` without overflowing large numerators/denominators.
pub fn share_to_f64(share: &Share) -> f64 {
    ratio_to_f64(share.numerator(), share.denominator())
}

/// Compute `sqrt(numerator / denominator)` using leading-53-bit binary scaling and IEEE-754 `sqrt`.
pub(crate) fn sqrt_ratio_to_f64(numerator: &BigUint, denominator: &BigUint) -> Option<f64> {
    if numerator.is_zero() {
        return Some(0.0);
    }
    let (n, n_shift) = leading_53(numerator);
    let (d, d_shift) = leading_53(denominator);
    let exp2 = n_shift - d_shift;
    let half = exp2.div_euclid(2);
    let rem = exp2 - 2 * half;
    let adjusted = if rem == 1 { (n / d) * 2.0 } else { n / d };
    let root = scale_pow2(adjusted.sqrt(), half);
    root.is_finite().then_some(root)
}

fn compute_quantiles(rows: &[(u128, BigUint)], denominator: &BigUint) -> Option<Quantiles> {
    let thresholds = [50_u64, 95_u64, 99_u64];
    let hundred = BigUint::from(100_u64);
    let mut cumulative = BigUint::zero();
    let mut index = 0;
    let mut found = [0_u128; 3];
    for (payout, tickets) in rows {
        cumulative += tickets;
        let scaled = &cumulative * &hundred;
        while index < thresholds.len() && scaled >= BigUint::from(thresholds[index]) * denominator {
            found[index] = *payout;
            index += 1;
        }
        if index == thresholds.len() {
            break;
        }
    }
    (index == thresholds.len()).then_some(Quantiles {
        p50: RoundAward(found[0]),
        p95: RoundAward(found[1]),
        p99: RoundAward(found[2]),
    })
}

/// Summarize an exact rational payout distribution over a single common denominator `D`
/// for a standard `1×` base wager (`BASE_WAGER`).
pub fn summarize_distribution(
    weights: &[WeightedOutcome],
    cap: Option<Amount>,
    include_payout_ledger: bool,
) -> DistributionSummary {
    summarize_distribution_for_wager(weights, cap, BASE_WAGER, include_payout_ledger)
}

/// Summarize an exact rational payout distribution over a single common denominator `D`,
/// normalizing return-on-wager moments, profit/break-even/partial rates, tail thresholds,
/// and payout bands against `round_wager`.
pub fn summarize_distribution_for_wager(
    weights: &[WeightedOutcome],
    cap: Option<Amount>,
    round_wager: Amount,
    include_payout_ledger: bool,
) -> DistributionSummary {
    assert!(round_wager.0 > 0, "round wager must be nonzero");
    let mut denominator = BigUint::one();
    for item in weights {
        if !item.probability.is_zero() {
            denominator = combine_denominators(&denominator, item.probability.denominator());
        }
    }

    let mut aggregated: BTreeMap<u128, BigUint> = BTreeMap::new();
    for item in weights {
        if item.probability.is_zero() {
            continue;
        }
        let tickets =
            (&denominator / item.probability.denominator()) * item.probability.numerator();
        *aggregated.entry(item.payout).or_default() += tickets;
    }
    let rows: Vec<(u128, BigUint)> = aggregated.into_iter().collect();

    let wager_u128 = u128::from(round_wager.0);
    let wager = BigUint::from(wager_u128);
    let cap_u128 = cap.map(|c| u128::from(c.0));

    let mut mass = BigUint::zero();
    let mut first = BigUint::zero();
    let mut second = BigUint::zero();
    let mut third = BigUint::zero();
    let mut profit = BigUint::zero();
    let mut break_even = BigUint::zero();
    let mut partial_return = BigUint::zero();
    let mut zero_win = BigUint::zero();
    let mut cap_tickets = BigUint::zero();

    for (payout, tickets) in &rows {
        mass += tickets;
        let p = BigUint::from(*payout);
        let weighted_payout = tickets * &p;
        let weighted_square = &weighted_payout * &p;
        let weighted_cube = &weighted_square * &p;
        first += weighted_payout;
        second += weighted_square;
        third += weighted_cube;

        if *payout > wager_u128 {
            profit += tickets;
        } else if *payout == wager_u128 {
            break_even += tickets;
        } else if *payout > 0 {
            partial_return += tickets;
        } else {
            zero_win += tickets;
        }

        if let Some(cap_limit) = cap_u128
            && *payout >= cap_limit
        {
            cap_tickets += tickets;
        }
    }

    let complete = mass == denominator;
    let scale = &denominator * &wager;
    let missing_tickets = denominator.checked_sub(&mass).unwrap_or_else(BigUint::zero);

    let coverage = ratio(mass, denominator.clone());
    let missing = ratio(missing_tickets, denominator.clone());
    let rtp = ratio(first.clone(), scale.clone());
    let mean = complete.then(|| rtp.clone());

    let hit_tickets = &profit + &break_even + &partial_return;
    let hit_rate = ratio(hit_tickets, denominator.clone());
    let profit_rate = ratio(profit, denominator.clone());
    let break_even_rate = ratio(break_even, denominator.clone());
    let partial_return_rate = ratio(partial_return, denominator.clone());
    let zero_win_rate = ratio(zero_win, denominator.clone());

    let variance_numerator = if complete {
        let dm2 = &denominator * &second;
        let m1_sq = &first * &first;
        Some(dm2 - m1_sq)
    } else {
        None
    };

    let variance = variance_numerator
        .as_ref()
        .map(|num| ratio(num.clone(), &scale * &scale));

    let standard_deviation = variance
        .as_ref()
        .and_then(|var| sqrt_ratio_to_f64(var.numerator(), var.denominator()));

    let volatility_index = if complete {
        standard_deviation.and_then(|sd| {
            let vi = PAR_VOLATILITY_Z * sd;
            vi.is_finite().then_some(vi)
        })
    } else {
        None
    };

    let coefficient_of_variation = match (&variance_numerator, complete && !first.is_zero()) {
        (Some(var_num), true) => sqrt_ratio_to_f64(var_num, &(&first * &first)),
        _ => None,
    };

    let variance_share_denom = variance_numerator
        .as_ref()
        .filter(|num| !num.is_zero())
        .map(|num| &denominator * num);

    let skewness = match (&variance_numerator, variance_share_denom.is_some()) {
        (Some(var_num), true) => {
            let d = BigInt::from(denominator.clone());
            let m1 = BigInt::from(first.clone());
            let m2 = BigInt::from(second);
            let m3 = BigInt::from(third);
            let third_central = &d * &d * &m3 - BigInt::from(3_u64) * &d * &m1 * &m2
                + BigInt::from(2_u64) * &m1 * &m1 * &m1;
            if third_central.is_zero() {
                Some(0.0)
            } else {
                let abs_tc = third_central.magnitude();
                let tc_sq = abs_tc * abs_tc;
                let var_cu = var_num * var_num * var_num;
                sqrt_ratio_to_f64(&tc_sq, &var_cu).map(|mag| {
                    if third_central.sign() == Sign::Minus {
                        -mag
                    } else {
                        mag
                    }
                })
            }
        }
        _ => None,
    };

    let quantiles = if complete {
        compute_quantiles(&rows, &denominator)
    } else {
        None
    };

    let max_observed_payout = rows.last().map(|(payout, _)| RoundAward(*payout));
    let max_observed_multiple = max_observed_payout.map(|p| format_wager_multiple(p.0));

    let cap_frequency = cap_u128.map(|_| ratio(cap_tickets, denominator.clone()));

    let tail_thresholds = tail_thresholds_for_wager(wager_u128);
    let mut tail_odds = Vec::with_capacity(tail_thresholds.len() + usize::from(cap_u128.is_some()));
    for (label, threshold, inclusive) in tail_thresholds {
        let mut tail_tickets = BigUint::zero();
        for (payout, tickets) in &rows {
            let qualifies = if inclusive {
                *payout >= threshold
            } else {
                *payout > threshold
            };
            if qualifies {
                tail_tickets += tickets;
            }
        }
        let probability = ratio(tail_tickets, denominator.clone());
        let one_in = inverse_share(&probability);
        tail_odds.push(TailOdd {
            label: label.to_owned(),
            threshold: RoundAward(threshold),
            inclusive,
            probability,
            one_in,
        });
    }
    if let (Some(cap_limit), Some(cap_prob)) = (cap_u128, &cap_frequency) {
        tail_odds.push(TailOdd {
            label: "Cap".to_owned(),
            threshold: RoundAward(cap_limit),
            inclusive: true,
            probability: cap_prob.clone(),
            one_in: inverse_share(cap_prob),
        });
    }

    let payout_band_defs = payout_bands_for_wager(wager_u128);
    let mut payout_bands = Vec::with_capacity(payout_band_defs.len());
    for (label, lower, upper_exclusive) in payout_band_defs {
        let mut outcome_count = 0_usize;
        let mut range_mass = BigUint::zero();
        let mut range_total = BigUint::zero();
        let mut range_sq_res = BigUint::zero();
        for (payout, tickets) in &rows {
            if *payout >= lower && upper_exclusive.is_none_or(|upper| *payout < upper) {
                outcome_count += 1;
                range_mass += tickets;
                range_total += tickets * BigUint::from(*payout);
                if variance_share_denom.is_some() {
                    let dp = &denominator * BigUint::from(*payout);
                    let diff = if dp >= first {
                        dp - &first
                    } else {
                        &first - dp
                    };
                    range_sq_res += tickets * &diff * &diff;
                }
            }
        }
        let probability = ratio(range_mass.clone(), denominator.clone());
        let band_rtp = ratio(range_total.clone(), scale.clone());
        let band_mean = (!range_mass.is_zero()).then(|| ratio(range_total, &range_mass * &wager));
        let variance_share = variance_share_denom
            .as_ref()
            .map(|vs_denom| ratio(range_sq_res, vs_denom.clone()));
        payout_bands.push(PayoutBand {
            label: label.to_owned(),
            lower: RoundAward(lower),
            upper_exclusive: upper_exclusive.map(RoundAward),
            outcome_count,
            probability,
            rtp: band_rtp,
            mean: band_mean,
            variance_share,
        });
    }

    let payout_ledger = include_payout_ledger.then(|| {
        rows.iter()
            .map(|(payout, tickets)| {
                let probability = ratio(tickets.clone(), denominator.clone());
                let one_in = inverse_share(&probability).expect("ledger rows have positive mass");
                let entry_rtp = ratio(tickets * BigUint::from(*payout), scale.clone());
                let variance_share = variance_share_denom.as_ref().map(|vs_denom| {
                    let dp = &denominator * BigUint::from(*payout);
                    let diff = if dp >= first {
                        dp - &first
                    } else {
                        &first - dp
                    };
                    ratio(tickets * &diff * &diff, vs_denom.clone())
                });
                PayoutLedgerEntry {
                    payout: RoundAward(*payout),
                    multiple: format_wager_multiple(*payout),
                    probability,
                    one_in,
                    rtp: entry_rtp,
                    variance_share,
                }
            })
            .collect()
    });

    DistributionSummary {
        coverage,
        missing,
        rtp,
        mean,
        hit_rate,
        profit_rate,
        break_even_rate,
        partial_return_rate,
        zero_win_rate,
        variance,
        standard_deviation,
        volatility_index,
        coefficient_of_variation,
        skewness,
        quantiles,
        max_observed_payout,
        max_observed_multiple,
        cap_frequency,
        tail_odds,
        payout_bands,
        payout_ledger,
    }
}
