use emotiona_api::{
    Auth, AuthError, ChatConfig, Config, KeySecret, WorkerAccess, default_run_limit,
};
use emotiona_contract::compute::{ComputePool, MAX_COMPUTE_THREADS, default_compute_threads};
use std::{
    env,
    ffi::OsString,
    future::Future,
    io::{self, Read as _},
    net::{IpAddr, Ipv4Addr, SocketAddr},
    path::{Path, PathBuf},
    pin::Pin,
    process,
    sync::Arc,
    time::Duration,
};
use tokio::{net::TcpListener, sync::Semaphore};

/// Used when `EMOTIONA_ADDR` is unset. On the shared server each instance sets
/// its own: production 127.0.0.1:8080 and dev 127.0.0.1:8090.
const DEFAULT_ADDR: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 8080);
const DEFAULT_RELEASE: &str = "dev";
/// Encrypts members' OpenRouter keys. Its value is never logged.
const KEY_SECRET: &str = "EMOTIONA_KEY_ENCRYPTION_SECRET";
const USAGE: &str = "usage: emotiona-api [create-root <username> | create-member <username>]\n\
  With no arguments, serves Studio and the API.\n\
  create-root and create-member read the new account's password from stdin.\n\
  Both need EMOTIONA_DATA_DIR.";
/// The longest password, plus room for a trailing `\r\n` and one byte to detect excess.
const MAX_PASSWORD_INPUT: u64 = 1024 + 3;
/// How long a stop request waits for in-flight work before the process gives up.
const DEFAULT_DRAIN_SECONDS: u32 = 10;

fn invalid(name: &str, reason: impl std::fmt::Display) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidInput,
        format!("invalid {name}: {reason}"),
    )
}

fn configured_address(value: Result<String, env::VarError>) -> io::Result<SocketAddr> {
    match value {
        Ok(address) => address
            .parse()
            .map_err(|error| invalid("EMOTIONA_ADDR", error)),
        Err(env::VarError::NotPresent) => Ok(DEFAULT_ADDR),
        Err(error) => Err(invalid("EMOTIONA_ADDR", error)),
    }
}

fn configured_static_dir(value: Option<OsString>) -> io::Result<Option<PathBuf>> {
    const NAME: &str = "EMOTIONA_STATIC_DIR";
    let Some(value) = value else {
        return Ok(None);
    };
    let path = PathBuf::from(value);
    if !path.is_dir() {
        return Err(invalid(
            NAME,
            format!("{} is not a directory", path.display()),
        ));
    }
    if !path.join("index.html").is_file() {
        return Err(invalid(
            NAME,
            format!("{} does not contain index.html", path.display()),
        ));
    }
    // The manifest and the sign-in entry say what a signed-out visitor may fetch.
    emotiona_api::check_static_dir(&path)?;
    Ok(Some(path))
}

/// Refuses a data dir and a static dir that contain one another, or are the
/// same directory: the account database must never be served as a file.
fn check_disjoint(data_dir: &Path, static_dir: Option<&Path>) -> io::Result<()> {
    let Some(static_dir) = static_dir else {
        return Ok(());
    };
    let data = data_dir
        .canonicalize()
        .map_err(|error| invalid("EMOTIONA_DATA_DIR", error))?;
    let files = static_dir
        .canonicalize()
        .map_err(|error| invalid("EMOTIONA_STATIC_DIR", error))?;
    if data.starts_with(&files) || files.starts_with(&data) {
        return Err(invalid("EMOTIONA_DATA_DIR", "overlaps EMOTIONA_STATIC_DIR"));
    }
    Ok(())
}

fn configured_data_dir(value: Option<OsString>) -> io::Result<PathBuf> {
    const NAME: &str = "EMOTIONA_DATA_DIR";
    let Some(value) = value else {
        return Err(invalid(NAME, "value is required"));
    };
    let path = PathBuf::from(value);
    if !path.is_dir() {
        return Err(invalid(
            NAME,
            format!("{} is not an existing directory", path.display()),
        ));
    }
    Ok(path)
}

fn configured_release(value: Result<String, env::VarError>) -> io::Result<String> {
    match value {
        Ok(release) if release.is_empty() => Err(invalid("EMOTIONA_RELEASE", "value is empty")),
        Ok(release) => Ok(release),
        Err(env::VarError::NotPresent) => Ok(DEFAULT_RELEASE.into()),
        Err(error) => Err(invalid("EMOTIONA_RELEASE", error)),
    }
}

fn positive_integer(
    name: &str,
    value: Result<String, env::VarError>,
    default: u32,
) -> io::Result<u32> {
    match value {
        Ok(number) => match number.parse::<u32>() {
            Ok(0) => Err(invalid(name, "value must be greater than zero")),
            Ok(number) => Ok(number),
            Err(error) => Err(invalid(name, error)),
        },
        Err(env::VarError::NotPresent) => Ok(default),
        Err(error) => Err(invalid(name, error)),
    }
}

fn configured_max_runs(value: Result<String, env::VarError>, default: u32) -> io::Result<u32> {
    positive_integer("EMOTIONA_MAX_RUNS", value, default)
}

fn configured_compute_threads(
    value: Result<String, env::VarError>,
    default: usize,
) -> io::Result<usize> {
    const NAME: &str = "EMOTIONA_COMPUTE_THREADS";
    match value {
        Ok(number) => match number.parse::<usize>() {
            Ok(threads @ 1..=MAX_COMPUTE_THREADS) => Ok(threads),
            Ok(_) => Err(invalid(
                NAME,
                format!("value must be between 1 and {MAX_COMPUTE_THREADS}"),
            )),
            Err(error) => Err(invalid(NAME, error)),
        },
        Err(env::VarError::NotPresent) => Ok(default),
        Err(error) => Err(invalid(NAME, error)),
    }
}

fn configured_drain(value: Result<String, env::VarError>) -> io::Result<Duration> {
    positive_integer("EMOTIONA_DRAIN_SECONDS", value, DEFAULT_DRAIN_SECONDS)
        .map(|seconds| Duration::from_secs(seconds.into()))
}

/// The chat's two test settings. `EMOTIONA_CHAT_ACCESS=everyone` offers it to
/// every account, and `EMOTIONA_CHAT_SOURCE=recorded` answers from recorded
/// replies. Both are for tests and local previews: the service starts with
/// neither a configured release nor a public listener.
fn configured_chat(
    access: Option<OsString>,
    source: Option<OsString>,
    release_configured: bool,
    address: SocketAddr,
) -> io::Result<ChatConfig> {
    let setting = |name, value: Option<OsString>, expected: &str| match value {
        None => Ok(false),
        Some(value) if value == expected && !release_configured && address.ip().is_loopback() => {
            Ok(true)
        }
        Some(_) => Err(invalid(
            name,
            format!("expected {expected}, on a loopback listener with no EMOTIONA_RELEASE"),
        )),
    };
    let mut chat = ChatConfig::default();
    chat.open_to_members = setting("EMOTIONA_CHAT_ACCESS", access, "everyone")?;
    chat.recorded = setting("EMOTIONA_CHAT_SOURCE", source, "recorded")?;
    Ok(chat)
}

/// `EMOTIONA_OPENROUTER_ORIGIN` puts a stand-in in OpenRouter's place, for tests
/// and local previews. It is a local address, and is refused as the chat's test
/// settings are.
fn configured_stand_in(
    value: Option<OsString>,
    release_configured: bool,
    address: SocketAddr,
) -> io::Result<Option<String>> {
    let Some(value) = value else {
        return Ok(None);
    };
    let local = |origin: &&str| {
        let authority = origin.strip_prefix("http://");
        authority.is_some_and(|authority| match authority.strip_prefix("localhost:") {
            Some(port) => port.parse::<u16>().is_ok(),
            None => authority
                .parse::<SocketAddr>()
                .is_ok_and(|address| address.ip().is_loopback()),
        })
    };
    value
        .to_str()
        .filter(local)
        .filter(|_| !release_configured && address.ip().is_loopback())
        .map(|origin| Some(origin.to_owned()))
        .ok_or_else(|| {
            invalid(
                "EMOTIONA_OPENROUTER_ORIGIN",
                "expected an address such as http://127.0.0.1:9000, on a loopback listener with \
                 no EMOTIONA_RELEASE",
            )
        })
}

/// The owner's subscription worker: both settings, or neither.
fn configured_worker(
    url: Option<OsString>,
    secret: Option<OsString>,
) -> Result<Option<WorkerAccess>, String> {
    if url.is_none() && secret.is_none() {
        return Ok(None);
    }
    let text = |value: Option<OsString>| value.and_then(|value| value.into_string().ok());
    WorkerAccess::parse(
        &text(url).unwrap_or_default(),
        &text(secret).unwrap_or_default(),
    )
    .map(Some)
}

type Signal = Pin<Box<dyn Future<Output = ()> + Send>>;

/// Resolves on SIGTERM or Ctrl-C (Ctrl-C only where there is no SIGTERM).
/// Handlers are installed before this returns, so no early signal is lost.
fn shutdown_signal() -> io::Result<Signal> {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut terminate = signal(SignalKind::terminate())?;
        let mut interrupt = signal(SignalKind::interrupt())?;
        Ok(Box::pin(async move {
            tokio::select! {
                _ = terminate.recv() => {}
                _ = interrupt.recv() => {}
            }
        }))
    }
    #[cfg(not(unix))]
    {
        Ok(Box::pin(async {
            let _ = tokio::signal::ctrl_c().await;
        }))
    }
}

/// Serves until a stop signal, then drains. Returns whether the drain finished in time.
async fn run() -> io::Result<bool> {
    let address = configured_address(env::var("EMOTIONA_ADDR"))?;
    let static_dir = configured_static_dir(env::var_os("EMOTIONA_STATIC_DIR"))?;
    let data_dir = configured_data_dir(env::var_os("EMOTIONA_DATA_DIR"))?;
    check_disjoint(&data_dir, static_dir.as_deref())?;
    let release = configured_release(env::var("EMOTIONA_RELEASE"))?;
    let max_runs = configured_max_runs(env::var("EMOTIONA_MAX_RUNS"), default_run_limit())?;
    let compute_threads = configured_compute_threads(
        env::var("EMOTIONA_COMPUTE_THREADS"),
        default_compute_threads(),
    )?;
    let compute_pool = ComputePool::new(compute_threads)
        .map_err(|error| invalid("EMOTIONA_COMPUTE_THREADS", error))?;
    let drain = configured_drain(env::var("EMOTIONA_DRAIN_SECONDS"))?;
    let generation_stub = match env::var("EMOTIONA_GENERATION_DRIVER") {
        Ok(driver) if driver == "seed-stub-v1" && address.ip().is_loopback() => true,
        Err(env::VarError::NotPresent) => false,
        _ => {
            return Err(invalid(
                "EMOTIONA_GENERATION_DRIVER",
                "expected seed-stub-v1 on a loopback listener",
            ));
        }
    };

    let release_configured = env::var_os("EMOTIONA_RELEASE").is_some();
    let mut chat = configured_chat(
        env::var_os("EMOTIONA_CHAT_ACCESS"),
        env::var_os("EMOTIONA_CHAT_SOURCE"),
        release_configured,
        address,
    )?;
    chat.openrouter_stand_in = configured_stand_in(
        env::var_os("EMOTIONA_OPENROUTER_ORIGIN"),
        release_configured,
        address,
    )?;
    let key_secret = env::var_os(KEY_SECRET);
    chat.key_secret = key_secret
        .as_ref()
        .and_then(|secret| KeySecret::parse(secret.to_str()?));
    // Never a reason to stop: everything but the worker works.
    chat.worker = configured_worker(
        env::var_os("EMOTIONA_CHAT_WORKER_URL"),
        env::var_os("EMOTIONA_CHAT_WORKER_SECRET"),
    )
    .unwrap_or_else(|problem| {
        eprintln!("{problem}, so the subscription worker is off");
        None
    });

    let auth = Auth::open(&data_dir).map_err(io::Error::other)?;
    let run_limit = Arc::new(Semaphore::new(max_runs as usize));
    let listener = TcpListener::bind(address).await?;
    let signal = shutdown_signal()?;
    eprintln!(
        "Emotiona API listening on {} (release {release}, static dir {}, data dir {}, run limit {max_runs}, compute threads {compute_threads})",
        listener.local_addr()?,
        static_dir
            .as_deref()
            .map_or_else(|| "none".into(), |dir| dir.display().to_string()),
        data_dir.display(),
    );
    // Never a reason to stop: everything but connecting OpenRouter works.
    if key_secret.is_some() && chat.key_secret.is_none() {
        eprintln!("{KEY_SECRET} is not 64 lowercase hex digits, so connecting OpenRouter is off");
    }
    let mut config = Config::new(auth);
    config.static_dir = static_dir;
    config.release = release;
    config.run_limit = run_limit;
    config.generation_stub = generation_stub;
    config.compute_pool = Some(Arc::new(compute_pool));
    config.chat = chat;
    emotiona_api::serve(listener, config, signal, drain).await
}

#[derive(Debug, PartialEq, Eq)]
enum Command {
    Serve,
    CreateRoot(String),
    CreateMember(String),
}

/// `None` means the arguments are not a command; the caller prints the usage.
fn parse_command(args: &[OsString]) -> Option<Command> {
    let args: Vec<&str> = args.iter().map(|arg| arg.to_str()).collect::<Option<_>>()?;
    match args.as_slice() {
        [] => Some(Command::Serve),
        ["create-root", name] => Some(Command::CreateRoot((*name).into())),
        ["create-member", name] => Some(Command::CreateMember((*name).into())),
        _ => None,
    }
}

/// The password from `input`: everything up to the end, minus one trailing
/// `\n` and then one trailing `\r`.
fn read_password(input: impl io::Read) -> Result<String, String> {
    let mut bytes = Vec::new();
    input
        .take(MAX_PASSWORD_INPUT)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("cannot read the password: {error}"))?;
    if bytes.last() == Some(&b'\n') {
        bytes.pop();
    }
    if bytes.last() == Some(&b'\r') {
        bytes.pop();
    }
    String::from_utf8(bytes).map_err(|_| "password must be valid UTF-8".into())
}

/// Creates one account and returns the line to report.
fn create_account(root: bool, username: &str, input: impl io::Read) -> Result<String, String> {
    let data_dir =
        configured_data_dir(env::var_os("EMOTIONA_DATA_DIR")).map_err(|error| error.to_string())?;
    let auth = Auth::open(&data_dir).map_err(|error| error.to_string())?;
    let password = read_password(input)?;
    let (role, created) = if root {
        ("root", auth.create_root(username, &password))
    } else {
        ("member", auth.create_member(username, &password))
    };
    let name = username.to_ascii_lowercase();
    match created {
        Ok(()) => Ok(format!("created {role} account {name}")),
        Err(AuthError::UsernameTaken) => Err(format!("account {name} already exists")),
        Err(error) => Err(error.to_string()),
    }
}

fn main() {
    let args: Vec<OsString> = env::args_os().skip(1).collect();
    let Some(command) = parse_command(&args) else {
        eprintln!("{USAGE}");
        process::exit(2);
    };
    let (root, username) = match command {
        Command::Serve => process::exit(serve()),
        Command::CreateRoot(username) => (true, username),
        Command::CreateMember(username) => (false, username),
    };
    match create_account(root, &username, io::stdin()) {
        Ok(message) => eprintln!("{message}"),
        Err(message) => {
            eprintln!("error: {message}");
            process::exit(1);
        }
    }
}

/// Runs the service and returns the process exit code.
fn serve() -> i32 {
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("error: {error}");
            return 1;
        }
    };
    let code = match runtime.block_on(run()) {
        Ok(true) => {
            eprintln!("drained");
            0
        }
        Ok(false) => {
            eprintln!("drain timed out");
            1
        }
        Err(error) => {
            eprintln!("error: {error}");
            1
        }
    };
    // Dropping the runtime would wait for blocking runs; leave them behind instead.
    runtime.shutdown_background();
    code
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsString;

    #[test]
    fn accepts_socket_addresses_and_rejects_invalid_overrides() {
        assert_eq!(
            configured_address(Err(env::VarError::NotPresent))
                .unwrap()
                .to_string(),
            "127.0.0.1:8080"
        );
        assert_eq!(
            configured_address(Ok("[::1]:8081".into()))
                .unwrap()
                .to_string(),
            "[::1]:8081"
        );
        for address in ["", "localhost:8080", "127.0.0.1", "127.0.0.1:65536"] {
            assert_eq!(
                configured_address(Ok(address.into())).unwrap_err().kind(),
                io::ErrorKind::InvalidInput
            );
        }
    }

    fn invalid(error: io::Error, name: &str) {
        assert_eq!(error.kind(), io::ErrorKind::InvalidInput);
        assert!(
            error.to_string().starts_with(&format!("invalid {name}: ")),
            "{error}"
        );
    }

    /// A Vite build that has its public entries.
    fn write_build(path: &Path) {
        std::fs::create_dir_all(path.join(".vite")).unwrap();
        std::fs::write(path.join("index.html"), "<html>").unwrap();
        std::fs::write(path.join("sign-in.html"), "<html>sign in").unwrap();
        std::fs::write(path.join("verify.html"), "<html>verify").unwrap();
        std::fs::write(path.join("connect.html"), "<html>connect").unwrap();
        std::fs::write(
            path.join(".vite/manifest.json"),
            r#"{"sign-in.html": {"file": "assets/sign-in.js", "isEntry": true}, "verify.html": {"file": "assets/verify.js", "isEntry": true}, "connect.html": {"file": "assets/connect.js", "isEntry": true}}"#,
        )
        .unwrap();
    }

    #[test]
    fn static_dir_is_optional_and_must_hold_a_build_with_a_sign_in_entry() {
        assert_eq!(configured_static_dir(None).unwrap(), None);

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_path_buf();
        invalid(
            configured_static_dir(Some(path.clone().into())).unwrap_err(),
            "EMOTIONA_STATIC_DIR",
        );
        std::fs::write(path.join("index.html"), "<html>").unwrap();
        // An index alone is not enough: the manifest names the sign-in files.
        invalid(
            configured_static_dir(Some(path.clone().into())).unwrap_err(),
            "EMOTIONA_STATIC_DIR",
        );
        write_build(&path);
        assert_eq!(
            configured_static_dir(Some(path.clone().into())).unwrap(),
            Some(path.clone())
        );

        for value in [
            OsString::new(),
            path.join("missing").into(),
            path.join("index.html").into(),
        ] {
            invalid(
                configured_static_dir(Some(value)).unwrap_err(),
                "EMOTIONA_STATIC_DIR",
            );
        }

        std::fs::write(path.join(".vite/manifest.json"), "{}").unwrap();
        invalid(
            configured_static_dir(Some(path.into())).unwrap_err(),
            "EMOTIONA_STATIC_DIR",
        );
    }

    #[test]
    fn data_and_static_dirs_must_not_overlap() {
        let root = tempfile::tempdir().unwrap();
        let (data, files) = (root.path().join("data"), root.path().join("site"));
        std::fs::create_dir_all(&data).unwrap();
        std::fs::create_dir_all(&files).unwrap();
        check_disjoint(&data, Some(&files)).unwrap();
        check_disjoint(&data, None).unwrap();

        let inside_static = files.join("data");
        let inside_data = data.join("site");
        std::fs::create_dir_all(&inside_static).unwrap();
        std::fs::create_dir_all(&inside_data).unwrap();
        for (data, files) in [
            (&inside_static, &files),
            (&data, &inside_data),
            (&data, &data),
            (&files, &files),
            // A spelling that leads back to the same place.
            (&data, &data.join("..").join("data")),
        ] {
            invalid(
                check_disjoint(data, Some(files)).unwrap_err(),
                "EMOTIONA_DATA_DIR",
            );
            assert!(
                check_disjoint(data, Some(files))
                    .unwrap_err()
                    .to_string()
                    .ends_with("overlaps EMOTIONA_STATIC_DIR")
            );
        }
        // Names that merely share a prefix do not overlap.
        let sibling = root.path().join("data-two");
        std::fs::create_dir_all(&sibling).unwrap();
        check_disjoint(&sibling, Some(&data)).unwrap();
    }

    #[test]
    fn release_defaults_to_dev_and_rejects_empty_or_non_utf8_values() {
        assert_eq!(
            configured_release(Err(env::VarError::NotPresent)).unwrap(),
            "dev"
        );
        assert_eq!(
            configured_release(Ok("2026-12-14 abc123".into())).unwrap(),
            "2026-12-14 abc123"
        );
        invalid(
            configured_release(Ok(String::new())).unwrap_err(),
            "EMOTIONA_RELEASE",
        );
        invalid(
            configured_release(Err(env::VarError::NotUnicode(OsString::new()))).unwrap_err(),
            "EMOTIONA_RELEASE",
        );
    }

    #[test]
    fn run_limit_is_a_positive_integer_with_a_core_based_default() {
        assert_eq!(
            configured_max_runs(Err(env::VarError::NotPresent), 3).unwrap(),
            3
        );
        assert_eq!(configured_max_runs(Ok("5".into()), 3).unwrap(), 5);
        for value in ["0", "", "-1", "two", "1.5", " 2", "4294967296"] {
            invalid(
                configured_max_runs(Ok(value.into()), 3).unwrap_err(),
                "EMOTIONA_MAX_RUNS",
            );
        }
        invalid(
            configured_max_runs(Err(env::VarError::NotUnicode(OsString::new())), 3).unwrap_err(),
            "EMOTIONA_MAX_RUNS",
        );
    }

    #[test]
    fn compute_threads_stay_within_the_pool_bounds_and_default_by_core_count() {
        assert_eq!(
            configured_compute_threads(Err(env::VarError::NotPresent), 2).unwrap(),
            2
        );
        for threads in [1, 2, 16, 64] {
            assert_eq!(
                configured_compute_threads(Ok(threads.to_string()), 2).unwrap(),
                threads
            );
        }
        for value in [
            "0",
            "65",
            "",
            "-1",
            "two",
            "1.5",
            " 2",
            "2 ",
            "18446744073709551616",
        ] {
            invalid(
                configured_compute_threads(Ok(value.into()), 2).unwrap_err(),
                "EMOTIONA_COMPUTE_THREADS",
            );
        }
        invalid(
            configured_compute_threads(Err(env::VarError::NotUnicode(OsString::new())), 2)
                .unwrap_err(),
            "EMOTIONA_COMPUTE_THREADS",
        );
    }

    #[test]
    fn drain_time_is_a_positive_number_of_seconds() {
        assert_eq!(
            configured_drain(Err(env::VarError::NotPresent)).unwrap(),
            Duration::from_secs(DEFAULT_DRAIN_SECONDS.into())
        );
        assert_eq!(
            configured_drain(Ok("45".into())).unwrap(),
            Duration::from_secs(45)
        );
        for value in ["0", "", "-1", "soon", "1s"] {
            invalid(
                configured_drain(Ok(value.into())).unwrap_err(),
                "EMOTIONA_DRAIN_SECONDS",
            );
        }
    }

    #[test]
    fn chat_settings_open_it_for_tests_and_local_previews_only() {
        let local: SocketAddr = "127.0.0.1:8080".parse().unwrap();
        let public: SocketAddr = "0.0.0.0:8080".parse().unwrap();
        let chat = configured_chat(None, None, true, public).unwrap();
        assert!(!chat.open_to_members && !chat.recorded);
        let chat = configured_chat(
            Some("everyone".into()),
            Some("recorded".into()),
            false,
            local,
        )
        .unwrap();
        assert!(chat.open_to_members && chat.recorded);

        for (name, access, source) in [
            ("EMOTIONA_CHAT_ACCESS", Some("everyone"), None),
            ("EMOTIONA_CHAT_SOURCE", None, Some("recorded")),
        ] {
            let access = access.map(OsString::from);
            let source = source.map(OsString::from);
            for (release, address) in [(true, local), (false, public)] {
                invalid(
                    configured_chat(access.clone(), source.clone(), release, address).unwrap_err(),
                    name,
                );
            }
        }
        for (name, access, source) in [
            ("EMOTIONA_CHAT_ACCESS", Some(""), None),
            ("EMOTIONA_CHAT_ACCESS", Some("root"), None),
            ("EMOTIONA_CHAT_SOURCE", None, Some("openrouter")),
        ] {
            invalid(
                configured_chat(
                    access.map(OsString::from),
                    source.map(OsString::from),
                    false,
                    local,
                )
                .unwrap_err(),
                name,
            );
        }
    }

    #[test]
    fn the_worker_needs_both_its_settings() {
        let url = || Some(OsString::from("http://127.0.0.1:43190"));
        let secret = || Some(OsString::from("0123456789abcdef0123456789abcdef"));
        assert!(configured_worker(None, None).unwrap().is_none());
        assert!(configured_worker(url(), secret()).unwrap().is_some());
        for (url, secret, name) in [
            (url(), None, "EMOTIONA_CHAT_WORKER_SECRET"),
            (None, secret(), "EMOTIONA_CHAT_WORKER_URL"),
        ] {
            assert!(configured_worker(url, secret).unwrap_err().contains(name));
        }
    }

    #[test]
    fn data_dir_is_required_and_must_be_a_directory() {
        invalid(configured_data_dir(None).unwrap_err(), "EMOTIONA_DATA_DIR");

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_path_buf();
        assert_eq!(
            configured_data_dir(Some(path.clone().into())).unwrap(),
            path
        );
        std::fs::write(path.join("file"), "x").unwrap();
        for value in [
            OsString::new(),
            path.join("missing").into(),
            path.join("file").into(),
        ] {
            invalid(
                configured_data_dir(Some(value)).unwrap_err(),
                "EMOTIONA_DATA_DIR",
            );
        }
    }
}
