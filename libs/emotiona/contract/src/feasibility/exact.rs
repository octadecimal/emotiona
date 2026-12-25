use crate::Amount;
use num_bigint::BigUint;
use num_rational::Ratio;
use num_traits::Zero;
use serde::{Deserialize, Deserializer, Serialize, Serializer, ser::SerializeStruct};
use std::ops::{Add, Mul, Sub};

/// A nonnegative exact ratio. Wire numerators and denominators are decimal
/// strings so a JSON consumer never needs a floating-point conversion.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Share(Ratio<BigUint>);

impl Share {
    pub fn new(numerator: u64, denominator: u64) -> Option<Self> {
        (denominator != 0).then(|| Self(Ratio::new(numerator.into(), denominator.into())))
    }

    pub fn from_biguint(numerator: BigUint, denominator: BigUint) -> Option<Self> {
        (!denominator.is_zero()).then(|| Self(Ratio::new(numerator, denominator)))
    }

    pub fn as_ratio(&self) -> &Ratio<BigUint> {
        &self.0
    }

    pub fn numerator(&self) -> &BigUint {
        self.0.numer()
    }

    pub fn denominator(&self) -> &BigUint {
        self.0.denom()
    }

    pub fn is_zero(&self) -> bool {
        self.0.is_zero()
    }

    pub fn zero() -> Self {
        Self(Ratio::zero())
    }

    pub fn checked_div(&self, other: &Self) -> Option<Self> {
        (!other.is_zero()).then(|| Self(&self.0 / &other.0))
    }

    pub(crate) fn wager(amount: Amount) -> Self {
        Self::wager_ratio(amount, crate::composed::BASE_WAGER)
    }

    pub fn wager_ratio(amount: Amount, wager: Amount) -> Self {
        assert!(wager.0 > 0, "wager must be nonzero");
        Self(Ratio::new(amount.0.into(), wager.0.into()))
    }

    pub(super) fn wager_mean(total: u128, count: u64) -> Self {
        Self::wager_mean_for(total, count, crate::composed::BASE_WAGER)
    }

    pub(super) fn wager_mean_for(total: u128, count: u64, wager: Amount) -> Self {
        assert!(count > 0 && wager.0 > 0, "count and wager must be nonzero");
        Self(Ratio::new(
            total.into(),
            (u128::from(count) * u128::from(wager.0)).into(),
        ))
    }

    pub(super) fn divide(self, other: &Self) -> Self {
        Self(self.0 / &other.0)
    }
}

impl Add for &Share {
    type Output = Share;
    fn add(self, rhs: Self) -> Share {
        Share(&self.0 + &rhs.0)
    }
}

impl Mul for &Share {
    type Output = Share;
    fn mul(self, rhs: Self) -> Share {
        Share(&self.0 * &rhs.0)
    }
}

impl Sub for &Share {
    type Output = Share;
    fn sub(self, rhs: Self) -> Share {
        Share(&self.0 - &rhs.0)
    }
}

impl Serialize for Share {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut wire = serializer.serialize_struct("Share", 2)?;
        wire.serialize_field("numerator", &self.numerator().to_string())?;
        wire.serialize_field("denominator", &self.denominator().to_string())?;
        wire.end()
    }
}

impl<'de> Deserialize<'de> for Share {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Self::deserialize_bounded(deserializer, 4096)
    }
}

impl Share {
    /// Decode a generated archive ratio. The generation denominator can
    /// reach 16,384 bits before multiplication by a payout or division among seeds.
    pub fn deserialize_archive<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Self, D::Error> {
        Self::deserialize_bounded(deserializer, 5000)
    }

    fn deserialize_bounded<'de, D: Deserializer<'de>>(
        deserializer: D,
        digits: usize,
    ) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Wire {
            numerator: String,
            denominator: String,
        }

        let integer = |value: &str| -> Option<BigUint> {
            (value.len() <= digits && value.bytes().all(|byte| byte.is_ascii_digit()))
                .then(|| value.parse().ok())
                .flatten()
        };

        let wire = Wire::deserialize(deserializer)?;
        let numerator = integer(&wire.numerator)
            .ok_or_else(|| serde::de::Error::custom("invalid ratio numerator"))?;
        let denominator = integer(&wire.denominator)
            .filter(|value| !value.is_zero())
            .ok_or_else(|| serde::de::Error::custom("invalid ratio denominator"))?;
        Ok(Self(Ratio::new(numerator, denominator)))
    }
}
