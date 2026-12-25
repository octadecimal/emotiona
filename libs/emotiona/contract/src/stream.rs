use sha2::{Digest, Sha256};
use std::num::NonZeroU32;

pub const STREAM_VERSION: u32 = 1;
pub type Seed = [u8; 32];

const DOMAIN: &[u8] = b"emotiona-round-stream-v1\0";
const WORD_SPACE: u64 = 1 << 32;
const MAX_WORDS_PER_DRAW: u32 = 64;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StreamError {
    UnsupportedVersion,
    CounterExhausted,
    RejectionLimit,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Draw {
    pub value: u32,
    pub rejected: u32,
}

pub struct DrawStream {
    seed: Seed,
    next_block: Option<u64>,
    words: [u32; 8],
    next_word: usize,
}

impl DrawStream {
    pub fn new(version: u32, seed: Seed) -> Result<Self, StreamError> {
        if version != STREAM_VERSION {
            return Err(StreamError::UnsupportedVersion);
        }
        Ok(Self {
            seed,
            next_block: Some(0),
            words: [0; 8],
            next_word: 8,
        })
    }

    pub fn draw(&mut self, bound: NonZeroU32) -> Result<Draw, StreamError> {
        bounded(bound, || self.word())
    }

    fn word(&mut self) -> Result<u32, StreamError> {
        if self.next_word == self.words.len() {
            let block = self.next_block.ok_or(StreamError::CounterExhausted)?;
            let digest = Sha256::new()
                .chain_update(DOMAIN)
                .chain_update(self.seed)
                .chain_update(block.to_be_bytes())
                .finalize();
            for (word, bytes) in self.words.iter_mut().zip(digest.as_chunks::<4>().0) {
                *word = u32::from_be_bytes(*bytes);
            }
            self.next_block = block.checked_add(1);
            self.next_word = 0;
        }
        let word = self.words[self.next_word];
        self.next_word += 1;
        Ok(word)
    }
}

fn bounded(
    bound: NonZeroU32,
    mut next_word: impl FnMut() -> Result<u32, StreamError>,
) -> Result<Draw, StreamError> {
    let bound = bound.get();
    let limit = WORD_SPACE - WORD_SPACE % u64::from(bound);
    for rejected in 0..MAX_WORDS_PER_DRAW {
        let word = next_word()?;
        if u64::from(word) < limit {
            return Ok(Draw {
                value: word % bound,
                rejected,
            });
        }
    }
    Err(StreamError::RejectionLimit)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_the_tail_exactly_at_the_limit_and_stops_after_64_words() {
        let bound = NonZeroU32::new(3).unwrap();
        let mut words = [u32::MAX, u32::MAX - 1].into_iter();
        assert_eq!(
            bounded(bound, || Ok(words.next().unwrap())),
            Ok(Draw {
                value: 2,
                rejected: 1
            })
        );
        let mut calls = 0;
        assert_eq!(
            bounded(bound, || {
                calls += 1;
                Ok(u32::MAX)
            }),
            Err(StreamError::RejectionLimit)
        );
        assert_eq!(calls, 64);
    }

    #[test]
    fn consumes_the_last_block_without_wrapping_to_block_zero() {
        let mut stream = DrawStream::new(STREAM_VERSION, [0; 32]).unwrap();
        stream.next_block = Some(u64::MAX);
        for _ in 0..8 {
            assert!(stream.word().is_ok());
        }
        assert_eq!(stream.word(), Err(StreamError::CounterExhausted));
    }
}
