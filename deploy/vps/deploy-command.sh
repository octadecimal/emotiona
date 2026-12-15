#!/usr/bin/env bash
# SSH forced command for the emotiona-deploy user.
#
# Installed as /usr/local/lib/emotiona/deploy-command. sshd runs it for every
# connection of that key and puts the client's requested command in
# SSH_ORIGINAL_COMMAND. Only one form is accepted:
#
#   activate <40 lowercase hex>-<1 to 20 digits>
#
# The release archive arrives on stdin and goes straight to the activation
# script through sudo. There is deliberately no environment override: the
# command, the sudo path and the script path are fixed.
set -euo pipefail

command_line=${SSH_ORIGINAL_COMMAND-}
accepted='^activate [0-9a-f]{40}-[0-9]{1,20}$'

if [[ $command_line =~ $accepted ]]; then
  id=${command_line#activate }
  exec sudo -n /usr/local/lib/emotiona/activate-release "$id"
fi

echo 'refused: only "activate <sha>-<artifact id>" is allowed' >&2
exit 126
