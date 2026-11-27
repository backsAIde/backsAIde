#!/bin/bash
# Builds the Pi base archive of a release: the Kistengeist base system (rights holder Timo Kaepplinger) plus the BacksAIde 2 module.
# The optional Homematic modules (debmatic, wireguard) belong to the Kistengeist base system since backsAIde 6.0 and are
# taken from there; only the firewall rules for the combination with backsAIde are added here, as before.
#   build-base-archive.sh <kistengeist-source-dir> <out-dir>
# Result: <out-dir>/kg-src.tgz and <out-dir>/kg-src.sha256. Run in Git Bash or on Linux.
set -euo pipefail
SRC="${1:?kistengeist source dir}"
OUT="${2:?output dir}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOTFS="stage-claude/00-install/files/rootfs/opt/kistengeist"
[ -f "$SRC/install.sh" ] && [ -d "$SRC/$ROOTFS/modules" ] || { echo "not a Kistengeist folder: $SRC" >&2; exit 1; }
# BSA_DEBMATIC and BSA_WIREGUARD of the installers select these modules: without them the variant would be incomplete.
for m in debmatic wireguard; do
    [ -f "$SRC/$ROOTFS/modules/$m/install.sh" ] && [ -f "$SRC/$ROOTFS/modules/$m/module.conf" ] || { echo "Kistengeist base system without the $m module (needs Kistengeist from 18.11.2026 on): $SRC" >&2; exit 1; }
done
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/kistengeist" "$OUT"
# Everything except caches, git data and the old version-1 notes module.
tar -C "$SRC" --exclude=.git --exclude=.pytest_cache --exclude=.ruff_cache --exclude=__pycache__ \
    --exclude="$ROOTFS/modules/backsaide" -cf - . | tar -C "$TMP/kistengeist" -xf -
M="$TMP/kistengeist/$ROOTFS/modules"
cp -r "$HERE/modules/backsaide2" "$M/backsaide2"
# 7.1: the Agenten-Cockpit setup and its guide; the module puts them, owned by root, under /usr/local/share/backsaide2.
mkdir -p "$M/backsaide2/files/agenten-cockpit"
cp "$HERE/../../deploy/linux/"* "$HERE/../../docs/COCKPIT-EINRICHTEN.md" "$M/backsaide2/files/agenten-cockpit/"
cp -r "$HERE/../../docs/skills" "$M/backsaide2/files/agenten-cockpit/skills"
# Claude Desktop is optional in the customer version (the module list decides); everything else stays as it is.
sed -i 's/^REQUIRED=yes$/REQUIRED=no/' "$M/claude-desktop/module.conf"
# Firewall: extra rules for the notes server, the Homematic central and the VPN, inserted before the SSH block.
#  - backsAIde: port 443 to the whole internet only in internet mode; in home mode (BACKSAIDE_HOME=yes) LAN-only.
#  - debmatic: the CCU WebUI (lighttpd, port 80) is reachable only from the home network / through the VPN.
#  - WireGuard: the UDP port is the single inbound opening from the internet.
FW="$M/firewall/install.sh"
grep -q '^# SSH nur aus dem Heimnetz' "$FW" || { echo "firewall module changed, patch marker missing" >&2; exit 1; }
cat >"$TMP/fw-extra.sh" <<'FWX'
if cp_module_selected backsaide2; then
    if [ "$(cp_setting BACKSAIDE_HOME)" = yes ]; then
        # Heimnetz-Betrieb: backsAIde nur im LAN erreichbar (von aussen ueber WireGuard), nicht offen ins Internet.
        for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 fc00::/7 fe80::/10; do
            cp_run ufw allow from "$net" to any port 443 proto tcp comment 'backsAIde (nur Heimnetz)'
        done
    else
        cp_run ufw allow 443/tcp comment 'backsAIde (Internet, HTTPS)'
    fi
fi
if cp_module_selected debmatic; then
    # Homematic-Zentrale (CCU-Oberflaeche, lighttpd auf Port 80) nur im Heimnetz bzw. ueber das VPN.
    for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 fc00::/7 fe80::/10; do
        cp_run ufw allow from "$net" to any port 80 proto tcp comment 'Homematic-Zentrale (nur Heimnetz)'
    done
fi
if cp_module_selected wireguard; then
    # Einziger offener Zugang von aussen: der VPN-Eingang (Standard 51820/udp).
    cp_run ufw allow 51820/udp comment 'WireGuard VPN'
fi
FWX
awk 'FNR==NR { ins = ins $0 ORS; next } /^# SSH nur aus dem Heimnetz/ { printf "%s", ins } { print }' "$TMP/fw-extra.sh" "$FW" >"$FW.new" && mv "$FW.new" "$FW"
grep -q 'WireGuard VPN' "$FW" || { echo "firewall patch failed" >&2; exit 1; }
# Shell scripts must keep LF line endings.
find "$TMP/kistengeist" -type f \( -name '*.sh' -o -name 'module.conf' -o -path '*/bin/kistengeist-*' \) -exec sed -i 's/\r$//' {} +
chmod +x "$M"/backsaide2/install.sh "$M"/backsaide2/files/*.sh "$M"/debmatic/install.sh "$M"/wireguard/install.sh
# Fixed order, owner and time so the same input gives the same archive.
tar -C "$TMP" --sort=name --owner=0 --group=0 --numeric-owner --mtime='2026-01-01 00:00:00' -cf - kistengeist | gzip -9n >"$OUT/kg-src.tgz"
( cd "$OUT" && sha256sum kg-src.tgz | cut -d' ' -f1 >kg-src.sha256 )
echo "kg-src.tgz $(du -h "$OUT/kg-src.tgz" | cut -f1) sha256 $(cat "$OUT/kg-src.sha256")"
