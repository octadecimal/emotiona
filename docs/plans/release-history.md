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

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** A dependency-free TypeScript CLI running under the repository's Node version produces deterministic version and history JSON for an explicit revision (decisions 1 and 3).

- Walk full first-parent ancestry from `df01c60a851f1d7dfe1898c0db484e25236be76c` at `0.0.0` to the target SHA in integration order. Reject shallow or divergent history. Never order by PR number, timestamp or workflow completion.
- Increment once per squash or merge. Use the squash subject and real breaking footers, ignoring body bullets. For a merge, take the strongest change across newly introduced non-merge commits. A Conventional Commit breaking bang or `BREAKING CHANGE` or `BREAKING-CHANGE` footer bumps major, including before 1.0. Scoped or plain `feat` bumps minor. Everything else bumps patch, including docs, tests and CI. Reset lower components.
- Reconcile squash suffixes and merge headers against paginated GitHub merged PRs targeting `main`, keyed by integration SHA. Match #1 to `74f783d37b555cb3034e1a385a5ef70022eaad77` and #2 to `971d0faca70eb05560ce7ea3a7ea8cf3dab1d957`. Ignore integrations outside the target prefix. Link the root and verified direct commits to GitHub commits.
- Read each PR's complete original commit list in PR order, including all pages. Keep non-merge subjects for expansion. Use the landed subject for a squash summary and the merged PR title for a standard merge. Strip the redundant PR suffix. Original subjects enrich the display and never create extra bumps.
- Retry transient errors and metadata lag with bounded backoff. Fail the release with the offending SHA or PR if mapping is incomplete, duplicated or ambiguous. Prefer squash merges. Require a reviewed mapping for exceptional history such as grouping a rebased range at its final SHA before publishing. Cache only complete immutable results keyed by repository, integration SHA and generator format. A cold run must reproduce the mapping.

**Verify** Test a fixture repository with ties, out-of-order numbers, multiple commits, scoped features, breaking footers, squash bullets, direct commits, rebases, pagination and missing metadata. Compare repeated runs and all 49 historical mappings through `c86955d`. Assert #1 → 0.0.1, #2 → 0.0.2, #9 → 0.0.6, #8 → 0.1.0, #49 → 0.18.1 and #48 → 0.19.0. Confirm #46 has two original commits and #38 has thirteen.

### Slice 2: Generate previews and stamp release archives

- **Status:** in progress
- **Depends on:** Slice 1
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Every PR receives a provisional history and every merged revision derives its final version using Slice 1's generator.

- Run generation in `check` with full history and read-only contents and pull-request access, including docs-only PRs. For a test merge, identify the provisional entry using the event PR number and pinned head. Show its predicted version and changes in the job summary. Treat external text as data and escape summary markup. Retain existing docs-only skips.
- On every main push regenerate through the exact event SHA. Backfill all history on first use. During cutover, replay a newer tip, check that the earlier SHA-to-version prefix is unchanged, and reconcile every intervening PR. A superseded or failed run leaves no state that later builds need. No reservation, shared version file, bot push, tag or freeze is required.
- Pass the exact run's generated history to the separate release job as a SHA-bound artifact. Verify the target SHA before the uncached build. Keep release.txt, public health and activation output SHA-based. Leave engine, replay and package versions alone.
- Before stamping, compute `runtimeDigest` as SHA-256 over a sorted manifest of relative paths and content hashes of the shipped API executable and browser files. Exclude private Vite bookkeeping, release history, stamps, archive timestamps and deployment IDs. Keep revision, time and runner paths out of compiled outputs. Pin build inputs and check reproducibility across clean builds. A title or path filter can miss a CI change that alters the shipped app (decision 4).
- Embed the snapshot after hashing in the signed-in HTML as safely escaped inert JSON. Read the version and digest from that snapshot in Studio. Package the same data under `web/.vite/`, which the static server already blocks. Do not inject history into hashed JS or CSS. Verify the packaged digest by removing only the designated stamp before recomputing it.
- Label PR builds as previews and local builds as development. Disable update polling for both. Preserve main-only production archive publication and both existing supersession checks.

**Verify** Race two previews on one base, merge in reverse order and finish builds out of order. Prove distinct final versions, a stable prefix and no omissions after a skipped deploy or a merge during backfill. Verify docs-only summaries, an uncached rebuild and extracted archive agreement. Reject missing, stale or mismatched release metadata.

Compare independent builds with different SHAs and only documentation, workflow or test changes. Versions must differ while runtime digests match. A real change to a served asset, Studio code or API binary must change the digest even under a docs or CI title. Test HTML-sensitive commit text as inert data.

### Slice 3: Serve only verified updates

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** A signed-in tab can tell which release has passed activation without extending its idle session.

- Serve `GET /api/changelog` as same-origin JSON with `Cache-Control: private, no-store` and `Vary: Cookie`. Require a valid, unexpired session without advancing its idle timestamp. Return 401 on expiry. Keep sign-in assets and public health unchanged.
- Validate the private packaged snapshot against the process release SHA. Under the activation lock, atomically publish a readiness marker outside the web tree for the exact release ID only after health and signed-out page hash checks succeed. Verify the process, current release directory, history head and marker agree before responding. Return a retryable 503 during a mismatch. Never serve the SPA fallback as history.
- Handle repeat activation, failed marker publication and rollback through the existing verification path. Restore readiness for the verified previous release. Older releases without support make no update offer. Document installing the updated activation helper before enabling the feature on the VPS. Keep hashed assets immutable and ensure HTML revalidation and proxy cache bypass for the feed.

**Verify** Use local API and shell fixtures for idle expiry, 401, cache headers, missing markers, a symlink switch before restart, verification failure, repeated activation and rollback. Confirm the feed stays unavailable until activation succeeds and the existing health response and sign-in hash still match.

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
