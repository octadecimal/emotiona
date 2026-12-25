use emotiona_contract::Payload;
use emotiona_export::read_package;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::io::Read;

const GOLDEN: &[u8] = include_bytes!("../examples/fixtures/lines-v1.tar");

#[test]
fn plays_foundation_rounds_and_checks_exact_odds() {
    let vectors: Value = serde_json::from_str(include_str!(
        "../../emotiona-contract/tests/fixtures/lines-v1.json"
    ))
    .unwrap();
    let repacked = Repacked::golden();
    assert_eq!(repacked.parts[1].1, encode(&vectors["snapshot"]));
    assert_eq!(
        repacked.parts[4].1,
        vectors["rounds"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(encode)
            .collect::<Vec<_>>()
    );

    let result = read_package(GOLDEN, Some("win"));
    assert!(result.is_ok(), "golden package was rejected: {result:?}");
    let package = result.unwrap();
    assert_eq!(package.total_weight, 4);
    assert_eq!(package.hit_weight, 1);
    assert_eq!(package.weighted_return, 2_750_000);

    let round = package.round.unwrap();
    let Payload::GridRevealed { columns, .. } = &round.events[1].payload else {
        panic!("grid reveal is missing");
    };
    assert_eq!(columns[0], ["amber", "blue", "amber"]);
    assert_eq!(columns[4], ["amber", "blue", "coral"]);
    assert_eq!(round.events.last().unwrap().running_total.0, 2_750_000);

    let loss = read_package(GOLDEN, Some("loss")).unwrap().round.unwrap();
    assert_eq!(loss.events.last().unwrap().running_total.0, 0);
}

#[test]
fn validates_via_non_seekable_short_reads_and_checks_selection() {
    struct Fragmented<'a>(&'a [u8]);

    impl std::io::Read for Fragmented<'_> {
        fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
            let length = buffer.len().min(7);
            self.0.read(&mut buffer[..length])
        }
    }

    let package = read_package(Fragmented(GOLDEN), None).unwrap();
    assert!(package.round.is_none());
    assert_eq!(package.event_count, 10);
    assert_eq!(package.payout_weights, [(0, 3), (2_750_000, 1)].into());
    assert_eq!(package.provenance.run_id, "lines-example-run");
    assert_eq!(package.pool[0].seed.0, 0);
    reject(GOLDEN, Some("absent"), "selected round is absent");
}

#[test]
fn rejects_unsafe_paths_entry_types_and_expansion_before_reading_the_body() {
    for (name, error) in [
        ("../definition.json", "unique archive path"),
        ("manifest.json", "unique archive path"),
        ("/definition.json", "unique archive path"),
        ("folder\\definition.json", "unique archive path"),
    ] {
        let archive = Repacked::golden().archive_with_header(1, |header| {
            let field = &mut header.as_ustar_mut().unwrap().name;
            field.fill(0);
            field[..name.len()].copy_from_slice(name.as_bytes());
        });
        reject(&archive, None, error);
    }

    let archive = Repacked::golden().archive_with_header(1, |header| {
        header.set_entry_type(tar::EntryType::new(b'x'));
    });
    reject(&archive, None, "regular USTAR file");

    let archive = Repacked::golden().archive_with_header(1, |header| {
        header.set_size(1024 * 1024 + 1);
    });
    reject(&archive, None, "exceeds entry bounds");

    let mut parts = Repacked::golden();
    parts.replace(3, vec![b' '; 256 * 1024 + 1]);
    reject(&parts.archive(), None, "NDJSON record exceeds bounds");
}

#[test]
fn rejects_corrupt_lengths_digests_padding_truncation_and_trailing_bytes() {
    let parts = Repacked::golden();
    let archive = parts.archive_with_header(1, |header| header.set_size(32));
    reject(&archive, None, "wrong length");

    let mut modified = Repacked::golden();
    let body = modified.parts[1].1.clone();
    modified.parts[1].1 = replace_text(&body, "cyclic-lines-resolved", "static-lines-resolved");
    reject(&modified.archive(), None, "entry digest mismatch");

    let mut archive = parts.archive();
    archive[148] = if archive[148] == b'0' { b'1' } else { b'0' };
    reject(&archive, None, "invalid TAR checksum");

    let mut archive = parts.archive();
    archive[512 + parts.parts[0].1.len()] = 1;
    reject(&archive, None, "nonzero TAR padding");

    let mut archive = parts.archive();
    assert_eq!(
        read_package(&archive[..archive.len() - 20], Some("win"))
            .unwrap_err()
            .kind(),
        std::io::ErrorKind::UnexpectedEof
    );
    archive.push(0);
    reject(&archive, Some("win"), "trailing archive bytes");
}

#[test]
fn rejects_object_kind_in_manifest_and_targets() {
    for index in [0, 2] {
        let mut parts = Repacked::golden();
        parts.edit_json(index, |v| v["kind"] = json!({"illustrative": null}));
        reject(&parts.archive(), None, "invalid type");
    }
}

#[test]
fn rejects_noncanonical_json_even_with_recomputed_digests() {
    for (index, old, replacement, error) in [
        (
            0,
            "\"version\":1",
            "\"version\":1.0",
            "unsigned 32-bit integers",
        ),
        (
            0,
            "\"version\":1",
            "\"version\":1e0",
            "unsigned 32-bit integers",
        ),
        (
            0,
            "\"version\":1",
            "\"version\":1,\"vers\\u0069on\":1",
            "noncanonical JSON",
        ),
        (1, "\"version\":1", "\"version\" :1", "noncanonical JSON"),
        (1, "\"id\":\"top\",\"rows\":", "\"rows\":", "missing field"),
        (
            1,
            "{\"id\":\"top\",\"rows\":[0,0,0,0,0]}",
            "[\"top\",[0,0,0,0,0]]",
            "expected JSON objects",
        ),
        (3, "\"weight\":\"1\"", "\"weight\":\"01\"", "invalid amount"),
        (3, "\"weight\":\"1\"", "\"weight\":1", "invalid type"),
        (3, "\"seed\":\"0\"", "\"seed\":\"-0\"", "invalid amount"),
        (
            4,
            "\"sequence\":0",
            "\"sequence\":-0",
            "unsigned 32-bit integers",
        ),
        (
            4,
            "\"sequence\":0",
            "\"sequence\":4294967296",
            "unsigned 32-bit integers",
        ),
        (
            4,
            "\"kind\":\"round-started\"",
            "\"kind\":\"round-started\",\"kind\":\"round-started\"",
            "noncanonical JSON",
        ),
    ] {
        let mut parts = Repacked::golden();
        let body = replace_text(&parts.parts[index].1, old, replacement);
        parts.replace(index, body);
        reject(&parts.archive(), None, error);
    }

    let mut parts = Repacked::golden();
    let mut body = parts.parts[4].1.clone();
    body.pop();
    parts.replace(4, body);
    reject(&parts.archive(), None, "missing JSON line terminator");
}

#[test]
fn rejects_unsupported_versions_incomplete_fields_and_bad_provenance() {
    for (index, pointer, change, error) in [
        (0, "/version", json!(2), "unsupported package"),
        (0, "/kind", json!("verified"), "unknown variant"),
        (
            0,
            "/provenance/evaluatorVersion",
            json!(2),
            "unsupported package",
        ),
        (
            0,
            "/provenance/streamVersion",
            json!(2),
            "unsupported package",
        ),
        (0, "/provenance/runId", json!(""), "invalid run provenance"),
        (0, "/provenance/revisionId", json!(null), "invalid type"),
        (
            0,
            "/provenance/snapshotId",
            json!("unrelated"),
            "disagrees with provenance",
        ),
        (
            0,
            "/files/1/path",
            json!("definition.json"),
            "invalid manifest entry",
        ),
        (
            1,
            "/definition/version",
            json!(2),
            "disagrees with provenance",
        ),
        (1, "/version", json!(2), "disagrees with provenance"),
        (
            1,
            "/evaluatorVersion",
            json!(2),
            "disagrees with provenance",
        ),
        (2, "/version", json!(2), "unsupported target section"),
    ] {
        let mut parts = Repacked::golden();
        parts.edit_json(index, |value| *value.pointer_mut(pointer).unwrap() = change);
        reject(&parts.archive(), None, error);
    }
    let mut parts = Repacked::golden();
    parts.edit_json(0, |value| {
        value["provenance"].as_object_mut().unwrap().remove("runId");
    });
    reject(&parts.archive(), None, "missing field");

    let mut parts = Repacked::golden();
    parts.edit_json(2, |value| value["unknown"] = json!(true));
    reject(&parts.archive(), None, "unknown field");
}

#[test]
fn rejects_dangling_references_and_inconsistent_timeline_even_with_recomputed_digests() {
    for (index, old, replacement, error) in [
        (
            3,
            "\"roundId\":\"win\"",
            "\"roundId\":\"absent\"",
            "round version, reference or wager",
        ),
        (
            3,
            "\"roundId\":\"win\"",
            "\"roundId\":\"loss\"",
            "duplicate pool ID or seed",
        ),
        (
            3,
            "\"seed\":\"1\"",
            "\"seed\":\"0\"",
            "duplicate pool ID or seed",
        ),
        (
            4,
            "\"snapshotId\":\"cyclic-lines-resolved\"",
            "\"snapshotId\":\"absent\"",
            "round version, reference or wager",
        ),
        (
            4,
            "\"lineId\":\"top\"",
            "\"lineId\":\"absent\"",
            "unknown winning line",
        ),
        (
            4,
            "\"version\":1",
            "\"version\":2",
            "round version, reference or wager",
        ),
        (4, "\"win-grid\"", "\"win-start\"", "invalid event ledger"),
        (
            4,
            "\"sequence\":1",
            "\"sequence\":2",
            "invalid event ledger",
        ),
        (
            4,
            "\"modePath\":[\"base\"]",
            "\"modePath\":[\"unrelated\"]",
            "invalid event ledger",
        ),
        (
            4,
            "\"round-started\"",
            "\"future-event\"",
            "unknown variant",
        ),
        (
            4,
            "\"round-started\"",
            "\"round-completed\"",
            "invalid round event order",
        ),
        (
            4,
            "\"stops\":[0,0,0,0,0]",
            "\"stops\":[1,0,0,0,0]",
            "grid disagrees",
        ),
        (
            4,
            "\"delta\":\"2000000\"",
            "\"delta\":\"2000001\"",
            "invalid award credit",
        ),
        (
            4,
            "\"runningTotal\":\"2750000\"",
            "\"runningTotal\":\"2750001\"",
            "invalid event ledger",
        ),
        (
            3,
            "\"return\":\"2750000\"",
            "\"return\":\"2750001\"",
            "return disagrees with pool",
        ),
    ] {
        let mut parts = Repacked::golden();
        let body = replace_text(&parts.parts[index].1, old, replacement);
        parts.replace(index, body);
        reject(&parts.archive(), Some("win"), error);
    }

    let mut parts = Repacked::golden();
    let loss = parts.parts[4]
        .1
        .split_inclusive(|&byte| byte == b'\n')
        .nth(1)
        .unwrap();
    let body = replace_text(loss, "\"loss-start\"", "\"loss-grid\"");
    let first = parts.parts[4]
        .1
        .split_inclusive(|&byte| byte == b'\n')
        .next()
        .unwrap();
    parts.replace(4, [first, &body].concat());
    reject(&parts.archive(), Some("win"), "invalid event ledger");
}

#[test]
fn rejects_missing_extra_and_reordered_round_records() {
    let original = Repacked::golden();
    let mut rounds = original.parts[4].1.split_inclusive(|&byte| byte == b'\n');
    let win = rounds.next().unwrap();
    let loss = rounds.next().unwrap();

    for (data, error) in [
        (win.to_vec(), "missing round record"),
        ([win, loss, loss].concat(), "extra round record"),
        ([loss, win].concat(), "round version, reference or wager"),
    ] {
        let mut parts = Repacked::golden();
        parts.replace(4, data);
        reject(&parts.archive(), None, error);
    }
}

#[test]
fn validates_weights_and_summary_independently_at_full_integer_precision() {
    for (index, pointer, change, error) in [
        (
            0,
            "/evidence/totalWeight",
            json!("5"),
            "manifest evidence disagrees",
        ),
        (
            0,
            "/evidence/hitWeight",
            json!("2"),
            "manifest evidence disagrees",
        ),
        (
            0,
            "/evidence/weightedReturn",
            json!("2750001"),
            "manifest evidence disagrees",
        ),
        (
            0,
            "/evidence/eventCount",
            json!("9"),
            "manifest evidence disagrees",
        ),
        (
            0,
            "/evidence/roundCount",
            json!("3"),
            "wrong pool record count",
        ),
        (
            2,
            "/payouts/1/weight",
            json!("2"),
            "target payouts disagree",
        ),
    ] {
        let mut parts = Repacked::golden();
        parts.edit_json(index, |value| *value.pointer_mut(pointer).unwrap() = change);
        reject(&parts.archive(), None, error);
    }

    let mut parts = Repacked::golden();
    parts.replace(
        3,
        replace_text(
            &parts.parts[3].1,
            "\"weight\":\"1\"",
            "\"weight\":\"18446744073709551615\"",
        ),
    );
    reject(&parts.archive(), None, "pool weight sum overflow");

    parts.replace(
        3,
        replace_text(
            &parts.parts[3].1,
            "\"weight\":\"18446744073709551615\"",
            "\"weight\":\"18446744073709551612\"",
        ),
    );
    parts.edit_json(2, |value| {
        value["payouts"][1]["weight"] = json!("18446744073709551612")
    });
    parts.edit_json(0, |value| {
        value["evidence"]["totalWeight"] = json!("18446744073709551615");
        value["evidence"]["hitWeight"] = json!("18446744073709551612");
        value["evidence"]["weightedReturn"] = json!("50728546202701266933000000");
    });
    let verified = read_package(parts.archive().as_slice(), None).unwrap();
    assert_eq!(verified.total_weight, u64::MAX);
    assert_eq!(verified.weighted_return, 50_728_546_202_701_266_933_000_000);
}

fn reject(bytes: &[u8], round: Option<&str>, expected: &str) {
    let error = read_package(bytes, round).unwrap_err();
    assert!(
        error.to_string().contains(expected),
        "expected {expected:?}, got {error}"
    );
}

fn replace_text(bytes: &[u8], old: &str, replacement: &str) -> Vec<u8> {
    let body = std::str::from_utf8(bytes).unwrap();
    assert!(body.contains(old), "mutation could not find {old}");
    body.replacen(old, replacement, 1).into_bytes()
}

fn encode(value: &Value) -> Vec<u8> {
    let mut sorted = value.clone();
    sorted.sort_all_objects();
    let mut bytes = serde_json::to_vec(&sorted).unwrap();
    bytes.push(b'\n');
    bytes
}

struct Repacked {
    parts: Vec<(String, Vec<u8>)>,
}

impl Repacked {
    fn golden() -> Self {
        let mut tar = tar::Archive::new(GOLDEN);
        let parts = tar
            .entries()
            .unwrap()
            .map(|entry| {
                let mut entry = entry.unwrap();
                let path = entry.path().unwrap().to_str().unwrap().to_owned();
                let mut data = Vec::new();
                entry.read_to_end(&mut data).unwrap();
                (path, data)
            })
            .collect();
        Self { parts }
    }

    fn edit_json(&mut self, index: usize, change: impl FnOnce(&mut Value)) {
        let mut value: Value = serde_json::from_slice(&self.parts[index].1).unwrap();
        change(&mut value);
        self.replace(index, encode(&value));
    }

    fn replace(&mut self, index: usize, data: Vec<u8>) {
        if index != 0 {
            self.edit_json(0, |manifest| {
                let entry = &mut manifest["files"][index - 1];
                entry["bytes"] = json!(data.len().to_string());
                entry["sha256"] = json!(format!("{:x}", Sha256::digest(&data)));
            });
        }
        self.parts[index].1 = data;
    }

    fn archive(&self) -> Vec<u8> {
        self.archive_with_header(usize::MAX, |_| {})
    }

    fn archive_with_header(&self, target: usize, change: impl Fn(&mut tar::Header)) -> Vec<u8> {
        let mut archive = Vec::new();
        for (index, (path, body)) in self.parts.iter().enumerate() {
            let mut header = tar::Header::new_ustar();
            header.set_path(path).unwrap();
            header.set_entry_type(tar::EntryType::Regular);
            header.set_size(body.len() as u64);
            if target == index {
                change(&mut header);
            }
            header.set_cksum();
            archive.extend_from_slice(header.as_bytes());
            archive.extend_from_slice(body);
            archive.resize(archive.len().next_multiple_of(512), 0);
        }
        archive.resize(archive.len() + 1024, 0);
        archive
    }
}
