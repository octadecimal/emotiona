# Implementation Plan · Emotiona Studio

> **Historical proposal.** For implementation after authorization, follow the [Solar Ridge plan](../../plans/solar-ridge.md).

**Goal** — Let a viewer create one game, explain a shortfall, test changed odds and replay the resulting pool from a file.

**Architecture** — Proposed design uses the existing Rust library for all authoritative calculations. A thin Rust service accepts reproducible inputs and returns summaries, ordered outcomes and inspection data. React owns navigation, interaction, playback and the isolated sample.

**Tech stack** — Nx, Corepack with pnpm, Cargo, React, Tailwind CSS, shadcn/ui, Radix, Hookstate, TanStack Router and React Joyride.

**Spec** — [Product and reference math](product.md) · [Visual and interaction guide](style-guide.md) · [Reference runs](reference/runs.json)

**Mode** — Plan only. **Delivery target** — Local design packet and coordinator handoff. **Authorization** — The initial design is approved. Production work requires a separate instruction. Repository setup, access control, hosting and deployment have separate owners.

## Global constraints

Keep the one-game scope and synthetic data. Preserve deterministic quotas as the baseline. The optional odds experiment comes after a useful baseline can be exported and replayed. Support original Emotiona bundles only. No wagering, reel simulation, legacy replay, mandatory optimization or automatic downloads.

Reuse the root Cargo workspace, `crates/emotiona-core`, Nx `rust-workspace` targets and pinned tools. Avoid a second workspace or package manager. The paths and contracts below are **proposals** for delegation. Confirm major choices with the coordinator and user before adopting them, especially the service framework, charting and browser test tools, persistence and bundle versioning. Follow any intervening foundation decisions.

## Acceptance criteria

- A new visitor can create a game without touching the example. The tour runs in its own session. All exits restore prior work.
- One complete baseline, one shortage and one successful variant match the [reference table](product.md#reference-run-for-acceptance). The short run keeps 94,558 seeds. The variant fills at draw 101,960 with the same 110,000 budget. All three evaluate every draw.
- A viewer can explain candidate versus retained RTP, inspect seed 50,430, undo a swap, distinguish estimates from observations and replay a valid export. Invalid files leave the open game unchanged.
- The complete path works on desktop, narrow screens, with a keyboard and with reduced motion. Review against all three images in the [guide](style-guide.md). Require passing fast checks and relevant browser journeys.

## Proposed boundaries and interfaces

Use a same-origin JSON API to keep math in one place. Reusing Rust through WebAssembly remains an option if offline use becomes a goal. Start with browser session state and explicit file export. A stateless service can recompute a run from a small request, avoiding server-side session storage. Measure repeated inspection cost before adding caching.

| Contract | Producer → consumer | Meaning |
|---|---|---|
| `RunSpec` | Targets → core | Engine version, seed, budget, pool size, RTP and hit targets, volatility, quota mode and optional counts, ordered cumulative generator thresholds, ordered swap pairs |
| `Plan` | Core → Targets | Resolved quotas, target σ, keep fraction, limiting bucket, supply forecast, impossible conditions |
| `RunResult` | Core → Studio | Resolved inputs, fingerprint, per-bucket counts and fill positions, actual last fill or null, both sets of metrics, five checks, ordered retained IDs and compact pre-swap playback data |
| `SearchResult` | Core → Optimize | Source fingerprint, generation index, selected thresholds, fitness, estimate and limiting bucket per generation |
| `Bundle` | Core → file → core | Schema and engine versions, game identity and title, resolved inputs, swaps, run fingerprint, ordered IDs, checks and pool or diagnostic designation |

Keep a stable game ID separate from the math fingerprint and local display number. Include generator parameters, resolved quotas, versions and swaps in canonical fingerprint inputs. Preserve threshold precision through serialization. A fingerprint identifies reproducible math, without claiming authenticity. Keep separate run records for comparisons. Scope UI state by game ID and reject stale responses after a game or run switch.

## Work sequence

Each numbered item owns its tests and implementation. Run the named failing case against the smallest compiling interface, confirm the expected behavioral failure, make it pass, refactor, rerun adjacent cases and report evidence and remaining risks. Use a single owner for shared manifests, routing and API changes. Serialize tasks that touch those surfaces. Independent presentation work can use agreed fixtures after the contract is stable.

The existing commands are `cargo test --locked -p emotiona-core` and `corepack pnpm check`. The API crate, Nx web project, tests and browser targets below are future work. Substitute the agreed project names if the foundation changes.

### 1. Establish the deterministic baseline

**Own** `crates/emotiona-core/src/{lib,plan,draw,metrics}.rs` and `crates/emotiona-core/tests/reference.rs`. Start here.

- [ ] Write `reference_runs` against the supplied vectors. Require exact candidate counts, half-stake totals, quotas, fill positions and shuffled prefix. First show that an unimplemented selector fails on counts.
- [ ] Implement planning, fixed and fitted quotas, the unsigned mixer, earliest-seed selection, shuffle and checks using the product rules. Derive target volatility from the fitted profile independently of any manual counts.
- [ ] Run `cargo test --locked -p emotiona-core --test reference`. Cover invalid totals, unattainable positive quotas, overflow, empty denominators, rounding boundaries and exact tolerances. Assert repeated runs match, and that 96.0005% is compared before rounding.

### 2. Serve a single run

**After 1.** Own `crates/emotiona-api/{Cargo.toml,src/main.rs,src/routes.rs,tests/runs.rs}`, root Cargo membership and lockfile. Keep protocol conversion outside core.

- [ ] Start with a failing `POST /api/v1/runs` fixture and a no-mutation invalid request. Add `POST /api/v1/plan` and `POST /api/v1/runs` returning Plan and RunResult. Emit one bucket index per draw plus quota fill events so the browser can scrub without rerunning math.
- [ ] Define bounded input and response sizes before allocation. Reject malformed input with field-specific errors. A positive budget below pool size gets a forecast warning and a valid run with failed checks. Keep it available for diagnostic export. Recommend increasing the budget or reducing the pool and explain that changing odds cannot close the gap.
- [ ] Run `cargo test --locked -p emotiona-api --test runs`. Exercise malformed thresholds, unsupported versions, seed overflow and both budgets. Measure payload and time at 500,000 draws. Keep failures recoverable in the client.

### 3. Deliver Welcome through Playback

**After 2.** Own `apps/studio/{project.json,package.json,src/main.tsx,src/routes.tsx,src/theme.css}`, `src/{api,session}.ts` and `src/{Welcome,Targets,Playback}.tsx` under that app. Add workspace registration and lockfile changes alongside this path.

- [ ] Write `src/workflow.test.tsx` for a first visit, blank personal name, labeled example, editing a budget, Generate opening playback and Skip preserving the final result. Fail first on the missing Welcome path.
- [ ] Assemble the theme, banner, tab shell, one-game store and targets sheet. Preview counts, keep fraction, forecasts and impossible budgets. Expose New game with an export warning for personal work. Keep the example distinguishable. Handle loading, retry and stale results.
- [ ] Implement deterministic seek, pause, speed, next fill and tail events, separation captions, accelerated discards and completion actions. Use the same result for replay and skip. Run `corepack pnpm exec nx run studio:test`. Check early, final and reverse seeks against Rust counts, including an incomplete pool.

### 4. Explain and inspect selection

**After 3.** Own `apps/studio/src/{Overview,Buckets}.tsx`, `src/charts/`, `src/inspection.test.tsx` and `crates/emotiona-core/src/swaps.rs`. Extend the session and routes in sequence.

- [ ] Fail a test that exposes a wrong denominator for 100×+. Implement the four summary cards, normalized bars, counts, log and linear scales, contribution ring, convergence and accessible data rows. Assert 140 of 500,000 and 59 of 100,000, including zero buckets.
- [ ] Index the returned draw stream for seed lookup, status filters, pagination and per-seed replay. Add same-bucket swap, audit and undo through the run contract. Validate membership in Rust. Reject cross-bucket or repeated invalid pairs. Keep pre-swap playback labeled.
- [ ] Run the core and Studio suites. Confirm unchanged quotas and metrics, changed ordered IDs, exact undo and consistent seed inspection after switching runs. Preserve the original pre-swap run as a baseline for experiments.

### 5. Check, export and replay

**After 4.** Own `crates/emotiona-core/src/bundle.rs`, `crates/emotiona-api/tests/replay.rs` and `apps/studio/src/{Checks,Import}.tsx`. Extend API routes and store.

- [ ] Fail on a reordered retained list. Implement `POST /api/v1/export` and `POST /api/v1/replay`. Regenerate, validate versions, fingerprint, swaps, ordered IDs and checks before accepting a file. Validate size and structure before computation. Treat file fields as data only.
- [ ] Show target, measured result, tolerance and pass state for all five checks. Offer successful pool or failed diagnostic explicitly. Explain deficits and prioritize budget or pool edits when the budget is too small. Return foreign games in an isolated read-only view with a clear way back.
- [ ] Run `cargo test --locked -p emotiona-api --test replay` and the Studio suite. Cover both bundle types, swaps, bad version, altered odds, truncated input, duplicate IDs, title collision, cancellation and restoration of the active game. With 90,000 draws for a 100,000 pool, assert the warning, diagnostic round trip, both recovery actions and no Optimize recommendation.

### 6. Test an odds change

**After 5.** Own `crates/emotiona-core/src/search.rs`, `crates/emotiona-core/tests/search.rs` and `apps/studio/src/{Optimize,Compare}.tsx`. Extend routes for `POST /api/v1/search` and variant generation.

- [ ] Fail a test comparing the tight run to the wrong baseline. Pin the source run. Hold every input except thresholds fixed. Keep the tighter-budget action available after success. Disable search when the budget is below the pool size.
- [ ] For edited runs, offer **Use original run for search** and preserve the edited version. Test swapping out seed 48,293 for 138,402 on the tight run. Both start at 0×, but the latter becomes 0.5× under the variant. Never carry swaps into changed odds. Reject the invalid pair on replay.
- [ ] Start with the original odds. Rank by pool size divided by the largest quota-to-probability ratio. Show the proportional optimum, evolving odds, baseline and current estimate. Allow pause, generation selection and a separate Generate variant action. Keep estimated and observed fill separate.
- [ ] Run `cargo test --locked -p emotiona-core --test search` and the Studio suite. Verify deterministic progress, estimate 100,348 for the fixture variant and actual fill at 101,960. Compare only same-game runs. Show changed inputs, deficits or spares, fill point, candidate and pool metrics and the percentage of active retained IDs shared with the baseline. Explain why the same seed can pay differently and why 108.72% becomes 96.00%.

### 7. Complete the guided experience

**After 6.** Own `apps/studio/src/tour/{Guide,Sample}.tsx`, `src/tour/motion.css` and `apps/studio/e2e/{journey,tour}.spec.ts`. Connect the tour to Welcome and the header.

- [ ] Begin with a failing return-to-workspace test from a scrolled, paused run. Build the 13 Joyride stops on real controls and deterministic sample results. Pause underlying work and isolate sample state. Keep one active page, wait for targets to settle and follow the motion defaults.
- [ ] Run the proposed `corepack pnpm exec nx run studio:e2e` with the affected journeys. Test Back, Skip, Escape, Finish, manual export, reopening the sample and restoring focus. Verify no unexpected download or sample run leaking into Compare.
- [ ] Check 1440 × 970, 390 × 844 and 375 × 812. Include keyboard-only and reduced motion. Verify chart labels, tooltip clearance, no page-wide overflow, direct ordinary navigation and no extra mounted page after a pan.

## Integration and handoff

Check each dependency before dispatching its consumer. Have the coordinator review the staged changes against the relevant task. Once implementation is authorized, extend Nx checks to the new projects, run `corepack pnpm check` and locally exercise the affected browser journeys. Use CI for the complete slow suite when available. Record measurements, fixture differences and any intentionally changed copy.

Keep a synthetic preview available during CI with local and approved tailnet links. Give the user the three-run journey and export/reopen steps against the green revision. Merge requires hands-on testing and explicit approval for that revision. Deployment remains separate.
