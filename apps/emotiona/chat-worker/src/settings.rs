//! The worker's settings, from the environment.

use sha2::{Digest as _, Sha256};
use std::{
    env,
    ffi::OsString,
    fs, io,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    path::{Path, PathBuf},
    time::Duration,
};

const PREFIX: &str = "EMOTIONA_CHAT_WORKER_";
const ADDRESS: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 43190);
/// The fastest model in the measurements.
const MODEL: &str = "gemini-4-hydrogen-low";
/// The service ends a message after 75 seconds. This leaves time to read the
/// allowance when one runs out of time.
const SECONDS: u64 = 55;
const MOST_SECONDS: u64 = 65;
const SECRET_CHARACTERS: usize = 32;

#[derive(Debug)]
pub struct Settings {
    pub address: SocketAddr,
    pub tailnet: Option<SocketAddr>,
    pub command: OsString,
    pub model: String,
    /// Whether to keep a program started ahead for the next message.
    pub spare: bool,
    pub limit: Duration,
    /// The worker's own folder.
    pub home: PathBuf,
    /// The account's home folder, which holds the command line's files.
    pub account: PathBuf,
}

/// Only its digest is kept, so nothing can print it.
#[derive(Clone, Debug)]
pub struct Secret(pub [u8; 32]);

impl Secret {
    pub fn of(text: &[u8]) -> Self {
        Self(Sha256::digest(text).into())
    }
}

fn text(name: &str) -> Result<Option<String>, String> {
    match env::var(format!("{PREFIX}{name}")) {
        Ok(value) => Ok(Some(value)),
        Err(env::VarError::NotPresent) => Ok(None),
        Err(env::VarError::NotUnicode(_)) => Err(format!("invalid {PREFIX}{name}: not text")),
    }
}

/// A setting that `read` takes, or its default when unset.
fn setting<T>(
    name: &str,
    default: T,
    expected: &str,
    read: impl Fn(&str) -> Option<T>,
) -> Result<T, String> {
    match text(name)? {
        None => Ok(default),
        Some(value) => {
            read(&value).ok_or_else(|| format!("invalid {PREFIX}{name}: expected {expected}"))
        }
    }
}

/// Tailscale's own address ranges.
fn on_tailnet(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(address) => {
            let [first, second, ..] = address.octets();
            first == 100 && second & 0b1100_0000 == 64
        }
        IpAddr::V6(address) => address.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0],
    }
}

impl Settings {
    pub fn read() -> Result<Self, String> {
        let account = env::home_dir().ok_or("this account has no home folder")?;
        let home = text("HOME")?.map_or_else(
            || {
                env::var_os("LOCALAPPDATA")
                    .map_or_else(|| account.join(".local/state"), PathBuf::from)
                    .join("emotiona-chat-worker")
            },
            PathBuf::from,
        );
        Ok(Self {
            address: setting(
                "ADDR",
                ADDRESS,
                "a local address such as 127.0.0.1:43190",
                |value| {
                    value
                        .parse()
                        .ok()
                        .filter(|address: &SocketAddr| address.ip().is_loopback())
                },
            )?,
            tailnet: setting(
                "TAILNET_ADDR",
                None,
                "this PC's tailnet address with a port",
                |value| {
                    let address: SocketAddr = value.parse().ok()?;
                    on_tailnet(address.ip()).then_some(Some(address))
                },
            )?,
            command: env::var_os(format!("{PREFIX}COMMAND")).unwrap_or_else(|| "agy".into()),
            model: text("MODEL")?.unwrap_or_else(|| MODEL.into()),
            spare: setting("WAY", true, "spare or cold", |value| match value {
                "spare" => Some(true),
                "cold" => Some(false),
                _ => None,
            })?,
            limit: setting(
                "SECONDS",
                Duration::from_secs(SECONDS),
                "a number of seconds from 1 to 65",
                |value| {
                    let seconds = value.parse().ok()?;
                    (1..=MOST_SECONDS)
                        .contains(&seconds)
                        .then(|| Duration::from_secs(seconds))
                },
            )?,
            home,
            account,
        })
    }

    /// The secret from the environment, or the one in the worker's folder, which
    /// the first start makes.
    pub fn secret(&self) -> Result<Secret, String> {
        let expected = |value: &str| {
            value.len() >= SECRET_CHARACTERS && value.bytes().all(|byte| byte.is_ascii_graphic())
        };
        if let Some(value) = text("SECRET")? {
            return if expected(&value) {
                Ok(Secret::of(value.as_bytes()))
            } else {
                Err(format!(
                    "invalid {PREFIX}SECRET: expected at least {SECRET_CHARACTERS} characters without spaces"
                ))
            };
        }
        let file = self.home.join("secret");
        let kept = match fs::read_to_string(&file) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => make_secret(&file),
            kept => kept,
        }
        .map_err(|error| format!("cannot keep a secret in {}: {error}", file.display()))?;
        if expected(kept.trim()) {
            Ok(Secret::of(kept.trim().as_bytes()))
        } else {
            Err(format!(
                "{} holds no secret; delete it to make one",
                file.display()
            ))
        }
    }
}

fn make_secret(file: &Path) -> io::Result<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|error| io::Error::other(error.to_string()))?;
    let secret: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    io::Write::write_all(&mut options.open(file)?, secret.as_bytes())?;
    Ok(secret)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_tailscales_addresses_are_on_the_tailnet() {
        for (address, expected) in [
            ("100.64.0.1", true),
            ("100.127.255.254", true),
            ("100.63.255.255", false),
            ("100.128.0.1", false),
            ("fd7a:115c:a1e0::1", true),
            ("fd7a:115c:a1e1::1", false),
            ("0.0.0.0", false),
        ] {
            assert_eq!(on_tailnet(address.parse().unwrap()), expected, "{address}");
        }
    }
}
