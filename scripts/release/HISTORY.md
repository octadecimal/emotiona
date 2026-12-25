# Audit the release history

Use Node 24 from `.nvmrc` and a full clone. Run the offline tests at the
repository root with `node --test scripts/release/history.test.ts`. They
use temporary Git repositories and recorded metadata.

## Replay a checkpoint

Live generation needs a GitHub token with read access to contents and pull
requests. In a fresh PowerShell session with GitHub CLI signed in, run

```powershell
git fetch origin main
if (!$env:GITHUB_TOKEN) { $env:GITHUB_TOKEN = gh auth token }
$checkpoint = git rev-parse c86955d
$tip = git rev-parse origin/main
$old = node scripts/release/history.ts $checkpoint | ConvertFrom-Json
$new = node scripts/release/history.ts $tip | ConvertFrom-Json
$old.entries.Count
$old.entries | Where-Object { $_.pr -in 1,2,9,8,38,46,49,48 } |
  Select-Object pr, version, @{Name='commits';Expression={$_.subjects.Count}}
$new.entries[0]
Compare-Object ($old.entries | ConvertTo-Json -Depth 5) `
  ($new.entries[-50..-1] | ConvertTo-Json -Depth 5)
```

The checkpoint has 50 entries including the root. PRs #1 and #2 have no
suffix in Git and map to 0.0.1 and 0.0.2. PR #9 at 0.0.6 precedes #8 at
0.1.0. PRs #38 and #46 have 13 and 2 original subjects. PRs #49 and #48
landed at 0.18.1 and 0.19.0. The newer history starts at `$tip` and the
comparison prints nothing when the checkpoint is unchanged.

[integrations.json](fixtures/integrations.json) records the 49 integrations
through that checkpoint in first-parent order. It pairs Git's full SHAs
with merged PR numbers and original non-merge subjects from GitHub. The
tests compare the generator with this record. Generation always walks to
the requested revision, including merges after the checkpoint.

[versions.txt](fixtures/versions.txt) records the version of every commit on `main`
when the version rule was added. A test fails if a code change would rewrite any of
them. The versions are published, so fix the code instead of the record. To cover
newer commits, append their lines and leave the existing ones alone.

## Leave commits out

With a [version rule](README.md#version-rule), a commit that does not count has no
entry, and the next version continues from the last one. It still needs a merged pull
request like every other commit. A rebased pull request counts when any of its commits
does. A pull request preview always has its provisional entry, so its release rehearsal
works.

## Preview a pull request

Use the test merge SHA and the head SHA from the same pull request event.
Both must be full lowercase Git SHAs, available in the checkout.

```sh
node scripts/release/history.ts "$GITHUB_SHA" --pr "$PR_NUMBER" --head "$PR_HEAD_SHA"
```

The first entry describes the provisional change. Its SHA is the test merge
and the second entry identifies the exact base it used. The prediction
uses the strongest non-merge commit introduced by the test merge. A squash
uses its landed message, so its version can differ even on the same base.
Always regenerate for the actual push to `main`.

## Reconcile an exceptional landing

Prefer squash merges. An unmatched SHA blocks generation even when its
subject has no PR suffix. First check GitHub for missing metadata. If a
direct commit or rebased PR was intentional, review a change to the
`reviewedHistory` map in [history.ts](history.ts). Key it by the lowercase
repository name. Use `direct` for verified full commit SHAs or `rebases`
for a list of inclusive `{ first, last, pr }` ranges. The final SHA must
match GitHub's merged PR. A range gets one version at its final commit.
The CLI does a fresh reconciliation on each invocation and has no
persistent cache.

## Output

The CLI writes one JSON object with an `entries` array, newest first. Each
entry carries the integration SHA, version, commit calendar date, summary
and original subjects in PR order. The numeric `pr` is absent for the root
and verified direct commits. Consumers can link those SHAs to commits in
`octadecimal/slotbench`. Treat all summaries and subjects as plain text.
Only first lines are displayed. Email addresses are replaced with `[email]`.

The [sample packaged snapshot](fixtures/release-history.json) also includes
`runtimeDigest`. The example digest is synthetic. Packaging supplies the
actual digest from shipped bytes.
The history generator cannot compute it from commit metadata.
