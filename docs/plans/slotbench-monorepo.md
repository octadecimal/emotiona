# Slotbench monorepo

**Status:** active

Proposed on Dec 25, 2026 from a design discussion with the owner. Merging this plan authorizes its eight slices. None starts before slices 12, 24 and 26 of [Studio desktop UX](studio-desktop-ux.md) merge. They are the last Emotiona work in flight. No slice authorizes a production promotion, a repository or server setting, or a deploy of slotbench.com.

[Planning index](../plans.md) · [Decisions](#decisions) · [Design](#design) · [Version rule](#version-rule) · [CI routes](#ci-routes) · [Owner checklist](#owner-checklist) · [Slices](#slices)

**Goal** One public repository, `octadecimal/slotbench`, holds Emotiona and the Slotbench landing page in a layout that Scenaria and Mechanaria can join. Emotiona keeps working and deploying as it does today. A change to the landing page runs no Emotiona tests, and Emotiona's changelog lists only changes to Emotiona.

## Why

Slotbench is becoming a family of products that will share accounts, interface parts and tooling. Today Emotiona and the landing page live in separate repositories with separate CI, lint rules and contributor instructions.

This is step 2 of 6. Step 1 finishes the Emotiona work in flight. Shared UI with Storybook, Scenaria's move, one accounts service and Mechanaria follow, each with its own plan.

Measured on Dec 25, 2026:

- Twelve recent green pull requests that ran the full suite took 405 to 756 seconds, with a median of 440 seconds and about 34 runner-minutes. Four recent pushes to `main` took 500 to 1,001 seconds. The slowest runs recompiled Rust. The landing page's own CI takes 63 to 87 seconds.
- Of the last 100 merges to `main`, 73 changed the app by the [version rule](#version-rule) below. The other 27 were documentation, CI, tests or server setup, yet each one has an Emotiona version.

## Decisions

1. Use an Nx monorepo with applications under `apps` and libraries under `libs` (user, Dec 24, 2026).
2. Take the safest route. Wait for the Emotiona work in flight to finish, and start no new Emotiona plan before the move (user, Dec 24, 2026).
3. Move the whole Emotiona app first. Split it into libraries later (user, Dec 24, 2026).
4. Turn the Emotiona repository into `slotbench`. Set the current `slotbench` repository aside, rename `emotiona` and bring the landing page in. Git history, pull requests, issues and deployment settings stay (user, Dec 24, 2026).
5. The repository is public (user, Dec 24, 2026).
6. CI stays short. A change to another product never runs Emotiona's tests (user, Dec 24, 2026).
7. Work on each product in its own clone (user, Dec 24, 2026).
8. Bring over the contributor instructions that fit from the owner's other projects. Use Upshot, strict types, and clean, well separated files (user, Dec 24, 2026).
9. One Slotbench account will serve all products, in a later plan (user, Dec 25, 2026).
10. The PolyForm Noncommercial License 1.0.0 covers all code, the landing page included. A short notice reserves all rights in the names, logos and brand artwork (user, Dec 25, 2026).
11. The landing page comes in as files only, in one commit that links back. Its old repository is renamed, stays private and is archived (user, Dec 25, 2026).
12. From the move on, Emotiona's version and in-app changelog count only changes to the app. Documentation, CI, workspace and other-product changes add nothing. Versions and entries from before the move never change (user, Dec 25, 2026).
13. Rename the repository first, then move the files. dev.emotiona.app must deploy cleanly under the new name before the move (user, Dec 25, 2026).
14. Emotiona's four Rust packages become one Nx project each during the move, not in a later step (user, Dec 25, 2026).

## Design

Everything from here to the slices is proposed. Merging the plan approves it.

### Layout

| Today | After | Nx project |
| --- | --- | --- |
| `apps/studio` | `apps/emotiona/studio` | `emotiona-studio` |
| `crates/emotiona-api` | `apps/emotiona/api` | `emotiona-api` |
| `crates/emotiona-core`, `-contract`, `-export` | `libs/emotiona/core`, `contract`, `export` | `emotiona-core`, `emotiona-contract`, `emotiona-export` |
| `packages/emotiona-consumer` | `libs/emotiona/consumer` | `emotiona-consumer` |
| `docs/{brand,reel-strips,solar-ridge,studio-design,symbol-model}` | `docs/emotiona/…` | none |
| the landing page repository | `apps/site` | `site` |

- Each product's main web app is called `studio`. Later products follow the same shape, such as `apps/scenaria/studio`. Code for several products goes in `libs/shared`.
- A product uses its own libraries and shared ones, never another product's. Each project carries a `product:` tag, and a CI test over Nx's project graph fails on a forbidden edge. The matching lint rule arrives with the first shared library.
- Crate names, npm package names, the `emotiona-api` binary, service settings and the archive layout do not change.

What stays put, and why:

- **`docs/plans.md` and `docs/plans/`** stay for good, because Upshot fixes those paths. New plan names start with the product.
- **`deploy/`** stays during this plan. The server compares hashes of files in `deploy/vps`, and `install.sh` mentions that path, so a move needs the server runbook. It moves to `deploy/emotiona/` in the plan that deploys a second product to a server.
- **`scripts/release/`** is Emotiona's and moves together with `deploy/`. **`scripts/ci/`** serves the whole workspace and stays.
- **Cargo files, `rust-toolchain.toml` and `target/`** stay at the root, the one folder above every crate.
- **Brand files** go with their product: Emotiona's to `docs/emotiona/brand`, the site's to `apps/site/brand`. Step 3 removes the overlap.
- **Skills** stay in the root `.agents/skills` and `.claude/skills`, where tools look for them.
- **Job, step and artifact names, `ci.yml`, `promote.yml` and `rerun-main.yml`** keep their names. Promotion and rollback find older builds by them.

### Version rule

The rule is a list of paths in `apps/emotiona/release-rule.json`, read by one function that both the changelog and CI use. A merged commit counts when it changes one of these:

- Anything under `apps/emotiona` or `libs/emotiona`, except files that cannot ship: Markdown, `*.test.ts` and `*.test.tsx`, `apps/emotiona/studio/e2e`, Rust files under a crate's `tests` folder, `project.json`, the ESLint, Vitest and Playwright configs, and the rule file. So a change to tests alone adds no version. Test fixtures do count, because Studio and the verifier ship some of them.
- `Cargo.toml`, `Cargo.lock` or `rust-toolchain.toml`. Emotiona is the only Rust product. The plan that adds another narrows this.
- `apps/emotiona/runtime-packages.json`, a list of every npm package and version that Studio and the consumer SDK use at run time, 51 today. `pnpm-lock.yaml` never counts by itself. When it changes, the quick checks rebuild the list with `pnpm list --prod --lockfile-only` and fail if the file is out of date. So a new React version counts, and a site or test package does not. Build and test tools count only through Studio's own `package.json`.

Paths decide, not the commit type. A pull request that touches the app and something else counts once. Changes to Node, pnpm, Nx, CI, `scripts`, `deploy` or the licence do not count. If one alters the shipped files, it ships with the next app change.

**Start.** The move adds the rule file. Where a commit or its first parent has no rule file, the commit counts, as every merge does today. So the move itself gets a version and deploys, nothing earlier changes, and no commit SHA has to be known in advance.

**Later changes to the rule.** Each commit is judged by the rule in its own tree and in its parent's, and counts if either says so. A new rule therefore applies only from its own commit. A committed checkpoint of past versions fails CI if a change to the reading code would rewrite one.

**Releases.** Once the rule is on, CI on `main` builds, uploads and deploys a release exactly when the commit counts. The newest changelog entry is then always the released commit, which the packaging script, the server and open Studio tabs all require. Two checks keep the rule and CI in agreement: packaging refuses history whose newest entry is another commit, and `check` fails when a counted commit has no release or an uncounted one has. While there is no rule file, CI ignores the rule and keeps today's paths, including the short one for documents.

**Pull requests** still get a provisional entry, so a change to release scripts or CI rehearses a full release. The summary says "No new version" when the change will not count.

**A deploy still outstanding.** Suppose app change A fails to deploy, then site change B merges. B builds no Emotiona release, so dev stays on the release before A. B's run warns and links A's run. Re-running A deploys it, and `rerun-main.yml` already tries once. Otherwise the next app change carries A along. Today a documentation merge runs full CI to pick up the missed deploy. That stops, so documents always take the short path.

**What members see.** Fewer changelog entries after the move, all about Emotiona. Version numbers continue from the last one.

### CI routes

`check` stays the one required check and always reports. Quick checks always run: whitespace, commit titles, plans and history, plus the routing tests when more than documents changed. A change that matches several rows runs all of them.

| Changed | Also runs |
| --- | --- |
| Documents only | nothing |
| `apps/site`, or a package only it uses | the `site` job |
| Studio or the consumer SDK | their checks, the six browser shards with the cached API binary, the Studio release rehearsal |
| A crate, a Cargo file or a shared fixture | that crate and everything that depends on it, the browser shards, the full release rehearsal |
| `deploy/` | the deploy script tests |
| `scripts/release/` | the release script tests and the full release rehearsal |
| `.github`, `scripts/ci`, `nx.json`, the root `package.json`, `pnpm-workspace.yaml`, `.nvmrc`, or any path no row covers | everything |

- Nx decides which projects a change affects. A small table in `scripts/ci` covers paths outside every project. An error, an unknown path or a missing base runs everything. Rehearsals and the release script tests run on pull requests. On `main`, a commit that counts builds the real release, and any other push builds none.
- A trial with Nx 24.1.1 settled the lockfile question. By default any lockfile change affects every project. With `projectsAffectedByDependencyUpdates: "auto"`, a site dependency affects only the site, but only if no Emotiona project lists `pnpm-lock.yaml` among its inputs. Studio and the consumer list it today, so that line goes. Cached results still expired when a dependency changed. A file outside every project affects nothing, unless a project lists it as an input.
- On `main`, a commit that counts runs all of Emotiona's jobs, whatever Nx says, and the `site` job only if it changed the site. This is the backstop for a routing mistake. Its Rust checks can still be skipped when no Rust path differs from the live release, and a site change no longer counts as one. Any other push runs what changed since the previous commit.

CI limits, measured as in Slice 1:

- A document change finishes in 90 seconds and a site change in 3 minutes.
- An Emotiona pull request has a median of at most 8 minutes and 37 runner-minutes over five runs with a warm Rust cache. An app push to `main` has a median of at most 10 minutes.

### Earlier decisions this changes

Those plans stay as they are. From the move on:

- [Release history](release-history.md#decisions) Decisions 3 and 4 give every merged pull request a version. Decision 12 here limits that to app changes.
- [Frontend and Rust build isolation](frontend-rust-isolation.md#decisions) Decision 2 builds a release and runs the deploy tests for every push to `main` that is not documentation. A release now needs a counted commit. The deploy tests need a counted commit or a change in `deploy/` or CI.
- [Hosting](hosting.md#decisions) Decision 12 deploys every merge to dev. Now every app change deploys.
- [CI performance](ci-performance.md#decisions) Decision 3 names `octadecimal/emotiona` for the cache, which is switched off. The name follows the rename. Its Slice 4 has `check` repeat the Rust comparison. From Slice 6 here, the quick checks decide the route once.

### Existing clones and branches

Slice 8 puts this in the README.

1. After the rename, run `git remote set-url origin https://github.com/octadecimal/slotbench.git`. Linked worktrees share the setting. Old links redirect.
2. Merge or close open branches before the move. Bring any other branch up to date with `git merge origin/main`, which follows renamed files, and check for new files left in an old folder.
3. After pulling the move, run `corepack pnpm install`. Then delete what is left of `apps/studio`, `crates` and `packages`. Only ignored files, such as `node_modules` and `dist`, should remain.
4. Use one clone per product. Folder names are free to choose.
5. Remove a leftover remote branch only after checking that its work has merged.

## Owner checklist

These steps change settings or live services, so only the owner takes them.

**A. Rename, before Slice 3.**

1. Check that no CI, deploy or Promote run is active. Write down the releases that dev.emotiona.app and emotiona.app report at `/api/health`.
2. Rename the private landing page repository, which holds the name `slotbench` today, to the name agreed on Dec 25. Do not archive it yet.
3. Rename `octadecimal/emotiona` to `octadecimal/slotbench`.
4. Check that the repository is public, `main` still requires `check`, the `dev` and `production` environments still accept only `main` and hold their secrets, and `EMOTIONA_DEV_DEPLOY_ENABLED` is still `true`.
5. Never create a repository named `emotiona` again. It would break every old link.
6. Tell the build it is done. The build removes the gate from Slice 3 in a small plan pull request, which also shows that CI runs under the new name.

To undo, rename both back in the opposite order.

**B. Deploy the site from its new home, after Slice 5.**

1. In `apps/site`, list the database migrations and check that none is waiting. Do not open the signups.
2. Write down the live Worker version. Run `cf deploy --dry-run`. The option exists in the pinned `cf` 1.4.0, but nobody has tried it on this project. Stop if it fails or shows a change to the name, domain or database. Then deploy.
3. Check that slotbench.com serves the same page. Submit an invalid email address, which must be refused and stores nothing.
4. Archive the old landing page repository.

To undo step 2, return to the noted version in Cloudflare. To undo step 4, unarchive.

**C. Promote** Emotiona to production whenever you choose, as today. The move needs no promotion, and older dev builds stay available for 90 days.

## Slices

Slices 1 and 2 can run together once those three Studio slices merge. Both edit the CI files, so Slice 1 merges first. Slice 3 follows both and waits for the owner's rename. The move, Slice 4, runs alone: merge nothing else while its pull request is open. Slice 5 comes next. Then Slices 6 and 8 can run together, and Slice 7 follows Slice 6.

Nothing starts early. Slices 1 and 2 change the CI files that every open pull request runs, and a baseline taken before the Studio slices merge would be out of date.

The first milestone is complete when Slice 7 merges.

### Slice 1: Baseline and input guard

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** studio-desktop-ux/12, studio-desktop-ux/24, studio-desktop-ux/26
- **Touches:** `docs/plans/evidence/slotbench-monorepo/**`, `scripts/ci/**`, `.github/workflows/ci.yml`

**Outcome** Current behavior is on record, so the rename and the move can be compared with it. A test fails when a cache or check watches a path that no longer exists.

The slice covers:

- A script that records the hash of every built Studio file before stamping, the full version list, the status and headers of dev's signed-out routes, and the release each instance runs.
- The promotion lookup for the release live on dev, by running `deploy.sh select-promotion`, which only reads.
- CI times: elapsed time and runner-minutes for the last ten green Studio, Rust, documentation and `main` runs, with cold Rust caches marked.
- A guard over every input pattern in each `project.json`, every `hashFiles` argument in the workflows, the folders in `changes.sh`, and the folders the browser binary cache reads. A pattern that matches no tracked file fails. Without it, `hashFiles('crates/**')` would match nothing after the move and CI would silently reuse an old API binary.

**Verify** Running the script twice gives the same record. Renaming a watched folder in a temporary copy makes the guard fail.

### Slice 2: Version rule, switched off

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** studio-desktop-ux/12, studio-desktop-ux/24, studio-desktop-ux/26
- **Risk:** shared protocol
- **Touches:** `scripts/release/**`, `scripts/ci/**`, `deploy/ci/README.md`, `.github/workflows/ci.yml`

**Outcome** CI can apply the [version rule](#version-rule), but no rule file exists, so every merge still gets a version and deploys as today.

The slice covers:

- The function that decides whether a commit counts, the runtime package list and its check, and the checkpoint of past versions. The function needs only Git, so no job installs anything for it.
- CI and `check` acting on the result: no release or deploy for an uncounted push, the "No new version" summary, the short path for documents, and the warning when dev is behind.
- History that still requires a merged pull request for every commit, counted or not.
- The independent release build, extended to prove the rule. It deletes the tests and documents the rule leaves out, changes files in the tooling folders, and must still produce identical files. Until the move it uses a draft rule for today's folders.
- The release smoke test, extended to serve the archive from a temporary release folder and require 200 from `/api/changelog`. No deploy check reads that route today, and it answers 503 when the newest entry is not the release.

**Verify** Temporary Git histories cover each kind of path, a documentation push with the rule off and on, the commit that adds the rule, a later rule change, a revert of the move, and a mixed pull request. They also cover a failed app deploy followed by a site merge, and more than 100 runs without a deploy since the live release. The new checks must also fail when they should: the smoke test on a 503 or a wrong newest entry, the release build when the app imports an excluded file, and the package list when it is out of date. The version list on `main` matches the record from before the change. The owner checks that the predicted version on the pull request is the next one. After the merge, dev deploys with that version.

To undo, revert the pull request. No published version depends on it yet.

### Slice 3: Follow the new repository name

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 1, Slice 2
- **Gates:** the owner completes part A of the owner checklist
- **Risk:** shared protocol
- **Touches:** `.github/workflows/ci.yml`, `scripts/**`, `apps/studio/src/**`, `apps/studio/e2e/**`, `deploy/vps/README.md`, `README.md`, `.agents/skills/promote/**`, `docs/studio-design/roadmap.md`

**Outcome** Every current reference uses `octadecimal/slotbench`, and dev deploys under that name (Decision 13).

**Changes for members** Changelog and licence links open the renamed repository. Old links keep working.

The slice covers:

- The name in CI, the release history, the switched-off cache, Studio's links, the promote skill, the runbooks and the tests. Finished plans keep their old links, which redirect.
- Confirmation that the rename itself changed nothing. CI reads the repository name from GitHub, and the fixed names select only the switched-off cache and two early pull requests in the history.

**Verify** The version list matches the baseline. The promotion lookup finds the same run and artifact as before the rename. After the merge, dev reports the new release. The owner opens `/api/changelog` on dev in a signed-in tab, which must show that release first, and checks that a changelog link opens the right pull request.

To undo, revert this pull request, then undo part A.

### Slice 4: Move Emotiona

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 1, Slice 2, Slice 3
- **Risk:** shared protocol, migration
- **Touches:** `apps/**`, `libs/**`, `crates/**`, `packages/**`, `docs/**`, `scripts/**`, `deploy/**/*.md`, `.github/workflows/ci.yml`, `.gitignore`, `project.json`, `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `Cargo.toml`, `Cargo.lock`, `README.md`, `AGENTS.md`, `.agents/skills/**`

**Outcome** Emotiona lives in the [new layout](#layout), each Rust package is its own Nx project (Decision 14), and the version rule is on. Dev runs the moved app.

**Changes for members** One changelog entry for the move, and one prompt to refresh. After it, the changelog lists only changes to Emotiona. Screens and results stay the same.

Before starting, confirm that dev runs the release from Slice 3 and that no other pull request is open. Rebuild the Slice 1 record on the current `main`.

The slice covers three commits, so a reviewer can see what moved and what changed:

1. **Renames only.** About 1,080 files with no edits. `git diff -M100% --summary` lists nothing but renames.
2. **Paths rewritten by a script.** It updates imports, Rust `include_str!` paths, workflow paths, cache keys and the plans' relative links. Running it again on the first commit gives the same result. The final commit removes the script.
3. **Edits by hand**, under about 800 lines: project files, tags, the rule file, the runtime package list, and code that depended on folder depth.

Details that need care:

- Each crate's project declares its own inputs, including the Cargo files and the JSON fixtures in `docs/emotiona`, and the crates it uses. A test checks that `nx affected` still reports the right projects for each of them. Nx cannot see Cargo dependencies, so a test compares those declarations with `cargo metadata`. The root `rust-workspace` project goes, because any file change affects a root project.
- Crates tested alone today would use different settings from the server. Only the API enables serde_json's `float_roundtrip`, which changes how decimals are read. All four crates must share those features. A test compares each crate alone with the workspace.
- Per-crate runs may recompile dependencies. If the `workspace` job grows by more than 60 seconds with a warm cache, CI passes Nx's list of affected crates to one Cargo command. The projects stay as they are.
- `hashFiles` lists each moved folder separately, and the binary cache key gets a new version.
- In `deploy/`, only links in Markdown change. The files the server hashes stay the same, so the server needs no setup step.
- No refactoring, tighter lint or dependency update.

**Verify**

- Built Studio files match the parent commit byte for byte before stamping. This is expected but not yet proven. Explain any difference before merging. The API binary will differ, because its error locations contain file paths. The math, replay and archive fixtures must give the same results.
- The guard from Slice 1, a link check over all documents, `corepack pnpm check` and the full browser suite pass.
- Classify every item in the baseline record as kept or changed on purpose. Ask the owner about anything else.
- The owner tests a preview: sign in, open a saved game, generate, export, verify the archive and open the changelog.
- After the merge, dev deploys, a signed-in `/api/changelog` shows the move first, an open tab offers the refresh, and the promotion lookup finds both the new release and the one before it. CI times meet the [limits](#ci-routes).

To undo, revert the pull request. The rule file disappears with it, so the revert gets a version and deploys as today. Production does not change until the owner promotes.

### Slice 5: Bring in the landing page

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 4
- **Risk:** data
- **Touches:** `apps/site/**`, `NOTICE.md`, `tsconfig.base.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `package.json`, `.github/workflows/ci.yml`, `scripts/ci/**`, `README.md`

**Outcome** The landing page builds and tests from `apps/site`, in CI too, and the brand notice is in place. The live site does not change.

It waits for the move so that it gets no Emotiona version.

The slice covers:

- The files from the old repository's `main`, without its history. The squash commit names the source commit. Most of the lines are copied.
- A check of every file before the first push, because that push makes it public. Leave out the commands that read signups, the notes on abuse limits and anything private about the account or the owner, in READMEs, comments, configs, scripts and tests alike. The database ID in `database.ts` becomes public. It is an identifier, not a secret.
- pnpm instead of npm. The site keeps its own versions of Vite, Playwright and typescript-eslint, because matching Studio's could change the build. A trial import linked the site's esbuild to Studio's Vite. A pnpm override (`vite@8.4.2>esbuild: "-"`) prevented that, so Studio's packages stay as they are. It names Studio's Vite version and must follow it.
- The site's README and contributor instructions.
- `tsconfig.base.json` with the three strict options. The site extends it and leaves `exactOptionalPropertyTypes` off until Slice 7.
- `NOTICE.md` (Decision 10): the licence covers the code. The names Slotbench, Emotiona, Scenaria and Mechanaria, their logos and their brand artwork are not licensed, and all rights are reserved. The README links it. The owner approves the wording in this pull request.

CI for the site starts here, because nothing that exists would cover it. `pnpm check` would run the site's lint, types, API tests and build, but not its signup journey. The browser shards run and count only Studio's tests. A pull request that takes the Studio-only path would skip the site altogether.

- A new `site` job installs the site's own Chromium, then runs its lint, types, API tests, build and signup journey against a local database.
- Until Slice 6, the job runs on every change except documents, and `check` requires it to succeed then and to be skipped otherwise. Tests of `check` cover a failed, cancelled, missing and wrongly skipped `site` job.
- Emotiona's `workspace` job names Emotiona's projects, so it does not repeat the site's checks. Locally, `pnpm check` covers both products.
- A site change still runs all of Emotiona's tests until Slice 6. A failed `site` job also holds back a dev deploy until then.

The Worker name, domain, database name and ID, and migration files must not change, and a test pins them. CI never deploys the site. The build of this slice works only with the local database and without Cloudflare credentials, and leaves the deploy dry run to the owner. Nobody reads, copies or migrates signups.

**Verify** Build the source commit with npm and `apps/site` with pnpm. The outputs must match file by file, or each difference is explained in the pull request. The page's files match what slotbench.com serves. The site's checks and signup journey pass against a local database. Studio's part of the lockfile and its runtime package list do not change, and the merge adds no Emotiona version. After the merge, the owner takes part B of the checklist.

To undo, revert the pull request. The site can still be deployed from a clone of the old repository, archived or not.

### Slice 6: Run only what a change affects

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 5
- **Risk:** shared protocol
- **Touches:** `.github/workflows/ci.yml`, `scripts/ci/**`, `deploy/ci/**`, `nx.json`, `package.json`, `apps/**/project.json`, `libs/**/project.json`

**Outcome** CI follows the [routes](#ci-routes). A site change starts only the quick checks and the `site` job, and an Emotiona change no longer starts the `site` job.

It needs the site as a second product to route.

The slice covers:

- The route, worked out once in the quick checks and read by every job. Re-running failed jobs keeps it, even if dev has changed since. Only changes beyond documents install Nx there.
- `check`, which compares each job's result with that route. It passes only when the route is valid, every job it names succeeded, and every other job was skipped. A failed, cancelled or missing job fails it. The browser shard checks stay.
- Nx's `"auto"` lockfile setting, with source analysis on and `pnpm-lock.yaml` removed from Emotiona's inputs. A lockfile change that affects no project runs everything.
- Routing tests on real Nx in a temporary copy of the workspace, one for each table row, a mix of rows, and lockfile changes for the site alone and for Studio alone. They include "a site change does not run Emotiona", and require that every change the version rule counts runs Emotiona.
- The product boundary test.
- Removal of the old route code. One list of document paths stays in `scripts/ci`. `deploy.sh` keeps its copy, and the deploy tests that read `changes.sh` and `ci.yml` follow the change.

**Verify** Breaking one route in a temporary copy makes the routing tests fail. Cached Studio and consumer results still expire when only a dependency in the lockfile changes. This pull request changes CI, so it runs everything. The owner reviews the route table from its run summary. After the merge, open two draft pull requests that will never merge, one for Studio and one for documents, and record which jobs ran. Slice 7 proves the site route.

To undo, revert the pull request. CI then runs everything again.

### Slice 7: Strict types for the site

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 6
- **Touches:** `apps/site/**`

**Outcome** The site meets the workspace's strict rules, and its pull request is the real proof that a site change runs no Emotiona tests (Decision 6).

The slice covers:

- `exactOptionalPropertyTypes`, and type-aware lint that rejects `any` and unsafe assertions.
- No visible change, no change to stored data and no edit outside `apps/site`.

**Verify** The pull request lists the jobs that ran and their times. No Emotiona job starts, and `check` passes within 3 minutes. After the merge, Emotiona's version is unchanged and dev has no new deploy. The site's build matches the one from Slice 5, or the pull request explains the difference.

### Slice 8: Contributor instructions and README

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 5
- **Touches:** `AGENTS.md`, `CLAUDE.md`, `README.md`, `apps/emotiona/**/*.md`, `libs/emotiona/**/*.md`, `docs/plans.md`

**Outcome** Someone opening the repository, or an agent working in one product, finds the shared rules first and only that product's rules next (Decision 8).

The slice covers:

- A short root `AGENTS.md`: the Upshot workflow, repository map, strict types, product boundaries, approved mockups, previews, commits and pull requests.
- `apps/emotiona/AGENTS.md` for Studio, deployment and promotion, and `libs/emotiona/AGENTS.md` for Rust and math. Each folder with an `AGENTS.md` has a `CLAUDE.md` that only imports it.
- Rules adapted from [Folkstead](https://github.com/octadecimal/folkstead): no `any`, double assertions or silenced errors, checks on outside data, libraries bounded by Nx tags, and the smallest complete solution. Add brief guidance on running tasks through Nx.
- No rules for Hookstate beyond today's preference, because Studio does not use it. Scenaria's rules come with Scenaria.
- A README for Slotbench that introduces the products, with Emotiona's setup under its own heading and the steps for [existing clones](#existing-clones-and-branches). `docs/plans.md` says that new plan names start with the product.

**Verify** The pull request lists every rule in today's `AGENTS.md` with its new place, or says why it went. A fresh clone set up from the README runs Studio and the site. Links and plan checks pass.

## Considered and set aside

- **Simpler options the owner declined:** moving before the rename (Decision 13), one Nx project for all of Rust (Decision 14), and a changelog that skips only other products (Decision 12).
- **Separate the release commit from the newest changelog entry.** Open Studio tabs read the changelog strictly, so a new field would stop their update prompt.
- **Start the version rule at a fixed commit.** The move cannot contain its own SHA.
- **Decide versions with Nx or by reading the lockfile.** Nx's answer changes with its settings and version. The lockfile holds two documents, and one product's packages can change another's build tools in it. A committed list of runtime packages needs only Git.
- **Move product documents later.** Rust tests and plans link to them by relative path, so the same files would change twice.

## Risks

- **A file outside the rule reaches the app.** It would ship unlisted with the next version. The release build with the excluded files deleted catches most cases, and the plan that adds a shared library must extend the rule to it.
- **A deploy script change first runs for real at the next app change**, not at its own merge. Its tests and the release rehearsal still run in its pull request.
- **Builds expire.** Dev builds can be promoted for 90 days. If Emotiona goes that long without an app change, promotion waits for the next one.
- **The move hides a real change.** The three commits, the matching build and the baseline record show it.
- **The first runs after the move recompile Rust** and may take 15 minutes. They do not count toward the limits.
