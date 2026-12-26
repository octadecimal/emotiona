use emotiona_contract::{
    Amount,
    composed::{self, MAX_STEPS_V8},
    compute::{
        ComputePool, ComputePoolError, MAX_COMPUTE_THREADS, default_compute_threads,
        default_compute_threads_for_cores,
    },
    generation::Generation,
    maximum_return::FastRoundOutcome,
    optimization::GeneticSearch,
    resolution::{ResolvedSnapshot, resolve_lines},
    round::{GeneratedRound, Payload, Rules, play_resolved_round},
    stream::Seed,
};
use serde_json::{Value, json};
use std::collections::BTreeSet;

const PRISM_CLUSTERS_JSON: &str = include_str!("../fixtures/prism-clusters.json");

fn assert_send_sync<T: Send + Sync>() {}

#[test]
fn engine_types_are_send_and_sync() {
    assert_send_sync::<ResolvedSnapshot>();
    assert_send_sync::<Generation<'_>>();
    assert_send_sync::<GeneticSearch<'_>>();
    assert_send_sync::<ComputePool>();
}

#[test]
fn default_compute_threads_for_cores_matches_policy() {
    let cases = [
        (0, 1),
        (1, 1),
        (2, 2),
        (3, 2),
        (4, 3),
        (8, 7),
        (16, 15),
        (17, 16),
        (32, 16),
        (64, 16),
    ];
    for (cores, expected) in cases {
        assert_eq!(
            default_compute_threads_for_cores(cores),
            expected,
            "unexpected default thread count for {cores} cores"
        );
    }
    let detected = default_compute_threads();
    assert!((1..=16).contains(&detected));
}

#[test]
fn compute_pool_validation_and_thread_identity() {
    assert_eq!(
        ComputePool::new(0).unwrap_err(),
        ComputePoolError::InvalidThreadCount {
            requested: 0,
            max: MAX_COMPUTE_THREADS,
        }
    );
    let over = ComputePool::new(MAX_COMPUTE_THREADS + 1).unwrap_err();
    assert_eq!(
        over,
        ComputePoolError::InvalidThreadCount {
            requested: MAX_COMPUTE_THREADS + 1,
            max: MAX_COMPUTE_THREADS,
        }
    );
    assert!(over.to_string().contains("65"));

    let caller_id = std::thread::current().id();
    let single = ComputePool::single_threaded();
    assert_eq!(single.threads(), 1);
    assert!(format!("{single:?}").contains("dedicated_pool: false"));
    assert_eq!(single.install(|| std::thread::current().id()), caller_id);

    let one = ComputePool::new(1).expect("1 thread accepted");
    assert_eq!(one.threads(), 1);
    assert!(format!("{one:?}").contains("dedicated_pool: false"));
    assert_eq!(one.install(|| std::thread::current().id()), caller_id);

    for threads in [2, 4, 8] {
        let pool = ComputePool::new(threads).expect("valid thread count");
        assert_eq!(pool.threads(), threads);
        assert!(format!("{pool:?}").contains("dedicated_pool: true"));
        let worker_name =
            pool.install(|| std::thread::current().name().unwrap_or_default().to_owned());
        assert!(
            worker_name.starts_with("emotiona-compute-"),
            "expected dedicated worker thread name, got {worker_name:?}"
        );
    }

    let bounded = ComputePool::default_bounded();
    assert_eq!(bounded.threads(), default_compute_threads());
}

#[test]
fn compute_pool_par_map_preserves_exact_order() {
    let inputs: Vec<u32> = (0..1_024).collect();
    let expected: Vec<u64> = inputs
        .iter()
        .map(|&x| {
            let v = u64::from(x);
            v.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1)
        })
        .collect();

    for threads in [1, 2, 4, 8] {
        let pool = ComputePool::new(threads).expect("valid pool");

        let empty: Vec<u64> = pool.par_map_ordered(&[], |&x: &u32| u64::from(x));
        assert!(empty.is_empty());
        assert_eq!(pool.par_map_ordered(&[42_u32], |&x| x * 2), vec![84]);

        let mapped = pool.par_map_ordered(&inputs, |&x| {
            let v = u64::from(x);
            v.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1)
        });
        assert_eq!(
            mapped, expected,
            "par_map_ordered mismatch at {threads} threads"
        );

        assert!(pool.par_map_range(0..0, |x| x).is_empty());
        assert_eq!(pool.par_map_range(7..8, |x| x * 3), vec![21]);
        let range_mapped = pool.par_map_range(0..1_024, |x| {
            let v = u64::from(x);
            v.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1)
        });
        assert_eq!(
            range_mapped, expected,
            "par_map_range mismatch at {threads} threads"
        );
    }
}

fn seed_for(tag: u64, ordinal: u64) -> Seed {
    let mut seed = [0_u8; 32];
    seed[..8].copy_from_slice(&tag.to_be_bytes());
    seed[24..].copy_from_slice(&ordinal.to_be_bytes());
    seed
}

fn outcome_from_round(round: &GeneratedRound) -> (FastRoundOutcome, u64) {
    let draws = round
        .events()
        .iter()
        .filter(|e| matches!(e.payload, Payload::Drawn { .. }))
        .count() as u64;
    let outcome = match round.maximum_return() {
        Some(mr) => FastRoundOutcome {
            raw_award: mr.raw_award,
            credited_award: mr.credited_award,
            pool_eligible: mr.pool_eligible,
        },
        None => FastRoundOutcome {
            raw_award: round.total(),
            credited_award: round.total(),
            pool_eligible: true,
        },
    };
    (outcome, draws)
}

fn assert_cluster_parity(
    label: &str,
    snapshot: &ResolvedSnapshot,
    tag: u64,
    seeds: u64,
    cap: Amount,
) -> (usize, usize) {
    let rules = Rules {
        step_limit: MAX_STEPS_V8,
        cap: Some(cap),
    };
    let mut wins = 0_usize;
    let mut max_distinct_masks = 0_usize;
    for ordinal in 0..seeds {
        let seed = seed_for(tag, ordinal);
        let play_res = play_resolved_round(snapshot, seed, rules);
        let fast_res = composed::fast_outcome_with_draws(snapshot, seed, cap);
        match (play_res, fast_res) {
            (Ok(round), Ok((fast_outcome, fast_draws))) => {
                let (expected, play_draws) = outcome_from_round(&round);
                assert_eq!(
                    fast_outcome, expected,
                    "{label}: outcome mismatch at seed ordinal {ordinal}"
                );
                assert_eq!(
                    fast_draws, play_draws,
                    "{label}: draw count mismatch at seed ordinal {ordinal}"
                );
                if expected.credited_award.0 > 0 {
                    wins += 1;
                }
                for event in round.events() {
                    if let Payload::WinRulesEvaluated { candidates } = &event.payload {
                        let mut masks = BTreeSet::new();
                        for cand in candidates {
                            if cand.accepted() {
                                masks.insert(cand.positions.clone());
                            }
                        }
                        max_distinct_masks = max_distinct_masks.max(masks.len());
                    }
                }
            }
            (Err(play_err), Err(fast_err)) => {
                assert_eq!(
                    fast_err, play_err,
                    "{label}: error mismatch at seed ordinal {ordinal}"
                );
            }
            (play_res, fast_res) => {
                panic!(
                    "{label}: result mismatch at seed ordinal {ordinal}: play={play_res:?}, fast={fast_res:?}"
                );
            }
        }
    }
    (wins, max_distinct_masks)
}

fn cluster_awards(min_count: usize, max_count: usize) -> Value {
    let list: Vec<Value> = (min_count..=max_count)
        .map(|count| {
            let units = ((count - min_count + 1) as u64) * 500_000;
            json!({
                "count": count,
                "amount": units.to_string()
            })
        })
        .collect();
    Value::Array(list)
}

#[test]
fn prism_clusters_starter_fast_path_matches_play() {
    let snapshot = resolve_lines(PRISM_CLUSTERS_JSON).expect("prism clusters resolves");
    let (wins, _) = assert_cluster_parity("prism-clusters", &snapshot, 1, 400, Amount(100_000_000));
    assert!(wins > 0, "expected non-zero cluster wins on Prism Clusters");
}

fn heavy_8x8_cluster_doc(adjacency: &str) -> Value {
    let base_symbols = json!(["A", "B", "C", "D", "E", "W", "S"]);
    let base_weights = json!([
        ["A", 18],
        ["B", 18],
        ["C", 18],
        ["D", 16],
        ["E", 14],
        ["W", 4],
        ["S", 4]
    ]);
    let awards = cluster_awards(5, 24);
    let win_rules = json!({
        "between": "sum",
        "stack": "highest",
        "wilds": [{ "symbolId": "W", "excludes": ["S"], "ownPay": false }],
        "multipliers": [],
        "rules": [{
            "id": "clusters",
            "kind": "cluster",
            "direction": "left-to-right",
            "minimum": 5,
            "priority": 10,
            "exclusive": false,
            "overlap": true,
            "within": "highest-per-path",
            "symbols": ["A", "B", "C", "D", "E"],
            "adjacency": adjacency,
            "awards": awards
        }]
    });
    json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": format!("heavy-8x8-cluster-{adjacency}"),
        "modeId": "base",
        "dimensions": { "reels": 8, "rows": 8 },
        "winRules": win_rules,
        "modes": [
            {
                "id": "base",
                "symbols": base_symbols,
                "independentWeights": base_weights,
                "lines": [],
                "awards": [],
                "gridEffects": {
                    "repeat": "cascade",
                    "limit": 8,
                    "refill": base_weights,
                    "actions": []
                }
            },
            {
                "id": "free-spins",
                "symbols": base_symbols,
                "independentWeights": base_weights,
                "lines": [],
                "awards": [],
                "gridEffects": {
                    "repeat": "cascade",
                    "limit": 8,
                    "refill": base_weights,
                    "actions": []
                }
            }
        ],
        "features": [{
            "modeId": "free-spins",
            "priority": 10,
            "trigger": {
                "symbolId": "S",
                "from": ["base"],
                "entryThreshold": 4,
                "timing": "initial"
            },
            "behavior": {
                "kind": "additive",
                "initialSpins": 5,
                "retriggerThreshold": 4,
                "retriggerSpins": 3,
                "multiplier": {
                    "initial": 1,
                    "increment": 1,
                    "stepOn": "cascade",
                    "resetPerSpin": false,
                    "multiplyCoins": false
                }
            }
        }]
    })
}

#[test]
fn heavy_8x8_orthogonal_and_diagonal_clusters_with_cascades_and_free_spins_match_play() {
    for (tag, adjacency) in [(10, "orthogonal"), (11, "diagonal")] {
        let doc = heavy_8x8_cluster_doc(adjacency);
        let snapshot = resolve_lines(&doc.to_string()).expect("8x8 cluster doc resolves");
        let (wins, _) = assert_cluster_parity(
            &format!("8x8-{adjacency}"),
            &snapshot,
            tag,
            120,
            Amount(500_000_000),
        );
        assert!(wins > 0, "expected wins for 8x8 {adjacency} clusters");
    }
}

#[test]
fn cluster_within_modes_and_pure_wild_tie_breaking_match_play() {
    for (idx, within) in ["sum", "highest-per-path", "highest"]
        .into_iter()
        .enumerate()
    {
        let doc = json!({
            "version": 1,
            "evaluatorVersion": 8,
            "streamVersion": 1,
            "id": format!("cluster-within-{within}"),
            "modeId": "base",
            "dimensions": { "reels": 5, "rows": 4 },
            "winRules": {
                "between": "sum",
                "stack": "product",
                "wilds": [
                    { "symbolId": "W1", "excludes": [], "ownPay": true },
                    { "symbolId": "W2", "excludes": ["C"], "ownPay": false }
                ],
                "multipliers": [
                    { "symbolId": "W1", "factor": 2, "scope": "substitution" }
                ],
                "rules": [{
                    "id": "clusters",
                    "kind": "cluster",
                    "direction": "left-to-right",
                    "minimum": 2,
                    "priority": 10,
                    "exclusive": false,
                    "overlap": true,
                    "within": within,
                    "symbols": ["A", "B", "C", "W1"],
                    "adjacency": "orthogonal",
                    "awards": [
                        { "count": 2, "amount": "1000000" },
                        { "count": 3, "amount": "2000000" },
                        { "count": 4, "amount": "4000000" },
                        { "count": 5, "amount": "8000000" },
                        { "count": 6, "amount": "12000000" }
                    ]
                }]
            },
            "modes": [{
                "id": "base",
                "symbols": ["A", "B", "C", "W1", "W2"],
                "independentWeights": [["A", 4], ["B", 4], ["C", 4], ["W1", 5], ["W2", 4]],
                "lines": [],
                "awards": [],
                "gridEffects": {
                    "repeat": "cascade",
                    "limit": 4,
                    "refill": [["A", 4], ["B", 4], ["C", 4], ["W1", 5], ["W2", 4]],
                    "actions": []
                }
            }],
            "features": []
        });
        let snapshot = resolve_lines(&doc.to_string()).expect("within doc resolves");
        let (wins, _) = assert_cluster_parity(
            &format!("within-{within}"),
            &snapshot,
            20 + idx as u64,
            200,
            Amount(500_000_000),
        );
        assert!(wins > 0, "expected wins for within={within}");
    }
}

#[test]
fn cluster_highest_per_path_spills_past_64_distinct_masks_with_exact_parity() {
    // 8x8 grid with 10 paying symbols and 3 wilds having distinct `excludes` lists,
    // minimum cluster size 1 (awards for 1..=12): overlapping wilds adjacent to distinct
    // regular symbols generate > 64 distinct component masks in a single spin, exercising
    // the ClusterMaskDedup Vec spill path.
    let weights = json!([
        ["S0", 6],
        ["S1", 6],
        ["S2", 6],
        ["S3", 6],
        ["S4", 6],
        ["S5", 6],
        ["S6", 6],
        ["S7", 6],
        ["S8", 6],
        ["S9", 6],
        ["W1", 5],
        ["W2", 5],
        ["W3", 5]
    ]);
    let awards: Vec<Value> = (1..=12_u64)
        .map(|count| {
            json!({
                "count": count,
                "amount": (count * 100_000).to_string()
            })
        })
        .collect();
    let doc = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "cluster-spill-over-64-masks",
        "modeId": "base",
        "dimensions": { "reels": 8, "rows": 8 },
        "winRules": {
            "between": "sum",
            "stack": "highest",
            "wilds": [
                { "symbolId": "W1", "excludes": ["S5", "S6", "S7", "S8", "S9"], "ownPay": false },
                { "symbolId": "W2", "excludes": ["S0", "S1", "S7", "S8", "S9"], "ownPay": false },
                { "symbolId": "W3", "excludes": ["S0", "S1", "S2", "S3", "S4"], "ownPay": false }
            ],
            "multipliers": [
                { "symbolId": "W1", "factor": 2, "scope": "substitution" },
                { "symbolId": "W2", "factor": 3, "scope": "match" }
            ],
            "rules": [{
                "id": "clusters",
                "kind": "cluster",
                "direction": "left-to-right",
                "minimum": 1,
                "priority": 10,
                "exclusive": false,
                "overlap": true,
                "within": "highest-per-path",
                "symbols": ["S0", "S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9"],
                "adjacency": "orthogonal",
                "awards": awards
            }]
        },
        "modes": [{
            "id": "base",
            "symbols": ["S0", "S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9", "W1", "W2", "W3"],
            "independentWeights": weights,
            "lines": [],
            "awards": [],
            "gridEffects": {
                "repeat": "cascade",
                "limit": 2,
                "refill": weights,
                "actions": []
            }
        }],
        "features": []
    });
    let snapshot = resolve_lines(&doc.to_string()).expect("spill doc resolves");
    let (wins, max_distinct_masks) = assert_cluster_parity(
        "cluster-spill-over-64",
        &snapshot,
        30,
        60,
        Amount(500_000_000),
    );
    assert!(wins > 0);
    assert!(
        max_distinct_masks > 64,
        "expected fixture to exceed 64 distinct component masks per spin, got {max_distinct_masks}"
    );
}

#[test]
fn cluster_all_multiplier_scopes_and_stack_modes_match_play() {
    let mut tag = 40_u64;
    for scope in ["grid", "match", "substitution"] {
        for stack in ["highest", "additive-bonus", "product"] {
            tag += 1;
            let doc = json!({
                "version": 1,
                "evaluatorVersion": 8,
                "streamVersion": 1,
                "id": format!("cluster-mult-{scope}-{stack}"),
                "modeId": "base",
                "dimensions": { "reels": 5, "rows": 3 },
                "winRules": {
                    "between": "sum",
                    "stack": stack,
                    "wilds": [
                        { "symbolId": "W", "excludes": [], "ownPay": true }
                    ],
                    "multipliers": [
                        { "symbolId": "W", "factor": 2, "scope": scope },
                        { "symbolId": "M", "factor": 3, "scope": scope }
                    ],
                    "rules": [{
                        "id": "clusters",
                        "kind": "cluster",
                        "direction": "left-to-right",
                        "minimum": 3,
                        "priority": 10,
                        "exclusive": false,
                        "overlap": true,
                        "within": "highest-per-path",
                        "symbols": ["A", "B", "M", "W"],
                        "adjacency": "orthogonal",
                        "awards": [
                            { "count": 3, "amount": "1000000" },
                            { "count": 4, "amount": "2000000" },
                            { "count": 5, "amount": "5000000" }
                        ]
                    }]
                },
                "modes": [{
                    "id": "base",
                    "symbols": ["A", "B", "M", "W"],
                    "independentWeights": [["A", 6], ["B", 6], ["M", 3], ["W", 3]],
                    "lines": [],
                    "awards": [],
                    "gridEffects": {
                        "repeat": "cascade",
                        "limit": 3,
                        "refill": [["A", 6], ["B", 6], ["M", 3], ["W", 3]],
                        "actions": []
                    }
                }],
                "features": []
            });
            let snapshot = resolve_lines(&doc.to_string()).expect("mult cluster doc resolves");
            let (wins, _) = assert_cluster_parity(
                &format!("mult-{scope}-{stack}"),
                &snapshot,
                tag,
                120,
                Amount(1_000_000_000),
            );
            assert!(wins > 0, "expected wins for scope={scope} stack={stack}");
        }
    }
}

#[test]
fn cluster_between_modes_match_play() {
    for (idx, between) in ["sum", "priority", "highest"].into_iter().enumerate() {
        let doc = json!({
            "version": 1,
            "evaluatorVersion": 8,
            "streamVersion": 1,
            "id": format!("cluster-between-{between}"),
            "modeId": "base",
            "dimensions": { "reels": 5, "rows": 4 },
            "winRules": {
                "between": between,
                "stack": "highest",
                "wilds": [{ "symbolId": "W", "excludes": ["S"], "ownPay": false }],
                "multipliers": [],
                "rules": [
                    {
                        "id": "high-clusters",
                        "kind": "cluster",
                        "direction": "left-to-right",
                        "minimum": 3,
                        "priority": 20,
                        "exclusive": false,
                        "overlap": true,
                        "within": "highest-per-path",
                        "symbols": ["A", "B"],
                        "adjacency": "orthogonal",
                        "awards": [
                            { "count": 3, "amount": "1500000" },
                            { "count": 4, "amount": "3000000" },
                            { "count": 5, "amount": "6000000" }
                        ]
                    },
                    {
                        "id": "diag-clusters",
                        "kind": "cluster",
                        "direction": "left-to-right",
                        "minimum": 3,
                        "priority": 10,
                        "exclusive": false,
                        "overlap": true,
                        "within": "sum",
                        "symbols": ["C", "D"],
                        "adjacency": "diagonal",
                        "awards": [
                            { "count": 3, "amount": "1000000" },
                            { "count": 4, "amount": "2500000" },
                            { "count": 5, "amount": "5000000" }
                        ]
                    },
                    {
                        "id": "scatters",
                        "kind": "scatter",
                        "direction": "left-to-right",
                        "minimum": 3,
                        "priority": 5,
                        "exclusive": false,
                        "overlap": true,
                        "within": "highest-per-path",
                        "symbols": ["S"],
                        "awards": [
                            { "count": 3, "amount": "2000000" },
                            { "count": 4, "amount": "5000000" }
                        ]
                    }
                ]
            },
            "modes": [{
                "id": "base",
                "symbols": ["A", "B", "C", "D", "W", "S"],
                "independentWeights": [["A", 5], ["B", 5], ["C", 5], ["D", 5], ["W", 3], ["S", 4]],
                "lines": [],
                "awards": [],
                "gridEffects": {
                    "repeat": "cascade",
                    "limit": 4,
                    "refill": [["A", 5], ["B", 5], ["C", 5], ["D", 5], ["W", 3], ["S", 4]],
                    "actions": []
                }
            }],
            "features": []
        });
        let snapshot = resolve_lines(&doc.to_string()).expect("between doc resolves");
        let (wins, _) = assert_cluster_parity(
            &format!("between-{between}"),
            &snapshot,
            60 + idx as u64,
            150,
            Amount(500_000_000),
        );
        assert!(wins > 0, "expected wins for between={between}");
    }
}

#[test]
fn cluster_ragged_and_inactive_layouts_match_play() {
    for (idx, adjacency) in ["orthogonal", "diagonal"].into_iter().enumerate() {
        let doc = json!({
            "version": 1,
            "evaluatorVersion": 8,
            "streamVersion": 1,
            "id": format!("cluster-ragged-{adjacency}"),
            "modeId": "base",
            "dimensions": { "reels": 6, "rows": 6 },
            "layout": {
                "heights": [4, 5, 6, 6, 5, 4],
                "inactive": [[1, 2], [2, 2], [3, 3], [4, 1]]
            },
            "winRules": {
                "between": "sum",
                "stack": "additive-bonus",
                "wilds": [{ "symbolId": "W", "excludes": [], "ownPay": false }],
                "multipliers": [{ "symbolId": "W", "factor": 2, "scope": "match" }],
                "rules": [{
                    "id": "ragged-clusters",
                    "kind": "cluster",
                    "direction": "left-to-right",
                    "minimum": 4,
                    "priority": 10,
                    "exclusive": false,
                    "overlap": true,
                    "within": "highest-per-path",
                    "symbols": ["A", "B", "C", "D"],
                    "adjacency": adjacency,
                    "awards": cluster_awards(4, 16)
                }]
            },
            "modes": [{
                "id": "base",
                "symbols": ["A", "B", "C", "D", "W"],
                "independentWeights": [["A", 7], ["B", 7], ["C", 7], ["D", 7], ["W", 3]],
                "lines": [],
                "awards": [],
                "gridEffects": {
                    "repeat": "cascade",
                    "limit": 5,
                    "refill": [["A", 7], ["B", 7], ["C", 7], ["D", 7], ["W", 3]],
                    "actions": []
                }
            }],
            "features": []
        });
        let snapshot = resolve_lines(&doc.to_string()).expect("ragged layout doc resolves");
        let (wins, _) = assert_cluster_parity(
            &format!("ragged-{adjacency}"),
            &snapshot,
            70 + idx as u64,
            150,
            Amount(500_000_000),
        );
        assert!(wins > 0, "expected wins for ragged layout ({adjacency})");
    }
}

#[test]
fn cluster_all_maximum_return_policies_match_play() {
    let policies: [(&str, Option<Value>); 4] = [
        ("hard-stop", None),
        (
            "capped-continuation",
            Some(json!({ "version": 1, "kind": "capped-continuation" })),
        ),
        (
            "natural-limit",
            Some(json!({ "version": 1, "kind": "natural-limit" })),
        ),
        (
            "pool-exclusion",
            Some(json!({ "version": 1, "kind": "pool-exclusion" })),
        ),
    ];

    for (idx, (name, policy)) in policies.into_iter().enumerate() {
        let mut doc = heavy_8x8_cluster_doc("orthogonal");
        doc["id"] = Value::String(format!("cluster-policy-{name}"));
        if let Some(policy) = policy {
            doc["maximumReturnPolicy"] = policy;
        }
        let snapshot = resolve_lines(&doc.to_string()).expect("policy cluster doc resolves");
        // Tight 5x cap forces frequent cap-hit / clipping / natural-limit / exclusion paths.
        let (wins, _) = assert_cluster_parity(
            &format!("policy-{name}"),
            &snapshot,
            80 + idx as u64,
            120,
            Amount(5_000_000),
        );
        assert!(wins > 0, "expected wins for policy={name}");
    }
}
