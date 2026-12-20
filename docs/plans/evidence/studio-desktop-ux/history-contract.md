# 4 · Saved-game history contract

**Draft 1 · Owner decision pending.** Should Studio use the stored game link as its only proof of association, while keeping older revision metadata available for manual history? I recommend yes. Two saved games can have exactly the same math. A matching snapshot tells us what was run, but only an explicit link tells us where it belongs.

## One additive field

Keep the authenticated GET `/api/generation/history` account-wide. Return `gameId` on every live and expired row, either the stored lowercase UUID v4 or JSON null. Keep the account implicit in the authenticated session. No owner parameter, new permission, public lookup or game join. A revision share never grants access to its creator’s runs.

A linked draft may have no named revision. For example, this abbreviated row belongs to Orchard Free Spins even if another game has identical inputs.

```json
{
  "id": "384dec58a2c447a58d81e88afeec1183",
  "gameId": "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
  "createdAt": 1797802200,
  "expiresAt": 1797888600,
  "state": "succeeded",
  "seedCount": 10000,
  "cursor": 6653,
  "available": true,
  "bookmarked": false,
  "bytes": 1417961,
  "failure": null,
  "provenance": { "revision": null }
}
```

The full row also includes `snapshotHash`, nullable `inputDigest` and `resultDigest`, and existing provenance when recorded. Times are Unix seconds. Seed count is the budget, cursor is progress. Keep the existing envelope with runs, measuredBytes, reservedBytes, ownerQuotaBytes, installationQuotaBytes and retentionSeconds. Do not invent names, retention deadlines or retained caps from this response.

## Reading the link

| Stored gameId on the wire | Valid revision provenance | Association for later consumers |
| --- | --- | --- |
| A | None, including null provenance | A, linked draft |
| A | A with a revision ID | A, named revision |
| A | B with a revision ID | Conflict, no trusted game |
| null | Any or none | No trusted game |
| Field missing from an old response | Any or none | Unknown, no trusted game |
| Invalid ID or malformed revision | Any | Reject malformed history |

Keep the raw stored link separate from revisionGameId and revisionId. Derive a nullable associatedGameId and distinguish missing, null and conflicting evidence for tests and future readers. Even a valid revision alone stays descriptive. Never infer the link from sourceJob, a hash, the open game, title, local selection or an account match. The tradeoff is that older revision-only results remain manual until a later decision. The alternative of trusting a revision fallback could associate a row the server did not link.

**Preserve today’s UI.** The existing RunHistory filter and “Account run” copy use revision provenance. Leave that projection based on revisionGameId for this contract-only change, including its null-or-current-game filter, so adding metadata cannot hide previously listed rows or change selection. Keep account-only evidence manually accessible under the existing checks. The new association is separate data for future work. A link alone never selects, verifies or unlocks anything. Slice 5 owns selection, 8 the history surface, 11 names.

## Implementation boundary for a later build

- Follow the existing creation path through `generation/generate.tsx` and `runs/client.ts` submitGeneration. A saved non-ephemeral draft can send gameId. In `jobs/input.rs` and `jobs/store.rs`, submission validation checks agreement, enqueue_run_for_game resolves source inheritance or named revision or direct link, then checks ownership and active-game state. Preserve creation, idempotency, private copies, archive, purge and ephemeral rules. Never rewrite artifact inputs to add a game link.
- In `crates/emotiona-api/src/jobs/history.sql`, generation_live_history already exposes j.game_id. The archive trigger copies it into generation_expired_history, which keeps up to 256 summaries per owner. No migration or backfill. In `jobs/history.rs`, append game_id to both UNION ALL projections after available, add game_id as Option<String> to Run, and read column 14 in summary. Keep available at 13, the serde camelCase mapping with explicit null, both owner predicates, authorization, quotas and ORDER BY created_at DESC, id DESC across the union. Preserve that order in the reader, including same-second ties.
- Preserve live availability exactly. No expiry, a future expiry or a bookmark keeps a live row available. It may still lack a result. An elapsed unbookmarked live row can remain visible before cleanup with both digests suppressed. Archived summaries keep identity, timestamps, budget, cursor, outcome, snapshot and provenance, with available and bookmarked false, bytes zero and both digests null. Neither unavailable case enables evidence actions.
- Move requestHistory, readRun, sweep parsing and the validated history types into `apps/studio/src/runs`. Use the same reader for initial load, refresh and the pre-selection reread in `studio/run-history.tsx`. Preserve no-store, AbortSignal and 401 handling. Keep view formatting, current-draft identity, bookmarks, artifact verification and HistoryRunSelection in Studio. Games and runs are peer modules under module-layers.mjs. Put any shared primitive validators in a permitted lower layer such as model, or use local validators in runs. Avoid a runs → games import.
- Decode unknown JSON. Validate the envelope, maximum 320 rows, nonnegative safe integers including createdAt and nullable expiresAt, booleans, state and nullable failure text, 32-character lowercase hex run IDs, 64-character lowercase hex digests, UUID v4 game and revision IDs, and all current sweep limits. Keep targetHash, planHash, sourceJob and sweep data, including the legacy missing-parameterKind fallback. Accept absent gameId from older servers and ignore additive fields outside strictly validated subobjects. Distinguish absence from a present invalid value. Old servers already emit createdAt. Fix incomplete test constructors instead of defaulting missing times to now.
- Keep the manual selection checks for state, both available artifacts, strong ETags, size, bytes, driver, snapshot, fresh availability and digests, and the current account. No artifact, permission, recovery, selection, UI or export changes.

## Evidence required before acceptance

1. Cargo tests with two signed-in owners and two identical drafts under different game IDs. Verify direct, named-revision, source-derived, unlinked and expired rows, the same run ID across owners where allowed, and a shared revision. Neither account may see the other’s rows, links or evidence. Recheck anonymous rejection, wrong-owner submission and conflicting creation, and exclusion of ephemeral and purged jobs.
2. Freeze time and interleave live and archived IDs. Assert descending time then descending ID, retained links across expiration, a bookmarked survivor, the elapsed-before-cleanup case, null digest suppression and unchanged quotas, retention and artifact bytes.
3. Reader fixtures for every row in the table, old payloads, missing timestamps, malformed IDs and digests, invalid booleans, counts, provenance and sweeps, and unknown additive fields. Update both run-history.test.tsx fixture families. Check both list and reread use the same decoder. Retain weak ETag, expired evidence, account-switch, manual account-run and bookmark regressions.
4. In generation-service and saved-history, save A, generate from its draft, inspect authenticated history and compare the exact gameId, then repeat for identical B and another account. Verify the link survives expiry, manual behavior stays the same and no run is selected automatically by this change.

**Approval would settle this data contract only.** No implementation, migration or selection change is included in this draft.