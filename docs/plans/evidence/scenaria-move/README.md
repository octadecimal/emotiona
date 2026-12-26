# Evidence for Scenaria's move

This folder records Scenaria before the [move](../../scenaria-move.md), so that the move can be compared with it. The tools are on the branch [`scenaria-import`](https://github.com/octadecimal/slotbench/tree/scenaria-import/scripts/scenaria-import), which never merges. Its README has the commands.

| File | Content |
| --- | --- |
| [`baseline.json`](baseline.json) | The old side at `octadecimal/scenaria` commit `9df50801f5e3b1ee4a5a5999e4648e21c40fa292` |
| [`ci.json`](ci.json) | Times of the old repository's checks |
| [`inventory.md`](inventory.md) | Unmerged work, by branch name and count |

Scenaria's `master` keeps moving until the freeze. Slice 2 sets `SOURCE` in the branch's workflow to the final commit, runs it again and compares with that record.

## The old side

Built on a clean Linux runner with Node 24.19.0 and packaged by the old repository's own script, in [this run](https://github.com/octadecimal/slotbench/actions/runs/51903916298).

| What | Recorded |
| --- | --- |
| Unit tests | 1,247, all passed |
| Browser tests | 353 names, from Playwright's list. This run did not start them |
| Compiled server files | 90, with hashes |
| Editor files | 63, with hashes |
| Packages in the production install | 124 names with versions |
| Database fingerprint | `dd7ebcecbeecd201828208e4015c22b2d28b47fef0f97b947bc1741c7ba90cfa` |

Times are medians of the last ten green first attempts of each kind up to Dec 25, 2026, 9:31 p.m. Pacific.

| Old checks | Whole run | Unit tests | Browser tests |
| --- | --- | --- | --- |
| Pull request | 13 min 31 s | 97 s | 592 s |
| `master`, with deploy | 13 min 42 s | 110 s | 563 s |
| Documents only | 18 s | | |
| Recovery rehearsal | 59 s | | |

## The flat install works

The move needs a production `node_modules` without links. The plan stood or fell with this, and it passes:

```sh
corepack pnpm --filter ./apps/scenaria deploy --prod --node-linker hoisted --ignore-scripts --frozen-lockfile <folder>
```

On Linux, with this workspace's lockfile, pnpm 12.29.0 made a folder without any link. Both native packages, `@img/sharp-linux-x64` and `@node-rs/argon2-linux-x64-gnu`, are at the top level. The archive passed the receiver's own `unpack` and today's smoke test, which loads both packages, opens a database and starts the API. It has 11,492 files and 55 MiB. The limits are 30,000 files and 128 MiB.

Compared with npm's install, no package is missing and no version differs. Four are added: `@types/node`, `undici-types`, `supports-color` and `has-flag`. They are optional peers that npm leaves out and pnpm fills in from the workspace.

## The comparison works

| Compared | Result |
| --- | --- |
| Two clean builds of the old commit | No difference |
| A real build with one changed server file, one missing test and a changed fingerprint | Fails with exactly these three |
| The old build and the import with the smallest hand edits | The server files, browser tests, editor files and fingerprint are the same. Only the four packages above and the three unit tests below differ |

The editor's file names contain hashes that depend on where the source lies. The comparison leaves these hashes out of the names and of every mention. Without that, 12 of the editor's files seem to differ, although one has the same bytes and the others differ only in the names they mention.

The faults of each other kind, such as a changed package or an entry file that does too much, are tested with small made-up builds beside the scripts.

## The import works

Two runs on one commit gave the same commit, on `master` and on each open branch. These are the heads that were tried. Each branch was then cherry-picked onto a `main` with the move and its hand edits, and compared by mode and content.

| Branch | Head | Files changed | Carried over |
| --- | --- | --- | --- |
| `master` | `9df50801` | | |
| concept-layers-1 (#177, merged since) | `133fb1fa` | 7 | All the same |
| concept-layers-2 | `5df3f893` | 45 | All the same |
| concept-layers-2a (#178) | `838872df` | 32 | All the same |
| guided-tours-3 (#179, merged since) | `948eac05` | 16 | Imported only |
| guided-tours-4 (#180) | `eab5a1f6` | 15 | All the same |

No branch changed a file that is merged by hand. Each was imported on the `master` commit it already contained, because merging the newest one belongs to the branch's own work. On Dec 25, that merge had a conflict in `apps/editor/scene/Canvas.tsx` for concept-layers-2.

The script also stops on a file without a rule, on a hand-merged file that changed, and on a branch that lacks the final `master`. The comparison of a carried branch fails on a changed file and on a stray one.

## Hand edits that Slice 2 must make

The import leaves these. `check.mjs` names the ones marked with a star.

- `package.json`*, `tsconfig.json` and `tsconfig.build.json`*: folders and output paths. `rootDir` becomes `../..`, so that compiled files land in `dist/node/apps/scenaria`. A build that sets its own `exclude` must also leave out `node_modules`.
- `libs/scenaria/package.json` also needs `@types/react` and `@types/ws`. The compiler looks for types from the folder of the file that imports them.
- `pnpm-workspace.yaml`: besides the two folders, `'vite@<version>>tsx': '-'` for each other Vite version. Otherwise Scenaria's `tsx` becomes a peer of Emotiona's and the site's Vite, and their lockfile entries change.
- `pnpm-lock.yaml`: `pnpm import` reads Scenaria's `package-lock.json`. Adding its packages to the workspace lockfile before `pnpm install --lockfile-only` keeps npm's versions. One indirect development package of the other products, `@babel/code-frame`, then moves from 7.29.17 to 7.29.20.
- `tests/release-workflow.test.ts`*: two tests read the old workflow. They will read the new deploy job.
- `tests/trial-requests.test.ts`: `the app never imports the trial runner` searches `apps/**`, which is now the whole app folder with its tests. It must name `api`, `hosted`, `studio` and `worker`.
- `hosted/release/package_release.py` and `test_release.py`: the install, the entry files, and the folder two levels up instead of three.
- `tools/check-mockups.mjs`: which documents it covers.
- Links to the old workflows in `hosted/README.md`* and `docs/plans/scenaria-rename.md`*, the usage message in `api/provision.ts`* and a comment in `tests/hosted-dev-network.sh`*.
- `docs/plans.md`: seven rows. With them, all of Scenaria's plans pass this repository's plan check.

A runbook step that starts an archived release from before the move keeps its old path on purpose.

## Not tried here

- The browser tests, the recovery rehearsal, the installer test and the rollback rehearsal on the imported tree.
- The two entry files. They were packaged and compared, but nothing started them.
- Lint on the imported tree.
