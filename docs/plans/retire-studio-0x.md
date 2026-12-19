# Retire Studio 0.x and modularize Studio 1.x

**Status:** active

Studio 1.x is the only Studio members need. This plan removes the 0.x interface, gives the 1.x source a clear folder structure, loads the heavier stages on demand, splits eight oversized modules, and enforces one-way imports between folders. Apart from the retired 0.x screens, Studio looks and behaves as it does today.

[Planning index](../plans.md) · [Studio shell](studio-shell.md) · [Saved game lifecycle](saved-game-lifecycle.md) · [Custom symbol artwork](custom-symbol-artwork-theme-kit.md) · [Playtest animations](playtest-cascade-animations.md)

**Goal** One Studio, a first load with less than half of today's JavaScript, no hand-written Studio module above 900 lines among the eight named here, and folder dependencies that can't loop.

## Why

All measurements are from `1e001c3`.

- The signed-in page mounts all of 0.x as a hidden child of the 1.x host. Once that mount and the last type-only imports go, 190 source files (about 50,300 lines) are unreachable. Another 37 unit-test files touch them.
- The signed-in page statically loads 2,789 kB of JavaScript (799 kB gzipped) and 479 kB of CSS. An in-memory Vite build with this plan's first four slices applied gives 1,145 kB of JavaScript (335 kB gzipped) and 216 kB of CSS.
- Eight modules hold about 25,300 lines. The largest, `fit-view.tsx`, has 6,808, with one component of about 3,000.
- After 0.x is gone, 16 folders and the root modules still form one import cycle. Ten folders import `studio-preview/` directly, 163 times in all.

## Decisions

1. **Full retirement (owner, Dec 19, 2026):** Remove every 0.x screen, route, the legacy conversion UI, the 0.x tour, and 0.x-only unit and browser tests. There is no backwards-compatibility requirement.
2. **Delivery (owner, Dec 19, 2026):** No brainstorming round. The plan gets an adversary review, then each slice merges on green.
3. **Rust boundary (owner, Dec 19, 2026):** Rust and API code stay out of scope unless a 0.x-only path is plainly dead and cleanly isolated. Document the boundary.
4. **Rename window (owner, Dec 19, 2026):** This is the time to rename `studio-preview/`. The plan chooses the scope.
5. **Lazy loading (owner, Dec 19, 2026):** Load Playtest, Optimize, Generate, Analyze, Export, Admin Ops, Accounts and `/verify` on demand behind clean Suspense boundaries, and prove the reduction with `vite build`.
6. **Pure extraction (owner, Dec 19, 2026):** Splitting the eight modules changes structure only. Behavior and React 19 render scoping stay the same.
7. **Verification (owner, Dec 19, 2026):** Every slice passes `corepack pnpm check` and the relevant Playwright specs.
8. **One-way layers (owner, Dec 19, 2026):** Break the folder cycle, type-only imports included, and enforce one-way layers with ESLint. Add no Nx projects or packages and change no behavior.

## Proposed design

These are the plan's choices, not owner decisions.

### Old links and games without a Studio draft

`/studio/0` and `/workspace` already open 1.x Welcome, and keep doing so. Only `/games/<id>` without a `studio-draft` or `studio-share` parameter still reaches 0.x. The auth gate rewrites that URL to `/studio/1?studio-draft=<id>` before it renders the host, so the existing draft loader handles every case:

| The link points to | The member sees |
| --- | --- |
| Their own game with a Studio draft | The draft opens |
| Their own archived game | The existing recovery card on Welcome |
| Their own game with no Studio draft | Welcome with this alert: "This game has no Studio draft, so it can't be opened. Its saved data is kept. You can rename, archive or delete it under Saved games." |
| Anyone else's game, or a deleted one | The existing "unavailable for the current account" alert |

A member can no longer read another member's public 0.x results in Studio. Revision links that use `studio-share` are unaffected. Nothing in this plan deletes or migrates stored data, and old drafts and results stay readable through the API.

### Folder layers

Every folder may import from lower layers only. Folders in the same layer don't import each other. Slice 3 moves files into this structure once, so later slices never move them again. Slice 13 enforces it.

| Layer | Folders and root modules | Holds |
| --- | --- | --- |
| 1 | `round-contract/`, `grid-motion/`, `brand.tsx`, `emotiona.svg`, `styles.css` | Round contracts, exact fractions, shared motion, brand |
| 2 | `preferences/` | Preference store, formatting, sound, motion |
| 3 | `showcase/`, `release-history/` | Public showcase and landscape, release notices |
| 4 | `auth/` | Session client, authenticated requests, sign-in page |
| 5 | `model/`, `accounts/` | Draft state, decoders, target math and starters, with no components; account pages |
| 6 | `games/`, `runs/`, `round-player/` | Saved-game client, generated-run evidence, round playback |
| 7 | `stage-kit/` | Inspector slots, glyphs, icons, mode switchers, tour signals |
| 8 | `fit/` | Optimize session, settings, candidates and service |
| 9 | `editor/`, `targets/`, `optimize/`, `generation/`, `analysis/`, `export/`, `playtest/`, `library/` | One folder per stage, plus the personal library |
| 10 | `tour/` | Tour catalog, steps and controller |
| 11 | `studio/` | Auth gate, host, shell, stage registry, saved history |
| Entry | `main.tsx`, `sign-in-main.tsx`, `verify-main.tsx` | Page entries |

`verifier/` stands apart and may import only `brand.tsx` and `grid-motion/`. `sign-in-main.tsx` may import only `auth/` and `styles.css`. `verify-main.tsx` may import only `verifier/` and `styles.css`.

Applied to today's import graph without 0.x, this map leaves 12 of about 1,030 cross-folder import statements pointing the wrong way. The slices remove them as they touch the files:

- Slice 2 removes one, the type import from `service-transport.ts` to `targets/service.ts`.
- Slice 3 removes three by importing from the defining file: `preferences/format.ts`, `parameter-sweep.tsx` and `generate.tsx`.
- Slice 4 removes two, from the tour signals to the Analyze and Export views.
- Slice 13 inverts the last six.

### Names that stay

The rename covers folders, files and exported identifiers. It keeps these strings:

- `studio-preview-*` CSS classes. There are 78, used throughout the styles and tests, and renaming them would hide real changes.
- The `?studio-preview=` URL key and the `emotionaStudioPreviewDraft` history key, so bookmarks and Back keep working.
- `emotiona:studio-preview:*` storage keys, so members keep their last game, stage and selection.

### Session expiry and release updates

Only 0.x registers the sign-in overlay that keeps work in memory. Studio 1.x already saves existing games shortly after each edit, warns before leaving with unsaved work, and goes to `/sign-in?expired=1`. Removing the overlay changes nothing for 1.x members. The release notice still appears as safe to apply only on Welcome, with no draft open and no draft loading, account page or changelog in view.

### Extraction rules

Slices 5 to 12 share these rules:

- Keep the original file as the entry. It keeps its path and exports, so importers and lazy boundaries don't change. New files go in a sibling folder named after it, and only the entry imports them from outside. New files never import their entry, so the split adds no import loop.
- Keep every created or remaining source file at or below 900 lines. The sizes in the slices are estimates.
- Move code unchanged where possible. State stays in the component that owns it. A hook extracted from a component runs at the same position, with its effects in the same order.
- An extracted JSX section takes props and holds no state or effects that weren't already in it. Don't add or remove `memo`, `useMemo`, `useCallback`, keys, class names, test hooks or DOM nodes.

Prove zero drift in each pull request:

1. Existing tests pass with changes only to import and mock paths.
2. `git diff --color-moved=dimmed-zebra --color-moved-ws=allow-indentation-change` against the base leaves only imports, exports, signatures and prop passing as unmoved lines. List anything else in the pull request.
3. The HTML of the module's existing test states is the same on base and head. In each checkout, temporarily make `src/test-setup.ts` write `document.body.innerHTML` to a file named after the test before `cleanup` runs. Run the module's test file, replace React's generated IDs with a placeholder, and diff the two folders.
4. The built CSS is the same on base and head. Run `vite build --outDir` to a temporary folder in each checkout and compare the hashes of `assets/*.css`.
5. Rendering is the same. Run the slice's named interaction on base and head under React Profiler. The number of commits matches, and each component that existed before renders the same number of times. Focus, caret position and unapplied input survive the interaction. Dependency arrays don't change in the diff, so effects rerun as before.

The scripts for these checks are throwaway and aren't committed. Put the results in the pull request.

### Browser specs on one machine

The slices are built on one Windows machine. Run only one slice's browser specs at a time. When a slice lists more than four specs, run the first four locally and leave the rest to CI, which runs every spec.

### API routes Studio no longer calls

Retiring 0.x removes the Studio caller of `/api/v1/*`, `/api/v2/*` and `/api/v3/*`, and of the `/api/games` operations for original drafts, runs, swaps and public results. They stay: they are documented and tested, the results they serve still exist, and they share storage and handlers with operations that 1.x uses. Removing them would be a separate plan.

## Slices

Slices 1 to 3 run in order. After Slice 3, Slices 4 to 11 can run in parallel because each owns different files. Slice 12 waits for Slice 4 because both change `shell.tsx`. Slice 13 also starts after Slice 4 and can land before the extractions finish. It changes a few imports in files that Slices 6, 7, 11 and 12 split, so whichever merges second rebases.

### Slice 1: Retire the 0.x entry points

- **Status:** in progress
- **Merge:** on green

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** No route or control reaches 0.x, and every old link ends somewhere useful in 1.x.

**Changes for members** The original Studio and its conversion flow are gone. A game saved only in the original Studio stays under **Saved games**. Members can rename, duplicate, archive, restore and delete it, and Studio explains why it can't be opened.

The slice covers:

- **Auth gate (`src/auth/gate.tsx`, `src/studio-preview/entry.ts`):** Stop rendering `<Studio>`. Add the `/games/<id>` rewrite. Remove `registerRecovery`, the `recovering` state, and the `onRecovery`, `recoveryFailed` and `onAbandon` props of `SignIn`. Delete the recovery-card test in `sign-in.test.tsx`. In `entry.ts`, drop `legacyStudioPath` and `linesEntry`, and add a `linkedGame` function.
- **Host (`src/studio-preview/host.tsx`):** Remove the `legacy` surface, `directEntry`, `legacyHref`, the `:active` preference, `children`, and the "Return to existing Studio" controls. Also remove `StudioPreviewEntry`, and drop it from `e2e/studio-shell-fixture.tsx` and the seven test files that pass it as a child. It is already hidden there.
- **Kept until Slice 2:** Unmounted 0.x files still compile and run their tests, so leave `studioDraftUrl` in `entry.ts`, the `useStudioPreviewActivity` hook with its default context value, and the copy of `linkedGame` in `games/use-saved-games.ts`.
- **Saved games (`src/studio-preview/saved-history.tsx`, `revision-client.ts`):** Remove both redirects to `/games/<id>` and use the alert text above for `LegacyGame`. A row without a Studio draft shows the badge "No Studio draft" and hides **Open**, **Restore & Open** and **Duplicate & Open**. Its other actions stay.
- **Archived links:** For a game without a Studio draft, the recovery card shows the same badge, replaces **Restore & Open** with **Restore**, and says: "This saved game is archived and has no Studio draft, so it can't be opened. You can restore it, duplicate it or delete it permanently." **Restore** and **Duplicate** stay on Welcome, refresh the list and report the result. Games with a Studio draft keep today's card.
- **Failed links:** When a link's game has no Studio draft, the host shows the alert and removes `studio-draft` from the URL, as it already does when access is denied. Otherwise each return to Welcome would repeat the failed load. Network errors keep the parameter so a reload can retry.
- **Browser specs:** Delete the five conversion tests in `studio-migration.spec.ts` and move its route test into `studio-welcome.spec.ts`, adding `/workspace` and the `/games/<id>` cases. In `saved-game-lifecycle.spec.ts`, replace the 0.x test with one that creates a game without a Studio draft through the API, then renames, archives, restores and deletes it on desktop and phone. Include an archived link and a return to Welcome. In `studio-lines-journey.spec.ts`, keep the Orchard reopen and replace the original-reader half with the alert. Neither needs a saved 0.x run, so both drop their import of `legacy-conversion/fixtures/reels.json`.
- **Unit tests:** In `gate.test.tsx`, remove the router mock and the failed-legacy-save test. Keep the redirect tests and cover the URL rewrite with and without parameters.
- **README:** Replace the paragraphs about `/studio/0`, conversion and `VITE_STUDIO_DEFAULT`. No code reads that variable today.

**Verify** `corepack pnpm check`, then `corepack pnpm exec nx run studio:e2e -- studio-welcome.spec.ts saved-game-lifecycle.spec.ts studio-lines-journey.spec.ts auth.spec.ts studio-shell.spec.ts studio-saved-history.spec.ts release-history.spec.ts admin.spec.ts`. In a preview, open each kind of old link and confirm that no request deletes or rewrites a game without a Studio draft.

### Slice 2: Delete 0.x code

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** The repository contains no 0.x Studio source, tests, fixtures or dependencies, and all 1.x behavior that 0.x tests happened to cover is still tested.

The slice covers:

- **Delete these folders under `src/`:** `buckets/`, `compare/`, `help/`, `legacy-conversion/`, `optimize/`, `overview/`, `preview/`, `reels/`, `replay/`, `symbols/`, `tour/`. `tour-v1/` stays.
- **Delete these root modules:** `dialogs.tsx`, `session.ts`, `studio.tsx`, `studio-navigation.ts`, `workspace.tsx`, `workspace-header.tsx`, `workspace-run-dock.tsx`, `workspace-run-nav.css`.
- **Delete from mixed folders:** everything in `games/` except `client.ts`; everything in `playback/` except `success-chime.ts`; and `payout-*`, `preview*`, `symbol-targets.tsx`, `targets-sheet.tsx`, `targets.css` and `use-targets-plan.ts` in `targets/`.
- **Slim what stays:** `games/client.ts` keeps identity, list, lifecycle and versioned-draft calls and loses its run, bundle and original-draft decoders. `targets/service.ts` becomes `validGameId` and `validGameTitle` in `games/ids.ts`, and `studio-full-workflow.spec.ts` imports from there. `service-transport.ts` loses its 0.x path types. `views.tsx` keeps `PageHeading`, the three account buttons and `Icon`. Remove `studioDraftUrl` and `useStudioPreviewActivity`. Remove selectors used only by deleted components from `styles.css`.
- **Delete development pages and fixtures:** `overview.html`, `targets.html`, `tour-keeping.html`, `tour-symbols.html`, `e2e/playback/`, `e2e/payout-editor/`, and the `workspace-header`, `workspace-header-actions`, `symbol-workflow-study` and `symbol-workflow-wire` fixtures. Keep `e2e/landscape/`, `e2e/free-spins/` and `studio-shell.html`.
- **Delete browser specs:** `legacy-conversion`, `paylines`, `payout-editor`, `reel-editor` and `symbol-editor`. They drive 0.x fixture pages. The 1.x editors are covered by `studio-paths-preview`, `studio-reels-preview`, `studio-symbols-preview` and `studio-targets-preview`.
- **Dependencies:** Remove `ajv`, `@tanstack/react-router` and `@hookstate/core` from `package.json`, the lockfile and Vite's `optimizeDeps`. Only deleted code imports them. Keep their names in the verifier's blocked-package lists. They remain the preferred libraries in `AGENTS.md` if 1.x needs one.
- **Configuration:** Remove deleted names from the ESLint and `verify-build.test.ts` private lists and from `vitest.config.ts`. Remove the nine skip exceptions for deleted specs in `scripts/ci/check.mjs`, and give `check.test.mjs` its own exception fixture instead of `reel-editor.spec.ts`. Leave the fixture inputs in `project.json` alone because `scripts/ci/studio-cache.test.mjs` asserts them.
- **Docs:** In `docs/studio-design/roadmap.md`, replace the statements that 0.x is current and that legacy games will migrate. In `docs/symbol-model/README.md`, remove the links to the deleted study and the missing walkthrough. In `crates/emotiona-api/README.md`, note which routes Studio no longer calls. Completed plans stay as records of their time.

Port this coverage before deleting its tests:

- `release-update.test.tsx`: re-point the polling, withdrawal, rollback, recheck, expiry, timeout, visibility and sign-out tests from `<Studio>` to `ReleaseUpdate` or the 1.x host. Only the guided-sample test goes.
- `release-history.test.tsx`: re-point the navigation test to the 1.x host. Keep the ordering test.
- `studio.test.tsx`: confirm that `gate.test.tsx` covers root-only Accounts, sign-out, and a draft that stays open behind an account page. Add whichever is missing.
- `saved-games.test.ts`: keep strict list and receipt decoding, account mismatch and response-size limits as `games/client.test.ts`.
- `targets/service.test.ts`: keep the ID and title validation tests with `games/ids.ts`.
- Keep `landscape.test.tsx`, `skyline-art.test.tsx` and `success-chime.test.ts`.
- `auth.spec.ts`: the release-server test looks for private text in the sign-in files. Three of its markers exist only in 0.x, and minification removes `TourController`. Replace those four with text from 1.x Welcome, the editors and the tour. Assert that every marker appears in at least one private chunk, so a marker can't go stale unnoticed.

`scripts/release/reproducibility.sh` appends a probe to `src/studio.test.tsx`. Leave it: the append creates the file in the temporary checkout, as it already does for the missing `e2e/studio.spec.ts`.

**Verify** `corepack pnpm check`, `node --test scripts/ci/check.test.mjs`, and the complete browser suite in CI. List every deleted test in the pull request as either 0.x-only or covered by a named 1.x test. Search the repository for each deleted path and confirm that only completed plans still name it.

### Slice 3: Move Studio into its layered folders

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** `studio-preview/` and `tour-v1/` no longer exist, each file sits in its final folder, and the application is unchanged.

Move tests with their sources, and use these destinations:

- **`model/`** from `studio-preview/`: `draft`, `registry`, `lines-draft`, `lines-game-view`, `lines-starter`, `pocket-lines`, `orchard-free-spins`, `showcase-starters`, `starters/`, `grid-dimensions`, `mode-overrides`, `wager-modes`, `paytable-model`, `path-set`, `theme-kit.ts`, `reel-constraints`, `reel-edits`, `reel-source`, `reel-viewing`, `reel-weighting`. From `targets/`: `active-targets`, `allocation-diversity`, `lines-allocation`, `live-mix.ts`, `live-mix-display`, `live-mix-draft`, `live-mix-starter`, `round-partitions`, `round-target-intent`, `round-weight-solver`, `volatility-profiles`.
- **`runs/`** from `generation/`: `client`, `report`, `selection`, `live-state`, `weights`, `diversity`, `draft-identity`, `draft-notice`. Also `targets/feasibility-client` and `tour-v1/ephemeral-jobs`.
- **`stage-kit/`** from `studio-preview/`: `asset-client`, `icons`, `inspector-slot`, `mode-inheritance-bar`, `saved-game-id`, `sticky-chrome`, `symbol-glyph`, `theme-kit.css`, `wager-mode-switcher`. Also `preferences/preferences-menu` and `tour-v1/signals`.
- **`fit/`**: `fit-candidate`, `fit-ranking`, `fit-service`, `fit-session`, `fit-settings`, `fit-variants`.
- **`optimize/`**: `fit-view`, `fit.css`, `fit-kpi`, `evolution-timeline`.
- **`editor/`**: the remaining symbol, reel, paytable, path, win-rule, feature, scenario, topology, artwork and theme-kit editors, with their styles.
- **`studio/`**: `host`, `shell`, `entry`, `production`, `lines-inspector`, `saved-history`, `run-history`, `workflow-help`, and `auth/gate.tsx`.
- **`tour/`**: the rest of `tour-v1/`.
- **Single moves:** `revision-client` to `games/`, `allocation-fraction` to `round-contract/`, `success-chime` to `generation/`, `landscape` and `skyline-art` to `showcase/`, `views` to `accounts/`, and `service-transport` to `auth/`. `playback/` disappears.

Rename `StudioPreview*` and `studioPreview*` identifiers by dropping `Preview`. If that collides with an existing name, use a specific one and list it in the pull request. Remove the host's re-export of the saved-game ID and the `AllocationFraction` re-export from `lines-allocation.ts`, and import both from the files that define them. Change nothing else inside moved files.

Update the paths in `eslint.config.mjs`, `verify-build.test.ts`, `vitest.config.ts` and browser specs. The ESLint rules for `showcase/`, `verifier/` and `grid-motion/` must block every new folder they would have blocked under its old name. Also update the forbidden-folder pattern in the release-server test in `auth.spec.ts`, which names only old folders. Anchor both patterns to `src/`, because an unanchored `studio/` also matches `apps/studio/`. Leave the old path in a comment in `crates/emotiona-contract/src/optimization/genetic.rs`: correcting it would run the full Rust checks for this pull request.

**Verify** `corepack pnpm check` and the complete browser suite in CI. Git reports the files as renames, and the remaining diff contains only import paths and renamed identifiers. The built CSS content matches the base. A temporary `verifier/` import of each new private folder fails lint, and one bundled private module fails `verify-build.test.ts`.

### Slice 4: Load stages and account pages on demand

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** Opening Studio downloads Welcome, the shell, Game and Targets. Optimize, Generate, Analyze, Export, Playtest, the tour player, and the account pages load separately.

**Changes for members** Studio opens faster. If part of it can't load, the open game stays on screen with a way to recover.

The slice covers:

- **Boundaries:** `studio/production.ts` supplies lazy views for Optimize, Generate, Analyze, Export and Playtest. In `shell.tsx`, each stage's Suspense boundary goes inside its `<section>`, so `Activity`, the inspector scope, the heading and its focus stay mounted. Playtest gets its own boundary. `gate.tsx` lazy-loads the Account page and the Accounts page, which includes Admin Ops. Fallbacks use the content area's height and announce loading politely.
- **What keeps stages in the first load today:** The tour catalog, the tour controller and the Help menu import `analyzeView` and `exportView` as values from the stage views, so lazy stages alone leave Analyze and Export in the main chunk. Move those signals to `model/analyze-view.ts` and `model/export-view.ts`, beside `lines-game-view.ts`. Move the tour menu's IDs, labels and availability to `tour/menu.ts` for Help, and load the controller when a tour starts.
- **Shared loader:** Every lazy view, preload and tour start uses one loader per chunk. It shares a load in progress but forgets a failed one, so a silent preload failure never breaks a later visit. **Try again** remounts the boundary with a new lazy component because React remembers a rejected one.
- **Preloading:** Load a stage's chunk when its button gets pointer or keyboard focus. Once a draft is open and the browser is idle, load the remaining stage chunks one at a time. This also covers a tab that stays open across a deploy, which removes old chunks from the server.
- **Tours:** The host loads every stage chunk and the controller before it leaves the current screen. Otherwise the draft would be hidden during a slow download, and the controller's 2.5-second wait for a target could expire. The tour control shows that it is loading. Opening or leaving a game cancels the start. Repeat the check for an unapplied inspector edit when loading ends. When the tour ends, focus and scroll return to where the member started it, as today. If loading fails, stay on the current screen and show an alert there. Today's `sourceError` alert renders only on Welcome, so an open draft needs its own.
- **Failed loads:** A missing chunk, including one requested after the session expired, returns a 404. Wrap each boundary in an error boundary that keeps the shell, its Save control and the draft mounted and says: "This part of Studio couldn't load. Save your game, then reload." Offer **Try again** and **Reload**. Never reload automatically. While an account page is open, the gate hides the host, so its loading and error states also need a **Back** button that returns to the open game. Keep the existing warning about unsaved work. If a browser test shows that a failed import can't be retried in the same page, ship **Reload** alone.
- **Styles:** Stage CSS now loads after the shell's, in visit order. No stage-only class, variable or animation is used by another stage today. Keep it that way, and compare computed styles after two opposite visit orders. Where a rule depends on load order, make its selector specific enough.
- **`/verify`:** It is already a separate page that shares no Studio code. It satisfies the decision as it stands and must keep having no dynamic imports.
- **Budget:** Extend the production build in `verify-build.test.ts`, without adding another build, to walk the static imports of `index.html`. Fail if its JavaScript exceeds 1,250,000 bytes, if its CSS exceeds 240,000 bytes, or if it contains a module from `optimize/`, `analysis/`, `export/`, `playtest/` or `accounts/`, the Generate view, or `react-joyride`. `accounts/views.tsx` is the exception. Use uncompressed sizes because they don't depend on the compressor.

**Verify** `corepack pnpm check`, then `corepack pnpm exec nx run studio:e2e -- studio-loading.spec.ts studio-tour.spec.ts studio-shell.spec.ts studio-playtest.spec.ts studio-full-workflow.spec.ts studio-analysis.spec.ts studio-par-sheet.spec.ts admin-ops.spec.ts admin.spec.ts consumer-verifier.spec.ts`. A new `studio-loading.spec.ts` runs against the built release server, as the last test in `auth.spec.ts` does, because the Vite development server has no production chunks. It covers a stage chunk that returns 404 with an unsaved draft open, recovery from it, a failed preload followed by a successful visit, a failed account page, a tour that fails to load and one that is canceled, focus after a delayed chunk, and the two style visit orders. Record `vite build` sizes for base and head in the pull request.

### Slice 5: Split the Lines draft model

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** `model/lines-draft.ts` (2,652 lines, 144 importers) becomes an explicit list of exports over focused files.

| File in `model/lines-draft/` | Responsibility | Lines |
| --- | --- | --- |
| `types.ts` | Types, limits and constants | 220 |
| `decode-game.ts` | Symbols, reels, awards and paths | 450 |
| `decode-modes.ts` | Feature, override and wager-mode decoders | 530 |
| `decode.ts` | `decodeLinesDraft` | 250 |
| `authoring.ts` | `linesAuthoringJson` | 240 |
| `references.ts` | References and participation | 250 |
| `resize.ts` | Migration and dimension changes | 620 |

These are pure functions, so whole functions move. Several model files already import each other in loops. Keep constants that run during module loading in `types.ts`, which has no runtime imports from those files, and keep the order of validation checks because it decides which error appears first.

**Verify** Extraction checks 1 and 2, `corepack pnpm check`, and `corepack pnpm exec nx run studio:e2e -- auth.spec.ts studio-lines-journey.spec.ts studio-grid-dimensions.spec.ts studio-full-workflow.spec.ts`. `auth.spec.ts` opens the built Studio after sign-in. That catches a constant read before it is initialized, which can happen in a bundle of looping modules even when unit tests pass. The set of exported names matches the base.

### Slice 6: Split the Optimize view

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** `optimize/fit-view.tsx` goes from 6,808 lines to at most 900.

| File in `optimize/fit-view/` | Responsibility | Lines |
| --- | --- | --- |
| `policy.ts` | Scope, policy and protected-setting helpers | 390 |
| `genome-tiles.tsx` | `buildGenomeTiles` | 820 |
| `swarm-panel.tsx`, `ribbon-panel.tsx`, `genome-panel.tsx` | The three evolution panels | 670, 540, 160 |
| `candidate-diff.tsx`, `lattice-scope.tsx` | Candidate differences and lattice scope controls | 520, 250 |
| `command-strip.tsx`, `leaderboard.tsx` | Run controls with the phone launch strip, and the ranked list | 350, 370 |
| `settings-rail.tsx`, `run-rail.tsx` | The two halves of the inspector rail | 700, 650 |
| `candidate-inspector.tsx` | Genetic and lattice inspectors and loss bars | 380 |
| `use-evolution-playback.ts` | Playback state, refs and its four effects | 150 |
| `use-run-view.ts`, `use-scope-actions.ts` | Derived run data, and scope and setting handlers | 450, 230 |

The panels are already separate components and move whole. `FitView` is not: about 1,000 lines of state, derived values and handlers feed 2,000 lines of JSX. Extract the three hooks first, in their current order, then the JSX sections as components that take props. Session state stays in `fit/fit-session.ts`. Playback state stays inside the playback hook, so its timer still re-renders the same component. Commit the moves, hooks and JSX sections separately.

**Verify** The shared extraction checks, `corepack pnpm check`, and `corepack pnpm exec nx run studio:e2e -- studio-optimize-preview.spec.ts studio-genetic-optimization.spec.ts studio-diversity-fitting.spec.ts studio-optimize-real-games.spec.ts`. Profile a playback tick and a slider drag.

### Slice 7: Split the feature editor

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** `editor/feature-editor.tsx` goes from 3,810 lines to about 700, which is the `FeatureEditor` component itself.

| File in `editor/feature-editor/` | Responsibility | Lines |
| --- | --- | --- |
| `presets.ts` | Presets and labels | 200 |
| `controls.tsx` | Option pills, custom values and scoped state | 200 |
| `flows.tsx` | Free Spins, Hold & Spin and sibling flows, with rule lists | 660 |
| `part-inspector.tsx` | Free Spins part and test inspectors | 600 |
| `hold-spin-inspector.tsx` | Hold & Spin part inspector | 570 |
| `mode-grid-effects.tsx` | Per-mode grid effects card | 280 |
| `wager-modes.tsx` | Wager cost control and modes panel | 500 |
| `summary.tsx` | Math identity and feature distribution | 140 |

These are existing components, so whole components move.

**Verify** The shared extraction checks, `corepack pnpm check`, and `corepack pnpm exec nx run studio:e2e -- studio-features-preview.spec.ts studio-grid-effects.spec.ts studio-wager-modes.spec.ts studio-feature-export.spec.ts`. Profile typing a custom value and switching the selected feature.

### Slice 8: Split Discovery

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** `generation/discovery.tsx` goes from 2,980 lines to about 750.

| File in `generation/discovery/` | Responsibility | Lines |
| --- | --- | --- |
| `format.ts` | Helpers and view types | 200 |
| `command-strip.tsx` | Run and playback controls | 370 |
| `pool.tsx` | Pool summary, paging and exact outcomes | 260 |
| `bucket-inspector.tsx` | Bucket inspector content | 200 |
| `seed-matrix.tsx` | Shortfalls and the seed decision matrix | 330 |
| `telemetry-card.tsx` | Telemetry card | 400 |
| `shortfall-inspector.tsx` | Shortfall card and inspector | 340 |
| `use-discovery-playback.ts` | Timeline playback state, timers and cues | 250 |

`Discovery` keeps its `memo` wrapper and props. Its playback moves into one hook with effect order intact. The existing names that Generate and the weight inspector import stay exported from the entry.

**Verify** The shared extraction checks, `corepack pnpm check`, and `corepack pnpm exec nx run studio:e2e -- studio-live-generation.spec.ts studio-generation-service.spec.ts studio-round-targets-active.spec.ts`. Profile a live progress update and a bucket selection.

### Slice 9: Split Generate

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** `generation/generate.tsx` goes from 2,406 lines to about 800, holding `GenerateWorkspace` and `Generate`.

| File in `generation/generate/` | Responsibility | Lines |
| --- | --- | --- |
| `presets.tsx` | Presets, viewport hooks and the rail switcher | 180 |
| `recovery-model.tsx` | Recovery model and shortfall breakdown | 350 |
| `rail.tsx` | Budget form and saved results | 390 |
| `run-console.tsx` | Console content and phone launch strip | 250 |
| `live-job.tsx` | `LiveJob` | 470 |

`LiveJob` keeps its polling effects and key. Live run state stays in `generation/live-run.ts` and `runs/live-state.ts`.

**Verify** The shared extraction checks, `corepack pnpm check`, and `corepack pnpm exec nx run studio:e2e -- studio-live-generation.spec.ts studio-generation-service.spec.ts studio-full-workflow.spec.ts`. Profile typing a budget and a job progress poll.

### Slice 10: Split the Analyze breakdowns

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** `analysis/breakdown-view.tsx` goes from 2,448 lines to about 250, holding `BreakdownView`.

| File in `analysis/breakdown-view/` | Responsibility | Lines |
| --- | --- | --- |
| `grouping.ts` | Grouping and formatting helpers | 300 |
| `parts.tsx` | Badges, event buttons and the payline heatmap | 220 |
| `symbols.tsx` | Symbols view | 390 |
| `features.tsx` | Features view | 320 |
| `comparison.tsx` | Natural comparison, experience and diversity | 350 |
| `event-inspector.tsx` | Event inspector | 240 |
| `inspector.tsx` | Draft layout matching and breakdown inspector | 450 |

**Verify** The shared extraction checks, `corepack pnpm check`, and `corepack pnpm exec nx run studio:e2e -- studio-analysis.spec.ts studio-sweep.spec.ts`. Profile selecting a symbol and stepping through events.

### Slice 11: Split saved games and history

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** `studio/saved-history.tsx` goes from 2,402 lines to about 100, holding `createPreviewPersistence` under its Slice 3 name.

| File in `studio/saved-history/` | Responsibility | Lines |
| --- | --- | --- |
| `helpers.ts` | Messages, storage, timestamps and retry IDs | 140 |
| `dialogs.tsx` | Rename, delete and archive dialogs | 240 |
| `saved-chooser.tsx` | Saved-game list on Welcome | 830 |
| `compare.tsx` | Revision comparison and adoption | 230 |
| `history.tsx` | History menu | 650 |
| `use-draft-saves.ts` | Save, autosave, conflict and retry logic | 400 |

`SavedHistory` is about 970 lines, so it needs the save hook as well as file moves. Keep the 750 ms autosave delay, the operation IDs reused on retry, and the order of the busy, conflict and recovery checks. A mistake here can lose work.

**Verify** The shared extraction checks, `corepack pnpm check`, and `corepack pnpm exec nx run studio:e2e -- studio-saved-history.spec.ts saved-game-lifecycle.spec.ts studio-library.spec.ts studio-visual-kit.spec.ts`. Existing tests for save conflicts, a lost response, and archiving or deleting an open game pass unchanged. Profile an edit through its autosave, and typing in the rename dialog.

### Slice 12: Split the shell

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** `studio/shell.tsx` goes from 1,847 lines to at most 750.

| File in `studio/shell/` | Responsibility | Lines |
| --- | --- | --- |
| `draft-menu.tsx` | History slot and draft menu | 360 |
| `draft-status.tsx` | Save status, unsaved-work warning and issue count | 160 |
| `phone-panels.tsx` | Phone panels button and sheet | 240 |
| `header.tsx` | Mode selector and banner art | 130 |
| `use-playtest-surface.ts` | Opening, closing and returning from Playtest | 120 |
| `use-panels.ts` | Panel, sheet and inspector host state | 200 |

Keep the single map over stages that mounts visited editors in `Activity`, the Suspense boundaries from Slice 4, the `BannerArt` memo, and the order of the focus, scroll and sticky-header effects.

**Verify** The shared extraction checks, `corepack pnpm check`, and `corepack pnpm exec nx run studio:e2e -- studio-shell.spec.ts studio-welcome.spec.ts studio-preferences.spec.ts studio-playtest.spec.ts studio-tour.spec.ts`. Profile a stage switch, opening and closing the phone panels, and a round trip to Playtest.

### Slice 13: Enforce one-way folder layers

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/462 (79026bef6a8b33891b5a1b1c0cb46e0efed22862) on Dec 19, 2026.

**Outcome** Studio's folders form no import cycle, and lint and tests fail when a change adds one or adds an unassigned folder. Behavior doesn't change.

Invert the last six imports by moving what they need down:

| Import to remove | Move |
| --- | --- |
| `preferences/index.ts` to the preferences menu | Drop the re-export. The shell imports `stage-kit/preferences-menu` |
| `games/revision-client.ts` to the host, for the `SavedDraft` type | Define `SavedDraft` in `games/revision-client.ts` |
| `optimize/fit-view.tsx` to the host, for the viewer context | Move the context, provider and hook to `stage-kit/viewer.tsx` |
| `playtest/playtest-view.tsx` to `analysis/read-run.ts` | Move `readNaturalEvidence` to `runs/natural-evidence.ts` |
| `playtest/choreography.ts` to the feature test, for `pluralizeSymbol` | Move it to `model/symbol-label.ts` |
| `export/par-sheet-visual-preview.tsx` to the theme-kit panel, for `paletteLabels` | Move it to `model/theme-kit.ts` |

The slice also covers:

- **One table:** `apps/studio/module-layers.mjs`, with a `.d.mts` file for its types, lists each folder and root module with its layer. It records the narrower allow-lists for `verifier/`, `grid-motion/`, `showcase/`, `sign-in-main.tsx` and `verify-main.tsx`. `grid-motion/` may import nothing else in Studio, and `showcase/` only `preferences/`. The ESLint config, the new test and the private-folder patterns in `verify-build.test.ts` and `auth.spec.ts` all read this table. Add the `.mjs` file to the list of files that `scripts/ci/studio-cache.test.mjs` copies, because that test runs Studio's lint in a temporary workspace.
- **ESLint:** Use the existing `no-restricted-imports` rule with no new dependency. The config generates one entry per folder. Each has a regular expression that matches relative imports of any folder the owner may not use, such as `^(?:\.\./)+(?:studio|tour)(?:/|$)`. Root modules import folders as `./studio`, so their entries match `^\./` instead. The rule covers `import type`, re-exports and CSS imports. A folder inside a top-level folder must not reuse a top-level name, because the expression can't tell them apart.
- **Combining rules:** When several flat-config entries match a file, the last `no-restricted-imports` options replace earlier ones. Generate a single entry per folder that includes its layer limits, its blocked packages and its current explanation. This replaces the three hand-written blocks for `showcase/`, `verifier/` and `grid-motion/`. Keep the separate `grid-motion/` rule against dynamic imports.
- **Tests and fixtures:** Unit tests may import any layer, since many render a stage inside the host. The table lists the support files that share this exemption: `test-setup.ts`, `auth/location-stub.ts` and `tour/test-helpers.ts`. The stricter rules for `verifier/`, `grid-motion/` and `showcase/` still cover their tests.
- **Graph check:** `src/module-layers.test.ts` reads every source outside that exemption with TypeScript's `preProcessFile`, which also finds dynamic `import()` and `import("…")` types that the lint rule misses. It ignores imports that leave `src/`, such as contract fixtures. It fails if a folder or root module isn't in the table, if a listed one no longer exists, or if an import points to the same or a higher layer. With those rules a folder cycle can't exist. Small in-memory cases prove that it rejects an upward import, a sibling import, a type-only import, a dynamic import, an upward import from a root module and an unassigned folder.
- **Contributor guidance:** Add one sentence to `AGENTS.md` that points to the table.

Import loops between files inside one folder remain. They don't affect the layers.

**Verify** `corepack pnpm check`, `node --test scripts/ci/studio-cache.test.mjs`, and `corepack pnpm exec nx run studio:e2e -- auth.spec.ts consumer-verifier.spec.ts studio-playtest.spec.ts studio-optimize-preview.spec.ts studio-par-sheet.spec.ts studio-preferences.spec.ts`. ESLint's computed config for one file in each of `showcase/`, `verifier/` and `grid-motion/` still blocks everything it blocked before, including packages. A temporary upward import in a source file fails both lint and the test.

## Considered and set aside

- **Splitting Studio into Nx projects:** Deferred, pending the owner's choice. Today the folders form one cycle, so project boundaries couldn't be drawn. Pull-request checks run every target in sequence without a remote cache, so smaller projects wouldn't be skipped. Studio's checks also aren't the bottleneck: in the CI run for #459, the workspace job took 278 seconds and the four parallel browser shards took 248 to 401. It becomes worthwhile once Slice 13 has broken the cycle, pull requests run only affected projects with a shared cache, and the workspace job is the slowest part of CI. The layer table would be the starting point.
- **Keeping a read-only 0.x reader:** It would keep most of the decoders and views that this plan removes. Stored data stays available through the API.
- **Combining Slices 1 and 2:** One pull request would mix a visible change with about 50,000 deleted lines.
- **Moving files only in Slice 13:** Every file in `studio-preview/` would move twice, once for the rename and once for the layers.
- **Renaming CSS classes, URL keys and storage keys:** It would break bookmarks and saved positions, or need a migration, with no benefit to members.
- **Bringing the in-memory sign-in overlay to 1.x:** Useful, but a new feature. Expiry works as it does today.
- **Reloading automatically when a chunk fails:** It could discard unsaved work and loop if the chunk is really missing.
- **Adding an import-cycle plugin:** The existing lint rule and TypeScript's own parser cover the layers without another dependency.

## Risks

- **Lost coverage hidden in 0.x tests:** Some 1.x behavior is tested only through `<Studio>`, mainly release updates. Slice 2 ports it first and accounts for every deleted test.
- **Links to other members' public 0.x games stop working:** The member sees the unavailable alert. This follows from full retirement. Mention it in the Slice 1 pull request.
- **Conflicts with proposed work:** [Artwork Slice 8](custom-symbol-artwork-theme-kit.md) and [Playtest Slice 4](playtest-cascade-animations.md) name files in `export/`, `verifier/` and `playtest/`. Those folders keep their names, but imports change in Slice 3. Merge them before Slice 3 or rebase them after it. Pause other Studio branches while Slice 3 is open.
- **Lazy styles in a different order:** Slice 4 compares two visit orders. Later changes are covered by keeping each stage's classes in its own stylesheet.
- **Subtle drift in large extractions:** Slices 6, 11 and 12 move hooks and effects, not only files. Separate commits, the HTML and render comparisons, and unchanged tests make a difference visible.
- **The budget fails on legitimate growth:** It leaves about 9% for JavaScript and 11% for CSS. Raise it deliberately in the pull request that needs it.
