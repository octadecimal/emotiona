use std::{num::NonZeroU64, sync::LazyLock};

use serde_json::{Value, json};

use crate::{Volatility, swaps::Swap, symbols};

use super::*;

static EXAMPLES: LazyLock<Vec<Value>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../../../docs/emotiona/reel-strips/v3/examples.json"
    ))
    .unwrap()
});
pub(super) static VECTORS: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../../../docs/emotiona/reel-strips/v3/vectors.json"
    ))
    .unwrap()
});

fn example(name: &str) -> (&'static Value, &'static Value) {
    let item = EXAMPLES.iter().find(|entry| entry["name"] == name).unwrap();
    (&item["request"]["body"], &item["response"]["body"])
}

pub(super) fn number(value: &Value) -> u64 {
    value.as_u64().unwrap()
}

pub(super) fn string(value: &Value) -> &str {
    value.as_str().unwrap()
}

fn key(value: &Value) -> PayoutKey {
    let (a, b) = string(value).split_once('/').unwrap();
    PayoutKey::new(
        a.parse().unwrap(),
        NonZeroU64::new(b.parse().unwrap()).unwrap(),
    )
}

fn quotas(value: &Value) -> Vec<Quota> {
    value
        .as_array()
        .unwrap()
        .iter()
        .map(|row| Quota {
            key: key(&row["key"]),
            count: number(&row["count"]) as u32,
        })
        .collect()
}

fn model(value: &Value) -> Model {
    let rules = &value["rules"];
    Model {
        columns: number(&value["columns"]) as usize,
        rows: number(&value["rows"]) as usize,
        rules: match string(&rules["mode"]) {
            "any" => Rules::Any,
            "lines" => Rules::Lines {
                direction: match string(&rules["direction"]) {
                    "left" => Direction::Left,
                    "right" => Direction::Right,
                    "both" => Direction::Both,
                    other => panic!("unexpected direction {other}"),
                },
                paths: serde_json::from_value(rules["paths"].clone()).unwrap(),
            },
            other => panic!("unexpected mode {other}"),
        },
        strips: serde_json::from_value(value["strips"].clone()).unwrap(),
        symbols: value["symbols"]
            .as_array()
            .unwrap()
            .iter()
            .map(|value| Symbol {
                id: string(&value["id"]).into(),
                name: string(&value["name"]).into(),
                art: string(&value["art"]).into(),
                tiers: value["tiers"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|tier| Tier {
                        count: number(&tier["count"]) as usize,
                        award: number(&tier["award"]) as u32,
                    })
                    .collect(),
            })
            .collect(),
    }
}

fn inputs(value: &Value) -> (ValidatedModel, RunSpec) {
    let fit_basis = value.get("fitBasis").map(|basis| FitBasis {
        strips: serde_json::from_value(basis["strips"].clone()).unwrap(),
        quota_mode: match string(&basis["quotaMode"]) {
            "fitted" => QuotaMode::Fitted,
            "explicit" => QuotaMode::Explicit,
            other => panic!("unexpected quota mode {other}"),
        },
        quotas: quotas(&basis["quotas"]),
    });
    let spec = RunSpec {
        seed: number(&value["seed"]) as u32,
        budget: number(&value["budget"]) as u32,
        pool_size: number(&value["poolSize"]) as u32,
        rtp_micros: number(&value["rtpMicros"]),
        hit_micros: number(&value["hitMicros"]) as u32,
        volatility: match string(&value["volatility"]) {
            "low" => Volatility::Low,
            "medium" => Volatility::Medium,
            "high" => Volatility::High,
            other => panic!("unexpected volatility {other}"),
        },
        quotas: match string(&value["quotas"]["mode"]) {
            "fitted" => Quotas::Fitted,
            "explicit" => Quotas::Explicit(quotas(&value["quotas"]["counts"])),
            other => panic!("unexpected quota mode {other}"),
        },
        fit_basis,
    };
    (ValidatedModel::new(model(&value["model"])).unwrap(), spec)
}

fn swaps(value: &Value) -> Vec<Swap> {
    value
        .as_array()
        .unwrap()
        .iter()
        .map(|pair| Swap {
            retained_seed: number(&pair["retainedSeed"]) as u32,
            replacement_seed: number(&pair["replacementSeed"]) as u32,
        })
        .collect()
}

fn method(value: ForecastMethod) -> &'static str {
    match value {
        ForecastMethod::Exact => "exact",
        ForecastMethod::Estimated => "estimated",
    }
}

fn fraction(value: &Option<Fraction>) -> Option<String> {
    value.as_ref().map(ToString::to_string)
}

fn forecast_json(forecast: &Forecast) -> Value {
    let entries: Vec<_> = forecast
        .entries
        .iter()
        .map(|entry| {
            json!({
                "key":entry.key.to_string(), "mass":entry.mass.to_string(), "sparse":entry.sparse,
            })
        })
        .collect();
    let unreachable: Vec<_> = forecast
        .unreachable_tiers
        .iter()
        .map(|tier| {
            json!({
                "symbolId":tier.symbol_id, "count":tier.count,
            })
        })
        .collect();
    json!({
        "versions": {"api": API_VERSION, "engine": ENGINE_VERSION, "estimator": forecast.revision, "fitter": FITTER_REVISION},
        "method": method(forecast.method),
        "algorithm": match forecast.algorithm {
            Algorithm::Grouped => "grouped",
            Algorithm::Counts => "counts",
            Algorithm::Sampled => "sampled",
        },
        "sampleSize": forecast.sample_size,
        "denominator": forecast.denominator.to_string(),
        "entries": entries,
        "expectedRtp": forecast.expected_rtp.to_string(),
        "hitRate": forecast.hit_rate.to_string(),
        "multiLineHitRate": fraction(&forecast.multi_line_hit_rate),
        "unreachableTiers": unreachable,
        "everyGridPays": forecast.every_grid_pays,
    })
}

fn metrics_json(metrics: &Metrics) -> Value {
    json!({
        "counts": metrics.counts, "count": metrics.count,
        "payout": metrics.payout.to_string(),
        "rtpPercent": fraction(&metrics.rtp_percent),
        "hitPercent": fraction(&metrics.hit_percent),
        "variance": fraction(&metrics.variance),
    })
}

fn checks_json(checks: Checks) -> Value {
    json!({
        "rtp": checks.rtp, "hitRate": checks.hit_rate, "volatility": checks.volatility,
        "poolSize": checks.pool_size, "quotas": checks.quotas,
    })
}

fn plan_json(plan: &Plan) -> Value {
    let quotas: Vec<_> = plan
        .quotas
        .iter()
        .map(|row| json!({ "key": row.key.to_string(), "count":row.count }))
        .collect();
    json!({
        "forecast": forecast_json(&plan.forecast), "quotas": quotas,
        "targetVariance": plan.target_variance.to_string(),
        "keepPercent": fraction(&plan.keep_percent),
        "estimatedDraws": plan.estimated_draws.to_string(),
        "limitingKey": plan.limiting_key.to_string(),
        "projected": metrics_json(&plan.projected),
        "fitResidual": plan.fit_residual.to_string(),
        "projectedResidual": plan.projected_residual.to_string(),
        "coincident": plan.coincident,
        "fitExhausted": plan.fit_exhausted,
        "projectedChecks": checks_json(plan.projected_checks),
    })
}

fn detail_json(detail: &Detail) -> Value {
    let awards: Vec<_> = detail
        .wins
        .iter()
        .map(|win| {
            let mut fields = json!({
                "symbolId": win.symbol_id, "count": win.count, "award": win.tier.award,
                "tierCount": win.tier.count, "cells": win.cells,
            });
            if let WinningRule::Line { path, edge } = win.rule {
                fields["path"] = json!(path);
                fields["edge"] = json!(match edge {
                    Edge::Left => "left",
                    Edge::Right => "right",
                });
            }
            fields
        })
        .collect();
    json!({
        "seed": detail.seed, "stops": detail.stops, "cells": detail.cells,
        "awards": awards, "stakes": detail.award.stakes(), "key": detail.award.key().to_string(),
    })
}

fn supply_json(supply: &Supply) -> Value {
    let entries: Vec<_> = supply
        .entries
        .iter()
        .map(|row| {
            json!({
                "key": row.key.to_string(),
                "mass": row.mass.to_string(),
                "support": match row.support {
                    Support::Supported { .. } if supply.method == ForecastMethod::Exact => "exact",
                    Support::Supported { sparse: true } => "sparse",
                    Support::Supported { sparse: false } => "observed",
                    Support::Unseen => "unseen",
                    Support::Impossible => "impossible",
                },
            })
        })
        .collect();
    json!({
        "method": method(supply.method), "sampleSize": supply.sample_size,
        "denominator": supply.denominator.to_string(), "supply": entries,
        "limitingKey": supply.limiting_key.map(|key| key.to_string()),
        "limitingRatio": fraction(&supply.limiting_ratio),
        "estimatedDraws": supply.estimated_draws.as_ref().map(ToString::to_string),
        "estimatedFill": supply.estimated_fill,
    })
}

fn packed(bytes: impl IntoIterator<Item = u8>) -> String {
    let bytes: Vec<_> = bytes.into_iter().collect();
    let alphabet = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut result = String::new();
    for chunk in bytes.chunks(3) {
        let a = chunk[0];
        let b = chunk.get(1).copied().unwrap_or(0);
        let c = chunk.get(2).copied().unwrap_or(0);
        result.push(char::from(alphabet[usize::from(a >> 2)]));
        result.push(char::from(alphabet[usize::from((a & 3) << 4 | b >> 4)]));
        result.push(if chunk.len() > 1 {
            char::from(alphabet[usize::from((b & 15) << 2 | c >> 6)])
        } else {
            '='
        });
        result.push(if chunk.len() > 2 {
            char::from(alphabet[usize::from(c & 63)])
        } else {
            '='
        });
    }
    result
}

fn run_json(run: &Run) -> Value {
    json!({
        "plan": plan_json(&run.plan),
        "keys": run.keys.iter().map(ToString::to_string).collect::<Vec<_>>(),
        "drawKeys": packed(run.draw_keys.iter().flat_map(|key| key.to_be_bytes())),
        "shuffledSeeds": packed(run.shuffled_seeds.iter().flat_map(|seed| seed.to_be_bytes())),
        "keyFillAt": run.key_fill_at,
        "lastFillAt": run.last_fill_at,
        "candidates": metrics_json(&run.candidates),
        "retained": metrics_json(&run.retained),
        "checks": checks_json(run.checks),
    })
}

#[test]
fn whole_grid_forecasts_match_the_independent_joint_and_marginal_fixtures() {
    for name in [
        "lines-aabb",
        "lines-abab",
        "any-aabb",
        "any-abab",
        "unreachable-and-all-losing",
        "sampled-sparse",
        "sampled-unseen",
        "sampled-any-exact-marginal",
        "wide-exact-2-to-64",
    ] {
        let (request, expected) = example(name);
        let model = ValidatedModel::new(model(&request["model"])).unwrap();
        assert_eq!(
            forecast_json(&model.forecast().unwrap()),
            *expected,
            "{name}"
        );
    }
}

#[test]
fn plans_and_runs_match_the_independent_compact_trace_and_metrics() {
    for name in ["starter-plan", "frozen-variance-original-fit"] {
        let (request, expected) = example(name);
        let (model, spec) = inputs(request);
        assert_eq!(plan_json(&model.plan(&spec).unwrap()), *expected, "{name}");
    }
    for name in [
        "starter-shortfall",
        "starter-recovery",
        "starter-zero-budget",
        "starter-later-discards",
        "all-losing-max-seed",
        "sampled-run-new-key",
        "arrangement-chained-run",
    ] {
        let (request, expected) = example(name);
        let (model, spec) = inputs(request);
        let actual = model.run(&spec).unwrap();
        assert_eq!(run_json(&actual), *expected, "{name}");
        assert_eq!(actual.plan, model.plan(&spec).unwrap(), "{name}");
    }
}

#[test]
fn authoritative_detail_matches_wrapping_and_edge_contest_fixtures() {
    for vector in VECTORS["grids"].as_array().unwrap() {
        let name = string(&vector["example"]);
        let (request, _) = example(name);
        let (model, spec) = inputs(&request["spec"]);
        let detail = model
            .inspect_draw(&spec, number(&request["seed"]) as u32)
            .unwrap();
        assert_eq!(detail_json(&detail), vector["detail"], "{name}");
    }
    let (request, expected) = example("out-of-range-detail");
    let (model, spec) = inputs(&request["spec"]);
    let error = model
        .inspect_draw(&spec, number(&request["seed"]) as u32)
        .unwrap_err();
    assert_eq!(error.code(), string(&expected["error"]["code"]));
    assert_eq!(error.path().unwrap(), string(&expected["error"]["path"]));
}

#[test]
fn ordered_edits_retain_playback_and_report_the_first_invalid_pair() {
    for name in [
        "starter-verified-swap",
        "ordered-swaps",
        "undo-all-swaps",
        "reversed-swaps",
        "late-invalid-swap",
    ] {
        let (request, expected) = example(name);
        let (model, spec) = inputs(&request["spec"]);
        let run = model.run(&spec).unwrap();
        let before = run.shuffled_seeds.clone();
        let edits = swaps(&request["swaps"]);
        let actual = edited_order(&spec, &run, &edits);
        if let Some(error) = expected.get("error") {
            let index = string(&error["path"])
                .strip_prefix("/swaps/")
                .unwrap()
                .parse()
                .unwrap();
            assert_eq!(actual, Err(SwapError::InvalidPair { index }), "{name}");
        } else {
            assert_eq!(
                packed(actual.unwrap().iter().flat_map(|seed| seed.to_be_bytes())),
                expected["shuffledSeeds"],
                "{name}"
            );
            assert_eq!(
                model.run_fingerprint(&spec, &run, &edits),
                expected["fingerprint"],
                "{name}"
            );
        }
        assert_eq!(run.shuffled_seeds, before, "{name}");
        assert_eq!(
            edited_order(
                &spec,
                &run,
                &vec![
                    Swap {
                        retained_seed: 0,
                        replacement_seed: 1
                    };
                    MAX_EDITS + 1
                ]
            ),
            Err(SwapError::Limit)
        );
    }
}

#[test]
fn revalidates_original_fits_and_distinguishes_impossible_unseen_and_limits() {
    for name in [
        "quota-exact-impossible",
        "quota-sampled-unseen",
        "all-losing-positive-target",
        "sampled-positive-target",
        "seed-range-overflow",
        "frozen-count-tamper",
        "frozen-original-fitted-quota-tamper",
        "unfrozen-variance-refit-fails",
    ] {
        let (request, expected) = example(name);
        let (model, spec) = inputs(request);
        let error = model.plan(&spec).unwrap_err();
        assert_eq!(error.code(), expected["error"]["code"], "{name}");
        assert_eq!(error.path().unwrap(), expected["error"]["path"], "{name}");
        if let RunError::Planning(symbols::RunError::UnsuppliedQuota { key, support }) = error {
            assert_eq!(key.to_string(), expected["error"]["key"], "{name}");
            assert_eq!(
                if support == Support::Unseen {
                    "unseen"
                } else {
                    "impossible"
                },
                expected["error"]["support"],
                "{name}"
            );
        }
    }
    for name in [
        "key-cap-overflow",
        "stop-cap-overflow",
        "invalid-symbol-reference",
        "invalid-symbol-order",
    ] {
        let (request, expected) = example(name);
        let error = ValidatedModel::new(model(&request["model"])).unwrap_err();
        assert_eq!(error.code(), expected["error"]["code"], "{name}");
        assert_eq!(
            format!("/model{}", error.path().unwrap()),
            expected["error"]["path"],
            "{name}"
        );
    }
}

#[test]
fn shared_arrangement_trials_and_ordinary_rechecks_preserve_the_first_basis() {
    let mut first_basis = None;
    for (name, selected_index) in [("arrangement-first", 6), ("arrangement-chain", 2)] {
        let (request, expected) = example(name);
        let (source, spec) = inputs(&request["spec"]);
        source.admit_search(&spec).unwrap();
        let plan = source.plan(&spec).unwrap();
        let trial_stops = source.trial_stops().unwrap();
        let selected = &expected["selected"];
        assert_eq!(selected["index"], selected_index);
        let (candidate, expected_spec) = inputs(&selected["spec"]);
        let frozen = source.freeze(&spec, &plan);
        assert_eq!(frozen, expected_spec, "{name}");
        let basis = first_basis.get_or_insert_with(|| frozen.fit_basis.clone());
        assert_eq!(frozen.fit_basis, *basis, "{name}");
        let finalist = &expected["trials"][selected_index];
        let swap = &finalist["swap"];
        let mut strips = source.model().strips.clone();
        strips[number(&swap["reel"]) as usize]
            .swap(number(&swap["from"]) as usize, number(&swap["to"]) as usize);
        let rearranged = source.rearranged(strips).unwrap();
        assert_eq!(rearranged.model(), candidate.model(), "{name}");
        assert_eq!(
            supply_json(
                &source
                    .trial_supply(&trial_stops, &plan.quotas, spec.budget)
                    .unwrap()
            ),
            expected["trials"][0]["estimate"],
            "{name}"
        );
        assert_eq!(
            supply_json(
                &candidate
                    .trial_supply(&trial_stops, &plan.quotas, spec.budget)
                    .unwrap()
            ),
            finalist["estimate"],
            "{name}"
        );
        assert_eq!(
            supply_json(&supply(&plan.forecast, &plan.quotas, spec.budget).unwrap()),
            expected["source"]["estimate"],
            "{name}"
        );
        let current = candidate.plan(&frozen).unwrap();
        let ordinary = &expected["finalists"][0];
        assert_eq!(
            forecast_json(&current.forecast),
            ordinary["forecast"],
            "{name}"
        );
        assert_eq!(
            supply_json(&supply(&current.forecast, &current.quotas, spec.budget).unwrap()),
            ordinary["estimate"],
            "{name}"
        );
        assert_eq!(current.target_variance, plan.target_variance, "{name}");
    }

    let (request, expected) = example("search-missing-trial-support");
    let (source, spec) = inputs(&request["spec"]);
    let trial_stops = source.trial_stops().unwrap();
    let plan = source.plan(&spec).unwrap();
    let missing = expected["trials"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["estimate"]["limitingKey"].is_null())
        .unwrap();
    let swap = &missing["swap"];
    let mut strips = source.model().strips.clone();
    strips[number(&swap["reel"]) as usize]
        .swap(number(&swap["from"]) as usize, number(&swap["to"]) as usize);
    let candidate = source.rearranged(strips).unwrap();
    assert_eq!(
        supply_json(
            &candidate
                .trial_supply(&trial_stops, &plan.quotas, spec.budget)
                .unwrap()
        ),
        missing["estimate"]
    );
}

#[test]
fn canonical_bytes_and_hashes_match_the_independent_vectors() {
    for vector in VECTORS["canonical"].as_array().unwrap() {
        let name = string(&vector["example"]);
        let (request, expected) = example(name);
        let (model, spec) = inputs(&request["spec"]);
        let run = model.run(&spec).unwrap();
        let edits = swaps(&request["swaps"]);
        assert_eq!(
            model.run_fingerprint(&spec, &run, &edits),
            vector["fingerprint"],
            "{name}"
        );
        assert_eq!(
            model.forecast_fingerprint(),
            vector["forecastHash"],
            "{name}"
        );
        assert_eq!(
            hex(model.forecast_bytes().as_bytes()),
            vector["forecastBytesHex"],
            "{name}"
        );
        assert_eq!(
            hex(model.run_bytes(&spec, &run.plan.quotas, &edits).as_bytes()),
            vector["runBytesHex"],
            "{name}"
        );
        assert_eq!(expected["fingerprint"], vector["fingerprint"], "{name}");
    }
    let (recovery, _) = example("export-starter-recovery");
    let (relabeled, _) = example("export-relabeled-starter");
    let (a, spec_a) = inputs(&recovery["spec"]);
    let (b, spec_b) = inputs(&relabeled["spec"]);
    assert_ne!(a.model().symbols, b.model().symbols);
    assert_eq!(a.forecast_fingerprint(), b.forecast_fingerprint());
    assert_eq!(
        a.run_fingerprint(&spec_a, &a.run(&spec_a).unwrap(), &[]),
        b.run_fingerprint(&spec_b, &b.run(&spec_b).unwrap(), &[]),
    );
}

pub(super) fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    bytes.iter().fold(String::new(), |mut encoded, byte| {
        write!(encoded, "{byte:02x}").unwrap();
        encoded
    })
}

#[test]
fn measured_wire_limits_are_inclusive() {
    for (document, limit) in [
        (WireDocument::Request, 65_536),
        (WireDocument::Response, 8_388_608),
        (WireDocument::Export, 16_777_216),
        (WireDocument::ReplayRequest, 16_777_216),
    ] {
        assert_eq!(document.max_bytes(), limit);
        assert_eq!(document.check_bytes(limit), Ok(()));
        let error = document.check_bytes(limit + 1).unwrap_err();
        assert_eq!(error.document, document);
    }
}

#[test]
fn an_all_winning_sample_leaves_loss_support_unseen() {
    let (request, _) = example("sampled-any-exact-marginal");
    let mut always = model(&request["model"]);
    always.strips[0].fill(0);
    for strip in &mut always.strips[1..] {
        *strip = (1..16).flat_map(|symbol| [0, symbol]).collect();
    }
    let model = ValidatedModel::new(always).unwrap();
    let forecast = model.forecast().unwrap();
    assert_eq!(forecast.algorithm, Algorithm::Sampled);
    assert_eq!(forecast.hit_rate.to_string(), "100/1");
    assert!(!forecast.every_grid_pays);
    assert_eq!(forecast.support(PayoutKey::ZERO), Support::Unseen);
}

#[test]
fn a_rare_exact_key_keeps_draw_estimates_wider_than_u64() {
    let (request, _) = example("starter-recovery");
    let (_, mut spec) = inputs(request);
    spec.pool_size = 2;
    spec.hit_micros = 100_000_000;
    spec.budget = 0;
    let mut strip = vec![1; 256];
    strip[0] = 0;
    let model = ValidatedModel::new(Model {
        columns: 8,
        rows: 1,
        symbols: vec![
            Symbol {
                id: "A".into(),
                name: "A".into(),
                art: "cherry".into(),
                tiers: vec![Tier {
                    count: 8,
                    award: 100,
                }],
            },
            Symbol {
                id: "B".into(),
                name: "B".into(),
                art: "lemon".into(),
                tiers: Vec::new(),
            },
        ],
        rules: Rules::Lines {
            direction: Direction::Left,
            paths: vec![vec![0; 8]],
        },
        strips: vec![strip; 8],
    })
    .unwrap();
    let plan = model.plan(&spec).unwrap();
    assert_eq!(
        plan.forecast.denominator.to_string(),
        "18446744073709551616"
    );
    assert_eq!(plan.estimated_draws.to_string(), "36893488147419103232");
    let estimate = supply(&plan.forecast, &plan.quotas, spec.budget).unwrap();
    assert_eq!(estimate.estimated_draws, Some(plan.estimated_draws));
    assert_eq!(estimate.estimated_fill, 0);
    let empty = supply(&plan.forecast, &[], 100).unwrap();
    assert_eq!(empty.limiting_ratio, None);
    assert_eq!(empty.estimated_draws, None);
    assert_eq!(empty.estimated_fill, 0);
}

#[test]
fn admission_reserves_distinct_compare_legs_and_refuses_excessive_work() {
    let (request, _) = example("starter-recovery");
    let (small, mut spec) = inputs(request);
    let mut heavy = small.model().clone();
    heavy.columns = 8;
    heavy.rows = 5;
    heavy.strips = vec![vec![0; 5]; 8];
    heavy.rules = Rules::Lines {
        direction: Direction::Both,
        paths: (0..64)
            .map(|index| {
                (0..8)
                    .map(|column| index / 5usize.pow(column) % 5)
                    .collect()
            })
            .collect(),
    };
    let heavy = ValidatedModel::new(heavy).unwrap();
    let mut heavy_spec = spec.clone();
    heavy_spec.budget = 110_000;
    let combined = admit_comparison((&heavy, &heavy_spec), (&small, &spec)).unwrap();
    assert!(combined.reserved_work > heavy.admit_run(&heavy_spec).unwrap().reserved_work);
    spec.budget = heavy_spec.budget;
    let error = admit_comparison((&heavy, &heavy_spec), (&heavy, &spec)).unwrap_err();
    assert_eq!(error.code(), "model_limit");
    assert_eq!(error.path(), Some(""));
    heavy_spec.budget = symbols::MAX_BUDGET;
    assert_eq!(
        heavy.admit_run(&heavy_spec).unwrap_err().code(),
        "model_limit"
    );
    spec.budget = spec.pool_size - 1;
    assert_eq!(
        small.admit_search(&spec).unwrap_err().code(),
        "budget_below_pool"
    );
}

#[test]
fn exact_tier_proof_accounts_for_edge_contests_and_superseded_thresholds() {
    let (request, _) = example("both-longer-win");
    let mut input = model(&request["spec"]["model"]);
    input.symbols[0].tiers.push(Tier {
        count: 4,
        award: 100,
    });
    let model = ValidatedModel::new(input.clone()).unwrap();
    let both = model.forecast().unwrap();
    assert_eq!(both.expected_rtp.to_string(), "100/1");
    assert_eq!(
        both.unreachable_tiers,
        [
            UnreachableTier {
                symbol_id: "A".into(),
                count: 3
            },
            UnreachableTier {
                symbol_id: "B".into(),
                count: 3
            },
        ]
    );
    if let Rules::Lines { direction, .. } = &mut input.rules {
        *direction = Direction::Right;
    }
    let right = ValidatedModel::new(input).unwrap().forecast().unwrap();
    assert_eq!(right.expected_rtp.to_string(), "200/1");
    assert_eq!(
        right.unreachable_tiers,
        [
            UnreachableTier {
                symbol_id: "A".into(),
                count: 3
            },
            UnreachableTier {
                symbol_id: "A".into(),
                count: 4
            },
        ]
    );
}

#[test]
fn exact_forecasts_match_raw_stop_products_with_unequal_reels_and_path_offsets() {
    use std::collections::BTreeMap;

    let strips = vec![
        vec![0, 1, 0],
        vec![0, 0, 1, 2],
        vec![1, 1, 0, 2, 1],
        vec![1, 0],
        vec![2, 1, 1],
        vec![0, 1, 0, 2],
        vec![0, 1],
    ];
    let paths = vec![vec![0, 1, 0, 0, 1, 1, 0], vec![1, 1, 0, 1, 0, 1, 1]];
    let symbols = [("A", 100), ("B", 200), ("C", 300)].map(|(id, award)| Symbol {
        id: id.into(),
        name: id.into(),
        art: "cherry".into(),
        tiers: vec![
            Tier { count: 3, award },
            Tier {
                count: 4,
                award: award + 50,
            },
        ],
    });
    let denominator = strips.iter().map(Vec::len).product::<usize>();
    for direction in [
        Some(Direction::Left),
        Some(Direction::Right),
        Some(Direction::Both),
        None,
    ] {
        let model = ValidatedModel::new(Model {
            columns: strips.len(),
            rows: 2,
            symbols: symbols.to_vec(),
            rules: direction.map_or(Rules::Any, |direction| Rules::Lines {
                direction,
                paths: paths.clone(),
            }),
            strips: strips.clone(),
        })
        .unwrap();
        let stakes = if direction.is_some() { paths.len() } else { 1 };
        let mut moment = 0u64;
        let mut multiple = 0;
        let mut mass = BTreeMap::from([(PayoutKey::ZERO, 0u64)]);
        let award = |symbol: u8, count: usize| {
            let tiers = &symbols[usize::from(symbol)].tiers;
            tiers
                .iter()
                .filter(|tier| tier.count <= count)
                .map(|tier| tier.award)
                .max()
                .unwrap_or(0)
        };

        for mut tuple in 0..denominator {
            let grid: Vec<_> = strips
                .iter()
                .map(|strip| {
                    let stop = tuple % strip.len();
                    tuple /= strip.len();
                    [strip[stop], strip[(stop + 1) % strip.len()]]
                })
                .collect();
            let total = if let Some(direction) = direction {
                let mut wins = 0;
                let total = paths
                    .iter()
                    .map(|path| {
                        let symbols: Vec<_> = path
                            .iter()
                            .enumerate()
                            .map(|(column, &row)| grid[column][row])
                            .collect();
                        let first = symbols[0];
                        let last = *symbols.last().unwrap();
                        let prefix = symbols
                            .iter()
                            .take_while(|&&symbol| symbol == first)
                            .count();
                        let suffix = symbols
                            .iter()
                            .rev()
                            .take_while(|&&symbol| symbol == last)
                            .count();
                        let left = award(first, prefix);
                        let right = award(last, suffix);
                        let paid = match direction {
                            Direction::Left => left,
                            Direction::Right => right,
                            Direction::Both => [(prefix, left), (suffix, right)]
                                .into_iter()
                                .filter(|&(_, amount)| amount > 0)
                                .max()
                                .map_or(0, |(_, amount)| amount),
                        };
                        wins += usize::from(paid > 0);
                        u64::from(paid)
                    })
                    .sum::<u64>();
                multiple += u64::from(wins > 1);
                total
            } else {
                (0..symbols.len() as u8)
                    .map(|symbol| {
                        u64::from(award(
                            symbol,
                            grid.iter()
                                .flatten()
                                .filter(|&&current| current == symbol)
                                .count(),
                        ))
                    })
                    .sum()
            };
            moment += total;
            let payout = PayoutKey::new(total, NonZeroU64::new(100 * stakes as u64).unwrap());
            *mass.entry(payout).or_default() += 1;
        }
        let forecast = model.forecast().unwrap();
        assert_eq!(forecast.method, ForecastMethod::Exact, "{direction:?}");
        let actual: BTreeMap<_, _> = forecast
            .entries
            .iter()
            .map(|entry| (entry.key, u64::try_from(&entry.mass).unwrap()))
            .collect();
        assert_eq!(actual, mass, "{direction:?}");
        let expected = PayoutKey::new(
            moment,
            NonZeroU64::new((denominator * stakes) as u64).unwrap(),
        );
        assert_eq!(
            forecast.expected_rtp.to_string(),
            expected.to_string(),
            "{direction:?}"
        );
        if direction.is_some() {
            let expected =
                PayoutKey::new(100 * multiple, NonZeroU64::new(denominator as u64).unwrap());
            assert_eq!(
                forecast.multi_line_hit_rate.unwrap().to_string(),
                expected.to_string(),
                "{direction:?}"
            );
        } else {
            assert_eq!(forecast.multi_line_hit_rate, None);
        }
    }
}

#[test]
fn accepts_inclusive_key_pool_and_draw_limits_before_allocating_a_trace() {
    let (request, _) = example("wide-exact-2-to-64");
    let model = ValidatedModel::new(model(&request["model"])).unwrap();
    let (request, _) = example("starter-recovery");
    let (_, mut spec) = inputs(request);
    spec.budget = 500_000;
    spec.pool_size = 500_000;
    let admission = model.admit_run(&spec).unwrap();
    assert_eq!(admission.key_slots, 1_024);
    assert_eq!(admission.denominator, 1u128 << 64);
    spec.budget += 1;
    assert_eq!(model.admit_run(&spec).unwrap_err().path(), Some("/budget"));
    spec.budget -= 1;
    spec.pool_size += 1;
    assert_eq!(
        model.admit_run(&spec).unwrap_err().path(),
        Some("/poolSize")
    );
}
