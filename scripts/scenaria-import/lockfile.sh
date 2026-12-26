#!/usr/bin/env bash
# Adds Scenaria's packages to pnpm-lock.yaml with the versions that npm had chosen, and commits it.
# When it fails, pnpm-lock.yaml is as it was. refresh.sh runs it:
#   lockfile.sh <Scenaria clone> <commit>
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
[[ -z $(git status --porcelain) ]] || { echo 'Commit your changes first.' >&2; exit 1; }
work=$(mktemp -d)
cp pnpm-lock.yaml "$work/before.yaml"
restore() {
  local status=$?
  if ((status)); then
    git restore --staged --worktree pnpm-lock.yaml
    echo 'The lockfile step failed, and pnpm-lock.yaml is as it was.' >&2
  fi
  rm -r "$work"
  exit "$status"
}
trap restore EXIT
for file in package.json package-lock.json; do git -C "$1" show "$2:$file" > "$work/$file"; done
corepack pnpm -C "$work" --ignore-workspace import > "$work/log" || { cat "$work/log" >&2; exit 1; }
grep -q '^  - libs/scenaria' pnpm-workspace.yaml
node "$tools/seed-lockfile.mjs" pnpm-lock.yaml "$work/pnpm-lock.yaml"
corepack pnpm install --lockfile-only --no-frozen-lockfile > "$work/log" || { cat "$work/log" >&2; exit 1; }
# Only entries of Scenaria may be new, and none of another product may change.
node "$tools/lock-changes.mjs" "$work/before.yaml" pnpm-lock.yaml
git add pnpm-lock.yaml
git commit --quiet -m 'build(scenaria): add its packages to the lockfile'
