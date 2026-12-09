#!/bin/bash
# backsAIde installer for a Mac (macOS 12 or newer) as a server with its own domain, or without a domain for the home
# network only (own certificate, apps trust its fingerprint; BSA_HOME=1 without asking).
# Start in the unpacked folder:  sudo bash install.sh
#
# It checks whether a web server already uses port 80/443:
#  - none:  backsAIde answers on 443 itself and gets its certificate from Let's Encrypt on its own (check over port 80).
#  - found: backsAIde listens on 127.0.0.1 only; the installer prints a filled-in block for that web server.
# It runs as the hidden system user _backsaide and is started by launchd (also after a restart of the Mac).
set -uo pipefail
umask 022

HERE="$(cd "$(dirname "$0")" && pwd)"
F="$HERE/files"
BASE_URL="${BSA_BASE_URL:-https://github.com/backsAIde/backsAIde/releases/latest/download}"
# 8.4.0: the release files of the edition ("-JA" in the packages of backsAIde J/A, set by build-server-installers.mjs).
ASSET_SUFFIX=""
INTERNAL_PORT=8484
PROG_DIR=/usr/local/backsaide2
DATA=/usr/local/var/backsaide2
BACKUP=/usr/local/var/backsaide2-sicherung
LOGDIR=/usr/local/var/log
LABEL=de.backsaide.server
PLIST=/Library/LaunchDaemons/$LABEL.plist
SVC_USER=_backsaide
LOG=/usr/local/var/log/backsaide-install.log

PROXY_SECRET_FILE=/usr/local/etc/backsaide/proxy-secret
PROXY_SECRET=""
say() { printf '%s\n' "$*"; }
step() { printf '\n== %s ==\n' "$*"; }
die() { printf '\nFEHLER: %s\n' "$*" >&2; exit 1; }
ask() { local a; read -r -p "$1" a </dev/tty; printf '%s' "$a"; }
yes_no() { local a; a="$(ask "$1 [j/n] ")"; case "$a" in j|J|ja|Ja|y|Y) return 0 ;; *) return 1 ;; esac; }

[ "$(uname -s)" = Darwin ] || die "Dieser Installer ist für macOS. Für Linux gibt es backsAIde-<Version>-Lx."
[ "$(id -u)" = 0 ] || die "Bitte mit sudo starten: sudo bash install.sh"
for f in backsaide-run.sh verify-release.cjs update-public-key.pem proxy-guide.sh; do
  [ -f "$F/$f" ] || die "Datei files/$f fehlt. Bitte das ganze Paket entpacken."
done
mkdir -p "$LOGDIR"
# The log holds the one-time setup code: readable by root only.
( umask 077; touch "$LOG" ) && chmod 600 "$LOG"
exec > >(tee -a "$LOG") 2>&1
# shellcheck source=../shared/proxy-guide.sh
. "$F/proxy-guide.sh"
say "backsAIde für macOS. Protokoll: $LOG"

# --- 1. address ------------------------------------------------------------------------------------------
step "1. Adresse"
say "Für den Zugriff aus dem Internet braucht backsAIde eine eigene (Sub-)Domain, die auf diesen Mac zeigt (zu Hause: DynDNS"
say "und Weiterleitung von Port 443 und 80 im Router). Ohne Domain (einfach Enter) läuft backsAIde nur im Heimnetz mit eigenem Zertifikat."
DOMAIN="${BSA_DOMAIN:-}"
[ -n "$DOMAIN" ] || [ "${BSA_HOME:-}" = 1 ] || DOMAIN="$(ask 'Domain für backsAIde (Enter = nur Heimnetz): ')"
DOMAIN="$(printf '%s' "$DOMAIN" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#/.*$##')"
HOME_ONLY=0
if [ -z "$DOMAIN" ]; then
  HOME_ONLY=1
  # The Bonjour name of this Mac (System Settings, General, Sharing), e.g. mein-mac.local.
  DOMAIN="$(scutil --get LocalHostName 2>/dev/null | tr 'A-Z' 'a-z').local"
  [ "$DOMAIN" = .local ] && DOMAIN="$(hostname -s | tr 'A-Z' 'a-z').local"
  say "Nur Heimnetz: kein Let's Encrypt, keine Portfreigabe. Der Claude-Konnektor in claude.ai geht so nicht, Claude am Mac schon."
fi
case "$DOMAIN" in
  '' | *[!a-z0-9.-]* | .* | *..* | *.) die "Ungültige Domain: $DOMAIN" ;;
  *.*) ;;
  *) die "Ungültige Domain: $DOMAIN" ;;
esac
OWNER="${SUDO_USER:-}"
[ -n "$OWNER" ] && [ "$OWNER" != root ] || OWNER="$(ask 'macOS-Benutzer, der backsAIde verwaltet (nicht root): ')"
id "$OWNER" >/dev/null 2>&1 || die "Benutzer $OWNER gibt es nicht."
OWNER_HOME="$(dscl . -read "/Users/$OWNER" NFSHomeDirectory 2>/dev/null | awk '{print $2}')"
[ -d "$OWNER_HOME" ] || die "Persönlicher Ordner von $OWNER nicht gefunden."

# --- 2. web server already there? ------------------------------------------------------------------------
step "2. Läuft hier schon ein Webserver?"
# Programs on a port; a backsAIde from an earlier run (its node, with our service file present) does not count.
port_users() {
  local who
  who="$(lsof -nP -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | awk 'NR>1 {print $1}' | sort -u | tr '\n' ' ')"
  case "$who" in *node*) [ -f "$PLIST" ] && who="" ;; esac
  printf '%s' "$who"
}
HOME_PORT=443
if [ "$HOME_ONLY" = 1 ]; then
  # Home network: no web server question. Port 443 when free, otherwise 8443.
  [ -n "$(port_users 443)" ] && HOME_PORT=8443
  [ -n "$(port_users "$HOME_PORT")" ] && die "Port 443 und 8443 sind belegt. Bitte erst klären, welches Programm sie benutzt: sudo lsof -nP -iTCP -sTCP:LISTEN"
  say "backsAIde nimmt Port ${HOME_PORT}."
fi
busy=""
for p in 80 443; do
  who="$(lsof -nP -iTCP:$p -sTCP:LISTEN 2>/dev/null | awk 'NR>1 {print $1}' | sort -u | tr '\n' ' ')"
  [ -n "$who" ] && busy="$busy Port $p: $who;"
done
found=""
case "$busy" in *nginx*) found=nginx ;; *httpd*) found=httpd ;; *caddy*) found=caddy ;; *traefik*) found=traefik ;; esac
# A backsAIde from an earlier run is no web server of the owner.
# 9.1.1: drop only the ports where node is the sole listener; a foreign web server on the other port stays reported.
if [ -f "$PLIST" ]; then
  keep=""
  old_ifs="$IFS"; IFS=';'
  for e in $busy; do
    case "$e" in *"Port "[0-9]*": node ") ;; *[!\ ]*) keep="$keep$e;" ;; esac
  done
  IFS="$old_ifs"
  busy="$keep"
fi
if [ "$HOME_ONLY" = 1 ]; then
  :
elif [ -n "$busy" ]; then
  say "Belegt:$busy${found:+ (erkannt: $found)}"
else
  say "Port 80 und 443 sind frei. Es läuft kein Webserver."
fi
MODE=direct
SERVICE=""
[ "$HOME_ONLY" = 1 ] && MODE=home
if [ "$MODE" = home ]; then
  :
elif [ -n "$busy" ] || yes_no "Soll backsAIde trotzdem hinter einem Webserver laufen, den du selbst betreibst?"; then
  if [ -n "$busy" ] && ! yes_no "Läuft auf diesem Mac ein Webserver (zum Beispiel für deine Webseite)?"; then
    die "Port 80/443 ist belegt, aber nicht von einem Webserver. Bitte erst klären, welches Programm den Port benutzt: sudo lsof -nP -iTCP -sTCP:LISTEN"
  fi
  MODE=proxy
  say "Welcher Webserver?"
  say "  1) nginx   2) Apache   3) Caddy   4) Traefik   5) anderer   6) weiß nicht"
  case "$found" in nginx) def=1 ;; httpd) def=2 ;; caddy) def=3 ;; traefik) def=4 ;; *) def=6 ;; esac
  choice="$(ask "Auswahl [$def]: ")"
  choice="${choice:-$def}"
  case "$choice" in 1) SERVICE=nginx ;; 2) SERVICE=apache ;; 3) SERVICE=caddy ;; 4) SERVICE=traefik ;; 5) SERVICE=other ;; *) SERVICE=unknown ;; esac
fi
EMAIL=""
if [ "$MODE" = direct ]; then
  say ""
  say "backsAIde holt sein HTTPS-Zertifikat selbst bei Let's Encrypt. Damit stimmst du den Nutzungsbedingungen von"
  say "Let's Encrypt zu: https://letsencrypt.org/repository/"
  yes_no "Einverstanden?" || die "Ohne Zertifikat geht es nur hinter einem eigenen Webserver. Installer neu starten und diese Möglichkeit wählen."
  EMAIL="$(ask 'E-Mail für Hinweise von Let'"'"'s Encrypt (leer lassen geht auch): ')"
  case "$EMAIL" in '' | *@*.*) ;; *) die "Ungültige E-Mail: $EMAIL" ;; esac
fi

# --- 3. Node.js ------------------------------------------------------------------------------------------
step "3. Node.js"
# Only a Node.js of its own, owned by root: a Homebrew or user Node could be replaced by a normal user (and then run as
# the service) and breaks with every Homebrew upgrade.
# 7.5.0: the server needs Node.js 22.13 or newer (its built-in SQLite, node:sqlite); an older own Node is replaced.
# 9.1.1: set by scripts/build-server-installers.mjs when packing (fixed Node version and SHA-256 per architecture).
NODE_VERSION=""
NODE_SHA256_DARWIN_X64=""
NODE_SHA256_DARWIN_ARM64=""
node_ok() { "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' >/dev/null 2>&1; }
NODE=""
c=/usr/local/backsaide-node/bin/node
[ -x "$c" ] && [ "$(stat -f %u "$c")" = 0 ] && node_ok "$c" && NODE="$c"
if [ -z "$NODE" ]; then
  # The official Node 22 (LTS) from nodejs.org, checked against its SHA256 list; only for backsAIde, nothing else changes.
  case "$(uname -m)" in arm64) arch=arm64 ;; x86_64) arch=x64 ;; *) die "Unbekannter Prozessor: $(uname -m)" ;; esac
  say "Ich installiere ein eigenes Node.js 22 (LTS) von nodejs.org nach /usr/local/backsaide-node (nur für backsAIde)."
  nd="$(mktemp -d)"
  if [ -n "$NODE_VERSION" ]; then
    # 9.1.1: the package pins the version and its SHA-256, so the hash does not come from the same server as the file.
    case "$arch" in x64) sum="$NODE_SHA256_DARWIN_X64" ;; *) sum="$NODE_SHA256_DARWIN_ARM64" ;; esac
    file="node-${NODE_VERSION}-darwin-${arch}.tar.gz"
    curl --proto '=https' --proto-redir '=https' -fsSL --max-time 300 -o "$nd/$file" "https://nodejs.org/dist/$NODE_VERSION/$file" || die "Node.js nicht ladbar."
    (cd "$nd" && echo "$sum  $file" | shasum -a 256 -c -s -) || die "Prüfsumme von Node.js stimmt nicht."
  else
    # Source tree only (not packed): the newest Node 22, checked against the SHA256 list of nodejs.org.
    curl --proto '=https' --proto-redir '=https' -fsSL --max-time 60 -o "$nd/SHASUMS256.txt" https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt || die "Liste von nodejs.org nicht ladbar."
    file="$(grep -oE "node-v22\.[0-9]+\.[0-9]+-darwin-${arch}\.tar\.gz" "$nd/SHASUMS256.txt" | head -1)"
    [ -n "$file" ] || die "Kein passendes Node.js-Paket gefunden."
    curl --proto '=https' --proto-redir '=https' -fsSL --max-time 300 -o "$nd/$file" "https://nodejs.org/dist/latest-v22.x/$file" || die "Node.js nicht ladbar."
    (cd "$nd" && grep " $file\$" SHASUMS256.txt | shasum -a 256 -c -s -) || die "Prüfsumme von Node.js stimmt nicht."
  fi
  rm -rf /usr/local/backsaide-node && mkdir -p /usr/local/backsaide-node && tar -xzf "$nd/$file" -C /usr/local/backsaide-node --strip-components=1
  chown -R root:wheel /usr/local/backsaide-node && chmod -R go-w /usr/local/backsaide-node
  rm -rf "$nd"
  NODE=/usr/local/backsaide-node/bin/node
  node_ok "$NODE" || die "Node.js 22 ließ sich nicht einrichten."
fi
say "Node.js $("$NODE" -v) ($NODE)."

# --- 4. program: signed release --------------------------------------------------------------------------
step "4. Programm laden und Signatur prüfen"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# The package may carry the signed program itself (files/); it is checked exactly like a download. BSA_BASE_URL wins.
if [ -z "${BSA_BASE_URL:-}" ] && [ -f "$F/manifest.json" ] && [ -f "$F/backsaide-server.cjs" ]; then
  say "Das Programm liegt dem Paket bei."
  cp "$F/manifest.json" "$F/backsaide-server.cjs" "$tmp/" || die "Programm aus dem Paket nicht lesbar."
else
  curl -fsSL --max-time 120 -o "$tmp/manifest.json" "$BASE_URL/manifest${ASSET_SUFFIX}.json" || die "Programm-Verzeichnis nicht ladbar ($BASE_URL)."
  curl -fsSL --max-time 300 -o "$tmp/backsaide-server.cjs" "$BASE_URL/backsaide-server${ASSET_SUFFIX}.cjs" || die "Programm nicht ladbar."
fi
VERSION="$("$NODE" "$F/verify-release.cjs" "$tmp/manifest.json" "$tmp/backsaide-server.cjs" "$F/update-public-key.pem" "${BSA_EXPECTED_VERSION:-}")" \
  || die "Signatur oder Prüfsumme des Programms stimmt nicht. Installation abgebrochen."

# Hidden system user without login, like the users of other macOS services.
if ! id "$SVC_USER" >/dev/null 2>&1; then
  uid=""
  for n in $(seq 401 499); do dscl . -list /Users UniqueID | awk '{print $2}' | grep -qx "$n" || { uid="$n"; break; }; done
  [ -n "$uid" ] || die "Keine freie System-Benutzernummer gefunden."
  dscl . -list /Groups PrimaryGroupID | awk '{print $2}' | grep -qx "$uid" && die "Gruppennummer $uid ist belegt."
  dscl . -create "/Groups/$SVC_USER" PrimaryGroupID "$uid"
  dscl . -create "/Users/$SVC_USER" UniqueID "$uid"
  dscl . -create "/Users/$SVC_USER" PrimaryGroupID "$uid"
  dscl . -create "/Users/$SVC_USER" UserShell /usr/bin/false
  dscl . -create "/Users/$SVC_USER" NFSHomeDirectory /var/empty
  dscl . -create "/Users/$SVC_USER" RealName "backsAIde"
  dscl . -create "/Users/$SVC_USER" IsHidden 1
  dscl . -create "/Users/$SVC_USER" Password '*'
fi
# 8.2 (security review 8.2, D5): a rerun keeps the proxy secret switched on if it was before.
SECRET_ON=0
[ "$MODE" = proxy ] && [ -f "$PLIST" ] && grep -q BSA_PROXY_SECRET_FILE "$PLIST" && SECRET_ON=1
[ -f "$PLIST" ] && launchctl bootout system "$PLIST" 2>/dev/null
if [ "$MODE" = proxy ]; then
  # A shared secret the web server sends (X-Backsaide-Proxy): no other program on this Mac can fake visitor addresses.
  # Readable by root and the service user only.
  mkdir -p /usr/local/etc && install -d -o root -g wheel -m 0755 /usr/local/etc/backsaide
  ensure_proxy_secret "$PROXY_SECRET_FILE" "$SVC_USER" || die "Geheimnis für den Webserver ließ sich nicht erzeugen (openssl)."
  PROXY_SECRET="$(head -n 1 "$PROXY_SECRET_FILE")"
fi
install -d -o "$SVC_USER" -g "$SVC_USER" -m 0700 "$DATA"
# Folder of the daily backup.
install -d -o "$SVC_USER" -g "$SVC_USER" -m 0700 "$BACKUP"
install -d -o "$SVC_USER" -g "$SVC_USER" -m 0755 "$PROG_DIR"
install -o "$SVC_USER" -g "$SVC_USER" -m 0644 "$tmp/backsaide-server.cjs" "$PROG_DIR/backsaide-server.cjs"
install -o "$SVC_USER" -g "$SVC_USER" -m 0644 "$tmp/manifest.json" "$PROG_DIR/backsaide-server.cjs.manifest.json"
# Start wrapper, signature check and public key belong to root: checked before every start, out of reach of the service.
mkdir -p /usr/local/lib && install -d -o root -g wheel -m 0755 /usr/local/lib/backsaide2
install -o root -g wheel -m 0755 "$F/backsaide-run.sh" /usr/local/lib/backsaide2/backsaide-run
install -o root -g wheel -m 0644 "$F/verify-release.cjs" /usr/local/lib/backsaide2/verify-release.cjs
install -o root -g wheel -m 0644 "$F/update-public-key.pem" /usr/local/lib/backsaide2/update-public-key.pem
printf '%s\n' "$VERSION" >/usr/local/lib/backsaide2/min-version && chown root:wheel /usr/local/lib/backsaide2/min-version && chmod 0644 /usr/local/lib/backsaide2/min-version
rm -f /usr/local/sbin/backsaide-run "$PROG_DIR/backsaide-server.cjs.prev" "$PROG_DIR/backsaide-server.cjs.prev.manifest.json" "$DATA/meta/update-pending"
touch "$LOGDIR/backsaide2.log" && chown "$SVC_USER:$SVC_USER" "$LOGDIR/backsaide2.log" && chmod 0600 "$LOGDIR/backsaide2.log"

# --- 5. service (launchd) --------------------------------------------------------------------------------
step "5. Dienst einrichten"
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
env_line() { printf '    <key>%s</key><string>%s</string>\n' "$1" "$(xml "$2")"; }
{
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>UserName</key><string>$SVC_USER</string>
  <key>GroupName</key><string>$SVC_USER</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/lib/backsaide2/backsaide-run</string>
    <string>$PROG_DIR/backsaide-server.cjs</string>
    <string>$DATA</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>$LOGDIR/backsaide2.log</string>
  <key>StandardErrorPath</key><string>$LOGDIR/backsaide2.log</string>
  <key>EnvironmentVariables</key>
  <dict>
EOF
  env_line BSA_NODE "$NODE"
  env_line BSA_DATA "$DATA"
  env_line BSA_PROGRAM_FILE "$PROG_DIR/backsaide-server.cjs"
  env_line BSA_RESTART_AFTER_UPDATE 1
  env_line BSA_SETUP_CODE_FILE "$DATA/einrichtungscode.txt"
  env_line BSA_BACKUP_DIR "$BACKUP"
  if [ "$MODE" = home ]; then
    # Home network only: own certificate; apps trust it by its fingerprint (QR code). The Bonjour name goes into it too.
    env_line BSA_PORT "$HOME_PORT"
    env_line BSA_SELF_TLS 1
    env_line BSA_SELF_TLS_NAMES "$DOMAIN"
  elif [ "$MODE" = direct ]; then
    env_line BSA_PORT 443
    env_line BSA_ACME_DOMAIN "$DOMAIN"
    [ -n "$EMAIL" ] && env_line BSA_ACME_EMAIL "$EMAIL"
    [ -n "${BSA_ACME_DIRECTORY:-}" ] && env_line BSA_ACME_DIRECTORY "$BSA_ACME_DIRECTORY"
  else
    env_line BSA_HOST 127.0.0.1
    env_line BSA_PORT "$INTERNAL_PORT"
    env_line BSA_PUBLIC_URL "https://$DOMAIN"
    env_line BSA_TRUST_PROXY 1
    [ "$SECRET_ON" = 1 ] && env_line BSA_PROXY_SECRET_FILE "$PROXY_SECRET_FILE"
  fi
  cat <<EOF
  </dict>
</dict>
</plist>
EOF
} >"$PLIST"
chown root:wheel "$PLIST"
chmod 0644 "$PLIST"
plutil -lint "$PLIST" >/dev/null || die "Dienst-Datei fehlerhaft: $PLIST"

# Application firewall: if it is on, Node must be allowed to accept connections.
FW=/usr/libexec/ApplicationFirewall/socketfilterfw
if [ -x "$FW" ] && "$FW" --getglobalstate 2>/dev/null | grep -qi enabled; then
  "$FW" --add "$NODE" >/dev/null 2>&1
  "$FW" --unblockapp "$NODE" >/dev/null 2>&1
  say "macOS-Firewall: Node.js darf Verbindungen annehmen."
fi
# Before the setup every start makes a new code: a leftover file of the last start would show an invalid code (second run).
[ -e "$DATA/keys.json" ] || rm -f "$DATA/einrichtungscode.txt"
launchctl bootstrap system "$PLIST" || die "Dienst startet nicht. Protokoll: $LOGDIR/backsaide2.log"
launchctl enable "system/$LABEL" 2>/dev/null

step "6. Server starten"
[ "$MODE" = direct ] && say "Das Zertifikat wird geholt. Das dauert meist unter einer Minute (Port 80 muss aus dem Internet erreichbar sein)."
for _ in $(seq 1 120); do
  [ -s "$DATA/einrichtungscode.txt" ] && break
  [ -e "$DATA/keys.json" ] && break
  sleep 1
done

# The access key is not made here: the owner types this one-time code in the browser and gets the key there.
read_setup_code() {
  local f="$1" c
  [ -f "$f" ] && [ ! -L "$f" ] || return 0
  c="$(head -c 64 "$f" | head -n 1)"
  [[ "$c" =~ ^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$ ]] && printf '%s' "$c"
}
SETUP_CODE="$(read_setup_code "$DATA/einrichtungscode.txt")"
P=""
[ "$MODE" = home ] && [ "$HOME_PORT" != 443 ] && P=":${HOME_PORT}"
if [ -e "$DATA/keys.json" ]; then
  say "backsAIde war schon eingerichtet: der bisherige Schlüssel gilt weiter."
elif [ -n "$SETUP_CODE" ]; then
  say "Einrichtungscode: ${SETUP_CODE}"
  say "  Öffne https://${DOMAIN}${P} im Browser und gib den Code ein. Dort bekommst du deinen Zugangsschlüssel:"
  say "  aufschreiben oder als Datei speichern, dann gleich damit anmelden. Auf dem Server wird er nicht gespeichert."
  say "  Nach einem Neustart vor der Einrichtung gilt ein neuer Code: sudo cat \"$DATA/einrichtungscode.txt\""
else
  say "Der Server ist noch nicht bereit. Protokoll: $LOGDIR/backsaide2.log"
fi

if [ "$MODE" = proxy ]; then
  step "7. Eintrag in deinem Webserver"
  say "backsAIde läuft jetzt intern auf http://127.0.0.1:${INTERNAL_PORT}. Richte im Webserver für ${DOMAIN} eine"
  say "Weiterleitung dorthin ein. Wichtig: den echten Namen (Host) und die Absenderadresse (X-Forwarded-For) weitergeben,"
  say "keine Pufferung (Live-Aktualisierung), lange Zeitlimits und Uploads bis 310 MB erlauben."
  say "(Mit Homebrew liegen die Dateien unter /opt/homebrew/etc bzw. /usr/local/etc statt /etc.)"
  proxy_guide "$SERVICE" "$DOMAIN" "$INTERNAL_PORT" "$PROXY_SECRET" -
  say ""
  say "Neu seit 8.2: die Zeile mit X-Backsaide-Proxy. Erst damit glaubt backsAIde die weitergegebene Absenderadresse;"
  say "andere Programme auf diesem Mac können sie dann nicht vortäuschen. Die Konfiguration des Webservers nur für dich lesbar halten."
fi

check() {
  local h m
  if [ "$MODE" = home ]; then
    h="$(curl -ksS --max-time 15 "https://127.0.0.1:${HOME_PORT}/v2/health" 2>/dev/null)"
    case "$h" in *'"pin":"'*) PIN="$(printf '%s' "$h" | sed -n 's/.*"pin":"\([A-Za-z0-9_-]*\)".*/\1/p')"; [ "${#PIN}" = 43 ] && return 0 ;; esac
    say "  - backsAIde antwortet auf Port ${HOME_PORT} noch nicht."
    return 1
  fi
  h="$(curl -fsS --max-time 15 "https://${DOMAIN}/v2/health" 2>/dev/null)"
  case "$h" in *'"ok":true'*) ;; *)
    # 9.1.0 (customer path test behind nginx): with a self-signed or non-matching certificate backsAIde does answer; say so.
    case "$(curl -kfsS --max-time 15 "https://${DOMAIN}/v2/health" 2>/dev/null)" in *'"ok":true'*)
      say "  - backsAIde antwortet unter https://${DOMAIN}, aber das Zertifikat ist nicht vertrauenswürdig (selbst ausgestellt oder passt nicht zur Adresse)."
      say "    Im Browser kommt eine Warnung, und Claude kann sich so nicht verbinden. Für beides ein echtes Zertifikat einrichten (certbot mit einer Domain)."
      CERT_UNTRUSTED=1; return 0 ;;
    esac
    say "  - https://${DOMAIN}/v2/health antwortet nicht. DNS, Router (Port 443 und 80), Zertifikat und Weiterleitung prüfen."; return 1 ;; esac
  m="$(curl -fsS --max-time 15 "https://${DOMAIN}/.well-known/oauth-protected-resource" 2>/dev/null)"
  case "$m" in *"\"https://${DOMAIN}/mcp\""*) ;; *) say "  - Die Anmeldung für Claude nennt nicht https://${DOMAIN}/mcp. Host-Header prüfen (Host = ${DOMAIN})."; return 1 ;; esac
  return 0
}
step "8. Prüfung"
PIN=""
if [ "$MODE" = home ]; then
  # Home network: check right here on this Mac, give the server up to about 40 seconds to start.
  ok=0
  for _ in $(seq 1 20); do check && { ok=1; break; }; sleep 2; done
  [ "$ok" = 1 ] || die "Prüfung fehlgeschlagen. Protokoll: $LOGDIR/backsaide2.log"
  say "backsAIde antwortet im Heimnetz."
fi
while [ "$MODE" != home ]; do
  a="$(ask "Enter drücken für die Prüfung über die Domain (oder s zum Überspringen): ")"
  case "$a" in s|S) say "Prüfung übersprungen. Später: curl https://${DOMAIN}/v2/health"; break ;; esac
  if check; then
    if [ "${CERT_UNTRUSTED:-0}" = 1 ]; then say "backsAIde antwortet unter https://${DOMAIN} (Zertifikat noch nicht vertrauenswürdig, siehe oben)."
    else say "backsAIde antwortet unter https://${DOMAIN} und die Claude-Anmeldung zeigt die richtige Adresse."; fi
    break
  fi
  say "Noch nicht so weit. Protokoll: $LOGDIR/backsaide2.log"
done

# 8.2: the secret is required only once the owner says the line is in (otherwise all visitors would look like
# 127.0.0.1 and share one counter of wrong tries).
if [ "$MODE" = proxy ] && [ "$SECRET_ON" = 0 ]; then
  if yes_no "Hast du die Zeile mit X-Backsaide-Proxy in deinen Webserver eingetragen (und ihn neu geladen)?"; then
    /usr/libexec/PlistBuddy -c "Add :EnvironmentVariables:BSA_PROXY_SECRET_FILE string $PROXY_SECRET_FILE" "$PLIST" || die "Dienst-Datei ließ sich nicht ändern: $PLIST"
    plutil -lint "$PLIST" >/dev/null || die "Dienst-Datei fehlerhaft: $PLIST"
    launchctl bootout system "$PLIST" 2>/dev/null
    launchctl bootstrap system "$PLIST" || die "Dienst startet nicht. Protokoll: $LOGDIR/backsaide2.log"
    say "backsAIde glaubt weitergegebene Absenderadressen jetzt nur noch mit dem Geheimnis des Webservers."
  else
    say "Dann vertraut backsAIde dem Webserver wie bisher (Warnung im Protokoll). Später: Zeile eintragen, Installer erneut starten."
  fi
fi

step "Fertig"
if [ "$MODE" = home ]; then
  IP="$(for i in en0 en1 en2; do ipconfig getifaddr "$i" 2>/dev/null; done | grep -E '^(192\.168|10)\.' | head -n1)"
  say "Adresse:        https://${DOMAIN}${P}${IP:+  oder  https://${IP}${P}}"
  say "Fingerabdruck:  ${PIN:0:4} ${PIN:4:4} ${PIN:8:4} ${PIN:12:4} …  (zum Vergleichen, steht auch in backsAIde unter Menü, Schlüssel, Reiter „Gerät verbinden“)"
  say "  Der Browser warnt beim ersten Aufruf, weil der Server sein Zertifikat selbst ausstellt: Details einblenden, Website besuchen."
  say "  Das Handy verbindest du per QR-Code (Menü, Schlüssel, Reiter „Gerät verbinden“). Im Router für diesen Mac"
  say "  am besten immer dieselbe IP-Adresse einstellen. Claude geht nur am Mac (Claude Code, Claude Desktop), siehe Anleitung."
  say "  Wichtig für MacBooks: backsAIde ist in jedem WLAN erreichbar, in dem der Mac gerade ist, also auch im Café oder Hotel"
  say "  (aus dem Internet nicht). Richte backsAIde jetzt gleich mit dem Einrichtungscode ein und schalte den Dienst unterwegs"
  say "  bei Bedarf ab: sudo launchctl bootout system $PLIST   (wieder an: sudo launchctl bootstrap system $PLIST)"
else
say "Adresse:        https://${DOMAIN}"
say "Für Claude:     https://${DOMAIN}/mcp  (in Claude: Einstellungen, Konnektoren, eigenen Konnektor hinzufügen)"
fi
say "Dienst:         sudo launchctl kickstart -k system/$LABEL   (neu starten)"
say "Protokoll:      $LOGDIR/backsaide2.log"
say "backsAIde ist freie Software (AGPL-3.0-or-later): kostenlos für alle, ohne Gewährleistung, soweit gesetzlich zulässig. Keine Telemetrie."
