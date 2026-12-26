//! Stands in for the Antigravity command line. It keeps conversations where the
//! real one does, below the home folder, and never runs a model. Files in
//! `control/` there say how it behaves, and the message says what it does.

use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, BufRead as _, Write as _},
    path::{Path, PathBuf},
    process::{self, Command},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// A test that fails to end this program leaves it no longer than this.
const LIFE: Duration = Duration::from_secs(30);

fn main() {
    let home = PathBuf::from(
        env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).expect("a home"),
    );
    let control = |name: &str| fs::read_to_string(home.join("control").join(name)).ok();
    let wait = |name: &str| {
        let seconds = control(name).map_or(0.0, |seconds| seconds.parse().unwrap());
        thread::sleep(Duration::from_secs_f64(seconds));
    };
    let store = home.join(".gemini/antigravity-cli");
    let args: Vec<String> = env::args().skip(1).collect();
    let words: Vec<&str> = args.iter().map(String::as_str).collect();
    match words[..] {
        ["--version"] => {
            wait("version-wait");
            println!("{}", control("version").unwrap_or_else(|| "1.6.4".into()));
        }
        ["usage", "--json"] => {
            let left: f64 = control("left").map_or(1.0, |left| left.parse().unwrap());
            println!(
                "{}",
                json!({"status": "SUCCESS", "command": {"data": {"groups": [
                    {"buckets": [
                        {"id": "gemini-weekly", "remaining_fraction": left},
                        {"id": "gemini-5h", "remaining_fraction": 1},
                    ]},
                    {"buckets": [{"id": "3p-weekly", "remaining_fraction": 0}]},
                ]}}})
            );
        }
        ["conversations", "clean", "--yes", id] => {
            let file = store.join(format!("conversations/{id}.db"));
            if control("clean").is_some() || fs::remove_file(file).is_err() {
                process::exit(1);
            }
        }
        ["beat", file] => {
            let start = Instant::now();
            for beat in 0.. {
                if start.elapsed() > LIFE {
                    break;
                }
                let _ = fs::write(file, beat.to_string());
                thread::sleep(Duration::from_millis(50));
            }
        }
        _ => {
            if control("start").is_some() {
                fail("", "not signed in");
            }
            if let Err(problem) = check_setup(&args) {
                fail("", &problem);
            }
            answer(&home, &store, &args, || wait("name-wait"));
        }
    }
}

fn say(event: &Value) {
    println!("{event}");
    io::stdout().flush().unwrap();
}

fn result(id: &str, status: &str, response: &str, error: &str) {
    say(&json!({"event": "result", "result": {
        "conversation_id": id, "status": status, "response": response, "error": error,
    }}));
}

fn fail(id: &str, error: &str) -> ! {
    result(id, "ERROR", "", error);
    process::exit(1)
}

fn value<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
    let at = args.iter().position(|arg| arg == flag)?;
    args.get(at + 1).map(String::as_str)
}

/// What the measurements found the real program needs.
fn check_setup(args: &[String]) -> Result<(), String> {
    let has = |flag: &str| args.iter().any(|arg| arg == flag);
    if !has("--no-server") || has("--json-schema") {
        return Err("wrong flags".into());
    }
    let settings: Value = serde_json::from_str(value(args, "--settings").ok_or("no settings")?)
        .map_err(|error| error.to_string())?;
    if settings["useG1Credits"] != json!(false) {
        return Err("paid credits are on".into());
    }
    for flag in ["--input-format", "--output-format"] {
        if value(args, flag) != Some("stream-json") {
            return Err(format!("wrong {flag}"));
        }
    }
    if !Path::new(".git/HEAD").is_file() {
        return Err("not its own repository".into());
    }
    let agent = value(args, "--agent").ok_or("no agent")?;
    let agent = fs::read_to_string(format!(".agents/agents/{agent}.md"))
        .map_err(|error| error.to_string())?;
    for part in [
        "\nexcludeDefaultComponents: true\n",
        "\ntools: []\n",
        emotiona_contract::chat::INSTRUCTIONS,
        emotiona_contract::chat::REPLY_SCHEMA,
    ] {
        if !agent.contains(part) {
            return Err("the agent file is not whole".into());
        }
    }
    Ok(())
}

/// Everything a conversation other than `id` has left on disk.
fn others(store: &Path, id: &str) -> Vec<String> {
    let mut found = Vec::new();
    let folders = ["conversations", "brain"].map(|folder| store.join(folder));
    for entry in folders
        .iter()
        .flat_map(|folder| fs::read_dir(folder).unwrap())
    {
        let path = entry.unwrap().path();
        if path.to_string_lossy().contains(id) {
            continue;
        }
        let file = if path.is_dir() {
            path.join("transcript")
        } else {
            path
        };
        found.extend(
            fs::read_to_string(file)
                .ok()
                .filter(|text| !text.is_empty()),
        );
    }
    found
}

fn answer(home: &Path, store: &Path, args: &[String], before_its_name: impl Fn()) {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let id = format!(
        "{:08x}-0000-4000-8000-{:012x}",
        process::id(),
        now as u64 & 0xffff_ffff_ffff
    );
    let database = store.join(format!("conversations/{id}.db"));
    let brain = store.join(format!("brain/{id}"));
    fs::create_dir_all(database.parent().unwrap()).unwrap();
    fs::create_dir_all(&brain).unwrap();
    fs::write(&database, "").unwrap();
    before_its_name();
    say(&json!({"event": "init", "conversation_id": id, "init": {}}));

    let mut input = io::stdin().lock();
    let mut line = String::new();
    if input.read_line(&mut line).unwrap() == 0 {
        return;
    }
    let sent: Value = serde_json::from_str(&line).unwrap();
    assert_eq!(sent["event"], "user");
    let content = sent["message"]["content"].as_str().unwrap();
    fs::write(&database, content).unwrap();
    fs::write(brain.join("transcript"), content).unwrap();

    let request: Value = serde_json::from_str(content).unwrap();
    match request["message"].as_str().unwrap() {
        "hang" => {
            let mut started = Command::new(env::current_exe().unwrap())
                .arg("beat")
                .arg(home.join("control/beat"))
                .spawn()
                .unwrap();
            started.wait().unwrap();
        }
        "fail" => fail(&id, "the provider refused"),
        "vanish" => process::exit(3),
        _ => {
            let excluded = |name| fs::read_to_string(format!(".agents/{name}.json")).unwrap();
            let reply = json!({
                "id": id,
                "sent": request,
                "others": others(store, &id),
                "model": value(args, "--model"),
                "plugins": excluded("plugins"),
                "skills": excluded("skills"),
                "secrets": env::vars_os()
                    .filter_map(|(name, _)| name.into_string().ok())
                    .filter(|name| name.starts_with("EMOTIONA_") && name.ends_with("_SECRET"))
                    .collect::<Vec<_>>(),
            });
            result(&id, "SUCCESS", &reply.to_string(), "");
            while input.read_line(&mut line).unwrap() != 0 {}
        }
    }
}
