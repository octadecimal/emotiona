//! Answers one message after another, each with a program of its own.

use crate::{
    command_line::{self, Program},
    leftovers::Leftovers,
    settings::Settings,
};
use emotiona_contract::chat::{WorkerFailure, WorkerHealth};
use std::{
    io,
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::Relaxed},
    },
    time::Duration,
};
use tokio::{
    sync::{Mutex, mpsc, oneshot},
    time::{Instant, sleep, timeout_at},
};

/// How often an idle worker looks again at what is wrong.
const RECHECK: Duration = Duration::from_secs(5 * 60);

/// A message, and where its answer goes. Dropping the receiver cancels it.
#[derive(Debug)]
pub struct Job {
    pub content: String,
    pub end: Instant,
    pub answer: oneshot::Sender<Result<String, WorkerFailure>>,
}

/// What the worker knows about itself between messages.
#[derive(Debug, Default)]
pub struct Health {
    cannot_start: AtomicBool,
    used_up: AtomicBool,
    untested: AtomicBool,
}

impl Health {
    pub fn now(&self) -> WorkerHealth {
        if self.used_up.load(Relaxed) {
            WorkerHealth::OutOfQuota
        } else if self.cannot_start.load(Relaxed) {
            WorkerHealth::Failed
        } else if self.untested.load(Relaxed) {
            WorkerHealth::UntestedVersion
        } else {
            WorkerHealth::Ready
        }
    }
}

#[derive(Debug)]
pub struct Runner {
    settings: Arc<Settings>,
    leftovers: Leftovers,
    health: Arc<Health>,
    /// Started ahead for the next message.
    spare: Option<Program>,
    /// Which of the two folders the latest program runs in. Two are enough: one
    /// for a program that is ending and one for the next.
    second_folder: bool,
    /// Held by the one start in progress.
    starting: Arc<Mutex<()>>,
}

impl Runner {
    pub fn new(
        settings: Arc<Settings>,
        leftovers: Leftovers,
        health: Arc<Health>,
    ) -> io::Result<Self> {
        let runner = Self {
            settings,
            leftovers,
            health,
            spare: None,
            second_folder: false,
            starting: Arc::default(),
        };
        for second in [false, true] {
            command_line::remove_folder(&runner.folder(second))?;
        }
        Ok(runner)
    }

    fn folder(&self, second: bool) -> PathBuf {
        self.settings
            .home
            .join(if second { "run-2" } else { "run-1" })
    }

    /// Free once no start is in progress. One can outlast the runner.
    pub fn starting(&self) -> Arc<Mutex<()>> {
        self.starting.clone()
    }

    pub async fn run(mut self, mut jobs: mpsc::Receiver<Job>) {
        // Later, each start reads it again.
        if !self.settings.spare {
            self.check_version();
        }
        loop {
            if self.settings.spare && self.spare.is_none() {
                self.spare = self.start().await;
            }
            let job = tokio::select! {
                job = jobs.recv() => job,
                () = self.recheck() => continue,
            };
            let Some(job) = job else { return };
            if !job.answer.is_closed() {
                self.answer(job).await;
            }
        }
    }

    /// Ends when an idle worker should try again what failed.
    async fn recheck(&self) {
        loop {
            sleep(RECHECK).await;
            if self.health.used_up.load(Relaxed) {
                let used_up = command_line::is_used_up(&self.settings).await;
                self.health.used_up.store(used_up, Relaxed);
            }
            if self.settings.spare && self.spare.is_none() {
                return;
            }
        }
    }

    /// Reads the command line's version, which nothing waits for.
    fn check_version(&self) {
        let (settings, health) = (self.settings.clone(), self.health.clone());
        tokio::spawn(async move {
            let untested = command_line::is_untested(&settings).await;
            health.untested.store(untested, Relaxed);
        });
    }

    /// Starts a program and notes its conversation, so it can take a message.
    ///
    /// A program makes its conversation before it says which one, so a start is
    /// never dropped halfway. When this is dropped, the start goes on by itself
    /// until it can delete the conversation.
    async fn start(&mut self) -> Option<Program> {
        let starting = self.starting.clone().lock_owned().await;
        self.check_version();
        self.second_folder = !self.second_folder;
        let folder = self.folder(self.second_folder);
        let (settings, leftovers) = (self.settings.clone(), self.leftovers.clone());
        let (started, start) = oneshot::channel();
        tokio::spawn(async move {
            let _starting = starting;
            // Nothing may come between a program's name and its note.
            let noted = Program::start(&settings, folder).await.and_then(|program| {
                leftovers
                    .note(&program.conversation)
                    .map(|()| program)
                    .map_err(|error| format!("cannot note a conversation: {error}"))
            });
            if let Err(Ok(unwanted)) = started.send(noted) {
                discard(&leftovers, unwanted, false).await;
            }
        });
        let noted = start
            .await
            .unwrap_or_else(|_| Err("the start ended early".into()));
        self.health.cannot_start.store(noted.is_err(), Relaxed);
        noted
            .inspect_err(|problem| eprintln!("chat worker: {problem}"))
            .ok()
    }

    async fn answer(&mut self, mut job: Job) {
        let began = Instant::now();
        let mut used = None;
        // Dropping the work of a cancelled message leaves its program in `used`.
        let outcome = tokio::select! {
            outcome = timeout_at(job.end, self.work(&job.content, &mut used)) => outcome,
            () = job.answer.closed() => {
                eprintln!("chat worker: message ms={} result=cancelled", began.elapsed().as_millis());
                self.clean_up(used, false).await;
                return;
            }
        };
        let answered = matches!(outcome, Ok(Ok(_)));
        let result = match outcome {
            Ok(Ok(reply)) => {
                self.health.used_up.store(false, Relaxed);
                Ok(reply)
            }
            Ok(Err(problem)) => {
                eprintln!("chat worker: {problem}");
                Err(self.explain(WorkerFailure::Failed).await)
            }
            Err(_) => {
                // It must not go on while the allowance is read.
                if let Some(program) = used.take() {
                    discard(&self.leftovers, program, false).await;
                }
                Err(self.explain(WorkerFailure::Slow).await)
            }
        };
        eprintln!(
            "chat worker: message ms={} result={}",
            began.elapsed().as_millis(),
            result
                .as_ref()
                .map_or_else(|failure| format!("{failure:?}"), |_| "Reply".into()),
        );
        let _ = job.answer.send(result);
        self.clean_up(used, answered).await;
    }

    /// One message with a program of its own, which it leaves in `used`.
    async fn work(&mut self, content: &str, used: &mut Option<Program>) -> Result<String, String> {
        if self.spare.as_mut().is_some_and(|spare| !spare.is_fresh())
            && let Some(old) = self.spare.take()
        {
            discard(&self.leftovers, old, false).await;
        }
        let spare = self.spare.as_ref().map(|spare| spare.conversation.as_str());
        self.leftovers.clear(spare).await?;
        let program = match self.spare.take() {
            Some(spare) => spare,
            None => self.start().await.ok_or("no program for this message")?,
        };
        used.insert(program).ask(content).await
    }

    /// What a failed message means, once the allowance is read.
    async fn explain(&self, failure: WorkerFailure) -> WorkerFailure {
        let used_up = command_line::is_used_up(&self.settings).await;
        self.health.used_up.store(used_up, Relaxed);
        if used_up {
            WorkerFailure::OutOfQuota
        } else {
            failure
        }
    }

    /// Discards the used program while the next one starts.
    async fn clean_up(&mut self, used: Option<Program>, answered: bool) {
        let leftovers = self.leftovers.clone();
        let discarded = async {
            if let Some(program) = used {
                discard(&leftovers, program, answered).await;
            }
        };
        if self.settings.spare && self.spare.is_none() {
            ((), self.spare) = tokio::join!(discarded, self.start());
        } else {
            discarded.await;
        }
    }
}

/// Ends a program and deletes its conversation. What can't be deleted stays
/// noted, and the next message waits for it.
async fn discard(leftovers: &Leftovers, program: Program, answered: bool) {
    let id = program.conversation.clone();
    program.end(answered).await;
    if let Err(problem) = leftovers.delete(&id).await {
        eprintln!("chat worker: {problem}");
    }
}
