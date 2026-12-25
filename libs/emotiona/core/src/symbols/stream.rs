use sha2::{Digest, Sha256};

use super::{Error, ValidatedModel};

pub const STREAM_REVISION: u8 = 1;
pub(super) const ATTEMPTS: u8 = 8;

#[derive(Clone, Copy)]
#[repr(u8)]
pub(super) enum Domain {
    Actual = 0,
    Forecast = 1,
    SearchTrial = 2,
}

pub(super) fn digest(domain: u8, seed: u64, block: u32, attempt: u8) -> [u8; 32] {
    let mut message = [0; 32];
    message[..15].copy_from_slice(b"emotiona-grid-v");
    message[15] = STREAM_REVISION;
    message[16] = domain;
    message[17..25].copy_from_slice(&seed.to_be_bytes());
    message[25..29].copy_from_slice(&block.to_be_bytes());
    message[31] = attempt;
    Sha256::digest(message).into()
}

pub(crate) struct Tickets {
    weight_sum: u64,
    reject_below: u64,
}

impl Tickets {
    pub(crate) fn new(weight_sum: u64) -> Self {
        Self {
            weight_sum,
            reject_below: weight_sum.wrapping_neg() % weight_sum,
        }
    }

    pub(crate) fn select(&self, mut word: impl FnMut(u8) -> u64) -> Result<(u64, u8), Error> {
        for attempt in 0..ATTEMPTS {
            let product = u128::from(word(attempt)) * u128::from(self.weight_sum);
            if product as u64 >= self.reject_below {
                return Ok(((product >> 64) as u64, attempt));
            }
        }
        Err(Error::RetryExhausted)
    }
}

impl ValidatedModel {
    pub(super) fn sample(&self, domain: Domain, seed: u64, grid: &mut [u8]) -> Result<(), Error> {
        let tickets = Tickets::new(u64::from(self.weight_sum()));
        for (block, group) in grid.chunks_mut(4).enumerate() {
            let initial = digest(domain as u8, seed, block as u32, 0);
            for (lane, cell) in group.iter_mut().enumerate() {
                let (ticket, _) = tickets.select(|attempt| {
                    let hash = if attempt == 0 {
                        initial
                    } else {
                        digest(domain as u8, seed, block as u32, attempt)
                    };
                    let start = lane * 8;
                    u64::from_be_bytes(hash[start..start + 8].try_into().unwrap())
                })?;
                *cell = self
                    .endpoints
                    .partition_point(|&end| u64::from(end) <= ticket) as u8;
            }
        }
        Ok(())
    }
}
