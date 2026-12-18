# Saved-game lifecycle management

**Status:** proposed

Proposed on Dec 18, 2026 to give Studio members full lifecycle control over saved games—search, rename, duplicate, soft-archive/restore, and permanent delete with lease-safe storage quota reclamation—across both Studio 1.x and legacy Studio 0.x.

[Planning index](../plans.md) · [Studio saved games](saved-games.md) · [Studio revisions and experiments](studio-experiments.md)

**Goal** Let signed-in members search, filter (active vs. archived), rename, duplicate, archive/restore, and permanently delete their saved games from both Studio 1.x (Welcome and the Draft popover) and Studio 0.x (Open game browser and Game settings), with strict ownership checks, automatic revocation of public/shared-revision access on archive or delete, and lease-safe reclamation of generation-job and export-package storage quota on permanent delete.

## Why

1. **No way to clean up or organize saved work:** [Studio saved games](saved-games.md) explicitly left deletion out of scope, even though each account is capped at `4,096` games and `64 MiB` of retained generation-job/export storage (`512 MiB` installation-wide), and Studio encourages forking revisions and experiments.
2. **Studio 1.x Welcome has no search or management:** [SavedChooser](../../apps/studio/src/studio-preview/saved-history.tsx) renders saved games inside a plain `<select>` dropdown with no search, timestamps, archive separation, rename, duplicate, or delete controls, and the in-draft `SavedHistory` popover offers no rename, duplicate, archive, or delete for the open game.
3. **Permanent deletion and quota reclamation span multiple tables and active leases:** Deleting a game must satisfy SQLite foreign keys and check constraints (including `workspace_working`'s `CHECK (view = 'targets' OR selected_run_id IS NOT NULL)` and `workspace_named_revisions.parent_id`), associate draft/optimizer/revision `generation_jobs` with their game so bookmarks and queued/running jobs can be reclaimed, revoke released `export_packages` and their `artifact_reservations`, preserve any job or export currently protected by an active read/reservation lease, and avoid polluting or evicting other games' `generation_expired_history` rows.

## Decisions

1. **Best judgment on design details without a multi-turn brainstorm:** Proceed directly to a tight Upshot plan using the established Studio 1.x and 0.x design systems, asking the owner only if genuinely blocked. (Owner directive, Dec 18, 2026)
2. **Cleanest design without backwards-compatibility shims:** Prefer clean schema, protocol, and UI semantics rather than preserving legacy wire shims or rollback-only complexity. (Owner directive, Dec 18, 2026)
3. **Claude Opus (`claude-opus-5-5`) for independent reviews and `on green` merge policy:** Review the plan draft and slices with `claude-opus-5-5`, and merge the plan and slices on green. (Owner directive, Dec 18, 2026)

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

All slices stay strictly inside `crates/emotiona-api/src/games/`, `crates/emotiona-api/src/jobs/` (`mod.rs`, `input.rs`, `retention.rs`, `history.sql`, `store.rs`, tests), `apps/studio/src/games/`, `apps/studio/src/generation/` (`client.ts`, `generate.tsx`), `apps/studio/src/analysis/` (`sweep-jobs.ts` and sweep caller passing saved-game context), `apps/studio/src/studio-preview/` (`host.tsx` for saved-game ID context and archived deep-link recovery, `revision-client.ts`, `saved-history.tsx`, `saved-history.css`, `fit-service.ts`, `fit-session.ts`, `fit-view.tsx`, tests), `apps/studio/src/studio.tsx`, and new E2E specs. No edits to `crates/emotiona-contract`, Studio Game tabs (`symbols-library`, `reels-editor`, `feature-editor`, `grid-effects-editor`, `paytable`, `win-rules-editor`), `shell.tsx`, `showcase/`, or `tour-v1/`.

## Slices

### Slice 1: Backend schema, lifecycle operations, and lease-safe quota reclamation

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on Dec 18, 2026.

**Outcome** `/api/games` supports listing active vs. archived owned games with title-only search, scope-matched keyset cursors, and account-wide counts; renaming; archiving/restoring (revoking public/shared-revision access and blocking mutating writes and new/follow-up jobs with `409 game_archived`); duplicating into an independent active game with consistent 0.x history floor; and permanently deleting with FK-safe cascading and lease-safe reclamation of `generation_jobs` and `export_packages`.

**Changes for members** None directly in the UI yet; server endpoints enforce archived-game isolation, record `game_id` on job submissions, and expose `archivedAt`, `hasStudioDraft`, and `counts` on owned game responses.

The slice covers:

- `crates/emotiona-api/src/games/schema.rs`: idempotent migrations adding `workspace_games.archived_at`, active/archived owner indexes, updated `workspace_games_public` index excluding archived rows, and `workspace_lifecycle_operations`.
- `crates/emotiona-api/src/games/protocol.rs`, `mod.rs`, `store/mod.rs`, `store/read.rs`, `store/revisions.rs`:
  - `Scope::Archived`, account-wide `counts: { active, archived }` on owned/archived `list`, `archivedAt` and `hasStudioDraft` on `OwnerGame`, scope-matched `Entry::cursor()` (`saved_at` for `owned`, `archived_at` for `archived`, `public_changed_at` for `public`), and title-only search on `owned`/`archived`.
  - `renameGame`, `setArchived`, `duplicateGame`, and `deleteGame` with ownership checks (`404 game_not_found`), `workspace_lifecycle_operations` idempotency + cross-table `operation_id_reused` checks, `409 game_archived` (`StoreError::Archived`) guards per the archived-game operation matrix, `saved_at` updates on `saveVersionedDraft` and `nameRevision`, and `update_content` + `snapshots::initial_copy_revision` when `duplicateGame` copies legacy 0.x drafts.
- `crates/emotiona-api/src/jobs/` (`mod.rs`, `input.rs`, `retention.rs`, `history.sql`, `store.rs`):
  - Add `generation_jobs.game_id`, `generation_jobs.purged`, and `generation_expired_history.game_id`; drop and recreate `archive_generation_history` with `DROP TRIGGER IF EXISTS archive_generation_history` and `WHEN old.purged = 0` (persisting `game_id`); accept optional `gameId` on job submissions (and inherit it on `source` follow-up runs); and add `Error::GameArchived` → `409 game_archived` for submissions/follow-ups targeting an archived game.
  - Implement `reclaim_for_game(tx, owner, game_id, now)` setting `purged = 1`, deleting bookmarks, cancelling queued/running jobs safely against `worker.rs` lease checks, expiring jobs/artifacts, revoking matched `export_packages` and expiring their `artifact_reservations`, running `retention::expire`, deleting matching `generation_expired_history` rows (by `game_id` or `$.revision.gameId`), and returning `{ reclaimed_jobs, deferred_jobs, reclaimed_exports, deferred_exports }`.
- Clean implementation without legacy compatibility shims (Decision 2).

**Verify** `cargo test -p emotiona-api` covering:
- Non-owner `404` on `renameGame`, `setArchived`, `duplicateGame`, `deleteGame`, and archived game/revision reads.
- Title-only search on `owned`/`archived` (searching the owner's own username returns only title matches), account-wide `counts` stability under search, and multi-page cursor pagination after re-saving the oldest game.
- Archiving a public game with shared revisions flips visibility to `private`, bumps `visibility_revision`, revokes shared links, rejects mutating writes + new/follow-up jobs with `409 game_archived` while allowing owner reads, forks (`duplicateGame`, `copyRun`, `copyRevision`, `copyConflict`, `copyLegacyDraft`, `saveStudioRevisionTemplate`), restore, and delete; in-flight jobs at archive time continue undisturbed.
- `duplicateGame` copies Studio 1.x draft+editor and 0.x drafts into a fresh active game, enforces `MAX_GAMES`, and supports `copyConflict` from the duplicated 0.x base revision without dropping copied drafts.
- `deleteGame` succeeds with `view = 'run'` + chained `workspace_runs.source_id` + `workspace_recent.selected_run_id` + chained `workspace_named_revisions.parent_id`; returns byte-identical receipts on `operationId` retry and `409 operation_id_reused` on mismatched digest; immediately reclaims draft, sweep, optimizer, and revision `generation_jobs` and revokes/reclaims released `export_packages` quota; deletes pre-expired draft and revision `generation_expired_history` rows; upgrades an existing pre-migration database's `archive_generation_history` trigger so `purged = 1` deletes never write ghost rows or evict another game's 256 expired summaries; defers only jobs with active `generation_read_leases` or exports with active `artifact_reservation_leases`; and leaves independent copies and `workspace_studio_templates` intact.

### Slice 2: Typed client, job game-ID wiring, Studio 1.x lifecycle UI, and 0.x archived-game guard

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build by the user on Dec 18, 2026.

**Outcome** Studio 1.x members can search, filter (Active / Archived with account-wide counts), rename, duplicate, archive/restore, and permanently delete saved games from Welcome and the Draft popover; Studio passes `gameId` on saved-game generation and optimizer jobs so deletion reclaims them; and Legacy 0.x `SaveController` safely opens archived games as read-only so Slice 2 deploys cleanly before Slice 3 adds the full 0.x management UI.

**Changes for members** The Studio 1.x Welcome saved-games dropdown becomes a searchable Active/Archived list with Rename, Duplicate, Archive/Restore, and Delete controls; the in-draft popover adds Rename, Duplicate, Archive, and Delete permanently; and archived games cannot be silently edited into failed autosaves in either Studio 1.x or 0.x.

The slice covers:

- `apps/studio/src/games/client.ts` and `apps/studio/src/studio-preview/revision-client.ts`:
  - Strict decoders for `archivedAt`, `hasStudioDraft`, `counts`, `LifecycleReceipt`, `DuplicateReceipt`, `DeleteReceipt`, and `Scope = "owned" | "archived" | "public"`.
  - Client methods `renameGame`, `setArchived`, `duplicateGame`, `deleteGame` with stable `operationId` retry support and `game_archived` error handling.
- `apps/studio/src/studio-preview/host.tsx`, `apps/studio/src/generation/` (`client.ts`, `generate.tsx`), `apps/studio/src/analysis/` (`sweep-jobs.ts` and its caller), and `apps/studio/src/studio-preview/` (`fit-service.ts`, `fit-session.ts`, `fit-view.tsx`):
  - Expose the currently open saved game's ID via a lightweight `useStudioSavedGameId()` context from `host.tsx` (alongside `PreviewViewer`), and pass `gameId` on saved-game generation, parameter-sweep, and optimizer submissions so permanent delete reclaims those jobs and exports.
- `apps/studio/src/games/save-controller.ts`:
  - Treat open owned games with `archivedAt !== null` (or a `409 game_archived` response) as read-only (`editable = false`, explicit non-retryable archived issue) so any 0.x game archived from Studio 1.x Welcome degrades safely until Slice 3 ships.
- `apps/studio/src/studio-preview/saved-history.tsx` and `saved-history.css` (plus archived deep-link recovery in `host.tsx`):
  - Replace the `<select>` in `SavedChooser` with a compact, searchable Active / Archived list (deduplicating paginated rows by `gameId`) showing title, badges (`Lines` / `Legacy 0.x`, `Public` / `Private`, `Archived`), last-saved/archived timestamp, and row actions:
    - Active rows: Open, Rename (Radix Dialog), Duplicate, Archive (confirming public/shared revocation when `visibility === "public"`), Delete permanently (Radix AlertDialog naming the game and noting permanent removal of draft, named revisions, and associated generation runs/exports while independent copies and templates stay intact).
    - Archived rows: **Restore & Open**, Restore, Duplicate & Open, Delete permanently (no trap opening an archived game into an editable workspace). Direct URL deep-links (`?studio-draft=<archivedId>`) show a clean Welcome recovery card offering Restore & Open, Duplicate, or Delete.
  - Add Rename, Duplicate, Archive, and Delete permanently to `SavedHistory` inside the Draft popover:
    - **Duplicate (normal active draft):** Disabled while `dirty || pending` (matching `Fork revision` and `Open another Lines draft`), with an inline hint ("Save changes before duplicating") so `duplicateGame` always reflects the saved draft without silently dropping unsaved edits.
    - **Archive:** Flushes or prompts to save/discard unsaved edits first, then calls `setArchived(true)` and `close()` to return to Welcome.
    - **Delete permanently:** Radix AlertDialog confirmation → `deleteGame` → `close()` + clear `localStorage` draft keys.
    - **Cross-tab `409 game_archived` recovery:** Cancel `saveRetry`, pause autosave, and display an in-popover recovery banner offering **"Restore and retry save"** (restores the game and saves the tab's current edits) and **"Save edits as new game"** (creates a fresh active game via `create` + `save` from the tab's current in-memory draft and calls `attach(...)` so zero unsaved edits are lost).
    - **Cross-tab `404 game_not_found` recovery (deleted elsewhere):** Cancel `saveRetry`, pause autosave, omit the dead `sourceGameId` from `PersonalLibrary`, and display an in-popover recovery banner offering **"Save as new game"** (creates a fresh active game via `create` + `save` from the tab's current in-memory draft and calls `attach(...)`) and **"Discard and return to Welcome"** (`close()`).
  - Keep `Shared revision` banner and `PersonalLibrary` intact, preserve compact Welcome layout, and maintain `>= 44px` touch targets on phone widths (`<= 640px`).

**Verify** `corepack pnpm check` plus focused Vitest suites (`apps/studio/src/games/saved-games.test.ts`, `apps/studio/src/studio-preview/saved-history.test.tsx`) covering search, Active/Archived filtering, pagination deduplication, rename, duplicate (disabled when dirty), archive/restore (including dirty-draft archive), cross-tab `409 game_archived` and `404 game_not_found` recovery preserving unsaved edits, delete confirmation/cancel/confirm, job `gameId` propagation across Generate, Optimize, and Sweep, and 0.x `SaveController` read-only handling of archived games.

### Slice 3: Studio 0.x browser and settings lifecycle UI and end-to-end verification

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2

Picked for a build by the user on Dec 18, 2026.

**Outcome** Legacy Studio 0.x `GameBrowser` and `GameSettings` expose Rename, Duplicate, Archive/Restore, and Delete permanently flows, and a Playwright E2E spec verifies the full saved-game lifecycle across desktop and phone viewports.

**Changes for members** In legacy Studio 0.x, the Open game picker adds an Archived tab and owned-row lifecycle controls, and Game settings adds a Manage game section for Rename, Duplicate, Archive/Restore, and Delete permanently.

The slice covers:

- `apps/studio/src/games/save-controller.ts`, `use-saved-games.ts`, and `apps/studio/src/studio.tsx`:
  - Wire rename, duplicate, archive, restore (re-enabling editing in place), and delete (leaving cleanly to Welcome) through `useSavedGames` and `StudioLayout`.
- `apps/studio/src/games/game-views.tsx`, `game-settings.tsx`, `saved-games.css`, `game-settings.css`:
  - Add **Archived** scope tab (with account-wide counts) and owned-row Rename, Duplicate, Archive/Restore, and Delete permanently (Radix AlertDialog) actions in `GameBrowser`; keep Public rows view-only.
  - Add a **Manage game** section in `GameSettings` with Rename, Duplicate, Archive/Restore (including a clear archived read-only notice with one-click Restore), and Delete permanently (danger confirmation), responsive on desktop and phone (`>= 44px` touch targets).
- `apps/studio/e2e/saved-game-lifecycle.spec.ts`:
  - Real API + browser verification across desktop (`1280×800`) and phone (`390×844`) viewports covering: save a Lines draft → generate & bookmark a run → search and find the game on Welcome → rename → duplicate (verify independent copy survives) → archive (verify it moves to Archived tab and shared/public access is revoked) → restore → delete permanently (verify removal from list, clean return to Welcome, and reclaimed reserved bytes).

**Verify** `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/saved-game-lifecycle.spec.ts` plus existing `saved-games` browser specs.

## Considered and set aside

- **Automatic scheduled purge of archived games (e.g. 30-day trash auto-delete):** Adds surprise data loss and background purge edge cases when owners archive experiments to declutter their active list. Explicit soft-archive + explicit permanent delete is predictable and immediate.
- **Preserving `public` visibility across archive → restore:** Silently re-publishing an old game upon restore could expose stale work unintentionally. Flipping to `private` on archive (and bumping `visibility_revision`) reuses existing share-invalidation invariants and forces an explicit opt-in to re-share.
- **Copying full `workspace_runs` and `workspace_named_revisions` history on `duplicateGame`:** Slow, storage-heavy, and muddies run provenance. Copying the latest draft + editor state creates a fast, clean, independent fork; individual historical runs and named revisions already have dedicated `copyRun` and `copyRevision` operations.

## Risks

- **SQLite constraint failure during permanent delete:** Mitigated in Slice 1 by resetting `workspace_working` (`view = 'targets', selected_run_id = NULL`), clearing `workspace_recent.selected_run_id`, `workspace_runs.source_id`, and `workspace_named_revisions.parent_id`, and deleting child tables in dependency order before deleting `workspace_games`, backed by integration tests with `view = 'run'` and multi-level chains.
- **Deleting a game while an export download or worker reads its job:** Mitigated in Slice 1 by marking matched jobs `purged = 1`, cancelling active jobs via the existing `lease_epoch` protocol (`worker.rs` ignores stale writes), revoking `export_packages`, and delegating physical deletion to `retention::expire`, which preserves only jobs holding an active `generation_read_leases` or reservations holding an active `artifact_reservation_leases` until those leases finish without polluting `generation_expired_history`.
- **Deploying Slice 2 ahead of Slice 3:** Mitigated by placing `SaveController`'s `archivedAt` / `409 game_archived` read-only guard in Slice 2 so Legacy 0.x games archived from Studio 1.x Welcome cannot enter a broken autosave loop between slices.
