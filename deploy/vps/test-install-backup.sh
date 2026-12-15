#!/usr/bin/env bash
# Tests for install-backup.sh and the shipped Litestream files.
#
# Needs bash, GNU tar and sha256sum. Runs as a normal user with a stub
# curl, so it needs no root, network or systemd.
# The sourced script reuses names such as f and dest inside its functions.
# shellcheck disable=SC2030,SC2031
set -uo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
INSTALL_BACKUP=$HERE/install-backup.sh

TMP=$(mktemp -d)
FAILED_CASES=0
CASE_FAILS=0

cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# ---- stubs and fixtures -------------------------------------------------------

mkdir "$TMP/bin"
cat >"$TMP/bin/curl" <<'STUB'
#!/usr/bin/env bash
out=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-o" ]; then
    out=$2
    shift
  fi
  shift
done
echo called >>"$CURL_LOG"
cp "$CURL_FIXTURE" "$out"
STUB
chmod +x "$TMP/bin/curl"
export PATH="$TMP/bin:$PATH"

KEY_ID=0123456789abcdef0123456789abcdef
SECRET=fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210
ENDPOINT=https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com

# make_fixture <name> <kind>: builds $TMP/<name>.tar.gz; kind is file or symlink.
# Sets FIX_TARBALL, FIX_TARBALL_SHA and FIX_BINARY_SHA.
make_fixture() {
  local dir=$TMP/fixture-$1
  rm -rf "$dir"
  mkdir -p "$dir"
  if [ "$2" = symlink ]; then
    printf 'real' >"$dir/real"
    ln -s real "$dir/litestream"
  else
    printf '#!/bin/sh\necho fake litestream %s\n' "$1" >"$dir/litestream"
  fi
  tar -czf "$TMP/$1.tar.gz" -C "$dir" litestream
  FIX_TARBALL=$TMP/$1.tar.gz
  FIX_TARBALL_SHA=$(sha256sum "$FIX_TARBALL" | cut -d' ' -f1)
  FIX_BINARY_SHA=$(sha256sum "$dir/litestream" | cut -d' ' -f1)
}

setup() {
  CASE=$TMP/$1
  rm -rf "$CASE"
  mkdir -p "$CASE"
  OWNER=$(id -un):$(id -gn)
  CURL_LOG=$CASE/curl.log
  : >"$CURL_LOG"
  export CURL_LOG
}

check() {
  local description=$1
  shift
  if ! "$@"; then
    echo "    FAIL: $description"
    CASE_FAILS=$((CASE_FAILS + 1))
  fi
}

eq() { [ "$1" = "$2" ]; }
not() { ! "$@"; }
curl_calls() { wc -l <"$CURL_LOG" | tr -d ' '; }

# run <function and arguments...>: runs it in a subshell with install-backup.sh
# sourced. Sets OUT (stdout and stderr together) and RC.
run() {
  OUT=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    "$@"
  ) 2>&1)
  RC=$?
}

# run_split <function and arguments...>: like run, but stderr alone goes to ERR.
run_split() {
  ERR=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    "$@"
  ) 2>&1 >/dev/null)
  RC=$?
}

write_file() { printf '%s' "$2" >"$1"; }
no_secrets_in() { ! grep -qE "$KEY_ID|$SECRET|0123456789abcdef|fedcba98765" <<<"$1"; }

# ---- cases --------------------------------------------------------------------

case_endpoint() {
  setup endpoint
  run validate_endpoint "$ENDPOINT"
  check "valid endpoint accepted" eq "$RC" 0
  local bad
  for bad in \
    "http://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com" \
    "https://0123456789abcdef0123456789abcdef.example.com" \
    "https://0123456789ABCDEF0123456789abcdef.r2.cloudflarestorage.com" \
    "https://0123456789abcdef0123456789abcde.r2.cloudflarestorage.com" \
    "$ENDPOINT/" \
    "$ENDPOINT/bucket" \
    "$ENDPOINT
"; do
    run validate_endpoint "$bad"
    check "endpoint rejected: ${bad%%$'\n'*}" test "$RC" -ne 0
  done
}

case_credentials() {
  setup credentials
  local f=$CASE/cred id_line="LITESTREAM_ACCESS_KEY_ID=$KEY_ID" sec_line="LITESTREAM_SECRET_ACCESS_KEY=$SECRET"

  write_file "$f" "$id_line
$sec_line
"
  run read_credentials "$f"
  check "id then secret accepted" eq "$RC" 0
  write_file "$f" "$sec_line
$id_line"
  run read_credentials "$f"
  check "secret then id accepted" eq "$RC" 0

  # Success sets the globals; check from inside the same shell.
  OUT=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    read_credentials "$f"
    printf '%s %s' "$LITESTREAM_ACCESS_KEY_ID" "$LITESTREAM_SECRET_ACCESS_KEY"
  ) 2>&1)
  check "globals are set" eq "$OUT" "$KEY_ID $SECRET"

  local name content
  local -A bad=(
    [missing]="$id_line
"
    [extra]="$id_line
$sec_line
EXTRA=1
"
    [duplicate]="$id_line
$id_line
"
    [upper_id]="LITESTREAM_ACCESS_KEY_ID=0123456789ABCDEF0123456789abcdef
$sec_line
"
    [short_secret]="$id_line
LITESTREAM_SECRET_ACCESS_KEY=${SECRET:0:63}
"
    [long_id]="LITESTREAM_ACCESS_KEY_ID=${KEY_ID}0
$sec_line
"
    [crlf]="$id_line"$'\r'"
$sec_line"$'\r'"
"
    [space]=" $id_line
$sec_line
"
    [empty]=""
    [blank_line]="$id_line

$sec_line
"
  )
  for name in "${!bad[@]}"; do
    content=${bad[$name]}
    write_file "$f" "$content"
    run_split read_credentials "$f"
    check "credentials rejected: $name" test "$RC" -ne 0
    check "credentials error leaks nothing: $name" no_secrets_in "$ERR"
  done

  write_file "$CASE/valid" "$id_line
$sec_line
"
  ln -s "$CASE/valid" "$CASE/link"
  run_split read_credentials "$CASE/link"
  check "symlinked credentials rejected" test "$RC" -ne 0
  check "symlink error leaks nothing" no_secrets_in "$ERR"
  run_split read_credentials "$CASE/missing"
  check "missing credentials file rejected" test "$RC" -ne 0
}

case_write_env() {
  setup write_env
  local dest=$CASE/litestream.env expected
  expected="LITESTREAM_ACCESS_KEY_ID=$KEY_ID
LITESTREAM_SECRET_ACCESS_KEY=$SECRET
LITESTREAM_R2_ENDPOINT=$ENDPOINT"

  OUT=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    LITESTREAM_ACCESS_KEY_ID=$KEY_ID
    LITESTREAM_SECRET_ACCESS_KEY=$SECRET
    LITESTREAM_R2_ENDPOINT=$ENDPOINT
    write_env "$dest" "$OWNER"
    write_env "$dest" "$OWNER"
  ) 2>&1)
  check "first run updates, second is unchanged" eq "$OUT" "$dest: updated
$dest: unchanged"
  check "mode is 600" eq "$(stat -c %a "$dest")" 600
  check "content is exactly the three lines" eq "$(cat "$dest")" "$expected"
  check "no temp files left" eq "$(find "$CASE" -name 'litestream.env.*' | wc -l | tr -d ' ')" 0

  printf 'target' >"$CASE/target"
  ln -s "$CASE/target" "$CASE/linked.env"
  OUT=$( (
    # shellcheck source=deploy/vps/install-backup.sh
    source "$INSTALL_BACKUP"
    LITESTREAM_ACCESS_KEY_ID=$KEY_ID
    LITESTREAM_SECRET_ACCESS_KEY=$SECRET
    LITESTREAM_R2_ENDPOINT=$ENDPOINT
    write_env "$CASE/linked.env" "$OWNER"
  ) 2>&1)
  RC=$?
  check "symlinked destination refused" test "$RC" -ne 0
  check "symlink target untouched" eq "$(cat "$CASE/target")" target
}

case_remove_credentials_file() {
  setup remove_credentials
  write_file "$CASE/cred" "secret stuff"
  run remove_credentials_file "$CASE/cred"
  check "succeeds" eq "$RC" 0
  check "file is gone" test ! -e "$CASE/cred"
  check "reports shredded" eq "$OUT" "$CASE/cred: shredded"
}

case_check_existing_env() {
  setup existing_env
  local f=$CASE/env content
  content="LITESTREAM_ACCESS_KEY_ID=$KEY_ID
LITESTREAM_SECRET_ACCESS_KEY=$SECRET
LITESTREAM_R2_ENDPOINT=$ENDPOINT
"
  write_file "$f" "$content"
  chmod 0600 "$f"
  run_split check_existing_env "$f" "$OWNER"
  check "valid 0600 file accepted" eq "$RC" 0

  chmod 0644 "$f"
  run_split check_existing_env "$f" "$OWNER"
  check "mode 0644 rejected" test "$RC" -ne 0
  check "mode error leaks nothing" no_secrets_in "$ERR"
  check "error hints at --credentials" grep -q -- "--credentials" <<<"$ERR"

  chmod 0600 "$f"
  run_split check_existing_env "$f" nobody:nogroup
  check "wrong owner rejected" test "$RC" -ne 0

  ln -s "$f" "$CASE/link"
  run_split check_existing_env "$CASE/link" "$OWNER"
  check "symlink rejected" test "$RC" -ne 0
  check "symlink error leaks nothing" no_secrets_in "$ERR"

  run_split check_existing_env "$CASE/absent" "$OWNER"
  check "missing file rejected" test "$RC" -ne 0

  write_file "$f" "LITESTREAM_ACCESS_KEY_ID=$KEY_ID
LITESTREAM_SECRET_ACCESS_KEY=$SECRET
"
  chmod 0600 "$f"
  run_split check_existing_env "$f" "$OWNER"
  check "missing endpoint line rejected" test "$RC" -ne 0
  check "content error leaks nothing" no_secrets_in "$ERR"

  write_file "$f" "LITESTREAM_ACCESS_KEY_ID=$KEY_ID
LITESTREAM_SECRET_ACCESS_KEY=$SECRET
LITESTREAM_R2_ENDPOINT=http://example.com
"
  chmod 0600 "$f"
  run_split check_existing_env "$f" "$OWNER"
  check "bad endpoint rejected" test "$RC" -ne 0
  check "endpoint error leaks nothing" no_secrets_in "$ERR"
}

case_install_litestream() {
  setup install_litestream
  make_fixture good file
  local dest=$CASE/litestream
  export CURL_FIXTURE=$FIX_TARBALL

  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$FIX_TARBALL_SHA" "$FIX_BINARY_SHA"
  check "install succeeds" eq "$RC" 0
  check "reports updated" grep -q "$dest: updated" <<<"$OUT"
  check "binary installed" eq "$(sha256sum "$dest" | cut -d' ' -f1)" "$FIX_BINARY_SHA"
  check "binary is 0755" eq "$(stat -c %a "$dest")" 755
  check "curl called once" eq "$(curl_calls)" 1

  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$FIX_TARBALL_SHA" "$FIX_BINARY_SHA"
  check "second call succeeds" eq "$RC" 0
  check "second call reports unchanged" eq "$OUT" "$dest: unchanged"
  check "no new curl call" eq "$(curl_calls)" 1
}

case_install_litestream_bad_tarball_sha() {
  setup bad_tarball_sha
  make_fixture good file
  local dest=$CASE/litestream wrong=0000000000000000000000000000000000000000000000000000000000000000
  export CURL_FIXTURE=$FIX_TARBALL
  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$wrong" "$FIX_BINARY_SHA"
  check "tarball mismatch dies" test "$RC" -ne 0
  check "dest absent" test ! -e "$dest"

  printf 'old' >"$dest"
  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$wrong" "$FIX_BINARY_SHA"
  check "tarball mismatch dies over an existing file" test "$RC" -ne 0
  check "existing dest untouched" eq "$(cat "$dest")" old
}

case_install_litestream_bad_binary_sha() {
  setup bad_binary_sha
  make_fixture good file
  local dest=$CASE/litestream wrong=0000000000000000000000000000000000000000000000000000000000000000
  export CURL_FIXTURE=$FIX_TARBALL
  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$FIX_TARBALL_SHA" "$wrong"
  check "binary mismatch dies" test "$RC" -ne 0
  check "dest absent" test ! -e "$dest"
}

case_install_litestream_symlink_member() {
  setup symlink_member
  make_fixture linked symlink
  local dest=$CASE/litestream
  export CURL_FIXTURE=$FIX_TARBALL
  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$FIX_TARBALL_SHA" "$FIX_BINARY_SHA"
  check "symlink member dies" test "$RC" -ne 0
  check "dest absent" test ! -e "$dest"
}

case_install_litestream_symlink_dest() {
  setup symlink_dest
  make_fixture good file
  local dest=$CASE/litestream
  export CURL_FIXTURE=$FIX_TARBALL
  printf 'target' >"$CASE/target"
  ln -s "$CASE/target" "$dest"
  run install_litestream "$dest" "$OWNER" https://example.invalid/x.tar.gz "$FIX_TARBALL_SHA" "$FIX_BINARY_SHA"
  check "symlinked destination refused" test "$RC" -ne 0
  check "symlink target untouched" eq "$(cat "$CASE/target")" target
}

case_shipped_files() {
  setup shipped
  local yml=$HERE/litestream.yml svc=$HERE/litestream.service script=$INSTALL_BACKUP
  check "yml has no access-key-id" not grep -qi "access-key-id" "$yml"
  check "yml has no secret-access-key" not grep -qi "secret-access-key" "$yml"
  check "yml retention" grep -qF "retention: 720h" "$yml"
  check "yml interval" grep -qF "interval: 24h" "$yml"
  check "yml db path" grep -qF "path: /var/lib/emotiona/data/accounts.sqlite3" "$yml"
  check "yml bucket" grep -qF "bucket: emotiona-backups" "$yml"
  # shellcheck disable=SC2016 # the literal ${VAR} is what the file must hold
  check "yml endpoint" grep -qF 'endpoint: ${LITESTREAM_R2_ENDPOINT}' "$yml"

  check "unit user" grep -qx "User=emotiona" "$svc"
  check "unit env file" grep -qx "EnvironmentFile=/etc/emotiona/litestream.env" "$svc"
  check "unit write path" grep -qx "ReadWritePaths=/var/lib/emotiona/data" "$svc"
  check "unit exec" grep -qE "^ExecStart=/usr/local/bin/litestream .*/etc/emotiona/litestream.yml" "$svc"

  local hex_re='^[0-9a-f]{64}$' tar_sha bin_sha version url
  tar_sha=$(sed -n 's/^LITESTREAM_TARBALL_SHA256=//p' "$script")
  bin_sha=$(sed -n 's/^LITESTREAM_BINARY_SHA256=//p' "$script")
  version=$(sed -n 's/^LITESTREAM_VERSION=//p' "$script")
  url=$(sed -n 's/^LITESTREAM_URL=//p' "$script")
  check "tarball sha is 64 hex" grep -qE "$hex_re" <<<"$tar_sha"
  check "binary sha is 64 hex" grep -qE "$hex_re" <<<"$bin_sha"
  check "version is set" test -n "$version"
  check "url contains the version" grep -qF "v$version/litestream-$version-" <<<"$url"
}

case_main_arguments() {
  setup main_arguments
  run main --credentials "$CASE/x"
  check "--credentials alone fails" test "$RC" -ne 0
  run main --endpoint "$ENDPOINT"
  check "--endpoint alone fails" test "$RC" -ne 0
  run main --bogus
  check "unknown flag exits 2" eq "$RC" 2
  check "unknown flag prints usage" grep -q "usage" <<<"$OUT"
  run main stray
  check "stray argument exits 2" eq "$RC" 2
}

# ---- run ----------------------------------------------------------------------

CASES=(
  case_endpoint
  case_credentials
  case_write_env
  case_remove_credentials_file
  case_check_existing_env
  case_install_litestream
  case_install_litestream_bad_tarball_sha
  case_install_litestream_bad_binary_sha
  case_install_litestream_symlink_member
  case_install_litestream_symlink_dest
  case_shipped_files
  case_main_arguments
)

for name in "${CASES[@]}"; do
  CASE_FAILS=0
  "$name"
  if [ "$CASE_FAILS" -eq 0 ]; then
    echo "PASS $name"
  else
    echo "FAIL $name ($CASE_FAILS checks)"
    FAILED_CASES=$((FAILED_CASES + 1))
  fi
done

if [ "$FAILED_CASES" -ne 0 ]; then
  echo "$FAILED_CASES of ${#CASES[@]} cases failed"
  exit 1
fi
echo "all ${#CASES[@]} cases passed"
