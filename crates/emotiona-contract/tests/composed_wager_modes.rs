use emotiona_contract::{
    Amount,
    composed::{
        BASE_WAGER, EVALUATOR_VERSION as COMPOSED_VERSION, ForcedComposedOptions, MAX_STEPS_V8,
        MAX_WAGER_COST, WagerMode, fast_outcome_with_draws, forced_composed_round,
    },
    feasibility::{
        Blocker, ExactTarget, ExportStatus, PlanInput, Share, SupportError, assess, inspect_support,
    },
    generation::{Error as GenerationError, Generation, Settings as GenerationSettings},
    lines::EnumerationError,
    maximum_return::PolicyKind,
    optimization::{
        Constraints, GeneSpace, GeneSupport, GeneticConfig, GeneticSearch, GeneticSettings,
        PriorityWeights, Search, Settings as LatticeSettings,
    },
    resolution::{read_canonical_lines, resolve_lines},
    round::{Payload, RoundError, Rules, play_resolved_round},
    stream::Seed,
};
use serde_json::{Value, json};
use std::collections::BTreeSet;

fn seed_for(index: u64) -> Seed {
    let mut seed = [0_u8; 32];
    seed[..8].copy_from_slice(&index.to_be_bytes());
    seed[8..16].copy_from_slice(b"wgr-mode");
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

fn cluster_win_rules() -> Value {
    json!({
        "between": "sum",
        "stack": "highest",
        "wilds": [],
        "multipliers": [],
        "rules": [{
            "id": "clusters",
            "kind": "cluster",
            "direction": "left-to-right",
            "minimum": 4,
            "priority": 10,
            "exclusive": false,
            "overlap": true,
            "within": "highest-per-path",
            "symbols": ["a"],
            "adjacency": "orthogonal",
            "awards": [{ "count": 4, "amount": "1500000" }]
        }]
    })
}

fn standard_base_draft() -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": COMPOSED_VERSION,
        "streamVersion": 1,
        "id": "wager-modes-demo",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "modes": [
            {
                "id": "base",
                "symbols": ["a", "b", "coin", "star"],
                "strips": [
                    ["a", "b", "coin", "star"],
                    ["a", "b", "coin", "star"],
                    ["a", "b", "coin", "star"],
                    ["a", "b", "coin", "star"],
                    ["a", "b", "coin", "star"]
                ],
                "lines": [
                    { "id": "mid", "rows": [1, 1, 1, 1, 1] },
                    { "id": "top", "rows": [0, 0, 0, 0, 0] }
                ],
                "awards": [
                    { "symbolId": "a", "count": 3, "amount": ["1"], "quantize": "exact" },
                    { "symbolId": "b", "count": 3, "amount": ["2"], "quantize": "exact" }
                ],
                "winRules": line_win_rules(),
                "gridEffects": {
                    "repeat": "cascade",
                    "limit": 2,
                    "refill": [["a", 4], ["b", 3], ["coin", 2], ["star", 1]],
                    "actions": [
                        { "id": "spin-hold", "kind": "hold", "select": { "kind": "symbol", "id": "star" }, "scope": "spin" }
                    ]
                }
            },
            {
                "id": "free-spins",
                "parent": "base",
                "strips": [
                    ["a", "a", "star"],
                    ["a", "a", "star"],
                    ["a", "a", "star"],
                    ["a", "b", "star"],
                    ["a", "b", "star"]
                ],
                "awards": [
                    { "symbolId": "a", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "b", "count": 3, "amount": ["4"], "quantize": "exact" }
                ],
                "gridEffects": null
            },
            {
                "id": "hold-spin",
                "parent": "base",
                "independentWeights": [["a", 7], ["coin", 3]],
                "winRules": line_win_rules(),
                "gridEffects": {
                    "repeat": "none",
                    "limit": 0,
                    "actions": [{
                        "id": "lock-coins",
                        "kind": "lock",
                        "select": { "kind": "symbol", "id": "coin" },
                        "values": [["1000000", 3], ["5000000", 1]]
                    }]
                }
            }
        ],
        "features": [
            {
                "modeId": "free-spins",
                "priority": 100,
                "trigger": {
                    "symbolId": "star",
                    "from": ["base"],
                    "entryThreshold": 3,
                    "timing": "settled"
                },
                "behavior": {
                    "kind": "additive",
                    "initialSpins": 5,
                    "retriggerThreshold": 3,
                    "retriggerSpins": 2,
                    "multiplier": {
                        "initial": 1,
                        "increment": 1,
                        "stepOn": "spin",
                        "resetPerSpin": false,
                        "multiplyCoins": false
                    }
                }
            },
            {
                "modeId": "hold-spin",
                "priority": 50,
                "trigger": {
                    "symbolId": "coin",
                    "from": ["base"],
                    "entryThreshold": 6,
                    "timing": "settled"
                },
                "behavior": {
                    "kind": "reset",
                    "initialSpins": 3,
                    "carryTriggerHolds": true,
                    "fullGridBonus": "50000000",
                    "multiplier": {
                        "initial": 1,
                        "increment": 0,
                        "stepOn": "spin",
                        "resetPerSpin": false,
                        "multiplyCoins": true
                    }
                }
            }
        ]
    })
}

fn ante_bet_draft() -> Value {
    json!({
        "version": 1,
        "evaluatorVersion": COMPOSED_VERSION,
        "streamVersion": 1,
        "id": "wager-modes-demo",
        "modeId": "ante-bet",
        "dimensions": { "reels": 5, "rows": 3 },
        "wagerMode": {
            "kind": "ante-bet",
            "id": "ante-bet",
            "cost": "1250000"
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["a", "b", "coin", "star"],
                "strips": [
                    ["a", "b", "coin", "star"],
                    ["a", "b", "coin", "star"],
                    ["a", "b", "coin", "star"],
                    ["a", "b", "coin", "star"],
                    ["a", "b", "coin", "star"]
                ],
                "lines": [
                    { "id": "mid", "rows": [1, 1, 1, 1, 1] },
                    { "id": "top", "rows": [0, 0, 0, 0, 0] }
                ],
                "awards": [
                    { "symbolId": "a", "count": 3, "amount": ["1"], "quantize": "exact" },
                    { "symbolId": "b", "count": 3, "amount": ["2"], "quantize": "exact" }
                ],
                "winRules": line_win_rules(),
                "gridEffects": {
                    "repeat": "cascade",
                    "limit": 2,
                    "refill": [["a", 4], ["b", 3], ["coin", 2], ["star", 1]],
                    "actions": [
                        { "id": "spin-hold", "kind": "hold", "select": { "kind": "symbol", "id": "star" }, "scope": "spin" }
                    ]
                }
            },
            {
                "id": "ante-bet",
                "parent": "base",
                "strips": [
                    ["a", "star", "coin", "star"],
                    ["a", "star", "coin", "star"],
                    ["a", "star", "coin", "star"],
                    ["a", "b", "coin", "star"],
                    ["a", "b", "coin", "star"]
                ]
            },
            {
                "id": "free-spins",
                "parent": "base",
                "strips": [
                    ["a", "a", "star"],
                    ["a", "a", "star"],
                    ["a", "a", "star"],
                    ["a", "b", "star"],
                    ["a", "b", "star"]
                ],
                "awards": [
                    { "symbolId": "a", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "b", "count": 3, "amount": ["4"], "quantize": "exact" }
                ],
                "gridEffects": null
            }
        ],
        "features": [
            {
                "modeId": "free-spins",
                "priority": 100,
                "trigger": {
                    "symbolId": "star",
                    "from": ["ante-bet"],
                    "entryThreshold": 3,
                    "timing": "settled"
                },
                "behavior": {
                    "kind": "additive",
                    "initialSpins": 5,
                    "retriggerThreshold": 3,
                    "retriggerSpins": 2,
                    "multiplier": {
                        "initial": 1,
                        "increment": 1,
                        "stepOn": "spin",
                        "resetPerSpin": false,
                        "multiplyCoins": false
                    }
                }
            }
        ]
    })
}

fn buy_free_spins_draft(cascading: bool, policy: Option<&str>) -> Value {
    let fs_grid = if cascading {
        json!({
            "repeat": "cascade",
            "limit": 3,
            "refill": [["a", 4], ["b", 3], ["star", 1]],
            "actions": []
        })
    } else {
        Value::Null
    };
    let mult = if cascading {
        json!({
            "initial": 1,
            "increment": 1,
            "stepOn": "cascade",
            "resetPerSpin": true,
            "multiplyCoins": false
        })
    } else {
        json!({
            "initial": 1,
            "increment": 1,
            "stepOn": "spin",
            "resetPerSpin": false,
            "multiplyCoins": false
        })
    };
    let mut draft = json!({
        "version": 1,
        "evaluatorVersion": COMPOSED_VERSION,
        "streamVersion": 1,
        "id": "wager-modes-demo",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "wagerMode": {
            "kind": "buy-bonus",
            "id": "buy-free-spins",
            "cost": "100000000",
            "featureModeId": "free-spins"
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["a", "b", "star"],
                "strips": [
                    ["a", "b", "star"],
                    ["a", "b", "star"],
                    ["a", "b", "star"],
                    ["a", "b", "star"],
                    ["a", "b", "star"]
                ],
                "lines": [
                    { "id": "mid", "rows": [1, 1, 1, 1, 1] },
                    { "id": "top", "rows": [0, 0, 0, 0, 0] }
                ],
                "awards": [
                    { "symbolId": "a", "count": 3, "amount": ["1"], "quantize": "exact" },
                    { "symbolId": "b", "count": 3, "amount": ["2"], "quantize": "exact" }
                ],
                "winRules": line_win_rules(),
                "gridEffects": {
                    "repeat": "cascade",
                    "limit": 2,
                    "refill": [["a", 4], ["b", 3], ["star", 1]],
                    "actions": []
                }
            },
            {
                "id": "free-spins",
                "parent": "base",
                "strips": [
                    ["a", "a", "b", "star"],
                    ["a", "a", "b", "star"],
                    ["a", "a", "b", "star"],
                    ["a", "b", "b", "star"],
                    ["a", "b", "b", "star"]
                ],
                "awards": [
                    { "symbolId": "a", "count": 3, "amount": ["2"], "quantize": "exact" },
                    { "symbolId": "b", "count": 3, "amount": ["4"], "quantize": "exact" }
                ],
                "gridEffects": fs_grid
            }
        ],
        "features": [{
            "modeId": "free-spins",
            "priority": 100,
            "trigger": {
                "symbolId": "star",
                "from": ["base"],
                "entryThreshold": 3,
                "timing": "settled"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 5,
                "retriggerThreshold": 3,
                "retriggerSpins": 2,
                "multiplier": mult
            }
        }]
    });
    if let Some(kind) = policy {
        draft["maximumReturnPolicy"] = json!({ "version": 1, "kind": kind });
    }
    draft
}

fn buy_hold_spin_draft(
    carry_trigger_holds: bool,
    entry_threshold: usize,
    layout: Option<Value>,
    policy: Option<&str>,
) -> Value {
    let mut draft = json!({
        "version": 1,
        "evaluatorVersion": COMPOSED_VERSION,
        "streamVersion": 1,
        "id": "wager-modes-demo",
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "wagerMode": {
            "kind": "buy-bonus",
            "id": "buy-hold-spin",
            "cost": "80000000",
            "featureModeId": "hold-spin"
        },
        "modes": [
            {
                "id": "base",
                "symbols": ["a", "coin"],
                "strips": [
                    ["a", "coin"],
                    ["a", "coin"],
                    ["a", "coin"],
                    ["a", "coin"],
                    ["a", "coin"]
                ],
                "lines": [
                    { "id": "top", "rows": [0, 0, 0, 0, 0] }
                ],
                "awards": [
                    { "symbolId": "a", "count": 3, "amount": ["1"], "quantize": "exact" }
                ],
                "winRules": line_win_rules()
            },
            {
                "id": "hold-spin",
                "parent": "base",
                "independentWeights": [["a", 7], ["coin", 3]],
                "winRules": line_win_rules(),
                "gridEffects": {
                    "repeat": "none",
                    "limit": 0,
                    "actions": [{
                        "id": "lock-coins",
                        "kind": "lock",
                        "select": { "kind": "symbol", "id": "coin" },
                        "values": [["1000000", 3], ["5000000", 1]]
                    }]
                }
            }
        ],
        "features": [{
            "modeId": "hold-spin",
            "priority": 50,
            "trigger": {
                "symbolId": "coin",
                "from": ["base"],
                "entryThreshold": entry_threshold,
                "timing": "settled"
            },
            "behavior": {
                "kind": "reset",
                "initialSpins": 3,
                "carryTriggerHolds": carry_trigger_holds,
                "fullGridBonus": "50000000",
                "multiplier": {
                    "initial": 1,
                    "increment": 0,
                    "stepOn": "spin",
                    "resetPerSpin": false,
                    "multiplyCoins": true
                }
            }
        }]
    });
    if let Some(l) = layout {
        draft["layout"] = l;
    }
    if let Some(kind) = policy {
        draft["maximumReturnPolicy"] = json!({ "version": 1, "kind": kind });
    }
    draft
}

#[test]
fn canonical_tuple_is_8_elements_without_wager_mode_and_9_with_wager_mode() {
    let base = resolve_lines(&standard_base_draft().to_string()).expect("standard 1x resolves");
    assert_eq!(base.wager(), BASE_WAGER);
    assert_eq!(base.wager_mode(), None);
    let base_tuple: Vec<Value> = serde_json::from_slice(base.canonical_math()).unwrap();
    assert_eq!(base_tuple.len(), 8);
    let reopened_base = read_canonical_lines(base.canonical_math()).unwrap();
    assert_eq!(reopened_base.math_hash(), base.math_hash());
    assert_eq!(reopened_base.wager(), BASE_WAGER);
    assert_eq!(reopened_base.wager_mode(), None);

    // Reject a 9th `null` element in canonical composed math.
    let mut with_null = base_tuple.clone();
    with_null.push(Value::Null);
    let null_bytes = serde_json::to_vec(&with_null).unwrap();
    assert!(
        read_canonical_lines(&null_bytes).is_err(),
        "9th null element must be rejected"
    );

    // Ante Bet -> 9 elements.
    let ante = resolve_lines(&ante_bet_draft().to_string()).expect("ante bet resolves");
    assert_eq!(ante.wager(), Amount(1_250_000));
    assert_eq!(
        ante.wager_mode(),
        Some(&WagerMode::AnteBet {
            id: "ante-bet".into(),
            cost: Amount(1_250_000),
        })
    );
    assert!(ante.wager_mode().unwrap().is_ante_bet());
    assert!(!ante.wager_mode().unwrap().is_buy_bonus());
    assert_eq!(ante.wager_mode().unwrap().feature_mode_id(), None);
    let ante_tuple: Vec<Value> = serde_json::from_slice(ante.canonical_math()).unwrap();
    assert_eq!(ante_tuple.len(), 9);
    assert_eq!(
        ante_tuple[8],
        json!({"kind": "ante-bet", "id": "ante-bet", "cost": "1250000"})
    );
    let reopened_ante = read_canonical_lines(ante.canonical_math()).unwrap();
    assert_eq!(reopened_ante.math_hash(), ante.math_hash());
    assert_eq!(reopened_ante.wager_mode(), ante.wager_mode());

    // Reject 10-element tuple.
    let mut ten_elems = ante_tuple.clone();
    ten_elems.push(json!(1));
    assert!(read_canonical_lines(&serde_json::to_vec(&ten_elems).unwrap()).is_err());

    // Buy Bonus Free Spins -> 9 elements, wrapped with all 4 maximum return policies.
    for policy in [
        None,
        Some("capped-continuation"),
        Some("natural-limit"),
        Some("pool-exclusion"),
    ] {
        let buy = resolve_lines(&buy_free_spins_draft(false, policy).to_string())
            .expect("buy free spins resolves");
        assert_eq!(buy.wager(), Amount(100_000_000));
        assert!(buy.composed().unwrap().is_buy_bonus());
        assert_eq!(
            buy.wager_mode().unwrap().feature_mode_id(),
            Some("free-spins")
        );
        let reopened = read_canonical_lines(buy.canonical_math()).unwrap();
        assert_eq!(reopened.math_hash(), buy.math_hash());
        assert_eq!(reopened.wager(), Amount(100_000_000));
        assert_eq!(reopened.wager_mode(), buy.wager_mode());
        assert_eq!(
            reopened.maximum_return_policy(),
            buy.maximum_return_policy()
        );
    }
}

#[test]
fn wager_mode_validation_rejects_invalid_drafts_and_canonical_bytes() {
    // v1..=v7 rejects wagerMode.
    let v1 = json!({
        "version": 1,
        "evaluatorVersion": 1,
        "streamVersion": 1,
        "id": "v1-demo",
        "modeId": "base",
        "wagerMode": { "kind": "ante-bet", "id": "base", "cost": "1250000" },
        "modes": [{
            "id": "base",
            "symbols": ["a"],
            "strips": [["a"], ["a"], ["a"], ["a"], ["a"]],
            "lines": [{ "id": "mid", "rows": [1, 1, 1, 1, 1] }],
            "awards": [{ "symbolId": "a", "count": 3, "amount": ["1"], "quantize": "exact" }]
        }]
    });
    assert!(resolve_lines(&v1.to_string()).is_err());

    // wagerMode: null rejected on v8 draft.
    let mut null_wm = standard_base_draft();
    null_wm["wagerMode"] = Value::Null;
    assert!(resolve_lines(&null_wm.to_string()).is_err());

    // Cost below BASE_WAGER and above MAX_WAGER_COST rejected.
    for bad_cost in ["0", "999999", "10000000001"] {
        let mut draft = ante_bet_draft();
        draft["wagerMode"]["cost"] = json!(bad_cost);
        assert!(
            resolve_lines(&draft.to_string()).is_err(),
            "cost {bad_cost} must be rejected"
        );
    }
    // Boundary costs BASE_WAGER and MAX_WAGER_COST accepted.
    for ok_cost in [BASE_WAGER.0.to_string(), MAX_WAGER_COST.0.to_string()] {
        let mut draft = ante_bet_draft();
        draft["wagerMode"]["cost"] = json!(ok_cost);
        assert!(
            resolve_lines(&draft.to_string()).is_ok(),
            "boundary cost {ok_cost} must be accepted"
        );
    }

    // AnteBet id != base.mode_id rejected.
    let mut wrong_ante_id = ante_bet_draft();
    wrong_ante_id["wagerMode"]["id"] = json!("wrong-id");
    assert!(resolve_lines(&wrong_ante_id.to_string()).is_err());

    // BuyBonus with 2 features (sibling pollution) rejected.
    let mut two_features = standard_base_draft();
    two_features["wagerMode"] = json!({
        "kind": "buy-bonus",
        "id": "buy-free-spins",
        "cost": "100000000",
        "featureModeId": "free-spins"
    });
    assert!(resolve_lines(&two_features.to_string()).is_err());

    // BuyBonus with 0 features rejected.
    let mut zero_features = buy_free_spins_draft(false, None);
    zero_features["features"] = json!([]);
    assert!(resolve_lines(&zero_features.to_string()).is_err());

    // BuyBonus with mismatched featureModeId rejected.
    let mut wrong_feature = buy_free_spins_draft(false, None);
    wrong_feature["wagerMode"]["featureModeId"] = json!("hold-spin");
    assert!(resolve_lines(&wrong_feature.to_string()).is_err());

    // Canonical bytes tampered with invalid AnteBet id rejected.
    let ante = resolve_lines(&ante_bet_draft().to_string()).unwrap();
    let mut ante_tuple: Vec<Value> = serde_json::from_slice(ante.canonical_math()).unwrap();
    ante_tuple[8]["id"] = json!("base");
    assert!(read_canonical_lines(&serde_json::to_vec(&ante_tuple).unwrap()).is_err());

    // Canonical bytes tampered with extra sibling feature on BuyBonus rejected.
    let base = resolve_lines(&standard_base_draft().to_string()).unwrap();
    let mut tampered: Vec<Value> = serde_json::from_slice(base.canonical_math()).unwrap();
    tampered.push(json!({
        "kind": "buy-bonus",
        "id": "buy-free-spins",
        "cost": "100000000",
        "featureModeId": "free-spins"
    }));
    assert!(read_canonical_lines(&serde_json::to_vec(&tampered).unwrap()).is_err());
}

#[test]
fn buy_bonus_scopes_topology_and_grid_effects_excluding_skipped_base_mode() {
    // Base has cluster topology + cascade grid effects; feature mode has line rules + gridEffects: null.
    let mut draft = buy_free_spins_draft(false, None);
    draft["modes"][0]["winRules"] = cluster_win_rules();
    draft["modes"][1]["winRules"] = line_win_rules();

    let buy = resolve_lines(&draft.to_string()).expect("buy resolves");
    let buy_comp = buy.composed().unwrap();
    assert!(buy_comp.is_buy_bonus());
    assert!(buy_comp.is_multi_spin());
    assert!(buy_comp.has_features());
    assert!(
        !buy_comp.has_topology(),
        "base-only cluster topology must not leak into BuyBonus"
    );
    assert!(
        !buy_comp.has_grid_effects(),
        "base-only grid effects must not leak into BuyBonus"
    );

    // Same draft without wagerMode DOES report base topology & grid effects.
    let mut standard = draft.clone();
    standard.as_object_mut().unwrap().remove("wagerMode");
    let std_resolved = resolve_lines(&standard.to_string()).unwrap();
    let std_comp = std_resolved.composed().unwrap();
    assert!(std_comp.has_topology());
    assert!(std_comp.has_grid_effects());

    // When the bought feature itself has grid effects or game-wide layout exists, capabilities reflect them.
    let cascading_buy = resolve_lines(&buy_free_spins_draft(true, None).to_string()).unwrap();
    assert!(cascading_buy.composed().unwrap().has_grid_effects());
    let layout_buy = resolve_lines(
        &buy_hold_spin_draft(
            true,
            4,
            Some(json!({ "heights": [3, 3, 3, 3, 3], "inactive": [[0, 2]] })),
            None,
        )
        .to_string(),
    )
    .unwrap();
    assert!(layout_buy.composed().unwrap().has_topology());
    assert!(layout_buy.composed().unwrap().has_grid_effects());
}

#[test]
fn round_ledger_emits_wager_and_direct_buy_bonus_entry() {
    let rules = Rules {
        step_limit: MAX_STEPS_V8,
        cap: Some(Amount(500_000_000)),
    };

    // Standard 1x omits wagerMode on RoundStarted and keeps wager = 1_000_000.
    let base = resolve_lines(&standard_base_draft().to_string()).unwrap();
    let base_round = play_resolved_round(&base, seed_for(1), rules).unwrap();
    assert_eq!(base_round.wager(), BASE_WAGER);
    let base_json: Value = serde_json::to_value(&base_round).unwrap();
    assert_eq!(base_json["wager"], "1000000");
    assert!(base_json["events"][0]["payload"].get("wagerMode").is_none());

    // Ante Bet sets wager = 1_250_000 and RoundStarted.wagerMode.
    let ante = resolve_lines(&ante_bet_draft().to_string()).unwrap();
    let ante_round = play_resolved_round(&ante, seed_for(2), rules).unwrap();
    assert_eq!(ante_round.wager(), Amount(1_250_000));
    match &ante_round.events()[0].payload {
        Payload::RoundStarted { wager_mode, .. } => {
            assert_eq!(wager_mode.as_ref(), ante.wager_mode());
        }
        other => panic!("expected RoundStarted, got {other:?}"),
    }
    assert_eq!(ante_round.events()[0].mode_path, vec!["ante-bet"]);
    assert!(matches!(
        ante_round.events()[1].payload,
        Payload::SpinStarted
    ));

    // Buy Bonus Free Spins skips the base spin completely.
    let buy_fs = resolve_lines(&buy_free_spins_draft(false, None).to_string()).unwrap();
    let fs_round = play_resolved_round(&buy_fs, seed_for(3), rules).unwrap();
    assert_eq!(fs_round.wager(), Amount(100_000_000));
    assert_eq!(fs_round.events()[0].mode_path, vec!["base"]);
    assert!(matches!(
        fs_round.events()[1].payload,
        Payload::FeatureEntered
    ));
    assert_eq!(fs_round.events()[1].mode_path, vec!["base", "free-spins"]);
    // No SpinStarted should ever occur at base depth (mode_path.len() == 1).
    assert!(
        !fs_round
            .events()
            .iter()
            .any(|e| matches!(e.payload, Payload::SpinStarted) && e.mode_path.len() == 1)
    );

    // Buy Bonus Hold & Spin with carryTriggerHolds: false has no buy-seed or carry-lock.
    let buy_hs_empty =
        resolve_lines(&buy_hold_spin_draft(false, 6, None, None).to_string()).unwrap();
    let hs_empty = play_resolved_round(&buy_hs_empty, seed_for(4), rules).unwrap();
    assert!(matches!(
        hs_empty.events()[1].payload,
        Payload::FeatureEntered
    ));
    assert!(!hs_empty.events().iter().any(|e| {
        matches!(&e.payload, Payload::Drawn { id, .. } if id.starts_with("buy-seed-"))
            || matches!(&e.payload, Payload::GridTransformed(t) if t.operation == "carry-lock")
    }));

    // Buy Bonus Hold & Spin with carryTriggerHolds: true on staggered layout (12 active cells, k = 5).
    let layout = json!({
        "heights": [2, 3, 3, 3, 2],
        "inactive": [[2, 1]]
    });
    let buy_hs_carry =
        resolve_lines(&buy_hold_spin_draft(true, 5, Some(layout), None).to_string()).unwrap();
    let hs_carry = play_resolved_round(&buy_hs_carry, seed_for(5), rules).unwrap();
    let buy_draws: Vec<(String, u32)> = hs_carry
        .events()
        .iter()
        .filter_map(|e| match &e.payload {
            Payload::Drawn { id, bound, .. } if id.starts_with("buy-seed-") => {
                Some((id.clone(), *bound))
            }
            _ => None,
        })
        .collect();
    assert_eq!(
        buy_draws,
        vec![
            ("buy-seed-0".to_owned(), 12),
            ("buy-seed-1".to_owned(), 11),
            ("buy-seed-2".to_owned(), 10),
            ("buy-seed-3".to_owned(), 9),
            ("buy-seed-4".to_owned(), 8),
        ]
    );
    let carry_tx = hs_carry
        .events()
        .iter()
        .find_map(|e| match &e.payload {
            Payload::GridTransformed(tx) if tx.operation == "carry-lock" => Some(tx),
            _ => None,
        })
        .expect("carry-lock transform present");
    assert_eq!(carry_tx.positions.len(), 5);
    assert!(carry_tx.positions.windows(2).all(|w| w[0] < w[1]));
    // Verify no inactive cell was ever seeded.
    for &[col, row] in &carry_tx.positions {
        let max_h = [2, 3, 3, 3, 2][col];
        assert!(row < max_h, "seeded inactive height cell [{col}, {row}]");
        assert_ne!([col, row], [2, 1], "seeded explicit inactive cell [2, 1]");
    }
    let unique: BTreeSet<[usize; 2]> = carry_tx.positions.iter().copied().collect();
    assert_eq!(unique.len(), 5);

    // Buy Bonus Hold & Spin ResetEarlyExit (entryThreshold == active_cells == 15 -> zero spins!).
    let buy_early = resolve_lines(&buy_hold_spin_draft(true, 15, None, None).to_string()).unwrap();
    let early_round = play_resolved_round(&buy_early, seed_for(6), rules).unwrap();
    assert!(
        !early_round.events().iter().any(|e| matches!(
            e.payload,
            Payload::SpinStarted | Payload::GridRevealed { .. } | Payload::CellsRevealed { .. }
        )),
        "ResetEarlyExit must execute zero feature spins"
    );
    assert!(early_round.events().iter().any(|e| {
        matches!(&e.payload, Payload::AwardApplied { id, .. } if id.ends_with("-full-grid"))
    }));
    let coin_credits = early_round
        .events()
        .iter()
        .filter(|e| matches!(&e.payload, Payload::AwardApplied { id, .. } if id.contains("-lock-")))
        .count();
    assert_eq!(coin_credits, 15);
}

#[test]
fn forced_composed_round_supports_buy_bonus_options_and_validates_ids() {
    let rules = Rules {
        step_limit: MAX_STEPS_V8,
        cap: Some(Amount(500_000_000)),
    };

    let buy_fs = resolve_lines(&buy_free_spins_draft(false, None).to_string()).unwrap();
    // Invalid forced_base_symbol / force_enter_features still rejected.
    assert_eq!(
        forced_composed_round(
            &buy_fs,
            seed_for(10),
            rules,
            None,
            ForcedComposedOptions {
                forced_base_symbol: Some("missing".into()),
                ..Default::default()
            }
        )
        .err(),
        Some(RoundError::InvalidId)
    );
    assert_eq!(
        forced_composed_round(
            &buy_fs,
            seed_for(10),
            rules,
            None,
            ForcedComposedOptions {
                force_enter_features: vec!["missing".into()],
                ..Default::default()
            }
        )
        .err(),
        Some(RoundError::InvalidId)
    );

    // Valid forced_base_symbol & redundant force_enter_features are ignored; force_final_spin_retrigger honored.
    let forced_fs = forced_composed_round(
        &buy_fs,
        seed_for(10),
        rules,
        None,
        ForcedComposedOptions {
            forced_base_symbol: Some("a".into()),
            force_enter_features: vec!["free-spins".into()],
            force_final_spin_retrigger: true,
            ..Default::default()
        },
    )
    .expect("forced BuyBonus free spins succeeds");
    assert!(matches!(
        forced_fs.events()[1].payload,
        Payload::FeatureEntered
    ));
    let spins = forced_fs
        .events()
        .iter()
        .filter(|e| matches!(e.payload, Payload::SpinStarted))
        .count();
    // 5 initial + 2 forced retrigger = 7 spins.
    assert_eq!(spins, 7);

    // Buy Hold & Spin honors force_hold_spin_full_grid and force_final_spin_reset.
    let buy_hs = resolve_lines(&buy_hold_spin_draft(true, 6, None, None).to_string()).unwrap();
    let forced_full = forced_composed_round(
        &buy_hs,
        seed_for(11),
        rules,
        None,
        ForcedComposedOptions {
            force_hold_spin_full_grid: true,
            ..Default::default()
        },
    )
    .expect("forced BuyBonus full grid succeeds");
    assert!(forced_full.events().iter().any(|e| {
        matches!(&e.payload, Payload::AwardApplied { id, .. } if id.ends_with("-full-grid"))
    }));

    let forced_reset = forced_composed_round(
        &buy_hs,
        seed_for(12),
        rules,
        None,
        ForcedComposedOptions {
            force_final_spin_reset: true,
            ..Default::default()
        },
    )
    .expect("forced BuyBonus final spin reset succeeds");
    assert!(forced_reset.events().iter().any(|e| {
        matches!(&e.payload, Payload::GridTransformed(t) if t.operation == "forced-grid")
            || matches!(&e.payload, Payload::AwardApplied { id, .. } if id.ends_with("-full-grid"))
    }));
}

fn assert_fast_matches_ledger(
    label: &str,
    snapshot: &emotiona_contract::resolution::ResolvedSnapshot,
    cap: Amount,
    seeds: u64,
) {
    let rules = Rules {
        step_limit: MAX_STEPS_V8,
        cap: Some(cap),
    };
    for i in 0..seeds {
        let seed = seed_for(1_000 + i);
        let fast_res = fast_outcome_with_draws(snapshot, seed, cap);
        let slow_res = play_resolved_round(snapshot, seed, rules);
        match (fast_res, slow_res) {
            (Ok((fast_out, fast_draws)), Ok(round)) => {
                let slow_draws = round
                    .events()
                    .iter()
                    .filter(|e| matches!(e.payload, Payload::Drawn { .. }))
                    .count() as u64;
                let (slow_raw, slow_credited, slow_eligible) = match round.maximum_return() {
                    Some(mr) => (mr.raw_award, mr.credited_award, mr.pool_eligible),
                    None => (round.total(), round.total(), true),
                };
                assert_eq!(
                    (
                        fast_out.raw_award,
                        fast_out.credited_award,
                        fast_out.pool_eligible,
                        fast_draws
                    ),
                    (slow_raw, slow_credited, slow_eligible, slow_draws),
                    "{label} mismatch on seed {i}"
                );
            }
            (Err(fe), Err(se)) => {
                assert_eq!(fe, se, "{label} error mismatch on seed {i}");
            }
            (fast_res, slow_res) => {
                panic!("{label} result mismatch on seed {i}: fast={fast_res:?} slow={slow_res:?}");
            }
        }
    }
}

#[test]
fn fast_path_matches_ledger_bit_for_bit_across_all_wager_modes_and_policies() {
    let ante = resolve_lines(&ante_bet_draft().to_string()).unwrap();
    assert_fast_matches_ledger("ante-bet", &ante, Amount(100_000_000), 120);

    let buy_fs = resolve_lines(&buy_free_spins_draft(false, None).to_string()).unwrap();
    assert_fast_matches_ledger("buy-fs-hard-stop", &buy_fs, Amount(12_000_000), 120);

    let buy_cascade_fs = resolve_lines(&buy_free_spins_draft(true, None).to_string()).unwrap();
    assert_fast_matches_ledger(
        "buy-cascade-fs-hard-stop",
        &buy_cascade_fs,
        Amount(20_000_000),
        120,
    );

    let buy_hs_no_carry =
        resolve_lines(&buy_hold_spin_draft(false, 6, None, None).to_string()).unwrap();
    assert_fast_matches_ledger("buy-hs-no-carry", &buy_hs_no_carry, Amount(40_000_000), 120);

    let buy_hs_carry =
        resolve_lines(&buy_hold_spin_draft(true, 6, None, None).to_string()).unwrap();
    assert_fast_matches_ledger("buy-hs-carry", &buy_hs_carry, Amount(40_000_000), 120);

    let buy_hs_early =
        resolve_lines(&buy_hold_spin_draft(true, 15, None, None).to_string()).unwrap();
    assert_fast_matches_ledger(
        "buy-hs-reset-early-exit",
        &buy_hs_early,
        Amount(70_000_000),
        80,
    );

    let staggered = json!({ "heights": [2, 3, 3, 3, 2], "inactive": [[2, 1]] });
    let buy_hs_staggered =
        resolve_lines(&buy_hold_spin_draft(true, 5, Some(staggered), None).to_string()).unwrap();
    assert_fast_matches_ledger(
        "buy-hs-staggered",
        &buy_hs_staggered,
        Amount(35_000_000),
        100,
    );

    for policy in ["capped-continuation", "natural-limit", "pool-exclusion"] {
        let buy_fs_pol =
            resolve_lines(&buy_free_spins_draft(true, Some(policy)).to_string()).unwrap();
        assert_fast_matches_ledger(
            &format!("buy-fs-{policy}"),
            &buy_fs_pol,
            Amount(8_000_000),
            80,
        );

        let buy_hs_pol =
            resolve_lines(&buy_hold_spin_draft(true, 6, None, Some(policy)).to_string()).unwrap();
        assert_fast_matches_ledger(
            &format!("buy-hs-{policy}"),
            &buy_hs_pol,
            Amount(15_000_000),
            80,
        );
    }

    // Verify StepLimit parity on a guaranteed-infinite-retrigger BuyBonus Free Spins draft.
    let mut runaway = buy_free_spins_draft(false, None);
    runaway["modes"][1]["strips"] = json!([["star"], ["star"], ["star"], ["star"], ["star"]]);
    let runaway_snap = resolve_lines(&runaway.to_string()).unwrap();
    assert_fast_matches_ledger("buy-fs-step-limit", &runaway_snap, Amount(500_000_000), 2);
    assert_eq!(
        fast_outcome_with_draws(&runaway_snap, seed_for(1_000), Amount(500_000_000)).err(),
        Some(RoundError::StepLimit)
    );
}

#[test]
fn temporary_downstream_safety_guards_reject_alternate_wager_snapshots() {
    let ante = resolve_lines(&ante_bet_draft().to_string()).unwrap();
    let buy = resolve_lines(&buy_free_spins_draft(false, None).to_string()).unwrap();
    let standard = resolve_lines(&standard_base_draft().to_string()).unwrap();

    // Get a real SupportEvidence & FrozenAllocation from a standard 1x snapshot so we can test
    // direct calls to `assess` and `Generation::from_allocation` on alternate-wager snapshots.
    let std_support = inspect_support(&standard, Amount(100_000_000), 100, &[seed_for(1)], 10)
        .expect("standard 1x inspect_support works");
    let zero_plan = PlanInput {
        cap: Amount(100_000_000),
        hit_rate: Some(Share::zero()),
        rtp: Some(Share::zero()),
        exacts: vec![ExactTarget {
            payout: Amount(0),
            probability: Share::new(1, 1).unwrap(),
            minima: Default::default(),
        }],
        ranges: Vec::new(),
    };
    let std_assessment = assess(&standard, &zero_plan, &std_support);
    let std_alloc = std_assessment.allocation.expect("standard allocation");

    let gen_settings = GenerationSettings {
        seed_prefix: [7_u8; 24],
        seed_budget: 20,
        evidence_seeds: 2,
        enumeration_limit: 100,
        max_retained: 10,
        retention_policy: Default::default(),
    };
    let lattice_settings = LatticeSettings {
        iterations: 5,
        max_seconds: None,
        samples: 10,
        sample_seed: seed_for(99),
        cap: Amount(100_000_000),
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
    let genetic_settings = GeneticSettings {
        config: GeneticConfig::default(),
        max_seconds: None,
        sample_seed: seed_for(99),
        cap: Amount(100_000_000),
        target_rtp: Some(Amount(960_000)),
        target_hit_ppm: None,
        priority: PriorityWeights::default(),
        constraints: Constraints::default(),
        awards: Vec::new(),
        counts: Vec::new(),
        ties: Vec::new(),
        award_order: Vec::new(),
        stop_locks: Vec::new(),
        count_locks: Vec::new(),
        base_weights: None,
        feature_weights: None,
        mirror_feature_source: Some(false),
        strip_arrangements: Vec::new(),
        rule_awards: Vec::new(),
        rule_award_ties: Vec::new(),
        rule_award_order: Vec::new(),
        grid_refill_weights: None,
        grid_collect_weights: Vec::new(),
        free_spins_rules: None,
        mode_genes: Default::default(),
        inherited_from_base: Default::default(),
    };

    for (label, snap) in [("ante-bet", &ante), ("buy-bonus", &buy)] {
        assert_eq!(
            inspect_support(snap, Amount(100_000_000), 100, &[seed_for(1)], 10).err(),
            Some(SupportError::Enumeration(
                EnumerationError::UnsupportedEvaluator
            )),
            "{label}: inspect_support must reject alternate wager"
        );

        let blocked = assess(snap, &zero_plan, &std_support);
        assert_eq!(blocked.export, ExportStatus::Blocked);
        assert_eq!(blocked.blockers, vec![Blocker::StaleEvidence]);
        assert!(blocked.allocation.is_none());

        assert!(
            matches!(
                Generation::prepare(snap, &zero_plan, gen_settings),
                Err(GenerationError::Support(SupportError::Enumeration(
                    EnumerationError::UnsupportedEvaluator
                )))
            ),
            "{label}: Generation::prepare must reject alternate wager"
        );
        assert!(
            matches!(
                Generation::from_allocation(snap, std_alloc.clone(), gen_settings),
                Err(GenerationError::Replay(
                    RoundError::UnsupportedEvaluatorVersion
                ))
            ),
            "{label}: Generation::from_allocation must reject alternate wager"
        );

        assert!(
            Search::new(snap, &lattice_settings).is_none(),
            "{label}: legacy v1 Search::new must reject alternate wager"
        );

        let support = GeneSupport::for_snapshot(snap);
        assert!(
            !support.awards
                && !support.reel_counts
                && !support.base_weights
                && !support.feature_weights
                && !support.strip_arrangement
                && !support.rule_awards
                && !support.grid_refill_weights
                && !support.grid_collect_weights
                && !support.free_spins_rules
                && support.modes.is_empty(),
            "{label}: GeneSupport::for_snapshot must report no supported genes until Slice 3"
        );
        assert!(
            GeneSpace::new(snap, &genetic_settings).is_none(),
            "{label}: GeneSpace::new must reject alternate wager until Slice 3"
        );
        assert!(
            GeneticSearch::new(snap, &genetic_settings).is_none(),
            "{label}: GeneticSearch::new must reject alternate wager until Slice 3"
        );
    }

    // Confirm policy field is still intact on BuyBonus policy snapshots.
    let buy_pol =
        resolve_lines(&buy_free_spins_draft(false, Some("pool-exclusion")).to_string()).unwrap();
    assert_eq!(
        buy_pol.maximum_return_policy().map(|p| p.kind),
        Some(PolicyKind::PoolExclusion)
    );
}

#[test]
fn pinned_cross_language_math_hash_vectors() {
    let std_snap = resolve_lines(&standard_base_draft().to_string()).unwrap();
    let ante_snap = resolve_lines(&ante_bet_draft().to_string()).unwrap();
    let buy_fs_snap = resolve_lines(&buy_free_spins_draft(false, None).to_string()).unwrap();
    let buy_hs_snap = resolve_lines(&buy_hold_spin_draft(true, 6, None, None).to_string()).unwrap();
    let buy_pol_snap =
        resolve_lines(&buy_free_spins_draft(false, Some("capped-continuation")).to_string())
            .unwrap();

    assert_eq!(
        std_snap.math_hash(),
        "fc15a4f65e97a967a5800efac182dab9a208c0a1c908ba326129691c717120ab"
    );
    assert_eq!(
        ante_snap.math_hash(),
        "b321c59eb2bc2d59648ec65ea408a64e3b27c405a5e1ca3fe3dfd29f0822d314"
    );
    assert_eq!(
        buy_fs_snap.math_hash(),
        "5b07f21acb7642624968865fbb78be6ae5abb59066d62ca09d363b2628b42d26"
    );
    assert_eq!(
        buy_hs_snap.math_hash(),
        "4ddee447e5093f01a1fe78bb5d0cd3f73fa4464ccc6e894a7cb7a04c36a57089"
    );
    assert_eq!(
        buy_pol_snap.math_hash(),
        "3db4b4fa559bbece54abed9e9e3c5d9cc12e58aa25a6c6129b1a370aaa5434c4"
    );
}
