use std::collections::BTreeMap;

use emotiona_contract::{
    Amount,
    composed::{BASE_WAGER, MAX_WAGER_COST, WagerMode},
    optimization::{
        AmountBounds, AwardBounds, CHECKPOINT_VERSION, Constraints, CountBounds, ExactLoss,
        FreeSpinsRuleBounds, GeneSpace, GeneSupport, GeneticConfig, GeneticEdits, GeneticSearch,
        GeneticSettings, GridCoinWeightBounds, GridCollectWeightsSpec, HoldSpinRuleBounds, Metrics,
        ModeGeneSettings, ModeInheritanceFlags, PriorityWeights, Search,
        Settings as LatticeSettings, TargetStopConfig, U32Bounds, measure_composed_training_cv,
        metrics_rtp_ppm,
    },
    resolution::resolve_lines,
    stream::Seed,
};
use serde_json::{Value, json};

fn seed_for(byte: u8) -> Seed {
    [byte; 32]
}

fn line_win_rules() -> Value {
    json!({
        "between": "sum",
        "stack": "highest",
        "wilds": [],
        "multipliers": [],
        "rules": [{
            "id": "lines",
            "kind": "line",
            "direction": "left-to-right",
            "minimum": 3,
            "priority": 10,
            "exclusive": false,
            "overlap": true,
            "within": "highest-per-path",
            "symbols": [],
            "awards": []
        }]
    })
}

fn standard_base_draft() -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "wager-opt-standard",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": line_win_rules(),
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "C", "S"],
                "strips": [
                    ["A", "B", "C", "A", "S", "B", "C", "A"],
                    ["B", "A", "C", "B", "S", "A", "C", "B"],
                    ["A", "C", "B", "S", "A", "B", "C", "A"],
                    ["C", "A", "B", "C", "A", "S", "B", "C"],
                    ["A", "B", "C", "A", "B", "C", "S", "A"]
                ],
                "lines": [
                    { "id": "top", "rows": [0, 0, 0, 0, 0] },
                    { "id": "mid", "rows": [1, 1, 1, 1, 1] },
                    { "id": "bot", "rows": [2, 2, 2, 2, 2] }
                ],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "A", "count": 4, "amount": ["5"], "quantize": "exact" },
                    { "symbolId": "A", "count": 5, "amount": ["12"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["1"], "quantize": "exact" },
                    { "symbolId": "B", "count": 4, "amount": ["3"], "quantize": "exact" },
                    { "symbolId": "C", "count": 3, "amount": ["0.5"], "quantize": "exact" }
                ]
            },
            {
                "id": "free-spins",
                "parent": "base"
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
                "initialSpins": 6,
                "retriggerThreshold": 3,
                "retriggerSpins": 3,
                "multiplier": {
                    "initial": 2,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    })
}

/// Ante Bet (`1.25x`) draft where:
/// - `ante-bet` inherits from `base` and overrides strips with boosted scatter density.
/// - `free-spins` inherits from `base` (so its awards match `ante-bet` while its strips differ).
fn ante_bet_draft() -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "wager-opt-ante-bet",
        "modeId": "ante-bet",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": line_win_rules(),
        "wagerMode": {
            "kind": "ante-bet",
            "id": "ante-bet",
            "cost": "1250000"
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "C", "S"],
                "strips": [
                    ["A", "B", "C", "A", "S", "B", "C", "A"],
                    ["B", "A", "C", "B", "S", "A", "C", "B"],
                    ["A", "C", "B", "S", "A", "B", "C", "A"],
                    ["C", "A", "B", "C", "A", "S", "B", "C"],
                    ["A", "B", "C", "A", "B", "C", "S", "A"]
                ],
                "lines": [
                    { "id": "top", "rows": [0, 0, 0, 0, 0] },
                    { "id": "mid", "rows": [1, 1, 1, 1, 1] },
                    { "id": "bot", "rows": [2, 2, 2, 2, 2] }
                ],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "A", "count": 4, "amount": ["5"], "quantize": "exact" },
                    { "symbolId": "A", "count": 5, "amount": ["12"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["1"], "quantize": "exact" },
                    { "symbolId": "B", "count": 4, "amount": ["3"], "quantize": "exact" },
                    { "symbolId": "C", "count": 3, "amount": ["0.5"], "quantize": "exact" }
                ]
            },
            {
                "id": "ante-bet",
                "parent": "base",
                "strips": [
                    ["A", "S", "C", "A", "S", "B", "C", "A"],
                    ["B", "S", "C", "B", "S", "A", "C", "B"],
                    ["A", "S", "B", "S", "A", "B", "C", "A"],
                    ["C", "A", "B", "S", "A", "S", "B", "C"],
                    ["A", "B", "S", "A", "B", "C", "S", "A"]
                ]
            },
            {
                "id": "free-spins",
                "parent": "base"
            }
        ],
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "S",
                "from": ["ante-bet"],
                "entryThreshold": 3,
                "timing": "initial"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 6,
                "retriggerThreshold": 3,
                "retriggerSpins": 3,
                "multiplier": {
                    "initial": 2,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    })
}

/// Buy Bonus Free Spins draft (`100x` default cost) where `free-spins` overrides strips and
/// awards (or optionally inherits base awards).
fn buy_free_spins_draft(
    cost_micros: u64,
    inherit_awards: bool,
    policy_kind: Option<&str>,
) -> Value {
    let mut fs_mode = json!({
        "id": "free-spins",
        "parent": "base",
        "strips": [
            ["A", "A", "B", "A", "C", "B", "A", "S"],
            ["A", "B", "A", "C", "A", "B", "S", "A"],
            ["A", "A", "C", "B", "A", "B", "A", "C"],
            ["A", "B", "A", "B", "C", "A", "B", "A"],
            ["A", "C", "B", "A", "A", "B", "C", "A"]
        ]
    });
    if !inherit_awards {
        fs_mode["awards"] = json!([
            { "symbolId": "A", "count": 3, "amount": ["6"], "quantize": "exact" },
            { "symbolId": "A", "count": 4, "amount": ["15"], "quantize": "exact" },
            { "symbolId": "A", "count": 5, "amount": ["40"], "quantize": "exact" },
            { "symbolId": "B", "count": 3, "amount": ["3"], "quantize": "exact" },
            { "symbolId": "B", "count": 4, "amount": ["8"], "quantize": "exact" },
            { "symbolId": "C", "count": 3, "amount": ["1.5"], "quantize": "exact" }
        ]);
    }
    let mut doc = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "wager-opt-buy-fs",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": line_win_rules(),
        "wagerMode": {
            "kind": "buy-bonus",
            "id": "buy-free-spins",
            "cost": cost_micros.to_string(),
            "featureModeId": "free-spins"
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "C", "S"],
                "strips": [
                    ["A", "B", "C", "A", "S", "B", "C", "A"],
                    ["B", "A", "C", "B", "S", "A", "C", "B"],
                    ["A", "C", "B", "S", "A", "B", "C", "A"],
                    ["C", "A", "B", "C", "A", "S", "B", "C"],
                    ["A", "B", "C", "A", "B", "C", "S", "A"]
                ],
                "lines": [
                    { "id": "top", "rows": [0, 0, 0, 0, 0] },
                    { "id": "mid", "rows": [1, 1, 1, 1, 1] },
                    { "id": "bot", "rows": [2, 2, 2, 2, 2] }
                ],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "A", "count": 4, "amount": ["5"], "quantize": "exact" },
                    { "symbolId": "A", "count": 5, "amount": ["12"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["1"], "quantize": "exact" },
                    { "symbolId": "B", "count": 4, "amount": ["3"], "quantize": "exact" },
                    { "symbolId": "C", "count": 3, "amount": ["0.5"], "quantize": "exact" }
                ]
            },
            fs_mode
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
                "initialSpins": 8,
                "retriggerThreshold": 3,
                "retriggerSpins": 2,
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
    if let Some(kind) = policy_kind {
        doc["maximumReturnPolicy"] = json!({ "version": 1, "kind": kind });
    }
    doc
}

/// Buy Bonus Hold & Spin draft (`80x`) with `carryTriggerHolds: true`, coin values, and `fullGridBonus`.
fn buy_hold_spin_draft(cost_micros: u64) -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "wager-opt-buy-hs",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": line_win_rules(),
        "wagerMode": {
            "kind": "buy-bonus",
            "id": "buy-hold-spin",
            "cost": cost_micros.to_string(),
            "featureModeId": "hold-spin"
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "C", "COIN"],
                "strips": [
                    ["A", "B", "C", "COIN", "A", "B"],
                    ["B", "A", "C", "COIN", "B", "A"],
                    ["A", "C", "B", "COIN", "A", "B"],
                    ["C", "A", "B", "COIN", "A", "B"],
                    ["A", "B", "C", "COIN", "A", "B"]
                ],
                "lines": [
                    { "id": "mid", "rows": [1, 1, 1, 1, 1] }
                ],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["2"], "quantize": "exact" }
                ]
            },
            {
                "id": "hold-spin",
                "parent": "base",
                "independentWeights": [["A", 5], ["B", 5], ["C", 5], ["COIN", 3]],
                "gridEffects": {
                    "repeat": "none",
                    "limit": 0,
                    "actions": [{
                        "id": "lock-coins",
                        "kind": "lock",
                        "select": { "kind": "symbol", "id": "COIN" },
                        "values": [
                            ["2000000", 5],
                            ["5000000", 3],
                            ["10000000", 2]
                        ],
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
                "entryThreshold": 6,
                "timing": "initial"
            },
            "behavior": {
                "kind": "reset",
                "initialSpins": 3,
                "carryTriggerHolds": true,
                "fullGridBonus": "100000000",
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

fn small_ga_config() -> GeneticConfig {
    GeneticConfig {
        preset: emotiona_contract::optimization::GeneticPreset::Custom,
        generations: 4,
        population_size: 8,
        training_rounds: 64,
        holdout_rounds: 256,
        holdout_top_k: 4,
        elitism_count: Some(2),
        tournament_size: Some(3),
        crossover_rate_ppm: Some(750_000),
        mutation_rate_ppm: Some(450_000),
        target_stop: None,
    }
}

fn empty_settings(seed_byte: u8, config: GeneticConfig) -> GeneticSettings {
    GeneticSettings {
        config,
        max_seconds: Some(60),
        sample_seed: seed_for(seed_byte),
        cap: Amount(500_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: None,
        priority: PriorityWeights::prioritize_rtp(),
        awards: Vec::new(),
        counts: Vec::new(),
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: None,
        feature_weights: None,
        strip_arrangements: Vec::new(),
        rule_awards: Vec::new(),
        rule_award_ties: Vec::new(),
        rule_award_order: Vec::new(),
        grid_refill_weights: None,
        grid_collect_weights: Vec::new(),
        free_spins_rules: None,
        mirror_feature_source: None,
        inherited_from_base: BTreeMap::new(),
        mode_genes: BTreeMap::new(),
        wager_cost: None,
        constraints: Constraints::default(),
    }
}

#[test]
fn exact_loss_dual_denominator_hand_calculated_at_100x_wager() {
    // I6: At 100x wager, RTP gap uses denominator (ODDS_GAP_DENOM * rounds * wager),
    // while hit-rate gap MUST use (ODDS_GAP_DENOM * rounds) independent of wager so
    // a 100x wager NEVER dilutes hit-rate loss by 100x.
    let wager_100x = Amount(100_000_000);

    // Case 1: Clean hand-derived exact fraction with BOTH non-zero RTP gap and non-zero hit gap.
    // - rounds = 100, wager = 100x (100_000_000)
    // - total_units = 9_100_000_000 -> realized RTP = 9_100_000_000 / (100 * 100_000_000) = 91% (910_000 ppm)
    // - target_rtp = 96% (960_000 ppm) -> rtp_gap = 0.05 -> rtpLoss = 0.05 / 0.05 = 1
    // - hits = 40 / 100 = 40% (400_000 ppm), target_hit = 50% (500_000 ppm) -> hit_gap = 0.10 -> hitLoss = 0.10 / 0.05 = 2
    // - weights = { rtp: 80, hit: 20, edits: 0, diversity: 0 } -> total_weight = 100
    // - ExactLoss = (80 * 1 + 20 * 2) / 100 = 120 / 100 = 6 / 5
    // (If hitLoss had been wrongly divided by 100x, it would have produced 201 / 250 instead of 6 / 5!)
    let m1 = Metrics::basic(100, 40, 9_100_000_000, 16).with_wager(wager_100x);
    assert_eq!(metrics_rtp_ppm(&m1), 910_000);
    let loss1 = ExactLoss::compute(
        &m1,
        0,
        10,
        Some(Amount(960_000)),
        Some(500_000),
        PriorityWeights {
            rtp: 80,
            hit: 20,
            edits: 0,
            diversity: 0,
        },
    );
    assert_eq!(
        loss1,
        ExactLoss {
            numerator: 6,
            denominator: 5,
        }
    );

    // Case 2: All four components active with non-trivial fractions at 100x wager.
    // - total_units = 9_350_000_000 -> RTP = 93.5% vs 96% -> gap = 2.5% -> rtpLoss = 1/2
    // - hits = 43 / 100 -> 43% vs 50% -> gap = 7% -> hitLoss = 7/5
    // - edits = 1 / 4 -> editsLoss = 1/4
    // - distinct_payouts = 12 -> deficit = 4 / 16 -> diversityLoss = 1/4
    // - weights = { rtp: 85, hit: 25, edits: 10, diversity: 10 }, total_weight = 130
    // - weighted sum = 85*(1/2) + 25*(7/5) + 10*(1/4) + 10*(1/4) = 85/2 + 35 + 5/2 + 5/2 = 165/2
    // - ExactLoss = (165/2) / 130 = 165 / 260 = 33 / 52
    let m2 = Metrics::basic(100, 43, 9_350_000_000, 12).with_wager(wager_100x);
    assert_eq!(metrics_rtp_ppm(&m2), 935_000);
    let loss2 = ExactLoss::compute(
        &m2,
        1,
        4,
        Some(Amount(960_000)),
        Some(500_000),
        PriorityWeights::prioritize_rtp(),
    );
    assert_eq!(
        loss2,
        ExactLoss {
            numerator: 33,
            denominator: 52,
        }
    );

    // Case 3: Extreme scale safety (512,000 rounds x 10,000x MAX_WAGER_COST) without overflow.
    // Exact 96% RTP: total_units = 512_000 * 10_000_000_000 * 96 / 100 = 4_915_200_000_000_000
    let extreme_total: u128 = 512_000_u128 * 9_600_000_000_u128;
    let m_extreme = Metrics::basic(512_000, 512_000, extreme_total, 16).with_wager(MAX_WAGER_COST);
    assert_eq!(metrics_rtp_ppm(&m_extreme), 960_000);
    let loss_extreme = ExactLoss::compute(
        &m_extreme,
        0,
        1,
        Some(Amount(960_000)),
        Some(1_000_000),
        PriorityWeights::prioritize_rtp(),
    );
    assert_eq!(loss_extreme, ExactLoss::zero());

    // Case 4: 1x parity check (scaling total_units by 100x and wager by 100x gives identical ExactLoss).
    let m_1x = Metrics::basic(100, 43, 93_500_000, 12).with_wager(BASE_WAGER);
    let loss_1x = ExactLoss::compute(
        &m_1x,
        1,
        4,
        Some(Amount(960_000)),
        Some(500_000),
        PriorityWeights::prioritize_rtp(),
    );
    assert_eq!(loss_1x, loss2);
}

#[test]
fn wire_format_omits_wager_and_wager_cost_on_1x_and_includes_on_alternate_wager() {
    let std_snap = resolve_lines(&standard_base_draft().to_string()).unwrap();
    let ante_snap = resolve_lines(&ante_bet_draft().to_string()).unwrap();
    let buy_snap =
        resolve_lines(&buy_free_spins_draft(100_000_000, false, None).to_string()).unwrap();

    // 1x GeneSupport omits wagerCost on JSON.
    let std_support = GeneSupport::for_snapshot(&std_snap);
    assert!(!std_support.wager_cost);
    let std_support_json = serde_json::to_value(&std_support).unwrap();
    assert!(std_support_json.get("wagerCost").is_none());

    // Alternate-wager GeneSupport includes wagerCost: true.
    for snap in [&ante_snap, &buy_snap] {
        let support = GeneSupport::for_snapshot(snap);
        assert!(support.wager_cost);
        let support_json = serde_json::to_value(&support).unwrap();
        assert_eq!(support_json["wagerCost"], json!(true));
    }

    // 1x Metrics omits wager on JSON and defaults to BASE_WAGER on deserialize.
    let m_1x = Metrics::basic(100, 25, 96_000_000, 8);
    assert_eq!(m_1x.wager, BASE_WAGER);
    let m_1x_json = serde_json::to_value(&m_1x).unwrap();
    assert!(m_1x_json.get("wager").is_none());
    let roundtrip_1x: Metrics = serde_json::from_value(m_1x_json).unwrap();
    assert_eq!(roundtrip_1x.wager, BASE_WAGER);

    // Alternate-wager Metrics includes wager on JSON and round-trips cleanly.
    let m_100x = Metrics::basic(100, 100, 9_600_000_000, 8).with_wager(Amount(100_000_000));
    let m_100x_json = serde_json::to_value(&m_100x).unwrap();
    assert_eq!(m_100x_json["wager"], json!("100000000"));
    let roundtrip_100x: Metrics = serde_json::from_value(m_100x_json).unwrap();
    assert_eq!(roundtrip_100x.wager, Amount(100_000_000));

    // GeneticEdits omits wagerCost when None and includes when Some.
    let edits_none = GeneticEdits::default();
    assert!(
        serde_json::to_value(&edits_none)
            .unwrap()
            .get("wagerCost")
            .is_none()
    );
    let edits_some = GeneticEdits {
        wager_cost: Some(Amount(80_000_000)),
        ..GeneticEdits::default()
    };
    assert_eq!(edits_some.len(), 1);
    assert_eq!(
        serde_json::to_value(&edits_some).unwrap()["wagerCost"],
        json!("80000000")
    );

    // Legacy v1 Search::new permanently rejects AnteBet and BuyBonus.
    let v1_settings = LatticeSettings {
        iterations: 4,
        max_seconds: None,
        samples: 8,
        sample_seed: seed_for(1),
        cap: Amount(500_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: None,
        awards: Vec::new(),
        counts: Vec::new(),
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        constraints: Constraints::default(),
        variants: None,
    };
    assert!(Search::new(&ante_snap, &v1_settings).is_none());
    assert!(Search::new(&buy_snap, &v1_settings).is_none());
}

#[test]
fn wager_aware_constraints_and_within_target_validation() {
    let buy_capped =
        resolve_lines(&buy_free_spins_draft(100_000_000, false, None).to_string()).unwrap();
    let buy_natural =
        resolve_lines(&buy_free_spins_draft(100_000_000, false, Some("natural-limit")).to_string())
            .unwrap();

    // 50x cap on 100x Buy Bonus cannot reach 96% max_rtp (max achievable RTP is 50%).
    let mut bad_cap = empty_settings(1, small_ga_config());
    bad_cap.cap = Amount(50_000_000);
    bad_cap.constraints.max_rtp = Some(Amount(960_000));
    assert!(!bad_cap.valid_for_snapshot(&buy_capped));
    assert!(GeneticSearch::new(&buy_capped, &bad_cap).is_none());

    // Under NaturalLimit policy, cap does not bound max_rtp.
    assert!(bad_cap.valid_for_snapshot(&buy_natural));
    assert!(GeneticSearch::new(&buy_natural, &bad_cap).is_some());

    // With 100x cap on 100x Buy Bonus, 96% max_rtp IS feasible (960_000 * 100x <= 100x * 1_000_000).
    let mut ok_cap = empty_settings(1, small_ga_config());
    ok_cap.cap = Amount(100_000_000);
    ok_cap.constraints.max_rtp = Some(Amount(960_000));
    assert!(ok_cap.valid_for_snapshot(&buy_capped));

    // within_target checks |total_units * 1e6 - target_rtp * rounds * wager| <= tol * rounds * wager.
    let mut tol_settings = empty_settings(2, small_ga_config());
    tol_settings.config.target_stop = Some(TargetStopConfig {
        rtp_tolerance_ppm: Some(5_000), // ±0.50pp
        hit_tolerance_ppm: None,
        confirm_rounds: Some(32_000),
    });
    let search = GeneticSearch::new(&buy_capped, &tol_settings).unwrap();
    // 96.50% exact boundary -> inside
    let at_edge = Metrics::basic(100, 100, 9_650_000_000, 8).with_wager(Amount(100_000_000));
    assert!(search.within_target(&at_edge));
    // 96.51% -> outside
    let past_edge = Metrics::basic(100, 100, 9_651_000_000, 8).with_wager(Amount(100_000_000));
    assert!(!search.within_target(&past_edge));
}

#[test]
fn ante_bet_fixed_price_optimization_with_explicit_false_feature_inheritance() {
    // C3: Ante Bet (1.25x) with boosted Ante reels AND explicit `false` feature `inheritedFromBase`
    // must be accepted cleanly, never mutate feature modes, and maintain exact mathHash parity.
    let draft = ante_bet_draft();
    let source = resolve_lines(&draft.to_string()).unwrap();
    let base_comp = source.composed().unwrap();

    let mut settings = empty_settings(11, small_ga_config());
    settings.cap = Amount(200_000_000);
    settings.target_rtp = Some(Amount(960_000));
    settings.target_hit_ppm = Some(300_000);
    settings.inherited_from_base.insert(
        "free-spins".into(),
        ModeInheritanceFlags {
            source: Some(false),
            awards: Some(false),
            lines: Some(false),
            win_rules: Some(false),
            grid_effects: Some(false),
        },
    );
    settings.awards = vec![
        AwardBounds {
            symbol_id: "A".into(),
            count: 3,
            min: Amount(1_000_000),
            max: Amount(4_000_000),
            increment: Amount(500_000),
        },
        AwardBounds {
            symbol_id: "B".into(),
            count: 3,
            min: Amount(500_000),
            max: Amount(2_000_000),
            increment: Amount(500_000),
        },
    ];
    settings.counts = vec![
        CountBounds {
            reel: 0,
            symbol_id: "A".into(),
            min: 1,
            max: 4,
        },
        CountBounds {
            reel: 0,
            symbol_id: "C".into(),
            min: 1,
            max: 4,
        },
    ];

    let search = GeneticSearch::new(&source, &settings).expect("AnteBet search must initialize");
    let state = search.run_all();
    let report = search.report(&state, None, false);

    assert!(report.holdout_verified);
    assert!(report.support.wager_cost);
    assert!(!report.ranked.is_empty());

    let edited = report
        .ranked
        .iter()
        .find(|c| c.edit_count > 0)
        .expect("should produce at least one mutated AnteBet candidate");
    assert_eq!(edited.training_metrics.wager, Amount(1_250_000));
    let hm = edited.holdout_metrics.as_ref().unwrap();
    assert_eq!(hm.wager, Amount(1_250_000));
    let conf = edited.holdout_confidence.unwrap();
    let holdout_rtp = metrics_rtp_ppm(hm);
    assert!(
        conf.rtp_low_ppm <= holdout_rtp && holdout_rtp <= conf.rtp_high_ppm,
        "wager-normalized 95% CI [{}, {}] must bracket holdout RTP {}",
        conf.rtp_low_ppm,
        conf.rtp_high_ppm,
        holdout_rtp
    );

    // Reconstruct snapshot from genome and verify mathHash + untouched feature mode.
    let (reconstructed, edits) = search.snapshot_for(&edited.genome).unwrap();
    assert_eq!(reconstructed.math_hash(), edited.snapshot_hash);
    assert_eq!(reconstructed.wager(), Amount(1_250_000));
    assert!(edits.wager_cost.is_none());
    let rec_comp = reconstructed.composed().unwrap();
    assert_eq!(
        rec_comp.feature_modes, base_comp.feature_modes,
        "mutating Ante Bet base awards/strips must never mutate feature modes"
    );

    // Re-resolve by applying award edits ONLY to the ante-bet mode (when awards-only edit exists)
    // and verify canonical mathHash parity with a fresh draft resolution.
    let mut award_only_genome = search.space().baseline_genome();
    award_only_genome.awards[0] = Amount(3_000_000);
    let (award_snap, _) = search.snapshot_for(&award_only_genome).unwrap();
    let mut updated_draft = draft.clone();
    updated_draft["modes"][1]["awards"] = json!([
        { "symbolId": "A", "count": 3, "amount": ["3"], "quantize": "exact" },
        { "symbolId": "A", "count": 4, "amount": ["5"], "quantize": "exact" },
        { "symbolId": "A", "count": 5, "amount": ["12"], "quantize": "exact" },
        { "symbolId": "B", "count": 3, "amount": ["1"], "quantize": "exact" },
        { "symbolId": "B", "count": 4, "amount": ["3"], "quantize": "exact" },
        { "symbolId": "C", "count": 3, "amount": ["0.5"], "quantize": "exact" }
    ]);
    let reresolved = resolve_lines(&updated_draft.to_string()).unwrap();
    assert_eq!(
        award_snap.math_hash(),
        reresolved.math_hash(),
        "Ante Bet candidate mathHash must match re-resolved draft with ante-bet-only override"
    );
}

#[test]
fn buy_bonus_fast_training_base_gene_exclusion_and_feature_optimization() {
    // 1. Buy Bonus Free Spins (100x) with overridden feature strips and awards.
    let buy_fs =
        resolve_lines(&buy_free_spins_draft(100_000_000, false, None).to_string()).unwrap();
    let probe_seeds = emotiona_contract::optimization::derive_seeds(b"cv-probe", seed_for(3), 64);
    assert!(
        measure_composed_training_cv(&buy_fs, &probe_seeds, Amount(500_000_000)).is_none(),
        "BuyBonus must bypass measure_composed_training_cv directly"
    );

    // GeneSupport::for_snapshot operates on snapshot alone (reports wager_cost + feature modes + base).
    let snap_support = GeneSupport::for_snapshot(&buy_fs);
    assert!(snap_support.wager_cost);
    assert!(snap_support.modes.contains_key("free-spins"));
    assert!(snap_support.awards);

    // GeneSpace::new excludes base-level genes for sections overridden by the bought feature.
    let mut bad_base_awards = empty_settings(4, small_ga_config());
    bad_base_awards.awards = vec![AwardBounds {
        symbol_id: "A".into(),
        count: 3,
        min: Amount(1_000_000),
        max: Amount(4_000_000),
        increment: Amount(500_000),
    }];
    assert!(
        GeneSpace::new(&buy_fs, &bad_base_awards).is_none(),
        "BuyBonus must reject base awards when bought feature overrides awards"
    );

    let mut bad_base_counts = empty_settings(4, small_ga_config());
    bad_base_counts.counts = vec![
        CountBounds {
            reel: 0,
            symbol_id: "A".into(),
            min: 1,
            max: 4,
        },
        CountBounds {
            reel: 0,
            symbol_id: "B".into(),
            min: 1,
            max: 4,
        },
    ];
    assert!(
        GeneSpace::new(&buy_fs, &bad_base_counts).is_none(),
        "BuyBonus must reject base reel_counts when bought feature overrides strips"
    );

    // When the bought feature DOES inherit awards, base awards ARE allowed and propagate to the feature!
    let buy_fs_inh =
        resolve_lines(&buy_free_spins_draft(100_000_000, true, None).to_string()).unwrap();
    let mut ok_inh_awards = empty_settings(4, small_ga_config());
    ok_inh_awards.inherited_from_base.insert(
        "free-spins".into(),
        ModeInheritanceFlags {
            source: Some(false),
            awards: Some(true),
            lines: None,
            win_rules: None,
            grid_effects: None,
        },
    );
    ok_inh_awards.awards = vec![AwardBounds {
        symbol_id: "A".into(),
        count: 3,
        min: Amount(1_000_000),
        max: Amount(4_000_000),
        increment: Amount(500_000),
    }];
    let inh_space = GeneSpace::new(&buy_fs_inh, &ok_inh_awards)
        .expect("BuyBonus must allow base awards when bought feature inherits awards");
    assert!(inh_space.support().awards);
    assert!(!inh_space.support().reel_counts);
    let mut g = inh_space.baseline_genome();
    g.awards[0] = Amount(3_000_000);
    let (patched, _) = inh_space.snapshot_for(&g).unwrap();
    assert_eq!(
        patched.composed().unwrap().feature_modes[0].awards[0].amount,
        Amount(3_000_000)
    );

    // Fixed-price BuyBonus Free Spins optimization using feature-mode genes.
    let mut fs_settings = empty_settings(5, small_ga_config());
    fs_settings.mode_genes.insert(
        "free-spins".into(),
        ModeGeneSettings {
            awards: vec![AwardBounds {
                symbol_id: "A".into(),
                count: 3,
                min: Amount(3_000_000),
                max: Amount(12_000_000),
                increment: Amount(1_000_000),
            }],
            free_spins_rules: Some(FreeSpinsRuleBounds {
                initial_spins: Some(U32Bounds { min: 4, max: 14 }),
                retrigger_spins: None,
                initial_multiplier: Some(U32Bounds { min: 1, max: 3 }),
                multiplier_increment: None,
            }),
            ..ModeGeneSettings::default()
        },
    );
    let fs_search = GeneticSearch::new(&buy_fs, &fs_settings).unwrap();
    assert!(!fs_search.space().support().awards);
    assert!(!fs_search.space().support().reel_counts);
    assert!(fs_search.space().support().wager_cost);
    let fs_state = fs_search.run_all();
    assert!(
        !fs_state.is_training_cv_enabled(),
        "BuyBonus Free Spins must bypass training CV and run measure_seeds_fast directly"
    );
    let fs_report = fs_search.report(&fs_state, None, false);
    assert!(fs_report.holdout_verified);
    let best_fs = fs_report.ranked.first().unwrap();
    assert_eq!(best_fs.training_metrics.wager, Amount(100_000_000));
    let hm_fs = best_fs.holdout_metrics.as_ref().unwrap();
    assert_eq!(hm_fs.wager, Amount(100_000_000));
    let conf_fs = best_fs.holdout_confidence.unwrap();
    let rtp_fs = metrics_rtp_ppm(hm_fs);
    assert!(conf_fs.rtp_low_ppm <= rtp_fs && rtp_fs <= conf_fs.rtp_high_ppm);

    // 2. Buy Bonus Hold & Spin (80x) optimization with coin weights + Hold & Spin rules.
    let buy_hs = resolve_lines(&buy_hold_spin_draft(80_000_000).to_string()).unwrap();
    assert!(measure_composed_training_cv(&buy_hs, &probe_seeds, Amount(500_000_000)).is_none());
    let mut hs_settings = empty_settings(6, small_ga_config());
    hs_settings.mode_genes.insert(
        "hold-spin".into(),
        ModeGeneSettings {
            grid_coin_weights: vec![GridCollectWeightsSpec {
                action_id: "lock-coins".into(),
                baseline: vec![
                    (Amount(2_000_000), 5),
                    (Amount(5_000_000), 3),
                    (Amount(10_000_000), 2),
                ],
                bounds: vec![
                    GridCoinWeightBounds {
                        amount: Amount(2_000_000),
                        min: 1,
                        max: 10,
                    },
                    GridCoinWeightBounds {
                        amount: Amount(10_000_000),
                        min: 1,
                        max: 10,
                    },
                ],
            }],
            hold_spin_rules: Some(HoldSpinRuleBounds {
                initial_spins: Some(U32Bounds { min: 2, max: 5 }),
                full_grid_bonus: Some(AmountBounds {
                    min: Amount(50_000_000),
                    max: Amount(200_000_000),
                    increment: Amount(25_000_000),
                }),
                initial_multiplier: None,
                multiplier_increment: None,
            }),
            ..ModeGeneSettings::default()
        },
    );
    let hs_search = GeneticSearch::new(&buy_hs, &hs_settings).unwrap();
    let hs_state = hs_search.run_all();
    assert!(!hs_state.is_training_cv_enabled());
    let hs_report = hs_search.report(&hs_state, None, false);
    assert!(hs_report.holdout_verified);
    let best_hs = hs_report.ranked.first().unwrap();
    assert_eq!(best_hs.training_metrics.wager, Amount(80_000_000));
    assert_eq!(
        best_hs.holdout_metrics.as_ref().unwrap().wager,
        Amount(80_000_000)
    );
    let (hs_snap, _) = hs_search.snapshot_for(&best_hs.genome).unwrap();
    assert_eq!(hs_snap.math_hash(), best_hs.snapshot_hash);
}

#[test]
fn wager_cost_only_price_discovery_converges_to_target_rtp_with_exact_math_hash_parity() {
    // Start Buy Bonus Free Spins at 180x (way overpriced relative to its natural payout),
    // lock ALL mechanics genes, unlock ONLY `wager_cost` in 20x..=200x (1x step) with edits weight 0,
    // and verify the optimizer discovers the fair price hitting 96% RTP within tight tolerance!
    let draft = buy_free_spins_draft(180_000_000, false, Some("capped-continuation"));
    let source = resolve_lines(&draft.to_string()).unwrap();

    let mut cfg = small_ga_config();
    cfg.generations = 12;
    cfg.population_size = 16;
    cfg.training_rounds = 256;
    cfg.holdout_rounds = 2_048;
    cfg.holdout_top_k = 6;

    let mut settings = empty_settings(42, cfg);
    settings.target_rtp = Some(Amount(960_000));
    settings.target_hit_ppm = None;
    settings.priority = PriorityWeights {
        rtp: 100,
        hit: 0,
        edits: 0,
        diversity: 0,
    };
    settings.wager_cost = Some(AmountBounds {
        min: Amount(20_000_000),
        max: Amount(200_000_000),
        increment: Amount(1_000_000),
    });

    let search = GeneticSearch::new(&source, &settings).unwrap();
    assert_eq!(search.space().eligible_edits(), 1);
    assert!(search.space().has_adjustable_genes());

    let state = search.run_all();
    assert!(!state.is_training_cv_enabled());
    let report = search.report(&state, None, false);
    assert!(report.holdout_verified);

    let baseline_hm = report.baseline_metrics.as_ref().unwrap();
    let baseline_rtp = metrics_rtp_ppm(baseline_hm);
    let best = report.ranked.first().unwrap();
    let best_hm = best.holdout_metrics.as_ref().unwrap();
    let best_rtp = metrics_rtp_ppm(best_hm);

    // Must have adjusted ONLY wager_cost (1 edit, zero mechanics edits).
    let discovered_cost = best
        .edits
        .wager_cost
        .expect("price discovery must edit wager_cost");
    assert_eq!(best.edits.len(), 1);
    assert_eq!(best.edit_count, 1);
    assert_ne!(discovered_cost, Amount(180_000_000));
    assert!(discovered_cost >= Amount(20_000_000) && discovered_cost <= Amount(200_000_000));
    assert_eq!(discovered_cost.0 % 1_000_000, 0);
    assert_eq!(best_hm.wager, discovered_cost);
    assert_eq!(best.training_metrics.wager, discovered_cost);

    // Must converge close to 96% RTP (far closer than the overpriced 180x baseline).
    let baseline_gap = baseline_rtp.abs_diff(960_000);
    let best_gap = best_rtp.abs_diff(960_000);
    assert!(
        best_gap < baseline_gap,
        "discovered cost {}x (RTP {} ppm) must beat 180x baseline (RTP {} ppm)",
        discovered_cost.0 / 1_000_000,
        best_rtp,
        baseline_rtp
    );
    assert!(
        best_gap <= 35_000,
        "price-discovery holdout RTP ({best_rtp} ppm at {}x) should land within ±3.5pp of 960,000 ppm",
        discovered_cost.0 / 1_000_000
    );

    // Exact mathHash parity with re-resolving the original draft with ONLY `wagerMode.cost` updated!
    let (reconstructed, _) = search.snapshot_for(&best.genome).unwrap();
    assert_eq!(reconstructed.math_hash(), best.snapshot_hash);
    assert_eq!(
        reconstructed.wager_mode(),
        Some(&WagerMode::BuyBonus {
            id: "buy-free-spins".into(),
            cost: discovered_cost,
            feature_mode_id: "free-spins".into(),
        })
    );
    assert_eq!(
        reconstructed.maximum_return_policy(),
        source.maximum_return_policy()
    );
    let mut updated_draft = draft.clone();
    updated_draft["wagerMode"]["cost"] = json!(discovered_cost.0.to_string());
    let reresolved = resolve_lines(&updated_draft.to_string()).unwrap();
    assert_eq!(
        reconstructed.math_hash(),
        reresolved.math_hash(),
        "wager_cost candidate mathHash must match re-resolved draft verbatim"
    );
}

#[test]
fn wager_cost_bounds_validation_rejects_invalid_and_1x_configs() {
    let std_snap = resolve_lines(&standard_base_draft().to_string()).unwrap();
    let buy_snap =
        resolve_lines(&buy_free_spins_draft(100_000_000, false, None).to_string()).unwrap();

    // 1x snapshot rejects wager_cost gene.
    let mut s_1x = empty_settings(1, small_ga_config());
    s_1x.wager_cost = Some(AmountBounds {
        min: BASE_WAGER,
        max: Amount(10_000_000),
        increment: BASE_WAGER,
    });
    assert!(!s_1x.valid_for_snapshot(&std_snap));
    assert!(GeneSpace::new(&std_snap, &s_1x).is_none());
    assert!(GeneticSearch::new(&std_snap, &s_1x).is_none());

    // Invalid bounds on BuyBonus.
    let invalid_bounds = [
        // Below BASE_WAGER
        AmountBounds {
            min: Amount(500_000),
            max: Amount(200_000_000),
            increment: Amount(500_000),
        },
        // Above MAX_WAGER_COST
        AmountBounds {
            min: Amount(50_000_000),
            max: Amount(MAX_WAGER_COST.0 + 1_000_000),
            increment: Amount(1_000_000),
        },
        // min > max
        AmountBounds {
            min: Amount(120_000_000),
            max: Amount(80_000_000),
            increment: Amount(1_000_000),
        },
        // zero increment
        AmountBounds {
            min: Amount(50_000_000),
            max: Amount(150_000_000),
            increment: Amount(0),
        },
        // baseline (100x) outside [20x, 80x]
        AmountBounds {
            min: Amount(20_000_000),
            max: Amount(80_000_000),
            increment: Amount(1_000_000),
        },
        // baseline (100x) not a multiple of 3x increment
        AmountBounds {
            min: Amount(30_000_000),
            max: Amount(150_000_000),
            increment: Amount(3_000_000),
        },
    ];
    for bad in invalid_bounds {
        let mut s = empty_settings(2, small_ga_config());
        s.wager_cost = Some(bad);
        assert!(
            GeneSpace::new(&buy_snap, &s).is_none(),
            "expected invalid wager_cost bounds {bad:?} to be rejected"
        );
    }
}

#[test]
fn checkpoint_v4_round_trip_resume_and_stale_v3_rejection() {
    let buy_snap =
        resolve_lines(&buy_free_spins_draft(100_000_000, false, None).to_string()).unwrap();
    let mut settings = empty_settings(77, small_ga_config());
    settings.wager_cost = Some(AmountBounds {
        min: Amount(20_000_000),
        max: Amount(200_000_000),
        increment: Amount(5_000_000),
    });
    let search = GeneticSearch::new(&buy_snap, &settings).unwrap();

    // Uninterrupted run.
    let full_state = search.run_all();
    let full_report = search.report(&full_state, None, false);

    // Step-by-step run with JSON checkpoint round-trip after Gen 1.
    let mut state = search.initial_checkpoint();
    assert_eq!(CHECKPOINT_VERSION, 4);
    assert_eq!(state.version, 4);
    assert!(search.step(&mut state)); // Gen 0
    assert!(search.step(&mut state)); // Gen 1
    assert_eq!(state.completed_steps, 2);

    let serialized = serde_json::to_vec(&state).unwrap();
    let mut resumed: emotiona_contract::optimization::GeneticCheckpoint =
        serde_json::from_slice(&serialized).unwrap();
    assert!(resumed.is_compatible(2, buy_snap.math_hash()));

    // Verify stale v1, v2, and v3 checkpoints are rejected.
    for stale_version in [1_u8, 2_u8, 3_u8] {
        let mut stale = resumed.clone();
        stale.version = stale_version;
        assert!(
            !stale.is_compatible(2, buy_snap.math_hash()),
            "stale v{stale_version} checkpoint must be rejected under CHECKPOINT_VERSION = 4"
        );
    }

    while search.step(&mut resumed) {}
    let resumed_report = search.report(&resumed, None, false);
    assert_eq!(
        resumed_report, full_report,
        "resumed v4 checkpoint report must match uninterrupted run bit-for-bit"
    );
}
