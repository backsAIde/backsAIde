#!/bin/bash
# Removes backsAIde from a Mac that was set up with install.sh (8.2.2; before, there was no way back but by hand).
# Start in the unpacked folder:  sudo bash uninstall.sh
# Keeps the notes and backups unless you say otherwise. Never touches a web server (the owner set it up), and the
# Node.js of backsAIde in /usr/local/backsaide-node goes with the program (nothing else uses it).
set -uo pipefail

PROG_DIR=/usr/local/backsaide2
DATA=/usr/local/var/backsaide2
BACKUP=/usr/local/var/backsaide2-sicherung
LOGDIR=/usr/local/var/log
LABEL=de.backsaide.server
PLIST=/Library/LaunchDaemons/$LABEL.plist
SVC_USER=_backsaide

say() { printf '%s\n' "$*"; }
die() { printf '\nFEHLER: %s\n' "$*" >&2; exit 1; }
ask() { local a; read -r -p "$1" a </dev/tty; printf '%s' "$a"; }
yes_no() { local a; a="$(ask "$1 [j/n] ")"; case "$a" in j|J|ja|Ja|y|Y) return 0 ;; *) return 1 ;; esac; }

[ "$(uname -s)" = Darwin ] || die "Dieses Skript ist für macOS. Für Linux: uninstall.sh aus dem Paket backsAIde-<Version>-Lx."
[ "$(id -u)" = 0 ] || die "Bitte mit sudo starten: sudo bash uninstall.sh"
[ -e "$PLIST" ] || [ -d "$PROG_DIR" ] || die "backsAIde ist hier nicht installiert (kein $PLIST, kein $PROG_DIR)."

say "backsAIde von diesem Mac entfernen."
say "Das Programm und der Dienst kommen weg. Notizen und Sicherungen bleiben, wenn du es nicht anders willst."
yes_no "Weiter?" || die "Abgebrochen, nichts geändert."
DEL_DATA=0
if yes_no "Auch alle Notizen und Sicherungen löschen? Das lässt sich nicht rückgängig machen."; then
  yes_no "Wirklich alle Notizen in $DATA und $BACKUP löschen?" && DEL_DATA=1
fi

# Service (launchd).
launchctl bootout system "$PLIST" >/dev/null 2>&1 || true
launchctl disable "system/$LABEL" >/dev/null 2>&1 || true
rm -f "$PLIST"
say "Dienst entfernt."

# Program, start wrapper, own Node.js, settings with the proxy secret, logs.
rm -rf "$PROG_DIR" /usr/local/lib/backsaide2 /usr/local/backsaide-node /usr/local/etc/backsaide
# /usr/local/sbin/backsaide-run: where installs before 8.0 kept the start wrapper (install.sh removes it too).
rm -f /usr/local/sbin/backsaide-run "$LOGDIR/backsaide2.log" "$LOGDIR/backsaide-install.log"
say "Programm, Einstellungen und Protokolle entfernt."
say "Hinweis: Hast du einen Webserver (nginx, Apache, Caddy …) für backsAIde eingerichtet, entferne dort den Eintrag"
say "für backsAIde selbst (er zeigt auf 127.0.0.1:8484 und enthält die Zeile mit X-Backsaide-Proxy)."

if [ "$DEL_DATA" = 1 ]; then
  rm -rf "$DATA" "$BACKUP"
  # The hidden system user and its group exist only for backsAIde.
  dscl . -delete "/Users/$SVC_USER" >/dev/null 2>&1 || true
  dscl . -delete "/Groups/$SVC_USER" >/dev/null 2>&1 || true
  say "Notizen, Sicherungen und der Systembenutzer $SVC_USER gelöscht."
else
  say "Notizen und Sicherungen sind noch da: $DATA und $BACKUP (verschlüsselt)."
  say "Ein neuer Installer-Lauf übernimmt sie wieder. Löschen später: sudo rm -rf $DATA $BACKUP"
  say "Der versteckte Systembenutzer $SVC_USER bleibt, damit die Notizen ihm weiter gehören."
fi
say ""
say "backsAIde ist entfernt."
