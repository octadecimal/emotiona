# Baseline before the Slotbench move

[`baseline.json`](baseline.json) records how Emotiona behaved before the repository rename and the move, for [Slotbench monorepo](../../slotbench-monorepo.md). It was taken on Dec 25, 2026 at commit `e3f5a63b`, when dev and production ran the releases it names.

## Take it again

```sh
node scripts/ci/baseline.mjs --commit <sha> --out <file>
git diff --no-index docs/plans/evidence/slotbench-monorepo/baseline.json <file>
```

`--commit` defaults to `origin/main`. The script needs a full clone, Node, Corepack and a signed-in `gh`. It builds only Studio, so it needs no Rust toolchain. It only reads: signed-out GET requests, the GitHub API and `deploy.sh select-promotion`. It takes about four minutes.

Two runs at the same commit give the same file while dev keeps the same release and GitHub keeps the job logs, which it drops after 90 days.

## What it holds

| Key | Content |
| --- | --- |
| `studio` | SHA-256 of every file Vite builds from a clean LF export of `commit`, before stamping. Paths are relative to `dist`, so they do not depend on where Studio lives. |
| `versions` | The version list `scripts/release/history.ts` generates for `commit`. |
| `dev` | The release, and the status, chosen headers and body hash of its signed-out routes and public assets. |
| `production` | The release. |
| `promotion` | What `deploy.sh select-promotion` finds for dev's release. |
| `ci` | The last ten green first-attempt runs of each kind created up to `commit`'s time, with their medians. |

Run kinds in `ci`:

- `studio`: a pull request that took the Studio release preview.
- `rust`: a pull request that ran the Rust checks and the full release rehearsal. Changes to CI count here too.
- `docs`: a pull request that ran only the quick checks.
- `main`: a push to `main` that built a release. Documentation pushes and other pushes without one are left out.

`elapsedSeconds` runs from the run's start to its last job, and `runnerSeconds` adds up the jobs. `rustCache` is what each job's log reports: `warm`, `partial`, `cold`, `binary` (the compiled browser API was reused), `unused` or `unknown`. `coldRust` marks a run with a cold cache. The `release` job always compiles without a cache.

## Comparing

The build was made on Windows. Dev's public Studio files, built on Linux by CI, matched it byte for byte, but compare two records from one platform. `builtWith` names it.

`commit`, `repository` and the releases are expected to differ after later merges and the rename.
