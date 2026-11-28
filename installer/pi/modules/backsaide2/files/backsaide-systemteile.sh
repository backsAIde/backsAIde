#!/bin/sh
# backsAIde 8.3.0: installs the system parts of the Agenten-Cockpit (root helper, launcher, port filter) from the
# signed program. Run by the admin, never by the server itself (a stolen signing key alone must not give root on every
# server; the server only shows the command in the Verwaltung):
#
#   sudo backsaide-systemteile [<program.cjs>]        (default /opt/backsaide2/backsaide-server.cjs)
#
# Install as root:root 0755 at /usr/local/sbin/backsaide-systemteile; it uses verify-release.cjs, update-public-key.pem
# and min-version in /usr/local/lib/backsaide2.
#
# The program folder is writable by the service user, so program and manifest are first copied into a root-owned
# folder (no links, at most 64 MiB); only that copy is checked (signature, version floor) and run, and it only writes the
# embedded files (export-cockpit) into another new root-owned folder. From there install-agenten-cockpit.sh --update
# installs them. Afterwards /usr/local/lib/backsaide2/cockpit-version holds the version (read by the server's check).
set -u
export LC_ALL=C PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 077
PROG=${1:-/opt/backsaide2/backsaide-server.cjs}
HERE=/usr/local/lib/backsaide2
STATE="$HERE/cockpit-version"
NODE=${BSA_NODE:-}
MAXB=67108864
say() { echo "backsaide-systemteile: $*"; }
fail() { echo "backsaide-systemteile: $*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail "bitte als Administrator starten: sudo backsaide-systemteile"
[ -x /usr/local/libexec/backsaide-term ] || { say "Das Agenten-Cockpit ist auf diesem Server nicht eingerichtet, es gibt nichts zu tun."; exit 0; }
[ -f "$PROG" ] && [ ! -L "$PROG" ] && [ -f "$PROG.manifest.json" ] && [ ! -L "$PROG.manifest.json" ] || fail "Programm oder Manifest fehlt oder ist ein Link: $PROG"
if [ -z "$NODE" ] || [ ! -x "$NODE" ]; then
  for n in /opt/nodejs/bin/node /usr/local/bin/node /usr/bin/node; do [ -x "$n" ] && { NODE=$n; break; }; done
fi
[ -x "$NODE" ] || fail "Node.js nicht gefunden"
# Node.js runs as root here: it must belong to root and be writable by nobody else (as install-agenten-cockpit.sh checks).
real=$(readlink -f "$NODE")
[ "$(stat -c %u "$real")" = 0 ] || fail "$real gehört nicht root"
case "$(stat -c %a "$real")" in *[2367]?|*[2367]) fail "$real ist für andere beschreibbar" ;; esac

older() {
  # Is x.y.z $1 older than $2?
  awk -v a="$1" -v b="$2" 'BEGIN { split(a, x, "."); split(b, y, "."); for (i = 1; i <= 3; i++) { if (x[i] + 0 < y[i] + 0) exit 0; if (x[i] + 0 > y[i] + 0) exit 1 } exit 1 }'
}

work=$(mktemp -d /run/backsaide-systemteile.XXXXXX) || fail "kein Arbeitsordner"
trap 'rm -rf "$work"' EXIT
# nofollow: a link put there after the test above is refused; at most MAXB + 1 bytes are read.
dd "if=$PROG" "of=$work/p.cjs" iflag=nofollow,count_bytes "count=$((MAXB + 1))" bs=1M status=none \
  && dd "if=$PROG.manifest.json" "of=$work/p.cjs.manifest.json" iflag=nofollow,count_bytes count=65536 bs=64K status=none \
  || fail "Programm nicht lesbar"
[ "$(stat -c %s "$work/p.cjs")" -le "$MAXB" ] || fail "Programm größer als ein Update sein darf"
MIN=$(sed -n 1p "$HERE/min-version" 2>/dev/null)
ver=$("$NODE" "$HERE/verify-release.cjs" "$work/p.cjs.manifest.json" "$work/p.cjs" "$HERE/update-public-key.pem" "" "$MIN" 2>/dev/null) || fail "Die Signatur des Programms ist ungültig. Es wurde nichts verändert."
case "$ver" in ''|*[!0-9.]*) fail "keine Version im Manifest" ;; esac
older "$ver" 8.3.0 && fail "Version $ver bringt noch keine Systemteile mit (erst ab 8.3.0)."
have=$(sed -n 1p "$STATE" 2>/dev/null)
case "$have" in ''|*[!0-9.]*) have=unbekannt ;; esac
if [ "$have" != unbekannt ] && ! older "$have" "$ver"; then say "Die Systemteile sind schon auf dem Stand $have."; exit 0; fi

"$NODE" "$work/p.cjs" export-cockpit "$work/files" >/dev/null 2>&1 || fail "Das Programm konnte die Systemteile nicht ausgeben."
[ -f "$work/files/install-agenten-cockpit.sh" ] || fail "Systemteile unvollständig"
say "Systemteile $have -> $ver (Signatur geprüft)"
# BSA_FROM_SERVICE: the installer does not restart backsaide2 (the server keeps running).
BSA_FROM_SERVICE=1 BSA_NODE="$NODE" sh "$work/files/install-agenten-cockpit.sh" --update || fail "Einspielen fehlgeschlagen, die bisherigen Systemteile bleiben."
printf '%s\n' "$ver" > "$STATE.new" && chmod 0644 "$STATE.new" && mv -f "$STATE.new" "$STATE"
say "Fertig: Die Systemteile sind jetzt auf dem Stand $ver."
