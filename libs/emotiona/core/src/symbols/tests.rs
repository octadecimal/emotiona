use std::{collections::BTreeMap, num::NonZeroU64};

use num_bigint::BigUint;
use serde_json::{Value, json};

use super::stream::{Domain, Tickets, digest};
use super::*;

#[path = "run_tests.rs"]
mod run_tests;

fn vectors() -> Value {
    serde_json::from_str(include_str!(
        "../../../../../docs/emotiona/symbol-model/v2/vectors.json"
    ))
    .unwrap()
}

fn examples() -> Value {
    serde_json::from_str(include_str!(
        "../../../../../docs/emotiona/symbol-model/v2/examples.json"
    ))
    .unwrap()
}

fn example<'a>(fixtures: &'a Value, name: &str) -> &'a Value {
    fixtures
        .as_array()
        .unwrap()
        .iter()
        .find(|case| case["name"] == name)
        .unwrap()
}

fn text(value: &Value) -> &str {
    value.as_str().unwrap()
}

fn number(value: &Value) -> u64 {
    value.as_u64().unwrap()
}

fn list(value: &Value) -> &[Value] {
    value.as_array().unwrap()
}

fn key(numerator: u64, denominator: u64) -> PayoutKey {
    PayoutKey::new(numerator, NonZeroU64::new(denominator).unwrap())
}

fn fixture_model(value: &Value) -> Model {
    let rules = &value["rules"];
    Model {
        columns: number(&value["columns"]) as usize,
        rows: number(&value["rows"]) as usize,
        symbols: list(&value["symbols"])
            .iter()
            .map(|symbol| Symbol {
                id: text(&symbol["id"]).into(),
                name: text(&symbol["name"]).into(),
                art: text(&symbol["art"]).into(),
                weight: number(&symbol["weight"]) as u32,
                tiers: list(&symbol["tiers"])
                    .iter()
                    .map(|tier| Tier {
                        count: number(&tier["count"]) as usize,
                        award: number(&tier["award"]) as u32,
                    })
                    .collect(),
            })
            .collect(),
        rules: match text(&rules["mode"]) {
            "any" => Rules::Any,
            "lines" => Rules::Lines {
                direction: match text(&rules["direction"]) {
                    "left" => Direction::Left,
                    "right" => Direction::Right,
                    "both" => Direction::Both,
                    other => panic!("unknown fixture direction {other}"),
                },
                paths: list(&rules["paths"])
                    .iter()
                    .map(|path| list(path).iter().map(|row| number(row) as usize).collect())
                    .collect(),
            },
            other => panic!("unknown fixture mode {other}"),
        },
    }
}

fn assert_forecast(actual: &Forecast, expected: &Value) {
    let method = match actual.method {
        ForecastMethod::Exact => "exact",
        ForecastMethod::Estimated => "estimated",
    };
    assert_eq!(
        actual.revision,
        number(&expected["versions"]["estimator"]) as u8
    );
    assert_eq!(method, text(&expected["method"]));
    assert_eq!(json!(actual.sample_size), expected["sampleSize"]);
    assert_eq!(
        actual.denominator.to_string(),
        text(&expected["denominator"])
    );
    assert_eq!(
        actual.expected_rtp.to_string(),
        text(&expected["expectedRtp"])
    );
    assert_eq!(actual.hit_rate.to_string(), text(&expected["hitRate"]));
    assert_eq!(json!(actual.every_grid_pays), expected["everyGridPays"]);
    let entries: Vec<_> = actual
        .entries
        .iter()
        .map(|entry| {
            json!({
                "key": entry.key.to_string(),
                "mass": entry.mass.to_string(),
                "sparse": entry.sparse,
            })
        })
        .collect();
    assert_eq!(entries, list(&expected["entries"]));
    assert_eq!(
        actual
            .entries
            .iter()
            .map(|entry| &entry.mass)
            .sum::<BigUint>(),
        actual.denominator
    );
}

#[test]
fn digest_vectors() {
    for case in list(&vectors()["digests"]) {
        let digest = digest(
            number(&case["domain"]) as u8,
            text(&case["seed"]).parse().unwrap(),
            number(&case["block"]) as u32,
            number(&case["attempt"]) as u8,
        );
        let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
        assert_eq!(hex, text(&case["sha256"]));
    }
}

#[test]
fn ticket_vectors_limit_retries_and_straddle_the_weight_boundary() {
    for case in list(&vectors()["tickets"]) {
        let selector = Tickets::new(number(&case["weight"]));
        let result =
            selector.select(|attempt| text(&case["words"][usize::from(attempt)]).parse().unwrap());
        if case["error"] == "retry_exhausted" {
            assert_eq!(result, Err(Error::RetryExhausted));
        } else {
            assert_eq!(
                result,
                Ok((number(&case["ticket"]), number(&case["attempt"]) as u8))
            );
        }
    }
}

#[test]
fn seed_grid_vectors() {
    for case in list(&vectors()["grids"]) {
        let model = ValidatedModel::new(fixture_model(&case["model"])).unwrap();
        let seed = number(&case["seed"]) as u32;
        if case["domain"] == 0 {
            let detail = model.inspect_seed(seed).unwrap();
            assert_eq!(
                detail.cells,
                list(&case["cells"]).iter().map(text).collect::<Vec<_>>()
            );
            assert_eq!(detail.award.key().to_string(), text(&case["key"]));
            assert_eq!(
                detail
                    .wins
                    .iter()
                    .map(|win| u64::from(win.tier.award))
                    .sum::<u64>(),
                detail.award.hundredths(),
            );
        } else {
            assert_eq!(case["domain"], 1);
            let mut grid = vec![0; model.cells()];
            model
                .sample(Domain::Forecast, seed.into(), &mut grid)
                .unwrap();
            for (&index, id) in grid.iter().zip(list(&case["cells"])) {
                assert_eq!(Some(index), model.symbol_index(text(id)));
            }
            assert_eq!(
                model.evaluate_grid(&grid).unwrap().key().to_string(),
                text(&case["key"])
            );
        }
    }
}

#[test]
fn committed_detail_exchanges_explain_each_path_and_symbol() {
    let fixtures = examples();
    for name in ["detail-shared-winning-lines", "detail-any-two-winners"] {
        let case = example(&fixtures, name);
        let request = &case["request"]["body"];
        let model = ValidatedModel::new(fixture_model(&request["spec"]["model"])).unwrap();
        let detail = model.inspect_seed(number(&request["seed"]) as u32).unwrap();
        let awards: Vec<_> = detail
            .wins
            .iter()
            .map(|win| {
                let mut value = json!({
                    "symbolId": win.symbol_id,
                    "count": win.count,
                    "award": win.tier.award,
                    "tierCount": win.tier.count,
                    "cells": win.cells,
                });
                if let WinningRule::Line { path, edge } = win.rule {
                    value["path"] = json!(path);
                    value["edge"] = json!(match edge {
                        Edge::Left => "left",
                        Edge::Right => "right",
                    });
                }
                value
            })
            .collect();
        assert_eq!(
            json!({
                "seed": detail.seed,
                "cells": detail.cells,
                "awards": awards,
                "stakes": detail.award.stakes(),
                "key": detail.award.key().to_string(),
            }),
            case["response"]["body"]
        );
    }
}

#[test]
fn forecast_fixtures_and_starters_match_shared_mass_vectors() {
    let fixtures = examples();
    for name in [
        "fair-line-forecast",
        "any-every-grid-pays",
        "sampled-sparse-forecast",
    ] {
        let case = example(&fixtures, name);
        let model = ValidatedModel::new(fixture_model(&case["request"]["body"]["model"])).unwrap();
        let forecast = model.forecast().unwrap();
        assert_forecast(&forecast, &case["response"]["body"]);
        if name == "sampled-sparse-forecast" {
            assert_eq!(
                forecast.support(key(1, 1)),
                Support::Supported { sparse: true }
            );
        }
    }

    for case in list(&vectors()["starters"]) {
        let spec = &case["spec"];
        let model = ValidatedModel::new(fixture_model(&spec["model"])).unwrap();
        let forecast = model.forecast().unwrap();
        assert_forecast(&forecast, &case["plan"]["forecast"]);

        // Track just the fixture witness amounts through the real stream.
        // These are the first fills stated independently in v2/math.md.
        let fills: &[u32] = match text(&case["name"]) {
            "lines-classic" => &[168_515, 482_778],
            "any-pays" => &[140_067, 38_381, 131_295],
            other => panic!("unknown starter {other}"),
        };
        let mut witnesses: Vec<_> = list(&case["witness"])
            .iter()
            .map(|witness| (text(&witness["key"]), number(&witness["count"]) as u32, 0))
            .collect();
        let seed = number(&spec["seed"]) as u32;
        let budget = number(&spec["budget"]) as u32;
        model
            .admit(seed, budget, number(&spec["poolSize"]) as u32)
            .unwrap();
        let witness_keys: Vec<_> = witnesses
            .iter()
            .map(|(key, _, _)| {
                let (n, d) = key.split_once('/').unwrap();
                self::key(n.parse().unwrap(), d.parse().unwrap())
            })
            .collect();
        let mut draw_count = 0;
        model
            .draw_awards(seed, budget, |draw_seed, award| {
                draw_count += 1;
                if let Some(index) = witness_keys.iter().position(|&key| key == award.key()) {
                    let (_, remaining, fill) = &mut witnesses[index];
                    if *remaining > 0 {
                        *remaining -= 1;
                        if *remaining == 0 {
                            *fill = draw_seed - seed + 1;
                        }
                    }
                }
            })
            .unwrap();
        assert_eq!(draw_count, budget);
        assert_eq!(
            witnesses
                .iter()
                .map(|(_, _, fill)| *fill)
                .collect::<Vec<_>>(),
            fills
        );
    }
}

fn pair(columns: usize, rows: usize, rules: Rules, a_award: u32, b_award: u32) -> Model {
    Model {
        columns,
        rows,
        rules,
        symbols: [("a", a_award), ("b", b_award)]
            .into_iter()
            .map(|(id, award)| Symbol {
                id: id.into(),
                name: id.into(),
                art: id.into(),
                weight: 1,
                tiers: if award == 0 {
                    vec![]
                } else {
                    vec![Tier { count: 3, award }]
                },
            })
            .collect(),
    }
}

fn lines(columns: usize, rows: usize, direction: Direction, paths: Vec<Vec<usize>>) -> Model {
    pair(columns, rows, Rules::Lines { direction, paths }, 100, 200)
}

#[test]
fn both_prefers_run_length_then_award_then_left_and_pays_full_match_once() {
    let config = lines(7, 1, Direction::Both, vec![vec![0; 7]]);
    let model = ValidatedModel::new(config.clone()).unwrap();
    let detail = model.inspect_seed(248).unwrap();
    assert_eq!(detail.cells, ["a", "a", "a", "a", "b", "b", "b"]);
    assert_eq!(detail.wins[0].count, 4);
    assert_eq!(
        detail.wins[0].tier,
        Tier {
            count: 3,
            award: 100
        }
    );
    assert_eq!(detail.award.key(), key(1, 1));
    let detail = model.inspect_seed(63).unwrap();
    assert_eq!(detail.cells, ["a"; 7]);
    assert_eq!(detail.wins.len(), 1);
    assert_eq!(detail.award.key(), key(1, 1));

    let mut config = lines(6, 1, Direction::Both, vec![vec![0; 6]]);
    let model = ValidatedModel::new(config.clone()).unwrap();
    let detail = model.inspect_seed(199).unwrap();
    assert_eq!(detail.cells, ["a", "a", "a", "b", "b", "b"]);
    assert_eq!(
        detail.wins[0].rule,
        WinningRule::Line {
            path: 0,
            edge: Edge::Right
        }
    );
    assert_eq!(detail.wins[0].cells, [[0, 5], [0, 4], [0, 3]]);
    assert_eq!(detail.award.key(), key(2, 1));

    config.symbols[1].tiers[0].award = 100;
    let model = ValidatedModel::new(config).unwrap();
    let detail = model.inspect_seed(29).unwrap();
    assert_eq!(detail.cells, ["b", "b", "b", "a", "a", "a"]);
    assert_eq!(
        detail.wins[0].rule,
        WinningRule::Line {
            path: 0,
            edge: Edge::Left
        }
    );
    assert_eq!(detail.wins[0].symbol_id, "b");
}

#[test]
fn single_direction_uses_only_its_edge() {
    let grid = [0, 0, 0, 0, 1, 1, 1];
    let left = ValidatedModel::new(lines(7, 1, Direction::Left, vec![vec![0; 7]])).unwrap();
    let right = ValidatedModel::new(lines(7, 1, Direction::Right, vec![vec![0; 7]])).unwrap();
    assert_eq!(left.evaluate_grid(&grid).unwrap().hundredths(), 100);
    assert_eq!(right.evaluate_grid(&grid).unwrap().hundredths(), 200);
    let mirrored: Vec<_> = grid.into_iter().rev().collect();
    assert_eq!(
        left.evaluate_grid(&mirrored).unwrap(),
        right.evaluate_grid(&grid).unwrap()
    );
    assert_eq!(left.forecast().unwrap(), right.forecast().unwrap());
}

#[test]
fn any_pays_uses_highest_tier_reached_and_sums_distinct_winners() {
    let mut config = pair(4, 2, Rules::Any, 200, 100);
    config.symbols[0].tiers.push(Tier {
        count: 5,
        award: 500,
    });
    let model = ValidatedModel::new(config).unwrap();
    let detail = model.inspect_seed(121).unwrap();
    assert_eq!(detail.cells, ["a", "a", "a", "a", "a", "b", "b", "b"]);
    assert_eq!(detail.wins.len(), 2);
    assert_eq!(
        detail.wins[0].tier,
        Tier {
            count: 5,
            award: 500
        }
    );
    assert_eq!(
        detail.wins[1].tier,
        Tier {
            count: 3,
            award: 100
        }
    );
    assert_eq!(detail.award.key(), key(6, 1));
    let award = model.evaluate_grid(&[0, 0, 0, 0, 1, 1, 1, 1]).unwrap();
    assert_eq!(award.key(), key(3, 1));
}

#[test]
fn joint_shared_line_masses_are_not_independent() {
    let mut config = lines(3, 2, Direction::Both, vec![vec![0, 0, 0], vec![0, 1, 1]]);
    config.symbols[1].tiers.clear();
    let model = ValidatedModel::new(config).unwrap();
    let forecast = model.forecast().unwrap();
    assert_eq!(forecast.denominator, BigUint::from(64u32));
    let masses: Vec<_> = forecast
        .entries
        .iter()
        .map(|entry| (entry.key, entry.mass.to_string()))
        .collect();
    assert_eq!(
        masses,
        [
            (key(0, 1), "50".into()),
            (key(1, 2), "12".into()),
            (key(1, 1), "2".into())
        ]
    );
    assert_eq!(forecast.expected_rtp.to_string(), "25/2");
    assert_eq!(
        model.evaluate_grid(&[0, 0, 0, 1, 0, 0]).unwrap().key(),
        key(1, 1)
    );
}

#[test]
fn exact_keys_reduce_and_sort_numerically() {
    assert_eq!(key(0, 6), PayoutKey::ZERO);
    assert_eq!(key(2000, 2500), key(4, 5));
    assert!(key(1, 3) > key(33, 100));
    assert!(key(2, 1) < key(11, 5));
    assert!(key(u64::MAX - 1, u64::MAX) < key(u64::MAX, u64::MAX - 1));

    let model = ValidatedModel::new(lines(
        3,
        2,
        Direction::Both,
        vec![vec![0, 0, 0], vec![1, 1, 1], vec![0, 1, 0]],
    ))
    .unwrap();
    let result = model.evaluate_grid(&[0, 0, 0, 0, 1, 1]).unwrap();
    assert_eq!(result.key(), key(1, 3));
    assert_eq!(model.raw_award(result.key()), Some(100));
    assert_eq!(model.raw_award(key(33, 100)), None);
    assert_eq!(model.raw_award(key(1, 7)), None);
}

#[test]
fn equivalent_weight_ratios_scale_masses_without_changing_exact_probabilities() {
    for rules in [
        Rules::Any,
        Rules::Lines {
            direction: Direction::Both,
            paths: vec![vec![0, 0, 0], vec![0, 1, 1]],
        },
    ] {
        let mut config = pair(3, 2, rules, 100, 200);
        config.symbols[0].weight = 2;
        let model = ValidatedModel::new(config).unwrap();
        let variant = model.with_weights(&[6, 3]).unwrap();
        let original = model.forecast().unwrap();
        let scaled = variant.forecast().unwrap();
        assert_eq!(original.expected_rtp, scaled.expected_rtp);
        assert_eq!(original.hit_rate, scaled.hit_rate);
        assert_eq!(original.entries.len(), scaled.entries.len());
        for (original_entry, scaled_entry) in original.entries.iter().zip(&scaled.entries) {
            assert_eq!(original_entry.key, scaled_entry.key);
            assert_eq!(&original_entry.mass * 729u32, scaled_entry.mass);
        }
        assert_eq!(&original.denominator * 729u32, scaled.denominator);
    }
}

#[test]
fn marginal_means_match_independent_exhaustive_weighted_grids() {
    let mut any = pair(3, 2, Rules::Any, 100, 250);
    any.symbols[0].tiers.push(Tier {
        count: 5,
        award: 300,
    });
    any.symbols[1].tiers.push(Tier {
        count: 6,
        award: 900,
    });
    let mut joint = pair(
        3,
        2,
        Rules::Lines {
            direction: Direction::Both,
            paths: vec![vec![0, 0, 0], vec![0, 1, 1]],
        },
        100,
        250,
    );
    joint.symbols[0].weight = 9;
    any.symbols[0].weight = 9;
    for (config, expected_rtp) in [(joint, "1463/20"), (any, "5619663/20000")] {
        let any = matches!(config.rules, Rules::Any);
        let model = ValidatedModel::new(config).unwrap();
        let forecast = model.forecast().unwrap();
        let mut brute = BTreeMap::<u64, u64>::new();
        for bits in 0u32..64 {
            let cells: Vec<_> = (0..6).map(|index| ((bits >> index) & 1) as u8).collect();
            let a = 6 - bits.count_ones();
            let b = bits.count_ones();
            let mass = 9u64.pow(a);
            let award = if any {
                let a_award = match a {
                    5..=6 => 300,
                    3..=4 => 100,
                    _ => 0,
                };
                let b_award = match b {
                    6 => 900,
                    3..=5 => 250,
                    _ => 0,
                };
                a_award + b_award
            } else {
                let mut award = 0;
                for [i, j, k] in [[0, 1, 2], [0, 4, 5]] {
                    award += match (cells[i], cells[j], cells[k]) {
                        (0, 0, 0) => 100,
                        (1, 1, 1) => 250,
                        _ => 0,
                    };
                }
                award
            };
            assert_eq!(model.evaluate_grid(&cells).unwrap().hundredths(), award);
            *brute.entry(award).or_default() += mass;
        }
        brute.entry(0).or_default();
        let stakes = if any { 1 } else { 2 };
        assert_eq!(forecast.expected_rtp.to_string(), expected_rtp);
        assert_eq!(forecast.denominator, BigUint::from(1_000_000u32));
        assert_eq!(forecast.entries.len(), brute.len());
        for (entry, (award, mass)) in forecast.entries.iter().zip(brute) {
            assert_eq!(entry.key, key(award, 100 * stakes));
            assert_eq!(entry.mass, BigUint::from(mass));
        }
    }
}

#[test]
fn estimated_forecast_keeps_the_exhaustive_marginal_beyond_the_state_cutoff() {
    let exact = ValidatedModel::new(lines(6, 1, Direction::Both, vec![vec![0; 6]])).unwrap();
    let estimated = ValidatedModel::new(lines(6, 3, Direction::Both, vec![vec![0; 6]])).unwrap();
    assert_eq!(
        exact.forecast_admission().exact_method,
        Some(ExactMethod::JointGrids)
    );
    assert_eq!(estimated.forecast_admission().exact_states, 262_144);
    assert_eq!(estimated.forecast_admission().exact_method, None);
    let small = exact.forecast().unwrap();
    let large = estimated.forecast().unwrap();
    assert_eq!(small.expected_rtp.to_string(), "1075/16");
    assert_eq!(large.expected_rtp, small.expected_rtp);
    assert_eq!(large.method, ForecastMethod::Estimated);
    assert_eq!(large.sample_size, Some(100_000));
    assert_eq!(large, estimated.forecast().unwrap());
    assert_eq!(small, exact.search_trial_forecast().unwrap());
}

#[test]
fn sampled_any_pays_rtp_matches_exhaustive_collapsed_grids() {
    let mut config = pair(4, 2, Rules::Any, 100, 0);
    config.symbols.extend((2..16).map(|index| Symbol {
        id: format!("s{index:02}"),
        name: format!("Symbol {index}"),
        art: "a".into(),
        weight: 1,
        tiers: vec![],
    }));
    let model = ValidatedModel::new(config).unwrap();
    let admission = model.forecast_admission();
    assert_eq!(admission.exact_states, 490_314);
    assert_eq!(admission.exact_method, None);

    // The 15 nonpaying IDs are equivalent for this award. Enumerate each
    // mask of A cells and count its assignments of the remaining IDs.
    let winning_grids: u64 = (0u32..256)
        .filter(|mask| mask.count_ones() >= 3)
        .map(|mask| 15u64.pow(8 - mask.count_ones()))
        .sum();
    let forecast = model.forecast().unwrap();
    assert_eq!(forecast.method, ForecastMethod::Estimated);
    assert_eq!(forecast.sample_size, Some(100_000));
    assert_eq!(forecast.denominator, BigUint::from(100_000u32));
    assert_eq!(
        forecast.expected_rtp.numerator() * 16u64.pow(8),
        forecast.expected_rtp.denominator() * (100 * winning_grids),
    );
}

#[test]
fn admission_enforces_the_exact_work_cutoff_separately_from_states() {
    let set_of_paths = |n| {
        (0..n)
            .map(|i| (0..4).map(|column| (i >> (2 * column)) & 3).collect())
            .collect()
    };
    let make = |n| ValidatedModel::new(lines(4, 4, Direction::Both, set_of_paths(n))).unwrap();
    let exact = make(36).forecast_admission();
    let estimated = make(37).forecast_admission();
    assert_eq!(exact.exact_states, 65_536);
    assert_eq!(exact.exact_states, estimated.exact_states);
    assert_eq!(exact.exact_work, 19_922_944);
    assert_eq!(estimated.exact_work, 20_447_232);
    assert_eq!(exact.exact_method, Some(ExactMethod::JointGrids));
    assert_eq!(estimated.exact_method, None);
}

#[test]
fn higher_first_tiers_create_losses_in_the_six_symbol_starter() {
    let vectors = vectors();
    let case = list(&vectors["starters"])
        .iter()
        .find(|case| case["name"] == "any-pays")
        .unwrap();
    let mut config = fixture_model(&case["spec"]["model"]);
    let model = ValidatedModel::new(config.clone()).unwrap();
    assert_eq!(
        model.forecast_admission().exact_method,
        Some(ExactMethod::MultinomialCounts)
    );
    let at_five = &case["plan"]["forecast"];
    assert_eq!(
        text(&at_five["entries"][0]["mass"])
            .parse::<BigUint>()
            .unwrap()
            / BigUint::from(10u32).pow(15),
        BigUint::from(234_657_423_000u64)
    );
    assert_eq!(
        text(&at_five["denominator"]).parse::<BigUint>().unwrap() / BigUint::from(10u32).pow(15),
        BigUint::from(470_184_984_576u64)
    );

    for symbol in &mut config.symbols {
        symbol.tiers[0].count = 3;
    }
    let model = ValidatedModel::new(config.clone()).unwrap();
    let forecast = model.forecast().unwrap();
    assert!(forecast.every_grid_pays);
    assert_eq!(forecast.entries[0].mass, BigUint::default());
    assert_eq!(forecast.support(PayoutKey::ZERO), Support::Impossible);

    // The same proof applies to a forecast too large for multinomial enumeration.
    config.columns = 6;
    config.rows = 5;
    let forecast = ValidatedModel::new(config).unwrap().forecast().unwrap();
    assert_eq!(forecast.method, ForecastMethod::Estimated);
    assert_eq!(forecast.support(PayoutKey::ZERO), Support::Impossible);
    assert!(forecast.every_grid_pays);
}

#[test]
fn unseen_sampled_amounts_remain_available_to_actual_draws() {
    let fixtures = examples();
    let case = example(&fixtures, "sampled-run-with-unseen-key");
    let model = ValidatedModel::new(fixture_model(&case["request"]["body"]["model"])).unwrap();
    let ordinary = model.forecast().unwrap();
    let exact_case = example(&fixtures, "fair-line-forecast");
    let exact = ValidatedModel::new(fixture_model(&exact_case["request"]["body"]["model"]))
        .unwrap()
        .forecast()
        .unwrap();
    assert_eq!(exact.support(key(1, 2)), Support::Impossible);
    assert_forecast(&ordinary, &case["response"]["body"]["plan"]["forecast"]);

    let mut draws = Vec::new();
    model
        .draw_awards(513_575, 2, |seed, award| draws.push((seed, award.key())))
        .unwrap();
    assert_eq!(draws[1], (513_576, key(1, 1)));
    assert_eq!(ordinary.support(draws[1].1), Support::Unseen);
    assert!(ordinary.entry(draws[1].1).is_none());
    assert_eq!(
        model.inspect_seed(draws[1].0).unwrap().award.key(),
        draws[1].1
    );

    let mut rare_loss = lines(6, 3, Direction::Both, vec![vec![0; 6]]);
    rare_loss.symbols[0].weight = 10_000;
    let forecast = ValidatedModel::new(rare_loss).unwrap().forecast().unwrap();
    assert_eq!(forecast.entries[0].mass, BigUint::default());
    assert!(!forecast.every_grid_pays);
    assert_eq!(forecast.support(PayoutKey::ZERO), Support::Unseen);
}

#[test]
fn search_trial_samples_are_pinned_and_ordinary_rechecks_use_their_own_domain() {
    let fixtures = examples();
    let case = example(&fixtures, "sampled-search-recheck");
    let model = ValidatedModel::new(fixture_model(&case["request"]["body"]["model"])).unwrap();
    let proposal = &case["response"]["body"]["trials"][1];
    let weights: Vec<_> = list(&proposal["weights"])
        .iter()
        .map(|symbol| number(&symbol["weight"]) as u32)
        .collect();
    let variant = model.with_weights(&weights).unwrap();
    let trial = variant.search_trial_forecast().unwrap();
    assert_eq!(trial.sample_size, Some(25_000));
    assert_eq!(trial.entry(key(1, 2)).unwrap().mass, BigUint::from(79u32));
    assert_eq!(trial, variant.search_trial_forecast().unwrap());
    let ordinary = variant.forecast().unwrap();
    assert_eq!(ordinary.sample_size, Some(100_000));
    assert_eq!(
        ordinary.entry(key(1, 2)).unwrap().mass,
        BigUint::from(387u32)
    );
    assert_eq!(trial.expected_rtp, ordinary.expected_rtp);
}

#[test]
fn changing_one_weight_keeps_pinned_large_stream_quantiles() {
    let vectors = vectors();
    let config = fixture_model(&vectors["starters"][0]["spec"]["model"]);
    let model = ValidatedModel::new(config).unwrap();
    let variant = model.with_weights(&[11, 10, 10, 10, 10, 10]).unwrap();
    let mut base = [0; 15];
    let mut changed = [0; 15];
    let mut same = 0;
    for seed in 0..100_000 {
        model.sample(Domain::Actual, seed, &mut base).unwrap();
        variant.sample(Domain::Actual, seed, &mut changed).unwrap();
        same += base.iter().zip(changed).filter(|(a, b)| **a == *b).count();
    }
    // Independent Python fixture oracle on domain 0, seeds 0 through 99,999.
    assert_eq!(same, 1_438_586);
}

#[test]
fn actual_seed_range_and_presentation_are_independent_of_budget_and_order() {
    let mut original = lines(3, 1, Direction::Both, vec![vec![0; 3]]);
    original.symbols[0].weight = 3;
    let model = ValidatedModel::new(original.clone()).unwrap();
    original.symbols.reverse();
    original.symbols[0].name = "renamed".into();
    original.symbols[0].art = "new-art".into();
    let rearranged = ValidatedModel::new(original).unwrap();
    assert_eq!(rearranged.symbol_index("a"), Some(0));
    assert_eq!(rearranged.symbol_index("b"), Some(1));
    assert_eq!(rearranged.symbol_index("absent"), None);
    let mut observed = Vec::new();
    model
        .draw_awards(u32::MAX - 2, 3, |seed, award| observed.push((seed, award)))
        .unwrap();
    assert_eq!(observed.last().unwrap().0, u32::MAX);
    for (seed, award) in observed {
        assert_eq!(
            model.inspect_seed(seed).unwrap(),
            rearranged.inspect_seed(seed).unwrap()
        );
        assert_eq!(rearranged.inspect_seed(seed).unwrap().award, award);
    }
    assert_eq!(model.admit(u32::MAX, 2, 1), Err(Error::SeedRangeOverflow));
    assert!(model.admit(u32::MAX, 1, 1).is_ok());
    assert!(model.admit(u32::MAX, 0, 1).is_ok());
    assert_eq!(model.admit(0, 0, 0), Err(Error::EmptyPool));
    assert!(matches!(
        model.admit(0, MAX_BUDGET + 1, 1),
        Err(Error::Limit {
            path: "/budget",
            ..
        })
    ));
    assert!(matches!(
        model.admit(0, 0, MAX_POOL + 1),
        Err(Error::Limit {
            path: "/poolSize",
            ..
        })
    ));
    assert_eq!(
        model.draw_awards(u32::MAX, 2, |_, _| panic!("overflowing range drew a grid")),
        Err(Error::SeedRangeOverflow)
    );
    model
        .draw_awards(u32::MAX, 0, |_, _| panic!("zero budget drew a grid"))
        .unwrap();
    assert_eq!(model.evaluate_grid(&[0, 0, 2]), Err(Error::InvalidGrid));
    assert_eq!(model.evaluate_grid(&[0, 0]), Err(Error::InvalidGrid));
}

#[test]
fn bounded_geometry_can_forecast_even_when_run_budget_would_exceed_work() {
    let paths = (0..64)
        .map(|i| (0..6).map(|column| (i >> (2 * column)) & 3).collect())
        .collect();
    let mut config = lines(6, 6, Direction::Left, paths);
    config.symbols = (0..16)
        .map(|index| Symbol {
            id: format!("s{index:02}"),
            name: format!("Symbol {index}"),
            art: "a".into(),
            weight: 10,
            tiers: vec![Tier {
                count: 3,
                award: 100,
            }],
        })
        .collect();
    let model = ValidatedModel::new(config.clone()).unwrap();
    let forecast = model.forecast_admission();
    assert!(forecast.draw_work < 2_000_000_000);
    assert_eq!(forecast.marginal_work, 3856);
    assert_eq!(forecast.exact_states, u64::MAX);
    assert!(matches!(
        model.admit(0, 500_000, 500_000),
        Err(Error::Limit {
            bound: "draw work units",
            ..
        })
    ));
    assert!(model.admit(0, 0, 500_000).is_ok());

    config.columns = 8;
    config.rows = 4;
    config.rules = Rules::Lines {
        direction: Direction::Right,
        paths: vec![vec![0; 8]],
    };
    assert!(matches!(
        ValidatedModel::new(config),
        Err(Error::Limit {
            bound: "marginal terms",
            required: 7184,
            ..
        })
    ));
}

#[test]
fn malformed_model_fields_fail_at_the_submitted_index() {
    let base = lines(3, 2, Direction::Both, vec![vec![0; 3]]);
    let check = |model, path| {
        assert!(matches!(ValidatedModel::new(model),
            Err(Error::InvalidModel { path: actual, .. }) if actual == path));
    };
    let mut duplicate = base.clone();
    duplicate.symbols.reverse();
    duplicate.symbols[1].id = duplicate.symbols[0].id.clone();
    check(duplicate, "/symbols/1/id");
    let mut duplicate = base.clone();
    duplicate.symbols[1].name = duplicate.symbols[0].name.clone();
    check(duplicate, "/symbols/1/name");
    let mut trimmed = base.clone();
    trimmed.symbols[1].name = " no".into();
    check(trimmed, "/symbols/1/name");
    let mut invalid_art = base.clone();
    invalid_art.symbols[0].art = "https://example.net/a.png".into();
    check(invalid_art, "/symbols/0/art");
    let mut weight = base.clone();
    weight.symbols[1].weight = 0;
    check(weight, "/symbols/1/weight");
    let mut invalid_tier = base.clone();
    invalid_tier.symbols[1].tiers[0].count = 4;
    check(invalid_tier, "/symbols/1/tiers/0/count");
    let mut no_tiers = base.clone();
    no_tiers
        .symbols
        .iter_mut()
        .for_each(|symbol| symbol.tiers.clear());
    check(no_tiers, "/symbols");
    let mut invalid_tier = base.clone();
    invalid_tier.rules = Rules::Any;
    invalid_tier.symbols[1].tiers.push(Tier {
        count: 4,
        award: 100,
    });
    check(invalid_tier, "/symbols/1/tiers/1/award");
    let mut gap = base.clone();
    gap.rules = Rules::Lines {
        direction: Direction::Both,
        paths: vec![vec![0, 0]],
    };
    check(gap, "/rules/paths/0");
    let mut bounds = base.clone();
    bounds.rules = Rules::Lines {
        direction: Direction::Both,
        paths: vec![vec![0, 2, 0]],
    };
    check(bounds, "/rules/paths/0/1");
    let mut duplicate = base.clone();
    duplicate.rules = Rules::Lines {
        direction: Direction::Both,
        paths: vec![vec![0; 3]; 2],
    };
    check(duplicate, "/rules/paths/1");
    let mut empty = base.clone();
    empty.rules = Rules::Lines {
        direction: Direction::Both,
        paths: vec![],
    };
    check(empty, "/rules/paths");
    let mut geometry = base;
    geometry.columns = usize::MAX;
    check(geometry, "/columns");

    let fixtures = examples();
    let case = example(&fixtures, "key-bound-overflow");
    let model = fixture_model(&case["request"]["body"]["model"]);
    assert!(matches!(
        ValidatedModel::new(model),
        Err(Error::Limit {
            bound: "return key slots",
            maximum: 1024,
            ..
        })
    ));
}
