//! Byte-for-byte determinism of `lines-optimizer-v2` across compute thread counts.
//!
//! Every scenario compares the serialized `GeneticCheckpoint` and `GeneticReport` of a pooled
//! run against the poolless sequential API, and asserts that the scenario really reached the
//! optimizer path it is named after, so parity is never proven on an empty code path.

use std::sync::LazyLock;

use emotiona_contract::{
    Amount,
    compute::ComputePool,
    optimization::{
        GeneticCheckpoint, GeneticReport, GeneticSearch, GeneticSettings, IndividualOrigin, Method,
        Rejection, StopReason, derive_seeds, measure_composed_training_cv,
        measure_composed_training_cv_with_pool, measure_seeds_fast, measure_seeds_fast_with_pool,
    },
    resolution::{ResolvedSnapshot, resolve_lines},
};
use serde::Serialize;
use serde_json::{Value, json};

const ORCHARD_FREE_SPINS_JSON: &str = include_str!("../fixtures/orchard-free-spins.json");
const STARTERS: [(&str, &str, &str); 3] = [
    (
        "cascade-temple",
        include_str!("../fixtures/cascade-temple.json"),
        include_str!("../fixtures/cascade-temple.optimizer.json"),
    ),
    (
        "prism-clusters",
        include_str!("../fixtures/prism-clusters.json"),
        include_str!("../fixtures/prism-clusters.optimizer.json"),
    ),
    (
        "vault-hold-spin",
        include_str!("../fixtures/vault-hold-spin.json"),
        include_str!("../fixtures/vault-hold-spin.optimizer.json"),
    ),
];
const POLICIES: [Option<&str>; 4] = [
    None,
    Some("capped-continuation"),
    Some("natural-limit"),
    Some("pool-exclusion"),
];

static POOLS: LazyLock<Vec<ComputePool>> = LazyLock::new(|| {
    [1, 2, 4, 8]
        .into_iter()
        .map(|threads| ComputePool::new(threads).expect("valid compute pool"))
        .collect()
});

fn bytes(value: &impl Serialize) -> Vec<u8> {
    serde_json::to_vec(value).expect("serializable optimizer state")
}

/// Compare without dumping megabytes of JSON on failure.
fn assert_same_bytes(context: &str, expected: &[u8], actual: &[u8]) {
    if expected == actual {
        return;
    }
    let at = expected
        .iter()
        .zip(actual)
        .position(|(a, b)| a != b)
        .unwrap_or(expected.len().min(actual.len()));
    let window = |b: &[u8]| {
        let range = at.saturating_sub(80)..(at + 80).min(b.len());
        String::from_utf8_lossy(&b[range]).into_owned()
    };
    panic!(
        "{context}: JSON diverged at byte {at}\n expected ...{}...\n   actual ...{}...",
        window(expected),
        window(actual)
    );
}

/// Compare `sequential` with what `drive` produces on every pool: checkpoint and report bytes.
fn assert_drive_parity(
    name: &str,
    search: &GeneticSearch<'_>,
    sequential: GeneticCheckpoint,
    drive: impl Fn(&ComputePool) -> GeneticCheckpoint,
) -> (GeneticCheckpoint, GeneticReport) {
    let report = search.report(&sequential, None, false);
    let (checkpoint_bytes, report_bytes) = (bytes(&sequential), bytes(&report));
    for pool in POOLS.iter() {
        let state = drive(pool);
        let context = format!("{name} @ {} threads", pool.threads());
        assert_same_bytes(
            &format!("{context}: checkpoint"),
            &checkpoint_bytes,
            &bytes(&state),
        );
        assert_same_bytes(
            &format!("{context}: report"),
            &report_bytes,
            &bytes(&search.report(&state, None, false)),
        );
    }
    (sequential, report)
}

fn assert_run_parity(
    name: &str,
    source: &ResolvedSnapshot,
    settings: &GeneticSettings,
) -> (GeneticCheckpoint, GeneticReport) {
    let search = GeneticSearch::new(source, settings)
        .unwrap_or_else(|| panic!("{name}: settings rejected for source"));
    assert_drive_parity(name, &search, search.run_all(), |pool| {
        search.run_all_with_pool(pool)
    })
}

/// Whether any evaluated candidate, ranked or not, paid past the cap during training.
fn any_cached_over_limit(state: &GeneticCheckpoint) -> bool {
    let wire = serde_json::to_value(state).expect("serializable checkpoint");
    let cache = wire["evalCache"].as_object().expect("eval cache");
    cache
        .values()
        .any(|eval| eval["metrics"]["overLimit"].as_u64() > Some(0))
}

fn resolve(doc: &Value) -> ResolvedSnapshot {
    resolve_lines(&doc.to_string()).unwrap_or_else(|e| panic!("fixture resolves: {e:?}"))
}

fn with_policy(mut doc: Value, policy: Option<&str>) -> Value {
    if let Some(kind) = policy {
        doc["maximumReturnPolicy"] = json!({ "version": 1, "kind": kind });
    }
    doc
}

fn merge(target: &mut Value, patch: Value) {
    let target = target.as_object_mut().expect("object target");
    for (key, value) in patch.as_object().expect("object patch") {
        target.insert(key.clone(), value.clone());
    }
}

fn config(generations: u32, population: u32, training: u32, holdout: u32, top_k: u32) -> Value {
    json!({
        "preset": "custom",
        "generations": generations,
        "populationSize": population,
        "trainingRounds": training,
        "holdoutRounds": holdout,
        "holdoutTopK": top_k
    })
}

fn until_target(mut config: Value, rtp_tol: u32, hit_tol: Option<u32>, confirm: u32) -> Value {
    config["preset"] = json!("until-target");
    config["targetStop"] = json!({ "rtpTolerancePpm": rtp_tol, "confirmRounds": confirm });
    if let Some(tol) = hit_tol {
        config["targetStop"]["hitTolerancePpm"] = json!(tol);
    }
    config
}

fn settings(seed_byte: u8, config: Value, extra: Value) -> GeneticSettings {
    let mut wire = json!({
        "config": config,
        "sampleSeed": vec![seed_byte; 32],
        "cap": "50000000",
        "targetRtp": "960000"
    });
    merge(&mut wire, extra);
    serde_json::from_value(wire).expect("valid optimizer settings")
}

fn award_bounds(source: &ResolvedSnapshot) -> Value {
    source
        .snapshot()
        .definition
        .awards
        .iter()
        .map(|award| {
            json!({
                "symbolId": award.symbol_id,
                "count": award.count,
                "min": "500000",
                "max": "10000000",
                "increment": "500000"
            })
        })
        .collect()
}

/// `v5` Free Spins source, so natural training runs through the seed-level fast path.
fn orchard() -> ResolvedSnapshot {
    resolve_lines(ORCHARD_FREE_SPINS_JSON).expect("orchard fixture")
}

fn orchard_settings(source: &ResolvedSnapshot, seed_byte: u8, config: Value) -> GeneticSettings {
    let weights = [
        ("bell", 40),
        ("cherry", 16),
        ("diamond", 16),
        ("lemon", 12),
        ("seven", 12),
        ("star", 4),
    ];
    let bounds: Value = weights
        .iter()
        .map(|(symbol, _)| json!({ "symbolId": symbol, "min": 0, "max": 60 }))
        .collect();
    settings(
        seed_byte,
        config,
        json!({
            "cap": "10000000",
            "targetHitPpm": 350_000,
            "awards": award_bounds(source),
            "featureWeights": { "baseline": weights, "bounds": bounds }
        }),
    )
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

fn pure_classic(reel_len: usize) -> ResolvedSnapshot {
    let symbols = [
        "cherry", "lemon", "bell", "lemon", "cherry", "bell", "lemon",
    ];
    let strip = &symbols[..reel_len];
    resolve(&json!({
        "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
        "id": format!("classic-{reel_len}"), "modeId": "base",
        "modes": [{
            "id": "base",
            "symbols": ["bell", "cherry", "lemon"],
            "strips": [strip, strip, strip, strip, strip],
            "lines": [{ "id": "middle", "rows": [1, 1, 1, 1, 1] }],
            "awards": [
                { "symbolId": "cherry", "count": 3, "amount": ["2"], "quantize": "exact" },
                { "symbolId": "cherry", "count": 5, "amount": ["6"], "quantize": "exact" },
                { "symbolId": "lemon", "count": 3, "amount": ["1"], "quantize": "exact" }
            ]
        }]
    }))
}

/// `v8` Hold & Spin game whose baseline enables conditional-expectation training.
fn hold_spin_doc(entry_threshold: u32, coin_hi: &str) -> Value {
    json!({
        "version": 1, "evaluatorVersion": 8, "streamVersion": 1,
        "id": format!("parallel-hold-spin-{entry_threshold}"),
        "modeId": "base",
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": line_win_rules(),
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "B", "S"],
                "independentWeights": [["A", 5], ["B", 5], ["S", 2]],
                "lines": [
                    { "id": "top", "rows": [0, 0, 0, 0, 0] },
                    { "id": "mid", "rows": [1, 1, 1, 1, 1] },
                    { "id": "bot", "rows": [2, 2, 2, 2, 2] }
                ],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["1"], "quantize": "exact" },
                    { "symbolId": "B", "count": 3, "amount": ["0.5"], "quantize": "exact" }
                ]
            },
            {
                "id": "hold-spin",
                "parent": "base",
                "independentWeights": [["A", 8], ["B", 8], ["S", 1]],
                "gridEffects": {
                    "repeat": "none", "limit": 0,
                    "actions": [{
                        "id": "lock-coins",
                        "kind": "lock",
                        "select": { "kind": "symbol", "id": "S" },
                        "values": [["1000000", 3], [coin_hi, 1]],
                        "scope": "feature"
                    }]
                }
            }
        ],
        "features": [{
            "modeId": "hold-spin",
            "priority": 10,
            "trigger": {
                "symbolId": "S", "from": ["base"],
                "entryThreshold": entry_threshold, "timing": "initial"
            },
            "behavior": {
                "kind": "reset",
                "initialSpins": 2,
                "carryTriggerHolds": true,
                "fullGridBonus": "5000000",
                "multiplier": {
                    "initial": 1, "increment": 0, "stepOn": "spin",
                    "resetPerSpin": false, "multiplyCoins": false
                }
            }
        }]
    })
}

/// Genes that let evolved candidates pass the cap even though the baseline stays below it.
fn hold_spin_genes() -> Value {
    json!({
        "cap": "40000000",
        "awards": [{
            "symbolId": "A", "count": 3,
            "min": "1000000", "max": "40000000", "increment": "1000000"
        }],
        "modeGenes": {
            "hold-spin": {
                "holdSpinRules": {
                    "initialSpins": { "min": 2, "max": 5 },
                    "initialMultiplier": { "min": 1, "max": 12 },
                    "multiplierIncrement": { "min": 0, "max": 4 }
                }
            }
        }
    })
}

/// `v8` Free Spins game entered through `mode_id` at the price set by `wager_mode`.
fn wager_doc(mode_id: &str, wager_mode: Value) -> Value {
    let mut modes = vec![json!({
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
            { "symbolId": "A", "count": 5, "amount": ["10"], "quantize": "exact" },
            { "symbolId": "B", "count": 3, "amount": ["1"], "quantize": "exact" },
            { "symbolId": "C", "count": 3, "amount": ["0.5"], "quantize": "exact" }
        ]
    })];
    if mode_id != "base" {
        modes.push(json!({
            "id": mode_id,
            "parent": "base",
            "strips": [
                ["A", "S", "C", "A", "S", "B", "C", "A"],
                ["B", "S", "C", "B", "S", "A", "C", "B"],
                ["A", "S", "B", "S", "A", "B", "C", "A"],
                ["C", "A", "B", "S", "A", "S", "B", "C"],
                ["A", "B", "S", "A", "B", "C", "S", "A"]
            ]
        }));
    }
    modes.push(json!({ "id": "free-spins", "parent": "base" }));
    json!({
        "version": 1, "evaluatorVersion": 8, "streamVersion": 1,
        "id": "parallel-wager",
        "modeId": mode_id,
        "dimensions": { "reels": 5, "rows": 3 },
        "winRules": line_win_rules(),
        "wagerMode": wager_mode,
        "modes": modes,
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "S", "from": [mode_id],
                "entryThreshold": 3, "timing": "initial"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 8,
                "retriggerThreshold": 3,
                "retriggerSpins": 2,
                "multiplier": {
                    "initial": 2, "increment": 0, "stepOn": "spin",
                    "resetPerSpin": false, "multiplyCoins": false
                }
            }
        }]
    })
}

fn heavy_cluster_doc() -> Value {
    let symbols = json!(["A", "B", "C", "D", "E", "W", "S"]);
    let weights = json!([
        ["A", 18],
        ["B", 18],
        ["C", 18],
        ["D", 16],
        ["E", 14],
        ["W", 4],
        ["S", 4]
    ]);
    let awards: Value = (5..=24)
        .map(|count| json!({ "count": count, "amount": (count * 40_000).to_string() }))
        .collect();
    let mode = |id: &str| {
        json!({
            "id": id,
            "symbols": symbols,
            "independentWeights": weights,
            "lines": [],
            "awards": [],
            "gridEffects": { "repeat": "cascade", "limit": 8, "refill": weights, "actions": [] }
        })
    };
    json!({
        "version": 1, "evaluatorVersion": 8, "streamVersion": 1,
        "id": "parallel-heavy-8x8-cluster",
        "modeId": "base",
        "dimensions": { "reels": 8, "rows": 8 },
        "winRules": {
            "between": "sum",
            "stack": "highest",
            "wilds": [{ "symbolId": "W", "excludes": ["S"], "ownPay": false }],
            "multipliers": [],
            "rules": [{
                "id": "clusters", "kind": "cluster", "direction": "left-to-right",
                "minimum": 5, "priority": 10, "exclusive": false, "overlap": true,
                "within": "highest-per-path",
                "symbols": ["A", "B", "C", "D", "E"],
                "adjacency": "orthogonal",
                "awards": awards
            }]
        },
        "modes": [mode("base"), mode("free-spins")],
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "S", "from": ["base"], "entryThreshold": 4, "timing": "initial"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 5,
                "retriggerThreshold": 4,
                "retriggerSpins": 3,
                "multiplier": {
                    "initial": 1, "increment": 1, "stepOn": "cascade",
                    "resetPerSpin": false, "multiplyCoins": false
                }
            }
        }]
    })
}

/// Ledger-backed `v7` cascade that rarely overruns its repeat limit and stays unclassified.
fn rare_repeat_limit_doc() -> Value {
    let mut reel = vec!["a"; 99];
    reel.push("star");
    json!({
        "version": 1, "evaluatorVersion": 7, "streamVersion": 1,
        "id": "parallel-rare-repeat-limit",
        "modeId": "base",
        "modes": [{
            "id": "base",
            "symbols": ["a", "star"],
            "strips": [reel, ["a"], ["a"], ["a"], ["a"]],
            "lines": [{ "id": "middle", "rows": [1, 1, 1, 1, 1] }],
            "awards": [{ "symbolId": "a", "count": 3, "amount": ["1"], "quantize": "exact" }]
        }],
        "winRules": {
            "between": "sum", "stack": "highest", "wilds": [], "multipliers": [],
            "rules": [{
                "id": "star-scatter", "kind": "scatter", "direction": "left-to-right",
                "minimum": 1, "priority": 1, "exclusive": false, "overlap": true,
                "within": "highest", "symbols": ["star"],
                "awards": [{ "count": 1, "amount": "1000000" }]
            }]
        },
        "gridEffects": {
            "repeat": "cascade", "limit": 1, "refill": [["star", 1]], "actions": []
        }
    })
}

#[test]
fn fixed_budget_exact_and_sampled_classic_runs_are_thread_count_invariant() {
    // 3^5 = 243 stops enumerate exactly; 7^5 = 16,807 stops exceed the exact budget.
    for (reel_len, method) in [(3, Method::Exact), (7, Method::Sampled)] {
        let source = pure_classic(reel_len);
        let mut wire = config(6, 12, 128, 5_000, 6);
        wire["preset"] = json!("standard");
        let settings = settings(
            11,
            wire,
            json!({ "targetHitPpm": 300_000, "awards": award_bounds(&source) }),
        );
        let (state, report) = assert_run_parity(&format!("classic-{reel_len}"), &source, &settings);
        assert_eq!(report.method, method);
        assert_eq!(report.holdout_verified, method == Method::Sampled);
        assert!(
            state.unique_evaluated > 12,
            "evolution must breed new candidates"
        );
    }
}

#[test]
fn fixed_budget_showcase_starters_are_thread_count_invariant() {
    for (name, fixture, wire) in STARTERS {
        let source = resolve_lines(fixture).expect("starter fixture");
        let mut wire: Value = serde_json::from_str(wire).expect("starter settings");
        merge(
            &mut wire["config"],
            json!({
                "preset": "standard", "generations": 3, "populationSize": 8, "holdoutTopK": 4
            }),
        );
        let settings: GeneticSettings = serde_json::from_value(wire).expect("starter settings");
        let (_, report) = assert_run_parity(name, &source, &settings);
        assert_eq!(report.method, Method::Sampled);
        assert!(report.holdout_verified);
        assert!(
            report.ranked.len() >= 3,
            "{name}: several finalists must be scored concurrently"
        );
    }
}

#[test]
fn checkpoints_resume_across_different_thread_counts() {
    let (name, fixture, wire) = STARTERS[2];
    let source = resolve_lines(fixture).expect("starter fixture");
    let settings: GeneticSettings = serde_json::from_str(wire).expect("starter settings");
    let search = GeneticSearch::new(&source, &settings).expect("starter search");
    let mut sequential = search.initial_checkpoint();
    let mut pooled = search.initial_checkpoint();
    let mut steps = 0;
    loop {
        let pool = &POOLS[(steps + 1) % POOLS.len()];
        let advanced = search.step(&mut sequential);
        assert_eq!(search.step_with_pool(&mut pooled, pool), advanced);
        let wire = bytes(&pooled);
        assert_same_bytes(
            &format!("{name} step {steps} @ {} threads", pool.threads()),
            &bytes(&sequential),
            &wire,
        );
        if !advanced {
            break;
        }
        pooled = serde_json::from_slice(&wire).expect("checkpoint round trip");
        steps += 1;
    }
    assert_eq!(steps, search.total_steps() as usize);
    assert!(
        !search.finalize_early_with_pool(&mut pooled, StopReason::UserStopped, &POOLS[3]),
        "a complete search has nothing left to finalize"
    );
}

#[test]
fn until_target_confirmation_funnel_is_thread_count_invariant() {
    let source = orchard();
    let settings = orchard_settings(
        &source,
        149,
        until_target(config(16, 8, 64, 16_384, 3), 50_000, Some(50_000), 64_000),
    );
    let (state, report) = assert_run_parity("until-target reach", &source, &settings);
    assert_eq!(report.stop_reason, StopReason::TargetReached);
    assert!(state.target_reached && report.holdout_verified);
    assert!(
        state.fine_tune_rounds > 0,
        "adaptive training bump must fire"
    );
    assert!(state.training_epoch > 0, "training seeds must rotate");
    assert_eq!(
        state.last_confirmation.as_ref().map(|c| c.rounds_checked),
        Some(64_000),
        "deep confirmation must span several chunks"
    );
    assert!(
        report.ranked.iter().any(|c| c
            .holdout_metrics
            .as_ref()
            .is_some_and(|m| m.rounds == 64_000)),
        "holdout must keep the winner's deep confirmation"
    );
}

#[test]
fn until_target_futility_pruning_and_early_finalize_are_thread_count_invariant() {
    let source = orchard();
    let confirm = 256_000;
    let settings = orchard_settings(
        &source,
        79,
        until_target(config(80, 8, 64, 2_048, 3), 2_000, None, confirm),
    );
    let search = GeneticSearch::new(&source, &settings).expect("orchard search");
    let pruned = |state: &GeneticCheckpoint| {
        state
            .last_confirmation
            .as_ref()
            .is_some_and(|c| !c.passed && (64_000..confirm).contains(&c.rounds_checked))
    };

    // Step until a deep confirmation is abandoned part-way, then finalize mid-search.
    let mut sequential = search.initial_checkpoint();
    let mut steps = 0;
    while !pruned(&sequential) {
        assert!(search.step(&mut sequential), "no confirmation was pruned");
        steps += 1;
    }
    assert!(search.finalize_early(&mut sequential, StopReason::UserStopped));
    let (_, report) = assert_drive_parity("futility + finalize", &search, sequential, |pool| {
        let mut state = search.initial_checkpoint();
        for _ in 0..steps {
            assert!(search.step_with_pool(&mut state, pool));
        }
        assert!(search.finalize_early_with_pool(&mut state, StopReason::UserStopped, pool));
        state
    });
    assert_eq!(report.stop_reason, StopReason::UserStopped);
    assert!(report.holdout_verified && !report.ranked.is_empty());

    // Finalizing before the first step still runs Gen 0 and holdout.
    let mut untouched = search.initial_checkpoint();
    assert!(search.finalize_early(&mut untouched, StopReason::TimeLimit));
    let (_, report) = assert_drive_parity("finalize at step 0", &search, untouched, |pool| {
        let mut state = search.initial_checkpoint();
        assert!(search.finalize_early_with_pool(&mut state, StopReason::TimeLimit, pool));
        state
    });
    assert_eq!(report.stop_reason, StopReason::TimeLimit);
}

#[test]
fn until_target_composed_and_exact_runs_are_thread_count_invariant() {
    // An unreachable 1% target ends in the safety limit plus the final holdout.
    let source = resolve(&hold_spin_doc(4, "2000000"));
    let mut genes = hold_spin_genes();
    genes["targetRtp"] = json!("10000");
    let composed = settings(
        21,
        until_target(config(10, 8, 64, 512, 3), 100, None, 32_000),
        genes,
    );
    let (state, report) = assert_run_parity("until-target composed", &source, &composed);
    assert!(state.is_training_cv_enabled());
    assert!(state.confirm_checks > 0);
    assert_eq!(report.stop_reason, StopReason::SafetyLimit);

    let classic = pure_classic(3);
    let exact = settings(
        12,
        until_target(config(40, 12, 64, 256, 3), 50_000, None, 32_000),
        json!({ "targetRtp": "400000", "awards": award_bounds(&classic) }),
    );
    let (_, report) = assert_run_parity("until-target exact", &classic, &exact);
    assert_eq!(report.method, Method::Exact);
    assert_eq!(report.stop_reason, StopReason::TargetReached);
}

#[test]
fn seed_measurement_matches_at_chunk_boundaries_and_on_hard_errors() {
    let cap = Amount(10_000_000);
    let composed = resolve(&with_policy(
        hold_spin_doc(3, "9000000"),
        Some("pool-exclusion"),
    ));
    let (classic, orchard) = (pure_classic(7), orchard());
    for (name, source) in [
        ("classic", &classic),
        ("orchard", &orchard),
        ("composed", &composed),
    ] {
        for count in [0, 1, 2, 4_095, 4_096, 4_097, 9_000] {
            let seeds = derive_seeds(b"parallel-measure", [7; 32], count);
            let expected = measure_seeds_fast(source, &seeds, cap).expect("natural evidence");
            assert_eq!(expected.0.rounds, count);
            assert_eq!(expected.1.is_some(), count >= 2);
            for pool in POOLS.iter() {
                assert_eq!(
                    measure_seeds_fast_with_pool(source, &seeds, cap, pool).as_ref(),
                    Some(&expected),
                    "{name}: {count} seeds @ {} threads",
                    pool.threads()
                );
            }
        }
    }
    // A zero cap is a hard evaluator error, not an unclassified attempt.
    let seeds = derive_seeds(b"parallel-measure", [9; 32], 5_000);
    for pool in POOLS.iter() {
        assert!(measure_seeds_fast_with_pool(&composed, &seeds, Amount(0), pool).is_none());
        assert!(
            measure_composed_training_cv_with_pool(&composed, &seeds, Amount(0), pool).is_none()
        );
    }
}

#[test]
fn conditional_expectation_measurement_matches_on_every_thread_count() {
    // `reservoir`: ~47% of 8,192 base spins trigger and overflow the 2,048-state reservoir, so
    // the order-dependent replacement draws are part of the comparison. The cap cases must bail
    // out to `None` unless the policy never binds.
    let cases = [
        ("rare", hold_spin_doc(4, "2000000"), 64, 1_000_000_000, true),
        (
            "reservoir",
            hold_spin_doc(3, "2000000"),
            2_048,
            1_000_000_000,
            true,
        ),
        (
            "base cap",
            hold_spin_doc(3, "2000000"),
            256,
            1_500_000,
            false,
        ),
        (
            "feature cap",
            hold_spin_doc(3, "9000000"),
            256,
            12_000_000,
            false,
        ),
    ];
    for (name, doc, rounds, cap, enabled) in cases {
        for policy in POLICIES {
            let source = resolve(&with_policy(doc.clone(), policy));
            let seeds = derive_seeds(b"parallel-cv", [42; 32], rounds);
            let expected = measure_composed_training_cv(&source, &seeds, Amount(cap));
            assert_eq!(
                expected.is_some(),
                enabled || policy == Some("natural-limit"),
                "{name} {policy:?}: unexpected estimator eligibility"
            );
            for pool in POOLS.iter() {
                assert_eq!(
                    measure_composed_training_cv_with_pool(&source, &seeds, Amount(cap), pool),
                    expected,
                    "{name} {policy:?} @ {} threads",
                    pool.threads()
                );
            }
        }
    }
}

#[test]
fn conditional_expectation_search_matches_under_every_maximum_return_policy() {
    for policy in POLICIES {
        let name = format!("cv search {policy:?}");
        let source = resolve(&with_policy(hold_spin_doc(4, "2000000"), policy));
        let settings = settings(77, config(3, 10, 32, 512, 4), hold_spin_genes());
        let (state, report) = assert_run_parity(&name, &source, &settings);
        assert!(state.is_training_cv_enabled(), "{name}");
        assert!(
            report.holdout_verified && report.ranked.len() >= 3,
            "{name}"
        );
        if policy.is_some() {
            assert!(
                any_cached_over_limit(&state),
                "{name}: candidates must exercise the cap"
            );
        }
    }
}

#[test]
fn alternate_wager_modes_match_under_every_maximum_return_policy() {
    let buy = json!({
        "kind": "buy-bonus", "id": "buy-free-spins",
        "cost": "20000000", "featureModeId": "free-spins"
    });
    let ante = json!({ "kind": "ante-bet", "id": "ante-bet", "cost": "1250000" });
    for policy in POLICIES {
        // Three reachable prices and twelve proposals guarantee duplicates inside Gen 0.
        let source = resolve(&with_policy(wager_doc("base", buy.clone()), policy));
        let price_only = settings(
            42,
            config(3, 12, 64, 1_024, 6),
            json!({
                "cap": "100000000",
                "wagerCost": { "min": "18000000", "max": "20000000", "increment": "1000000" }
            }),
        );
        let (state, report) =
            assert_run_parity(&format!("buy bonus {policy:?}"), &source, &price_only);
        let gen0 = &state.generations[0];
        assert!(
            gen0.unique_evaluated <= 3 && gen0.total_evaluated == 12,
            "duplicates inside one generation must be evaluated once"
        );
        assert!(
            report.ranked.iter().any(|c| c.edits.wager_cost.is_some()),
            "price gene must move"
        );

        let source = resolve(&with_policy(wager_doc("ante-bet", ante.clone()), policy));
        let ante_settings = settings(
            43,
            config(3, 8, 64, 1_024, 4),
            json!({
                "cap": "20000000",
                "targetHitPpm": 300_000,
                "awards": award_bounds(&source),
                "wagerCost": { "min": "1000000", "max": "2000000", "increment": "50000" }
            }),
        );
        let (_, report) =
            assert_run_parity(&format!("ante bet {policy:?}"), &source, &ante_settings);
        assert!(report.holdout_verified);
    }
}

#[test]
fn rejected_evidence_is_counted_identically_on_every_thread_count() {
    // An unobserved required payout rejects every candidate and leaves holdout without finalists.
    let source = orchard();
    let mut unreachable = orchard_settings(&source, 7, config(2, 6, 32, 256, 3));
    unreachable.constraints.required_payouts = vec![Amount(9_999_999)];
    let (state, report) = assert_run_parity("required payout", &source, &unreachable);
    assert!(report.ranked.is_empty() && !report.holdout_verified);
    assert_eq!(
        state.total_rejections[&Rejection::RequiredPayoutUnobserved],
        state.total_evaluated
    );

    // The rare repeat limit is absent from the 32 training rounds but present in the holdout
    // bank, so concurrently scored finalists are all rejected.
    let rare = resolve(&rare_repeat_limit_doc());
    let unclassified = |domain: &[u8], seed: u8, count: u32| {
        let seeds = derive_seeds(domain, [seed; 32], count);
        measure_seeds_fast(&rare, &seeds, Amount(50_000_000))
            .expect("repeat limits are unclassified, not hard errors")
            .0
            .unclassified
    };
    let seed = (0_u8..=255)
        .find(|&seed| {
            unclassified(b"emotiona-ga-train-v2", seed, 32) == 0
                && unclassified(b"emotiona-ga-holdout-v2", seed, 256) > 0
        })
        .expect("clean training with an unclassified holdout round");
    let settings = settings(
        seed,
        config(2, 8, 32, 256, 4),
        json!({
            "ruleAwards": [{
                "ruleId": "star-scatter", "count": 1,
                "min": "500000", "max": "5000000", "increment": "500000"
            }]
        }),
    );
    let (state, report) = assert_run_parity("holdout rejection", &rare, &settings);
    assert!(report.ranked.is_empty() && !report.holdout_verified);
    assert!(
        state.total_rejections[&Rejection::IncompleteNaturalEvidence] >= 3,
        "concurrently scored finalists must all be rejected"
    );
}

#[test]
fn heavy_8x8_cluster_cascade_free_spins_matches_on_every_thread_count() {
    let source = resolve(&heavy_cluster_doc());
    let cap = Amount(500_000_000);
    let seeds = derive_seeds(b"parallel-heavy", [8; 32], 4_200);
    let expected = measure_seeds_fast(&source, &seeds, cap).expect("natural evidence");
    assert!(expected.0.hits > 0 && expected.1.is_some());
    for pool in POOLS.iter() {
        assert_eq!(
            measure_seeds_fast_with_pool(&source, &seeds, cap, pool).as_ref(),
            Some(&expected),
            "heavy seeds @ {} threads",
            pool.threads()
        );
    }

    let rule_awards: Value = (5..=8)
        .map(|count| {
            json!({
                "ruleId": "clusters", "count": count,
                "min": "40000", "max": "2000000", "increment": "20000"
            })
        })
        .collect();
    let settings = settings(
        8,
        config(1, 6, 32, 256, 3),
        json!({ "cap": "500000000", "ruleAwards": rule_awards }),
    );
    let (_, report) = assert_run_parity("heavy 8x8", &source, &settings);
    assert!(report.holdout_verified);
    assert!(
        report
            .ranked
            .iter()
            .any(|c| c.origin != IndividualOrigin::Baseline),
        "evolved candidates must be verified"
    );
}
