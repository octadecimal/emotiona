#!/usr/bin/env bash
# Build the Linux release with the toolchains pinned by CI and the repository.
set -euo pipefail

usage() {
  echo "usage: build.sh [--studio-only] <source-dir>" >&2
  exit 2
}

studio_only=false
if [[ $# -gt 0 && "$1" == "--studio-only" ]]; then
  studio_only=true
  shift
fi

if [[ $# -ne 1 || -z "$1" || "$1" == -* ]]; then
  usage
fi

cd "$1"
export SOURCE_DATE_EPOCH=0 TZ=UTC LC_ALL=C

if [[ "$studio_only" != true ]]; then
  root="$(pwd -P)"
  cargo_home="${CARGO_HOME:-$HOME/.cargo}"
  export CARGO_TARGET_DIR="$root/target" CARGO_INCREMENTAL=0

  # Rust diagnostics and the bundled SQLite compilation can include source paths.
  # The lockfiles and toolchain pins apply in each independent source directory.
  export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$root=/emotiona"$'\x1f'"--remap-path-prefix=$cargo_home=/cargo"
  export CC=gcc-13 AR=gcc-ar-13
  export CC_SHELL_ESCAPED_FLAGS=1
  export CFLAGS="-ffile-prefix-map=\"$root\"=/emotiona -ffile-prefix-map=\"$cargo_home\"=/cargo"

  cargo build --release --locked -p emotiona-api
fi

NX_DAEMON=false corepack pnpm nx run emotiona-studio:build --skip-nx-cache
