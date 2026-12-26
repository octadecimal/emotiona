//! Visual kits in exported archives and PAR sheets, driven over HTTP.

use crate::common;

use std::{
    sync::{Mutex, mpsc},
    time::Duration,
};

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{
        HeaderMap, StatusCode,
        header::{CONTENT_SECURITY_POLICY, ETAG},
    },
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use common::{MEMBER, PASSWORD, TestSite, same_origin, sign_in, signed_in, site};
use emotiona_api::RunGate;
use emotiona_contract::{Amount, Share, resolution::resolve_lines, round::play_resolved_round};
use emotiona_export::{RunPackage, read_run_package, visual_kit::png::crc32_ieee};
use serde_json::{Value, json};
use tokio::{
    net::TcpListener,
    sync::{mpsc::unbounded_channel, oneshot},
    task::JoinHandle,
};
use tower::ServiceExt as _;

const JOBS: &str = "/api/generation/jobs";
const DRAFT_SHEET: &str = "/api/studio/par-sheet";
const CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
const CSP_WITH_IMAGES: &str = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

async fn send(
    router: &Router,
    method: &str,
    path: &str,
    body: Value,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let request = same_origin(method, path)
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = router.clone().oneshot(request).await.unwrap();
    let (parts, body) = response.into_parts();
    let bytes = to_bytes(body, 8 * 1024 * 1024).await.unwrap().to_vec();
    (parts.status, parts.headers, bytes)
}

async fn ok(router: &Router, method: &str, path: &str, body: Value) -> Vec<u8> {
    let (status, _, bytes) = send(router, method, path, body).await;
    assert!(
        status.is_success(),
        "{method} {path}: {status} {}",
        String::from_utf8_lossy(&bytes[..bytes.len().min(1024)])
    );
    bytes
}

async fn ok_json(router: &Router, method: &str, path: &str, body: Value) -> Value {
    serde_json::from_slice(&ok(router, method, path, body).await).unwrap()
}

async fn error(router: &Router, path: &str, body: Value) -> (StatusCode, Value) {
    let (status, _, bytes) = send(router, "POST", path, body).await;
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    (status, body["error"].clone())
}

fn id(value: u32) -> String {
    format!("{value:032x}")
}

/// Runs the job worker beside the in-process router.
struct Worker {
    stop: oneshot::Sender<()>,
    server: JoinHandle<std::io::Result<bool>>,
}

impl Worker {
    async fn start(site: &TestSite) -> Self {
        let (stop, shutdown) = oneshot::channel();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let server = tokio::spawn(emotiona_api::serve(
            listener,
            site.config(),
            async {
                shutdown.await.unwrap();
            },
            Duration::from_secs(5),
        ));
        Self { stop, server }
    }

    async fn stop(self) {
        self.stop.send(()).unwrap();
        self.server.await.unwrap().unwrap();
    }
}

struct Games<'a> {
    router: &'a Router,
    context: String,
}

impl<'a> Games<'a> {
    async fn open(router: &'a Router) -> Self {
        let games = ok_json(router, "GET", "/api/games", Value::Null).await;
        Self {
            router,
            context: games["context"].as_str().unwrap().to_owned(),
        }
    }

    async fn op(&self, operation: Value) -> Value {
        let body = json!({"version":1,"context":self.context,"operation":operation});
        ok_json(self.router, "POST", "/api/games", body).await
    }

    async fn create(&self, key: &str) -> String {
        let game = self
            .op(json!({"type":"create","operationId":key,"title":"Kit Game","visibility":"private"}))
            .await;
        game["gameId"].as_str().unwrap().to_owned()
    }

    async fn save(&self, game: &str, version: u32, editor: Option<&Value>) -> Value {
        self.op(json!({
            "type":"saveVersionedDraft","operationId":format!("save-{version}"),"gameId":game,
            "expectedDraftVersion":version,"definition":definition().to_string(),
            "editor":editor.map(Value::to_string),
        }))
        .await
    }

    async fn upload(&self, game: &str, mime: &str, bytes: &[u8]) -> String {
        let body = json!({"mimeType":mime,"dataBase64":STANDARD.encode(bytes)});
        let path = format!("/api/games/{game}/assets");
        let asset = ok_json(self.router, "POST", &path, body).await;
        asset["assetId"].as_str().unwrap().to_owned()
    }
}

fn png(size: u32) -> Vec<u8> {
    let chunk = |kind: &[u8; 4], data: &[u8]| {
        let mut out = (data.len() as u32).to_be_bytes().to_vec();
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        out.extend_from_slice(&crc32_ieee(&[kind, data]).to_be_bytes());
        out
    };
    let mut header = [size.to_be_bytes(), size.to_be_bytes()].concat();
    header.extend_from_slice(&[8, 6, 0, 0, 0]);
    let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    out.extend(chunk(b"IHDR", &header));
    out.extend(chunk(b"IDAT", &[0x78, 0x9C, 0x63, 0, 0, 0, 1, 0, 1]));
    out.extend(chunk(b"IEND", &[]));
    out
}

fn svg(fill: &str) -> Vec<u8> {
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="{fill}"/></svg>"##
    )
    .into_bytes()
}

/// Hold & Spin math with symbol IDs that only the contract's ID rule accepts. Only the
/// feature mode draws `GEM`.
fn definition() -> Value {
    json!({
        "version":1,"evaluatorVersion":8,"streamVersion":1,"id":"kit","modeId":"base",
        "dimensions":{"reels":4,"rows":2},
        "modes":[
            {
                "id":"base","symbols":["A.B","_A"],
                "independentWeights":[["A.B",50],["_A",50]],
                "lines":[{"id":"top","rows":[0,0,0,0]}],
                "awards":[{"symbolId":"A.B","count":3,"amount":["1"],"quantize":"exact"}],
                "winRules":{
                    "between":"sum","stack":"highest","wilds":[],"multipliers":[],
                    "rules":[{
                        "id":"paylines","kind":"line","direction":"left-to-right","minimum":3,
                        "priority":10,"exclusive":false,"overlap":true,
                        "within":"highest-per-path","symbols":["A.B"],"awards":[]
                    }]
                }
            },
            {
                "id":"hold-spin","parent":"base","symbols":["A.B","_A","GEM"],
                "independentWeights":[["A.B",30],["_A",60],["GEM",10]],
                "gridEffects":{
                    "repeat":"none","limit":0,
                    "actions":[{
                        "id":"lock-coins","kind":"lock","scope":"feature",
                        "select":{"kind":"symbol","id":"_A"},"values":[["2000000",1],["5000000",1]]
                    }]
                }
            }
        ],
        "features":[{
            "modeId":"hold-spin","priority":10,
            "trigger":{"symbolId":"_A","from":["base"],"entryThreshold":3,"timing":"initial"},
            "behavior":{
                "kind":"reset","initialSpins":3,"carryTriggerHolds":true,"fullGridBonus":"10000000",
                "multiplier":{"initial":1,"increment":0,"stepOn":"spin","resetPerSpin":false,"multiplyCoins":false}
            }
        }]
    })
}

fn theme(preset: &str, logo: Option<&str>) -> Value {
    let mut theme = json!({
        "presetId":preset,
        "palette":{
            "cabinetBg":"#14110E","cabinetBorder":"#4a3b22","reelBg":"#0c0a08","cellBg":"#1c1711",
            "cellBorder":"#3d301c","accentColor":"#e8b954","winGlowColor":"#ffd97d",
            "featureAccentColor":"#d98a4e"
        },
        "symbolFrame":"rounded","badgeStyle":"solid","defaultArtworkFit":"contain"
    });
    if let Some(logo) = logo {
        theme["logoAssetId"] = json!(logo);
    }
    theme
}

fn symbol(id: &str, name: &str, asset: Option<&str>) -> Value {
    let mut symbol = json!({"id":id,"name":name,"color":"#F7D06B","icon":"★","role":"ignored"});
    if let Some(asset) = asset {
        symbol["artwork"] = json!({"assetId":asset,"fit":"cover"});
    }
    symbol
}

/// A run over [`definition`] that keeps one payout. `source` adds its game or revision.
fn submission(run: u32, source: Value) -> Value {
    let definition = definition();
    let snapshot = resolve_lines(&definition.to_string()).unwrap();
    let cap = Amount(100_000_000);
    let payout = (0..16_u64)
        .find_map(|ordinal| {
            let mut seed = [0; 32];
            seed[24..].copy_from_slice(&ordinal.to_be_bytes());
            play_resolved_round(&snapshot, seed, snapshot.default_rules(Some(cap)))
                .ok()?
                .allocation_payout()
        })
        .unwrap();
    let mut body = json!({
        "version":1,"owner":MEMBER,"id":id(run),"driver":"lines-generation-v1",
        "plan":{"cap":cap,"ranges":[],"exacts":[{"payout":payout,"probability":Share::new(1,1)}]},
        "settings":{
            "seedPrefix":vec![0;24],"seedBudget":16,"evidenceSeeds":16,"enumerationLimit":1,
            "maxRetained":16
        }
    });
    if source.get("revision").is_none() {
        body["draft"] = definition;
    }
    for (key, value) in source.as_object().unwrap() {
        body[key] = value.clone();
    }
    body
}

/// Submit a run, wait for it, and return `(input digest, result digest)`.
async fn finish_run(router: &Router, run: u32, source: Value) -> (String, String) {
    ok(router, "POST", JOBS, submission(run, source)).await;
    let digest = |headers: &HeaderMap| headers[ETAG].to_str().unwrap().trim_matches('"').to_owned();
    let path = format!("{JOBS}/{}", id(run));
    let result = tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            let (status, headers, _) =
                send(router, "GET", &format!("{path}/result"), Value::Null).await;
            if status == StatusCode::OK {
                break digest(&headers);
            }
            assert_eq!(status, StatusCode::NOT_FOUND);
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("the run should finish");
    let (_, headers, _) = send(router, "GET", &format!("{path}/input"), Value::Null).await;
    (digest(&headers), result)
}

fn package_request(package: u32, digests: &(String, String), supplements: Value) -> Value {
    json!({
        "owner":MEMBER,"id":id(package),"kind":"verified","inputDigest":digests.0,
        "resultDigest":digests.1,"supplements":supplements
    })
}

async fn export(
    router: &Router,
    run: u32,
    package: u32,
    digests: &(String, String),
    supplements: Value,
) -> Vec<u8> {
    let packages = format!("{JOBS}/{}/packages", id(run));
    ok(
        router,
        "POST",
        &packages,
        package_request(package, digests, supplements),
    )
    .await;
    let path = format!("{packages}/{}", id(package));
    ok(router, "GET", &path, Value::Null).await
}

async fn readiness(router: &Router, run: u32, digests: &(String, String)) -> Value {
    ok_json(
        router,
        "POST",
        &format!("{JOBS}/{}/package-readiness", id(run)),
        json!({"owner":MEMBER,"inputDigest":digests.0,"resultDigest":digests.1}),
    )
    .await
}

fn run_sheet(digests: &(String, String), format: &str, visual: Option<bool>) -> Value {
    let mut body = json!({
        "owner":MEMBER,"inputDigest":digests.0,"resultDigest":digests.1,"format":format
    });
    if let Some(visual) = visual {
        body["includeVisualKit"] = json!(visual);
    }
    body
}

fn kit_symbols(package: &RunPackage) -> Vec<(&str, &str)> {
    package
        .visual_kit
        .as_ref()
        .unwrap()
        .manifest
        .symbols
        .iter()
        .map(|symbol| (symbol.id.as_str(), symbol.name.as_str()))
        .collect()
}

#[tokio::test]
async fn visual_kit_export_packages_the_saved_draft_without_drifted_symbols() {
    let site = site();
    let owner = signed_in(site.router(), &site.sign_in().await);
    let worker = Worker::start(&site).await;
    let games = Games::open(&owner).await;
    let game = games.create("game").await;
    let logo = games.upload(&game, "image/svg+xml", &svg("#e8b954")).await;
    let ace = games.upload(&game, "image/png", &png(8)).await;
    let gem = games.upload(&game, "image/png", &png(9)).await;
    let drifted = games.upload(&game, "image/png", &png(10)).await;
    let editor = json!({
        "themeKit":theme("obsidian-gold", Some(&logo)),
        "symbols":[
            symbol("_A", "Coin", None),
            symbol("REMOVED", "No longer in the math", Some(&drifted)),
            symbol("GEM", "Feature Gem", Some(&gem)),
            symbol("A.B", "=HYPERLINK(\"http://x\")", Some(&ace)),
        ]
    });
    games.save(&game, 0, Some(&editor)).await;
    let digests = finish_run(&owner, 1, json!({"gameId":game})).await;

    let ready = readiness(&owner, 1, &digests).await;
    assert_eq!(ready["visualKitAvailable"], true);
    assert_eq!(ready["visualKitAssetCount"], 3);

    let plain = export(&owner, 1, 11, &digests, json!({})).await;
    let visual = export(
        &owner,
        1,
        12,
        &digests,
        json!({"mathReport":true,"replayEvidence":true,"visualKit":true}),
    )
    .await;
    let package = read_run_package(visual.as_slice(), None).unwrap();
    assert_eq!(package.version, 9);
    assert_eq!(
        kit_symbols(&package),
        [
            ("A.B", "=HYPERLINK(\"http://x\")"),
            ("GEM", "Feature Gem"),
            ("_A", "Coin"),
        ]
    );
    let kit = package.visual_kit.as_ref().unwrap();
    assert_eq!(kit.manifest.theme_kit.palette.cabinet_bg, "#14110e");
    let mut assets = [&logo, &ace, &gem];
    assets.sort();
    assert!(kit.assets.keys().eq(assets));

    // The math behind both packages is the same frozen run.
    let plain_package = read_run_package(plain.as_slice(), None).unwrap();
    assert!(plain_package.version < 9 && plain_package.visual_kit.is_none());
    assert_eq!(plain_package.run_hash, package.run_hash);

    let path = format!("{JOBS}/{}/par-sheet", id(1));
    for format in ["json", "markdown", "csv", "html"] {
        // Leaving the option out and sending `false` give the same bytes.
        let (status, headers, omitted) =
            send(&owner, "POST", &path, run_sheet(&digests, format, None)).await;
        assert_eq!(status, StatusCode::OK);
        let disabled = ok(
            &owner,
            "POST",
            &path,
            run_sheet(&digests, format, Some(false)),
        )
        .await;
        assert_eq!(omitted, disabled, "{format}");
        let omitted = String::from_utf8(omitted).unwrap();
        assert!(!omitted.contains("data:image") && !omitted.contains("isualKit"));

        let (status, visual_headers, sheet) = send(
            &owner,
            "POST",
            &path,
            run_sheet(&digests, format, Some(true)),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let sheet = String::from_utf8(sheet).unwrap();
        assert!(sheet.contains("obsidian-gold"), "{format}");
        assert!(!sheet.contains("No longer in the math"), "{format}");
        match format {
            "html" => {
                assert_eq!(headers[CONTENT_SECURITY_POLICY], CSP);
                assert_eq!(visual_headers[CONTENT_SECURITY_POLICY], CSP_WITH_IMAGES);
                assert_eq!(sheet.matches("<img ").count(), 3);
            }
            "json" => {
                let sheet: Value = serde_json::from_str(&sheet).unwrap();
                assert_eq!(sheet["visuals"]["assets"].as_object().unwrap().len(), 3);
                assert_eq!(sheet["visuals"]["symbols"][0]["assetId"], json!(ace));
            }
            "csv" => assert!(sheet.contains("\"'=HYPERLINK(\"\"http://x\"\")\"")),
            _ => {}
        }
    }

    // Presentation edits never touch the frozen math or a package without a kit.
    games.save(&game, 1, Some(&json!({"symbols":[]}))).await;
    assert_eq!(export(&owner, 1, 13, &digests, json!({})).await, plain);
    worker.stop().await;
}

#[tokio::test]
async fn visual_kit_export_uses_the_frozen_revision_not_the_current_draft() {
    let site = site();
    let owner = signed_in(site.router(), &site.sign_in().await);
    let worker = Worker::start(&site).await;
    let games = Games::open(&owner).await;
    let game = games.create("game").await;
    let art = games.upload(&game, "image/png", &png(8)).await;
    let editor = |preset: &str, name: &str, art| json!({"themeKit":theme(preset, None),"symbols":[symbol("_A", name, art)]});
    let saved = games
        .save(
            &game,
            0,
            Some(&editor("arctic-crystal", "Frozen", Some(&art))),
        )
        .await;
    let named = games
        .op(json!({
            "type":"nameRevision","operationId":"name","gameId":game,"expectedDraftVersion":1,
            "name":"R1"
        }))
        .await;
    games
        .save(&game, 1, Some(&editor("neon-arcade", "Newer", None)))
        .await;
    let revision = json!({
        "gameId":game,"revisionId":named["revisionId"],"mathHash":saved["dependencies"]["mathHash"]
    });
    let digests = finish_run(&owner, 1, json!({"revision":revision})).await;

    assert_eq!(
        readiness(&owner, 1, &digests).await["visualKitAssetCount"],
        1
    );
    let bytes = export(&owner, 1, 11, &digests, json!({"visualKit":true})).await;
    let package = read_run_package(bytes.as_slice(), None).unwrap();
    assert_eq!(kit_symbols(&package), [("_A", "Frozen")]);
    assert_eq!(
        package.origin.revision_id.as_deref(),
        named["revisionId"].as_str()
    );
    let sheet = ok(
        &owner,
        "POST",
        &format!("{JOBS}/{}/par-sheet", id(1)),
        run_sheet(&digests, "markdown", Some(true)),
    )
    .await;
    let sheet = String::from_utf8(sheet).unwrap();
    assert!(sheet.contains("arctic-crystal") && !sheet.contains("neon-arcade"));
    worker.stop().await;
}

#[tokio::test]
async fn visual_kit_export_is_blocked_without_a_usable_saved_editor() {
    let site = site();
    let owner = signed_in(site.router(), &site.sign_in().await);
    let worker = Worker::start(&site).await;
    let games = Games::open(&owner).await;
    let no_editor = games.create("no-editor").await;
    let invalid = games.create("invalid").await;
    let mut broken = theme("custom", None);
    broken["palette"]["cellBg"] = json!("url(x)");
    games
        .save(&invalid, 0, Some(&json!({"themeKit":broken})))
        .await;

    for (run, source) in [
        (1, json!({})),
        (2, json!({"gameId":no_editor})),
        (3, json!({"gameId":invalid})),
    ] {
        let digests = finish_run(&owner, run, source).await;
        let ready = readiness(&owner, run, &digests).await;
        assert_eq!(ready["visualKitAvailable"], false);
        assert_eq!(ready["visualKitAssetCount"], 0);
        assert!(ready["verifiedBlock"].is_null());

        let packages = format!("{JOBS}/{}/packages", id(run));
        let request = package_request(10 + run, &digests, json!({"visualKit":true}));
        let (status, body) = error(&owner, &packages, request).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(body["code"], "package_verification_failed");
        // The failed attempt leaves nothing behind, so its ID still works.
        export(&owner, run, 10 + run, &digests, json!({})).await;
    }

    // A math sheet never depends on having a kit.
    let digests = finish_run(&owner, 4, json!({})).await;
    let (status, headers, sheet) = send(
        &owner,
        "POST",
        &format!("{JOBS}/{}/par-sheet", id(4)),
        run_sheet(&digests, "html", Some(true)),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[CONTENT_SECURITY_POLICY], CSP);
    assert!(!String::from_utf8(sheet).unwrap().contains("Visual Theme"));
    worker.stop().await;
}

fn draft_sheet(format: &str, extra: Value) -> Value {
    let mut body = json!({"draft":definition(),"format":format});
    for (key, value) in extra.as_object().unwrap() {
        body[key] = value.clone();
    }
    body
}

#[tokio::test]
async fn visual_kit_export_renders_unsaved_drafts_from_stored_assets_only() {
    let site = site();
    site.auth.create_member("other", PASSWORD).unwrap();
    let app = site.router();
    let owner = signed_in(app.clone(), &site.sign_in().await);
    let other = signed_in(app.clone(), &sign_in(app, "other", PASSWORD).await);
    let games = Games::open(&owner).await;
    let game = games.create("game").await;
    let art = games.upload(&game, "image/png", &png(8)).await;
    let logo = games.upload(&game, "image/svg+xml", &svg("#e8b954")).await;
    let inline = STANDARD.encode(b"client supplied bytes");
    let mut ace = symbol("A.B", "+Ace", Some(&art));
    ace["artwork"]["dataBase64"] = json!(inline);
    let visual_draft = json!({
        "themeKit":theme("neon-arcade", Some(&logo)),
        "symbols":[ace, symbol("UNKNOWN", "Not drawn", None)],
        "assets":{(art.clone()):{"dataBase64":inline}}
    });
    let html = async |router: &Router, extra: Value| {
        let (status, headers, bytes) =
            send(router, "POST", DRAFT_SHEET, draft_sheet("html", extra)).await;
        let text = String::from_utf8(bytes).unwrap();
        assert_eq!(status, StatusCode::OK, "{text}");
        let csp = headers[CONTENT_SECURITY_POLICY].to_str().unwrap();
        assert_eq!(
            csp == CSP_WITH_IMAGES,
            text.contains("Visual Theme &amp; Symbol Artwork")
        );
        assert!(!text.contains(&inline) && !text.contains("Not drawn"));
        text
    };

    // Without a game, the theme renders and asset references are ignored.
    let unsaved = html(
        &owner,
        json!({"includeVisualKit":true,"visualDraft":visual_draft}),
    )
    .await;
    assert!(unsaved.contains("neon-arcade") && unsaved.contains("+Ace"));
    assert!(!unsaved.contains("<img "));

    let request = json!({"includeVisualKit":true,"gameId":game,"visualDraft":visual_draft});
    let linked = html(&owner, request.clone()).await;
    assert_eq!(linked.matches("<img ").count(), 2);
    assert!(linked.contains(&STANDARD.encode(png(8))));
    // Another member cannot read a private game's artwork by naming its ID.
    let foreign = html(&other, request).await;
    assert!(foreign.contains("neon-arcade") && !foreign.contains("<img "));

    let csv = ok(
        &owner,
        "POST",
        DRAFT_SHEET,
        draft_sheet(
            "csv",
            json!({"includeVisualKit":true,"visualDraft":visual_draft}),
        ),
    )
    .await;
    assert!(
        String::from_utf8(csv)
            .unwrap()
            .contains("\r\nA.B,'+Ace,#f7d06b,")
    );

    // Without `visualDraft`, the owner's saved draft supplies the kit.
    games
        .save(
            &game,
            0,
            Some(&json!({"themeKit":theme("crimson-royal", None),"symbols":[]})),
        )
        .await;
    let saved = json!({"includeVisualKit":true,"gameId":game});
    assert!(html(&owner, saved.clone()).await.contains("crimson-royal"));
    assert!(!html(&other, saved).await.contains("Visual Theme"));

    // Visual inputs change nothing unless the sheet asks for them.
    for format in ["json", "markdown", "csv", "html"] {
        let plain = ok(&owner, "POST", DRAFT_SHEET, draft_sheet(format, json!({}))).await;
        let unused = json!({"gameId":game,"visualDraft":visual_draft,"includeVisualKit":false});
        let unused = ok(&owner, "POST", DRAFT_SHEET, draft_sheet(format, unused)).await;
        assert_eq!(plain, unused, "{format}");
    }
}

/// A draft sheet authenticates before it waits for its run, so the session can end
/// before the sheet reads the saved game.
#[tokio::test]
async fn visual_kit_export_rechecks_the_session_before_reading_a_draft_kit() {
    let mut site = site();
    let (entered, mut waiting) = unbounded_channel();
    let (release, released) = mpsc::channel();
    let released = Mutex::new(released);
    site.gate = Some(RunGate::new(move || {
        entered.send(()).unwrap();
        let _ = released.lock().unwrap().recv();
    }));
    let app = site.router();
    let owner = signed_in(app.clone(), &site.sign_in().await);
    let games = Games::open(&owner).await;
    let game = games.create("game").await;
    let art = games.upload(&game, "image/png", &png(8)).await;
    let editor = json!({
        "themeKit":theme("crimson-royal", None),
        "symbols":[symbol("A.B", "Private Ace", Some(&art))]
    });
    games.save(&game, 0, Some(&editor)).await;
    let artwork = STANDARD.encode(png(8));

    let requests = [
        json!({"includeVisualKit":true,"gameId":game}),
        json!({"includeVisualKit":true,"gameId":game,"visualDraft":editor}),
    ];
    for request in requests {
        for end in ["none", "sign-out", "disabled", "expired"] {
            let owner = signed_in(app.clone(), &site.sign_in().await);
            let revoke = async {
                waiting.recv().await.unwrap();
                match end {
                    "sign-out" => {
                        ok(&owner, "POST", "/api/auth/logout", Value::Null).await;
                    }
                    "disabled" => {
                        site.auth.set_disabled(MEMBER, true).unwrap();
                    }
                    "expired" => site.advance(43_200),
                    _ => {}
                }
                release.send(()).unwrap();
            };
            let sheet = draft_sheet("html", request.clone());
            let ((status, _, bytes), ()) =
                tokio::join!(send(&owner, "POST", DRAFT_SHEET, sheet), revoke);
            let text = String::from_utf8(bytes).unwrap();
            if end == "none" {
                assert_eq!(status, StatusCode::OK, "{text}");
                assert!(text.contains("Private Ace") && text.contains(&artwork));
                continue;
            }
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{end}: {request}");
            assert!(!text.contains("Private Ace") && !text.contains(&artwork));
            let body: Value = serde_json::from_str(&text).unwrap();
            assert_eq!(body["error"]["code"], "unauthenticated", "{end}");
            if end == "disabled" {
                site.auth.set_disabled(MEMBER, false).unwrap();
            }
        }
    }
}

#[tokio::test]
async fn visual_kit_export_rejects_malformed_draft_visuals() {
    let site = site();
    let owner = signed_in(site.router(), &site.sign_in().await);
    let mut broken = theme("custom", None);
    broken["palette"]["cellBg"] = json!("red");
    for (extra, code, path) in [
        (
            json!({"includeVisualKit":true,"visualDraft":{"themeKit":broken}}),
            "invalid_par_sheet_visuals",
            "/visualDraft",
        ),
        (
            json!({"includeVisualKit":true,"visualDraft":{"symbols":[symbol("_A", "a\u{7}b", None)]}}),
            "invalid_par_sheet_visuals",
            "/visualDraft",
        ),
        (
            json!({"includeVisualKit":true,"gameId":"../../etc"}),
            "invalid_par_sheet_game",
            "/gameId",
        ),
        (
            json!({"includeVisualKit":true,"visualDraft":"text"}),
            "invalid_par_sheet_request",
            "/",
        ),
    ] {
        let (status, body) = error(&owner, DRAFT_SHEET, draft_sheet("html", extra)).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(body["code"], code);
        assert_eq!(body["path"], path);
    }
}
