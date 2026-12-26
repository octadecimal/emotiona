# Scenaria's import

Tools for [Scenaria's move](https://github.com/octadecimal/slotbench/blob/main/docs/plans/scenaria-move.md). They live on the branch `scenaria-import`, which never merges and stays until no old branch is left to carry over. Run everything from the root of a clone of this repository.

## Import a commit

```sh
node scripts/scenaria-import/import.mjs --source <Scenaria clone> --commit <commit> --out <new branch>
node scripts/scenaria-import/check.mjs <new branch>
```

`import.mjs` reads the Scenaria clone and changes nothing in it. It writes one commit on top of `--onto`, which is `origin/main` unless you name another commit, and creates the branch. `--force` replaces an existing branch. The commit has the source commit's date, so a second run gives the same commit.

It stops when:

- A file has no rule in [`map.mjs`](map.mjs).
- `--onto` already holds an imported file.
- `--since <commit>` is given and a file that is merged by hand has changed since then. Name the commit of the last import there. Carry each change over, then add `--confirm <file>` for it.

`check.mjs` lists relative references that lead nowhere and old paths that are left in code. On a fresh import it names the files that need a hand edit. It passes once they are made.

## Bring the move up to date

Import the newer commit with `--since`, then put the hand edits on top of it:

```sh
git rebase --onto <new import> <old import> <the move's branch>
```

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

[`record.mjs`](record.mjs) writes down what a build holds: the names and results of the tests, the compiled server files, the editor's files, the packages and the database fingerprint. It maps the new layout back to the old one. [`compare.mjs`](compare.mjs) lists each difference between two records and fails on any, unless a file of reasons explains it. Nothing explains a changed fingerprint.

[The workflow](../../.github/workflows/scenaria-import.yml) shows each command. On every push to this branch it builds the old commit twice, builds the import with the smallest hand edits, packages that with pnpm's flat install, and compares.

## Trial only

`trial-edits.mjs`, `workspace.sh`, `seed-lockfile.mjs` and `package_flat.py` stand in for hand edits that the move itself makes.

## Tests

```sh
node --test scripts/scenaria-import/*.test.mjs
```
