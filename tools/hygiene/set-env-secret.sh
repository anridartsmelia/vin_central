#!/bin/bash
# tools/hygiene/set-env-secret.sh (runs ON THE GPU HOST; used only when the preflight says it must)
# Puts a fresh RANDOM value for one key into one .env file, without ever showing it.
#
#   bash ~/platform/tools/hygiene/set-env-secret.sh FILE KEY [BYTES]      # BYTES of randomness, hex-encoded (default 32 = 64 characters)
#
# What happens: the value is generated here with `openssl rand -hex`, held in a shell variable (never an argument, never
# echoed), the file is copied first to ~/platform/rollback/env-backups/ (mode 600, directory 700), and the new file is written
# beside the old one (umask 077) and renamed over it, so a failure leaves the old file intact. Only the file name and the KEY
# NAME are printed. If KEY is absent it is appended.
# Rollback: copy the backup named in the output back over FILE.
# Consequences are the caller's to know: a new JWT_SECRET logs every user out; a new WORKER_TOKEN must be set to the SAME value in
# apps/scrapers/.env and the scrapers restarted (this script cannot copy a value between files without reading it, by design:
# for that case run it on one file and let the user paste, or rotate it on both sides in a window of their choosing).
set -u
umask 077
f=${1:?usage: set-env-secret.sh FILE KEY [BYTES]}; key=${2:?usage: set-env-secret.sh FILE KEY [BYTES]}; bytes=${3:-32}
case $key in *[!A-Za-z0-9_]*|"") echo "bad key name" >&2; exit 2;; esac
[ -f "$f" ] && [ ! -L "$f" ] || { echo "not a regular file: $f" >&2; exit 2; }
case $bytes in *[!0-9]*|"") echo "BYTES must be a number" >&2; exit 2;; esac
[ "$bytes" -ge 16 ] || { echo "BYTES must be at least 16" >&2; exit 2; }
bk=$HOME/platform/rollback/env-backups; mkdir -p "$bk"; chmod 700 "$bk"
ts=$(date -u +%Y%m%dT%H%M%SZ)
dest="$bk/$(echo "$f" | sed 's|[/ ]|_|g').$ts"
cp -p "$f" "$dest" && chmod 600 "$dest" || { echo "backup failed; nothing changed" >&2; exit 1; }
val=$(openssl rand -hex "$bytes") || exit 1
[ -n "$val" ] || exit 1
tmp="$f.new.$$"
if grep -q "^$key=" "$f"; then
  V="$val" K="$key" awk 'BEGIN{FS=OFS="="} $1==ENVIRON["K"] && !done {print ENVIRON["K"] "=" ENVIRON["V"]; done=1; next} {print}' "$f" > "$tmp"
else
  { cat "$f"; [ -n "$(tail -c1 "$f")" ] && echo; printf '%s=%s\n' "$key" "$val"; } > "$tmp"
fi
chmod 600 "$tmp" && mv "$tmp" "$f" || { rm -f "$tmp"; echo "write failed; old file intact" >&2; exit 1; }
chmod 600 "$f"
unset val
echo "set $key in $f (mode $(stat -c %a "$f")); previous file saved to $dest. The value was not printed."
