use argon2::{Argon2, PasswordHash, PasswordVerifier};
use rusqlite::Connection;
use std::{
    io::Write,
    path::Path,
    process::{Command, Output, Stdio},
    thread,
    time::{Duration, Instant},
};

const LIMIT: Duration = Duration::from_secs(30);

struct Run {
    status: Option<i32>,
    stderr: String,
}

/// Runs the binary with `args`, optional `EMOTIONA_DATA_DIR` and `stdin`.
fn run(args: &[&str], data_dir: Option<&Path>, stdin: &str) -> Run {
    run_with(args, data_dir, &[], stdin)
}

/// Like `run`, with more environment variables.
fn run_with(args: &[&str], data_dir: Option<&Path>, env: &[(&str, &Path)], stdin: &str) -> Run {
    let mut command = Command::new(env!("CARGO_BIN_EXE_emotiona-api"));
    command
        .args(args)
        .env_remove("EMOTIONA_DATA_DIR")
        .env_remove("EMOTIONA_STATIC_DIR")
        .env("EMOTIONA_ADDR", "127.0.0.1:0")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(dir) = data_dir {
        command.env("EMOTIONA_DATA_DIR", dir);
    }
    command.envs(env.iter().copied());
    let mut child = command.spawn().unwrap();
    let mut pipe = child.stdin.take().unwrap();
    // The process may exit before reading stdin; a broken pipe is fine then.
    let _ = pipe.write_all(stdin.as_bytes());
    drop(pipe);
    // A command that should exit must not hang the suite: kill it after a limit.
    let start = Instant::now();
    while child.try_wait().unwrap().is_none() {
        if start.elapsed() > LIMIT {
            child.kill().unwrap();
            break;
        }
        thread::sleep(Duration::from_millis(20));
    }
    let Output { status, stderr, .. } = child.wait_with_output().unwrap();
    Run {
        status: status.code(),
        stderr: String::from_utf8(stderr).unwrap(),
    }
}

fn stored(dir: &Path, username: &str) -> Option<(String, String)> {
    Connection::open(dir.join("accounts.sqlite3"))
        .unwrap()
        .query_row(
            "SELECT role, password_hash FROM accounts WHERE username = ?1",
            [username],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok()
}

fn verifies(hash: &str, password: &str) -> bool {
    Argon2::default()
        .verify_password(password.as_bytes(), &PasswordHash::new(hash).unwrap())
        .is_ok()
}

#[test]
fn create_root_reads_password_from_stdin_and_refuses_a_second_root() {
    let dir = tempfile::tempdir().unwrap();
    let created = run(
        &["create-root", "Studio-Root"],
        Some(dir.path()),
        "test\r\n",
    );
    assert_eq!(created.status, Some(0), "{}", created.stderr);
    assert_eq!(
        created.stderr.trim_end(),
        "created root account studio-root"
    );
    let (role, hash) = stored(dir.path(), "studio-root").expect("the root account is stored");
    assert_eq!(role, "root");
    assert!(verifies(&hash, "test"), "the stored hash must match `test`");

    let again = run(&["create-root", "other"], Some(dir.path()), "test\n");
    assert_eq!(again.status, Some(1));
    assert_eq!(
        again.stderr.trim_end(),
        "error: a root account already exists"
    );
    assert!(stored(dir.path(), "other").is_none());
}

#[test]
fn only_one_trailing_newline_is_stripped_from_the_password() {
    let dir = tempfile::tempdir().unwrap();
    let created = run(&["create-member", "alice"], Some(dir.path()), "a b \n\n");
    assert_eq!(created.status, Some(0), "{}", created.stderr);
    assert_eq!(created.stderr.trim_end(), "created member account alice");
    let (role, hash) = stored(dir.path(), "alice").unwrap();
    assert_eq!(role, "member");
    assert!(verifies(&hash, "a b \n"));
}

#[test]
fn create_member_refuses_duplicates() {
    let dir = tempfile::tempdir().unwrap();
    let first = run(&["create-member", "alice"], Some(dir.path()), "test\n");
    assert_eq!(first.status, Some(0), "{}", first.stderr);
    let second = run(&["create-member", "Alice"], Some(dir.path()), "test\n");
    assert_eq!(second.status, Some(1));
    assert_eq!(
        second.stderr.trim_end(),
        "error: account alice already exists"
    );
}

#[test]
fn invalid_usernames_and_passwords_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let name = run(&["create-member", "-x"], Some(dir.path()), "test\n");
    assert_eq!(name.status, Some(1));
    assert_eq!(
        name.stderr.trim_end(),
        "error: username must be 1-32 characters of a-z, 0-9, '.', '_' or '-' and start with a letter or digit"
    );
    for stdin in ["", "\n", "\r\n"] {
        let empty = run(&["create-member", "alice"], Some(dir.path()), stdin);
        assert_eq!(empty.status, Some(1), "{stdin:?}");
        assert_eq!(
            empty.stderr.trim_end(),
            "error: password must be 1-1024 bytes"
        );
    }
    let long = run(
        &["create-member", "alice"],
        Some(dir.path()),
        &"p".repeat(1025),
    );
    assert_eq!(long.status, Some(1));
    assert_eq!(
        long.stderr.trim_end(),
        "error: password must be 1-1024 bytes"
    );
    assert!(stored(dir.path(), "alice").is_none());
}

#[test]
fn cli_requires_data_dir() {
    let missing = run(&["create-root", "studio-root"], None, "test\n");
    assert_eq!(missing.status, Some(1));
    assert!(
        missing.stderr.contains("invalid EMOTIONA_DATA_DIR: "),
        "{}",
        missing.stderr
    );

    let dir = tempfile::tempdir().unwrap();
    let absent = dir.path().join("absent");
    let result = run(&["create-member", "alice"], Some(&absent), "test\n");
    assert_eq!(result.status, Some(1));
    assert!(
        result.stderr.contains("invalid EMOTIONA_DATA_DIR: "),
        "{}",
        result.stderr
    );
    assert!(!absent.exists(), "the CLI must not create the data dir");
}

#[test]
fn unknown_subcommand_prints_usage_with_status_2() {
    let dir = tempfile::tempdir().unwrap();
    for args in [
        &["serve"][..],
        &["create-root"],
        &["create-root", "a", "b"],
        &["create-admin", "a"],
        &["--help"],
    ] {
        let result = run(args, Some(dir.path()), "test\n");
        assert_eq!(result.status, Some(2), "{args:?}: {}", result.stderr);
        assert!(
            result.stderr.contains("usage:"),
            "{args:?}: {}",
            result.stderr
        );
    }
}

#[test]
fn service_refuses_to_start_without_data_dir() {
    let result = run(&[], None, "");
    assert_eq!(result.status, Some(1));
    assert!(
        result.stderr.contains("invalid EMOTIONA_DATA_DIR: "),
        "{}",
        result.stderr
    );
    assert!(!result.stderr.contains("listening on"), "{}", result.stderr);
}

/// A static dir with an index but no Vite manifest, so no sign-in entry.
fn unbuilt_static_dir() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("index.html"), "<html>").unwrap();
    dir
}

#[test]
fn service_refuses_a_static_dir_without_a_manifest_or_sign_in_entry() {
    let data = tempfile::tempdir().unwrap();
    let site = unbuilt_static_dir();
    let missing = run_with(
        &[],
        Some(data.path()),
        &[("EMOTIONA_STATIC_DIR", site.path())],
        "",
    );
    assert_eq!(missing.status, Some(1), "{}", missing.stderr);
    assert!(
        missing.stderr.contains("invalid EMOTIONA_STATIC_DIR: "),
        "{}",
        missing.stderr
    );
    assert!(
        missing.stderr.contains("manifest.json"),
        "{}",
        missing.stderr
    );

    std::fs::create_dir_all(site.path().join(".vite")).unwrap();
    std::fs::write(
        site.path().join(".vite/manifest.json"),
        r#"{"index.html": {"file": "assets/index.js", "isEntry": true}}"#,
    )
    .unwrap();
    let no_entry = run_with(
        &[],
        Some(data.path()),
        &[("EMOTIONA_STATIC_DIR", site.path())],
        "",
    );
    assert_eq!(no_entry.status, Some(1), "{}", no_entry.stderr);
    assert!(
        no_entry.stderr.contains("has no sign-in.html entry"),
        "{}",
        no_entry.stderr
    );
    assert!(!no_entry.stderr.contains("listening on"));
}

#[test]
fn service_refuses_overlapping_data_and_static_dirs() {
    let root = tempfile::tempdir().unwrap();
    let site = root.path().join("site");
    let inside = site.join("data");
    std::fs::create_dir_all(&inside).unwrap();
    for entry in ["index.html", "sign-in.html", "verify.html", "connect.html"] {
        std::fs::write(site.join(entry), "<html>").unwrap();
    }
    std::fs::create_dir_all(site.join(".vite")).unwrap();
    std::fs::write(
        site.join(".vite/manifest.json"),
        r#"{"sign-in.html": {"file": "assets/sign-in.js", "isEntry": true}, "verify.html": {"file": "assets/verify.js", "isEntry": true}, "connect.html": {"file": "assets/connect.js", "isEntry": true}}"#,
    )
    .unwrap();
    // Data inside static, and both the same directory.
    for data in [&inside, &site] {
        let result = run_with(&[], Some(data), &[("EMOTIONA_STATIC_DIR", &site)], "");
        assert_eq!(result.status, Some(1), "{}", result.stderr);
        assert!(
            result
                .stderr
                .contains("invalid EMOTIONA_DATA_DIR: overlaps EMOTIONA_STATIC_DIR"),
            "{}",
            result.stderr
        );
    }
}

#[test]
fn service_refuses_a_static_dir_inside_the_data_dir() {
    let data = tempfile::tempdir().unwrap();
    let site = data.path().join("site");
    std::fs::create_dir_all(site.join(".vite")).unwrap();
    for entry in ["index.html", "sign-in.html", "verify.html", "connect.html"] {
        std::fs::write(site.join(entry), "<html>").unwrap();
    }
    std::fs::write(
        site.join(".vite/manifest.json"),
        r#"{"sign-in.html": {"file": "assets/sign-in.js", "isEntry": true}, "verify.html": {"file": "assets/verify.js", "isEntry": true}, "connect.html": {"file": "assets/connect.js", "isEntry": true}}"#,
    )
    .unwrap();
    let result = run_with(
        &[],
        Some(data.path()),
        &[("EMOTIONA_STATIC_DIR", &site)],
        "",
    );
    assert_eq!(result.status, Some(1), "{}", result.stderr);
    assert!(
        result
            .stderr
            .contains("invalid EMOTIONA_DATA_DIR: overlaps EMOTIONA_STATIC_DIR"),
        "{}",
        result.stderr
    );
}
