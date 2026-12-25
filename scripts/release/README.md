# Release archive

CI builds one Linux x64 archive, `emotiona-release.tar.gz`, from source. It
holds the `emotiona-api` binary and the built Studio.

## Layout

Entries have no `./` prefix and no links:

```
bin/
bin/LICENSE
bin/emotiona-api
release.txt
web/
web/index.html
web/.vite/release-history.json
web/...
```

- `release.txt` is the 40-character lowercase commit SHA plus one newline.
- `bin/LICENSE` contains the project's PolyForm Noncommercial 1.0.0 license.
- Every entry is owned by uid 0 and gid 0 (numeric).
- Directories and `bin/emotiona-api` are mode 0750; all other files are 0640.
  Nothing is readable by others, so activation must give the service user's
  group read access to the extracted tree.
- Signed-in `web/index.html` embeds the exact private snapshot as inert JSON.
  The `data-build-kind` attribute marks a `preview` or `release`. Ordinary
  Vite builds omit the stamp and Studio treats them as development builds.
- `runtimeDigest` hashes a sorted JSON manifest of `[path, sha256]` pairs for
  the API executable and browser files. Paths are relative to the archive.
  The digest covers the original Studio HTML and the public sign-in page.
  Archive metadata, `release.txt` and the private `web/.vite/` tree are excluded.

## CI

The `hygiene` job generates history at the full event SHA and summarizes the
predicted or final version, or says "No new version" when the
[version rule](#version-rule) leaves the change out. Docs-only pull requests and
pushes to `main` skip the artifact upload and release verification jobs. A push
to `main` that adds no version skips the release verification jobs. Other changes run
exactly one of two mutually exclusive release verification jobs, each of which
downloads the exact history artifact from `hygiene` in the same workflow run
and validates the history against the checkout before building. On a
release-only rerun that ID still identifies the original successful upload.
If it has expired, rerun the full workflow to regenerate it.

- **`release`** (non-docs pushes to `main` that get a version, plus pull requests that touch
  Rust, release scripts, CI workflows, or other non-Studio-only paths): builds
  both `emotiona-api` and Studio clean from source every time on Ubuntu 24.04
  with Node, Rust and pnpm pinned by the repository, frozen dependency
  lockfiles, GCC 13, and remapped compiler paths. It compares the unstamped
  runtime bytes across two independent build directories and Git revisions
  (the second one proves the [version rule](#version-rule)), then packages
  the original build, recomputes the digest from its extracted archive, and
  smoke-tests it. Only pushes to `main` upload the archive, as the artifact
  `emotiona-release-<run attempt>`, kept for 7 days. The job outputs
  `artifact-name` and `artifact-id`; both are empty on pull requests.
- **`release_studio_preview`** (pull requests where `docs_only`, `rust_changed`,
  and `release_changed` are all `false`): skips Rust compilation by downloading
  the current run's `browser_api` binary on Ubuntu 24.04, runs
  `build.sh --studio-only .` and `reproducibility.sh --studio-only .` to verify
  Studio reproducibility and Tailwind non-runtime isolation across two
  independent checkouts, packages the preview archive with `BUILD_KIND=preview`,
  verifies the stamp, and runs `smoke.sh`. It never runs on pushes to `main`,
  uploads no release artifact, and is never consumed by `deploy`.

## Version rule

Every merge gets a version until `apps/emotiona/release-rule.json` exists. That
file holds two lists of Git path patterns, `include` and `exclude`. A commit on
`main` gets a version, a release and a deploy when it changes a path that matches
`include` and not `exclude`. The commit type does not matter.

- [rule.ts](rule.ts) decides. Each commit is judged by the rule in its own tree and
  the one in its first parent, and counts if either says so. A commit also counts
  when only one of the two has a rule, so adding or removing the file gets a version.
- `node scripts/release/rule.ts state <commit>` prints `counted` or `uncounted`, or
  `off` when there is no rule. It needs full history, and it stops on a broken rule file.
- `apps/emotiona/runtime-packages.json` lists the npm packages that Studio and the
  consumer SDK use at run time. `pnpm-lock.yaml` does not count, but this list does.
  After a dependency change, run `node scripts/release/runtime-packages.ts write`. With
  the rule on, CI fails when the list is out of date.
- `reproducibility.sh` proves that what the rule leaves out does not ship. Its second
  build has none of those tests and documents, changes the files in the tooling
  folders, and must still produce the same bytes. It uses
  [draft-rule.json](draft-rule.json), which fits today's folders, until the rule file exists.

[fixtures/release-rule.json](fixtures/release-rule.json) is the rule planned for the
new folders. The tests use it.

## Scripts

Run these on Linux with Node, bash, curl, tar and python3. For the source
build, also install the versions of Rust and pnpm specified in the repository,
Corepack and GCC 13. Generate a SHA-bound `history.json` as described in
[the history CLI guide](HISTORY.md). Use `preview` in place of `release` for a
pull request test merge.

```
bash scripts/release/package.sh <binary> <web-dir> <sha> <output.tar.gz> <history.json> release
mkdir extracted && tar -xzf <output.tar.gz> -C extracted
node scripts/release/stamp.ts verify <history.json> <sha> release extracted
bash scripts/release/smoke.sh extracted <sha>
bash scripts/release/test-smoke.sh
node --test scripts/release/history.test.ts scripts/release/rule.test.ts scripts/release/stamp.test.ts
node --test scripts/release/runtime-packages.test.ts
```

`smoke.sh` copies the extracted archive into a temporary release folder laid out like
the server's, starts the binary from there with production-like settings and
creates a root account (`smoke-root`) in a temporary `EMOTIONA_DATA_DIR`, then
checks the layout (including `web/sign-in.html` and `web/.vite/manifest.json`),
`/api/health`, that a signed-out `/` is `web/sign-in.html` with
`Cache-Control: no-store`, that a plan request without a session gets 401,
sign-in, that the signed-in `/` is `web/index.html` with
`Cache-Control: no-cache`, the plan request with the session, and SIGTERM
shutdown. It also requires `/api/changelog` to refuse a signed-out request and to
return 200 with the packaged history for a signed-in one, with this release as the
newest entry. The server answers 503 when the newest entry is another commit.
`test-smoke.sh` tests both scripts against a python stub and needs no Rust
build.

To audit clean builds in a checkout with dependencies installed and no
existing build outputs, run `bash scripts/release/build.sh .` followed by
`bash scripts/release/reproducibility.sh .`. The audit builds a temporary
copy of the committed sources at an independent Git revision. Pass
`--studio-only` to both scripts (`build.sh --studio-only .` and
`reproducibility.sh --studio-only .`) to skip Cargo and audit only the Studio
build against an existing executable `target/release/emotiona-api`.

`smoke_plan_request` in `smoke.sh` signs in through `POST /api/auth/login`
(with a same-origin `Origin` header) and sends the session cookie it gets back
with the plan request. It reads `docs/emotiona/solar-ridge/service/examples.json`, or the file named
by `EMOTIONA_SMOKE_EXAMPLES`.
