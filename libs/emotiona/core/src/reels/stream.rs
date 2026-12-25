use crate::symbols::stream::Tickets;
use sha2::{Digest, Sha256};
use std::num::NonZeroU64;

use super::Error;

pub const STREAM_REVISION: u8 = 1;
pub const SAMPLE_SEED: u64 = 20_261_215;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Domain {
    Generation = 0,
    Ordinary = 1,
    Trial = 2,
    Proposal = 3,
    Shuffle = 4,
}

pub fn sample_index(
    domain: Domain,
    counter: u64,
    lane: u32,
    bound: NonZeroU64,
) -> Result<u64, Error> {
    Tickets::new(bound.get())
        .select(|attempt| {
            u64::from_be_bytes(
                digest(domain as u8, counter, lane, attempt)[..8]
                    .try_into()
                    .unwrap(),
            )
        })
        .map(|(index, _)| index)
        .map_err(Error::from)
}

fn digest(domain: u8, counter: u64, lane: u32, attempt: u8) -> [u8; 32] {
    Sha256::digest(block(domain, counter, lane, attempt)).into()
}

fn block(domain: u8, counter: u64, lane: u32, attempt: u8) -> [u8; 32] {
    let mut bytes = [0; 32];
    bytes[..15].copy_from_slice(b"emotiona-reel-v");
    bytes[15] = STREAM_REVISION;
    bytes[16] = domain;
    bytes[17..25].copy_from_slice(&counter.to_be_bytes());
    bytes[25..29].copy_from_slice(&lane.to_be_bytes());
    bytes[31] = attempt;
    bytes
}

#[cfg(test)]
#[test]
fn reel_stream_matches_independent_stop_vectors() {
    use serde_json::Value;
    let vectors: Value = serde_json::from_str(include_str!(
        "../../../../../docs/emotiona/reel-strips/v3/vectors.json"
    ))
    .unwrap();
    for vector in vectors["stops"].as_array().unwrap() {
        let domain = match vector["domain"].as_u64().unwrap() {
            0 => Domain::Generation,
            1 => Domain::Ordinary,
            2 => Domain::Trial,
            _ => unreachable!(),
        };
        let seed = vector["seed"].as_str().unwrap().parse().unwrap();
        let stops: Vec<_> = vector["lengths"]
            .as_array()
            .unwrap()
            .iter()
            .enumerate()
            .map(|(lane, n)| {
                sample_index(
                    domain,
                    seed,
                    lane as u32,
                    NonZeroU64::new(n.as_u64().unwrap()).unwrap(),
                )
                .unwrap()
            })
            .collect();
        assert_eq!(serde_json::json!(stops), vector["indices"]);
    }
}

#[cfg(test)]
#[test]
fn reel_blocks_and_retry_attempts_match_independent_vectors() {
    use super::tests::{VECTORS, hex, number, string};

    for vector in VECTORS["blocks"].as_array().unwrap() {
        let domain = number(&vector["domain"]) as u8;
        let seed = string(&vector["seed"]).parse().unwrap();
        let lane = number(&vector["lane"]) as u32;
        let attempt = number(&vector["attempt"]) as u8;
        assert_eq!(hex(&block(domain, seed, lane, attempt)), vector["bytesHex"]);
        assert_eq!(hex(&digest(domain, seed, lane, attempt)), vector["sha256"]);
    }

    for vector in VECTORS["tickets"].as_array().unwrap() {
        let bound = number(&vector["bound"]);
        let words = vector["words"].as_array().unwrap();
        let mut calls = 0;
        let result = Tickets::new(bound).select(|attempt| {
            assert_eq!(attempt, calls);
            calls += 1;
            string(&words[usize::from(attempt)]).parse().unwrap()
        });
        if vector.get("error").is_some() {
            assert_eq!(result.unwrap_err(), crate::symbols::Error::RetryExhausted);
            assert_eq!(calls, 8);
        } else {
            let (index, attempt) = result.unwrap();
            assert_eq!(index, number(&vector["result"][0]));
            assert_eq!(u64::from(attempt), number(&vector["result"][1]));
            assert_eq!(calls, attempt + 1);
        }
    }
}
