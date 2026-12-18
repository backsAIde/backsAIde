#!/bin/bash
# backsAIde installer for a Linux server with its own domain (Debian, Ubuntu; for example a cloud server),
# or without a domain for the home network only (own certificate, apps trust its fingerprint; BSA_HOME=1 without asking).
# Start as root in the unpacked folder:  sudo bash install.sh
#
# It checks whether a web server already uses port 80/443 (nginx, Apache, Caddy, Traefik ...):
#  - none:  backsAIde answers on 443 itself, certificate from Let's Encrypt (acme.sh, check over port 80).
#  - found: backsAIde listens on 127.0.0.1 only; the installer prints a filled-in block for that web server
#           and checks at the end whether backsAIde answers over the domain. It never changes the web server itself.
set -uo pipefail
umask 022

HERE="$(cd "$(dirname "$0")" && pwd)"
F="$HERE/files"
ACME_VERSION="3.1.6"
ACME_SHA256="0d3f9000ac44a6331314742a88c475f79134e24fc991997883652adc59efc486"
BASE_URL="${BSA_BASE_URL:-https://github.com/backsAIde/backsAIde/releases/latest/download}"
# 8.4.0: the release files of the edition ("-JA" in the packages of backsAIde J/A, set by build-server-installers.mjs).
ASSET_SUFFIX=""
INTERNAL_PORT=8484
LOG=/var/log/backsaide-install.log

say() { printf '%s\n' "$*"; }
step() { printf '\n== %s ==\n' "$*"; }
die() { printf '\nFEHLER: %s\n' "$*" >&2; exit 1; }
ask() { local a; read -r -p "$1" a </dev/tty; printf '%s' "$a"; }
yes_no() { local a; a="$(ask "$1 [j/n] ")"; case "$a" in j|J|ja|Ja|y|Y) return 0 ;; *) return 1 ;; esac; }

[ "$(id -u)" = 0 ] || die "Bitte mit sudo starten: sudo bash install.sh"
command -v apt-get >/dev/null || die "Dieser Installer ist für Debian und Ubuntu (apt). Für andere Systeme siehe Anleitung, Abschnitt Cloudserver."
for f in backsaide2.service backsaide-run.sh backsaide-systemteile.sh backsaide2-cert-http.sh verify-release.cjs update-public-key.pem proxy-guide.sh "acme.sh-${ACME_VERSION}.tar.gz"; do
  [ -f "$F/$f" ] || die "Datei files/$f fehlt. Bitte das ganze Paket entpacken."
done
# The log holds the one-time setup code: readable by root only.
( umask 077; touch "$LOG" ) && chmod 600 "$LOG"
exec > >(tee -a "$LOG") 2>&1
# shellcheck source=../shared/proxy-guide.sh
. "$F/proxy-guide.sh"
say "backsAIde für Linux-Server. Protokoll: $LOG"
PROXY_SECRET=""
# 8.2 (D5): from now on backsAIde believes forwarded headers only with the secret (drop-in proxy-secret.conf).
enable_proxy_secret() {
  printf '[Service]\n# 8.2: forwarded headers count only with the secret the web server sends (X-Backsaide-Proxy).\nEnvironment=BSA_PROXY_SECRET_FILE=/etc/backsaide/proxy-secret\n' \
    >/etc/systemd/system/backsaide2.service.d/proxy-secret.conf
  systemctl daemon-reload
  systemctl restart backsaide2.service || say "Hinweis: Dienst startet nicht: sudo journalctl -u backsaide2 -n 50"
  say "backsAIde glaubt weitergegebene Absenderadressen jetzt nur noch mit dem Geheimnis des Webservers."
}
# The nginx entry for this domain was made by this installer (7.5.1, listed in /etc/backsaide/nginx-auto).
own_nginx_site() {
  [ -f /etc/backsaide/nginx-auto ] && grep -qxF "/etc/nginx/sites-available/backsaide-${DOMAIN}.conf" /etc/backsaide/nginx-auto \
    && [ -f "/etc/nginx/sites-available/backsaide-${DOMAIN}.conf" ] && command -v nginx >/dev/null
}

# --- 1. address ------------------------------------------------------------------------------------------
step "1. Adresse"
say "Für den Zugriff aus dem Internet braucht backsAIde eine eigene (Sub-)Domain, die schon auf diesen Server zeigt,"
say "zum Beispiel notizen.meine-firma.de. Ohne Domain (einfach Enter) läuft backsAIde nur im Heimnetz mit eigenem Zertifikat."
DOMAIN="${BSA_DOMAIN:-}"
[ -n "$DOMAIN" ] || [ "${BSA_HOME:-}" = 1 ] || DOMAIN="$(ask 'Domain für backsAIde (Enter = nur Heimnetz): ')"
DOMAIN="$(printf '%s' "$DOMAIN" | tr 'A-Z' 'a-z' | sed 's#^https\?://##; s#/.*$##')"
HOME_ONLY=0
if [ -z "$DOMAIN" ]; then
  HOME_ONLY=1
  DOMAIN="$(hostname | tr 'A-Z' 'a-z').local"
  say "Nur Heimnetz: kein Let's Encrypt, keine Portfreigabe. Der Claude-Konnektor in claude.ai geht so nicht, Claude am PC schon."
fi
case "$DOMAIN" in
  '' | *[!a-z0-9.-]* | .* | *..* | *.) die "Ungültige Domain: $DOMAIN" ;;
  *.*) ;;
  *) die "Ungültige Domain: $DOMAIN" ;;
esac
OWNER="${SUDO_USER:-}"
[ -n "$OWNER" ] && [ "$OWNER" != root ] || OWNER="$(ask 'Linux-Benutzer, der backsAIde verwaltet (nicht root): ')"
getent passwd "$OWNER" >/dev/null || die "Benutzer $OWNER gibt es nicht."

# --- 2. web server already there? ------------------------------------------------------------------------
step "2. Läuft hier schon ein Webserver?"
command -v ss >/dev/null || apt-get install -y iproute2 >/dev/null
# Lines held by backsAIde itself (an update of an existing direct install) are not a foreign web server.
not_ours() {
  local line pid owner
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    pid="$(printf '%s' "$line" | grep -o 'pid=[0-9]*' | head -n1 | cut -d= -f2)"
    owner=""
    [ -n "$pid" ] && owner="$(ps -o user= -p "$pid" 2>/dev/null | tr -d ' ')"
    [ "$owner" = backsaide ] || printf '%s\n' "$line"
  done
}
if [ "$HOME_ONLY" = 1 ]; then
  # Home network: no web server question. Port 443 when free, otherwise 8443.
  HOME_PORT=443
  [ -n "$(ss -ltnpH 'sport = :443' 2>/dev/null | not_ours)" ] && HOME_PORT=8443
  [ -n "$(ss -ltnpH "sport = :$HOME_PORT" 2>/dev/null | not_ours)" ] && die "Port 443 und 8443 sind belegt. Bitte erst klären, welches Programm sie benutzt: sudo ss -ltnp"
  say "backsAIde nimmt Port ${HOME_PORT}."
fi
users80="$(ss -ltnpH 'sport = :80' 2>/dev/null | not_ours)"
users443="$(ss -ltnpH 'sport = :443' 2>/dev/null | not_ours)"
found=""
for name in nginx apache2 httpd caddy traefik haproxy lighttpd docker-proxy; do
  if printf '%s\n%s' "$users80" "$users443" | grep -q "\"$name\""; then found="$name"; break; fi
done
busy=0
[ -n "$users80$users443" ] && busy=1
if [ "$HOME_ONLY" = 1 ]; then
  :
elif [ "$busy" = 1 ]; then
  say "Port 80 oder 443 ist belegt${found:+ (erkannt: $found)}."
  [ "$found" = docker-proxy ] && say "Der Port gehört einem Docker-Container. Läuft dort dein Webserver (z. B. nginx, Traefik), wähle ihn unten aus."
else
  say "Port 80 und 443 sind frei. Es läuft kein Webserver."
fi
MODE=direct
SERVICE=""
[ "$HOME_ONLY" = 1 ] && MODE=home
# 9.1.12 (Pi with Homematic, 17.12.2026): only port 80 taken (CCU page, lighttpd) and 443 free. That is no reason for
# the web server way: backsAIde takes 443 itself and gets its certificate over a DNS record, port 80 stays as it is.
DNS_ONLY=0
if [ "$MODE" != home ] && [ -n "$users80" ] && [ -z "$users443" ]; then
  say "Nur Port 80 ist belegt, Port 443 ist frei."
  if yes_no "backsAIde direkt auf Port 443 einrichten (Zertifikat über einen DNS-Eintrag, Port 80 bleibt beim anderen Programm)?"; then
    busy=0
    DNS_ONLY=1
  fi
fi
if [ "$MODE" = home ] || [ "$DNS_ONLY" = 1 ]; then
  :
elif [ "$busy" = 1 ] || yes_no "Soll backsAIde trotzdem hinter einem Webserver laufen, den du selbst betreibst?"; then
  if [ "$busy" = 1 ] && ! yes_no "Läuft auf diesem Server ein Webserver (zum Beispiel für deine Webseite)?"; then
    die "Port 80/443 ist belegt, aber nicht von einem Webserver. Bitte erst klären, welches Programm den Port benutzt: sudo ss -ltnp"
  fi
  MODE=proxy
  say "Welcher Webserver?"
  say "  1) nginx   2) Apache   3) Caddy   4) Traefik   5) anderer   6) weiß nicht"
  case "$found" in nginx) def=1 ;; apache2|httpd) def=2 ;; caddy) def=3 ;; traefik) def=4 ;; *) def=6 ;; esac
  choice="$(ask "Auswahl [$def]: ")"
  choice="${choice:-$def}"
  case "$choice" in 1) SERVICE=nginx ;; 2) SERVICE=apache ;; 3) SERVICE=caddy ;; 4) SERVICE=traefik ;; 5) SERVICE=other ;; *) SERVICE=unknown ;; esac
fi
# 7.5.1 (installer test on a test VM): nginx was chosen but not installed, and the check at the end waited forever.
NGINX_AUTO=0
if [ "$MODE" = proxy ]; then
  have_ws=1
  case "$SERVICE" in
    nginx) command -v nginx >/dev/null || have_ws=0 ;;
    apache) command -v apache2 >/dev/null || command -v httpd >/dev/null || have_ws=0 ;;
    caddy) command -v caddy >/dev/null || have_ws=0 ;;
  esac
  if [ "$have_ws" = 0 ]; then
    say "Den gewählten Webserver ($SERVICE) gibt es auf diesem Server nicht."
    [ "$busy" = 0 ] && say "  1) backsAIde ohne eigenen Webserver einrichten: es antwortet selbst auf 443 (empfohlen, einfacher)"
    [ "$SERVICE" = nginx ] && say "  2) nginx jetzt installieren und für backsAIde einrichten (Zertifikat über certbot)"
    say "  3) abbrechen"
    def=3; [ "$busy" = 0 ] && def=1
    c="$(ask "Auswahl [$def]: ")"
    case "${c:-$def}" in
      1) [ "$busy" = 0 ] || die "Port 80/443 ist belegt. Bitte erst klären, welches Programm ihn benutzt: sudo ss -ltnp"; MODE=direct; SERVICE="" ;;
      2) [ "$SERVICE" = nginx ] || die "Das kann der Installer nur für nginx. Bitte $SERVICE erst selbst installieren."; NGINX_AUTO=1 ;;
      *) die "Abgebrochen. Erst den Webserver installieren, dann den Installer noch einmal starten." ;;
    esac
  fi
fi
# 7.5.1: how Let's Encrypt checks the domain. Port 80 (default) or a DNS record: then port 80 can stay closed, the
# provider's API key is asked here (not shown, not logged) and kept by acme.sh only (root, 0600).
CERT_METHOD=http
DNS_VAR=""
DNS_TOKEN=""
if [ "$MODE" = direct ]; then
  say "Wie soll Let's Encrypt prüfen, dass ${DOMAIN} dir gehört?"
  say "  1) über Port 80 (Standard; Port 80 muss aus dem Internet erreichbar sein, auch bei jeder Erneuerung)"
  say "  2) über einen DNS-Eintrag (Port 80 bleibt zu; braucht einen API-Schlüssel deines DNS-Anbieters)"
  if [ "$DNS_ONLY" = 1 ]; then
    say "Port 80 gehört einem anderen Programm: es geht nur über den DNS-Eintrag (2)."
    c=2
  else
    c="$(ask 'Auswahl [1]: ')"
  fi
  if [ "${c:-1}" = 2 ]; then
    say "DNS-Anbieter: 1) ipv64.net   2) DuckDNS   3) Cloudflare   4) deSEC (dedyn.io)"
    case "$(ask 'Auswahl: ')" in
      1) CERT_METHOD=dns_ipv64; DNS_VAR=IPv64_Token ;;
      2) CERT_METHOD=dns_duckdns; DNS_VAR=DuckDNS_Token ;;
      3) CERT_METHOD=dns_cf; DNS_VAR=CF_Token ;;
      4) CERT_METHOD=dns_desec; DNS_VAR=DEDYN_TOKEN ;;
      *) die "Unbekannte Auswahl." ;;
    esac
    read -r -s -p "API-Schlüssel des Anbieters (wird nicht angezeigt): " DNS_TOKEN </dev/tty
    printf '\n'
    [[ "$DNS_TOKEN" =~ ^[A-Za-z0-9._-]{8,200}$ ]] || die "Der Schlüssel sieht nicht richtig aus (8 bis 200 Zeichen, Buchstaben, Ziffern, . _ -)."
  fi
fi

# --- 3. Node.js ------------------------------------------------------------------------------------------
step "3. Node.js"
apt-get update >/dev/null 2>&1
apt-get install -y nodejs curl ca-certificates openssl tar xz-utils socat >/dev/null 2>&1 || die "Pakete konnten nicht installiert werden (apt)."
# 7.5.0: the server needs Node.js 22.13 or newer (its built-in SQLite, node:sqlite).
# 9.1.1: set by scripts/build-server-installers.mjs when packing (fixed Node version and SHA-256 per architecture).
NODE_VERSION=""
NODE_SHA256_LINUX_X64=""
NODE_SHA256_LINUX_ARM64=""
node_ok() { "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' >/dev/null 2>&1; }
if ! node_ok node; then
  # Debian 12 and Ubuntu 24.04 ship Node 18. Then the official Node 22 (LTS) from nodejs.org, checked against its SHA256 list.
  case "$(uname -m)" in x86_64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) die "Node.js 22.13+ fehlt und für $(uname -m) gibt es hier keinen automatischen Weg. Bitte Node.js 22.13 oder neuer installieren." ;; esac
  say "apt liefert nur Node.js $(node -v 2>/dev/null). Ich installiere Node.js 22 (LTS) von nodejs.org nach /opt/nodejs."
  nd="$(mktemp -d)"
  if [ -n "$NODE_VERSION" ]; then
    # 9.1.1: the package pins the version and its SHA-256, so the hash does not come from the same server as the file.
    case "$arch" in x64) sum="$NODE_SHA256_LINUX_X64" ;; *) sum="$NODE_SHA256_LINUX_ARM64" ;; esac
    file="node-${NODE_VERSION}-linux-${arch}.tar.xz"
    curl --proto '=https' --proto-redir '=https' -fsSL --max-time 300 -o "$nd/$file" "https://nodejs.org/dist/$NODE_VERSION/$file" || die "Node.js nicht ladbar."
    (cd "$nd" && echo "$sum  $file" | sha256sum -c --quiet -) || die "Prüfsumme von Node.js stimmt nicht."
  else
    # Source tree only (not packed): the newest Node 22, checked against the SHA256 list of nodejs.org.
    curl --proto '=https' --proto-redir '=https' -fsSL --max-time 60 -o "$nd/SHASUMS256.txt" https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt || die "Liste von nodejs.org nicht ladbar."
    file="$(grep -oE "node-v22\.[0-9]+\.[0-9]+-linux-${arch}\.tar\.xz" "$nd/SHASUMS256.txt" | head -1)"
    [ -n "$file" ] || die "Kein passendes Node.js-Paket gefunden."
    curl --proto '=https' --proto-redir '=https' -fsSL --max-time 300 -o "$nd/$file" "https://nodejs.org/dist/latest-v22.x/$file" || die "Node.js nicht ladbar."
    (cd "$nd" && grep " $file\$" SHASUMS256.txt | sha256sum -c --quiet -) || die "Prüfsumme von Node.js stimmt nicht."
  fi
  rm -rf /opt/nodejs && mkdir -p /opt/nodejs && tar -xJf "$nd/$file" -C /opt/nodejs --strip-components=1 --no-same-owner && chown -R root:root /opt/nodejs
  ln -sf /opt/nodejs/bin/node /usr/local/bin/node
  rm -rf "$nd"
  hash -r
  node_ok /usr/local/bin/node || die "Node.js 22 ließ sich nicht einrichten."
fi
say "Node.js $(node -v) ist da."

# 7.5.1 (installer test on a test VM): the domain still pointed at another backsAIde (the Pi), and nothing warned. Not on an
# update of this server (its own service answers there then).
if [ "$MODE" != home ] && ! systemctl is-active --quiet backsaide2.service 2>/dev/null; then
  other="$(curl -fsS --max-time 8 "https://${DOMAIN}/v2/health" 2>/dev/null)"
  case "$other" in
    *'"protocol"'*)
      say "Achtung: Unter https://${DOMAIN} antwortet schon ein anderer backsAIde-Server."
      say "Zeigst du Domain oder Router auf diesen Rechner um, ist der andere von außen nicht mehr erreichbar (Handy, Claude)."
      yes_no "Trotzdem hier einrichten?" || die "Abgebrochen. Für einen zweiten Server eine eigene (Sub-)Domain nehmen."
      ;;
  esac
fi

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
VERSION="$(node "$F/verify-release.cjs" "$tmp/manifest.json" "$tmp/backsaide-server.cjs" "$F/update-public-key.pem" "${BSA_EXPECTED_VERSION:-}")" \
  || die "Signatur oder Prüfsumme des Programms stimmt nicht. Installation abgebrochen."

id backsaide >/dev/null 2>&1 || useradd --system --home /var/lib/backsaide2 --shell /usr/sbin/nologin backsaide
install -d -o backsaide -g backsaide -m 0700 /var/lib/backsaide2
# Folder of the daily backup (the service may write only here and in its data folder).
install -d -m 0755 /var/backups
install -d -o backsaide -g backsaide -m 0700 /var/backups/backsaide2
install -d -o backsaide -g backsaide -m 0755 /opt/backsaide2
install -o backsaide -g backsaide -m 0644 "$tmp/backsaide-server.cjs" /opt/backsaide2/backsaide-server.cjs
install -o backsaide -g backsaide -m 0644 "$tmp/manifest.json" /opt/backsaide2/backsaide-server.cjs.manifest.json
# Start wrapper, signature check and public key belong to root: the service (which may replace its program for updates)
# cannot change what checks the program before every start.
install -d -o root -g root -m 0755 /usr/local/lib/backsaide2
install -o root -g root -m 0755 "$F/backsaide-run.sh" /usr/local/lib/backsaide2/backsaide-run
install -o root -g root -m 0644 "$F/verify-release.cjs" /usr/local/lib/backsaide2/verify-release.cjs
# 8.3.0: the admin's command for new system parts of the Agenten-Cockpit (the server shows it, never runs it).
install -o root -g root -m 0755 "$F/backsaide-systemteile.sh" /usr/local/sbin/backsaide-systemteile
rm -f /usr/local/lib/backsaide2/backsaide-system-update /etc/systemd/system/backsaide2.service.d/system-update.conf
install -o root -g root -m 0644 "$F/update-public-key.pem" /usr/local/lib/backsaide2/update-public-key.pem
# Version floor: no older signed release may start on this server any more.
printf '%s\n' "$VERSION" >/usr/local/lib/backsaide2/min-version && chmod 0644 /usr/local/lib/backsaide2/min-version
# A fresh program: no previous one (perhaps from before 5.0, without a signature file) and no pending update to roll back to.
rm -f /opt/backsaide2/backsaide-run /opt/backsaide2/backsaide-server.cjs.prev /opt/backsaide2/backsaide-server.cjs.prev.manifest.json /var/lib/backsaide2/meta/update-pending
install -d -m 0755 /etc/backsaide /etc/backsaide/tls
printf '%s\n' "$DOMAIN" >/etc/backsaide/domain
printf '%s\n' "$OWNER" >/etc/backsaide/user
install -m 0644 "$F/backsaide2.service" /etc/systemd/system/backsaide2.service
install -d -m 0755 /etc/systemd/system/backsaide2.service.d
# A second run may switch the mode: leftovers of the other one would keep the wrong port or certificate.
rm -f /etc/systemd/system/backsaide2.service.d/cert.conf /etc/systemd/system/backsaide2.service.d/proxy.conf /etc/systemd/system/backsaide2.service.d/home.conf
[ "$MODE" = proxy ] || rm -f /etc/systemd/system/backsaide2.service.d/proxy-secret.conf
# Node.js from /opt/nodejs (Debian 12, Ubuntu 24.04) has to be found by the service as well.
[ -x /usr/local/bin/node ] && printf '[Service]\nEnvironment=BSA_NODE=/usr/local/bin/node\n' >/etc/systemd/system/backsaide2.service.d/node.conf

# --- 5a. direct: own certificate on 443 ------------------------------------------------------------------
if [ "$MODE" = direct ]; then
  step "5. Zertifikat (Let's Encrypt)"
  if [ ! -x /opt/backsaide-acme/acme.sh ]; then
    cp "$F/acme.sh-${ACME_VERSION}.tar.gz" "$tmp/acme.tgz"
    echo "${ACME_SHA256}  $tmp/acme.tgz" | sha256sum -c --quiet - || die "Prüfsumme von acme.sh stimmt nicht."
    mkdir -p /opt/backsaide-acme
    tar -xzf "$tmp/acme.tgz" -C /opt/backsaide-acme --strip-components=1
    chmod 0755 /opt/backsaide-acme/acme.sh
  fi
  install -m 0755 "$F/backsaide2-cert-http.sh" /usr/local/sbin/backsaide2-cert
  printf '%s\n' "$CERT_METHOD" >/etc/backsaide/cert-method
  if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
    if [ "$CERT_METHOD" = http ]; then
      ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null && say "Firewall (ufw): 80 und 443 geöffnet."
    else
      ufw allow 443/tcp >/dev/null && say "Firewall (ufw): 443 geöffnet. Port 80 öffnet backsAIde nicht."
    fi
  fi
  if [ "$CERT_METHOD" = http ]; then
    say "Port 80 muss für die Prüfung von Let's Encrypt kurz aus dem Internet erreichbar sein (auch bei jeder Erneuerung)."
  else
    say "Let's Encrypt prüft über einen DNS-Eintrag (${CERT_METHOD#dns_}). backsAIde braucht Port 80 nicht, die Erneuerung läuft genauso."
  fi
  cat >/etc/systemd/system/backsaide2.service.d/cert.conf <<'UNIT'
[Unit]
ConditionFileNotEmpty=/etc/backsaide/tls/fullchain.pem
UNIT
  cat >/etc/systemd/system/backsaide2-cert.service <<'UNIT'
[Unit]
Description=backsAIde: issue or renew the HTTPS certificate
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/backsaide2-cert
Environment=HOME=/root
UNIT
  cat >/etc/systemd/system/backsaide2-cert.timer <<'UNIT'
[Unit]
Description=backsAIde: check the HTTPS certificate every 12 hours

[Timer]
OnBootSec=5min
OnUnitActiveSec=12h

[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload
  systemctl enable backsaide2.service backsaide2-cert.timer >/dev/null 2>&1
  systemctl start backsaide2-cert.timer
  if [ "$CERT_METHOD" = http ]; then
    /usr/local/sbin/backsaide2-cert || die "Zertifikat konnte nicht ausgestellt werden. Zeigt die Domain $DOMAIN auf diesen Server, und ist Port 80 aus dem Internet erreichbar? Danach: sudo backsaide2-cert"
  else
    # The key goes to acme.sh once (it keeps it in its own root-only file for renewals) and is then forgotten here.
    # Exported in a subshell, not as an argument of env: an argument would be visible in ps (security review 7.5.1).
    ( export "$DNS_VAR=$DNS_TOKEN"; /usr/local/sbin/backsaide2-cert ) || die "Zertifikat konnte nicht ausgestellt werden. Stimmt der API-Schlüssel, und verwaltet dieser Anbieter die Domain $DOMAIN? Danach erneut: sudo bash install.sh"
    DNS_TOKEN=""
  fi
fi

# --- 5c. home network only: own certificate ----------------------------------------------------------------
if [ "$MODE" = home ]; then
  step "5. Eigenes Zertifikat (nur Heimnetz)"
  cat >/etc/systemd/system/backsaide2.service.d/home.conf <<UNIT
[Service]
# Home network only: the server makes its own certificate; apps trust it by its fingerprint (QR code).
Environment=BSA_PORT=${HOME_PORT}
Environment=BSA_TLS_CERT=
Environment=BSA_TLS_KEY=
Environment=BSA_SELF_TLS=1
# Reading the own network addresses (for the certificate and the QR code) needs netlink.
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
UNIT
  systemctl disable --now backsaide2-cert.timer >/dev/null 2>&1 || true
  if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
    ufw allow "${HOME_PORT}/tcp" >/dev/null && say "Firewall (ufw): ${HOME_PORT} geöffnet. Am Router nichts freigeben."
  fi
  systemctl daemon-reload
  systemctl enable backsaide2.service >/dev/null 2>&1
fi

# --- 5b. behind the owner's web server -------------------------------------------------------------------
if [ "$MODE" = proxy ]; then
  step "5. backsAIde hinter deinem Webserver"
  cat >/etc/systemd/system/backsaide2.service.d/proxy.conf <<UNIT
[Service]
# Behind the owner's web server: only reachable on this machine, the web server does HTTPS.
Environment=BSA_HOST=127.0.0.1
Environment=BSA_PORT=${INTERNAL_PORT}
Environment=BSA_TLS_CERT=
Environment=BSA_TLS_KEY=
Environment=BSA_PUBLIC_URL=https://${DOMAIN}
Environment=BSA_TRUST_PROXY=1
UNIT
  # 8.2 (security review 8.2, D5): a shared secret the web server sends (X-Backsaide-Proxy), so no other program on this
  # machine can fake visitor addresses. The service reads it (root:backsaide 0640); nginx includes it from a root-only file.
  ensure_proxy_secret /etc/backsaide/proxy-secret backsaide || die "Geheimnis für den Webserver ließ sich nicht erzeugen (openssl)."
  PROXY_SECRET="$(head -n 1 /etc/backsaide/proxy-secret)"
  ( umask 077; printf '# backsAIde 8.2: proves to backsAIde that a request comes from this nginx (root only).\nproxy_set_header X-Backsaide-Proxy "%s";\n' "$PROXY_SECRET" >/etc/backsaide/nginx-proxy-secret.conf )
  chown root:root /etc/backsaide/nginx-proxy-secret.conf && chmod 0600 /etc/backsaide/nginx-proxy-secret.conf
  # No own certificate behind a web server: an old renewal timer would fight the web server for port 80.
  systemctl disable --now backsaide2-cert.timer >/dev/null 2>&1 || true
  systemctl daemon-reload
  systemctl enable backsaide2.service >/dev/null 2>&1
fi

# 8.2 (security review 8.2, D1): a server with the Agenten-Cockpit gets the root launcher instead of the sudo rule;
# the service keeps its full hardening (the drop-in agenten-cockpit.conf of 7.1 to 8.1 goes).
if [ -x /usr/local/libexec/backsaide-term ] || [ -e /etc/systemd/system/backsaide2.service.d/agenten-cockpit.conf ]; then
  step "Agenten-Cockpit aktualisieren"
  if [ -f "$HERE/agenten-cockpit/install-agenten-cockpit.sh" ]; then
    sh "$HERE/agenten-cockpit/install-agenten-cockpit.sh" --update || say "Hinweis: Agenten-Cockpit nicht aktualisiert. Später: cd $HERE/agenten-cockpit && sudo sh install-agenten-cockpit.sh --update"
  else
    say "Hinweis: Ordner agenten-cockpit fehlt im Paket, das Agenten-Cockpit bleibt auf dem alten Stand."
  fi
fi

step "6. Server starten"
# Before the setup every start makes a new code: a leftover file of the last start would show an invalid code (second run).
[ -e /var/lib/backsaide2/keys.json ] || rm -f /var/lib/backsaide2/einrichtungscode.txt
systemctl restart backsaide2.service || die "Dienst startet nicht: sudo journalctl -u backsaide2 -n 50"
[ -e /var/lib/backsaide2/keys.json ] || for _ in $(seq 1 30); do [ -s /var/lib/backsaide2/einrichtungscode.txt ] && break; sleep 1; done
# The access key is not made here: the owner types this one-time code in the browser and gets the key there, on their own computer.
read_setup_code() {
  local f="$1" c
  [ -f "$f" ] && [ ! -L "$f" ] || return 0
  c="$(head -c 64 "$f" | head -n 1)"
  [[ "$c" =~ ^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$ ]] && printf '%s' "$c"
}
SETUP_CODE=""
[ -e /var/lib/backsaide2/keys.json ] || SETUP_CODE="$(read_setup_code /var/lib/backsaide2/einrichtungscode.txt)"

# --- 7. instructions for the web server, then the check ---------------------------------------------------
if [ "$NGINX_AUTO" = 1 ]; then
  # 7.5.1: nginx was not there and the owner asked the installer to set it up. Only our own files (marked in
  # /etc/backsaide/nginx-auto, so the uninstaller removes exactly these); the same block as the guide.
  step "7. nginx für backsAIde einrichten"
  apt-get install -y nginx certbot python3-certbot-nginx >/dev/null 2>&1 || die "nginx oder certbot ließ sich nicht installieren (apt)."
  cat >/etc/nginx/conf.d/backsaide-upgrade.conf <<'NG'
# backsAIde: live connections (WebSocket) through nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      '';
}
NG
  cat >"/etc/nginx/sites-available/backsaide-${DOMAIN}.conf" <<NG
server {
    listen 80;
    server_name ${DOMAIN};
    client_max_body_size 310m;
    location / {
        proxy_pass http://127.0.0.1:${INTERNAL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$connection_upgrade;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        include /etc/backsaide/nginx-proxy-secret.conf;
        proxy_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }
}
NG
  ln -sf "/etc/nginx/sites-available/backsaide-${DOMAIN}.conf" "/etc/nginx/sites-enabled/backsaide-${DOMAIN}.conf"
  printf '%s\n' "/etc/nginx/conf.d/backsaide-upgrade.conf" "/etc/nginx/sites-available/backsaide-${DOMAIN}.conf" "/etc/nginx/sites-enabled/backsaide-${DOMAIN}.conf" >/etc/backsaide/nginx-auto
  nginx -t >/dev/null 2>&1 || die "nginx-Konfiguration fehlerhaft: sudo nginx -t"
  systemctl reload nginx || systemctl restart nginx || die "nginx startet nicht: sudo journalctl -u nginx -n 50"
  if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
    ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null && say "Firewall (ufw): 80 und 443 geöffnet."
  fi
  say "Das Zertifikat stellt Let's Encrypt aus (certbot prüft über Port 80, der aus dem Internet erreichbar sein muss)."
  say "Nutzungsbedingungen von Let's Encrypt: https://letsencrypt.org/repository/"
  yes_no "Stimmst du ihnen zu?" || die "Ohne Zustimmung kein Zertifikat. Später: sudo certbot --nginx -d ${DOMAIN} --redirect"
  certbot --nginx -d "$DOMAIN" --redirect --agree-tos --register-unsafely-without-email --non-interactive >/dev/null 2>&1 \
    || die "Zertifikat konnte nicht ausgestellt werden. Zeigt ${DOMAIN} auf diesen Server, und ist Port 80 erreichbar? Danach: sudo certbot --nginx -d ${DOMAIN} --redirect"
  say "nginx ist eingerichtet, mit Zertifikat. certbot erneuert es selbst."
  enable_proxy_secret
elif [ "$MODE" = proxy ] && [ "$SERVICE" = nginx ] && own_nginx_site; then
  # 8.2: an update of a server whose nginx entry the installer made itself (7.5.1): the secret goes into that entry.
  step "7. nginx-Eintrag von backsAIde aktualisieren"
  site="/etc/nginx/sites-available/backsaide-${DOMAIN}.conf"
  if ! grep -q 'nginx-proxy-secret.conf' "$site"; then
    cp -p "$site" "$site.vor-8.2"
    sed -i 's#^\([[:space:]]*\)proxy_set_header X-Forwarded-Proto \$scheme;#&\n\1include /etc/backsaide/nginx-proxy-secret.conf;#' "$site"
  fi
  if nginx -t >/dev/null 2>&1 && systemctl reload nginx; then
    rm -f "$site.vor-8.2"
    enable_proxy_secret
  else
    [ -f "$site.vor-8.2" ] && mv -f "$site.vor-8.2" "$site" && systemctl reload nginx >/dev/null 2>&1
    say "Hinweis: nginx-Eintrag nicht geändert (nginx -t meldet einen Fehler). backsAIde vertraut nginx wie bisher."
  fi
elif [ "$MODE" = proxy ]; then
  step "7. Eintrag in deinem Webserver"
  say "backsAIde läuft jetzt intern auf http://127.0.0.1:${INTERNAL_PORT}. Richte im Webserver für ${DOMAIN} eine"
  say "Weiterleitung dorthin ein. Wichtig: den echten Namen (Host) und die Absenderadresse (X-Forwarded-For) weitergeben,"
  say "keine Pufferung (Live-Aktualisierung), lange Zeitlimits und Uploads bis 310 MB erlauben."
  proxy_guide "$SERVICE" "$DOMAIN" "$INTERNAL_PORT" "$PROXY_SECRET"
  say ""
  say "Neu seit 8.2: die Zeile mit X-Backsaide-Proxy (bei nginx: include /etc/backsaide/nginx-proxy-secret.conf;)."
  say "Erst damit glaubt backsAIde die weitergegebene Absenderadresse; andere Programme auf diesem Server können sie dann nicht vortäuschen."
  say ""
  say "Wenn der Eintrag fertig ist (mit HTTPS), prüfe ich, ob backsAIde über die Domain antwortet."
fi

check() {
  local h m
  if [ "$MODE" = home ]; then
    h="$(curl -ksS --max-time 15 "https://127.0.0.1:${HOME_PORT}/v2/health" 2>/dev/null)"
    case "$h" in *'"pin":"'*) PIN="$(printf '%s' "$h" | sed -n 's/.*"pin":"\([A-Za-z0-9_-]*\)".*/\1/p')"; return 0 ;; esac
    say "  - backsAIde antwortet auf Port ${HOME_PORT} noch nicht."
    return 1
  fi
  h="$(curl -fsS --max-time 15 "https://${DOMAIN}/v2/health" 2>/dev/null)"
  case "$h" in *'"ok":true'*) ;; *)
    # 9.1.0 (customer path test behind nginx): with a self-signed or non-matching certificate backsAIde does answer; say what
    # is wrong instead of failing for ever.
    case "$(curl -kfsS --max-time 15 "https://${DOMAIN}/v2/health" 2>/dev/null)" in *'"ok":true'*)
      say "  - backsAIde antwortet unter https://${DOMAIN}, aber das Zertifikat ist nicht vertrauenswürdig (selbst ausgestellt oder passt nicht zur Adresse)."
      say "    Im Browser kommt eine Warnung, und Claude kann sich so nicht verbinden. Für beides ein echtes Zertifikat einrichten (certbot mit einer Domain)."
      CERT_UNTRUSTED=1; return 0 ;;
    esac
    say "  - https://${DOMAIN}/v2/health antwortet nicht. DNS, HTTPS-Zertifikat und Weiterleitung prüfen."; return 1 ;; esac
  m="$(curl -fsS --max-time 15 "https://${DOMAIN}/.well-known/oauth-protected-resource" 2>/dev/null)"
  case "$m" in *"\"https://${DOMAIN}/mcp\""*) ;; *) say "  - Die Anmeldung für Claude nennt nicht https://${DOMAIN}/mcp. Host-Header prüfen (Host = ${DOMAIN})."; return 1 ;; esac
  return 0
}
step "8. Prüfung"
while true; do
  # The owner's own web server: wait for the entry. One the installer set up itself (7.5.1) is checked at once.
  manual=0
  [ "$MODE" = proxy ] && [ "$NGINX_AUTO" = 0 ] && manual=1
  [ "$manual" = 1 ] && ask "Enter drücken, wenn der Webserver eingerichtet ist (oder s zum Überspringen): " | grep -qi '^s' && { say "Prüfung übersprungen. Später: curl https://${DOMAIN}/v2/health"; break; }
  ok=0
  # The server needs a few seconds after (re)start; try for about 40 seconds before giving up.
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    if check; then ok=1; break; fi
    [ "$manual" = 1 ] && break
    sleep 2
  done
  if [ "$ok" = 1 ]; then
    if [ "$MODE" = home ]; then say "backsAIde antwortet im Heimnetz."
    elif [ "${CERT_UNTRUSTED:-0}" = 1 ]; then say "backsAIde antwortet unter https://${DOMAIN} (Zertifikat noch nicht vertrauenswürdig, siehe oben)."
    else say "backsAIde antwortet unter https://${DOMAIN} und die Claude-Anmeldung zeigt die richtige Adresse."; fi
    break
  fi
  [ "$manual" = 0 ] && die "Prüfung fehlgeschlagen. Protokoll: sudo journalctl -u backsaide2 -n 50"
  say "Noch nicht so weit. Eintrag prüfen, dann nochmal."
done

# 8.2: the owner's own web server: the secret is required only once the owner says the line is in (otherwise all
# visitors would look like 127.0.0.1 and share one counter of wrong tries).
if [ "$MODE" = proxy ] && [ ! -f /etc/systemd/system/backsaide2.service.d/proxy-secret.conf ]; then
  if yes_no "Hast du die Zeile mit X-Backsaide-Proxy in deinen Webserver eingetragen (und ihn neu geladen)?"; then
    enable_proxy_secret
  else
    say "Dann vertraut backsAIde dem Webserver wie bisher (Warnung im Protokoll). Später: Zeile eintragen, Installer erneut starten."
  fi
fi

step "Fertig"
P=""
if [ "$MODE" = home ]; then
  [ "$HOME_PORT" = 443 ] || P=":${HOME_PORT}"
  IP="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^(192\.168|10)\.' | head -n1)"
  say "Adresse:        https://${DOMAIN}${P}${IP:+  oder  https://${IP}${P}}"
  say "Fingerabdruck:  ${PIN:0:4} ${PIN:4:4} ${PIN:8:4} ${PIN:12:4} …  (zum Vergleichen, steht auch in backsAIde unter Menü, Schlüssel, Reiter „Gerät verbinden“)"
  say "  Der Browser warnt beim ersten Aufruf, weil der Server sein Zertifikat selbst ausstellt: Erweitert, Weiter."
  say "  Das Handy verbindest du per QR-Code (Menü, Schlüssel, Reiter „Gerät verbinden“). Im Router für diesen Rechner"
  say "  am besten immer dieselbe IP-Adresse einstellen. Claude geht nur am PC (Claude Code, Claude Desktop), siehe Anleitung."
else
say "Adresse:        https://${DOMAIN}"
say "Für Claude:     https://${DOMAIN}/mcp  (in Claude: Einstellungen, Konnektoren, eigenen Konnektor hinzufügen)"
fi
if [ -n "$SETUP_CODE" ]; then
  say "Einrichtungscode: ${SETUP_CODE}"
  say "  Öffne https://${DOMAIN}${P} im Browser auf deinem eigenen Rechner und gib den Code ein. Dort bekommst du deinen"
  say "  Zugangsschlüssel: aufschreiben oder als Datei speichern, dann gleich damit anmelden. Auf dem Server wird er nicht gespeichert."
  say "  Nach einem Neustart vor der Einrichtung gilt ein neuer Code: sudo cat /var/lib/backsaide2/einrichtungscode.txt"
elif [ -e /var/lib/backsaide2/keys.json ]; then
  say "backsAIde war schon eingerichtet: der bisherige Schlüssel gilt weiter."
else
  say "Der Server ist noch nicht bereit. Protokoll: sudo journalctl -u backsaide2 -n 50"
fi
say "backsAIde ist freie Software (AGPL-3.0-or-later): kostenlos für alle, ohne Gewährleistung, soweit gesetzlich zulässig. Keine Telemetrie."
