use emotiona_contract::{
    Amount, Definition,
    feasibility::inspect_support,
    generation::{Generation, Settings},
    lines::{
        EnumerationError, MAX_EXACT_COMBINATIONS, MAX_EXACT_PATH_CHECKS, MatchDisposition,
        enumerate, enumerate_round_awards, trace_stops,
    },
    maximum_return::RoundAward,
    resolution::{ResolvedSnapshot, read_canonical_lines, resolve_lines},
    round::{Completion, Payload, RoundError, Rules, play_resolved_round},
};
use serde_json::{Value, json};
use std::{
    array,
    collections::{BTreeMap, BTreeSet},
};

const FIXTURE: &str = include_str!("../fixtures/seeded-lines-v1.json");

fn snapshot() -> ResolvedSnapshot {
    resolve_lines(FIXTURE).unwrap()
}

fn draft() -> Value {
    serde_json::from_str(FIXTURE).unwrap()
}

#[test]
fn registered_evaluator_replays_the_v1_seed_and_credits_distinct_lines_at_the_cap() {
    let resolved = snapshot();
    let rules = Rules {
        step_limit: 9,
        cap: Some(Amount(7_000_000)),
    };
    let result = play_resolved_round(&resolved, [0; 32], rules);
    assert!(
        result.is_ok(),
        "expected a registered Lines evaluator: {result:?}"
    );
    let round = result.unwrap();
    let events = round.events();
    assert!(matches!(events[0].payload, Payload::RoundStarted { .. }));
    assert!(matches!(events[1].payload, Payload::SpinStarted));
    for (reel, (bound, value)) in [(2, 0), (3, 1), (2, 0), (3, 2), (2, 0)]
        .into_iter()
        .enumerate()
    {
        assert!(matches!(
            &events[2 + reel].payload,
            Payload::Drawn { id, bound: actual_bound, value: actual_value, rejected: 0 }
                if id == &format!("reel-{reel}") && (*actual_bound, *actual_value) == (bound, value)
        ));
    }
    assert!(matches!(
        &events[7].payload,
        Payload::GridRevealed { stops, columns, .. }
            if stops.as_slice() == [0, 1, 0, 2, 0]
                && columns.iter().map(|col| col.iter().map(|c| c.as_deref().unwrap_or("")).collect::<Vec<_>>()).collect::<Vec<_>>() == [
                    ["a", "b", "a"], ["a", "a", "b"], ["a", "a", "a"], ["a", "b", "b"], ["a", "b", "a"]
                ]
    ));
    assert!(matches!(
        &events[8].payload,
        Payload::AwardApplied { id, requested: Amount(5_000_000) } if id == "a-bend"
    ));
    assert!(matches!(
        &events[9].payload,
        Payload::AwardApplied { id, requested: Amount(5_000_000) } if id == "z-top"
    ));
    assert_eq!(
        (events[8].delta, events[9].delta),
        (Amount(5_000_000), Amount(2_000_000))
    );
    assert!(matches!(
        events[10].payload,
        Payload::RoundCompleted {
            reason: Completion::HardCap
        }
    ));
    assert_eq!(events.len(), 11);
    assert_eq!(round.total(), Amount(7_000_000).into());
    assert_eq!(
        json!(round),
        json!(play_resolved_round(&resolved, [0; 32], rules).unwrap())
    );
}

#[derive(Debug, PartialEq, Eq)]
struct Candidate {
    count: usize,
    amount: Amount,
    positions: Vec<[usize; 2]>,
}

// Deliberately use expanded string strips and go award-by-award across each
// required position. This does not count a prefix or build an award index.
fn reference(definition: &Definition, stops: [u32; 5]) -> BTreeMap<&str, Vec<Candidate>> {
    let grid: [[&str; 3]; 5] = array::from_fn(|reel| {
        let strip = &definition.strips[reel];
        let expanded: Vec<_> = [strip, strip, strip]
            .into_iter()
            .flatten()
            .map(String::as_str)
            .collect();
        let stop = stops[reel] as usize;
        expanded[stop..stop + 3].try_into().unwrap()
    });
    definition
        .lines
        .iter()
        .map(|line| {
            let mut candidates: Vec<_> = definition
                .awards
                .iter()
                .filter_map(|award| {
                    let positions: Vec<_> = (0..award.count)
                        .map(|reel| [reel, line.rows[reel]])
                        .collect();
                    positions
                        .iter()
                        .all(|&[reel, row]| grid[reel][row] == award.symbol_id)
                        .then_some(Candidate {
                            count: award.count,
                            amount: award.amount,
                            positions,
                        })
                })
                .collect();
            candidates.sort_unstable_by(|a, b| b.amount.cmp(&a.amount).then(b.count.cmp(&a.count)));
            (line.id.as_str(), candidates)
        })
        .collect()
}

#[test]
fn every_stop_tuple_matches_an_independent_reference_for_traces_and_exact_mass() {
    let snapshot = snapshot();
    let definition = &snapshot.snapshot().definition;
    let mut uncapped = BTreeMap::new();
    let mut capped = BTreeMap::new();
    for first in 0..2 {
        for second in 0..3 {
            for third in 0..2 {
                for fourth in 0..3 {
                    for fifth in 0..2 {
                        let stops = [first, second, third, fourth, fifth];
                        let expected = reference(definition, stops);
                        let actual = trace_stops(&snapshot, stops).unwrap();
                        assert_eq!(
                            actual.iter().map(|line| line.line_id).collect::<Vec<_>>(),
                            expected.keys().copied().collect::<Vec<_>>()
                        );
                        let mut total = 0;
                        for line in actual {
                            let candidates = &expected[line.line_id];
                            assert_eq!(line.matches.len(), candidates.len(), "{stops:?} {line:?}");
                            if let Some(winner) = candidates.first() {
                                total += winner.amount.0;
                                for candidate in candidates {
                                    let found = line
                                        .matches
                                        .iter()
                                        .find(|item| item.count == candidate.count)
                                        .unwrap();
                                    assert_eq!(found.amount, candidate.amount);
                                    assert_eq!(found.positions, candidate.positions);
                                    let disposition = if candidate == winner {
                                        MatchDisposition::Accepted
                                    } else if candidate.amount == winner.amount {
                                        MatchDisposition::StableTie
                                    } else {
                                        MatchDisposition::LowerAward
                                    };
                                    assert_eq!(
                                        found.disposition, disposition,
                                        "{stops:?} {line:?}"
                                    );
                                }
                            }
                        }
                        *uncapped.entry(Amount(total)).or_insert(0) += 1;
                        *capped.entry(Amount(total.min(7_000_000))).or_insert(0) += 1;
                    }
                }
            }
        }
    }
    let actual = enumerate(&snapshot, None, 72).unwrap();
    assert_eq!(actual.combinations, 72);
    assert_eq!(actual.counts, uncapped);
    assert_eq!(actual.counts.values().sum::<u64>(), 72);
    assert!(actual.counts.contains_key(&Amount(0)));
    assert_eq!(
        enumerate(&snapshot, Some(Amount(7_000_000)), 72)
            .unwrap()
            .counts,
        capped
    );
}

#[test]
fn seeded_rounds_match_reference_credits_across_all_stop_tuples() {
    let snapshot = snapshot();
    let mut tuples = BTreeSet::new();
    for index in 0_u32..1024 {
        let mut seed = [0; 32];
        seed[..4].copy_from_slice(&index.to_be_bytes());
        let round = play_resolved_round(&snapshot, seed, Rules::default()).unwrap();
        let Payload::GridRevealed { stops, .. } = &round.events()[7].payload else {
            panic!("expected grid reveal");
        };
        let stops: [u32; 5] = stops.as_slice().try_into().unwrap();
        let expected = reference(&snapshot.snapshot().definition, stops);
        let credits: Vec<_> = round
            .events()
            .iter()
            .filter_map(|event| match &event.payload {
                Payload::AwardApplied { id, requested } => {
                    Some((id.as_str(), *requested, event.delta))
                }
                _ => None,
            })
            .collect();
        assert_eq!(
            credits,
            expected
                .iter()
                .filter_map(|(&id, candidates)| {
                    candidates
                        .first()
                        .map(|best| (id, best.amount, best.amount))
                })
                .collect::<Vec<_>>(),
            "{stops:?}"
        );
        assert_eq!(
            round.total().0,
            credits
                .iter()
                .map(|(_, _, delta)| u128::from(delta.0))
                .sum::<u128>()
        );
        assert!(matches!(
            round.events().last().unwrap().payload,
            Payload::RoundCompleted {
                reason: Completion::Finished
            }
        ));
        tuples.insert(stops);
        if tuples.len() == 72 {
            break;
        }
    }
    assert_eq!(tuples.len(), 72);
}

#[test]
fn additional_paths_do_not_rescale_awards_and_duplicates_cannot_be_enabled() {
    let mut source = draft();
    let lines = source["modes"][0]["lines"].as_array_mut().unwrap();
    lines.pop();
    let single = resolve_lines(&source.to_string()).unwrap();
    let total = |snapshot| {
        play_resolved_round(snapshot, [0; 32], Rules::default())
            .unwrap()
            .total()
    };
    assert_eq!(total(&single), Amount(5_000_000).into());
    assert_eq!(total(&snapshot()), Amount(10_000_000).into());
    let mut source = draft();
    source["modes"][0]["lines"][1]["rows"] = source["modes"][0]["lines"][0]["rows"].clone();
    assert!(
        resolve_lines(&source.to_string())
            .unwrap_err()
            .contains("invalid lines")
    );
}

#[test]
fn rejects_out_of_range_stops_invalid_caps_and_excess_work() {
    let snapshot = snapshot();
    assert_eq!(
        trace_stops(&snapshot, [2, 0, 0, 0, 0]),
        Err(RoundError::InvalidStop)
    );
    assert_eq!(
        enumerate(&snapshot, Some(Amount(0)), 72),
        Err(EnumerationError::InvalidCap)
    );
    assert_eq!(
        enumerate(&snapshot, None, 71),
        Err(EnumerationError::CombinationLimit {
            combinations: 72,
            limit: 71
        })
    );
    let mut source = draft();
    source["modes"][0]["strips"] = json!(vec![vec!["a"; 4096]; 5]);
    let large = resolve_lines(&source.to_string()).unwrap();
    assert_eq!(
        enumerate(&large, None, u64::MAX),
        Err(EnumerationError::CombinationLimit {
            combinations: 1 << 60,
            limit: MAX_EXACT_COMBINATIONS
        })
    );

    source["modes"][0]["strips"] = json!(vec![vec!["a"; 10]; 5]);
    source["modes"][0]["lines"] = json!(
        (0..243)
            .map(|id| json!({
                "id": format!("line-{id}"),
                "rows": [id / 81, id / 27 % 3, id / 9 % 3, id / 3 % 3, id % 3]
            }))
            .collect::<Vec<_>>()
    );
    let many_paths = resolve_lines(&source.to_string()).unwrap();
    assert_eq!(
        enumerate(&many_paths, None, u64::MAX),
        Err(EnumerationError::CombinationLimit {
            combinations: 100_000,
            limit: MAX_EXACT_PATH_CHECKS / 243
        })
    );
}

#[test]
fn capped_totals_do_not_overflow_and_uncapped_totals_fail_atomically() {
    let mut source = draft();
    source["modes"][0]["awards"][0]["amount"] = json!(["18446744073709551615/1000000"]);
    let snapshot = resolve_lines(&source.to_string()).unwrap();
    assert_eq!(
        play_resolved_round(&snapshot, [0; 32], Rules::default()).unwrap_err(),
        RoundError::AwardOverflow
    );
    assert_eq!(
        enumerate(&snapshot, None, 72),
        Err(EnumerationError::AwardOverflow)
    );
    let cap = Some(Amount(u64::MAX));
    let round = play_resolved_round(&snapshot, [0; 32], Rules { cap, step_limit: 8 }).unwrap();
    assert_eq!(round.total(), Amount(u64::MAX).into());
    assert_eq!(
        round
            .events()
            .iter()
            .filter(|event| matches!(event.payload, Payload::AwardApplied { .. }))
            .count(),
        1
    );
    assert!(
        enumerate(&snapshot, cap, 72)
            .unwrap()
            .counts
            .contains_key(&Amount(u64::MAX))
    );
}

#[test]
fn explicit_natural_policies_replay_wide_credits_at_a_finite_threshold() {
    let mut source = draft();
    source["modes"][0]["awards"][0]["amount"] = json!(["18446744073709551615/1000000"]);
    let rules = Rules {
        cap: Some(Amount(6_000_000)),
        ..Rules::default()
    };
    let wide = (u128::from(u64::MAX) * 2).to_string();
    for (kind, eligible) in [("natural-limit", true), ("pool-exclusion", false)] {
        source["maximumReturnPolicy"] = json!({"version": 1, "kind": kind});
        let snapshot = resolve_lines(&source.to_string()).unwrap();
        let value = json!(play_resolved_round(&snapshot, [0; 32], rules).unwrap());
        assert_eq!(value["total"], wide);
        assert_eq!(value["events"][10]["runningTotal"], wide);
        assert_eq!(value["maximumReturn"]["creditedAward"], wide);
        assert_eq!(value["maximumReturn"]["rawAward"], wide);
        assert_eq!(value["maximumReturn"]["poolEligible"], eligible);
        let replay = read_canonical_lines(snapshot.canonical_math()).unwrap();
        assert_eq!(
            value,
            json!(play_resolved_round(&replay, [0; 32], rules).unwrap())
        );
    }
}

#[test]
fn mixed_seeds_preserve_wide_observations_without_filling_narrow_allocation_keys() {
    let mut source = draft();
    source["modes"][0]["awards"][0]["amount"] = json!(["18446744073709551615/1000000"]);
    let wide = RoundAward(u128::from(u64::MAX) * 2);
    let cap = Amount(6_000_000);
    let settings = Settings {
        seed_prefix: [0; 24],
        seed_budget: 96,
        evidence_seeds: 96,
        enumeration_limit: 72,
        max_retained: 96,
        retention_policy: Default::default(),
    };
    let seeds: Vec<[u8; 32]> = (0..settings.seed_budget)
        .map(|index| {
            let mut seed = [0; 32];
            seed[28..].copy_from_slice(&index.to_be_bytes());
            seed
        })
        .collect();
    for kind in ["natural-limit", "pool-exclusion"] {
        source["maximumReturnPolicy"] = json!({"version": 1, "kind": kind});
        let snapshot = resolve_lines(&source.to_string()).unwrap();
        let natural = enumerate_round_awards(&snapshot, None, 72).unwrap();
        assert_eq!(natural.combinations, 72);
        assert_eq!(natural.counts[&wide], 4);
        assert_eq!(natural.counts[&RoundAward(0)], 12);
        let support = inspect_support(&snapshot, cap, 72, &seeds, seeds.len()).unwrap();
        assert_eq!(support.searched(), seeds.len());
        let stats = support.maximum_return().unwrap();
        assert_eq!(stats.raw_maximum, Some(wide));
        assert_eq!(stats.credited_maximum, Some(wide));
        assert!(stats.over_limit > 0);
        assert_eq!(
            stats.excluded,
            if kind == "pool-exclusion" {
                stats.over_limit
            } else {
                0
            }
        );
        let pay = if kind == "natural-limit" {
            Amount(10_000_000)
        } else {
            Amount(2_000_000)
        };
        let plan = serde_json::from_value(json!({"cap":cap, "ranges":[], "exacts":[
            {"payout":"0", "probability":{"numerator":"1","denominator":"2"}},
            {"payout":pay, "probability":{"numerator":"1","denominator":"2"}}
        ]}))
        .unwrap();
        let run = Generation::prepare(&snapshot, &plan, settings).unwrap();
        let mut discovery = run.start();
        run.scan(&mut discovery, 0..settings.seed_budget).unwrap();
        assert_eq!(discovery.maximum_return(), Some(stats));
        let pool = run.build_pool(&discovery).unwrap();
        assert!(pool.missing_probability().is_zero());
        for payout in [Amount(0), pay] {
            assert_eq!(
                discovery
                    .outcomes()
                    .filter(|row| row.payout == payout)
                    .count(),
                support.replayed(payout)
            );
        }
        for outcome in discovery.outcomes() {
            let replay = run.replay(outcome).unwrap();
            assert_eq!(replay.total(), RoundAward::from(outcome.payout));
            assert_eq!(outcome.raw_award, Some(replay.total()));
        }
        let bytes = discovery.checkpoint().unwrap();
        assert_eq!(run.restore(&bytes).unwrap().maximum_return(), Some(stats));
    }
}
