use super::*;

fn verify_all(model: &Model) -> Result<Distribution> {
    let (bounds, windows) = preflight(model, Job::default())?;
    bounds.raw.check(bounds.common_bytes)?;
    bounds.grouped.check(bounds.common_bytes)?;
    let oracle = brute(model)?;
    let scorer = Scorer::new(model);
    assert_eq!(grouped(&scorer, &windows)?, oracle);
    if let Some(cost) = bounds.counts {
        cost.check(bounds.common_bytes)?;
        let (counts, sizes) = convolved(&scorer, &windows)?;
        assert_eq!(counts, oracle);
        assert!(sizes.iter().all(|&size| size as u128 <= cost.states));
    }
    verify_masses(&oracle, model.raw_states()?, marginal(&scorer, &windows)?)?;
    Ok(oracle)
}

#[test]
fn reference_line_distribution_changes_with_order() -> Result<()> {
    let initial = verify_all(&fixtures::reference(false, false))?;
    let changed = verify_all(&fixtures::reference(false, true))?;
    assert_eq!(
        initial.masses,
        Masses::from([(0, 49), (800, 14), (1600, 1)])
    );
    assert_eq!(changed.masses, Masses::from([(0, 48), (800, 16)]));
    assert_eq!((initial.multiple_lines, changed.multiple_lines), (1, 0));
    assert_eq!((initial.moment()?, changed.moment()?), (12_800, 12_800));
    assert_eq!(fixtures::reference(false, false).stakes(), 2);
    Ok(())
}

#[test]
fn reference_any_reordering_changes_hit_and_exact_rtp() -> Result<()> {
    let initial = verify_all(&fixtures::reference(true, false))?;
    let changed = verify_all(&fixtures::reference(true, true))?;
    assert_eq!(initial.masses, Masses::from([(0, 22), (100, 42)]));
    assert_eq!(changed.masses, Masses::from([(0, 20), (100, 44)]));
    assert_eq!((initial.moment()?, changed.moment()?), (4200, 4400));
    Ok(())
}

#[test]
fn wraps_from_top_stop_with_unequal_reels_and_missing_symbols() -> Result<()> {
    let mut model = fixtures::reference(false, false);
    model.strips = vec![vec![0, 1], vec![1, 0, 0], vec![0, 0, 0, 0, 0]];
    assert_eq!(&model.window(1, 2)[..2], &[0, 1]);
    let indices = [1, 2, 4, 0, 0, 0, 0, 0];
    assert_eq!(Scorer::new(&model).total(&model.grid(&indices))?, (0, 0));
    let initial = verify_all(&model)?;
    assert_eq!(initial.masses, Masses::from([(0, 10), (800, 20)]));
    model.strips[1].rotate_left(1);
    assert_ne!(model.window(1, 2), [0, 1, 0, 0, 0, 0, 0, 0]);
    assert_eq!(verify_all(&model)?, initial);
    Ok(())
}

#[test]
fn both_chooses_longer_paying_run_then_award_then_left() -> Result<()> {
    let mut longer = fixtures::competing(4, 3);
    longer.tiers[1][0].1 = 900;
    let mut richer = fixtures::competing(3, 3);
    richer.tiers[1][0].1 = 900;
    let tied = fixtures::competing(3, 3);
    for (model, winner, award) in [
        (longer, Edge::Left, 100),
        (richer, Edge::Right, 900),
        (tied, Edge::Left, 100),
    ] {
        let oracle = verify_all(&model)?;
        assert_eq!(oracle.masses, Masses::from([(award, 1)]));
        let Rules::Lines(direction, paths) = &model.rules else {
            unreachable!()
        };
        assert_eq!(
            Scorer::new(&model).line(&model.grid(&[0; COLS]), &paths[0], *direction),
            (winner, award)
        );
    }
    Ok(())
}

#[test]
fn independent_marginals_agree_across_unequal_strip_combinations() -> Result<()> {
    let mut model = Model {
        rows: 2,
        strips: vec![
            vec![0, 0, 1],
            vec![1, 0],
            vec![0, 1, 0, 2],
            vec![1, 0, 0],
            vec![0, 1, 1],
            vec![1, 1, 0, 2],
            vec![1, 2, 0, 2, 1],
        ],
        tiers: vec![
            vec![(3, 100), (4, 200), (7, 500)],
            vec![(3, 300), (4, 500)],
            vec![],
        ],
        rules: Rules::Any,
    };
    for direction in [Direction::Left, Direction::Right, Direction::Both] {
        model.rules = Rules::Lines(direction, vec![vec![0; 7], vec![0, 1, 0, 1, 0, 1, 0]]);
        verify_all(&model)?;
    }
    model.rules = Rules::Any;
    verify_all(&model)?;
    Ok(())
}

#[test]
fn highest_tier_and_full_width_pay_once_even_if_both_ends_match() -> Result<()> {
    let mut model = fixtures::reference(false, false);
    model.tiers[0].push((4, 1600));
    model.strips = vec![vec![0; 2]; 4];
    model.rules = Rules::Lines(Direction::Both, vec![vec![0; 4]]);
    let won = verify_all(&model)?;
    assert_eq!(won.masses, Masses::from([(1600, 16)]));
    assert_eq!(won.multiple_lines, 0);
    assert_eq!(forecast(&model, 16)?.support(0), Support::Impossible);

    model.rules = Rules::Any;
    model.tiers[0].push((8, 2000));
    assert_eq!(verify_all(&model)?.masses, Masses::from([(2000, 16)]));
    Ok(())
}

#[test]
fn all_losing_remains_valid_and_allows_zero_award_quota() -> Result<()> {
    let mut model = fixtures::reference(false, false);
    model.strips = vec![vec![1; 4]; 3];
    assert_eq!(verify_all(&model)?.masses, Masses::from([(0, 64)]));
    let report = forecast(&model, 128)?;
    assert_eq!(report.moment, 0);
    assert_eq!(report.support(800), Support::Impossible);
    assert!(score(&report.dist, &Masses::from([(0, 8)]))?.is_some());
    assert_eq!(score(&report.dist, &Masses::from([(800, 1)]))?, None);
    model.rules = Rules::Any;
    assert_eq!(verify_all(&model)?.masses, Masses::from([(0, 64)]));
    Ok(())
}

#[test]
fn rare_unseen_is_distinct_from_sparse_even_with_exact_rtp() -> Result<()> {
    for (length, expected) in [(16, Support::Sparse(20)), (256, Support::Unseen)] {
        let model = fixtures::rare(length);
        let exact = forecast(&model, 65_536)?;
        let dist = sampled(&Scorer::new(&model), Domain::Forecast, 65_536)?;
        let estimate = Forecast {
            method: Method::Sampled,
            dist,
            ..exact
        };
        assert_eq!(estimate.support(100), expected);
        assert_eq!(estimate.moment, 100);
        assert_eq!(estimate.denominator, (length as u128).pow(3));
        assert_eq!(
            score(&estimate.dist, &Masses::from([(100, 1)]))?.is_some(),
            matches!(expected, Support::Sparse(_))
        );
    }
    Ok(())
}

#[test]
fn pinned_independent_sha_vectors_and_sample_replay() -> Result<()> {
    let model = fixtures::large(false);
    for (domain, expected) in [
        (Domain::Generation, [3, 23, 34, 24, 30, 60]),
        (Domain::Forecast, [46, 23, 10, 26, 51, 42]),
        (Domain::Trial, [8, 16, 29, 53, 46, 63]),
        (Domain::Shuffle, [22, 15, 46, 15, 4, 44]),
    ] {
        assert_eq!(&stops(&model, domain, SEED)?[..6], &expected);
    }
    let options = Job {
        samples: 1024,
        ..Job::default()
    };
    for model in [model, fixtures::large(true)] {
        let (first, _) = preflight(&model, options)?;
        let (second, _) = preflight(&model, options)?;
        assert_eq!(first.method, Method::Sampled);
        assert_eq!(first.reserved_work, second.reserved_work);
        assert_eq!(
            forecast(&model, options.samples)?,
            forecast(&model, options.samples)?
        );
    }
    Ok(())
}

#[test]
fn search_rechecks_fixed_quotas_and_preserves_per_reel_counts() -> Result<()> {
    let model = fixtures::reference(false, false);
    let job = Job {
        candidates: 16,
        trials: 1024,
        trace: 100,
        pool: 5,
        ..Job::default()
    };
    let quotas = Masses::from([(0, 1), (800, 4)]);
    let first = search(&model, job, &quotas)?;
    assert_eq!(first, search(&model, job, &quotas)?);
    assert!(first.eligible > 1);
    let candidate = swapped(&model, first.accepted.unwrap());
    for (source, target) in model.strips.iter().zip(&candidate.strips) {
        let mut source = source.clone();
        let mut target = target.clone();
        source.sort_unstable();
        target.sort_unstable();
        assert_eq!(source, target);
    }
    assert_eq!(
        forecast(&model, 1024)?.moment,
        forecast(&candidate, 1024)?.moment
    );
    assert_eq!(
        search(&model, job, &Masses::from([(9999, 5)]))?.accepted,
        None
    );
    assert_eq!(
        search(&model, Job { trace: 4, ..job }, &quotas),
        Err(Error::Search)
    );
    Ok(())
}

#[test]
fn deterministic_admission_distinguishes_exact_and_sample_limits() -> Result<()> {
    let model = fixtures::small(false);
    let (admission, _) = preflight(&model, Job::default())?;
    assert_eq!(admission.raw.states, 215_040);
    assert_eq!(admission.method, Method::Grouped);
    admission.raw.check(admission.common_bytes)?;
    let (any, _) = preflight(&fixtures::small(true), Job::default())?;
    assert_eq!(any.method, Method::Counts);
    let last = ExactCost {
        states: EXACT_STATES,
        work: EXACT_WORK,
        bytes: STORAGE,
    };
    last.check(0)?;
    assert_eq!(
        ExactCost {
            states: EXACT_STATES + 1,
            ..last
        }
        .check(0),
        Err(Error::Exact)
    );
    assert_eq!(
        ExactCost {
            work: EXACT_WORK + 1,
            ..last
        }
        .check(0),
        Err(Error::Exact)
    );
    assert_eq!(last.check(1), Err(Error::Storage));
    assert!(
        preflight(
            &model,
            Job {
                samples: SAMPLES,
                ..Job::default()
            }
        )
        .is_ok()
    );
    assert!(matches!(
        preflight(
            &model,
            Job {
                samples: SAMPLES + 1,
                ..Job::default()
            }
        ),
        Err(Error::Samples)
    ));
    Ok(())
}

#[test]
fn preflight_enforces_pairs_search_and_combined_work() -> Result<()> {
    let model = fixtures::large(false);
    let job = Job {
        candidates: CANDIDATES,
        trials: TRIALS,
        pairs: PAIRS,
        ..Job::default()
    };
    let (charged, _) = preflight(&model, job)?;
    let (unpaired, _) = preflight(&model, Job { pairs: 0, ..job })?;
    let (ordinary, _) = preflight(&model, Job::default())?;
    assert!(charged.reserved_work > unpaired.reserved_work);
    assert!(unpaired.reserved_work > ordinary.reserved_work);
    for (over, error) in [
        (
            Job {
                candidates: CANDIDATES + 1,
                ..job
            },
            Error::Search,
        ),
        (
            Job {
                trials: TRIALS + 1,
                ..job
            },
            Error::Search,
        ),
        (
            Job {
                pairs: PAIRS + 1,
                ..job
            },
            Error::Pair,
        ),
    ] {
        assert_eq!(preflight(&model, over).err(), Some(error));
    }

    let mut wide = fixtures::large(false);
    wide.rules = Rules::Lines(
        Direction::Both,
        (0..64)
            .map(|id| vec![id % 5, (id / 5) % 5, id / 25, 0, 0, 0])
            .collect(),
    );
    wide.tiers = vec![vec![(3, 100)], vec![]];
    for strip in &mut wide.strips {
        for symbol in strip {
            *symbol %= 2;
        }
    }
    let job = Job {
        samples: 16_384,
        candidates: 8,
        trials: 1_024,
        ..job
    };
    assert!(preflight(&wide, job).is_ok());
    assert!(matches!(
        preflight(
            &wide,
            Job {
                trace: TRACE,
                ..job
            }
        ),
        Err(Error::Work)
    ));
    cap(WORK, WORK, Error::Work)?;
    assert_eq!(cap(WORK + 1, WORK, Error::Work), Err(Error::Work));
    Ok(())
}

#[test]
fn cap_boundaries_cover_keys_full_trace_and_checked_arithmetic() -> Result<()> {
    let mut model = Model {
        rows: 3,
        strips: vec![vec![0; STOPS]; 8],
        tiers: vec![vec![(3, 1)], vec![(3, KEYS - 2)]],
        rules: Rules::Any,
    };
    let job = Job {
        trace: TRACE,
        pool: TRACE,
        edits: EDITS,
        ..Job::default()
    };
    let (at_limit, _) = preflight(&model, job)?;
    assert_eq!(model.raw_states()?, 1u128 << 64);
    assert_eq!(at_limit.keys, KEYS);
    assert_eq!(forecast(&model, 8)?.moment, 1u128 << 64);
    for over in [
        Job {
            trace: TRACE + 1,
            ..job
        },
        Job {
            pool: TRACE + 1,
            ..job
        },
        Job {
            edits: EDITS + 1,
            ..job
        },
    ] {
        assert!(matches!(preflight(&model, over), Err(Error::Trace)));
    }
    model.tiers[1][0].1 += 1;
    assert!(matches!(preflight(&model, job), Err(Error::Keys)));
    assert_eq!(add(u128::MAX - 1, 1), Ok(u128::MAX));
    assert_eq!(add(u128::MAX, 1), Err(Error::Arithmetic));
    assert_eq!(mul(u128::MAX / 3, 3), Ok(u128::MAX));
    assert_eq!(mul(u128::MAX / 3 + 1, 3), Err(Error::Arithmetic));
    Ok(())
}

#[test]
fn wire_growth_charges_framing_and_v2_service_caps() -> Result<()> {
    let mut model = Model {
        rows: 3,
        strips: vec![vec![0; 5]],
        tiers: vec![vec![(3, 100)], vec![]],
        rules: Rules::Any,
    };
    let (json, compact) = strip_sizes(&model.strips);
    assert_eq!((json, compact), (13, 9));
    assert_eq!(json_strips(&model), "[[0,0,0,0,0]]");
    assert_eq!(compact_encoding(&model), [1, 1, 0, 5, 0, 0, 0, 0, 0]);
    let envelope = REQUEST - 15;
    let mut bytes = Wire {
        json_strips: json,
        compact_strips: compact,
        request: envelope + strip_wire_bytes(json, compact)?,
        response: RESPONSE,
        replay: REPLAY,
    };
    bytes.check()?;
    model.strips[0].push(0);
    let (json, compact) = strip_sizes(&model.strips);
    assert_eq!(envelope + json, REQUEST);
    assert_eq!(compact_encoding(&model).len() as u128, compact);
    bytes.request = envelope + strip_wire_bytes(json, compact)?;
    assert_eq!(bytes.check(), Err(Error::RequestBytes));
    bytes.request = REQUEST;
    bytes.response += 1;
    assert_eq!(bytes.check(), Err(Error::ResponseBytes));
    bytes.response = RESPONSE;
    bytes.replay += 1;
    assert_eq!(bytes.check(), Err(Error::ReplayBytes));
    Ok(())
}

#[test]
fn invalid_strip_inputs_fail_before_forecasting() {
    let mut model = fixtures::large(false);
    model.strips[0].truncate(4);
    assert_eq!(forecast(&model, 10), Err(Error::Spec));
    model.strips[0].resize(257, 0);
    assert_eq!(forecast(&model, 10), Err(Error::Spec));
    model.strips[0].truncate(256);
    model.strips[0][255] = 16;
    assert_eq!(forecast(&model, 10), Err(Error::Spec));
}

#[test]
fn convolution_retains_large_exact_case_after_grouped_limit() -> Result<()> {
    let mut model = fixtures::large(true);
    model.tiers.truncate(2);
    for strip in &mut model.strips {
        for symbol in strip {
            *symbol %= 2;
        }
    }
    let (admission, windows) = preflight(&model, Job::default())?;
    assert_eq!(
        admission.grouped.check(admission.common_bytes),
        Err(Error::Exact)
    );
    assert_eq!(admission.method, Method::Counts);
    let scorer = Scorer::new(&model);
    let (dist, sizes) = convolved(&scorer, &windows)?;
    let denominator = model.raw_states()?;
    let moment = marginal(&scorer, &windows)?;
    verify_masses(&dist, denominator, moment)?;
    println!(
        "grouped={:?} counts={:?} actual_layers={sizes:?} denominator={denominator} moment={moment}",
        admission.grouped, admission.counts
    );
    Ok(())
}
