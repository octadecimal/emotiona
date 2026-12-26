# Evidence for Scenaria's move

This folder records Scenaria before the [move](../../scenaria-move.md), so that the move could be compared with it, and [how the move went](#how-the-move-went). The tools are on the branch [`scenaria-import`](https://github.com/octadecimal/slotbench/tree/scenaria-import/scripts/scenaria-import), which never merges. Its README has the commands.

| File | Content |
| --- | --- |
| [`baseline.md`](baseline.md) | The old side at `octadecimal/scenaria` commit `2d57895265dc728e9454e96762e962e64aec6fc3` |
| [`ci.md`](ci.md) | Times of the old repository's checks |
| [`inventory.md`](inventory.md) | Unmerged work, and where each branch went |

## How the move went

| What | Result |
| --- | --- |
| Final commit of the old repository | `b84182fb2ffb692eed132bd1ed569dd85e4af58d` |
| Merged here | #658 as `c89919207fd7419ddba16680e4de400e271cc6ca`, on Dec 26, 2026 |
| [Comparison](https://github.com/octadecimal/slotbench/actions/runs/51950738892) with a fresh record of that commit | No unexplained difference, 18 explained. The database fingerprint is the same |
| Rehearsal of the switch, in the same run | Passed: each step twice, an undo at each stage, and each way in which a step has to stop |
| [First deploy from here](https://github.com/octadecimal/slotbench/actions/runs/51963842328) | Activated on the first attempt, 22 minutes after the merge |
| Old deploy key | Removed right after that deploy |

The reasons for the 18 differences are in [`explained.json`](https://github.com/octadecimal/slotbench/blob/scenaria-import/scripts/scenaria-import/explained.json). The sections below describe the state on Dec 25, before the move was built.

## The old side

Built on a clean Linux runner with Node 24.19.0 and packaged by the old repository's own script, in [this run](https://github.com/octadecimal/slotbench/actions/runs/51908190730).

| What | Recorded |
| --- | --- |
| Unit tests | 1,274, all passed |
| Browser tests | 373 names, from Playwright's list. This run did not start them |
| Compiled server files | 91, with hashes |
| Editor files | 63, with hashes |
| Packages in the production install | 124, each with its folder, version and a hash of its files |
| The release's `package.json` | Each field |
| Files that belong to none of these | 1, npm's own list of what it installed |
| Database fingerprint | `dd7ebcecbeecd201828208e4015c22b2d28b47fef0f97b947bc1741c7ba90cfa` |

Times are medians of the last ten green first attempts of each kind up to Dec 25, 2026, 9:31 p.m. Pacific.

| Old checks | Whole run | Unit tests | Browser tests |
| --- | --- | --- | --- |
| Pull request | 13 min 59 s | 101 s | 598 s |
| `master`, with deploy | 13 min 54 s | 110 s | 565 s |
| Documents only | 18 s | | |
| Recovery rehearsal | 59 s | | |

## The flat install works

The move needs a production `node_modules` without links. The plan stood or fell with this, and it passes:

```sh
corepack pnpm --filter ./apps/scenaria deploy --prod --node-linker hoisted --ignore-scripts --frozen-lockfile <folder>
```

On Linux, with this workspace's lockfile, pnpm 12.29.0 made a folder without any link. Both native packages, `@img/sharp-linux-x64` and `@node-rs/argon2-linux-x64-gnu`, are at the top level. The archive passed the receiver's own `unpack` and today's smoke test, which loads both packages, opens a database and starts the API. It has 11,493 files and 55 MiB. The limits are 30,000 files and 128 MiB.

Compared with npm's install, all 124 packages are in the same folders with the same files. Four are added: `@types/node`, `undici-types`, `supports-color` and `has-flag`. They are optional peers that npm leaves out and pnpm fills in from the workspace. pnpm also leaves three files of its own in `node_modules`: `.modules.yaml`, `.pnpm-workspace-state-v1.json` and `.pnpm/lock.yaml`. Nothing needs them, so packaging can drop them with `.bin`.

## The comparison works

| Compared | Result |
| --- | --- |
| Two clean builds of the old commit | No difference |
| A real build with one changed server file, one missing test and a changed fingerprint | Fails with exactly these three |
| The old build and the import with the smallest hand edits | The server files, browser tests, editor files and fingerprint are the same. The packages are the same except for the four above. What differs besides is the three unit tests below, the scripts in `package.json`, and the package managers' own files |
| The editor's real files with two of the three chunks named `renderer` swapped in one file, tried for each pair | Fails and names the file |

The editor's file names contain hashes that depend on where the source lies. The comparison leaves these hashes out, and tells files that then share a name apart by their content.

Small made-up builds beside the scripts test each other kind of fault: an extra, hidden or renamed file, a missing browser test, a changed or moved package, a lost field in `package.json`, a missing or unexpected entry file, and an import that still has its old text.

## The import works

Two runs on one commit gave the same commit, on `master` and on each open branch. These are the heads that were tried. Each branch was then cherry-picked onto a `main` with the move and its hand edits, and compared by mode and content.

| Branch | Head | Files changed | Carried over |
| --- | --- | --- | --- |
| `master` | `2d578952` | | |
| concept-layers-1 (#177, merged since) | `133fb1fa` | 7 | All the same |
| concept-layers-2 (#182) | `a8ba5028` | 28 | All the same |
| concept-layers-2a (#178, merged since) | `838872df` | 32 | All the same |
| guided-tours-3 (#179, merged since) | `948eac05` | 16 | Imported only |
| guided-tours-4 (#180) | `15f3608a` | 16 | All the same |
| guided-tours-5 | `c4ecb9b6` | 20 | All the same |

No branch changed a file that is merged by hand. Each was imported on the `master` commit it already contained, because merging the newest one belongs to the branch's own work. The branches that have merged since were tried with an earlier version of the script.

The script also stops on a file without a rule or of an unknown kind, on a symbolic link, on a file that would replace one that is already here, on a hand-merged file that changed, and on a branch that lacks the final `master`. The comparison of a carried branch fails on a changed file and on a stray one.

## Hand edits that Slice 2 must make

The import leaves these. `check.mjs` names the ones marked with a star.

- `package.json`*, `tsconfig.json` and `tsconfig.build.json`*: folders and output paths. `rootDir` becomes `../..`, so that compiled files land in `dist/node/apps/scenaria`. A build that sets its own `exclude` must also leave out `node_modules`.
- `libs/scenaria/package.json` also needs `@types/react` and `@types/ws`. The compiler looks for types from the folder of the file that imports them.
- `pnpm-workspace.yaml`: besides the two folders, `'vite@<version>>tsx': '-'` for each other Vite version. Otherwise Scenaria's `tsx` becomes a peer of Emotiona's and the site's Vite, and their lockfile entries change.
- `pnpm-lock.yaml`: `pnpm import` reads Scenaria's `package-lock.json`. Adding its packages to the workspace lockfile before `pnpm install --lockfile-only` keeps npm's versions. One indirect development package of the other products, `@babel/code-frame`, then moves from 7.29.17 to 7.29.20.
- `tests/release-workflow.test.ts`*: two tests read the old workflow. They will read the new deploy job.
- `tests/trial-requests.test.ts`: `the app never imports the trial runner` searches `apps/**`, which is now the whole app folder with its tests. It must name `api`, `hosted`, `studio` and `worker`.
- `hosted/release/package_release.py` and `test_release.py`: the install, without pnpm's own files, the entry files, and the folder two levels up instead of three.
- `tools/check-mockups.mjs`: which documents it covers.
- Links to the old workflows in `hosted/README.md`* and `docs/plans/scenaria-rename.md`*, the usage message in `api/provision.ts`* and a comment in `tests/hosted-dev-network.sh`*.
- `docs/plans.md`: seven rows. With them, all of Scenaria's plans pass this repository's plan check.

A runbook step that starts an archived release from before the move keeps its old path on purpose.

## Not tried here

- The browser tests, the recovery rehearsal, the installer test and the rollback rehearsal on the imported tree.
- The two entry files. They were packaged and compared, but nothing started them.
- `tests/hosted-dev-network.sh`. The import rewrites its paths, but no CI job runs it, here or in the old repository.
- Lint on the imported tree.
