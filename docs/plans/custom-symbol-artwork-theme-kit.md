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
   - **PNG structural checks:** Exact 8-byte signature (`\x89PNG\r\n\x1a\n`), sequential chunk walk enforcing `chunk_length <= 0x7FFF_FFFF` and verifying `IEEE 802.3` CRC-32 on every chunk; reject unknown critical chunks (`chunk_type[0] & 0x20 == 0` outside `IHDR`, `PLTE`, `IDAT`, `IEND`), reject animated PNG chunks (`acTL`, `fcTL`, `fdAT`), reject duplicate `IHDR` or `PLTE`; mandatory first `IHDR` (`length == 13`, `width`/`height` in `1..=1024`, valid PNG color-type/bit-depth matrix, `compression == 0`, `filter == 0`, `interlace in 0..=1`); validate `PLTE` (`length % 3 == 0`, `3..=768`, forbidden on grayscale color types `0` and `4`, required before `IDAT` on indexed color type `3`); at least one non-empty contiguous `IDAT`; mandatory final `IEND` (`length == 0`) with **zero trailing bytes** after `IEND` (blocks polyglots).
   - **WebP structural checks (RFC 9649):** Exact `RIFF` header with `riff_size + 8 == bytes.len()` (exact EOF, zero trailing bytes) and `WEBP` FourCC; chunk walk verifying even-aligned chunks with zero padding byte; supports static `VP8 ` (keyframe check + `0x9d 0x01 0x2a` start code), `VP8L` (`0x2f` signature + version `0`), and `VP8X` (reserved bits zero, **rejects animated WebP** `flags & 0x02 != 0` / `ANIM` / `ANMF`, verifies embedded `VP8 `/`VP8L` dimensions match `VP8X` canvas dimensions, requires `ALPH` **only** when `VP8X` alpha flag `0x10` is set with lossy `VP8 `, and forbids `ALPH` when the bitstream chunk is lossless `VP8L`, whose bitstream encodes alpha directly per RFC 9649), enforcing `1..=1024 × 1..=1024`.
   - **Fail-closed pure-Rust SVG sanitizer & canonical re-serializer:**
     - Requires valid UTF-8 (`<= 262_144` bytes); during upload canonicalization, strips optional leading UTF-8 BOM, optional single leading `<?xml ...?>` declaration, harmless XML comments (`<!-- ... -->`), and benign `<title>`/`<desc>`/`<metadata>` subtrees (so standard Figma/Illustrator/Sketch exports upload cleanly), while strictly **rejecting** `<!DOCTYPE`, `<!ENTITY`, `<!ELEMENT`, `<!ATTLIST`, `<![CDATA[`, and any other `<?...?>` processing instruction. (Archive `v9` verification enforces exact canonical equality `sanitize(bytes) == bytes`, so archives reject BOM, comments, and metadata automatically.)
     - Enforces single root `<svg>` only (rejecting nested `<svg>`), max depth `16`, max elements `512`, max attributes per element `32`, no duplicate attributes, no namespace prefixes (only default `xmlns="http://www.w3.org/2000/svg"` on `<svg>`), and no non-whitespace text content inside allowed elements.
     - Decodes predefined XML entities (`&lt;`, `&gt;`, `&amp;`, `&quot;`, `&apos;`) and numeric character references strictly **before** attribute validation, rejecting surrogate (`0xD800..=0xDFFF`), out-of-range (`> 0x10FFFF`), and C0/C1/NUL control scalar values so entity-obfuscated URIs cannot bypass checks.
     - Strict element allowlist: root `svg` plus `g`, `defs`, `clipPath`, `mask`, `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon`, `linearGradient`, `radialGradient`, `stop` (explicitly rejecting `<script>`, `<foreignObject>`, `<iframe>`, `<embed>`, `<object>`, `<image>`, `<a>`, `<style>`, `<animate*>`, `<set>`, `<use>`, `<text>`). Rejecting `<use>` altogether eliminates SVG recursive/fan-out expansion DoS attacks.
     - Strict attribute allowlist per element: rejects all `on*` event attributes, all `style` attributes, all `href`/`xlink:href`, and any attribute value containing `http://`, `https://`, `data:`, `javascript:`, `vbscript:`, or `//`. Validates `id` (`^[A-Za-z][A-Za-z0-9_-]{0,63}$`, unique), local `url(#id)` references with strict **target-element-kind validation** (`fill`/`stroke` → `linearGradient`|`radialGradient` only; `clip-path` → `clipPath` only; `mask` → `mask` only) AND **DFS cycle detection** across `clipPath`/`mask`/gradient reference edges (blocking recursion DoS), paint colors (`none`, `currentColor`, `#rgb`, `#rrggbb`, `rgb(...)`, `rgba(...)`, basic named colors, `url(#id)`), finite numeric/percentage geometry, strict SVG `d` path grammar, `points`, strict `transform`/`gradientTransform` functions (`translate|scale|rotate|skewX|skewY|matrix`), and enumerated presentation tokens.
     - Requires explicit numeric `viewBox` (`min-x`, `min-y` finite in `[-4096, 4096]`, `0 < w, h <= 4096`) or positive numeric `width`/`height` (`1..=1024`), normalizes to explicit `viewBox` plus integer `width`/`height` in `1..=1024` (scaling proportionally to preserve aspect ratio whenever `viewBox` exceeds `1024` or lacks explicit `width`/`height`), and re-serializes canonically in deterministic attribute order with `xmlns="http://www.w3.org/2000/svg"`. Re-sanitizing canonical output is idempotent (`sanitize(sanitize(x)) == sanitize(x)`).
   - **Browser & HTTP defense-in-depth:** Render ALL uploaded artwork (PNG, WebP, and sanitized SVG) exclusively through `<img src="...">` (never `dangerouslySetInnerHTML`, never inline `<svg>` DOM injection). Serve `GET /api/games/{gameId}/assets/{assetId}` with `Content-Type`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, max-age=31536000, immutable`, `Vary: Cookie`, `ETag: "<assetId>"`, and `If-None-Match` → `304 Not Modified` (also with `Vary: Cookie`), while all error responses carry `Cache-Control: private, no-store`.
3. **Content-addressed per-game SQLite asset storage, JSON transport, strict access control, and copy semantics (Dec 18, 2026):**
   - Store assets in SQLite `STRICT` table `workspace_game_assets(game_id, asset_id, mime_type, width, height, bytes, created_at)` keyed by `(game_id, asset_id)` (`asset_id` = lowercase hex SHA-256 of canonical validated bytes), with `FOREIGN KEY (game_id) REFERENCES workspace_games(id) ON DELETE CASCADE`, plus explicit `DELETE FROM workspace_game_assets WHERE game_id = ?1` in `delete_game` (`crates/emotiona-api/src/games/store/mod.rs`).
   - Also create `STRICT` table `workspace_template_assets(account_id, template_id, asset_id, mime_type, width, height, bytes, created_at)` with `FOREIGN KEY (account_id, template_id) REFERENCES workspace_studio_templates(account_id, id) ON DELETE CASCADE` so saving a Studio template snapshots referenced assets and `ForkStudioTemplate` copies them atomically into the forked game. Invoke `migrate_assets(&tx)?` **after** `super::revision_schema::migrate(&tx)?` in `games/schema.rs` so `workspace_studio_templates` exists first.
   - **CSRF-preserving JSON transport (`POST` & `DELETE`):** Keep `auth::http::guard`'s universal `require_json` (`Content-Type: application/json`) + `is_same_origin` invariant untouched (avoiding any weakening of CSRF protection and avoiding edits to `crates/emotiona-api/src/auth/http.rs`). `POST /api/games/{gameId}/assets` accepts `Content-Type: application/json` (`{ "mimeType": "...", "dataBase64": "..." }`, body limit `384 KiB`), decodes base64 to `<= 262_144` bytes, runs pure-Rust validation/sanitization off the DB lock, and performs an idempotent content-addressed upsert. `DELETE /api/games/{gameId}/assets/{assetId}` likewise sends `Content-Type: application/json` (e.g., `{}`) + same-origin `Origin`.
   - **Strict access control & reference-safe deletion:**
     - Mutations (`POST`, `DELETE`) require game ownership on an **active** game (archived games return `409 game_archived`).
     - `DELETE /api/games/{gameId}/assets/{assetId}` rejects with `409 asset_in_use` whenever `assetId` is still referenced by `workspace_draft_editor` or any `workspace_revision_editor` for that game, protecting Undo/saved drafts and immutable named revisions.
     - Reads (`GET /api/games/{gameId}/assets/{assetId}`) via `can_read_game_assets(tx, member, game_id, asset_id)` allow the owner (including archived games for inspection prior to restore) OR a non-owner authenticated member **only** when `archived_at IS NULL && visibility = 'public'` AND `asset_id` is referenced by at least one actively shared named revision's `workspace_revision_editor` (`workspace_revision_shares.audience_revision = workspace_games.visibility_revision`). This prevents non-owners from reading unshared draft assets on public games even if they know a content hash.
     - Listing (`GET /api/games/{gameId}/assets`) is owner-only (returns asset metadata, `inUse` reference flag, and per-game / per-account quota totals).
   - **Atomic copy propagation:**
     - `duplicate_game`: copies all `workspace_game_assets` rows from `source_id` to `new_id` inside the same transaction, enforcing account-wide asset count and byte caps.
     - `CopyRevision`: extracts referenced `assetId`s from the copied revision's `editor` JSON and copies only those existing referenced assets into the new game inside the same transaction (gracefully omitting any dangling ref and never copying unrelated private assets across accounts), enforcing account-wide quotas.
     - `SaveStudioTemplate` / `SaveStudioRevisionTemplate` / `ForkStudioTemplate`: copies referenced existing assets to/from `workspace_template_assets` atomically while respecting account-wide quotas.
   - Expose aggregate and per-account asset counts/bytes in `GET /api/admin/ops` (`crates/emotiona-api/src/ops.rs`) AND update Studio's strict decoder (`apps/studio/src/accounts/ops-client.ts`) and dashboard (`ops-dashboard.tsx`) in the same slice (Slice 2) so strict unknown-key checks never fail on `main`.
4. **Exported `.tar` archive `v9` (`VISUAL_KIT_VERSION = 9`) and PAR sheet visuals (Dec 18, 2026):**
   - Add `pub visual_kit: bool` to `Supplements` (default `false`) and `const VISUAL_KIT_VERSION: u32 = 9` to `crates/emotiona-export/src/run.rs`.
   - When `supplements.visual_kit == false`: `archive_version` produces the exact existing `v2..=v8`, and archive bytes remain **100% byte-identical**.
   - When `supplements.visual_kit == true`: `archive_version` is `9` (`VISUAL_KIT_VERSION`); the archive appends canonical `visual-kit.json` (`<= 256 KiB`) after any `math-report.json`/`replay-evidence.json`, followed by sorted unique asset entries `assets/<sha256>.<ext>` (75–76 bytes, strictly within USTAR's 100-byte `name` field with zero `prefix`), each recorded in `manifest.files` with exact byte count and SHA-256. Update `read_run_package` to use ordered sequential optional-file parsing and `listed_entry_path(...)`, allow `EventCapability` sets and `PerBucket` saturated-prefix checkpoints on `v9`, validate `visual-kit.json` symbol IDs against the **union of symbol IDs across all modes** of the snapshot (base + feature modes), re-validate every embedded asset's SHA-256 == filename hash, run PNG/WebP/SVG validation (asserting canonical SVG equality), verify dimensions match `visual-kit.json`, and reject orphan or missing assets.
   - Add `#[serde(default, skip_serializing_if = "std::ops::Not::not")] pub include_visual_kit: bool` to `ParSheetOptions` and `#[serde(skip_serializing_if = "Option::is_none")] pub visuals: Option<ParSheetVisuals>` to `ParSheet`. When `visuals.is_none()` and `include_visual_kit == false`, JSON, Markdown, CSV, and HTML outputs (and `HTML_META_CSP` / `HTML_HTTP_CSP` with `img-src 'none'`) stay **100% byte-identical**.
   - Deduplicate asset payloads in `ParSheetVisuals` JSON (`assets: BTreeMap<String, ParSheetAsset>` referenced by `assetId` from `logo` and `symbols[].artwork`), and in PAR HTML embed each `<img src="data:image/...;base64,...">` **at most once** in the Visual Theme & Symbol Artwork catalog (+ optional logo once in `.masthead`), using compact `#rrggbb` color swatch + symbol label badges in Mode Paytables and Symbol Attribution rows so base64 overhead stays strictly `<= 5.33 MiB` within the `8 MiB` response limit. HTML relaxes ONLY `img-src 'none'` → `img-src data:` (`HTML_META_CSP_WITH_IMAGES` / `HTML_HTTP_CSP_WITH_IMAGES`).
5. **Parallel-work boundaries, clean dependency edges, and review/merge policy (Dec 18, 2026):**
   - **Slices 1–3** stay strictly in `crates/emotiona-export`, disjoint `crates/emotiona-api` modules (`games/assets*`, `games/schema.rs`, `games/store/*`, `ops.rs`, `par_sheet.rs`, `jobs/{export,generation,par_sheet,store}.rs`, plus a 1-line route merge in `lib.rs`), and the already-merged `apps/studio/src/accounts/{ops-client*,ops-dashboard*}` (Slice 2) — zero overlap with `buy-bonus-ante-bet` Slices 5–7, `consumer-sdk-verify-player` PR `#419`, or the parallel Rayon engine plan (`crates/emotiona-contract`).
   - **Slice 4** (`@emotiona/consumer` `v9` visual-kit + `WagerMode` verification) depends only on Slice 3 and runs in parallel with Studio authoring (Slice 5).
   - **Slice 5** (Studio authoring: `lines-draft.ts`, `theme-kit*`, `asset-client.ts`, `symbol-glyph.tsx`, `symbol-inspector.tsx`, `symbols-library.tsx`, `lines-inspector.tsx`, `saved-history.tsx`) explicitly depends on `Slice 2` and `buy-bonus-ante-bet/5` to avoid merge conflicts on `lines-draft.ts` and `saved-history.tsx`.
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
  - Tables: `workspace_game_assets` and `workspace_template_assets` (both `STRICT`, content-addressed on `asset_id`, created by `migrate_assets(&tx)?` after `revision_schema::migrate(&tx)?`).
  - Routes (mounted via `games::asset_routes()`):
    - `POST /api/games/{gameId}/assets` — JSON body `{ mimeType, dataBase64 }` (`Content-Type: application/json`, `<= 384 KiB`), returns `201 Created` (new) or `200 OK` (already present for game) with `{ assetId, mimeType, width, height, bytes, url }`, `Cache-Control: private, no-store`.
    - `GET /api/games/{gameId}/assets` — owner-only metadata + `inUse` flags + quota summary `{ assets, gameCount, gameBytes, accountCount, accountBytes, limits }`, `Cache-Control: private, no-store`.
    - `GET /api/games/{gameId}/assets/{assetId}` — raw validated bytes (owner, or non-owner iff active public game with `assetId` referenced by an actively shared named revision) with `Content-Type`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, max-age=31536000, immutable`, `Vary: Cookie`, `ETag: "<assetId>"`, `If-None-Match` → `304` (with `Vary: Cookie`); errors emit `Cache-Control: private, no-store`.
    - `DELETE /api/games/{gameId}/assets/{assetId}` — owner-only on active game (`Content-Type: application/json` + same-origin `Origin`), rejects with `409 asset_in_use` if referenced by `workspace_draft_editor` or any `workspace_revision_editor`, returns `200 OK` `{ deleted: true }` with `Cache-Control: private, no-store`.
- **Verified `v9` `.tar` archive contract (`crates/emotiona-export/src/run.rs` & `packages/emotiona-consumer`):**
  - Core entries (`manifest.json`, `definition.json`, `targets.json`, `pool.ndjson`, `events.ndjson`) + optional `math-report.json` + optional `replay-evidence.json` + optional `visual-kit.json` (`version: 1`, `themeKit`, `symbols` sorted by `id`, optional `logo`) + sorted unique `assets/<sha256>.<ext>` entries.
  - `manifest.version == 9` (`VISUAL_KIT_VERSION`) iff `visual-kit.json` is included; `v2..=v8` unchanged when `visual_kit == false`.
  - Every `assets/<sha256>.<ext>` entry is listed in `manifest.files`, referenced by `visual-kit.json`, hash-matched to its path and `manifest.files[].sha256`, and re-validated for format/bounds/SVG-sanitization in both Rust (`read_run_package`) and pure TypeScript (`@emotiona/consumer` `verifyArchive`).
- **PAR sheet visual contract (`crates/emotiona-export/src/par_sheet/`):**
  - `ParSheetOptions.include_visual_kit: bool` (`#[serde(default, skip_serializing_if = "std::ops::Not::not")]`) and `ParSheet.visuals: Option<ParSheetVisuals>` (`skip_serializing_if = "Option::is_none"`), keeping non-visual JSON/MD/CSV/HTML 100% byte-identical.
  - `ParSheetVisuals` deduplicates asset base64 blobs in `assets: BTreeMap<String, ParSheetAsset>` referenced by `assetId`; PAR HTML embeds each `<img>` once in the Visual Theme & Symbol Artwork catalog (+ optional logo once in `.masthead`).
  - HTML CSP: `HTML_META_CSP` (`img-src 'none'`) when `visuals.is_none()`; `HTML_META_CSP_WITH_IMAGES` (`img-src data:`) when `visuals.is_some()` (and matching `HTML_HTTP_CSP_WITH_IMAGES` header in `crates/emotiona-api/src/par_sheet.rs`).
- **Studio visual authoring & rendering (`apps/studio/src/`):**
  - `LinesSymbol.artwork?: SymbolArtworkRef` and `LinesDraft.themeKit?: VisualThemeKit` persisted in `workspace_draft_editor` / `workspace_revision_editor`, ignored by `linesAuthoringJson`, included in `saved-history.tsx` `parts()`/`adopt()` presentation group, with full Undo/Redo.
  - `SymbolGlyph` renders `<img src>` from `StudioAssetGameId` context (or optional `SymbolAssetResolverContext` override) with graceful fallback to vector/text glyph on load error.
  - Dedicated **Game → Theme** tab (`gameViews` + `ThemeKitPanel` + `ThemeKitInspector`) alongside **Symbol Inspector** custom artwork upload, plus consistent rendering across Overview, Symbols, Reels, Paytable, Paylines, Win Rules, Features, Playtest, Analyze, Parameter Sweep, Export/PAR Sheet, Round Replay, and `/verify`.

## Slices

Slices 1–3 deliver the complete backend Rust validation, SQLite storage, HTTP API, Admin Ops accounting, `v9` archive, and PAR sheet foundation with zero conflict against in-flight Studio UI work. Slice 4 (`@emotiona/consumer`) and Slice 5 (Studio authoring) execute in parallel once their respective backend prerequisites land, joining at Slice 6 (Playtest, Export, PAR Sheet UI, and `/verify` integration) and Slice 7 (Playwright desktop + phone E2E).

### Slice 1: Pure-Rust Asset Validation, SVG Sanitizer, & `VisualKit` Core (`crates/emotiona-export/src/visual_kit/`)

- **Status:** merged in #429
- **Merge:** on green

Implemented `crates/emotiona-export/src/visual_kit/` (`types.rs`, `png.rs`, `webp.rs`, `svg.rs`, `mod.rs`, `tests.rs`) with `base64 = "0.22"` (already pinned in `Cargo.lock`) and zero new third-party Rust dependencies. Provides shared bounds/error types, `AssetMimeType`, `ThemePresetId`, `ThemePalette`, `VisualThemeKit` (`preset_defaults`), `VisualKitManifest` (canonical JSON `wire::Record`), `ValidatedAsset`, `VisualKitBundle`, deduplicated `ParSheetVisuals`, pure-Rust IEEE 802.3 CRC-32 PNG validation, RFC 9649 static WebP validation (`VP8 `, `VP8L`, `VP8X` + lossy `ALPH`), fail-closed SVG allowlist parsing/normalization/canonical UTF-8 re-serialization with target-kind & DFS cycle detection, and an exhaustive unit and adversarial test suite.

Rules:
- All asset validation, SVG canonicalization, and Visual Theme Kit types live strictly in `crates/emotiona-export/src/visual_kit/` and never enter `crates/emotiona-contract`.
- Every validated asset is content-addressed by lowercase hex SHA-256 of its canonical validated bytes (`<= 256 KiB`, `1..=1024 × 1..=1024`).
- PNG validation verifies IEEE 802.3 CRC-32 on every chunk, rejects unknown critical chunks, APNG chunks, invalid `IHDR`/`PLTE`/non-contiguous `IDAT`, and forbids trailing bytes after `IEND`.
- WebP validation enforces exact `RIFF WEBP` EOF, rejects animated WebP (`VP8X` flag `0x02`, `ANIM`, `ANMF`), requires `ALPH` only when `VP8X` alpha flag `0x10` is set with lossy `VP8 `, and forbids `ALPH` with lossless `VP8L`.
- SVG sanitization strips optional BOM, leading `<?xml?>`, comments, and benign `<title>`/`<desc>`/`<metadata>` subtrees, decodes entities strictly before validation (rejecting surrogates and C0/C1/NUL numeric refs), enforces the 15-element allowlist, target-kind and DFS-acyclic `url(#id)` checks, normalized integer `width`/`height` in `1..=1024`, and idempotent canonical UTF-8 XML output (`sanitize(sanitize(x)) == sanitize(x)`).
- `VisualKitBundle` enforces `<= 32` assets, `<= 4 MiB` total, sorted unique symbols, canonical `visual-kit.json`, and zero orphan or dangling asset references.

### Slice 2: Content-Addressed SQLite Asset Store, HTTP Asset Endpoints, Copy/Template Propagation, & Admin Ops Accounting (`crates/emotiona-api` + `apps/studio/src/accounts/`)

- **Status:** merged in #437
- **Merge:** on green
- **Depends on:** Slice 1

Implemented content-addressed per-game and template SQLite asset storage (`workspace_game_assets`, `workspace_template_assets`) in `crates/emotiona-api/src/games/schema.rs`, storage/quota/visibility/copy/bundle-loader helpers in `crates/emotiona-api/src/games/assets_store.rs`, authenticated HTTP routes (`POST/GET /api/games/{gameId}/assets`, `GET/DELETE /api/games/{gameId}/assets/{assetId}`) in `crates/emotiona-api/src/games/assets.rs` mounted via `.merge(games::asset_routes())` in `crates/emotiona-api/src/lib.rs`, atomic copy/delete propagation across `duplicate_game`, `delete_game`, `CopyRevision`, `SaveStudioTemplate`, `SaveStudioRevisionTemplate`, `ForkStudioTemplate`, and `RemoveStudioTemplate`, Admin Ops telemetry in `crates/emotiona-api/src/ops.rs` plus Studio's strict `ops-client.ts` decoder and `ops-dashboard.tsx`, and the integration test suite `crates/emotiona-api/tests/game_assets.rs`.

Rules:
- `migrate_assets(&tx)?` runs after `revision_schema::migrate(&tx)?` and creates `STRICT` tables `workspace_game_assets` and `workspace_template_assets` with `CHECK` constraints (`image/png`, `image/webp`, `image/svg+xml`, `1..=1024` dimensions, `1..=262144` bytes) and `ON DELETE CASCADE` foreign keys.
- Asset uploads (`POST`) and deletes (`DELETE`) preserve `auth::http::guard`'s universal `Content-Type: application/json` + same-origin `Origin` invariant without modifying `auth/http.rs`; `validate_asset` runs off the SQLite lock, idempotent re-uploads return `200 OK` without double-counting quotas, and archived-game mutations return `409 game_archived`.
- Account-wide asset quotas (`<= 256` assets, `<= 32 MiB`) sum both `workspace_game_assets` (owned games) and `workspace_template_assets`, alongside per-game caps (`<= 32` assets, `<= 4 MiB`).
- `DELETE /api/games/{gameId}/assets/{assetId}` rejects with `409 asset_in_use` whenever the asset is referenced by `workspace_draft_editor` or any `workspace_revision_editor` for that game.
- Non-owner reads via `can_read_game_assets` are allowed strictly on active public games for existing assets referenced by at least one actively shared named revision (`workspace_revision_shares.audience_revision = workspace_games.visibility_revision`); `GET /{assetId}` serves raw bytes with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, max-age=31536000, immutable`, `Vary: Cookie`, `ETag: "<assetId>"`, and `If-None-Match` → `304 Not Modified`, while asset handler errors (including malformed UTF-8 paths) and metadata/mutation responses emit `Cache-Control: private, no-store` (`auth::http::guard` rejections retain `no-store` untouched).
- `GET /api/admin/ops` reports aggregate `storage.assets` (game + template totals and caps) and per-account `assetCount`/`assetBytes`, decoded strictly in `apps/studio/src/accounts/ops-client.ts`.

### Slice 3: Exported `.tar` Archive `v9` Visual Kit & PAR Sheet Visuals (`crates/emotiona-export` + `crates/emotiona-api`)

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/425 (c24d4e939800dfb9b532d9338f3f3e83829b1618) on Dec 18, 2026.

**Outcome** Exported `.tar` archives support the optional `v9` Visual Kit supplement (`visual-kit.json` + content-addressed `assets/<sha256>.<ext>`) with full reopen verification, PAR sheets optionally embed deduplicated theme palettes and symbol/logo thumbnails across JSON/Markdown/CSV/HTML with strict CSP, and non-visual `v2..=v8` archives and PAR sheets remain 100% byte-identical.

**Changes for members** Export and PAR sheet backend APIs accept `supplements.visualKit` and `includeVisualKit`, producing tamper-evident `v9` archives and visual PAR sheets; non-visual exports remain byte-identical.

The slice covers:

- Update `crates/emotiona-export/src/{archive.rs,lib.rs,run.rs}`:
  - Generalize `archive::write` to accept dynamic entry path/limit pairs (`(&str, u64, &[u8])`) and add `listed_entry_path(archive, path: &str, limit: u64, evidence: &FileEvidence)` while keeping strict USTAR checks (zero `prefix`, `name.len() <= 100`, exact octal size, zero padding/trailer).
  - Add `const VISUAL_KIT_VERSION: u32 = 9;` and `const VISUAL_KIT_MANIFEST: File = File { path: "visual-kit.json", limit: 256 * 1024 };`, and add `pub visual_kit: bool` (`#[serde(default)]`) to `Supplements`.
  - Update `archive_version(...)` to return `VISUAL_KIT_VERSION` (9) when `supplements.visual_kit` is true, and unchanged `v2..=v8` when false.
  - Add `encode_run_package_with_visual_kit(..., supplements, visual_kit: Option<&VisualKitBundle>, max_bytes)` (keeping `encode_run_package` and `encode_run_package_with_supplements` delegating with `None` and requiring `supplements.visual_kit == visual_kit.is_some()`).
  - Emit canonical `visual-kit.json` and sorted unique `assets/<sha256>.<ext>` entries (each listed in `manifest.files`).
  - Update `read_run_package`:
    - Accept `VISUAL_KIT_VERSION` (9); allow `EventCapability` sets and `PerBucket` saturated-prefix checkpoints on `v9` as well as `v7`/`v8`.
    - Replace `optional.last()` with ordered sequential cursor parsing over `manifest.files[4..]` (`math-report.json` → `replay-evidence.json` → `visual-kit.json` → sorted `assets/<sha256>.<ext>`), rejecting `visual-kit.json` or `assets/*` on `v2..=v8` and requiring `visual-kit.json` on `v9`.
    - Validate `visual-kit.json` symbol IDs against the **union of symbol IDs across all modes** of `snapshot` (base + feature modes/overrides, supporting feature-only symbols such as Hold & Spin coins); enforce sorted unique symbol IDs, valid `VisualThemeKit`, and strict `assets/<sha256>.<ext>` path format.
    - Read every declared `assets/<sha256>.<ext>` USTAR entry via `listed_entry_path` in strict ascending lexicographical order: verify SHA-256 == filename hash == `manifest.files[].sha256`, verify count `<= 32` and total bytes `<= 4 MiB`, re-run `visual_kit::validate_asset` (for SVG, require canonical output == archive bytes), verify `(width, height)` match `visual-kit.json`, and reject any orphan or missing asset.
    - Attach `pub visual_kit: Option<VerifiedVisualKit>` on `RunPackage`.
- Update `crates/emotiona-export/src/par_sheet/{mod.rs,html.rs,markdown.rs,csv.rs}`:
  - Add `#[serde(default, skip_serializing_if = "std::ops::Not::not")] pub include_visual_kit: bool` on `ParSheetOptions` and `#[serde(skip_serializing_if = "Option::is_none")] pub visuals: Option<ParSheetVisuals>` on `ParSheet`, plus `ParSheet::with_visuals(...)` and automatic population in `ParSheet::from_run_package` when `options.include_visual_kit` is true and `package.visual_kit` is `Some`.
  - Keep JSON, Markdown, CSV, and HTML **100% byte-identical** when `sheet.visuals.is_none()` and `options.include_visual_kit == false` (preserving `HTML_META_CSP` with `img-src 'none'`).
  - When `sheet.visuals.is_some()`:
    - JSON: emits deduplicated `visuals.assets` map referenced by `assetId`.
    - Markdown: emit `## Visual Theme & Symbol Artwork` with escaped theme preset, palette table, optional logo metadata, and symbol catalog table.
    - CSV: emit `[VISUAL_THEME]` and `[SYMBOL_VISUALS]` sections with all free-text/identifier cells formula-neutralized via `Cell::Text`.
    - HTML: emit `HTML_META_CSP_WITH_IMAGES` (`"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"`), render optional logo `<img src="data:...">` once in `.masthead`, render each symbol `<img src="data:image/...;base64,...">` **once** inside the Visual Theme & Symbol Artwork catalog alongside `#rrggbb` color swatches, and render compact `#rrggbb` color swatch + symbol label badges in Mode Paytables and Symbol Attribution rows so base64 payloads never multiply across tables.
- Wire `crates/emotiona-api` export and PAR sheet endpoints:
  - `crates/emotiona-api/src/jobs/{store.rs,export.rs,export/staging.rs,generation.rs}`:
    - Expose `pub(super) fn source_game_id(...)` in `jobs/store.rs`, carry `pub(super) game_id: Option<String>` on `staging::Source` and `ParSheetContext` (resolved via `source_game_id` from `generation_jobs.game_id` or `input.revision.gameId`).
    - Expose `visualKitAvailable` and `visualKitAssetCount` in `package-readiness`.
    - When `selection.supplements.visual_kit == true`, load the saved game's `VisualKitBundle` (from `workspace_revision_editor` if `origin.revision_id` is present, else `workspace_draft_editor`), filter `editor.symbols` strictly to the all-mode symbol union of the frozen run's `snapshot` (bundling only assets referenced by surviving symbols + `logoAssetId`), pass it into `stage_package` → `encode_run_package_with_visual_kit`, and verify `package.visual_kit == Some(expected)` inside `VerifiedProgress::check_package` before publishing. Reject cleanly with `422 package_verification_failed` if the run has no linked saved game editor.
  - `crates/emotiona-api/src/par_sheet.rs` and `crates/emotiona-api/src/jobs/par_sheet.rs`:
    - Add `HTML_HTTP_CSP_WITH_IMAGES` (`format!("{HTML_META_CSP_WITH_IMAGES}; frame-ancestors 'self'")`) and select `HTML_HTTP_CSP` vs `HTML_HTTP_CSP_WITH_IMAGES` based on `sheet.visuals.is_some()`.
    - On `POST /api/studio/par-sheet` (extracting `Extension(account)`), accept optional `includeVisualKit: bool`, `gameId: Option<String>`, and `visualDraft: Option<DraftVisualMetadata>`. When `gameId` is `None`, allow theme-only `visualDraft` (rejecting or ignoring any `assetId` refs without a readable `gameId`); when `gameId` is `Some`, fetch referenced asset bytes strictly from SQLite `workspace_game_assets` after `can_read_game_assets` check (never trusting raw client base64 inline in PAR requests).
    - On `POST /api/generation/jobs/{id}/par-sheet`, accept optional `includeVisualKit: bool` and load the linked saved game's visual kit via `context.game_id` (filtered to all-mode snapshot symbols).
- Commit one compact (`< 32 KiB`) real Rust-generated golden `v9` `.tar` fixture `crates/emotiona-export/tests/fixtures/run-v9-visual-kit.tar` (containing a verified `Evaluator 8` run with theme kit, logo, and PNG + WebP + sanitized SVG symbol art) verified in `crates/emotiona-export/tests/sdk_golden_fixtures.rs`, plus unit/integration tests in `crates/emotiona-export/src/{run/tests.rs,par_sheet/{tests,renderer_tests}.rs}` and `crates/emotiona-api/tests/visual_kit_export.rs` (explicitly asserting `v2..=v8` and non-visual PAR sheets—including JSON—are 100% byte-identical, testing draft symbol drift filtering, tampered `v9` archives, theme-only unsaved-draft PAR sheets, and formula-injected visual labels).

**Verify** `cargo test -p emotiona-export`, `cargo test -p emotiona-api visual_kit_export`, `cargo test -p emotiona-api par_sheet`, and `cargo clippy --workspace --all-targets -- -D warnings` pass.

### Slice 4: `@emotiona/consumer` `v9` Visual Kit & `WagerMode` Verification, Pure-TS Asset Validation & Extraction (`packages/emotiona-consumer`)

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/425 (c24d4e939800dfb9b532d9338f3f3e83829b1618) on Dec 18, 2026.

**Outcome** The zero-dependency `@emotiona/consumer` TypeScript SDK cryptographically verifies `v9` `.tar` archives with embedded `visual-kit.json` and `assets/<sha256>.<ext>` entries (including full `Evaluator 8` `WagerMode` and multi-mode feature-symbol parity with `crates/emotiona-export`), rejects tampered or unsafe assets, and provides safe `<img src>` URL/data-URI extraction helpers for external frontends and `/verify`.

**Changes for members** External SDK integrators and the offline `/verify` player can verify and render `v9` visual-kit archives (including alternate-wager and feature-symbol games) in pure TypeScript with zero runtime dependencies.

The slice covers:

- Add `packages/emotiona-consumer/src/visual-kit.ts` (zero runtime dependencies, strict TS):
  - Pure-TS IEEE 802.3 CRC-32 + PNG chunk/IHDR/critical-chunk/APNG/PLTE/IDAT/IEND/zero-trailing validator, RFC 9649 WebP `RIFF WEBP` `VP8 `/`VP8L`/`VP8X` (non-animated, `ALPH` only with `VP8 `) validator, and strict fail-closed SVG allowlist validator mirroring `crates/emotiona-export/src/visual_kit/{png,webp,svg}.rs` (single root `<svg>`, rejecting BOM/comments/metadata/DTD/ENTITY/CDATA/PIs, disallowed elements/attributes, `on*`, `style`, external/script/data URIs, surrogate/control numeric refs, wrong-kind or cyclic `url(#id)`, and asserting canonical re-serialized equality).
  - Canonical `visual-kit.json` parser/validator (`VisualKitManifest`, `VisualThemeKit`, `VisualKitSymbol`, `VisualKitAssetRef`, sorted unique symbol IDs matching the all-mode symbol union of `definition.json`, strict `#rrggbb` palette hex, strict `assets/<sha256>.<ext>` paths).
  - Safe extraction helpers: `assetToDataUri(asset)` (base64 data URI from verified `mimeType` + `bytes`) and `createVisualKitObjectUrls(visualKit)` returning `{ urls: ReadonlyMap<string, string>, revoke: () => void }` for clean browser `<img>` rendering without memory leaks.
- Update `packages/emotiona-consumer/src/{identities.ts,types.ts,verify-run.ts,index.ts}`:
  - Collect the union of symbol IDs across **all modes** (base + feature modes/overrides, across both `emotiona-free-spins-math` and `emotiona-composed-math`) in `ParsedMathSummary.symbols` so feature-only symbols (e.g., Hold & Spin coins) validate cleanly in `visual-kit.json`.
  - Add `WagerMode` verification parity (`9`-element `emotiona-composed-math` tuple, `"alternate-wager"` `EventCapability`, optional `manifest.wager`, `RoundStarted.wagerMode`, `wager`-divided RTP) so `v9` archives combining `WagerMode` + `VisualKit` verify identically to Rust.
  - Add `VISUAL_KIT_ARCHIVE_VERSION = 9`, update `expectedArchiveVersion(...)` and `RunSupplements` (`visualKit: boolean`), and update `verify-run.ts` to validate `v9` archives (including `v9` combined with `EventCapabilities`, `PerBucket` saturated prefix, and `WagerMode`), checking exact SHA-256 == filename hash, zero orphan assets, zero missing references, `<= 32` assets, `<= 4 MiB` total, and per-asset structural/SVG validation.
  - Attach `readonly visualKit?: VerifiedVisualKit` on `VerifiedRunArchive` and add a `"visual-kit"` check stage to `VerificationReport` when present.
- Update `packages/emotiona-consumer/README.md` with `v9` visual-kit verification and `<img src>` rendering guidance.
- Expand `packages/emotiona-consumer/src/verify.test.ts` (and parity tests) to verify `crates/emotiona-export/tests/fixtures/run-v9-visual-kit.tar` alongside an adversarial `v9` tamper matrix (orphan asset, missing referenced asset, SHA-256 mismatch, filename != SHA-256, non-canonical or `<script>`/`onload`/cyclic-`clipPath` SVG, PNG trailing polyglot/APNG, WebP animated/`VP8X`+`VP8L`+`ALPH`, wrong version `8` with `visual-kit.json`, `v9` missing `visual-kit.json`, feature-only symbol art, and `WagerMode` + `v9`) and confirm all existing `v1..=v8` fixtures remain 100% green.

**Verify** `corepack pnpm exec nx run emotiona-consumer:format`, `corepack pnpm exec nx run emotiona-consumer:lint`, `corepack pnpm exec nx run emotiona-consumer:typecheck`, `corepack pnpm exec nx run emotiona-consumer:test`, and `corepack pnpm exec nx run emotiona-consumer:build` pass.

### Slice 5: Studio Asset Client, Visual Theme Kit Editor, `SymbolGlyph` Artwork Rendering, & Symbol Inspector Upload (`apps/studio/src/studio-preview/`)

- **Status:** merged in #448
- **Merge:** on green
- **Depends on:** Slice 2, buy-bonus-ante-bet/5

Implemented the Studio side of custom artwork and themes in `apps/studio/src/studio-preview/`: theme types, presets, strict decoders, and asset reference helpers (`theme-kit.ts`), a typed client for the Slice 2 asset API (`asset-client.ts`), one shared upload control (`asset-upload.tsx`), the **Game → Theme** tab and its inspector (`theme-kit-panel.tsx`, `theme-kit-inspector.tsx`, `theme-kit.css`), the **Custom Artwork** card in Symbol Inspector, artwork rendering in the shared `SymbolGlyph`, a themed Overview with the game logo, and artwork and theme support in saved-history compare, adopt, and "Save edits as new game". `library/imports.ts` keeps this game's own artwork when it adopts symbols from a template.

Rules:
- Uploaded artwork (PNG, WebP, and sanitized SVG) renders only through `<img src>`, never through `dangerouslySetInnerHTML` or an inline `<svg>`. When an image is missing or fails to load, `SymbolGlyph` shows the built-in glyph.
- `symbol.artwork` and `draft.themeKit` are optional presentation fields outside `linesAuthoringJson`, so they never change `mathHash`. Code that rebuilds a draft must carry both.
- Theme presets in `theme-kit.ts` match `preset_defaults` in `crates/emotiona-export/src/visual_kit/types.rs`. Changing any color, frame, badge, or fit sets `presetId` to `custom`. Studio Slate without a logo is stored as no `themeKit`.
- Artwork without its own `fit` uses the theme's `defaultArtworkFit`. Symbol views read it and the symbol frame from the registry's `DraftScope`, so every view under the Studio shell shares them.
- `"Remove artwork"` and `"Remove logo"` only edit the draft. Stored files are deleted only through `"Delete unused asset"`, which never lists a file that the open draft uses.
- "Save edits as new game" copies the referenced assets. It removes a reference only when a retry cannot help (missing file, full quota, or rejected bytes). Network, sign-in, and server errors stop the save so it can be retried.

### Slice 6: End-to-End Visual Kit Rendering Across Playtest, Export, PAR Sheet UI, Round Replay, and Offline `/verify` Player

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3, Slice 4, Slice 5, buy-bonus-ante-bet/6, consumer-sdk-verify-player/3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/425 (c24d4e939800dfb9b532d9338f3f3e83829b1618) on Dec 18, 2026.

**Outcome** Visual Theme Kits and uploaded symbol/logo artwork render consistently in Interactive Playtest, Export `v9` package creation, Studio PAR Sheet preview/download, Export Round Replay, and the standalone offline `/verify` Drop-to-Verify & Replay Player without breaking `/verify`'s strict Studio isolation or non-artwork workflows.

**Changes for members** Interactive Playtest cabinets adopt the game's Visual Theme Kit and logo; Export adds a `"Visual kit"` package supplement checkbox producing `v9` `.tar` archives; PAR Sheet adds an `"Include visual theme & artwork"` toggle with live thumbnail/swatch previews and HTML/Markdown/CSV/JSON downloads; and `/verify` cryptographically verifies and renders `v9` archives offline with custom symbol artwork, theme colors, and game logo.

The slice covers:

- **Interactive Playtest (`apps/studio/src/playtest/{playtest-view.tsx,cabinet.tsx,playtest.css}`):**
  - Pass `themeKit?: VisualThemeKit` into `LiveMathCabinet`, apply `themeKitCssVars(themeKit)` + `data-symbol-frame` / `data-badge-style` to `.studio-playtest` (defaulting to exact existing `--pt-*` tokens when `themeKit` is unset so standard games are visually unchanged), and render the optional game logo (`<img className="pt-cabinet-logo" src={gameAssetUrl(savedGameId, logoAssetId)} alt="" />`) cleanly inside the cabinet header on desktop and phone widths.
- **Export & Round Replay (`apps/studio/src/export/{client.ts,export.tsx,round.tsx}`):**
  - Extend `Supplements` with `visualKit: boolean`, decode `visualKitAvailable` and `visualKitAssetCount` in `readReadiness`, and add `"Visual kit"` to `supplementOptions` in `export.tsx` (disabled with clear tooltip when `visualKitAvailable` is false, showing asset count when available).
  - Apply `themeKitCssVars(draft.themeKit)` to Export's `RoundReplay` stage in `round.tsx`.
- **PAR Sheet UI (`apps/studio/src/export/{par-sheet-client.ts,par-sheet-view.tsx}`):**
  - Extend `ParSheetOptions` with `includeVisualKit: boolean` (default `false`), decoding `options.includeVisualKit` as an optional boolean defaulting to `false` so non-visual PAR JSON (which omits `"includeVisualKit"`) decodes cleanly.
  - Pass `gameId` + compact `visualDraft` metadata on draft PAR sheet requests (`POST /api/studio/par-sheet`) and `includeVisualKit` on run PAR sheet requests (`POST /api/generation/jobs/{id}/par-sheet`).
  - Strictly decode optional deduplicated `sheet.visuals` (`themeKit`, `logoAssetId`, `symbols`, `assets`) in `par-sheet-client.ts`, add an `"Include visual theme & artwork"` checkbox in `ParSheetWorkspace`, and render theme palette swatches, logo preview, and symbol artwork thumbnails (`<img src="data:...">`) in the Studio PAR Sheet preview.
- **Standalone Offline `/verify` Player (`apps/studio/src/verifier/{verifier-app.tsx,scorecard.tsx,inspector-tabs.tsx,offline-playtest.tsx,round-replay.tsx,verifier.css}`):**
  - Respect `/verify`'s strict ESLint isolation (consume ONLY `@emotiona/consumer` exports — zero private `apps/studio/src/*` imports!).
  - Surface the `Visual Kit` verification check in `scorecard.tsx` for `v9` archives (showing asset count and SHA-256 verification status).
  - Manage object URLs via `@emotiona/consumer`'s `createVisualKitObjectUrls(archive.visualKit)` with deterministic `revoke()` cleanup on archive swap/unmount.
  - Render verified `themeKit` palette CSS variables, game logo, and symbol artwork (`<img src={objectUrl}>`, falling back to symbol icon/ID) inside `Overview & Pool`, `Offline Playtest`, and `Round Replay`, plus show `visual-kit.json` and `assets/<sha256>.<ext>` metadata in `Archive Files`.
- Add Vitest component tests covering Playtest theme/logo rendering, Export `visualKit` readiness/toggle, PAR Sheet visual preview/options (including omitted `includeVisualKit` non-visual JSON), and `/verify` `v9` offline scorecard + Playtest/Replay rendering + object-URL cleanup, and confirm `.vite/manifest.json` import-closure isolation for `verify.html` remains intact.

**Verify** `corepack pnpm exec nx run-many --projects=emotiona-consumer,studio --targets=format,lint,typecheck,test,build` and `corepack pnpm check` pass.

### Slice 7: End-to-End Playwright Verification (Desktop & Phone) for Custom Symbol Artwork & Visual Theme Kit

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 6

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/425 (c24d4e939800dfb9b532d9338f3f3e83829b1618) on Dec 18, 2026.

**Outcome** The complete live Studio + Rust API + offline `/verify` flow for custom symbol artwork and Visual Theme Kits is verified end-to-end on both desktop and phone viewports with zero regression on non-artwork games.

**Changes for members** Automated Playwright E2E coverage locks in the full upload, theme authoring, Playtest, `v9` export, visual PAR sheet, and offline `/verify` workflow across desktop and phone viewports.

The slice covers:

- Provision dedicated per-project member accounts (`visual-kit-desktop`, `visual-kit-phone`) in `apps/studio/e2e/run.ts` so concurrent Playwright projects never collide on saved games or asset quotas.
- Add `apps/studio/e2e/studio-visual-kit.spec.ts` exercising the live Rust + Studio stack at desktop (`1280×800`) and phone (`390×844`):
  - Open Studio, save a game, upload real PNG, WebP, and sanitized SVG artwork to distinct symbols in **Symbol Inspector**, confirm `<img src="/api/games/...">` loads with `200` + `CSP: default-src 'none'; sandbox` + `nosniff` + `Vary: Cookie`, and confirm a malicious SVG (`<script>` / `onload`) is rejected cleanly with an inline alert.
  - Open **Game → Theme**, switch to **Obsidian Gold**, customize accent color + symbol frame (`Pill`), upload a game logo, confirm Undo/Redo and Save & Reopen persistence, and confirm `mathHash` is identical before and after visual edits.
  - Duplicate the saved game and confirm uploaded symbol artwork and logo render on the duplicate.
  - Launch **Interactive Playtest** on desktop and phone: verify themed CSS tokens, game logo, custom symbol `<img>` tiles, spin execution, zero horizontal page overflow, and `>= 44px` phone touch targets.
  - Run a Preview **Generate** job, open **Export**, verify `Visual kit` readiness, download a `v9` `.tar` archive with `Visual kit` enabled, open **PAR sheet** with `"Include visual theme & artwork"` enabled and verify swatches/thumbnails in preview + downloaded HTML/Markdown/CSV.
  - Open public `/verify` signed out, drop the downloaded `v9` `.tar` archive, assert all verification stages including `Visual Kit` pass with zero network requests, and confirm uploaded symbol artwork and theme colors render in Offline Playtest and Round Replay.
- Run regression checks on existing `studio-playtest.spec.ts`, `studio-feature-export.spec.ts`, `consumer-verifier.spec.ts`, and `admin-ops.spec.ts` to confirm zero regression on non-artwork games and Admin Ops.

**Verify** `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/studio-visual-kit.spec.ts`, regression E2E specs, and `corepack pnpm check` pass.

## Considered and set aside

- **Storing uploaded artwork on the filesystem outside SQLite (`assets/` directory on disk):** Set aside because Emotiona's single-database SQLite architecture (`workspace_games`, `export_packages`, `generation_artifacts`, WAL backups, atomic transactions) guarantees atomic copy-on-duplicate, atomic cascade deletion, and exact quota accounting without orphaned files on crash or extra VPS directory permissions. At `<= 4 MiB` per game and `<= 32 MiB` per account with content-addressed deduplication, SQLite `STRICT` BLOBs are fast, bounded, and directly observable in `GET /api/admin/ops`.
- **Rendering uploaded SVGs inline in the React DOM (`dangerouslySetInnerHTML` or `<svg>` injection) for CSS `currentColor` inheritance:** Set aside because even with a strict server-side sanitizer, inline DOM SVG injection collapses defense-in-depth into a single layer. Rendering every uploaded asset exclusively via `<img src="...">` (plus `Content-Security-Policy: default-src 'none'; sandbox` on HTTP responses and `img-src data:` in PAR HTML) ensures the browser enforces a second independent script/navigation/style isolation boundary.
- **Carving out a multipart/raw-binary exception in `auth::http::guard` for asset uploads:** Set aside because `auth::http::guard` enforces `Content-Type: application/json` + `is_same_origin` universally across all mutating `/api/*` endpoints as a core CSRF barrier, and `auth/http.rs` is also touched by concurrent `/verify` work. Encoding `<= 256 KiB` assets as base64 inside a `<= 384 KiB` JSON POST body (and sending `Content-Type: application/json` on `DELETE`) preserves the exact CSRF invariant with negligible overhead (~33% on upload only, while `GET` serves raw immutable binary bytes).
- **Allowing `<use>` elements inside sanitized SVGs:** Set aside because `<use>` enables both external-fragment references and exponential "billion-laughs" rendering DoS bombs via nested `<use>` chains. Rejecting `<use>` keeps vector icons expressive (`<path>`, `<g>`, shapes, gradients, `<clipPath>`, `<mask>`) while eliminating the entire attack class.
- **Reusing archive version `v3`–`v8` instead of introducing `VISUAL_KIT_VERSION = 9`:** Set aside because `crates/emotiona-export/src/run.rs` binds each optional feature family to an exact deterministic archive version check (`manifest.version == archive_version(...)`). Using `VISUAL_KIT_VERSION = 9` strictly when `visual-kit.json` is present keeps `v2..=v8` 100% byte-identical and unambiguous across Rust and `@emotiona/consumer`.

## Risks

- **SVG parser edge cases or subtle bypasses (entity decoding order, cyclic `<clipPath>`/`<mask>`, nested `<svg>`, malformed UTF-8, or real-world Figma/Illustrator exports):** Mitigated in Slice 1 by implementing a fail-closed strict grammar (stripping harmless BOM/comments/`<title>`/`<desc>`/`<metadata>` during upload canonicalization, decoding entities *before* validation and rejecting surrogates/controls, enforcing single root `<svg>` + target-element-kind + DFS cycle detection on `url(#id)`, rejecting `<!DOCTYPE`/`<!ENTITY`/`<![CDATA[`/non-`<?xml?>` PIs/`<use>`/`<style>`/`on*`/external-script-data URIs, enforcing `viewBox` bounds and depth/node/attribute caps, asserting canonical idempotency `sanitize(sanitize(x)) == sanitize(x)`), and pairing server sanitization with `<img src>`-only rendering and HTTP `CSP: default-src 'none'; sandbox`.
- **`v9` archive version interaction with `EventCapabilities`, `PerBucket` saturated-prefix checkpoints, feature-only symbols, and `WagerMode`:** Mitigated in Slices 3 and 4 by using ordered sequential optional-file parsing in `run.rs`, including `VISUAL_KIT_VERSION` (9) in capability and `saturated_prefix` checks, validating `visual-kit.json` symbols against the all-mode symbol union, adding `WagerMode` parity in `@emotiona/consumer`, and pinning a real Rust-generated `v9` golden fixture in `crates/emotiona-export/tests/fixtures/run-v9-visual-kit.tar`.
- **Cross-account asset leakage or browser cache bleed on shared revisions:** Mitigated in Slice 2 by restricting non-owner `GET /api/games/{gameId}/assets/{assetId}` strictly to `asset_id`s referenced by actively shared named revisions on active public games (`workspace_revision_shares.audience_revision = workspace_games.visibility_revision`), emitting `Vary: Cookie` on `200`/`304` responses and `Cache-Control: private, no-store` on errors, copying only referenced assets on `CopyRevision`, and testing cross-account private/archived/unshared-draft isolation in `crates/emotiona-api/tests/game_assets.rs`.
- **PAR HTML response size exceeding `MAX_RESPONSE_BYTES` (8 MiB) with many large PNG/WebP assets:** Mitigated in Slice 3 by deduplicating asset base64 payloads in `ParSheetVisuals` JSON (`assets` map) and emitting each `<img src="data:...">` at most once in PAR HTML (catalog + optional masthead logo, with compact color swatches in Mode Paytables and Symbol Attribution), capping base64 overhead at `<= 5.33 MiB` within the `8 MiB` `BoundedWriter` limit.
- **Asset deletion breaking Undo, named revisions, or conflict recovery (`saveEditsAsNewGame`):** Mitigated in Slice 2 by rejecting `DELETE` with `409 asset_in_use` when referenced by `workspace_draft_editor` or any `workspace_revision_editor`, and in Slice 5 by making `"Remove artwork"`/`"Remove logo"` pure Undo-safe `draft.edit(...)` operations, offering explicit `"Delete unused asset"` in `ThemeKitInspector`, and copying/stripping asset references cleanly in `saveEditsAsNewGame`.
- **Merge conflicts with concurrent Studio plans (`buy-bonus-ante-bet` Slices 5–7, `consumer-sdk-verify-player` PR `#419`, and Rayon engine):** Mitigated by keeping Slices 1–4 completely disjoint from active Studio UI files and `crates/emotiona-contract` (only touching already-merged `apps/studio/src/accounts/` in Slice 2), and explicitly declaring `Depends on: Slice 2, buy-bonus-ante-bet/5` on Slice 5 and `Depends on: Slice 3, Slice 4, Slice 5, buy-bonus-ante-bet/6, consumer-sdk-verify-player/3` on Slice 6 so Upshot sequences UI work cleanly.
