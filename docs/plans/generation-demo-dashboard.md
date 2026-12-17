# Studio Generation live demo dashboard

**Status:** active

Proposed on Dec 17, 2026 from a layout audit, UI/UX study, and adversarial architecture review of the Studio 1.x Generate stage on `main` (`2697e9e`, after `studio-visual-fidelity` completed in `#265`) combined with the live-demo telemetry and playback patterns prototyped on `dh/fix-generation-and-bucket-visualization`. Slices 1–4 are proposed for sequential build fresh off `main` and merge on green.

[Planning index](../plans.md) · [Studio generation and pool fitting](studio-generation.md) · [Large-scale Lines generation](generation-scale.md) · [Studio 1.x visual fidelity](studio-visual-fidelity.md)

**Goal** Transform the Studio 1.x Generate stage into a zero-scroll desktop live-demo cockpit (`<= 800px` total page height at `1280×800`, `<= 900px` at `1440×900`) that presents real Rust discovery as a choreographed 10–20 second visual and auditory show—integrating live search status into a single-row Command Strip, highlighting layered Quota + Saturation vessels and a prominent 48-cell (`12×4` desktop / `8×6` phone) Seed Decision Matrix + quantitative telemetry Bento Deck, putting the right-hand `<StageInspector>` rail to full contextual work (`Search console` when idle, `Bucket | Run | Weights` when active), and collapsing cleanly on tablets and phones with `>= 44px` touch targets.

## Why

An audit of `apps/studio/src/generation/` on `main` (`2697e9e`) at `1280×800` and `1440×900` found that even after `studio-visual-fidelity` (`#250`, `#256`), the Generate workspace stacks ~1,825px of vertical cards (`GenerateSubTabs`, `StatusBanner`, `#runbox`, `Original discovery run`, `Pool summary`, `Live search`, `BudgetForm`, `SavedResults`, and bottom `Analyze` CTA)—more than 3× the usable desktop viewport height (~543px at `1280×800` and ~643px at `1440×900` beneath the expanded at-rest Studio shell chrome).

Meanwhile:

1. **The `Live search` card consumes ~225px** for four fields (`status`, `cursor / seedBudget`, `<progress>`, and action buttons), duplicating job status already visible in `#runbox` and `StatusBanner`.
2. **The right-hand `300px` `<StageInspector>` rail sits empty when idle** (`"No bucket selected"`)—or defaults to the `Math` panel—while `BudgetForm` (~310px), `PoolSummary` (~210px), `SavedResults` (~260px), and `WeightInspector` remain stacked in the main column.
3. **Fast Rust searches finish in `< 1s`** for `Preview` (512) and `Standard` (10,000) presets, causing vessels to snap straight to 100% unless driven by a unified client-side timeline that paces fills, milestone pauses, harmonic chimes, seed matrix sweeps, telemetry counters, and discovery curves together across 10–20 seconds.
4. **Separated history cards and textual draw tables waste vertical space in live demos.** Removing `Original discovery run` (`HistoryChart` card on `main`) and omitting any scrolling seed-log table in favor of a compact 2-column Telemetry Bento Deck (48-cell `12×4` Seed Decision Matrix + 4-KPI & synchronized Discovery Curve card) conveys per-bucket saturation dynamics immediately within a single screen.

## Desktop height budget (real `StudioShell` at `1280×800` & `1440×900`)

At zero scroll, `StudioShell` stays in its expanded at-rest state (the header only condenses after scrolling). Rather than using `:has()`—which matches hidden visited stages mounted inside `<Activity mode="hidden">` in [shell.tsx](../../apps/studio/src/studio-preview/shell.tsx)—`StudioShell` sets `data-stage={stage}` on `<main className="studio-preview">` and `.studio-preview-work`, and scopes Generate-only compact desktop chrome strictly to `[data-stage="generate"]` at `@media (min-width: 1100px)`:

| Band | Real `StudioShell` at rest (`main`) | Generate-scoped desktop (`[data-stage="generate"]`, `>= 1100px`) |
| --- | --- | --- |
| Header + Stages nav | `44px + 52px = 96px` | `96px` (unchanged) |
| Hero banner | `82px` (`~104px` with 3rd-line `SelectedRun`) | `60px` (`min-height: 60px; padding-block: 10px`; omit 3rd-line `SelectedRun` on `stage === "generate"` since run ID lives in the Command Strip) |
| `.studio-preview-work` vertical padding | `22px + 24px = 46px` | `20px` (`10px` top / `10px` bottom) |
| Status footer | `37px` | `32px` (`padding-block: 7px`) |
| **Total shell chrome** | **`261–283px`** | **`208px`** |
| **Usable cockpit height (`1280×800`)** | `517–539px` | **`592px`** (target cockpit `<= 548px` → total `<= 756px <= 800px`) |
| **Usable cockpit height (`1440×900`)** | `617–639px` | **`692px`** (at `min-height: 880px`: `142px` tanks, `23px` cells, `98px` curve → total `~806px <= 900px`) |

Inside the `548px` desktop cockpit (`1280×800`): Command Strip (`42px`) + gap (`8px`) + Vessels Stage (`244px`, `116px` tank height) + gap (`8px`) + Telemetry Bento Deck (`218px`, `19px` matrix cells, `84px` curve) = **`520px`** (`<= 548px`), with the `300px` sticky `<aside>` scrolling internally only when inspecting deep exact-payout lists or `WeightInspector` + `DiversityPanel`.

## Decisions

1. **Zero-scroll desktop cockpit (`<= 800px` at `1280×800`, `<= 900px` at `1440×900`) via explicit `data-stage="generate"` scoping:** Set `data-stage={stage}` on `.studio-preview` and `.studio-preview-work` in [shell.tsx](../../apps/studio/src/studio-preview/shell.tsx) (never `:has(.generation-cockpit)`, which would leak across hidden `<Activity>` stages). Scope the compact `hero`, `work`, and `status` vertical padding overrides strictly to `[data-stage="generate"]` at `@media (min-width: 1100px)` and verify via a stage-switch regression test that Game, Targets, Optimize, Analyze, and Export retain their exact original geometry (Dec 17, 2026).
2. **State-adaptive Idle vs. Active choreography with minimal tabs and open-rail guarantee:**
   - *Idle (pre-flight):* On desktop mount in idle Generate state, call `openInspector()` so the right rail opens directly to **`Search console`** (`Run` mode) instead of staying closed or stuck on the `Math` panel; clicking the Command Strip's `Budget` button also calls `openInspector()` and switches to `Run`. Meanwhile, the left canvas renders empty pre-labeled glass vessels from `placeholderGroups` with dashed quota markers, a standby 48-cell matrix, and **Planned payout mix** stacked probability/RTP bars (`Target RTP`, `Hit rate`, `Min floor`, `Max target`).
   - *Active / Replaying / Complete / Shortfall:* The Command Strip (`role="region"` / `aria-label="Live search"`) renders status beacon, phase label, `data-testid="live-cursor"` (`N / M`), job ID chip (`job.id.slice(0, 8)`), real worker `roundsPerSecond`, compact VCR deck (`⏮`, `▶/⏸`, `0.5×–Max`, `⏭`, `🔔`), and contextual buttons (`Pause job`, `Resume job`, `End search` when `expiresAt === null`, `⚠ N shortfall` / `Extend budget`, `Analyze →`, `Budget`), plus an optional conditional wrap sub-row beneath the strip for `run.issue`, `failureMessage`, `Reconnecting`, worker-slot pressure, `Reconnect`, and `Forget unavailable search` (intentionally absent from resting mockups). The right rail auto-switches to **`Bucket`** with a `role="group" aria-label="Inspector views"` switcher (`aria-pressed` buttons: `Bucket | Run | Weights`, rendered inside the existing `<StageInspector>` body beneath `StudioShell`'s native panel header—never duplicating the header or `×` close button) (Dec 17, 2026).
3. **Unified 10–20s choreographed show decoupled from terminal state commits:** Even when the Rust worker completes in `< 1s`, a 450ms grace window lets fast jobs animate from `draw = 0` via `discovery-timeline.ts` over ~14.5s at `1× Demo` (`0.5×` ~24s, `1×` ~14.5s, `2×` ~7.2s, `4×` ~3.6s, `Max` instant; instant under `prefers-reduced-motion: reduce`). **Crucially, terminal side effects (`selection.remember`, `Saved results`, `Analyze →`, shortfall badge, `Extend budget`, and `Live search` status text) commit immediately when the backend finishes**—only visual playback cursors (`activeTimelineDraw`) sweep over 14.5s. For slow jobs (`Thorough`, `Exhaustive`) still streaming from the worker, the visual cursor tracks live `searched` and never advances past `job.cursor`. Chimes stay **off by default** (persisted opt-in in `localStorage` unlocked on user gesture). Under `prefers-reduced-motion: reduce`, hide droplets, `.v-pop` badges, and `.streak` halos, and snap straight to final values (Dec 17, 2026).
4. **Persistent 48-cell Seed Decision Matrix with accessible keyboard & screen-reader behavior:** Emit `recentSeeds` (last 48 scanned ordinals, `< 0.5ms` deterministic replay) in both `/progress` and terminal `/result` payloads so reloaded jobs and reopened Saved Results render full keep/discard reasons. For legacy saved artifacts without `recentSeeds`, fall back cleanly to `retainedOutcomes` ordinals (marking non-retained ordinals `"Discarded · reason unavailable"`). Render the matrix as a `12×4` desktop (`8×6` phone) interactive grid using a **roving `tabindex`** (single tab stop with arrow-key navigation), omit `role="status"` from the live-ticking `.seed-ticker` (announcing via polite live region only on explicit user hover/click lock), and never introduce a scrolling seed-history table (Dec 17, 2026).
5. **First-class phone ergonomics (`<= 640px`) and tablet (`641px–1099px`) layout:**
   - *Phone (`<= 640px`):* Enforce `>= 44px` minimum touch targets on VCR buttons, `Budget`, `Start search`, preset pills, and phone stage buttons; keep up to 6 vessels per row (`--vessel-cols: Math.min(visibleGroups.length, 6)`, `102px` tall, `3px` gap, abbreviated cap labels `SAT` / `✓ N`, wrapping 7–12 paged groups into clean 6-up rows so 320px phones never squeeze 12 columns); render the 48-cell matrix as `8×6`; show the inline `.phone-launch` preset + `Start search` card when idle (hiding the duplicate Command Strip start button); and route `Bucket | Run | Weights` through `StudioShell`'s native `PhonePanelsSheet` (`72dvh` wins over the mockup's static `560px` preview height) strictly on explicit inspection taps, never on playback scrubbing.
   - *Tablet (`641px–1099px`):* Match `StudioShell`'s `218px` rail width (`4.html` matches `218px`), stack the lower Bento Deck (`1fr`), and when opening `Weights` (`WeightInspector` + `DiversityPanel`) at `641px–1099px`, render the weight editor in a clean inline workspace card so pattern sliders are never cramped inside `218px` (Dec 17, 2026).
6. **Mockup authority & intermediate slice scope:** The committed mockups under `docs/plans/mockups/generation-demo-dashboard/` (`2.html`, `3.html`, `4.html`) are the visual specification for Slices 2, 3, and 4 respectively. Shell chrome (`header`, `stages`, `hero`, `footer`, `phone-bar`) in the mockups is **illustrative of `StudioShell`**—builders must keep `StudioShell`'s real components and apply only the documented `[data-stage="generate"]` desktop spacing rules. For Slices 2 and 3, side-by-side mockup comparisons cover only the slice's owned surfaces (`Command Strip`, `Vessels`, `Scrubber`, `Bento Deck`), while legacy `BudgetForm` / `Shortfall` / `SavedResults` cards below are an intentional temporary deviation until Slice 4 moves them into the right rail (Dec 17, 2026).

## Proposed architecture and shared contracts

- **Backend telemetry & deterministic seed decisions (Slice 1, built fresh on `main`):**
  - `crates/emotiona-contract/src/generation/discovery.rs` exposes `SeedDecisionReason` (`kept | saturated | unweighted | unclassified`), `SeedDecision { ordinal, payout, kept, reason }`, `Discovery::outcome_by_ordinal(ordinal)`, and `Generation::recent_seed_decisions(&discovery, limit)` (`limit = 48`).
  - `crates/emotiona-api/src/jobs/generation.rs` and `worker.rs` measure worker scan throughput (`scan_seeds`, `scan_micros`, `rounds_per_second()`) in `VerifiedProgress` / `Checkpoints`, publish `roundsPerSecond` on `GET /api/generation/jobs/:id`, and include `recentSeeds` (last 48 scanned ordinals) on both slim `/progress` (keeping `bucket.outcomes` omitted on `/progress`) and terminal `/result` payloads.
  - `apps/studio/src/generation/report.ts` decodes `recentSeeds`, per-bucket `outcomes` (`RetainedMatch { ordinal, seedTag }`), and per-group `retainedOutcomes`; `apps/studio/src/generation/live-run.ts` preserves tail `recentSeeds` across `/progress` → `/result` transitions.
  - `apps/studio/src/generation/discovery-timeline.ts` implements `buildSeedTimeline`, `reportAtDraw`, `recentSeedActivity` (with legacy fallback when `recentSeeds` is absent), quota & saturation milestone draws, and `retained | missingKeys | keepRate` curve sampling.
- **Preserved persisted capabilities & control placement (Slices 2–4):**
  - *Command Strip (`aria-label="Live search"`):* `role="status"` phase label, `data-testid="live-cursor"` (`N / M`), `job.id.slice(0, 8)` chip, `roundsPerSecond`, VCR deck, `Pause job`, `Resume job`, `End search` (only when `expiresAt === null`), `Extend budget` / `⚠ N shortfall`, `Analyze →`, `Budget`, plus conditional wrap sub-row for `run.issue`, `failureMessage`, `Reconnecting`, worker-slot pressure, `Reconnect`, and `Forget unavailable search`.
  - *Right Rail `<StageInspector>` (`Bucket | Run | Weights`):*
    - `Bucket` (title `"Bucket inspector"`): selected bucket summary, 4-bar diversity cluster (Seeds, Grids, Patterns, Experiences), clickable Exact Payouts cards (drilling into `Weights`), `<Pages>` for >12 exacts, and `View target →`.
    - `Run` (title `"Search console"` when idle, `"Run & budget"` when active): 4 preset cards (`Preview`, `Standard`, `Thorough`, `Exhaustive`, with `Exhaustive` `600s` within existing `max={900}`) + `Custom` toggle, 3-input limit grid, conditional `payoutOnly` round-targets approval checkbox (`Start/Extend payout-only search`), conditional `retainedFloor` `role="alert"`, legacy `global-limit` (`4,096 / 2,048`) & `retained_outcomes` extension bounds + `"Close extension"`, inline Shortfall breakdown bars when incomplete, Pool Summary rows with collapsible `MaximumReturnStats` disclosure when present, `Saved results` (`aria-label="Saved results"`) 24h chips (`Result <8char>`), and `Analyze selected result →`.
    - `Weights` (title `"Pattern weights"`): full `WeightInspector` (colored stacked band, pattern sliders, Balance/Save, `DiversityPanel` natural composition comparison) with collapsible `Pool impact` summary at top (`641px–1099px` tablet expands weight editor inline in main column so sliders stay usable).

## Slices

### Slice 1: Backend telemetry, seed decisions, and choreographed discovery timeline engine

- **Status:** merged in #270
- **Merge:** on green
- **Depends on:** studio-visual-fidelity/10, generation-scale/3

The Rust generation engine, HTTP API, and Studio TypeScript data layer emit deterministic `recentSeeds` (last 48 scanned ordinals) on both slim `/progress` (`ProgressPool`, keeping `bucket.outcomes` omitted) and terminal `/result` (`ResultPool`) payloads, publish server-measured `roundsPerSecond` on job status, decode `RetainedMatch` outcomes and `recentSeeds` across `/progress` → `/result` transitions, provide `discovery-timeline.ts` (`buildSeedTimeline`, `reportAtDraw`, `recentSeedActivity` with legacy fallback, quota/saturation milestones, and `sampleDiscoveryCurve`), add optional `offsetSeconds` to `playBucketChime`, tune `orchardQuick` / `starterMix`, and default to `Standard` alongside `Preview`, `Thorough`, `Exhaustive` (`500,000` / `10,000` / `600s`), and `Custom`.

Rules:

- Emit `recentSeeds` (last 48 scanned ordinals via `Generation::recent_seed_decisions`) on both slim `/progress` (keeping `bucket.outcomes` omitted) and terminal `/result` (`ResultPool`) payloads, and treat absent `recentSeeds` on legacy saved artifacts as `"Discarded · reason unavailable"` in `discovery-timeline.ts`.
- Keep `playBucketChime(frequency, offsetSeconds = 0)` backward-compatible for Playback while supporting scheduled harmonic offsets.

### Slice 2: Zero-scroll Command Strip, layered Quota/Saturation vessels, and choreographed scrubber

- **Status:** merged in #272
- **Merge:** on green
- **Depends on:** Slice 1

Added `data-stage={stage}` scoping to `StudioShell` (desktop hero/work/status compaction without leaking across `<Activity mode="hidden">`, omitting the 3rd-line `<SelectedRun />` on Generate), replaced the stacked `Live search` card and `StatusBanner` with the single-row `42px` Command Strip (`aria-label="Live search"`, beacon, single `role="status"`, `live-cursor`, job ID chip, worker throughput pill, `⚠ N shortfall`, compact VCR deck with chimes off by default, contextual job actions, and conditional alert/reconnect sub-row), upgraded `#runbox` with idle pre-flight vessels, dual-layer 25% Quota backdrop + dashed quota line + glowing Saturation liquid, falling droplets (`paused` mid-run, hidden idle/saturated/terminal/reduced-motion), milestone halo pops, diamond milestone ticks on the scrubber, and decoupled ~14.5s RAF pacing committing terminal results immediately.

Rules:

- Scope Generate desktop chrome compaction via `data-stage="generate"` attributes on `.studio-preview` and `.studio-preview-work` rather than `:has(...)`, so hidden `<Activity>` stages never bleed styles into Game, Targets, or Analyze.
- Keep a single `role="status"` element inside `.generation-cmdbar` (`aria-label="Live search"`) and always commit terminal job side effects immediately regardless of visual RAF playback pacing.

### Slice 3: 48-cell Seed Decision Matrix and Quantitative Telemetry Bento Deck

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 2

Mockup: [Seed Decision Matrix and Quantitative Telemetry Bento](mockups/generation-demo-dashboard/3.html)

**Outcome** Replace the separated `Original discovery run` (`HistoryChart`) card with the compact 2-column Telemetry Bento Deck (`1.18fr 1fr`) directly beneath the vessels stage—featuring the prominent `12×4` (`8×6` on phones) 48-cell Seed Decision Matrix with roving `tabindex`, single-line hover/click Active Seed Readout, 3-segment Decision Ratio Split Bar, 4-tile live showcase KPI strip, synchronized `Retained | Missing | Keep %` Discovery Curve SVG, and Idle Planned Payout Mix preview matching `3.html`'s Bento Deck surface.

**Changes for members** Every recent seed evaluation is immediately legible as a luminous mint (kept + bucket-hue corner pip), warm amber (bucket saturated), or muted slate-amber (outside quota) cell with single-tab-stop keyboard arrow navigation and click/hover inspection; the separate `Original discovery run` card is replaced by the paired telemetry card that switches seamlessly from Idle **Planned payout mix** bars to live `Speed / Keep rate / Grids / Best hit` KPIs and a milestone-ticked Discovery Curve synchronized to the playhead.

The slice covers:

- **48-cell Seed Decision Matrix** in [discovery.tsx](../../apps/studio/src/generation/discovery.tsx) and [generation.css](../../apps/studio/src/generation/generation.css): render a `12×4` desktop (`19px` cells; `23px` at `min-height: 880px`) and `8×6` phone (`24px` cells) grid of interactive `.s-cell` buttons with roving `tabindex` + arrow-key navigation, newest-cell ring highlight, bucket-color `.pip` dots on kept cells, hover/click lock updating `.seed-ticker` (without `role="status"` tick spam; polite announcement only on explicit cell inspection), a 3-segment `.split-bar` (`kept %`, `saturated %`, `outside quota %`), standby pulse when idle, and clean fallback messaging for legacy saved results lacking `recentSeeds`.
- **Quantitative Telemetry & Discovery Curve card** in [discovery.tsx](../../apps/studio/src/generation/discovery.tsx) and [generation.css](../../apps/studio/src/generation/generation.css): replace the standalone `Original discovery run` card with the paired Bento card containing the 4-tile `.kpi-strip` (`Speed`, `Keep rate`, `Grids`, `Best hit` when active; `Target RTP`, `Hit rate`, `Min floor`, `Max target` when idle), `Retained | Missing | Keep %` pill switcher (`min-height: 36px` on phones), `84px` (`98px` at `min-height: 880px`) synchronized SVG area curve with vertical colored milestone hairlines, and Idle **Planned payout mix** stacked probability + RTP bars. Update `studio-live-generation.spec.ts` assertions that previously targeted the old `Original discovery run` / `Show remaining` card to verify the new `Discovery curve` metric pills.

**Verify** Run `corepack pnpm check`, unit tests in `discovery.test.tsx` (48-cell rendering, roving tabindex & keyboard nav, click/hover readout without live-region tick spam, legacy saved-result fallback, split percentages, chart metric switching, and idle planned mix), and `corepack pnpm exec nx run studio:e2e -- studio-live-generation.spec.ts` (including bounding-box height verification for Command Strip + Vessels + Bento Deck `<= 548px` at `1280×800`). Include side-by-side captures vs `docs/plans/mockups/generation-demo-dashboard/3.html` for the Command Strip, Vessels, and Bento Deck surfaces at `1280px`, `1440px`, and `390px` (noting legacy cards below as a documented temporary deviation until Slice 4).

### Slice 4: Active Right-Rail Console (`Bucket | Run | Weights`), zero-scroll completion, and phone polish

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 3

Mockup: [Complete zero-scroll cockpit and Active Right-Rail Console](mockups/generation-demo-dashboard/4.html)

**Outcome** Move `BudgetForm`, `Shortfall`, `PoolSummary`, `SavedResults`, and `WeightInspector` out of the vertical main-column stack into the active right-hand `<StageInspector>` rail (`300px` desktop, `218px` tablet with inline Weights drawer, `PhonePanelsSheet` `72dvh` phone) with a clean `Bucket | Run | Weights` switcher, add the idle Phone Launch Strip, and lock in zero-scroll desktop viewport parity (`<= 800px` at `1280×800`, `<= 900px` at `1440×900`) matching `4.html`.

**Changes for members** Opening Generate on desktop automatically opens the right rail to `Search console` when idle (4 preset cards + `Custom`, 3-field limits, `Start search ▶`, and 24h Saved Results), auto-switches to `Bucket inspector` (with 4-bar diversity cluster and clickable Exact Payouts) when a run starts, exposes `Run & budget` (Shortfall breakdown, `Extend checkpoint ▶`, Pool Summary, `Saved results`, and `Analyze selected result →`), and embeds `Pattern weights` (collapsible `Pool impact`, colored stacked band, sliders, Balance/Save, and `DiversityPanel`) cleanly without scrolling the main stage. On phones, an inline idle Launch Strip (`>= 44px` touch targets) lets members start runs immediately without opening `Panels`.

The slice covers:

- **Active Right-Rail Console (`Bucket | Run | Weights`)** in [generate.tsx](../../apps/studio/src/generation/generate.tsx), [discovery.tsx](../../apps/studio/src/generation/discovery.tsx), [weight-inspector.tsx](../../apps/studio/src/generation/weight-inspector.tsx), and [generation.css](../../apps/studio/src/generation/generation.css): consolidate all Generate views inside the single `<StageInspector title={...}>` portal (using `StudioShell`'s native header without duplicating title/close chrome) with a `role="group" aria-label="Inspector views"` `.rail-seg` switcher (`aria-pressed` buttons for `Bucket`, `Run` with amber shortfall dot, `Weights`); call `openInspector()` on idle Generate desktop mount and on Command Strip `Budget` / `⚠ N shortfall` clicks so closed-rail or `Math`-panel starts always expose launch controls; upgrade `BucketInspectorContent` with the 4-bar `.div-grid` diversity cluster; build the 4-preset-card + `Custom` launcher, conditional `payoutOnly` round-targets checkbox, `retainedFloor` `role="alert"`, legacy `global-limit` (`4,096 / 2,048`) & `retained_outcomes` extension bounds + `"Close extension"`, inline Shortfall breakdown bars, Pool Summary rows (with collapsible `MaximumReturnStats` disclosure), `Saved results` (`aria-label="Saved results"`) chips, and `Analyze selected result →` inside `Run`; host `WeightInspector` + `DiversityPanel` + collapsible `Pool impact` inside the internally scrollable sticky `Weights` rail on desktop (expanding inline in the main column on `641px–1099px` tablets so sliders aren't cramped in `218px`); and remove legacy stacked `GenerateSubTabs`, `BudgetForm`, `PoolSummary`, `SavedResults`, and bottom `Analyze` cards from the left column.
- **Zero-scroll desktop & phone responsive polish** in [generation.css](../../apps/studio/src/generation/generation.css) and [generate.tsx](../../apps/studio/src/generation/generate.tsx): render `.phone-launch` (`>= 44px` preset pills and `Start search`) on `<= 640px` idle while hiding the duplicate start button in `.cmdbar`; preserve `PhonePanelsSheet` (`72dvh`) opening only on explicit vessel/Budget/Weights taps and never on playback stepping; update `studio-live-generation.spec.ts` selectors where `Saved results`, `Extend budget`, `Shortfall`, and `Pool impact` now live inside the `Run` / `Weights` rail modes.

**Verify** Run `corepack pnpm check`, unit tests in `generate.test.tsx` and `discovery.test.tsx` (including closed-rail and default-`math`-panel startup, `payoutOnly` approval, `retainedFloor`, legacy `global-limit`, `retained_outcomes`, and `Weights` tablet inline fallback), and `corepack pnpm exec nx run studio:e2e -- studio-live-generation.spec.ts studio-generation-service.spec.ts` asserting **zero vertical scroll** (`document.documentElement.scrollHeight <= viewport.height`) on desktop at both `1280×800` and `1440×900`, zero stage-switch CSS bleed to Game/Targets/Analyze, and responsive `>= 44px` phone touch targets at `390×844` and `320×640`. Include side-by-side captures vs `docs/plans/mockups/generation-demo-dashboard/4.html` at `1280px`, `1440px`, and `390px` in the PR per [AGENTS.md](../../AGENTS.md#approved-mockups).
