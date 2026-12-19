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

is_docs_only_diff() {
  local diff_status=0
  # Markdown, plan mockups, and documentation images do not enter workspace checks.
  # Keep JSON and images under apps/ in the full-check path.
  git diff --quiet --no-renames "$1" HEAD -- . \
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
    0) return 0 ;;
    1) return 1 ;;
    *) echo "Unable to determine whether the change is docs-only (git diff status $diff_status)." >&2; exit "$diff_status" ;;
  esac
}

is_docs_only_path() {
  local path=$1
  case "$path" in
    *.md | docs/*.png | docs/*.jpg | docs/*.jpeg | docs/*.gif | docs/*.webp | docs/*.avif | docs/*.svg)
      return 0
      ;;
  esac
  [[ "$path" =~ ^docs/plans/mockups/[^/]+/[^/]*\.html$ ]]
}

classify_pr_changes() {
  local base=$1
  local diff_file path seen_any=false
  rust_changed=false
  deploy_changed=false
  release_changed=false
  diff_file=$(mktemp)
  if ! git diff --name-only --no-renames -z "$base" HEAD -- > "$diff_file"; then
    rm -f "$diff_file"
    echo 'Unable to list changed paths for pull request check scoping.' >&2
    exit 1
  fi
  while IFS= read -r -d '' path; do
    seen_any=true
    if is_docs_only_path "$path"; then
      continue
    fi
    case "$path" in
      apps/studio/* | packages/emotiona-consumer/*)
        ;;
      deploy/*)
        deploy_changed=true
        ;;
      scripts/release/*)
        release_changed=true
        ;;
      .github/workflows/* | scripts/ci/*)
        rust_changed=true
        deploy_changed=true
        release_changed=true
        ;;
      *)
        rust_changed=true
        release_changed=true
        ;;
    esac
  done < "$diff_file"
  rm -f "$diff_file"
  if [[ "$seen_any" != true ]]; then
    rust_changed=true
    deploy_changed=true
    release_changed=true
  fi
}

git diff --check "$base_sha" HEAD --
docs_only=false
if [[ "$GITHUB_EVENT_NAME" == pull_request || "$GITHUB_EVENT_NAME" == push ]]; then
  if is_docs_only_diff "$base_sha"; then
    docs_only=true
  fi
fi

# On main pushes with deploy enabled, do not let a docs-only push skip CI/deploy
# while undeployed non-docs changes exist since the live release.
if [[ "$docs_only" == true && "$GITHUB_EVENT_NAME" == push && "${GITHUB_REF:-}" == refs/heads/main && "${DEPLOY_ENABLED:-}" == true ]]; then
  health_pattern='^\{"status":"ok","release":"([0-9a-f]{40})"\}$'
  health_body=""
  health_rc=0
  if [[ -z "${PUBLIC_URL:-}" ]]; then
    health_rc=1
  else
    health_body=$(curl -fsS --max-time 10 -A emotiona-ci-changes -H 'Cache-Control: no-cache' \
      "$PUBLIC_URL/api/health" 2>/dev/null) || health_rc=$?
  fi
  if [[ $health_rc -eq 0 && $health_body =~ $health_pattern ]]; then
    deployed_sha="${BASH_REMATCH[1]}"
    if git merge-base --is-ancestor "$deployed_sha" HEAD 2>/dev/null; then
      if ! is_docs_only_diff "$deployed_sha"; then
        printf 'Live release %s is behind HEAD with undeployed non-docs changes; running full CI.\n' "$deployed_sha" >&2
        docs_only=false
      fi
    elif git merge-base --is-ancestor HEAD "$deployed_sha" 2>/dev/null; then
      : # HEAD is already at or behind the live release.
    else
      printf '::warning::Live release %s is not in the history of HEAD; running full CI to avoid masking an undeployed change.\n' "$deployed_sha" >&2
      docs_only=false
    fi
  else
    printf '::warning::Cannot read the live release from %s/api/health; running full CI to avoid masking an undeployed change.\n' "${PUBLIC_URL:-<unset>}" >&2
    docs_only=false
  fi
fi
rust_changed=true
deploy_changed=true
release_changed=true
if [[ "$docs_only" == true ]]; then
  rust_changed=false
  deploy_changed=false
  release_changed=false
elif [[ "$GITHUB_EVENT_NAME" == pull_request ]]; then
  classify_pr_changes "$base_sha"
fi
printf 'base_sha=%s\ndocs_only=%s\nrust_changed=%s\ndeploy_changed=%s\nrelease_changed=%s\n' \
  "$base_sha" "$docs_only" "$rust_changed" "$deploy_changed" "$release_changed" >> "$GITHUB_OUTPUT"
