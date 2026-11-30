#!/bin/sh
# backsAIde 7.1 (8.2: root launcher instead of sudo): sets up the Agenten-Cockpit on a Linux server (Raspberry Pi OS,
# Debian, Ubuntu). Run as root from this folder (deploy/linux), again at any time (it only replaces its own files):
#
#   sudo sh install-agenten-cockpit.sh <backsAIde-user-id> [<backsAIde-user-id> ...]
#   sudo sh install-agenten-cockpit.sh --update      (only helper, launcher and filter; the installers call this on an
#                                                     update when the cockpit is set up; no new persons)
#
# The user ids (16 hex characters) are on the admin page (Menü, Verwaltung, Benutzer). Before: Claude Code installed system
# wide: as a normal user `curl -fsSL https://claude.ai/install.sh | bash`, then
#   sudo install -m 0755 "$(readlink -f ~/.local/bin/claude)" /usr/local/bin/claude
#
# What it does:
#   1. the checking helper /usr/local/libexec/backsaide-term and its root launcher (backsaide-term-launcher.socket and
#      .service): the server may start only the helper, through a socket only its own user can open. 8.2: the server's
#      service keeps its full hardening (NoNewPrivileges, no capability to switch users); the sudo rule and the
#      drop-in agenten-cockpit.conf of 7.1 to 8.1 are removed
#   2. /etc/backsaide/allowed-programs with Claude Code
#   3. the port filter /etc/backsaide/agents.nft and backsaide-agents-net.service (loads it at every boot): the persons'
#      sandboxes reach on this machine only the notes gateway (BSA_AGENT_PORT, default 8790) and DNS
#   4. one system user bsu-<id> per person (bsu-add.sh)
#   5. checks the filter is active
set -eu
export LC_ALL=C PATH=/usr/sbin:/usr/bin:/sbin:/bin
here=$(cd "$(dirname "$0")" && pwd)

die() { echo "Fehler: $1" >&2; exit 1; }

update=0
if [ "${1:-}" = --update ]; then update=1; shift; fi
[ "$(id -u)" = 0 ] || die "bitte als root ausführen (sudo sh $0 ...)"
# The port of the notes gateway: given, else the one the server's service has (an update keeps it), else 8790.
port=${BSA_AGENT_PORT:-$(systemctl show -p Environment backsaide2 2>/dev/null | tr ' ' '\n' | sed -n 's/^BSA_AGENT_PORT=//p' | head -n 1)}
port=${port:-8790}
case "$port" in ''|*[!0-9]*) die "BSA_AGENT_PORT muss eine Portnummer sein" ;; esac
[ "$port" -ge 1 ] && [ "$port" -le 65535 ] || die "BSA_AGENT_PORT außerhalb 1-65535"
[ -x /usr/sbin/nft ] || die "nftables fehlt: apt install nftables"
[ -x /usr/bin/systemd-run ] || die "systemd-run fehlt (systemd 252 oder neuer nötig)"
for f in backsaide-term backsaide-term-launcher.cjs backsaide-term-launcher.socket backsaide-term-launcher.service agents.nft backsaide-agents-net.service backsaide-agents-addr backsaide-agents-addr.service bsu-add.sh; do
  [ -f "$here/$f" ] || die "$f fehlt neben diesem Skript"
done

# Node.js for the launcher: the one the server uses (/usr/local/bin/node from the installer first), owned by root.
node=''
for c in /usr/local/bin/node /usr/bin/node; do
  if [ -x "$c" ]; then node=$c; break; fi
done
[ -n "$node" ] || die "Node.js fehlt (/usr/local/bin/node oder /usr/bin/node)"
real=$(readlink -f "$node")
[ "$(stat -c %u "$real")" = 0 ] || die "$real gehört nicht root"
case "$(stat -c %a "$real")" in *[2367]?|*[2367]) die "$real ist für andere beschreibbar" ;; esac
case "$node" in *[!A-Za-z0-9/._-]*) die "ungültiger Pfad zu Node.js: $node" ;; esac
id backsaide >/dev/null 2>&1 || die "der Dienstbenutzer backsaide fehlt (erst backsAIde installieren)"

echo "1/5 Hilfsprogramm und Starter"
install -d -m 0755 -o root -g root /usr/local/libexec
install -m 0755 -o root -g root "$here/backsaide-term" /usr/local/libexec/backsaide-term
install -m 0644 -o root -g root "$here/backsaide-term-launcher.cjs" /usr/local/libexec/backsaide-term-launcher.cjs
install -m 0644 -o root -g root "$here/backsaide-term-launcher.socket" /etc/systemd/system/backsaide-term-launcher.socket
sed "s#@NODE@#$node#" "$here/backsaide-term-launcher.service" > /etc/systemd/system/backsaide-term-launcher.service
chown root:root /etc/systemd/system/backsaide-term-launcher.service
chmod 0644 /etc/systemd/system/backsaide-term-launcher.service
systemctl daemon-reload
systemctl enable backsaide-term-launcher.socket >/dev/null 2>&1
# A running launcher keeps its old program: stop it, the socket starts the new one at the next session.
systemctl stop backsaide-term-launcher.service >/dev/null 2>&1 || true
# Review of 8.2.0 (L3): the sudo way of 7.1 to 8.1 goes only once the launcher's socket is active; otherwise it stays
# (an older cockpit keeps working) and the installation stops here.
if ! systemctl restart backsaide-term-launcher.socket || ! systemctl is-active --quiet backsaide-term-launcher.socket; then
  die "Der Starter-Socket startet nicht (Ursache: journalctl -u backsaide-term-launcher.socket). Ein bisher eingerichteter Weg über sudo bleibt unverändert, ein vorhandenes Cockpit läuft weiter wie bisher. Ursache beheben und dieses Skript noch einmal starten."
fi
# 8.2: the sudo way of 7.1 to 8.1 goes; the server's service gets its full hardening back.
rm -f /etc/sudoers.d/backsaide-term /etc/systemd/system/backsaide2.service.d/agenten-cockpit.conf
systemctl daemon-reload

echo "2/5 Erlaubte Programme"
install -d -m 0755 -o root -g root /etc/backsaide
chown root:root /etc/backsaide
chmod 0755 /etc/backsaide
claude=''
for c in /usr/local/bin/claude /usr/bin/claude; do
  if [ -x "$c" ]; then claude=$c; break; fi
done
if [ -z "$claude" ]; then
  # 8.4.1: only a hint for Claude on this server; Claude on the person's PC (Rechner-Agent) needs nothing here.
  echo "   Hinweis: Claude Code ist auf diesem Server nicht installiert (/usr/local/bin/claude)."
  echo "   Das ist in Ordnung, wenn Claude auf deinem PC über den Rechner-Agenten läuft (dafür ist hier nichts nötig)."
  echo "   Nur wenn Claude auf diesem Server selbst laufen soll: als normaler Benutzer"
  echo "   curl -fsSL https://claude.ai/install.sh | bash, dann"
  echo '   sudo install -m 0755 "$(readlink -f ~/.local/bin/claude)" /usr/local/bin/claude und dieses Skript noch einmal starten.'
fi
list=/etc/backsaide/allowed-programs
tmp=$(mktemp)
if [ -f "$list" ] && [ ! -L "$list" ]; then grep -v '^claude=' "$list" > "$tmp" || true; else
  printf '%s\n' '# /etc/backsaide/allowed-programs (root:root 0644): name=/absolute/path, only these can be started.' > "$tmp"
fi
[ -n "$claude" ] && printf 'claude=%s\n' "$claude" >> "$tmp"
install -m 0644 -o root -g root "$tmp" "$list"
rm -f "$tmp"

echo "3/5 Portfilter für die Agenten (Port $port)"
sed "s/@AGENT_PORT@/$port/" "$here/agents.nft" > /etc/backsaide/agents.nft
chown root:root /etc/backsaide/agents.nft
chmod 0644 /etc/backsaide/agents.nft
/usr/sbin/nft -c -f /etc/backsaide/agents.nft || die "Portfilter ungültig"
install -m 0644 -o root -g root "$here/backsaide-agents-net.service" /etc/systemd/system/backsaide-agents-net.service
# 8.2 (review C2): keeps the filter's address sets current (global IPv6 networks, public IPv4 of the router).
install -m 0755 -o root -g root "$here/backsaide-agents-addr" /usr/local/libexec/backsaide-agents-addr
install -m 0644 -o root -g root "$here/backsaide-agents-addr.service" /etc/systemd/system/backsaide-agents-addr.service
systemctl daemon-reload
systemctl enable backsaide-agents-net.service >/dev/null 2>&1
# 8.3.0 (security review): while the filter is active, load the new one in a single transaction (the file creates,
# deletes and defines the table) instead of stop/start, which left running sessions without the filter for a moment.
if [ "$update" = 1 ] && systemctl is-active --quiet backsaide-agents-net.service; then
  /usr/sbin/nft -f /etc/backsaide/agents.nft || die "Portfilter ließ sich nicht laden"
  # The fresh table has empty address sets: fill them at once, as backsaide-agents-net.service does after its start.
  /usr/local/libexec/backsaide-agents-addr update-local local || echo "   Hinweis: Adresslisten des Portfilters nicht gefüllt (backsaide-agents-addr)."
else
  systemctl restart backsaide-agents-net.service
fi
systemctl enable backsaide-agents-addr.service >/dev/null 2>&1
systemctl restart backsaide-agents-addr.service || echo "   Hinweis: backsaide-agents-addr.service startet nicht (journalctl -u backsaide-agents-addr)."

# 8.3.0: the version of these parts for the server's check (a package brings VERSION; backsaide-systemteile writes it).
if [ -f "$here/VERSION" ]; then
  v=$(sed -n 1p "$here/VERSION")
  case "$v" in [0-9]*.[0-9]*.[0-9]*) install -d -m 0755 /usr/local/lib/backsaide2; printf '%s\n' "$v" > /usr/local/lib/backsaide2/cockpit-version; chmod 0644 /usr/local/lib/backsaide2/cockpit-version ;; esac
fi

echo "4/5 Systembenutzer der Personen"
[ "$update" = 1 ] && [ "$#" -gt 0 ] && die "--update nimmt keine Kennungen"
for id in "$@"; do sh "$here/bsu-add.sh" "$id"; done

echo "5/5 Prüfung"
/usr/local/libexec/backsaide-term check-net || die "Portfilter nicht aktiv"
echo
# 8.3.0: called by backsaide-systemteile: the server keeps running, no restart.
if [ "${BSA_FROM_SERVICE:-}" != 1 ] && systemctl is-active --quiet backsaide2; then
  echo "Der backsAIde-Dienst wird neu gestartet (danach einmal mit einem Admin-Gerät anmelden)."
  systemctl restart backsaide2
fi
if [ "$update" = 1 ]; then
  echo "Agenten-Cockpit aktualisiert (Hilfsprogramm, Starter, Portfilter)."
else
  echo "Fertig. Jetzt im Browser: Verwaltung, Erweiterungen, Agenten-Cockpit für die Personen freigeben."
  echo "Jede Person meldet sich danach im Cockpit-Terminal einmal selbst bei Claude an (/login)."
fi
[ "$port" = 8790 ] || echo "Wichtig: denselben Port dem Server geben (BSA_AGENT_PORT=$port im Dienst)."
