#!/usr/bin/env bash
# Backup of the NON-REGENERABLE files. RUNS ON THE HOST ONLY.
#
#   data-backup.sh          (cron: Sunday 02:15, nice 10, ionice idle)
#
# Sources (read only):
#   <data root>/{dealers,vincentral,reference,snapshots,derived,migrate}   data root = ~/vin-demand-lab/backend/data
#   <repo>/apps/backend/storage                                           (CarFax reports and other stored files)
#   ~/scraper-profiles
#   <repo>/apps/scrapers/.pw-profile*                                     (browser sessions of the scrapers)
# NOT backed up: checkpoints (4.5 GB, regenerable), node_modules, browser Singleton* lock files, sockets.
#
# Each run is a full-looking snapshot ~/backups/data/<stamp>/ in which every file that did not change since the previous
# snapshot is a HARD LINK to it (rsync --link-dest), so a second run is incremental: only changed files are copied and cost
# disk. The snapshot is built as <stamp>.partial and renamed when complete. It carries MANIFEST.txt (per-item file counts,
# sizes, rsync transfer statistics) and SHA256SUMS (every file). Everything is 0700/0600: dealer personal data and browser
# sessions never leave the host (D3: the second copy is a second directory on this host, ~/backups-copy2, again incremental).
# Retention (8 snapshots) is prune.sh. A failed run leaves no .partial directory behind and writes FAIL to backup.log.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=data-backup
. "$HERE/lib.sh"

need_cmds rsync flock sha256sum find xargs nice ionice
init_root "$BACKUP_ROOT"
mkdir -p -m 700 "$BACKUP_ROOT/data"
exec 9>"$BACKUP_ROOT/.locks/data-backup.lock"
flock -n 9 || die "another data-backup is running"
disk_guard "$BACKUP_ROOT"

DATA_ROOT=${DATA_ROOT:-$HOME/vin-demand-lab/backend/data}
REPO=${REPO_ROOT:-$HOME/VIN-Intelligence-Platform-Docs}
PROFILES=${SCRAPER_PROFILES:-$HOME/scraper-profiles}

# label|source ; label is the path inside the snapshot
SOURCES=()
for d in dealers vincentral reference snapshots derived migrate; do SOURCES+=("data/$d|$DATA_ROOT/$d"); done
SOURCES+=("apps-backend-storage|$REPO/apps/backend/storage" "scraper-profiles|$PROFILES")
for p in "$REPO"/apps/scrapers/.pw-profile*; do [ -d "$p" ] && SOURCES+=("apps-scrapers/$(basename "$p")|$p"); done

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
T0=$(date +%s)
DROOT="$BACKUP_ROOT/data"
SNAP="$DROOT/$STAMP"
WORK="$DROOT/$STAMP.partial"
RSLOG="$DROOT/$STAMP.rsync.partial"
cleanup() {
  local rc=$?
  [ $rc -ne 0 ] && [ -s "$RSLOG" ] && mv -f "$RSLOG" "$DROOT/last-failed-rsync.log" 2>/dev/null
  [ -n "${WORK:-}" ] && rm -rf "$WORK"
  [ -n "${WORK2:-}" ] && rm -rf "$WORK2"
  rm -f "$RSLOG" "$DROOT/$STAMP.hash.partial" 2>/dev/null
  return 0
}
trap cleanup EXIT

# newest complete snapshot (it has MANIFEST.txt, written last) = link-dest source
prev_snapshot() { # $1 = data root dir
  local d
  for d in $(ls -1 "$1" 2>/dev/null | grep -E "$STAMP_RE" | sort -r); do
    [ -f "$1/$d/MANIFEST.txt" ] && { echo "$1/$d"; return; }
  done
}
PREV=$(prev_snapshot "$DROOT")
log "START stamp=$STAMP prev=${PREV##*/}"

mkdir -m 700 "$WORK"
: > "$RSLOG"
MISSING=0
for e in "${SOURCES[@]}"; do
  label=${e%%|*}; src=${e#*|}
  if [ ! -d "$src" ]; then log "WARN missing source $src"; MISSING=$((MISSING+1)); continue; fi
  mkdir -p -m 700 "$WORK/$(dirname "$label")"
  LD=()
  [ -n "$PREV" ] && [ -d "$PREV/$label" ] && LD=(--link-dest="$PREV/$label")
  echo "### $label" >> "$RSLOG"
  # Browser profiles (scraper-profiles, apps/scrapers/.pw-profile*) carry login state worth keeping (cookies, local storage) and
  # about 370 MB of regenerable HTTP, code and shader caches (36% of the first snapshot): the caches are left out. Only for
  # those sources, so a directory called Cache elsewhere in the data is never skipped. (review.)
  BX=()
  case "$label" in
    scraper-profiles*|apps-scrapers/*)
      BX=(--exclude='Cache/' --exclude='Code Cache/' --exclude='GPUCache/' --exclude='GrShaderCache/' --exclude='ShaderCache/'
          --exclude='DawnCache/' --exclude='GraphiteDawnCache/' --exclude='CacheStorage/' --exclude='component_crx_cache/');;
  esac
  rsync -rlptD --no-specials --no-devices --chmod=go-rwx --stats \
        --exclude='node_modules/' --exclude='checkpoints/' --exclude='Singleton*' "${BX[@]}" "${LD[@]}" \
        "$src/" "$WORK/$label/" >> "$RSLOG" 2>&1
  rc=$?
  # 24 = source files vanished while copying (live data changes under us): not an error
  { [ $rc -eq 0 ] || [ $rc -eq 24 ]; } || die "rsync of $label failed with exit $rc (see $RSLOG)"
done

# sizes, counts, transfer statistics
{
  echo "stamp: $STAMP"
  echo "host: $(hostname)"
  echo "previous: ${PREV##*/}"
  echo "missing_sources: $MISSING"
  echo "excluded: node_modules/ checkpoints/ Singleton* sockets devices; browser-profile caches (Cache, Code Cache, GPUCache, GrShaderCache, ShaderCache, DawnCache, CacheStorage) in scraper-profiles and apps-scrapers"
  echo
  echo "item files bytes"
  for e in "${SOURCES[@]}"; do
    label=${e%%|*}
    [ -d "$WORK/$label" ] || continue
    n=$(find "$WORK/$label" -type f | wc -l)
    b=$(du -sb "$WORK/$label" | cut -f1)
    echo "$label $n $b"
  done
  echo
  echo "rsync transfer statistics (sum over items; 'transferred' = actually copied this run, the rest are hard links)"
  tr -d ',' < "$RSLOG" | awk '
    /^Number of files:/            { files += $4 }
    /^Number of regular files transferred:/ { xfer += $6 }
    /^Total file size:/            { total += $4 }
    /^Total transferred file size:/ { xbytes += $5 }
    END { printf "files_seen=%d files_transferred=%d bytes_total=%d bytes_transferred=%d\n", files, xfer, total, xbytes }'
} > "$WORK/MANIFEST.partial"
XFER_LINE=$(tail -1 "$WORK/MANIFEST.partial")

# every file hashed (manifest files excluded), so a later restore can be verified without the source
( cd "$WORK" && find . -type f ! -name "MANIFEST.*" ! -name SHA256SUMS ! -name RSYNC.log -print0 | sort -z | xargs -0 -r sha256sum ) \
  > "$DROOT/$STAMP.hash.partial" || die "hashing failed"
mv "$DROOT/$STAMP.hash.partial" "$WORK/SHA256SUMS"

# permission audit: nothing readable by group or others
BAD=$(find "$WORK" ! -type l -perm /077 -print -quit)
[ -z "$BAD" ] || die "permission audit failed: $BAD is group/other accessible"

cp "$RSLOG" "$WORK/RSYNC.log"
chmod 600 "$WORK/SHA256SUMS" "$WORK/MANIFEST.partial" "$WORK/RSYNC.log"
mv "$WORK/MANIFEST.partial" "$WORK/MANIFEST.txt"   # written last: marks the snapshot complete
mv "$WORK" "$SNAP" && WORK=""
ln -sfn "$STAMP" "$DROOT/latest"
SIZE=$(du -sb "$SNAP" | cut -f1)
log "OK snapshot=$STAMP apparent_bytes=$SIZE $XFER_LINE"

# second copy (D3): same host, other directory, again incremental through hard links
init_root "$BACKUP_COPY2"
disk_guard "$BACKUP_COPY2"
mkdir -p -m 700 "$BACKUP_COPY2/data"
PREV2=$(prev_snapshot "$BACKUP_COPY2/data")
WORK2="$BACKUP_COPY2/data/$STAMP.partial"
LD2=()
[ -n "$PREV2" ] && LD2=(--link-dest="$PREV2/")
mkdir -m 700 "$WORK2"
rsync -rlpt --chmod=go-rwx "${LD2[@]}" "$SNAP/" "$WORK2/" || die "second copy failed"
( cd "$WORK2" && sha256sum -c --quiet SHA256SUMS ) || die "second copy failed checksum verification"
mv "$WORK2" "$BACKUP_COPY2/data/$STAMP" && WORK2=""
ln -sfn "$STAMP" "$BACKUP_COPY2/data/latest"
log "OK copy2=$BACKUP_COPY2/data/$STAMP verified seconds=$(( $(date +%s) - T0 ))"
echo "data-backup OK snapshot=$STAMP size=$(human "$SIZE") $XFER_LINE"
