# shellcheck shell=bash
# BacksAIde 2 (notes server): signed release from GitHub -> /opt/backsaide2, own service user, HTTPS on the customer's
# ipv64 address (acme.sh, DNS check), DynDNS timer, daily backup timer, first access token file in the user's home.
# Inputs: /etc/backsaide/release.conf (BSA_BASE_URL, BSA_EXPECTED_VERSION), setup.conf DDNS_HOST, /etc/kistengeist/ddns.json.

MOD="${CP_HOME_DIR}/modules/backsaide2/files"
ACME_VERSION="3.1.6"
ACME_SHA256="0d3f9000ac44a6331314742a88c475f79134e24fc991997883652adc59efc486"
domain="$(cp_setting DDNS_HOST)"
# Home network only (explicit setting BACKSAIDE_HOME=yes from the installer): the server makes its own certificate and apps
# trust its fingerprint (QR code). Only then are the ipv64 timers and keys removed; an empty address alone stops here.
home=0
if [ "$(cp_setting BACKSAIDE_HOME)" = yes ]; then
    home=1
    domain="$(hostname 2>/dev/null || echo backsaide).local"
fi
[ -n "$domain" ] || cp_die "BacksAIde: keine Internet-Adresse (ipv64) angegeben und nicht „nur zu Hause“ gewählt."
case "$domain" in
    *[!a-z0-9.-]* | .* | *..*) cp_die "BacksAIde: ungültige Adresse." ;;
esac
if [ "$home" = 0 ]; then
    [ -s "${CP_ETC}/ddns.json" ] || cp_die "BacksAIde: ipv64-Token fehlt."
    [ -s "${CP_ROOT}/etc/backsaide/ipv64-api.json" ] || cp_die "BacksAIde: ipv64-API-Key fehlt."
    chmod 0600 "${CP_ROOT}/etc/backsaide/ipv64-api.json"
    chmod 0600 "${CP_ETC}/ddns.json"
fi
# shellcheck disable=SC1090
[ -f "${CP_ROOT}/etc/backsaide/release.conf" ] && . "${CP_ROOT}/etc/backsaide/release.conf"
BSA_BASE_URL="${BSA_BASE_URL:-https://github.com/backsAIde/backsAIde/releases/latest/download}"

cp_apt_install_nr nodejs curl ca-certificates openssl tar xz-utils

# 7.5.0: the server needs Node.js 22.13 or newer (its built-in SQLite, node:sqlite). Raspberry Pi OS ships an older one
# (Debian 12: 18, Debian 13: 20); then the official Node 22 (LTS) from nodejs.org, checked against its SHA256 list, goes to
# /opt/nodejs and /usr/local/bin/node (found first by the service, see backsaide-run).
node_ok() { "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' >/dev/null 2>&1; }
if [ "$CP_DRY_RUN" = "1" ]; then
    cp_log "[dry-run] make sure Node.js 22.13+ is there (else Node 22 from nodejs.org to /opt/nodejs)"
elif ! node_ok node; then
    case "$(uname -m)" in aarch64|arm64) narch=arm64 ;; armv7l) narch=armv7l ;; x86_64) narch=x64 ;; *) cp_die "BacksAIde: Node.js 22.13+ fehlt und für $(uname -m) gibt es keinen automatischen Weg." ;; esac
    nd="$(mktemp -d)"
    cp_retry curl -fsSL --max-time 60 -o "${nd}/SHASUMS256.txt" https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt || cp_die "BacksAIde: Node.js-Liste von nodejs.org nicht ladbar."
    nfile="$(grep -oE "node-v22\.[0-9]+\.[0-9]+-linux-${narch}\.tar\.xz" "${nd}/SHASUMS256.txt" | head -1)"
    [ -n "$nfile" ] || cp_die "BacksAIde: kein passendes Node.js-Paket gefunden."
    cp_retry curl -fsSL --max-time 300 -o "${nd}/${nfile}" "https://nodejs.org/dist/latest-v22.x/${nfile}" || cp_die "BacksAIde: Node.js nicht ladbar."
    (cd "$nd" && grep " ${nfile}\$" SHASUMS256.txt | sha256sum -c --quiet -) || cp_die "BacksAIde: Prüfsumme von Node.js stimmt nicht."
    rm -rf /opt/nodejs && mkdir -p /opt/nodejs && tar -xJf "${nd}/${nfile}" -C /opt/nodejs --strip-components=1 --no-same-owner && chown -R root:root /opt/nodejs \
        || cp_die "BacksAIde: Node.js ließ sich nicht entpacken."
    ln -sf /opt/nodejs/bin/node /usr/local/bin/node
    rm -rf "$nd"
    hash -r
    node_ok /usr/local/bin/node || cp_die "BacksAIde: Node.js 22 ließ sich nicht einrichten."
fi

# --- program: download, check size/hash/signature, install ------------------------------------------------
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if [ "$CP_DRY_RUN" = "1" ]; then
    cp_log "[dry-run] download manifest.json and backsaide-server.cjs from ${BSA_BASE_URL}, verify signature"
    printf 'dry-run\n' >"${tmp}/backsaide-server.cjs"
else
    cp_retry curl -fsSL --max-time 120 -o "${tmp}/manifest.json" "${BSA_BASE_URL}/manifest.json" || cp_die "BacksAIde: Programm-Verzeichnis nicht ladbar."
    cp_retry curl -fsSL --max-time 300 -o "${tmp}/backsaide-server.cjs" "${BSA_BASE_URL}/backsaide-server.cjs" || cp_die "BacksAIde: Programm nicht ladbar."
    node "${MOD}/verify-release.cjs" "${tmp}/manifest.json" "${tmp}/backsaide-server.cjs" "${MOD}/update-public-key.pem" "${BSA_EXPECTED_VERSION:-}" >"${tmp}/version" 2>>"$CP_LOG" \
        || cp_die "BacksAIde: Signatur oder Prüfsumme des Programms stimmt nicht. Installation abgebrochen."
fi

cp_run bash -c 'id backsaide >/dev/null 2>&1 || useradd --system --home /var/lib/backsaide2 --shell /usr/sbin/nologin backsaide'
cp_run install -d -o backsaide -g backsaide -m 0700 /var/lib/backsaide2
cp_run install -d -m 0755 /var/backups
cp_run install -d -o backsaide -g backsaide -m 0700 /var/backups/backsaide2
cp_run install -d -o backsaide -g backsaide -m 0755 /opt/backsaide2
cp_run install -o backsaide -g backsaide -m 0644 "${tmp}/backsaide-server.cjs" /opt/backsaide2/backsaide-server.cjs
[ -f "${tmp}/manifest.json" ] && cp_run install -o backsaide -g backsaide -m 0644 "${tmp}/manifest.json" /opt/backsaide2/backsaide-server.cjs.manifest.json
# Start wrapper, signature check and public key belong to root (checked before every start, out of reach of the service).
cp_run install -d -o root -g root -m 0755 /usr/local/lib/backsaide2
cp_run install -o root -g root -m 0755 "${MOD}/backsaide-run.sh" /usr/local/lib/backsaide2/backsaide-run
cp_run install -o root -g root -m 0644 "${MOD}/verify-release.cjs" /usr/local/lib/backsaide2/verify-release.cjs
cp_run install -o root -g root -m 0644 "${MOD}/update-public-key.pem" /usr/local/lib/backsaide2/update-public-key.pem
# 8.3.0: the admin's command for new system parts of the Agenten-Cockpit (the server shows it, never runs it).
cp_run install -o root -g root -m 0755 "${MOD}/backsaide-systemteile.sh" /usr/local/sbin/backsaide-systemteile
cp_run rm -f /usr/local/lib/backsaide2/backsaide-system-update /etc/systemd/system/backsaide2.service.d/system-update.conf
# Version floor: no older signed release may start on this Pi any more.
[ -s "${tmp}/version" ] && cp_run install -o root -g root -m 0644 "${tmp}/version" /usr/local/lib/backsaide2/min-version
cp_run rm -f /opt/backsaide2/backsaide-run /opt/backsaide2/backsaide-server.cjs.prev /opt/backsaide2/backsaide-server.cjs.prev.manifest.json /var/lib/backsaide2/meta/update-pending
cp_run install -m 0755 "${MOD}/backsaide2-cert.sh" /usr/local/sbin/backsaide2-cert
cp_run install -m 0755 "${MOD}/backsaide2-access.sh" /usr/local/sbin/backsaide2-access
cp_run install -m 0755 "${MOD}/backsaide2-backup.sh" /usr/local/sbin/backsaide2-backup.sh
cp_run install -m 0755 "${MOD}/backsaide2-info.sh" /usr/local/bin/backsaide2-info
# 7.1: setup of the Agenten-Cockpit for the admin (guide COCKPIT-EINRICHTEN.md there). Owned by root and out of the
# service's folder: root runs these scripts later, the service user must not be able to change them.
if [ -d "${MOD}/agenten-cockpit" ]; then
    cp_run install -d -o root -g root -m 0755 /usr/local/share/backsaide2 /usr/local/share/backsaide2/agenten-cockpit
    cp_run cp -r "${MOD}/agenten-cockpit/." /usr/local/share/backsaide2/agenten-cockpit/
    cp_run chown -R root:root /usr/local/share/backsaide2/agenten-cockpit
    cp_run chmod -R go-w /usr/local/share/backsaide2/agenten-cockpit
fi
cp_run install -d -m 0755 /etc/backsaide /etc/backsaide/tls
# Access key made by the Windows installer (cloud-init file, root only): hand it to the service user for the first start.
preset=0
if [ "$CP_DRY_RUN" != "1" ] && [ -s "${CP_ROOT}/etc/backsaide/erster-schluessel-vorgabe" ]; then
    if [ ! -e /var/lib/backsaide2/keys.json ]; then
        install -o backsaide -g backsaide -m 0600 "${CP_ROOT}/etc/backsaide/erster-schluessel-vorgabe" /var/lib/backsaide2/vorgabe-schluessel
        preset=1
    fi
    shred -u "${CP_ROOT}/etc/backsaide/erster-schluessel-vorgabe" 2>/dev/null || rm -f "${CP_ROOT}/etc/backsaide/erster-schluessel-vorgabe"
fi
# A repeated run: the key was handed over before but the service has not used it yet (certificate still missing).
[ -s /var/lib/backsaide2/vorgabe-schluessel ] && preset=1
printf '%s\n' "$domain" | cp_write /etc/backsaide/domain
printf '%s\n' "$CP_USER" | cp_write /etc/backsaide/user
printf '# Optional: UUID of the USB stick for the daily backup (blkid shows it). Empty = no backup.\nBSA_BACKUP_UUID=\n' | cp_write /etc/backsaide/backup.env 0644

# --- service ------------------------------------------------------------------------------------------
cp_run install -m 0644 "${MOD}/backsaide2.service" /etc/systemd/system/backsaide2.service
if [ "$home" = 1 ]; then
    # Home network: own certificate in the data folder instead of the Let's Encrypt files.
    cp_run rm -f /etc/systemd/system/backsaide2.service.d/cert.conf
    cp_write /etc/systemd/system/backsaide2.service.d/home.conf <<'UNIT'
[Service]
Environment=BSA_TLS_CERT=
Environment=BSA_TLS_KEY=
Environment=BSA_SELF_TLS=1
# Reading the own network addresses (for the certificate and the QR code) needs netlink.
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
UNIT
else
    cp_run rm -f /etc/systemd/system/backsaide2.service.d/home.conf
    # Start only when the certificate exists (backsaide2-cert starts it as soon as it is issued).
    cp_write /etc/systemd/system/backsaide2.service.d/cert.conf <<'UNIT'
[Unit]
ConditionFileNotEmpty=/etc/backsaide/tls/fullchain.pem
UNIT
fi
cp_run install -m 0644 "${MOD}/backsaide2-backup.service" /etc/systemd/system/backsaide2-backup.service
cp_write /etc/systemd/system/backsaide2-backup.service.d/env.conf <<'UNIT'
[Service]
EnvironmentFile=-/etc/backsaide/backup.env
UNIT
cp_run install -m 0644 "${MOD}/backsaide2-backup.timer" /etc/systemd/system/backsaide2-backup.timer
cp_write /etc/systemd/system/backsaide2-cert.service <<'UNIT'
[Unit]
Description=BacksAIde: issue or renew the HTTPS certificate
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/backsaide2-cert
Environment=HOME=/root
UNIT
cp_write /etc/systemd/system/backsaide2-cert.timer <<'UNIT'
[Unit]
Description=BacksAIde: check the HTTPS certificate every 6 hours

[Timer]
OnBootSec=5min
OnUnitActiveSec=6h

[Install]
WantedBy=timers.target
UNIT
# DynDNS: every 5 minutes, reports only when the public address changed (daily limit of the provider).
cp_write /etc/systemd/system/kistengeist-ddns.service <<'UNIT'
[Unit]
Description=Update the DynDNS address
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=/opt/kistengeist/bin/kistengeist-ddns
UNIT
cp_write /etc/systemd/system/kistengeist-ddns.timer <<'UNIT'
[Unit]
Description=Check the DynDNS address every 5 minutes

[Timer]
OnBootSec=1min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
UNIT
cp_run systemctl daemon-reload
# 8.2 (security review 8.2, D1): a Pi with the Agenten-Cockpit set up gets the root launcher instead of the sudo rule on
# every run of this module (update), so the service keeps NoNewPrivileges and no capability to switch users.
if [ -x /usr/local/libexec/backsaide-term ] || [ -e /etc/systemd/system/backsaide2.service.d/agenten-cockpit.conf ]; then
    if [ -f /usr/local/share/backsaide2/agenten-cockpit/install-agenten-cockpit.sh ]; then
        cp_run sh /usr/local/share/backsaide2/agenten-cockpit/install-agenten-cockpit.sh --update \
            || cp_warn "Agenten-Cockpit nicht aktualisiert: sudo sh /usr/local/share/backsaide2/agenten-cockpit/install-agenten-cockpit.sh --update"
    fi
fi
cp_enable backsaide2-backup.timer
cp_enable backsaide2.service
if [ "$home" = 1 ]; then
    # A Pi switched from an ipv64 address to home only: no more reports to ipv64, no certificate timer, no ipv64 keys.
    cp_run systemctl disable --now kistengeist-ddns.timer backsaide2-cert.timer 2>/dev/null || true
    cp_run rm -f "${CP_ETC}/ddns.json" "${CP_ROOT}/etc/backsaide/ipv64-api.json"
    if [ "$CP_DRY_RUN" != "1" ]; then
        systemctl restart backsaide2.service || cp_warn "BacksAIde-Dienst startet nicht: journalctl -u backsaide2"
        [ "$preset" = 1 ] || for _ in $(seq 1 30); do [ -s /var/lib/backsaide2/einrichtungscode.txt ] && break; sleep 2; done
        /usr/local/sbin/backsaide2-access >>"$CP_LOG" 2>&1 || true
    fi
    cp_log "BacksAIde 2 eingerichtet (nur Heimnetz): https://${domain}"
    return 0 2>/dev/null || exit 0
fi
cp_enable kistengeist-ddns.timer
cp_enable backsaide2-cert.timer
cp_run /opt/kistengeist/bin/kistengeist-ddns --force || cp_warn "DynDNS-Aktualisierung fehlgeschlagen (Adresse im ipv64-Konto und Token prüfen: sudo kistengeist-ddns status)."

# --- certificate (acme.sh, pinned version) ---------------------------------------------------------------
if [ ! -x /opt/backsaide-acme/acme.sh ]; then
    if [ "$CP_DRY_RUN" = "1" ]; then
        cp_log "[dry-run] acme.sh ${ACME_VERSION} laden, Prüfsumme ${ACME_SHA256:0:12} prüfen"
    else
        cp "${MOD}/acme.sh-${ACME_VERSION}.tar.gz" "${tmp}/acme.tgz"
        echo "${ACME_SHA256}  ${tmp}/acme.tgz" | sha256sum -c --quiet - || cp_die "Prüfsumme von acme.sh stimmt nicht."
        mkdir -p /opt/backsaide-acme
        tar -xzf "${tmp}/acme.tgz" -C /opt/backsaide-acme --strip-components=1
        chmod 0755 /opt/backsaide-acme/acme.sh
    fi
fi
if [ "$CP_DRY_RUN" = "1" ]; then
    cp_log "[dry-run] backsaide2-cert"
elif /usr/local/sbin/backsaide2-cert >>"$CP_LOG" 2>&1; then
    [ "$preset" = 1 ] || for _ in $(seq 1 30); do [ -s /var/lib/backsaide2/einrichtungscode.txt ] && break; sleep 2; done
    /usr/local/sbin/backsaide2-access >>"$CP_LOG" 2>&1 || true
else
    cp_warn "Zertifikat noch nicht ausgestellt. Der Pi versucht es alle 6 Stunden erneut (Adresse im ipv64-Konto anlegen, Token prüfen, dann: sudo backsaide2-cert)."
fi
cp_log "BacksAIde 2 eingerichtet: https://${domain}"
