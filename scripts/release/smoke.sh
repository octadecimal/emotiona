#!/usr/bin/env bash
# Smoke-test an extracted release by running its binary with production-like
# settings and checking health, the signed-out sign-in page, sign-in, the
# signed-in index page, the changelog, a plan request and shutdown.
# Usage: smoke.sh <extracted-dir> <sha>
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "usage: $0 <extracted-dir> <sha>" >&2
  exit 2
fi

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/../.." && pwd)"
examples="${EMOTIONA_SMOKE_EXAMPLES:-$repo_root/docs/emotiona/solar-ridge/service/examples.json}"
dir="$(cd "$1" && pwd)"
sha="$2"

tmp="$(mktemp -d)"
log="$tmp/service.log"
pid=""

stop_service() {
  [[ -n "$pid" ]] || return 0
  if kill -0 "$pid" 2>/dev/null; then
    kill -TERM "$pid" 2>/dev/null || true
    local i
    for ((i = 0; i < 150; i++)); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.1
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -KILL "$pid" 2>/dev/null || true
    fi
  fi
  wait "$pid" 2>/dev/null || true
  pid=""
}

cleanup() {
  local status=$?
  stop_service
  if ((status != 0)) && [[ -f "$log" ]]; then
    echo "==> service log"
    cat "$log"
  fi
  rm -rf "$tmp"
  exit "$status"
}
trap cleanup EXIT

check() { echo "==> $1"; }
ok() { echo "    ok: $1"; }
fail() {
  echo "    FAIL: $1" >&2
  exit 1
}

# get <path> <body-file> <headers-file>; prints the HTTP status.
get() {
  curl --max-time 10 --silent --show-error -o "$2" -D "$3" -w '%{http_code}' "http://$addr$1"
}

header_value() {
  # header_value <headers-file> <name>
  grep -i "^$2:" "$1" | tail -n 1 | sed -e "s/^[^:]*:[[:space:]]*//" -e 's/[[:space:]]*$//'
}

check "layout"
[[ -f "$dir/release.txt" ]] || fail "release.txt is missing"
printf '%s\n' "$sha" | cmp -s - "$dir/release.txt" || fail "release.txt does not equal the sha plus one newline"
[[ -f "$dir/bin/emotiona-api" && -x "$dir/bin/emotiona-api" ]] || fail "bin/emotiona-api is not an executable file"
[[ -f "$dir/web/index.html" ]] || fail "web/index.html is missing"
[[ -f "$dir/web/sign-in.html" ]] || fail "web/sign-in.html is missing"
[[ -f "$dir/web/verify.html" ]] || fail "web/verify.html is missing"
[[ -f "$dir/web/.vite/manifest.json" ]] || fail "web/.vite/manifest.json is missing"
[[ -f "$dir/web/.vite/release-history.json" ]] || fail "web/.vite/release-history.json is missing"
if [[ -n "$(find "$dir" -type l -print -quit)" ]]; then
  fail "release contains a symlink: $(find "$dir" -type l -print -quit)"
fi
ok "release.txt, binary, web/index.html, web/sign-in.html, web/verify.html, web/.vite manifest and history, no symlinks"

# The service serves its changelog only from an activated release, so lay out the
# folders as deploy/vps/activate-release.sh does and run the release from there.
check "release folder"
root="$tmp/root"
release_id="$sha-1"
mkdir -p "$root/releases"
cp -R "$dir" "$root/releases/$release_id"
ln -s "releases/$release_id" "$root/current"
printf '%s\n' "$release_id" >"$root/ready-release"
current="$root/current"
ok "current points to releases/$release_id"

check "create root account"
mkdir "$tmp/data"
printf 'test\n' | env -i PATH="$PATH" \
  EMOTIONA_DATA_DIR="$tmp/data" \
  "$current/bin/emotiona-api" create-root smoke-root 2>"$tmp/create-root.log" ||
  fail "create-root failed: $(cat "$tmp/create-root.log")"
ok "created smoke-root"

check "start service"
env -i PATH="$PATH" \
  EMOTIONA_ADDR=127.0.0.1:0 \
  EMOTIONA_DATA_DIR="$tmp/data" \
  EMOTIONA_STATIC_DIR="$current/web" \
  EMOTIONA_RELEASE="$sha" \
  EMOTIONA_MAX_RUNS=1 \
  EMOTIONA_DRAIN_SECONDS=10 \
  "$current/bin/emotiona-api" 2>"$log" &
pid=$!

addr=""
ready_re='Emotiona API listening on ([^ ]+) \(release '
for ((i = 0; i < 300; i++)); do
  if [[ "$(cat "$log" 2>/dev/null || true)" =~ $ready_re ]]; then
    addr="${BASH_REMATCH[1]}"
    break
  fi
  kill -0 "$pid" 2>/dev/null || fail "service exited before it was ready"
  sleep 0.1
done
[[ -n "$addr" ]] || fail "service was not ready within 30 seconds"
ok "listening on $addr"

check "health"
status="$(get /api/health "$tmp/health.body" "$tmp/health.headers")"
[[ "$status" == 200 ]] || fail "GET /api/health returned $status"
printf '{"status":"ok","release":"%s"}' "$sha" >"$tmp/health.want"
cmp -s "$tmp/health.body" "$tmp/health.want" || fail "health body is not exactly $(cat "$tmp/health.want"), got: $(cat "$tmp/health.body")"
ok "200 and body names release $sha"

# Signed-out visitors get only the sign-in page.
check "signed-out page"
status="$(get / "$tmp/signin.body" "$tmp/signin.headers")"
[[ "$status" == 200 ]] || fail "GET / returned $status"
cmp -s "$tmp/signin.body" "$dir/web/sign-in.html" || fail "signed-out GET / is not byte-identical to web/sign-in.html"
cache="$(header_value "$tmp/signin.headers" cache-control)"
[[ "$cache" == no-store ]] || fail "Cache-Control on signed-out / is '$cache', expected 'no-store'"
ok "200, same bytes as web/sign-in.html, Cache-Control: no-store"

check "signed-out verify page"
status="$(get /verify "$tmp/verify.body" "$tmp/verify.headers")"
[[ "$status" == 200 ]] || fail "GET /verify returned $status"
cmp -s "$tmp/verify.body" "$dir/web/verify.html" || fail "signed-out GET /verify is not byte-identical to web/verify.html"
cache="$(header_value "$tmp/verify.headers" cache-control)"
[[ "$cache" == no-cache ]] || fail "Cache-Control on signed-out /verify is '$cache', expected 'no-cache'"
ok "200, same bytes as web/verify.html, Cache-Control: no-cache"

check "signed-out changelog"
status="$(get /api/changelog "$tmp/changelog.anon.body" "$tmp/changelog.anon.headers")"
[[ "$status" == 401 ]] || fail "GET /api/changelog without a session returned $status, expected 401"
ok "401 without a session"

# The service answers 503 when the newest entry is not the release it runs. No
# deploy check reads this route, so a mismatch would otherwise reach the site.
smoke_changelog() {
  check "changelog"
  status="$(curl --max-time 10 --silent --show-error -o "$tmp/changelog.body" -D "$tmp/changelog.headers" \
    -w '%{http_code}' -H "Cookie: $1" "http://$addr/api/changelog")"
  [[ "$status" == 200 ]] || fail "GET /api/changelog returned $status, expected 200: $(cat "$tmp/changelog.body")"
  cmp -s "$tmp/changelog.body" "$dir/web/.vite/release-history.json" ||
    fail "GET /api/changelog is not byte-identical to web/.vite/release-history.json"
  python3 -I - "$tmp/changelog.body" "$sha" <<'PYEOF' || fail "the newest changelog entry is not release $sha"
import json, sys
with open(sys.argv[1], encoding="utf-8") as f:
    entries = json.load(f)["entries"]
sys.exit(0 if entries and entries[0]["sha"] == sys.argv[2] else 1)
PYEOF
  ok "200, same bytes as the packaged history, newest entry is $sha"
}

# The plan request needs a session: the unauthenticated request must get 401,
# then the smoke signs in as smoke-root and repeats it with the session cookie
# and a same-origin Origin header. The cookie is Secure and the smoke speaks
# plain http, so the value is taken from the Set-Cookie header and sent
# explicitly instead of through a cookie jar.
smoke_plan_request() {
  check "plan request"
  python3 -I - "$examples" "$tmp" <<'PYEOF'
import json, sys
examples, tmp = sys.argv[1:3]
with open(examples) as f:
    entry = next(e for e in json.load(f) if e["name"] == "fixed-plan")
with open(tmp + "/plan.request", "w") as f:
    json.dump(entry["request"]["body"], f)
with open(tmp + "/plan.want", "w") as f:
    json.dump(entry["response"]["body"], f)
with open(tmp + "/plan.path", "w") as f:
    f.write(entry["request"]["path"])
with open(tmp + "/plan.status", "w") as f:
    f.write(str(entry["response"]["status"]))
PYEOF
  local path want_status
  path="$(cat "$tmp/plan.path")"
  want_status="$(cat "$tmp/plan.status")"
  status="$(curl --max-time 10 --silent --show-error -o "$tmp/plan.anon.body" -D "$tmp/plan.anon.headers" \
    -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
    -H "Origin: http://$addr" \
    --data-binary "@$tmp/plan.request" "http://$addr$path")"
  [[ "$status" == 401 ]] || fail "POST $path without a session returned $status, expected 401"
  ok "401 without a session"

  printf '{"username":"smoke-root","password":"test"}' >"$tmp/login.request"
  status="$(curl --max-time 10 --silent --show-error -o "$tmp/login.body" -D "$tmp/login.headers" \
    -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
    -H "Origin: http://$addr" \
    --data-binary "@$tmp/login.request" "http://$addr/api/auth/login")"
  [[ "$status" == 200 ]] || fail "POST /api/auth/login returned $status, expected 200"
  local cookie
  cookie="$(header_value "$tmp/login.headers" set-cookie)"
  [[ "$cookie" =~ ^(__Host-emotiona_session=[^\;[:space:]]+) ]] || fail "login did not set the __Host-emotiona_session cookie"
  cookie="${BASH_REMATCH[1]}"
  ok "signed in as smoke-root"

  status="$(curl --max-time 10 --silent --show-error -o "$tmp/index.body" -D "$tmp/index.headers" \
    -w '%{http_code}' -H "Cookie: $cookie" "http://$addr/")"
  [[ "$status" == 200 ]] || fail "signed-in GET / returned $status"
  cmp -s "$tmp/index.body" "$dir/web/index.html" || fail "signed-in GET / is not byte-identical to web/index.html"
  cache="$(header_value "$tmp/index.headers" cache-control)"
  [[ "$cache" == no-cache ]] || fail "Cache-Control on signed-in / is '$cache', expected 'no-cache'"
  ok "signed-in / is web/index.html with Cache-Control: no-cache"

  smoke_changelog "$cookie"

  status="$(curl --max-time 10 --silent --show-error -o "$tmp/plan.body" -D "$tmp/plan.headers" \
    -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
    -H "Origin: http://$addr" -H "Cookie: $cookie" \
    --data-binary "@$tmp/plan.request" "http://$addr$path")"
  [[ "$status" == "$want_status" ]] || fail "POST $path returned $status, expected $want_status"
  python3 -I - "$tmp/plan.body" "$tmp/plan.want" <<'PYEOF' || fail "plan response differs from the fixed-plan example"
import json, sys
with open(sys.argv[1]) as f:
    got = json.load(f)
with open(sys.argv[2]) as f:
    want = json.load(f)
sys.exit(0 if got == want else 1)
PYEOF
  ok "$want_status and body matches the fixed-plan example"
}
smoke_plan_request

check "shutdown"
kill -TERM "$pid"
for ((i = 0; i < 150; i++)); do
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.1
done
kill -0 "$pid" 2>/dev/null && fail "service did not exit within 15 seconds of SIGTERM"
exit_status=0
wait "$pid" || exit_status=$?
pid=""
[[ "$exit_status" == 0 ]] || fail "service exited with status $exit_status"
grep -qx drained "$log" || fail "service log does not say drained"
ok "exit 0 and drained"

echo "==> smoke passed"
