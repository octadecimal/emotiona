#!/usr/bin/env bash
# Audit clean builds in different paths at different revisions.
#
# The independent build also proves the version rule (rule.ts). It has none of the
# tests, documents and test or lint configs that the rule leaves out, and its tooling
# files are changed, so it can match only when none of them reaches the release. The
# root configuration stays, because the build needs it. A change there ships with the
# next app change.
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
git init --quiet
git add -A
# The draft covers today's folders until the rule file exists.
rule="$original/apps/emotiona/release-rule.json"
[[ -f "$rule" ]] || rule="$here/draft-rule.json"
node "$here/rule.ts" left-out "$rule" >"$work/left-out"
removed=0
# Tailwind must ignore even valid, distinct utility classes in non-runtime files.
while IFS= read -r -d '' path; do
  case "$path" in
    # Nx finds the build in this file, so change it instead.
    apps/*/project.json | packages/*/project.json | libs/*/project.json)
      node -e '
        const { readFileSync, writeFileSync } = require("node:fs");
        const project = JSON.parse(readFileSync(process.argv[1], "utf8"));
        writeFileSync(process.argv[1], JSON.stringify({ ...project, tags: ["z-[745]"] }));
      ' "$path"
      ;;
    apps/* | crates/* | docs/* | libs/* | packages/* | *.md)
      rm -- "$path"
      removed=$((removed + 1))
      ;;
    .github/*.yml | deploy/*.sh | deploy/*.yml | scripts/*.sh) printf '\n# z-[742]\n' >>"$path" ;;
    scripts/*.mjs | scripts/*.ts) printf '\n// z-[742]\n' >>"$path" ;;
  esac
done <"$work/left-out"
if ((removed == 0)); then
  echo "reproducibility.sh: the version rule in $rule leaves out no test or document" >&2
  exit 1
fi
mkdir -p docs apps/emotiona/studio/src apps/emotiona/studio/e2e
printf '<!-- z-[741] -->\n' >docs/plans.md
printf '// z-[743]\n' >apps/emotiona/studio/src/left-out.test.tsx
printf '// z-[744]\n' >apps/emotiona/studio/e2e/left-out.spec.ts
printf 'Built without %s tests and documents that add no version.\n' "$removed"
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

expected="$(node "$here/stamp.ts" digest "$original_bin" "$original/apps/emotiona/studio/dist")"
actual="$(node "$here/stamp.ts" digest "$source_bin" "$source/apps/emotiona/studio/dist")"
if [[ "$expected" != "$actual" ]]; then
  if [[ "$studio_only" != true ]]; then
    sha256sum "$original_bin" "$source_bin" >&2
  fi
  diff -qr --exclude=.vite "$original/apps/emotiona/studio/dist" "$source/apps/emotiona/studio/dist" >&2 || true
  printf 'Runtime digests differ: %s (%s) != %s (%s)\n' "$target" "$expected" "$revision" "$actual" >&2
  exit 1
fi
printf 'Independent runtimes match: %s and %s (%s)\n' "$target" "$revision" "$actual"
