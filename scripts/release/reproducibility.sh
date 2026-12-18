#!/usr/bin/env bash
# Audit clean builds in different paths at different revisions.
set -euo pipefail

usage() {
  echo "usage: reproducibility.sh [--studio-only] <original-checkout>" >&2
  exit 2
}

studio_only=false
if [[ $# -gt 0 && "$1" == "--studio-only" ]]; then
  studio_only=true
  shift
fi

if [[ $# -ne 1 || -z "$1" || "$1" == -* ]]; then
  usage
fi

cd "$1"
original="$(pwd -P)"
original_bin="$original/target/release/emotiona-api"
if [[ "$studio_only" == true ]]; then
  if [[ -L "$original_bin" || ! -f "$original_bin" || ! -x "$original_bin" ]]; then
    echo "reproducibility.sh: expected an executable regular file at $original_bin" >&2
    exit 1
  fi
fi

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
if [[ "$studio_only" == true ]]; then
  bash "$here/build.sh" --studio-only "$source"
  source_bin="$original_bin"
else
  bash "$here/build.sh" "$source"
  source_bin="$source/target/release/emotiona-api"
fi

expected="$(node "$here/stamp.ts" digest "$original_bin" "$original/apps/studio/dist")"
actual="$(node "$here/stamp.ts" digest "$source_bin" "$source/apps/studio/dist")"
if [[ "$expected" != "$actual" ]]; then
  if [[ "$studio_only" != true ]]; then
    sha256sum "$original_bin" "$source_bin" >&2
  fi
  diff -qr --exclude=.vite "$original/apps/studio/dist" "$source/apps/studio/dist" >&2 || true
  printf 'Runtime digests differ: %s (%s) != %s (%s)\n' "$target" "$expected" "$revision" "$actual" >&2
  exit 1
fi
printf 'Independent runtimes match: %s and %s (%s)\n' "$target" "$revision" "$actual"
