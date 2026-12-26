# Unmerged Scenaria work

Counted on Dec 25, 2026, about 10:20 p.m. Pacific, with `inventory.mjs` on the branch `scenaria-import`, which first checks that the clone knows the remote's newest branches. The second machine was counted separately, about an hour earlier. Work goes on, so the counts change. It is repeated on the day of the [freeze](../../scenaria-move.md#the-freeze), and [Slice 3](../../scenaria-move.md#slice-3-carry-over-the-work-and-close-the-old-repository) settles every entry.

## Remote branches without a merged pull request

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

## Work that no remote has

| | First machine | Second machine |
| --- | --- | --- |
| Local branches | 241 | 49 |
| Worktrees, with the main checkout | 32 | 21 |
| Stashes | 0 | 0 |
| Changed files | 1, in `concept-layers-5` | 7, all in `guided-tours-3` |
| Untracked files | 2, in `concept-layers-5` | 0 |
| Local commits | 19 on 8 branches | 15 on 3 branches, 6 of them repeats |

The first machine also has a second clone, which is clean and holds nothing local.

### First machine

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

All 19 are from Dec 20. The subject of 18 is in the message of the pull request named here. The rail check of the last, in `plate-first-build-pre-88`, is on `master` from #88. Their contents were not compared line by line, so Slice 3 checks each before it is dropped.

### Second machine

| Branch | Local commits | State |
| --- | --- | --- |
| `dh/rename-combined` | 7 | The head of #155. Its slices merged as other pull requests. Three commits had no match by subject: `d0eb670`, `c2113c1` and `e19873e`, a rollback fix. Every line they added is on `master`, and the closed pull request keeps the commits |
| `dh/review-scenaria-rename-integration` | 6 | All are in `dh/rename-combined` |
| `dh/scenerra-first-plan` | 2 | The same files as #1 |

So nothing on the second machine is lost if these branches go.

Its `guided-tours-3` had 7 changed files from a build that was running. #179 has merged since.
