//! The unmodified Antigravity command line: one program for one message, and
//! the short calls around it.

use crate::settings::Settings;
use emotiona_contract::chat::{INSTRUCTIONS, REPLY_SCHEMA};
use process_wrap::tokio::{ChildWrapper, CommandWrap, KillOnDrop};
#[cfg(windows)]
use process_wrap::tokio::{CreationFlags, JobObject};
use serde_json::{Value, json};
use std::{
    fs, io,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt as _, AsyncReadExt as _, AsyncWriteExt as _, BufReader, Lines, Take},
    process::{ChildStdin, ChildStdout},
    time::{Instant, timeout},
};

/// The worker's own secret, and the service's, which it may share a terminal with.
const SECRETS: [&str; 2] = [
    "EMOTIONA_CHAT_WORKER_SECRET",
    "EMOTIONA_KEY_ENCRYPTION_SECRET",
];
const AGENT: &str = "studio-chat";
/// The versions this way of running was tried with.
const TESTED: [&str; 1] = ["1.6.4"];
/// How long a program may take to be ready for its message.
const START_TIME: Duration = Duration::from_secs(20);
/// How long the short calls may take.
const CALL_TIME: Duration = Duration::from_secs(15);
/// How long an answered program gets to stop by itself.
const STOP_TIME: Duration = Duration::from_secs(3);
/// How long a killed one gets to be gone.
const KILL_TIME: Duration = Duration::from_secs(5);
/// A program that waited longer may have lost its connection or sign-in.
const SPARE_LIFE: Duration = Duration::from_secs(30 * 60);
/// The most a program may print, all events together.
const OUTPUT_BYTES: u64 = 8 * 1024 * 1024;
/// Below this much of an allowance, a failed message means it is used up.
const NOTHING_LEFT: f64 = 0.005;

/// A command that ends with everything it starts, also when it is dropped. On
/// Windows it is one job.
fn wrapped(settings: &Settings, prepare: impl FnOnce(&mut tokio::process::Command)) -> CommandWrap {
    let mut command = CommandWrap::with_new(&settings.command, |command| {
        for secret in SECRETS {
            command.env_remove(secret);
        }
        command
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        prepare(command);
    });
    command.wrap(KillOnDrop);
    #[cfg(windows)]
    {
        /// `CREATE_NO_WINDOW`: no console appears, and Ctrl+C stays ours.
        const NO_WINDOW: u32 = 0x0800_0000;
        command.wrap(CreationFlags(NO_WINDOW)).wrap(JobObject);
    }
    #[cfg(unix)]
    command.wrap(process_wrap::tokio::ProcessGroup::leader());
    command
}

/// Ends what it holds when dropped, on every system.
#[derive(Debug)]
struct Running(Box<dyn ChildWrapper>);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.start_kill();
    }
}

/// Runs a short call and returns what it printed, if it succeeded.
async fn call(settings: &Settings, args: &[&str]) -> Option<String> {
    let mut child = Running(
        wrapped(settings, |command| {
            command.args(args);
        })
        .spawn()
        .ok()?,
    );
    let output = child.0.stdout().take()?;
    let mut text = String::new();
    timeout(CALL_TIME, async {
        output
            .take(OUTPUT_BYTES)
            .read_to_string(&mut text)
            .await
            .ok()?;
        child.0.wait().await.ok()?.success().then_some(())
    })
    .await
    .ok()??;
    Some(text)
}

/// Whether this version was never tried, or can't be read.
pub async fn is_untested(settings: &Settings) -> bool {
    let version = call(settings, &["--version"]).await.unwrap_or_default();
    let untested = !TESTED.contains(&version.trim());
    if untested {
        eprintln!(
            "chat worker: warning: command line version {:?} was not tested, only {}",
            version.trim(),
            TESTED.join(", ")
        );
    }
    untested
}

/// Whether the model's allowance is used up. It calls no model. An allowance
/// that can't be read counts as left.
pub async fn is_used_up(settings: &Settings) -> bool {
    call(settings, &["usage", "--json"])
        .await
        .and_then(|text| serde_json::from_str(&text).ok())
        .is_some_and(|usage: Value| used_up(&usage, &settings.model))
}

fn used_up(usage: &Value, model: &str) -> bool {
    let kind = if model.starts_with("gemini-") {
        "gemini-"
    } else {
        "3p-"
    };
    let groups = usage["command"]["data"]["groups"].as_array();
    groups
        .into_iter()
        .flatten()
        .flat_map(|group| group["buckets"].as_array().into_iter().flatten())
        .filter(|bucket| bucket["id"].as_str().is_some_and(|id| id.starts_with(kind)))
        // The command line may leave out a zero, as its other outputs do.
        .any(|bucket| bucket["remaining_fraction"].as_f64().unwrap_or(0.0) < NOTHING_LEFT)
}

/// Deletes a conversation the way the command line does.
pub async fn delete_conversation(settings: &Settings, id: &str) {
    call(settings, &["conversations", "clean", "--yes", id]).await;
}

/// The names in the account's own folders of one kind, plugins or skills.
fn installed(account: &Path, kind: &str) -> Vec<String> {
    let mut names: Vec<String> = [".gemini/config", ".agents"]
        .iter()
        .filter_map(|folder| fs::read_dir(account.join(folder).join(kind)).ok())
        .flatten()
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .collect();
    names.sort();
    names.dedup();
    names
}

/// Makes an empty folder to run in: its own Git repository, so no instructions
/// above it are read, with our agent and without the owner's plugins and skills.
async fn make_folder(settings: &Settings, folder: &Path) -> io::Result<()> {
    remove_folder(folder)?;
    let agents = folder.join(".agents");
    fs::create_dir_all(agents.join("agents"))?;
    fs::write(
        agents.join(format!("agents/{AGENT}.md")),
        format!(
            "---\n\
             name: {AGENT}\n\
             description: Turns one message about a slot game's math into one structured reply.\n\
             excludeDefaultComponents: true\n\
             tools: []\n\
             ---\n\
             {INSTRUCTIONS}\n\
             The reply format, as a JSON schema\n\n\
             {REPLY_SCHEMA}"
        ),
    )?;
    for kind in ["plugins", "skills"] {
        fs::write(
            agents.join(format!("{kind}.json")),
            json!({"exclude": installed(&settings.account, kind)}).to_string(),
        )?;
    }
    let made = tokio::process::Command::new("git")
        .args(["init", "--quiet", "--template="])
        .current_dir(folder)
        .stdin(Stdio::null())
        .status()
        .await?;
    if made.success() {
        Ok(())
    } else {
        Err(io::Error::other("git init failed"))
    }
}

pub fn remove_folder(folder: &Path) -> io::Result<()> {
    match fs::remove_dir_all(folder) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

/// One started program, which takes one message.
#[derive(Debug)]
pub struct Program {
    running: Running,
    input: Option<ChildStdin>,
    events: Lines<BufReader<Take<ChildStdout>>>,
    started: Instant,
    folder: PathBuf,
    /// The conversation it made, to delete afterwards.
    pub conversation: String,
}

impl Program {
    pub async fn start(settings: &Settings, folder: PathBuf) -> Result<Self, String> {
        make_folder(settings, &folder)
            .await
            .map_err(|error| format!("cannot prepare {}: {error}", folder.display()))?;
        let mut child = wrapped(settings, |command| {
            command
                .args(["--no-server", "--disable-slash-commands"])
                .args(["--agent", AGENT, "--model", &settings.model])
                // For this run only: never the owner's paid credits.
                .args(["--settings", r#"{"useG1Credits":false}"#])
                .args(["--input-format", "stream-json"])
                .args(["--output-format", "stream-json"])
                .arg("--log-file")
                .arg(folder.join("log"))
                .current_dir(&folder)
                .stdin(Stdio::piped());
        })
        .spawn()
        .map_err(|error| format!("cannot start the command line: {error}"))?;
        let input = child.stdin().take();
        let output = child
            .stdout()
            .take()
            .ok_or("the command line has no output")?;
        let mut program = Self {
            running: Running(child),
            input,
            events: BufReader::new(output.take(OUTPUT_BYTES)).lines(),
            started: Instant::now(),
            folder,
            conversation: String::new(),
        };
        let id: Result<String, String> = timeout(START_TIME, async {
            loop {
                let event = program.next_event().await?;
                if event["event"] == "init" {
                    return Ok(event["conversation_id"]
                        .as_str()
                        .unwrap_or_default()
                        .to_owned());
                }
            }
        })
        .await
        .map_err(|_| "the command line did not start in time")?;
        let id = id?;
        // It becomes part of a path that is deleted.
        if id.is_empty()
            || !id
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
        {
            return Err("the command line named no conversation".into());
        }
        program.conversation = id;
        Ok(program)
    }

    /// The next event. An error result is an error, in the program's own words.
    async fn next_event(&mut self) -> Result<Value, String> {
        while let Some(line) = self
            .events
            .next_line()
            .await
            .map_err(|error| error.to_string())?
        {
            let Ok(event) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let result = &event["result"];
            if event["event"] == "result" && result["status"] != "SUCCESS" {
                let error = result["error"].as_str().unwrap_or("no reason given");
                let line = error.lines().next().unwrap_or_default();
                return Err(line.chars().take(200).collect());
            }
            return Ok(event);
        }
        Err("the command line ended without a result".into())
    }

    /// Whether it can still take a message.
    pub fn is_fresh(&mut self) -> bool {
        self.started.elapsed() < SPARE_LIFE && matches!(self.running.0.try_wait(), Ok(None))
    }

    /// Sends the one message and returns the model's text as it came.
    pub async fn ask(&mut self, content: &str) -> Result<String, String> {
        let message = json!({"event": "user", "message": {"content": content}});
        let input = self.input.as_mut().ok_or("the command line has no input")?;
        let sent = async {
            input.write_all(format!("{message}\n").as_bytes()).await?;
            input.flush().await
        };
        sent.await
            .map_err(|error| format!("cannot send the message: {error}"))?;
        loop {
            let event = self.next_event().await?;
            if event["event"] == "result" {
                return event["result"]["response"]
                    .as_str()
                    .map(str::to_owned)
                    .ok_or_else(|| "the result has no response".into());
            }
        }
    }

    /// Ends it with everything it started, and removes its folder. An answered
    /// one may first stop by itself.
    pub async fn end(mut self, answered: bool) {
        self.input = None;
        if answered {
            let _ = timeout(STOP_TIME, self.running.0.wait()).await;
        }
        let _ = self.running.0.start_kill();
        let _ = timeout(KILL_TIME, self.running.0.wait()).await;
        if let Err(error) = remove_folder(&self.folder) {
            eprintln!(
                "chat worker: cannot remove {}: {error}",
                self.folder.display()
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_allowance_is_used_up_when_any_window_of_its_kind_is() {
        let usage = |weekly: Value, hours: Value, other: Value| {
            json!({"command": {"data": {"groups": [
                {"buckets": [
                    {"id": "gemini-weekly", "remaining_fraction": weekly},
                    {"id": "gemini-5h", "remaining_fraction": hours},
                ]},
                {"buckets": [{"id": "3p-weekly", "remaining_fraction": other}]},
            ]}}})
        };
        let model = "gemini-4-hydrogen-low";
        assert!(!used_up(&usage(json!(0.77), json!(0.01), json!(0)), model));
        assert!(used_up(&usage(json!(0.77), json!(0), json!(1)), model));
        assert!(used_up(&usage(json!(0.001), json!(1), json!(1)), model));
        assert!(used_up(
            &usage(json!(1), json!(1), json!(0)),
            "claude-model"
        ));
        let mut left_out = usage(json!(1), json!(1), json!(1));
        let buckets = &mut left_out["command"]["data"]["groups"][0]["buckets"];
        buckets[1]
            .as_object_mut()
            .unwrap()
            .remove("remaining_fraction");
        assert!(used_up(&left_out, model));
        assert!(!used_up(&json!({"status": "ERROR"}), model));
    }
}
