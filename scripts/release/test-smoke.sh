#!/usr/bin/env bash
# Self-contained tests for package.sh and smoke.sh. Needs bash, curl, tar and
# python3 on Linux; no Rust build. Fake releases use a python3 HTTP stub as
# bin/emotiona-api.
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
examples="${EMOTIONA_SMOKE_EXAMPLES:-$repo/docs/solar-ridge/service/examples.json}"
sha="0123456789abcdef0123456789abcdef01234567"
work="$(mktemp -d)"
failures=0
trap 'rm -rf "$work"' EXIT

for script in package.sh smoke.sh; do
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

    def send(self, status, body, ctype, cache):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", cache)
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
            if "index_body" in cfg:
                body = cfg["index_body"].encode()
            else:
                with open(os.path.join(static, "index.html"), "rb") as f:
                    body = f.read()
            self.send(200, body, "text/html", "no-cache")
        else:
            self.send(404, b"{}", "application/json", "no-store")

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        if self.path == "/api/v1/plan":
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
run_case() {
  local name="$1" expect="$2" overrides="$3" txt="${4-$sha}" max="${5:-120}"
  local dir="$work/case-$RANDOM"
  make_release "$dir" "$overrides" "$txt"
  local start=$SECONDS status=0
  bash "$here/smoke.sh" "$dir" "$sha" >"$dir/out.txt" 2>&1 || status=$?
  local took=$((SECONDS - start)) ok=1
  if [[ "$expect" == pass && $status -ne 0 ]]; then ok=0; fi
  if [[ "$expect" == fail && $status -eq 0 ]]; then ok=0; fi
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
printf '<html></html>\n' >"$pk/web/index.html"
printf 'x\n' >"$pk/web/assets/a.js"
chmod 0666 "$pk/web/assets/a.js"
chmod 0777 "$pk/web/assets"

if bash "$here/package.sh" "$pk/emotiona-api" "$pk/web" "$sha" "$pk/out.tar.gz" >"$pk/out.txt" 2>&1; then
  if python3 -I - "$pk/out.tar.gz" "$sha" <<'PYEOF'
import sys, tarfile
path, sha = sys.argv[1:3]
with tarfile.open(path) as t:
    members = t.getmembers()
    names = sorted(m.name for m in members)
    want = sorted(["bin", "bin/emotiona-api", "release.txt", "web", "web/assets", "web/assets/a.js", "web/index.html"])
    assert names == want, names
    for m in members:
        assert m.uid == 0 and m.gid == 0, (m.name, m.uid, m.gid)
        assert not (m.issym() or m.islnk()), m.name
        assert not m.name.startswith("./"), m.name
        want_mode = 0o750 if (m.isdir() or m.name == "bin/emotiona-api") else 0o640
        assert m.mode == want_mode, (m.name, oct(m.mode))
    assert t.extractfile("release.txt").read() == (sha + "\n").encode()
PYEOF
  then pass "package.sh layout, ownership and modes"; else fail "package.sh layout, ownership and modes"; fi
else
  fail "package.sh builds an archive"; sed 's/^/  | /' "$pk/out.txt"
fi

if bash "$here/package.sh" "$pk/emotiona-api" "$pk/web" "not-a-sha" "$pk/bad.tar.gz" >/dev/null 2>&1 || [[ -e "$pk/bad.tar.gz" ]]; then
  fail "package.sh rejects a bad sha"
else
  pass "package.sh rejects a bad sha"
fi

ln -s index.html "$pk/web/link.html"
if bash "$here/package.sh" "$pk/emotiona-api" "$pk/web" "$sha" "$pk/link.tar.gz" >/dev/null 2>&1 || [[ -e "$pk/link.tar.gz" ]]; then
  fail "package.sh rejects symlinks in the web dir"
else
  pass "package.sh rejects symlinks in the web dir"
fi
rm "$pk/web/link.html"

if bash "$here/package.sh" "$pk/missing" "$pk/web" "$sha" "$pk/nobin.tar.gz" >/dev/null 2>&1; then
  fail "package.sh rejects a missing binary"
else
  pass "package.sh rejects a missing binary"
fi

if ((failures)); then
  echo "$failures case(s) failed"
  exit 1
fi
echo "all cases passed"
