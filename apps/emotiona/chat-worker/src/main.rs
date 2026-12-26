//! The owner's subscription worker: it answers the Emotiona service's chat
//! messages with the unmodified Antigravity command line. See README.md.

mod command_line;
mod leftovers;
mod runner;
mod service;
mod settings;

use runner::{Health, Runner};
use service::Service;
use settings::Settings;
use std::{
    env,
    fs::{self, File},
    future::Future,
    io,
    net::SocketAddr,
    pin::Pin,
    process::ExitCode,
    sync::Arc,
    thread,
    time::Duration,
};
use tokio::{
    net::TcpListener,
    sync::{Semaphore, mpsc, oneshot},
    time::{sleep, timeout},
};

/// How often to try the tailnet address, which appears once Tailscale is up.
const TAILNET_RETRY: Duration = Duration::from_secs(10);
/// How long stopping may spend on deleting the last conversations.
const FAREWELL: Duration = Duration::from_secs(15);

type Signal = Pin<Box<dyn Future<Output = ()> + Send>>;

/// Resolves when the worker is asked to stop, also by closing its window.
fn stop_signal() -> io::Result<Signal> {
    #[cfg(windows)]
    {
        use tokio::signal::windows;
        let (mut interrupt, mut brk) = (windows::ctrl_c()?, windows::ctrl_break()?);
        let mut close = windows::ctrl_close()?;
        Ok(Box::pin(async move {
            tokio::select! {
                _ = interrupt.recv() => {}
                _ = brk.recv() => {}
                _ = close.recv() => {}
            }
        }))
    }
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut interrupt = signal(SignalKind::interrupt())?;
        let mut terminate = signal(SignalKind::terminate())?;
        Ok(Box::pin(async move {
            tokio::select! {
                _ = interrupt.recv() => {}
                _ = terminate.recv() => {}
            }
        }))
    }
}

/// Resolves when the input ends, which is how `start.mts` stops the worker, also
/// by ending itself. The thread stays behind, as reading can't be cancelled.
async fn input_ended() {
    let (ended, end) = oneshot::channel();
    thread::spawn(move || {
        let _ = io::copy(&mut io::stdin(), &mut io::sink());
        let _ = ended.send(());
    });
    let _ = end.await;
}

/// Keeps a second worker from sharing the folder until this one ends.
fn lock(settings: &Settings) -> Result<File, String> {
    let home = settings.home.display();
    let file = fs::create_dir_all(&settings.home)
        .and_then(|()| File::create(settings.home.join("lock")))
        .map_err(|error| format!("cannot use {home}: {error}"))?;
    file.try_lock()
        .map_err(|_| format!("a worker is already running with {home}"))?;
    Ok(file)
}

/// Puts the worker in a job that Windows ends with it, so everything it started
/// ends too, however the worker does. The system closes the handle.
#[cfg(windows)]
fn end_together() -> Result<(), String> {
    let mut limits = win32job::ExtendedLimitInfo::new();
    limits.limit_kill_on_job_close();
    let job = win32job::Job::create_with_limit_info(&limits).map_err(|error| error.to_string())?;
    job.assign_current_process()
        .map_err(|error| error.to_string())?;
    let _ = job.into_handle();
    Ok(())
}

async fn serve_tailnet(address: SocketAddr, router: axum::Router) {
    let mut told = false;
    loop {
        match TcpListener::bind(address).await {
            Ok(listener) => {
                eprintln!("chat worker: also listening on {address}");
                let _ = axum::serve(listener, router.clone()).await;
            }
            Err(error) if !told => {
                eprintln!("chat worker: waiting for {address}: {error}");
                told = true;
            }
            Err(_) => {}
        }
        sleep(TAILNET_RETRY).await;
    }
}

async fn run() -> Result<(), String> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let until_input_ends = args.first().is_some_and(|arg| arg == "--until-input-ends");
    if args.len() > usize::from(until_input_ends) {
        return Err("usage: emotiona-chat-worker [--until-input-ends]".into());
    }
    let settings = Arc::new(Settings::read()?);
    #[cfg(windows)]
    end_together()?;
    let stop = stop_signal().map_err(|error| error.to_string())?;
    let _lock = lock(&settings)?;
    let secret = settings.secret()?;
    let text = |error: io::Error| error.to_string();
    let listener = TcpListener::bind(settings.address)
        .await
        .map_err(|error| format!("cannot listen on {}: {error}", settings.address))?;
    let address = listener.local_addr().map_err(text)?;

    let leftovers = leftovers::Leftovers::new(settings.clone()).map_err(text)?;
    if let Err(problem) = leftovers.clear(None).await {
        eprintln!("chat worker: {problem}");
    }
    let health = Arc::new(Health::default());
    let runner = Runner::new(settings.clone(), leftovers.clone(), health.clone()).map_err(text)?;
    let starting = runner.starting();
    let (jobs, queue) = mpsc::channel(1);
    let router = service::router(Service {
        secret,
        model: settings.model.clone(),
        limit: settings.limit,
        health,
        jobs,
        slot: Semaphore::new(1),
    });
    eprintln!("chat worker: listening on {address}");
    if let Some(address) = settings.tailnet {
        tokio::spawn(serve_tailnet(address, router.clone()));
    }
    tokio::select! {
        served = axum::serve(listener, router) => served.map_err(text)?,
        () = runner.run(queue) => {}
        () = stop => {}
        () = input_ended(), if until_input_ends => {}
    }
    // The programs ended with the runner, but for one that is still starting.
    // Only their conversations are left.
    eprintln!("chat worker: stopping");
    let cleared = async {
        let _started = starting.lock().await;
        leftovers.clear(None).await
    };
    if !matches!(timeout(FAREWELL, cleared).await, Ok(Ok(()))) {
        eprintln!("chat worker: the next start deletes what is left");
    }
    Ok(())
}

#[tokio::main]
async fn main() -> ExitCode {
    match run().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(problem) => {
            eprintln!("chat worker: {problem}");
            ExitCode::FAILURE
        }
    }
}
