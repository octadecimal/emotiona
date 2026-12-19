# Custom Symbol Artwork Upload & Visual Theme Kit

**Status:** proposed

Authorized by the owner on Dec 18, 2026 for cleanest modern architecture with zero backwards-compatibility shims (preserving existing `v1..=v8` `.tar` archives, `mathHash`/`planHash`/`runHash`/`distributionHash` digests, and non-artwork PAR sheets 100% byte-identical), isolated worktree subagent slices under one coordinator thread, local-first adversary reviews, and merge on green across the plan and all slices.

[Planning index](../plans.md) · [Studio game configuration](studio-game.md) · [Studio Interactive Playtest](studio-playtest.md) · [Human-readable PAR sheet export](par-sheet-export.md) · [TypeScript consumer SDK and offline drop-to-verify player](consumer-sdk-verify-player.md) · [Admin Ops and Worker Observability Dashboard](admin-ops-observability.md)

**Goal** Enable Studio designers to upload strictly validated/sanitized custom symbol artwork (PNG, WebP, and allowlist-sanitized SVG) and optional game logo artwork per saved game, and author a cohesive **Visual Theme Kit** (curated presets, hex palette tokens, symbol frame/badge/fit styling) rendered consistently across Studio's Overview, Symbols, Reels, Paytable, Paylines, Win Rules, Features, Playtest cabinet, Analyze breakdown, Parameter Sweep, Round Replay, PAR sheets (JSON, Markdown, CSV, and print-ready HTML), verified `v9` `.tar` consumer archives, `@emotiona/consumer`, and the standalone offline `/verify` player—with **zero impact on deterministic math identity** and **zero regression on non-artwork games**.

## Why

1. **Symbols and cabinets currently rely solely on monochrome text/emoji or hardcoded starter vectors:** [symbol-glyph.tsx](../../apps/studio/src/studio-preview/symbol-glyph.tsx) maps only built-in `symbolVectors` keys or text strings, and [playtest.css](../../apps/studio/src/playtest/playtest.css) / [symbols.css](../../apps/studio/src/studio-preview/symbols.css) hardcode a single slate palette. Designers pitching or prototyping real themes cannot upload bespoke symbol art, set a cohesive cabinet color system, or deliver branded Playtest demos and PAR sheets.
2. **Untrusted image and SVG uploads demand defense-in-depth at every trust boundary:** Accepting arbitrary images or SVGs without structural parsing, strict allowlist sanitization, and browser isolation risks XSS via inline SVG scripts/event handlers, SSRF/data exfiltration via external SVG URIs, PNG/WebP decompression bombs, polyglot payloads, and storage exhaustion. Every asset must be structurally verified and canonically re-serialized in pure Rust, served with `sandbox` CSP + `nosniff`, and rendered exclusively via `<img src>` (never inline DOM SVG injection).
3. **Visual presentation must stay strictly orthogonal to certified math:** Game math verification (`mathHash`, `planHash`, `runHash`, `distributionHash`) must never be invalidated when a designer swaps symbol art or tunes cabinet colors, while exported consumer archives and PAR sheets still need an optional, tamper-evident visual bundle so external frontends (`@emotiona/consumer`), offline reviewers (`/verify`), and stakeholders see the game's true art direction alongside verified math.

## Decisions

1. **Strict math purity enforced at the crate boundary (Dec 18, 2026):**
   - Custom symbol artwork (`LinesSymbol.artwork`) and the Visual Theme Kit (`LinesDraft.themeKit`) NEVER enter `emotiona-contract`, canonical math JSON (`linesAuthoringJson`), `mathHash`, `planHash`, `runHash`, `distributionHash`, or `EventCapability`.
   - All visual-kit types, asset validators, and SVG sanitization live in `crates/emotiona-export/src/visual_kit/` (consumed by `emotiona-api` and `emotiona-export`). Because `emotiona-contract` does not depend on `emotiona-export`, visual metadata is structurally prevented from influencing deterministic math execution, feasibility, generation, or optimization.
   - Editing symbol artwork or switching theme presets never invalidates retained generation runs, optimizer checkpoints, or existing `v1..=v8` archive verification.
2. **Supported formats, hard bounds, and pure-Rust defense-in-depth validation (Dec 18, 2026):**
   - Formats: **PNG** (`image/png`, `.png`), **WebP** (`image/webp`, `.webp`), and **allowlist-sanitized SVG** (`image/svg+xml`, `.svg`).
   - Hard bounds: `<= 256 KiB` (`262_144` bytes) per asset after validation/sanitization; `1..=1024 × 1..=1024` pixel dimensions for PNG and WebP (and normalized integer bounding dimensions in `1..=1024` for SVG); `<= 32` assets and `<= 4 MiB` (`4_194_304` bytes) total per game; `<= 256` assets and `<= 32 MiB` (`33_554_432` bytes) total per account (covering both `workspace_game_assets` and `workspace_template_assets`).
   - **Zero new third-party Rust crates:** `base64 = "0.22"` is already pinned in `Cargo.lock` (used by `emotiona-api`) and is added to `crates/emotiona-export/Cargo.toml`. PNG CRC-32 (`IEEE 802.3`), PNG chunk walking, WebP `RIFF WEBP` chunk walking, and the strict fail-closed SVG XML parser/validator/canonical re-serializer are implemented in compact, audited pure Rust under `crates/emotiona-export/src/visual_kit/`.
   - **PNG structural checks:** Exact 8-byte signature (`\x89PNG\r\n\x1a\n`), sequential chunk walk verifying `IEEE 802.3` CRC-32 on every chunk, mandatory first `IHDR` (`length == 13`, `width`/`height` in `1..=1024`, valid PNG color-type/bit-depth matrix, `compression == 0`, `filter == 0`, `interlace in 0..=1`), required `PLTE` before `IDAT` for indexed color type `3`, at least one non-empty contiguous `IDAT`, mandatory final `IEND` (`length == 0`), and **zero trailing bytes** after `IEND` (blocks polyglots).
   - **WebP structural checks:** Exact `RIFF` header with `riff_size + 8 == bytes.len()` (exact EOF, zero trailing bytes) and `WEBP` FourCC; chunk walk verifying even-aligned chunks with zero padding byte; supports static `VP8 ` (keyframe check + `0x9d 0x01 0x2a` start code), `VP8L` (`0x2f` signature + version `0`), and `VP8X` (reserved bits zero, **rejects animated WebP** `flags & 0x02 != 0` / `ANIM` / `ANMF`, requires matching `VP8 `/`VP8L` bitstream chunk and `ALPH` when alpha flag is set), enforcing `1..=1024 × 1..=1024`.
   - **Fail-closed pure-Rust SVG sanitizer & canonical re-serializer:**
     - Requires valid UTF-8 without BOM (`<= 262_144` bytes); strips optional single leading `<?xml ...?>` declaration; **rejects** all `<!DOCTYPE`, `<!ENTITY`, `<!ELEMENT`, `<!ATTLIST`, `<![CDATA[`, `<!--` comments, and any other `<?...?>` processing instruction.
     - Enforces hard parser limits: max depth `16`, max elements `512`, max attributes per element `32`, no duplicate attributes, no namespace prefixes (only default `xmlns="http://www.w3.org/2000/svg"` on `<svg>`), no non-whitespace text content inside elements.
     - Decodes predefined XML entities (`&lt;`, `&gt;`, `&amp;`, `&quot;`, `&apos;`) and non-control numeric character references strictly **before** attribute value validation so entity-obfuscated URIs cannot bypass checks.
     - Strict element allowlist: `svg`, `g`, `defs`, `clipPath`, `mask`, `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon`, `linearGradient`, `radialGradient`, `stop` (explicitly rejecting `<script>`, `<foreignObject>`, `<iframe>`, `<embed>`, `<object>`, `<image>`, `<a>`, `<style>`, `<animate*>`, `<set>`, `<use>`, `<text>`, `<title>`, `<desc>`, `<metadata>`). Rejecting `<use>` altogether also eliminates SVG recursive/fan-out expansion DoS attacks.
     - Strict attribute allowlist per element: rejects all `on*` event attributes, all `style` attributes, all `href`/`xlink:href`, and any attribute value containing `http://`, `https://`, `data:`, `javascript:`, `vbscript:`, or `//`. Validates `id` (`^[A-Za-z][A-Za-z0-9_-]{0,63}$`, unique), local `url(#id)` references (must resolve to a defined `id` in the same document), paint colors (`none`, `currentColor`, `#rgb`, `#rrggbb`, `rgb(...)`, `rgba(...)`, basic named colors, `url(#id)`), finite numeric/percentage geometry, strict SVG `d` path grammar, `points`, strict `transform`/`gradientTransform` functions (`translate|scale|rotate|skewX|skewY|matrix`), and enumerated presentation tokens.
     - Requires explicit numeric `viewBox` (4 finite numbers, `0 < w, h <= 4096`) or positive numeric `width`/`height` (`1..=1024`), normalizes to explicit `viewBox` plus integer `width`/`height` in `1..=1024`, and re-serializes canonically in deterministic attribute order with `xmlns="http://www.w3.org/2000/svg"`. Re-sanitizing canonical output is idempotent (`sanitize(sanitize(x)) == sanitize(x)`).
   - **Browser & HTTP defense-in-depth:** Render ALL uploaded artwork (PNG, WebP, and sanitized SVG) exclusively through `<img src="...">` (never `dangerouslySetInnerHTML`, never inline `<svg>` DOM injection). Serve `GET /api/games/{gameId}/assets/{assetId}` with `Content-Type`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, max-age=31536000, immutable`, `ETag: "<assetId>"`, and `If-None-Match` → `304 Not Modified`.
3. **Content-addressed per-game SQLite asset storage, JSON upload transport, and visibility/copy semantics (Dec 18, 2026):**
   - Store assets in SQLite `STRICT` table `workspace_game_assets(game_id, asset_id, mime_type, width, height, bytes, created_at)` keyed by `(game_id, asset_id)` (`asset_id` = lowercase hex SHA-256 of canonical validated bytes), with `FOREIGN KEY (game_id) REFERENCES workspace_games(id) ON DELETE CASCADE`, plus explicit `DELETE FROM workspace_game_assets WHERE game_id = ?1` in `delete_game` (`crates/emotiona-api/src/games/store/mod.rs`).
   - Also create `STRICT` table `workspace_template_assets(account_id, template_id, asset_id, mime_type, width, height, bytes, created_at)` with `FOREIGN KEY (account_id, template_id) REFERENCES workspace_studio_templates(account_id, id) ON DELETE CASCADE` so saving a Studio template (`SaveStudioTemplate` / `SaveStudioRevisionTemplate`) snapshots referenced assets and `ForkStudioTemplate` copies them atomically into the forked game.
   - **CSRF-preserving JSON upload (`POST /api/games/{gameId}/assets`):** Keep `auth::http::guard`'s universal `require_json` + `is_same_origin` invariant untouched (avoiding any weakening of CSRF protection and avoiding edits to `crates/emotiona-api/src/auth/http.rs`). `POST /api/games/{gameId}/assets` accepts `Content-Type: application/json` (`{ "mimeType": "...", "dataBase64": "..." }`, body limit `384 KiB`), decodes base64 to `<= 262_144` bytes, runs pure-Rust validation/sanitization off the DB lock, and performs an idempotent content-addressed upsert.
   - **Access control:**
     - Mutations (`POST`, `DELETE`) require game ownership on an **active** game (archived games return `409 game_archived`).
     - Reads (`GET /api/games/{gameId}/assets/{assetId}`) allow the owner (including archived games for inspection prior to restore) OR any authenticated member when the game is active (`archived_at IS NULL`) and `visibility = 'public'` AND (`public_changed_at IS NOT NULL` OR an active shared named revision exists in `workspace_revision_shares` matching `audience_revision = workspace_games.visibility_revision`). This covers both public games and Studio 1.x shared revisions cleanly.
     - Listing (`GET /api/games/{gameId}/assets`) is owner-only (returns asset metadata + per-game and per-account quota totals).
   - **Atomic copy propagation:**
     - `duplicate_game`: copies all `workspace_game_assets` rows from `source_id` to `new_id` inside the same transaction, enforcing account-wide asset count and byte caps.
     - `CopyRevision`: parses referenced `assetId`s from the copied revision's `editor` JSON and copies only those referenced assets into the new game inside the same transaction (preventing cross-account copies of a shared revision from copying unrelated private assets of the source owner), enforcing account-wide quotas.
     - `SaveStudioTemplate` / `SaveStudioRevisionTemplate` / `ForkStudioTemplate`: copies referenced assets to/from `workspace_template_assets` atomically while respecting account-wide quotas.
   - Expose aggregate and per-account asset counts/bytes in `GET /api/admin/ops` (`crates/emotiona-api/src/ops.rs`).
4. **Exported `.tar` archive `v9` (`VISUAL_KIT_VERSION = 9`) and PAR sheet visuals (Dec 18, 2026):**
   - Add `pub visual_kit: bool` to `Supplements` (default `false`) and `const VISUAL_KIT_VERSION: u32 = 9` to `crates/emotiona-export/src/run.rs`.
   - When `supplements.visual_kit == false`: `archive_version` produces the exact existing `v2..=v8`, and archive bytes remain **100% byte-identical**.
   - When `supplements.visual_kit == true`: `archive_version` is `9` (`VISUAL_KIT_VERSION`); the archive appends canonical `visual-kit.json` (`<= 256 KiB`) after any `math-report.json`/`replay-evidence.json`, followed by sorted unique asset entries `assets/<sha256>.<ext>` (75–76 bytes, strictly within USTAR's 100-byte `name` field with zero `prefix`), each recorded in `manifest.files` with exact byte count and SHA-256. Update `read_run_package` so `VISUAL_KIT_VERSION` (9) composes cleanly with `EventCapability` sets, `WagerMode`, and `PerBucket` saturated-prefix checkpoints, re-validates every embedded asset's SHA-256 == filename hash, runs PNG/WebP/SVG validation (asserting canonical SVG equality), checks dimension equality with `visual-kit.json`, and rejects orphan or missing assets.
   - Add optional `visuals: Option<ParSheetVisuals>` (`skip_serializing_if = "Option::is_none"`) to `ParSheet` and `include_visual_kit: bool` (default `false`) to `ParSheetOptions`. When `visuals.is_none()`, JSON, Markdown, CSV, and HTML outputs (and `HTML_META_CSP` / `HTML_HTTP_CSP` with `img-src 'none'`) stay **100% byte-identical**. When `visuals.is_some()`, JSON includes `visuals`, Markdown emits a `## Visual Theme & Symbol Artwork` section, CSV emits formula-neutralized `[VISUAL_THEME]` and `[SYMBOL_VISUALS]` sections, and HTML relaxes ONLY `img-src 'none'` → `img-src data:` (`HTML_META_CSP_WITH_IMAGES` / `HTML_HTTP_CSP_WITH_IMAGES`), embedding validated logo and symbol `<img src="data:image/...;base64,...">` thumbnails and `#rrggbb` swatches.
5. **Parallel-work boundaries, clean dependency edges, and review/merge policy (Dec 18, 2026):**
   - **Slices 1–3** stay strictly in `crates/emotiona-export` and disjoint `crates/emotiona-api` modules (`games/assets*`, `games/schema.rs`, `games/store/*`, `ops.rs`, `par_sheet.rs`, `jobs/{export,generation,par_sheet,store}.rs`, plus a 1-line route merge in `lib.rs`) — zero overlap with `buy-bonus-ante-bet` Slices 5–7, `consumer-sdk-verify-player` PR `#419`, or the parallel Rayon engine plan (`crates/emotiona-contract`).
   - **Slice 4** (`@emotiona/consumer` `v9` visual-kit verification) depends only on Slice 3 and runs in parallel with Studio authoring (Slice 5).
   - **Slice 5** (Studio authoring: `lines-draft.ts`, `theme-kit*`, `asset-client.ts`, `symbol-glyph.tsx`, `symbol-inspector.tsx`, `symbols-library.tsx`, `lines-inspector.tsx`) explicitly depends on `Slice 2` and `buy-bonus-ante-bet/5` to avoid merge conflicts on `lines-draft.ts`.
   - **Slice 6** (Studio Playtest, Export, PAR Sheet UI, Round Replay, and `/verify` player) explicitly depends on `Slice 3`, `Slice 4`, `Slice 5`, `buy-bonus-ante-bet/6`, and `consumer-sdk-verify-player/3` so all concurrent Studio UI and `/verify` foundations are merged first.
   - All slices use `- **Merge:** on green` (authorized Dec 18, 2026), run in isolated `delegate_task` (`isolation: "worktree"`) subagents under one coordinator thread, and undergo fresh-context adversary review before merge.

## Architecture and shared contracts

- **Asset validation & `VisualKit` crate module (`crates/emotiona-export/src/visual_kit/`):**
  - `AssetMimeType`: `Png` (`"image/png"`, `"png"`), `Webp` (`"image/webp"`, `"webp"`), `Svg` (`"image/svg+xml"`, `"svg"`).
  - Constants: `MAX_ASSET_BYTES = 262_144` (256 KiB), `MAX_ASSET_DIMENSION = 1024`, `MAX_GAME_ASSETS = 32`, `MAX_GAME_ASSET_BYTES = 4 * 1024 * 1024`, `MAX_ACCOUNT_ASSETS = 256`, `MAX_ACCOUNT_ASSET_BYTES = 32 * 1024 * 1024`, `MAX_VISUAL_KIT_MANIFEST_BYTES = 256 * 1024`.
  - `ValidatedAsset { asset_id: String, mime_type: AssetMimeType, width: u16, height: u16, bytes: Vec<u8> }`.
  - `validate_asset(mime_type: AssetMimeType, raw: &[u8]) -> Result<ValidatedAsset, AssetValidationError>`.
  - `VisualThemeKit`:
    - `preset_id: ThemePresetId` (`"studio-slate" | "obsidian-gold" | "emerald-velvet" | "neon-arcade" | "crimson-royal" | "arctic-crystal" | "custom"`).
    - `palette: ThemePalette` (`cabinetBg`, `cabinetBorder`, `reelBg`, `cellBg`, `cellBorder`, `accentColor`, `winGlowColor`, `featureAccentColor`, all validated `#rrggbb` lowercase hex).
    - `symbol_frame: SymbolFrameStyle` (`"rounded" | "sharp" | "pill" | "borderless"`).
    - `badge_style: BadgeStyle` (`"solid" | "outline" | "glass"`).
    - `default_artwork_fit: SymbolArtworkFit` (`"contain" | "cover"`).
    - `logo_asset_id: Option<String>` (draft-level) / `logo: Option<VisualKitAssetRef>` (manifest-level).
- **SQLite storage & HTTP asset API (`crates/emotiona-api`):**
  - Tables: `workspace_game_assets` and `workspace_template_assets` (both `STRICT`, content-addressed on `asset_id`).
  - Routes (mounted via `games::asset_routes()`):
    - `POST /api/games/{gameId}/assets` — JSON body `{ mimeType, dataBase64 }` (`<= 384 KiB`), returns `201 Created` (new) or `200 OK` (already present for game) with `{ assetId, mimeType, width, height, bytes, url }`.
    - `GET /api/games/{gameId}/assets` — owner-only metadata + quota summary `{ assets, gameCount, gameBytes, accountCount, accountBytes, limits }`.
    - `GET /api/games/{gameId}/assets/{assetId}` — raw validated bytes with `Content-Type`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, max-age=31536000, immutable`, `ETag: "<assetId>"`, `If-None-Match` → `304`.
    - `DELETE /api/games/{gameId}/assets/{assetId}` — owner-only on active game, returns `200 OK` `{ deleted: true }`.
- **Verified `v9` `.tar` archive contract (`crates/emotiona-export/src/run.rs` & `packages/emotiona-consumer`):**
  - Core entries (`manifest.json`, `definition.json`, `targets.json`, `pool.ndjson`, `events.ndjson`) + optional `math-report.json` + optional `replay-evidence.json` + optional `visual-kit.json` (`version: 1`, `themeKit`, `symbols` sorted by `id`, optional `logo`) + sorted unique `assets/<sha256>.<ext>` entries.
  - `manifest.version == 9` (`VISUAL_KIT_VERSION`) iff `visual-kit.json` is included; `v2..=v8` unchanged when `visual_kit == false`.
  - Every `assets/<sha256>.<ext>` entry is listed in `manifest.files`, referenced by `visual-kit.json`, hash-matched to its path and `manifest.files[].sha256`, and re-validated for format/bounds/SVG-sanitization in both Rust (`read_run_package`) and pure TypeScript (`@emotiona/consumer` `verifyArchive`).
- **PAR sheet visual contract (`crates/emotiona-export/src/par_sheet/`):**
  - `ParSheet.visuals: Option<ParSheetVisuals>` omitted when `include_visual_kit == false` or absent.
  - HTML CSP: `HTML_META_CSP` (`img-src 'none'`) when `visuals.is_none()`; `HTML_META_CSP_WITH_IMAGES` (`img-src data:`) when `visuals.is_some()` (and matching `HTML_HTTP_CSP_WITH_IMAGES` header in `crates/emotiona-api/src/par_sheet.rs`).
- **Studio visual authoring & rendering (`apps/studio/src/`):**
  - `LinesSymbol.artwork?: SymbolArtworkRef` and `LinesDraft.themeKit?: VisualThemeKit` persisted in `workspace_draft_editor` / `workspace_revision_editor`, ignored by `linesAuthoringJson`, with full Undo/Redo.
  - `SymbolGlyph` renders `<img src>` from `StudioAssetGameId` context (or override URL resolver for shared revisions and `/verify`) with graceful fallback to vector/text glyph on load error.
  - Dedicated **Game → Theme** tab (`gameViews` + `ThemeKitPanel` + `ThemeKitInspector`) alongside **Symbol Inspector** custom artwork upload, plus consistent rendering across Overview, Symbols, Reels, Paytable, Paylines, Win Rules, Features, Playtest, Analyze, Parameter Sweep, Export/PAR Sheet, Round Replay, and `/verify`.

## Slices

Slices 1–3 deliver the complete backend Rust validation, SQLite storage, HTTP API, `v9` archive, and PAR sheet foundation with zero conflict against in-flight Studio UI work. Slice 4 (`@emotiona/consumer`) and Slice 5 (Studio authoring) execute in parallel once their respective backend prerequisites land, joining at Slice 6 (Playtest, Export, PAR Sheet UI, and `/verify` integration) and Slice 7 (Playwright desktop + phone E2E).

### Slice 1: Pure-Rust Asset Validation, SVG Sanitizer, & `VisualKit` Core (`crates/emotiona-export/src/visual_kit/`)

- **Status:** proposed
- **Merge:** on green

**Outcome** `crates/emotiona-export` provides a zero-new-dependency, fail-closed pure-Rust validation and canonicalization engine for PNG, WebP, and SVG artwork plus the canonical `VisualThemeKit`, `VisualKitManifest`, `VisualKitBundle`, and `ParSheetVisuals` types shared by the API, archive packager, and PAR sheet renderers.

**Changes for members** Internal Rust crate foundation with no user-facing UI changes yet.

The slice covers:

- Add `base64 = "0.22"` (already pinned in `Cargo.lock`) to `crates/emotiona-export/Cargo.toml` and expose `pub mod visual_kit;` from `crates/emotiona-export/src/lib.rs`.
- Implement `crates/emotiona-export/src/visual_kit/types.rs`:
  - `AssetMimeType` (`Png`, `Webp`, `Svg`), `SymbolArtworkFit` (`Contain`, `Cover`), `SymbolFrameStyle` (`Rounded`, `Sharp`, `Pill`, `Borderless`), `BadgeStyle` (`Solid`, `Outline`, `Glass`), `ThemePresetId` (`StudioSlate`, `ObsidianGold`, `EmeraldVelvet`, `NeonArcade`, `CrimsonRoyal`, `ArcticCrystal`, `Custom`), `ThemePalette` (strict `#rrggbb` lowercase hex validation for all 8 tokens), `VisualThemeKit` (with `preset_defaults(ThemePresetId)` matching Studio's current slate defaults for `StudioSlate`), `VisualKitAssetRef`, `VisualKitSymbol`, `VisualKitManifest` (canonical JSON `Record`), `ValidatedAsset`, `VisualKitBundle` (enforcing `<= 32` assets, `<= 4 MiB` total, sorted symbols, zero orphan/dangling asset refs), and `ParSheetVisuals` (`ParSheetAsset`, `ParSheetSymbolVisual`, `ParSheetSymbolArtwork`).
  - Export shared hard-bound constants (`MAX_ASSET_BYTES`, `MAX_ASSET_DIMENSION`, `MAX_GAME_ASSETS`, `MAX_GAME_ASSET_BYTES`, `MAX_ACCOUNT_ASSETS`, `MAX_ACCOUNT_ASSET_BYTES`, `MAX_VISUAL_KIT_MANIFEST_BYTES`) and structured `AssetValidationError`.
- Implement `crates/emotiona-export/src/visual_kit/png.rs`:
  - Pure-Rust IEEE 802.3 CRC-32 table + validator; exact 8-byte PNG signature check; sequential chunk walker verifying CRC on every chunk; strict `IHDR` validation (`length == 13`, `width`/`height` in `1..=1024`, valid color-type/bit-depth pairs, `compression == 0`, `filter == 0`, `interlace in 0..=1`); required `PLTE` before `IDAT` for indexed color type `3`; contiguous non-empty `IDAT`; mandatory `IEND` (`length == 0`) at exact EOF with zero trailing bytes.
- Implement `crates/emotiona-export/src/visual_kit/webp.rs`:
  - Exact `RIFF` + `riff_size + 8 == len` + `WEBP` header check; chunk walker checking even-aligned zero padding and exact EOF; static `VP8 ` (keyframe + `0x9d 0x01 0x2a`), `VP8L` (`0x2f` + version `0`), and `VP8X` (rejects animated flag `0x02` / `ANIM` / `ANMF`, checks reserved bits, verifies embedded `VP8 `/`VP8L` dimensions match `VP8X` canvas dimensions and `ALPH` presence when alpha flag is set), enforcing `1..=1024 × 1..=1024`.
- Implement `crates/emotiona-export/src/visual_kit/svg.rs`:
  - Strict pure-Rust fail-closed XML tokenizer + recursive-descent parser + allowlist validator + canonical UTF-8 XML re-serializer:
    - Rejects non-UTF-8, BOM, `<!DOCTYPE`, `<!ENTITY`, `<!ELEMENT`, `<!ATTLIST`, `<![CDATA[`, `<!--` comments, and any `<?...?>` other than an optional leading `<?xml ...?>` declaration.
    - Enforces max nesting depth `16`, max elements `512`, max attributes per element `32`, no duplicate attributes, no prefixed namespaces, no non-whitespace text nodes.
    - Decodes XML entities and non-control numeric character references before attribute validation; enforces strict element allowlist (`svg`, `g`, `defs`, `clipPath`, `mask`, `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon`, `linearGradient`, `radialGradient`, `stop`) and strict per-element attribute allowlist with grammar validation for `viewBox`, `id`, local `url(#id)` references (verified against defined `id`s), colors, finite lengths/percentages, path `d`, `points`, `transform`/`gradientTransform`, and enums.
    - Rejects `<script>`, `<foreignObject>`, `<iframe>`, `<embed>`, `<object>`, `<image>`, `<a>`, `<style>`, `<animate*>`, `<set>`, `<use>`, all `on*`, all `style`, and all `http://`/`https://`/`data:`/`javascript:`/`vbscript:`/`//` URIs.
    - Normalizes `viewBox` and integer bounding `width`/`height` in `1..=1024`, re-serializes canonically with `xmlns="http://www.w3.org/2000/svg"` and sorted attributes, and verifies canonical output `<= 262_144` bytes.
- Implement `crates/emotiona-export/src/visual_kit/mod.rs` and `tests.rs`:
  - Unified `validate_asset(mime_type, raw)` computing lowercase hex SHA-256 over canonical validated bytes.
  - Comprehensive unit & adversarial security tests covering valid PNG/WebP (`VP8 `, `VP8L`, `VP8X` static)/SVG fixtures, SVG canonical idempotency, XXE/DTD/CDATA/comment/PI rejections, `<script>`/`<foreignObject>`/`<use>`/`<style>`/`<a>`/`<image>` rejections, entity-encoded `&#x6a;avascript:` and `url(&#x68;ttp://...)` rejections, unresolved `url(#missing)` rejection, PNG CRC tamper/trailing polyglot/1025px/bad-color-type rejections, WebP animated/truncated/trailing polyglot/dimension-mismatch rejections, and `VisualKitBundle` orphan/quota checks.

**Verify** `cargo test -p emotiona-export visual_kit` and `cargo clippy -p emotiona-export --all-targets -- -D warnings` pass.

### Slice 2: Content-Addressed SQLite Asset Store, HTTP Asset Endpoints, Copy/Template Propagation, & Admin Ops Accounting (`crates/emotiona-api`)

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 1

**Outcome** Saved games have content-addressed per-game SQLite asset storage with authenticated upload/list/fetch/delete HTTP routes, strict quota and archive enforcement, atomic asset propagation across game duplication, revision copies, and template save/fork flows, and Admin Ops storage accounting.

**Changes for members** Backend asset storage and `/api/games/{gameId}/assets` API endpoints are live, with asset counts and bytes visible in Admin Ops telemetry; no Studio UI changes yet.

The slice covers:

- Update `crates/emotiona-api/src/games/schema.rs`:
  - Add idempotent migration creating `STRICT` tables `workspace_game_assets(game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE, asset_id TEXT NOT NULL, mime_type TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, bytes BLOB NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (game_id, asset_id))` (plus `CHECK` constraints on `mime_type`, `width`/`height` in `1..=1024`, `length(bytes) BETWEEN 1 AND 262144`) and `workspace_template_assets(account_id INTEGER NOT NULL, template_id TEXT NOT NULL, asset_id TEXT NOT NULL, mime_type TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, bytes BLOB NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (account_id, template_id, asset_id), FOREIGN KEY (account_id, template_id) REFERENCES workspace_studio_templates(account_id, id) ON DELETE CASCADE)`.
- Implement `crates/emotiona-api/src/games/assets_store.rs` and `crates/emotiona-api/src/games/assets.rs`:
  - Account-wide quota accounting helper (`account_asset_usage`) summing counts and bytes across both `workspace_game_assets` (for all games owned by `account_id`) and `workspace_template_assets` (for `account_id`), enforcing `<= 256` assets and `<= 32 MiB` per account, plus per-game `<= 32` assets and `<= 4 MiB`.
  - Asset-reference extractor `extract_editor_asset_ids(editor_json: &str) -> BTreeSet<String>` scanning `symbols[*].artwork.assetId` and `themeKit.logoAssetId` safely so copy/template/export/PAR flows only touch referenced valid 64-hex asset IDs.
  - Visibility check `can_read_game_assets(tx, member, game_id)`: allows owner (even if archived) OR any authenticated member when `archived_at IS NULL && visibility == 'public'` AND (`public_changed_at IS NOT NULL` OR an active `workspace_revision_shares` row matches `audience_revision = visibility_revision`).
  - Expose `games::asset_routes()` (mounted with a 1-line `.merge(games::asset_routes())` in `crates/emotiona-api/src/lib.rs`, without touching `auth/http.rs` or `StaticFiles`):
    - `POST /api/games/{gameId}/assets`: accepts `Content-Type: application/json` (`{ mimeType, dataBase64 }`, max body `384 KiB`), base64-decodes (`<= 256 KiB`), calls `emotiona_export::visual_kit::validate_asset` off the SQLite lock, enforces active-game ownership (`409 game_archived` if archived) and game/account quotas (`422 asset_quota_exceeded`), performs idempotent content-addressed insert (`201 Created` when newly stored, `200 OK` when identical `(game_id, asset_id)` already exists), returns `{ assetId, mimeType, width, height, bytes, url }` with `Cache-Control: private, no-store`.
    - `GET /api/games/{gameId}/assets`: owner-only, returns `{ assets, gameCount, gameBytes, accountCount, accountBytes, limits }` with `Cache-Control: private, no-store`.
    - `GET /api/games/{gameId}/assets/{assetId}`: validates `valid_game_id(game_id)` and 64-hex `asset_id`, checks `can_read_game_assets`, honors `If-None-Match: "<assetId>"` → `304 Not Modified`, otherwise returns raw bytes with `Content-Type`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, max-age=31536000, immutable`, and `ETag: "<assetId>"`.
    - `DELETE /api/games/{gameId}/assets/{assetId}`: active-game owner-only (`409 game_archived` if archived), deletes row and returns `200 OK` `{ deleted: true }` (or `404` if absent) with `Cache-Control: private, no-store`.
- Wire lifecycle & copy propagation:
  - `crates/emotiona-api/src/games/store/mod.rs`: add `"DELETE FROM workspace_game_assets WHERE game_id = ?1"` in `delete_game`; copy all `workspace_game_assets` rows atomically in `duplicate_game` (checking account quota before insert, returning `StoreError::Limit` on overflow).
  - `crates/emotiona-api/src/games/store/revisions.rs`: in `Action::CopyRevision`, copy referenced assets from `workspace_game_assets` (extracted from `revision.editor`) into the destination game inside the same transaction (enforcing account quota).
  - `crates/emotiona-api/src/games/store/revisions/library.rs`: copy referenced assets into `workspace_template_assets` on `SaveStudioTemplate` (when `source_game_id` is set) and `SaveStudioRevisionTemplate`, and copy `workspace_template_assets` into `workspace_game_assets` on `ForkStudioTemplate` (enforcing account quota); delete cleanly via cascade on `RemoveStudioTemplate`.
  - Expose `pub(crate) fn load_visual_kit_for_game(...)` helper on `games` for Slice 3's export and PAR sheet endpoints.
- Update `crates/emotiona-api/src/ops.rs`:
  - Add `assets: AssetStorageMetrics` (`totalAssets`, `totalBytes`, `templateAssets`, `templateBytes`, `perGameAssetCap`, `perGameByteCap`, `perAccountAssetCap`, `perAccountByteCap`) to `StorageSection` and `assetCount`/`assetBytes` to `AccountStorageLedger`.
- Add integration test suite `crates/emotiona-api/tests/game_assets.rs` covering upload/dedupe/list/fetch/`304`/delete, security headers (`CSP: default-src 'none'; sandbox`, `nosniff`, immutable `Cache-Control`), malicious SVG rejection, archived-game mutation rejection (`409 game_archived`), game & account quota limits, private vs. public vs. shared-revision read isolation, `duplicate_game` + `CopyRevision` + template save/fork asset copying, `delete_game` cleanup, and `GET /api/admin/ops` accounting.

**Verify** `cargo test -p emotiona-api game_assets` and `cargo test -p emotiona-api ops` and `cargo clippy -p emotiona-api --all-targets -- -D warnings` pass.

### Slice 3: Exported `.tar` Archive `v9` Visual Kit & PAR Sheet Visuals (`crates/emotiona-export` + `crates/emotiona-api`)

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 2

**Outcome** Exported `.tar` archives support the optional `v9` Visual Kit supplement (`visual-kit.json` + content-addressed `assets/<sha256>.<ext>`) with full reopen verification, PAR sheets optionally embed theme palettes and symbol/logo thumbnails across JSON/Markdown/CSV/HTML with strict CSP, and non-visual `v2..=v8` archives and PAR sheets remain 100% byte-identical.

**Changes for members** Export and PAR sheet backend APIs accept `supplements.visualKit` and `includeVisualKit`, producing tamper-evident `v9` archives and visual PAR sheets; non-visual exports remain byte-identical.

The slice covers:

- Update `crates/emotiona-export/src/archive.rs` and `crates/emotiona-export/src/run.rs`:
  - Generalize `archive::write` to accept dynamic entry path/limit pairs (`(&str, u64, &[u8])`) while keeping strict USTAR checks (zero `prefix`, `name.len() <= 100`, exact octal size, zero padding/trailer).
  - Add `const VISUAL_KIT_VERSION: u32 = 9;` and `const VISUAL_KIT_MANIFEST: File = File { path: "visual-kit.json", limit: 256 * 1024 };`, and add `pub visual_kit: bool` (`#[serde(default)]`) to `Supplements`.
  - Update `archive_version(...)` to return `VISUAL_KIT_VERSION` (9) when `supplements.visual_kit` is true, and unchanged `v2..=v8` when false.
  - Add `encode_run_package_with_visual_kit(..., supplements, visual_kit: Option<&VisualKitBundle>, max_bytes)` (keeping `encode_run_package` and `encode_run_package_with_supplements` delegating with `None` and requiring `supplements.visual_kit == visual_kit.is_some()`).
  - Emit canonical `visual-kit.json` and sorted unique `assets/<sha256>.<ext>` entries (each listed in `manifest.files`).
  - Update `read_run_package`:
    - Accept `VISUAL_KIT_VERSION` (9); allow `EventCapability` sets and `PerBucket` saturated-prefix checkpoints on `v9` as well as `v7`/`v8`.
    - Reject `visual-kit.json` or `assets/*` on `v2..=v8`, and require `visual-kit.json` on `v9`.
    - Parse and validate `visual-kit.json` (every symbol ID must exist in `snapshot` symbols; sorted unique symbol IDs; valid `VisualThemeKit`; strict `assets/<sha256>.<ext>` path format).
    - Read every declared `assets/<sha256>.<ext>` USTAR entry in strict ascending lexicographical order: verify SHA-256 == filename hash == `manifest.files[].sha256`, verify count `<= 32` and total bytes `<= 4 MiB`, re-run `visual_kit::validate_asset` (for SVG, require canonical output == archive bytes), verify `(width, height)` match `visual-kit.json`, and reject any orphan or missing asset.
    - Attach `pub visual_kit: Option<VerifiedVisualKit>` on `RunPackage`.
- Update `crates/emotiona-export/src/par_sheet/{mod.rs,html.rs,markdown.rs,csv.rs}`:
  - Add `#[serde(default)] pub include_visual_kit: bool` on `ParSheetOptions` and `#[serde(skip_serializing_if = "Option::is_none")] pub visuals: Option<ParSheetVisuals>` on `ParSheet`, plus `ParSheet::with_visuals(...)` and automatic population in `ParSheet::from_run_package` when `options.include_visual_kit` is true and `package.visual_kit` is `Some`.
  - Keep JSON, Markdown, CSV, and HTML **100% byte-identical** when `sheet.visuals.is_none()` (preserving `HTML_META_CSP` with `img-src 'none'`).
  - When `sheet.visuals.is_some()`:
    - Markdown: emit `## Visual Theme & Symbol Artwork` with escaped theme preset, palette table, optional logo metadata, and symbol catalog table.
    - CSV: emit `[VISUAL_THEME]` and `[SYMBOL_VISUALS]` sections with all free-text/identifier cells formula-neutralized via `Cell::Text`.
    - HTML: emit `HTML_META_CSP_WITH_IMAGES` (`"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"`), render optional logo thumbnail in `.masthead`, render a compact Visual Theme & Symbol Artwork section with `#rrggbb` color swatches and `<img src="data:image/...;base64,...">` thumbnails, and display crisp inline symbol thumbnails beside symbol rows in Mode Paytables and Symbol Attribution tables.
- Wire `crates/emotiona-api` export and PAR sheet endpoints:
  - `crates/emotiona-api/src/jobs/{export.rs,export/staging.rs,generation.rs,store.rs}`:
    - Expose `visualKitAvailable` and `visualKitAssetCount` in `package-readiness` (resolved via `source_game_id` + editor JSON + `workspace_game_assets`).
    - When `selection.supplements.visual_kit == true`, load and validate the saved game's `VisualKitBundle` (from `workspace_revision_editor` if `origin.revision_id` is present, else `workspace_draft_editor`), pass it into `stage_package` → `encode_run_package_with_visual_kit`, and verify `package.visual_kit == Some(expected)` inside `VerifiedProgress::check_package` before publishing. Reject cleanly with `422 package_verification_failed` if the run has no linked saved game editor.
  - `crates/emotiona-api/src/par_sheet.rs` and `crates/emotiona-api/src/jobs/par_sheet.rs`:
    - Add `HTML_HTTP_CSP_WITH_IMAGES` (`format!("{HTML_META_CSP_WITH_IMAGES}; frame-ancestors 'self'")`) and select `HTML_HTTP_CSP` vs `HTML_HTTP_CSP_WITH_IMAGES` based on `sheet.visuals.is_some()`.
    - On `POST /api/studio/par-sheet` (extracting `Extension(account)`), accept optional `includeVisualKit: bool`, `gameId: Option<String>`, and `visualDraft: Option<DraftVisualMetadata>`; fetch referenced asset bytes strictly from SQLite `workspace_game_assets` (after `can_read_game_assets` check) — never trusting raw client base64 inline in PAR requests.
    - On `POST /api/generation/jobs/{id}/par-sheet`, accept optional `includeVisualKit: bool` and load the linked saved game's visual kit via `source_game_id`.
- Commit one compact (`< 32 KiB`) real Rust-generated golden `v9` `.tar` fixture `crates/emotiona-export/tests/fixtures/run-v9-visual-kit.tar` (containing a verified `Evaluator 8` run with theme kit, logo, and PNG + WebP + sanitized SVG symbol art) verified in `crates/emotiona-export/tests/sdk_golden_fixtures.rs`, plus unit/integration tests in `crates/emotiona-export/src/{run/tests.rs,par_sheet/{tests,renderer_tests}.rs}` and `crates/emotiona-api/tests/visual_kit_export.rs` (explicitly asserting `v2..=v8` and non-visual PAR sheets are 100% byte-identical and testing tampered `v9` archives and formula-injected visual labels).

**Verify** `cargo test -p emotiona-export` and `cargo test -p emotiona-api visual_kit_export` and `cargo test -p emotiona-api par_sheet` and `cargo clippy --workspace --all-targets -- -D warnings` pass.

### Slice 4: `@emotiona/consumer` `v9` Visual Kit Verification, Pure-TS Asset Validation & Extraction (`packages/emotiona-consumer`)

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 3

**Outcome** The zero-dependency `@emotiona/consumer` TypeScript SDK cryptographically verifies `v9` `.tar` archives with embedded `visual-kit.json` and `assets/<sha256>.<ext>` entries (matching `crates/emotiona-export` rule-for-rule), rejects tampered or unsafe assets, and provides safe `<img src>` URL/data-URI extraction helpers for external frontends and `/verify`.

**Changes for members** External SDK integrators and the offline `/verify` player can verify and render `v9` visual-kit archives in pure TypeScript with zero runtime dependencies.

The slice covers:

- Add `packages/emotiona-consumer/src/visual-kit.ts` (zero runtime dependencies, strict TS):
  - Pure-TS IEEE 802.3 CRC-32 + PNG chunk/IHDR/PLTE/IDAT/IEND/zero-trailing validator, WebP `RIFF WEBP` `VP8 `/`VP8L`/`VP8X` (non-animated) validator, and strict fail-closed SVG allowlist validator mirroring `crates/emotiona-export/src/visual_kit/{png,webp,svg}.rs` (rejecting DTD/ENTITY/CDATA/comments/PIs, disallowed elements/attributes, `on*`, `style`, external/script/data URIs, unresolved `url(#id)`, and asserting canonical re-serialized equality).
  - Canonical `visual-kit.json` parser/validator (`VisualKitManifest`, `VisualThemeKit`, `VisualKitSymbol`, `VisualKitAssetRef`, sorted unique symbol IDs matching `definition.json` symbols, strict `#rrggbb` palette hex, strict `assets/<sha256>.<ext>` paths).
  - Safe extraction helpers: `assetToDataUri(asset)` (base64 data URI from verified `mimeType` + `bytes`) and `createVisualKitObjectUrls(visualKit)` returning `{ urls: ReadonlyMap<string, string>, revoke: () => void }` for clean browser `<img>` rendering without memory leaks.
- Update `packages/emotiona-consumer/src/{identities.ts,types.ts,verify-run.ts,index.ts}`:
  - Add `VISUAL_KIT_ARCHIVE_VERSION = 9`, update `expectedArchiveVersion(...)` and `RunSupplements` (`visualKit: boolean`), and update `verify-run.ts` to validate `v9` archives (including `v9` combined with `EventCapabilities`, `PerBucket` saturated prefix, and `WagerMode`), checking exact SHA-256 == filename hash, zero orphan assets, zero missing references, `<= 32` assets, `<= 4 MiB` total, and per-asset structural/SVG validation.
  - Attach `readonly visualKit?: VerifiedVisualKit` on `VerifiedRunArchive` and add a `"visual-kit"` check stage to `VerificationReport` when present.
- Update `packages/emotiona-consumer/README.md` with `v9` visual-kit verification and `<img src>` rendering guidance.
- Expand `packages/emotiona-consumer/src/verify.test.ts` (and parity tests) to verify `crates/emotiona-export/tests/fixtures/run-v9-visual-kit.tar` alongside an adversarial `v9` tamper matrix (orphan asset, missing referenced asset, SHA-256 mismatch, filename != SHA-256, non-canonical or `<script>`/`onload` SVG, PNG trailing polyglot bytes, WebP animated flag, wrong version `8` with `visual-kit.json`, `v9` missing `visual-kit.json`) and confirm all existing `v1..=v8` fixtures remain 100% green.

**Verify** `corepack pnpm exec nx run emotiona-consumer:format`, `corepack pnpm exec nx run emotiona-consumer:lint`, `corepack pnpm exec nx run emotiona-consumer:typecheck`, `corepack pnpm exec nx run emotiona-consumer:test`, and `corepack pnpm exec nx run emotiona-consumer:build` pass.

### Slice 5: Studio Asset Client, Visual Theme Kit Editor, `SymbolGlyph` Artwork Rendering, & Symbol Inspector Upload (`apps/studio/src/studio-preview/`)

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 2, buy-bonus-ante-bet/5

**Outcome** Designers can upload custom PNG/WebP/SVG artwork per symbol directly inside Symbol Inspector (with fit controls and unsaved-game guidance), configure a Visual Theme Kit (7 presets, 8 palette colors, frame/badge/fit tokens, optional game logo) in a dedicated **Game → Theme** tab, see uploaded artwork immediately across Overview, Symbols, Reels, Paytable, Paylines, Win Rules, Features, Analyze Breakdown, and Parameter Sweep, with full Undo/Redo, Save/Reopen, shared-revision asset viewing, and zero `mathHash` change.

**Changes for members** Adds **Custom Artwork** upload/removal/fit controls in Symbol Inspector, a new **Game → Theme** workspace tab + inspector for choosing theme presets, customizing cabinet/cell/accent/glow palette tokens, styling symbol frames/badges, and uploading a game logo, and renders custom artwork across all Studio symbol views.

The slice covers:

- Add `apps/studio/src/studio-preview/theme-kit.ts`:
  - `SymbolArtworkRef`, `VisualThemeKit`, `ThemePresetId`, `ThemePalette`, `SymbolFrameStyle`, `BadgeStyle`, `SymbolArtworkFit`, the 7 curated built-in presets (`studio-slate` matching existing Studio tokens pixel-for-pixel, `obsidian-gold`, `emerald-velvet`, `neon-arcade`, `crimson-royal`, `arctic-crystal`, `custom`), strict runtime decoders (`decodeSymbolArtwork`, `decodeThemeKit`), `themeKitCssVars(themeKit)` returning scoped CSS custom properties (`--tk-cabinet-bg`, `--tk-cabinet-border`, `--tk-reel-bg`, `--tk-cell-bg`, `--tk-cell-border`, `--tk-accent`, `--tk-win-glow`, `--tk-feature-accent`), and `extractDraftAssetIds(draft)`.
- Add `apps/studio/src/studio-preview/asset-client.ts`:
  - Typed client wrapping `POST /api/games/{gameId}/assets` (client-side pre-flight checks for `PNG`/`WebP`/`SVG` and `<= 256 KiB` + base64 JSON payload), `GET /api/games/{gameId}/assets`, `DELETE /api/games/{gameId}/assets/{assetId}`, and `gameAssetUrl(gameId, assetId)` returning relative `/api/games/${encodeURIComponent(gameId)}/assets/${encodeURIComponent(assetId)}`.
- Update `apps/studio/src/studio-preview/lines-draft.ts`:
  - Add optional `readonly artwork?: SymbolArtworkRef` on `LinesSymbol` (validated in `decodeSymbol`, omitted when unset) and optional `readonly themeKit?: VisualThemeKit` on `LinesDraft` (validated in `decodeLinesDraft`, omitted when unset).
  - Verify `linesAuthoringJson` ignores `symbol.artwork` and `draft.themeKit` completely (unit test asserting `resolveLines(linesAuthoringJson(draft)).mathHash` is identical before and after attaching symbol art and editing `themeKit`).
- Update `apps/studio/src/studio-preview/symbol-glyph.tsx` & `symbols.css`:
  - Add an optional `SymbolAssetResolverContext` (defaulting to `useStudioSavedGameId()` → `gameAssetUrl`, overridable for shared-revision previews where the viewed game ID differs from the active editable game ID).
  - When `symbol.artwork` is present and an asset URL resolves, render `<img className="studio-symbol-art-img" src={url} alt="" loading="lazy" decoding="async" style={{ objectFit: fit }} />` inside `.studio-symbol-glyph-custom` (respecting `--tk-symbol-frame` / `data-symbol-frame`), falling back cleanly to the vector/text glyph on `onError` (never `dangerouslySetInnerHTML`, never inline `<svg>`).
  - Because `SymbolGlyph` is already shared across Overview, Symbols, Reels, Paytable, Paylines, Win Rules, Features, Feature Test, Analyze Breakdown, Parameter Sweep, Playtest, and Round Replay, all 12 surfaces automatically render uploaded artwork with scoped re-renders.
- Update `apps/studio/src/studio-preview/symbol-inspector.tsx`:
  - Add a **Custom Artwork** card in `SymbolDetailsBody` (above collapsed Symbol settings): drag-and-drop / file picker (`image/png,image/webp,image/svg+xml`), upload progress + structured server error feedback (e.g. rejected malicious SVG or oversized image), `Contain` / `Cover` fit toggle, format + pixel dimensions readout, and `"Remove artwork"` button — all committing via `draft.edit(...)` for single-step Undo/Redo.
  - When `useStudioSavedGameId()` is `undefined` (unsaved starter draft), disable upload cleanly with an inline callout (`"Save this game to upload custom symbol artwork."`) while keeping icon/color and Theme presets editable immediately.
- Add `apps/studio/src/studio-preview/theme-kit-panel.tsx`, `theme-kit.css`, and wire `"Theme"` tab in `lines-game-view.ts`, `symbols-library.tsx`, `lines-inspector.tsx`, and `saved-history.tsx`:
  - Add `"Theme"` as the last entry in `gameViews` (`data-tour="game-tab-theme"`), preserving all existing `game-tab-*` selectors and tour steps.
  - `ThemeKitPanel`: preset selector cards with live color swatch strips, 8 hex color pickers with paired `#rrggbb` inputs (auto-switching `presetId` to `"custom"` on manual tweak), `Symbol frame` (`Rounded` / `Sharp` / `Pill` / `Borderless`), `Badge style` (`Solid` / `Outline` / `Glass`), `Default artwork fit` (`Contain` / `Cover`), **Game Logo** upload/remove (saved games only, with unsaved-draft callout), live themed mini-reel preview using the draft's actual symbols, and `"Reset to Studio Slate"` action — every edit undoable via `draft.edit(...)`.
  - `ThemeKitInspector` in `lines-inspector.tsx`: shows active preset/token summary, saved-game asset storage usage meter (`N / 32 assets · X / 4 MiB`), and `"Math purity preserved — visual edits never change mathHash"` badge.
  - Apply `themeKitCssVars(draftValue.themeKit)` and optional game logo masthead on `GameOverview` (`symbols-library.tsx`), and wrap read-only shared revision previews in `saved-history.tsx` with `SymbolAssetResolverContext` pointing to the shared game's ID so non-owner viewers see shared artwork.
- Add Vitest suites (`theme-kit.test.ts`, `asset-client.test.ts`, `symbol-glyph.test.tsx`, `symbol-inspector.test.tsx`, `theme-kit-panel.test.tsx`) verifying math-hash invariance, upload/delete/error states, `<img src>` isolation (zero `<svg>` injection for uploaded SVGs), Undo/Redo, and shared-revision asset resolution.

**Verify** `corepack pnpm exec nx run studio:format`, `corepack pnpm exec nx run studio:lint`, `corepack pnpm exec nx run studio:typecheck`, and `corepack pnpm exec nx run studio:test` pass.

### Slice 6: End-to-End Visual Kit Rendering Across Playtest, Export, PAR Sheet UI, Round Replay, and Offline `/verify` Player

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 3, Slice 4, Slice 5, buy-bonus-ante-bet/6, consumer-sdk-verify-player/3

**Outcome** Visual Theme Kits and uploaded symbol/logo artwork render consistently in Interactive Playtest, Export `v9` package creation, Studio PAR Sheet preview/download, Export Round Replay, and the standalone offline `/verify` Drop-to-Verify & Replay Player without breaking `/verify`'s strict Studio isolation or non-artwork workflows.

**Changes for members** Interactive Playtest cabinets adopt the game's Visual Theme Kit and logo; Export adds a `"Visual kit"` package supplement checkbox producing `v9` `.tar` archives; PAR Sheet adds an `"Include visual theme & artwork"` toggle with live thumbnail/swatch previews and HTML/Markdown/CSV/JSON downloads; and `/verify` cryptographically verifies and renders `v9` archives offline with custom symbol artwork, theme colors, and game logo.

The slice covers:

- **Interactive Playtest (`apps/studio/src/playtest/{playtest-view.tsx,cabinet.tsx,playtest.css}`):**
  - Pass `themeKit?: VisualThemeKit` into `LiveMathCabinet`, apply `themeKitCssVars(themeKit)` + `data-symbol-frame` / `data-badge-style` to `.studio-playtest` (defaulting to exact existing `--pt-*` tokens when `themeKit` is unset so standard games are visually unchanged), and render the optional game logo (`<img className="pt-cabinet-logo" src={gameAssetUrl(savedGameId, logoAssetId)} alt="" />`) cleanly inside the cabinet header on desktop and phone widths.
- **Export & Round Replay (`apps/studio/src/export/{client.ts,export.tsx,round.tsx}`):**
  - Extend `Supplements` with `visualKit: boolean`, decode `visualKitAvailable` and `visualKitAssetCount` in `readReadiness`, and add `"Visual kit"` to `supplementOptions` in `export.tsx` (disabled with clear tooltip when `visualKitAvailable` is false, showing asset count when available).
  - Apply `themeKitCssVars(draft.themeKit)` to Export's `RoundReplay` stage in `round.tsx`.
- **PAR Sheet UI (`apps/studio/src/export/{par-sheet-client.ts,par-sheet-view.tsx}`):**
  - Extend `ParSheetOptions` with `includeVisualKit: boolean` (default `false`), pass `gameId` + compact `visualDraft` metadata on draft PAR sheet requests (`POST /api/studio/par-sheet`) and `includeVisualKit` on run PAR sheet requests (`POST /api/generation/jobs/{id}/par-sheet`).
  - Strictly decode optional `sheet.visuals` (`themeKit`, `logo`, `symbols`) in `par-sheet-client.ts`, add an `"Include visual theme & artwork"` checkbox in `ParSheetWorkspace`, and render theme palette swatches, logo preview, and symbol artwork thumbnails (`<img src="data:...">`) in the Studio PAR Sheet preview.
- **Standalone Offline `/verify` Player (`apps/studio/src/verifier/{verifier-app.tsx,scorecard.tsx,inspector-tabs.tsx,offline-playtest.tsx,round-replay.tsx,verifier.css}`):**
  - Respect `/verify`'s strict ESLint isolation (consume ONLY `@emotiona/consumer` exports — zero private `apps/studio/src/*` imports!).
  - Surface the `Visual Kit` verification check in `scorecard.tsx` for `v9` archives (showing asset count and SHA-256 verification status).
  - Manage object URLs via `@emotiona/consumer`'s `createVisualKitObjectUrls(archive.visualKit)` with deterministic `revoke()` cleanup on archive swap/unmount.
  - Render verified `themeKit` palette CSS variables, game logo, and symbol artwork (`<img src={objectUrl}>`, falling back to symbol icon/ID) inside `Overview & Pool`, `Offline Playtest`, and `Round Replay`, plus show `visual-kit.json` and `assets/<sha256>.<ext>` metadata in `Archive Files`.
- Add Vitest component tests covering Playtest theme/logo rendering, Export `visualKit` readiness/toggle, PAR Sheet visual preview/options, and `/verify` `v9` offline scorecard + Playtest/Replay rendering + object-URL cleanup, and confirm `.vite/manifest.json` import-closure isolation for `verify.html` remains intact.

**Verify** `corepack pnpm exec nx run-many --projects=emotiona-consumer,studio --targets=format,lint,typecheck,test,build` and `corepack pnpm check` pass.

### Slice 7: End-to-End Playwright Verification (Desktop & Phone) for Custom Symbol Artwork & Visual Theme Kit

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 6

**Outcome** The complete live Studio + Rust API + offline `/verify` flow for custom symbol artwork and Visual Theme Kits is verified end-to-end on both desktop and phone viewports with zero regression on non-artwork games.

**Changes for members** Automated Playwright E2E coverage locks in the full upload, theme authoring, Playtest, `v9` export, visual PAR sheet, and offline `/verify` workflow across desktop and phone viewports.

The slice covers:

- Provision dedicated per-project member accounts (`visual-kit-desktop`, `visual-kit-phone`) in `apps/studio/e2e/run.ts` so concurrent Playwright projects never collide on saved games or asset quotas.
- Add `apps/studio/e2e/studio-visual-kit.spec.ts` exercising the live Rust + Studio stack at desktop (`1280×800`) and phone (`390×844`):
  - Open Studio, save a game, upload real PNG, WebP, and sanitized SVG artwork to distinct symbols in **Symbol Inspector**, confirm `<img src="/api/games/...">` loads with `200` + `CSP: default-src 'none'; sandbox` + `nosniff`, and confirm a malicious SVG (`<script>` / `onload`) is rejected cleanly with an inline alert.
  - Open **Game → Theme**, switch to **Obsidian Gold**, customize accent color + symbol frame (`Pill`), upload a game logo, confirm Undo/Redo and Save & Reopen persistence, and confirm `mathHash` is identical before and after visual edits.
  - Duplicate the saved game and confirm uploaded symbol artwork and logo render on the duplicate.
  - Launch **Interactive Playtest** on desktop and phone: verify themed CSS tokens, game logo, custom symbol `<img>` tiles, spin execution, zero horizontal page overflow, and `>= 44px` phone touch targets.
  - Run a Preview **Generate** job, open **Export**, verify `Visual kit` readiness, download a `v9` `.tar` archive with `Visual kit` enabled, open **PAR sheet** with `"Include visual theme & artwork"` enabled and verify swatches/thumbnails in preview + downloaded HTML/Markdown/CSV.
  - Open public `/verify` signed out, drop the downloaded `v9` `.tar` archive, assert all verification stages including `Visual Kit` pass with zero network requests, and confirm uploaded symbol artwork and theme colors render in Offline Playtest and Round Replay.
- Run regression checks on existing `studio-playtest.spec.ts`, `studio-feature-export.spec.ts`, and `consumer-verifier.spec.ts` to confirm zero regression on non-artwork games.

**Verify** `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/studio-visual-kit.spec.ts`, regression E2E specs, and `corepack pnpm check` pass.

## Considered and set aside

- **Storing uploaded artwork on the filesystem outside SQLite (`assets/` directory on disk):** Set aside because Emotiona's single-database SQLite architecture (`workspace_games`, `export_packages`, `generation_artifacts`, WAL backups, atomic transactions) guarantees atomic copy-on-duplicate, atomic cascade deletion, and exact quota accounting without orphaned files on crash or extra VPS directory permissions. At `<= 4 MiB` per game and `<= 32 MiB` per account with content-addressed deduplication, SQLite `STRICT` BLOBs are fast, bounded, and directly observable in `GET /api/admin/ops`.
- **Rendering uploaded SVGs inline in the React DOM (`dangerouslySetInnerHTML` or `<svg>` injection) for CSS `currentColor` inheritance:** Set aside because even with a strict server-side sanitizer, inline DOM SVG injection collapses defense-in-depth into a single layer. Rendering every uploaded asset exclusively via `<img src="...">` (plus `Content-Security-Policy: default-src 'none'; sandbox` on HTTP responses and `img-src data:` in PAR HTML) ensures the browser enforces a second independent script/navigation/style isolation boundary.
- **Carving out a multipart/raw-binary exception in `auth::http::guard` for asset uploads:** Set aside because `auth::http::guard` enforces `Content-Type: application/json` + `is_same_origin` universally across all mutating `/api/*` endpoints as a core CSRF barrier, and `auth/http.rs` is also touched by concurrent `/verify` work. Encoding `<= 256 KiB` assets as base64 inside a `<= 384 KiB` JSON POST body preserves the exact CSRF invariant with negligible overhead (~33% on upload only, while `GET` serves raw immutable binary bytes).
- **Allowing `<use>` elements inside sanitized SVGs:** Set aside because `<use>` enables both external-fragment references and exponential "billion-laughs" rendering DoS bombs via nested `<use>` chains. Rejecting `<use>` keeps vector icons expressive (`<path>`, `<g>`, shapes, gradients, `<clipPath>`, `<mask>`) while eliminating the entire attack class.
- **Reusing archive version `v3`–`v8` instead of introducing `VISUAL_KIT_VERSION = 9`:** Set aside because `crates/emotiona-export/src/run.rs` binds each optional feature family to an exact deterministic archive version check (`manifest.version == archive_version(...)`). Using `VISUAL_KIT_VERSION = 9` strictly when `visual-kit.json` is present keeps `v2..=v8` 100% byte-identical and unambiguous across Rust and `@emotiona/consumer`.

## Risks

- **SVG parser edge cases or subtle bypasses (entity decoding order, nested transforms, malformed UTF-8, or real-world Figma/Illustrator SVG quirks):** Mitigated in Slice 1 by implementing a fail-closed strict grammar (decoding entities *before* validation, rejecting all `<!`, comments, CDATA, PIs, `<use>`, `<style>`, `on*`, and external/script/data URIs), enforcing depth/node/attribute caps, asserting canonical idempotency (`sanitize(sanitize(x)) == sanitize(x)`), and pairing server sanitization with `<img src>`-only rendering and HTTP `CSP: default-src 'none'; sandbox`.
- **`v9` archive version interaction with `EventCapabilities`, `PerBucket` saturated-prefix checkpoints, and `WagerMode`:** Mitigated in Slices 3 and 4 by explicitly updating both `run.rs` (`matches!(manifest.version, FEATURE_VERSION | PER_BUCKET_VERSION | VISUAL_KIT_VERSION)` and `saturated_prefix`) and `@emotiona/consumer` `verify-run.ts`, and pinning a real Rust-generated `v9` golden fixture covering composed `Evaluator 8` + visual kit in `crates/emotiona-export/tests/fixtures/run-v9-visual-kit.tar`.
- **Cross-account asset leakage on `CopyRevision` or shared-revision asset reads:** Mitigated in Slice 2 by restricting `GET /api/games/{gameId}/assets/{assetId}` to owners or active public games / active shared revisions (`workspace_revision_shares.audience_revision = workspace_games.visibility_revision`), copying *only* `assetId`s referenced in the copied revision's `editor` JSON on `CopyRevision`, and testing cross-account private/archived/unshared-revision isolation in `crates/emotiona-api/tests/game_assets.rs`.
- **PAR HTML response size exceeding `MAX_RESPONSE_BYTES` (8 MiB) with many large PNG/WebP assets:** Mitigated in Slice 3 because `crates/emotiona-api/src/par_sheet.rs` already streams through `BoundedWriter(8 MiB)` and returns structured `422 par_sheet_too_large` (and with `<= 4 MiB` per game, base64 expansion is at most ~5.33 MiB, leaving comfortable headroom under 8 MiB for typical games while safely bounding worst-case HTML + reel strips).
- **Merge conflicts with concurrent Studio plans (`buy-bonus-ante-bet` Slices 5–7, `consumer-sdk-verify-player` PR `#419`, and Rayon engine):** Mitigated by keeping Slices 1–4 completely disjoint from Studio UI files and `crates/emotiona-contract`, and explicitly declaring `Depends on: Slice 2, buy-bonus-ante-bet/5` on Slice 5 and `Depends on: Slice 3, Slice 4, Slice 5, buy-bonus-ante-bet/6, consumer-sdk-verify-player/3` on Slice 6 so Upshot sequences UI work cleanly.
