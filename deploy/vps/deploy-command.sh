#!/usr/bin/env bash
# SSH forced command for the emotiona-deploy and emotiona-dev-deploy users.
#
# Installed beside activate-release in the instance's directory. sshd runs it for every
# connection of that key and puts the client's requested command in
# SSH_ORIGINAL_COMMAND. Only three forms are accepted:
#
#   activate <40 lowercase hex>-<1 to 20 digits> order=<1 to 18 digits>
#   activate <40 lowercase hex>-<1 to 20 digits> order=<1 to 18 digits> force
#   activate <40 lowercase hex>-<1 to 20 digits> force
#
# The release archive arrives on stdin and goes straight to the activation
# script through sudo. There is deliberately no environment override: the
# command, the sudo path and the script path are fixed.
set -euo pipefail

helper_dir=$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")
case "$helper_dir" in
  /usr/local/lib/emotiona | /usr/local/lib/emotiona-dev) ;;
  *)
    (trap '' PIPE; printf 'deploy-command: unsupported installation directory: %s\n' "$helper_dir" >&2) || true
    exit 64
    ;;
esac

command_line=${SSH_ORIGINAL_COMMAND-}
id_re='[0-9a-f]{40}-[0-9]{1,20}'
order_re='[1-9][0-9]{0,17}'

if [[ $command_line =~ ^activate\ ($id_re)\ order=($order_re)$ ]]; then
  exec sudo -n "$helper_dir/activate-release" "${BASH_REMATCH[1]}" "order=${BASH_REMATCH[2]}"
elif [[ $command_line =~ ^activate\ ($id_re)\ order=($order_re)\ force$ ]]; then
  exec sudo -n "$helper_dir/activate-release" "${BASH_REMATCH[1]}" "order=${BASH_REMATCH[2]}" force
elif [[ $command_line =~ ^activate\ ($id_re)\ force$ ]]; then
  exec sudo -n "$helper_dir/activate-release" "${BASH_REMATCH[1]}" force
fi

echo 'refused: only "activate <sha>-<artifact id> (order=<n> [force] | force)" is allowed' >&2
exit 126
