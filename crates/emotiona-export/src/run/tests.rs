use super::*;
use emotiona_contract::{feasibility::PlanInput, resolution::resolve_lines};
use serde_json::json;

fn draft(last_award: &str) -> emotiona_contract::resolution::ResolvedSnapshot {
    resolve_lines(
        &json!({
            "version":1,"evaluatorVersion":1,"streamVersion":1,"id":"test","modeId":"base",
            "modes":[{
                "id":"base","symbols":["A","B","C"],
                "strips":[["A","B","C"],["A"],["A"],["A"],["A"]],
                "lines":[{"id":"middle","rows":[1,1,1,1,1]}],
                "awards":[{"symbolId":"B","count":1,"amount":["1.0"],"quantize":"exact"},
                          {"symbolId":"C","count":1,"amount":[last_award],"quantize":"exact"}]
            }]
        })
        .to_string(),
    )
    .unwrap()
}

fn make(kind: Kind, minimum: u32) -> io::Result<Vec<u8>> {
    make_with_limit(kind, minimum, usize::MAX)
}

fn make_with_limit(kind: Kind, minimum: u32, max_bytes: usize) -> io::Result<Vec<u8>> {
    make_with_budget(kind, minimum, max_bytes, 12)
}

fn make_with_budget(
    kind: Kind,
    minimum: u32,
    max_bytes: usize,
    budget: u32,
) -> io::Result<Vec<u8>> {
    make_with_supplements(kind, minimum, max_bytes, budget, Supplements::default())
}

fn make_with_supplements(
    kind: Kind,
    minimum: u32,
    max_bytes: usize,
    budget: u32,
    supplements: Supplements,
) -> io::Result<Vec<u8>> {
    let snapshot = draft("2.0");
    let plan: PlanInput = serde_json::from_value(json!({
        "cap":"2000000", "ranges":[], "exacts":[
            {"payout":"0","probability":{"numerator":"1","denominator":"4"}},
            {"payout":"1000000","probability":{"numerator":"1","denominator":"2"},
             "minima":{"distinctSeeds":minimum}},
            {"payout":"2000000","probability":{"numerator":"1","denominator":"4"}}
        ]
    }))
    .unwrap();
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_prefix: [0; 24],
            seed_budget: budget,
            evidence_seeds: 0,
            enumeration_limit: 3,
            max_retained: budget,
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..budget).unwrap();
    encode_run_package_with_supplements(
        kind,
        Origin {
            run_id: "run".into(),
            revision_id: Some("revision".into()),
            input_digest: "a".repeat(64),
            result_digest: "b".repeat(64),
        },
        &run,
        &snapshot,
        &discovery,
        supplements,
        max_bytes,
    )
}

#[test]
fn each_supplement_can_be_included_independently_and_is_checked() {
    for supplements in [
        Supplements {
            math_report: true,
            replay_evidence: false,
        },
        Supplements {
            math_report: false,
            replay_evidence: true,
        },
        Supplements {
            math_report: true,
            replay_evidence: true,
        },
    ] {
        let bytes = make_with_supplements(Kind::Verified, 1, usize::MAX, 12, supplements).unwrap();
        let package = read_run_package(bytes.as_slice(), Some(1)).unwrap();
        assert_eq!(package.supplements, supplements);
        assert_eq!(package.total_mass, share(1, 1));
        assert!(package.round.is_some());

        let mut tar = tar::Archive::new(bytes.as_slice());
        let mut entries = tar.entries().unwrap();
        let mut manifest = String::new();
        entries
            .next()
            .unwrap()
            .unwrap()
            .read_to_string(&mut manifest)
            .unwrap();
        let mut manifest: Manifest = serde_json::from_str(&manifest).unwrap();
        assert_eq!(manifest.version, 3);
        manifest.version = 2;
        rejects(
            archive_with_manifest(&bytes, &manifest),
            "archive version disagrees with optional files",
        );
        manifest.version = 3;
        let mut bodies: Vec<_> = entries
            .map(|entry| {
                let mut body = Vec::new();
                entry.unwrap().read_to_end(&mut body).unwrap();
                body
            })
            .collect();
        let last = bodies.last_mut().unwrap();
        let mut forged: Value = serde_json::from_slice(last).unwrap();
        if supplements.replay_evidence {
            forged["roundCount"] = 13.into();
        } else {
            forged["odds"]["roundCount"] = 13.into();
        }
        *last = encode(&forged).unwrap();
        let evidence = manifest.files.last_mut().unwrap();
        evidence.sha256 = sha256(last);
        evidence.bytes = Amount(last.len() as u64);
        let manifest = encode(&manifest).unwrap();
        let files = FILES.iter().chain(
            [
                supplements.math_report.then_some(&MATH_REPORT),
                supplements.replay_evidence.then_some(&REPLAY_EVIDENCE),
            ]
            .into_iter()
            .flatten(),
        );
        let mut forged_archive = Vec::new();
        let entries: Vec<_> = std::iter::once((&MANIFEST, manifest.as_slice()))
            .chain(files.zip(bodies.iter().map(Vec::as_slice)))
            .collect();
        archive::write(&mut forged_archive, &entries).unwrap();
        rejects(forged_archive, "optional file disagrees with verified data");
    }
}

fn archive_with_manifest(bytes: &[u8], manifest: &Manifest) -> Vec<u8> {
    // Keep the original bodies and only rewrite the manifest header and padding.
    let original_size = tar::Header::from_byte_slice(&bytes[..512])
        .entry_size()
        .unwrap() as usize;
    let manifest = encode(manifest).unwrap();
    let mut archive_bytes = Vec::new();
    archive::write(&mut archive_bytes, &[(&MANIFEST, &manifest)]).unwrap();
    archive_bytes.truncate(archive_bytes.len() - 1024);
    archive_bytes.extend_from_slice(&bytes[512 + original_size.next_multiple_of(512)..]);
    archive_bytes
}

fn unpack(bytes: &[u8]) -> [Vec<u8>; 5] {
    let mut archive = tar::Archive::new(bytes);
    let mut bodies = archive.entries().unwrap().map(|entry| {
        let mut bytes = Vec::new();
        entry.unwrap().read_to_end(&mut bytes).unwrap();
        bytes
    });
    let parts = std::array::from_fn(|_| bodies.next().unwrap());
    assert!(bodies.next().is_none());
    parts
}

fn repack(mut parts: [Vec<u8>; 5], change: impl FnOnce(&mut Value, &mut [Vec<u8>; 4])) -> Vec<u8> {
    let [manifest, definition, targets, pool, events] = &mut parts;
    let mut manifest: Value = serde_json::from_slice(manifest).unwrap();
    let mut bodies = [definition, targets, pool, events].map(std::mem::take);
    change(&mut manifest, &mut bodies);
    for (index, bytes) in bodies.iter().enumerate() {
        manifest["files"][index]["sha256"] = json!(sha256(bytes));
        manifest["files"][index]["bytes"] = json!(bytes.len().to_string());
    }
    let head = encode(&manifest).unwrap();
    let mut output = Vec::new();
    archive::write(
        &mut output,
        &[
            (&MANIFEST, &head),
            (&FILES[0], &bodies[0]),
            (&FILES[1], &bodies[1]),
            (&FILES[2], &bodies[2]),
            (&FILES[3], &bodies[3]),
        ],
    )
    .unwrap();
    output
}

fn records(bytes: &[u8]) -> Vec<Value> {
    bytes
        .strip_suffix(b"\n")
        .unwrap()
        .split(|byte| *byte == b'\n')
        .map(|line| serde_json::from_slice(line).unwrap())
        .collect()
}

fn encode_records(records: Vec<Value>) -> Vec<u8> {
    records
        .into_iter()
        .flat_map(|row| encode(&row).unwrap())
        .collect()
}

fn rejects(bytes: Vec<u8>, expected: &str) {
    let error = read_run_package(bytes.as_slice(), None)
        .unwrap_err()
        .to_string();
    assert!(error.contains(expected), "{error}");
}

fn refined_fixture<T>(
    test: impl FnOnce(Generation<'_>, &ResolvedSnapshot, Discovery, Vec<String>) -> T,
) -> T {
    let snapshot = resolve_lines(
        &json!({
            "version":1,"evaluatorVersion":1,"streamVersion":1,"id":"test","modeId":"base",
            "modes":[{
                "id":"base","symbols":["A","B"],
                "strips":[["A","B"],["A"],["A"],["A"],["A"]],
                "lines":[{"id":"middle","rows":[1,1,1,1,1]}],
                "awards":[{"symbolId":"A","count":5,"amount":["2"],"quantize":"exact"},
                          {"symbolId":"B","count":1,"amount":["2"],"quantize":"exact"}]
            }]
        })
        .to_string(),
    )
    .unwrap();
    let plan = serde_json::from_value(json!({
        "cap":"2000000","ranges":[],
        "exacts":[{"payout":"2000000","probability":{"numerator":"1","denominator":"1"}}]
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
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..12).unwrap();
    let patterns: Vec<_> = discovery
        .outcomes()
        .map(|outcome| outcome.pattern_hash.clone())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect();
    assert_eq!(patterns.len(), 2);
    test(run, &snapshot, discovery, patterns)
}

fn make_refined(points: u16, supplements: Supplements) -> Vec<u8> {
    refined_fixture(|run, snapshot, discovery, patterns| {
        let pins = BTreeMap::from([(
            Amount(2_000_000),
            BTreeMap::from([(patterns[0].clone(), points)]),
        )]);
        encode_run_package_with_supplements(
            Kind::Verified,
            Origin {
                run_id: "refined".into(),
                revision_id: None,
                input_digest: "a".repeat(64),
                result_digest: "b".repeat(64),
            },
            &run.with_pattern_pins(pins),
            snapshot,
            &discovery,
            supplements,
            usize::MAX,
        )
        .unwrap()
    })
}

#[test]
fn refined_archives_bind_reweighted_rows_and_pins_to_the_distribution_identity() {
    let first = make_refined(6_000, Supplements::default());
    let second = make_refined(7_000, Supplements::default());
    let first: Value = serde_json::from_slice(&unpack(&first)[0]).unwrap();
    let second_parts = unpack(&second);
    let manifest: Value = serde_json::from_slice(&second_parts[0]).unwrap();
    assert_eq!(first["runHash"], manifest["runHash"]);
    assert!(
        first["distributionHash"].is_string(),
        "refinement requires a distribution identity"
    );
    assert_ne!(first["distributionHash"], manifest["distributionHash"]);
    rejects(
        repack(second_parts.clone(), |manifest, _| {
            manifest["distributionHash"] = first["distributionHash"].clone();
        }),
        "distribution identity disagrees",
    );
    rejects(
        repack(second_parts.clone(), |_, bodies| {
            let mut rows = records(&bodies[2]);
            rows[0]["weight"] = json!(share(1, 100));
            bodies[2] = encode_records(rows);
        }),
        "pool row differs",
    );
    for legacy in [2, 3] {
        rejects(
            repack(second_parts.clone(), |manifest, _| {
                manifest["version"] = json!(legacy);
                manifest.as_object_mut().unwrap().remove("distributionHash");
            }),
            "archive version disagrees",
        );
    }
    rejects(
        repack(unpack(&make(Kind::Verified, 1).unwrap()), |manifest, _| {
            manifest["version"] = json!(5);
            manifest["distributionHash"] = first["distributionHash"].clone();
        }),
        "archive version disagrees",
    );
    rejects(
        repack(second_parts, |manifest, _| {
            manifest.as_object_mut().unwrap().remove("distributionHash");
        }),
        "distribution identity disagrees",
    );

    for supplements in [
        Supplements::default(),
        Supplements {
            math_report: true,
            replay_evidence: true,
        },
    ] {
        let archive = make_refined(6_000, supplements);
        let package = read_run_package(archive.as_slice(), Some(0)).unwrap();
        assert_eq!(package.kind, Kind::Verified);
        assert_eq!(package.supplements, supplements);
        assert_eq!(package.payout_weights[&Amount(2_000_000)], share(1, 1));
        assert_eq!(package.rtp, share(2, 1));
        assert_eq!(package.pool.len(), 12);
        assert!(package.round.is_some());
    }
}

#[test]
fn refined_pool_bounds_pins_and_draws_the_exact_conditional_intervals() {
    use emotiona_contract::generation::Error;

    refined_fixture(|run, snapshot, discovery, _| {
        let first = discovery.outcomes().next().unwrap().pattern_hash.clone();
        let second = discovery
            .outcomes()
            .find(|outcome| outcome.pattern_hash != first)
            .unwrap()
            .pattern_hash
            .clone();
        let pins = |entries| BTreeMap::from([(Amount(2_000_000), entries)]);
        for (entries, message) in [
            (
                BTreeMap::from([(first.clone(), 0)]),
                "Every retained pattern",
            ),
            (
                BTreeMap::from([(first.clone(), 10_001)]),
                "Pinned shares exceed",
            ),
            (
                BTreeMap::from([(first.clone(), 10_000)]),
                "Leave a positive share",
            ),
            (
                BTreeMap::from([(first.clone(), 1), (second.clone(), 9_998)]),
                "Leave a positive share",
            ),
            (BTreeMap::from([("0".repeat(64), 1)]), "no retained seeds"),
        ] {
            let attempt =
                Generation::from_allocation(snapshot, run.allocation().clone(), run.settings());
            let attempt = attempt.unwrap().with_pattern_pins(pins(entries));
            assert!(
                matches!(attempt.build_pool(&discovery), Err(Error::InvalidPatternPins(reason)) if reason.contains(message))
            );
        }

        let run = run.with_pattern_pins(pins(BTreeMap::from([
            (first.clone(), 6_000),
            (second, 4_000),
        ])));
        let pool = run.build_pool(&discovery).unwrap();
        assert!(pool.is_complete());
        let outcomes: Vec<_> = pool.buckets()[0].outcome_weights().collect();
        assert_eq!(
            outcomes
                .iter()
                .filter(|(outcome, _)| outcome.pattern_hash == first)
                .count(),
            8
        );
        assert!(outcomes.iter().all(|(outcome, weight)| {
            weight
                == &if outcome.pattern_hash == first {
                    share(3, 40)
                } else {
                    share(1, 10)
                }
        }));
        // Independent Final sample tickets out of 40: 33, 18, 30, 28, 32, 29.
        let sampled: Vec<_> = (0u32..6)
            .map(|index| {
                let entropy = Sha256::new()
                    .chain_update(b"emotiona-analysis-sampling-v1\0")
                    .chain_update([0; 32])
                    .chain_update(index.to_be_bytes())
                    .finalize()
                    .into();
                run.sample(&pool, entropy).unwrap().ordinal
            })
            .collect();
        assert_eq!(sampled, [10, 5, 9, 8, 10, 9]);
    });
}

#[test]
fn verified_archive_reopens_with_exact_odds_and_selected_ledger() {
    let bytes = make(Kind::Verified, 1).unwrap();
    // Produced by the original five-entry writer at 5a5dd5e.
    assert_eq!(
        sha256(&bytes),
        "fd51b0cc1152c6350892f968429140ce0839c6b6c2981e38e5cd04dd6ff1d644"
    );
    assert_eq!(
        make_with_limit(Kind::Verified, 1, bytes.len()).unwrap(),
        bytes
    );
    assert_eq!(
        make_with_limit(Kind::Verified, 1, bytes.len() - 1)
            .unwrap_err()
            .kind(),
        io::ErrorKind::FileTooLarge
    );
    let package = read_run_package(bytes.as_slice(), Some(1)).unwrap();
    assert_eq!(package.kind, Kind::Verified);
    assert_eq!(package.total_mass, share(1, 1));
    assert_eq!(package.hit_rate, share(3, 4));
    assert_eq!(package.rtp, share(1, 1));
    assert_eq!(package.payout_weights[&Amount(1_000_000)], share(1, 2));
    assert_eq!(package.pool.len(), 12);
    assert!(package.seed_shortfalls.is_empty());
    assert_eq!(
        package.round.unwrap()["events"][0]["payload"]["kind"],
        "round-started"
    );
}

#[test]
fn core_layout_rejects_the_supplemented_version() {
    rejects(
        repack(unpack(&make(Kind::Verified, 1).unwrap()), |manifest, _| {
            manifest["version"] = 3.into();
        }),
        "archive version disagrees with optional files",
    );
}

#[test]
fn replays_the_versioned_win_rules_fixture_from_packaged_math() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../emotiona-contract/tests/fixtures/win-rules-v4.json"
    ))
    .unwrap();
    let snapshot = resolve_lines(&fixture["draft"].to_string()).unwrap();
    let plan = serde_json::from_value(json!({
       "cap":"15000000", "ranges":[], "exacts":[
           {"payout":"15000000","probability":{"numerator":"1","denominator":"1"}}
       ]
    }))
    .unwrap();
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_prefix: [0; 24],
            seed_budget: 1,
            evidence_seeds: 0,
            enumeration_limit: 1,
            max_retained: 1,
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..1).unwrap();
    let archive = encode_run_package(
        Kind::Verified,
        Origin {
            run_id: "win-rules".into(),
            revision_id: None,
            input_digest: "a".repeat(64),
            result_digest: "b".repeat(64),
        },
        &run,
        &snapshot,
        &discovery,
        usize::MAX,
    )
    .unwrap();
    let package = read_run_package(archive.as_slice(), Some(0)).unwrap();
    assert_eq!(
        package.math_hash,
        fixture["round"]["snapshotId"].as_str().unwrap()
    );
    assert_eq!(package.round.unwrap(), fixture["round"]);
}

#[test]
fn reads_independent_cells_and_rejects_future_evaluators() {
    let snapshot = resolve_lines(
        &json!({
            "version":1,"evaluatorVersion":3,"streamVersion":1,"id":"cells","modeId":"base",
            "modes":[{
                "id":"base","symbols":["A"],"independentWeights":[["A",1]],
                "lines":[{"id":"middle","rows":[1,1,1,1,1]}],
                "awards":[{"symbolId":"A","count":5,"amount":["2"],"quantize":"exact"}]
            }]
        })
        .to_string(),
    )
    .unwrap();
    let plan = serde_json::from_value(json!({
        "cap":"2000000","ranges":[],"exacts":[{"payout":"2000000",
        "probability":{"numerator":"1","denominator":"1"}}]
    }))
    .unwrap();
    let run = Generation::prepare(
        &snapshot,
        &plan,
        Settings {
            seed_prefix: [0; 24],
            seed_budget: 1,
            evidence_seeds: 0,
            enumeration_limit: 1,
            max_retained: 1,
        },
    )
    .unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..1).unwrap();
    let archive = encode_run_package(
        Kind::Verified,
        Origin {
            run_id: "cells".into(),
            revision_id: None,
            input_digest: "a".repeat(64),
            result_digest: "b".repeat(64),
        },
        &run,
        &snapshot,
        &discovery,
        usize::MAX,
    )
    .unwrap();
    let package = read_run_package(archive.as_slice(), Some(0)).unwrap();
    assert!(
        package.round.unwrap()["events"]
            .as_array()
            .unwrap()
            .iter()
            .any(|event| event["payload"]["kind"] == "cells-revealed")
    );
    for version in [2, 5, 6] {
        assert!(check_evaluator(version).is_err());
        let unrecognized = repack(unpack(&archive), |manifest, bodies| {
            let mut math: Value = serde_json::from_slice(&bodies[0]).unwrap();
            math[3] = json!(version);
            let bytes = encode(&math).unwrap();
            manifest["mathHash"] = json!(sha256(&bytes[..bytes.len() - 1]));
            bodies[0] = bytes;
        });
        assert!(read_run_package(unrecognized.as_slice(), None).is_err());
    }
}

#[test]
fn bounds_a_real_large_ledger_at_the_reserved_size() {
    let archive = make_with_budget(Kind::Verified, 2, 2 * 1024 * 1024, 1000).unwrap();
    assert!(archive.len() > 1024 * 1024);
    assert_eq!(
        read_run_package(archive.as_slice(), None)
            .unwrap()
            .pool
            .len(),
        1000
    );
    assert_eq!(
        make_with_budget(Kind::Verified, 2, archive.len() - 1, 1000)
            .unwrap_err()
            .kind(),
        io::ErrorKind::FileTooLarge
    );
}

#[test]
fn refuses_valid_free_spins_topology_and_grid_effects_definitions() {
    let free_spins = resolve_lines(include_str!(
        "../../../emotiona-contract/tests/fixtures/free-spins-v5.json"
    ))
    .unwrap();
    let mut ways: Value = serde_json::from_str(include_str!(
        "../../../emotiona-contract/tests/fixtures/seeded-lines-v1.json"
    ))
    .unwrap();
    ways["evaluatorVersion"] = json!(6);
    ways["modes"][0]["strips"] = json!([["a"], ["a"], ["a"], ["a"], ["a"]]);
    ways["winRules"] = json!({
        "between":"sum","stack":"highest","wilds":[],"multipliers":[],
        "layout":{"heights":[3,2,3,1,1],"inactive":[[0,1]]},
        "rules":[{
            "id":"ways","kind":"ways","direction":"left-to-right","minimum":3,
            "priority":0,"exclusive":false,"overlap":true,"within":"highest-per-path",
            "symbols":["a"],"awards":[{"count":3,"amount":"2000000"}]
        }]
    });
    let mut effects = ways.clone();
    effects["evaluatorVersion"] = json!(7);
    effects["gridEffects"] = json!({"repeat":"respin","limit":1,"refill":[["a",1]],"actions":[]});
    let effects = resolve_lines(&effects.to_string()).unwrap();
    let ways = resolve_lines(&ways.to_string()).unwrap();
    let base_archive = make(Kind::Verified, 1).unwrap();
    for (version, snapshot) in [(5, free_spins), (6, ways), (7, effects)] {
        assert_eq!(snapshot.snapshot().evaluator_version, version);
        let plan = serde_json::from_value(json!({
            "rtp":null,"hitRate":null,"cap":"2000000","ranges":[],
            "exacts":[{"payout":"2000000","probability":{"numerator":"1","denominator":"1"}}]
        }))
        .unwrap();
        let run = Generation::prepare(
            &snapshot,
            &plan,
            Settings {
                seed_prefix: [0; 24],
                seed_budget: 1,
                evidence_seeds: 1,
                enumeration_limit: 1,
                max_retained: 1,
            },
        )
        .unwrap();
        let mut discovery = run.start();
        run.scan(&mut discovery, 0..1).unwrap();
        assert!(run.build_pool(&discovery).unwrap().is_complete());
        let error = encode_run_package(
            Kind::Verified,
            Origin {
                run_id: "unsupported".into(),
                revision_id: None,
                input_digest: "a".repeat(64),
                result_digest: "b".repeat(64),
            },
            &run,
            &snapshot,
            &discovery,
            usize::MAX,
        )
        .unwrap_err();
        assert!(error.to_string().contains("evaluator is unsupported"));
        let forged = repack(unpack(&base_archive), |manifest, bodies| {
            manifest["mathHash"] = json!(snapshot.math_hash());
            bodies[0] = [snapshot.canonical_math(), b"\n"].concat();
        });
        rejects(forged, "evaluator is unsupported");
    }
}

#[test]
fn archive_ratios_can_exceed_the_original_member_parser_bound() {
    let weight = json!({"numerator":"1", "denominator":format!("{}1", "9".repeat(4300))});
    assert!(serde_json::from_value::<Share>(weight.clone()).is_err());
    let row: RunPoolRound = serde_json::from_value(json!({
        "ordinal": 0, "seed": vec![0; 32], "payout":"0", "weight":weight,
    }))
    .unwrap();
    assert_eq!(row.weight.denominator().to_string().len(), 4301);
}

#[test]
fn rejects_missing_and_inaccurate_disclosure_even_with_intact_files() {
    assert!(make(Kind::Verified, 11).is_err());
    let bytes = make(Kind::Development, 11).unwrap();
    let package = read_run_package(bytes.as_slice(), None).unwrap();
    assert_eq!(package.seed_shortfalls.len(), 1);
    assert_eq!(package.seed_shortfalls[0].required, Amount(11));
    for mutation in 0..4 {
        rejects(
            repack(unpack(&bytes), |manifest, _| match mutation {
                0 => manifest["seedShortfalls"] = json!([]),
                1 => manifest["seedShortfalls"][0]["actual"] = json!("11"),
                2 => manifest["seedShortfalls"]
                    .as_array_mut()
                    .unwrap()
                    .push(json!({
                        "scope":"exact","lower":"0","upper":"0","actual":"0","required":"1"
                    })),
                _ => manifest
                    .as_object_mut()
                    .unwrap()
                    .remove("seedShortfalls")
                    .map(|_| ())
                    .unwrap(),
            }),
            if mutation == 3 {
                "missing field"
            } else {
                "inaccurate seed shortfall"
            },
        );
    }
}

#[test]
fn rejects_payout_removal_even_when_exact_rtp_is_preserved() {
    let bytes = make(Kind::Verified, 1).unwrap();
    let forged = repack(unpack(&bytes), |manifest, bodies| {
        let pool = records(&bodies[2]);
        let mut kept = Vec::new();
        let mut events = Vec::new();
        for (mut row, round) in pool.into_iter().zip(records(&bodies[3])) {
            if row["payout"] != "1000000" {
                let weight: Share = serde_json::from_value(row["weight"].clone()).unwrap();
                row["weight"] = json!(&weight + &weight);
                kept.push(row);
                events.push(round);
            }
        }
        manifest["odds"]["roundCount"] = json!(kept.len());
        manifest["odds"]["eventCount"] = json!(
            events
                .iter()
                .map(|event| event["events"].as_array().unwrap().len())
                .sum::<usize>()
        );
        manifest["odds"]["hitRate"] = json!(share(1, 2));
        assert_eq!(manifest["odds"]["rtp"], json!(share(1, 1)));
        bodies[2] = encode_records(kept);
        bodies[3] = encode_records(events);
    });
    rejects(forged, "pool row differs");
}

#[test]
fn rejects_rehashed_definition_weight_round_and_award_changes() {
    let bytes = make(Kind::Verified, 1).unwrap();
    rejects(
        repack(unpack(&bytes), |_, bodies| {
            bodies[0] = [draft("3.0").canonical_math(), b"\n"].concat();
        }),
        "definition identity disagrees",
    );
    rejects(
        repack(unpack(&bytes), |_, bodies| {
            let mut rows = records(&bodies[2]);
            rows[0]["weight"] = json!(share(1, 99));
            bodies[2] = encode_records(rows);
        }),
        "pool row differs",
    );
    rejects(
        repack(unpack(&bytes), |_, bodies| {
            let mut rounds = records(&bodies[3]);
            rounds.pop();
            bodies[3] = encode_records(rounds);
        }),
        "missing archive record",
    );
    rejects(
        repack(unpack(&bytes), |_, bodies| {
            let mut rounds = records(&bodies[3]);
            let award = rounds
                .iter_mut()
                .find_map(|round| {
                    round["events"]
                        .as_array_mut()
                        .unwrap()
                        .iter_mut()
                        .find(|event| event["payload"]["kind"] == "award-applied")
                })
                .unwrap();
            award["payload"]["id"] = json!("substituted");
            bodies[3] = encode_records(rounds);
        }),
        "delivered events differ",
    );
}
