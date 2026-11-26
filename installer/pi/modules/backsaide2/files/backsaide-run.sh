#!/bin/sh
# Start wrapper of the backsAIde service: backsaide-run <program.cjs> <data dir>
# After an update the server writes <data>/meta/update-pending ("version", "number of starts") and removes it after one healthy minute.
# If the new program does not get there in three starts, the previous file (<program>.prev) is put back, so a bad update never leaves the server dead.
# Every start: the program must carry the rights holder's signature (<program>.manifest.json, checked with verify-release.cjs and
# update-public-key.pem next to this wrapper, in a folder only the administrator can change). An unsigned or changed program never runs.
PROG="$1"
DATA="$2"
[ -n "$PROG" ] && [ -n "$DATA" ] || { echo "usage: backsaide-run <program.cjs> <data dir>" >&2; exit 2; }
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
NODE="${BSA_NODE:-node}"
# Version floor written by the installer: older signed releases are refused too.
MIN=$(sed -n 1p "$HERE/min-version" 2>/dev/null)
signed() {
  "${BSA_VERIFY_NODE:-$NODE}" "$HERE/verify-release.cjs" "$1.manifest.json" "$1" "$HERE/update-public-key.pem" "" "$MIN" >/dev/null
}
back() {
  # Copy both first, then remove both: a crash in between still leaves a program with its own manifest.
  cp -f "$PROG.prev" "$PROG" || return 1
  if [ -f "$PROG.prev.manifest.json" ]; then cp -f "$PROG.prev.manifest.json" "$PROG.manifest.json" || return 1; fi
  rm -f "$PROG.prev" "$PROG.prev.manifest.json"
}
M="$DATA/meta/update-pending"
if [ -f "$M" ]; then
  v=$(sed -n 1p "$M")
  n=$(sed -n 2p "$M")
  case "$n" in ''|*[!0-9]*) n=0 ;; esac
  n=$((n + 1))
  if [ "$n" -gt 3 ] && [ -f "$PROG.prev" ]; then
    back && rm -f "$M"
    echo "backsaide-run: update to $v did not start, went back to the previous program" >&2
  else
    printf '%s\n%s\n' "$v" "$n" > "$M"
  fi
fi
if ! signed "$PROG"; then
  if [ -f "$PROG.prev" ] && signed "$PROG.prev" && back; then
    rm -f "$M"
    echo "backsaide-run: the program has no valid signature; went back to the previous signed program" >&2
  else
    echo "backsaide-run: the program has no valid signature of the rights holder and is not started. Install backsAIde again." >&2
    # 78: the service manager does not start it again and again (RestartPreventExitStatus).
    exit 78
  fi
fi
exec "$NODE" "$PROG"
