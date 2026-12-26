#!/usr/bin/env bash
# Brings the move up to date: imports a Scenaria commit on the newest main, puts the hand edits on
# top of it and makes the lockfile again. Run it from the root of the move's worktree:
#   refresh.sh <Scenaria clone> <commit> [--confirm <file>]...
# The branch holds the generated import, the hand edits, and the lockfile as its last commit.
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
clone=$1
commit=$(git -C "$clone" rev-parse --verify "$2^{commit}")
shift 2
branch=$(git symbolic-ref --short HEAD)
lock='build(scenaria): add its packages to the lockfile'
[[ -z $(git status --porcelain) ]] || { echo 'Commit your changes first.' >&2; exit 1; }
[[ $(git show -s --format=%s HEAD) == "$lock" ]] || { echo "The last commit has to be \"$lock\"." >&2; exit 1; }
[[ $(git diff --name-only HEAD~ HEAD) == pnpm-lock.yaml ]]

old=$(git log --first-parent --format=%H --grep='^Files from octadecimal/scenaria at commit$' origin/main..HEAD)
[[ $old =~ ^[0-9a-f]{40}$ ]] || { echo 'Expected one import on this branch.' >&2; exit 1; }
since=$(git show -s --format=%b "$old" | grep -oE '[0-9a-f]{40}')
echo "From $since to $commit, on $(git rev-parse origin/main)"

node "$tools/import.mjs" --source "$clone" --commit "$commit" --since "$since" --out "$branch-import" --force "$@"
new=$(git rev-parse "$branch-import")
git branch --force "$branch-before"
git reset --quiet --hard HEAD~
if ! git rebase --quiet --onto "$new" "$old"; then
  echo "Resolve the conflict and run \"git rebase --continue\". Then: bash $tools/lockfile.sh $clone $commit" >&2
  exit 1
fi
bash "$tools/lockfile.sh" "$clone" "$commit"
node "$tools/check.mjs" HEAD
echo "The hand edits that this changed, against $branch-before:"
git range-diff --no-color -s "$old..$branch-before" "$new..HEAD"
