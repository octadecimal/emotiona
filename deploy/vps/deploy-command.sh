#!/usr/bin/env bash
# SSH forced command for the emotiona-deploy user.
#
# Installed as /usr/local/lib/emotiona/deploy-command. sshd runs it for every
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

command_line=${SSH_ORIGINAL_COMMAND-}
id_re='[0-9a-f]{40}-[0-9]{1,20}'
order_re='[1-9][0-9]{0,17}'

if [[ $command_line =~ ^activate\ ($id_re)\ order=($order_re)$ ]]; then
  exec sudo -n /usr/local/lib/emotiona/activate-release "${BASH_REMATCH[1]}" "order=${BASH_REMATCH[2]}"
elif [[ $command_line =~ ^activate\ ($id_re)\ order=($order_re)\ force$ ]]; then
  exec sudo -n /usr/local/lib/emotiona/activate-release "${BASH_REMATCH[1]}" "order=${BASH_REMATCH[2]}" force
elif [[ $command_line =~ ^activate\ ($id_re)\ force$ ]]; then
  exec sudo -n /usr/local/lib/emotiona/activate-release "${BASH_REMATCH[1]}" force
fi

echo 'refused: only "activate <sha>-<artifact id> (order=<n> [force] | force)" is allowed' >&2
exit 126
