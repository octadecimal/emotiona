use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::PathBuf,
};

use emotiona_contract::{
    Amount,
    feasibility::{DiversityMinima, ExactTarget, PlanInput, Share},
    generation::{Family, FitPreferences, Generation, RetentionPolicy, Settings},
    resolution::{ResolvedSnapshot, resolve_lines},
};
use emotiona_export::{
    EventCapability, Kind, Origin, Supplements, encode_run_package,
    encode_run_package_with_supplements, read_package, read_run_package,
};
use serde_json::json;

const MAX_FIXTURE_BYTES: usize = 32 * 1024;

fn share(numerator: u64, denominator: u64) -> Share {
    Share::new(numerator, denominator).expect("nonzero denominator")
}

fn origin(run_id: &str, revision_id: Option<&str>) -> Origin {
    Origin {
        run_id: run_id.to_owned(),
        revision_id: revision_id.map(str::to_owned),
        input_digest: "a".repeat(64),
        result_digest: "b".repeat(64),
    }
}

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

fn classic_snapshot(last_award: &str, policy: Option<&str>) -> ResolvedSnapshot {
    let mut doc = json!({
        "version": 1,
        "evaluatorVersion": 1,
        "streamVersion": 1,
        "id": "sdk-classic",
        "modeId": "base",
        "modes": [{
            "id": "base",
            "symbols": ["A", "B", "C"],
            "strips": [["A", "B", "C"], ["A"], ["A"], ["A"], ["A"]],
            "lines": [{"id": "middle", "rows": [1, 1, 1, 1, 1]}],
            "awards": [
                {"symbolId": "B", "count": 1, "amount": ["1.0"], "quantize": "exact"},
                {"symbolId": "C", "count": 1, "amount": [last_award], "quantize": "exact"}
            ]
        }]
    });
    if let Some(kind) = policy {
        doc["maximumReturnPolicy"] = json!({"version": 1, "kind": kind});
    }
    resolve_lines(&doc.to_string()).unwrap()
}

fn build_v2_core() -> Vec<u8> {
    let snapshot = classic_snapshot("2.0", None);
    let plan: PlanInput = serde_json::from_value(json!({
        "cap": "2000000",
        "ranges": [],
        "exacts": [
            {"payout": "0", "probability": {"numerator": "1", "denominator": "4"}},
            {"payout": "1000000", "probability": {"numerator": "1", "denominator": "2"}, "minima": {"distinctSeeds": 1}},
            {"payout": "2000000", "probability": {"numerator": "1", "denominator": "4"}}
        ]
    }))
    .unwrap();
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_prefix: [0; 24],
            seed_budget: 12,
            evidence_seeds: 0,
            enumeration_limit: 3,
            max_retained: 12,
            retention_policy: RetentionPolicy::GlobalLimit,
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..12).unwrap();
    encode_run_package(
        Kind::Verified,
        origin("sdk-v2-core", Some("rev-1")),
        &run,
        &snapshot,
        &discovery,
        MAX_FIXTURE_BYTES,
    )
    .unwrap()
}

fn build_v3_supplemented() -> Vec<u8> {
    let snapshot = classic_snapshot("2.0", None);
    let plan: PlanInput = serde_json::from_value(json!({
        "cap": "2000000",
        "ranges": [],
        "exacts": [
            {"payout": "0", "probability": {"numerator": "1", "denominator": "4"}},
            {"payout": "1000000", "probability": {"numerator": "1", "denominator": "2"}},
            {"payout": "2000000", "probability": {"numerator": "1", "denominator": "4"}}
        ]
    }))
    .unwrap();
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_prefix: [1; 24],
            seed_budget: 12,
            evidence_seeds: 0,
            enumeration_limit: 3,
            max_retained: 12,
            retention_policy: RetentionPolicy::GlobalLimit,
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..12).unwrap();
    encode_run_package_with_supplements(
        Kind::Verified,
        origin("sdk-v3-supp", Some("rev-1")),
        &run,
        &snapshot,
        &discovery,
        Supplements {
            math_report: true,
            replay_evidence: true,
        },
        MAX_FIXTURE_BYTES,
    )
    .unwrap()
}

fn build_v4_max_return() -> Vec<u8> {
    let snapshot = classic_snapshot("5.0", Some("capped-continuation"));
    let plan: PlanInput = serde_json::from_value(json!({
        "cap": "2000000",
        "ranges": [],
        "exacts": [
            {"payout": "0", "probability": {"numerator": "1", "denominator": "4"}},
            {"payout": "1000000", "probability": {"numerator": "1", "denominator": "2"}},
            {"payout": "2000000", "probability": {"numerator": "1", "denominator": "4"}}
        ]
    }))
    .unwrap();
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_prefix: [2; 24],
            seed_budget: 10,
            evidence_seeds: 0,
            enumeration_limit: 3,
            max_retained: 10,
            retention_policy: RetentionPolicy::GlobalLimit,
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..10).unwrap();
    encode_run_package_with_supplements(
        Kind::Verified,
        origin("sdk-v4-maxret", Some("rev-1")),
        &run,
        &snapshot,
        &discovery,
        Supplements {
            math_report: true,
            replay_evidence: true,
        },
        MAX_FIXTURE_BYTES,
    )
    .unwrap()
}

fn refined_snapshot() -> ResolvedSnapshot {
    resolve_lines(
        &json!({
            "version": 1,
            "evaluatorVersion": 1,
            "streamVersion": 1,
            "id": "sdk-refined",
            "modeId": "base",
            "modes": [{
                "id": "base",
                "symbols": ["A", "B"],
                "strips": [["A", "B"], ["A"], ["A"], ["A"], ["A"]],
                "lines": [{"id": "middle", "rows": [1, 1, 1, 1, 1]}],
                "awards": [
                    {"symbolId": "A", "count": 5, "amount": ["2"], "quantize": "exact"},
                    {"symbolId": "B", "count": 1, "amount": ["2"], "quantize": "exact"}
                ]
            }]
        })
        .to_string(),
    )
    .unwrap()
}

fn build_v5_pinned() -> Vec<u8> {
    let snapshot = refined_snapshot();
    let plan: PlanInput = serde_json::from_value(json!({
        "cap": "2000000",
        "ranges": [],
        "exacts": [
            {"payout": "2000000", "probability": {"numerator": "1", "denominator": "1"}}
        ]
    }))
    .unwrap();
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_prefix: [0; 24],
            seed_budget: 12,
            evidence_seeds: 0,
            enumeration_limit: 2,
            max_retained: 12,
            retention_policy: RetentionPolicy::GlobalLimit,
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..12).unwrap();
    let patterns: Vec<_> = discovery
        .outcomes()
        .map(|o| o.pattern_hash.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    assert_eq!(patterns.len(), 2);
    let pins = BTreeMap::from([(
        Amount(2_000_000),
        BTreeMap::from([(patterns[0].clone(), 6_000)]),
    )]);
    encode_run_package(
        Kind::Verified,
        origin("sdk-v5-pinned", None),
        &run.with_pattern_pins(pins),
        &snapshot,
        &discovery,
        MAX_FIXTURE_BYTES,
    )
    .unwrap()
}

fn build_v6_fitted() -> Vec<u8> {
    let snapshot = refined_snapshot();
    let plan: PlanInput = serde_json::from_value(json!({
        "cap": "2000000",
        "ranges": [],
        "exacts": [
            {"payout": "2000000", "probability": {"numerator": "1", "denominator": "1"}}
        ]
    }))
    .unwrap();
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_prefix: [0; 24],
            seed_budget: 12,
            evidence_seeds: 0,
            enumeration_limit: 2,
            max_retained: 12,
            retention_policy: RetentionPolicy::GlobalLimit,
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..12).unwrap();
    let patterns: Vec<_> = discovery
        .outcomes()
        .map(|o| o.pattern_hash.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let payout = Amount(2_000_000);
    let pins = BTreeMap::from([(payout, BTreeMap::from([(patterns[0].clone(), 6_000)]))]);
    let run = run.with_pattern_pins(pins);
    // Exercise non-alphabetical Rust Family declaration order (Symbols < Patterns < Experiences).
    let preferences = FitPreferences {
        priorities: BTreeMap::from([
            (Family::Symbols, 3),
            (Family::Patterns, 2),
            (Family::Experiences, 1),
        ]),
        experience_minima: BTreeMap::new(),
    };
    let (_, fit) = run
        .compare_diversity(&discovery, payout, Some(&preferences))
        .unwrap();
    let fits = BTreeMap::from([(payout, fit.unwrap())]);
    let run = run.with_diversity_fits(fits);
    encode_run_package_with_supplements(
        Kind::Verified,
        origin("sdk-v6-fitted", None),
        &run,
        &snapshot,
        &discovery,
        Supplements {
            math_report: true,
            replay_evidence: true,
        },
        MAX_FIXTURE_BYTES,
    )
    .unwrap()
}

fn build_v7_free_spins() -> Vec<u8> {
    let draft = include_str!("../../emotiona-contract/tests/fixtures/free-spins-v5.json");
    let snapshot = resolve_lines(draft).unwrap();
    let plan: PlanInput = serde_json::from_value(json!({
        "cap": "20000000",
        "ranges": [],
        "exacts": [
            {"payout": "17000000", "probability": {"numerator": "1", "denominator": "1"}}
        ]
    }))
    .unwrap();
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_prefix: [0; 24],
            seed_budget: 4,
            evidence_seeds: 4,
            enumeration_limit: 1,
            max_retained: 4,
            retention_policy: RetentionPolicy::GlobalLimit,
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..4).unwrap();
    encode_run_package_with_supplements(
        Kind::Verified,
        origin("sdk-v7-freespins", Some("rev-1")),
        &run,
        &snapshot,
        &discovery,
        Supplements {
            math_report: true,
            replay_evidence: true,
        },
        MAX_FIXTURE_BYTES,
    )
    .unwrap()
}

fn build_v8_composed_per_bucket() -> Vec<u8> {
    let draft = json!({
        "version": 1,
        "evaluatorVersion": 8,
        "streamVersion": 1,
        "id": "sdk-v8-hold-spin",
        "modeId": "base",
        "dimensions": { "reels": 4, "rows": 2 },
        "modes": [
            {
                "id": "base",
                "symbols": ["A", "COIN"],
                "independentWeights": [["A", 50], ["COIN", 50]],
                "lines": [{ "id": "top", "rows": [0, 0, 0, 0] }],
                "awards": [
                    { "symbolId": "A", "count": 3, "amount": ["1"], "quantize": "exact" }
                ],
                "winRules": {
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
                        "symbols": ["A"],
                        "awards": []
                    }]
                }
            },
            {
                "id": "hold-spin",
                "parent": "base",
                "independentWeights": [["A", 40], ["COIN", 60]],
                "gridEffects": {
                    "repeat": "none",
                    "limit": 0,
                    "actions": [{
                        "id": "lock-coins",
                        "kind": "lock",
                        "scope": "feature",
                        "select": { "kind": "symbol", "id": "COIN" },
                        "values": [["2000000", 1], ["5000000", 1]]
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
                "entryThreshold": 3,
                "timing": "initial"
            },
            "behavior": {
                "kind": "reset",
                "initialSpins": 3,
                "carryTriggerHolds": true,
                "fullGridBonus": "10000000",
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
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let seed_prefix = [4u8; 24];
    let budget = 16u32;
    let rules = snapshot.default_rules(Some(Amount(100_000_000)));
    let mut payouts = BTreeSet::new();
    for i in 0..budget {
        let mut seed = [0u8; 32];
        seed[..24].copy_from_slice(&seed_prefix);
        seed[24..].copy_from_slice(&u64::from(i).to_be_bytes());
        if let Ok(round) = emotiona_contract::round::play_resolved_round(&snapshot, seed, rules)
            && let Some(payout) = round.allocation_payout()
        {
            payouts.insert(payout);
        }
    }
    // Keep the fixture compact (< 32 KiB) while covering multiple payouts including Hold & Spin feature wins.
    let selected: Vec<Amount> = payouts.into_iter().take(3).collect();
    assert!(!selected.is_empty());
    let count = selected.len() as u64;
    let plan = PlanInput {
        cap: Amount(100_000_000),
        hit_rate: None,
        rtp: None,
        exacts: selected
            .into_iter()
            .map(|payout| ExactTarget {
                payout,
                probability: share(1, count),
                minima: DiversityMinima::default(),
            })
            .collect(),
        ranges: vec![],
    };
    let settings = Settings {
        seed_prefix,
        seed_budget: budget,
        evidence_seeds: budget,
        enumeration_limit: 1,
        max_retained: 3,
        retention_policy: RetentionPolicy::PerBucket,
    };
    let run = Generation::prepare(&snapshot, &plan, settings).unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..budget).unwrap();
    encode_run_package_with_supplements(
        Kind::Verified,
        origin("sdk-v8-composed", Some("rev-1")),
        &run,
        &snapshot,
        &discovery,
        Supplements {
            math_report: true,
            replay_evidence: true,
        },
        MAX_FIXTURE_BYTES,
    )
    .unwrap()
}

struct GoldenSpec {
    filename: &'static str,
    expected_version: u32,
    expected_capabilities: &'static [EventCapability],
    build: fn() -> Vec<u8>,
}

const SPECS: &[GoldenSpec] = &[
    GoldenSpec {
        filename: "run-v2-core.tar",
        expected_version: 2,
        expected_capabilities: &[],
        build: build_v2_core,
    },
    GoldenSpec {
        filename: "run-v3-supplemented.tar",
        expected_version: 3,
        expected_capabilities: &[],
        build: build_v3_supplemented,
    },
    GoldenSpec {
        filename: "run-v4-max-return.tar",
        expected_version: 4,
        expected_capabilities: &[],
        build: build_v4_max_return,
    },
    GoldenSpec {
        filename: "run-v5-pinned.tar",
        expected_version: 5,
        expected_capabilities: &[],
        build: build_v5_pinned,
    },
    GoldenSpec {
        filename: "run-v6-fitted.tar",
        expected_version: 6,
        expected_capabilities: &[],
        build: build_v6_fitted,
    },
    GoldenSpec {
        filename: "run-v7-free-spins.tar",
        expected_version: 7,
        expected_capabilities: &[
            EventCapability::FeatureTransitions,
            EventCapability::ScopedVariables,
        ],
        build: build_v7_free_spins,
    },
    GoldenSpec {
        filename: "run-v8-composed-per-bucket.tar",
        expected_version: 8,
        expected_capabilities: &[
            EventCapability::FeatureTransitions,
            EventCapability::ScopedVariables,
            EventCapability::GridTransformations,
            EventCapability::LockedCoins,
        ],
        build: build_v8_composed_per_bucket,
    },
];

#[test]
fn sdk_golden_fixtures_stay_valid_and_compact() {
    let dir = fixtures_dir();
    let update = std::env::var_os("UPDATE_SDK_GOLDEN_FIXTURES").is_some();
    if update {
        fs::create_dir_all(&dir).unwrap();
    }

    // Verify existing v1 illustrative golden fixture.
    let v1_bytes = include_bytes!("../examples/fixtures/lines-v1.tar");
    let v1_pkg = read_package(v1_bytes.as_slice(), Some("win")).unwrap();
    assert_eq!(v1_pkg.total_weight, 4);
    assert_eq!(v1_pkg.event_count, 10);

    for spec in SPECS {
        let generated = (spec.build)();
        assert!(
            generated.len() < MAX_FIXTURE_BYTES,
            "{} is {} bytes (must be < {} bytes)",
            spec.filename,
            generated.len(),
            MAX_FIXTURE_BYTES
        );
        let path = dir.join(spec.filename);
        if update {
            fs::write(&path, &generated).unwrap();
        }
        let committed = fs::read(&path).unwrap_or_else(|err| {
            panic!(
                "missing golden fixture {}: {err} (run with UPDATE_SDK_GOLDEN_FIXTURES=1)",
                path.display()
            )
        });
        assert_eq!(
            committed, generated,
            "committed fixture {} drifted from Rust generator",
            spec.filename
        );
        let parsed = read_run_package(committed.as_slice(), None)
            .unwrap_or_else(|err| panic!("Rust reader rejected {}: {err}", spec.filename));
        assert_eq!(parsed.version, spec.expected_version, "{}", spec.filename);
        assert_eq!(
            parsed.required_event_capabilities, spec.expected_capabilities,
            "{}",
            spec.filename
        );
        assert_eq!(parsed.total_mass, share(1, 1), "{}", spec.filename);
        assert_eq!(parsed.kind, Kind::Verified, "{}", spec.filename);
    }
}
