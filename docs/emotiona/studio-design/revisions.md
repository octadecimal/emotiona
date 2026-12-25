# Studio Lines revisions

Authenticated clients use the existing `/api/games` endpoint and its version 1
envelope. Get the account context with `GET /api/games`, then POST
`{"version":1,"context":"…","operation":{…}}`. Every operation below takes an
existing `gameId`. Studio 1.x saves use their own draft version. The existing
workspace's drafts, runs, selection and public links keep their original format.

| Operation `type` | Additional input | Result |
| --- | --- | --- |
| `versionedDraft` | | `draftVersion`, exact `definition` source and `dependencies`. A new draft has version 0 and null source and dependencies. |
| `saveVersionedDraft` | `operationId`, `expectedDraftVersion`, `definition` | The committed `draftVersion` and its `dependencies`. |
| `nameRevision` | `operationId`, `expectedDraftVersion`, `name` | The new `revisionId` and the frozen `draftVersion`. |
| `revisions` | Optional `before` cursor from `next` | Up to 20 revision summaries, newest first, and a nullable `next`. Each has `shareVersion`, `shared` and `showOwner`. |
| `revision` | `revisionId` | The revision summary, exact `definition` source and frozen `canonicalMath` string. While the revision is shared with `showOwner`, also `gameTitle` and `ownerUsername`. |
| `setRevisionSharing` | `operationId`, `revisionId`, `expectedVisibilityRevision`, `expectedShareVersion`, `shared`, optional `showOwner` | The committed `shareVersion`, `shared` and `showOwner` state. Sharing starts at version 0. |
| `copyRevision` | `operationId`, `revisionId`, `title` | A new private `gameId` and its draft version. |

Autosave sends the latest acknowledged version and a fresh operation ID for each
new change. Retry an interrupted request with the same serialized operation and
ID. A successful retry returns the original receipt. A stale version returns
409 with `game_revision_conflict`. Read the latest draft, preserve the local
edit for reconciliation, and use a fresh operation ID when sending the
reconciled change. Arbitrary source text up to 256 KiB can be saved while the
author is editing. Naming requires a valid [Lines definition](../../../libs/emotiona/contract/RESOLUTION.md).
Each game can hold 128 immutable named revisions. Each revision after the
first points to the previous named revision in the same game.

The server records `snapshotVersion`, `definitionVersion`,
`evaluatorVersion`, `streamVersion`, `mathHash` and nullable `targetHash`.
Reuse math-dependent evidence only when its pinned math identity and versions
match the current valid draft. Target-dependent evidence also requires a matching
target identity. The supplied target digest identifies the input the author
claims to reference. It does not verify a target artifact or a result.
An incomplete definition has null dependencies. A label change preserves the
math key. A changed effective payout changes it. The games service stores
canonical math and identical source once per game. Digest values carry no
access rights.

Owners alone can read drafts, list revisions, name them or change sharing.
The owner can share a particular frozen revision while its game is public.
A share exposes the whole frozen definition, including dormant modes and
presentation. Other signed-in members need both the game ID and revision ID.
They can read and copy that revision while its share is active. Revoking a share
blocks further reads and new copies immediately. Setting a game to private
invalidates its revision shares; making that game public again requires fresh
revision shares. Previously authorized copies are independent private drafts
owned by their recipients. Public revision responses omit parent and draft
identifiers. A job or other consumer can keep authorized canonical input bytes
and dependency versions in its own storage.

`showOwner: true` lets anyone who can open the shared revision see the game's
current title, including later renames, and the owner's username. The response
never includes an email address. Without `showOwner`, `revision` omits
`gameTitle` and `ownerUsername`, for the owner too. Each `setRevisionSharing`
request replaces the choice: omitting the field or sending `shared: false`
clears it, and `shared: false` with `showOwner: true` is invalid. Making the
game private ends the disclosure with the share. Only the owner sees
`showOwner`, in revision summaries and sharing receipts. A receipt stored
before the option existed has no field, so read it as false. Studio's Share
dialog sends `showOwner` after listing what the link shows. Shares made before
the option, or by a client that omits it, name neither.
