#!/bin/bash
# Prints the filled-in block for the owner's web server (shared by the Linux and the Mac installer).
# Usage: . proxy-guide.sh; proxy_guide <nginx|apache|caddy|traefik|other|unknown> <domain> <internal port> [<proxy secret> [<nginx include>]]
# 8.2 (security review 8.2, D5): with a proxy secret (Linux and Mac installer) the block also sends it as
# X-Backsaide-Proxy. nginx takes it from a root-only include file (Linux: /etc/backsaide/nginx-proxy-secret.conf);
# with "-" as include (Mac: nginx from Homebrew often runs as the user) the value itself is printed, like for the others.

# 8.2 (security review 8.2, D5): makes sure <file> holds the proxy secret (one line of 64 hex characters; anything else,
# a symlink too, is replaced by a new one) and only root and <group> can read it (root:<group> 0640).
# Usage: ensure_proxy_secret <file> <group> || die ...   (fails when openssl or chown fails)
ensure_proxy_secret() {
  local file="$1" group="$2" s=""
  [ -f "$file" ] && [ ! -L "$file" ] && s="$(head -c 600 "$file" | head -n 1)"
  if ! [[ "$s" =~ ^[a-f0-9]{64}$ ]]; then
    rm -f "$file"
    ( umask 077; openssl rand -hex 32 >"$file" ) || return 1
  fi
  chown "root:$group" "$file" && chmod 0640 "$file"
}

proxy_guide() {
  local SERVICE="$1" DOMAIN="$2" INTERNAL_PORT="$3" SECRET="${4:-}" NG_INCLUDE="${5:-/etc/backsaide/nginx-proxy-secret.conf}"
  local NG_SECRET="" AP_SECRET="" CA_SECRET="" TR_SECRET="" OT_SECRET=""
  # 9.1.0 (customer path test behind nginx): Let's Encrypt gives no certificate for a bare IP address; say so instead of certbot.
  local NG_CERT="sudo apt install certbot python3-certbot-nginx     (falls noch nicht da)
sudo certbot --nginx -d ${DOMAIN} --redirect"
  local AP_CERT="sudo apt install certbot python3-certbot-apache    (falls noch nicht da)
sudo certbot --apache -d ${DOMAIN} --redirect"
  if [[ "$DOMAIN" =~ ^[0-9.]+$ || "$DOMAIN" == *:* ]]; then
    NG_CERT="Hinweis: ${DOMAIN} ist eine reine IP-Adresse. Damit klappt der übliche certbot-Befehl nicht, und für Heimnetz-Adressen gibt es kein öffentliches Zertifikat.
Für Claude und das Handy eine Domain nehmen (z. B. kostenlose DynDNS) und den Installer damit neu starten,
oder ein eigenes Zertifikat im Block eintragen (dann warnt der Browser, und Claude kann sich nicht verbinden)."
    AP_CERT="$NG_CERT"
  fi
  if [ -n "$SECRET" ]; then
    if [ "$NG_INCLUDE" = - ]; then
      NG_SECRET="
        proxy_set_header X-Backsaide-Proxy \"${SECRET}\";"
    else
      NG_SECRET="
        include ${NG_INCLUDE};"
    fi
    AP_SECRET="
    RequestHeader set X-Backsaide-Proxy \"${SECRET}\""
    CA_SECRET="
        header_up X-Backsaide-Proxy \"${SECRET}\""
    TR_SECRET="
      middlewares: [backsaide-proxy]
  middlewares:
    backsaide-proxy:
      headers:
        customRequestHeaders:
          X-Backsaide-Proxy: \"${SECRET}\""
    OT_SECRET="
- Header X-Backsaide-Proxy mit dem Wert ${SECRET} mitschicken (Nachweis, dass die Anfrage von deinem Webserver kommt)."
  fi
  case "$SERVICE" in
    nginx)
      cat <<EOF

--- Einmalig: Datei /etc/nginx/conf.d/backsaide-upgrade.conf anlegen (Live-Verbindungen, WebSocket): ---
map \$http_upgrade \$connection_upgrade {
    default upgrade;
    ''      '';
}
--- Datei /etc/nginx/sites-available/backsaide-${DOMAIN}.conf anlegen: ---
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
        proxy_set_header X-Forwarded-Proto \$scheme;${NG_SECRET}
        proxy_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }
}
--- Dann: ---
sudo ln -s /etc/nginx/sites-available/backsaide-${DOMAIN}.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
${NG_CERT}
EOF
      ;;
    apache)
      cat <<EOF

--- Datei /etc/apache2/sites-available/backsaide-${DOMAIN}.conf anlegen: ---
<VirtualHost *:80>
    ServerName ${DOMAIN}
    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:${INTERNAL_PORT}/ flushpackets=on timeout=3600 upgrade=websocket
    ProxyPassReverse / http://127.0.0.1:${INTERNAL_PORT}/
    RequestHeader set X-Forwarded-Proto "https"${AP_SECRET}
    LimitRequestBody 325058560
</VirtualHost>
--- Dann (Apache ab 2.4.47 wegen upgrade=websocket für die Live-Verbindungen): ---
sudo a2enmod proxy proxy_http proxy_wstunnel headers
sudo a2ensite backsaide-${DOMAIN}
sudo apache2ctl configtest && sudo systemctl reload apache2
${AP_CERT}
EOF
      ;;
    caddy)
      cat <<EOF

--- In die Caddyfile (meist /etc/caddy/Caddyfile) einfügen: ---
${DOMAIN} {
    request_body {
        max_size 310MB
    }
    reverse_proxy 127.0.0.1:${INTERNAL_PORT} {
        flush_interval -1${CA_SECRET}
    }
}
--- Dann: ---
sudo systemctl reload caddy        (Caddy holt das Zertifikat selbst)
EOF
      ;;
    traefik)
      cat <<EOF

--- Dynamische Konfiguration (Datei-Provider), z. B. backsaide.yml: ---
http:
  routers:
    backsaide:
      rule: "Host(\`${DOMAIN}\`)"
      entryPoints: [websecure]
      service: backsaide
      tls:
        certResolver: DEIN-RESOLVER${TR_SECRET}
  services:
    backsaide:
      loadBalancer:
        servers:
          - url: "http://127.0.0.1:${INTERNAL_PORT}"
--- Hinweis: ---
Läuft Traefik in Docker, ist 127.0.0.1 der Container selbst. Dann den Traefik-Container mit einer festen Adresse in
einem eigenen Docker-Netz starten (ipv4_address, siehe Anleitung, Abschnitt Webserver in Docker), backsAIde auf dem
Gateway dieses Netzes lauschen lassen und genau diese eine Adresse vertrauen: in
/etc/systemd/system/backsaide2.service.d/proxy.conf BSA_HOST=<Gateway des Netzes> und BSA_TRUSTED_PROXIES=<feste IP
des Containers> setzen, die URL oben auf http://<Gateway des Netzes>:${INTERNAL_PORT} ändern, dann:
sudo systemctl daemon-reload && sudo systemctl restart backsaide2
EOF
      ;;
    *)
      cat <<EOF

Allgemein für jeden Webserver:
- Eigene Seite für ${DOMAIN} mit HTTPS (gültiges Zertifikat, Port 443).
- Alles an http://127.0.0.1:${INTERNAL_PORT} weiterleiten.
- Header setzen: Host = ${DOMAIN}, X-Forwarded-For = Adresse des Besuchers, X-Forwarded-Proto = https.
- Keine Pufferung der Antworten (Live-Aktualisierung über /v2/events), Zeitlimit mindestens 1 Stunde, Uploads bis 310 MB.
- WebSocket durchreichen (Header Upgrade und Connection), sonst öffnen Notizen und das Agenten-Cockpit nur langsam oder gar nicht.${OT_SECRET}
Siehe Anleitung, Abschnitt „Cloudserver mit Webserver“. Bei „weiß nicht“: frag die Person, die deinen Server betreut.
EOF
      ;;
  esac
}
