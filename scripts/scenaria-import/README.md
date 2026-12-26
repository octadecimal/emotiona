# Scenaria's import

Tools for [Scenaria's move](https://github.com/octadecimal/slotbench/blob/main/docs/plans/scenaria-move.md). They live on the branch `scenaria-import`, which never merges and stays until no old branch is left to carry over. Run everything from the root of a clone of this repository.

## Import a commit

```sh
node scripts/scenaria-import/import.mjs --source <Scenaria clone> --commit <commit> --out <new branch>
node scripts/scenaria-import/check.mjs <new branch>
```

`import.mjs` reads the Scenaria clone and changes nothing in it. It writes one commit on top of `--onto`, which is `origin/main` unless you name another commit, and creates the branch. `--force` replaces an existing branch. The commit has the source commit's date, so a second run gives the same commit.

It stops when:

- A file has no rule in [`map.mjs`](map.mjs), or its kind is not listed there. Say whether it holds text with paths.
- An entry is not an ordinary file, such as a symbolic link.
- `--onto` already holds a file that the commit or the branch brings.
- `--since <commit>` is given and a file that is merged by hand has changed since then. Name the commit of the last import there. Carry each change over, then add `--confirm <file>` for it.

`check.mjs` lists relative references that lead nowhere and old paths that are left in code. On a fresh import it names the files that need a hand edit. It passes once they are made.

## Bring the move up to date

In the move's worktree, with everything committed:

```sh
bash <this folder>/refresh.sh <Scenaria clone> <commit>
```

[`refresh.sh`](refresh.sh) fetches both repositories, imports the commit on the newest `main`, puts the hand edits on top of it, and makes the lockfile again as the last commit. The hand edits are ordinary commits, and a new one may lie on top of the lockfile's.

- **A file that is merged by hand changed:** it stops before it changes anything. Carry the change over in a commit of its own, then run it again with `--confirm <file>`.
- **A conflict in a hand edit, or a failure while it makes the lockfile:** it prints two commands. `refresh.sh --continue` goes on after you fixed the cause. `refresh.sh --abort` puts the branch back as it was.

[`lockfile.sh`](lockfile.sh) also checks that no other product's entry in the lockfile changed. The old branch stays as `<branch>-before`.

Then set `SOURCE` in [the workflow](../../.github/workflows/scenaria-import.yml) to the commit, push the move, and push this branch after it.

## Carry over a branch

```sh
node scripts/scenaria-import/import.mjs --source <Scenaria clone> --commit <final master> --branch <branch> --out <new branch>
```

The final `master` must already be merged into the branch. The result has two commits: `master` as mapped, and the branch on top of it. The script stops when the branch changes a file that is merged by hand, until `--confirm <file>` names it. Cherry-pick the second commit onto a branch from `main`, then compare both:

```sh
node scripts/scenaria-import/carried.mjs <new branch> <carried branch> <main>
```

It checks that the carried branch changes the same paths with the same modes and contents. It lists the files that `main` holds in another version than the import, because the move edited them by hand. Read those by eye.

## Compare two builds

[`record.mjs`](record.mjs) writes down what a build holds. Every file of the release lands in one part:

- `unit` and `browser`: the names of the tests, and the results of the unit tests.
- `server`: the compiled files, by their old paths. A reference that leads out of Scenaria's folders is marked, so it cannot pass as the old text.
- `entries`: the two entry files. The new layout must have both and no other.
- `editor`: the editor's files, without the hashes in their names. Files that then share a name get a number that follows their content, so a file that loads the wrong one of them is a difference.
- `packages`: each package by the folder that holds it, with its version and a hash of its files.
- `manifest`: each field of the release's `package.json`.
- `other`: every file that belongs nowhere else.
- `migrations`: the database fingerprint.

[`compare.mjs`](compare.mjs) lists each difference between two records and fails on any, unless a file of reasons explains it. Nothing explains a changed fingerprint. A record whose name ends in `.md` is a document that holds the same JSON.

[The workflow](../../.github/workflows/scenaria-import.yml) shows each command. On every push to this branch it builds the old commit twice, builds and packages the branch of the move with its own scripts, and compares. Each difference needs its reason in [`explained.json`](explained.json). It also checks that the move's first commit is exactly what the script makes.

Its last job, [`rehearse-switch.sh`](rehearse-switch.sh), installs the old release on a disposable server, runs the commands of the owner's runbook, and goes through the switch and each way back. On the way, a release does not start, another crashes until systemd gives up, and the undo starts while a deploy is finishing.

## List unmerged work

`inventory.mjs <Scenaria clone>` prints names and counts. `--details` adds paths, so keep that output private. It stops when the clone has not fetched the newest branches. `ci-times.mjs` records how long the old checks take.

## Tests

```sh
node --test scripts/scenaria-import/*.test.mjs
```
