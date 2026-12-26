#!/usr/bin/env bash
# Brings the move up to date: imports a Scenaria commit on the newest main, puts the hand edits on
# top of it and makes the lockfile again. Run it from the root of the move's worktree:
#   refresh.sh <Scenaria clone> <full commit id> [--trial] [--confirm <file>]...
#   refresh.sh --continue    after you fixed what stopped it
#   refresh.sh --abort       puts the branch back as it was before the refresh
# The commit has to be the newest master and the one that www.scenaria.app runs. --trial takes any.
# The branch holds the generated import, then hand edits as ordinary commits, each with a subject of
# its own. The commit with the lockfile is dropped wherever it is, and made again as the last one.
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
self="bash \"$tools/refresh.sh\""
site=https://www.scenaria.app
lock='build(scenaria): add its packages to the lockfile'
branch=$(git symbolic-ref --quiet --short HEAD) || { echo 'Switch to the branch of the move first.' >&2; exit 1; }
state=$(git rev-parse --git-path scenaria-refresh)
fail() { printf '%s\n' "$@" >&2; exit 1; }
clean() { [[ -z $(git status --porcelain) ]]; }
subject() { git show -s --format=%s "$1"; }
# The commit on top of the new import that is this hand edit. Git keeps the time of the author when it
# picks a commit, also when a conflict is committed by hand. Another commit with the same subject differs.
applied() {
  local id name edit
  edit=$(git show -s --format='%at %s' "$1")
  while read -r id name; do
    if [[ $name == "$edit" ]]; then echo "$id"; return; fi
  done < <(git log --first-parent --format='%H %at %s' "$new..HEAD")
}

# From the moment the branch changes, every failure names both ways on.
stopped() {
  local status=$?
  ((status == 0)) || cat >&2 <<END

The refresh stopped halfway. Fix the cause, commit it if it is not a conflict, and go on with:
  $self --continue
Or put $branch back as it was before the refresh. This saves what is there now on another branch:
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
save() {
  declare -p clone commit main old new before edits present | sed 's/^declare -[-a-z]* //' > "$state"
  printf 'on=%q\n' "$branch" >> "$state"
}

# Puts each hand edit that is not there yet on top. It asks the history, not Git's own queue, so it
# makes no difference how a conflict was committed.
replay() {
  local edit name head
  for edit in "${edits[@]}"; do
    name=$(subject "$edit")
    if [[ -n $(applied "$edit") || " ${present[*]} " == *" $edit "* ]]; then continue; fi
    head=$(git rev-parse HEAD)
    git cherry-pick --empty=drop "$edit" > /dev/null
    if [[ $(git rev-parse HEAD) == "$head" ]]; then
      echo "Already on main: $name"
      present+=("$edit")
      save
    fi
  done
}
finish() {
  local edit missing=()
  git merge-base --is-ancestor "$new" HEAD || fail "$branch no longer holds the new import $new."
  replay
  for edit in "${edits[@]}"; do
    if [[ -z $(applied "$edit") && " ${present[*]} " != *" $edit "* ]]; then missing+=("$(subject "$edit")"); fi
  done
  ((${#missing[@]} == 0)) || fail 'These hand edits are missing:' "${missing[@]}"
  # Before the lockfile, so that a fix still goes below it.
  node "$tools/check.mjs" HEAD
  if [[ $(subject HEAD) != "$lock" ]]; then
    [[ -z $(git rev-list "$new..HEAD" -- pnpm-lock.yaml) ]] || fail 'Leave pnpm-lock.yaml out of your commits. This script makes it.'
    bash "$tools/lockfile.sh" "$clone" "$commit"
  fi
  echo 'Hand edits, before and after. A "!" is a change, for example from a conflict:'
  git range-diff --no-color -s "$old..$before" "$new..HEAD"
  rm "$state"
  echo "Done. $branch is $(git rev-parse HEAD), with Scenaria $commit on main $main."
  echo "It was $before before, also as $branch-before. Push it, then pin both in the import workflow:"
  echo "  SOURCE: $commit"
  echo "  MOVE: $(git rev-parse HEAD)"
}

case ${1-} in
  --abort)
    load
    # Everything that is there now on a branch of its own: what is staged as one commit, and what
    # differs from that in the files as another. A file with a conflict has only the second.
    saved="$branch-aborted-$(date +%Y%m%d-%H%M%S)"
    index=$(mktemp -u)
    cp "$(git rev-parse --git-path index)" "$index"
    if [[ -n $(git diff --name-only --diff-filter=U) ]]; then
      git diff --name-only -z --diff-filter=U | GIT_INDEX_FILE=$index git add --all --pathspec-from-file=- --pathspec-file-nul
    fi
    staged=$(git commit-tree "$(GIT_INDEX_FILE=$index git write-tree)" -p HEAD -m 'wip: what an aborted refresh had staged')
    GIT_INDEX_FILE=$index git add --all
    files=$(git commit-tree "$(GIT_INDEX_FILE=$index git write-tree)" -p "$staged" -m 'wip: what an aborted refresh had in its files')
    rm "$index"
    git branch "$saved" "$files"
    git cherry-pick --quit 2> /dev/null || true
    git reset --quiet --hard "$before"
    rm "$state"
    echo "$branch is back at $before. What was there is on $saved."
    exit
    ;;
  --continue)
    load
    trap stopped EXIT
    open=$(git diff --name-only --diff-filter=U)
    [[ -z $open ]] || fail 'These still have conflicts. Resolve them and add them with git add:' "$open"
    if git rev-parse --quiet --verify CHERRY_PICK_HEAD > /dev/null; then
      ! git diff --quiet HEAD || fail "Nothing is left of \"$(subject CHERRY_PICK_HEAD)\". If that is right, say so with an empty commit:" '  git commit --allow-empty --no-edit'
      git -c core.editor=true cherry-pick --continue
    fi
    clean || fail 'Commit your changes first.'
    finish
    exit
    ;;
esac

[[ ! -f $state ]] || fail 'A refresh is under way. Go on with it or put the branch back:' "  $self --continue" "  $self --abort"
(($# >= 2)) || fail 'Use: refresh.sh <Scenaria clone> <full commit id> [--trial] [--confirm <file>]..., --continue or --abort'
clone=$(cd "$1" && pwd)
commit=$2
shift 2
trial=
if [[ ${1-} == --trial ]]; then trial=yes; shift; fi
[[ $commit =~ ^[0-9a-f]{40}$ ]] || fail "Name the commit in full, not as \"$commit\". A name can mean an older commit in this clone."
clean || fail 'Commit your changes first. A change that you carried over by hand gets a commit of its own.'
# Another session may fetch in the same clone at the same moment, so one collision is no reason to stop.
newest() { # <clone> <branch>
  for _ in 1 2 3; do
    if git -C "$1" fetch --quiet origin "$2"; then return; fi
    sleep 2
  done
  fail "Could not fetch $2 of $1. Nothing changed."
}
newest . main
newest "$clone" master
main=$(git rev-parse --verify origin/main)
before=$(git rev-parse HEAD)
git -C "$clone" cat-file -e "$commit^{commit}" 2> /dev/null || fail "$clone has no commit $commit."
if [[ -z $trial ]]; then
  master=$(git -C "$clone" rev-parse --verify origin/master)
  [[ $commit == "$master" ]] || fail "The newest master is $master, not $commit. Use --trial if this is not the final import."
  answer=$(curl -fsS --max-time 15 "$site/healthz") || fail "Cannot read what $site runs. Use --trial if this is not the final import."
  [[ $answer == "{\"sha\":\"$commit\"}" ]] || fail "$site runs $answer, not $commit. Use --trial if this is not the final import."
fi

old=$(git log --first-parent --format=%H --grep='^Files from octadecimal/scenaria at commit$' "$main..HEAD")
[[ $old =~ ^[0-9a-f]{40}$ ]] || fail 'Expected one import on this branch.'
since=$(git show -s --format=%b "$old" | grep -oE '^[0-9a-f]{40}')
edits=()
present=()
while read -r edit; do
  files=$(git diff-tree --no-commit-id --name-only -r "$edit")
  if [[ $(subject "$edit") == "$lock" ]]; then
    [[ $files == pnpm-lock.yaml ]] || fail "$edit is the lockfile's commit, but it also changes other files. Give them a commit of their own:" "$files"
  elif grep -qx pnpm-lock.yaml <<< "$files"; then
    fail "$edit changes pnpm-lock.yaml. Leave it out of that commit. This script makes it."
  else
    edits+=("$edit")
  fi
done < <(git rev-list --reverse --first-parent "$old..HEAD")
((${#edits[@]})) || fail 'Expected hand edits on top of the import.'
twice=$(git show -s --format=%s "${edits[@]}" | sort | uniq -d)
[[ -z $twice ]] || fail 'Two hand edits have the same subject. Give each its own:' "$twice"

echo "From Scenaria $since to $commit, on main $main"
# This stops when a file that is merged by hand changed. Nothing here has changed yet.
node "$tools/import.mjs" --source "$clone" --commit "$commit" --since "$since" --onto "$main" --out "$branch-import" --force "$@"
new=$(git rev-parse "$branch-import")
git branch --force "$branch-before" "$before"
save
trap stopped EXIT
git reset --quiet --hard "$new"
finish
