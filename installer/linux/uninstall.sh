#!/bin/bash
# Removes backsAIde from a Linux server that was set up with install.sh (7.5.1; before, there was no way back but by hand).
# Start as root in the unpacked folder:  sudo bash uninstall.sh
# Keeps the notes and backups unless you say otherwise. Never touches a web server it did not set up itself, and leaves
# Node.js in /opt/nodejs (other programs may use it).
set -uo pipefail

say() { printf '%s\n' "$*"; }
die() { printf '\nFEHLER: %s\n' "$*" >&2; exit 1; }
ask() { local a; read -r -p "$1" a </dev/tty; printf '%s' "$a"; }
yes_no() { local a; a="$(ask "$1 [j/n] ")"; case "$a" in j|J|ja|Ja|y|Y) return 0 ;; *) return 1 ;; esac; }

[ "$(id -u)" = 0 ] || die "Bitte mit sudo starten: sudo bash uninstall.sh"
[ -e /etc/systemd/system/backsaide2.service ] || [ -d /opt/backsaide2 ] || die "backsAIde ist hier nicht installiert (kein Dienst backsaide2, kein /opt/backsaide2)."

say "backsAIde von diesem Server entfernen."
say "Das Programm und der Dienst kommen weg. Notizen und Sicherungen bleiben, wenn du es nicht anders willst."
yes_no "Weiter?" || die "Abgebrochen, nichts geändert."
DEL_DATA=0
if yes_no "Auch alle Notizen und Sicherungen löschen? Das lässt sich nicht rückgängig machen."; then
  yes_no "Wirklich alle Notizen in /var/lib/backsaide2 und /var/backups/backsaide2 löschen?" && DEL_DATA=1
fi

# Services: the server, the certificate timer, the port filter of the Agenten-Cockpit, and (8.2.2) the daily backup timer
# of a Raspberry Pi set up from the image.
for u in backsaide2.service backsaide2-cert.timer backsaide2-cert.service backsaide2-backup.timer backsaide2-backup.service backsaide-agents-net.service backsaide-agents-addr.service backsaide-term-launcher.socket backsaide-term-launcher.service; do
  systemctl disable --now "$u" >/dev/null 2>&1 || true
done
rm -f /etc/systemd/system/backsaide2.service /etc/systemd/system/backsaide2-cert.service /etc/systemd/system/backsaide2-cert.timer /etc/systemd/system/backsaide-agents-net.service \
  /etc/systemd/system/backsaide2-backup.service /etc/systemd/system/backsaide2-backup.timer \
  /etc/systemd/system/backsaide-agents-addr.service /etc/systemd/system/backsaide-term-launcher.socket /etc/systemd/system/backsaide-term-launcher.service
rm -rf /etc/systemd/system/backsaide2.service.d /etc/systemd/system/backsaide2-backup.service.d
systemctl daemon-reload
command -v nft >/dev/null && nft list table inet backsaide_agents >/dev/null 2>&1 && nft delete table inet backsaide_agents 2>/dev/null
say "Dienste entfernt."

# Program, start wrapper, certificate tools, cockpit helper.
rm -rf /opt/backsaide2 /usr/local/lib/backsaide2 /opt/backsaide-acme
rm -f /usr/local/sbin/backsaide2-cert /usr/local/libexec/backsaide-term /usr/local/libexec/backsaide-term-launcher.cjs /usr/local/libexec/backsaide-agents-addr /etc/sudoers.d/backsaide-term
# 8.2.2: the helpers of the Raspberry Pi image (access key, backup, info) and its copy of the cockpit setup.
rm -f /usr/local/sbin/backsaide2-access /usr/local/sbin/backsaide2-backup.sh /usr/local/bin/backsaide2-info
rm -rf /usr/local/share/backsaide2
say "Programm entfernt."

# nginx: only what the installer set up itself (listed in /etc/backsaide/nginx-auto).
if [ -f /etc/backsaide/nginx-auto ]; then
  while IFS= read -r f; do
    case "$f" in /etc/nginx/conf.d/backsaide-*|/etc/nginx/sites-available/backsaide-*|/etc/nginx/sites-enabled/backsaide-*) rm -f "$f" ;; esac
  done </etc/backsaide/nginx-auto
  nginx -t >/dev/null 2>&1 && systemctl reload nginx >/dev/null 2>&1
  say "Die nginx-Einträge für backsAIde sind entfernt. nginx selbst und certbot bleiben installiert."
elif ls /etc/nginx/sites-enabled/backsaide-* >/dev/null 2>&1; then
  say "Hinweis: In nginx steht noch ein Eintrag für backsAIde (/etc/nginx/sites-enabled/backsaide-*). Den hast du selbst angelegt, entferne ihn bei Bedarf."
fi

# Settings, certificate and the DNS provider's key (acme.sh) are removed in any case: they are of no use without the program.
# 8.2.2: a web server set up by the owner may include the proxy secret file (/etc/backsaide/nginx-proxy-secret.conf).
# Deleting it would stop that nginx at its next reload or reboot, and with it every other site on it. Then an empty file
# stays in its place, and the owner is told which line to remove.
NG_INC=/etc/backsaide/nginx-proxy-secret.conf
NG_USERS="$(grep -rlF "$NG_INC" /etc/nginx 2>/dev/null || true)"
if [ -n "$NG_USERS" ]; then
  find /etc/backsaide -mindepth 1 -maxdepth 1 ! -name "$(basename "$NG_INC")" -exec rm -rf {} + 2>/dev/null
  printf '%s\n' '# backsAIde is removed. Delete the line "include /etc/backsaide/nginx-proxy-secret.conf;" in your nginx' \
    '# configuration, reload nginx (sudo nginx -t && sudo systemctl reload nginx), then delete /etc/backsaide.' >"$NG_INC"
  chmod 0644 "$NG_INC"
else
  rm -rf /etc/backsaide
fi
say "Einstellungen, Zertifikat und gespeicherte Zugangsdaten für Let's Encrypt entfernt."
if [ -n "$NG_USERS" ]; then
  say ""
  say "WICHTIG: Deine eigene nginx-Einstellung bindet noch eine backsAIde-Datei ein:"
  printf '%s\n' "$NG_USERS" | sed 's/^/  /'
  say "Damit nginx weiter startet, bleibt $NG_INC als leere Datei stehen."
  say "Bitte in den genannten Dateien die Zeile \"include $NG_INC;\" löschen,"
  say "dann: sudo nginx -t && sudo systemctl reload nginx, und zum Schluss: sudo rm -rf /etc/backsaide"
fi
if command -v nginx >/dev/null 2>&1 && [ -d /etc/nginx ]; then
  if nginx -t >/dev/null 2>&1; then say "nginx-Prüfung: in Ordnung."; else say "ACHTUNG: nginx -t meldet einen Fehler. Bitte sudo nginx -t ausführen und die genannte Zeile korrigieren."; fi
fi

if [ "$DEL_DATA" = 1 ]; then
  # Persons of the Agenten-Cockpit (system accounts bsu-…) with their work folders and Claude sign-ins: only together with
  # the notes (security review 7.5.1: "keep" must keep their work too).
  for u in $(getent passwd | cut -d: -f1 | grep '^bsu-' || true); do
    userdel -r "$u" >/dev/null 2>&1 || userdel "$u" >/dev/null 2>&1 || true
  done
  rm -rf /var/lib/backsaide2 /var/backups/backsaide2
  userdel backsaide >/dev/null 2>&1 || true
  say "Notizen und Sicherungen gelöscht."
else
  say "Notizen und Sicherungen sind noch da: /var/lib/backsaide2 und /var/backups/backsaide2 (verschlüsselt)."
  say "Ein neuer Installer-Lauf übernimmt sie wieder. Löschen später: sudo rm -rf /var/lib/backsaide2 /var/backups/backsaide2"
  say "Die Arbeitsordner der Agenten-Cockpit-Personen (Konten bsu-…) bleiben ebenfalls."
fi
rm -f /var/log/backsaide-install.log
say ""
say "backsAIde ist entfernt. Node.js in /opt/nodejs bleibt (andere Programme könnten es nutzen)."
