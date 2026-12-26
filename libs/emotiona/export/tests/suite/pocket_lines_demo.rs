//! The math package of the Mechanaria demo: Studio's Pocket Lines draft with one
//! line win rule, so that every round records which cells won.
//!
//! The package is committed as test data outside this library. This test reads
//! none of it and pins the same SHA-256. Set `POCKET_LINES_OUT` to a folder to
//! write the package, its identities and two sample rounds there.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Read,
    path::Path,
};

use emotiona_contract::{
    Amount,
    feasibility::{PlanInput, Share},
    generation::{Generation, RetentionPolicy, Settings},
    lines::evaluate_scenario,
    resolution::{ResolvedSnapshot, resolve_lines},
    win_rules,
};
use emotiona_export::{
    Kind, Origin, RunPackage, Supplements, encode_run_package_with_supplements, read_run_package,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

const SHA256: &str = "da44603c80e84092f0f9b76cfc6fd13d99082e08147baef32a8103ee238e1a6a";
const MAX_BYTES: usize = 256 * 1024;
const WAGER: u64 = 1_000_000;

/// The Pocket Lines game JSON that the contract fixtures hold.
fn plain_game() -> Value {
    let cases: Vec<Value> = serde_json::from_str(include_str!(
        "../../../contract/tests/fixtures/natural-base-lines.json"
    ))
    .unwrap();
    cases
        .into_iter()
        .find(|case| case["draft"] == "pocketLines")
        .unwrap()["game"]
        .take()
}

fn demo_game() -> Value {
    let mut game = plain_game();
    game["evaluatorVersion"] = json!(4);
    game["winRules"] = json!({
        "between": "sum",
        "stack": "highest",
        "wilds": [],
        "multipliers": [],
        "rules": [{
            "id": "line",
            "kind": "line",
            "direction": "left-to-right",
            "minimum": 3,
            "priority": 0,
            "exclusive": false,
            "overlap": true,
            "within": "highest-per-path",
            "symbols": [],
            "awards": []
        }]
    });
    game
}

fn resolve(game: &Value) -> ResolvedSnapshot {
    resolve_lines(&game.to_string()).unwrap()
}

fn share(numerator: u64, denominator: u64) -> Share {
    Share::new(numerator, denominator).unwrap()
}

/// Studio's starting payout plan for Pocket Lines, in percent of rounds.
const PLAN: [(u64, u64); 5] = [(0, 65), (1, 7), (2, 7), (3, 9), (4, 12)];

fn build() -> Vec<u8> {
    let snapshot = resolve(&demo_game());
    let exacts: Vec<Value> = PLAN
        .iter()
        .map(|&(wagers, percent)| {
            json!({
                "payout": (wagers * WAGER).to_string(),
                "probability": {"numerator": percent.to_string(), "denominator": "100"},
                "minima": {"distinctSeeds": 2}
            })
        })
        .collect();
    let plan: PlanInput = serde_json::from_value(json!({
        "cap": (8 * WAGER).to_string(),
        "exacts": exacts,
        "ranges": []
    }))
    .unwrap();
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_prefix: *b"pocket-lines-demo-seed-2",
            seed_budget: 64,
            evidence_seeds: 0,
            enumeration_limit: 1024,
            max_retained: 64,
            retention_policy: RetentionPolicy::GlobalLimit,
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..64).unwrap();
    encode_run_package_with_supplements(
        Kind::Verified,
        Origin {
            run_id: "mechanaria-pocket-lines".to_owned(),
            revision_id: Some("rev-1".to_owned()),
            input_digest: snapshot.math_hash().to_owned(),
            result_digest: sha256(&discovery.checkpoint().unwrap()),
        },
        &run,
        &snapshot,
        &discovery,
        Supplements {
            math_report: true,
            replay_evidence: true,
            visual_kit: false,
        },
        MAX_BYTES,
    )
    .unwrap()
}

fn sha256(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// The package's rounds, each as the line that records it.
fn recorded_rounds(archive: &[u8]) -> Vec<String> {
    let mut archive = tar::Archive::new(archive);
    for entry in archive.entries().unwrap() {
        let mut entry = entry.unwrap();
        if entry.path().unwrap().as_ref() == Path::new("events.ndjson") {
            let mut text = String::new();
            entry.read_to_string(&mut text).unwrap();
            return text.lines().map(str::to_owned).collect();
        }
    }
    panic!("the package has no events");
}

fn events(round: &Value) -> &[Value] {
    round["events"].as_array().unwrap()
}

fn awards(round: &Value) -> usize {
    events(round)
        .iter()
        .filter(|event| event["payload"]["kind"] == "award-applied")
        .count()
}

/// Write the package, its identities and a losing and a winning sample round.
/// The win is on two lines.
fn write(folder: &Path, archive: &[u8], package: &RunPackage) {
    let rounds: Vec<(String, Value)> = recorded_rounds(archive)
        .into_iter()
        .map(|line| {
            let round = serde_json::from_str(&line).unwrap();
            (line, round)
        })
        .collect();
    let sample = |wins: usize| &rounds.iter().find(|(_, r)| awards(r) == wins).unwrap().0;
    fs::create_dir_all(folder.join("rounds")).unwrap();
    fs::write(folder.join("pocket-lines.tar"), archive).unwrap();
    let identity = json!({
        "archive": "pocket-lines.tar",
        "sha256": sha256(archive),
        "mathHash": package.math_hash,
    });
    fs::write(
        folder.join("identity.json"),
        format!("{}\n", serde_json::to_string_pretty(&identity).unwrap()),
    )
    .unwrap();
    fs::write(folder.join("rounds/loss.json"), format!("{}\n", sample(0))).unwrap();
    fs::write(folder.join("rounds/win.json"), format!("{}\n", sample(2))).unwrap();
}

#[test]
fn the_win_rule_pays_what_plain_pocket_lines_pays_at_every_stop() {
    let plain = resolve(&plain_game());
    let demo = resolve(&demo_game());
    let definition = &demo.snapshot().definition;
    let strips = &definition.strips;
    let rules = demo.win_rules().unwrap();
    let lengths = strips.each_ref().map(|strip| strip.len());
    let mut counts = BTreeMap::<u64, u64>::new();
    for index in 0..lengths.iter().product() {
        let mut rest: usize = index;
        let grid: [[&str; 3]; 5] = std::array::from_fn(|reel| {
            let stop = rest % lengths[reel];
            rest /= lengths[reel];
            std::array::from_fn(|row| strips[reel][(stop + row) % lengths[reel]].as_str())
        });
        let paid = evaluate_scenario(&plain, grid).unwrap().total.0;
        let recorded = win_rules::total(&rules.evaluate(definition, &grid));
        assert_eq!(recorded, u128::from(paid), "{grid:?}");
        *counts.entry(paid).or_default() += 1;
    }
    // The contract fixture's counts over all 1,024 stops of the plain game.
    let expected = [576, 192, 112, 112, 20, 8, 4];
    assert_eq!(
        counts,
        (0..).map(|wagers| wagers * WAGER).zip(expected).collect()
    );
}

#[test]
fn builds_the_same_verified_package_every_time() {
    let archive = build();
    assert!(archive == build(), "two builds differ");
    let package = read_run_package(archive.as_slice(), None).unwrap();
    if let Some(folder) = std::env::var_os("POCKET_LINES_OUT") {
        write(Path::new(&folder), &archive, &package);
    }
    assert_eq!(sha256(&archive), SHA256);
    assert!(archive.len() < MAX_BYTES);
    assert_eq!(package.version, 3);
    assert_eq!(package.kind, Kind::Verified);
    assert!(package.supplements.math_report && package.supplements.replay_evidence);
    assert!(!package.supplements.visual_kit);
    assert!(package.required_event_capabilities.is_empty());
    assert!(package.seed_shortfalls.is_empty());

    let odds: BTreeMap<Amount, Share> = PLAN
        .iter()
        .map(|&(wagers, percent)| (Amount(wagers * WAGER), share(percent, 100)))
        .collect();
    assert_eq!(package.payout_weights, odds);
    assert_eq!(package.total_mass, share(1, 1));
    assert_eq!(package.hit_rate, share(35, 100));
    assert_eq!(package.rtp, share(96, 100));
}

#[test]
fn every_round_records_the_cells_of_each_award() {
    let rounds = recorded_rounds(&build());
    let mut kinds = BTreeSet::new();
    for line in &rounds {
        let round: Value = serde_json::from_str(line).unwrap();
        let mut wins = Vec::new();
        for event in events(&round) {
            let payload = &event["payload"];
            let kind = payload["kind"].as_str().unwrap();
            kinds.insert(kind.to_owned());
            match kind {
                "win-rules-evaluated" => wins = payload["candidates"].as_array().unwrap().clone(),
                "award-applied" => {
                    let win = wins
                        .iter()
                        .find(|win| win["id"] == payload["id"])
                        .expect("an award names a recorded win");
                    assert_eq!(win["disposition"], "accepted");
                    assert!(win["positions"].as_array().unwrap().len() >= 3);
                    assert_eq!(event["delta"], win["amount"]);
                }
                _ => {}
            }
        }
    }
    assert_eq!(
        kinds,
        [
            "award-applied",
            "drawn",
            "grid-revealed",
            "round-completed",
            "round-started",
            "spin-started",
            "win-rules-evaluated",
        ]
        .map(str::to_owned)
        .into()
    );
}
