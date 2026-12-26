//! The worker as a running program, with a stand-in for the command line.

use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead as _, BufReader, Read as _, Write as _},
    net::TcpStream,
    path::PathBuf,
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};
use tempfile::TempDir;

const SECRET: &str = "0123456789abcdef0123456789abcdef";
const WAIT: Duration = Duration::from_secs(20);

/// A home folder for the worker and the stand-in, which outlives a crash.
struct Home(TempDir);

impl Home {
    fn new() -> Self {
        let home = Self(tempfile::tempdir().unwrap());
        fs::create_dir(home.path("control")).unwrap();
        home
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.path().join(name)
    }

    fn control(&self, name: &str, value: &str) {
        fs::write(self.path("control").join(name), value).unwrap();
    }

    fn command(&self, settings: &[(&str, &str)]) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_emotiona-chat-worker"));
        let mut all = HashMap::from([
            ("ADDR", "127.0.0.1:0"),
            ("COMMAND", env!("CARGO_BIN_EXE_stand-in")),
            ("SECRET", SECRET),
        ]);
        all.extend(settings.iter().copied());
        for (name, value) in all {
            command.env(format!("EMOTIONA_CHAT_WORKER_{name}"), value);
        }
        command
            .env("EMOTIONA_CHAT_WORKER_HOME", self.path("worker"))
            .env("HOME", self.0.path())
            .env("USERPROFILE", self.0.path())
            .stderr(Stdio::piped());
        command
    }

    fn worker(&self, settings: &[(&str, &str)]) -> Worker {
        Worker::start(self.command(settings))
    }

    /// The conversations the command line still has, by what they hold.
    fn conversations(&self) -> Vec<String> {
        let store = self.path(".gemini/antigravity-cli");
        let mut ids: Vec<String> = ["conversations", "brain"]
            .iter()
            .filter_map(|folder| fs::read_dir(store.join(folder)).ok())
            .flatten()
            .map(|entry| {
                entry
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .replace(".db", "")
            })
            .collect();
        ids.sort();
        ids.dedup();
        ids
    }

    /// Whether what a hung program started is still running.
    fn beating(&self) -> bool {
        let beat = || fs::read_to_string(self.path("control/beat")).unwrap_or_default();
        let before = beat();
        thread::sleep(Duration::from_millis(500));
        before != beat()
    }
}

struct Worker {
    child: Child,
    address: String,
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn request(message: &str) -> Value {
    json!({"version": 1, "source": null, "message": message, "history": [], "game": null, "retry": null})
}

impl Worker {
    fn start(mut command: Command) -> Self {
        let mut child = command.spawn().unwrap();
        let mut lines = BufReader::new(child.stderr.take().unwrap()).lines();
        let address = lines
            .by_ref()
            .map(Result::unwrap)
            .find_map(|line| Some(line.split_once("listening on ")?.1.to_owned()))
            .expect("the worker listens");
        thread::spawn(move || lines.for_each(|line| eprintln!("{}", line.unwrap_or_default())));
        Worker { child, address }
    }

    fn open(&self, secret: Option<&str>, method: &str, path: &str, body: &str) -> TcpStream {
        let mut stream = TcpStream::connect(&self.address).unwrap();
        stream.set_read_timeout(Some(WAIT)).unwrap();
        let secret = secret.map_or(String::new(), |secret| {
            format!("Authorization: Bearer {secret}\r\n")
        });
        write!(
            stream,
            "{method} {path} HTTP/1.1\r\nHost: worker\r\n{secret}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        stream
    }

    fn call(&self, secret: Option<&str>, method: &str, path: &str, body: &str) -> (u16, Value) {
        let mut answer = String::new();
        self.open(secret, method, path, body)
            .read_to_string(&mut answer)
            .unwrap();
        let (head, body) = answer.split_once("\r\n\r\n").unwrap();
        let status = head.split(' ').nth(1).unwrap().parse().unwrap();
        (status, serde_json::from_str(body).unwrap_or(Value::Null))
    }

    fn send(&self, request: &Value) -> Value {
        self.call(Some(SECRET), "POST", "/v1/message", &request.to_string())
            .1
    }

    fn say(&self, message: &str) -> Value {
        self.send(&request(message))
    }

    /// What the stand-in said, from a message that gets a reply.
    fn reply(&self, message: &str) -> Value {
        let answer = self.say(message);
        assert_eq!(answer["status"], "reply", "{answer}");
        serde_json::from_str(answer["reply"].as_str().unwrap()).unwrap()
    }

    fn state(&self) -> String {
        let (status, answer) = self.call(Some(SECRET), "GET", "/v1/state", "");
        assert_eq!(
            (status, &answer["status"], &answer["version"]),
            (200, &json!("state"), &json!(1))
        );
        answer["state"].as_str().unwrap().to_owned()
    }

    /// Sends a message that hangs, and returns once it does.
    fn hang(&self, home: &Home) -> TcpStream {
        let stream = self.open(
            Some(SECRET),
            "POST",
            "/v1/message",
            &request("hang").to_string(),
        );
        until("the program works", || home.path("control/beat").exists());
        stream
    }
}

fn until(what: &str, condition: impl Fn() -> bool) {
    let start = Instant::now();
    while !condition() {
        assert!(start.elapsed() < WAIT, "gave up waiting until {what}");
        thread::sleep(Duration::from_millis(50));
    }
}

fn failure(error: &str) -> Value {
    json!({"version": 1, "status": "error", "error": error})
}

#[test]
fn a_message_gets_the_programs_own_words() {
    let home = Home::new();
    let worker = home.worker(&[]);
    let answer = worker.say("make 5 cherries pay 10x");
    assert_eq!(answer["status"], "reply", "{answer}");
    assert_eq!(answer["version"], 1);
    assert_eq!(answer["model"], "gemini-4-hydrogen-low");
    let reply: Value = serde_json::from_str(answer["reply"].as_str().unwrap()).unwrap();
    assert_eq!(reply["sent"], request("make 5 cherries pay 10x"));
    assert_eq!(reply["model"], "gemini-4-hydrogen-low");
    assert_eq!(worker.state(), "ready");
}

#[test]
fn the_program_gets_no_secret() {
    let home = Home::new();
    let mut command = home.command(&[]);
    // The owner may have set it for a service in the same terminal.
    command.env("EMOTIONA_KEY_ENCRYPTION_SECRET", SECRET);
    let worker = Worker::start(command);
    assert_eq!(worker.reply("hello")["secrets"], json!([]));
}

#[test]
fn a_retry_carries_our_wording_and_the_model_is_a_setting() {
    let home = Home::new();
    let worker = home.worker(&[("MODEL", "gemini-4-neon-low")]);
    let mut again = request("hello");
    again["retry"] = "digits".into();
    let answer = worker.send(&again);
    let reply: Value = serde_json::from_str(answer["reply"].as_str().unwrap()).unwrap();
    assert_eq!(reply["model"], "gemini-4-neon-low");
    assert_eq!(
        reply["sent"]["retry"],
        "Your last reply wrote a number in its text or in a name. Reply again. Use a named reference for every number."
    );
}

#[test]
fn a_wrong_secret_gets_nothing() {
    let home = Home::new();
    let worker = home.worker(&[("WAY", "cold")]);
    let longer = format!("{SECRET}0");
    let body = request("hello").to_string();
    for secret in [
        None,
        Some(""),
        Some("wrong"),
        Some(&SECRET[1..]),
        Some(&longer),
    ] {
        for (method, path) in [("GET", "/v1/state"), ("POST", "/v1/message"), ("GET", "/")] {
            assert_eq!(worker.call(secret, method, path, &body), (401, Value::Null));
        }
    }
    assert_eq!(home.conversations(), [""; 0]);
}

#[test]
fn an_unreadable_request_still_says_which_version_this_is() {
    let home = Home::new();
    let worker = home.worker(&[]);
    let mut newer = request("hello");
    newer["version"] = 2.into();
    assert_eq!(worker.send(&newer), failure("failed"));
    assert_eq!(worker.send(&json!("hello")), failure("failed"));
}

#[test]
fn it_answers_one_message_at_a_time() {
    let home = Home::new();
    let worker = home.worker(&[]);
    let _first = worker.hang(&home);
    assert_eq!(worker.state(), "busy");
    assert_eq!(worker.say("hello"), failure("busy"));
}

#[test]
fn a_hung_program_and_all_it_started_end_in_time() {
    let home = Home::new();
    let worker = home.worker(&[("SECONDS", "3")]);
    let mut first = worker.hang(&home);
    assert!(home.beating());
    let mut answer = String::new();
    first.read_to_string(&mut answer).unwrap();
    let (_, body) = answer.split_once("\r\n\r\n").unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(body).unwrap(),
        failure("slow")
    );
    assert!(!home.beating());
    assert_eq!(worker.reply("hello")["others"], json!([]));
}

#[test]
fn a_message_nobody_waits_for_ends_with_all_it_started() {
    let home = Home::new();
    let worker = home.worker(&[]);
    drop(worker.hang(&home));
    until("the program ends", || !home.beating());
    assert_eq!(worker.reply("hello")["others"], json!([]));
}

#[test]
fn a_failure_reads_the_allowance() {
    let home = Home::new();
    let worker = home.worker(&[]);
    home.control("left", "0.5");
    assert_eq!(worker.say("fail"), failure("failed"));
    assert_eq!(worker.say("vanish"), failure("failed"));
    assert_eq!(worker.state(), "ready");
    home.control("left", "0");
    assert_eq!(worker.say("fail"), failure("out-of-quota"));
    assert_eq!(worker.state(), "out-of-quota");
    // It tries again each time, so a refilled allowance works at once.
    home.control("left", "1");
    worker.reply("hello");
    assert_eq!(worker.state(), "ready");
}

#[test]
fn no_message_leaves_a_trace_for_the_next() {
    let home = Home::new();
    let worker = home.worker(&[]);
    let first = worker.reply("a private idea");
    let second = worker.reply("another");
    assert_eq!(first["others"], json!([]));
    assert_eq!(second["others"], json!([]));
    assert_ne!(first["id"], second["id"]);
    // Only the unused spare is left.
    until("the spare is alone", || {
        let left = home.conversations();
        left.len() == 1 && !left.contains(&second["id"].as_str().unwrap().to_owned())
    });
}

#[test]
fn a_crash_leaves_no_trace_for_the_next_message() {
    let home = Home::new();
    let worker = home.worker(&[]);
    let _first = worker.hang(&home);
    let crashed = home.conversations();
    assert_eq!(crashed.len(), 1);
    drop(worker);
    // Windows ends them with the worker. Elsewhere only the tests run it.
    #[cfg(windows)]
    assert!(!home.beating());

    let worker = home.worker(&[]);
    assert_eq!(worker.reply("hello")["others"], json!([]));
    assert!(!home.conversations().contains(&crashed[0]));
}

#[test]
fn it_sends_nothing_while_an_old_conversation_cannot_be_deleted() {
    let home = Home::new();
    let worker = home.worker(&[]);
    home.control("clean", "fail");
    worker.reply("a private idea");
    assert_eq!(worker.say("hello"), failure("failed"));
    fs::remove_file(home.path("control/clean")).unwrap();
    assert_eq!(worker.reply("hello")["others"], json!([]));
}

#[test]
fn a_spare_starts_ahead_and_a_cold_start_does_not() {
    let home = Home::new();
    let worker = home.worker(&[]);
    until("the spare starts", || home.conversations().len() == 1);
    let spare = home.conversations().remove(0);
    assert_eq!(worker.reply("hello")["id"], spare);

    let home = Home::new();
    let worker = home.worker(&[("WAY", "cold")]);
    worker.reply("hello");
    until("the program is gone", || home.conversations().is_empty());
}

#[test]
fn the_owners_plugins_and_skills_stay_out() {
    let home = Home::new();
    for folder in [
        ".gemini/config/plugins/first",
        ".gemini/config/skills/second",
        ".agents/plugins/third",
        ".agents/skills/fourth",
    ] {
        fs::create_dir_all(home.path(folder)).unwrap();
    }
    let worker = home.worker(&[]);
    let reply = worker.reply("hello");
    assert_eq!(reply["plugins"], r#"{"exclude":["first","third"]}"#);
    assert_eq!(reply["skills"], r#"{"exclude":["fourth","second"]}"#);
}

#[test]
fn an_untested_version_is_reported_and_still_answers() {
    let home = Home::new();
    home.control("version", "9.9.9");
    let worker = home.worker(&[]);
    until("the version is read", || {
        worker.state() == "untested-version"
    });
    worker.reply("hello");
    assert_eq!(worker.state(), "untested-version");
    // The command line updates itself while the worker runs.
    home.control("version", "1.6.4");
    worker.reply("hello");
    until("the new version is read", || worker.state() == "ready");
}

#[test]
fn a_cold_worker_reads_the_version_before_any_message() {
    let home = Home::new();
    home.control("version", "9.9.9");
    home.control("version-wait", "3");
    let worker = home.worker(&[("WAY", "cold")]);
    // It answers while it reads the version.
    assert_eq!(worker.state(), "ready");
    until("the version is read", || {
        worker.state() == "untested-version"
    });
    assert_eq!(home.conversations(), [""; 0]);
}

#[test]
fn a_program_that_cannot_start_is_reported_and_tried_again() {
    let home = Home::new();
    home.control("start", "fail");
    let worker = home.worker(&[]);
    until("the start fails", || worker.state() == "failed");
    assert_eq!(worker.say("hello"), failure("failed"));
    fs::remove_file(home.path("control/start")).unwrap();
    worker.reply("hello");
    assert_eq!(worker.state(), "ready");
}

#[test]
fn it_refuses_to_listen_where_others_could_reach_it() {
    let home = Home::new();
    for (name, value) in [
        ("ADDR", "0.0.0.0:0"),
        ("ADDR", "192.168.0.10:0"),
        ("TAILNET_ADDR", "0.0.0.0:0"),
        ("TAILNET_ADDR", "127.0.0.1:0"),
        ("TAILNET_ADDR", "192.168.0.10:0"),
        ("SECRET", "short"),
        ("WAY", "warm"),
        ("SECONDS", "0"),
        ("SECONDS", "75"),
    ] {
        let output = home.command(&[(name, value)]).output().unwrap();
        assert!(!output.status.success(), "{name}={value}");
        let error = String::from_utf8(output.stderr).unwrap();
        assert!(
            error.contains(&format!("EMOTIONA_CHAT_WORKER_{name}")),
            "{error}"
        );
        assert!(!error.contains("short"), "{error}");
    }
}

#[test]
fn it_makes_a_secret_once_and_runs_once() {
    let home = Home::new();
    let start = || {
        let mut command = home.command(&[]);
        command.env_remove("EMOTIONA_CHAT_WORKER_SECRET");
        command
    };
    let mut first = start().spawn().unwrap();
    let file = home.path("worker/secret");
    until("the secret is there", || {
        fs::read_to_string(&file).is_ok_and(|secret| secret.len() == 64)
    });
    let secret = fs::read_to_string(&file).unwrap();
    assert!(secret.bytes().all(|byte| byte.is_ascii_hexdigit()));
    let output = start().output().unwrap();
    assert!(!output.status.success());
    let error = String::from_utf8(output.stderr).unwrap();
    assert!(error.contains("already running"), "{error}");
    first.kill().unwrap();
    first.wait().unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), secret);
}

#[test]
fn stopping_it_leaves_no_conversation() {
    let home = Home::new();
    let mut command = home.command(&[]);
    command.arg("--until-input-ends").stdin(Stdio::piped());
    let mut worker = Worker::start(command);
    let _first = worker.hang(&home);
    drop(worker.child.stdin.take());
    assert!(worker.child.wait().unwrap().success());
    assert!(!home.beating());
    assert_eq!(home.conversations(), [""; 0]);
}

/// The program has made its conversation but is not ready for a message: it
/// hasn't named it, or the worker still reads the version.
const STARTING: [&str; 2] = ["version-wait", "name-wait"];

/// Waits until a program has made its conversation, and named it if it will.
fn made_a_conversation(home: &Home) {
    until("the program starts", || !home.conversations().is_empty());
    thread::sleep(Duration::from_millis(500));
}

#[test]
fn stopping_it_during_a_start_leaves_no_conversation() {
    for wait in STARTING {
        let home = Home::new();
        home.control(wait, "3");
        let mut command = home.command(&[]);
        command.arg("--until-input-ends").stdin(Stdio::piped());
        let mut worker = Worker::start(command);
        made_a_conversation(&home);
        drop(worker.child.stdin.take());
        assert!(worker.child.wait().unwrap().success());
        assert_eq!(home.conversations(), [""; 0], "{wait}");
    }
}

#[test]
fn a_crash_during_a_start_leaves_no_conversation() {
    let home = Home::new();
    home.control("version-wait", "3");
    let worker = home.worker(&[]);
    made_a_conversation(&home);
    drop(worker);
    let _worker = home.worker(&[("WAY", "cold")]);
    until("it is deleted", || home.conversations().is_empty());
}

#[test]
fn a_message_that_ends_during_a_start_leaves_no_conversation() {
    for wait in STARTING {
        let home = Home::new();
        home.control(wait, "3");
        let worker = home.worker(&[("WAY", "cold"), ("SECONDS", "2")]);
        let hang = |worker: &Worker| {
            let message = request("hang").to_string();
            let stream = worker.open(Some(SECRET), "POST", "/v1/message", &message);
            made_a_conversation(&home);
            stream
        };
        let mut answer = String::new();
        hang(&worker).read_to_string(&mut answer).unwrap();
        assert!(answer.contains(r#""error":"slow""#), "{answer}");
        until("the late one is deleted", || {
            home.conversations().is_empty()
        });

        drop(worker);
        let worker = home.worker(&[("WAY", "cold")]);
        drop(hang(&worker));
        until("the cancelled one is deleted", || {
            home.conversations().is_empty()
        });
        // The next message is not held up by it.
        assert_eq!(worker.reply("hello")["others"], json!([]), "{wait}");
    }
}
