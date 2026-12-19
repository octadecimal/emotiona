//! What a signed-out visitor may fetch from the built Studio.
//!
//! Vite writes `.vite/manifest.json` next to the build. Its `sign-in.html` and
//! `verify.html` entries name the public scripts, and the entries they import
//! name the shared chunks. Those files, with their CSS and assets, are the
//! public set. Every other file belongs to Studio and needs a session.

use axum::body::Bytes;
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet},
    fs, io,
    path::Path,
};

const MANIFEST_PATH: &str = ".vite/manifest.json";
const SIGN_IN_ENTRY: &str = "sign-in.html";
const VERIFY_ENTRY: &str = "verify.html";

#[derive(Debug, Deserialize)]
struct Entry {
    file: String,
    #[serde(default, rename = "isEntry")]
    is_entry: bool,
    #[serde(default)]
    imports: Vec<String>,
    #[serde(default)]
    css: Vec<String>,
    #[serde(default)]
    assets: Vec<String>,
}

/// The public pages (`sign-in.html`, `verify.html`) and the paths that are
/// served without a session.
#[derive(Debug)]
pub(crate) struct Site {
    sign_in: Bytes,
    verify: Bytes,
    public: HashSet<String>,
}

fn invalid(reason: impl std::fmt::Display) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidInput,
        format!("invalid EMOTIONA_STATIC_DIR: {reason}"),
    )
}

impl Site {
    /// Reads the manifest, sign-in page, and offline verifier page from `dir`.
    ///
    /// The public set is the `sign-in.html` and `verify.html` entries' `file`,
    /// `css` and `assets`, plus the same fields of every chunk in their static
    /// `imports` closures. Dynamic imports are left out: a chunk loaded only on
    /// demand is not needed to show a public page, and listing it could expose
    /// code that the public page does not run.
    pub(crate) fn load(dir: &Path) -> io::Result<Self> {
        let manifest_path = dir.join(MANIFEST_PATH);
        let text = fs::read_to_string(&manifest_path).map_err(|error| {
            invalid(format_args!(
                "{} cannot be read ({error}); build Studio with a Vite manifest",
                manifest_path.display()
            ))
        })?;
        let manifest: HashMap<String, Entry> = serde_json::from_str(&text).map_err(|error| {
            invalid(format_args!(
                "{} is not a Vite manifest: {error}",
                manifest_path.display()
            ))
        })?;
        let sign_in_entry = manifest
            .get(SIGN_IN_ENTRY)
            .filter(|entry| entry.is_entry)
            .ok_or_else(|| {
                invalid(format_args!(
                    "{} has no {SIGN_IN_ENTRY} entry",
                    manifest_path.display()
                ))
            })?;
        let verify_entry = manifest
            .get(VERIFY_ENTRY)
            .filter(|entry| entry.is_entry)
            .ok_or_else(|| {
                invalid(format_args!(
                    "{} has no {VERIFY_ENTRY} entry",
                    manifest_path.display()
                ))
            })?;

        let mut public = HashSet::new();
        let mut visited = HashSet::new();
        let mut pending = vec![sign_in_entry, verify_entry];
        while let Some(entry) = pending.pop() {
            let files = std::iter::once(&entry.file)
                .chain(&entry.css)
                .chain(&entry.assets);
            public.extend(files.map(|file| format!("/{}", file.trim_start_matches('/'))));
            for import in &entry.imports {
                if !visited.insert(import.as_str()) {
                    continue;
                }
                let chunk = manifest.get(import).ok_or_else(|| {
                    invalid(format_args!(
                        "the manifest imports {import}, which it does not define"
                    ))
                })?;
                pending.push(chunk);
            }
        }

        let sign_in_path = dir.join(SIGN_IN_ENTRY);
        let sign_in = fs::read(&sign_in_path).map_err(|error| {
            invalid(format_args!(
                "{} cannot be read: {error}",
                sign_in_path.display()
            ))
        })?;
        let verify_path = dir.join(VERIFY_ENTRY);
        let verify = fs::read(&verify_path).map_err(|error| {
            invalid(format_args!(
                "{} cannot be read: {error}",
                verify_path.display()
            ))
        })?;
        Ok(Self {
            sign_in: sign_in.into(),
            verify: verify.into(),
            public,
        })
    }

    /// The bytes of `sign-in.html`.
    pub(crate) fn sign_in_page(&self) -> &Bytes {
        &self.sign_in
    }

    /// The bytes of `verify.html`.
    pub(crate) fn verify_page(&self) -> &Bytes {
        &self.verify
    }

    /// Whether `normalized` (formatted as `/a/b`) names the public `/verify` page.
    pub(crate) fn is_verify_page(normalized: &str) -> bool {
        matches!(normalized, "/verify" | "/verify.html")
    }

    /// Whether `path`, normalized as `/a/b`, is a file that needs no session.
    pub(crate) fn is_public(&self, path: &str) -> bool {
        self.public.contains(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MANIFEST: &str = r#"{
      "_client-1.js": {"file": "assets/client-1.js", "css": ["assets/client-1.css"],
                       "assets": ["assets/font-1.woff2"], "imports": ["_deep-1.js"]},
      "_deep-1.js": {"file": "assets/deep-1.js"},
      "_lazy-1.js": {"file": "assets/lazy-1.js"},
      "index.html": {"file": "assets/index-1.js", "isEntry": true, "imports": ["_client-1.js"],
                     "css": ["assets/index-1.css"], "assets": ["assets/logo-1.svg"],
                     "dynamicImports": ["_lazy-1.js"]},
      "sign-in.html": {"file": "assets/sign-in-1.js", "isEntry": true,
                       "imports": ["_client-1.js"], "assets": ["assets/logo-1.svg"]},
      "verify.html": {"file": "assets/verify-1.js", "isEntry": true,
                      "imports": ["_client-1.js"], "css": ["assets/verify-1.css"],
                      "assets": ["assets/logo-1.svg"], "dynamicImports": ["_lazy-1.js"]}
    }"#;

    fn build(
        manifest: Option<&str>,
        sign_in: Option<&str>,
        verify: Option<&str>,
    ) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        if let Some(manifest) = manifest {
            fs::create_dir_all(dir.path().join(".vite")).unwrap();
            fs::write(dir.path().join(MANIFEST_PATH), manifest).unwrap();
        }
        if let Some(page) = sign_in {
            fs::write(dir.path().join("sign-in.html"), page).unwrap();
        }
        if let Some(page) = verify {
            fs::write(dir.path().join("verify.html"), page).unwrap();
        }
        dir
    }

    fn error(dir: &tempfile::TempDir) -> String {
        Site::load(dir.path()).unwrap_err().to_string()
    }

    #[test]
    fn collects_the_public_entries_and_their_static_import_closures() {
        let dir = build(Some(MANIFEST), Some("<html>sign in"), Some("<html>verify"));
        let site = Site::load(dir.path()).unwrap();
        let mut public: Vec<_> = site.public.iter().map(String::as_str).collect();
        public.sort_unstable();
        assert_eq!(
            public,
            [
                "/assets/client-1.css",
                "/assets/client-1.js",
                "/assets/deep-1.js",
                "/assets/font-1.woff2",
                "/assets/logo-1.svg",
                "/assets/sign-in-1.js",
                "/assets/verify-1.css",
                "/assets/verify-1.js",
            ]
        );
        assert_eq!(site.sign_in_page().as_ref(), b"<html>sign in");
        assert_eq!(site.verify_page().as_ref(), b"<html>verify");
        assert!(site.is_public("/assets/client-1.js"));
        assert!(site.is_public("/assets/verify-1.js"));
        assert!(site.is_public("/assets/verify-1.css"));
        assert!(Site::is_verify_page("/verify"));
        assert!(Site::is_verify_page("/verify.html"));
        assert!(!Site::is_verify_page("/verify/extra"));
        assert!(!Site::is_verify_page("/sign-in"));
        // Studio's own entry, its CSS and the dynamic chunk stay private.
        for private in [
            "/assets/index-1.js",
            "/assets/index-1.css",
            "/assets/lazy-1.js",
            "/index.html",
            "/.vite/manifest.json",
        ] {
            assert!(!site.is_public(private), "{private}");
        }
    }

    #[test]
    fn survives_import_cycles() {
        let manifest = r#"{
          "a.js": {"file": "assets/a.js", "imports": ["b.js"]},
          "b.js": {"file": "assets/b.js", "imports": ["a.js"]},
          "sign-in.html": {"file": "assets/s.js", "isEntry": true, "imports": ["a.js"]},
          "verify.html": {"file": "assets/v.js", "isEntry": true, "imports": ["b.js"]}
        }"#;
        let dir = build(Some(manifest), Some("x"), Some("v"));
        let site = Site::load(dir.path()).unwrap();
        assert!(site.is_public("/assets/a.js") && site.is_public("/assets/b.js"));
        assert!(site.is_public("/assets/s.js") && site.is_public("/assets/v.js"));
    }

    #[test]
    fn refuses_a_build_without_a_usable_manifest() {
        let missing = build(None, Some("x"), Some("v"));
        assert!(
            error(&missing).starts_with("invalid EMOTIONA_STATIC_DIR: "),
            "{}",
            error(&missing)
        );
        assert!(error(&missing).contains("manifest.json cannot be read"));

        let garbled = build(Some("not json"), Some("x"), Some("v"));
        assert!(error(&garbled).contains("is not a Vite manifest"));

        let no_sign_in = build(
            Some(r#"{"index.html": {"file": "a.js", "isEntry": true}}"#),
            Some("x"),
            Some("v"),
        );
        assert!(error(&no_sign_in).contains("has no sign-in.html entry"));

        let not_an_entry = build(
            Some(r#"{"sign-in.html": {"file": "a.js"}}"#),
            Some("x"),
            Some("v"),
        );
        assert!(error(&not_an_entry).contains("has no sign-in.html entry"));

        let no_verify = build(
            Some(r#"{"sign-in.html": {"file": "a.js", "isEntry": true}}"#),
            Some("x"),
            Some("v"),
        );
        assert!(error(&no_verify).contains("has no verify.html entry"));

        let verify_not_entry = build(
            Some(
                r#"{"sign-in.html": {"file": "a.js", "isEntry": true}, "verify.html": {"file": "v.js"}}"#,
            ),
            Some("x"),
            Some("v"),
        );
        assert!(error(&verify_not_entry).contains("has no verify.html entry"));

        let dangling = build(
            Some(
                r#"{"sign-in.html": {"file": "a.js", "isEntry": true, "imports": ["gone.js"]}, "verify.html": {"file": "v.js", "isEntry": true}}"#,
            ),
            Some("x"),
            Some("v"),
        );
        assert!(error(&dangling).contains("imports gone.js, which it does not define"));

        let no_sign_in_page = build(Some(MANIFEST), None, Some("v"));
        assert!(error(&no_sign_in_page).contains("sign-in.html cannot be read"));

        let no_verify_page = build(Some(MANIFEST), Some("x"), None);
        assert!(error(&no_verify_page).contains("verify.html cannot be read"));
    }
}
