use crate::common;

use axum::{
    Router,
    body::Body,
    http::{
        HeaderMap, Request, StatusCode,
        header::{
            ALLOW, CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE, COOKIE, ETAG, HOST,
            IF_NONE_MATCH, ORIGIN, VARY, X_CONTENT_TYPE_OPTIONS,
        },
    },
};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use common::{HOST_NAME, MEMBER, ORIGIN_VALUE, PASSWORD, TestSite, authed, body_bytes, site};
use emotiona_export::visual_kit::{
    AssetMimeType, MAX_ACCOUNT_ASSET_BYTES, MAX_ACCOUNT_ASSETS, MAX_ASSET_BYTES,
    MAX_ASSET_DIMENSION, MAX_GAME_ASSET_BYTES, MAX_GAME_ASSETS, png::crc32_ieee, validate_asset,
};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use tower::ServiceExt as _;

const ROOT: &str = "studio-root";
const ROOT_PASSWORD: &str = "rootpw";
const OTHER_MEMBER: &str = "other-member";

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    body: axum::body::Bytes,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body)
            .unwrap_or_else(|_| panic!("expected JSON body, got {:?}", self.body))
    }

    fn code(&self) -> String {
        self.json()["error"]["code"].as_str().unwrap().to_owned()
    }

    fn header(&self, name: &axum::http::header::HeaderName) -> Option<&str> {
        self.headers.get(name).and_then(|value| value.to_str().ok())
    }
}

async fn send(router: &Router, request: Request<Body>) -> Reply {
    let (parts, body) = router.clone().oneshot(request).await.unwrap().into_parts();
    Reply {
        status: parts.status,
        headers: parts.headers,
        body: body_bytes(body).await,
    }
}

struct Client {
    cookie: String,
    context: String,
}

impl Client {
    async fn new(router: &Router, username: &str, password: &str) -> Self {
        let cookie = common::sign_in(router.clone(), username, password).await;
        let reply = send(
            router,
            authed(Request::get("/api/games"), &cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(reply.status, StatusCode::OK);
        let context = reply.json()["context"].as_str().unwrap().to_owned();
        Self { cookie, context }
    }

    async fn games_op(&self, router: &Router, operation: Value) -> Reply {
        let payload = json!({
            "version": 1,
            "context": self.context,
            "operation": operation,
        });
        send(
            router,
            authed(Request::post("/api/games"), &self.cookie)
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap(),
        )
        .await
    }

    async fn games_ok(&self, router: &Router, operation: Value) -> Value {
        let reply = self.games_op(router, operation).await;
        assert_eq!(
            reply.status,
            StatusCode::OK,
            "expected 200 OK, got {} {:?}",
            reply.status,
            String::from_utf8_lossy(&reply.body)
        );
        reply.json()
    }

    async fn create_game(
        &self,
        router: &Router,
        op_id: &str,
        title: &str,
        visibility: &str,
    ) -> String {
        let out = self
            .games_ok(
                router,
                json!({
                    "type": "create",
                    "operationId": op_id,
                    "title": title,
                    "visibility": visibility,
                }),
            )
            .await;
        out["gameId"].as_str().unwrap().to_owned()
    }

    async fn upload_asset(
        &self,
        router: &Router,
        game_id: &str,
        mime_type: &str,
        raw: &[u8],
    ) -> Reply {
        let body = json!({
            "mimeType": mime_type,
            "dataBase64": BASE64.encode(raw),
        });
        send(
            router,
            authed(
                Request::post(format!("/api/games/{game_id}/assets")),
                &self.cookie,
            )
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap(),
        )
        .await
    }

    async fn list_assets(&self, router: &Router, game_id: &str) -> Reply {
        send(
            router,
            authed(
                Request::get(format!("/api/games/{game_id}/assets")),
                &self.cookie,
            )
            .body(Body::empty())
            .unwrap(),
        )
        .await
    }

    async fn get_asset(
        &self,
        router: &Router,
        game_id: &str,
        asset_id: &str,
        if_none_match: Option<&str>,
    ) -> Reply {
        let mut req = authed(
            Request::get(format!("/api/games/{game_id}/assets/{asset_id}")),
            &self.cookie,
        );
        if let Some(etag) = if_none_match {
            req = req.header(IF_NONE_MATCH, etag);
        }
        send(router, req.body(Body::empty()).unwrap()).await
    }

    async fn delete_asset(&self, router: &Router, game_id: &str, asset_id: &str) -> Reply {
        send(
            router,
            authed(
                Request::delete(format!("/api/games/{game_id}/assets/{asset_id}")),
                &self.cookie,
            )
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap(),
        )
        .await
    }
}

// --- Binary fixture builders -------------------------------------------------

fn png_chunk(chunk_type: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + data.len());
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(chunk_type);
    out.extend_from_slice(data);
    let crc = crc32_ieee(&[chunk_type, data]);
    out.extend_from_slice(&crc.to_be_bytes());
    out
}

fn sample_png(width: u32, height: u32, idat_size: usize, seed_byte: u8) -> Vec<u8> {
    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&width.to_be_bytes());
    ihdr[4..8].copy_from_slice(&height.to_be_bytes());
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    let mut idat = vec![seed_byte; idat_size.max(9)];
    idat[0] = 0x78;
    idat[1] = 0x9C;
    let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    out.extend_from_slice(&png_chunk(b"IHDR", &ihdr));
    out.extend_from_slice(&png_chunk(b"IDAT", &idat));
    out.extend_from_slice(&png_chunk(b"IEND", &[]));
    out
}

fn sample_webp(width: u16, height: u16) -> Vec<u8> {
    let bits: u32 =
        ((u32::from(width) - 1) & 0x3FFF) | (((u32::from(height) - 1) & 0x3FFF) << 14) | (1 << 28);
    let mut payload = vec![0x2f];
    payload.extend_from_slice(&bits.to_le_bytes());
    payload.push(0x00);
    let mut chunk = Vec::new();
    chunk.extend_from_slice(b"VP8L");
    chunk.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    chunk.extend_from_slice(&payload);
    if payload.len() % 2 == 1 {
        chunk.push(0);
    }
    let riff_size = (4 + chunk.len()) as u32;
    let mut out = Vec::with_capacity(12 + chunk.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WEBP");
    out.extend_from_slice(&chunk);
    out
}

fn sample_svg(tag: u32) -> Vec<u8> {
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="{}" cy="32" r="20" fill="#68e5ca"/></svg>"##,
        10 + (tag % 40)
    )
    .into_bytes()
}

fn lines_definition(label: &str) -> String {
    json!({
        "version": 1,
        "evaluatorVersion": 1,
        "streamVersion": 1,
        "id": "study",
        "modeId": "base",
        "presentation": {"label": label, "layout": "5x3"},
        "modes": [{
            "id": "base",
            "symbols": ["amber"],
            "strips": [["amber"], ["amber"], ["amber"], ["amber"], ["amber"]],
            "lines": [{"id": "top", "rows": [0, 0, 0, 0, 0]}],
            "awards": [{"symbolId": "amber", "count": 3, "amount": ["0.75"], "quantize": "exact"}]
        }]
    })
    .to_string()
}

fn editor_with_assets(symbol_asset: Option<&str>, logo_asset: Option<&str>) -> String {
    let mut symbol = json!({
        "id": "amber",
        "name": "Amber Gem",
        "color": "#f59e0b",
        "icon": "gem",
    });
    if let Some(asset_id) = symbol_asset {
        symbol["artwork"] = json!({"assetId": asset_id, "fit": "contain"});
    }
    let mut theme_kit = json!({
        "presetId": "studio-slate",
        "palette": {
            "cabinetBg": "#131a25",
            "cabinetBorder": "#283548",
            "reelBg": "#0a0f17",
            "cellBg": "#131c29",
            "cellBorder": "#223044",
            "accentColor": "#68e5ca",
            "winGlowColor": "#ffcb82",
            "featureAccentColor": "#ab97f8"
        },
        "symbolFrame": "rounded",
        "badgeStyle": "solid",
        "defaultArtworkFit": "contain"
    });
    if let Some(asset_id) = logo_asset {
        theme_kit["logoAssetId"] = json!(asset_id);
    }
    json!({
        "symbols": [symbol],
        "themeKit": theme_kit,
    })
    .to_string()
}

fn raw_db(site: &TestSite) -> Connection {
    Connection::open(site.data_dir().join("accounts.sqlite3")).unwrap()
}

// --- Tests -------------------------------------------------------------------

#[tokio::test]
async fn upload_dedupe_list_fetch_etag_headers_and_delete_lifecycle() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER, PASSWORD).await;
    let game_id = owner
        .create_game(&router, "create-1", "Artwork Game", "private")
        .await;

    // 1. Upload PNG -> 201 Created, private no-store.
    let png = sample_png(64, 48, 32, 0x11);
    let png_up = owner
        .upload_asset(&router, &game_id, "image/png", &png)
        .await;
    assert_eq!(png_up.status, StatusCode::CREATED);
    assert_eq!(png_up.header(&CACHE_CONTROL), Some("private, no-store"));
    let png_json = png_up.json();
    let png_id = png_json["assetId"].as_str().unwrap().to_owned();
    assert_eq!(png_json["mimeType"], "image/png");
    assert_eq!(png_json["width"], 64);
    assert_eq!(png_json["height"], 48);
    assert_eq!(png_json["bytes"], png.len());
    assert_eq!(
        png_json["url"],
        format!("/api/games/{game_id}/assets/{png_id}")
    );

    // 2. Re-uploading identical PNG -> 200 OK dedupe, no double-count.
    let png_dup = owner
        .upload_asset(&router, &game_id, "image/png", &png)
        .await;
    assert_eq!(png_dup.status, StatusCode::OK);
    assert_eq!(png_dup.header(&CACHE_CONTROL), Some("private, no-store"));
    assert_eq!(png_dup.json()["assetId"], png_id);

    // 3. Upload WebP + SVG with benign BOM/comment/<title> -> sanitized and stored.
    let webp = sample_webp(32, 32);
    let webp_up = owner
        .upload_asset(&router, &game_id, "image/webp", &webp)
        .await;
    assert_eq!(webp_up.status, StatusCode::CREATED);
    let webp_id = webp_up.json()["assetId"].as_str().unwrap().to_owned();

    let raw_svg = concat!(
        "\u{feff}<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
        "<!-- figma export -->",
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\">",
        "<title>Gem</title>",
        "<circle cx=\"32\" cy=\"32\" r=\"20\" fill=\"#68e5ca\"/>",
        "</svg>"
    )
    .as_bytes();
    let svg_up = owner
        .upload_asset(&router, &game_id, "image/svg+xml", raw_svg)
        .await;
    assert_eq!(svg_up.status, StatusCode::CREATED);
    let svg_id = svg_up.json()["assetId"].as_str().unwrap().to_owned();
    let canonical_svg = validate_asset(AssetMimeType::Svg, raw_svg).unwrap();
    assert_eq!(svg_id, canonical_svg.asset_id);

    // 4. Fetch raw asset -> 200 OK with strict security & caching headers.
    let fetched = owner.get_asset(&router, &game_id, &svg_id, None).await;
    assert_eq!(fetched.status, StatusCode::OK);
    assert_eq!(fetched.body.as_ref(), canonical_svg.bytes.as_slice());
    assert_eq!(fetched.header(&CONTENT_TYPE), Some("image/svg+xml"));
    assert_eq!(fetched.header(&X_CONTENT_TYPE_OPTIONS), Some("nosniff"));
    assert_eq!(
        fetched.header(&CONTENT_SECURITY_POLICY),
        Some("default-src 'none'; sandbox")
    );
    assert_eq!(
        fetched.header(&CACHE_CONTROL),
        Some("private, max-age=31536000, immutable")
    );
    assert_eq!(fetched.header(&VARY), Some("Cookie"));
    let expected_etag = format!("\"{svg_id}\"");
    assert_eq!(fetched.header(&ETAG), Some(expected_etag.as_str()));

    // 5. Conditional GET If-None-Match -> 304 Not Modified with Vary: Cookie & ETag.
    let not_mod = owner
        .get_asset(&router, &game_id, &svg_id, Some(&expected_etag))
        .await;
    assert_eq!(not_mod.status, StatusCode::NOT_MODIFIED);
    assert!(not_mod.body.is_empty());
    assert_eq!(not_mod.header(&VARY), Some("Cookie"));
    assert_eq!(not_mod.header(&ETAG), Some(expected_etag.as_str()));
    assert_eq!(
        not_mod.header(&CACHE_CONTROL),
        Some("private, max-age=31536000, immutable")
    );

    // Mismatched ETag still returns 200 OK.
    let mismatch = owner
        .get_asset(&router, &game_id, &svg_id, Some("\"other\""))
        .await;
    assert_eq!(mismatch.status, StatusCode::OK);

    // 6. Save draft referencing PNG (symbol) and SVG (logo); freeze revision R1; then remove PNG from draft.
    owner
        .games_ok(
            &router,
            json!({
                "type": "saveVersionedDraft",
                "operationId": "svd-1",
                "gameId": game_id,
                "expectedDraftVersion": 0,
                "definition": lines_definition("V1"),
                "editor": editor_with_assets(Some(&png_id), Some(&svg_id)),
            }),
        )
        .await;
    owner
        .games_ok(
            &router,
            json!({
                "type": "nameRevision",
                "operationId": "nr-1",
                "gameId": game_id,
                "expectedDraftVersion": 1,
                "name": "R1",
            }),
        )
        .await;
    // Now draft references only SVG (logo); PNG is referenced ONLY by named revision R1; WebP is unused.
    owner
        .games_ok(
            &router,
            json!({
                "type": "saveVersionedDraft",
                "operationId": "svd-2",
                "gameId": game_id,
                "expectedDraftVersion": 1,
                "definition": lines_definition("V2"),
                "editor": editor_with_assets(None, Some(&svg_id)),
            }),
        )
        .await;

    // 7. List assets verifies counts, bytes, limits, and inUse flags.
    let listed = owner.list_assets(&router, &game_id).await;
    assert_eq!(listed.status, StatusCode::OK);
    assert_eq!(listed.header(&CACHE_CONTROL), Some("private, no-store"));
    let list_json = listed.json();
    let expected_bytes = png.len() + webp.len() + canonical_svg.bytes.len();
    assert_eq!(list_json["gameCount"], 3);
    assert_eq!(list_json["gameBytes"], expected_bytes);
    assert_eq!(list_json["accountCount"], 3);
    assert_eq!(list_json["accountBytes"], expected_bytes);
    assert_eq!(list_json["limits"]["maxAssetBytes"], MAX_ASSET_BYTES);
    assert_eq!(
        list_json["limits"]["maxAssetDimension"],
        MAX_ASSET_DIMENSION
    );
    assert_eq!(list_json["limits"]["maxGameAssets"], MAX_GAME_ASSETS);
    assert_eq!(
        list_json["limits"]["maxGameAssetBytes"],
        MAX_GAME_ASSET_BYTES
    );
    assert_eq!(list_json["limits"]["maxAccountAssets"], MAX_ACCOUNT_ASSETS);
    assert_eq!(
        list_json["limits"]["maxAccountAssetBytes"],
        MAX_ACCOUNT_ASSET_BYTES
    );

    let in_use_by_id: std::collections::HashMap<String, bool> = list_json["assets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| {
            (
                item["assetId"].as_str().unwrap().to_owned(),
                item["inUse"].as_bool().unwrap(),
            )
        })
        .collect();
    assert_eq!(in_use_by_id.get(&png_id), Some(&true), "referenced by R1");
    assert_eq!(
        in_use_by_id.get(&svg_id),
        Some(&true),
        "referenced by draft & R1"
    );
    assert_eq!(in_use_by_id.get(&webp_id), Some(&false), "unused");

    // 8. DELETE without Content-Type: application/json -> 415 unsupported_media_type.
    let delete_no_ct = send(
        &router,
        authed(
            Request::delete(format!("/api/games/{game_id}/assets/{webp_id}")),
            &owner.cookie,
        )
        .body(Body::empty())
        .unwrap(),
    )
    .await;
    assert_eq!(delete_no_ct.status, StatusCode::UNSUPPORTED_MEDIA_TYPE);
    assert_eq!(delete_no_ct.code(), "unsupported_media_type");

    // 9. DELETE referenced by named revision (PNG) or draft (SVG) -> 409 asset_in_use with private, no-store.
    for in_use_id in [&png_id, &svg_id] {
        let blocked = owner.delete_asset(&router, &game_id, in_use_id).await;
        assert_eq!(blocked.status, StatusCode::CONFLICT);
        assert_eq!(blocked.code(), "asset_in_use");
        assert_eq!(blocked.header(&CACHE_CONTROL), Some("private, no-store"));
    }

    // 10. DELETE unused WebP with JSON Content-Type -> 200 OK { deleted: true }.
    let deleted = owner.delete_asset(&router, &game_id, &webp_id).await;
    assert_eq!(deleted.status, StatusCode::OK);
    assert_eq!(deleted.header(&CACHE_CONTROL), Some("private, no-store"));
    assert_eq!(deleted.json(), json!({"deleted": true}));

    // Subsequent GET and DELETE -> 404 with private, no-store.
    let missing_get = owner.get_asset(&router, &game_id, &webp_id, None).await;
    assert_eq!(missing_get.status, StatusCode::NOT_FOUND);
    assert_eq!(missing_get.code(), "asset_not_found");
    assert_eq!(
        missing_get.header(&CACHE_CONTROL),
        Some("private, no-store")
    );

    let missing_del = owner.delete_asset(&router, &game_id, &webp_id).await;
    assert_eq!(missing_del.status, StatusCode::NOT_FOUND);
    assert_eq!(
        missing_del.header(&CACHE_CONTROL),
        Some("private, no-store")
    );

    // Method not allowed returns 405 with Allow and private, no-store.
    let bad_method = send(
        &router,
        authed(
            Request::put(format!("/api/games/{game_id}/assets")),
            &owner.cookie,
        )
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from("{}"))
        .unwrap(),
    )
    .await;
    assert_eq!(bad_method.status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(bad_method.header(&ALLOW), Some("GET, HEAD, POST"));
    assert_eq!(bad_method.header(&CACHE_CONTROL), Some("private, no-store"));
}

#[tokio::test]
async fn rejects_malicious_svg_corrupt_png_and_oversized_payloads() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER, PASSWORD).await;
    let game_id = owner
        .create_game(&router, "create-sec", "Security", "private")
        .await;

    // Malicious SVGs must be rejected with 422 and private, no-store.
    let malicious_svgs: [&[u8]; 4] = [
        br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><script>alert(1)</script></svg>"#,
        br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" onload="alert(1)"><circle cx="32" cy="32" r="10"/></svg>"#,
        br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><foreignObject width="64" height="64"/></svg>"#,
        br#"<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"/>"#,
    ];
    for payload in malicious_svgs {
        let reply = owner
            .upload_asset(&router, &game_id, "image/svg+xml", payload)
            .await;
        assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(reply.code(), "asset_invalid_svg");
        assert_eq!(reply.header(&CACHE_CONTROL), Some("private, no-store"));
    }

    // PNG with trailing polyglot bytes -> 422 asset_invalid_png.
    let mut polyglot_png = sample_png(16, 16, 16, 0x22);
    polyglot_png.extend_from_slice(b"trailing");
    let bad_png = owner
        .upload_asset(&router, &game_id, "image/png", &polyglot_png)
        .await;
    assert_eq!(bad_png.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(bad_png.code(), "asset_invalid_png");
    assert_eq!(bad_png.header(&CACHE_CONTROL), Some("private, no-store"));

    // Unsupported MIME -> 422 asset_unsupported_mime_type.
    let gif = owner
        .upload_asset(&router, &game_id, "image/gif", b"GIF89a")
        .await;
    assert_eq!(gif.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(gif.code(), "asset_unsupported_mime_type");

    // Decoded payload > 256 KiB (still inside 384 KiB JSON body limit) -> 422 asset_too_large.
    let oversized_raw = vec![0u8; MAX_ASSET_BYTES + 1];
    let too_big = owner
        .upload_asset(&router, &game_id, "image/png", &oversized_raw)
        .await;
    assert_eq!(too_big.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(too_big.code(), "asset_too_large");

    // JSON body > 384 KiB -> 413 request_too_large.
    let huge_body = format!(
        r#"{{"mimeType":"image/png","dataBase64":"{}"}}"#,
        "A".repeat(384 * 1024 + 64)
    );
    let huge_reply = send(
        &router,
        authed(
            Request::post(format!("/api/games/{game_id}/assets")),
            &owner.cookie,
        )
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(huge_body))
        .unwrap(),
    )
    .await;
    assert_eq!(huge_reply.status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(huge_reply.code(), "request_too_large");
    assert_eq!(huge_reply.header(&CACHE_CONTROL), Some("private, no-store"));
}

#[tokio::test]
async fn archived_game_blocks_mutations_but_allows_owner_reads() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER, PASSWORD).await;
    let game_id = owner
        .create_game(&router, "create-arch", "Archivable", "private")
        .await;

    let svg = sample_svg(1);
    let up = owner
        .upload_asset(&router, &game_id, "image/svg+xml", &svg)
        .await;
    assert_eq!(up.status, StatusCode::CREATED);
    let asset_id = up.json()["assetId"].as_str().unwrap().to_owned();

    // Archive the game.
    owner
        .games_ok(
            &router,
            json!({"type": "setArchived", "operationId": "arch-1", "gameId": game_id, "archived": true}),
        )
        .await;

    // Upload and delete must fail with 409 game_archived + private, no-store.
    let post_archived = owner
        .upload_asset(&router, &game_id, "image/svg+xml", &sample_svg(2))
        .await;
    assert_eq!(post_archived.status, StatusCode::CONFLICT);
    assert_eq!(post_archived.code(), "game_archived");
    assert_eq!(
        post_archived.header(&CACHE_CONTROL),
        Some("private, no-store")
    );

    let del_archived = owner.delete_asset(&router, &game_id, &asset_id).await;
    assert_eq!(del_archived.status, StatusCode::CONFLICT);
    assert_eq!(del_archived.code(), "game_archived");
    assert_eq!(
        del_archived.header(&CACHE_CONTROL),
        Some("private, no-store")
    );

    // Owner can still inspect archived game's assets via GET list and GET blob.
    let list_archived = owner.list_assets(&router, &game_id).await;
    assert_eq!(list_archived.status, StatusCode::OK);
    assert_eq!(list_archived.json()["gameCount"], 1);

    let get_archived = owner.get_asset(&router, &game_id, &asset_id, None).await;
    assert_eq!(get_archived.status, StatusCode::OK);

    // Restore allows deletion again.
    owner
        .games_ok(
            &router,
            json!({"type": "setArchived", "operationId": "arch-2", "gameId": game_id, "archived": false}),
        )
        .await;
    let del_restored = owner.delete_asset(&router, &game_id, &asset_id).await;
    assert_eq!(del_restored.status, StatusCode::OK);
}

#[tokio::test]
async fn enforces_per_game_and_per_account_asset_quotas() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER, PASSWORD).await;
    let game_a = owner
        .create_game(&router, "q-game-a", "Quota A", "private")
        .await;

    // 1. Per-game count quota (32 assets).
    let mut first_svg = Vec::new();
    for i in 0..MAX_GAME_ASSETS {
        let svg = format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="{}" y="{}" width="10" height="10" fill="#68e5ca"/></svg>"##,
            i % 20,
            i / 20
        )
        .into_bytes();
        if i == 0 {
            first_svg = svg.clone();
        }
        let reply = owner
            .upload_asset(&router, &game_a, "image/svg+xml", &svg)
            .await;
        assert_eq!(reply.status, StatusCode::CREATED, "asset #{i}");
    }
    // 33rd distinct asset fails with 422 asset_quota_exceeded.
    let over_count = owner
        .upload_asset(
            &router,
            &game_a,
            "image/svg+xml",
            br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="31" cy="31" r="9" fill="#ffcb82"/></svg>"##,
        )
        .await;
    assert_eq!(over_count.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(over_count.code(), "asset_quota_exceeded");
    assert_eq!(over_count.header(&CACHE_CONTROL), Some("private, no-store"));

    // Idempotent re-upload of an existing asset at full 32/32 cap STILL returns 200 OK!
    let dedupe_at_cap = owner
        .upload_asset(&router, &game_a, "image/svg+xml", &first_svg)
        .await;
    assert_eq!(dedupe_at_cap.status, StatusCode::OK);

    // 2. Per-game byte quota (4 MiB): 16 * 256 KiB - overhead fits, 17th pushes over 4 MiB.
    let game_b = owner
        .create_game(&router, "q-game-b", "Quota B", "private")
        .await;
    for i in 0..16u8 {
        let png = sample_png(64, 64, 255 * 1024, i);
        let reply = owner
            .upload_asset(&router, &game_b, "image/png", &png)
            .await;
        assert_eq!(reply.status, StatusCode::CREATED, "big png #{i}");
    }
    let over_bytes = owner
        .upload_asset(
            &router,
            &game_b,
            "image/png",
            &sample_png(64, 64, 200 * 1024, 99),
        )
        .await;
    assert_eq!(over_bytes.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(over_bytes.code(), "asset_quota_exceeded");

    // 3. Per-account count quota (256 assets across games + templates).
    // Current account has 32 + 16 = 48 assets. Seed 207 template assets so account is at 255/256.
    let db = raw_db(&site);
    let owner_id: i64 = db
        .query_row(
            "SELECT id FROM accounts WHERE username = ?1",
            [MEMBER],
            |row| row.get(0),
        )
        .unwrap();
    db.execute(
        "INSERT INTO workspace_studio_templates
         (account_id, id, title, created_at, digest, definition, editor, dependencies, origin)
         VALUES (?1, '00000000-0000-4000-8000-000000000099', 'Seeded', 1, X'00', '{}', '{}', '{}', '{}')",
        [owner_id],
    )
    .unwrap();
    for i in 0..(MAX_ACCOUNT_ASSETS - 48 - 1) {
        let fake_id = format!("{i:064x}");
        db.execute(
            "INSERT INTO workspace_template_assets
             (account_id, template_id, asset_id, mime_type, width, height, bytes, created_at)
             VALUES (?1, '00000000-0000-4000-8000-000000000099', ?2, 'image/png', 1, 1, X'01', 1)",
            params![owner_id, fake_id],
        )
        .unwrap();
    }
    drop(db);

    let game_c = owner
        .create_game(&router, "q-game-c", "Quota C", "private")
        .await;
    // 256th account asset succeeds.
    let at_account_cap = owner
        .upload_asset(&router, &game_c, "image/svg+xml", &sample_svg(10))
        .await;
    assert_eq!(at_account_cap.status, StatusCode::CREATED);

    // 257th account asset fails with 422 asset_quota_exceeded.
    let over_account_cap = owner
        .upload_asset(&router, &game_c, "image/svg+xml", &sample_svg(11))
        .await;
    assert_eq!(over_account_cap.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(over_account_cap.code(), "asset_quota_exceeded");

    // Duplicating game_c at 256/256 would add 1 asset -> fails atomically with 422 game_storage_limit.
    let dup_blocked = owner
        .games_op(
            &router,
            json!({
                "type": "duplicateGame",
                "operationId": "dup-over-quota",
                "gameId": game_c,
            }),
        )
        .await;
    assert_eq!(dup_blocked.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(dup_blocked.code(), "game_storage_limit");
}

#[tokio::test]
async fn strict_non_owner_isolation_and_shared_revision_access() {
    let site = site().without_static();
    site.auth.create_member(OTHER_MEMBER, PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER, PASSWORD).await;
    let other = Client::new(&router, OTHER_MEMBER, PASSWORD).await;

    let game_id = owner
        .create_game(&router, "iso-create", "Shared Showcase", "private")
        .await;

    // Upload 3 assets: shared_id (in R1), draft_only_id (only in later draft), unused_id.
    let shared_up = owner
        .upload_asset(&router, &game_id, "image/svg+xml", &sample_svg(1))
        .await;
    let shared_id = shared_up.json()["assetId"].as_str().unwrap().to_owned();
    let draft_only_up = owner
        .upload_asset(&router, &game_id, "image/svg+xml", &sample_svg(2))
        .await;
    let draft_only_id = draft_only_up.json()["assetId"].as_str().unwrap().to_owned();
    let unused_up = owner
        .upload_asset(&router, &game_id, "image/svg+xml", &sample_svg(3))
        .await;
    let unused_id = unused_up.json()["assetId"].as_str().unwrap().to_owned();

    // Save draft v1 referencing shared_id, freeze R1.
    owner
        .games_ok(
            &router,
            json!({
                "type": "saveVersionedDraft",
                "operationId": "iso-svd-1",
                "gameId": game_id,
                "expectedDraftVersion": 0,
                "definition": lines_definition("Shared V1"),
                "editor": editor_with_assets(Some(&shared_id), None),
            }),
        )
        .await;
    let r1 = owner
        .games_ok(
            &router,
            json!({
                "type": "nameRevision",
                "operationId": "iso-nr-1",
                "gameId": game_id,
                "expectedDraftVersion": 1,
                "name": "Shared R1",
            }),
        )
        .await;
    let r1_id = r1["revisionId"].as_str().unwrap().to_owned();

    // Advance draft v2 to reference draft_only_id (unshared!).
    owner
        .games_ok(
            &router,
            json!({
                "type": "saveVersionedDraft",
                "operationId": "iso-svd-2",
                "gameId": game_id,
                "expectedDraftVersion": 1,
                "definition": lines_definition("Draft V2"),
                "editor": editor_with_assets(Some(&draft_only_id), None),
            }),
        )
        .await;

    // While private: non-owner is blocked on list, fetch, upload, delete.
    assert_eq!(
        other.list_assets(&router, &game_id).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        other
            .get_asset(&router, &game_id, &shared_id, None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        other
            .upload_asset(&router, &game_id, "image/svg+xml", &sample_svg(9))
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        other
            .delete_asset(&router, &game_id, &unused_id)
            .await
            .status,
        StatusCode::NOT_FOUND
    );

    // Make game public, but R1 is NOT shared yet -> non-owner still gets 404 on ALL assets.
    let vis = owner
        .games_ok(
            &router,
            json!({
                "type": "setVisibility",
                "operationId": "iso-pub",
                "gameId": game_id,
                "expectedVisibilityRevision": 1,
                "expectedContentRevision": 1,
                "visibility": "public",
            }),
        )
        .await;
    let vis_rev = vis["visibilityRevision"].as_i64().unwrap();
    assert_eq!(
        other
            .get_asset(&router, &game_id, &shared_id, None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        other
            .get_asset(&router, &game_id, &draft_only_id, None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );

    // Share R1 -> non-owner can read shared_id (and gets 304 on ETag), STILL blocked on draft_only_id, unused_id, and list!
    owner
        .games_ok(
            &router,
            json!({
                "type": "setRevisionSharing",
                "operationId": "iso-share-1",
                "gameId": game_id,
                "revisionId": r1_id,
                "expectedVisibilityRevision": vis_rev,
                "expectedShareVersion": 0,
                "shared": true,
            }),
        )
        .await;

    let shared_get = other.get_asset(&router, &game_id, &shared_id, None).await;
    assert_eq!(shared_get.status, StatusCode::OK);
    assert_eq!(shared_get.header(&VARY), Some("Cookie"));
    assert_eq!(
        shared_get.header(&CONTENT_SECURITY_POLICY),
        Some("default-src 'none'; sandbox")
    );
    let shared_304 = other
        .get_asset(
            &router,
            &game_id,
            &shared_id,
            Some(&format!("\"{shared_id}\"")),
        )
        .await;
    assert_eq!(shared_304.status, StatusCode::NOT_MODIFIED);

    assert_eq!(
        other
            .get_asset(&router, &game_id, &draft_only_id, None)
            .await
            .status,
        StatusCode::NOT_FOUND,
        "unshared draft asset on public game must stay private"
    );
    assert_eq!(
        other
            .get_asset(&router, &game_id, &unused_id, None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    // Non-owner probe for a missing 64-hex asset ID on a public game with shared revisions
    // returns 404 immediately with private, no-store.
    let missing_probe = other
        .get_asset(&router, &game_id, &"f".repeat(64), None)
        .await;
    assert_eq!(missing_probe.status, StatusCode::NOT_FOUND);
    assert_eq!(missing_probe.code(), "asset_not_found");
    assert_eq!(
        missing_probe.header(&CACHE_CONTROL),
        Some("private, no-store")
    );
    assert_eq!(
        other.list_assets(&router, &game_id).await.status,
        StatusCode::NOT_FOUND,
        "GET /assets listing is strictly owner-only"
    );

    // Cross-account CopyRevision copies ONLY shared_id (never owner's private draft_only_id or unused_id).
    let copied = other
        .games_ok(
            &router,
            json!({
                "type": "copyRevision",
                "operationId": "other-copy-r1",
                "gameId": game_id,
                "revisionId": r1_id,
                "title": "Copied Shared R1",
            }),
        )
        .await;
    let copied_game_id = copied["gameId"].as_str().unwrap().to_owned();
    let copied_list = other.list_assets(&router, &copied_game_id).await.json();
    assert_eq!(copied_list["gameCount"], 1);
    assert_eq!(copied_list["assets"][0]["assetId"], shared_id);
    assert_eq!(copied_list["assets"][0]["inUse"], true);

    // Unsharing R1 revokes non-owner read access on source game immediately.
    owner
        .games_ok(
            &router,
            json!({
                "type": "setRevisionSharing",
                "operationId": "iso-unshare-1",
                "gameId": game_id,
                "revisionId": r1_id,
                "expectedVisibilityRevision": vis_rev,
                "expectedShareVersion": 1,
                "shared": false,
            }),
        )
        .await;
    assert_eq!(
        other
            .get_asset(&router, &game_id, &shared_id, None)
            .await
            .status,
        StatusCode::NOT_FOUND
    );

    // Non-owner's copied game keeps its own independent copy of shared_id.
    assert_eq!(
        other
            .get_asset(&router, &copied_game_id, &shared_id, None)
            .await
            .status,
        StatusCode::OK
    );
}

#[tokio::test]
async fn duplicate_template_fork_delete_propagation_and_admin_ops_accounting() {
    let site = site().without_static();
    site.auth.create_root(ROOT, ROOT_PASSWORD).unwrap();
    let router = site.router();
    let owner = Client::new(&router, MEMBER, PASSWORD).await;
    let root_cookie = common::sign_in(router.clone(), ROOT, ROOT_PASSWORD).await;

    let get_ops = || async {
        let reply = send(
            &router,
            authed(Request::get("/api/admin/ops"), &root_cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(reply.status, StatusCode::OK);
        reply.json()
    };

    // Baseline ops snapshot: 0 assets, exact caps reported.
    let ops0 = get_ops().await;
    assert_eq!(ops0["storage"]["assets"]["totalAssets"], 0);
    assert_eq!(ops0["storage"]["assets"]["totalBytes"], 0);
    assert_eq!(ops0["storage"]["assets"]["templateAssets"], 0);
    assert_eq!(ops0["storage"]["assets"]["templateBytes"], 0);
    assert_eq!(
        ops0["storage"]["assets"]["perGameAssetCap"],
        MAX_GAME_ASSETS
    );
    assert_eq!(
        ops0["storage"]["assets"]["perGameByteCap"],
        MAX_GAME_ASSET_BYTES
    );
    assert_eq!(
        ops0["storage"]["assets"]["perAccountAssetCap"],
        MAX_ACCOUNT_ASSETS
    );
    assert_eq!(
        ops0["storage"]["assets"]["perAccountByteCap"],
        MAX_ACCOUNT_ASSET_BYTES
    );

    // Create game and upload 2 assets (sym_id referenced, extra_id unreferenced).
    let game_id = owner
        .create_game(&router, "prop-create", "Prop Game", "private")
        .await;
    let sym_png = sample_png(48, 48, 40, 0x33);
    let sym_id = owner
        .upload_asset(&router, &game_id, "image/png", &sym_png)
        .await
        .json()["assetId"]
        .as_str()
        .unwrap()
        .to_owned();
    let extra_webp = sample_webp(24, 24);
    let extra_id = owner
        .upload_asset(&router, &game_id, "image/webp", &extra_webp)
        .await
        .json()["assetId"]
        .as_str()
        .unwrap()
        .to_owned();

    // Save draft referencing sym_id plus a dangling logo assetId (tests graceful omission).
    let dangling_id = "e".repeat(64);
    let editor_str = editor_with_assets(Some(&sym_id), Some(&dangling_id));
    owner
        .games_ok(
            &router,
            json!({
                "type": "saveVersionedDraft",
                "operationId": "prop-svd",
                "gameId": game_id,
                "expectedDraftVersion": 0,
                "definition": lines_definition("Prop V1"),
                "editor": editor_str,
            }),
        )
        .await;
    let rev = owner
        .games_ok(
            &router,
            json!({
                "type": "nameRevision",
                "operationId": "prop-nr",
                "gameId": game_id,
                "expectedDraftVersion": 1,
                "name": "Prop R1",
            }),
        )
        .await;
    let rev_id = rev["revisionId"].as_str().unwrap().to_owned();

    // 1. duplicate_game copies ALL assets (both sym_id and extra_id).
    let dup = owner
        .games_ok(
            &router,
            json!({
                "type": "duplicateGame",
                "operationId": "prop-dup",
                "gameId": game_id,
            }),
        )
        .await;
    let dup_id = dup["gameId"].as_str().unwrap().to_owned();
    let dup_list = owner.list_assets(&router, &dup_id).await.json();
    assert_eq!(dup_list["gameCount"], 2);
    assert_eq!(dup_list["gameBytes"], sym_png.len() + extra_webp.len());
    assert_eq!(
        owner
            .get_asset(&router, &dup_id, &sym_id, None)
            .await
            .status,
        StatusCode::OK
    );
    assert_eq!(
        owner
            .get_asset(&router, &dup_id, &extra_id, None)
            .await
            .status,
        StatusCode::OK
    );

    // 2. SaveStudioTemplate (with sourceGameId) snapshots ONLY existing referenced asset (sym_id),
    // gracefully omitting dangling_id and ignoring unreferenced extra_id.
    let tpl_draft_id = "00000000-0000-4000-8000-000000000101";
    owner
        .games_ok(
            &router,
            json!({
                "type": "saveStudioTemplate",
                "templateId": tpl_draft_id,
                "sourceGameId": game_id,
                "title": "Draft Template",
                "definition": lines_definition("Prop V1"),
                "editor": editor_str,
            }),
        )
        .await;

    // 3. SaveStudioRevisionTemplate snapshots ONLY existing referenced asset (sym_id).
    let tpl_rev_id = "00000000-0000-4000-8000-000000000102";
    owner
        .games_ok(
            &router,
            json!({
                "type": "saveStudioRevisionTemplate",
                "templateId": tpl_rev_id,
                "gameId": game_id,
                "revisionId": rev_id,
                "title": "Revision Template",
            }),
        )
        .await;

    // 4. ForkStudioTemplate copies workspace_template_assets into the forked game.
    let forked = owner
        .games_ok(
            &router,
            json!({
                "type": "forkStudioTemplate",
                "operationId": "prop-fork",
                "templateId": tpl_draft_id,
                "title": "Forked From Template",
            }),
        )
        .await;
    let forked_id = forked["gameId"].as_str().unwrap().to_owned();
    let forked_list = owner.list_assets(&router, &forked_id).await.json();
    assert_eq!(forked_list["gameCount"], 1);
    assert_eq!(forked_list["assets"][0]["assetId"], sym_id);
    assert_eq!(
        owner
            .get_asset(&router, &forked_id, &sym_id, None)
            .await
            .body
            .as_ref(),
        sym_png.as_slice()
    );

    // 5. Verify GET /api/admin/ops accounting:
    // Games: game_id (2: sym + extra), dup_id (2: sym + extra), forked_id (1: sym) -> 5 game assets
    // Templates: tpl_draft_id (1: sym), tpl_rev_id (1: sym) -> 2 template assets
    // Total = 7 assets.
    let expected_game_bytes = (sym_png.len() + extra_webp.len()) * 2 + sym_png.len();
    let expected_tpl_bytes = sym_png.len() * 2;
    let expected_total_bytes = expected_game_bytes + expected_tpl_bytes;
    let ops1 = get_ops().await;
    assert_eq!(ops1["storage"]["assets"]["totalAssets"], 7);
    assert_eq!(
        ops1["storage"]["assets"]["totalBytes"],
        expected_total_bytes
    );
    assert_eq!(ops1["storage"]["assets"]["templateAssets"], 2);
    assert_eq!(
        ops1["storage"]["assets"]["templateBytes"],
        expected_tpl_bytes
    );

    let member_ledger = ops1["storage"]["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["username"] == MEMBER)
        .unwrap();
    assert_eq!(member_ledger["assetCount"], 7);
    assert_eq!(member_ledger["assetBytes"], expected_total_bytes);

    let root_ledger = ops1["storage"]["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["username"] == ROOT)
        .unwrap();
    assert_eq!(root_ledger["assetCount"], 0);
    assert_eq!(root_ledger["assetBytes"], 0);

    // 6. RemoveStudioTemplate cascades cleanly and deletes workspace_template_assets.
    for tpl_id in [tpl_draft_id, tpl_rev_id] {
        owner
            .games_ok(
                &router,
                json!({"type": "removeStudioTemplate", "templateId": tpl_id}),
            )
            .await;
    }

    // 7. delete_game cleans up workspace_game_assets explicitly.
    for (idx, gid) in [&game_id, &dup_id, &forked_id].into_iter().enumerate() {
        owner
            .games_ok(
                &router,
                json!({
                    "type": "deleteGame",
                    "operationId": format!("prop-del-{idx}"),
                    "gameId": gid,
                }),
            )
            .await;
    }

    // Ops accounting returns to zero!
    let ops2 = get_ops().await;
    assert_eq!(ops2["storage"]["assets"]["totalAssets"], 0);
    assert_eq!(ops2["storage"]["assets"]["totalBytes"], 0);
    assert_eq!(ops2["storage"]["assets"]["templateAssets"], 0);
    assert_eq!(ops2["storage"]["assets"]["templateBytes"], 0);

    let member_after = ops2["storage"]["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["username"] == MEMBER)
        .unwrap();
    assert_eq!(member_after["assetCount"], 0);
    assert_eq!(member_after["assetBytes"], 0);
}

#[tokio::test]
async fn unauthenticated_and_cross_origin_requests_are_rejected() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER, PASSWORD).await;
    let game_id = owner
        .create_game(&router, "auth-create", "Auth Check", "private")
        .await;
    let fake_asset = "a".repeat(64);

    // Unauthenticated GET /assets -> 401.
    let unauth = send(
        &router,
        Request::get(format!("/api/games/{game_id}/assets"))
            .header(HOST, HOST_NAME)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(unauth.status, StatusCode::UNAUTHORIZED);

    // Cross-origin POST -> 403 forbidden_origin.
    let cross_origin_post = send(
        &router,
        Request::post(format!("/api/games/{game_id}/assets"))
            .header(HOST, HOST_NAME)
            .header(ORIGIN, "http://evil.test")
            .header(CONTENT_TYPE, "application/json")
            .header(COOKIE, &owner.cookie)
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(cross_origin_post.status, StatusCode::FORBIDDEN);
    assert_eq!(cross_origin_post.code(), "forbidden_origin");

    // Cross-origin DELETE -> 403 forbidden_origin.
    let cross_origin_del = send(
        &router,
        Request::delete(format!("/api/games/{game_id}/assets/{fake_asset}"))
            .header(HOST, HOST_NAME)
            .header(ORIGIN, "http://evil.test")
            .header(CONTENT_TYPE, "application/json")
            .header(COOKIE, &owner.cookie)
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(cross_origin_del.status, StatusCode::FORBIDDEN);
    assert_eq!(cross_origin_del.code(), "forbidden_origin");

    // Missing Origin on POST -> 403 forbidden_origin.
    let no_origin_post = send(
        &router,
        Request::post(format!("/api/games/{game_id}/assets"))
            .header(HOST, HOST_NAME)
            .header(CONTENT_TYPE, "application/json")
            .header(COOKIE, &owner.cookie)
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(no_origin_post.status, StatusCode::FORBIDDEN);
    assert_eq!(no_origin_post.code(), "forbidden_origin");

    // Same-origin POST with missing Content-Type -> 415 unsupported_media_type.
    let no_ct_post = send(
        &router,
        Request::post(format!("/api/games/{game_id}/assets"))
            .header(HOST, HOST_NAME)
            .header(ORIGIN, ORIGIN_VALUE)
            .header(COOKIE, &owner.cookie)
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(no_ct_post.status, StatusCode::UNSUPPORTED_MEDIA_TYPE);
}

#[tokio::test]
async fn malformed_utf8_asset_paths_return_400_with_private_no_store() {
    let site = site().without_static();
    let router = site.router();
    let owner = Client::new(&router, MEMBER, PASSWORD).await;
    let game_id = owner
        .create_game(&router, "bad-path-create", "Path Check", "private")
        .await;

    for (method, uri, body) in [
        ("GET", "/api/games/%FF/assets".to_owned(), Body::empty()),
        (
            "GET",
            format!("/api/games/{game_id}/assets/%FF"),
            Body::empty(),
        ),
        ("POST", "/api/games/%FF/assets".to_owned(), Body::from("{}")),
        (
            "DELETE",
            format!("/api/games/{game_id}/assets/%FF"),
            Body::from("{}"),
        ),
    ] {
        let mut builder = authed(Request::builder().method(method).uri(&uri), &owner.cookie);
        if matches!(method, "POST" | "DELETE") {
            builder = builder.header(CONTENT_TYPE, "application/json");
        }
        let reply = send(&router, builder.body(body).unwrap()).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{method} {uri}");
        assert_eq!(reply.code(), "invalid_asset_request", "{method} {uri}");
        assert_eq!(
            reply.header(&CACHE_CONTROL),
            Some("private, no-store"),
            "{method} {uri}"
        );
    }
}
