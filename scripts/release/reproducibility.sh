#!/usr/bin/env bash
# Audit clean builds in different paths at different revisions.
set -euo pipefail

cd "${1:?usage: reproducibility.sh <original-checkout>}"
original="$(pwd -P)"
here="$original/scripts/release"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
source="$work/independent-source"
mkdir "$source"

target="$(git rev-parse HEAD)"
git archive "$target" | tar -x -C "$source"
cd "$source"
# Tailwind must ignore even valid, distinct utility classes in non-runtime files.
printf '\n<!-- z-[741] -->\n' >> docs/plans.md
printf '\n# z-[742]\n' >> .github/workflows/ci.yml
printf '\n// z-[743]\n' >> apps/studio/src/studio.test.tsx
printf '\n// z-[744]\n' >> apps/studio/e2e/studio.spec.ts
git init --quiet
git add -A
git -c user.name='Release fixture' -c user.email=release@example.invalid -c commit.gpgSign=false \
  commit --quiet -m 'test: create independent build fixture'
revision="$(git rev-parse HEAD)"
[[ "$revision" != "$target" ]]
export GITHUB_SHA="$revision"
corepack pnpm install --frozen-lockfile
bash "$here/build.sh" "$source"

digest() { node "$here/stamp.ts" digest "$1/target/release/emotiona-api" "$1/apps/studio/dist"; }
expected="$(digest "$original")"
actual="$(digest "$source")"
if [[ "$expected" != "$actual" ]]; then
  sha256sum "$original/target/release/emotiona-api" "$source/target/release/emotiona-api" >&2
  diff -qr --exclude=.vite "$original/apps/studio/dist" "$source/apps/studio/dist" >&2 || true
  printf 'Runtime digests differ: %s (%s) != %s (%s)\n' "$target" "$expected" "$revision" "$actual" >&2
  exit 1
fi
printf 'Independent runtimes match: %s and %s (%s)\n' "$target" "$revision" "$actual"
