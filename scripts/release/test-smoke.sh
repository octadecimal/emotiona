#!/usr/bin/env bash
# Self-contained tests for package.sh and smoke.sh. Needs bash, curl, tar and
# python3 on Linux; no Rust build. Fake releases use a python3 HTTP stub as
# bin/emotiona-api.
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
examples="${EMOTIONA_SMOKE_EXAMPLES:-$repo/docs/emotiona/solar-ridge/service/examples.json}"
sha="0123456789abcdef0123456789abcdef01234567"
work="$(mktemp -d)"
failures=0
trap 'rm -rf "$work"' EXIT

for script in package.sh smoke.sh build.sh reproducibility.sh; do
  if [[ ! -f "$here/$script" ]]; then
    echo "FAIL: $script does not exist"
    exit 1
  fi
done

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; failures=$((failures + 1)); }

cat >"$work/stub.py" <<'PYEOF'
#!/usr/bin/env python3
import json, os, signal, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

here = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(here, "stub.json")) as f:
    cfg = json.load(f)
COOKIE = "__Host-emotiona_session"
TOKEN = "t" * 43

if len(sys.argv) > 1:
    # create-root <username>: password on stdin, data dir from the environment.
    if sys.argv[1] != "create-root" or len(sys.argv) != 3:
        sys.stderr.write("error: unknown command\n")
        sys.exit(1)
    data = os.environ.get("EMOTIONA_DATA_DIR", "")
    if cfg.get("create_root_fail") or not os.path.isdir(data):
        sys.stderr.write("error: cannot create the root account\n")
        sys.exit(1)
    password = sys.stdin.read()
    if password.endswith("\n"):
        password = password[:-1]
    with open(os.path.join(data, "root.json"), "w") as f:
        json.dump({"username": sys.argv[2], "password": password}, f)
    sys.stderr.write(f"created root account {sys.argv[2]}\n")
    sys.exit(0)

if not os.path.isdir(os.environ.get("EMOTIONA_DATA_DIR", "")):
    sys.stderr.write("error: EMOTIONA_DATA_DIR is not a directory\n")
    sys.exit(1)
data_dir = os.environ["EMOTIONA_DATA_DIR"]

if cfg.get("pidfile"):
    with open(cfg["pidfile"], "w") as f:
        f.write(str(os.getpid()))
if cfg.get("no_ready"):
    sys.exit(3)

release = os.environ["EMOTIONA_RELEASE"]
static = os.environ["EMOTIONA_STATIC_DIR"]
host, _, port = os.environ["EMOTIONA_ADDR"].rpartition(":")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, status, body, ctype, cache, vary=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", cache)
        if vary:
            self.send_header("Vary", vary)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/health":
            if "health_body" in cfg:
                body = cfg["health_body"].encode()
            else:
                rel = cfg.get("health_release", release)
                body = json.dumps({"status": "ok", "release": rel}, separators=(",", ":")).encode()
            self.send(cfg.get("health_status", 200), body, "application/json", "no-store")
        elif self.path == "/":
            # Signed out: the sign-in page. Signed in: the Studio.
            if self.headers.get("Cookie") == f"{COOKIE}={TOKEN}":
                page, cache = "index.html", cfg.get("signed_in_cache", "no-cache")
                if "signed_in_body" in cfg:
                    self.send(200, cfg["signed_in_body"].encode(), "text/html", cache, "Cookie")
                    return
            else:
                page, cache = "sign-in.html", cfg.get("signed_out_cache", "no-store")
                if cfg.get("signed_out_index"):
                    page = "index.html"
                if "index_body" in cfg:
                    self.send(200, cfg["index_body"].encode(), "text/html", cache, "Cookie")
                    return
            with open(os.path.join(static, page), "rb") as f:
                body = f.read()
            self.send(200, body, "text/html", cache, "Cookie")
        elif self.path == "/verify":
            status = cfg.get("verify_status", 200)
            cache = cfg.get("verify_cache", "no-cache")
            if "verify_body" in cfg:
                self.send(status, cfg["verify_body"].encode(), "text/html", cache)
                return
            with open(os.path.join(static, "verify.html"), "rb") as f:
                body = f.read()
            self.send(status, body, "text/html", cache)
        elif self.path == "/api/changelog":
            self.changelog()
        else:
            self.send(404, b"{}", "application/json", "no-store")

    def changelog(self):
        if not cfg.get("changelog_open") and self.headers.get("Cookie") != f"{COOKIE}={TOKEN}":
            self.send(401, b'{"error":{"code":"unauthenticated"}}', "application/json", "private, no-store")
            return
        if "changelog_body" in cfg:
            self.send(200, cfg["changelog_body"].encode(), "application/json", "private, no-store")
            return
        # Like the service, answer only from an activated release folder whose
        # history starts with the running release.
        try:
            current = os.path.dirname(static)
            root = os.path.dirname(current)
            release_id = os.path.basename(os.path.realpath(current))
            with open(os.path.join(root, "ready-release")) as f:
                activated = f.read() == release_id + "\n"
            activated = activated and os.path.islink(current) and os.path.realpath(current) == os.path.join(
                os.path.realpath(root), "releases", release_id)
            with open(os.path.join(static, ".vite", "release-history.json"), "rb") as f:
                history = f.read()
            newest = json.loads(history)["entries"][0]["sha"]
        except (OSError, ValueError, KeyError, IndexError):
            activated = False
        if not activated or (newest != release and not cfg.get("changelog_unchecked")):
            self.send(503, b'{"error":{"code":"changelog_unavailable"}}', "application/json", "private, no-store")
            return
        self.send(cfg.get("changelog_status", 200), history, "application/json", "private, no-store")

    def same_origin(self):
        return self.headers.get("Origin") == "http://" + (self.headers.get("Host") or "")

    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        if self.path == "/api/auth/login":
            if not self.same_origin():
                self.send(403, b'{"error":{"code":"forbidden_origin"}}', "application/json", "no-store")
                return
            try:
                creds = json.loads(raw)
                with open(os.path.join(data_dir, "root.json")) as f:
                    root = json.load(f)
            except (ValueError, OSError):
                self.send(401, b'{"error":{"code":"invalid_credentials"}}', "application/json", "no-store")
                return
            if cfg.get("login_fail") or creds != root:
                self.send(401, b'{"error":{"code":"invalid_credentials"}}', "application/json", "no-store")
                return
            body = json.dumps({"username": root["username"], "role": "root"}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header(
                "Set-Cookie",
                f"{COOKIE}={TOKEN}; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Strict",
            )
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif self.path == "/api/v1/plan":
            if not cfg.get("plan_open"):
                if self.headers.get("Cookie") != f"{COOKIE}={TOKEN}":
                    self.send(401, b'{"error":{"code":"unauthenticated"}}', "application/json", "no-store")
                    return
                if not self.same_origin():
                    self.send(403, b'{"error":{"code":"forbidden_origin"}}', "application/json", "no-store")
                    return
            self.send(200, json.dumps(cfg["plan_body"]).encode(), "application/json", "no-store")
        else:
            self.send(404, b"{}", "application/json", "no-store")


server = HTTPServer((host, int(port)), Handler)
server.timeout = 0.2
stop = []
signal.signal(signal.SIGTERM, lambda *_: stop.append(1))
h, p = server.server_address[:2]
sys.stderr.write(f"Emotiona API listening on {h}:{p} (release {release}, static dir {static}, run limit 1)\n")
sys.stderr.flush()
while not stop:
    server.handle_request()
sys.stderr.write("drained\n")
sys.stderr.flush()
sys.exit(0)
PYEOF

# make_release <dir> <overrides-json> [release.txt content]
make_release() {
  local dir="$1" overrides="$2" txt="${3-$sha}"
  mkdir -p "$dir/bin" "$dir/web/assets"
  cp "$work/stub.py" "$dir/bin/emotiona-api"
  chmod 0750 "$dir/bin/emotiona-api"
  printf '<!doctype html><title>fake studio</title>\n' >"$dir/web/index.html"
  printf '<!doctype html><title>fake sign-in</title>\n' >"$dir/web/sign-in.html"
  printf '<!doctype html><title>fake verify</title>\n' >"$dir/web/verify.html"
  mkdir -p "$dir/web/.vite"
  printf '{"sign-in.html":{"file":"assets/sign-in.js","isEntry":true},"verify.html":{"file":"assets/verify.js","isEntry":true}}\n' >"$dir/web/.vite/manifest.json"
  printf '{"entries":[{"sha":"%s"}]}' "${NEWEST_SHA:-$sha}" >"$dir/web/.vite/release-history.json"
  if [[ -n "${OMIT_FILE:-}" ]]; then rm -f "$dir/$OMIT_FILE"; fi
  printf 'body{}\n' >"$dir/web/assets/app.css"
  if [[ -n "${RAW_RELEASE_TXT+x}" ]]; then
    # shellcheck disable=SC2059 # the format carries the exact bytes under test
    printf "$RAW_RELEASE_TXT" >"$dir/release.txt"
  else
    printf '%s\n' "$txt" >"$dir/release.txt"
  fi
  python3 -I - "$examples" "$dir/bin/stub.json" "$dir/pid" "$overrides" <<'PYEOF'
import json, sys
examples, out, pidfile, overrides = sys.argv[1:5]
with open(examples) as f:
    entry = next(e for e in json.load(f) if e["name"] == "fixed-plan")
cfg = {"plan_body": entry["response"]["body"], "pidfile": pidfile}
cfg.update(json.loads(overrides))
with open(out, "w") as f:
    json.dump(cfg, f)
PYEOF
}

# run_case <name> <pass|fail> <overrides-json> [release.txt content] [max seconds]
# WANT names text that the output must have, to show which check failed.
run_case() {
  local name="$1" expect="$2" overrides="$3" txt="${4-$sha}" max="${5:-120}"
  local dir="$work/case-$RANDOM"
  make_release "$dir" "$overrides" "$txt"
  local start=$SECONDS status=0
  bash "$here/smoke.sh" "$dir" "$sha" >"$dir/out.txt" 2>&1 || status=$?
  local took=$((SECONDS - start)) ok=1
  if [[ "$expect" == pass && $status -ne 0 ]]; then ok=0; fi
  if [[ "$expect" == fail && $status -eq 0 ]]; then ok=0; fi
  if [[ -n "${WANT:-}" ]] && ! grep -qF "$WANT" "$dir/out.txt"; then ok=0; echo "  output lacks: $WANT"; fi
  if ((took > max)); then ok=0; echo "  took ${took}s, limit ${max}s"; fi
  local pid
  pid="$(cat "$dir/pid" 2>/dev/null || true)"
  if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
    ok=0
    echo "  stub process $pid is still running"
    kill -KILL "$pid" 2>/dev/null || true
  fi
  if ((ok)); then
    pass "$name"
  else
    fail "$name (exit $status)"
    sed 's/^/  | /' "$dir/out.txt"
  fi
}

run_case "good stub passes" pass '{}'
run_case "wrong release in health fails" fail '{"health_release":"deadbeef"}'
run_case "health status 500 fails" fail '{"health_status":500}'
run_case "health other JSON fails" fail '{"health_body":"{\"status\":\"ok\"}"}'
run_case "index bytes differ fails" fail '{"index_body":"<html>other</html>\n"}'
run_case "signed-out / serving index.html fails" fail '{"signed_out_index":true}'
run_case "signed-out / cacheable fails" fail '{"signed_out_cache":"no-cache"}'
run_case "signed-in / differs from index.html fails" fail '{"signed_in_body":"<html>other</html>\n"}'
run_case "signed-in / with Cache-Control no-store fails" fail '{"signed_in_cache":"no-store"}'
OMIT_FILE=web/sign-in.html run_case "missing sign-in.html fails" fail '{}'
OMIT_FILE=web/verify.html run_case "missing verify.html fails" fail '{}'
OMIT_FILE=web/.vite/manifest.json run_case "missing .vite/manifest.json fails" fail '{}'
OMIT_FILE=web/.vite/release-history.json run_case "missing .vite/release-history.json fails" fail '{}'
WANT="GET /api/changelog returned 503" run_case "changelog status 503 fails" fail '{"changelog_status":503}'
NEWEST_SHA=ffffffffffffffffffffffffffffffffffffffff WANT="GET /api/changelog returned 503" \
  run_case "changelog refused for another newest entry fails" fail '{}'
NEWEST_SHA=ffffffffffffffffffffffffffffffffffffffff WANT="the newest changelog entry is not release" \
  run_case "changelog served with another newest entry fails" fail '{"changelog_unchecked":true}'
WANT="is not byte-identical to web/.vite/release-history.json" \
  run_case "changelog that differs from the packaged history fails" fail '{"changelog_body":"{\"entries\":[{\"sha\":\"'"$sha"'\"}],\"other\":1}"}'
WANT="GET /api/changelog without a session returned 200" \
  run_case "changelog open without a session fails" fail '{"changelog_open":true}'
run_case "signed-out /verify status 500 fails" fail '{"verify_status":500}'
run_case "signed-out /verify bytes differ fails" fail '{"verify_body":"<html>other</html>\n"}'
run_case "signed-out /verify with wrong Cache-Control fails" fail '{"verify_cache":"no-store"}'
run_case "plan endpoint open without a session fails" fail '{"plan_open":true}'
run_case "login failure fails" fail '{"login_fail":true}'
run_case "create-root failure fails" fail '{"create_root_fail":true}'
run_case "plan response differs fails" fail '{"plan_body":{"quotas":[9]}}'
run_case "release.txt mismatch fails" fail '{}' "ffffffffffffffffffffffffffffffffffffffff"
# Exact-byte checks on release.txt; the stub's health stays correct, so only the
# layout check can catch these.
RAW_RELEASE_TXT="${sha:0:20}\\x00${sha:20}\\n" run_case "release.txt with a NUL inside the sha fails" fail '{}'
RAW_RELEASE_TXT="$sha\\nextra\\n" run_case "release.txt with trailing bytes fails" fail '{}'
RAW_RELEASE_TXT="$sha" run_case "release.txt without a trailing newline fails" fail '{}'
run_case "stub never ready fails quickly" fail '{"no_ready":true}' "$sha" 10

# --- package.sh ---
pk="$work/pkg"
mkdir -p "$pk/web/assets"
printf '#!/bin/sh\necho hi\n' >"$pk/emotiona-api"
chmod 0755 "$pk/emotiona-api"
printf '<html><body>Studio</body></html>\n' >"$pk/web/index.html"
printf '<html><body>Sign in</body></html>\n' >"$pk/web/sign-in.html"
printf '<html><body>Verify</body></html>\n' >"$pk/web/verify.html"
printf 'x\n' >"$pk/web/assets/a.js"
chmod 0666 "$pk/web/assets/a.js"
chmod 0777 "$pk/web/assets"

printf '{"entries":[{"sha":"%s","version":"0.0.0","date":"2026-01-02","summary":"chore: start","subjects":["chore: start"]}]}\n' "$sha" >"$pk/history.json"

if bash "$here/package.sh" "$pk/emotiona-api" "$pk/web" "$sha" "$pk/unstamped.tar.gz" >/dev/null 2>&1 ||
   [[ -e "$pk/unstamped.tar.gz" ]]; then
  fail "package.sh rejects missing history without writing an archive"
else
  pass "package.sh rejects missing history without writing an archive"
fi

if bash "$here/package.sh" "$pk/emotiona-api" "$pk/web" "$sha" "$pk/out.tar.gz" "$pk/history.json" release >"$pk/out.txt" 2>&1; then
  if python3 -I - "$pk/out.tar.gz" "$sha" "$here/../../LICENSE" <<'PYEOF'
import sys, tarfile
path, sha, license_path = sys.argv[1:4]
with tarfile.open(path) as t:
    members = t.getmembers()
    names = sorted(m.name for m in members)
    want = sorted(["bin", "bin/LICENSE", "bin/emotiona-api", "release.txt", "web", "web/.vite", "web/.vite/release-history.json", "web/assets", "web/assets/a.js", "web/index.html", "web/sign-in.html", "web/verify.html"])
    assert names == want, names
    for m in members:
        assert m.uid == 0 and m.gid == 0, (m.name, m.uid, m.gid)
        assert not (m.issym() or m.islnk()), m.name
        assert not m.name.startswith("./"), m.name
        want_mode = 0o750 if (m.isdir() or m.name == "bin/emotiona-api") else 0o640
        assert m.mode == want_mode, (m.name, oct(m.mode))
    assert t.extractfile("release.txt").read() == (sha + "\n").encode()
    with open(license_path, "rb") as license_file:
        assert t.extractfile("bin/LICENSE").read() == license_file.read()
PYEOF
  then pass "package.sh layout, ownership and modes"; else fail "package.sh layout, ownership and modes"; fi
  mkdir "$pk/extracted"
  if tar -xzf "$pk/out.tar.gz" -C "$pk/extracted" &&
     node "$here/stamp.ts" verify "$pk/history.json" "$sha" release "$pk/extracted" &&
     cmp "$pk/web/index.html" <(printf '<html><body>Studio</body></html>\n'); then
    pass "extracted archive agrees with its source history and the build stays unstamped"
  else
    fail "extracted archive agrees with its source history and the build stays unstamped"
  fi
else
  fail "package.sh builds an archive"; sed 's/^/  | /' "$pk/out.txt"
fi

if bash "$here/package.sh" "$pk/emotiona-api" "$pk/web" "ffffffffffffffffffffffffffffffffffffffff" \
  "$pk/stale.tar.gz" "$pk/history.json" release >/dev/null 2>&1 || [[ -e "$pk/stale.tar.gz" ]]; then
  fail "package.sh rejects another SHA's history"
else
  pass "package.sh rejects another SHA's history"
fi

if bash "$here/package.sh" "$pk/emotiona-api" "$pk/web" "not-a-sha" "$pk/bad.tar.gz" "$pk/history.json" release >/dev/null 2>&1 || [[ -e "$pk/bad.tar.gz" ]]; then
  fail "package.sh rejects a bad sha"
else
  pass "package.sh rejects a bad sha"
fi

ln -s index.html "$pk/web/link.html"
if bash "$here/package.sh" "$pk/emotiona-api" "$pk/web" "$sha" "$pk/link.tar.gz" "$pk/history.json" release >/dev/null 2>&1 || [[ -e "$pk/link.tar.gz" ]]; then
  fail "package.sh rejects symlinks in the web dir"
else
  pass "package.sh rejects symlinks in the web dir"
fi
rm "$pk/web/link.html"

if bash "$here/package.sh" "$pk/missing" "$pk/web" "$sha" "$pk/nobin.tar.gz" "$pk/history.json" release >/dev/null 2>&1; then
  fail "package.sh rejects a missing binary"
else
  pass "package.sh rejects a missing binary"
fi

# --- build.sh and reproducibility.sh ---
bdir="$work/build-test"
mkdir -p "$bdir/bin" "$bdir/repo"

cat >"$bdir/bin/cargo" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${STUB_FORBID_CARGO:-0}" == 1 ]]; then
  echo "cargo should not be called in --studio-only mode" >&2
  exit 99
fi
printf 'cargo %s\n' "$*" >>"$STUB_BUILD_LOG"
printf 'env CARGO_INCREMENTAL=%s CC=%s AR=%s SOURCE_DATE_EPOCH=%s TZ=%s LC_ALL=%s\n' \
  "${CARGO_INCREMENTAL:-}" "${CC:-}" "${AR:-}" "${SOURCE_DATE_EPOCH:-}" "${TZ:-}" "${LC_ALL:-}" >>"$STUB_BUILD_LOG"
EOF
chmod 0755 "$bdir/bin/cargo"

cat >"$bdir/bin/corepack" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf 'corepack %s\n' "$*" >>"$STUB_BUILD_LOG"
printf 'env NX_DAEMON=%s SOURCE_DATE_EPOCH=%s TZ=%s LC_ALL=%s\n' \
  "${NX_DAEMON:-}" "${SOURCE_DATE_EPOCH:-}" "${TZ:-}" "${LC_ALL:-}" >>"$STUB_BUILD_LOG"
# Fail like pnpm when a project in the lockfile has no package.json.
if [[ "$*" == "pnpm install --frozen-lockfile" ]]; then
  for project in apps/other libs/other/kit; do
    [[ -f "$project/package.json" ]] || { echo "ERR_PNPM_OUTDATED_LOCKFILE: $project has no package.json" >&2; exit 1; }
  done
fi
if [[ "$*" == "pnpm nx run emotiona-studio:build --skip-nx-cache" && -n "${STUB_WRITE_DIST:-}" ]]; then
  for probe in "docs/plans.md:z-[741]" ".github/workflows/ci.yml:z-[742]" "scripts/release/rule.ts:z-[742]" "deploy/ci/deploy.sh:z-[742]" \
    "apps/emotiona/studio/src/left-out.test.tsx:z-[743]" "apps/emotiona/studio/e2e/left-out.spec.ts:z-[744]" "apps/emotiona/studio/project.json:z-[745]" \
    "apps/other/project.json:z-[745]" "apps/other/package.json:z-[746]" "libs/other/kit/package.json:z-[746]"; do
    file="${probe%%:*}"
    needle="${probe#*:}"
    if ! grep -qF "$needle" "$file"; then
      echo "missing probe $needle in $file" >&2
      exit 1
    fi
  done
  for left_out in docs/guide.md apps/emotiona/studio/src/studio.test.tsx apps/emotiona/studio/e2e/studio.spec.ts apps/emotiona/api/tests/http.rs \
    apps/other/src/main.ts libs/other/kit/index.ts; do
    if [[ -e "$left_out" ]]; then
      echo "$left_out adds no version, but the independent build has it" >&2
      exit 1
    fi
  done
  # Fail like a bundler when the app imports a file that is not there.
  while IFS= read -r import; do
    [[ -f "apps/emotiona/studio/src/$import" ]] || { echo "cannot resolve $import" >&2; exit 1; }
  done < <(sed -n 's/^import "\.\/\(.*\)";$/\1/p' apps/emotiona/studio/src/main.tsx)
  mkdir -p apps/emotiona/studio/dist
  if [[ "${STUB_MISMATCH:-0}" == 1 ]]; then
    printf '<html><body>Changed Studio</body></html>\n' >apps/emotiona/studio/dist/index.html
  else
    printf '<html><body>Studio</body></html>\n' >apps/emotiona/studio/dist/index.html
  fi
  printf '<html><body>Sign in</body></html>\n' >apps/emotiona/studio/dist/sign-in.html
  printf '<html><body>Verify</body></html>\n' >apps/emotiona/studio/dist/verify.html
fi
EOF
chmod 0755 "$bdir/bin/corepack"

expect_bad_args() {
  local label="$1" script="$2"
  shift 2
  local rc=0
  bash "$here/$script" "$@" >/dev/null 2>&1 || rc=$?
  if [[ "$rc" -eq 2 ]]; then
    pass "$label"
  else
    fail "$label (expected exit 2, got $rc)"
  fi
}

expect_bad_args "build.sh rejects missing args" build.sh
expect_bad_args "build.sh rejects unknown flag" build.sh --unknown "$bdir/repo"
expect_bad_args "build.sh rejects --studio-only without dir" build.sh --studio-only
expect_bad_args "build.sh rejects extra args" build.sh --studio-only "$bdir/repo" extra
expect_bad_args "build.sh rejects trailing --studio-only" build.sh "$bdir/repo" --studio-only
expect_bad_args "build.sh rejects duplicate --studio-only" build.sh --studio-only --studio-only "$bdir/repo"
expect_bad_args "build.sh rejects lone flag" build.sh --bogus

: >"$bdir/studio-only.log"
if PATH="$bdir/bin:$PATH" STUB_FORBID_CARGO=1 STUB_BUILD_LOG="$bdir/studio-only.log" \
   bash "$here/build.sh" --studio-only "$bdir/repo" >"$bdir/studio-only.out" 2>&1 &&
   grep -qxF "corepack pnpm nx run emotiona-studio:build --skip-nx-cache" "$bdir/studio-only.log" &&
   grep -qxF "env NX_DAEMON=false SOURCE_DATE_EPOCH=0 TZ=UTC LC_ALL=C" "$bdir/studio-only.log" &&
   ! grep -q '^cargo ' "$bdir/studio-only.log"; then
  pass "build.sh --studio-only skips Cargo and preserves reproducible Studio env"
else
  fail "build.sh --studio-only skips Cargo and preserves reproducible Studio env"
  sed 's/^/  | /' "$bdir/studio-only.out"
fi

: >"$bdir/full.log"
if PATH="$bdir/bin:$PATH" STUB_FORBID_CARGO=0 STUB_BUILD_LOG="$bdir/full.log" \
   bash "$here/build.sh" "$bdir/repo" >"$bdir/full.out" 2>&1 &&
   grep -qxF "cargo build --release --locked -p emotiona-api" "$bdir/full.log" &&
   grep -qxF "env CARGO_INCREMENTAL=0 CC=gcc-13 AR=gcc-ar-13 SOURCE_DATE_EPOCH=0 TZ=UTC LC_ALL=C" "$bdir/full.log" &&
   grep -qxF "corepack pnpm nx run emotiona-studio:build --skip-nx-cache" "$bdir/full.log" &&
   grep -qxF "env NX_DAEMON=false SOURCE_DATE_EPOCH=0 TZ=UTC LC_ALL=C" "$bdir/full.log"; then
  pass "build.sh default invocation keeps Cargo and Studio builds unchanged"
else
  fail "build.sh default invocation keeps Cargo and Studio builds unchanged"
  sed 's/^/  | /' "$bdir/full.out"
fi

expect_bad_args "reproducibility.sh rejects missing args" reproducibility.sh
expect_bad_args "reproducibility.sh rejects unknown flag" reproducibility.sh --unknown "$bdir/repo"
expect_bad_args "reproducibility.sh rejects --studio-only without dir" reproducibility.sh --studio-only
expect_bad_args "reproducibility.sh rejects extra args" reproducibility.sh --studio-only "$bdir/repo" extra
expect_bad_args "reproducibility.sh rejects trailing --studio-only" reproducibility.sh "$bdir/repo" --studio-only
expect_bad_args "reproducibility.sh rejects lone flag" reproducibility.sh --bogus

# Missing, non-executable, and symlinked binaries must fail under --studio-only.
repro_bad="$work/repro-bad"
mkdir -p "$repro_bad/target/release"
if bash "$here/reproducibility.sh" --studio-only "$repro_bad" >/dev/null 2>&1; then
  fail "reproducibility.sh --studio-only rejects missing emotiona-api binary"
else
  pass "reproducibility.sh --studio-only rejects missing emotiona-api binary"
fi

printf '#!/bin/sh\necho hi\n' >"$repro_bad/target/release/emotiona-api"
chmod 0644 "$repro_bad/target/release/emotiona-api"
if bash "$here/reproducibility.sh" --studio-only "$repro_bad" >/dev/null 2>&1; then
  fail "reproducibility.sh --studio-only rejects non-executable emotiona-api binary"
else
  pass "reproducibility.sh --studio-only rejects non-executable emotiona-api binary"
fi

rm -f "$repro_bad/target/release/emotiona-api"
printf '#!/bin/sh\necho hi\n' >"$repro_bad/real-bin"
chmod 0755 "$repro_bad/real-bin"
ln -s "$repro_bad/real-bin" "$repro_bad/target/release/emotiona-api"
if [[ ! -L "$repro_bad/target/release/emotiona-api" ]] ||
   bash "$here/reproducibility.sh" --studio-only "$repro_bad" >/dev/null 2>&1; then
  fail "reproducibility.sh --studio-only rejects symlinked emotiona-api binary"
else
  pass "reproducibility.sh --studio-only rejects symlinked emotiona-api binary"
fi

# End-to-end offline --studio-only reproducibility pass and mismatch checks.
repro="$work/repro-repo"
mkdir -p "$repro/docs" "$repro/.github/workflows" "$repro/apps/emotiona/studio/src" \
  "$repro/apps/emotiona/studio/e2e" "$repro/apps/emotiona/studio/dist" "$repro/scripts/release" \
  "$repro/apps/emotiona/api/tests" "$repro/deploy/ci" "$repro/apps/other/src" "$repro/libs/other/kit" \
  "$repro/target/release"
printf '# Plans\n' >"$repro/docs/plans.md"
printf '# Guide\n' >"$repro/docs/guide.md"
printf 'echo deploy\n' >"$repro/deploy/ci/deploy.sh"
printf '// test\n' >"$repro/apps/emotiona/api/tests/http.rs"
printf '{"name":"emotiona-studio"}\n' >"$repro/apps/emotiona/studio/project.json"
# Another product, which the version rule leaves out whole.
printf '{"name":"other"}\n' | tee "$repro/apps/other/project.json" >"$repro/apps/other/package.json"
printf '{"name":"other-kit"}\n' >"$repro/libs/other/kit/package.json"
printf '// other\n' | tee "$repro/apps/other/src/main.ts" >"$repro/libs/other/kit/index.ts"
printf 'import "./app.tsx";\n' >"$repro/apps/emotiona/studio/src/main.tsx"
printf '// app\n' >"$repro/apps/emotiona/studio/src/app.tsx"
printf 'name: CI\n' >"$repro/.github/workflows/ci.yml"
printf '// test\n' >"$repro/apps/emotiona/studio/src/studio.test.tsx"
printf '// e2e\n' >"$repro/apps/emotiona/studio/e2e/studio.spec.ts"
cp "$here/build.sh" "$here/reproducibility.sh" "$here/stamp.ts" "$here/history-github.ts" \
  "$here/rule.ts" "$repro/scripts/release/"
cp "$here/../../apps/emotiona/release-rule.json" "$repro/apps/emotiona/"
(
  cd "$repro" || exit 1
  git init --quiet
  git add docs .github apps/emotiona/studio/src apps/emotiona/studio/e2e apps/emotiona/studio/project.json \
    apps/emotiona/api apps/emotiona/release-rule.json apps/other libs deploy scripts
  git -c user.name='Release fixture' -c user.email=release@example.invalid -c commit.gpgSign=false \
    commit --quiet -m 'chore: initial fixture'
)
printf '#!/bin/sh\necho api\n' >"$repro/target/release/emotiona-api"
chmod 0755 "$repro/target/release/emotiona-api"
printf '<html><body>Studio</body></html>\n' >"$repro/apps/emotiona/studio/dist/index.html"
printf '<html><body>Sign in</body></html>\n' >"$repro/apps/emotiona/studio/dist/sign-in.html"
printf '<html><body>Verify</body></html>\n' >"$repro/apps/emotiona/studio/dist/verify.html"

: >"$bdir/repro-ok.log"
if PATH="$bdir/bin:$PATH" STUB_FORBID_CARGO=1 STUB_WRITE_DIST=1 STUB_BUILD_LOG="$bdir/repro-ok.log" \
   bash "$repro/scripts/release/reproducibility.sh" --studio-only "$repro" >"$bdir/repro-ok.out" 2>&1 &&
   grep -q "Independent runtimes match:" "$bdir/repro-ok.out" &&
   ! grep -q '^cargo ' "$bdir/repro-ok.log"; then
  pass "reproducibility.sh --studio-only verifies matching Studio build without Cargo"
else
  fail "reproducibility.sh --studio-only verifies matching Studio build without Cargo"
  sed 's/^/  | /' "$bdir/repro-ok.out"
fi

: >"$bdir/repro-diff.log"
if PATH="$bdir/bin:$PATH" STUB_FORBID_CARGO=1 STUB_WRITE_DIST=1 STUB_MISMATCH=1 STUB_BUILD_LOG="$bdir/repro-diff.log" \
   bash "$repro/scripts/release/reproducibility.sh" --studio-only "$repro" >"$bdir/repro-diff.out" 2>&1; then
  fail "reproducibility.sh --studio-only fails when Studio digests differ"
elif grep -q "Runtime digests differ:" "$bdir/repro-diff.out"; then
  pass "reproducibility.sh --studio-only fails when Studio digests differ"
else
  fail "reproducibility.sh --studio-only fails when Studio digests differ"
  sed 's/^/  | /' "$bdir/repro-diff.out"
fi

# repro_fails <label> <expected output>: an audit of the committed fixture must fail.
repro_fails() {
  local label="$1" want="$2" rc=0
  : >"$bdir/repro-fails.log"
  PATH="$bdir/bin:$PATH" STUB_FORBID_CARGO=1 STUB_WRITE_DIST=1 STUB_BUILD_LOG="$bdir/repro-fails.log" \
    bash "$repro/scripts/release/reproducibility.sh" --studio-only "$repro" >"$bdir/repro-fails.out" 2>&1 || rc=$?
  if ((rc != 0)) && grep -qF "$want" "$bdir/repro-fails.out"; then
    pass "$label"
  else
    fail "$label (exit $rc)"
    sed 's/^/  | /' "$bdir/repro-fails.out"
  fi
}
repro_commit() {
  git -C "$repro" add apps/emotiona/studio/src apps/emotiona/release-rule.json
  git -C "$repro" -c user.name='Release fixture' -c user.email=release@example.invalid -c commit.gpgSign=false \
    commit --quiet -m 'test: change the fixture'
}
printf 'import "./app.tsx";\nimport "./studio.test.tsx";\n' >"$repro/apps/emotiona/studio/src/main.tsx"
repro_commit
repro_fails "reproducibility.sh fails when the app imports a file that adds no version" "cannot resolve studio.test.tsx"
printf 'import "./app.tsx";\n' >"$repro/apps/emotiona/studio/src/main.tsx"
printf '{"include":["**"],"exclude":[]}\n' >"$repro/apps/emotiona/release-rule.json"
repro_commit
repro_fails "reproducibility.sh fails when the version rule leaves nothing out" "leaves out no test or document"
printf '{}\n' >"$repro/apps/emotiona/release-rule.json"
repro_commit
repro_fails "reproducibility.sh fails on a broken version rule" "Version rule:"

if ((failures)); then
  echo "$failures case(s) failed"
  exit 1
fi
echo "all cases passed"
