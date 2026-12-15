#!/usr/bin/env bash
# Build the Linux release archive.
# Usage: package.sh <binary> <web-dir> <sha> <output.tar.gz>
set -euo pipefail

if [[ $# -ne 4 ]]; then
  echo "usage: $0 <binary> <web-dir> <sha> <output.tar.gz>" >&2
  exit 2
fi
binary="$1"
web_dir="$2"
sha="$3"
output="$4"

die() {
  echo "package.sh: $*" >&2
  exit 1
}

[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "sha must be 40 lowercase hex characters, got '$sha'"
[[ -f "$binary" && ! -L "$binary" && -x "$binary" ]] || die "binary is not an executable regular file: $binary"
[[ -d "$web_dir" && ! -L "$web_dir" ]] || die "web dir is not a directory: $web_dir"
[[ -f "$web_dir/index.html" ]] || die "web dir has no index.html: $web_dir"
if [[ -n "$(find "$web_dir" -type l -print -quit)" ]]; then
  die "web dir contains symlinks: $(find "$web_dir" -type l -print -quit)"
fi

case "$output" in
  /*) ;;
  *) output="$PWD/$output" ;;
esac
mkdir -p "$(dirname "$output")"

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

mkdir -p "$stage/bin" "$stage/web"
cp "$binary" "$stage/bin/emotiona-api"
cp -R "$web_dir/." "$stage/web/"
printf '%s\n' "$sha" >"$stage/release.txt"

find "$stage" -type d -exec chmod 0750 {} +
find "$stage" -type f -exec chmod 0640 {} +
chmod 0750 "$stage/bin/emotiona-api"

tar --sort=name --owner=0 --group=0 --numeric-owner \
  --mode='u+rwX,g+rX,o-rwx' \
  -czf "$output" -C "$stage" bin release.txt web

echo "Archive: $output"
tar -tvzf "$output"
