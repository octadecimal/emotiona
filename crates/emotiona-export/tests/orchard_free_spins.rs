use std::{collections::BTreeMap, thread, time::Instant};

use emotiona_contract::{
    Amount,
    feasibility::{DiversityMinima, ExactTarget, PlanInput, RangeTarget, Share},
    generation::{Generation, RetentionPolicy, Settings},
    resolution::resolve_lines,
    round::{MAX_STEPS, Rules, play_resolved_round},
    stream::Seed,
};
use emotiona_export::{Kind, Origin, check_run_eligibility, encode_run_package, read_run_package};

const WAGER: u64 = 1_000_000;
const CAP: u64 = 10 * WAGER;
const FREE_SPINS_ONLY_PAYOUT: Amount = Amount(CAP);

const TOUR_SEED_PREFIX: [u8; 24] = [
    0x4f, 0x72, 0x63, 0x68, 0x61, 0x72, 0x64, 0x46, 0x72, 0x65, 0x65, 0x53, 0x70, 0x69, 0x6e, 0x73,
    0x54, 0x6f, 0x75, 0x72, 0x56, 0x31, 0x00, 0x01,
];

fn share(numerator: u64, denominator: u64) -> Share {
    Share::new(numerator, denominator).unwrap()
}

fn minima(distinct_seeds: u64) -> DiversityMinima {
    DiversityMinima {
        distinct_seeds,
        ..DiversityMinima::default()
    }
}

fn orchard_free_spins_plan() -> PlanInput {
    PlanInput {
        cap: Amount(CAP),
        hit_rate: Some(share(35, 100)),
        rtp: Some(share(96, 100)),
        exacts: vec![
            ExactTarget {
                payout: Amount(0),
                probability: share(65, 100),
                minima: minima(40),
            },
            ExactTarget {
                payout: Amount(500_000),
                probability: share(12, 100),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(WAGER),
                probability: share(8, 100),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(2 * WAGER),
                probability: share(85, 1000),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(CAP),
                probability: share(65, 1000),
                minima: DiversityMinima::default(),
            },
        ],
        ranges: vec![
            RangeTarget {
                lower: Amount(1),
                upper: Amount(WAGER - 1),
                probability: share(0, 1),
                mean: None,
                minima: DiversityMinima::default(),
                range_minima: minima(8),
            },
            RangeTarget {
                lower: Amount(WAGER),
                upper: Amount(2 * WAGER - 1),
                probability: share(0, 1),
                mean: None,
                minima: DiversityMinima::default(),
                range_minima: minima(8),
            },
            RangeTarget {
                lower: Amount(2 * WAGER),
                upper: Amount(5 * WAGER - 1),
                probability: share(0, 1),
                mean: None,
                minima: DiversityMinima::default(),
                range_minima: minima(8),
            },
            RangeTarget {
                lower: Amount(5 * WAGER),
                upper: Amount(CAP),
                probability: share(0, 1),
                mean: None,
                minima: DiversityMinima::default(),
                range_minima: minima(6),
            },
        ],
    }
}

fn preview_settings(seed_prefix: [u8; 24]) -> Settings {
    Settings {
        seed_prefix,
        seed_budget: 512,
        max_retained: 512,
        evidence_seeds: 64,
        enumeration_limit: 10_000,
        retention_policy: RetentionPolicy::PerBucket,
    }
}

fn pseudo_random_prefix(index: u32) -> [u8; 24] {
    let mut state = 0x9e37_79b9_7f4a_7c15u64 ^ u64::from(index).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    let mut prefix = [0u8; 24];
    for chunk in prefix.chunks_exact_mut(8) {
        state = state.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^= z >> 31;
        chunk.copy_from_slice(&z.to_le_bytes());
    }
    prefix
}

#[test]
fn orchard_free_spins_exhaustive_base_bound_and_natural_probabilities() {
    let snapshot = resolve_lines(include_str!(
        "../../emotiona-contract/tests/fixtures/orchard-free-spins.json"
    ))
    .unwrap();
    let definition = &snapshot.snapshot().definition;
    let award_lookup: BTreeMap<(&str, usize), u64> = definition
        .awards
        .iter()
        .map(|award| ((award.symbol_id.as_str(), award.count), award.amount.0))
        .collect();

    // Exhaustively check all 12^5 = 248,832 base cyclic stop combinations to prove
    // no non-triggering base spin can ever reach the 10x Free Spins-only tier,
    // and verify the exact analytical Free Spins trigger probability (>= 5%).
    let strips = &definition.strips;
    let lines = &definition.lines;
    let mut total_grids = 0u64;
    let mut triggered_grids = 0u64;
    let mut max_base_only_payout = 0u64;

    for s0 in 0..strips[0].len() {
        for s1 in 0..strips[1].len() {
            for s2 in 0..strips[2].len() {
                for s3 in 0..strips[3].len() {
                    for s4 in 0..strips[4].len() {
                        total_grids += 1;
                        let stops = [s0, s1, s2, s3, s4];
                        let grid: [[&str; 3]; 5] = std::array::from_fn(|reel| {
                            let strip = &strips[reel];
                            let len = strip.len();
                            [
                                strip[stops[reel]].as_str(),
                                strip[(stops[reel] + 1) % len].as_str(),
                                strip[(stops[reel] + 2) % len].as_str(),
                            ]
                        });
                        let stars: usize = grid
                            .iter()
                            .flatten()
                            .filter(|&&symbol| symbol == "star")
                            .count();
                        if stars >= 3 {
                            triggered_grids += 1;
                            continue;
                        }
                        let mut payout = 0u64;
                        for line in lines {
                            let first = grid[0][line.rows[0]];
                            let mut count = 1usize;
                            for reel in 1..5 {
                                if grid[reel][line.rows[reel]] == first {
                                    count += 1;
                                } else {
                                    break;
                                }
                            }
                            if let Some(&amount) = award_lookup.get(&(first, count)) {
                                payout += amount;
                            }
                        }
                        if payout > max_base_only_payout {
                            max_base_only_payout = payout;
                        }
                    }
                }
            }
        }
    }

    assert_eq!(total_grids, 12u64.pow(5));
    let exact_trigger_rate = triggered_grids as f64 / total_grids as f64;
    assert!(
        exact_trigger_rate >= 0.05,
        "exact Free Spins trigger rate {:.4}% < 5%",
        exact_trigger_rate * 100.0
    );
    assert!(
        max_base_only_payout < CAP,
        "exhaustive check found a base-only spin reaching {max_base_only_payout} >= {CAP}"
    );

    let rules = Rules {
        step_limit: MAX_STEPS,
        cap: Some(Amount(CAP)),
    };
    let sample_size = 8_000u32;
    let mut payout_counts: BTreeMap<Amount, u32> = BTreeMap::new();
    let mut free_spins_rounds = 0u32;
    let mut free_spins_only_tier_count = 0u32;

    for ordinal in 0..sample_size {
        let mut seed: Seed = [0u8; 32];
        seed[..24].copy_from_slice(&TOUR_SEED_PREFIX);
        seed[28..32].copy_from_slice(&ordinal.to_be_bytes());
        let round = play_resolved_round(&snapshot, seed, rules).unwrap();
        let payout = round.allocation_payout().unwrap();
        let entered_free_spins = round
            .events()
            .iter()
            .any(|event| event.mode_path.iter().any(|mode| mode == "free-spins"));
        *payout_counts.entry(payout).or_default() += 1;
        if entered_free_spins {
            free_spins_rounds += 1;
            if payout == FREE_SPINS_ONLY_PAYOUT {
                free_spins_only_tier_count += 1;
            }
        }
    }

    let sampled_trigger_rate = f64::from(free_spins_rounds) / f64::from(sample_size);
    eprintln!(
        "Orchard Free Spins: exact_trigger_rate={:.2}%, sampled_trigger_rate={:.2}%, exhaustive_max_base_only={:.2}x",
        exact_trigger_rate * 100.0,
        sampled_trigger_rate * 100.0,
        max_base_only_payout as f64 / WAGER as f64
    );
    for payout in [
        Amount(0),
        Amount(500_000),
        Amount(WAGER),
        Amount(2 * WAGER),
        FREE_SPINS_ONLY_PAYOUT,
    ] {
        let count = payout_counts.get(&payout).copied().unwrap_or(0);
        let rate = f64::from(count) / f64::from(sample_size);
        eprintln!(
            "  payout {:.2}x: {count}/{sample_size} ({:.2}%)",
            payout.0 as f64 / WAGER as f64,
            rate * 100.0
        );
        assert!(
            rate >= 0.04,
            "bucket {:.2}x natural probability {:.2}% < 4%",
            payout.0 as f64 / WAGER as f64,
            rate * 100.0
        );
    }

    assert_eq!(
        payout_counts
            .get(&FREE_SPINS_ONLY_PAYOUT)
            .copied()
            .unwrap_or(0),
        free_spins_only_tier_count,
        "10x bucket must be reached exclusively via Free Spins"
    );
}

#[test]
fn orchard_free_spins_preview_verified_over_200_random_prefixes() {
    let started = Instant::now();
    let snapshot = resolve_lines(include_str!(
        "../../emotiona-contract/tests/fixtures/orchard-free-spins.json"
    ))
    .unwrap();
    let plan = orchard_free_spins_plan();
    let evaluator = snapshot.snapshot().evaluator_version;

    // 1 pinned tour prefix + 200 pseudo-random prefixes = 201 prefixes total.
    let prefixes: Vec<(usize, [u8; 24])> = std::iter::once(TOUR_SEED_PREFIX)
        .chain((0..200u32).map(pseudo_random_prefix))
        .enumerate()
        .collect();

    let workers = thread::available_parallelism()
        .map(|count| count.get().clamp(1, 8))
        .unwrap_or(1);
    let chunk_size = prefixes.len().div_ceil(workers);

    thread::scope(|scope| {
        let mut handles = Vec::new();
        for chunk in prefixes.chunks(chunk_size) {
            let snapshot = &snapshot;
            let plan = &plan;
            handles.push(scope.spawn(move || {
                for &(index, prefix) in chunk {
                    let run = Generation::prepare(snapshot, plan, preview_settings(prefix))
                        .unwrap_or_else(|error| {
                            panic!("prefix #{index} prepare failed: {error:?}")
                        });
                    let mut discovery = run.start();
                    run.scan(&mut discovery, 0..512)
                        .unwrap_or_else(|error| panic!("prefix #{index} scan failed: {error:?}"));
                    let pool = run.build_pool(&discovery).unwrap_or_else(|error| {
                        panic!("prefix #{index} build_pool failed: {error:?}")
                    });

                    assert!(
                        pool.is_complete(),
                        "prefix #{index} pool incomplete (missing={:?}, shortfalls={:?})",
                        pool.missing_probability(),
                        pool.shortfalls()
                    );
                    assert!(
                        pool.shortfalls().is_empty(),
                        "prefix #{index} had shortfalls: {:?}",
                        pool.shortfalls()
                    );
                    let retained_count: usize = pool
                        .buckets()
                        .iter()
                        .map(|bucket| bucket.outcomes.len())
                        .sum();
                    assert!(
                        retained_count <= 512,
                        "prefix #{index} retained {retained_count} > 512"
                    );

                    let fs_outcome = pool
                        .buckets()
                        .iter()
                        .find(|bucket| bucket.payout == FREE_SPINS_ONLY_PAYOUT)
                        .and_then(|bucket| bucket.outcomes.first())
                        .unwrap_or_else(|| {
                            panic!("prefix #{index} missing Free Spins-only bucket outcome")
                        });
                    let replayed = run.replay(fs_outcome).unwrap();
                    assert!(
                        replayed
                            .events()
                            .iter()
                            .any(|event| event.mode_path.iter().any(|mode| mode == "free-spins")),
                        "prefix #{index} Free Spins-only outcome did not enter free-spins"
                    );

                    let shortfalls = check_run_eligibility(Kind::Verified, evaluator, &pool)
                        .unwrap_or_else(|error| {
                            panic!("prefix #{index} Verified eligibility failed: {error}")
                        });
                    assert!(
                        shortfalls.is_empty(),
                        "prefix #{index} Verified eligibility returned shortfalls: {shortfalls:?}"
                    );
                }
            }));
        }
        for handle in handles {
            handle.join().unwrap();
        }
    });

    // Also verify full Verified archive encode + reader reopen on the pinned tour prefix.
    let run = Generation::prepare(&snapshot, &plan, preview_settings(TOUR_SEED_PREFIX)).unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..512).unwrap();
    let origin = Origin {
        run_id: "0123456789abcdef0123456789abcdef".into(),
        revision_id: None,
        input_digest: "a".repeat(64),
        result_digest: "b".repeat(64),
    };
    let archive = encode_run_package(
        Kind::Verified,
        origin,
        &run,
        &snapshot,
        &discovery,
        64 * 1024 * 1024,
    )
    .expect("encode Verified package for pinned tour run");
    let reopened = read_run_package(archive.as_slice(), None)
        .expect("reopen Verified package for pinned tour run");
    assert_eq!(reopened.version, 8);
    assert_eq!(reopened.kind, Kind::Verified);
    assert!(reopened.seed_shortfalls.is_empty());
    assert_eq!(reopened.hit_rate, share(35, 100));
    assert_eq!(reopened.rtp, share(96, 100));

    eprintln!(
        "orchard_free_spins_preview_verified_over_200_random_prefixes finished 201 prefixes + Verified archive round-trip in {:.2}s ({workers} workers)",
        started.elapsed().as_secs_f64()
    );
}
