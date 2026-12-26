#!/usr/bin/env bash
# Trial: add Scenaria's two package files to this workspace and to pnpm-lock.yaml, with npm's versions.
# Use from the repository's root: workspace.sh <Scenaria checkout>
set -euo pipefail
source=$(cd "$1" && pwd)
work=$(mktemp -d)
cp "$source/package.json" "$source/package-lock.json" "$work/"
corepack pnpm -C "$work" --ignore-workspace import
mkdir -p apps/scenaria libs/scenaria
cp "$source/package.json" apps/scenaria/package.json
node --input-type=module --eval "
  import { readFileSync, writeFileSync } from 'node:fs';
  const { dependencies } = JSON.parse(readFileSync('apps/scenaria/package.json', 'utf8'));
  const names = ['pixi.js', 'react', 'sharp', 'ws', 'zod'];
  writeFileSync('libs/scenaria/package.json', JSON.stringify({ name: 'scenaria-libs', private: true, type: 'module',
    dependencies: Object.fromEntries(names.map(name => [name, dependencies[name]])) }, null, 2) + '\n');
"
sed -i 's#^  - apps/site\r\{0,1\}$#  - apps/site\n  - apps/scenaria\n  - libs/scenaria#' pnpm-workspace.yaml
grep -q '^  - libs/scenaria$' pnpm-workspace.yaml
node scripts/scenaria-import/seed-lockfile.mjs pnpm-lock.yaml "$work/pnpm-lock.yaml"
corepack pnpm install --lockfile-only --no-frozen-lockfile
rm -r "$work"
git diff --stat -- pnpm-lock.yaml
