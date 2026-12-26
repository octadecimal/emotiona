#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   bash scripts/ci/changes.sh                         Decide which checks this event needs.
#   bash scripts/ci/changes.sh confirm-rust-skip SHA   Succeed only when this push may skip the
#                                                      Rust checks because SHA passed them.

here="$(dirname "${BASH_SOURCE[0]}")"
base_sha="${BASE_SHA-}"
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

# Sets the change flags from the paths that differ between a commit and HEAD.
classify_changes() {
  local base=$1
  local diff_file path seen_any=false
  rust_changed=false
  deploy_changed=false
  release_changed=false
  diff_file=$(mktemp) || return 1
  if ! git diff --name-only --no-renames -z "$base" HEAD -- > "$diff_file"; then
    rm -f "$diff_file"
    echo 'Unable to list changed paths for check scoping.' >&2
    return 1
  fi
  while IFS= read -r -d '' path; do
    seen_any=true
    if is_docs_only_path "$path"; then
      continue
    fi
    case "$path" in
      apps/emotiona/studio/* | libs/emotiona/consumer/*)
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

# Prints whether the paths that differ between a commit and HEAD can affect Mechanaria.
# It leaves out only what Mechanaria never reads, so an unknown path counts.
# Glob comes before exclude here because deploy/ci/test-deploy.sh reads every pattern that
# is written the other way around as the docs-only list, which must match deploy.sh.
mechanaria_changes() {
  local diff_status=0
  git diff --quiet --no-renames "$1" HEAD -- . \
    ':(glob,exclude)*.md' \
    ':(glob,exclude)docs/**' \
    ':(glob,exclude)apps/emotiona/**' \
    ':(glob,exclude)apps/site/**' \
    ':(glob,exclude)libs/emotiona/**' \
    ':(glob,exclude)deploy/**' \
    ':(glob,exclude)scripts/release/**' \
    ':(glob,exclude)Cargo.*' \
    ':(glob,exclude)rust-toolchain.toml' || diff_status=$?
  case "$diff_status" in
    0) echo false ;;
    1) echo true ;;
    *) echo "Unable to list changes for Mechanaria (git diff status $diff_status)." >&2; return "$diff_status" ;;
  esac
}

# Succeeds only when this push to main may skip the Rust checks: HEAD is the pushed
# commit, the reference is an ancestor of it that passed CI on main, something
# differs from it, and none of that affects Rust. Returns failure for every doubt,
# so the caller runs them.
rust_matches_passing_release() {
  local reference=$1 run_id
  local rust_changed deploy_changed release_changed # set by classify_changes
  if [[ "$GITHUB_EVENT_NAME" != push || "${GITHUB_REF:-}" != refs/heads/main || "${DEPLOY_ENABLED:-}" != true ]]; then
    echo 'Rust checks are only skipped on pushes to main with deployment enabled.' >&2
    return 1
  fi
  if [[ ! "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ || "$(git rev-parse HEAD)" != "$GITHUB_SHA" ]]; then
    printf 'HEAD is not the pushed commit "%s"; the Rust checks are needed.\n' "${GITHUB_SHA:-}" >&2
    return 1
  fi
  if [[ ! "$reference" =~ ^[0-9a-f]{40}$ ]] || ! git merge-base --is-ancestor "$reference" HEAD 2>/dev/null; then
    printf 'Commit "%s" is not an ancestor of HEAD; the Rust checks are needed.\n' "$reference" >&2
    return 1
  fi
  classify_changes "$reference" || return 1
  if [[ "$rust_changed" != false ]]; then
    printf 'Rust inputs may differ from %s, or nothing does; the Rust checks are needed.\n' "$reference" >&2
    return 1
  fi
  # Require the printed run ID as well as the exit status.
  if ! run_id=$(node "$here/passing-run.mjs" "$reference") || [[ ! "$run_id" =~ ^[1-9][0-9]*$ ]]; then
    printf 'Cannot confirm that %s passed CI on main; the Rust checks are needed.\n' "$reference" >&2
    return 1
  fi
  printf 'Rust is unchanged since %s, which passed CI in run %s; skipping the Rust checks.\n' "$reference" "$run_id" >&2
}

if [[ "${1:-}" == confirm-rust-skip ]]; then
  if rust_matches_passing_release "${2:-}"; then exit 0; else exit 1; fi
fi

git diff --check "$base_sha" HEAD --
docs_only=false
if [[ "$GITHUB_EVENT_NAME" == pull_request || "$GITHUB_EVENT_NAME" == push ]]; then
  if is_docs_only_diff "$base_sha"; then
    docs_only=true
  fi
fi

# Whether this commit gets a version and a release (scripts/release/rule.ts). A pull
# request's test merge is judged too, for its summary. "off" means that there is no
# rule file, so every path below works without the rule.
version_state=$(node "$here/../release/rule.ts" state HEAD)
case "$version_state" in
  off | uncounted) ;;
  # A counted push builds and deploys a release, so it never takes the short path.
  counted) [[ "$GITHUB_EVENT_NAME" == pull_request ]] || docs_only=false ;;
  *) echo "Unexpected version state '$version_state'." >&2; exit 1 ;;
esac

# With a rule file here, a change that can alter the runtime package list needs the
# check in scripts/release/runtime-packages.ts.
packages_changed=false
if [[ -e apps/emotiona/release-rule.json ]]; then
  packages_status=0
  git diff --quiet --no-renames "$base_sha" HEAD -- pnpm-lock.yaml pnpm-workspace.yaml \
    ':(glob)**/package.json' ':(glob)**/runtime-packages.json' || packages_status=$?
  case "$packages_status" in
    0) ;;
    1) packages_changed=true ;;
    *) echo "Unable to determine whether packages changed (git diff status $packages_status)." >&2; exit "$packages_status" ;;
  esac
fi

# On main pushes with deploy enabled, read the live release once. Docs-only pushes
# and the Rust checks are both compared with it.
live_sha=""
if [[ "$GITHUB_EVENT_NAME" == push && "${GITHUB_REF:-}" == refs/heads/main && "${DEPLOY_ENABLED:-}" == true ]]; then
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
    live_sha="${BASH_REMATCH[1]}"
    # Do not let a docs-only push skip CI/deploy while undeployed non-docs changes
    # exist since the live release. An uncounted push has no release to deploy, so
    # it only warns, and documents keep the short path.
    if [[ "$version_state" == uncounted ]]; then
      node "$here/undeployed.mjs" "$live_sha" ||
        echo '::warning::Cannot tell whether an earlier app change is still waiting to deploy.' >&2
    elif [[ "$docs_only" != true ]]; then
      :
    elif git merge-base --is-ancestor "$live_sha" HEAD 2>/dev/null; then
      if ! is_docs_only_diff "$live_sha"; then
        printf 'Live release %s is behind HEAD with undeployed non-docs changes; running full CI.\n' "$live_sha" >&2
        docs_only=false
      fi
    elif git merge-base --is-ancestor HEAD "$live_sha" 2>/dev/null; then
      : # HEAD is already at or behind the live release.
    else
      printf '::warning::Live release %s is not in the history of HEAD; running full CI to avoid masking an undeployed change.\n' "$live_sha" >&2
      docs_only=false
    fi
  elif [[ "$version_state" == uncounted ]]; then
    printf '::warning::Cannot read the live release from %s/api/health, or tell whether an earlier app change is still waiting to deploy.\n' "${PUBLIC_URL:-<unset>}" >&2
  else
    printf '::warning::Cannot read the live release from %s/api/health; running full CI to avoid masking an undeployed change.\n' "${PUBLIC_URL:-<unset>}" >&2
    docs_only=false
  fi
fi
rust_changed=true
deploy_changed=true
release_changed=true
rust_reference=""
if [[ "$docs_only" == true ]]; then
  rust_changed=false
  deploy_changed=false
  release_changed=false
elif [[ "$GITHUB_EVENT_NAME" == pull_request ]]; then
  classify_changes "$base_sha" || exit 1
elif [[ -n "$live_sha" ]] && rust_matches_passing_release "$live_sha"; then
  rust_changed=false
  rust_reference="$live_sha"
fi
mechanaria_changed=true
if [[ "$docs_only" == true ]]; then
  mechanaria_changed=false
elif [[ "$GITHUB_EVENT_NAME" == pull_request ]]; then
  mechanaria_changed=$(mechanaria_changes "$base_sha")
fi
printf 'mechanaria_changed=%s\n' "$mechanaria_changed" >> "$GITHUB_OUTPUT"
printf 'base_sha=%s\ndocs_only=%s\nrust_changed=%s\ndeploy_changed=%s\nrelease_changed=%s\nrust_reference=%s\nversion_state=%s\npackages_changed=%s\n' \
  "$base_sha" "$docs_only" "$rust_changed" "$deploy_changed" "$release_changed" "$rust_reference" \
  "$version_state" "$packages_changed" >> "$GITHUB_OUTPUT"
