#!/usr/bin/env bash
set -euo pipefail

corepack pnpm exec playwright install-deps chromium

install_browser() {
  timeout --kill-after=5s 90s corepack pnpm exec playwright install "$@"
}

if ! install_browser "$@"; then
  echo "Playwright browser installation failed. Retrying once."
  install_browser "$@"
fi
