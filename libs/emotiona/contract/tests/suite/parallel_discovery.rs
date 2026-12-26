//! Pooled discovery must reproduce a seed-by-seed, full-ledger scan exactly,
//! whatever the thread count, chunk alignment, or evaluator screening path.

use emotiona_contract::{
    Amount,
    compute::ComputePool,
    feasibility::{DiversityMinima, ExactTarget, PlanInput, Share},
    generation::{
        AwardSplit, Discovery, Error, Generation, MAX_LATEST_KEPT, RetentionPolicy, Settings,
        checkpoint_lists,
    },
    maximum_return::{MaximumReturnStats, PolicyKind, RoundAward},
    resolution::{ResolvedSnapshot, resolve_lines},
    round::{GeneratedRound, Payload, RoundError, play_resolved_round},
    stream::Seed,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

const PREFIX: [u8; 24] = [0x2d; 24];
/// Crosses two 512-seed chunk boundaries and ends inside a third chunk.
const BUDGET: u32 = 1_100;
const POLICIES: [Option<&str>; 4] = [
    None,
    Some("capped-continuation"),
    Some("natural-limit"),
    Some("pool-exclusion"),
];

fn pools() -> Vec<ComputePool> {
    [1, 2, 4, 8]
        .into_iter()
        .map(|threads| ComputePool::new(threads).unwrap())
        .collect()
}

fn seed(ordinal: u32) -> Seed {
    let mut seed = [0; 32];
    seed[..24].copy_from_slice(&PREFIX);
    seed[24..].copy_from_slice(&u64::from(ordinal).to_be_bytes());
    seed
}

fn settings(budget: u32, max_retained: u32, retention_policy: RetentionPolicy) -> Settings {
    Settings {
        seed_prefix: PREFIX,
        seed_budget: budget,
        evidence_seeds: 0,
        enumeration_limit: 0,
        max_retained,
        retention_policy,
    }
}

fn play(snapshot: &ResolvedSnapshot, cap: Amount, ordinal: u32) -> Option<GeneratedRound> {
    match play_resolved_round(snapshot, seed(ordinal), snapshot.default_rules(Some(cap))) {
        Ok(round) => Some(round),
        Err(RoundError::StepLimit | RoundError::GridRepeatLimit) => None,
        Err(error) => panic!("unexpected hard error at {ordinal}: {error:?}"),
    }
}

/// Target the most frequent payouts equally, leaving the rest unweighted.
fn plan(snapshot: &ResolvedSnapshot, cap: Amount, keys: usize) -> PlanInput {
    let mut counts = BTreeMap::<Amount, u32>::new();
    for ordinal in 0..200 {
        if let Some(payout) =
            play(snapshot, cap, ordinal).and_then(|round| round.allocation_payout())
        {
            *counts.entry(payout).or_default() += 1;
        }
    }
    let mut ranked: Vec<_> = counts.into_iter().collect();
    ranked.sort_by_key(|&(payout, count)| (std::cmp::Reverse(count), payout));
    ranked.truncate(keys);
    ranked.sort();
    assert!(
        !ranked.is_empty(),
        "no allocatable payout under {cap:?} and {:?}",
        snapshot.maximum_return_policy()
    );
    PlanInput {
        cap,
        hit_rate: None,
        rtp: None,
        exacts: ranked
            .iter()
            .map(|&(payout, _)| ExactTarget {
                payout,
                probability: Share::new(1, ranked.len() as u64).unwrap(),
                minima: DiversityMinima::default(),
            })
            .collect(),
        ranges: vec![],
    }
}

/// The split read from feature entries and exits, not from mode paths.
fn split(round: &GeneratedRound) -> AwardSplit {
    let mut open_features = 0;
    let (mut base, mut feature) = (0, 0);
    for event in round.events() {
        match event.payload {
            Payload::FeatureEntered => open_features += 1,
            Payload::FeatureExited => open_features -= 1,
            Payload::AwardApplied { .. } if open_features > 0 => feature += event.delta.0,
            Payload::AwardApplied { .. } => base += event.delta.0,
            _ => {}
        }
    }
    AwardSplit {
        base: Amount(base),
        feature: Amount(feature),
    }
}

/// Sequential discovery written against public round playback only.
struct Reference {
    end: u32,
    retained: BTreeMap<u32, (Amount, Option<RoundAward>, String)>,
    splits: BTreeMap<u32, AwardSplit>,
    unclassified: u32,
    maximum_return: Option<MaximumReturnStats>,
    saturated: bool,
}

fn reference(run: &Generation<'_>, snapshot: &ResolvedSnapshot, budget: u32) -> Reference {
    let cap = run.allocation().identity().cap();
    let caps = run.retention_caps();
    let mut counts = BTreeMap::<Amount, u32>::new();
    let mut found = Reference {
        end: 0,
        retained: BTreeMap::new(),
        splits: BTreeMap::new(),
        unclassified: 0,
        maximum_return: snapshot
            .maximum_return_policy()
            .map(|policy| MaximumReturnStats {
                policy,
                at_or_above_limit: 0,
                over_limit: 0,
                clipped: 0,
                excluded: 0,
                raw_maximum: None,
                credited_maximum: None,
            }),
        saturated: false,
    };
    for ordinal in 0..budget {
        found.end = ordinal + 1;
        let Some(round) = play(snapshot, cap, ordinal) else {
            found.unclassified += 1;
            continue;
        };
        if let (Some(stats), Some(seen)) = (&mut found.maximum_return, round.maximum_return()) {
            let limit = RoundAward::from(cap);
            stats.at_or_above_limit += u32::from(seen.raw_award >= limit);
            stats.over_limit += u32::from(seen.raw_award > limit);
            stats.clipped += u32::from(seen.raw_award > seen.credited_award);
            stats.excluded += u32::from(!seen.pool_eligible);
            stats.raw_maximum = stats.raw_maximum.max(Some(seen.raw_award));
            stats.credited_maximum = stats.credited_maximum.max(Some(seen.credited_award));
        }
        let Some(payout) = round.allocation_payout().filter(|payout| {
            run.allocation()
                .exacts()
                .iter()
                .any(|key| key.payout == *payout)
        }) else {
            continue;
        };
        let count = counts.entry(payout).or_default();
        if caps.as_ref().is_some_and(|caps| *count >= caps[&payout]) {
            continue;
        }
        *count += 1;
        found.splits.insert(ordinal, split(&round));
        let mut digest = Sha256::new().chain_update(b"emotiona-lines-trace-v1\0");
        serde_json::to_writer(&mut digest, &round).unwrap();
        found.retained.insert(
            ordinal,
            (
                payout,
                round.maximum_return().map(|evidence| evidence.raw_award),
                format!("{:x}", digest.finalize()),
            ),
        );
        if caps.as_ref().is_some_and(|caps| {
            caps.iter()
                .all(|(payout, cap)| counts.get(payout) == Some(cap))
        }) {
            found.saturated = true;
            break;
        }
    }
    found
}

fn assert_same(label: &str, actual: &Discovery, expected: &Discovery) {
    assert_eq!(
        String::from_utf8(actual.checkpoint().unwrap()).unwrap(),
        String::from_utf8(expected.checkpoint().unwrap()).unwrap(),
        "{label}: checkpoint"
    );
    assert!(
        actual.outcomes().eq(expected.outcomes()),
        "{label}: outcomes"
    );
    for outcome in expected.outcomes() {
        assert_eq!(
            actual.split(outcome.ordinal),
            expected.split(outcome.ordinal),
            "{label}: split at {}",
            outcome.ordinal
        );
    }
    assert_eq!(actual.latest_kept(), expected.latest_kept(), "{label}");
    assert_eq!(actual.scanned_ranges(), expected.scanned_ranges());
    assert_eq!(
        actual.unclassified_attempts(),
        expected.unclassified_attempts()
    );
    assert_eq!(actual.maximum_return(), expected.maximum_return());
    assert_eq!(actual.is_saturated(), expected.is_saturated());
}

/// Check one scan against the reference, then every pool, batch split and
/// restore against that scan.
fn verify(
    label: &str,
    snapshot: &ResolvedSnapshot,
    plan: &PlanInput,
    settings: Settings,
) -> Discovery {
    let run = Generation::prepare(snapshot, plan, settings)
        .unwrap_or_else(|error| panic!("{label}: {error:?}"));
    let budget = settings.seed_budget;
    let mut single = run.start();
    run.scan(&mut single, 0..budget).unwrap();

    let expected = reference(&run, snapshot, budget);
    let retained: BTreeMap<_, _> = single
        .outcomes()
        .map(|outcome| {
            assert_eq!(outcome.seed, seed(outcome.ordinal), "{label}");
            (
                outcome.ordinal,
                (
                    outcome.payout,
                    outcome.raw_award,
                    outcome.trace_hash.clone(),
                ),
            )
        })
        .collect();
    assert_eq!(retained, expected.retained, "{label}: retained");
    assert_eq!(
        single.scanned_ranges(),
        std::slice::from_ref(&(0..expected.end)),
        "{label}: cutoff"
    );
    assert_eq!(single.unclassified_attempts(), expected.unclassified);
    assert_eq!(single.maximum_return(), expected.maximum_return, "{label}");
    assert_eq!(single.is_saturated(), expected.saturated, "{label}");
    let checkpoint = single.checkpoint().unwrap();
    let mut latest = BTreeMap::<Amount, Vec<u32>>::new();
    // Replay recomputes every fingerprint from a fresh full ledger.
    for outcome in single.outcomes() {
        run.replay(outcome).unwrap();
        let split = expected.splits[&outcome.ordinal];
        assert_eq!(split.base.0 + split.feature.0, outcome.payout.0, "{label}");
        assert_eq!(single.split(outcome.ordinal), Some(split), "{label}");
        latest
            .entry(outcome.payout)
            .or_default()
            .insert(0, outcome.ordinal);
    }
    let listed: BTreeMap<_, Vec<_>> = single
        .latest_kept()
        .into_iter()
        .map(|(payout, seeds)| (payout, seeds.iter().map(|seed| seed.ordinal).collect()))
        .collect();
    for ordinals in latest.values_mut() {
        ordinals.truncate(MAX_LATEST_KEPT);
    }
    assert_eq!(listed, latest, "{label}: latest kept");
    // A listed seed replays alone from its outcome or from the checkpoint.
    for kept in single.latest_kept().into_values().flatten() {
        let outcome = single.outcome_by_ordinal(kept.ordinal).unwrap();
        assert_eq!(kept.payout, outcome.payout, "{label}");
        assert_eq!(kept.seed_tag, "2d2d2d2d", "{label}");
        assert_eq!(run.kept_seed(outcome).unwrap(), kept, "{label}");
        let checkpointed = run
            .replay_checkpointed(&checkpoint, kept.ordinal, usize::MAX)
            .unwrap()
            .expect("a listed seed");
        assert_eq!(
            serde_json::to_vec(&checkpointed).unwrap(),
            serde_json::to_vec(&run.replay(outcome).unwrap()).unwrap(),
            "{label}"
        );
    }
    let unlisted = (0..=budget)
        .find(|&ordinal| single.outcome_by_ordinal(ordinal).is_none())
        .unwrap();
    assert!(!checkpoint_lists(&checkpoint, unlisted).unwrap());
    assert!(
        run.replay_checkpointed(&checkpoint, unlisted, usize::MAX)
            .unwrap()
            .is_none(),
        "{label}: {unlisted} is not a kept seed"
    );
    for pool in pools() {
        let label = format!("{label} on {} threads", pool.threads());
        let mut whole = run.start();
        run.scan_with_pool(&mut whole, 0..budget, &pool).unwrap();
        assert_same(&label, &whole, &single);

        // Batches move the chunk boundaries relative to the saturation cutoff.
        let mut batched = run.start();
        let mut cursor = 0;
        while cursor < budget && !batched.is_saturated() {
            let end = (cursor + 389).min(budget);
            run.scan_with_pool(&mut batched, cursor..end, &pool)
                .unwrap();
            cursor = end;
        }
        assert_same(&format!("{label}, batched"), &batched, &single);

        let restored = run.restore_with_pool(&checkpoint, &pool).unwrap();
        assert_same(&format!("{label}, restored"), &restored, &single);
    }
    single
}

/// Cover the unlimited and the per-bucket retention commit paths.
fn verify_policies(label: &str, snapshot: &ResolvedSnapshot, cap: Amount, budget: u32) {
    let plan = plan(snapshot, cap, 5);
    let global = verify(
        &format!("{label} global"),
        snapshot,
        &plan,
        settings(budget, budget, RetentionPolicy::GlobalLimit),
    );
    assert!(global.outcomes().len() > 0, "{label} retained nothing");
    verify(
        &format!("{label} per-bucket"),
        snapshot,
        &plan,
        settings(budget, 40, RetentionPolicy::PerBucket),
    );
}

fn resolve(draft: &Value) -> ResolvedSnapshot {
    resolve_lines(&draft.to_string()).unwrap()
}

fn with_policy(mut draft: Value, policy: Option<&str>) -> Value {
    if let Some(kind) = policy {
        draft["maximumReturnPolicy"] = json!({"version": 1, "kind": kind});
    }
    draft
}

fn fixture(source: &str) -> Value {
    serde_json::from_str(source).unwrap()
}

fn cyclic_lines() -> Value {
    fixture(include_str!("../fixtures/seeded-lines-v1.json"))
}

fn independent_lines() -> Value {
    fixture(include_str!("../fixtures/independent-lines.json"))["authoring"].clone()
}

/// Most grids miss, so cascades settle as well as chain.
fn blank_heavy_weights() -> Value {
    json!([["a", 1], ["b", 1], ["blank", 4]])
}

fn scatter_rules(symbols: &[(&str, u64)]) -> Value {
    json!({
        "between": "sum", "stack": "highest", "wilds": [], "multipliers": [],
        "rules": symbols.iter().map(|(symbol, amount)| json!({
            "id": format!("{symbol}-pay"), "kind": "scatter", "direction": "left-to-right",
            "minimum": 5, "priority": 0, "exclusive": false, "overlap": true,
            "within": "highest", "symbols": [symbol],
            "awards": (5..=9).map(|count| json!({
                "count": count,
                "amount": ((count - 4) * amount).to_string(),
            })).collect::<Vec<_>>(),
        })).collect::<Vec<_>>()
    })
}

fn win_rules() -> Value {
    let mut draft = independent_lines();
    draft["evaluatorVersion"] = json!(4);
    draft["modes"][0]["symbols"] = json!(["a", "b", "blank"]);
    draft["modes"][1]["independentWeights"] = blank_heavy_weights();
    draft["winRules"] = scatter_rules(&[("a", 500_000), ("b", 1_000_000)]);
    draft
}

/// Random entries and retriggers, so rounds range from one spin to many.
fn free_spins() -> Value {
    let mut draft = fixture(include_str!("../fixtures/free-spins-v5.json"));
    draft["modes"][0]["independentWeights"] = json!([["a", 3], ["star", 2]]);
    draft["modes"][0].as_object_mut().unwrap().remove("strips");
    draft["freeSpins"]["entryThreshold"] = json!(8);
    draft
}

/// Cheap retriggers drive some rounds past the event step limit.
fn interrupted_free_spins() -> Value {
    let mut draft = fixture(include_str!("../fixtures/free-spins-v5.json"));
    draft["freeSpins"]["retriggerThreshold"] = json!(1);
    draft["freeSpins"]["retriggerSpins"] = json!(4);
    draft["freeSpins"]["multiplierIncrement"] = json!(0);
    draft["modes"][1]["strips"][0] = json!(["star", "a", "a", "a", "a", "a", "a", "a", "a", "a"]);
    draft
}

fn topology() -> Value {
    let mut draft = cyclic_lines();
    draft["evaluatorVersion"] = json!(6);
    draft["winRules"] = json!({
        "between": "sum", "stack": "highest", "wilds": [], "multipliers": [],
        "layout": {"heights": [3, 2, 3, 1, 1], "inactive": [[0, 1]]},
        "rules": [{
            "id": "ways", "kind": "ways", "direction": "left-to-right",
            "minimum": 3, "priority": 0, "exclusive": false, "overlap": true,
            "within": "highest-per-path", "symbols": ["a"],
            "awards": [{"count": 3, "amount": "2000000"}, {"count": 4, "amount": "3000000"}]
        }]
    });
    draft
}

/// Cascades refill at random, so some exceed the repeat limit and stay
/// unclassified while others settle.
fn grid_effects() -> Value {
    let mut draft = win_rules();
    draft["evaluatorVersion"] = json!(7);
    draft["gridEffects"] = json!({
        "repeat": "cascade", "limit": 1,
        "refill": blank_heavy_weights(), "actions": [],
    });
    draft
}

fn line_rules() -> Value {
    json!({
        "between": "sum", "stack": "highest", "wilds": [], "multipliers": [],
        "rules": [{
            "id": "paylines", "kind": "line", "direction": "left-to-right",
            "minimum": 1, "priority": 10, "exclusive": false, "overlap": true,
            "within": "highest-per-path", "symbols": [], "awards": []
        }]
    })
}

fn ante_bet() -> Value {
    json!({
        "version": 1, "evaluatorVersion": 8, "streamVersion": 1,
        "id": "ante", "modeId": "ante-bet",
        "dimensions": {"reels": 5, "rows": 3},
        "wagerMode": {"kind": "ante-bet", "id": "ante-bet", "cost": "1250000"},
        "modes": [
            {
                "id": "base", "symbols": ["A", "B", "C", "D"],
                "strips": [["A", "B", "C", "D"], ["A"], ["A"], ["A"], ["A"]],
                "lines": [{"id": "mid", "rows": [1, 1, 1, 1, 1]}],
                "awards": [
                    {"symbolId": "A", "count": 3, "amount": ["1.25"], "quantize": "exact"},
                    {"symbolId": "B", "count": 1, "amount": ["0.5"], "quantize": "exact"},
                    {"symbolId": "C", "count": 1, "amount": ["2.5"], "quantize": "exact"},
                    {"symbolId": "D", "count": 1, "amount": ["5.0"], "quantize": "exact"}
                ],
                "winRules": line_rules()
            },
            {
                "id": "ante-bet", "parent": "base",
                "symbols": ["A", "B", "C", "D", "X"],
                "strips": [["A", "B", "C", "D", "X"], ["A"], ["A"], ["A"], ["A"]]
            }
        ]
    })
}

/// Two bought spins, each paying 0x, 25x, 50x or 100x.
fn buy_bonus() -> Value {
    json!({
        "version": 1, "evaluatorVersion": 8, "streamVersion": 1,
        "id": "buy", "modeId": "base",
        "dimensions": {"reels": 5, "rows": 3},
        "wagerMode": {
            "kind": "buy-bonus", "id": "buy-fs", "cost": "100000000",
            "featureModeId": "free-spins"
        },
        "modes": [
            {
                "id": "base", "symbols": ["L", "M", "H", "S"],
                "strips": [["L", "S"], ["L", "S"], ["L", "S"], ["L", "S"], ["L", "S"]],
                "lines": [{"id": "mid", "rows": [1, 1, 1, 1, 1]}],
                "awards": [
                    {"symbolId": "L", "count": 3, "amount": ["25"], "quantize": "exact"},
                    {"symbolId": "M", "count": 3, "amount": ["50"], "quantize": "exact"},
                    {"symbolId": "H", "count": 3, "amount": ["100"], "quantize": "exact"}
                ],
                "winRules": line_rules()
            },
            {
                "id": "free-spins", "parent": "base",
                "independentWeights": [["L", 35], ["M", 30], ["H", 20], ["S", 15]],
                "winRules": line_rules(),
                "awards": [
                    {"symbolId": "L", "count": 1, "amount": ["25"], "quantize": "exact"},
                    {"symbolId": "M", "count": 1, "amount": ["50"], "quantize": "exact"},
                    {"symbolId": "H", "count": 1, "amount": ["100"], "quantize": "exact"}
                ]
            }
        ],
        "features": [{
            "modeId": "free-spins", "priority": 10,
            "trigger": {
                "symbolId": "S", "from": ["base"], "entryThreshold": 3, "timing": "initial"
            },
            "behavior": {
                "kind": "additive", "initialSpins": 2,
                "retriggerThreshold": 15, "retriggerSpins": 1,
                "multiplier": {
                    "initial": 1, "increment": 0, "stepOn": "spin",
                    "resetPerSpin": false, "multiplyCoins": false
                }
            }
        }]
    })
}

/// A rare trigger enters a feature that always retriggers, so those rounds
/// exhaust the step limit while the rest settle in one spin.
fn rarely_endless_feature() -> Value {
    let mut reel = ["a", "b", "c", "c"].repeat(50);
    reel[0] = "star";
    json!({
        "version": 1, "evaluatorVersion": 8, "streamVersion": 1,
        "id": "endless", "modeId": "base",
        "dimensions": {"reels": 5, "rows": 3},
        "modes": [
            {
                "id": "base", "symbols": ["a", "b", "c", "star"],
                "strips": [reel, ["a"], ["a"], ["a"], ["a"]],
                "lines": [{"id": "mid", "rows": [1, 1, 1, 1, 1]}],
                "awards": [
                    {"symbolId": "a", "count": 5, "amount": ["2"], "quantize": "exact"},
                    {"symbolId": "b", "count": 1, "amount": ["1"], "quantize": "exact"}
                ],
                "winRules": line_rules()
            },
            {
                "id": "loop", "parent": "base",
                "strips": [["star"], ["star"], ["star"], ["star"], ["star"]]
            }
        ],
        "features": [{
            "modeId": "loop", "priority": 10,
            "trigger": {
                "symbolId": "star", "from": ["base"], "entryThreshold": 1, "timing": "initial"
            },
            "behavior": {
                "kind": "additive", "initialSpins": 5,
                "retriggerThreshold": 3, "retriggerSpins": 5,
                "multiplier": {
                    "initial": 1, "increment": 0, "stepOn": "spin",
                    "resetPerSpin": false, "multiplyCoins": false
                }
            }
        }]
    })
}

fn heavy_clusters() -> Value {
    let weights = json!([
        ["A", 18],
        ["B", 18],
        ["C", 18],
        ["D", 16],
        ["E", 14],
        ["W", 4],
        ["S", 4]
    ]);
    let mode = |id: &str| {
        json!({
            "id": id, "symbols": ["A", "B", "C", "D", "E", "W", "S"],
            "independentWeights": weights, "lines": [], "awards": [],
            "gridEffects": {
                "repeat": "cascade", "limit": 8,
                "refill": weights, "actions": []
            }
        })
    };
    json!({
        "version": 1, "evaluatorVersion": 8, "streamVersion": 1,
        "id": "heavy", "modeId": "base",
        "dimensions": {"reels": 8, "rows": 8},
        "winRules": {
            "between": "sum", "stack": "highest",
            "wilds": [{"symbolId": "W", "excludes": ["S"], "ownPay": false}],
            "multipliers": [],
            "rules": [{
                "id": "clusters", "kind": "cluster", "direction": "left-to-right",
                "minimum": 5, "priority": 10, "exclusive": false, "overlap": true,
                "within": "highest-per-path", "symbols": ["A", "B", "C", "D", "E"],
                "adjacency": "orthogonal",
                "awards": (5..=24).map(|count| json!({
                    "count": count, "amount": ((count - 4) * 500_000).to_string()
                })).collect::<Vec<_>>()
            }]
        },
        "modes": [mode("base"), mode("free-spins")],
        "features": [{
            "modeId": "free-spins", "priority": 10,
            "trigger": {
                "symbolId": "S", "from": ["base"], "entryThreshold": 4, "timing": "initial"
            },
            "behavior": {
                "kind": "additive", "initialSpins": 5,
                "retriggerThreshold": 4, "retriggerSpins": 3,
                "multiplier": {
                    "initial": 1, "increment": 1, "stepOn": "cascade",
                    "resetPerSpin": false, "multiplyCoins": false
                }
            }
        }]
    })
}

#[test]
fn legacy_evaluators_match_the_full_ledger_reference() {
    for (label, draft, cap) in [
        ("v1 cyclic", cyclic_lines(), 7_000_000),
        ("v3 independent", independent_lines(), 2_000_000),
        ("v4 win rules", win_rules(), 10_000_000),
        ("v5 free spins", free_spins(), 20_000_000),
        ("v6 topology", topology(), 20_000_000),
        ("v7 grid effects", grid_effects(), 10_000_000),
    ] {
        verify_policies(label, &resolve(&draft), Amount(cap), BUDGET);
    }
}

#[test]
fn showcase_starters_match_the_full_ledger_reference() {
    for (label, source) in [
        ("solar ways", include_str!("../fixtures/solar-ways.json")),
        (
            "cascade temple",
            include_str!("../fixtures/cascade-temple.json"),
        ),
        (
            "prism clusters",
            include_str!("../fixtures/prism-clusters.json"),
        ),
        (
            "vault hold and spin",
            include_str!("../fixtures/vault-hold-spin.json"),
        ),
    ] {
        verify_policies(label, &resolve(&fixture(source)), Amount(10_000_000), 700);
    }
}

#[test]
fn alternate_wagers_match_the_full_ledger_reference() {
    verify_policies("ante bet", &resolve(&ante_bet()), Amount(10_000_000), 700);
    verify_policies(
        "buy bonus",
        &resolve(&buy_bonus()),
        Amount(200_000_000),
        700,
    );
}

#[test]
fn heavy_clusters_match_the_full_ledger_reference() {
    verify_policies(
        "heavy clusters",
        &resolve(&heavy_clusters()),
        Amount(50_000_000),
        600,
    );
}

#[test]
fn every_maximum_return_policy_reports_identical_statistics() {
    // Caps sit inside each game's range, so policies clip or exclude rounds.
    for (label, draft, cap) in [
        ("v1 cyclic", cyclic_lines(), 4_000_000),
        ("v3 independent", independent_lines(), 1_500_000),
        ("v5 free spins", free_spins(), 8_000_000),
        ("v7 grid effects", grid_effects(), 1_500_000),
        ("v8 buy bonus", buy_bonus(), 100_000_000),
    ] {
        for policy in POLICIES {
            let snapshot = resolve(&with_policy(draft.clone(), policy));
            let cap = Amount(cap);
            let found = verify(
                &format!("{label} {policy:?}"),
                &snapshot,
                &plan(&snapshot, cap, 4),
                settings(600, 600, RetentionPolicy::GlobalLimit),
            );
            let Some(stats) = found.maximum_return() else {
                assert_eq!(policy, None);
                continue;
            };
            assert!(stats.over_limit > 0, "{label} {policy:?} never crossed");
            assert_eq!(
                stats.clipped > 0,
                stats.policy.kind == PolicyKind::CappedContinuation
            );
            assert_eq!(
                stats.excluded > 0,
                stats.policy.kind == PolicyKind::PoolExclusion
            );
        }
    }
}

#[test]
fn unclassified_attempts_are_counted_on_both_screening_paths() {
    for (label, draft, cap) in [
        ("v5 step limit", interrupted_free_spins(), 10_000_000_000),
        ("v7 repeat limit", grid_effects(), 10_000_000),
        ("v8 step limit", rarely_endless_feature(), 10_000_000),
    ] {
        let snapshot = resolve(&draft);
        let found = verify(
            label,
            &snapshot,
            &plan(&snapshot, Amount(cap), 5),
            settings(540, 540, RetentionPolicy::GlobalLimit),
        );
        assert!(found.unclassified_attempts() > 0, "{label}");
        assert!(found.outcomes().len() > 0, "{label}");
    }
}

#[test]
fn saturation_stops_at_the_exact_seed_inside_any_chunk() {
    for (draft, largest) in [
        (cyclic_lines(), 900),
        (grid_effects(), 240),
        (ante_bet(), 900),
    ] {
        let snapshot = resolve(&draft);
        let plan = plan(&snapshot, Amount(10_000_000), 3);
        let mut cutoffs = Vec::new();
        for max_retained in [3, 12, 60, largest] {
            let found = verify(
                &format!("{max_retained} retained"),
                &snapshot,
                &plan,
                settings(4_000, max_retained, RetentionPolicy::PerBucket),
            );
            assert!(found.is_saturated());
            assert_eq!(found.outcomes().len() as u32, max_retained);
            assert!(!found.searched().is_multiple_of(512));
            cutoffs.push(found.searched());
        }
        // The smallest stops in the first chunk and the largest in a later one.
        assert!(cutoffs[0] < 512 && cutoffs[3] > 512, "{cutoffs:?}");
    }
}

#[test]
fn a_failed_global_limit_scan_commits_nothing() {
    for draft in [cyclic_lines(), grid_effects()] {
        let snapshot = resolve(&draft);
        let plan = plan(&snapshot, Amount(10_000_000), 3);
        let unlimited = settings(BUDGET, BUDGET, RetentionPolicy::GlobalLimit);
        let run = Generation::prepare(&snapshot, &plan, unlimited).unwrap();
        let ordinals: Vec<_> = reference(&run, &snapshot, BUDGET)
            .retained
            .into_keys()
            .collect();
        // The last retained seed that fits sits in the second chunk of the scan.
        let fits = ordinals.partition_point(|&ordinal| ordinal < 700);
        let first_over = ordinals[fits];
        let limited = Generation::prepare(
            &snapshot,
            &plan,
            Settings {
                max_retained: fits as u32,
                ..unlimited
            },
        )
        .unwrap();
        for pool in pools() {
            let mut found = limited.start();
            limited.scan_with_pool(&mut found, 0..40, &pool).unwrap();
            let before = found.clone();
            assert!(matches!(
                limited.scan_with_pool(&mut found, 40..BUDGET, &pool),
                Err(Error::RetentionLimit)
            ));
            assert_same("rolled back", &found, &before);
            assert!(matches!(
                limited.scan_with_pool(&mut found, 40..first_over + 1, &pool),
                Err(Error::RetentionLimit)
            ));
            assert_same("rolled back", &found, &before);
            limited
                .scan_with_pool(&mut found, 40..first_over, &pool)
                .unwrap();
            assert_eq!(found.outcomes().len(), fits);
        }
    }
}

#[test]
fn pooled_scans_keep_the_range_and_identity_checks() {
    let snapshot = resolve(&cyclic_lines());
    let plan = plan(&snapshot, Amount(10_000_000), 3);
    let run = Generation::prepare(
        &snapshot,
        &plan,
        settings(BUDGET, 40, RetentionPolicy::PerBucket),
    )
    .unwrap();
    for pool in pools() {
        let mut found = run.start();
        assert!(matches!(
            run.scan_with_pool(&mut found, 0..BUDGET + 1, &pool),
            Err(Error::InvalidRange)
        ));
        assert!(matches!(
            run.scan_with_pool(&mut found, 1..20, &pool),
            Err(Error::InvalidRange)
        ));
        run.scan_with_pool(&mut found, 0..BUDGET, &pool).unwrap();
        let mut forged: Value = serde_json::from_slice(&found.checkpoint().unwrap()).unwrap();
        forged["retainedOrdinals"].as_array_mut().unwrap().pop();
        assert!(matches!(
            run.restore_with_pool(&serde_json::to_vec(&forged).unwrap(), &pool),
            Err(Error::InvalidCheckpoint)
        ));
    }
}

#[test]
fn extending_a_run_matches_the_single_threaded_rescan() {
    for draft in [cyclic_lines(), grid_effects(), ante_bet()] {
        let snapshot = resolve(&draft);
        let plan = plan(&snapshot, Amount(10_000_000), 3);
        // A changed limit rescans per-bucket progress; global progress carries.
        for (policy, initial, wider) in [
            (RetentionPolicy::PerBucket, 120, 360),
            (RetentionPolicy::GlobalLimit, 600, BUDGET),
        ] {
            let prepare = || {
                let run =
                    Generation::prepare(&snapshot, &plan, settings(600, initial, policy)).unwrap();
                let mut found = run.start();
                run.scan(&mut found, 0..600).unwrap();
                (run, found)
            };
            let (run, found) = prepare();
            let (expected_run, expected) = run.extend(found, BUDGET, wider).unwrap();
            for pool in pools() {
                let (run, found) = prepare();
                let (extended, mut carried) =
                    run.extend_with_pool(found, BUDGET, wider, &pool).unwrap();
                assert_eq!(extended.run_hash(), expected_run.run_hash());
                assert_same("extended", &carried, &expected);

                let cursor = carried.searched();
                if !carried.is_saturated() {
                    extended
                        .scan_with_pool(&mut carried, cursor..BUDGET, &pool)
                        .unwrap();
                }
                let mut fresh = extended.start();
                extended.scan(&mut fresh, 0..BUDGET).unwrap();
                assert_same("extended and finished", &carried, &fresh);
            }
        }
    }
}
