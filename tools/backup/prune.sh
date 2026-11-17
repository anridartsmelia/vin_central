#!/usr/bin/env bash
# Backup retention. RUNS ON THE HOST ONLY. Only ever removes this tool's OWN backup artefacts, by strict name pattern, inside a
# directory that carries the .vin-backup-root marker.
#
#   prune.sh [--apply] [--daily 14] [--weekly 8] [--data 8] [--reports 12] [--root DIR]...
#
# Default is a DRY RUN that lists what would go; cron passes --apply. Roots default to ~/backups and the second copy.
#   pg/daily, pg/weekly   complete sets (vin_central-<stamp>.sha256 present); keep the newest N, remove the older sets
#   data                  snapshot directories <stamp>; keep the newest N complete (MANIFEST.txt) ones
#   restore-tests         report files <stamp>.*; keep the newest N stamps
#   leftovers             *.partial files and directories older than one day (debris of an interrupted run)
# It never removes the newest complete item of a kind, whatever the numbers say.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=prune
. "$HERE/lib.sh"

APPLY=0; KD=14; KW=8; KS=8; KR=12; ROOTS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --apply) APPLY=1; shift;;
    --daily) KD="$2"; shift 2;;
    --weekly) KW="$2"; shift 2;;
    --data) KS="$2"; shift 2;;
    --reports) KR="$2"; shift 2;;
    --root) ROOTS+=("$2"); shift 2;;
    *) die "unknown argument $1";;
  esac
done
for n in "$KD" "$KW" "$KS" "$KR"; do [[ "$n" =~ ^[1-9][0-9]*$ ]] || die "retention counts must be positive integers"; done
[ ${#ROOTS[@]} -gt 0 ] || ROOTS=("$BACKUP_ROOT" "$BACKUP_COPY2")

REMOVED=0
drop_file() { REMOVED=$((REMOVED+1)); if [ $APPLY = 1 ]; then rm -f -- "$1"; log "removed $1"; else echo "would remove $1"; fi; }
drop_dir() {
  REMOVED=$((REMOVED+1))
  if [ $APPLY = 1 ]; then
    [ -d "$1" ] && [ ! -L "$1" ] || return 0
    rm -rf -- "$1"; log "removed $1"
  else echo "would remove $1"; fi
}

prune_sets() { # $1 dir, $2 keep
  [ -d "$1" ] || return 0
  local stamps s i=0
  stamps=$(ls -1 "$1" | sed -n 's/^vin_central-\([0-9]\{8\}T[0-9]\{6\}Z\)\.sha256$/\1/p' | sort -r)
  for s in $stamps; do
    i=$((i+1))
    [ $i -le "$2" ] && continue
    for f in "$1"/vin_central-"$s".*; do [ -e "$f" ] && drop_file "$f"; done
  done
}
prune_snapshots() { # $1 dir, $2 keep
  [ -d "$1" ] || return 0
  local d i=0
  for d in $(ls -1 "$1" | grep -E "$STAMP_RE" | sort -r); do
    [ -f "$1/$d/MANIFEST.txt" ] || continue
    i=$((i+1))
    [ $i -le "$2" ] && continue
    drop_dir "$1/$d"
  done
}
prune_reports() { # $1 dir, $2 keep
  [ -d "$1" ] || return 0
  local s i=0 f
  for s in $(ls -1 "$1" | sed -n 's/^\([0-9]\{8\}T[0-9]\{6\}Z\)\..*$/\1/p' | sort -ur); do
    i=$((i+1))
    [ $i -le "$2" ] && continue
    for f in "$1/$s".*; do [ -e "$f" ] && drop_file "$f"; done
  done
}
prune_debris() { # $1 root: *.partial older than a day, only under the known subdirectories
  local d f
  for d in pg/daily pg/weekly data restore-tests; do
    [ -d "$1/$d" ] || continue
    while IFS= read -r -d '' f; do
      if [ -d "$f" ]; then drop_dir "$f"; else drop_file "$f"; fi
    done < <(find "$1/$d" -maxdepth 1 -name '*.partial' -mtime +0 -print0)
  done
}

for r in "${ROOTS[@]}"; do
  [ -d "$r" ] || { log "skip $r (absent)"; continue; }
  [ -e "$r/.vin-backup-root" ] || die "refusing: $r has no .vin-backup-root marker (not a backup root made by these tools)"
  live_guard "$r"
  [ $APPLY = 1 ] || echo "== $r (dry run) =="
  prune_sets "$r/pg/daily" "$KD"
  prune_sets "$r/pg/weekly" "$KW"
  prune_snapshots "$r/data" "$KS"
  prune_reports "$r/restore-tests" "$KR"
  prune_debris "$r"
done
log "OK mode=$([ $APPLY = 1 ] && echo apply || echo dry-run) items=$REMOVED keep_daily=$KD keep_weekly=$KW keep_data=$KS"
[ $APPLY = 1 ] || echo "dry run: $REMOVED item(s) would be removed (use --apply)"
