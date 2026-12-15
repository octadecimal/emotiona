#!/usr/bin/env bash
# Install or refresh continuous backup of the accounts database to Cloudflare R2
# with Litestream.
#
# Run as root from a copy of deploy/vps/, after install.sh:
#   sudo ./install-backup.sh [--credentials <file> --endpoint <url>]
#
# The credentials file holds exactly two lines, in either order:
#   LITESTREAM_ACCESS_KEY_ID=<32 lowercase hex>
#   LITESTREAM_SECRET_ACCESS_KEY=<64 lowercase hex>
# The endpoint is https://<32 hex>.r2.cloudflarestorage.com. Both are written to
# /etc/emotiona/litestream.env (0600) and the credentials file is shredded after
# a successful install. Without them, the existing env file is checked and kept.
# Safe to run again: every item prints "unchanged" or "updated".
#
# The helpers live at top level so the test harness can source this file;
# the installation itself runs only when the script is executed.
set -euo pipefail
umask 022

here=$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")
# shellcheck source=deploy/vps/install.sh
source "$here/install.sh"

die() {
  printf 'install-backup.sh: %s\n' "$*" >&2
  exit 1
}

# shellcheck disable=SC2034 # documents the pinned version; the URL embeds it
LITESTREAM_VERSION=0.5.20
LITESTREAM_URL=https://github.com/benbjohnson/litestream/releases/download/v0.5.20/litestream-0.5.20-linux-x86_64.tar.gz
LITESTREAM_TARBALL_SHA256=4e1688865b0b3e064de9ca3c6b4145389c4835b05c416e584f034b9c3bf424f6
LITESTREAM_BINARY_SHA256=0ca229bea9eded73f715375a2785041e4a5d588860a12c44dd5a0901bcfe5e8c

ENDPOINT_RE='^https://[0-9a-f]{32}\.r2\.cloudflarestorage\.com$'
KEY_ID_RE='^LITESTREAM_ACCESS_KEY_ID=([0-9a-f]{32})$'
SECRET_RE='^LITESTREAM_SECRET_ACCESS_KEY=([0-9a-f]{64})$'
ENDPOINT_LINE_RE='^LITESTREAM_R2_ENDPOINT=(.*)$'
CREDENTIALS_RULE="credentials file must hold LITESTREAM_ACCESS_KEY_ID=<32 hex> and LITESTREAM_SECRET_ACCESS_KEY=<64 hex>"

# Global, not local: the EXIT trap runs after the function returns.
work_dir=""

usage() {
  echo "usage: install-backup.sh [--credentials <file> --endpoint <url>]" >&2
}

validate_endpoint() {
  [[ $1 =~ $ENDPOINT_RE ]] || die "endpoint must look like https://<32 hex>.r2.cloudflarestorage.com"
}

# read_credentials <file>
# Sets LITESTREAM_ACCESS_KEY_ID and LITESTREAM_SECRET_ACCESS_KEY. Error messages
# name the rule that failed and never include a value.
read_credentials() {
  local file=$1 line
  local -a lines
  local key_id="" secret="" key_ids=0 secrets=0
  if [ -L "$file" ] || [ ! -f "$file" ]; then
    die "credentials file must be a regular file, not a symlink: $file"
  fi
  mapfile -t lines <"$file"
  [ "${#lines[@]}" -eq 2 ] || die "$CREDENTIALS_RULE"
  for line in "${lines[@]}"; do
    if [[ $line =~ $KEY_ID_RE ]]; then
      key_id=${BASH_REMATCH[1]}
      key_ids=$((key_ids + 1))
    elif [[ $line =~ $SECRET_RE ]]; then
      secret=${BASH_REMATCH[1]}
      secrets=$((secrets + 1))
    else
      die "$CREDENTIALS_RULE"
    fi
  done
  { [ "$key_ids" -eq 1 ] && [ "$secrets" -eq 1 ]; } || die "$CREDENTIALS_RULE"
  LITESTREAM_ACCESS_KEY_ID=$key_id
  LITESTREAM_SECRET_ACCESS_KEY=$secret
}

# write_env <dest> <owner>
# Renders the three lines from the globals LITESTREAM_ACCESS_KEY_ID,
# LITESTREAM_SECRET_ACCESS_KEY and LITESTREAM_R2_ENDPOINT.
write_env() {
  local dest=$1 owner=$2 tmp
  tmp=$(umask 077 && mktemp)
  printf 'LITESTREAM_ACCESS_KEY_ID=%s\nLITESTREAM_SECRET_ACCESS_KEY=%s\nLITESTREAM_R2_ENDPOINT=%s\n' \
    "$LITESTREAM_ACCESS_KEY_ID" "$LITESTREAM_SECRET_ACCESS_KEY" "$LITESTREAM_R2_ENDPOINT" >"$tmp"
  install_file "$tmp" "$dest" 0600 "$owner" || {
    rm -f "$tmp"
    return 1
  }
  rm -f "$tmp"
}

# check_existing_env <file> <owner>
check_existing_env() {
  local file=$1 owner=$2 line hint
  local -a lines
  local key_ids=0 secrets=0 endpoints=0
  hint="pass --credentials and --endpoint to create it"
  if [ -L "$file" ] || [ ! -f "$file" ]; then
    die "$file must be a regular file, not a symlink; $hint"
  fi
  if [ "$(mode_of "$(stat -c %a "$file")")" -ne "$(mode_of 0600)" ] ||
    [ "$(stat -c %U:%G "$file")" != "$owner" ]; then
    die "$file must be mode 0600 and owned by $owner; $hint"
  fi
  mapfile -t lines <"$file"
  [ "${#lines[@]}" -eq 3 ] || die "$file must hold exactly the three litestream lines; $hint"
  for line in "${lines[@]}"; do
    if [[ $line =~ $KEY_ID_RE ]]; then
      key_ids=$((key_ids + 1))
    elif [[ $line =~ $SECRET_RE ]]; then
      secrets=$((secrets + 1))
    elif [[ $line =~ $ENDPOINT_LINE_RE ]] && [[ ${BASH_REMATCH[1]} =~ $ENDPOINT_RE ]]; then
      endpoints=$((endpoints + 1))
    else
      die "$file must hold exactly the three litestream lines; $hint"
    fi
  done
  { [ "$key_ids" -eq 1 ] && [ "$secrets" -eq 1 ] && [ "$endpoints" -eq 1 ]; } ||
    die "$file must hold exactly the three litestream lines; $hint"
}

remove_credentials_file() {
  local file=$1
  shred -u "$file"
  [ ! -e "$file" ] || die "could not remove $file"
  printf '%s: shredded\n' "$file"
}

# install_litestream <dest> <owner> <url> <tarball sha256> <binary sha256>
# Sets CHANGED like install_file. Downloads nothing when dest already matches.
install_litestream() {
  local dest=$1 owner=$2 url=$3 tarball_sha=$4 binary_sha=$5 bin
  if [ -L "$dest" ]; then
    die "$dest is a symlink; refusing to replace it"
  fi
  if [ -f "$dest" ] && [ "$(sha256sum "$dest" | cut -d' ' -f1)" = "$binary_sha" ]; then
    CHANGED=0
    printf '%s: unchanged\n' "$dest"
    return 0
  fi
  work_dir=$(mktemp -d)
  trap 'rm -rf "$work_dir"' EXIT
  curl -fsSL --proto '=https' --tlsv1.2 -o "$work_dir/litestream.tar.gz" "$url" ||
    die "download failed: $url"
  [ "$(sha256sum "$work_dir/litestream.tar.gz" | cut -d' ' -f1)" = "$tarball_sha" ] ||
    die "downloaded tarball does not match the pinned sha256"
  mkdir "$work_dir/extract"
  tar -xzf "$work_dir/litestream.tar.gz" --no-same-owner -C "$work_dir/extract" litestream ||
    die "could not extract litestream from the tarball"
  bin=$work_dir/extract/litestream
  { [ -f "$bin" ] && [ ! -L "$bin" ]; } || die "the litestream member is not a regular file"
  [ "$(sha256sum "$bin" | cut -d' ' -f1)" = "$binary_sha" ] ||
    die "the litestream binary does not match the pinned sha256"
  install_file "$bin" "$dest" 0755 "$owner"
}

main() {
  local credentials="" endpoint="" any_changed=0

  while [ "$#" -gt 0 ]; do
    case "$1" in
      --credentials)
        [ "$#" -ge 2 ] || {
          usage
          exit 2
        }
        credentials=$2
        shift 2
        ;;
      --endpoint)
        [ "$#" -ge 2 ] || {
          usage
          exit 2
        }
        endpoint=$2
        shift 2
        ;;
      *)
        usage
        exit 2
        ;;
    esac
  done
  if { [ -n "$credentials" ] && [ -z "$endpoint" ]; } || { [ -z "$credentials" ] && [ -n "$endpoint" ]; }; then
    die "--credentials and --endpoint must be given together"
  fi

  [ "$(id -u)" -eq 0 ] || die "run as root"
  [ "$(uname -m)" = "x86_64" ] || die "this installer pins the x86_64 Litestream build"
  getent passwd emotiona >/dev/null || die "user emotiona is missing; run install.sh first"
  [ -d /var/lib/emotiona/data ] || die "/var/lib/emotiona/data is missing; run install.sh first"
  for f in litestream.yml litestream.service; do
    [ -f "$here/$f" ] || die "missing $here/$f"
  done

  ensure_dir /etc/emotiona 0755 root:root

  # ---- credentials ----------------------------------------------------------

  if [ -n "$credentials" ]; then
    validate_endpoint "$endpoint"
    read_credentials "$credentials"
    LITESTREAM_R2_ENDPOINT=$endpoint
    write_env /etc/emotiona/litestream.env root:root
    [ "$CHANGED" -eq 1 ] && any_changed=1
  else
    check_existing_env /etc/emotiona/litestream.env root:root
    echo "/etc/emotiona/litestream.env: unchanged"
  fi

  # ---- binary, config and unit ----------------------------------------------

  install_litestream /usr/local/bin/litestream root:root \
    "$LITESTREAM_URL" "$LITESTREAM_TARBALL_SHA256" "$LITESTREAM_BINARY_SHA256"
  [ "$CHANGED" -eq 1 ] && any_changed=1

  install_file "$here/litestream.yml" /etc/emotiona/litestream.yml 0644 root:root
  [ "$CHANGED" -eq 1 ] && any_changed=1

  install_file "$here/litestream.service" /etc/systemd/system/litestream.service 0644 root:root
  if [ "$CHANGED" -eq 1 ]; then
    any_changed=1
    systemctl daemon-reload
  fi

  # ---- service ----------------------------------------------------------------

  if [ "$(systemctl is-enabled litestream.service 2>/dev/null || true)" = "enabled" ]; then
    echo "litestream.service enable: unchanged"
  else
    systemctl enable litestream.service >/dev/null 2>&1
    echo "litestream.service enable: updated"
  fi

  if [ "$any_changed" -eq 1 ]; then
    systemctl restart litestream.service
    echo "litestream.service: restarted"
  elif ! systemctl is-active --quiet litestream.service; then
    systemctl start litestream.service
    echo "litestream.service: started"
  else
    echo "litestream.service: unchanged"
  fi

  # Only after everything above succeeded, so a failed run can be repeated.
  if [ -n "$credentials" ]; then
    remove_credentials_file "$credentials"
  fi

  echo "done"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
