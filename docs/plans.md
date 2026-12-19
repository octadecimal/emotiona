# Planning index

Read the plan for the work and its explicit dependencies. Follow the repository's [contributor instructions](../AGENTS.md) for plan validation and approvals.

| Plan | Read when |
| --- | --- |
| [Emotiona Studio](plans/solar-ridge.md) | Planning or implementing the synthetic math, Studio workflow, export and replay, or guided demo |
| [Emotiona navigation and game settings](plans/studio-navigation.md) | Changing sticky workspace navigation, game saving and sharing controls, or access to examples and the tour |
| [Studio landscape](plans/studio-landscape.md) | Changing the decorative skyline, symbol dissolve or alternate artwork in Studio |
| [Studio saved games](plans/saved-games.md) | Saving drafts and runs to an account, resuming saved games, or opening and copying public games |
| [Visual configuration](plans/visual-configuration.md) | Editing payout odds and quotas in Studio, adding the guided slider exercise, or deciding how to author symbols and custom payouts |
| [Symbol-driven generation](plans/symbol-model.md) | Authoring executable symbols, deriving payout probabilities, or fitting, generating and replaying symbol runs alongside v1 studies |
| [Reel-strip authoring](plans/reel-strips.md) | Editing ordered cyclic reels, forecasting how adjacency changes payouts, or generating, comparing and replaying reel-strip runs |
| [CI performance](plans/ci-performance.md) | Designing or implementing remote Nx caching or browser test sharding |
| [Frontend and Rust build isolation](plans/frontend-rust-isolation.md) | Isolating frontend changes from unchanged Rust builds, checks, or tests locally (Windows GNU/MSVC, Nx, E2E binary cache) or in CI |
| [CI and test reliability](plans/ci-reliability.md) | Splitting Vitest node/jsdom environments, tuning timeouts and act cleanup, prebundling Vite E2E dev dependencies, decoupling tour CTA test helpers, or burning down flaky browser specs |
| [Hosting and deployment](plans/hosting.md) | Working on the VPS, release packaging, CI deployment, sign-in and accounts, or opening emotiona.app |
| [Release versions and Studio changelog](plans/release-history.md) | Deriving versions in CI, packaging release history, or showing changes and required updates in Studio |
| [Emotiona help page](plans/studio-help.md) | Explaining how Emotiona builds a payout pool and searches for better odds |
| [Guided tour introduction](plans/guided-tour.md) | Teaching the basics of Emotiona and walking through Midnight Valley from a payout plan to verified and shared results |
| [Hands-on guided tour for 0.x](plans/interactive-tour.md) | Replaying one of six sections or guiding a visitor through exercises in the current Midnight Valley sample |
| [Studio 1.x foundation](plans/studio-foundation.md) | Defining exact units, deterministic execution, replay identities or legacy conversion |
| [Studio workspace and integration](plans/studio-shell.md) | Connecting the six stages, proving the first playable journey or switching the default workspace |
| [Studio game configuration](plans/studio-game.md) | Editing symbols, reel strips, weights, clustering, paytables, paylines or win rules |
| [Studio features and round state](plans/studio-features.md) | Authoring structured behaviors, retriggers, transformations or maximum-return policies |
| [Studio payout targets](plans/studio-targets.md) | Balancing payout ranges, exact returns, contributions and feasibility constraints |
| [Studio game optimization](plans/studio-optimize.md) | Fitting unlocked game parameters or comparing and applying candidates |
| [Studio generation and pool fitting](plans/studio-generation.md) | Discovering seeds, resuming jobs, weighting outcomes or measuring diversity |
| [Large-scale Lines generation](plans/generation-scale.md) | Scaling Lines generation to 500,000 searched seeds, 10,000 retained outcomes and per-bucket retention caps |
| [Studio analysis](plans/studio-analysis.md) | Analyzing distributions, session replays, convergence or award contributions |
| [Studio revisions and experiments](plans/studio-experiments.md) | Saving revisions, comparing runs, sweeping parameters or managing reusable components |
| [Studio export and verification](plans/studio-export.md) | Packaging precomputed rounds, enforcing export eligibility or verifying serialized bytes |
| [Studio 1.x visual fidelity](plans/studio-visual-fidelity.md) | Aligning Studio 1.x shell, typography, controls, single right-rail inspector, and all six stages with the approved HTML mockups |
| [Studio 1.x interactive guided tour](plans/studio-tour.md) | Building interactive spotlight-click tours over Studio 1.x, nested section and subsection tours, the Help dropdown menu, and the Orchard Free Spins tour fixture |
| [Studio Generation live demo dashboard](plans/generation-demo-dashboard.md) | Designing or building the zero-scroll Studio Generate live-demo cockpit, Command Strip, layered Quota/Saturation vessels, 48-cell Seed Decision Matrix, Telemetry Bento Deck, and active right-rail console |
| [Studio Genetic Optimization & Evolution Cockpit](plans/studio-genetic-optimization.md) | Designing or building the deterministic multi-gene Rust Genetic Algorithm, live `/progress` telemetry, and zero-scroll Studio Optimize Evolution Cockpit |
| [Studio Interactive Playtest](plans/studio-playtest.md) | Building or updating the interactive "Spin it yourself" Playtest workspace, Natural vs. Final Pool playtest endpoints, Live Math Cabinet, Free Spins/Grid Effects playback, virtual bankroll telemetry, or Spin Inspector |
| [Real-game optimization extensions](plans/optimize-real-games.md) | Extending `lines-optimizer-v2` to unblock all Maximum Return policies, non-line Ways/Clusters/Topology awards, Grid Effects refill weights, Free Spins rules, and contextual Inspector Fit shortcuts |
| [Feature showcase on Welcome and Sign-in](plans/feature-showcase.md) | Extending the Welcome hero and Sign-in screen with the shared interactive 5-slide Feature Showcase, stacked peek deck, stage rail, and seamless sign-in handoff |
| [Studio 1.x Quick Tour and Welcome Tour Prominence](plans/quick-tour.md) | Building the ~50-second recruiter-focused Guided Quick Tour, Option A Welcome screen tour prominence with sheen animation, and Quick/Full Tour Help popover controls |
| [Optimizer indefinite GA until target threshold](plans/optimize-until-target.md) | Running `lines-optimizer-v2` in indefinite **Until target** mode with editable RTP/Hit tolerances, 3-stage verification funnel, graceful **Stop & verify**, soft safety caps, and client heartbeat protection |
| [Consolidated Live Tour on Welcome and Help](plans/welcome-live-tour.md) | Replacing the dual Quick/Full tour buttons on Welcome and `?` Help with the Option B Hands-free Tour card (`Start live tour`) and `Start tour here →` Showcase link |
| [Impact-first Studio 1.x Live Tour (~2m)](plans/live-tour-resequence.md) | Resequencing the consolidated hands-free Live Tour (`launchId: "quick"`) to open on live Playtest, promote the 10,000-seed Generate run, trim Game highlights to ~2m, and update wrap-up and Welcome/Help copy |
| [Saved-game lifecycle management](plans/saved-game-lifecycle.md) | Searching, renaming, duplicating, soft-archiving/restoring, and permanently deleting saved games with lease-safe generation-job quota reclamation across Studio 1.x and 0.x |
| [Per-mode overrides and composable Free Spins × Grid Effects](plans/composable-modes-and-effects.md) | Authoring per-mode cyclic reel strips, paytables, paylines, win rules, and grid effects with inherit/override/revert/detach semantics, or composing Free Spins, Grid Effects, Topology, and Hold & Spin on unified Evaluator 8 |
| [Showcase starters for Ways, Clusters, Cascades & Hold & Spin](plans/showcase-starters.md) | Adding or updating the four Evaluator 8 Showcase Starters (243 Ways, Cascade Free Spins, Cluster & Grid Effects, Hold & Spin), their custom symbol glyphs, Welcome starter chooser layout, or starter verification tests |
| [Human-readable PAR sheet export](plans/par-sheet-export.md) | Extracting, rendering, serving, or previewing deterministic human-readable PAR sheets in Markdown, CSV, or print-ready HTML/PDF for drafts, retained runs, and exported archives |
| [Broader parameter sweeps](plans/broader-parameter-sweeps.md) | Expanding Analyze → Experiments → Parameter Sweep across Evaluator 8 parameter families (paytable/win-rule awards, cell weights/reel stop counts, Free Spins, Hold & Spin, Grid Effects), multi-point grids, CRN sensitivity metrics, or single-undo adoption |
| [Flexible grid dimensions UI](plans/flexible-grid-dimensions.md) | Configuring non-5×3 grid dimensions (1..=8 reels × 1..=8 rows, presets like 3×3, 5×4, 6×4, 6×5, 7×7, 8×8) and per-reel row heights across Studio Game, Features, Playtest, Round Player, Analysis, and Optimizer |
| [Targets volatility presets and math-first game synthesis](plans/targets-volatility-synthesis.md) | Generalizing exact mix hit/RTP conservation, adding Volatility Profiles (Low/Medium/High/Extreme at 92%–98% RTP), synthesizing constraint-respecting starter paytables and reels from Targets, or handing off to Optimize (`Until target`) and Playtest |
| [TypeScript consumer SDK and offline drop-to-verify player](plans/consumer-sdk-verify-player.md) | Building or updating the zero-dependency `@emotiona/consumer` SDK (`v1`–`v8` USTAR/canonical-JSON/SHA-256 verification, unbiased `PoolSampler`, `RoundPlayerController`) or the public standalone offline `/verify` Drop-to-Verify & Replay Player |
| [Admin Ops and Worker Observability Dashboard](plans/admin-ops-observability.md) | Building or updating the root-only `GET /api/admin/ops` read-only telemetry endpoint or the Operations observability tab alongside Studio's Accounts page (workers, queues, storage/retention ledgers, sessions, and redacted rate-limit activity) |
| [Buy Bonus & Ante Bet (Alternate Wager Modes)](plans/buy-bonus-ante-bet.md) | Authoring, executing, optimizing (including `wager_cost` price discovery), generating, playtesting, analyzing, or exporting verified archives and PAR sheets for Ante Bet and Buy Bonus alternate wager modes on Evaluator 8 |
| [Unified Global Sound & Studio Preferences](plans/studio-preferences.md) | Building or updating the unified Studio Preferences store (`emotiona:studio-preferences`), Web Audio sound engine and per-category cues, global reduced-motion override, desktop layout-width unification, presentation-only currency/precision formatting, or the global Preferences popover/sheet |
| [Custom Symbol Artwork Upload & Visual Theme Kit](plans/custom-symbol-artwork-theme-kit.md) | Uploading validated/sanitized PNG, WebP, or SVG symbol and logo artwork per saved game, authoring Visual Theme Kits, or rendering visual kits across Studio, Playtest, PAR sheets, `v9` `.tar` archives, `@emotiona/consumer`, and `/verify` |
