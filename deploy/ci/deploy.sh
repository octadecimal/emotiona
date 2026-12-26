#!/usr/bin/env bash
# Deploys a release archive to the VPS from CI.
#
# Usage:
#   bash deploy/ci/deploy.sh current
#   bash deploy/ci/deploy.sh activate <emotiona-release.tar.gz>
#   bash deploy/ci/deploy.sh promote <emotiona-release.tar.gz>
#   bash deploy/ci/deploy.sh select-promotion
#   bash deploy/ci/deploy.sh promotion-artifact <provenance.json>
#   bash deploy/ci/deploy.sh public <emotiona-release.tar.gz>
#
# current   Decides whether this run may deploy GITHUB_SHA and appends ok=true to
#           GITHUB_OUTPUT when it may. It skips (exit 0, no ok=true) only when
#             A. a NEWER main commit has a run of this workflow whose deploy job
#                exists and has not completed, or
#             B. the release that is live is newer than GITHUB_SHA.
#           A newer run still in check or release does not cause a skip, so a
#           stream of merges cannot starve deploys. The live release is the
#           head_sha of the run whose marker step finished last, by that step's
#           completed_at and not by when the run was created: a successful step
#           named "Record the activation" in the selected deploy job, over all
#           attempts (a marker step that only runs once activation reported the
#           release). The Deployments API cannot say this:
#           every deploy job, skipped ones too, ends as a successful deployment.
#           Activations only move forward because of this rule, so the newest
#           marker is the live release. As a cross-check, /api/health at
#           PUBLIC_URL is read once; a newer release there also skips, and an
#           unreadable one is only a warning. Any GitHub API failure or odd value
#           is exit 5, never a skip and never a deploy.
#           Needs GITHUB_SHA, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_OUTPUT,
#           GH_TOKEN and DEPLOY_INSTANCE (production or dev).
#
# activate  Applies rules A and B again, computes the monotonic ordering key
#           (reachable commit count of GITHUB_SHA on a full git checkout),
#           then streams the archive over SSH to the emotiona-deploy forced
#           command (deploy/vps/README.md) as `activate <sha>-<id> order=<n>`
#           and checks the result line it prints. Appends activated=true to
#           GITHUB_OUTPUT only after that line verifies. If the server refuses
#           the release as older than the active one (exit 66), emits a warning
#           and skips cleanly with exit 0 and no activated=true. A same-order
#           conflict with a different commit (exit 67) fails the job. Needs the
#           variables above plus ARTIFACT_ID, DEPLOY_HOST, DEPLOY_KNOWN_HOSTS,
#           DEPLOY_SSH_KEY and EMOTIONA_INDEX_PAGE, and optionally
#           DEPLOY_SSH_TIMEOUT in seconds (default 300). The key is written to
#           a private temporary directory that is removed on exit and is never
#           printed. This script never enables shell tracing. It also checks
#           that the VPS helper is the one in this checkout (exit 3 when not).
#
# public    Polls PUBLIC_URL until /api/health reports GITHUB_SHA and a
#           signed-out / matches the archive's EMOTIONA_INDEX_PAGE (exit 4 when
#           it does not). Needs GITHUB_SHA, DEPLOY_INSTANCE and EMOTIONA_INDEX_PAGE,
#           and optionally PUBLIC_CHECK_TIMEOUT (default 90) and
#           PUBLIC_CHECK_INTERVAL (default 5), both in seconds.
set -euo pipefail

SHA_PATTERN='^[0-9a-f]{40}$'
HEALTH_PATTERN='^\{"status":"ok","release":"([0-9a-f]{40})"\}$'
MARKER_STEP='Record the activation'

die() {
  printf '::error::%s\n' "$1" >&2
  exit "${2:-1}"
}

# Any problem with the GitHub API while ordering deploys.
api_die() {
  die "GitHub API failed while checking deploy order: $1" 5
}

usage() {
  printf 'usage: deploy.sh current | deploy.sh {activate|promote|public} <archive> | deploy.sh select-promotion | deploy.sh promotion-artifact <provenance>\n' >&2
  exit 64
}

require_sha() {
  [[ ${GITHUB_SHA:-} =~ $SHA_PATTERN ]] || die "GITHUB_SHA must be 40 lowercase hex characters."
}

# Keep the ordering history, host identity and manifest tied to one instance.
case ${DEPLOY_INSTANCE:-production} in
  production)
    DEPLOY_JOB=deploy
    DEPLOY_USER=emotiona-deploy
    DEPLOY_UNIT=emotiona.service
    PUBLIC_URL=https://emotiona.app
    ;;
  dev)
    DEPLOY_JOB=deploy_dev
    DEPLOY_USER=emotiona-dev-deploy
    DEPLOY_UNIT=emotiona-dev.service
    PUBLIC_URL=https://dev.emotiona.app
    ;;
  *) die "DEPLOY_INSTANCE must be production or dev." 64 ;;
esac

# Inputs both `current` and `activate` need for the ordering rules.
validate_ordering_inputs() {
  require_sha
  [[ -n ${GITHUB_REPOSITORY:-} ]] || die "GITHUB_REPOSITORY is not set."
  [[ ${GITHUB_RUN_ID:-} =~ ^[0-9]+$ ]] || die "GITHUB_RUN_ID must be a number."
  GITHUB_RUN_ATTEMPT=${GITHUB_RUN_ATTEMPT:-1}
  [[ $GITHUB_RUN_ATTEMPT =~ ^[1-9][0-9]*$ ]] || die "GITHUB_RUN_ATTEMPT must be a number."
  [[ -n ${GITHUB_OUTPUT:-} ]] || die "GITHUB_OUTPUT is not set."
}

TIMESTAMP_PATTERN='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
MAX_RUN_PAGES=10
MAX_JOB_PAGES=100

# is_status <value>: a run, job or step status; the whole value must match.
is_status() {
  case $1 in
    queued | in_progress | completed | waiting | requested | pending) return 0 ;;
  esac
  return 1
}

# is_conclusion <value>: a job or step conclusion; the whole value must match.
is_conclusion() {
  case $1 in
    success | failure | cancelled | skipped | neutral | timed_out | action_required) return 0 ;;
  esac
  return 1
}

# job_state_ok <status> <conclusion>: a completed job has a conclusion, any
# other job has none.
job_state_ok() {
  is_status "$1" || return 1
  if [[ $1 == completed ]]; then is_conclusion "$2"; else [[ $2 == null ]]; fi
}

# gh_value <description> <endpoint> <jq filter>: prints the filtered output.
gh_value() {
  local out
  if ! out=$(gh api "$2" --jq "$3"); then
    api_die "could not read $1."
  fi
  printf '%s' "$out"
}

# compare_status <base> <head>: prints ahead, behind, identical, diverged or
# not-found (the API answered 404, the commit is not in this repository).
compare_status() {
  local out err_file
  err_file=$(mktemp) || api_die "could not create a temporary file."
  if ! out=$(gh api "repos/$GITHUB_REPOSITORY/compare/$1...$2" --jq .status 2>"$err_file"); then
    if grep -q 'HTTP 404' "$err_file"; then
      rm -f "$err_file"
      printf 'not-found'
      return 0
    fi
    rm -f "$err_file"
    api_die "could not compare $1 with $2."
  fi
  rm -f "$err_file"
  case $out in
    ahead | behind | identical | diverged) printf '%s' "$out" ;;
    *) api_die "unexpected compare status for $1...$2." ;;
  esac
}

# paged <description> <endpoint without page> <jq filter>: prints the filtered
# output of every page. The filter must print the number of items on the page
# as its first line; paging goes on while a page is full (100 items). Pages are
# never dropped silently: if MAX_JOB_PAGES pages are all full, that is exit 5.
paged() {
  local page=1 out count rest all=""
  while :; do
    out=$(gh_value "$1 (page $page)" "$2&page=$page" "$3") || exit $?
    count=${out%%$'\n'*}
    [[ $count =~ ^[0-9]+$ && $count -le 100 ]] || api_die "unexpected item count for $1."
    if [[ $out == *$'\n'* ]]; then rest=${out#*$'\n'}; else rest=""; fi
    if [[ -n $rest ]]; then all+=$rest$'\n'; fi
    if [[ $count -lt 100 ]]; then break; fi
    if [[ $page -ge $MAX_JOB_PAGES ]]; then
      api_die "$1 has more than $MAX_JOB_PAGES pages."
    fi
    page=$((page + 1))
  done
  printf '%s' "$all"
}

# Runs of this workflow on main, this run excluded, sorted by updated_at, newest
# first: one "<id> <head sha> <status> <updated_at>" line each. Sets RUNS. The
# workflow's own run list is read page by page (100 runs a page) until at least
# 100 other runs were seen or the pages run out. If MAX_RUN_PAGES pages are read,
# fewer than 100 other runs were seen and more pages exist, that is exit 5: the
# history is incomplete, so the job neither skips nor deploys.
RUNS=""
load_runs() {
  local workflow page=1 out count rest line id head status updated extra eligible=0 all=""
  workflow=$(gh_value "this run's workflow" "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" .workflow_id) || exit $?
  [[ $workflow =~ ^[0-9]+$ ]] || api_die "unexpected workflow id."
  while :; do
    out=$(gh_value "the workflow runs (page $page)" \
      "repos/$GITHUB_REPOSITORY/actions/workflows/$workflow/runs?branch=main&event=push&per_page=100&page=$page" \
      "(.workflow_runs | length | tostring), (.workflow_runs[] | select(.id != $GITHUB_RUN_ID) | \"\\(.id) \\(.head_sha) \\(.status // \"null\") \\(.updated_at // \"null\")\")") || exit $?
    count=${out%%$'\n'*}
    [[ $count =~ ^[0-9]+$ && $count -le 100 ]] || api_die "unexpected run count."
    if [[ $out == *$'\n'* ]]; then rest=${out#*$'\n'}; else rest=""; fi
    while IFS= read -r line; do
      [[ -n $line ]] || continue
      read -r id head status updated extra <<<"$line"
      if ! { [[ -z $extra && $id =~ ^[0-9]+$ && $head =~ $SHA_PATTERN && $updated =~ $TIMESTAMP_PATTERN ]] && is_status "$status"; }; then
        api_die "unexpected workflow run."
      fi
      all+=$line$'\n'
      eligible=$((eligible + 1))
    done <<<"$rest"
    if [[ $eligible -ge 100 || $count -lt 100 ]]; then break; fi
    if [[ $page -ge $MAX_RUN_PAGES ]]; then
      api_die "the run history has more than $MAX_RUN_PAGES pages and fewer than 100 other runs were found."
    fi
    page=$((page + 1))
  done
  RUNS=$(LC_ALL=C sort -k4,4r <<<"$all") || api_die "could not sort the workflow runs."
}

# Paths that never change the running release. This is the same list as the
# documentPaths list in scripts/ci/route-table.mjs (git pathspec globs); a test in
# deploy/ci/test-deploy.sh compares the two lists, so they cannot drift.
DOCS_ONLY_GLOBS=(
  '**/*.md'
  'docs/plans/mockups/*/*.html'
  'docs/**/*.png'
  'docs/**/*.jpg'
  'docs/**/*.jpeg'
  'docs/**/*.gif'
  'docs/**/*.webp'
  'docs/**/*.avif'
  'docs/**/*.svg'
)
# The compare API lists at most 300 files; a list that long may be cut short.
COMPARE_FILE_LIMIT=300

# glob_regex <glob>: an anchored regex for a pathspec glob. `**/` matches zero or
# more directories, `*` matches within one path segment.
glob_regex() {
  local glob=$1 regex="" i=0 c
  while [[ $i -lt ${#glob} ]]; do
    if [[ ${glob:$i:3} == '**/' ]]; then
      regex+='(.*/)?'
      i=$((i + 3))
    elif [[ ${glob:$i:1} == '*' ]]; then
      regex+='[^/]*'
      i=$((i + 1))
    else
      c=${glob:$i:1}
      if [[ $c =~ [A-Za-z0-9/_-] ]]; then regex+=$c; else regex+="\\$c"; fi
      i=$((i + 1))
    fi
  done
  printf '^%s$' "$regex"
}

# is_docs_path <path>: 0 when the path matches one of the documentation globs.
is_docs_path() {
  local glob re
  for glob in "${DOCS_ONLY_GLOBS[@]}"; do
    re=$(glob_regex "$glob") || api_die "could not build a pattern for $glob."
    [[ -n $re && $re != '^$' ]] || api_die "empty pattern for $glob."
    [[ $1 =~ $re ]] && return 0
  done
  return 1
}

# changes_only_docs <head>: returns 0 only when every path changed between this
# commit and <head> (renames count both names) is a non-runtime path. Returns 1,
# "runtime", for a real runtime change, an empty list, or a list that may be cut
# short (COMPARE_FILE_LIMIT files or more). A failed API call or a malformed
# answer is exit 5: the normal rule must never run on a guess.
changes_only_docs() {
  local out first rest path count=0
  out=$(gh api "repos/$GITHUB_REPOSITORY/compare/$GITHUB_SHA...$1?per_page=$COMPARE_FILE_LIMIT" --jq \
    'if .files == null then "MISSING" else (.files | length | tostring), (.files[] | .filename, (.previous_filename // empty)) end' 2>/dev/null) ||
    api_die "could not read the files changed between $GITHUB_SHA and $1."
  first=${out%%$'\n'*}
  [[ $first =~ ^[0-9]+$ ]] || api_die "the compare answer for $1 has no file list."
  [[ $first -lt $COMPARE_FILE_LIMIT ]] || return 1
  [[ $first -ge 1 ]] || return 1
  if [[ $out == *$'\n'* ]]; then rest=${out#*$'\n'}; else api_die "the compare answer for $1 lists no paths."; fi
  while IFS= read -r path; do
    [[ -n $path ]] || api_die "the compare answer for $1 has an empty path."
    is_docs_path "$path" || return 1
    count=$((count + 1))
  done <<<"$rest"
  [[ $count -ge $first ]] || api_die "the compare answer for $1 lists fewer paths than it counts."
}

# Rule A. Returns 0 (and says why) only when a NEWER main commit has a run whose
# deploy job exists and has not completed. A newer run still in check or release
# does not count: its deploy job would queue behind ours, so deploys make
# progress under a stream of merges. A newer commit that only changes
# documentation never counts either; it deploys later as its own release.
newer_deploy_is_pending() {
  local id head status updated state job_status job_conclusion extra jobs line
  while IFS=' ' read -r id head status updated; do
    [[ -n $id && $status != completed && $head != "$GITHUB_SHA" ]] || continue
    state=$(compare_status "$GITHUB_SHA" "$head") || exit $?
    [[ $state == ahead ]] || continue
    jobs=$(paged "the jobs of run $id" "repos/$GITHUB_REPOSITORY/actions/runs/$id/jobs?per_page=100" \
      "(.jobs | length | tostring), (.jobs[] | select(.name == \"$DEPLOY_JOB\") | \"\(.status // \"null\") \(.conclusion // \"null\")\")") || exit $?
    while IFS= read -r line; do
      [[ -n $line ]] || continue
      read -r job_status job_conclusion extra <<<"$line"
      if [[ -n $extra ]] || ! job_state_ok "$job_status" "$job_conclusion"; then
        api_die "unexpected deploy job state in run $id."
      fi
      if [[ $job_status != completed ]]; then
        if changes_only_docs "$head"; then
          printf 'Run %s for newer main commit %s has a pending deploy job but only changes documentation; not waiting for it.\n' "$id" "$head"
          break
        fi
        printf 'Skipping %s: run %s for newer main commit %s has a pending deploy job.\n' "$GITHUB_SHA" "$id" "$head"
        return 0
      fi
    done <<<"$jobs"
  done <<<"$RUNS"
  return 1
}

# run_marker_time <run id> <attempt to leave out, or 0>: sets MARKER_TIME to the
# latest completed_at of a successful marker step in the selected deploy job, over
# all attempts of the run (filter=all) except the one left out; "" when none.
# Job and step status and conclusion are all read, never guessed. A marker step
# is ignored only when it is provably unfinished: its status is not completed, or
# it has no status and its job has not completed. A completed step or job
# without a valid conclusion is exit 5.
MARKER_TIME=""
run_marker_time() {
  local lines line jstatus jconclusion sstatus sconclusion completed extra
  MARKER_TIME=""
  lines=$(paged "the jobs of run $1" "repos/$GITHUB_REPOSITORY/actions/runs/$1/jobs?filter=all&per_page=100" \
    "(.jobs | length | tostring), (.jobs[] | select(.name == \"$DEPLOY_JOB\" and .run_attempt != $2) as \$j | \$j.steps[]? | select(.name == \"$MARKER_STEP\") | \"\\(\$j.status // \"null\") \\(\$j.conclusion // \"null\") \\(.status // \"null\") \\(.conclusion // \"null\") \\(.completed_at // \"null\")\")") || exit $?
  while IFS= read -r line; do
    [[ -n $line ]] || continue
    read -r jstatus jconclusion sstatus sconclusion completed extra <<<"$line"
    if [[ -n $extra || -z $completed ]] || ! job_state_ok "$jstatus" "$jconclusion"; then
      api_die "unexpected job state around a marker step."
    fi
    if [[ $sstatus == null ]]; then
      # No step status: only the job can show that the step has not finished.
      [[ $jstatus != completed ]] || api_die "a completed job has a marker step without a status."
      continue
    fi
    is_status "$sstatus" || api_die "unexpected marker step status."
    if [[ $sstatus != completed ]]; then
      [[ $sconclusion == null ]] || api_die "an unfinished marker step has a conclusion."
      continue
    fi
    is_conclusion "$sconclusion" || api_die "a completed marker step has no valid conclusion."
    [[ $sconclusion == success ]] || continue
    [[ $completed =~ $TIMESTAMP_PATTERN ]] || api_die "unexpected step timestamp."
    if [[ -z $MARKER_TIME || $completed > $MARKER_TIME ]]; then MARKER_TIME=$completed; fi
  done <<<"$lines"
}

# Sets ACTIVE to the head_sha of the run whose marker step completed last (by
# completed_at, not by when the run was created), or to "" when none was found.
# The marker is a successful step named "Record the activation" in the selected deploy job; it runs once `activate` has seen the server report this release, so
# it is the one signal of what is live. The Deployments API cannot give it: every
# deploy job, a skipped one too, ends as a successful deployment for production.
# All attempts count (filter=all), each with its own completed_at, so a rerun
# that activated wins by time. Earlier attempts of THIS run count too. Other runs
# are visited by updated_at, newest first, and the search stops when the next run
# was last updated before the best marker completed: a run cannot hold a marker
# that completed after its own updated_at.
ACTIVE=""
find_active_release() {
  local id head status updated best_time="" best_sha="" seen_shas="" sha state
  ACTIVE=""
  run_marker_time "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT"
  if [[ -n $MARKER_TIME ]]; then
    best_time=$MARKER_TIME
    best_sha=$GITHUB_SHA
    seen_shas=" $GITHUB_SHA"
  fi
  while IFS=' ' read -r id head status updated; do
    [[ -n $id ]] || continue
    if [[ -n $best_time && $updated < $best_time ]]; then break; fi
    run_marker_time "$id" 0
    [[ -n $MARKER_TIME ]] || continue
    case " $seen_shas " in *" $head "*) ;; *) seen_shas="$seen_shas $head" ;; esac
    if [[ -z $best_time || $MARKER_TIME > $best_time ]]; then
      best_time=$MARKER_TIME
      best_sha=$head
    fi
  done <<<"$RUNS"
  ACTIVE=$best_sha
  # The latest activation should also be the newest commit. If not, say so, but
  # still go by the activation time: that is what is live.
  for sha in $seen_shas; do
    [[ $sha != "$best_sha" ]] || continue
    state=$(compare_status "$best_sha" "$sha") || exit $?
    if [[ $state == ahead ]]; then
      printf '::warning::The last activation (%s) is not the newest commit among the recorded activations (%s is newer); going by activation time.\n' "$best_sha" "$sha" >&2
      break
    fi
  done
}

# Rule B. Returns 0 (and says why) when the live release is newer than
# GITHUB_SHA. The concurrency group serializes deploy jobs, so a check made just
# before SSH cannot be overtaken by another activation: it is effectively atomic
# with ours.
active_release_is_newer() {
  local state health_sha="" body rc=0
  find_active_release
  if [[ -z $ACTIVE ]]; then
    printf 'No earlier activation found in the recent runs; treating the active release as unknown.\n'
  elif [[ $ACTIVE != "$GITHUB_SHA" ]]; then
    state=$(compare_status "$GITHUB_SHA" "$ACTIVE") || exit $?
    case $state in
      ahead)
        printf 'Skipping %s: the active release %s is newer.\n' "$GITHUB_SHA" "$ACTIVE"
        return 0
        ;;
      diverged | not-found)
        printf '::warning::The active release %s is not on the history of %s, so it is not treated as newer.\n' "$ACTIVE" "$GITHUB_SHA" >&2
        ;;
    esac
  fi

  # Cross-check with what the public site says it runs.
  body=$(curl -fsS --max-time 10 -A emotiona-deploy-check -H 'Cache-Control: no-cache' \
    "$PUBLIC_URL/api/health" 2>/dev/null) || rc=$?
  if [[ $rc -eq 0 && $body =~ $HEALTH_PATTERN ]]; then
    health_sha=${BASH_REMATCH[1]}
  else
    printf '::warning::Cannot read the release from %s/api/health; going by the GitHub run history only.\n' "$PUBLIC_URL" >&2
    return 1
  fi
  if [[ -n $ACTIVE && $health_sha != "$ACTIVE" ]]; then
    printf '::warning::%s/api/health reports %s but the last recorded activation is %s.\n' "$PUBLIC_URL" "$health_sha" "$ACTIVE" >&2
  fi
  if [[ $health_sha != "$GITHUB_SHA" ]]; then
    state=$(compare_status "$GITHUB_SHA" "$health_sha") || exit $?
    if [[ $state == ahead ]]; then
      printf 'Skipping %s: the active release %s is newer.\n' "$GITHUB_SHA" "$health_sha"
      return 0
    fi
  fi
  return 1
}

# Returns 0 when this run should skip; the reason has been printed.
should_skip() {
  load_runs
  if newer_deploy_is_pending; then return 0; fi
  if active_release_is_newer; then return 0; fi
  return 1
}

cmd_current() {
  validate_ordering_inputs
  if should_skip; then
    return 0
  fi
  printf 'ok=true\n' >>"$GITHUB_OUTPUT"
  printf 'Revision %s may deploy.\n' "$GITHUB_SHA"
}

now_ms() {
  local ns
  ns=$(date +%s%N)
  printf '%s' "$((ns / 1000000))"
}

# ms_to_seconds <milliseconds>: decimal seconds for curl --max-time and sleep.
ms_to_seconds() { printf '%d.%03d' "$(($1 / 1000))" "$(($1 % 1000))"; }

# require_seconds <variable name> <default>: a whole number of seconds without
# a leading zero (so it is never read as octal). Prints the value.
require_seconds() {
  local name=$1 value=${!1:-$2}
  [[ $value =~ ^(0|[1-9][0-9]{0,5})$ ]] ||
    die "$name must be a whole number of seconds without a leading zero (0 to 999999)."
  printf '%s' "$value"
}

# public_fail <sha> <reason>: the release stays active; say so in the summary.
public_fail() {
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
    printf 'Activated %s, but public checks failed: %s\n' "$1" "$2" >>"$GITHUB_STEP_SUMMARY"
  fi
  die "$PUBLIC_URL did not serve $1 within ${3}s. Last seen: $2. The release stays active; nothing was rolled back." 4
}

# public_check <sha> <index hash> <timeout> <interval> <private dir>
# Polls until /api/health reports <sha> and a signed-out / hashes to <index hash>
# in the same attempt, all before the deadline. The time left is read before
# every request and every sleep, each request is capped at it, and a success
# that lands after the deadline counts as a failure. Fails with 4.
public_check() {
  local sha=$1 want_index=$2 timeout=$3 interval=$4 dir=$5
  local want_health deadline_ms remaining_ms cap_ms interval_ms rc body got last="no attempt was made"
  want_health=$(printf '{"status":"ok","release":"%s"}' "$sha")
  interval_ms=$((interval * 1000))
  deadline_ms=$(($(now_ms) + timeout * 1000))
  while :; do
    remaining_ms=$((deadline_ms - $(now_ms)))
    if [[ $remaining_ms -le 0 ]]; then break; fi
    cap_ms=$((remaining_ms < 10000 ? remaining_ms : 10000))
    rc=0
    curl -fsS --max-time "$(ms_to_seconds "$cap_ms")" -A emotiona-deploy-check -H 'Cache-Control: no-cache' \
      -o "$dir/health" "$PUBLIC_URL/api/health" 2>/dev/null || rc=$?
    if [[ $rc -ne 0 ]]; then
      last="the health request failed (curl exit $rc)"
    else
      body=$(tr '\r\n' '  ' <"$dir/health")
      if [[ $body != "$want_health" ]]; then
        last="/api/health said: ${body:0:200}"
      else
        remaining_ms=$((deadline_ms - $(now_ms)))
        if [[ $remaining_ms -le 0 ]]; then
          last="the deadline passed after /api/health matched"
          break
        fi
        cap_ms=$((remaining_ms < 10000 ? remaining_ms : 10000))
        rc=0
        curl -fsS --max-time "$(ms_to_seconds "$cap_ms")" -A emotiona-deploy-check -H 'Cache-Control: no-cache' \
          -o "$dir/page" "$PUBLIC_URL/" 2>/dev/null || rc=$?
        if [[ $rc -ne 0 ]]; then
          last="the request for / failed (curl exit $rc)"
        else
          got=$(sha256sum -- "$dir/page")
          got=${got%% *}
          if [[ $got != "$want_index" ]]; then
            last="the page at / has sha256 $got and differs from the archive's $want_index"
          elif [[ $(now_ms) -gt $deadline_ms ]]; then
            last="the deadline passed during the requests"
            break
          else
            printf 'Public check passed: %s serves %s.\n' "$PUBLIC_URL" "$sha"
            if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
              printf 'Public check passed: %s serves %s.\n' "$PUBLIC_URL" "$sha" >>"$GITHUB_STEP_SUMMARY"
            fi
            return 0
          fi
        fi
      fi
    fi
    remaining_ms=$((deadline_ms - $(now_ms)))
    if [[ $remaining_ms -le 0 ]]; then break; fi
    sleep "$(ms_to_seconds "$((remaining_ms < interval_ms ? remaining_ms : interval_ms))")"
  done
  public_fail "$sha" "$last" "$timeout"
}

# archive_index_hash <archive> <index page>: sets EXPECTED_INDEX after checking
# that the archive is the release for GITHUB_SHA, byte for byte.
EXPECTED_INDEX=""
archive_index_hash() {
  local archive=$1 index_page=$2 hashed
  [[ $index_page =~ ^web/[A-Za-z0-9._-]+\.html$ ]] || die "EMOTIONA_INDEX_PAGE must look like web/sign-in.html."
  [[ -f $archive ]] || die "Release archive $archive does not exist."
  if ! printf '%s\n' "$GITHUB_SHA" | cmp -s - <(tar -xOzf "$archive" release.txt 2>/dev/null); then
    die "release.txt in the archive is not exactly $GITHUB_SHA followed by a newline."
  fi
  if ! hashed=$(tar -xOzf "$archive" "$index_page" | sha256sum); then
    die "The archive has no $index_page."
  fi
  EXPECTED_INDEX=${hashed%% *}
}

cmd_public() {
  local archive=$1 check_timeout check_interval dir
  local GITHUB_SHA=${PROMOTE_SHA:-$GITHUB_SHA}
  require_sha
  check_timeout=$(require_seconds PUBLIC_CHECK_TIMEOUT 90) || exit $?
  check_interval=$(require_seconds PUBLIC_CHECK_INTERVAL 5) || exit $?
  archive_index_hash "$archive" "${EMOTIONA_INDEX_PAGE:-}"
  umask 077
  dir=$(mktemp -d)
  # shellcheck disable=SC2064
  trap "rm -rf -- '$dir'" EXIT
  public_check "$GITHUB_SHA" "$EXPECTED_INDEX" "$check_timeout" "$check_interval" "$dir"
}

# release_order <sha>: the total reachable commit count of <sha> in a full git
# checkout. Strictly monotonic for every descendant in any Git DAG (including
# fast-forward merges of branches that merged main) and invariant across reruns.
release_order() {
  local sha=$1 shallow count
  shallow=$(git rev-parse --is-shallow-repository 2>/dev/null) ||
    die "Cannot check whether the repository checkout is shallow."
  [[ $shallow == false ]] ||
    die "Cannot compute release order from a shallow git clone; checkout with fetch-depth: 0."
  count=$(git rev-list --count "$sha" 2>/dev/null) ||
    die "Cannot compute reachable commit count for $sha."
  [[ $count =~ ^[1-9][0-9]{0,17}$ ]] ||
    die "Unexpected release order '$count' for $sha."
  printf '%s' "$count"
}

# Resolve the requested release and find the most recent recorded dev activation
# for it, including reruns. Require the provenance from that run.
cmd_select_promotion() {
  local sha=${REQUESTED_SHA:-} health runs run best_run="" best_time="" ids
  [[ ${ALLOW_OLDER:-false} != true || -n $sha ]] || die "allow_older requires an explicit SHA."
  if [[ -z $sha ]]; then
    health=$(curl -fsS --max-time 10 -H 'Cache-Control: no-cache' https://dev.emotiona.app/api/health) ||
      die "Could not read dev health."
    [[ $health =~ $HEALTH_PATTERN ]] || die "Dev health did not report a valid release."
    sha=${BASH_REMATCH[1]}
  fi
  [[ $sha =~ $SHA_PATTERN ]] || die "Target SHA must be 40 lowercase hex characters."
  DEPLOY_JOB=deploy_dev
  runs=$(gh api --paginate "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=$sha&per_page=100" \
    --jq ".workflow_runs[] | select(.head_sha == \"$sha\" and .head_branch == \"main\" and .event == \"push\") | .id")
  while IFS= read -r run; do
    [[ -n $run ]] || continue
    [[ $run =~ ^[1-9][0-9]*$ ]] || die "Unexpected run ID."
    run_marker_time "$run" 0
    if [[ -n $MARKER_TIME && $MARKER_TIME > $best_time ]]; then
      best_time=$MARKER_TIME
      best_run=$run
    fi
  done <<<"$runs"
  [[ -n $best_run ]] || die "Dev never activated $sha in a main push run."
  ids=$(gh api --paginate "repos/$GITHUB_REPOSITORY/actions/runs/$best_run/artifacts?name=emotiona-dev-provenance&per_page=100" \
    --jq '.artifacts[] | select(.name == "emotiona-dev-provenance" and .expired == false) | .id')
  [[ $ids =~ ^[1-9][0-9]*$ ]] || die "Expected one unexpired dev provenance artifact in run $best_run."
  printf 'sha=%s\nrun-id=%s\nprovenance-id=%s\n' "$sha" "$best_run" "$ids" >>"$GITHUB_OUTPUT"
}

# Validate the provenance fields before using them in API calls or outputs.
read_provenance() {
  local file=$1 fields
  [[ -f $file ]] || die "Dev provenance is missing."
  fields=$(jq -ers --arg sha "$PROMOTE_SHA" '
    if length == 1 then .[0] else error("expected one provenance record") end
    | select(.sha == $sha and (.artifact_id | test("\\A[1-9][0-9]{0,19}\\z"))
      and (.artifact_name | test("\\Aemotiona-release-[1-9][0-9]*\\z"))
      and (.digest | test("\\Asha256:[0-9a-f]{64}\\z"))
      and (.archive_sha256 | test("\\A[0-9a-f]{64}\\z")))
    | [.artifact_id, .artifact_name, .digest, .archive_sha256] | @tsv
  ' "$file") || die "Invalid dev provenance for $PROMOTE_SHA."
  IFS=$'\t' read -r provenance_id provenance_name provenance_digest provenance_archive_hash <<<"$fields"
}

cmd_promotion_artifact() {
  local provenance_id provenance_name provenance_digest provenance_archive_hash actual
  [[ ${PROMOTE_SHA:-} =~ $SHA_PATTERN ]] || die "Target SHA must be 40 lowercase hex characters."
  [[ ${PROMOTE_RUN_ID:-} =~ ^[1-9][0-9]*$ ]] || die "Invalid promotion run ID."
  read_provenance "$1"
  actual=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$provenance_id" \
    --jq "select(.name == \"$provenance_name\" and .workflow_run.id == $PROMOTE_RUN_ID and .expired == false) | .digest")
  [[ $actual == "$provenance_digest" ]] || die "Release artifact metadata differs from dev provenance."
  printf 'artifact-id=%s\narchive-sha256=%s\n' "$provenance_id" "$provenance_archive_hash" >>"$GITHUB_OUTPUT"
}

cmd_activate() {
  local archive=$1 mode=$2
  if [[ $mode == promote ]]; then
    [[ $DEPLOY_USER == emotiona-deploy ]] || die "Promote requires the production instance."
    local archive_hash
    [[ ${PROMOTE_SHA:-} =~ $SHA_PATTERN ]] || die "Target SHA must be 40 lowercase hex characters."
    [[ ${PROMOTE_ARCHIVE_SHA256:-} =~ ^[0-9a-f]{64}$ ]] || die "Expected an archive SHA-256 from dev provenance."
    archive_hash=$(sha256sum -- "$archive")
    [[ ${archive_hash%% *} == "$PROMOTE_ARCHIVE_SHA256" ]] || die "Archive SHA-256 differs from dev provenance."
    local GITHUB_SHA=$PROMOTE_SHA
  else
    validate_ordering_inputs
  fi
  local sha=$GITHUB_SHA

  local artifact=${ARTIFACT_ID:-}
  [[ $artifact =~ ^[1-9][0-9]{0,19}$ ]] || die "ARTIFACT_ID must be a number of 1 to 20 digits without a leading zero."

  local host=${DEPLOY_HOST:-}
  [[ $host =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ ]] || die "DEPLOY_HOST is not a valid host name or address."

  local known_hosts=${DEPLOY_KNOWN_HOSTS:-}
  while [[ $known_hosts == *$'\n' ]]; do known_hosts=${known_hosts%$'\n'}; done
  [[ -n $known_hosts && $known_hosts != *$'\n'* ]] || die "DEPLOY_KNOWN_HOSTS must be exactly one line."
  local kh_host kh_type _rest
  read -r kh_host kh_type _rest <<<"$known_hosts"
  [[ $kh_host == "$host" ]] || die "DEPLOY_KNOWN_HOSTS must name the host $host."
  [[ $kh_type == ssh-ed25519 ]] || die "DEPLOY_KNOWN_HOSTS must hold an ssh-ed25519 key."

  [[ -n ${DEPLOY_SSH_KEY:-} ]] || die "DEPLOY_SSH_KEY is empty."

  local index_page=${EMOTIONA_INDEX_PAGE:-}
  [[ $index_page =~ ^web/[A-Za-z0-9._-]+\.html$ ]] || die "EMOTIONA_INDEX_PAGE must look like web/sign-in.html."

  local timeout_seconds
  timeout_seconds=$(require_seconds DEPLOY_SSH_TIMEOUT 300) || exit $?
  # Only `public` uses these, but a bad value must stop the run before activation.
  require_seconds PUBLIC_CHECK_TIMEOUT 90 >/dev/null || exit $?
  require_seconds PUBLIC_CHECK_INTERVAL 5 >/dev/null || exit $?

  # deploy.sh runs from the checkout, so this is the setup at the deploying
  # commit: the same manifest install.sh writes on the server.
  local vps_dir helper_expected
  vps_dir=$(dirname "${BASH_SOURCE[0]}")/../vps
  [[ -d $vps_dir ]] || die "Cannot find deploy/vps next to this script."
  helper_expected=$(cd "$vps_dir" && sha256sum activate-release.sh deploy-command.sh "$DEPLOY_UNIT" install.sh | sha256sum) ||
    die "Cannot hash the files in deploy/vps."
  helper_expected=${helper_expected%% *}

  archive_index_hash "$archive" "$index_page"
  local expected_index=$EXPECTED_INDEX

  local order="" order_arg
  if [[ $mode == promote && ${ALLOW_OLDER:-false} == true ]]; then
    [[ ${REQUESTED_SHA:-} == "$sha" ]] || die "allow_older requires an explicit target SHA."
    order_arg=force
  else
    order=$(release_order "$sha") || exit $?
    order_arg=order=$order
  fi

  umask 077
  local dir
  dir=$(mktemp -d)
  # shellcheck disable=SC2064
  trap "rm -rf -- '$dir'" EXIT
  printf '%s\n' "$DEPLOY_SSH_KEY" >"$dir/key"
  unset DEPLOY_SSH_KEY
  printf '%s\n' "$known_hosts" >"$dir/known_hosts"

  # The two ordering rules, last thing before the release goes out.
  if [[ $mode == activate ]] && should_skip; then
    return 0
  fi

  local status=0
  timeout --kill-after=10 "$timeout_seconds" ssh -F /dev/null -T \
    -o BatchMode=yes -o IdentitiesOnly=yes -o IdentityAgent=none \
    -o StrictHostKeyChecking=yes -o UpdateHostKeys=no \
    -o "UserKnownHostsFile=$dir/known_hosts" -o GlobalKnownHostsFile=/dev/null \
    -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 \
    -i "$dir/key" "$DEPLOY_USER@$host" "activate $sha-$artifact $order_arg" \
    <"$archive" >"$dir/out" || status=$?
  cat "$dir/out"

  # The release is live once the last non-blank stdout line is the result line for
  # this commit and artifact, whatever ssh returned (except exits 66 and 67,
  # refused by the ordering guard): the line is only printed after the server
  # activated, so a drop of the connection (255) after it, or any other non-zero
  # status, still means live. Record that at once, before any other check, so the
  # Record the activation step runs even when this step goes on to fail. If the
  # connection drops before the result line, the server's active-order guard
  # still prevents older runs from replacing it.
  local last result_pattern
  last=$(grep -v '^[[:space:]]*$' "$dir/out" | tail -n 1 || true)
  result_pattern='^activated ([0-9a-f]{40}-[0-9]{1,20}) release=([0-9a-f]{40}) index-sha256=([0-9a-f]{64})$'
  if [[ $status -ne 66 && $status -ne 67 && $last =~ $result_pattern && ${BASH_REMATCH[1]} == "$sha-$artifact" && ${BASH_REMATCH[2]} == "$sha" ]]; then
    if [[ $mode == activate || ${BASH_REMATCH[3]} == "$expected_index" ]]; then
      printf 'activated=true\n' >>"$GITHUB_OUTPUT" || die "cannot write to GITHUB_OUTPUT"
    fi
  fi

  # The first stdout line is the helper line: the hash of the manifest install.sh
  # wrote for the files in deploy/vps. This runs after activation, so a mismatch
  # fails the job while the release stays active. Exactly one helper line is
  # accepted, and it must be the first line.
  local first helper_seen="" helper_extra helper_problem="" detail
  first=$(head -n 1 "$dir/out" || true)
  helper_extra=$(tail -n +2 "$dir/out" | grep -Ec '^helper([[:space:]]|$)' || true)
  if [[ $first =~ ^helper\ deploy-vps\ sha256=([0-9a-f]{64}|missing)$ ]]; then
    helper_seen=${BASH_REMATCH[1]}
  fi
  if [[ -z $helper_seen ]]; then
    detail="its first output line is not a helper version line"
  elif [[ $helper_extra -gt 0 ]]; then
    detail="it printed more than one helper line"
  elif [[ $helper_seen == missing ]]; then
    detail="the server has no installed manifest"
  elif [[ $helper_seen != "$helper_expected" ]]; then
    detail="the server reports $helper_seen, this commit has $helper_expected"
  else
    detail=""
  fi
  if [[ -n $detail ]]; then
    helper_problem="The VPS activation helper set differs from the files in deploy/vps/ at this commit (activate-release.sh, deploy-command.sh, $DEPLOY_UNIT, install.sh): $detail. This check runs after activation, so a release that activated stays active. Re-run deploy/vps/install.sh from the PR head just before merging a PR that changes deploy/vps/ (see deploy/vps/README.md, Updating the server setup), then re-run this deploy job."
    case $status in
      0) die "$helper_problem" 3 ;;
      # An older commit refused by the server may naturally predate the server's setup.
      66) ;;
      # The helper never ran, so a missing line says nothing about it.
      124 | 126 | 137 | 255) [[ -z $helper_seen ]] || printf '::error::%s\n' "$helper_problem" >&2 ;;
      *) printf '::error::%s\n' "$helper_problem" >&2 ;;
    esac
  fi

  case $status in
    0) ;;
    66)
      [[ $mode != promote ]] || die "The production ordering guard refused $sha ($order_arg)." 66
      printf '::warning::Skipping %s: the server ordering guard refused order %s (a newer release is active or this commit was rolled back). See the server log above.\n' "$sha" "$order" >&2
      printf 'Skipping %s: the server ordering guard refused order %s.\n' "$sha" "$order"
      return 0
      ;;
    67) die "The server ordering guard refused $sha at order $order because a different commit is recorded at the same order. See the server log above." 67 ;;
    1) die "Activation failed; the release failed its pre-flight check and never took traffic, active-order was corrupt or invalid, or the server rolled back to the previous release (or had none to return to). See the server log above." 1 ;;
    2) die "Activation failed and the rollback failed too; the server needs attention." 2 ;;
    64) die "The server rejected the command as a usage error." 64 ;;
    65) die "The server rejected the release archive." 65 ;;
    75) die "Another activation holds the lock on the server." 75 ;;
    126) die "The forced command refused the request." 126 ;;
    124 | 137) die "The deploy timed out after ${timeout_seconds}s." "$status" ;;
    255) die "The SSH connection or host key check failed." 255 ;;
    *) die "Unexpected deploy status $status." "$status" ;;
  esac

  [[ $last =~ $result_pattern ]] || die "The last line of the server output is not an activated result line."
  [[ ${BASH_REMATCH[1]} == "$sha-$artifact" ]] ||
    die "The server activated ${BASH_REMATCH[1]}, not $sha-$artifact."
  [[ ${BASH_REMATCH[2]} == "$sha" ]] ||
    die "The server reports release ${BASH_REMATCH[2]}, not $sha."
  [[ ${BASH_REMATCH[3]} == "$expected_index" ]] ||
    die "The served $index_page hash ${BASH_REMATCH[3]} differs from the archive's $expected_index."

  printf 'Activated %s (artifact %s, index-sha256 %s).\n' "$sha" "$artifact" "$expected_index"
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
    printf 'Activated %s (artifact %s, index-sha256 %s).\n' "$sha" "$artifact" "$expected_index" >>"$GITHUB_STEP_SUMMARY"
  fi
}

case ${1:-} in
  current)
    [[ $# -eq 1 ]] || usage
    cmd_current
    ;;
  activate | promote)
    [[ $# -eq 2 ]] || usage
    cmd_activate "$2" "$1"
    ;;
  select-promotion)
    [[ $# -eq 1 ]] || usage
    cmd_select_promotion
    ;;
  promotion-artifact)
    [[ $# -eq 2 ]] || usage
    cmd_promotion_artifact "$2"
    ;;
  public)
    [[ $# -eq 2 ]] || usage
    cmd_public "$2"
    ;;
  *) usage ;;
esac
