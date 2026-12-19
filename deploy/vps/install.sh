#!/usr/bin/env bash
# Install or refresh the Emotiona deploy setup on the VPS.
#
# Run as root from a copy of deploy/vps/:
#   sudo ./install.sh <deploy-public-key-file>
#
# The key file holds exactly one line: ssh-ed25519 <base64> [comment].
# Safe to run again: every item prints "unchanged" or "updated".
#
# The helpers live at top level so the test harness can source this file;
# the installation itself runs only when the script is executed.
set -euo pipefail
umask 022

die() {
  printf 'install.sh: %s\n' "$*" >&2
  exit 1
}

CHANGED=0

mode_of() { printf '%d' "$((8#$1))"; }

# The files whose hashes the manifest holds, in this order. deploy.sh in CI
# computes the same manifest from the checkout.
MANIFEST_FILES=(activate-release.sh deploy-command.sh emotiona.service install.sh)

# write_manifest <source dir> <output file>: the sha256sum lines of MANIFEST_FILES.
write_manifest() {
  local sums
  sums=$(cd "$1" && sha256sum "${MANIFEST_FILES[@]}") || die "cannot hash the files in $1"
  printf '%s\n' "$sums" >"$2" || die "cannot write $2"
}

# ensure_dir <path> <mode> <owner:group>
# Refuses symlinks: the service user owns some parents and must not be able to
# redirect a root chown or chmod.
ensure_dir() {
  local path=$1 mode=$2 owner=$3
  if [ -L "$path" ]; then
    die "$path is a symlink; refusing to follow it"
  fi
  if [ -d "$path" ] &&
    [ "$(mode_of "$(stat -c %a "$path")")" -eq "$(mode_of "$mode")" ] &&
    [ "$(stat -c %U:%G "$path")" = "$owner" ]; then
    printf '%s: unchanged\n' "$path"
    return 0
  fi
  # Every mutating command is checked by hand: set -e is off when a caller runs
  # this in an if, || or && context.
  if [ ! -d "$path" ]; then
    mkdir "$path" || die "cannot create $path"
  fi
  chown -h "$owner" "$path" || die "cannot chown $path to $owner"
  chmod "$mode" "$path" || die "cannot chmod $path to $mode"
  printf '%s: updated\n' "$path"
}

# check_dest <path>: the path must be absent or a regular file. A symlink, a
# directory, a fifo or a device is refused, so nothing reads from or replaces it.
check_dest() {
  if [ -L "$1" ]; then
    die "$1 is a symlink; refusing to replace it"
  fi
  if [ -e "$1" ] && [ ! -f "$1" ]; then
    die "$1 exists but is not a regular file; refusing to replace it"
  fi
}

# install_file <source file> <dest> <mode> <owner:group>
# Sets CHANGED=1 when it replaced the destination, 0 when it left it alone.
install_file() {
  local src=$1 dest=$2 mode=$3 owner=$4 tmp
  check_dest "$dest"
  if [ -f "$dest" ] && cmp -s "$src" "$dest" &&
    [ "$(mode_of "$(stat -c %a "$dest")")" -eq "$(mode_of "$mode")" ] &&
    [ "$(stat -c %U:%G "$dest")" = "$owner" ]; then
    CHANGED=0
    printf '%s: unchanged\n' "$dest"
    return 0
  fi
  # Every mutating command is checked by hand: set -e is off when a caller runs
  # this in an if, || or && context. A failed step removes the temporary file.
  tmp=$(mktemp "$dest.XXXXXX") || die "cannot create a temporary file for $dest"
  cat "$src" >"$tmp" || { rm -f "$tmp"; die "cannot copy $src to $dest"; }
  chown "$owner" "$tmp" || { rm -f "$tmp"; die "cannot chown $dest to $owner"; }
  chmod "$mode" "$tmp" || { rm -f "$tmp"; die "cannot chmod $dest to $mode"; }
  mv -fT "$tmp" "$dest" || { rm -f "$tmp"; die "cannot replace $dest"; }
  CHANGED=1
  printf '%s: updated\n' "$dest"
}

ensure_shared_swap() {
  local work=$1 swapfile='/swapfile' fstab=/etc/fstab
  local config=/etc/sysctl.d/90-shared-server-swap.conf active size entry tmp current

  active=$(swapon --show --noheadings --raw --output NAME,TYPE) || die "cannot inspect active swap"
  if [ -n "$active" ] && [ "$active" != "$swapfile file" ]; then
    die "unsupported active swap; expected only $swapfile, found: $active"
  fi
  check_dest "$swapfile"
  check_dest "$fstab"
  check_dest "$config"
  entry=$(awk -v path="$swapfile" '
    /^[[:space:]]*#/ { next }
    $3 == "swap" || $1 == path {
      if ($1 != path || $3 != "swap" || ++count > 1 || $4 ~ /(^|,)noauto(,|$)/) {
        exit 1
      }
      print "present"
    }
  ' "$fstab") || die "cannot use $fstab; inspect its existing swap entries"

  if [ -n "$active" ]; then
    # The kernel's usable swap count excludes the header page. Check the file
    # size so a newly created 2 GiB swapfile meets the same check on rerun.
    size=$(stat -c %s "$swapfile") || die "cannot measure active $swapfile"
    [ "$size" -ge 2147483648 ] || die "active $swapfile is smaller than 2 GiB"
    printf '%s: unchanged\n' "$swapfile"
    printf '%s enable: unchanged\n' "$swapfile"
  else
    if [ -e "$swapfile" ] || [ -n "$entry" ]; then
      die "inactive swap setup for $swapfile; inspect the file and $fstab before retrying"
    fi
    tmp=$(mktemp "$swapfile.XXXXXX") || die "cannot create a temporary swapfile"
    if ! chmod 0600 "$tmp" || ! fallocate -l 2147483648 "$tmp" || ! mkswap "$tmp" >/dev/null ||
      ! ln -T "$tmp" "$swapfile"; then
      rm -f "$tmp"
      die "cannot create 2 GiB swap at $swapfile"
    fi
    rm -f "$tmp" || die "cannot remove temporary swapfile link $tmp"
    printf '%s: updated\n' "$swapfile"
    swapon "$swapfile" || die "cannot enable $swapfile"
    printf '%s enable: updated\n' "$swapfile"
  fi

  if [ -n "$entry" ]; then
    printf '%s swap entry: unchanged\n' "$fstab"
  else
    printf '\n%s none swap sw 0 0\n' "$swapfile" >>"$fstab" || die "cannot add $swapfile to $fstab"
    printf '%s swap entry: updated\n' "$fstab"
  fi

  printf 'vm.swappiness=10\n' >"$work/swappiness" || die "cannot write swappiness settings"
  install_file "$work/swappiness" "$config" 0644 root:root
  current=$(sysctl -n vm.swappiness) || die "cannot read vm.swappiness"
  if [ "$CHANGED" -eq 0 ] && [ "$current" = 10 ]; then
    echo "vm.swappiness: unchanged"
  else
    sysctl -p "$config" >/dev/null || die "cannot apply $config"
    echo "vm.swappiness: updated"
  fi
}

main() {
  local here key_file key_line key_re f sshd_conf sshd_backup
  local -a key_lines

  [ "$(id -u)" -eq 0 ] || die "run as root"
  [ "$#" -eq 1 ] || die "usage: install.sh <deploy-public-key-file>"

  here=$(dirname "$(readlink -f "$0")")
  key_file=$1

  for f in activate-release.sh deploy-command.sh emotiona.service; do
    [ -f "$here/$f" ] || die "missing $here/$f"
  done

  # ---- deploy key -----------------------------------------------------------

  [ -f "$key_file" ] || die "key file not found: $key_file"
  mapfile -t key_lines <"$key_file" || die "cannot read $key_file"
  [ "${#key_lines[@]}" -eq 1 ] || die "key file must hold exactly one line"
  key_line=${key_lines[0]}
  key_re='^ssh-ed25519 [A-Za-z0-9+/]+={0,2}( [^[:cntrl:]]*)?$'
  [[ $key_line =~ $key_re ]] || die "key file must hold one plain 'ssh-ed25519 <base64> [comment]' line"
  ssh-keygen -lf "$key_file" >/dev/null || die "ssh-keygen rejects the key"

  # Global, not local: the EXIT trap runs after main returns.
  tmp_dir=$(mktemp -d) || die "cannot create a temporary directory"
  trap 'rm -rf "$tmp_dir"' EXIT

  ensure_shared_swap "$tmp_dir"

  # ---- users and directories ------------------------------------------------

  if getent passwd emotiona >/dev/null; then
    echo "user emotiona: unchanged"
  else
    useradd --system --create-home --home-dir /var/lib/emotiona --shell /usr/sbin/nologin emotiona ||
      die "cannot create the emotiona user"
    echo "user emotiona: updated"
  fi

  if getent passwd emotiona-deploy >/dev/null; then
    echo "user emotiona-deploy: unchanged"
  else
    # No password, but a real shell: sshd runs the forced command through it.
    useradd --system --home-dir /var/lib/emotiona-deploy --shell /bin/sh emotiona-deploy ||
      die "cannot create the emotiona-deploy user"
    echo "user emotiona-deploy: updated"
  fi

  ensure_dir /var/lib/emotiona 0750 emotiona:emotiona
  ensure_dir /var/lib/emotiona/data 0750 emotiona:emotiona
  ensure_dir /opt/emotiona 0755 root:root
  ensure_dir /opt/emotiona/releases 0750 root:emotiona

  # ---- deploy user's forced-command key -------------------------------------
  # Everything here is root-owned so the deploy user cannot change its own
  # forced command.

  ensure_dir /var/lib/emotiona-deploy 0755 root:root
  ensure_dir /var/lib/emotiona-deploy/.ssh 0755 root:root
  printf 'restrict,command="/usr/local/lib/emotiona/deploy-command" %s\n' "$key_line" >"$tmp_dir/authorized_keys" ||
    die "cannot write the authorized_keys file"
  install_file "$tmp_dir/authorized_keys" /var/lib/emotiona-deploy/.ssh/authorized_keys 0644 root:root

  # ---- scripts ----------------------------------------------------------------

  ensure_dir /usr/local/lib/emotiona 0755 root:root
  install_file "$here/activate-release.sh" /usr/local/lib/emotiona/activate-release 0755 root:root
  install_file "$here/deploy-command.sh" /usr/local/lib/emotiona/deploy-command 0755 root:root

  # ---- sshd drop-in -----------------------------------------------------------

  cat >"$tmp_dir/sshd.conf" <<'EOF' || die "cannot write the sshd drop-in"
Match User emotiona-deploy
    AuthenticationMethods publickey
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    ForceCommand /usr/local/lib/emotiona/deploy-command
    PermitTTY no
    AllowTcpForwarding no
    AllowStreamLocalForwarding no
    AllowAgentForwarding no
    X11Forwarding no
    PermitTunnel no
    PermitUserRC no
EOF

  sshd_conf=/etc/ssh/sshd_config.d/20-emotiona-deploy.conf
  mkdir -p /etc/ssh/sshd_config.d || die "cannot create /etc/ssh/sshd_config.d"
  sshd_backup=""
  # Before the backup copy: cp must never read a fifo or follow a symlink.
  check_dest "$sshd_conf"
  if [ -e "$sshd_conf" ]; then
    sshd_backup=$tmp_dir/sshd.conf.previous
    cp -p "$sshd_conf" "$sshd_backup" || die "cannot back up $sshd_conf"
  fi
  install_file "$tmp_dir/sshd.conf" "$sshd_conf" 0644 root:root
  if [ "$CHANGED" -eq 1 ]; then
    if ! sshd -t; then
      if [ -n "$sshd_backup" ]; then
        cp -p "$sshd_backup" "$sshd_conf" || die "sshd -t rejected the new configuration and the previous one could not be restored"
      else
        rm -f "$sshd_conf" || die "sshd -t rejected the new configuration and it could not be removed"
      fi
      die "sshd -t rejected the new configuration; restored the previous one"
    fi
    if systemctl is-active --quiet ssh.service; then
      systemctl reload ssh.service || die "cannot reload ssh.service"
      echo "ssh.service: reloaded"
    fi
  fi

  # ---- sudoers ----------------------------------------------------------------

  cat >"$tmp_dir/sudoers" <<'EOF' || die "cannot write the sudoers file"
# Managed by deploy/vps/install.sh.
# sudo-rs cannot match arguments by regex, so the script validates its own argument.
emotiona-deploy ALL=(root) NOPASSWD: /usr/local/lib/emotiona/activate-release
EOF
  if command -v visudo >/dev/null; then
    visudo -cf "$tmp_dir/sudoers" >/dev/null || die "visudo rejected the sudoers file"
  fi
  install_file "$tmp_dir/sudoers" /etc/sudoers.d/emotiona-deploy 0440 root:root

  # ---- service configuration -------------------------------------------------

  ensure_dir /etc/emotiona 0755 root:root
  cat >"$tmp_dir/env" <<'EOF' || die "cannot write the service environment"
# Managed by deploy/vps/install.sh. EMOTIONA_RELEASE comes from the release's release.env.
EMOTIONA_ADDR=127.0.0.1:8080
EMOTIONA_STATIC_DIR=/opt/emotiona/current/web
EMOTIONA_DRAIN_SECONDS=10
EMOTIONA_DATA_DIR=/var/lib/emotiona/data
EOF
  install_file "$tmp_dir/env" /etc/emotiona/env 0600 root:root

  install_file "$here/emotiona.service" /etc/systemd/system/emotiona.service 0644 root:root
  if [ "$CHANGED" -eq 1 ]; then
    systemctl daemon-reload || die "systemctl daemon-reload failed"
    if systemctl is-active --quiet emotiona.service; then
      echo "note: emotiona.service is running; restart it to apply the new unit"
    fi
  fi

  if [ "$(systemctl is-enabled emotiona.service 2>/dev/null || true)" = "enabled" ]; then
    echo "emotiona.service enable: unchanged"
  else
    systemctl enable emotiona.service >/dev/null 2>&1 || die "cannot enable emotiona.service"
    echo "emotiona.service enable: updated"
  fi

  # Last, so the manifest only exists once everything above succeeded.
  write_manifest "$here" "$tmp_dir/installed.sha256" || die "cannot write the manifest"
  install_file "$tmp_dir/installed.sha256" /usr/local/lib/emotiona/installed.sha256 0644 root:root

  echo "done. Activation starts the service; this script never does."
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
