#!/bin/bash
# Fallback for a Pi set up without a key from the Windows installer: puts the one-time setup code into the user's
# file ~/BacksAIde-Einrichtung.txt (mode 600). The setup code is not the access key: the key is made only when the
# code is typed in the browser and goes to that browser, never to this disk. Once the server is set up the file is removed.
set -uo pipefail
SRC=/var/lib/backsaide2/einrichtungscode.txt
USER_NAME="$(cat /etc/backsaide/user 2>/dev/null)"
HOME_DIR="$(getent passwd "$USER_NAME" | cut -d: -f6)"
DOMAIN="$(cat /etc/backsaide/domain 2>/dev/null)"
[ -n "$HOME_DIR" ] || exit 1
OUT="$HOME_DIR/BacksAIde-Einrichtung.txt"
if [ -e /var/lib/backsaide2/keys.json ]; then
  rm -f "$OUT"
  exit 0
fi
[ -f "$SRC" ] && [ ! -L "$SRC" ] || exit 0
CODE="$(head -c 64 "$SRC" | head -n 1)"
[[ "$CODE" =~ ^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$ ]] || exit 0
umask 077
# Written as a new file and then renamed: a link planted at the target is replaced, never followed (root writes here).
NEW="$(mktemp "$HOME_DIR/.backsaide-einrichtung.XXXXXX")" || exit 1
{
  echo "BACKSAIDE - EINRICHTUNG (nur für dich lesbar)"
  echo "============================================="
  echo "Adresse:          https://${DOMAIN}"
  echo "Einrichtungscode: ${CODE}"
  echo
  echo "Öffne die Adresse im Browser auf deinem Rechner und gib den Code ein. Dort bekommst du deinen"
  echo "Zugangsschlüssel: aufschreiben oder als Datei speichern, dann gleich damit anmelden."
  echo "Der Code gilt nur einmal. Nach der Einrichtung wird diese Datei automatisch gelöscht."
} > "$NEW"
chown "$USER_NAME:$USER_NAME" "$NEW"
chmod 600 "$NEW"
mv -f "$NEW" "$OUT"
logger -t backsaide2-access "setup code file written: $OUT"
