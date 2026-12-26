#!/usr/bin/env bash
# Adds Scenaria's packages to pnpm-lock.yaml with the versions that npm had chosen, and commits it.
# Run it from the root of the move's worktree, without other changes: lockfile.sh <Scenaria clone> <commit>
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
for file in package.json package-lock.json; do git -C "$1" show "$2:$file" > "$work/$file"; done
corepack pnpm -C "$work" --ignore-workspace import > /dev/null
grep -q '^  - libs/scenaria' pnpm-workspace.yaml
cp pnpm-lock.yaml "$work/before.yaml"
node "$tools/seed-lockfile.mjs" pnpm-lock.yaml "$work/pnpm-lock.yaml"
corepack pnpm install --lockfile-only --no-frozen-lockfile > /dev/null
# Only entries of Scenaria may be new, and none of another product may change.
node "$tools/lock-changes.mjs" "$work/before.yaml" pnpm-lock.yaml
git add pnpm-lock.yaml
git commit --quiet -m 'build(scenaria): add its packages to the lockfile'
