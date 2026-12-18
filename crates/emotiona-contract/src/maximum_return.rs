//! Versioned settlement settings and evidence for complete paid rounds.

use crate::Amount;
use serde::{Deserialize, Deserializer, Serialize, Serializer, de::Error};

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum PolicyKind {
    CappedContinuation,
    NaturalLimit,
    PoolExclusion,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MaximumReturnPolicy {
    #[serde(deserialize_with = "version_one")]
    version: u8,
    pub kind: PolicyKind,
}

fn version_one<'de, D: Deserializer<'de>>(input: D) -> Result<u8, D::Error> {
    match u8::deserialize(input)? {
        1 => Ok(1),
        _ => Err(D::Error::custom(
            "unsupported maximum return policy version",
        )),
    }
}

/// Exact totals for a complete round. Allocation keys use the narrower `Amount`.
#[derive(Clone, Copy, Debug, Default, Eq, Ord, PartialEq, PartialOrd)]
pub struct RoundAward(pub u128);

impl From<Amount> for RoundAward {
    fn from(amount: Amount) -> Self {
        Self(u128::from(amount.0))
    }
}

impl RoundAward {
    pub fn as_amount(self) -> Option<Amount> {
        u64::try_from(self.0).ok().map(Amount)
    }
}

impl Serialize for RoundAward {
    fn serialize<S: Serializer>(&self, out: S) -> Result<S::Ok, S::Error> {
        out.collect_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for RoundAward {
    fn deserialize<D: Deserializer<'de>>(input: D) -> Result<Self, D::Error> {
        let value = String::deserialize(input)?;
        if value.len() > 39
            || value.is_empty()
            || (value.starts_with('0') && value.len() > 1)
            || !value.bytes().all(|byte| byte.is_ascii_digit())
        {
            return Err(D::Error::custom("invalid round award"));
        }
        value.parse().map(Self).map_err(D::Error::custom)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoundMaximumReturn {
    pub policy: MaximumReturnPolicy,
    pub raw_award: RoundAward,
    pub credited_award: RoundAward,
    pub pool_eligible: bool,
}

/// Policy-resolved round outcome used by fast optimizer evaluation paths.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct FastRoundOutcome {
    pub raw_award: RoundAward,
    pub credited_award: RoundAward,
    pub pool_eligible: bool,
}

impl FastRoundOutcome {
    /// Resolve a single-spin uncapped raw total against `cap` and `policy`
    /// identically to `round.rs`.
    pub(crate) fn from_single_spin(
        raw: u128,
        cap: Amount,
        policy: Option<MaximumReturnPolicy>,
    ) -> Self {
        let cap_u128 = u128::from(cap.0);
        match policy.map(|p| p.kind) {
            None => {
                let credited = raw.min(cap_u128);
                Self {
                    raw_award: RoundAward(credited),
                    credited_award: RoundAward(credited),
                    pool_eligible: true,
                }
            }
            Some(PolicyKind::CappedContinuation) => Self {
                raw_award: RoundAward(raw),
                credited_award: RoundAward(raw.min(cap_u128)),
                pool_eligible: true,
            },
            Some(PolicyKind::NaturalLimit) => Self {
                raw_award: RoundAward(raw),
                credited_award: RoundAward(raw),
                pool_eligible: true,
            },
            Some(PolicyKind::PoolExclusion) => Self {
                raw_award: RoundAward(raw),
                credited_award: RoundAward(raw),
                pool_eligible: raw <= cap_u128,
            },
        }
    }
}

/// Observations across all completed scanned rounds, including excluded rounds
/// and eligible payouts outside the frozen allocation.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MaximumReturnStats {
    pub policy: MaximumReturnPolicy,
    pub at_or_above_limit: u32,
    pub over_limit: u32,
    pub clipped: u32,
    pub excluded: u32,
    pub raw_maximum: Option<RoundAward>,
    pub credited_maximum: Option<RoundAward>,
}

impl MaximumReturnStats {
    pub(crate) fn new(policy: MaximumReturnPolicy) -> Self {
        Self {
            policy,
            at_or_above_limit: 0,
            over_limit: 0,
            clipped: 0,
            excluded: 0,
            raw_maximum: None,
            credited_maximum: None,
        }
    }

    pub(crate) fn observe(&mut self, round: RoundMaximumReturn, cap: Amount) {
        let cap = u128::from(cap.0);
        let raw = round.raw_award.0;
        self.at_or_above_limit += u32::from(raw >= cap);
        self.over_limit += u32::from(raw > cap);
        self.clipped += u32::from(raw > round.credited_award.0);
        self.excluded += u32::from(!round.pool_eligible);
        self.raw_maximum = self.raw_maximum.max(Some(round.raw_award));
        self.credited_maximum = self.credited_maximum.max(Some(round.credited_award));
    }

    pub(crate) fn merge(&mut self, shard: Self) {
        self.at_or_above_limit += shard.at_or_above_limit;
        self.over_limit += shard.over_limit;
        self.clipped += shard.clipped;
        self.excluded += shard.excluded;
        self.raw_maximum = self.raw_maximum.max(shard.raw_maximum);
        self.credited_maximum = self.credited_maximum.max(shard.credited_maximum);
    }
}
