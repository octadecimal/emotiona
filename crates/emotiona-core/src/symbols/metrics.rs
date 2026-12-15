use super::Fraction;
use super::planning::{Checks, MICROS, RATE_TOLERANCE, RunSpec};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Metrics {
    /// Aligned with the enclosing plan's quotas or run's keys.
    pub counts: Vec<u32>,
    pub count: u32,
    /// Sum of payouts in stakes.
    pub payout: Fraction,
    pub rtp_percent: Option<Fraction>,
    pub hit_percent: Option<Fraction>,
    /// Population variance in stakes squared. Take its square root for display only.
    pub variance: Option<Fraction>,
}

#[derive(Default)]
pub(super) struct Moments {
    count: u32,
    hits: u32,
    pub(super) total: u64,
    squares: u128,
}

impl Moments {
    pub(super) fn from_counts(raw: &[u64], counts: &[u32]) -> Self {
        Self::collect(raw.iter().copied().zip(counts.iter().copied()))
    }

    pub(super) fn collect(buckets: impl IntoIterator<Item = (u64, u32)>) -> Self {
        // An admitted population has at most 500,000 entries with raw awards
        // <= 6.4e9 each. The first moment fits u64 (52 bits). The second
        // moment and either term of n*V - U² fit u128 (104 bits).
        let mut result = Self::default();
        for (raw, count) in buckets {
            result.count += count;
            if raw > 0 {
                result.hits += count;
            }
            result.total += raw * u64::from(count);
            result.squares += u128::from(raw).pow(2) * u128::from(count);
        }
        result
    }

    // Variance comparison within a fit shares one denominator (pool size
    // and stakes are fixed), so compare the unreduced numerators directly.
    pub(super) fn variance_numerator(&self) -> u128 {
        u128::from(self.count) * self.squares - u128::from(self.total).pow(2)
    }

    pub(super) fn variance(&self, unit: u64) -> Option<Fraction> {
        (self.count != 0).then(|| {
            Fraction::reduced(
                self.variance_numerator().into(),
                (u128::from(unit) * u128::from(self.count)).pow(2).into(),
            )
        })
    }

    pub(super) fn metrics(&self, counts: Vec<u32>, stakes: u64) -> Metrics {
        let count = u64::from(self.count);
        Metrics {
            counts,
            count: self.count,
            payout: Fraction::reduced(self.total.into(), (100 * stakes).into()),
            rtp_percent: (count > 0)
                .then(|| Fraction::reduced(self.total.into(), (stakes * count).into())),
            hit_percent: (count > 0)
                .then(|| Fraction::reduced((100 * self.hits).into(), count.into())),
            variance: self.variance(100 * stakes),
        }
    }

    pub(super) fn checks(
        &self,
        stakes: u64,
        spec: &RunSpec,
        target: &Fraction,
        quotas: bool,
    ) -> Checks {
        let count = u64::from(self.count);
        Checks {
            rtp: rate_within(self.total, stakes * count, spec.rtp_micros),
            hit_rate: rate_within(100 * u64::from(self.hits), count, spec.hit_micros.into()),
            volatility: self
                .variance(100 * stakes)
                .is_some_and(|actual| sigma_within(&actual, target)),
            pool_size: self.count == spec.pool_size,
            quotas,
        }
    }
}

pub(super) fn rate_within(numerator: u64, denominator: u64, target_micros: u64) -> bool {
    // Both cross products are bounded by the admitted award, population and
    // target ceilings. u128 also accommodates every pair of u64 operands.
    let measured = u128::from(numerator) * u128::from(MICROS);
    let target = u128::from(denominator) * u128::from(target_micros);
    denominator != 0
        && measured.abs_diff(target) <= u128::from(denominator) * u128::from(RATE_TOLERANCE)
}

pub(super) fn sigma_within(actual: &Fraction, target: &Fraction) -> bool {
    // |sqrt(a) - sqrt(b)| <= 1/20 iff a + b - 1/400 <= 0
    // or its square is <= 4ab. Clear denominators before testing the sign.
    // Admitted variances have numerators <= 104 bits and denominators <=
    // 64 bits, so all terms after clearing denominators fit under 370 bits.
    let (an, ad) = (actual.numerator(), actual.denominator());
    let (bn, bd) = (target.numerator(), target.denominator());
    let denominators = ad * bd;
    let scaled_sum = (an * bd + bn * ad) * 400u32;
    if scaled_sum <= denominators {
        return true;
    }
    let positive_difference = scaled_sum - &denominators;
    &positive_difference * &positive_difference <= an * bn * denominators * (4 * 400 * 400u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percentage_checks_include_each_endpoint_and_fail_one_micro_beyond() {
        for target in [29_900_000, 30_100_000] {
            assert!(rate_within(30, 1, target));
        }
        for target in [29_899_999, 30_100_001] {
            assert!(!rate_within(30, 1, target));
        }
        assert!(!rate_within(0, 0, 0));
    }

    #[test]
    fn sigma_check_is_inclusive_with_zero_and_nonzero_variances() {
        let exact = |numerator: u64, denominator: u64| {
            Fraction::reduced(numerator.into(), denominator.into())
        };
        let zero = exact(0, 1);
        let at_zero_boundary = exact(1, 400);
        let outside_zero_boundary = exact(50_001u64.pow(2), 1_000_000u64.pow(2));
        assert!(sigma_within(&zero, &at_zero_boundary));
        assert!(!sigma_within(&zero, &outside_zero_boundary));
        assert!(sigma_within(&zero, &exact(1, 1600)));

        let sigma_point_two = exact(1, 25);
        let sigma_point_two_five = exact(1, 16);
        let just_outside = exact(250_001u64.pow(2), 1_000_000u64.pow(2));
        assert!(sigma_within(&sigma_point_two, &sigma_point_two_five));
        assert!(sigma_within(&sigma_point_two_five, &sigma_point_two));
        assert!(!sigma_within(&sigma_point_two, &just_outside));
        assert!(!sigma_within(&just_outside, &sigma_point_two));
    }
}
