#!/bin/bash
# Issues or renews the HTTPS certificate of the backsAIde address (Let's Encrypt, DNS check through the ipv64 API,
# so no open port 80 is needed). Safe to run often: it does nothing while the certificate is valid for 30+ days.
# Run as root by the setup and by backsaide2-cert.timer (every 6 hours, which also retries a failed first attempt).
set -uo pipefail
umask 077
ACME_HOME=/etc/backsaide/acme
ACME=/opt/backsaide-acme/acme.sh
TLS=/etc/backsaide/tls
DOMAIN="$(cat /etc/backsaide/domain 2>/dev/null)"
log() { logger -t backsaide2-cert -- "$*"; echo "$*"; }
[ -n "$DOMAIN" ] || { log "no domain configured"; exit 1; }
[ -x "$ACME" ] || { log "acme.sh missing"; exit 1; }
# acme.sh talks to the ipv64 API and needs the ACCOUNT API key (the DynDNS update token of the domain is a different key).
API_KEY="$(python3 -c 'import json;print(json.load(open("/etc/backsaide/ipv64-api.json"))["api_key"])' 2>/dev/null)"
[ -n "$API_KEY" ] || { log "ipv64 API key missing (/etc/backsaide/ipv64-api.json)"; exit 1; }
mkdir -p "$TLS" "$ACME_HOME"
chmod 755 "$TLS"

# 9.1.1: and only while it is the certificate of the configured domain (after a domain change, a new one is due).
if [ -s "$TLS/fullchain.pem" ] && openssl x509 -checkend $((30 * 86400)) -noout -in "$TLS/fullchain.pem" >/dev/null 2>&1 \
  && openssl x509 -checkhost "$DOMAIN" -noout -in "$TLS/fullchain.pem" 2>/dev/null | grep -q 'does match'; then
  exit 0
fi

export IPv64_Token="$API_KEY"
have_cert() { [ -s "$ACME_HOME/${DOMAIN}_ecc/fullchain.cer" ]; }
if have_cert; then
  "$ACME" --home "$ACME_HOME" --renew -d "$DOMAIN" --ecc >/dev/null 2>&1
  rc=$?
  # 2 = not due yet (fine); anything else is a real failure: keep the old certificate and try again later.
  if [ "$rc" != 0 ] && [ "$rc" != 2 ]; then log "renew failed (code $rc)"; [ -s "$TLS/fullchain.pem" ] && exit 1; fi
fi
# A failed first attempt leaves a half-created folder behind: decide by the certificate file, not by the folder or --list.
if ! have_cert; then
  "$ACME" --home "$ACME_HOME" --set-default-ca --server letsencrypt >/dev/null 2>&1
  "$ACME" --home "$ACME_HOME" --issue --dns dns_ipv64 -d "$DOMAIN" --keylength ec-256 --dnssleep 60 --force \
    || { log "certificate could not be issued for $DOMAIN (is the address created in the ipv64 account and is /etc/backsaide/ipv64-api.json the account API key?)"; exit 1; }
fi
"$ACME" --home "$ACME_HOME" --install-cert -d "$DOMAIN" --ecc --key-file "$TLS/key.pem" --fullchain-file "$TLS/fullchain.pem" \
  || { log "certificate could not be installed"; exit 1; }
chgrp backsaide "$TLS/key.pem" "$TLS/fullchain.pem"
chmod 640 "$TLS/key.pem" "$TLS/fullchain.pem"
log "certificate for $DOMAIN is in place"
systemctl is-active --quiet backsaide2 || systemctl start backsaide2 || log "service did not start"
/usr/local/sbin/backsaide2-access >/dev/null 2>&1 || true
