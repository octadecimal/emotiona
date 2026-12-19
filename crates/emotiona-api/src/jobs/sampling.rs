use std::collections::HashMap;

use axum::{
    Extension, Json,
    extract::{Path, Request, State},
};
use emotiona_contract::{
    compute::ComputePool,
    maximum_return::{RoundAward, RoundMaximumReturn},
    round::{GeneratedRound, Payload, RoundError, play_resolved_round_bounded},
    stream::Seed,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::{
    Error, Result, blocking, body, check_owner, generation, input::digest, slot, store, valid_id,
};
use crate::{AppState, auth::CurrentAccount};

const MAX_ROUNDS: u32 = 10_000;
const MAX_EVENTS: usize = 500_000;
/// Natural rounds played between budget checks. Fixed, so the work a sample does
/// never depends on the thread count.
const SAMPLE_CHUNK_SIZE: u32 = 256;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Source {
    Natural,
    Final,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    owner: String,
    input_digest: String,
    result_digest: String,
    source: Source,
    seed: Seed,
    rounds: u32,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
struct Draw {
    payout: RoundAward,
    feature_entries: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    maximum_return: Option<RoundMaximumReturn>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Sample {
    version: u8,
    input_digest: String,
    result_digest: String,
    source: Source,
    seed: Seed,
    draws: Vec<Draw>,
}

pub(super) async fn sample(
    State(state): State<AppState>,
    Extension(account): Extension<CurrentAccount>,
    Path(id): Path<String>,
    request: Request,
) -> Result<Json<Sample>> {
    if !valid_id(&id) {
        return Err(Error::Missing);
    }
    let input: Input = body(request, 1024).await?;
    check_owner(&input.owner, &account)?;
    if !(1..=MAX_ROUNDS).contains(&input.rounds) {
        return Err(Error::Invalid);
    }
    let permit = slot(&state)?;
    blocking(move || {
        let _permit = permit;
        let confirm = || {
            store::confirm_analysis_artifacts(
                &state.auth, &account, &id, &input.input_digest, &input.result_digest,
            )
        };
        confirm()?;
        let evidence = store::evidence(&state.auth, &account, &id)?;
        if digest(&evidence.input) != input.input_digest {
            return Err(Error::Missing);
        }
        let draws = match input.source {
            Source::Natural => {
                let (snapshot, cap, _) =
                    generation::analysis_input(&evidence.input, &evidence.job.snapshot_hash)?;
                let rules = snapshot.default_rules(Some(cap));
                natural_draws(state.generation_checkpoints.compute_pool(), input.rounds, |index| {
                    let round = play_resolved_round_bounded(
                        &snapshot, round_seed(input.seed, index), rules, crate::MAX_RESPONSE_BYTES,
                    ).map_err(natural_error)?;
                    Ok(summarize(&round, round.total()))
                })
            }
            Source::Final => {
                let verified = state.generation_checkpoints.verified(&state.auth, &account, evidence)?;
                let run = verified.frozen_run()?;
                let pool = run.build_pool(verified.discovery()).map_err(|_| Error::Corrupt)?;
                if !pool.missing_probability().is_zero() {
                    return Err(Error::SampleUnavailable(
                        "Final sampling requires a replayable pool with complete probability coverage.",
                    ));
                }
                let mut events_left = MAX_EVENTS;
                let mut cache = HashMap::new();
                (0..input.rounds).map(|index| {
                    let outcome = run.sample(&pool, round_seed(input.seed, index)).map_err(|_| Error::Corrupt)?;
                    if let Some(draw) = cache.get(&outcome.ordinal) {
                        return Ok(*draw);
                    }
                    let round = run.replay_bounded(outcome, crate::MAX_RESPONSE_BYTES)
                        .map_err(|error| match error {
                            emotiona_contract::generation::Error::Replay(error) => natural_error(error),
                            _ => Error::Corrupt,
                        })?;
                    let (draw, events) = summarize(&round, outcome.payout.into());
                    spend(&mut events_left, events)?;
                    cache.insert(outcome.ordinal, draw);
                    Ok(draw)
                }).collect()
            }
        };
        confirm()?;
        Ok(Json(Sample {
            version: 1,
            input_digest: input.input_digest,
            result_digest: input.result_digest,
            source: input.source,
            seed: input.seed,
            draws: draws?,
        }))
    }).await
}

fn round_seed(seed: Seed, index: u32) -> Seed {
    Sha256::new()
        .chain_update(b"emotiona-analysis-sampling-v1\0")
        .chain_update(seed)
        .chain_update(index.to_be_bytes())
        .finalize()
        .into()
}

/// Plays `rounds` in parallel chunks, then charges each round's events and takes
/// its draw in ascending order. The first failure by index wins, whether the round
/// itself failed or the event budget ran out, exactly as in a sequential sample.
fn natural_draws(
    pool: &ComputePool,
    rounds: u32,
    play: impl Fn(u32) -> Result<(Draw, usize)> + Sync,
) -> Result<Vec<Draw>> {
    let mut events_left = MAX_EVENTS;
    let mut draws = Vec::with_capacity(rounds as usize);
    for start in (0..rounds).step_by(SAMPLE_CHUNK_SIZE as usize) {
        let end = start.saturating_add(SAMPLE_CHUNK_SIZE).min(rounds);
        for played in pool.par_map_range(start..end, &play) {
            let (draw, events) = played?;
            spend(&mut events_left, events)?;
            draws.push(draw);
        }
    }
    Ok(draws)
}

fn spend(events_left: &mut usize, events: usize) -> Result<()> {
    *events_left = events_left
        .checked_sub(events)
        .ok_or(Error::SampleUnavailable(
            "This sample exceeded its work budget. Try fewer rounds.",
        ))?;
    Ok(())
}

/// The draw of `round` and the number of events it charges to the sample.
fn summarize(round: &GeneratedRound, payout: RoundAward) -> (Draw, usize) {
    let draw = Draw {
        payout,
        feature_entries: round
            .events()
            .iter()
            .filter(|event| matches!(event.payload, Payload::FeatureEntered))
            .count(),
        maximum_return: round.maximum_return(),
    };
    (draw, round.events().len())
}

fn natural_error(error: RoundError) -> Error {
    match error {
        RoundError::StepLimit
        | RoundError::GridRepeatLimit
        | RoundError::LedgerLimit
        | RoundError::Unfinished => Error::SampleUnavailable(
            "A sampled round did not complete within its limits. No estimate is available for this sample.",
        ),
        _ => Error::Corrupt,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cascade_that_exceeds_its_repeat_limit_has_no_sample_estimate() {
        assert!(matches!(
            natural_error(RoundError::GridRepeatLimit),
            Error::SampleUnavailable(_)
        ));
    }

    /// The payouts a sample drew, or the error it stopped at.
    fn outcome(
        threads: usize,
        rounds: u32,
        play: impl Fn(u32) -> Result<usize> + Sync,
    ) -> std::result::Result<Vec<u128>, String> {
        let pool = ComputePool::new(threads).unwrap();
        natural_draws(&pool, rounds, |index| {
            let draw = Draw {
                payout: RoundAward(index.into()),
                feature_entries: 0,
                maximum_return: None,
            };
            play(index).map(|events| (draw, events))
        })
        .map(|draws| draws.iter().map(|draw| draw.payout.0).collect())
        .map_err(|error| format!("{error:?}"))
    }

    #[test]
    fn natural_draws_stop_at_the_first_failing_round_on_every_thread_count() {
        let over_budget = Err(format!(
            "{:?}",
            spend(&mut 0, 1).expect_err("nothing is left to spend")
        ));
        let unfinished = || natural_error(RoundError::Unfinished);
        let failed = Err(format!("{:?}", unfinished()));
        assert_ne!(over_budget, failed);

        for threads in [1, 2, 4] {
            // 500 rounds of 1,000 events spend the budget exactly.
            let all = Ok((0..500).collect());
            assert_eq!(outcome(threads, 500, |_| Ok(1000)), all, "{threads}");
            assert_eq!(
                outcome(threads, 501, |_| Ok(1000)),
                over_budget,
                "{threads}"
            );
            assert_eq!(outcome(threads, 1, |_| Ok(MAX_EVENTS + 1)), over_budget);

            // Round 300 exhausts the budget in the second chunk. A failed round
            // beats it only when that round comes first.
            for (failing, expected) in [
                (0, &failed),
                (255, &failed),
                (256, &failed),
                (299, &failed),
                (300, &failed),
                (301, &over_budget),
                (511, &over_budget),
                (512, &over_budget),
            ] {
                let play = |index| match index {
                    _ if index == failing => Err(unfinished()),
                    300 => Ok(MAX_EVENTS),
                    _ => Ok(1),
                };
                assert_eq!(
                    &outcome(threads, 1000, play),
                    expected,
                    "round {failing} fails at {threads} threads"
                );
            }
        }
    }
}
