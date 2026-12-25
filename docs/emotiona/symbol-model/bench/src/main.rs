mod model;
mod probability;
mod study;

use std::collections::BTreeSet;
use std::time::{Duration, Instant};

use num_bigint::BigUint;

use crate::model::{BUDGET, ExactMethod, Model, POOL, Rules, SAMPLES, SEARCH_SAMPLES, SEED};
use crate::probability::{Domain, Exact, denominator, enumerate, grouped, marginal, sampled};
use crate::study::{encode, fixture, generate, plan, search};

fn decimal(value: &BigUint) -> f64 {
    value.to_string().parse().unwrap()
}

fn expectation(exact: &Exact) -> BigUint {
    exact.iter().map(|(award, mass)| mass * award).sum()
}

fn oracles() -> [(&'static str, Model); 2] {
    [
        (
            "small-both",
            Model {
                cols: 3,
                rows: 2,
                weights: vec![9, 1],
                tiers: vec![vec![(3, 100)], vec![(3, 250)]],
                rules: Rules::Both(vec![vec![0, 1, 2], vec![0, 4, 5]]),
            },
        ),
        (
            "small-any",
            Model {
                cols: 3,
                rows: 2,
                weights: vec![9, 1],
                tiers: vec![vec![(3, 100), (5, 300)], vec![(3, 250), (6, 900)]],
                rules: Rules::Any,
            },
        ),
    ]
}

fn oracle() -> Result<(), &'static str> {
    for (name, model) in oracles() {
        let bounds = model.preflight(SEED, BUDGET, POOL)?;
        let exact = enumerate(&model);
        if matches!(bounds.exact_method, Some(ExactMethod::Counts)) {
            assert_eq!(exact, grouped(&model));
        }
        let mass = denominator(&model);
        let award = marginal(&model);
        assert_eq!(exact.values().sum::<BigUint>(), mass);
        assert_eq!(expectation(&exact), award);
        println!("oracle={name} exact={exact:?} denominator={mass} award_numerator={award}");
        let mass = decimal(&mass);
        let exact_rtp = decimal(&award) / mass / model.stakes() as f64;
        let exact_hits = 1.0
            - exact
                .get(&0)
                .map_or(0.0, |mass_zero| decimal(mass_zero) / mass);
        for sample_size in [1024, SAMPLES] {
            for (label, domain) in [("oracle-a", Domain::OracleA), ("oracle-b", Domain::OracleB)] {
                let sample = sampled(&model, &model.weights, domain, sample_size)?;
                let size = f64::from(sample_size);
                let union: BTreeSet<_> = sample.keys().chain(exact.keys()).copied().collect();
                let total_variation = union
                    .iter()
                    .map(|key| {
                        let observed = f64::from(*sample.get(key).unwrap_or(&0)) / size;
                        let expected = exact.get(key).map_or(0.0, |value| decimal(value) / mass);
                        (observed - expected).abs() / 2.0
                    })
                    .sum::<f64>();
                let missed: Vec<_> = exact
                    .iter()
                    .filter_map(|(&key, value)| {
                        (!sample.contains_key(&key)).then_some((key, value))
                    })
                    .collect();
                let sampled_rtp = sample
                    .iter()
                    .map(|(&award, &count)| award * u64::from(count))
                    .sum::<u64>() as f64
                    / size
                    / model.stakes() as f64;
                let sampled_hits = 1.0 - f64::from(*sample.get(&0).unwrap_or(&0)) / size;
                println!(
                    "domain={label} samples={sample_size} counts={sample:?} total_variation={total_variation:.9} exact_rtp_pct={exact_rtp:.9} sampled_rtp_pct={sampled_rtp:.9} rtp_error_pp={:.9} hit_error_pp={:.9} missed_key_masses={missed:?}",
                    sampled_rtp - exact_rtp,
                    (sampled_hits - exact_hits) * 100.0
                );
            }
        }
    }
    Ok(())
}

fn ms(value: Duration) -> f64 {
    value.as_secs_f64() * 1000.0
}

fn benchmark(name: &str, repeats: usize) -> Result<(), &'static str> {
    let model = fixture(name).ok_or("unknown case")?;
    println!(
        "case={name} revision=1 cols={} rows={} symbols={} stakes={} tiers={} weights={:?} forecast_samples={SAMPLES} search_samples={SEARCH_SAMPLES} seed={SEED} budget={BUDGET} pool={POOL} rare_below={}",
        model.cols,
        model.rows,
        model.weights.len(),
        model.stakes(),
        model.tiers.iter().map(Vec::len).sum::<usize>(),
        model.weights,
        study::RARE
    );
    let mut reference = None;
    for pass in 0..=repeats {
        let start = Instant::now();
        let bounds = model.preflight(SEED, BUDGET, POOL)?;
        // The measured cases exercise whole-grid sampling for planning;
        // verify method selection before running the measured stages.
        assert!(bounds.exact_method.is_none());
        let forecast = plan(&model)?;
        let plan_time = start.elapsed();
        let start = Instant::now();
        let search = search(&model, &forecast)?;
        let search_time = start.elapsed();
        let start = Instant::now();
        let run = generate(&model, &forecast, &bounds)?;
        let draw_time = start.elapsed();
        let start = Instant::now();
        let encoding = encode(&model, &forecast, &run, &bounds);
        let encoding_time = start.elapsed();
        let exact_rtp = decimal(&forecast.award_numerator)
            / decimal(&forecast.denominator)
            / model.stakes() as f64;
        let phase = if pass == 0 { "cold" } else { "repeat" };
        println!(
            "pass={pass} phase={phase} plan_ms={:.3} search_ms={:.3} run_ms={:.3} encode_ms={:.3}",
            ms(plan_time),
            ms(search_time),
            ms(draw_time),
            ms(encoding_time)
        );
        println!(
            "forecast_keys={} rare_keys={} requested={} funded_keys={} repair_target={} repair_moves={} repair_passes={} repair_residual={} exact_rtp_pct={exact_rtp:.9} exact_rtp_fraction={}/{}",
            forecast.keys(),
            forecast.rare(),
            forecast.observed_quotas(),
            forecast.positive_quotas(),
            forecast.target,
            forecast.repair.moved,
            forecast.repair.passes,
            forecast.repair.residual,
            forecast.award_numerator,
            &forecast.denominator * model.stakes(),
        );
        println!(
            "trial_tested={} trial_supported={} ordinary_rechecks={} ordinary_supported={} trial_source={:?} trial_winner={:?} ordinary_source={:?} ordinary_winner={:?} winner_weights={:?}",
            search.tested,
            search.supported,
            search.rechecks,
            search.ordinary_supported,
            search.trial_source,
            search.trial_winner,
            search.source,
            search.winner,
            search.weights,
        );
        println!(
            "draws={BUDGET} retained={} fill_at={:?} run_only_keys={} candidate_award={} candidate_hits={} retained_award={} retained_hits={} first_retained_ids={:?}",
            run.retained.len(),
            run.fill_at,
            run.unseen.len(),
            run.cand_awards,
            run.cand_hits,
            run.retained_awards,
            run.retained_hits,
            &run.retained[..run.retained.len().min(8)]
        );
        println!(
            "spec_bytes={} plan_bytes={} trace_bytes={} ordered_ids_bytes={} response_base64_json_bytes={} bundle_decimal_id_array_bytes={} digest={}",
            encoding.spec_bytes,
            encoding.plan_bytes,
            encoding.trace_bytes,
            encoding.ordered_ids_bytes,
            encoding.response_bytes,
            encoding.bundle_json_ids_bytes,
            encoding.digest,
        );
        if pass == 0 {
            println!(
                "key_slots={} exact_states={} exact_work={} marginal_work={} exact_bits={} bounded_work={} request_envelope={} response_envelope={} bundle_envelope={}",
                bounds.key_slots,
                bounds.exact_states,
                bounds.exact_work,
                bounds.marginal_work,
                bounds.exact_bits,
                bounds.draw_work,
                bounds.request_bytes,
                bounds.response_bytes,
                bounds.bundle_bytes
            );
            println!("run_only_awards_and_counts={:?}", run.unseen);
        }
        let identity = (encoding.digest, search.weights);
        if let Some(ref prior) = reference {
            assert_eq!(
                &identity, prior,
                "repeated benchmark changed deterministic output"
            );
        } else {
            reference = Some(identity);
        }
    }
    Ok(())
}

fn run_cli() -> Result<(), &'static str> {
    let mut args = std::env::args().skip(1);
    let case = args.next().ok_or("expected one named case")?;
    let repeats = args.next();
    if args.next().is_some() {
        return Err("too many arguments");
    }
    if case == "oracle" && repeats.is_none() {
        return oracle();
    }
    let repeats = repeats
        .map_or(Ok(3), |arg| arg.parse::<usize>())
        .map_err(|_| "invalid repeats")?;
    if repeats > 10 {
        return Err("repeats must be in 0..=10");
    }
    benchmark(&case, repeats)
}

fn main() -> std::process::ExitCode {
    match run_cli() {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(error) => {
            eprintln!(
                "{error}\nUsage: symbol-model-bench <lines-5x3|lines-6x5|any-6x5> [0..=10 repeats]\n       symbol-model-bench oracle"
            );
            std::process::ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::study::repair;

    #[test]
    fn unequal_any_pays_groups_weighted_grids() {
        let model = Model {
            cols: 3,
            rows: 2,
            weights: vec![2, 1],
            tiers: vec![vec![(3, 100), (5, 300)], vec![(3, 250)]],
            rules: Rules::Any,
        };
        // Binomial masses for 0 through 6 As are 1, 12, 60, 160, 240, 192, 64.
        let expected = [(100, 240), (250, 73), (300, 256), (350, 160)]
            .into_iter()
            .map(|(key, mass)| (key, BigUint::from(mass as u32)))
            .collect();
        assert_eq!(enumerate(&model), expected);
        assert_eq!(grouped(&model), expected);
        assert_eq!(marginal(&model), BigUint::from(175_050u32));
    }

    #[test]
    fn joint_both_marginal_uses_the_winning_end() {
        let model = Model {
            cols: 7,
            rows: 1,
            weights: vec![2, 1],
            tiers: vec![vec![(3, 100)], vec![(3, 250)]],
            rules: Rules::Both(vec![(0..7).collect()]),
        };
        let mass = enumerate(&model);
        assert_eq!(mass.values().sum::<BigUint>(), BigUint::from(2187u32));
        assert_eq!(marginal(&model), expectation(&mass));
        assert_eq!(mass[&0], BigUint::from(972u32));
        assert_eq!(mass[&100], BigUint::from(1088u32));
        assert_eq!(mass[&250], BigUint::from(127u32));
    }

    #[test]
    fn integer_repair_preserves_hits_and_breaks_equal_moves_by_source() {
        let mut quotas = [(100, 0), (200, 2), (300, 1), (400, 0)];
        assert_eq!(repair(&mut quotas, 800).residual, 0);
        assert_eq!(quotas, [(100, 0), (200, 1), (300, 2), (400, 0)]);
    }

    #[test]
    fn six_symbol_any_pays_starter_can_lose_with_first_tiers_at_five() {
        let model = Model {
            cols: 5,
            rows: 3,
            weights: vec![1; 6],
            tiers: vec![vec![(5, 100)]; 6],
            rules: Rules::Any,
        };
        let bounds = model.preflight(SEED, BUDGET, POOL).unwrap();
        assert!(matches!(bounds.exact_method, Some(ExactMethod::Counts)));
        assert_eq!(bounds.exact_states, 15_504);
        let exact = grouped(&model);
        assert_eq!(exact[&0], BigUint::from(234_657_423_000u64));
        assert_eq!(
            exact.values().sum::<BigUint>(),
            BigUint::from(470_184_984_576u64)
        );
        assert_eq!(marginal(&model), expectation(&exact));
        assert_eq!(marginal(&model), BigUint::from(25_323_881_370_600u64));
    }

    #[test]
    fn preflight_selects_exact_by_size_and_refuses_invalid_workloads() {
        let mut model = fixture("lines-5x3").unwrap();
        assert!(
            model
                .preflight(SEED, BUDGET, POOL)
                .unwrap()
                .exact_method
                .is_none()
        );
        let (_, small) = &oracles()[0];
        assert!(matches!(
            small.preflight(SEED, BUDGET, POOL).unwrap().exact_method,
            Some(ExactMethod::Grids)
        ));
        assert_eq!(
            small.preflight(u32::MAX, 2, 1).unwrap_err(),
            "seed, budget or pool limit"
        );
        assert_eq!(
            small.preflight(SEED, 0, 0).unwrap_err(),
            "seed, budget or pool limit"
        );
        assert!(small.preflight(SEED, BUDGET, 500_000).is_ok());
        let high_marginal = Model {
            cols: 8,
            rows: 5,
            weights: vec![100; 16],
            tiers: vec![vec![(3, 100)]; 16],
            rules: Rules::Both(vec![(0..8).collect()]),
        };
        assert_eq!(
            high_marginal.preflight(SEED, BUDGET, POOL).unwrap_err(),
            "marginal work limit"
        );
        model.tiers[0][0].1 += 1;
        assert_eq!(
            model.preflight(SEED, BUDGET, POOL).unwrap_err(),
            "distinct key limit"
        );
        model.cols = usize::MAX;
        assert_eq!(
            model.preflight(SEED, BUDGET, POOL).unwrap_err(),
            "dimension overflow"
        );
    }
}
