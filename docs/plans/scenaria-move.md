# Scenaria's move

**Status:** active

Proposed on Dec 25, 2026. Merging this plan authorizes its six slices, with the merge policies below. No slice changes a server, a repository setting or an identity. Those steps are in the [owner checklist](#owner-checklist).

[Planning index](../plans.md) · [Decisions](#decisions) · [Design](#design) · [The switch](#the-switch) · [Branches in flight](#branches-in-flight) · [Owner checklist](#owner-checklist) · [Slices](#slices)

**Goal** Scenaria lives in this repository like the other products, keeps working and deploying, and loses no work in flight. Then Scenaria and Mechanaria read and draw scenes with the same code. The first milestone is Scenaria on `main`, CI green, and www.scenaria.app deploying from here.

## Why

This is step 4 of the family's order in the [Slotbench monorepo](slotbench-monorepo.md#why) plan. Mechanaria reads Scenaria's scenes through a [narrow reader of its own](mechanaria-engine.md#scenes-and-rendering) until Scenaria is here, and Scenaria cannot use the [shared interface library](slotbench-shared-ui.md) from another repository.

Measured on Dec 25, 2026, at Scenaria commit `79fe4c0`:

- Scenaria is one npm package of about 400 files: four apps and 22 libraries that import each other by relative path.
- Its check takes 12 to 14 minutes. The browser tests are 8 to 10 of them. Unit tests take about 100 seconds.
- Every push to its `master` deploys. The server accepts a release only if it names the repository `octadecimal/scenaria`, has a higher commit count than the live one and has the same database fingerprint.
- A trial of the import described below mapped every file. Of 1,444 relative references, 8 broke, all to files that are merged by hand. All four open pull requests, concept-layers Slices 1, 2a and 4 and guided-tours Slice 3, carried over with exactly the same files and line counts. All of Scenaria's plans pass this repository's plan check. Nothing was installed, built or tested in the trial.
- Scenaria had 175 remote branches. 169 end at the commit of a merged pull request, 4 have an open one, and 2 have none: `master` and an archive of early design notes.

## Decisions

1. Merge the move after Slice 5 of Scenaria's concept-layers plan merges, while the owner picks a splitting method (user, Dec 25, 2026).
2. Scenaria comes in as files only, in one commit that names the exact source commit, without its Git history (user, Dec 25, 2026).
3. Each machine keeps one clone of this repository for all products, and each product is worked on from its own folder in it, such as `apps/scenaria` (user, Dec 25, 2026). This replaces Decision 7 of the monorepo plan, one clone per product.

These earlier decisions also bind this plan:

- [Slotbench monorepo](slotbench-monorepo.md#decisions): 1 (apps and libraries under Nx), 3 (move the whole app first, split later), 5 (public), 6 (no product runs another's tests), 8 (strict types), 10 (license and notice) and 12 (Emotiona's versions count only Emotiona's changes).
- [Mechanaria engine](mechanaria-engine.md#decisions): 15, 26, 27 and 28, on who owns scenes.

## Design

Everything from here to the slices is proposed. Merging the plan approves it.

### Layout

| In Scenaria's repository | Here |
| --- | --- |
| `apps/editor` | `apps/scenaria/studio`, the name every product's main web app has |
| `apps/api`, `apps/worker`, `apps/hosted` | `apps/scenaria/api`, `worker`, `hosted` |
| `libs/<name>` | `libs/scenaria/<name>` |
| `tests`, `tools` | `apps/scenaria/tests`, `apps/scenaria/tools` |
| `concept`, `layers` and `redesign.test.ts` in `libs/provider/tests` | `apps/scenaria/tests/provider` |
| `package.json`, `tsconfig*.json`, `playwright.config.ts`, `README.md`, `AGENTS.md` | `apps/scenaria/` |
| `docs/design`, `docs/journey-verification.md` | `docs/scenaria/` |
| `docs/plans/*.md` and their mockups | `docs/plans/`, same names |
| `docs/plans.md`, `.gitignore`, `.github/workflows` | Merged by hand into the files here |
| `package-lock.json` | Dropped. `pnpm-lock.yaml` replaces it |

- **Two Nx projects,** `scenaria` in `apps/scenaria` and `scenaria-libs` in `libs/scenaria`, both tagged `product:scenaria`. The code is one TypeScript program and its tests cross every folder, so more projects would gain nothing yet. `scenaria` holds all the targets. The three provider tests in the table import the worker. They move so that `scenaria` depends on `scenaria-libs` and not the other way round.
- **Targets run in `apps/scenaria`.** Scenaria's tests assume they start in its root. This keeps paths such as `tests/…` and `dist/harness` as they are. Three commands need an edit: the test and lint commands must also name `../../libs/scenaria`, or they skip the libraries without an error, and the editor's build must write to `../dist/harness`.
- **Two package files.** pnpm finds packages only from the folder that imports them, so `libs/scenaria` needs its own list: `pixi.js`, `react`, `sharp`, `ws` and `zod`. `apps/scenaria/package.json` keeps the full list, because the release is built from it. A test fails if the versions differ. `pnpm-workspace.yaml` gains both folders.
- **Scenaria keeps its own versions** of Vite, Playwright and Oxlint. Moving changes no version on purpose.
- **Plan names and slice ids stay,** although new plan names start with the product, because open branches use them.
- **Pull request numbers below 200 in Scenaria's plans belong to the old repository.** The status format has no room for a link, so each moved plan gets one line that says so.
- **`deploy/` stays Emotiona's.** Scenaria's release files stay in `apps/scenaria/hosted`. The monorepo plan expected `deploy/` to move to `deploy/emotiona/` when a second product deploys. Nothing here needs that, and it would mean server work on Emotiona during this move.

### The import script

A script turns any Scenaria commit into one commit here: it maps the paths, then rewrites relative imports, links and path strings. It takes seconds, so the whole move is built ahead and brought up to date by running it again.

- The move's branch has one generated commit, then the hand edits on top. A re-run replaces the first and rebases the rest. Review reads the script and the hand edits.
- The script fails on a file it has no rule for. It also fails when a branch changes a file that is merged by hand, until the person running it confirms each one.
- It lives on the branch `scenaria-import`, never on `main`. The branch stays until no old branch is left to carry over.

### The release archive

The server starts `dist/node/apps/hosted/dev/server.js` for the site and `dist/node/apps/worker/server.js` for the worker, and it rolls back by starting the previous release in the same way. So the old and new archives must both work with today's service files.

- **Two small entry files.** Compiled code now lands in `dist/node/apps/scenaria/…`. Packaging adds a file at each old path that only imports the new one. The service files and the receiver's list of required files do not change.
- **Operator commands get new paths** in the runbooks: `provision`, `policy`, `r2` and `carry-state`. They get no entry file, because three of them do nothing when another file imports them. The service templates and scripts of the recovery rehearsal follow the new paths too. No live service uses those templates.
- **The smoke test starts both entry files** in the unpacked archive, without settings, and expects each to stop with its own message about the missing settings. Today's smoke test loads neither, and a wrong path in the worker's would show only at its next manual update.
- **Dependencies come from `pnpm-lock.yaml`.** The archive needs a flat `node_modules` without links. The candidate is `pnpm deploy --prod` with the hoisted linker, minus its `.bin` folder. pnpm's documentation does not confirm that pair, so Slice 1 tries it first. The recovery rehearsal uses the same install, because it copies `node_modules` elsewhere and pnpm's usual links would break.
- **The receiver changes in one place:** the repository name in the provenance. The owner installs it. Writing the old name into new releases would avoid that step, but the record would be false.
- **The commit count keeps growing.** It is 174 in the old repository and 617 here.

### Proof that nothing changed

Slice 1 writes a comparison and records the old side. Slice 2 runs it on the final commit.

1. **Tests:** the same names and the same number, unit and browser. Tests that a hand edit adds or changes are listed.
2. **Database:** the same `MIGRATIONS.sha256`. The server refuses the release otherwise.
3. **Server code:** after mapping the paths back, every compiled file is the same.
4. **Editor:** the built files match, or each difference is explained.
5. **Packages:** the same names and versions in the production install. Each difference is listed.
6. **Rollback:** a rehearsal on a disposable runner activates an archive from the old repository, then one from here, makes the new one fail, and returns to the old one under the same service file.
7. **Emotiona:** its runtime package list is unchanged and the move gets no Emotiona version.

### CI

- **Slice 2 adds two jobs,** `scenaria` and `scenaria_recovery`, copied from today's two workflows. They run only when Nx says Scenaria is affected, or when everything runs. `check` requires them.
- **`deploy_scenaria`** runs after `check` on `main` when the `scenaria` job built a release, in the GitHub environment `scenaria-dev` and only while `SCENARIA_DEV_DEPLOY_ENABLED` is `true`.
- **Only a change to Scenaria deploys it.** On `main`, the job builds a release only if the push changed a file in `apps/scenaria` or `libs/scenaria` that is not a document. The route carries this answer. Without it, every CI edit and many new Mechanaria libraries would deploy Scenaria, because they run everything. Pull requests always rehearse the package. A package change that touches only the lockfile ships with the next Scenaria change.
- **The skip rule changes.** Today a deploy is skipped if its commit is no longer the newest. Here the newest commit may belong to another product, and Scenaria's change would never deploy. So the job reads the live commit from `/healthz`, after earlier deploys have finished, and skips if this repository's history shows that it is later than its own. If the live commit is unknown here, as before the first deploy, or cannot be read, the job goes on. The server still refuses an older release.
- **Other products** run Scenaria's jobs only for changes that run everything, such as a CI edit. Those took 16 to 25 minutes on Dec 25, and Scenaria's jobs run beside the others, so they should take no longer.
- **Target after Slice 4:** a Scenaria pull request has a median of at most 8 minutes over five runs.

### The switch

The site stays up throughout. What pauses is new versions reaching it: from the last deploy of the old repository to the first from here, about an hour plus the owner's test.

| Step | Who | To undo |
| --- | --- | --- |
| 1. Prepare the environment, identity and key. Nothing live changes | Owner, [A](#owner-checklist) | Delete them |
| 2. Freeze: Scenaria's last commit is merged and live | Build | Lift the freeze |
| 3. Run the import on that commit, wait for CI, compare | Build | Lift the freeze |
| 4. Turn off the old deploys, install the new receiver, turn on deploys here | Owner, [B](#owner-checklist) | Turn off deploys here, put the old receiver back, turn on the old deploys |
| 5. Merge. `main` builds and deploys | Owner approves | Before the first deploy succeeds: turn off deploys here, cancel any deploy still running, undo the rest of step 4, then revert the merge |
| 6. Check that www.scenaria.app reports the new commit | Build | See below |

- **If the first deploy fails,** the server returns to the old release by itself. Fix the cause and re-run the job.
- **After the first deploy succeeds, there is no way back to the old repository's deploys.** Its commit count is lower, so the server refuses it. Go back by reverting a change here. The server also keeps the old repository's last release until the second deploy from here, and a host administrator can point back to it. Turn off deploys here first, or the next one replaces it.
- **The worker** runs from its own copy on the server, which no deploy touches. It keeps working because the database fingerprint is the same. Its next manual update works because of the second entry file.
- **No stored data is touched.** If a Scenaria change that is waiting to merge adds a migration, it goes through its own maintenance window before the freeze or after the switch, never during it.

### The freeze

- **Notice.** The builds of Scenaria's concept-layers and guided-tours plans are told when this plan merges, and again when concept-layers Slice 5 enters review.
- **Before it starts,** the move is green on a recent Scenaria commit, the owner has tested it, checklist A is done, and the [inventory](#branches-in-flight) is complete and was repeated that day.
- **Start.** Concept-layers Slice 5 has merged and is live. From then on no pull request merges in the old repository. Work on branches can go on. Each branch that is still open is on a list: carried over in Slice 3, or waiting, with the reason. Concept-layers Slice 2 may be one of them, because Slice 5 does not depend on it.
- **End.** The first deploy from here succeeds, or the freeze is lifted. If it is not finished by the end of the next day, lift it. The script can run again later.

The owner tests the move before the freeze. That approval covers the final import when the only difference is commits already merged in the old repository.

### Branches in flight

An unmerged branch moves with the import script. The trial used these steps, but in step 4 compared only files and line counts.

1. In the Scenaria clone, commit everything, merge the final `master` into the branch, and push it.
2. Run the script on the branch. It makes two commits: the final `master` as mapped, and the branch on top of it.
3. Create a branch of the same name here from `main`, and cherry-pick the second commit onto it.
4. Compare the script's two commits with the new branch and `main`, using `git diff --raw`. The same paths must have the same modes and contents, images included. Read by eye any file that the move also edited by hand, and carry over by hand what the script stopped on.
5. Install, run the checks, push, open a pull request, and close the old one with a link to it.

**Nothing unmerged is lost.** An inventory lists every remote branch that has no merged pull request, and every local commit, stash, and changed or untracked file that no remote has. It covers every Scenaria clone and worktree on both machines. Slice 1 makes it, and it is repeated on the day of the freeze. The first count, on one machine, found 26 local commits, 7 of them on branches in progress. Each entry is carried over, named as waiting, pushed to the old repository, or dropped with the owner's approval. The old repository keeps all its branches.

### The shared scene

Slice 6 creates `libs/shared/scene`, project `shared-scene`, tagged `product:shared`. It needs only `zod`.

| Moves there | Stays in Scenaria |
| --- | --- |
| The scene format and its geometry | Approved concept plans, jobs and operations |
| `drawScene`, which turns a scene into an ordered list of sprites at rest, with the reel cells, the reel mask and the prop contact points it needs | The PixiJS renderer, which redraws for editing, and the worker's compositor |
| The provisional symbols | The editing commands |

- **Both products import it by package name,** `@slotbench/scene`, because the workspace's boundary lint refuses relative imports between projects. It follows the package reader that Mechanaria's server shares with Emotiona: TypeScript source for bundlers, and compiled JavaScript for Node, which does not run TypeScript from `node_modules`. Scenaria's release then holds a real copy of it. Its existing contract file re-exports the format, so its other imports stay.
- **A change to it deploys Scenaria.** Slice 6 adds its folder, except documents, to the deploy rule in [CI](#ci).
- **Mechanaria** builds its own stage from the sprite list, and deletes its narrow reader. It still refuses an unknown schema version.
- **One fixture guards both.** Mechanaria's demo scene and its reference picture move into the library. Both products draw the scene in CI and compare with that picture, which replaces today's check by hand.
- **Scenaria still owns the format** (Mechanaria Decision 26). What Mechanaria needs is added there first. Emotiona does not use it, so its tests do not run.
- **Editing commands** become shared when Mechanaria's studio edits scenes (Decision 27). That belongs to its own plan.

### The shared interface parts

Scenaria's colors and its use of the shared parts get a follow-up plan, `scenaria-shared-ui`. The shared parts have Emotiona's sizes, so Scenaria's look would change, and the owner should approve a mockup first. The parts are not built yet, and concept-layers is still changing the editor. Write that plan once Slice 4 of the shared library has merged. It should start with the screens that concept-layers leaves alone.

### What this changes in other plans

Those plans stay as they are until someone next edits them.

- [Slotbench monorepo](slotbench-monorepo.md#layout): `deploy/` does not move with the second product, and Decision 3 here replaces its Decision 7.
- [Mechanaria studio](mechanaria-studio.md) replaced the engine plan's Slice 15 and does not wait for this move. It leaves open how the studio reaches Scenaria's editing commands. Once Slice 2 here merges, its next plan can answer that.

## Owner checklist

Only the owner takes these steps.

**A. Before the freeze.** The [release runbook](https://github.com/octadecimal/scenaria/blob/master/apps/hosted/release/README.md) describes each setting.

1. In this repository, create the environment `scenaria-dev` and allow only the branch `main`. The existing `dev` environment is Emotiona's.
2. Read this repository's subject format with `gh api repos/octadecimal/slotbench/actions/oidc/customization/sub`. On Dec 25, 2026 it was the default with immutable ids, as in Scenaria's repository. Change nothing there, because Emotiona's workflows rely on it. Then create a Tailscale identity in that format, for the environment `scenaria-dev`. Its `ref` claim is `refs/heads/main`. Its tag is the one Scenaria uses today. Reopen it after saving and check both values.
3. Create a new deploy key, because the stored one cannot be read back. Add its public half as a second line beside the old key on the server. Copy everything before the key from the old line, exactly as `install.sh` writes it, and keep LF line endings. Then check that an administrator can still sign in.
4. Add the environment's four variables and the key, with the names used today. Leave `SCENARIA_DEV_DEPLOY_ENABLED` unset.

**B. During the freeze,** after the build says that the final import is green, all comparisons pass and no deploy is running.

1. In the old repository, set `SCENARIA_DEV_DEPLOY_ENABLED` to `false`.
2. On the server, keep a copy of the receiver and install the reviewed one from the move's pull request.
3. In this repository, set `SCENARIA_DEV_DEPLOY_ENABLED` to `true`. Nothing deploys until the move merges.

**C. After Slice 3.** Remove the old key line, the old identity and the old environment. Archive the old repository when you like. It stays public and readable.

## Slices

Slice 1 starts now. Slice 2 is built right after it, ahead of the freeze. Slices 3 and 4 can run together once Slice 2 merges, and Slice 5 follows them. Slice 6 follows Slice 2 and the slices it names in other plans. The first milestone is complete when Slice 2 has merged and deployed.

### Slice 1: Import script and baseline

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Touches:** `docs/plans/evidence/scenaria-move/**`

**Outcome** The import can be repeated on any commit, and there is a record to compare the move with.

The slice covers:

- The script on its own branch, tried on current `master` and on each open branch.
- The comparison from [Proof that nothing changed](#proof-that-nothing-changed), and a record of the old side: test names, compiled files, packages, database fingerprint and CI times.
- The [inventory](#branches-in-flight) of unmerged work on both machines. The committed file names branches and counts only.
- A trial of the flat production install with pnpm on Linux. A trial archive built with it must pass the receiver's own `unpack`, which refuses links and requires both native packages at the top level. If it cannot, stop and revise this plan.

**Verify** Two runs on one commit give the same tree. The comparison passes on two builds of the same old commit and fails on a changed file, a missing test and a changed migration.

### Slice 2: Move Scenaria

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 1, mechanaria-engine/2
- **Risk:** security, data, shared protocol
- **Touches:** `apps/scenaria/**`, `libs/scenaria/**`, `docs/scenaria/**`, `docs/plans/**`, `docs/plans.md`, `.github/workflows/ci.yml`, `scripts/ci/**`, `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.gitignore`, `README.md`, `AGENTS.md`

**Outcome** Scenaria is built, checked and deployed from this repository and behaves as before.

Building starts at once. The pull request merges only inside the [freeze](#the-freeze), after concept-layers Slice 5 and checklist B (Decision 1). Any other pending change to `scripts/ci` merges first.

The slice covers:

- The import of the final commit, and the hand edits: projects, package files, workspace entries, scripts, ignored files and the index rows. The merged commit names the source commit in full (Decision 2).
- The [release archive](#the-release-archive), the receiver's new repository name, and the runbooks.
- The [CI jobs](#ci) and the deploy job. `release-workflow.test.ts` checks the new guard: this repository, `main`, `check`, both Scenaria jobs and the switch. Routing tests show that a CI edit and a new Mechanaria library build no Scenaria release on `main`, and that a Scenaria change does.
- `AGENTS.md` and `CLAUDE.md` for `apps/scenaria` and `libs/scenaria`, with rows in the repository map. They say that merge approval also authorizes the automatic deploy. Rules the root file already has are removed.
- `tools/check-mockups.mjs` limited to Scenaria's documents.

**Verify** All seven comparisons pass on the final commit. Before the freeze, the owner opens a local preview with sample data, signs in, opens a project, edits and undoes, reloads, and plays a tour. After the merge, www.scenaria.app reports the merged commit, and the owner signs in and opens an existing project.

### Slice 3: Carry over the work and close the old repository

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 2
- **Touches:** `docs/scenaria/**`, `docs/plans/evidence/scenaria-move/**`, `apps/scenaria/**/*.md`, `README.md`

**Outcome** All Scenaria work happens here, and the old repository says so.

It starts when the first deploy from here has succeeded. The slice covers:

- Each branch on the freeze's list, carried over by the [steps above](#branches-in-flight) or still named as waiting. Each keeps its own pull request and merge policy. This slice records where each went.
- The inventory, with every entry settled.
- A last pull request in the old repository: a notice at the top of its README that links here, and its workflows removed.
- Links here that still point to the old repository, except history.
- Local work on Scenaria moves to the shared clone (Decision 3). The old clone and its worktrees are removed once the inventory shows nothing left in them.

**Verify** No pull request is open in the old repository, unless the list names it as waiting. A Scenaria slice merges here and deploys. A documentation change here runs no Scenaria job.

### Slice 4: Faster Scenaria checks

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 2
- **Touches:** `.github/workflows/ci.yml`, `scripts/ci/**`, `apps/scenaria/playwright.config.ts`, `apps/scenaria/project.json`, `apps/scenaria/tests/release-workflow.test.ts`

**Outcome** Scenaria's checks meet the 8-minute target.

The `scenaria` job builds once and shares the build. The browser tests run on it in three parts, and packaging uses the same build, so what ships is still what was tested. `check` fails if a part is missing or a test ran in none of them.

**Verify** The parts together run exactly the tests that ran before. Five runs meet the target. `check` fails for a failed part, a missing part, and a test that ran in no part or in two. Each of these blocks the deploy.

### Slice 5: Strict lint for Scenaria

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 3, Slice 4
- **Touches:** `apps/scenaria/**`, `libs/scenaria/**`, `pnpm-lock.yaml`

**Outcome** Scenaria meets the workspace's rules (monorepo Decision 8): ESLint with type information replaces Oxlint, without `any`, double assertions or suppression comments. The product boundary rule applies too.

Scenaria already compiles with the three strict settings. About 70 lines mention `any` or a double assertion. The slice changes no behavior and merges between two concept-layers slices, because it edits files they also edit.

**Verify** Lint rejects a deliberate `any` and an unsafe assertion. The same tests pass.

### Slice 6: One scene format and one drawing at rest

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 2, mechanaria-engine/8, concept-layers/2, concept-layers/2a
- **Risk:** shared protocol
- **Touches:** `libs/shared/scene/**`, `libs/scenaria/contracts/**`, `libs/scenaria/scene/**`, `libs/scenaria/renderer/**`, `libs/mechanaria/engine/frontend/**`, `libs/mechanaria/games/pocket-lines/**`, `apps/scenaria/**`, `libs/scenaria/package.json`, `.github/workflows/ci.yml`, `scripts/ci/**`, `pnpm-lock.yaml`

**Outcome** Scenaria and Mechanaria read and draw the same scene with the same code, as [designed](#the-shared-scene). Nobody sees a difference in either.

It waits for concept-layers Slices 2 and 2a, which both change the scene format and its drawing. Those references resolve once Slice 2 here brings that plan in.

**Verify** Every scene in Scenaria's fixtures still parses, and the database fingerprint is unchanged. Both products match the reference picture outside the reel area. Changing one placement in the shared code fails both products' tests. A change to the library runs Scenaria's and Mechanaria's checks and not Emotiona's. The Scenaria archive holds the library as compiled files, starts and serves a scene. The owner opens a scene in Scenaria and the demo in Mechanaria, and both look as before.

## Considered and set aside

- **Bringing the history in through a merge.** Decision 2. It would work: Emotiona's versions follow only the main line, and Scenaria's commit subjects pass the title check. But old commits would keep the old paths, and this one pull request could not be squashed.
- **Moving before concept-layers Slice 2, or after its Slice 8.** Decision 1. Sooner, that build would sit idle while the import is prepared. Later, the largest slice would come first, and the shared scene would wait for it.
- **Keeping Scenaria's folders unchanged inside `apps/scenaria`.** It needs fewer rewrites, but it hides the libraries from the workspace's layout and would mean a second move.
- **Changing the service files to the new paths.** A rollback to an old release would then fail to start.
- **Keeping `package-lock.json` for the release.** Two lockfiles would drift, and the tests would run other versions than the release.
- **A receiver that accepts both repositories.** It saves one step in the freeze and adds a second server change to remove it.
- **Moving and sharing in one pull request.** Review and rebasing worked for Emotiona because they were apart.

## Risks

- **The new identity or key is wrong.** It cannot be tried before the merge. The deploy then fails before it reaches the server, the site stays on its release, and the job can run again after a fix.
- **pnpm picks other versions of indirect packages** than npm did. The package comparison lists each one, and the owner tests the build that has them.
- **A deploy is missed.** If one fails twice, the next merge of another product does not retry it. Re-run the job, or the next Scenaria change carries it along. Emotiona works the same way.
- **The freeze meets a slow review.** It is lifted after a day, and nothing is lost by trying again.
- **The scene format changes while Slice 6 is built.** After Slices 2 and 2a, no concept-layers slice plans to touch it. If one does, it merges first.
