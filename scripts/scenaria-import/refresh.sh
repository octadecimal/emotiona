#!/usr/bin/env bash
# Brings the move up to date: imports a Scenaria commit on the newest main, puts the hand edits on
# top of it and makes the lockfile again. Run it from the root of the move's worktree:
#   refresh.sh <Scenaria clone> <commit> [--confirm <file>]...
#   refresh.sh --continue    after you fixed what stopped it
#   refresh.sh --abort       puts the branch back as it was before the refresh
# The branch holds the generated import, then hand edits as ordinary commits. The commit with the
# lockfile may be anywhere among them. It is dropped, and made again as the last one.
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
self="bash \"$tools/refresh.sh\""
lock='build(scenaria): add its packages to the lockfile'
branch=$(git symbolic-ref --quiet --short HEAD) || { echo 'Switch to the branch of the move first.' >&2; exit 1; }
state=$(git rev-parse --git-path scenaria-refresh)
picking() { git rev-parse --quiet --verify CHERRY_PICK_HEAD > /dev/null; }
fail() { printf '%s\n' "$@" >&2; exit 1; }
clean() { [[ -z $(git status --porcelain) ]]; }

# Another session may fetch in the same clone at the same moment, so one collision is no reason to stop.
newest() { # <clone> <branch>
  for _ in 1 2 3; do
    if git -C "$1" fetch --quiet origin "$2"; then return; fi
    sleep 2
  done
  fail "Could not fetch $2 of $1. Nothing changed."
}

# From the moment the branch changes, every failure names both ways on.
stopped() {
  local status=$?
  ((status == 0)) || cat >&2 <<END

The refresh stopped halfway. Fix the cause, commit it if it is not a conflict, and go on with:
  $self --continue
Or put $branch back as it was before the refresh:
  $self --abort
END
  exit "$status"
}
load() {
  [[ -f $state ]] || fail 'No refresh is under way.'
  local on=
  # shellcheck source=/dev/null
  source "$state"
  [[ $on == "$branch" ]] || fail "The refresh that is under way is on $on."
}
finish() {
  [[ $(git log -1 --format=%s) == "$lock" ]] || bash "$tools/lockfile.sh" "$clone" "$commit"
  node "$tools/check.mjs" HEAD
  echo "Hand edits, before and after:"
  git range-diff --no-color -s "$old..$before" "$new..HEAD"
  rm "$state"
  echo "Done. $branch holds Scenaria $commit on main $main. It was $before before, also as $branch-before."
}

case ${1-} in
  --abort)
    load
    if picking; then git cherry-pick --quit; fi
    git reset --quiet --hard "$before"
    rm "$state"
    echo "$branch is back at $before."
    exit
    ;;
  --continue)
    load
    trap stopped EXIT
    if picking; then
      [[ -z $(git diff --name-only --diff-filter=U) ]] || fail 'These still have conflicts. Resolve them and add them with git add:' "$(git diff --name-only --diff-filter=U)"
      git -c core.editor=true cherry-pick --continue
    fi
    clean || fail 'Commit your changes first.'
    [[ -z $(git rev-list "$new..HEAD" -- pnpm-lock.yaml) || $(git log -1 --format=%s) == "$lock" ]] || fail 'Leave pnpm-lock.yaml out of your commits. This script makes it.'
    finish
    exit
    ;;
esac

(($# >= 2)) || fail 'Use: refresh.sh <Scenaria clone> <commit> [--confirm <file>]..., --continue or --abort'
[[ ! -f $state ]] || fail 'A refresh is under way. Go on with it or put the branch back:' "  $self --continue" "  $self --abort"
clean || fail 'Commit your changes first. A change that you carried over by hand gets a commit of its own.'
clone=$(cd "$1" && pwd)
# An outdated main or clone would make an import that nobody asked for.
newest . main
newest "$clone" "$(git -C "$clone" symbolic-ref --short refs/remotes/origin/HEAD | sed 's|^origin/||')"
commit=$(git -C "$clone" rev-parse --verify "$2^{commit}")
shift 2
main=$(git rev-parse --verify origin/main)
before=$(git rev-parse HEAD)

old=$(git log --first-parent --format=%H --grep='^Files from octadecimal/scenaria at commit$' "$main..HEAD")
[[ $old =~ ^[0-9a-f]{40}$ ]] || fail 'Expected one import on this branch.'
since=$(git show -s --format=%b "$old" | grep -oE '^[0-9a-f]{40}')
edits=()
while read -r edit; do
  files=$(git diff-tree --no-commit-id --name-only -r "$edit")
  if [[ $(git show -s --format=%s "$edit") == "$lock" ]]; then
    [[ $files == pnpm-lock.yaml ]] || fail "$edit is the lockfile's commit, but it also changes other files. Give them a commit of their own:" "$files"
  elif grep -qx pnpm-lock.yaml <<< "$files"; then
    fail "$edit changes pnpm-lock.yaml. Leave it out of that commit. This script makes it."
  else
    edits+=("$edit")
  fi
done < <(git rev-list --reverse --first-parent "$old..HEAD")
((${#edits[@]})) || fail 'Expected hand edits on top of the import.'

echo "From Scenaria $since to $commit, on main $main"
# This stops when a file that is merged by hand changed. Nothing here has changed yet.
node "$tools/import.mjs" --source "$clone" --commit "$commit" --since "$since" --onto "$main" --out "$branch-import" --force "$@"
new=$(git rev-parse "$branch-import")
git branch --force "$branch-before" "$before"
declare -p clone commit main old new before | sed 's/^declare -[-a-z]* //' > "$state"
printf 'on=%q\n' "$branch" >> "$state"
trap stopped EXIT
git reset --quiet --hard "$new"
git cherry-pick "${edits[@]}" > /dev/null
finish
