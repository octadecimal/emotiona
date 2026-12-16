# Studio revisions and experiments

**Status:** proposed

Part of the [Studio 1.x design](../studio-design/README.md). No work selected.

[Planning index](../plans.md) · [Integration and ownership](../studio-design/roadmap.md)

**Goal** Save and compare reproducible studies and reuse validated components.

## Why

Changing a paytable can change feature flow. Previous results must remain attributable even when the draft moves on.

## Decisions

1. Keep drafts, immutable revisions, jobs and results distinct. (2026-12-15)
2. Preserve private ownership and original saves. Support comparison, parameter sweeps and reusable components. (2026-12-15)

## Slices

### Slice 1: Revision persistence

- **Status:** merged in #171
- **Depends on:** studio-foundation/2
- **Merge:** on green

The [games service](../studio-design/revisions.md) persists versioned Lines drafts, immutable named revisions and their versioned mathematical dependencies. Studio's original saves and public game links continue to use the existing workspace protocol.

Rules:

- Autosave carries the last acknowledged draft version. Retry a lost response with the identical operation and ID. A stale version requires reading and reconciling the latest draft before saving again.
- Freeze original source and exact resolved math when naming a revision. Deduplicate source and canonical math within the game and keep parent links within that game.
- Require frozen math identity and versions to reuse dependent evidence. Require a matching target identity for target-dependent evidence too. Presentation edits preserve math identity.
- Guard drafts and history by game ownership. Guard shared revision material and new copies by the game's current audience and the revision share. A digest does not grant access.
- Revoking a share or making its game private blocks future reads and copies. Previously authorized copies are independent private drafts.

### Slice 2: History and retention

- **Status:** in progress
- **Depends on:** Slice 1, studio-shell/1, studio-generation/3
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Saved games reopen with explicit result availability (Decisions 1, 2).

**Changes for members** Reopen drafts, protect results and see why a run is stale.

Restore stage, selection and revision. Offer fork, compare and selective adoption with validation and undo. Keep summaries and provenance. Display measured bytes, configured quotas and expiry. Honor the shared studio-generation/2 artifact ledger. Protect bookmarks, live jobs and leased downloads from collection. Test concurrent download and expiry with a simulated lease. Refuse new heavy work safely when full.

**Verify** Test stale saves, fork isolation, a public copy and cleanup during replay. An expired trace retains its summary and cannot be exported as verified.

### Slice 3: Compare Runs and Parameter Sweep

- **Status:** in progress
- **Depends on:** Slice 2, studio-analysis/1
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Two experiment views share analysis navigation and jobs (Decisions 1, 2).

**Changes for members** Compare two runs or explore a parameter without overwriting your game.

Align run identities, methods, units and sample uncertainty. Flag incompatible comparisons. Vary one named parameter within declared bounds on isolated copies. Preview total cost, allow cancellation and retain partial provenance. Adopt selected values through the ordinary draft validator.

**Verify** Sweep three values with a locked neighbor. Reproduce the center run, cancel midway and verify the source revision stayed unchanged.

### Slice 4: Personal library and imports

- **Status:** in progress
- **Depends on:** Slice 2, studio-game/7
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** Designers reuse independent copies with mapped references (Decision 2).

**Changes for members** Save a template or reuse parts of another authorized game.

Import versioned definitions and bounded CSV or sheet data with explicit units and preview. Resolve symbol, line, strip, paytable, mix and constraint dependencies. Validate duplicates, external references and formulas before an atomic copy. Keep origin metadata without granting access to the source.

**Verify** Round-trip mixed-length reels, reject a missing symbol and hostile formula and fork a shared template. Source edits never mutate copies.
