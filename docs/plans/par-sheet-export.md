# Human-readable PAR sheet export

**Status:** proposed

Proposed on Dec 18, 2026. Built on the merged `Evaluator 8` (`emotiona-composed-math`) foundation to deliver deterministic, human-readable PAR sheets in Markdown, CSV, and print-ready HTML/PDF for any Emotiona game draft, retained Generation run, or exported consumer archive. No slices are authorized yet.

[Planning index](../plans.md) · [Studio export and verification](studio-export.md) · [Per-mode overrides and composable Free Spins × Grid Effects](composable-modes-and-effects.md) · [Mathematics and execution](../studio-design/math.md)

**Goal** Designers, studios, clients, and compliance reviewers can inspect a complete, mathematically authoritative PAR sheet inside Studio Export and export deterministic **Markdown (`.md`)**, **CSV (`.csv`)**, and **print-ready HTML (`.html`) / Print-to-PDF** documents for both unverified math drafts and verified Generation runs across all evaluators (`v1`, `v3`–`v8`).

## Why

1. **Consumer archives are machine-only:** [crates/emotiona-export](../../crates/emotiona-export/src/lib.rs) produces verified USTAR `.tar` bundles for downstream runtimes, and `examples/inspect.rs` prints only basic totals. Reviewers and clients have no human-readable math specification showing reels, paytables, feature rules, tail odds, and RTP attribution in one authoritative document.
2. **Composable `Evaluator 8` games need unified multi-mode documentation:** With [composable-modes-and-effects](composable-modes-and-effects.md) complete, a single game can combine Base Game, Free Spins, Grid Effects, irregular layouts, and Hold & Spin with per-mode overrides and inheritance. Documenting those modes manually drifts out of sync with `mathHash`.
3. **Exact distribution math currently lives only in the browser:** [apps/studio/src/analysis/report.ts](../../apps/studio/src/analysis/report.ts) computes exact rational variance, standard deviation, CV, skewness, quantiles, and payout bands in TypeScript, leaving Rust exports and CLI inspection without reusable exact statistics or classic PAR Volatility Index (`1.96 × SD`) and tail-odds tables.
4. **Drafts have no pre-generation spec export:** Teams often review a game's symbol math, reel weights, paytable, feature rules, and exact single-spin enumeration before running a full Generation job, yet Export currently gates everything behind a retained Generation run.

## Decisions

1. **Merge policy (owner, Dec 18, 2026):** All slices in this plan use `- **Merge:** on green` once authorized and CI passes on the current PR head.
2. **Independent reviews (owner, Dec 18, 2026; updated Dec 18, 2026):** Originally directed Claude Opus (`claude-opus-5-5` on `providerInstanceId: "antigravity"`, `thought_level: "high"`). After Antigravity third-party quota exhaustion for `claude-opus-5-5`, the owner authorized fresh-context `gemini-4-neon` (`thought_level: "high"`, `providerInstanceId: "antigravity"`, disclosed as same-provider review rather than cross-provider) for plan and implementation slice reviews.
3. **Cleanest design without backwards-compatibility shims (owner, Dec 18, 2026):** Prefer clean, canonical Rust-authoritative schemas and APIs without legacy shims, while keeping existing verified `.tar` consumer archive wire formats (`v2`–`v8`) and `read_run_package` verification intact.
4. **Parallel-work boundary with Showcase Starters #9 (Dec 18, 2026):** Keep edits strictly within `crates/emotiona-contract` (read-only inspection accessors), `crates/emotiona-export`, `crates/emotiona-api`, `apps/studio/src/export/`, minimal optional `gameTitle` plumbing in `apps/studio/src/studio-preview/{registry.ts,shell.tsx}`, `apps/studio/src/tour-v1/catalog.ts`, and `apps/studio/e2e/studio-par-sheet.spec.ts`. Never touch `apps/studio/src/studio-preview/production.ts` or starter fixture files.

## Architecture and shared contracts

- **Single Rust source of truth:** `crates/emotiona-export/src/par_sheet/` owns the canonical `ParSheet` IR (`schemaVersion: 1`), exact rational statistics (`num-bigint`, `num-rational`, `num-traits` added to `crates/emotiona-export/Cargo.toml` from existing `Cargo.lock` entries — zero new external crates), and all three renderers (`markdown.rs`, `csv.rs`, `html.rs`). Studio never duplicates PAR math or document formatting in TypeScript.
- **Byte-for-byte determinism:** Canonical `ParSheet` payloads and rendered `.md`/`.csv`/`.html` outputs omit wall-clock timestamps, default `includeReelStrips: false` and `includePayoutLedger: false` unconditionally, and use deterministic map ordering (`BTreeMap`), so identical inputs yield identical bytes and strong SHA-256 `ETag` digests across calls, machines, and golden tests.
- **Three document scopes:** `draft-spec` (snapshot only, optional exact natural enumeration), `verified-run` (all mandatory checks and seed diversity minima met), and `development-run` (complete math and deterministic replay with disclosed distinct-seed shortfalls).
- **Zero-script CSP-safe HTML & Print-to-PDF:** Server-rendered HTML contains zero `<script>` tags, strict HTML escaping, an embedded `<meta http-equiv="Content-Security-Policy" ...>` tag, and embedded print CSS (`@page`, `@media print`, `tabular-nums`, repeating `<thead>`, `break-inside: avoid`), printing via an off-screen `blob:` `<iframe>` in Studio without popups, `dangerouslySetInnerHTML`, or server-side headless browsers.

## Slices

### Slice 1: `ParSheet` canonical IR, exact rational statistics, and `v1`, `v3`–`v8` extraction

- **Status:** in progress
- **Merge:** on green
- **Depends on:** composable-modes-and-effects/9

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/354 (febdd2ab66a17d2879f2df60ab4cdcc1ba6dc34f) on Dec 18, 2026.

**Outcome** `emotiona-contract` exposes read-only inspection accessors for resolved game definitions and breakdowns, and `emotiona-export` builds a deterministic, exact-rational `ParSheet` IR from any `v1`, `v3`–`v8` `ResolvedSnapshot`, verified `Generation` + `Discovery`, or reopened `RunPackage`.

The slice covers:

- Add read-only public inspection accessors and re-exports in `crates/emotiona-contract` for `ResolvedSnapshot` (`grid_effects()`, `free_spins()`), `SnapshotIdentity::cap()`, `WinRules` (`between`, `stack`, `wilds`, `multipliers`, `rules`; `layout()` is already `pub`), `win_rules::{Between, Stack, Kind, Direction, Within, Scope, GridAward, Wild, Multiplier, Rule}`, `win_rules::topology::{Layout::heights, Layout::inactive, Adjacency}`, `grid_effects::{Config, Repeat, Action, ActionKind, Selection}`, `free_spins::{Config, Resolved}`, `Share`, `Pool::{searched, seed_budget, run_hash, plan_hash}`, and `generation::breakdown::{Award, Contribution, Feature, Experience, ExperienceSeed, EventRef}` (with `Award` fields `mode`, `rule`, `line`, `symbol`).
- Add workspace-locked `num-bigint`, `num-rational`, and `num-traits` to `crates/emotiona-export/Cargo.toml` and define canonical `ParSheet` types in `crates/emotiona-export/src/par_sheet/`: `schemaVersion: 1`, `ParSheetScope::{DraftSpec, VerifiedRun, DevelopmentRun}`, `ParSheetOptions { include_reel_strips: bool, include_payout_ledger: bool }` (both `false` by default), and `ParSheetMetadata` carrying title, revision/run provenance, `mathHash`/`planHash`/`runHash`/`distributionHash`, `targetHash: Option<String>`, evaluator and stream versions, required event capabilities, `GridDimensions`, and `MaximumReturnPolicy` + optional `cap`.
- Extract uniform per-mode specifications across evaluators `v1`, `v3`–`v8`: Base Game plus every active feature mode (`Free Spins`, `Hold & Spin`, etc.) with section inheritance (`base`, `inherited`, `overridden`, `disabled`) derived canonically by structural comparison against `base` (`grid_effects == None` when `base.grid_effects.is_some()` yields `disabled`; `v5` `free_spins` always marks `win_rules` as `inherited` with `grid_effects` absent). Include cyclic reel stop frequency matrices (`count`, exact `%`, strip lengths, exact `total_cycle = Π L_r` stored as `u128`/`BigUint` and serialized as a decimal string in JSON to avoid `u64` and JS `Number.MAX_SAFE_INTEGER` overflow) with optional ordered strips, or independent cell weights (`weight`, exact `%`, `1 in N`), pivoted paytable in exact wager units (`Amount` and formatted `×`) with symbol role annotations (`Wild`, `Multiplier`, `Trigger`), win rules and payline/ways/pattern/cluster geometry, grid effects (`repeat`, `limit`, `refill` probabilities, actions, coin value EV tables), and feature rules (`Additive` vs. `Reset`, priority, triggers and timing, spins/retriggers/`carryTriggerHolds`/`fullGridBonus`, `MultiplierConfig`).
- Implement exact rational `DistributionSummary` in Rust (matching `apps/studio/src/analysis/report.ts` common-denominator moment arithmetic) with RTP, hit rate, variance, SD, classic PAR Volatility Index (`VI = 1.96 × SD` at 95% confidence as `Option`, `None` whenever `coverage < 1` or `SD` is `None`), CV, skewness, quantiles (`P50`, `P95`, `P99`), profit/break-even/partial/zero-win rates, max observed payout, `capFrequency` and Tail Odds `Cap` row defined as `P(payout >= cap)` when `cap.is_some()` (matching `MaximumReturnStats::at_or_above_limit`) and `None`/omitted when `cap` is `None` on `DraftSpec`, standard Tail Odds (`>0×`, `>=1×`, `>1×`, `>=5×`, `>=10×`, `>=20×`, `>=50×`, `>=100×`, `>=500×`, `>=1000×`, optional `Cap` with exact `%` and `1 in N` as `Option` — `None` when probability is `0`), Payout Bands (`0×`, `<1×`, `1–5×`, `5–20×`, `20–100×`, `100×+`), and optional Exact Payout Ledger.
- Populate Natural distribution via `enumerate_round_awards(snapshot, None, limit)` (matching `jobs/analysis.rs`): clip payouts at `cap` only when `cap.is_some()` and `policy` is `None` (`HardStop`) or `Some(CappedContinuation)`, keep Natural pre-exclusion under `PoolExclusion`, and keep Natural uncapped (`RoundAward` / `u128`) under `NaturalLimit`; type outcomes cleanly as `Enumerated`, `MultiSpin`, `CombinationLimitExceeded`, or `UnsupportedEvaluator`. Populate Planned (`FrozenAllocation`) vs. Final Pool (`Pool`) comparison, verified Per-Mode RTP, Feature Performance (entry `%`, `1 in N` as `Option`, avg visits/round, retriggers/round, resets/round, feature RTP, avg win per entry as `Option` when entry probability is `0`), Symbol/Rule RTP rollups, tags, unexamined-budget disclosure, and Pool Coverage & Verification Eligibility (`Verified`, `Development` with shortfalls, or `Blocked`).
- Provide builders for (a) `ResolvedSnapshot` alone (`DraftSpec`), (b) verified `Generation` + `Discovery` (`VerifiedRun` / `DevelopmentRun`), and (c) reopened `RunPackage` by exposing the already-verified `snapshot`, `allocation`, and `settings` on `RunPackage` without changing `.tar` archive bytes (Decision 3); `ParSheet::from_run_package` reconstructs `Generation` + `Discovery` from `RunPackage`'s verified `snapshot`, `allocation`, `settings`, `pattern_pins`, `diversity_fits`, and `checkpoint` and delegates to the same verified-run builder (`Pool` + `Breakdown` + `Natural`) for full API/CLI parity.

**Verify** Hand-calculated exact unit tests in `emotiona-export` verifying `v1` Lines, `v3` Independent, `v6` Ways/Cluster with irregular layout, and `v8` Composable Free Spins × Cascading Grid Effects + Hold & Spin with per-mode overrides, all `MaximumReturnPolicy` variants, incomplete-pool `VI = None` and zero-probability `Option` cases, `u128`/`BigUint` `total_cycle` serialization, and `from_run_package` parity against `from_run`, plus `cargo test --workspace` and `cargo clippy --workspace --all-targets`.

### Slice 2: Deterministic Markdown, CSV, and print-ready HTML renderers + CLI inspection

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/354 (febdd2ab66a17d2879f2df60ab4cdcc1ba6dc34f) on Dec 18, 2026.

**Outcome** `emotiona-export` renders any `ParSheet` into deterministic GFM Markdown, RFC-4180 CSV, and zero-script print-ready HTML via bounded writers, and `examples/inspect.rs` emits PAR sheets directly from verified `.tar` archives.

**Changes for members** Running `cargo run -p emotiona-export --example inspect -- --run <archive.tar> --par-sheet [markdown|csv|html|json]` prints a complete verified PAR sheet from an exported archive.

The slice covers:

- Implement `render_markdown` (`crates/emotiona-export/src/par_sheet/markdown.rs`): clean GFM with aligned tables, safe escaping of pipes/newlines/control characters in untrusted text fields, `"—"` for absent `Option` metrics (`VI`, `1 in N`, `avg win per entry`, omitted `Cap`), Natural vs. Planned vs. Final Pool comparison, Tail Odds, Payout Bands, Mode/Feature/Symbol RTP breakdown, Verification status, per-mode configuration tables with inheritance callouts, and optional Exact Payout Ledger and Full Ordered Reel Strips appendices.
- Implement `render_csv` (`crates/emotiona-export/src/par_sheet/csv.rs`): RFC-4180 multi-section workbook (`\r\n`, strict quoting) covering metadata, distribution summaries, tail odds, payout bands, breakdown, verification, payout ledger, and per-mode tables; treat all free-text and identifier cells (titles, labels, tags, symbol/mode/rule/line/action IDs — `valid_id` permits leading `-`) as text cells subject to spreadsheet formula neutralization, prefixing `'` whenever the first character or first non-space character is `=`, `+`, `-`, `@`, `\t`, `\r`, or `\n` while leaving numeric cells uncorrupted.
- Implement `render_html` (`crates/emotiona-export/src/par_sheet/html.rs`): self-contained HTML5 document with zero `<script>` tags, strict HTML escaping (`&`, `<`, `>`, `"`, `'`), `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'">` in `<head>` (omitting `frame-ancestors` in `<meta>` per spec), editorial light-paper stylesheet, `@page` geometry, `@media print` pagination (`thead { display: table-header-group; }`, `break-inside: avoid`), `font-variant-numeric: tabular-nums`, running identity header/footer (`mathHash`, `runHash`, scope badge), and crisp screen and Print-to-PDF layout.
- Support streaming into an `io::Write` sink across all three renderers (enabling incremental size-capped rendering in Slice 3) and extend `crates/emotiona-export/examples/inspect.rs` with `--par-sheet [markdown|csv|html|json]` on `--run <archive.tar>`, keeping existing CLI flags intact.

**Verify** Unit and golden tests covering byte-for-byte determinism across repeated renders, HTML XSS payload escaping and `<meta>` CSP presence, CSV formula-injection neutralization (identifiers with leading `-`, leading whitespace/newlines + formula chars, and signed numeric cells), Markdown table/control escaping, cross-evaluator golden renders (`v1`, `v6`, `v8`), and CLI `--par-sheet` smoke tests across all four formats.

### Slice 3: Authenticated Run and Draft PAR sheet HTTP API endpoints

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/354 (febdd2ab66a17d2879f2df60ab4cdcc1ba6dc34f) on Dec 18, 2026.

**Outcome** `emotiona-api` serves authenticated, digest-bound PAR sheets for both retained Generation runs and unsaved/draft game definitions in `json`, `markdown`, `csv`, and `html`.

**Changes for members** Authenticated API clients can request PAR sheets via `POST /api/generation/jobs/{id}/par-sheet` (verified/development runs) and `POST /api/studio/par-sheet` (draft math specifications).

The slice covers:

- Add `POST /api/generation/jobs/{id}/par-sheet` under the existing authenticated job routes with a `4096`-byte request body cap accepting `owner`, `inputDigest`, `resultDigest`, `format` (`json`, `markdown`, `csv`, `html`), optional `title` (`<= 160` chars), `includeReelStrips` (default `false`), `includePayoutLedger` (default `false`), and optional `disposition` (`attachment` | `inline`): validate `check_owner`, `validate_source`, acquire `slot(&state)`, call `store::debit_input`, hold `store::with_replay_lease` + `generation_checkpoints.verified(...)` alongside pre/post artifact digest and `result_report` verification, resolve the game ID via `source_game_id` (direct `game_id` or `revision.game_id`) and fetch the authoritative saved-game title through `games::store::read::accessible_game` (falling back to sanitized request `title`, snapshot presentation label, or ID), build `ParSheet` (`ResolvedSnapshot` + `Pool` + `Breakdown` + `Natural`), and render the requested format.
- Register `POST /api/studio/par-sheet` in `crates/emotiona-api/src/lib.rs` before `/api/{*path}` using `crate::handle_with_limit(..., MAX_V8_REQUEST_BYTES, ...)` behind `auth::http::guard`: accept `v1`, `v3`–`v8` authoring JSON (`<= 1 MiB + 64 KiB`), optional sanitized `title` (`<= 160` chars), optional `cap` (rejecting `Some(Amount(0))` with `400`/`422`), optional `enumerationLimit` (default `10_000`, valid range `1..=10_000`), `format` (`json`, `markdown`, `csv`, `html`), `includeReelStrips` (default `false`), `includePayoutLedger` (default `false`), and optional `disposition` (`attachment` | `inline`); resolve via `resolve_lines`, build a `DraftSpec` `ParSheet`, and render under `state.run_limit` (`handle_with_limit`).
- Enforce consistent response headers and incremental size bounds on both endpoints: `Cache-Control: private, no-store, no-transform`, `X-Content-Type-Options: nosniff` on all four formats, strong SHA-256 `ETag` over exact response bytes, safe ASCII-slug `Content-Disposition` filename honoring `disposition`, and `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'` on `format: "html"`. Add a dedicated 4xx error variant (`413` / `422 par_sheet_too_large` rather than `jobs::Error::ResponseTooLarge` which returns 500) enforced incrementally via a bounded `io::Write` cap of `MAX_RESPONSE_BYTES` (`8 MiB`) across JSON serialization and Markdown/CSV/HTML rendering.

**Verify** Integration tests in `crates/emotiona-api` covering unauthenticated rejection, wrong-owner rejection, cross-account `game_id`/`revision.game_id` title non-leakage, stale `inputDigest`/`resultDigest` rejection, `cap == 0` and out-of-range `enumerationLimit` (`0` / `10_001`) rejection, `par_sheet_too_large` 4xx enforcement, SHA-256 `ETag` byte verification, `Cache-Control`/`X-Content-Type-Options`/HTML CSP headers, saved-game title resolution, all four output formats, and both `v8` Composable Free Spins + Hold & Spin runs and `DraftSpec` requests.

### Slice 4: Studio Export PAR sheet preview, format downloads, Print/PDF flow, and E2E

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/354 (febdd2ab66a17d2879f2df60ab4cdcc1ba6dc34f) on Dec 18, 2026.

**Outcome** Studio Export gains a live `"PAR sheet"` view for both retained runs and unverified drafts, with compact section navigation, a dedicated right-rail export inspector, SHA-256 verified downloads (`.md`, `.csv`, `.html`), clipboard Markdown copy, and popup-free Print / Save PDF.

**Changes for members** Studio's Export stage includes a `"PAR sheet"` tab (keeping `"Readiness"` as the default landing tab), allows viewing and exporting a clearly badged `Draft Math Spec — unverified` PAR sheet even before running Generation, and adds Print / Save PDF plus Markdown, CSV, and HTML downloads.

The slice covers:

- Add strict trust-boundary client `apps/studio/src/export/par-sheet-client.ts` (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`): runtime-validate `ParSheet` JSON responses, verify SHA-256 `ETag` integrity on downloaded `.md`/`.csv`/`.html` blobs before triggering save, provide `copyParSheetMarkdown`, and implement `printParSheetPdf` by loading the verified script-free HTML blob URL into a temporary off-screen `<iframe>` (`position: fixed; width: 0; height: 0; border: 0; opacity: 0; pointer-events: none`, `aria-hidden="true"`, never `display: none`/`hidden`, never a restrictive `sandbox` blocking `allow-same-origin`/`allow-modals`), calling `contentWindow.print()` only after `iframe.onload`, and cleaning up + revoking the `blob:` URL on `afterprint`, component unmount, or a fallback timeout (no popups, no `dangerouslySetInnerHTML`, CSP-safe).
- Plumb optional `readonly gameTitle?: string` (`source.name`) on `EditorProps` in `apps/studio/src/studio-preview/registry.ts` and `apps/studio/src/studio-preview/shell.tsx` without touching `production.ts` or starter fixtures (Decision 4).
- Register `"PAR sheet"` in `apps/studio/src/export/export.tsx` (`exportViews = ["Readiness", "Package", "PAR sheet", "Round replay"]`) and add `[data-tour="export-tab-par-sheet"]` to `exportTabTourIds` and `apps/studio/src/tour-v1/catalog.ts`. Keep `"Readiness"` as the initial tab (both with a retained run per `studio-export` Decision 1 and when `run === null` so existing `"Export settings"` landmarks remain intact until `"PAR sheet"` is chosen), clamp run-only tabs (`Package`, `Round replay`) back to `"Readiness"` whenever `run` becomes `null`, and preserve `"PAR sheet"` across `null <-> run` selection changes.
- Support Draft PAR Sheet preview via `POST /api/studio/par-sheet` when `run === null` (clearly badged `Draft Math Spec — unverified` alongside the existing `"Go to Generate"` CTA, deriving optional `cap` from `draft.targets` when valid and surfacing a clean inline validation state if draft serialization fails), and switch to `POST /api/generation/jobs/{id}/par-sheet` when a retained run is selected while keeping `<DraftNotice>` mounted on Run PAR sheets.
- Build `apps/studio/src/export/par-sheet-view.tsx` and styling in `apps/studio/src/export/export.css`: compact section switcher (`Summary & Math`, `Modes & Reels`, `Paytable & Rules`, `Contributions & Tail`), mode pills (`Base Game`, `Free Spins`, `Hold & Spin`), collapsible `<details>` for ordered reel strips and exact payout ledger (both toggles defaulting to `false`, preserving zero unintended scroll at `1440×800`), and a dedicated right-rail `<StageInspector title="PAR sheet export">` (responsive sheet on phone with `>= 44px` touch targets) exposing scope/verification seal, digest provenance, `Full reel strips` and `Exact payout ledger` toggles, primary **Print / Save PDF**, **Download Markdown (`.md`)**, **Download CSV (`.csv`)**, **Download HTML (`.html`)**, and **Copy Markdown**.

**Verify** Vitest suites (`par-sheet-client.test.ts`, `par-sheet-view.test.tsx`, updated `export.test.tsx`), `corepack pnpm check`, Playwright desktop (`1440×800`) and phone (`390×844`) E2E spec `apps/studio/e2e/studio-par-sheet.spec.ts` covering Draft Spec and verified `v8` Run PAR previews, downloads, and print trigger, plus regression runs of `studio-feature-export.spec.ts` and `studio-tour.spec.ts`.

## Considered and set aside

- **Server-side headless Chromium PDF generation:** Rejected because it adds heavy runtime dependencies and sandbox/memory attack surface on the VPS, whereas deterministic zero-script print-ready HTML paired with browser Print-to-PDF (`@page` + off-screen `blob:` `<iframe>`) delivers crisp vector PDFs with zero server bloat.
- **Client-side TypeScript PAR sheet calculation and formatting:** Rejected because duplicating exact rational math, `v1`, `v3`–`v8` snapshot decoding, and three renderers in TypeScript risks drift against Rust `mathHash` and breaks CLI/API parity.
- **Bundling rendered PAR sheets inside existing `.tar` archive manifests:** Set aside to avoid bumping or complicating verified consumer archive versions (`v2`–`v8`); PAR sheets are derived on demand from verified runs or reopened `.tar` archives instead.

## Risks

- **Exact rational denominator blow-up on large pools or irregular weights:** Mitigated in Slice 1 by computing moments over a single common denominator `D` (matching `analysis/report.ts`) and converting high-bit ratios to normalized floating/decimal representations via leading-53-bit scaling rather than full decimal expansion.
- **HTML XSS or spreadsheet CSV formula injection from user-authored titles, symbol IDs, or labels:** Mitigated in Slice 2 with strict HTML entity escaping plus zero-script `<meta>` and HTTP CSP (`default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`) and RFC-4180 CSV formula neutralization across all free-text and identifier cells, verified by dedicated adversarial tests.
- **Cross-account title leakage via `game_id` / `revision.game_id`:** Mitigated in Slice 3 by querying `games::store::read::accessible_game` under the authenticated account's visibility rules before using a stored title.
- **Response size spikes when full reel strips and large payout ledgers are enabled:** Mitigated by defaulting `includeReelStrips` and `includePayoutLedger` to `false`, enforcing `MAX_RESPONSE_BYTES` (`8 MiB`) incrementally via a bounded writer with a 4xx `par_sheet_too_large` error, and surfacing clear inline messaging in Studio.
- **Tour or desktop layout regressions in Export:** Mitigated in Slice 4 by registering `export-tab-par-sheet` in `tour-v1/catalog.ts`, keeping `Readiness` as the default tab (clamping run-only tabs when `run === null`), isolating collapsible appendices behind `<details>`, and running `studio-tour.spec.ts` and `studio-feature-export.spec.ts` alongside the new E2E spec.
