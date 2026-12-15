#!/usr/bin/env bash
# Build the Linux release with the toolchains pinned by CI and the repository.
set -euo pipefail

cd "${1:?usage: build.sh <source-dir>}"
root="$(pwd -P)"
cargo_home="${CARGO_HOME:-$HOME/.cargo}"
export CARGO_TARGET_DIR="$root/target" CARGO_INCREMENTAL=0
export SOURCE_DATE_EPOCH=0 TZ=UTC LC_ALL=C

# Rust diagnostics and the bundled SQLite compilation can include source paths.
# The lockfiles and toolchain pins apply in each independent source directory.
export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$root=/emotiona"$'\x1f'"--remap-path-prefix=$cargo_home=/cargo"
export CC=gcc-13 AR=gcc-ar-13
export CC_SHELL_ESCAPED_FLAGS=1
export CFLAGS="-ffile-prefix-map=\"$root\"=/emotiona -ffile-prefix-map=\"$cargo_home\"=/cargo"

cargo build --release --locked -p emotiona-api
NX_DAEMON=false corepack pnpm nx run studio:build --skip-nx-cache
