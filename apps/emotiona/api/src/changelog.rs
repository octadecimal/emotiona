//! The packaged release history becomes visible after VPS activation verifies it.

use crate::{ApiError, MAX_RESPONSE_BYTES, RETRY_AFTER_SECONDS};
use axum::{
    body::Bytes,
    extract::Request,
    http::{
        HeaderValue, StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE, VARY},
    },
    middleware::Next,
    response::{IntoResponse, Response},
    routing::{MethodRouter, get},
};
use serde::{Deserialize, Deserializer};
use std::{
    collections::HashSet,
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    sync::Arc,
};

pub(crate) const PATH: &str = "/api/changelog";

pub(crate) fn route<S: Clone + Send + Sync + 'static>(
    static_dir: Option<&Path>,
    release: &str,
) -> MethodRouter<S> {
    let deployment = static_dir
        .and_then(|dir| Deployment::at_startup(dir, release))
        .map(Arc::new);
    get(move || async move {
        let snapshot = match deployment {
            Some(deployment) => tokio::task::spawn_blocking(move || deployment.verified_history())
                .await
                .map_err(|_| ApiError::internal())?,
            None => None,
        }
        .ok_or_else(unavailable)?;
        Ok::<_, ApiError>(([(CONTENT_TYPE, "application/json")], snapshot).into_response())
    })
    .fallback(crate::get_only)
}

/// Applies to both responses from the handler and rejections from the guard.
pub(crate) async fn private_responses(request: Request, next: Next) -> Response {
    let is_changelog = request.uri().path() == PATH;
    let mut response = next.run(request).await;
    if is_changelog {
        let headers = response.headers_mut();
        headers.insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
        headers.insert(VARY, HeaderValue::from_static("Cookie"));
    }
    response
}

fn unavailable() -> ApiError {
    let mut error = ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "changelog_unavailable",
        "Verified release history is unavailable. Retry after a short wait.",
        None,
    );
    error.retry_after = Some(RETRY_AFTER_SECONDS);
    error
}

struct Deployment {
    current_web: PathBuf,
    release_web: PathBuf,
    marker_path: PathBuf,
    expected_marker: String,
    history: Bytes,
}

impl Deployment {
    fn at_startup(dir: &Path, release_sha: &str) -> Option<Self> {
        let current = dir.parent()?;
        if dir.file_name()? != "web" || current.file_name()? != "current" {
            return None;
        }
        let root = current.parent()?.canonicalize().ok()?;
        let current_web = root.join("current/web");
        let release_web = current_web.canonicalize().ok()?;
        let release_dir = release_web.parent()?;
        let release_id = release_dir.file_name()?.to_str()?;
        let (sha, artifact_id) = release_id.split_once('-')?;
        if !lower_hex(sha, 40)
            || sha != release_sha
            || artifact_id.is_empty()
            || artifact_id.len() > 20
            || !artifact_id.bytes().all(|byte| byte.is_ascii_digit())
            || release_web != root.join("releases").join(release_id).join("web")
        {
            return None;
        }
        let history = read_bounded(
            &release_web.join(".vite/release-history.json"),
            MAX_RESPONSE_BYTES,
        )?;
        if !serde_json::from_slice::<History>(&history)
            .ok()?
            .matches_release(release_sha)
        {
            return None;
        }
        Some(Self {
            current_web,
            marker_path: root.join("ready-release"),
            expected_marker: format!("{release_id}\n"),
            release_web,
            history: Bytes::from(history),
        })
    }

    fn verified_history(&self) -> Option<Bytes> {
        // The helper removes readiness before swapping current and republishes
        // it only after verification. Check both against the startup-pinned
        // artifact, since consecutive artifacts may share a commit SHA.
        let marker = read_bounded(&self.marker_path, self.expected_marker.len())?;
        (marker == self.expected_marker.as_bytes()
            && self.current_web.canonicalize().ok()? == self.release_web)
            .then(|| self.history.clone())
    }
}

fn read_bounded(path: &Path, limit: usize) -> Option<Vec<u8>> {
    if !fs::symlink_metadata(path).ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() <= limit).then_some(bytes)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct History<'a> {
    runtime_digest: &'a str,
    #[serde(borrow)]
    entries: Vec<Entry<'a>>,
}

impl History<'_> {
    fn matches_release(&self, release_sha: &str) -> bool {
        if !lower_hex(self.runtime_digest, 64)
            || self.entries.first().map(|entry| entry.sha) != Some(release_sha)
        {
            return false;
        }
        let mut previous_version = None;
        let mut seen_shas = HashSet::new();
        for entry in &self.entries {
            let Some(version) = version_parts(entry.version) else {
                return false;
            };
            if !lower_hex(entry.sha, 40)
                || !seen_shas.insert(entry.sha)
                || !valid_date(entry.date)
                || previous_version.is_some_and(|newer| version >= newer)
            {
                return false;
            }
            previous_version = Some(version);
        }
        true
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry<'a> {
    sha: &'a str,
    version: &'a str,
    date: &'a str,
    /// Display fields are checked by deserialization and served verbatim.
    #[serde(rename = "summary")]
    _summary: String,
    #[serde(default, rename = "pr", deserialize_with = "pr_number")]
    _pr: Option<u64>,
    #[serde(rename = "subjects")]
    _subjects: Vec<String>,
}

fn pr_number<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<u64>, D::Error> {
    let number = u64::deserialize(deserializer)?;
    if number == 0 {
        return Err(serde::de::Error::custom("a PR number must be positive"));
    }
    Ok(Some(number))
}

fn lower_hex(value: &str, length: usize) -> bool {
    value.len() == length
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || matches!(byte, b'a'..=b'f'))
}

fn version_parts(value: &str) -> Option<[u64; 3]> {
    let mut parts = value.split('.');
    let mut version = [0; 3];
    for number in &mut version {
        let part = parts.next()?;
        if !part.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        *number = part.parse().ok()?;
    }
    parts.next().is_none().then_some(version)
}

fn valid_date(value: &str) -> bool {
    let bytes = value.as_bytes();
    let [y1, y2, y3, y4, b'-', m1, m2, b'-', d1, d2] = bytes else {
        return false;
    };
    if ![y1, y2, y3, y4, m1, m2, d1, d2]
        .into_iter()
        .all(u8::is_ascii_digit)
    {
        return false;
    }
    let year: u16 = value[..4].parse().expect("four digits");
    let month: u8 = value[5..7].parse().expect("two digits");
    let day: u8 = value[8..].parse().expect("two digits");
    let last_day = match month {
        2 if year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400)) => {
            29
        }
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        _ => return false,
    };
    year != 0 && (1..=last_day).contains(&day)
}
