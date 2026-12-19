# CI performance

**Status:** active

This plan covers task caching, browser test sharding, and skipping CI work that a change can't affect. Slices 1 to 3 have merged. On Dec 19, 2026 the owner approved building Slices 4 and 6. Slice 5 waits for its gate and isn't authorized.

[Planning index](../plans.md) · [Frontend and Rust build isolation](frontend-rust-isolation.md) · [CI and test reliability](ci-reliability.md) · [Retire Studio 0.x](retire-studio-0x.md)

**Goal** Reuse verified task results across CI runs and run independent browser journeys in parallel while preserving the required `check` and the docs-only fast path.

## Why

Emotiona runs Cargo checks through Nx and Studio browser journeys through Playwright. In [the main run for 93a9d25](https://github.com/octadecimal/emotiona/actions/runs/49526165535), the workspace step took 3 minutes 22 seconds and the Studio browser step took 5 minutes 42 seconds, including setup.

## Decisions

1. Adopt remote caching and browser sharding for Emotiona (user, December 14, 2026).
2. Benchmark sharding against the 25 Studio spec files at `93a9d25` and include newer journeys in the implementation. The desktop and narrow-phone projects use isolated test data. Measure end-to-end elapsed time and total runner minutes, including setup and the final required check. Keep the unsharded path if no measured configuration reduces elapsed time.
3. Target a private cache endpoint at `https://emotiona:8443` on the existing tailnet, configurable for the host's certificate name. Use a dedicated cache-only runner identity and service account, separate from deployment credentials. Require verified GitHub OIDC claims for `octadecimal/emotiona`, `.github/workflows/ci.yml`, the cache audience and a push to protected `refs/heads/main`. Deny PR and fork access. Keep the cache disabled when unconfigured.
4. Use a separate cache directory and quota outside application data, backups and releases. Retain entries for up to seven days with a hard 1 GiB total cap including temporary writes. Refuse uploads safely when full. Allow no new paid services. Confirm disk headroom, tailnet access and TLS before enabling anything. Infrastructure changes and activation require separate approval. Verify the implementation against a disposable endpoint first.
5. Skip the full Rust checks on `main` when Rust matches a live release that passed CI. This replaces that part of Decision 2 in [Frontend and Rust build isolation](frontend-rust-isolation.md) (user, Dec 19, 2026).
6. Benchmark six browser shards before choosing specs by area. Merge Slices 4 and 6 on green (user, Dec 19, 2026).

## Slices

### Slice 1: Make deterministic checks cacheable

- **Status:** merged in #117
- **Merge:** on green

Nx now reuses successful Rust format, lint and typecheck results locally. An isolated regression test checks cache hits, forced runs, invalidation and failure reporting.

Rules:

- Include Rust sources, tests, manifests, lockfile, toolchain, platform and configuration in cache decisions. Include external fixtures for checks that compile the tests. Run Cargo again when overrides make reuse unsafe.
- Keep the mixed Rust test suite uncached because it exercises host networking, filesystem permissions and timing. Keep the build uncached until a clean workspace can restore its artifacts.

### Slice 2: Share Nx results across trusted CI runs

- **Status:** merged in #162
- **Depends on:** Slice 1
- **Merge:** on green

CI can reuse successful Nx results across protected main pushes when the private cache is configured. The disposable endpoint tests verify cache hits across workspaces, fallback on rejected access and invalid entries, and capacity under concurrent uploads. Live activation requires separate approval.

Rules:

- Restrict cache access to the opted-in, protected-main workspace job using verified GitHub OIDC claims and a dedicated cache-only tailnet identity.
- Accept only immutable, successful outputless results. Retain entries for up to seven days and reserve space for pending uploads within the 1 GiB cap.
- Treat cache failures as misses or skipped uploads and preserve the task's exit status. Keep the remote cache off by default and keep release and deployment builds uncached.

### Slice 3: Shard browser journeys

- **Status:** merged in #160
- **Depends on:** solar-ridge/3
- **Merge:** on green

The two-shard workflow reached the required check in 13m 11s, down from 19m 54s for the comparable unsharded PR with the same Studio source. Gate jobs consumed 23m 53s of runner time, up from 19m 36s. These first-attempt measurements include setup and aggregation. [Unsharded run](https://github.com/octadecimal/emotiona/actions/runs/49667082279), [two-shard run](https://github.com/octadecimal/emotiona/actions/runs/49676740670).

Rules:

- Run Studio browser journeys once across two isolated shards. Keep failure traces separate for each shard and attempt.
- Require both shard jobs to succeed and cover the complete unsharded desktop and narrow-phone inventory exactly once. Reject empty shards and any skip outside the documented project exceptions.
- Keep the required check on the aggregator. Docs-only changes require successful hygiene and skip workspace and browser jobs. Forward the hygiene job's release-history artifact to the release job.

### Slice 4: Skip Rust checks on `main` when Rust is unchanged

- **Status:** in progress
- **Merge:** on green

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/467 (50282f321b09a064d29b9b0bef02f253bf24985e) on Dec 19, 2026.

**Outcome** A push to `main` whose Rust inputs match the live release's skips the Rust checks and still deploys a release built from source.

This replaces part of an earlier decision. [Frontend and Rust build isolation](frontend-rust-isolation.md), Decision 2 (user, Dec 18, 2026), says: "On `push` to `main`, keep full Rust checks, full `deploy_checks`, and full from-source `release` builds whenever `docs_only` is `false` as defense-in-depth." Decision 5 replaces only "full Rust checks", there and where that plan repeats it. `deploy_checks` and the clean double build in `release` still run on every push to `main` that isn't docs-only.

Pull requests don't have to be up to date, so `main` is the first place merged changes are tested together. Comparing a push only with its previous commit would be unsafe: a Rust commit could fail on `main`, and the next Studio commit would skip Rust and deploy it. The comparison has to start from a commit that already passed.

The slice covers:

- **Reference:** In `scripts/ci/changes.sh`, compare `HEAD` with the live release that `/api/health` reports, as docs-only pushes already do. A deployment requires `check` and `release` to pass. So the live release either passed the Rust checks or had the same Rust inputs as an earlier release that did.
- **Proof that it passed:** An operator can activate a release by hand, and `release` uploads its archive even when `check` fails. So confirm the live commit through the GitHub API before trusting it. Look up the current run's workflow ID, as `deploy.sh` does, and find that workflow's push run on `main` for the live commit. Read every page of its jobs. The latest attempt of both `check` and `release` must have succeeded. An earlier success doesn't count, because a full rerun can take the docs-only path and pass `check` without running Rust. If several runs match, at least one must meet the whole rule by itself. The `hygiene` job needs `actions: read`, and the step that runs `changes.sh` needs the token.
- **When Rust is unchanged:** Reuse the path list in `classify_pr_changes`. Set `rust_changed=false` only if something differs from the live release and all of it is in that list. An empty difference still runs everything, as it does today. Keep `deploy_changed` and `release_changed` true on `main`.
- **When in doubt, run everything:** This applies when deployment is disabled, the live release can't be read, it isn't an ancestor of `HEAD`, its run can't be confirmed, or any other path differs.
- **Workflow:** Run `check:studio` whenever `rust_changed` is false, on `workspace` and `workspace_trusted` alike. The other Rust steps in those jobs already use the flag. `release` is gated by event, so it doesn't change.
- **Required check:** `checkJobs` sees only the flags today, so it would accept a wrong `rust_changed=false`. When `hygiene` skips Rust on a push, it also outputs the commit it compared with. The `check` job fetches full history and confirms for itself that this is a push to `main` with deployment enabled, that the commit is an ancestor with a passing run, and that only listed paths differ. It requires the other two flags to be true, and still rejects every other false flag outside pull requests.
- **Docs:** Update the description of `changes.sh` in `deploy/ci/README.md`.

These cases need no extra handling:

- **Merges close together:** While a Rust change waits to deploy, later pushes also run the Rust checks.
- **Reverts:** Reverting an undeployed Rust commit leaves nothing different from the live release, so that push runs everything. The next Studio-only push can skip Rust. Reverting a deployed Rust commit runs the checks.
- **Reruns:** Rerunning failed jobs keeps the first attempt's flags, which stay valid because they compare two fixed commits. A full rerun compares again, and runs everything if a newer release is live.
- **Shared fixtures:** Files under `crates/` and JSON under `docs/` aren't in the path list, so changing them runs the Rust checks.

Two gaps remain. The Rust version is pinned in the repository, but a new runner image isn't, so a test that it breaks would surface at the next Rust change. An intermittent Rust failure also gets fewer chances to appear. `release` still compiles the service and smoke-tests it on every deployment.

In a replay of 54 recent full runs on `main`, 37 pushes changed no Rust. Of those, 23 would have skipped the checks, and the other 14 followed a Rust change that wasn't live yet. Projected from those 23 runs, the median time to finish deployment falls from 13m 50s to about 7m 20s. For [#459](https://github.com/octadecimal/emotiona/actions/runs/50489290180), where the workspace job took 1,196 seconds and the slowest browser shard 406, it falls from 21m 19s to about 8m 30s. These are projections that assume a 280-second workspace job.

**Verify** `corepack pnpm check`, `node --test scripts/ci/changes.test.mjs scripts/ci/check.test.mjs`, and `bash deploy/ci/test-deploy.sh`. Push-event tests cover:

- A Rust commit that failed on `main`, then a Studio-only commit: Rust runs.
- A Studio-only commit on top of a confirmed live release: Rust is skipped, and the deploy and release flags stay true.
- A live release that can't be read, isn't an ancestor, or has no passing run, and disabled deployment: everything runs.
- A live commit whose first attempt passed `release` and whose full rerun passed only `check`: everything runs.
- A wrong `rust_changed=false` with a changed Rust file, a commit that isn't an ancestor, or no reference commit: `check` fails.
- Reverts of an undeployed and a deployed Rust commit, each followed by a Studio commit.
- A changed fixture under `crates/` or `docs/`, and a path outside the list: Rust runs.

This slice's own merge changes CI files, so it runs everything. After the next Studio-only merge, confirm that the Rust steps were skipped, `deploy_checks` and `release` ran in full, and the site serves the new commit. Record the time to finish deployment for three such merges and compare it with the figures above.

### Slice 5: Run only the affected browser specs on pull requests

- **Status:** proposed
- **Depends on:** Slice 6, retire-studio-0x/13
- **Gates:** a replay of the first 20 pull requests that change `apps/studio/` and merge after the whole retire-studio-0x plan, including any that also change Rust, shows that half or more would run a subset

**Outcome** A pull request that changes only one area of Studio runs that area's browser specs and a core set. Every push to `main` that isn't docs-only still runs the full suite before deployment.

The projected benefit is small. These figures come from replaying the last 40 merged pull requests that changed Studio, with today's folders mapped to the new layout, an estimated spec table, and test durations from one CI run. Of the 40, 11 would have run a subset. Eight changed Rust or other shared inputs, and 21 changed shared Studio folders, configuration or browser-test helpers. Browser test time would fall by about 22% overall. For those 11, the median run would go from about 7m 0s to 5m 15s, where the workspace job becomes the slowest part. Averaged over the pull requests that changed no Rust, that is about 37 seconds each. The gate repeats the replay once the new layout is in use. It waits for the whole retirement plan because that plan's extractions each change one area and would skew the result. If it isn't met, mark this slice `not kept`.

The slice covers:

- **Table:** `apps/studio/e2e/areas.mjs` maps each spec to the areas it exercises. An area is a stage folder (layer 9 in the [folder layers](retire-studio-0x.md#folder-layers)), `tour/`, `accounts/`, `verifier/`, `showcase/` or `release-history/`. A spec that covers only shared folders, such as `studio-preferences`, has an empty list. A test fails if a spec is missing, an entry has no file, or an area isn't in `module-layers.mjs`.
- **Selection:** A change in an area selects every spec that lists it, plus the core set: `auth`, `studio-shell`, `studio-lines-journey` and `studio-full-workflow`. Every subset includes the core set. An edited spec runs too, even when nothing else changed. Adding, deleting or renaming a spec runs the full suite.
- **Full suite:** Anything else runs all specs: other layers, `studio/`, root modules, browser-test helpers and fixtures, the two tables, configuration, dependencies, the consumer package, Rust and unrecognized paths.
- **Shared files inside an area:** A file that another folder imports also runs all specs, unless `studio/` is the only importer. After the folder move, that includes `accounts/views.tsx` and `showcase/symbol-vectors.tsx`, whose glyphs appear in most stages. List these files in the table, and have a test compare the list with the import graph from retire-studio-0x/13.
- **On request:** A line reading `Browser tests: full` in the pull request's description runs all specs. CI already reruns when a description is edited, while a label would need a new trigger. Read the description through an environment variable, as the title check does, and match the whole line. Descriptions edited on GitHub use CRLF line endings, so allow a trailing carriage return.
- **Shards:** A subset uses two shards and the full suite keeps the count that Slice 6 settles on. Even four would leave some empty for a subset: with the core set alone, two get no tests. With two, Playwright puts the desktop tests in one and the phone tests in the other. `checkShardJobs` and `checkBrowser` take the expected count from the selection.
- **Guarantee:** The workspace job still lists the full inventory. The `check` job works out the selection again, requires it to match what the shards were given, and filters the inventory to it. For this it needs the test merge's parents, which its shallow checkout doesn't fetch today, plus the pull request's head commit and description. Every selected spec must have tests. Missing, extra, duplicate and undocumented skipped tests still fail.

Stages share one game, so an editor change can break Generate or Export. The core set catches some of these before merge, but others will reach `main`. The full run there blocks deployment and names the failing test. After the automatic rerun also fails, whoever merged the change reverts it or opens a fix that requests the full suite, and adds the missed area to that spec's row. Nothing else deploys until `main` passes. Document this in `deploy/ci/README.md`.

**Verify** `corepack pnpm check` and `node --test scripts/ci/changes.test.mjs scripts/ci/check.test.mjs`. Tests cover one area, two areas, an edited, new and deleted spec, each full-suite trigger, the request line with LF and CRLF endings, a rename between areas, and a push to `main`. They also prove that `check` rejects a selection that differs from its own, a missing selected test and an empty shard. Then open draft pull requests that change one stage and one shared folder, and confirm what runs. Compare elapsed and runner time with the previous five comparable pull requests.

### Slice 6: Benchmark six browser shards

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4, retire-studio-0x/2

Picked for a build from merged Plan PR https://github.com/octadecimal/emotiona/pull/467 (50282f321b09a064d29b9b0bef02f253bf24985e) on Dec 19, 2026.

**Outcome** The browser suite runs in six shards if that measurably shortens CI. Otherwise it stays at four and the result is recorded.

Modeled from one run's test durations, six shards cut the slowest by about 70 seconds, with the same tests. That would help every Studio pull request, and `main` once Slice 4 has landed. It costs two more jobs per run, each with about a minute of setup. The workspace job, at about 214 seconds on a Studio-only pull request, limits how much more shards can help.

The slice waits for retire-studio-0x/2 because that slice deletes five specs, so a benchmark before it would measure a different suite. It follows Slice 4 because both change the workflow and `check.mjs`.

The slice covers:

- **Workflow:** Change the browser matrix, job names, `--shard` total and the manifests passed to `check` from four to six.
- **Guard:** `checkShardJobs` and `checkBrowser` in `scripts/ci/check.mjs` read one shard-count constant instead of repeating four, and a test fails if the workflow's matrix differs from it. Complete coverage, empty shards, duplicates and undocumented skips are still checked as they are today.
- **Benchmark:** On the pull request, run the same suite three times with four shards and three times with six, one run at a time. Compare the median time from the start of the run to a finished `check`, the slowest shard, total runner time, and tests that needed a retry.
- **Decision rule:** Keep six if the median time to a finished `check` falls by at least 30 seconds, no shard is empty, and no more tests need a retry than with four. If not, restore the matrix to four, keep the shared constant, and record the figures.

**Verify** `corepack pnpm check` and `node --test scripts/ci/check.test.mjs`. Put links to all six runs and the comparison in the pull request. After merging, confirm that the next full run on `main` passes with the chosen count.

## Considered and set aside

- **Nx libraries with `nx affected`:** They wouldn't shorten the browser tests. Every spec drives the whole application, and the application depends on every library, so any change would affect all of them. They become worthwhile for lint and unit tests under the conditions in [Retire Studio 0.x](retire-studio-0x.md#considered-and-set-aside).
- **Comparing with the newest successful `CI` run on `main`:** It wouldn't depend on the site being reachable. But a docs-only run also succeeds, without running the Rust checks, so each candidate's jobs would need checking too. The live release is the commit that deployment already trusts, and it's only a minute or so older than the newest passing check.
- **More than six browser shards:** The workspace job becomes the slowest part soon after six, so further shards would add setup time without finishing sooner.

## Risks

- **A wrong path list skips Rust checks that were needed:** The list names what is known not to affect Rust, so a new path runs everything. No Rust source reads files from the listed folders today.
- **The site or the GitHub API is unavailable:** Rust runs, as it does now. CI is slower but not less safe.
- **Browser failures reach `main` more often with Slice 5:** Deployment stops until they are fixed, which can delay unrelated merges.
