# Saved-game lifecycle management

**Status:** proposed

Proposed on Dec 18, 2026 to give Studio members full lifecycle control over saved games—search, rename, duplicate, soft-archive/restore, and permanent delete with lease-safe storage quota reclamation—across both Studio 1.x and legacy Studio 0.x.

[Planning index](../plans.md) · [Studio saved games](saved-games.md) · [Studio revisions and experiments](studio-experiments.md)

**Goal** Let signed-in members search, filter (active vs. archived), rename, duplicate, archive/restore, and permanently delete their saved games from both Studio 1.x (Welcome and the Draft popover) and Studio 0.x (Open game browser and Game settings), with strict ownership checks, automatic revocation of public/shared-revision access on archive or delete, and lease-safe reclamation of generation-job storage quota on permanent delete.

## Why

1. **No way to clean up or organize saved work:** [Studio saved games](saved-games.md) explicitly left deletion out of scope, even though each account is capped at `4,096` games and `64 MiB` of retained generation-job storage (`512 MiB` installation-wide), and Studio encourages forking revisions and experiments.
2. **Studio 1.x Welcome has no search or management:** [SavedChooser](../../apps/studio/src/studio-preview/saved-history.tsx) renders saved games inside a plain `<select>` dropdown with no search, timestamps, archive separation, rename, duplicate, or delete controls, and the in-draft `SavedHistory` popover offers no rename, duplicate, archive, or delete for the open game.
3. **Permanent deletion requires careful SQLite & lease orchestration:** `workspace_runs.source_id` and `workspace_named_revisions.parent_id` use self-referential foreign keys, `workspace_working.selected_run_id` and `workspace_recent.selected_run_id` reference `workspace_runs`, and `generation_jobs` linked by provenance (`$.revision.gameId`) may hold bookmarks, running worker leases, or active export `generation_read_leases`. Blind `DELETE FROM workspace_games` fails FK checks or leaks bookmarked job quota.

## Decisions

1. **Best judgment on design details without a multi-turn brainstorm:** Proceed directly to a tight Upshot plan using the established Studio 1.x and 0.x design systems, asking the owner only if genuinely blocked. (Owner directive, Dec 18, 2026)
2. **Cleanest design without backwards-compatibility shims:** Prefer clean schema, protocol, and UI semantics rather than preserving legacy wire shims or rollback-only complexity. (Owner directive, Dec 18, 2026)
3. **Claude Opus (`claude-opus-5-5`) for independent reviews and `on green` merge policy:** Review the plan draft and slices with `claude-opus-5-5`, and merge the plan and slices on green. (Owner directive, Dec 18, 2026)

## Proposed design

### Schema and storage invariants

- **Soft-archive column:** Add `archived_at INTEGER` (`NULL` = active, Unix timestamp = archived) to `workspace_games` via an idempotent migration in `crates/emotiona-api/src/games/schema.rs` (checking `pragma_table_info('workspace_games')`). Add partial indexes for active owned listing (`(owner_id, saved_at DESC, id DESC) WHERE archived_at IS NULL`) and archived owned listing (`(owner_id, archived_at DESC, id DESC) WHERE archived_at IS NOT NULL`), and replace `workspace_games_public` so public catalog queries exclude archived games.
- **Delete idempotency table:** Add `workspace_deleted_operations (account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, operation_id TEXT NOT NULL, digest BLOB NOT NULL, game_id TEXT NOT NULL, deleted_at INTEGER NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY (account_id, operation_id)) STRICT` so `deleteGame` retries remain idempotent even after the `workspace_games` row (and its cascaded `workspace_operations` rows) are removed. Prune per-account rows beyond the latest 256.
- **Archived-game access and privacy rules:**
  - Archiving sets `archived_at = now`. If `visibility = 'public'`, it also sets `visibility = 'private'` and increments `visibility_revision`, which automatically invalidates all `workspace_revision_shares` entries (`audience_revision` mismatch) and removes the game from public catalog and non-owner recents.
  - Non-owners receive `404 game_not_found` for any archived game or revision (`accessible_game`, `accessible_revision`, `Scope::Public`, `Recent`).
  - Restoring clears `archived_at = NULL`, bumps `saved_at = now`, and leaves `visibility = 'private'` so old games are never silently re-published.
  - While archived, all mutating content/sharing operations (`saveDraft`, `setSelection`, `saveVersionedDraft`, `nameRevision`, `appendRun`, `replaceSwaps`, `setVisibility`, `setRevisionSharing`, `renameGame`) and new revision-backed generation jobs (`jobs::store::revision_material`) fail with `409 Conflict` (`game_archived`). Owners can still inspect (`detail`, `open`, `runs`, `run`, `versionedDraft`, `revisions`, `revision`), `duplicateGame`, restore (`setArchived { archived: false }`), or `deleteGame`.
- **Accurate `saved_at` timestamps:** Update `workspace_games.saved_at = now` on `saveVersionedDraft`, `nameRevision`, `renameGame`, and restore (`setArchived { archived: false }`), and order `Scope::Owned` by `saved_at DESC, id DESC` (and `Scope::Archived` by `archived_at DESC, id DESC`).
- **Lease-safe permanent deletion and quota reclamation:**
  - `deleteGame` verifies ownership (`read::owned_game`), clears cross-table and self-referential FKs (`workspace_working.selected_run_id`, `workspace_recent.selected_run_id`, `workspace_runs.source_id`, `workspace_named_revisions.parent_id`), removes child tables in dependency order, and deletes the `workspace_games` row in one immediate transaction.
  - In the same transaction, `jobs::retention::reclaim_for_game(tx, owner, game_id, now)` locates owned `generation_jobs` whose `input` artifact references `$.revision.gameId = game_id`, removes their `generation_bookmarks`, cancels any `queued` or `running` jobs (`state = 'cancelled', lease_until = NULL, expires_at = now` — safe with active workers because `worker.rs` guards writes on `state = 'running' AND lease_epoch = ? AND lease_until > ?`), expires their `generation_jobs` and `generation_artifacts` rows (`expires_at = now`), runs `retention::expire(tx, now)`, and deletes matching `generation_expired_history` rows.
  - Jobs with no active `generation_read_leases` are deleted immediately, reclaiming `OWNER_BYTES` (`64 MiB`) and `TOTAL_BYTES` (`512 MiB`) quota on the spot. Jobs with an active `generation_read_leases` (e.g., an in-flight export) remain intact until the lease releases or expires, and are reported via `deferredJobs` in the delete receipt.
  - Independent copies (`copyRun`, `copyRevision`, `duplicateGame`) and personal templates (`workspace_studio_templates`) are completely unaffected by archiving or deleting the source game.

### API surface (`/api/games`)

| Operation | Behavior |
| --- | --- |
| `list` | Extend `scope` with `"archived"` (`owned` = active owned, `archived` = archived owned, `public` = active public by others). Add `archivedAt: number \| null` and `hasStudioDraft: boolean` to `OwnerGame`, plus `counts: { active, archived }` on owned/archived list responses. |
| `renameGame` | `{ operationId, gameId, title }`. Owner-only, rejects archived games (`409 game_archived`), validates title, updates `title` and `saved_at`. |
| `setArchived` | `{ operationId, gameId, archived }`. Owner-only, idempotent. Archiving sets `archived_at = now`, flips `public` → `private` (bumping `visibility_revision`), and clears non-owner recents. Restoring clears `archived_at` and leaves visibility `private`. |
| `duplicateGame` | `{ operationId, gameId, title?, visibility? }`. Owner-only (works on active or archived games), enforces `MAX_GAMES`. Creates a fresh active game (default `private`, default title `<title> (Copy)` UTF-8-bounded to `MAX_TITLE_BYTES`) copying the latest Studio 1.x versioned draft + editor (with `origin: { kind: "duplicate", gameId, title }`) and/or legacy 0.x `workspace_drafts` + `workspace_working` (`view = 'targets'`, `selected_run_id = null`). Does not copy runs, revisions, shares, or jobs. |
| `deleteGame` | `{ operationId, gameId }`. Owner-only (works on active or archived games), idempotent via `workspace_deleted_operations`. Permanently deletes the game and runs `reclaim_for_game`, returning `{ gameId, deleted: true, reclaimedJobs, deferredJobs }`. |

### Parallel-work boundary

All slices stay strictly inside `crates/emotiona-api/src/games/`, `crates/emotiona-api/src/jobs/` (`retention.rs`, `store.rs`, tests), `apps/studio/src/games/`, `apps/studio/src/studio-preview/` (`revision-client.ts`, `saved-history.tsx`, `saved-history.css`, tests), `apps/studio/src/studio.tsx`, and new E2E specs. No edits to `crates/emotiona-contract`, Studio Game tabs, `host.tsx`, `shell.tsx`, `showcase/`, or `tour-v1/`.

## Slices

### Slice 1: Backend schema, lifecycle operations, and lease-safe quota reclamation

- **Status:** proposed
- **Merge:** on green

**Outcome** `/api/games` supports listing active vs. archived owned games with search and counts, renaming, archiving/restoring (revoking public/shared-revision access and making archived games read-only), duplicating into an independent active game, and permanently deleting with FK-safe cascading and lease-safe generation-job quota reclamation.

**Changes for members** None directly in the UI yet; server endpoints enforce archived-game isolation and expose `archivedAt` / `hasStudioDraft` metadata on owned game responses.

The slice covers:

- `crates/emotiona-api/src/games/schema.rs`: idempotent migration adding `workspace_games.archived_at`, active/archived owner indexes, updated `workspace_games_public` index excluding archived rows, and `workspace_deleted_operations` table.
- `crates/emotiona-api/src/games/protocol.rs`, `mod.rs`, `store/mod.rs`, `store/read.rs`, `store/revisions.rs`:
  - `Scope::Archived`, `counts` on owned/archived `list`, `archived_at` and `has_studio_draft` on `OwnerGame`, and `saved_at DESC` ordering for `Scope::Owned`.
  - `renameGame`, `setArchived`, `duplicateGame`, and `deleteGame` with strict ownership checks (`404 game_not_found` for non-owners), `operationId` idempotency (`workspace_operations` / `workspace_deleted_operations`), and `409 game_archived` (`StoreError::Archived`) guards on all mutating content/sharing actions.
  - Updating `workspace_games.saved_at` on `saveVersionedDraft` and `nameRevision`.
- `crates/emotiona-api/src/jobs/retention.rs` and `crates/emotiona-api/src/jobs/store.rs`:
  - `reclaim_for_game(tx, owner, game_id, now)` unbookmarking, cancelling queued/running jobs safely against `worker.rs` lease-epoch checks, expiring artifacts, running `retention::expire`, cleaning `generation_expired_history`, and deferring only jobs with active `generation_read_leases`.
  - Blocking `jobs::store::revision_material` for archived games (`g.archived_at IS NULL`).
- Clean implementation without legacy compatibility shims (Decision 2).

**Verify** `cargo test -p emotiona-api` covering:
- Non-owner `404` on `renameGame`, `setArchived`, `duplicateGame`, `deleteGame`, and archived game/revision reads.
- Archiving a public game with shared revisions flips visibility to private, bumps `visibility_revision`, revokes shared revision links, and rejects content writes with `409 game_archived`; restoring keeps it private and re-enables edits.
- `duplicateGame` copies Studio 1.x versioned draft + editor and 0.x drafts into a fresh active game independent of source deletion, and enforces `MAX_GAMES`.
- `deleteGame` succeeds with chained `workspace_runs.source_id`, `workspace_working.selected_run_id`, `workspace_recent.selected_run_id`, and `workspace_named_revisions.parent_id`, is idempotent on retry (`operationId`), rejects mismatched retry digests (`409 operation_id_reused`), immediately reclaims bookmarked/completed/queued/running `generation_jobs` quota when unleased, defers jobs holding an active `generation_read_leases` until lease expiry, and leaves independent copies and `workspace_studio_templates` untouched.

### Slice 2: Typed saved-game client, Studio 1.x Welcome manager, and Draft popover lifecycle

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 1

**Outcome** Studio 1.x members can search, filter (Active / Archived with counts), rename, duplicate, archive/restore, and permanently delete saved games directly from the Welcome screen and from the in-draft popover, with responsive desktop and phone layouts.

**Changes for members** The Studio 1.x Welcome saved-games dropdown becomes a searchable Active/Archived saved-games list with Rename, Duplicate, Archive/Restore, and Delete controls, and the in-draft popover adds Rename, Duplicate, Archive/Restore (including a read-only banner when inspecting an archived draft), and Delete permanently.

The slice covers:

- `apps/studio/src/games/client.ts` and `apps/studio/src/studio-preview/revision-client.ts`:
  - Strict decoders for `archivedAt`, `hasStudioDraft`, `counts`, `LifecycleReceipt`, `DeleteReceipt`, and `Scope = "owned" | "archived" | "public"`.
  - Client methods `renameGame`, `setArchived`, `duplicateGame`, `deleteGame` with stable `operationId` retry support and `game_archived` handling.
- `apps/studio/src/studio-preview/saved-history.tsx` and `saved-history.css`:
  - Replace the `<select>` in `SavedChooser` with a compact, searchable Active / Archived list showing title, badges (`Lines` / `Legacy 0.x`, `Public` / `Private`, `Archived`), last-saved date, Open action, and Rename / Duplicate / Archive or Restore / Delete permanently actions (using Radix Dialog for Rename and Radix AlertDialog for destructive Delete confirmation naming the game and noting permanent removal of draft, named revisions, and associated generation runs).
  - Add Rename, Duplicate, Archive/Restore, and Delete permanently to `SavedHistory` inside the Draft popover. When inspecting an archived game, surface a read-only banner with Restore, Duplicate, and Delete actions. On Delete, call `close()` to return cleanly to Welcome and remove stale `localStorage` keys for that `gameId`.
  - Keep `Shared revision` banner and `PersonalLibrary` intact, preserve compact Welcome layout, and maintain `>= 44px` touch targets on phone widths (`<= 640px`).

**Verify** `corepack pnpm check` plus focused Vitest suites (`apps/studio/src/games/saved-games.test.ts`, `apps/studio/src/studio-preview/saved-history.test.tsx`) covering search, Active/Archived filtering, rename, duplicate, archive/restore, read-only archived draft banner, delete confirmation/cancel/confirm, and error/retry paths.

### Slice 3: Studio 0.x browser and settings lifecycle UI and end-to-end verification

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 2

**Outcome** Legacy Studio 0.x `GameBrowser` and `GameSettings` expose the same Rename, Duplicate, Archive/Restore, and Delete permanently lifecycle flows, and a Playwright E2E spec verifies the full end-to-end saved-game lifecycle on desktop and phone viewports.

**Changes for members** In legacy Studio 0.x, the Open game picker adds an Archived tab and per-row lifecycle controls, and Game settings adds a Manage game section for Rename, Duplicate, Archive/Restore, and Delete permanently.

The slice covers:

- `apps/studio/src/games/save-controller.ts`, `use-saved-games.ts`, and `apps/studio/src/studio.tsx`:
  - Handle `archivedAt` on open owned games (`editable = false` while archived, clear status message, restore re-enables editing), expose rename/duplicate/archive/restore/delete actions, and cleanly leave to Welcome when the open game is deleted.
- `apps/studio/src/games/game-views.tsx`, `game-settings.tsx`, `saved-games.css`, `game-settings.css`:
  - Add **Archived** scope tab (with counts) and owned-row Rename, Duplicate, Archive/Restore, and Delete permanently (Radix AlertDialog) actions in `GameBrowser`; keep Public rows view-only.
  - Add a **Manage game** section in `GameSettings` with Rename, Duplicate, Archive/Restore (confirming public access revocation), and Delete permanently (danger confirmation), responsive on desktop and phone (`>= 44px` touch targets).
- `apps/studio/e2e/saved-game-lifecycle.spec.ts`:
  - Real API + browser verification across desktop and phone widths covering: save a Lines draft → search and find it on Welcome → rename → duplicate (verify independent copy survives) → archive (verify it moves to Archived tab and shared/public access is revoked) → inspect archived read-only & restore → delete permanently (verify removal from list, clean return to Welcome, and quota reclamation).

**Verify** `corepack pnpm check` and `corepack pnpm exec nx run studio:e2e -- apps/studio/e2e/saved-game-lifecycle.spec.ts` plus existing `saved-games` browser specs.

## Considered and set aside

- **Automatic scheduled purge of archived games (e.g. 30-day trash auto-delete):** Adds surprise data loss and background purge edge cases when owners archive experiments to declutter their active list. Explicit soft-archive + explicit permanent delete is predictable and immediate.
- **Preserving `public` visibility across archive → restore:** Silently re-publishing an old game upon restore could expose stale work unintentionally. Flipping to `private` on archive (and bumping `visibility_revision`) reuses existing share-invalidation invariants and forces an explicit opt-in to re-share.
- **Copying full `workspace_runs` and `workspace_named_revisions` history on `duplicateGame`:** Slow, storage-heavy, and muddies run provenance. Copying the latest draft + editor state creates a fast, clean, independent fork; individual historical runs and named revisions already have dedicated `copyRun` and `copyRevision` operations.

## Risks

- **SQLite foreign-key failure during permanent delete:** Mitigated in Slice 1 by clearing `workspace_working.selected_run_id`, `workspace_recent.selected_run_id`, `workspace_runs.source_id`, and `workspace_named_revisions.parent_id` and deleting child tables in explicit dependency order before deleting `workspace_games`, backed by tests with multi-level chains.
- **Deleting a game while an export or worker reads its generation job:** Mitigated in Slice 1 by cancelling active jobs via the existing `lease_epoch` protocol (`worker.rs` ignores stale writes) and delegating physical deletion to `retention::expire`, which preserves any job holding an active `generation_read_leases` until that lease finishes.
- **Merge conflicts with open PRs:** `docs/plans.md` is also edited by open PR #311 (`welcome-live-tour.md`). Slices 1–3 avoid `host.tsx`, `shell.tsx`, `showcase/`, `tour-v1/`, and `crates/emotiona-contract` so parallel work stays conflict-free.
