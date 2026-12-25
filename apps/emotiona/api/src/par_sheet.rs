//! Shared PAR sheet HTTP formatting, bounded streaming, headers, and the
//! `POST /api/studio/par-sheet` draft specification endpoint.

use std::io;

use axum::{
    Extension,
    extract::{Request, State},
    http::{
        HeaderMap, HeaderValue, StatusCode,
        header::{
            CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_SECURITY_POLICY, CONTENT_TYPE, ETAG,
            X_CONTENT_TYPE_OPTIONS,
        },
    },
    response::{IntoResponse, Response},
};
use emotiona_contract::{
    Amount,
    resolution::{ResolvedSnapshot, resolve_lines},
};
use emotiona_export::{
    par_sheet::{
        DEFAULT_ENUMERATION_LIMIT, ParSheet, ParSheetError, ParSheetOptions, write_csv, write_html,
        write_markdown,
    },
    visual_kit::{VisualKitBundle, snapshot_symbol_ids},
};
use serde::Deserialize;
use serde_json::{Value, value::RawValue};
use sha2::{Digest, Sha256};

use crate::{
    ApiError, AppState, Auth, MAX_RESPONSE_BYTES, MAX_V8_REQUEST_BYTES,
    auth::CurrentAccount,
    games::{VisualKitError, build_draft_visual_kit, load_visual_kit_for_game, owns_game},
    handle_with_limit,
    request::{json_body, valid_game_id},
};

pub(crate) const MAX_TITLE_CHARS: usize = 160;
pub(crate) const MAX_ENUMERATION_LIMIT: u64 = DEFAULT_ENUMERATION_LIMIT;
pub(crate) const HTML_HTTP_CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
/// [`HTML_HTTP_CSP`] for a sheet that embeds artwork as `data:` URIs.
pub(crate) const HTML_HTTP_CSP_WITH_IMAGES: &str = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
pub(crate) const PAR_SHEET_TOO_LARGE_MESSAGE: &str = "The rendered PAR sheet exceeds the 8 MiB response limit. Disable full reel strips or the exact payout ledger and try again.";

const MAX_FILENAME_SLUG_BYTES: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ParSheetFormat {
    Json,
    Markdown,
    Csv,
    Html,
}

impl ParSheetFormat {
    pub(crate) const fn content_type(self) -> &'static str {
        match self {
            Self::Json => "application/json",
            Self::Markdown => "text/markdown; charset=utf-8",
            Self::Csv => "text/csv; charset=utf-8",
            Self::Html => "text/html; charset=utf-8",
        }
    }

    pub(crate) const fn extension(self) -> &'static str {
        match self {
            Self::Json => "json",
            Self::Markdown => "md",
            Self::Csv => "csv",
            Self::Html => "html",
        }
    }

    pub(crate) const fn default_disposition(self) -> ParSheetDisposition {
        match self {
            Self::Json => ParSheetDisposition::Inline,
            Self::Markdown | Self::Csv | Self::Html => ParSheetDisposition::Attachment,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ParSheetDisposition {
    Attachment,
    Inline,
}

impl ParSheetDisposition {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Attachment => "attachment",
            Self::Inline => "inline",
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum RenderError {
    TooLarge,
    Internal,
}

/// Validates and sanitizes a request-supplied optional title (`<= 160` chars).
/// Rejects titles exceeding [`MAX_TITLE_CHARS`] characters; strips C0/C1 control
/// characters (converting whitespace controls to spaces) and trims. Returns `Ok(None)`
/// if the sanitized result is empty so downstream title fallbacks apply cleanly.
pub(crate) fn validate_request_title(raw: Option<&str>) -> Result<Option<String>, ()> {
    let Some(raw) = raw else {
        return Ok(None);
    };
    if raw.chars().count() > MAX_TITLE_CHARS {
        return Err(());
    }
    Ok(sanitize_title(raw))
}

/// Sanitizes an authoritative stored title (e.g. from `workspace_games`), stripping
/// control characters, collapsing control whitespace, trimming, and capping at
/// [`MAX_TITLE_CHARS`] characters without failing the request.
pub(crate) fn sanitize_stored_title(raw: &str) -> Option<String> {
    sanitize_title(raw)
        .map(|clean| {
            if clean.chars().count() > MAX_TITLE_CHARS {
                clean
                    .chars()
                    .take(MAX_TITLE_CHARS)
                    .collect::<String>()
                    .trim_end()
                    .to_owned()
            } else {
                clean
            }
        })
        .filter(|title| !title.is_empty())
}

fn sanitize_title(raw: &str) -> Option<String> {
    let mut out = String::with_capacity(raw.len());
    let mut last_was_space = false;
    for ch in raw.chars() {
        if matches!(ch, '\r' | '\n' | '\t') {
            if !last_was_space {
                out.push(' ');
                last_was_space = true;
            }
        } else if ch.is_control() {
            continue;
        } else {
            last_was_space = ch == ' ';
            out.push(ch);
        }
    }
    let trimmed = out.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

/// Builds a strict lowercase ASCII slug safe for unescaped inclusion inside a
/// quoted HTTP `Content-Disposition` filename parameter.
fn ascii_slug(input: &str) -> String {
    let mut slug = String::new();
    let mut last_hyphen = false;
    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() {
            let lower = ch.to_ascii_lowercase();
            if slug.len() >= MAX_FILENAME_SLUG_BYTES {
                break;
            }
            slug.push(lower);
            last_hyphen = false;
        } else if !slug.is_empty() && !last_hyphen {
            if slug.len() + 1 >= MAX_FILENAME_SLUG_BYTES {
                break;
            }
            slug.push('-');
            last_hyphen = true;
        }
    }
    while slug.ends_with('-') {
        slug.pop();
    }
    slug
}

pub(crate) fn content_disposition_value(
    sheet: &ParSheet,
    format: ParSheetFormat,
    disposition: Option<ParSheetDisposition>,
) -> HeaderValue {
    let kind = disposition.unwrap_or_else(|| format.default_disposition());
    let mut base = ascii_slug(&sheet.metadata.title);
    if base.is_empty() {
        base = ascii_slug(&sheet.metadata.definition_id);
    }
    if base.is_empty() {
        base.push_str("game");
    }
    let filename = if base == "par-sheet" || base.ends_with("-par-sheet") {
        format!("{base}.{}", format.extension())
    } else {
        format!("{base}-par-sheet.{}", format.extension())
    };
    HeaderValue::from_str(&format!("{}; filename=\"{filename}\"", kind.as_str()))
        .expect("ASCII slug filename produces a valid Content-Disposition header")
}

struct BoundedWriter {
    bytes: Vec<u8>,
    max_bytes: usize,
    exceeded: bool,
}

impl BoundedWriter {
    fn new(max_bytes: usize) -> Self {
        Self {
            bytes: Vec::new(),
            max_bytes,
            exceeded: false,
        }
    }
}

impl io::Write for BoundedWriter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let remaining = self.max_bytes.saturating_sub(self.bytes.len());
        if buf.len() > remaining {
            self.exceeded = true;
            return Err(io::Error::new(
                io::ErrorKind::FileTooLarge,
                "PAR sheet exceeds response byte limit",
            ));
        }
        self.bytes.extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Incrementally renders `sheet` in `format` into a bounded [`io::Write`] buffer of
/// at most `max_bytes` bytes.
pub(crate) fn render_bytes(
    sheet: &ParSheet,
    format: ParSheetFormat,
    max_bytes: usize,
) -> Result<Vec<u8>, RenderError> {
    let mut writer = BoundedWriter::new(max_bytes);
    let outcome: Result<(), RenderError> = match format {
        ParSheetFormat::Json => serde_json::to_writer(&mut writer, sheet).map_err(|_| {
            if writer.exceeded {
                RenderError::TooLarge
            } else {
                RenderError::Internal
            }
        }),
        ParSheetFormat::Markdown => write_markdown(sheet, &mut writer).map_err(|_| {
            if writer.exceeded {
                RenderError::TooLarge
            } else {
                RenderError::Internal
            }
        }),
        ParSheetFormat::Csv => write_csv(sheet, &mut writer).map_err(|_| {
            if writer.exceeded {
                RenderError::TooLarge
            } else {
                RenderError::Internal
            }
        }),
        ParSheetFormat::Html => write_html(sheet, &mut writer).map_err(|_| {
            if writer.exceeded {
                RenderError::TooLarge
            } else {
                RenderError::Internal
            }
        }),
    };
    outcome?;
    Ok(writer.bytes)
}

/// Renders `sheet` in `format` under the `max_bytes` incremental size cap and
/// attaches all required security, caching, ETag, and Content-Disposition headers.
pub(crate) fn render_response(
    sheet: &ParSheet,
    format: ParSheetFormat,
    disposition: Option<ParSheetDisposition>,
    max_bytes: usize,
) -> Result<Response, RenderError> {
    let bytes = render_bytes(sheet, format, max_bytes)?;
    let digest = format!("{:x}", Sha256::digest(&bytes));
    let mut headers = HeaderMap::new();
    headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_static(format.content_type()),
    );
    headers.insert(
        CACHE_CONTROL,
        HeaderValue::from_static("private, no-store, no-transform"),
    );
    headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert(
        ETAG,
        HeaderValue::from_str(&format!("\"{digest}\"")).map_err(|_| RenderError::Internal)?,
    );
    headers.insert(
        CONTENT_DISPOSITION,
        content_disposition_value(sheet, format, disposition),
    );
    if format == ParSheetFormat::Html {
        headers.insert(
            CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(if sheet.visuals.is_some() {
                HTML_HTTP_CSP_WITH_IMAGES
            } else {
                HTML_HTTP_CSP
            }),
        );
    }
    Ok((headers, bytes).into_response())
}

/// Unsaved `themeKit` and `symbols`, shaped like the saved editor. Other members are
/// ignored, so inline artwork bytes never reach a sheet.
type DraftVisualMetadata = serde_json::Map<String, Value>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DraftInput<'a> {
    #[serde(borrow)]
    draft: &'a RawValue,
    format: ParSheetFormat,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    cap: Option<Amount>,
    #[serde(default)]
    enumeration_limit: Option<u64>,
    #[serde(default)]
    include_reel_strips: bool,
    #[serde(default)]
    include_payout_ledger: bool,
    #[serde(default)]
    include_visual_kit: bool,
    #[serde(default)]
    game_id: Option<String>,
    #[serde(default)]
    visual_draft: Option<DraftVisualMetadata>,
    #[serde(default)]
    disposition: Option<ParSheetDisposition>,
}

pub(super) async fn draft(
    State(state): State<AppState>,
    Extension(account): Extension<CurrentAccount>,
    request: Request,
) -> Result<Response, ApiError> {
    handle_with_limit(
        request,
        Some(state.run_limit),
        state.run_gate,
        MAX_V8_REQUEST_BYTES,
        move |body| calculate_draft(body, &state.auth, &account, MAX_RESPONSE_BYTES),
    )
    .await
}

fn calculate_draft(
    body: &[u8],
    auth: &Auth,
    account: &CurrentAccount,
    max_response_bytes: usize,
) -> Result<Response, ApiError> {
    let input: DraftInput<'_> = serde_json::from_str(json_body(body)?.get()).map_err(|_| {
        ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_par_sheet_request",
            "Send a valid draft PAR sheet request.",
            Some("/"),
        )
    })?;
    let title = validate_request_title(input.title.as_deref()).map_err(|()| {
        ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_par_sheet_title",
            "Use a PAR sheet title of at most 160 characters.",
            Some("/title"),
        )
    })?;
    if input.cap == Some(Amount(0)) {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_par_sheet_cap",
            "Set a positive cap in millionths of the wager.",
            Some("/cap"),
        ));
    }
    let enumeration_limit = input.enumeration_limit.unwrap_or(DEFAULT_ENUMERATION_LIMIT);
    if !(1..=MAX_ENUMERATION_LIMIT).contains(&enumeration_limit) {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_enumeration_limit",
            "Set enumerationLimit between 1 and 10000.",
            Some("/enumerationLimit"),
        ));
    }
    if input
        .game_id
        .as_deref()
        .is_some_and(|id| !valid_game_id(id))
    {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_par_sheet_game",
            "Send a valid saved game ID.",
            Some("/gameId"),
        ));
    }
    let snapshot = resolve_lines(input.draft.get()).map_err(|error| {
        ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_par_sheet_draft",
            error,
            Some("/draft"),
        )
    })?;
    let options = ParSheetOptions {
        include_reel_strips: input.include_reel_strips,
        include_payout_ledger: input.include_payout_ledger,
        include_visual_kit: input.include_visual_kit,
    };
    let mut sheet = ParSheet::from_snapshot(
        &snapshot,
        title.as_deref(),
        input.cap,
        enumeration_limit,
        options,
    )
    .map_err(par_sheet_error)?;
    if input.include_visual_kit
        && let Some(kit) = draft_visual_kit(
            auth,
            account,
            input.game_id.as_deref(),
            input.visual_draft.as_ref(),
            &snapshot,
        )?
    {
        sheet = sheet.with_visuals(kit.to_par_sheet_visuals());
    }
    render_response(&sheet, input.format, input.disposition, max_response_bytes)
        .map_err(render_api_error)
}

/// The kit for a draft sheet: the unsaved `visual_draft` when sent, otherwise the saved
/// draft of a game that `account` owns. Artwork bytes always come from storage.
fn draft_visual_kit(
    auth: &Auth,
    account: &CurrentAccount,
    game_id: Option<&str>,
    visual_draft: Option<&DraftVisualMetadata>,
    snapshot: &ResolvedSnapshot,
) -> Result<Option<VisualKitBundle>, ApiError> {
    let symbol_ids = snapshot_symbol_ids(snapshot);
    let mut db = auth.db();
    let tx = db
        .transaction()
        .map_err(|error| visual_kit_error(error.into()))?;
    // The session can end while the request waits for its run.
    let active = account
        .is_active(&tx, auth.now_secs())
        .map_err(|error| visual_kit_error(error.into()))?;
    if !active {
        return Err(ApiError::unauthenticated());
    }
    let member = account.account_id;
    let load = || match (visual_draft, game_id) {
        (Some(draft), _) => {
            build_draft_visual_kit(&tx, member, game_id, draft, &symbol_ids).map(Some)
        }
        (None, Some(game_id)) if owns_game(&tx, member, game_id)? => {
            load_visual_kit_for_game(&tx, game_id, None, &symbol_ids)
        }
        _ => Ok(None),
    };
    load().map_err(visual_kit_error)
}

fn visual_kit_error(error: VisualKitError) -> ApiError {
    match error {
        VisualKitError::Invalid(reason) => ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_par_sheet_visuals",
            reason,
            Some("/visualDraft"),
        ),
        VisualKitError::Storage(error) => {
            eprintln!("load PAR sheet visual kit: {error}");
            ApiError::internal()
        }
    }
}

fn par_sheet_error(error: ParSheetError) -> ApiError {
    match error {
        ParSheetError::InvalidCap => ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_par_sheet_cap",
            "Set a positive cap in millionths of the wager.",
            Some("/cap"),
        ),
        ParSheetError::InvalidEnumerationLimit => ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_enumeration_limit",
            "Set enumerationLimit between 1 and 10000.",
            Some("/enumerationLimit"),
        ),
        ParSheetError::UnsupportedEvaluator(message) => ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "unsupported_par_sheet_evaluator",
            message,
            Some("/draft"),
        ),
        ParSheetError::EnumerationOverflow => ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "par_sheet_enumeration_overflow",
            "Enumerated award total overflowed.",
            Some("/draft"),
        ),
        ParSheetError::StaleIdentity | ParSheetError::Generation(_) => ApiError::internal(),
    }
}

fn render_api_error(error: RenderError) -> ApiError {
    match error {
        RenderError::TooLarge => ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "par_sheet_too_large",
            PAR_SHEET_TOO_LARGE_MESSAGE,
            None,
        ),
        RenderError::Internal => ApiError::internal(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use emotiona_export::par_sheet::{HTML_META_CSP, HTML_META_CSP_WITH_IMAGES};
    use serde_json::json;

    fn sample_v1_draft() -> serde_json::Value {
        json!({
            "version": 1,
            "evaluatorVersion": 1,
            "streamVersion": 1,
            "id": "unit-draft",
            "modeId": "base",
            "modes": [{
                "id": "base",
                "symbols": ["A", "B"],
                "strips": [["A", "B"], ["A"], ["A"], ["A"], ["A"]],
                "lines": [{"id": "middle", "rows": [1, 1, 1, 1, 1]}],
                "awards": [{"symbolId": "A", "count": 5, "amount": ["2"], "quantize": "exact"}]
            }]
        })
    }

    #[test]
    fn html_http_csp_extends_meta_csp_with_frame_ancestors_self() {
        assert_eq!(
            HTML_HTTP_CSP,
            format!("{HTML_META_CSP}; frame-ancestors 'self'")
        );
        assert_eq!(
            HTML_HTTP_CSP_WITH_IMAGES,
            format!("{HTML_META_CSP_WITH_IMAGES}; frame-ancestors 'self'")
        );
    }

    #[test]
    fn title_validation_enforces_limit_and_sanitizes_controls() {
        assert_eq!(validate_request_title(None), Ok(None));
        assert_eq!(validate_request_title(Some("   \r\n\t\x00 ")), Ok(None));
        assert_eq!(
            validate_request_title(Some("  Solar\r\nRidge\x00\x07\t2  ")),
            Ok(Some("Solar Ridge 2".into()))
        );
        let exact = "a".repeat(MAX_TITLE_CHARS);
        assert_eq!(validate_request_title(Some(&exact)), Ok(Some(exact)));
        let too_long = "a".repeat(MAX_TITLE_CHARS + 1);
        assert_eq!(validate_request_title(Some(&too_long)), Err(()));

        let stored_long = format!("  {}\x00\n", "x".repeat(MAX_TITLE_CHARS + 20));
        assert_eq!(
            sanitize_stored_title(&stored_long).unwrap().chars().count(),
            MAX_TITLE_CHARS
        );
    }

    #[test]
    fn content_disposition_uses_safe_ascii_slug_without_header_injection() {
        let snapshot = resolve_lines(&sample_v1_draft().to_string()).unwrap();
        let sheet = ParSheet::from_snapshot(
            &snapshot,
            Some("My \"Evil\"; Game\r\nX-Injected: 1 — 日本語"),
            None,
            DEFAULT_ENUMERATION_LIMIT,
            ParSheetOptions::default(),
        )
        .unwrap();
        let header = content_disposition_value(&sheet, ParSheetFormat::Html, None);
        assert_eq!(
            header.to_str().unwrap(),
            "attachment; filename=\"my-evil-game-x-injected-1-par-sheet.html\""
        );
        let inline = content_disposition_value(
            &sheet,
            ParSheetFormat::Markdown,
            Some(ParSheetDisposition::Inline),
        );
        assert_eq!(
            inline.to_str().unwrap(),
            "inline; filename=\"my-evil-game-x-injected-1-par-sheet.md\""
        );

        let all_non_ascii = ParSheet::from_snapshot(
            &snapshot,
            Some("!!! 日本語 !!!"),
            None,
            DEFAULT_ENUMERATION_LIMIT,
            ParSheetOptions::default(),
        )
        .unwrap();
        let fallback = content_disposition_value(&all_non_ascii, ParSheetFormat::Csv, None);
        assert_eq!(
            fallback.to_str().unwrap(),
            "attachment; filename=\"unit-draft-par-sheet.csv\""
        );
    }

    #[test]
    fn incremental_bounded_writer_enforces_exact_inclusive_limit_for_all_formats() {
        let snapshot = resolve_lines(&sample_v1_draft().to_string()).unwrap();
        let sheet = ParSheet::from_snapshot(
            &snapshot,
            Some("Boundary Check"),
            None,
            DEFAULT_ENUMERATION_LIMIT,
            ParSheetOptions {
                include_reel_strips: true,
                include_payout_ledger: true,
                include_visual_kit: false,
            },
        )
        .unwrap();

        for format in [
            ParSheetFormat::Json,
            ParSheetFormat::Markdown,
            ParSheetFormat::Csv,
            ParSheetFormat::Html,
        ] {
            let full = render_bytes(&sheet, format, MAX_RESPONSE_BYTES).unwrap();
            assert!(!full.is_empty());
            let exact = render_bytes(&sheet, format, full.len()).unwrap();
            assert_eq!(exact, full);
            let err = render_bytes(&sheet, format, full.len() - 1).unwrap_err();
            assert_eq!(err, RenderError::TooLarge);
        }
    }

    #[test]
    fn calculate_draft_returns_422_par_sheet_too_large_when_cap_exceeded() {
        let dir = tempfile::tempdir().unwrap();
        let auth = Auth::open(dir.path()).unwrap();
        auth.create_member("test", "test").unwrap();
        let session = auth.sign_in("test", "test", "local").unwrap();
        let account = auth.authenticate(&session.token).unwrap().unwrap();
        for format in ["json", "markdown", "csv", "html"] {
            let body = json!({
                "draft": sample_v1_draft(),
                "format": format,
            })
            .to_string();
            let err = calculate_draft(body.as_bytes(), &auth, &account, 64).unwrap_err();
            assert_eq!(err.status, StatusCode::UNPROCESSABLE_ENTITY);
            assert_eq!(err.body.code, "par_sheet_too_large");
        }
    }
}
