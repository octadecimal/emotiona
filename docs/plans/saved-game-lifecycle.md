# Saved-game lifecycle management

**Status:** active

Proposed on Dec 18, 2026 to give Studio members full lifecycle control over saved games—search, rename, duplicate, soft-archive/restore, and permanent delete with lease-safe storage quota reclamation—across both Studio 1.x and legacy Studio 0.x. Slices 1 to 3 merged that day.

Reopened on Dec 19, 2026 to propose Slice 4, making a saved game public or private from Studio 1.x. The owner approved building it the same day.

[Planning index](../plans.md) · [Studio saved games](saved-games.md) · [Studio revisions and experiments](studio-experiments.md) · [Retire Studio 0.x](retire-studio-0x.md)

**Goal** Let signed-in members search, filter (active vs. archived), rename, duplicate, archive/restore, and permanently delete their saved games from both Studio 1.x (Welcome and the Draft popover) and Studio 0.x (Open game browser and Game settings), with strict ownership checks, automatic revocation of public/shared-revision access on archive or delete, and lease-safe reclamation of generation-job and export-package storage quota on permanent delete. Slice 4 proposes adding public and private control in Studio 1.x.

## Why

1. **No way to clean up or organize saved work:** [Studio saved games](saved-games.md) explicitly left deletion out of scope, even though each account is capped at `4,096` games and `64 MiB` of retained generation-job/export storage (`512 MiB` installation-wide), and Studio encourages forking revisions and experiments.
2. **Studio 1.x Welcome has no search or management:** [SavedChooser](../../apps/studio/src/studio-preview/saved-history.tsx) renders saved games inside a plain `<select>` dropdown with no search, timestamps, archive separation, rename, duplicate, or delete controls, and the in-draft `SavedHistory` popover offers no rename, duplicate, archive, or delete for the open game.
3. **Permanent deletion and quota reclamation span multiple tables and active leases:** Deleting a game must satisfy SQLite foreign keys and check constraints (including `workspace_working`'s `CHECK (view = 'targets' OR selected_run_id IS NOT NULL)` and `workspace_named_revisions.parent_id`), associate draft/optimizer/revision `generation_jobs` with their game so bookmarks and queued/running jobs can be reclaimed, revoke released `export_packages` and their `artifact_reservations`, preserve any job or export currently protected by an active read/reservation lease, and avoid polluting or evicting other games' `generation_expired_history` rows.

## Decisions

1. **Best judgment on design details without a multi-turn brainstorm:** Proceed directly to a tight Upshot plan using the established Studio 1.x and 0.x design systems, asking the owner only if genuinely blocked. (Owner directive, Dec 18, 2026)
2. **Cleanest design without backwards-compatibility shims:** Prefer clean schema, protocol, and UI semantics rather than preserving legacy wire shims or rollback-only complexity. (Owner directive, Dec 18, 2026)
3. **Claude Opus (`claude-opus-5-5`) for independent reviews and `on green` merge policy:** Review the plan draft and slices with `claude-opus-5-5`, and merge the plan and slices on green. (Owner directive, Dec 18, 2026)
4. **Archived games hidden from owner `recent()` while preserving restore history:** Archiving deletes non-owner `workspace_recent` rows while keeping the owner's row, and `recent()` filters `g.archived_at IS NULL` so archived games are hidden from both non-owner and owner recent lists and reappear for the owner upon restore. (Promoted from Slice 1, PR #320, Dec 18, 2026)
5. **Sharing is a single step:** **Share revision** on a private game makes the game public and shares the revision after one confirmation. There is no separate control to make a game public. (Owner, Dec 19, 2026)
6. **Build Slice 4 and merge it on green:** It joins the [Studio 0.x retirement](retire-studio-0x.md) build after that plan's Slice 11. (Owner, Dec 19, 2026)

## Proposed design

### Schema and storage invariants

- **Soft-archive column and indexes (`workspace_games`):** Add `archived_at INTEGER` (`NULL` = active, Unix timestamp = archived) via an idempotent migration in `crates/emotiona-api/src/games/schema.rs` (checking `pragma_table_info('workspace_games')`). Add partial indexes `workspace_games_owner_active(owner_id, saved_at DESC, id DESC) WHERE archived_at IS NULL` and `workspace_games_owner_archived(owner_id, archived_at DESC, id DESC) WHERE archived_at IS NOT NULL`, and rebuild `workspace_games_public` as `ON workspace_games(public_changed_at DESC, id DESC) WHERE visibility = 'public' AND public_changed_at IS NOT NULL AND archived_at IS NULL`.
- **Lifecycle idempotency table (`workspace_lifecycle_operations`):** Add:
  ```sql
  CREATE TABLE IF NOT EXISTS workspace_lifecycle_operations (
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      operation_id TEXT NOT NULL,
      digest BLOB NOT NULL,
      game_id TEXT NOT NULL,
      receipt TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, operation_id)
  ) STRICT;
  ```
  Because `game_id` has no foreign key to `workspace_games`, one table stores exact JSON receipts for all four lifecycle writes (`renameGame`, `setArchived`, `duplicateGame`, `deleteGame`) so retries with the same `operationId` and payload return byte-identical receipts even after `deleteGame` removes the game row. Cross-check `operationId` against both `workspace_operations` and `workspace_lifecycle_operations` so reusing an ID across different payloads always returns `409 operation_id_reused`. For `renameGame`, `setArchived`, and `duplicateGame` retries, confirm `read::owned_game` on the receipt's `gameId` still exists; for `deleteGame`, return the stored `DeleteReceipt` directly. Prune per-account rows beyond the latest 256 (by `created_at DESC, operation_id DESC`).
- **Job-to-game ownership linkage and purge flag (`generation_jobs` & `generation_expired_history`):**
  - Add idempotent migrations in `crates/emotiona-api/src/jobs/retention.rs` adding `game_id TEXT` (indexed by `generation_jobs_game(owner, game_id) WHERE game_id IS NOT NULL`) and `purged INTEGER NOT NULL DEFAULT 0 CHECK (purged IN (0, 1))` to `generation_jobs` (and include both in `GENERATION_JOBS_SCHEMA_COLUMNS` / `GENERATION_JOBS_COLUMNS` if the table is rebuilt). Also add `game_id TEXT` to `generation_expired_history` (idempotent `pragma_table_info` + `ALTER TABLE` + index `generation_expired_history_game(owner, game_id) WHERE game_id IS NOT NULL`), and project `j.game_id` through `generation_live_history`.
  - Accept optional `gameId` on job submissions in `crates/emotiona-api/src/jobs/input.rs` (for draft generation, parameter-sweep, and optimizer jobs, verifying owned & active when provided). For named-revision runs, populate `game_id` from `revision.game_id`; for follow-up runs (`source`), inherit `game_id` from the source job (falling back to `$.revision.gameId` in the source's `input` artifact if `game_id` is `NULL`).
  - In `crates/emotiona-api/src/jobs/history.sql`, explicitly run `DROP TRIGGER IF EXISTS archive_generation_history;` before `CREATE TRIGGER archive_generation_history BEFORE DELETE ON generation_jobs WHEN old.purged = 0 BEGIN ... END;` (inserting `game_id` alongside the existing columns into `generation_expired_history`). Because `IF NOT EXISTS` would leave the old trigger on existing databases, the explicit `DROP TRIGGER IF EXISTS` guarantees upgraded production databases adopt `WHEN old.purged = 0`. Setting `purged = 1` before reclaiming a deleted game's jobs guarantees that neither immediate deletion nor later post-lease expiration ever writes a ghost row into `generation_expired_history` or triggers `trim_generation_expired_history` to evict other games' summaries.
- **Archived-game access, privacy, and operation matrix:**
  - Archiving sets `archived_at = now`. If `visibility = 'public'`, it also sets `visibility = 'private'` and increments `visibility_revision`, which automatically invalidates all `workspace_revision_shares` entries (`audience_revision` mismatch), removes the game from `Scope::Public`, and deletes non-owner `workspace_recent` rows for that game.
  - Non-owners receive `404 game_not_found` for any archived game or revision (`accessible_game`, `accessible_revision`, `Scope::Public`, `Recent`).
  - Restoring clears `archived_at = NULL`, bumps `saved_at = now`, and leaves `visibility = 'private'` so old games are never silently re-published.
  - **Blocked on archived games (`409 Conflict`, error code `game_archived`):**
    - Game mutations: `saveDraft`, `setSelection`, `saveVersionedDraft`, `nameRevision`, `appendRun`, `replaceSwaps`, `setVisibility`, `setRevisionSharing`, `renameGame`.
    - Job submissions (`crates/emotiona-api/src/jobs/`): new draft/optimizer jobs targeting an archived `gameId`, new named-revision jobs (`revision_material`), and follow-up `source` runs (`enqueue_run`) whose source job belongs to an archived game. Add `Error::GameArchived` in `crates/emotiona-api/src/jobs/mod.rs` mapped to HTTP `409` with code `"game_archived"`; missing/unowned games continue to return `404`.
  - **Allowed for the owner on archived games:**
    - Read-only inspection: `detail`, `open`, `runs`, `run`, `versionedDraft`, `revisions`, `revision`.
    - Non-mutating forks into a fresh active game or personal template: `duplicateGame`, `copyRun`, `copyRevision`, `copyConflict`, `copyLegacyDraft`, `saveStudioTemplate` (with `sourceGameId`), `saveStudioRevisionTemplate`.
    - Lifecycle: `setArchived { archived: false }` (restore), `deleteGame`.
  - **In-flight jobs at archive time:** Archiving is a non-destructive soft-archive; jobs already queued, running, or paused continue normally and keep their bookmarks/retention intact. Only new or follow-up submissions against the archived game are blocked until restored. Permanent `deleteGame` cancels active jobs and reclaims quota.
- **Accurate `saved_at` timestamps and scope-matched pagination/search:**
  - Update `workspace_games.saved_at = now` on `saveVersionedDraft`, `nameRevision`, `renameGame`, and restore (`setArchived { archived: false }`).
  - Match each `list` scope's `ORDER BY` and `Entry::cursor().time` identically:
    - `Scope::Owned`: `g.owner_id = ?1 AND g.archived_at IS NULL`, ordered by `(g.saved_at DESC, g.id DESC)`, cursor `time = saved_at`.
    - `Scope::Archived`: `g.owner_id = ?1 AND g.archived_at IS NOT NULL`, ordered by `(g.archived_at DESC, g.id DESC)`, cursor `time = archived_at`.
    - `Scope::Public`: `g.owner_id <> ?1 AND g.archived_at IS NULL AND g.visibility = 'public' AND g.public_changed_at IS NOT NULL`, ordered by `(g.public_changed_at DESC, g.id DESC)`, cursor `time = public_changed_at`.
  - Search matching: `Scope::Owned` and `Scope::Archived` match `instr(lower(g.title), lower(?2)) > 0` only (never matching the member's own `a.username`, which would match every owned row). `Scope::Public` keeps matching both `g.title` and `a.username`.
  - UI pagination deduplicates appended rows by `gameId` so concurrent saves that bump `saved_at` between page fetches never create duplicate rows.
- **Legacy 0.x history floor on `duplicateGame`:**
  - When `duplicateGame` copies `workspace_working` or `workspace_drafts` rows into the new game, call `update_content(tx, &mut new_game, now, false)?` and `snapshots::initial_copy_revision(tx, &new_game.id)?` (matching `copyRun` / `copyConflict`) so `content_revision = 2` and `workspace_history_floor = 2` align with the rows written by `workspace_draft_created` / `workspace_working_changed` triggers.
- **Lease-safe permanent deletion and quota reclamation:**
  - `deleteGame` verifies ownership (`read::owned_game`), clears cross-table and self-referential FKs safely in one immediate transaction (`UPDATE workspace_working SET view = 'targets', selected_run_id = NULL WHERE game_id = ?1`, `UPDATE workspace_recent SET selected_run_id = NULL WHERE game_id = ?1`, `UPDATE workspace_runs SET source_id = NULL WHERE game_id = ?1`, `UPDATE workspace_named_revisions SET parent_id = NULL WHERE game_id = ?1`), deletes child tables in dependency order, and deletes `workspace_games WHERE id = ?1`.
  - In the same transaction, `jobs::retention::reclaim_for_game(tx, owner, game_id, now)` locates all owned `generation_jobs` where `game_id = ?2` OR `input` artifact has `json_valid(CAST(bytes AS TEXT)) AND json_extract(CAST(bytes AS TEXT), '$.revision.gameId') = ?2`:
    1. Marks those jobs `purged = 1` (preventing `archive_generation_history` from writing ghost summaries now or after a deferred lease expires).
    2. Deletes their `generation_bookmarks` rows.
    3. Transitions any `queued` or `running` matched jobs to `state = 'cancelled', lease_until = NULL, expires_at = now` (safe with active workers because `worker.rs` guards checkpoint/result writes on `state = 'running' AND lease_epoch = ? AND lease_until > ?`).
    4. Sets `expires_at = now` on all matched `generation_jobs` and their `generation_artifacts`.
    5. Revokes all `export_packages` owned by `owner` whose `run` is in the matched job IDs (`UPDATE export_packages SET state = 'revoked', bytes = NULL, sha256 = NULL, binding = NULL`) and sets `artifact_reservations.expires_at = now` for their `reservation_key`s.
    6. Runs `retention::expire(tx, now)`:
       - Every matched `generation_jobs` row with **no active `generation_read_leases`** is deleted immediately (cascading `generation_artifacts` and reclaiming `OWNER_BYTES` / `TOTAL_BYTES`).
       - Every matched `artifact_reservations` row with **no active `artifact_reservation_leases`** is deleted immediately (cascading `export_packages` and reclaiming its reservation quota).
       - Any job with an active `generation_read_leases` or export reservation with an active `artifact_reservation_leases` remains safely alive until its lease releases or expires, and is counted in `deferredJobs` / `deferredExports`.
    7. Deletes pre-existing `generation_expired_history` rows for `owner` where `game_id = ?2 OR (json_valid(provenance) AND json_extract(provenance, '$.revision.gameId') = ?2)`.
  - Independent copies (`copyRun`, `copyRevision`, `duplicateGame`) and personal templates (`workspace_studio_templates`) are unaffected by archiving or deleting the source game.

### API surface (`/api/games`)

| Operation | Request / Response contract |
| --- | --- |
| `list` | `scope`: `"owned" \| "archived" \| "public"`. `OwnerGame` adds `archivedAt: number \| null` and `hasStudioDraft: boolean`. Owned and archived responses include `counts: { active: number, archived: number }` reporting **account-wide totals** (independent of `search` and `after`). |
| `renameGame` | Request: `{ type: "renameGame", operationId, gameId, title }`. Owner-only, rejects archived games (`409 game_archived`). Response (`LifecycleReceipt`): `{ gameId, title, visibility, visibilityRevision, contentRevision, savedAt, archivedAt }`. |
| `setArchived` | Request: `{ type: "setArchived", operationId, gameId, archived }`. Owner-only, idempotent. Archiving sets `archived_at = now`, flips `public` → `private` (bumping `visibility_revision`), and clears non-owner recents. Restoring clears `archived_at`, bumps `saved_at`, and leaves visibility `private`. Response (`LifecycleReceipt`): `{ gameId, title, visibility, visibilityRevision, contentRevision, savedAt, archivedAt }`. |
| `duplicateGame` | Request: `{ type: "duplicateGame", operationId, gameId, title?, visibility? }`. Owner-only (works on active or archived games), enforces `MAX_GAMES`. Default visibility `"private"`, default title `<title> (Copy)` truncated safely on a UTF-8 char boundary to `MAX_TITLE_BYTES`. Copies latest Studio 1.x versioned draft + editor (with `origin: { kind: "duplicate", gameId, title }`) and/or legacy 0.x `workspace_drafts` + `workspace_working` (`view = 'targets'`, `selected_run_id = null`, aligned history floor). Response (`DuplicateReceipt`): `{ gameId, title, visibility, visibilityRevision, contentRevision, savedAt, archivedAt: null, hasStudioDraft }`. |
| `deleteGame` | Request: `{ type: "deleteGame", operationId, gameId }`. Owner-only (works on active or archived games). Permanently deletes the game and runs `reclaim_for_game`. Response (`DeleteReceipt`): `{ gameId, deleted: true, reclaimedJobs, deferredJobs, reclaimedExports, deferredExports }`. |

### Parallel-work boundary

Slices 1 to 3 stay strictly inside `crates/emotiona-api/src/games/`, `crates/emotiona-api/src/jobs/` (`mod.rs`, `input.rs`, `retention.rs`, `history.sql`, `store.rs`, tests), `apps/studio/src/games/`, `apps/studio/src/generation/` (`client.ts`, `generate.tsx`), `apps/studio/src/analysis/` (`sweep-jobs.ts` and sweep caller passing saved-game context), `apps/studio/src/studio-preview/` (`host.tsx` for saved-game ID context and archived deep-link recovery, `revision-client.ts`, `saved-history.tsx`, `saved-history.css`, `fit-service.ts`, `fit-session.ts`, `fit-view.tsx`, tests), `apps/studio/src/studio.tsx`, and new E2E specs. No edits to `crates/emotiona-contract`, Studio Game tabs (`symbols-library`, `reels-editor`, `feature-editor`, `grid-effects-editor`, `paytable`, `win-rules-editor`), `shell.tsx`, `showcase/`, or `tour-v1/`.

## Slices

### Slice 1: Backend schema, lifecycle operations, and lease-safe quota reclamation

- **Status:** merged in #320
- **Merge:** on green

Added idempotent SQLite migrations for `workspace_games.archived_at`, scope-matched partial indexes, `workspace_lifecycle_operations`, and `generation_jobs`/`generation_expired_history` game ownership and purge tracking. Implemented `Scope::Archived`, title-only owned/archived search, account-wide `counts`, `archivedAt`/`hasStudioDraft` on `OwnerGame`, `renameGame`, `setArchived`, `duplicateGame`, `deleteGame`, job `gameId` linkage/inheritance, and lease-safe `reclaim_for_game` quota reclamation with `409 game_archived` enforcement.

Rules:

- Idempotent job retries (`enqueue`, `enqueue_run_for_game`, and `revision`) check for an existing matching job before enforcing the archived-game guard, and allow pre-migration revision/follow-up rows with `generation_jobs.game_id IS NULL` to match on retry.
- Archiving deletes non-owner `workspace_recent` rows while keeping the owner's row, and `recent()` filters `g.archived_at IS NULL` so archived games are hidden from both non-owner and owner recent lists and reappear for the owner upon restore.
- All lifecycle writes store receipts in `workspace_lifecycle_operations` (pruned to 256 per account) and cross-check `operationId` against `workspace_operations` to prevent cross-table reuse.
- Deleting a game marks matched `generation_jobs` with `purged = 1` before calling `retention::expire` so neither immediate deletion nor post-lease cleanup inserts ghost rows into `generation_expired_history`.

### Slice 2: Typed client, job game-ID wiring, Studio 1.x lifecycle UI, and 0.x archived-game guard

- **Status:** merged in #328
- **Merge:** on green
- **Depends on:** Slice 1

Added strict TypeScript decoders and lifecycle client methods (`renameGame`, `setArchived`, `duplicateGame`, `deleteGame`, `GameScope = "owned" | "archived" | "public"`, `counts`, `archivedAt`, `hasStudioDraft`) in `games/client.ts` and `revision-client.ts`, wired `useStudioSavedGameId()` into Generate, Sweep, and Optimize job submissions, guarded Legacy 0.x `SaveController` against editing archived games, and replaced the Studio 1.x Welcome saved-games dropdown and Draft popover controls with searchable Active/Archived lifecycle management, archived deep-link recovery, and cross-tab `409 game_archived`/`404 game_not_found` edit recovery.

Rules:

- `games/client.ts` `list` strictly decodes `counts` on `"owned"` and `"archived"` scopes (omitting it on `"public"`), and `OwnedEntry` strictly requires `archivedAt: number | null` and `hasStudioDraft: boolean`.
- `useStudioSavedGameId()` exposes the open saved game's ID inside normal Studio 1.x drafts and remains `undefined` in tour sandboxes and unsaved drafts; Generate, Sweep, and Optimize pass `gameId` only on non-ephemeral saved-game runs.
- `SaveController` treats owned games with `archivedAt !== null` or `409 game_archived` responses as read-only (`editable = false`, non-retryable `kind: "archived"` issue) without retrying mutations.
- Studio 1.x Welcome `SavedChooser` renders saved-game Open buttons with accessible names `Open <title>` and blocks direct opens of archived drafts via `ArchivedGame` deep-link recovery; deleting a game clears `revision`, `stage`, and `selection` storage keys for that `(owner, gameId)`.

### Slice 3: Studio 0.x browser and settings lifecycle UI and end-to-end verification

- **Status:** merged in #337
- **Merge:** on green
- **Depends on:** Slice 2

Wired rename, duplicate, archive, restore (re-enabling editing in place), delete (leaving cleanly to Welcome), and dialog-scoped autosave pause through `SaveController`, `useSavedGames`, and `StudioLayout`. Added an Archived scope tab (with account-wide counts), sequence/scope-guarded deduplicated pagination, and owned-row Rename, Duplicate, Archive/Restore, and Delete permanently (Radix AlertDialog) actions in `GameBrowser` while keeping Public rows view-only. Added a Manage game section and archived read-only notice with one-click Restore in `GameSettings`, fixed Studio 1.x mobile lifecycle dialog stacking above the phone Draft & Save sheet scrim, and verified both Studio 1.x and Legacy 0.x lifecycles end-to-end across desktop (`1280×800`) and phone (`390×844`) viewports in `apps/studio/e2e/saved-game-lifecycle.spec.ts`.

Rules:

- `SaveController.setAutosavePaused(true)` defers only `saveDraft` writes while archive or delete confirmations are open (allowing non-draft mutations such as `appendRun` and `replaceSwaps` to flush normally); `setArchived(true, { discard: false })` explicitly flushes pending changes and rejects archiving if unsaved edits remain, while `setArchived(true, { discard: true })` reverts in-memory drafts to the last persisted drafts before archiving.
- Archiving, restoring, and cross-tab `409 game_archived` update `Workspace` editing state in place without remounting `Workspace` (preserving session-only symbol edits and `beforeunload` warnings); `Workspace` remounts only when `discard: true` reverts unsaved persisted edits.
- `GameBrowser` guards list and pagination requests with a monotonic sequence ref and `loadedScope` check so stale pagination replies never append across scope/search changes, and deduplicates appended pagination rows by `gameId`.
- Lifecycle confirmation dialogs opened over `GameBrowser`, `GameSettings`, or the Studio 1.x mobile Draft & Save sheet stack at `z-index: 40/41` (above `.game-settings-panel` at `31` and `.studio-preview-sheet` at `21`).

### Slice 4: Make a saved game public or private from Studio 1.x

- **Status:** in progress
- **Merge:** on green
- **Depends on:** retire-studio-0x/11

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/465 (c23ef6ad433dff60efdef877b2b10acbf15d652e) on Dec 19, 2026.

The owner asked for this proposal and chose the single sharing step on Dec 19, 2026 (Decision 5). The rest of the design below is the plan's choice, not an owner decision.

Studio 1.x creates and duplicates every game as private, and **Share revision** works only on a public game. The only control that makes a game public is in the 0.x Game settings, which [retire-studio-0x](retire-studio-0x.md) Slice 1 takes away. From that merge until this slice ships, members can't share a revision of a private game.

This slice waits for that plan's Slice 11, which splits the saved-history file and must prove that nothing changed. New sharing behavior in the same file would break that proof. Slice 11 already follows the 0.x deletion and the folder move, so the paths below are the ones it leaves, under `apps/studio/src/`.

**Outcome** A member can share a revision of a private game in one confirmed step, see whether the open game is public, and make it private again.

**Changes for members** **Share revision** works on a private game. It explains who gets access, then makes the game public and shares the revision. **Saved history** shows whether the game is public or private. **Make private** turns off every shared link.

What "public" means depends on the game, and the copy must say so:

- For a game made in Studio 1.x, other signed-in members can open only the revisions its owner shares. The game isn't listed anywhere. The draft, other revisions and generated runs stay private.
- A game that also holds completed 0.x runs becomes listed and readable through the API, with those results, even though Studio no longer shows them. This is rare, but a 1.x game could be opened and run in 0.x. `game.detail` doesn't reveal it. The owner's `runs` read does, so ask for one run with the game's current `contentRevision`. Publishing with that same revision makes the API reject the change if a run was added after the check.

The slice covers:

- **Client (`games/revision-client.ts`, `games/client.ts`):** Add one read that returns `archivedAt`, visibility, both revision numbers and whether the game has 0.x runs, and one call for the existing `setVisibility` operation. Restore its request type in `games/client.ts` if the 0.x deletion removed it, but not the run decoders. Check that the receipt names the same game and the requested visibility. `share` takes its operation ID from the caller instead of creating a new one each time. The API doesn't change.
- **Visibility line (`studio/saved-history/history.tsx`):** At the top of **Saved history**, show "Private. Only you can open this game." or "Public. Signed-in members with a link can copy the revisions you share." with a **Make private** button. If a public game has 0.x runs, add "Other members can also find this game and read its original Studio results through the API." Read the state when the panel opens and again before each sharing action. An archived game still answers the owner's reads and reports itself as private, so check `archivedAt` first and switch to the existing archived recovery. Disable **Make private**, **Try again** and the sharing buttons during archived or deleted recovery. If the read fails, show "Couldn't check who can open this game." with **Try again**, and never assume the game is private.
- **Share on a private game (`studio/saved-history/dialogs.tsx`):** Open "Share “Baseline”?" with the text "This makes “Game name” public. Any signed-in member with the link can see and copy this revision, including its artwork. Your draft, other revisions and generated runs stay private." For a game with 0.x runs, add "This game also has results from the original Studio. While it is public, other members can find the game and read and copy those results through the API, even without the link." The buttons are **Cancel** and **Make public and share**.
- **Share on a public game:** Share at once, as today. **Stop sharing revision** also stays as it is and leaves the game public.
- **Make private:** Open "Make “Game name” private?" with the text "Every shared link to this game stops working. Making the game public again doesn't bring them back. You would need to share each revision again. Copies that other members already made stay theirs." The buttons are **Cancel** and **Make private**. Afterward, read the visibility and the revisions again before updating the panel or announcing anything. Each revision's link then disappears and its button returns to **Share revision**.
- **Public, but not shared:** If the game becomes public and a fresh read shows that the revision isn't shared, close the dialog, show the game as public, and say "This game is now public, but the revision isn't shared. Select Share revision to try again." Don't make it private automatically, because that change could fail too.
- **Lost responses:** Until the server gives a definite answer, keep the exact request and operation ID for each step and resend them on retry. While the visibility change is uncertain, keep the dialog open with the error. After canceling, or when the sharing answer is lost, read the visibility and revisions again, because the change may have gone through. If that read fails too after the game became public, close the dialog, show the game as public, keep the pending sharing request, and say "This game is now public, but Studio couldn't confirm whether the revision is shared." with **Try again**. A resent request can return its original receipt even if another tab has changed the game since, so read the state again after every retry and trust that read, not the receipt.
- **Changed elsewhere:** Compare the read before each action with what the panel shows. If the visibility or its revision number differs, stop, refresh the visibility and revisions, and say "This game changed in another tab. Check who can open it, then try again." This includes **Stop sharing revision** and **Make private** on a game that is already private. A `game_audience_changed` or `game_revision_conflict` reply does the same and closes the dialog. Never resend with new revision numbers without another confirmation. Don't use the saved-history message for `game_revision_conflict`, which talks about a newer draft. An archived or deleted game uses the existing recovery cards.
- **Unsaved work:** Sharing acts on the named revision, so it stays available with unsaved edits and never saves or changes the draft. Autosave continues. It shares one busy flag, error and status with the rest of **Saved history** today: it would block a sharing action, clear its error, and show "Unsaved edits" over its result. Give visibility and sharing their own pending, error and status state. Unsaved drafts and tours have no saved history, so they get none of these controls.
- **Focus and announcements:** Announce results in one status region that stays mounted: "Revision shared", "Sharing stopped" and "Game is private". Canceling returns focus to the button that opened the dialog. After sharing from the dialog, focus moves to **Shared revision link**, so a second Enter can't stop sharing. After **Make private**, focus moves to the visibility line because the button is gone.
- **Layout:** Reuse the lifecycle dialog and button styles, including their stacking above the phone sheet and 44-pixel targets. Long names wrap, and nothing scrolls sideways at 320 or 390 pixels.
- **Existing copy:** Remove the error "Only a public game can share revisions, and Studio can't make a game public." In the archive dialog, replace "Restoring later keeps it private." with "Restoring keeps it private until you share a revision again."

**Verify** `corepack pnpm check`, then `corepack pnpm exec nx run studio:e2e -- saved-game-lifecycle.spec.ts studio-saved-history.spec.ts`.

- Unit tests cover both dialogs, a game with 0.x runs, a failed visibility read, a public game whose share fails, a lost response at each step with the same operation ID on retry, a failed read after a lost sharing response, both conflicts, each sharing action after another tab changed the visibility, a game archived or deleted elsewhere, an autosave during a sharing action and after a sharing error, and focus.
- `saved-game-lifecycle.spec.ts` shares through the dialog instead of publishing with an API call, on desktop and phone. A second account opens the link and copies the revision. After **Make private**, the owner sees no **Shared revision link** on that revision, its request returns 404, and the copy still opens. Making the game public by sharing a different revision leaves the first link at 404. `studio-saved-history.spec.ts` covers sharing on a game that is already public. It keeps its API call but makes it before opening **Saved history**, because a change behind an open panel now stops the action.
- In a preview, repeat the two-account check and look at both dialogs at 320 and 390 pixels.

## Considered and set aside

- **Automatic scheduled purge of archived games (e.g. 30-day trash auto-delete):** Adds surprise data loss and background purge edge cases when owners archive experiments to declutter their active list. Explicit soft-archive + explicit permanent delete is predictable and immediate.
- **Preserving `public` visibility across archive → restore:** Silently re-publishing an old game upon restore could expose stale work unintentionally. Flipping to `private` on archive (and bumping `visibility_revision`) reuses existing share-invalidation invariants and forces an explicit opt-in to re-share.
- **Copying full `workspace_runs` and `workspace_named_revisions` history on `duplicateGame`:** Slow, storage-heavy, and muddies run provenance. Copying the latest draft + editor state creates a fast, clean, independent fork; individual historical runs and named revisions already have dedicated `copyRun` and `copyRevision` operations.
- **A catalog of public games in Studio 1.x (Slice 4):** The API lists only games with 0.x runs, so a useful catalog needs new rules for what to list. Shared links cover the need.
- **Choosing visibility when creating a game (Slice 4):** A new game has no named revision, so making it public would share nothing.
- **Making a game without a Studio draft private in one step (Slice 4):** Studio can't open it, so **Saved history** never appears for it. Archiving and restoring it from Welcome already makes it private.

## Risks

- **SQLite constraint failure during permanent delete:** Mitigated in Slice 1 by resetting `workspace_working` (`view = 'targets', selected_run_id = NULL`), clearing `workspace_recent.selected_run_id`, `workspace_runs.source_id`, and `workspace_named_revisions.parent_id`, and deleting child tables in dependency order before deleting `workspace_games`, backed by integration tests with `view = 'run'` and multi-level chains.
- **Deleting a game while an export download or worker reads its job:** Mitigated in Slice 1 by marking matched jobs `purged = 1`, cancelling active jobs via the existing `lease_epoch` protocol (`worker.rs` ignores stale writes), revoking `export_packages`, and delegating physical deletion to `retention::expire`, which preserves only jobs holding an active `generation_read_leases` or reservations holding an active `artifact_reservation_leases` until those leases finish without polluting `generation_expired_history`.
- **Deploying Slice 2 ahead of Slice 3:** Mitigated by placing `SaveController`'s `archivedAt` / `409 game_archived` read-only guard in Slice 2 so Legacy 0.x games archived from Studio 1.x Welcome cannot enter a broken autosave loop between slices.
