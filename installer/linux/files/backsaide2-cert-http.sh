#!/bin/bash
# Issues or renews the HTTPS certificate for a backsAIde server with its own domain (Let's Encrypt, HTTP check on port 80,
# acme.sh in standalone mode; port 80 must be free and reachable). Does nothing while the certificate is valid for 30+ days.
# Run as root by the installer and by backsaide2-cert.timer.
set -uo pipefail
umask 077
ACME_HOME=/etc/backsaide/acme
ACME=/opt/backsaide-acme/acme.sh
TLS=/etc/backsaide/tls
DOMAIN="$(cat /etc/backsaide/domain 2>/dev/null)"
log() { logger -t backsaide2-cert -- "$*"; echo "$*"; }
[ -n "$DOMAIN" ] || { log "no domain configured"; exit 1; }
[ -x "$ACME" ] || { log "acme.sh missing"; exit 1; }
mkdir -p "$TLS" "$ACME_HOME"
chmod 755 "$TLS"
# 9.1.1: and only while it is the certificate of the configured domain (after a domain change, a new one is due).
if [ -s "$TLS/fullchain.pem" ] && openssl x509 -checkend $((30 * 86400)) -noout -in "$TLS/fullchain.pem" >/dev/null 2>&1 \
  && openssl x509 -checkhost "$DOMAIN" -noout -in "$TLS/fullchain.pem" 2>/dev/null | grep -q 'does match'; then
  exit 0
fi
have_cert() { [ -s "$ACME_HOME/${DOMAIN}_ecc/fullchain.cer" ]; }
if have_cert; then
  "$ACME" --home "$ACME_HOME" --renew -d "$DOMAIN" --ecc >/dev/null 2>&1
  rc=$?
  if [ "$rc" != 0 ] && [ "$rc" != 2 ]; then log "renew failed (code $rc)"; [ -s "$TLS/fullchain.pem" ] && exit 1; fi
fi
if ! have_cert; then
  "$ACME" --home "$ACME_HOME" --set-default-ca --server letsencrypt >/dev/null 2>&1
  # 7.5.1: the installer may choose a DNS check (acme.sh dnsapi name in /etc/backsaide/cert-method); port 80 stays closed.
  METHOD="$(cat /etc/backsaide/cert-method 2>/dev/null || echo http)"
  case "$METHOD" in
    dns_ipv64|dns_duckdns|dns_cf|dns_desec)
      "$ACME" --home "$ACME_HOME" --issue --dns "$METHOD" -d "$DOMAIN" --keylength ec-256 --force \
        || { log "certificate could not be issued for $DOMAIN over DNS ($METHOD): API key, provider?"; exit 1; } ;;
    *)
      "$ACME" --home "$ACME_HOME" --issue --standalone -d "$DOMAIN" --keylength ec-256 --force \
        || { log "certificate could not be issued for $DOMAIN (does the domain point here, is port 80 free and reachable?)"; exit 1; } ;;
  esac
fi
"$ACME" --home "$ACME_HOME" --install-cert -d "$DOMAIN" --ecc --key-file "$TLS/key.pem" --fullchain-file "$TLS/fullchain.pem" \
  || { log "certificate could not be installed"; exit 1; }
chgrp backsaide "$TLS/key.pem" "$TLS/fullchain.pem"
chmod 640 "$TLS/key.pem"
chmod 644 "$TLS/fullchain.pem"
systemctl start backsaide2.service >/dev/null 2>&1 || true
log "certificate ready for $DOMAIN"
