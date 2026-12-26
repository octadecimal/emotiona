#!/usr/bin/env bash
# Trial: add Scenaria's packages to pnpm-lock.yaml with the versions npm had chosen.
# Use from the root of an import that has its hand edits: workspace.sh <old Scenaria checkout>
set -euo pipefail
source=$(cd "$1" && pwd)
work=$(mktemp -d)
cp "$source/package.json" "$source/package-lock.json" "$work/"
corepack pnpm -C "$work" --ignore-workspace import
grep -q '^  - libs/scenaria$' pnpm-workspace.yaml
cp pnpm-lock.yaml "$work/before.yaml"
node "$(dirname "$0")/seed-lockfile.mjs" pnpm-lock.yaml "$work/pnpm-lock.yaml"
corepack pnpm install --lockfile-only --no-frozen-lockfile
git diff --no-index --stat "$work/before.yaml" pnpm-lock.yaml || true
rm -r "$work"
