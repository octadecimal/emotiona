//! CLI smoke tests for `examples/inspect.rs` (`--par-sheet [markdown|csv|html|json]`).

use std::{
    fs::{self, File},
    io::Write,
    path::PathBuf,
    process::Command,
    sync::atomic::{AtomicU64, Ordering},
};

use emotiona_contract::{
    Amount, Share,
    feasibility::{DiversityMinima, ExactTarget, PlanInput},
    generation::{Generation, RetentionPolicy, Settings},
    resolution::resolve_lines,
};
use emotiona_export::{
    Kind, Origin, ParSheet, ParSheetOptions, encode_run_package, par_sheet::HTML_META_CSP,
    read_run_package, render_csv, render_html, render_markdown,
};
use serde_json::json;

static COUNTER: AtomicU64 = AtomicU64::new(0);

struct TempFile(PathBuf);

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn inspect_binary() -> PathBuf {
    let exe = std::env::current_exe().expect("current test executable path");
    let profile_dir = exe
        .parent()
        .and_then(|p| p.parent())
        .expect("target/<profile> directory");
    let bin = profile_dir
        .join("examples")
        .join(format!("inspect{}", std::env::consts::EXE_SUFFIX));
    assert!(
        bin.exists(),
        "expected compiled inspect example at {} (run `cargo test -p emotiona-export`)",
        bin.display()
    );
    bin
}

fn write_verified_run_archive() -> TempFile {
    let draft = json!({
        "version": 1,
        "evaluatorVersion": 1,
        "streamVersion": 1,
        "id": "cli-smoke-v1",
        "modeId": "base",
        "presentation": { "label": "CLI Smoke V1", "layout": "5x3" },
        "modes": [{
            "id": "base",
            "symbols": ["A", "B", "C", "D"],
            "strips": [["A", "B", "C", "D"], ["A"], ["A"], ["A"], ["A"]],
            "lines": [{ "id": "mid", "rows": [1, 1, 1, 1, 1] }],
            "awards": [
                { "symbolId": "B", "count": 1, "amount": ["0.5"], "quantize": "exact" },
                { "symbolId": "C", "count": 1, "amount": ["1.0"], "quantize": "exact" },
                { "symbolId": "D", "count": 1, "amount": ["4.0"], "quantize": "exact" }
            ]
        }]
    });
    let snapshot = resolve_lines(&draft.to_string()).unwrap();
    let plan = PlanInput {
        cap: Amount(4_000_000),
        hit_rate: None,
        rtp: None,
        exacts: vec![
            ExactTarget {
                payout: Amount(0),
                probability: Share::new(1, 2).unwrap(),
                minima: DiversityMinima::default(),
            },
            ExactTarget {
                payout: Amount(4_000_000),
                probability: Share::new(1, 2).unwrap(),
                minima: DiversityMinima::default(),
            },
        ],
        ranges: vec![],
    };
    let settings = Settings {
        seed_prefix: [3; 24],
        seed_budget: 32,
        evidence_seeds: 16,
        enumeration_limit: 100,
        max_retained: 32,
        retention_policy: RetentionPolicy::GlobalLimit,
    };
    let run = Generation::prepare(&snapshot, &plan, settings).unwrap();
    let mut discovery = run.start();
    run.scan(&mut discovery, 0..32).unwrap();

    let origin = Origin {
        run_id: "cli-smoke-run-1".to_owned(),
        revision_id: Some("rev-1".to_owned()),
        input_digest: "a".repeat(64),
        result_digest: "b".repeat(64),
    };
    let tar_bytes = encode_run_package(
        Kind::Verified,
        origin,
        &run,
        &snapshot,
        &discovery,
        usize::MAX,
    )
    .unwrap();

    let id = COUNTER.fetch_add(1, Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!(
        "emotiona-inspect-cli-{}-{id}.tar",
        std::process::id()
    ));
    let mut file = File::create(&path).unwrap();
    file.write_all(&tar_bytes).unwrap();
    file.flush().unwrap();
    TempFile(path)
}

#[test]
fn inspect_cli_par_sheet_supports_all_four_formats_and_preserves_legacy_summary() {
    let bin = inspect_binary();
    let archive = write_verified_run_archive();
    let archive_str = archive.0.to_str().unwrap();

    // 1. Existing `--run <archive.tar>` summary behavior remains intact
    let summary = Command::new(&bin)
        .args(["--run", archive_str])
        .output()
        .expect("run inspect summary");
    assert!(
        summary.status.success(),
        "inspect summary failed: {}",
        String::from_utf8_lossy(&summary.stderr)
    );
    let summary_out = String::from_utf8(summary.stdout).unwrap();
    assert!(summary_out.contains("Run cli-smoke-run-1 (Verified)"));
    assert!(summary_out.contains("Mean gross return 2/1 times wager"));

    // Reopen via library to assert exact byte-for-byte CLI/library parity
    let reopened = read_run_package(File::open(&archive.0).unwrap(), None).unwrap();
    let expected_sheet =
        ParSheet::from_run_package(&reopened, None, ParSheetOptions::default()).unwrap();

    let expected_title = &expected_sheet.metadata.math_hash;
    assert_eq!(expected_sheet.metadata.title, *expected_title);

    // 2. `--par-sheet` default (markdown) and explicit `markdown` match byte-for-byte
    let md_default = Command::new(&bin)
        .args(["--run", archive_str, "--par-sheet"])
        .output()
        .unwrap();
    assert!(md_default.status.success());
    let md_explicit = Command::new(&bin)
        .args(["--run", archive_str, "--par-sheet", "markdown"])
        .output()
        .unwrap();
    assert!(md_explicit.status.success());
    assert_eq!(md_default.stdout, md_explicit.stdout);
    let md_str = String::from_utf8(md_explicit.stdout).unwrap();
    assert_eq!(md_str, render_markdown(&expected_sheet));
    assert!(md_str.contains(&format!("# PAR Sheet: {expected_title}")));
    assert!(md_str.contains("Verified Run"));
    assert!(!md_str.contains("Appendix: Exact Payout Ledger"));
    assert!(!md_str.contains("Appendix: Full Ordered Reel Strips"));

    // 3. `--par-sheet csv`
    let csv = Command::new(&bin)
        .args(["--run", archive_str, "--par-sheet", "csv"])
        .output()
        .unwrap();
    assert!(csv.status.success());
    let csv_str = String::from_utf8(csv.stdout).unwrap();
    assert_eq!(csv_str, render_csv(&expected_sheet));
    assert!(csv_str.starts_with("[METADATA]\r\n"));
    assert!(csv_str.contains(&format!("title,{expected_title}\r\n")));
    assert!(csv_str.contains("[DISTRIBUTIONS]\r\n"));

    // 4. `--par-sheet html`
    let html = Command::new(&bin)
        .args(["--run", archive_str, "--par-sheet", "html"])
        .output()
        .unwrap();
    assert!(html.status.success());
    let html_str = String::from_utf8(html.stdout).unwrap();
    assert_eq!(html_str, render_html(&expected_sheet));
    assert!(html_str.starts_with("<!DOCTYPE html>"));
    assert!(html_str.contains(HTML_META_CSP));
    assert!(!html_str.to_ascii_lowercase().contains("<script"));
    assert!(html_str.contains(expected_title));

    // 5. `--par-sheet json`
    let json_out = Command::new(&bin)
        .args(["--run", archive_str, "--par-sheet", "json"])
        .output()
        .unwrap();
    assert!(json_out.status.success());
    let parsed: serde_json::Value = serde_json::from_slice(&json_out.stdout).unwrap();
    assert_eq!(parsed["schemaVersion"], 1);
    assert_eq!(parsed["scope"], "verified-run");
    assert_eq!(parsed["metadata"]["title"], expected_title.as_str());
    assert_eq!(parsed["options"]["includeReelStrips"], false);
    assert_eq!(parsed["options"]["includePayoutLedger"], false);

    // 6. Optional appendix flags
    let md_full = Command::new(&bin)
        .args([
            "--run",
            archive_str,
            "--par-sheet=markdown",
            "--include-reel-strips",
            "--include-payout-ledger",
        ])
        .output()
        .unwrap();
    assert!(md_full.status.success());
    let md_full_str = String::from_utf8(md_full.stdout).unwrap();
    assert!(md_full_str.contains("## Appendix: Exact Payout Ledger"));
    assert!(md_full_str.contains("## Appendix: Full Ordered Reel Strips"));

    // 7. Invalid CLI invocations fail cleanly with non-zero exit code
    for bad_args in [
        vec!["--run", archive_str, "--par-sheet", "xml"],
        vec!["--run", archive_str, "0", "--par-sheet", "markdown"],
        vec![archive_str, "--par-sheet", "markdown"],
        vec!["--run", archive_str, "--include-reel-strips"],
    ] {
        let out = Command::new(&bin).args(&bad_args).output().unwrap();
        assert!(
            !out.status.success(),
            "expected failure for args {bad_args:?}"
        );
    }
}
