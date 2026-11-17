#!/usr/bin/env bash
# tools/stage/live-untouched.sh - the live-untouched gate. RUNS ON THE HOST ONLY. Read-only.
#
# Two independent checks over the three live trees (the live data root ~/vin-demand-lab/backend/data is inside the demand-lab tree):
#
#  A. CHANGE TIME. Every file, symlink AND DIRECTORY whose ctime or mtime is newer than the Phase 0 marker ~/platform/.phase0-marker.
#     ctime is used because it cannot be set from outside: `rsync -a` copies the source mtime (so a file written by rsync looks old by
#     mtime) and `chmod` changes only ctime. A directory's times change when an entry is created, renamed or DELETED in it, so a
#     deletion shows up as its directory, and a directory is reported as "dir".
# B. CONTENT. sha256 of every source file against the baseline captured (~/platform/baseline/src-sha256/<tree>.txt: it lists
#     what the baseline walked: no node_modules, .venv, data, dist, storage, .env*) and of the backend dist against its recorded manifest
#     (~/platform/scratch/live-dist.before.sha256). Reports CHANGED, MISSING, and (via check A) added files. This catches a file that was
#     rewritten with its old times restored.
#
# Excluded from A (build or tool noise): node_modules, .venv, .git, __pycache__.
# The only legitimate live-tree writes in the project are the named files, P0.3 and P0.8 (backed up first). List them in
# ~/platform/run/live-allow.txt (or --allow FILE), one absolute path per line; a path that ends in "/" allows everything under it.
# A directory is excused when an allowed path lies directly inside it (the entry that was created or replaced there) or the directory
# itself is listed. Allowed paths are reported separately and do not fail the check. tools/hygiene/WINDOW-RUNBOOK.md writes the file.
# Every phase gate runs this.
#
#   live-untouched.sh [--marker FILE] [--allow FILE] [--list N]      exit 0 clean, 1 changes found, 2 error
# Test knobs (used by tools/ci/live-untouched-selftest.sh on a scratch tree, never pointed at a live tree): LIVE_UNTOUCHED_ROOTS,
# LIVE_UNTOUCHED_BASELINE (dir with src-sha256/<tree>.txt), LIVE_UNTOUCHED_DIST_ROOT / LIVE_UNTOUCHED_DIST_MANIFEST.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=live-untouched
STAGE_ECHO=0
. "$HERE/lib.sh"
ALLOW=${LIVE_ALLOW_FILE:-$RUN/live-allow.txt}
LIST=${LIVE_LIST_MAX:-40}
ROOTS=${LIVE_UNTOUCHED_ROOTS:-$LIVE_TREES}
BASEDIR=${LIVE_UNTOUCHED_BASELINE:-$PLATFORM/baseline}
DIST_ROOT=${LIVE_UNTOUCHED_DIST_ROOT:-$HOME/VIN-Intelligence-Platform-Docs/apps/backend/dist}
DIST_MANIFEST=${LIVE_UNTOUCHED_DIST_MANIFEST:-$PLATFORM/scratch/live-dist.before.sha256}
while [ $# -gt 0 ]; do
  case "$1" in
    --marker) MARKER=$2; shift 2;;
    --allow) ALLOW=$2; shift 2;;
    --list) LIST=$2; shift 2;;
    *) echo "live-untouched: unknown argument $1" >&2; exit 2;;
  esac
done
[ -f "$MARKER" ] || { echo "live-untouched: marker $MARKER not found" >&2; exit 2; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
: > "$tmp/all"      # "<kind>\t<path>\t<why>"
nsum=0; nsumbad=0

for t in $ROOTS; do
  [ -d "$t" ] || { echo "live-untouched: live tree $t not found" >&2; exit 2; }
  # A. change time (ctime OR mtime) on files, links and directories
  find "$t" \( -name node_modules -o -name .venv -o -name .git -o -name __pycache__ \) -prune -o \
       \( -type f -o -type l -o -type d \) \( -cnewer "$MARKER" -o -newer "$MARKER" \) -printf '%y\t%p\tctime\n' 2>/dev/null >> "$tmp/all"
  # B. content against the P0.7 baseline
  list=$BASEDIR/src-sha256/$(basename "$t").txt
  if [ -f "$list" ]; then
    nsum=$((nsum + $(wc -l < "$list")))
    ( cd "$t" && sha256sum -c "$list" 2>&1 ) | grep -v ': OK$' | while IFS= read -r line; do
      case "$line" in
        *": FAILED open or read") printf 'f\t%s\tmissing\n' "$t/${line%%: FAILED open or read}";;
        *": FAILED") printf 'f\t%s\tcontent\n' "$t/${line%%: FAILED}";;
      esac
    done >> "$tmp/all"
  else
    echo "live-untouched: warning: no baseline list $list (content check skipped for $t)" >&2
  fi
done
# the backend dist (the baseline walker skips dist)
if [ -f "$DIST_MANIFEST" ] && [ -d "$DIST_ROOT" ]; then
  nsum=$((nsum + $(wc -l < "$DIST_MANIFEST")))
  ( cd "$DIST_ROOT" && sha256sum -c "$DIST_MANIFEST" 2>&1 ) | grep -v ': OK$' | while IFS= read -r line; do
    case "$line" in
      *": FAILED open or read") p=${line%%: FAILED open or read}; printf 'f\t%s\tmissing\n' "$DIST_ROOT/${p#./}";;
      *": FAILED") p=${line%%: FAILED}; printf 'f\t%s\tcontent\n' "$DIST_ROOT/${p#./}";;
    esac
  done >> "$tmp/all"
  # files in dist that the manifest does not list
  sed 's/^[0-9a-f]*  //' "$DIST_MANIFEST" | sort > "$tmp/dist.listed"
  ( cd "$DIST_ROOT" && find . -type f | sort ) | comm -13 "$tmp/dist.listed" - | while IFS= read -r p; do
    printf 'f\t%s\tadded\n' "$DIST_ROOT/${p#./}"
  done >> "$tmp/all"
fi

# one line per path (several reasons joined), sorted
awk -F'\t' '{ if (!($2 in k)) { k[$2]=$1; r[$2]=$3 } else if (index(r[$2], $3)==0) r[$2]=r[$2] "," $3 } END { for (p in k) printf "%s\t%s\t%s\n", k[p], p, r[p] }' "$tmp/all" | sort -t$'\t' -k2 > "$tmp/uniq"

# allow list: exact path, or a prefix entry ending in "/". A directory is also excused when an allowed path lies directly in it.
: > "$tmp/allowed"; : > "$tmp/unexpected"
if [ -s "$ALLOW" ]; then
  awk -F'\t' -v allow="$ALLOW" '
    BEGIN { while ((getline l < allow) > 0) { sub(/[ \t\r]+$/, "", l); if (l == "" || l ~ /^#/) continue
              if (l ~ /\/$/) pre[l]=1; else { ex[l]=1; d=l; sub(/\/[^\/]*$/, "", d); par[d]=1 } } }
    function ok(kind, p,   a) { if (p in ex) return 1; for (a in pre) if (index(p "/", a) == 1 || index(p, a) == 1) return 1
                                if (kind == "d" && (p in par)) return 1; return 0 }
    { if (ok($1, $2)) print > "'"$tmp"'/allowed"; else print > "'"$tmp"'/unexpected" }' "$tmp/uniq"
else
  cp "$tmp/uniq" "$tmp/unexpected"
fi
na=$(wc -l < "$tmp/allowed"); nu=$(wc -l < "$tmp/unexpected")
echo "live-untouched: marker $MARKER ($(stat -c %y "$MARKER" | cut -c1-19) UTC); roots: $ROOTS"
echo "  check A (ctime/mtime on files, links, directories) and check B (sha256 of $nsum baseline files incl. dist)"
echo "  paths changed: $(wc -l < "$tmp/uniq")  (allowed by $ALLOW: $na, unexpected: $nu)"
[ "$na" -gt 0 ] && { echo "  allowed:"; head -"$LIST" "$tmp/allowed" | awk -F'\t' '{printf "    %s %s (%s)\n", $1, $2, $3}'; }
if [ "$nu" -gt 0 ]; then
  echo "  UNEXPECTED (kind f=file l=link d=directory):"
  head -"$LIST" "$tmp/unexpected" | awk -F'\t' '{printf "    %s %s (%s)\n", $1, $2, $3}'
  [ "$nu" -gt "$LIST" ] && echo "    ... and $((nu - LIST)) more"
  echo "live-untouched: FAIL"
  exit 1
fi
echo "live-untouched: OK"
exit 0
