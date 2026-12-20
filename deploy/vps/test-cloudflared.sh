#!/usr/bin/env bash
set -euo pipefail
config="$(dirname "$0")/cloudflared.yml"
awk '
  /^[[:space:]]*- hostname:/ { host=$3; next }
  /^[[:space:]]*service:/ {
    if (host != "") { routes[host]=$2; host="" }
  }
  /^[[:space:]]*- service:/ { last=$3; catchalls++ }
  END {
    if (routes["emotiona.app"] != "http://127.0.0.1:8080" ||
        routes["www.emotiona.app"] != "http://127.0.0.1:8080" ||
        routes["dev.emotiona.app"] != "http://127.0.0.1:8090" ||
        routes["folkstead.app"] != "http://127.0.0.1:3082" ||
        routes["www.folkstead.app"] != "http://127.0.0.1:3082" ||
        length(routes) != 5 || catchalls != 1 || last != "http_status:404") exit 1
  }
' "$config"
# The catch-all must be the final non-comment line.
[[ $(sed '/^[[:space:]]*#/d; /^[[:space:]]*$/d' "$config" | tail -n 1) == '  - service: http_status:404' ]]
! grep -Eq 'localhost|android[.]folkstead[.]app' "$config"
