# Release versions and Studio changelog

**Status:** proposed

Proposed on 2026-12-14. The owner approved the compact expandable design. No slice is authorized.

[Planning index](../plans.md) · [Hosting and deployment](hosting.md) · [Emotiona Studio](solar-ridge.md)

**Goal** Members can see which version they are running, inspect every merged PR and refresh safely when an update is ready. Contributors get automatic versioning without editing a shared counter or changelog.

## Why

Folkstead derives versions from first-parent Git history in CI. It stamps the web build, bundles its history for the account menu and polls a live JSON copy every three minutes. Its update can be dismissed with Escape. A squash gives it a single subject even when the original PR had many commits. Emotiona needs mandatory refresh, compact rows and the original subjects.

At `c86955d`, GitHub's 49 merged PRs to `main` matched all 49 first-parent changes after initialization, one per SHA. PRs #1 and #2 have no PR suffix. The order includes #9, #8, #7, #6, and ends with #50, #46, #49, #48. Running Folkstead's calculator with Emotiona's root gave `0.19.0`. These are reproducible checkpoints, never a cutoff for future builds.

Emotiona's [CI](../../.github/workflows/ci.yml) checks full history, skips expensive jobs on docs-only PRs, and packages an uncached build from a separate checkout. A successful archive can remain undeployed. Deployment is opt-in and skips superseded revisions. The VPS switches `current` before restarting and verifying the service. Studio currently holds games in memory, so a reload can lose work.

## Decisions

1. Start at `0.0.0`, backfill merged PRs and bump versions automatically in CI as in Folkstead. Open history from the running version. Confirmed 2026-12-14.
2. Show changes in a non-dismissible update dialog with a refresh button. During play, show a notice until safe exit or confirmed autosave recovery. Confirmed 2026-12-14.
3. Use the compact expandable rows in R2 for both dialogs. Keep one version per PR and retrieve the original commit subjects for multi-commit details, including squash merges. Confirmed 2026-12-14.
4. Keep a unique version for every merged PR. Require a refresh only when the running client or server changes. Documentation, CI and test changes that leave the shipped app unchanged must never interrupt a session. Confirmed 2026-12-14.

## Slices

Slices 1, 3 and 4 can start together using fixtures. Slice 1 owns derivation and the shared fixture, Slice 2 owns CI, packaging and Vite stamping, Slice 3 owns serving and activation, Slice 4 owns the header and shared list, and Slice 5 connects the live update flow.

Use the same newest-first history in the bundled and live views. Each entry contains the full integration SHA, numeric dotted version, commit calendar date, summary, optional PR number and ordered original commit subjects. The first entry identifies the build. The snapshot also carries one `runtimeDigest` for the packaged build. Historical entries need no rebuilt binaries. Use plain text throughout. Derive links from validated identifiers and Emotiona's repository URL. Never ship commit bodies, emails or PR descriptions.

### Slice 1: Derive and audit release history

- **Status:** merged in #59
- **Merge:** on green

The [release history CLI](../../scripts/release/HISTORY.md) derives one version per integration from a full Git checkout and GitHub's merged PRs. Its [shared snapshot](../../scripts/release/fixtures/release-history.json) covers the root through #48 at 0.19.0.

Rules:

- Walk first parents from `df01c60` at 0.0.0 to the exact requested SHA. Breaking changes bump major even before 1.0, features bump minor and all other changes bump patch. Use the landed squash message or the strongest new non-merge commit in a merge.
- Match merged PRs to integration SHAs on `main`. Prefer squash merges. Stop for missing or ambiguous metadata and review exceptional direct commits or rebase ranges before publishing.
- Read `entries` newest first. The first SHA identifies the build. Original non-merge subjects stay in PR order for display only. Omit `pr` for commit links. Packaging supplies the snapshot's `runtimeDigest`.

### Slice 2: Generate previews and stamp release archives

- **Status:** merged in #73
- **Depends on:** Slice 1
- **Merge:** on green

CI predicts each PR's version, including docs-only changes, and regenerates history for every push to main. The [release scripts](../../scripts/release/README.md) compare independent builds and verify the stamped archive after extraction.

Rules:

- Generate from the full event SHA and pin the PR head for previews. Pass the check job's exact history artifact ID to the release job and verify its head before building. Only main pushes publish production archives.
- Hash a sorted manifest of relative paths and SHA-256 content hashes for the API executable and unstamped browser files. Exclude private Vite files and release metadata. Keep build paths, timestamps and revision IDs out of runtime bytes.
- Embed the same newest-first snapshot with `runtimeDigest` in the signed-in index's inert `emotiona-release-history` script and `web/.vite/release-history.json`. Leave the public sign-in page untouched. Only `data-build-kind="release"` enables update checks. Previews and unstamped development builds never poll.

### Slice 3: Serve only verified updates

- **Status:** merged in #62
- **Merge:** on green

Signed-in tabs can read the verified release history without extending their session. The [activation helper](../../deploy/vps/README.md#before-enabling-release-updates) publishes readiness after checking health and the signed-out page, including on repeat activation and rollback.

Rules:

- Fetch `GET /api/changelog` from the Studio origin. It returns the newest-first packaged snapshot, 401 for a missing or expired session, or 503 with `Retry-After` when unavailable. Polling never advances the idle timer.
- The head SHA in `web/.vite/release-history.json` must match `EMOTIONA_RELEASE`. The startup release directory, `current` and the exact `<sha>-<artifact id>` in `/opt/emotiona/ready-release` must agree. Never offer an update from public health alone.
- Install the updated helper before enabling updates. Under the activation lock, clear readiness before switching or rechecking and publish it atomically only after verification. Bypass proxy caching for the feed and preserve `Cache-Control: private, no-store` and `Vary: Cookie`.

### Slice 4: Browse compact release history

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

Mockup: [Compact expandable changelog R2](mockups/release-history/4.html)

**Outcome** Studio has one reusable release list and a dismissible history dialog (decisions 1 and 3).

**Changes for members** Select the visible version beside the signed-in account controls on Welcome or in the workspace. Read the running build's bundled history even after the server advances. Expand a multi-commit release to see its original changes.

- Integrate with the current header, including the account navigation being changed by #53. Group by date, newest first. Keep version, summary, expandable commit count and PR link on one line when space permits. Strip conventional prefixes for display. Use compact spacing and wrap full text on phones.
- Start multi-commit rows collapsed. Expand independently in place with keyboard-accessible disclosure controls. Keep the PR link separate. Single commits need no count or disclosure. The mockup opens one row to illustrate the expanded state.
- Use Studio's Radix dialog patterns, a labelled scroll region, visible focus, close control, Escape and focus return. Keep the build's own history available without fetching an old chunk from a replaced deployment.

**Verify** Exercise single, two-commit and thirteen-commit rows, repeated dates, long subjects, commit links, keyboard navigation, zoom and phone widths. Change the server build while the tab stays open and confirm the historical view still matches the running version.

### Slice 5: Require refresh when work is safe

- **Status:** in progress
- **Depends on:** Slice 2, Slice 3, Slice 4
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Integrate the stamped build, activated feed and compact list into a single update flow (decisions 2 and 3).

**Changes for members** A newer release with the same runtime stays silent. A changed runtime shows every new version since the loaded build, newest first, in one update. A game that could be lost gets a notice until it is safe to refresh. The required dialog has one persistent **Refresh Emotiona** button.

- Check on signed-in startup, focus, visibility return, page restoration, reconnect and every three visible minutes. Deduplicate, time out and cancel stale requests. Validate JSON, unique entries, numeric version order and the loaded SHA/version anchor. Ignore invalid or unrelated histories. Retry outages without losing work. Respect session expiry without triggering an automatic page reload from a background poll.
- Require both a newer activated version and a different valid runtime digest (decision 4). Compare directly to the running tab, even if several deployments were skipped. For equal digests, suppress both the notice and dialog. Keep the running label and history accurate until natural navigation loads the newer build.
- Show only the prefix newer than the loaded entry, including PRs never deployed separately. Update the open list if a newer release arrives. Withdraw obsolete offers on confirmed rollback or a return to the loaded runtime. Never prompt a downgrade.
- Defer across active games, unsaved forms, conflicting or failed saves, pending work and other dialogs. Follow existing safe-exit and export flows. Until the saved-games work proposed in #54 can confirm restoration of the exact current revision, drafts, runs and selection, wait for safe exit. A replay export alone cannot establish full recovery. Recheck safety before navigation.
- Use a named Radix alert dialog with trapped focus, an announced update, accessible disclosures and a scrollable list above the fixed action. Prevent Escape and backdrop dismissal. No close affordance or automatic reload.
- On click recheck the activated target. If it changes, update the list before another confirmation. Request fresh HTML for the current URL with a one-time cache-busting parameter, preserving existing query, fragment and saved-game recovery information. Remove the temporary parameter on startup. Verify the loaded stamp meets the target. On stale HTML or an interrupted check show a clear retry state, never a reload loop.

**Verify** Run packaged builds against isolated data. From 0.17.0 to 0.18.1 show exactly 0.18.1, 0.18.0 and 0.17.1 because #46 changed Studio, even though #49 only added a benchmark under docs. From 0.18.0 to 0.18.1 alone show nothing. Also test multiple metadata-only deploys, a skipped runtime deploy followed by docs, a runtime revert and server-only changes. Cover 0.9 versus 0.10, an update during play, safe exit, confirmed recovery, another deployment while open, expiry, offline recovery, stale HTML, rollback and successful one-click refresh. Exercise keyboard and phone flows, including disclosure without dismissal.

## Delivery checks

For each future slice, run the pinned plan checker and the applicable workspace checks in the [contributor instructions](../../AGENTS.md). Include `corepack pnpm check`, focused Playwright journeys, release smoke and deployment shell tests as applicable. Verify the UI and API in an isolated demo before PR checks. Record the tested revision and current green head. Deployment, release tags and repository setting changes are outside this plan.
