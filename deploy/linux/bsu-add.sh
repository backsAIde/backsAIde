#!/bin/sh
# Creates the system user of one backsAIde person for terminal sessions (6.9). Run as root.
#   bsu-add.sh <backsAIde-user-id>      (16 hex characters, shown on the admin page)
# The name is bsu-<first 12 characters>; the UID comes from the reserved range 20000-29999.
set -eu
export LC_ALL=C PATH=/usr/sbin:/usr/bin:/sbin:/bin
id_in=${1:-}
case "$id_in" in [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]) ;; *) echo "usage: bsu-add.sh <16 hex user id>" >&2; exit 64 ;; esac
user="bsu-$(printf '%s' "$id_in" | cut -c1-12)"
groupadd --system bsu 2>/dev/null || true
if ! getent passwd "$user" >/dev/null; then
  uid=20000
  while getent passwd "$uid" >/dev/null || getent group "$uid" >/dev/null; do uid=$((uid + 1)); done
  [ "$uid" -le 29999 ] || { echo "no free uid" >&2; exit 1; }
  useradd --uid "$uid" --user-group --create-home --home-dir "/home/$user" --shell /bin/bash --groups bsu "$user"
fi
chmod 0700 "/home/$user"
mkdir -p "/home/$user/.claude/skills" "/home/$user/.claude/commands" "/home/$user/.claude/agents"
chown -R "$user:$user" "/home/$user/.claude"
echo "$user"
