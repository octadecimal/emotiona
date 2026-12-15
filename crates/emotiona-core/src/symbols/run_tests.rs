use super::*;

fn fixture_key(value: &Value) -> PayoutKey {
    let (numerator, denominator) = text(value).split_once('/').unwrap();
    key(numerator.parse().unwrap(), denominator.parse().unwrap())
}

fn fixture_quota(value: &Value) -> Quota {
    Quota {
        key: fixture_key(&value["key"]),
        count: number(&value["count"]) as u32,
    }
}

fn fixture_spec(value: &Value) -> RunSpec {
    let quotas = match text(&value["quotas"]["mode"]) {
        "fitted" => Quotas::Fitted,
        "explicit" => Quotas::Explicit(
            list(&value["quotas"]["counts"])
                .iter()
                .map(fixture_quota)
                .collect(),
        ),
        other => panic!("unknown quota mode {other}"),
    };
    let volatility = match text(&value["volatility"]) {
        "low" => crate::Volatility::Low,
        "medium" => crate::Volatility::Medium,
        "high" => crate::Volatility::High,
        other => panic!("unknown volatility {other}"),
    };
    RunSpec {
        seed: number(&value["seed"]) as u32,
        budget: number(&value["budget"]) as u32,
        pool_size: number(&value["poolSize"]) as u32,
        rtp_micros: number(&value["rtpMicros"]),
        hit_micros: number(&value["hitMicros"]) as u32,
        volatility,
        quotas,
    }
}

fn comparison_fixture_run(name: &str) -> Run {
    let fixtures = examples();
    let value = &example(&fixtures, name)["request"]["body"];
    ValidatedModel::new(fixture_model(&value["model"]))
        .unwrap()
        .run(&fixture_spec(value))
        .unwrap()
}

#[test]
fn comparison_aligns_permuted_keys_and_their_counts() {
    let normal = comparison_fixture_run("complete-with-later-discards");
    let mut permuted = normal.clone();
    permuted.keys.swap(0, 2);
    permuted.candidates.counts.swap(0, 2);
    permuted.retained.counts.swap(0, 2);
    permuted.key_fill_at.swap(0, 2);
    permuted.plan.quotas.reverse();
    for index in &mut permuted.draw_keys {
        *index = 2 - *index;
    }

    let result = super::super::compare(normal.into(), permuted.into());
    let keys: Vec<_> = result.keys.iter().map(ToString::to_string).collect();
    assert_eq!(keys, ["0/1", "1/1", "3/1"]);
    assert_eq!(result.active.candidates.counts, [30, 1, 5]);
    assert_eq!(result.baseline.candidates, result.active.candidates);
    assert_eq!(result.baseline.retained, result.active.retained);
    assert_eq!(result.baseline.quotas, [Some(2), Some(1), Some(1)]);
    assert_eq!(result.baseline.last_fill_at, Some(30));
    assert_eq!(result.candidate_rtp_delta.unwrap().to_string(), "0/1");
    assert_eq!(result.shared_seeds, 4);
}

#[test]
fn comparison_preserves_an_observed_unseen_return_and_an_explicit_zero_quota() {
    let sampled = comparison_fixture_run("sampled-run-with-unseen-key");
    let empty = comparison_fixture_run("empty-run");
    let result = super::super::compare(sampled.into(), empty.into());

    let keys: Vec<_> = result.keys.iter().map(ToString::to_string).collect();
    assert_eq!(keys, ["0/1", "1/2", "1/1", "3/1"]);
    assert_eq!(result.active.method, ForecastMethod::Estimated);
    assert_eq!(result.active.quotas, [Some(1), Some(0), None, None]);
    assert_eq!(result.active.candidates.counts, [2, 0, 1, 0]);
    assert_eq!(result.active.deficits, [0, 0, 0, 0]);
    assert_eq!(result.baseline.quotas, [Some(2), None, Some(1), Some(1)]);
    assert_eq!(result.baseline.candidates.counts, [0, 0, 0, 0]);
    assert_eq!(result.baseline.deficits, [2, 0, 1, 1]);
}

fn maybe_fraction(value: Option<&Fraction>) -> Value {
    value.map_or(Value::Null, |rate| json!(rate.to_string()))
}

fn assert_metrics(actual: &Metrics, expected: &Value) {
    assert_eq!(
        &json!({
            "counts": actual.counts,
            "count": actual.count,
            "payout": actual.payout.to_string(),
            "rtpPercent": maybe_fraction(actual.rtp_percent.as_ref()),
            "hitPercent": maybe_fraction(actual.hit_percent.as_ref()),
            "variance": maybe_fraction(actual.variance.as_ref()),
        }),
        expected
    );
}

fn assert_checks(actual: Checks, expected: &Value) {
    assert_eq!(
        &json!({
            "rtp": actual.rtp,
            "hitRate": actual.hit_rate,
            "volatility": actual.volatility,
            "poolSize": actual.pool_size,
            "quotas": actual.quotas,
        }),
        expected
    );
}

fn assert_plan(actual: &Plan, expected: &Value) {
    assert_forecast(&actual.forecast, &expected["forecast"]);
    assert_metrics(&actual.projected, &expected["projected"]);
    assert_checks(actual.projected_checks, &expected["projectedChecks"]);
    for (field, value) in [
        ("targetVariance", json!(actual.target_variance.to_string())),
        ("keepPercent", maybe_fraction(actual.keep_percent.as_ref())),
        ("estimatedDraws", json!(actual.estimated_draws.to_string())),
        ("limitingKey", json!(actual.limiting_key.to_string())),
        ("fitResidual", json!(actual.fit_residual.to_string())),
        (
            "projectedResidual",
            json!(actual.projected_residual.to_string()),
        ),
        ("coincident", json!(actual.coincident)),
        ("fitExhausted", json!(actual.fit_exhausted)),
    ] {
        assert_eq!(value, expected[field], "{field}");
    }
    let quotas: Vec<_> = list(&expected["quotas"])
        .iter()
        .map(fixture_quota)
        .collect();
    assert_eq!(actual.quotas, quotas);
}

fn decode_fixture_array(value: &Value) -> Vec<u8> {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    text(value)
        .as_bytes()
        .chunks_exact(4)
        .flat_map(|chunk| {
            let mut encoded = 0u32;
            let mut padding = 0;
            for &byte in chunk {
                encoded <<= 6;
                if byte == b'=' {
                    padding += 1;
                } else {
                    encoded |= ALPHABET.iter().position(|&symbol| symbol == byte).unwrap() as u32;
                }
            }
            encoded.to_be_bytes().into_iter().skip(1).take(3 - padding)
        })
        .collect()
}

#[test]
fn ordinary_plan_fixtures_match_every_field() {
    let fixtures = examples();
    for name in [
        "fair-line-plan",
        "large-exact-supply-estimate",
        "ten-seed-fit-low",
        "ten-seed-fit-medium",
        "ten-seed-fit-high",
        "zero-quota-explicit-selection",
    ] {
        let fixture = example(&fixtures, name);
        let value = &fixture["request"]["body"];
        let model = ValidatedModel::new(fixture_model(&value["model"])).unwrap();
        let plan = model
            .plan(&fixture_spec(value))
            .unwrap_or_else(|error| panic!("{name}: {error}"));
        assert_plan(&plan, &fixture["response"]["body"]);
    }
}

#[test]
fn ordinary_run_fixtures_match_every_field_and_inspected_draw() {
    let fixtures = examples();
    for name in [
        "complete-with-later-discards",
        "short-run",
        "empty-run",
        "sampled-run-with-unseen-key",
    ] {
        let fixture = example(&fixtures, name);
        let value = &fixture["request"]["body"];
        let model = ValidatedModel::new(fixture_model(&value["model"])).unwrap();
        let spec = fixture_spec(value);
        let expected = &fixture["response"]["body"];
        let run = model
            .run(&spec)
            .unwrap_or_else(|error| panic!("{name}: {error}"));
        assert_plan(&run.plan, &expected["plan"]);
        assert_eq!(run.plan, model.plan(&spec).unwrap());
        assert_eq!(
            run.keys,
            list(&expected["keys"])
                .iter()
                .map(fixture_key)
                .collect::<Vec<_>>()
        );
        assert_eq!(
            run.draw_keys
                .iter()
                .flat_map(|index| index.to_be_bytes())
                .collect::<Vec<_>>(),
            decode_fixture_array(&expected["drawKeys"])
        );
        assert_eq!(
            run.shuffled_seeds
                .iter()
                .flat_map(|seed| seed.to_be_bytes())
                .collect::<Vec<_>>(),
            decode_fixture_array(&expected["shuffledSeeds"])
        );
        assert_eq!(json!(run.key_fill_at), expected["keyFillAt"]);
        assert_eq!(json!(run.last_fill_at), expected["lastFillAt"]);
        assert_metrics(&run.candidates, &expected["candidates"]);
        assert_metrics(&run.retained, &expected["retained"]);
        assert_checks(run.checks, &expected["checks"]);

        for (offset, &index) in run.draw_keys.iter().enumerate() {
            let detail = model.inspect_seed(spec.seed + offset as u32).unwrap();
            assert_eq!(detail.award.key(), run.keys[usize::from(index)]);
        }
        assert_eq!(run, model.run(&spec).unwrap(), "repeat of {name}");
    }
}

#[test]
fn starter_plans_and_run_fills_match_v2_witnesses() {
    for case in list(&vectors()["starters"]) {
        let value = &case["spec"];
        let model = ValidatedModel::new(fixture_model(&value["model"])).unwrap();
        let spec = fixture_spec(value);
        let run = model.run(&spec).unwrap();
        assert_plan(&run.plan, &case["plan"]);
        assert_eq!(run.draw_keys.len(), spec.budget as usize);
        assert_eq!(run.shuffled_seeds.len(), spec.pool_size as usize);
        assert!(run.checks.all_pass());
        let fills: &[u32] = match text(&case["name"]) {
            "lines-classic" => &[168_515, 482_778],
            "any-pays" => &[140_067, 38_381, 131_295],
            other => panic!("unknown starter {other}"),
        };
        for (witness, &fill) in list(&case["witness"]).iter().zip(fills) {
            let quota = fixture_quota(witness);
            let index = run.keys.binary_search(&quota.key).unwrap();
            assert_eq!(run.key_fill_at[index], Some(fill));
            assert_eq!(run.retained.counts[index], quota.count);
        }
        assert_eq!(run.last_fill_at, fills.iter().copied().max());
    }
}

#[test]
fn ordinary_spec_errors_match_v2_recovery_fields() {
    let fixtures = examples();
    for name in [
        "seed-range-overflow",
        "empty-pool",
        "quota-total-mismatch",
        "quota-exact-impossible",
        "quota-sampled-unseen",
        "targets-exact-infeasible",
        "targets-beyond-sampled-support",
    ] {
        let case = example(&fixtures, name);
        let input = &case["request"]["body"];
        let model = ValidatedModel::new(fixture_model(&input["model"])).unwrap();
        let error = model.plan(&fixture_spec(input)).unwrap_err();
        let expected = &case["response"]["body"]["error"];
        assert_eq!(error.code(), text(&expected["code"]), "{name}: {error}");
        assert_eq!(error.path(), expected["path"].as_str(), "{name}");
        if let RunError::UnsuppliedQuota { key, support } = &error {
            let support = match support {
                Support::Impossible => "impossible",
                Support::Unseen => "unseen",
                _ => panic!("a supported quota should not fail"),
            };
            assert_eq!(key.to_string(), text(&expected["key"]));
            assert_eq!(support, text(&expected["support"]));
        }
    }
}

#[test]
fn malformed_explicit_quotas_must_reconcile_before_fitting() {
    let fixtures = examples();
    let input = &example(&fixtures, "zero-quota-explicit-selection")["request"]["body"];
    let model = ValidatedModel::new(fixture_model(&input["model"])).unwrap();
    let mut spec = fixture_spec(input);
    let Quotas::Explicit(counts) = &spec.quotas else {
        unreachable!()
    };
    let mut duplicate = counts.clone();
    duplicate[2].key = duplicate[1].key;
    let mut unordered = counts.clone();
    unordered.swap(0, 1);
    let mut missing = counts.clone();
    missing.pop();
    let mut extra = counts.clone();
    extra.push(Quota {
        key: key(4, 1),
        count: 0,
    });
    for quotas in [duplicate, unordered, missing, extra] {
        spec.quotas = Quotas::Explicit(quotas);
        assert_eq!(model.plan(&spec), Err(RunError::InvalidQuotas));
    }
}

#[test]
fn rounded_single_positive_key_uses_tolerance_and_preserves_zero_hit_rule() {
    let model = ValidatedModel::new(pair(3, 1, Rules::Any, 100, 0)).unwrap();
    let mut spec = RunSpec {
        seed: u32::MAX,
        budget: 1,
        pool_size: 1_000,
        rtp_micros: 30_010_000,
        hit_micros: 30_010_000,
        volatility: crate::Volatility::High,
        quotas: Quotas::Fitted,
    };
    let plan = model.plan(&spec).unwrap();
    assert_eq!(plan.projected.counts, [700, 300]);
    assert_eq!(plan.projected.rtp_percent.unwrap().to_string(), "30/1");
    assert_eq!(plan.projected.hit_percent.unwrap().to_string(), "30/1");
    assert!(plan.projected_checks.all_pass());
    assert_eq!(model.run(&spec).unwrap().draw_keys.len(), 1);
    spec.budget = 2;
    assert_eq!(
        model.run(&spec),
        Err(RunError::Model(Error::SeedRangeOverflow))
    );

    spec.budget = 0;
    spec.hit_micros = 0;
    spec.rtp_micros = 1;
    assert_eq!(
        model.plan(&spec),
        Err(RunError::InfeasibleTargets(TargetIssue::ReturnWithZeroHits))
    );
    spec.rtp_micros = 0;
    let plan = model.plan(&spec).unwrap();
    assert_eq!(plan.projected.counts, [1_000, 0]);
    assert!(plan.coincident);
}

#[test]
fn integer_fit_miss_remains_a_valid_diagnostic_run() {
    let model = ValidatedModel::new(Model {
        columns: 3,
        rows: 1,
        rules: Rules::Any,
        symbols: [("a", 100), ("b", 200), ("c", 100_000)]
            .map(|(id, award)| Symbol {
                id: id.into(),
                name: id.into(),
                art: id.into(),
                weight: 1,
                tiers: vec![Tier { count: 3, award }],
            })
            .into(),
    })
    .unwrap();
    let spec = RunSpec {
        seed: 0,
        budget: 10,
        pool_size: 1_000,
        rtp_micros: 96_000_000,
        hit_micros: 30_000_000,
        volatility: crate::Volatility::High,
        quotas: Quotas::Fitted,
    };
    let run = model.run(&spec).unwrap();
    assert!(!run.plan.projected_checks.rtp);
    assert!(run.plan.projected_checks.hit_rate);
    assert_eq!(run.plan.projected.counts[0], 700);
    assert_eq!(run.draw_keys.len(), 10);
    assert_eq!(run.last_fill_at, None);
}

#[test]
fn proven_every_grid_pays_rejects_losses() {
    let fixtures = examples();
    let value = &example(&fixtures, "any-every-grid-pays")["request"]["body"]["model"];
    let model = ValidatedModel::new(fixture_model(value)).unwrap();
    let spec = RunSpec {
        seed: 0,
        budget: 10,
        pool_size: 10,
        rtp_micros: 96_000_000,
        hit_micros: 90_000_000,
        volatility: crate::Volatility::Low,
        quotas: Quotas::Fitted,
    };
    assert_eq!(
        model.plan(&spec),
        Err(RunError::InfeasibleTargets(TargetIssue::MissingLosses))
    );
}

#[test]
fn endpoint_clamping_accepts_exact_rtp_tolerance_and_rejects_the_next_micro() {
    let model = ValidatedModel::new(pair(3, 1, Rules::Any, 100, 0)).unwrap();
    let mut spec = RunSpec {
        seed: 0,
        budget: 0,
        pool_size: 1,
        rtp_micros: 99_900_000,
        hit_micros: 100_000_000,
        volatility: crate::Volatility::Low,
        quotas: Quotas::Fitted,
    };
    for rtp in [99_900_000, 100_100_000] {
        spec.rtp_micros = rtp;
        let plan = model.plan(&spec).unwrap();
        assert_eq!(plan.projected.counts, [0, 1]);
        assert!(plan.projected_checks.all_pass());
    }
    for rtp in [99_899_999, 100_100_001] {
        spec.rtp_micros = rtp;
        let error = model.plan(&spec).unwrap_err();
        let RunError::InfeasibleTargets(TargetIssue::RtpRange { minimum, maximum }) = error else {
            panic!("unexpected error {error}");
        };
        assert_eq!(minimum.to_string(), "100/1");
        assert_eq!(maximum, minimum);
    }
}
