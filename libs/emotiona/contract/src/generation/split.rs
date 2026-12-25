//! Where a kept round's payout was credited, reported beside its outcome.

use super::{Error, Outcome};
use crate::{
    Amount,
    round::{GeneratedRound, Payload},
};
use serde::Serialize;
use std::fmt::Write as _;

/// The most recent kept seeds reported for one payout.
pub const MAX_LATEST_KEPT: usize = 8;

/// A credited payout divided into its base game and feature parts. A maximum
/// payout limits each credit as it is applied, so the parts sum to the payout.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct AwardSplit {
    pub base: Amount,
    pub feature: Amount,
}

impl AwardSplit {
    /// An award credited at the top of the mode path is base; one credited
    /// inside an entered mode is feature.
    pub(super) fn of(round: &GeneratedRound, payout: Amount) -> Result<Self, Error> {
        let (mut base, mut feature) = (0u64, 0u64);
        for event in round.events() {
            if !matches!(event.payload, Payload::AwardApplied { .. }) {
                continue;
            }
            let part = if event.mode_path.len() > 1 {
                &mut feature
            } else {
                &mut base
            };
            *part = part.checked_add(event.delta.0).ok_or(Error::InvalidTrace)?;
        }
        if base.checked_add(feature) != Some(payout.0) {
            return Err(Error::InvalidTrace);
        }
        Ok(Self {
            base: Amount(base),
            feature: Amount(feature),
        })
    }
}

/// One kept seed as progress and finished results list it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeptSeed {
    pub ordinal: u32,
    /// The first four seed bytes, as Studio labels a seed.
    pub seed_tag: String,
    pub payout: Amount,
    pub split: AwardSplit,
}

impl KeptSeed {
    pub(super) fn new(outcome: &Outcome, split: AwardSplit) -> Self {
        let mut seed_tag = String::with_capacity(8);
        for byte in &outcome.seed[..4] {
            let _ = write!(seed_tag, "{byte:02x}");
        }
        Self {
            ordinal: outcome.ordinal,
            seed_tag,
            payout: outcome.payout,
            split,
        }
    }
}
