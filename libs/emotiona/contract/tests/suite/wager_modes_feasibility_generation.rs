use emotiona_contract::{
    Amount,
    composed::{BASE_WAGER, MAX_WAGER_COST},
    feasibility::{
        Blocker, DiversityMinima, ExactTarget, ExportStatus, PlanInput, RangeTarget, Share, assess,
        inspect_support,
    },
    generation::{Family, FitPreferences, Generation, RetentionPolicy, Settings},
    resolution::resolve_lines,
    round::{Payload, play_resolved_round},
    stream::Seed,
};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

fn share(n: u64, d: u64) -> Share {
    Share::new(n, d).unwrap()
}

fn seed_for(prefix: [u8; 24], index: u32) -> Seed {
    let mut seed = [0_u8; 32];
    seed[..24].copy_from_slice(&prefix);
    seed[24..].copy_from_slice(&u64::from(index).to_be_bytes());
    seed
}

fn line_win_rules() -> Value {
    json!({
        "between": "sum",
        "stack": "highest",
        "wilds": [],
        "multipliers": [],
        "rules": [{
            "id": "paylines",
            "kind": "line",
            "direction": "left-to-right",
            "minimum": 1,
            "priority": 10,
            "exclusive": false,
            "overlap": true,
            "within": "highest-per-path",
            "symbols": [],
            "awards": []
        }]
    })
}

fn ante_bet_1_25x_draft() -> Value {
    // 5x3 single-line Ante Bet at 1.25x (1_250_000):
    // Reel 0 has [A, B, C, D], Reels 1..4 have [A, B, C, D] via independentWeights
    // producing payouts in {0, 0.5x, 1.25x, 2.5x, 5x} base wager.
    json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "ante-125x-feasibility",
        "modeId": "ante-bet",
        "dimensions": { "reels": 5, "rows": 3 },
        "wagerMode": { "kind": "ante-bet", "id": "ante-bet", "cost": "1250000" },
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "C", "D"],
                "strips": [
                    ["A", "B", "C", "D"],
                    ["A"],
                    ["A"],
                    ["A"],
                    ["A"]
                ],
                "lines": [{ "id": "mid", "rows": [1, 1, 1, 1, 1] }],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["1.25"], "quantize": "exact" },
                    { "symbolId": "B", "count": 1, "amount": ["0.5"], "quantize": "exact" },
                    { "symbolId": "C", "count": 1, "amount": ["2.5"], "quantize": "exact" },
                    { "symbolId": "D", "count": 1, "amount": ["5.0"], "quantize": "exact" }
                ],
                "winRules": line_win_rules()
            },
            {
                "id": "ante-bet",
                "parent": "base",
                "strips": [
                    ["A", "B", "C", "D", "X"],
                    ["A"],
                    ["A"],
                    ["A"],
                    ["A"]
                ],
                "symbols": ["A", "B", "C", "D", "X"]
            }
        ]
    })
}

fn buy_free_spins_100x_draft(policy: Option<&str>) -> Value {
    // 5x3 Buy Bonus Free Spins at 100x (100_000_000) base wager.
    // Free spins mode has 2 spins; each spin pays 0x, 25x, 50x, or 100x base on line "mid".
    // So 2-spin round totals span 0x, 25x, 50x, 75x, 100x, 125x, 150x, 200x base!
    let mut draft = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "buy-fs-100x-feasibility",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "wagerMode": {
            "kind": "buy-bonus",
            "id": "buy-fs",
            "cost": "100000000",
            "featureModeId": "free-spins"
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["L", "M", "H", "S"],
                "strips": [["L", "S"], ["L", "S"], ["L", "S"], ["L", "S"], ["L", "S"]],
                "lines": [{ "id": "mid", "rows": [1, 1, 1, 1, 1] }],
                "awards": [
                    { "symbolId": "L", "count": 3, "amount": ["25"], "quantize": "exact" },
                    { "symbolId": "M", "count": 3, "amount": ["50"], "quantize": "exact" },
                    { "symbolId": "H", "count": 3, "amount": ["100"], "quantize": "exact" }
                ],
                "winRules": line_win_rules()
            },
            {
                "id": "free-spins",
                "parent": "base",
                "independentWeights": [["L", 35], ["M", 30], ["H", 20], ["S", 15]],
                "winRules": {
                    "between": "sum",
                    "stack": "highest",
                    "wilds": [],
                    "multipliers": [],
                    "rules": [{
                        "id": "paylines",
                        "kind": "line",
                        "direction": "left-to-right",
                        "minimum": 1,
                        "priority": 10,
                        "exclusive": false,
                        "overlap": true,
                        "within": "highest-per-path",
                        "symbols": [],
                        "awards": []
                    }]
                },
                "awards": [
                    { "symbolId": "L", "count": 1, "amount": ["25"], "quantize": "exact" },
                    { "symbolId": "M", "count": 1, "amount": ["50"], "quantize": "exact" },
                    { "symbolId": "H", "count": 1, "amount": ["100"], "quantize": "exact" }
                ]
            }
        ],
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "S",
                "from": ["base"],
                "entryThreshold": 3,
                "timing": "initial"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 2,
                "retriggerThreshold": 15,
                "retriggerSpins": 1,
                "multiplier": {
                    "initial": 1,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    });
    if let Some(kind) = policy {
        draft["maximumReturnPolicy"] = json!({ "version": 1, "kind": kind });
    }
    draft
}

fn buy_hold_spin_zero_spin_early_exit_draft() -> Value {
    // 2x2 grid (4 active cells), Buy Bonus Hold & Spin at 80x (80_000_000) base wager,
    // carryTriggerHolds = true, entryThreshold = 4 == active_cells!
    // Every bought round seeds all 4 active cells via `carry-lock` and exits immediately
    // with ResetEarlyExit (ZERO GridRevealed / CellsRevealed events!).
    // Each of the 4 coins draws from {10x, 20x} base + fullGridBonus 20x base,
    // so possible totals are 60x, 70x, 80x, 90x, 100x base.
    json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "buy-hs-zero-spin-early-exit",
        "modeId": "base",
        "dimensions": { "reels": 2, "rows": 2 },
        "wagerMode": {
            "kind": "buy-bonus",
            "id": "buy-hs-full",
            "cost": "80000000",
            "featureModeId": "hold-spin"
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "COIN"],
                "independentWeights": [["A", 50], ["COIN", 50]],
                "lines": [{ "id": "top", "rows": [0, 0] }],
                "awards": [{ "symbolId": "A", "count": 2, "amount": ["1"], "quantize": "exact" }],
                "winRules": {
                    "between": "sum",
                    "stack": "highest",
                    "wilds": [],
                    "multipliers": [],
                    "rules": [{
                        "id": "paylines",
                        "kind": "line",
                        "direction": "left-to-right",
                        "minimum": 2,
                        "priority": 10,
                        "exclusive": false,
                        "overlap": true,
                        "within": "highest-per-path",
                        "symbols": [],
                        "awards": []
                    }]
                }
            },
            {
                "id": "hold-spin",
                "parent": "base",
                "independentWeights": [["A", 50], ["COIN", 50]],
                "gridEffects": {
                    "repeat": "none",
                    "limit": 0,
                    "actions": [{
                        "id": "lock-coin",
                        "kind": "lock",
                        "select": { "kind": "symbol", "id": "COIN" },
                        "values": [["10000000", 1], ["20000000", 1]],
                        "scope": "feature"
                    }]
                }
            }
        ],
        "features": [{
            "modeId": "hold-spin",
            "priority": 10,
            "trigger": {
                "symbolId": "COIN",
                "from": ["base"],
                "entryThreshold": 4,
                "timing": "initial"
            },
            "behavior": {
                "kind": "reset",
                "initialSpins": 3,
                "carryTriggerHolds": true,
                "fullGridBonus": "20000000",
                "multiplier": {
                    "initial": 1,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    })
}

#[test]
fn share_wager_ratio_computes_exact_rationals_across_cost_range() {
    assert_eq!(
        Share::wager_ratio(Amount(1_250_000), Amount(1_250_000)),
        share(1, 1)
    );
    assert_eq!(
        Share::wager_ratio(Amount(1_000_000), Amount(1_250_000)),
        share(4, 5)
    );
    assert_eq!(
        Share::wager_ratio(Amount(96_000_000), Amount(100_000_000)),
        share(24, 25)
    );
    assert_eq!(
        Share::wager_ratio(Amount(50_000_000), Amount(100_000_000)),
        share(1, 2)
    );
    assert_eq!(
        Share::wager_ratio(MAX_WAGER_COST, MAX_WAGER_COST),
        share(1, 1)
    );
    assert_eq!(
        Share::wager_ratio(BASE_WAGER, MAX_WAGER_COST),
        share(1, 10_000)
    );
}

#[test]
fn ante_bet_1_25x_feasibility_generation_and_breakdown_match_hand_calculated_rtp() {
    let snapshot = resolve_lines(&ante_bet_1_25x_draft().to_string()).unwrap();
    assert_eq!(snapshot.wager(), Amount(1_250_000));

    let prefix = [0x11_u8; 24];
    let seeds: Vec<Seed> = (0..64).map(|i| seed_for(prefix, i)).collect();
    let cap = Amount(10_000_000);
    let support = inspect_support(&snapshot, cap, 100, &seeds, 128).unwrap();

    // Observed payouts: 0, 0.5x (500k), 1.25x (1.25M), 2.5x (2.5M), 5x (5M).
    // Hand-calculated exact RTP at wager = 1.25M:
    //   1/4 * (0 / 1.25) + 1/4 * (0.5 / 1.25) + 1/4 * (1.25 / 1.25) + 1/4 * (2.5 / 1.25)
    //   = 0 + 1/4 * 2/5 + 1/4 * 1 + 1/4 * 2
    //   = 1/10 + 1/4 + 1/2 = (2 + 5 + 10) / 20 = 17/20 = 85%.
    let plan = PlanInput {
        cap,
        hit_rate: Some(share(3, 4)),
        rtp: Some(share(17, 20)),
        exacts: vec![
            ExactTarget {
                payout: Amount(0),
                probability: share(1, 4),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(500_000),
                probability: share(1, 4),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(1_250_000),
                probability: share(1, 4),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(2_500_000),
                probability: share(1, 4),
                minima: DiversityMinima::default(),
            },
        ],
        ranges: vec![],
    };
    let assessment = assess(&snapshot, &plan, &support);
    assert!(
        assessment.blockers.is_empty(),
        "unexpected blockers: {:?}",
        assessment.blockers
    );
    assert_eq!(assessment.export, ExportStatus::RequiresPoolVerification);
    let alloc = assessment.allocation.expect("feasible allocation");
    assert_eq!(alloc.hit_rate(), &share(3, 4));
    assert_eq!(alloc.rtp(), &share(17, 20));

    let settings = Settings {
        seed_prefix: prefix,
        seed_budget: 128,
        evidence_seeds: 64,
        enumeration_limit: 100,
        max_retained: 128,
        retention_policy: RetentionPolicy::GlobalLimit,
    };
    let run = Generation::prepare(&snapshot, &plan, settings).unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..128).unwrap();
    let pool = run.build_pool(&discovery).unwrap();
    assert!(pool.is_complete());
    assert_eq!(pool.assigned_hit_rate(), &share(3, 4));
    assert_eq!(pool.assigned_rtp(), &share(17, 20));

    let breakdown = run.breakdown(&discovery, None).unwrap();
    assert_eq!(breakdown.credited_rtp, share(17, 20));
    assert_eq!(breakdown.unexamined_rtp, Share::zero());
    let award_sum = breakdown
        .awards
        .iter()
        .fold(Share::zero(), |acc, (_, c)| &acc + &c.rtp);
    assert_eq!(award_sum, share(17, 20));
}

#[test]
fn buy_bonus_100x_range_mean_interpolation_and_50x_cap_rejection() {
    let snapshot = resolve_lines(&buy_free_spins_100x_draft(None).to_string()).unwrap();
    assert_eq!(snapshot.wager(), Amount(100_000_000));

    let prefix = [0x22_u8; 24];
    let seeds: Vec<Seed> = (0..256).map(|i| seed_for(prefix, i)).collect();

    // 1. Cap feasibility C1: 50x cap on 100x Buy Bonus at 96% RTP MUST be rejected
    //    with RtpOutsideBounds where maximum <= 1/2 (50%).
    let cap_50x = Amount(50_000_000);
    let support_50x = inspect_support(&snapshot, cap_50x, 100, &seeds, 256).unwrap();
    let impossible_plan = PlanInput {
        cap: cap_50x,
        hit_rate: Some(share(1, 1)),
        rtp: Some(share(96, 100)),
        exacts: vec![],
        ranges: vec![RangeTarget {
            lower: Amount(1_000_000),
            upper: cap_50x,
            probability: share(1, 1),
            mean: None,
            minima: DiversityMinima::default(),
            range_minima: DiversityMinima::default(),
        }],
    };
    let blocked = assess(&snapshot, &impossible_plan, &support_50x);
    assert_eq!(blocked.export, ExportStatus::Blocked);
    assert!(blocked.allocation.is_none());
    assert!(
        blocked.blockers.iter().any(|b| matches!(
            b,
            Blocker::RtpOutsideBounds {
                requested,
                maximum,
                ..
            } if *requested == share(96, 100) && *maximum <= share(1, 2)
        )),
        "expected RtpOutsideBounds with maximum <= 1/2 for 50x cap on 100x Buy Bonus, got {:?}",
        blocked.blockers
    );

    // 2. Under NaturalLimit policy, 50x cap does NOT clip or cap possible.maximum!
    let natural_snap =
        resolve_lines(&buy_free_spins_100x_draft(Some("natural-limit")).to_string()).unwrap();
    let natural_support = inspect_support(&natural_snap, cap_50x, 100, &seeds, 256).unwrap();
    let natural_plan = PlanInput {
        cap: cap_50x,
        hit_rate: Some(share(1, 1)),
        rtp: Some(share(96, 100)),
        exacts: vec![],
        ranges: vec![RangeTarget {
            lower: Amount(25_000_000),
            upper: Amount(200_000_000),
            probability: share(1, 1),
            mean: None,
            minima: DiversityMinima::default(),
            range_minima: DiversityMinima::default(),
        }],
    };
    let natural_assessment = assess(&natural_snap, &natural_plan, &natural_support);
    assert!(
        natural_assessment.blockers.is_empty(),
        "NaturalLimit must allow 96% RTP despite 50x nominal cap: {:?}",
        natural_assessment.blockers
    );
    let natural_alloc = natural_assessment.allocation.unwrap();
    assert_eq!(natural_alloc.rtp(), &share(96, 100));

    // 3. Explicit range.mean in 1x base-wager multiples + range linear interpolation at 100x cost.
    let cap_200x = Amount(200_000_000);
    let support_200x = inspect_support(&snapshot, cap_200x, 100, &seeds, 256).unwrap();

    // 3a. Out-of-bounds range.mean reports RangeMeanOutsideBounds in 1x base-wager multiples!
    let bad_mean_plan = PlanInput {
        cap: cap_200x,
        hit_rate: None,
        rtp: None,
        exacts: vec![ExactTarget {
            payout: Amount(0),
            probability: share(1, 10),
            minima: DiversityMinima::default(),
        }],
        ranges: vec![RangeTarget {
            lower: Amount(25_000_000),
            upper: Amount(150_000_000),
            probability: share(9, 10),
            mean: Some(share(175, 1)), // 175x base > 150x base upper bound
            minima: DiversityMinima::default(),
            range_minima: DiversityMinima::default(),
        }],
    };
    let bad_mean = assess(&snapshot, &bad_mean_plan, &support_200x);
    assert!(
        bad_mean.blockers.iter().any(|b| matches!(
            b,
            Blocker::RangeMeanOutsideBounds {
                requested,
                minimum,
                maximum,
                ..
            } if *requested == share(175, 1)
                && *minimum == share(25, 1)
                && *maximum == share(150, 1)
        )),
        "expected RangeMeanOutsideBounds in 1x base multiples, got {:?}",
        bad_mean.blockers
    );

    // 3b. Valid range.mean = 120x base on probability 4/5 -> exact RTP contribution = 4/5 * 120/100 = 24/25 = 96%!
    let fixed_mean_plan = PlanInput {
        cap: cap_200x,
        hit_rate: Some(share(4, 5)),
        rtp: Some(share(24, 25)),
        exacts: vec![ExactTarget {
            payout: Amount(0),
            probability: share(1, 5),
            minima: DiversityMinima::default(),
        }],
        ranges: vec![RangeTarget {
            lower: Amount(25_000_000),
            upper: Amount(200_000_000),
            probability: share(4, 5),
            mean: Some(share(120, 1)), // 120x base wager
            minima: DiversityMinima::default(),
            range_minima: DiversityMinima::default(),
        }],
    };
    let fixed_mean_assessment = assess(&snapshot, &fixed_mean_plan, &support_200x);
    assert!(
        fixed_mean_assessment.blockers.is_empty(),
        "unexpected blockers for fixed base-multiple range.mean: {:?}",
        fixed_mean_assessment.blockers
    );
    let fixed_alloc = fixed_mean_assessment.allocation.unwrap();
    assert_eq!(fixed_alloc.rtp(), &share(24, 25));
    // Independently verify allocated exact weights sum to exact RTP = 24/25 at 100x cost!
    let recomputed_rtp = fixed_alloc.exacts().iter().fold(Share::zero(), |acc, ex| {
        &acc + &(&ex.probability * &Share::wager_ratio(ex.payout, snapshot.wager()))
    });
    assert_eq!(recomputed_rtp, share(24, 25));

    // 3c. Flexible range without mean solves exact target RTP = 96/100 via linear interpolation!
    let interp_plan = PlanInput {
        cap: cap_200x,
        hit_rate: Some(share(9, 10)),
        rtp: Some(share(96, 100)),
        exacts: vec![ExactTarget {
            payout: Amount(0),
            probability: share(1, 10),
            minima: DiversityMinima::default(),
        }],
        ranges: vec![RangeTarget {
            lower: Amount(25_000_000),
            upper: Amount(200_000_000),
            probability: share(9, 10),
            mean: None,
            minima: DiversityMinima::default(),
            range_minima: DiversityMinima::default(),
        }],
    };
    let settings = Settings {
        seed_prefix: prefix,
        seed_budget: 256,
        evidence_seeds: 256,
        enumeration_limit: 100,
        max_retained: 256,
        retention_policy: RetentionPolicy::GlobalLimit,
    };
    let run = Generation::prepare(&snapshot, &interp_plan, settings).unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..256).unwrap();
    let pool = run.build_pool(&discovery).unwrap();
    assert!(pool.is_complete());
    assert_eq!(pool.assigned_rtp(), &share(96, 100));

    let breakdown = run.breakdown(&discovery, None).unwrap();
    assert_eq!(breakdown.credited_rtp, share(96, 100));
    let fs_feature = breakdown
        .features
        .iter()
        .find(|(path, _)| path == &["base", "free-spins"])
        .map(|(_, feat)| feat)
        .expect("free-spins feature stats");
    assert_eq!(fs_feature.entry_probability, share(1, 1));
    assert_eq!(fs_feature.rtp, share(96, 100));
}

#[test]
fn zero_spin_buy_bonus_reset_early_exit_succeeds_in_breakdown_and_diversity_fit() {
    let snapshot = resolve_lines(&buy_hold_spin_zero_spin_early_exit_draft().to_string()).unwrap();
    assert_eq!(snapshot.wager(), Amount(80_000_000));

    let cap = Amount(100_000_000);
    let prefix = [0x33_u8; 24];

    // Confirm every round has ZERO GridRevealed/CellsRevealed events and settles via carry-lock!
    let mut observed_payouts = BTreeSet::new();
    for i in 0..64_u32 {
        let round = play_resolved_round(
            &snapshot,
            seed_for(prefix, i),
            snapshot.default_rules(Some(cap)),
        )
        .unwrap();
        assert!(
            !round.events().iter().any(|e| matches!(
                e.payload,
                Payload::GridRevealed { .. } | Payload::CellsRevealed { .. }
            )),
            "expected zero GridRevealed/CellsRevealed events for ResetEarlyExit"
        );
        assert!(
            round.events().iter().any(|e| matches!(
                &e.payload,
                Payload::GridTransformed(change) if change.operation == "carry-lock"
            )),
            "expected carry-lock GridTransformed event"
        );
        if let Some(p) = round.allocation_payout() {
            observed_payouts.insert(p);
        }
    }
    assert!(observed_payouts.contains(&Amount(80_000_000)));
    assert!(observed_payouts.contains(&Amount(70_000_000)));
    assert!(observed_payouts.contains(&Amount(90_000_000)));

    // Build an exact plan covering 70x (1/4), 80x (1/2), 90x (1/4) at wager = 80x:
    // Exact RTP = (1/4 * 70 + 1/2 * 80 + 1/4 * 90) / 80 = 80 / 80 = 1/1 = 100%.
    let plan = PlanInput {
        cap,
        hit_rate: Some(share(1, 1)),
        rtp: Some(share(1, 1)),
        exacts: vec![
            ExactTarget {
                payout: Amount(70_000_000),
                probability: share(1, 4),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(80_000_000),
                probability: share(1, 2),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(90_000_000),
                probability: share(1, 4),
                minima: DiversityMinima::default(),
            },
        ],
        ranges: vec![],
    };
    let settings = Settings {
        seed_prefix: prefix,
        seed_budget: 256,
        evidence_seeds: 64,
        enumeration_limit: 100,
        max_retained: 256,
        retention_policy: RetentionPolicy::GlobalLimit,
    };
    let run = Generation::prepare(&snapshot, &plan, settings).unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..256).unwrap();

    let pool = run.build_pool(&discovery).unwrap();
    assert!(pool.is_complete());
    assert_eq!(pool.assigned_rtp(), &share(1, 1));

    // Breakdown must NOT return Error::InvalidTrace despite zero revealed grids!
    let breakdown = run.breakdown(&discovery, None).unwrap();
    assert_eq!(breakdown.credited_rtp, share(1, 1));
    assert_eq!(breakdown.unexamined_rtp, Share::zero());
    let hs_feature = breakdown
        .features
        .iter()
        .find(|(path, _)| path == &["base", "hold-spin"])
        .map(|(_, feat)| feat)
        .expect("hold-spin feature stats");
    assert_eq!(hs_feature.entry_probability, share(1, 1));
    assert_eq!(hs_feature.rtp, share(1, 1));

    // Diversity comparison AND actual fitting on payout = 80x (matching > 32 out of 1024 natural rounds:
    // C(4,2)/16 = 3/8 ≈ 384 matches) must succeed without Error::InvalidTrace!
    let (comparison, none_fit) = run
        .compare_diversity(&discovery, Amount(80_000_000), None)
        .unwrap();
    assert!(none_fit.is_none());
    assert_eq!(comparison.fit_block, None);
    assert!(comparison.matching >= comparison.minimum_matches);
    assert!(!comparison.rows.is_empty());

    let prefs = FitPreferences {
        priorities: BTreeMap::from([(Family::Symbols, 3), (Family::Experiences, 2)]),
        experience_minima: BTreeMap::new(),
    };
    let (fitted_cmp, fit) = run
        .compare_diversity(&discovery, Amount(80_000_000), Some(&prefs))
        .unwrap();
    let fit = fit.expect("expected diversity fit for zero-spin ResetEarlyExit bucket");
    assert!(fitted_cmp.fit_diagnostics.is_some());

    let fitted_run = run.with_diversity_fits(BTreeMap::from([(Amount(80_000_000), fit)]));
    let fitted_pool = fitted_run.build_pool(&discovery).unwrap();
    assert_eq!(fitted_pool.assigned_rtp(), &share(1, 1));
}
