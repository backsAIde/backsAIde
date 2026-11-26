#!/bin/bash
# Daily backup of the backsAIde data folder to the second USB stick (everything in it is already encrypted).
# Writes one tar file per run, checks it was written intact, keeps the newest KEEP files. Run as root.
set -euo pipefail

SRC="${BSA_BACKUP_SRC:-/var/lib/backsaide2}"
STICK_UUID="${BSA_BACKUP_UUID:-}"
MNT="${BSA_BACKUP_MNT:-/mnt/backsaide-stick}"
SUBDIR="${BSA_BACKUP_DIR:-Sicherungen/backsaide2}"
KEEP="${BSA_BACKUP_KEEP:-14}"

log() { logger -t backsaide2-backup -- "$*"; echo "$*"; }
fail() { log "FAILED: $*"; exit 1; }

[ -d "$SRC" ] || fail "source folder $SRC missing"
# No stick configured (customer installs): nothing to do, not an error.
[ -n "$STICK_UUID" ] || [ -n "${BSA_BACKUP_SKIP_MOUNT:-}" ] || { log "no backup stick configured (set BSA_BACKUP_UUID in /etc/backsaide/backup.env)"; exit 0; }
mkdir -p "$MNT"

mounted_here=0
if [ -z "${BSA_BACKUP_SKIP_MOUNT:-}" ] && ! mountpoint -q "$MNT"; then
  dev="$(blkid -U "$STICK_UUID" 2>/dev/null)" || fail "backup stick $STICK_UUID not plugged in"
  opts="noatime"
  case "$(blkid -o value -s TYPE "$dev" 2>/dev/null)" in vfat|exfat|ntfs) opts="noatime,uid=0,gid=0,umask=077" ;; esac
  mount -o "$opts" "$dev" "$MNT" || fail "could not mount $dev"
  mounted_here=1
fi
cleanup() { sync; if [ "$mounted_here" = 1 ]; then umount "$MNT" || log "warning: could not unmount $MNT"; fi; }
trap cleanup EXIT

dest="$MNT/$SUBDIR"
mkdir -p "$dest"
name="backsaide2-$(date +%Y-%m-%d-%H%M).tar"
tmp="$dest/.$name.part"

# Write and hash in one pass, then read the file back from the stick and compare.
sum_written="$(tar -C "$(dirname "$SRC")" -cf - "$(basename "$SRC")" | tee "$tmp" | sha256sum | cut -d' ' -f1)"
sync
sum_read="$(sha256sum "$tmp" | cut -d' ' -f1)"
[ "$sum_written" = "$sum_read" ] || { rm -f "$tmp"; fail "checksum mismatch after writing"; }
tar -tf "$tmp" >/dev/null || { rm -f "$tmp"; fail "archive not readable"; }
mv "$tmp" "$dest/$name"

# Keep only the newest files.
ls -1t "$dest"/backsaide2-*.tar 2>/dev/null | tail -n +"$((KEEP + 1))" | while read -r old; do rm -f -- "$old"; done

count="$(ls -1 "$dest"/backsaide2-*.tar | wc -l)"
log "OK: $name ($(du -h "$dest/$name" | cut -f1), sha256 ${sum_read:0:16}), $count backups kept"
