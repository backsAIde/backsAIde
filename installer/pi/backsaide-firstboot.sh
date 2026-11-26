#!/bin/bash
# BacksAIde first start on a fresh Raspberry Pi OS Lite (64-bit): runs once, started by cloud-init, as root.
# Reads /etc/backsaide/install.conf (written by the Windows installer):
#   BSA_KG_URL, BSA_KG_SHA256      base system archive of this release (pinned hash)
#   BSA_BASE_URL, BSA_EXPECTED_VERSION   where the signed server program is loaded from
#   BSA_DOMAIN                     the customer's ipv64 address; empty = home network only (own certificate)
#   BSA_CLAUDE_DESKTOP             yes | no   (Claude Desktop; Claude Code in the terminal is always installed, not signed in)
#   BSA_DEBMATIC                   yes | no   (Homematic central as Debian packages; needs the HM-MOD-RPI-PCB radio module)
#   BSA_WIREGUARD                  yes | no   (WireGuard VPN into the home network; forward UDP 51820 on the router)
# The ipv64 token arrives as /etc/kistengeist/ddns.json (root only); this script removes the cloud-init copies of it.
# Log: /var/log/backsaide-firstboot.log. Safe to start again after a failure: sudo backsaide-firstboot
set -uo pipefail
umask 022
LOG=/var/log/backsaide-firstboot.log
exec > >(tee -a "$LOG") 2>&1
say() { printf '%s %s\n' "$(date '+%F %T')" "$*"; }
die() { say "FEHLER: $*"; echo "failed: $*" >/run/backsaide-firstboot.state; exit 1; }
[ "$(id -u)" = 0 ] || die "must run as root"
[ -f /etc/backsaide/install.conf ] || die "install.conf missing"
# shellcheck disable=SC1091
set -a
. /etc/backsaide/install.conf
set +a
cp /etc/backsaide/install.conf /etc/backsaide/release.conf
[ -e /etc/kistengeist/installed ] && { say "already installed"; exit 0; }
echo running >/run/backsaide-firstboot.state

# 0. Make sure the root partition (partition 2) uses the whole card. Raspberry Pi OS normally does this itself on its
# first start; this is a safety net that does nothing when there is no free space left. Never fatal.
grow_root() {
    local src fstype disk pn
    src=$(findmnt -no SOURCE /) || return 0
    [ -b "$src" ] || return 0
    fstype=$(findmnt -no FSTYPE /)
    disk="/dev/$(lsblk -no PKNAME "$src" | head -n1)"
    pn=$(cat "/sys/class/block/$(basename "$src")/partition" 2>/dev/null) || return 0
    [ -b "$disk" ] && [ -n "$pn" ] || return 0
    if command -v growpart >/dev/null 2>&1; then
        growpart "$disk" "$pn" || true
    elif command -v parted >/dev/null 2>&1; then
        printf 'Yes\n100%%\n' | parted ---pretend-input-tty "$disk" resizepart "$pn" || true
    else
        say "no growpart/parted found, partition not enlarged"
        return 0
    fi
    [ "$fstype" = ext4 ] && resize2fs "$src" || true
    say "root partition: $(df -h --output=size,avail / | tail -n1 | xargs)"
}
grow_root || say "enlarging the root partition failed (continuing)"

# 1. Remove the secrets that cloud-init keeps (boot partition and its own copy). The token now lives in ddns.json only.
scrub() {
    for f in /boot/firmware/user-data /boot/user-data; do
        [ -f "$f" ] && printf '#cloud-config\n# emptied by BacksAIde after the first start\n' >"$f"
    done
    rm -f /var/lib/cloud/instances/*/user-data.txt* /var/lib/cloud/instances/*/cloud-config.txt /var/lib/cloud/instances/*/scripts/* 2>/dev/null
    rm -f /var/lib/cloud/instance/user-data.txt* /var/lib/cloud/instance/cloud-config.txt 2>/dev/null
    # WLAN password: cloud-init has already copied it into netplan, so the boot partition copy can go.
    if [ -f /boot/firmware/network-config ] && grep -rqs "access-points" /etc/netplan/; then
        sed -i -E "s/^( *password:).*/\1 \"removed\"/" /boot/firmware/network-config
    fi
}
# Home network mode only when the installer said so explicitly (own certificate, no ipv64 keys); an empty address alone is an error.
if [ "${BSA_HOME:-no}" != yes ]; then
    [ -n "${BSA_DOMAIN:-}" ] || die "no ipv64 address and home network mode not chosen"
    [ -s /etc/kistengeist/ddns.json ] || die "ipv64 token missing (ddns.json)"
    [ -s /etc/backsaide/ipv64-api.json ] || die "ipv64 API key missing (ipv64-api.json)"
    chmod 600 /etc/kistengeist/ddns.json /etc/backsaide/ipv64-api.json
fi
[ -f /etc/backsaide/erster-schluessel-vorgabe ] && chmod 600 /etc/backsaide/erster-schluessel-vorgabe
scrub
# The customer wrote down the key the Windows installer made. Without it (and without an earlier run having used or
# stored it) the server would invent another key and the noted one would not work, so stop here instead.
[ -s /etc/backsaide/erster-schluessel-vorgabe ] || [ -s /var/lib/backsaide2/vorgabe-schluessel ] || [ -e /var/lib/backsaide2/keys.json ] \
    || die "access key from the installer missing (erster-schluessel-vorgabe)"
say "cloud-init copies of the secrets removed"

# 1b. Offline package (since 2.9): the Windows installer put the base archive and the signed server on the boot partition.
# Copy them to the root disk (kept until success so a repeated start still works), then use file:// instead of GitHub.
# The pinned hash of the base archive and the signature check of the server stay in force.
off=/var/lib/backsaide-offline
probe=https://github.com
if [ -d /boot/firmware/backsaide-offline ]; then
    [ -n "${BSA_KG_SHA256:-}" ] || die "BSA_KG_SHA256 missing in install.conf"
    rm -rf "$off"
    mkdir -p "$off"
    cp /boot/firmware/backsaide-offline/kg-src.tgz /boot/firmware/backsaide-offline/backsaide-server.cjs /boot/firmware/backsaide-offline/manifest.json "$off"/ \
        || die "offline package on the boot partition incomplete"
    echo "$BSA_KG_SHA256  $off/kg-src.tgz" | sha256sum -c --quiet - || die "checksum of the offline base archive is wrong"
    rm -rf /boot/firmware/backsaide-offline 2>/dev/null || true
fi
if [ -s "$off/kg-src.tgz" ] && [ -s "$off/backsaide-server.cjs" ] && [ -s "$off/manifest.json" ]; then
    BSA_KG_URL="file://$off/kg-src.tgz"
    BSA_BASE_URL="file://$off"
    export BSA_KG_URL BSA_BASE_URL
    printf 'BSA_KG_URL=%s\nBSA_BASE_URL=%s\n' "$BSA_KG_URL" "$BSA_BASE_URL" >>/etc/backsaide/release.conf
    probe=https://deb.debian.org
    say "offline package in use (no download from GitHub)"
fi

# 2. Network and clock.
for _ in $(seq 1 360); do curl -fsS --max-time 8 -o /dev/null "$probe" && break; sleep 5; done
curl -fsS --max-time 8 -o /dev/null "$probe" || die "no internet access ($probe)"
for _ in $(seq 1 30); do
    [ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" = yes ] && break
    sleep 2
done

# 3. Base system archive: download, check the pinned hash, unpack.
work="$(mktemp -d /root/backsaide-src.XXXXXX)"
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 3 --max-time 600 -o "$work/kg.tgz" "$BSA_KG_URL" || die "base archive not loadable"
echo "$BSA_KG_SHA256  $work/kg.tgz" | sha256sum -c --quiet - || die "checksum of the base archive is wrong"
mkdir "$work/src"
tar -xzf "$work/kg.tgz" -C "$work/src" --strip-components=1 || die "base archive broken"

# 4. Base system (keeps the host name that cloud-init set: backsaide).
export KG_SOURCE="$work/src" KG_KEEP_HOSTNAME=1
bash "$work/src/install.sh" || die "base installation failed (log: /var/log/kistengeist/install-script.log)"
systemctl disable --now kistengeist-setup.service kistengeist-console.service kistengeist-hotspot.service 2>/dev/null || true

# 5. Settings and legal consent (given in the Windows installer). The Pi login password was set by cloud-init (shown on the PC).
# firewall + auto-updates: the Pi is treated like a public cloud server (only 443 open to the internet).
# Claude Desktop, the Homematic central (debmatic) and the VPN (WireGuard) are optional; the installer sets the flags.
modules="base session remote-rdp"
[ "${BSA_CLAUDE_DESKTOP:-no}" = yes ] && modules="$modules claude-desktop"
modules="$modules chrome claude-code terminal-panel backsaide2"
[ "${BSA_DEBMATIC:-no}" = yes ] && modules="$modules debmatic"
[ "${BSA_WIREGUARD:-no}" = yes ] && modules="$modules wireguard"
modules="$modules firewall auto-updates"
mkdir -p /etc/kistengeist
cat >/etc/kistengeist/setup.conf <<CONF
MODE="rdp"
REMOTE=""
AUTOLOGIN="no"
MODULES="$modules"
TIMEZONE="Europe/Berlin"
KEYMAP="de"
LOCALE="de_DE.UTF-8"
PRIVACY_MINIMAL="yes"
USB_DEVICE=""
USB_FORMAT="no"
USB_LABEL=""
NET_ACCESS="lan"
DDNS_PROVIDER="ipv64"
DDNS_HOST="$BSA_DOMAIN"
BACKSAIDE_HOME="${BSA_HOME:-no}"
DDNS_IPV6_ONLY="no"
ACME_EMAIL=""
ACCESS_FILE_SECRETS="no"
ACCESS_FILE_USB="no"
CONF
python3 - <<'PY' || die "legal record could not be written"
import sys, time, json
sys.path.insert(0, '/opt/kistengeist/lib')
import kistengeist_legal as legal
d = legal.load()
open('/etc/kistengeist/legal-accepted', 'w').write(legal.record(d, time.strftime('%Y-%m-%dT%H:%M:%S%z'), 'windows-installer'))
json.dump(d, open('/etc/kistengeist/legal-accepted.json', 'w'), ensure_ascii=False, indent=1)
PY
# 6. All chosen modules (log: /var/log/kistengeist/install.log).
/opt/kistengeist/bin/kistengeist-install || die "module installation failed (log: /var/log/kistengeist/install.log)"
/usr/local/sbin/backsaide2-access || true

# WLAN password: cloud-init has copied it into netplan, so the boot partition copy can go.
if [ -f /boot/firmware/network-config ] && grep -rqs "access-points" /etc/netplan/; then
    sed -i -E "s/^( *password:).*/\1 \"removed\"/" /boot/firmware/network-config
fi
# cloud-init keeps the whole user-data (token, password) in its cache and would write it back on the next boot: switch it off for good.
mkdir -p /etc/cloud && touch /etc/cloud/cloud-init.disabled
rm -rf /var/lib/cloud/instances/* /var/lib/cloud/instance /var/lib/cloud/data 2>/dev/null
rm -rf /var/lib/backsaide-offline 2>/dev/null || true
# Back to the GitHub addresses (the file:// ones from the offline run must not stay for later module runs).
cp /etc/backsaide/install.conf /etc/backsaide/release.conf
echo done >/run/backsaide-firstboot.state
say "BacksAIde is ready. Restarting in 20 seconds."
sleep 20
systemctl reboot
