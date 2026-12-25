use super::Error;
use crate::{
    Amount,
    feasibility::{ExactTarget, Share},
    stream::Seed,
};
use num_bigint::BigUint;
use num_rational::Ratio;
use num_traits::{One, Zero};
use sha2::{Digest, Sha256};

const MAX_INTEGER_BITS: u64 = 16_384;
const MAX_ATTEMPTS: u32 = 64;
const KEY_DOMAIN: &[u8] = b"emotiona-lines-pool-key-v1\0";
const SEED_DOMAIN: &[u8] = b"emotiona-lines-pool-seed-v1\0";

#[derive(Debug)]
pub(super) struct IntegerWeights {
    denominator: BigUint,
    cumulative: Vec<(Amount, BigUint)>,
}

impl IntegerWeights {
    pub(super) fn new(keys: &[ExactTarget]) -> Result<Self, Error> {
        let positive = keys.iter().filter(|key| !key.probability.is_zero());
        let denominator = common_denominator(positive.clone().map(|key| &key.probability))?;
        let mut cumulative = Vec::new();
        let mut end = BigUint::zero();
        for key in positive {
            let probability = &key.probability;
            end += (&denominator / probability.denominator()) * probability.numerator();
            cumulative.push((key.payout, end.clone()));
        }
        if end != denominator {
            return Err(Error::StaleIdentity);
        }
        Ok(Self {
            denominator,
            cumulative,
        })
    }

    pub(super) fn index_of(&self, payout: Amount) -> Option<usize> {
        self.cumulative
            .binary_search_by_key(&payout, |(key, _)| *key)
            .ok()
    }

    pub(super) fn contains(&self, payout: Amount) -> bool {
        self.index_of(payout).is_some()
    }

    pub(super) fn pick_key(&self, seed: Seed) -> Result<usize, Error> {
        let ticket = draw(seed, KEY_DOMAIN, &self.denominator)?;
        Ok(self.cumulative.partition_point(|(_, end)| *end <= ticket))
    }
}

pub(super) fn pick_seed(seed: Seed, count: usize) -> Result<usize, Error> {
    draw(seed, SEED_DOMAIN, &BigUint::from(count))?
        .try_into()
        .map_err(|_| Error::ArithmeticLimit)
}

#[derive(Debug, PartialEq, Eq)]
pub(super) struct ConditionalWeights {
    denominator: BigUint,
    cumulative: Vec<BigUint>,
}

impl ConditionalWeights {
    pub(super) fn new<'a>(shares: impl Iterator<Item = &'a Share> + Clone) -> Result<Self, Error> {
        let denominator = common_denominator(shares.clone())?;
        let mut end = BigUint::zero();
        let cumulative = shares
            .map(|share| {
                end += (&denominator / share.denominator()) * share.numerator();
                end.clone()
            })
            .collect();
        if end != denominator {
            return Err(Error::StaleIdentity);
        }
        Ok(Self {
            denominator,
            cumulative,
        })
    }

    pub(super) fn pick(&self, seed: Seed) -> Result<usize, Error> {
        let ticket = draw(seed, SEED_DOMAIN, &self.denominator)?;
        Ok(self.cumulative.partition_point(|end| *end <= ticket))
    }
}

fn common_denominator<'a>(shares: impl Iterator<Item = &'a Share>) -> Result<BigUint, Error> {
    // The reduced numerator is the previous denominator / gcd.
    let mut denominator = BigUint::one();
    for share in shares {
        let divisor = share.denominator();
        denominator = Ratio::new(denominator, divisor.clone()).numer() * divisor;
        if denominator.bits() > MAX_INTEGER_BITS {
            return Err(Error::ArithmeticLimit);
        }
    }
    Ok(denominator)
}

fn draw(seed: Seed, domain: &[u8], bound: &BigUint) -> Result<BigUint, Error> {
    bounded(bound, |attempt, bytes| {
        for (block, chunk) in bytes.chunks_mut(32).enumerate() {
            let digest = Sha256::new()
                .chain_update(domain)
                .chain_update(seed)
                .chain_update(attempt.to_be_bytes())
                .chain_update((block as u32).to_be_bytes())
                .finalize();
            chunk.copy_from_slice(&digest[..chunk.len()]);
        }
    })
}

fn bounded(bound: &BigUint, mut fill: impl FnMut(u32, &mut [u8])) -> Result<BigUint, Error> {
    if bound.is_zero() || bound.bits() > MAX_INTEGER_BITS {
        return Err(Error::ArithmeticLimit);
    }
    let bits = (bound - 1u32).bits() as usize;
    if bits == 0 {
        return Ok(BigUint::zero());
    }
    let mut bytes = vec![0; bits.div_ceil(8)];
    let mask = u8::MAX >> ((8 - bits % 8) % 8);
    for attempt in 0..MAX_ATTEMPTS {
        fill(attempt, &mut bytes);
        bytes[0] &= mask;
        let candidate = BigUint::from_bytes_be(&bytes);
        if candidate < *bound {
            return Ok(candidate);
        }
    }
    Err(Error::SamplingRejectionLimit)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn exact_integer_draw_rejects_the_tail_instead_of_folding_it_into_a_bucket() {
        let mut words = [255, 254].into_iter();
        assert_eq!(
            bounded(&3u32.into(), |_, bytes| bytes[0] = words.next().unwrap()).unwrap(),
            2u32.into()
        );
        let mut calls = 0;
        assert!(matches!(
            bounded(&3u32.into(), |_, bytes| {
                bytes[0] = 3;
                calls += 1;
            }),
            Err(Error::SamplingRejectionLimit)
        ));
        assert_eq!(calls, 64);
    }

    #[test]
    fn domain_separated_integer_draw_matches_independent_hash_vector() {
        let seed = [0; 32];
        let bound = BigUint::from(100u32);
        assert_eq!(draw(seed, KEY_DOMAIN, &bound).unwrap(), 79u32.into());
        assert_eq!(draw(seed, SEED_DOMAIN, &bound).unwrap(), 59u32.into());
    }

    #[test]
    fn conditional_draw_uses_exact_intervals_for_nonuniform_seeds() {
        let shares = [
            Share::new(1, 10).unwrap(),
            Share::new(4, 10).unwrap(),
            Share::new(5, 10).unwrap(),
        ];
        let weights = ConditionalWeights::new(shares.iter()).unwrap();
        // The first two 4-bit tickets are 11 (rejected), followed by 5.
        // Ticket 5 starts the third interval [5,10).
        assert_eq!(weights.denominator, 10u32.into());
        assert_eq!(weights.cumulative, [1u32.into(), 5u32.into(), 10u32.into()]);
        assert_eq!(weights.pick([0; 32]).unwrap(), 2);
        assert_eq!(pick_seed([0; 32], 3).unwrap(), 1);
    }

    #[test]
    fn rejects_an_excessive_common_denominator_instead_of_approximating_weights() {
        // Each pair sums to 1/5. The five coprime prime powers require
        // more than 16,384 bits in their common denominator.
        let mut keys = Vec::new();
        for (prime, exponent) in [(2u32, 3500), (3, 2208), (5, 1508), (7, 1247), (11, 1012)] {
            let power = BigUint::from(prime).pow(exponent);
            let denominator = (&power * 5u32).to_string();
            for numerator in ["1".into(), (power - 1u32).to_string()] {
                keys.push(ExactTarget {
                    payout: Amount(keys.len() as u64),
                    probability: serde_json::from_value(json!({
                        "numerator": numerator, "denominator": denominator
                    }))
                    .unwrap(),
                    minima: Default::default(),
                });
            }
        }
        assert!(matches!(
            IntegerWeights::new(&keys),
            Err(Error::ArithmeticLimit)
        ));
    }
}
