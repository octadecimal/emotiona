#!/usr/bin/env bash
set -euo pipefail

base_sha="$BASE_SHA"
if [[ "$GITHUB_EVENT_NAME" == pull_request ]]; then
  # The event base may be stale; the pinned test merge records the actual base.
  [[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ && "$PR_HEAD_SHA" =~ ^[0-9a-f]{40}$ ]] || {
    echo 'Expected full test merge and pull request head SHAs.' >&2; exit 1;
  }
  [[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]] || {
    echo 'Checkout does not match the pinned test merge.' >&2; exit 1;
  }
  parents=$(git rev-list --parents -n 1 "$GITHUB_SHA")
  read -r -a fields <<< "$parents"
  if [[ ${#fields[@]} -ne 3 || "${fields[0]}" != "$GITHUB_SHA" || "${fields[2]}" != "$PR_HEAD_SHA" ]]; then
    echo 'Test merge must have exactly two parents and the pinned PR head as its second parent.' >&2
    exit 1
  fi
  base_sha="${fields[1]}"
elif [[ "$base_sha" == 0000000000000000000000000000000000000000 ]]; then
  base_sha="$(git hash-object -t tree /dev/null)"
fi

git diff --check "$base_sha" HEAD --
docs_only=false
if [[ "$GITHUB_EVENT_NAME" == pull_request || "$GITHUB_EVENT_NAME" == push ]]; then
  diff_status=0
  # Markdown, plan mockups, and documentation images do not enter workspace checks.
  # Keep JSON and images under apps/ in the full-check path.
  git diff --quiet --no-renames "$base_sha" HEAD -- . \
    ':(exclude,glob)**/*.md' \
    ':(exclude,glob)docs/plans/mockups/*/*.html' \
    ':(exclude,glob)docs/**/*.png' \
    ':(exclude,glob)docs/**/*.jpg' \
    ':(exclude,glob)docs/**/*.jpeg' \
    ':(exclude,glob)docs/**/*.gif' \
    ':(exclude,glob)docs/**/*.webp' \
    ':(exclude,glob)docs/**/*.avif' \
    ':(exclude,glob)docs/**/*.svg' || diff_status=$?
  case "$diff_status" in
    0) docs_only=true ;;
    1) ;;
    *) echo "Unable to determine whether the change is docs-only (git diff status $diff_status)." >&2; exit "$diff_status" ;;
  esac
fi
printf 'base_sha=%s\ndocs_only=%s\n' "$base_sha" "$docs_only" >> "$GITHUB_OUTPUT"
