# Unmerged Scenaria work

**Settled on Dec 26, 2026,** the day of the [freeze](../../scenaria-move.md#the-freeze). Nothing that exists only on a machine is needed for Scenaria's code or documents. The first count, from the day before, is [below](#the-first-count).

The old repository keeps all its branches. The clones, worktrees and local branches on both machines stay until the owner decides about them. They hold two things that Git does not carry: build records, some of them for a plan that is still being built, and private evidence such as pictures and databases. Keep both before a clone goes.

## Where each branch went

Every branch that was still open on Dec 25 or came after.

| Branch | Where it went |
| --- | --- |
| `guided-tours-4` | Merged there as #180, before the freeze. Came in with the move |
| `concept-layers-2` | #182, the same |
| `guided-tours-5` | #184, the same |
| `fix-spin-test` | #185, the same |
| `guided-tours-6` | #186, the same |
| `build-guided-tours` | #187, the same |
| `concept-layers-5` | #183, the same. The last merge before the freeze |
| `guided-tours-7-plan` | #188, opened during the freeze. Carried over as [#682](https://github.com/octadecimal/slotbench/pull/682), with the same change to the same file |
| `archive/first-design-notes` | Stays in the old repository. Early design notes, without a pull request |
| `dh/rename-combined` | #155, closed without a merge. Its slices merged as other pull requests, and the closed one keeps its commits |

No branch is left waiting. Of 183 remote branches, all others end at the commit of a merged pull request.

## The first machine

Counted again on Dec 26 at the freeze commit, `b84182f`: 19 local commits on 8 branches, no stash, and no changed or untracked file in 29 worktrees. The second clone is clean and holds nothing local.

Each of the 19 was checked by the lines it adds, against every line that a commit on `master` ever added, and then against every branch of the old repository.

| Commit | Branch | Merged as | Added lines that were never on `master` |
| --- | --- | --- | --- |
| `085c33f` | `dh/slice-21a-rehearsal-ab5de0c` | #99 | None |
| `3cad13d` | the same | #99 | 10 of 456 |
| `c3627ab` | `fix-artwork-support` | #95 | 26 of 214 |
| `a13588f` | the same | #95 | 5 of 143 |
| `8e70119` | `fix-design-support` | #96 | 8 of 72 |
| `042f70e` | `fix-plate-prop-direction` | #90, #91 | 32 of 77 |
| `f595146` | the same | #90, #91 | 4 of 39 |
| `dd5e732` | the same | #90, #91 | 14 of 181 |
| `479c4b2` | the same | #90, #91 | 4 of 53 |
| `8f61d71` | `fix-redesign-color` | #93 | None |
| `4df6be9` | `simplify-current-artwork` | #93 | 1 of 361 |
| `a9f1152` | `plate-first-approval` | #89 | 3 of 73 |
| `31040a8` | `plate-first-build-pre-88` | #88, #89 | 5 of 230 |
| `114120b` | the same | #88, #89 | 22 of 383 |
| `a32bf3f` | the same | #88, #89 | 3 of 73 |
| `80d6be3` | the same | #88 | 23 of 187 |
| `88d7938` | the same | #88 | 5 of 259 |
| `cdb0b9c` | the same | #88 | None |
| `ab00dc9` | the same | #88 | None |

So 4 of the 19 are on `master` line for line. In the other 15, those lines are earlier drafts that changed before the pull request merged. For 14 of them, every line is also on a branch that the old repository keeps.

**One commit has lines that are nowhere else:** 23 lines of `80d6be3`, `fix: align generated frame rails and opening`. They are its first draft. `341ad69`, on a branch that the old repository keeps, has the same subject and the same time of writing, and holds the finished version, which merged as #88. Nothing needs them.

## The second machine

It could not be reached when this was written. The build's coordinator counted it on the day of the freeze.

| Entry | State |
| --- | --- |
| The 15 commits of the [first count](#second-machine) | Settled there. Nothing is lost if their branches go |
| 2 test commits on `guided-tours-4` | Every line is on `master` through #184, by the coordinator's check |
| The 7 changed files in `guided-tours-3` | They belonged to a build that was running. #179 has merged since |

## The first count

Counted on Dec 25, 2026, about 10:20 p.m. Pacific, with `inventory.mjs` on the branch `scenaria-import`, which first checks that the clone knows the remote's newest branches. The second machine was counted separately, about an hour earlier. Work goes on, so the counts change.

### Remote branches without a merged pull request

179 branches. All but these six end at the commit of a merged pull request.

| Branch | State |
| --- | --- |
| `master` | The default branch |
| `archive/first-design-notes` | No pull request. Early design notes |
| `concept-layers-2` | #182 open |
| `concept-layers-5` | Claimed, holds nothing yet |
| `guided-tours-4` | #180 open |
| `guided-tours-5` | In progress, no pull request yet |

One pull request was closed without a merge: #155, from `dh/rename-combined`.

### Work that no remote has

| | First machine | Second machine |
| --- | --- | --- |
| Local branches | 241 | 49 |
| Worktrees, with the main checkout | 32 | 21 |
| Stashes | 0 | 0 |
| Changed files | 1, in `concept-layers-5` | 7, all in `guided-tours-3` |
| Untracked files | 2, in `concept-layers-5` | 0 |
| Local commits | 19 on 8 branches | 15 on 3 branches, 6 of them repeats |

The first machine also has a second clone, which is clean and holds nothing local.

#### First machine

| Branch | Local commits | Likely merged as |
| --- | --- | --- |
| `dh/slice-21a-rehearsal-ab5de0c` | 2 | #99 |
| `fix-artwork-support` | 2 | #95 |
| `fix-design-support` | 1 | #96 |
| `fix-plate-prop-direction` | 4 | #90, #91 |
| `fix-redesign-color` | 1 | #93 |
| `plate-first-approval` | 1 | #89 |
| `plate-first-build-pre-88` | 7 | #88, #89 |
| `simplify-current-artwork` | 1 | #93 |

All 19 are from Dec 20. The subject of 18 is in the message of the pull request named here. The rail check of the last, in `plate-first-build-pre-88`, is on `master` from #88.

#### Second machine

| Branch | Local commits | State |
| --- | --- | --- |
| `dh/rename-combined` | 7 | The head of #155. Its slices merged as other pull requests. Three commits had no match by subject: `d0eb670`, `c2113c1` and `e19873e`, a rollback fix. Every line they added is on `master`, and the closed pull request keeps the commits |
| `dh/review-scenaria-rename-integration` | 6 | All are in `dh/rename-combined` |
| `dh/scenerra-first-plan` | 2 | The same files as #1 |

So nothing on the second machine is lost if these branches go.

Its `guided-tours-3` had 7 changed files from a build that was running. #179 has merged since.
