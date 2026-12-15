# Studio saved games

**Status:** proposed

The owner asked to pick up work after closing Studio and to open other members' public games. No slice is authorized.

[Planning index](../plans.md) · [Studio](solar-ridge.md) · [Accounts](hosting.md) · [Payout editing](visual-configuration.md) · [Symbols](symbol-model.md)

**Goal** Start a game on a laptop, edit a target, close the tab and resume on a phone with the same draft, runs and edits. Let another member study a public result without exposing the owner's unfinished work.

## Why

Today [Studio](../../apps/studio/src/studio.tsx) starts a memory router on Welcome. [Workspace](../../apps/studio/src/workspace.tsx) owns the run list and selection, and [Targets](../../apps/studio/src/targets/targets-sheet.tsx) holds field text that may never form a valid run spec. Reloading loses all three. A [replay file](solar-ridge.md#slice-6-check-export-and-replay) recovers one calculation. The [account database](hosting.md#slice-5-accounts-and-sign-in) already identifies the member across devices.

For personal games this plan revises the lifetime in Studio decisions 6 and 7 and the replacement rules in `solar-ridge/10`. It extends the game-scoped drafts in `visual-configuration/3` and the in-memory model drafts in [symbol compatibility](symbol-model.md#compatibility-and-scope). Calculation endpoints stay stateless. Samples, tours and temporary files keep their existing lifetimes. The historical decisions and slices being built stay intact.

## Decisions

1. Save personal work to the signed-in account so it can be restored on reload, after closing a tab or on another device. Include pending edits, completed runs, swaps and selection. Protect newer saves from stale tabs. Confirmed 2026-12-14.
2. Keep every personal game, with one open at a time and independent drafts and runs. Show a few recent games and let Open game find the rest. Confirmed 2026-12-14.
3. Each game has an owner. New games default to public. The owner can make a game private. Confirmed 2026-12-14.
4. Other signed-in members can view the owner and completed runs of a public game, including settings, results and swaps. Drafts stay private. Members can experiment in a separate copy. Confirmed 2026-12-14.
5. When saves conflict, pause and offer a private copy of the local version or a confirmed discard and reload of the latest. Never overwrite the newer game. Confirmed 2026-12-14.
6. Use Welcome R2. Reload reopens that game. A fresh visit or sign-in starts on Welcome with the three most recently opened games. Approved 2026-12-14.
7. Disabling an account prevents owner sign-in. Other signed-in members can still view and copy its public completed runs. Private games and drafts stay private. Confirmed 2026-12-14.

## Proposed design

Use the same-origin Axum service, the account database and the existing Rust replay calculations. A game has one owner and separate revisions for content and visibility. A member's recent list is a separate record of successful opens. Opening another game on the phone must never retarget a laptop's pending save.

| Record | Durable state | Who can read it |
| --- | --- | --- |
| Game | Stable lowercase UUIDv4, owner account ID, title, visibility, content and visibility revisions, creation and save times | Owner. Other signed-in members get only public identity and completed-run metadata after the first completed run |
| Working state | Drafts by model, active model, Targets or run view, selected run ID when present | Owner only |
| Run | Stable ID and order within the game, origin, optional same-game source ID, immutable generation inputs and versions, ordered swaps, verification evidence | Owner and authorized public readers |
| Recent game | Member, game, last successful open and that member's reading position in a public game | That member, while still authorized |

Keep membership, titles and run IDs outside math identity. Names can repeat. Treat results as reproducible data. Store a compact record per run and fetch summaries in pages. Rebuild the selected run or a requested comparison on demand. A draft change should never upload past runs or cause a simulation of the whole history.

## Slices

### Slice 1: Store owned games and guard revisions

- **Status:** in progress
- **Depends on:** hosting/5, solar-ridge/6
- **Merge:** after testing

Picked for a build by the user on 2026-12-14.

**Outcome** The Rust service can create, find and reopen games for the signed-in member. Every write is conditional from the first save (decisions 1–5 and 7).

- Add indexed game, working state, run and recent records in `accounts.sqlite3` under `EMOTIONA_DATA_DIR`. Use foreign keys and an additive, transactionally versioned workspace schema. Keep the existing account `user_version` compatible with the previous binary, which [rejects newer versions](../../crates/emotiona-api/src/auth/store.rs). Refuse unknown workspace formats safely. Keep calculations and serialization outside the auth connection's critical section.
- Put bounded, versioned JSON operations under `/api/games`. Use the existing [session and origin guard](../../crates/emotiona-api/src/auth/http.rs), private no-store responses and strict decoders. Derive the owner from the session. Bind requests to the opening account with a server-checked context so a cookie change in another tab cannot create or copy work into a different account. Never grant root implicit access to private work.
- The server issues fresh lowercase UUIDv4 game IDs for creation and copies. Reject any supplied destination ID before lookup. A matching replay ID confers no ownership. Use an account-scoped operation ID for idempotency. Return the original result for an identical authorized retry after a lost acknowledgement. Reject reuse for different content. A delayed retry cannot roll back a later revision.
- Check the live session, ownership, affected IDs and expected content revision in the transaction that commits an edit and increments that revision. Return 409 on a stale edit. Content writes cannot change visibility. Check the visibility revision separately for owner privacy changes. Making a game private works even with conflicting content. Making it public also requires confirmation against the current content revision, so unseen runs cannot be published.
- Require the expected audience on writes that expose a run or change publicly visible results. If visibility changed, hold the write and show the current audience before retrying. Draft-only edits can continue across a visibility change. Never auto-retry a widening of access.
- Separate owner reads from a public response built from an explicit allowlist. Search by title or owner and page with a stable tie-breaker. Omit private games and games without completed runs from other members' results. Return the same missing response for hidden and absent IDs. Recheck access for details, individual runs, copies and recents. A public view must reveal no draft text, draft status, selection, private timestamp or draft revision.
- Apply decision 7 to discovery, links, open readers and copies. Check the reader's own active session. Disabling an owner blocks their writes and preserves all records and visibility choices. Re-enabling restores access to their work.
- Visitors may see the last change to publicly visible runs and their own last-opened time. Use only public changes for shared ordering, cursors and revision tokens. A draft save must leave the public response and page order unchanged.
- Record opens separately from saves. Filter before limiting recents. A read or a visitor's selection cannot invalidate the owner's edits. Define request, response and storage bounds with boundary fixtures. Reject oversized writes atomically and visibly. Never evict an older game or run to fit a new one.

**Verify** Use a populated accounts database. Upgrade twice, save, restart, run the previous binary against it, then reopen with the new binary and verify accounts, sessions and games. Test two writers at one revision, retry after a lost response, same-title games, switched credentials, revoked sessions, unauthorized IDs, signed-out access, origin failures and rollback on storage errors. Race public reads against a privacy change and verify new requests lose access. Verify client-supplied destination IDs fail identically for known private and unknown IDs. Disable and re-enable the owner, then the reader. Test public access and private isolation in both cases. Compare public pages before and after a draft-only save.

### Slice 2: Restore verified runs and make independent copies

- **Status:** in progress
- **Depends on:** Slice 1
- **Merge:** after testing

Picked for a build by the user on 2026-12-14.

**Outcome** A saved v1 game can reproduce every completed run, including diagnostics, variants and edited pools. A member can copy a public result without inheriting private state (decisions 1, 4 and 5).

- Reuse the validation, generation and verification behind [export and replay](../../crates/emotiona-api/src/bundle.rs). On run creation validate the submitted spec in Rust, derive the summary and keep the engine and schema versions, fingerprint, kind, checks and a digest of the exact edited sampling order. Reject an invalid source link or duplicate run ID. Commit a new run and its selection together.
- Keep the original spec immutable. Replace the ordered swap list on the same run for edit or undo. Validate each step against current membership, preserve the shuffled slot and refresh the evidence atomically. On read recompute the original trace and edited order and verify the evidence before use. Keep Playback pre-swap. Preserve the v1 file format, exact ordered-ID checks on imports, size limits and fingerprints.
- Use existing blocking workers, run permits, busy responses and drain controls. Validate the authorized revision again after expensive work. Page run summaries and hydrate individual results against the same content revision for owners or public snapshot for visitors. A mismatched or unsupported run remains stored and visibly unavailable. Allow other records to open without silently replacing or dropping it.
- A visitor can **Copy run** into a new game they own, seeded with the chosen verified run, its swaps and submitted settings. Use the normal New game visibility choice with Public preselected. Give the game and run fresh IDs, omit external source links and leave the original alone. Check access again at commit. Explain that making the original private cannot recall copies already made.
- A conflict copy is different. Preserve the owner's entire local version, including draft, selection, history, source links, swaps and unsent changes, under a fresh private game ID. Pin the original base with immutable run references or versioned records so lazy loading cannot substitute the newer edits. Stage bounded changes, remap references consistently and publish the copy only when complete. A failed retry leaves the local version available and creates no second copy.

**Verify** Round-trip a pool, a diagnostic, a variant and a same-game replay across restart. Check the tight run's 5,442 missing seeds, swap 48,293 ↔ 138,402, compare order and fingerprint, undo and export again. Test tampered evidence, invalid swaps, stale pagination, busy retry and a large history with only one run regenerated. Check both copy paths, including an unfetched run changed on the other device, a failed copy retry and access withdrawn during a copy.

### Slice 3: Autosave drafts and recover interrupted work

- **Status:** in progress
- **Depends on:** Slice 2, visual-configuration/3
- **Merge:** after testing

Picked for a build by the user on 2026-12-14.

**Outcome** Studio has a tested client and save controller for owned games, ready to connect to Welcome. The controller can recover from stale, expired and interrupted requests without assigning work to another account (decisions 1, 2 and 5).

- Decode every response before use. Bind the controller to an authenticated account, game and unique open attempt. Never save a default state while loading. Only a successful create or validated restore enables writes. Keep the previous view on a failed switch. Offer Retry and a way back to Welcome. Distinguish failure from an empty library, and block destructive fallback on corrupt or newer drafts.
- Preserve bounded raw Targets fields, including empty or temporarily invalid numbers, quota mode and counts, precise payout edits and untouched thresholds. Store unfinished editor changes separately with the opening values for Cancel. Apply updates the pending Targets settings. Discard restores the submitted or initial baseline. Recompute validation and previews on restore. Saving a draft never makes it eligible to generate.
- Send only changes to supported records. Preserve unfamiliar models, run links, selection and drafts on the server. A client that cannot safely edit a record leaves it read-only. For a recovery copy, carry untouched records forward on the server or refuse the copy without changing either version. Never replace a whole game from a partial client view.
- Coalesce typing with a short debounce and a maximum wait during continued input. Flush on blur, slider release, Apply, Discard and navigation. Queue completed runs, variant links, swaps, undo and selection immediately in order. Use one in-flight mutation per game. Coalesce only superseded draft values. Acknowledge only the submitted changes and keep newer ones dirty. Ignore completions from an earlier open, including A → B → A.
- Announce **Saving**, **Saved** and **Not saved** with Retry. Only confirmed writes survive a closed tab reliably. Attempt a bounded flush on hide, warn on exit while dirty where supported and never rely on unload for correctness. Before a deliberate switch, Welcome or sign-out, finish saving or offer staying and retrying or explicit discard. A failed save must leave the work available in the open tab.
- On a content conflict (409), stop the edit queue. Offer **Save as private copy** or **Reload latest** with explicit confirmation of lost local edits. Keep the local version until the choice succeeds. Never rebase a queued save onto an unseen revision. On transient failures honor retry guidance and reuse the operation ID. Handle stale visibility separately. Refresh the audience, keep local edits and ask the owner to review the new state before retrying a sharing action. A visibility change alone never forces the owner to copy or discard work.
- On session expiry stop requests and hide personal state. For dirty work, hold it only in the locked tab during reauthentication. Resume only after verifying the same account and revision. A different account, completed sign-out or abandoned recovery clears state and pending work. Keep the current sign-in redirect for clean sessions. Never persist raw drafts or credentials on a shared device.

**Verify** Use strict TypeScript and Vitest with controlled clocks and delayed responses. Cover invalid draft round-trips, Apply and Cancel, dirty edits during a save, out-of-order replies, duplicate delivery, session change in a second tab, offline retry, a failed load with zero writes and both conflict choices. Check that slider movement cannot flood the service and selecting a run never replaces an unfinished draft. Simulate a v1-only client saving beside an unknown draft and run. Race a draft save with Make private and a pending run with Make public. Verify the draft survives and an unexpected audience never receives the run.

### Slice 4: Open, resume and share games from Welcome

- **Status:** in progress
- **Depends on:** Slice 3, solar-ridge/9, hosting/6
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

Mockup: [Welcome R2, Open game and New game](mockups/saved-games/4.html)

**Outcome** Connect Studio to saved games and replace the personal discard flow with the approved return and sharing experience (decisions 1–7).

**Changes for members** Reload reopens the game. Returning to Studio starts on Welcome with up to three recent games. New games are public to signed-in members by default. You can choose Private before creating one or change visibility later. Only completed runs are shared. Your draft stays yours.

- Use the game UUID in a reloadable Studio route. A fresh visit to the root or ordinary sign-in opens Welcome. Respect a deliberate, authorized game link. On reload recheck access and restore the saved Targets draft or selected run, paused. With no runs open Targets. Keep the selected run available behind pending edits. Never resume an in-flight generation, search, animation or open dialog automatically. A manually picked comparison baseline is temporary. On returning to Compare use the variant's same-game source when available, otherwise ask for a baseline, following `solar-ridge/8`.
- Show each member's three most recently opened accessible games across devices. A successful open moves a game to the top. Display owner, visibility, last opened time and relevant run or draft detail. For visitors show **View only** and only public details. Enable one-click resume. Show **Open game** with searchable **My games** and **Public games** for other members' work. Distinguish duplicate names with owner, dates and a short identifier when needed. For first use retain the existing introduction, creation, public browsing, labeled sample and replay actions. Omit an empty recent list. Preserve **Take the guided tour** on first-use and returning Welcome per the [product specification](../solar-ridge/product.md). R2 illustrates the saved-game controls and omits the tour entry planned in `solar-ridge/9`.
- Explain the audience before creation. Save visibility with the game in one operation. The owner can change it from the game header with visible pending, success and failure states. Making a game public exposes all completed runs and subsequent saved runs, including diagnostics. Explain this before switching. Never show a failed privacy change as successful. Only the owner gets authoring, import-to-game or visibility controls. On a stale sharing request show the actual visibility and let the owner retry after review. Keep Make private available during a content conflict.
- For a public reader open the last run they viewed, otherwise the latest completed run. Allow inspection, playback and **Copy run**. Show whose game this is. On lost access clear that view and its recent entry, including on focus revalidation. Suppress late responses. Keep public viewing separate from the owner's selected run, drafts, edit queue and comparisons.
- Connect [Studio](../../apps/studio/src/studio.tsx), [AuthGate](../../apps/studio/src/auth/gate.tsx), Workspace and Targets to Slice 3. Keep the editor's reopening baseline and resume interrupted editor work explicitly. Replace the reset warnings on Welcome, creation and personal exits. Keep truthful unsaved warnings for failures and temporary work. Preserve keyboard focus, screen-reader status and narrow layouts.
- If symbol authoring is available before Slice 5, label it **Session only** before editing and qualify the autosave message on Welcome and in the workspace. Exclude these temporary changes from persistence, sharing and Saved status. Warn before losing them. Verify both arrival orders with the symbol integration.
- Solar Ridge, the Midnight Valley tour, fixture previews, Welcome file opens and foreign replays get no game writer and no recent entry. Returning in the same tab restores the previous workspace intact. Reload drops the temporary context. From a sample, tour or foreign replay over a saved game, reload that game's last acknowledged state after checking access. From Welcome, including a standalone sample or file, return to Welcome. Keep fixture previews on their isolated routes. Keep the tour's export reminder scoped to the sample. A verified same-ID replay deliberately opened from the owner's game appends a fresh run there. Explain that it will join that game's history and audience before adding it. Reject mismatches and ignore canceled work.

**Verify** Run Playwright on desktop and phone with two accounts and two browser contexts for the owner. Create public and private games, edit without generating, generate twice, swap, select an older run, reload, close and reopen, then sign in elsewhere. Check exact drafts, order, active selection, edited run membership, comparison defaults and draft-only games. Open four games and find the oldest through search. Verify no draft data reaches the visitor over the network. Copy a run, change privacy and check search, recents, a direct link and the open reader. Exercise account switch, save and restore failures, both conflict exits, all replay paths, tour launch from both Welcome states, return and reload during each temporary context. Assert zero personal writes during temporary use.

### Slice 5: Save symbol drafts and mixed histories

- **Status:** in progress
- **Depends on:** Slice 4, symbol-model/11, symbol-model/12, symbol-model/13
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** The same ownership, resume, privacy and conflict rules apply to fixed and symbol games (decisions 1–7).

**Changes for members** Each model keeps its own unfinished settings. Returning to a game restores the selected model and run. Old fixed-payout runs still open alongside symbol runs.

- Dispatch by explicit model, draft, bundle and engine versions. Preserve active and dormant symbol settings, IDs, grid, paylines, awards, presentation, exact numeric encodings and invalid field text. Preserve the submitted fit basis, estimation provenance, algorithm revisions, variant links and ordered edits required by the [v2 replay contract](symbol-model.md#slice-11-export-and-verify-versioned-symbol-runs).
- Use v2 validation, work and payload limits and its own fingerprint domain. Restore and copy without fitting again from mutable templates or rerunning search. Keep v1 fixtures and import semantics intact. Never infer a model from thresholds. An older client must not drop unknown records through a save or copy.
- Replace Slice 4's session-only warning only when the client and service both support saving that model. Verify the upgrade leaves existing fixed games and drafts unchanged.

**Verify** Restore a mixed history across accounts and devices. Alternate drafts with invalid edits and dormant rules. Check a v2 variant, swap, undo, replay, copy, comparison, privacy change and conflict. Verify an unsupported version survives opening and editing another supported run. Reproduce the three v1 reference vectors unchanged.

## Considered and set aside

- Browser storage alone cannot restore a game on a second device. Keeping an offline copy of every private draft also adds a shared-device privacy problem.
- Saving the entire React workspace as one document would repeatedly transfer large traces and tie saved data to UI internals. The [symbol study](../symbol-model/calculation-limits.md) measured a million bytes for one 500,000-draw trace alone.
- A separate sync service or live collaborative editor adds another access boundary. Owner-only writes with revision checks cover the agreed sharing model.

## Delivery and risks

- The first two slices own Rust storage and the game API. Slice 3 owns the typed client and recovery logic. Slice 4 integrates the UI after the tour, comparison, edited search and account changes settle. Slice 5 joins the symbol work. Recheck the live interfaces before each integration. No change here authorizes a build, deployment or public traffic.
- Exercise database recovery with synthetic work. Extend the restore checks described in [hosting backups](hosting.md#slice-7-back-up-the-accounts-database) to include ownership, visibility, drafts and replay evidence when those backups are implemented. Autosave cannot protect against loss of the server database.
- A disconnected device may lose unacknowledged work if the tab closes. Make this boundary visible. Full offline editing, automatic merging, deletion, ownership transfer and anonymous sharing are outside this plan.
