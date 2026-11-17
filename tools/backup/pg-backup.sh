#!/usr/bin/env bash
# Nightly PostgreSQL backup of the live vin_central database. RUNS ON THE HOST ONLY.
#
#   pg-backup.sh            (cron: 01:30 nightly, nice 10, ionice idle)
#
# Produces, in ~/backups/pg/daily/, one set per run (stamp = UTC time):
#   vin_central-<stamp>.dump          pg_dump -Fc of vin_central, taken inside an exported REPEATABLE READ snapshot
#   vin_central-<stamp>.globals.sql   pg_dumpall --globals-only (roles with their password HASHES, so mode 0600)
#   vin_central-<stamp>.manifest.tsv  per-table row count + row-content hash + id hash, computed in the SAME snapshot,
#                                     so a restore can be compared exactly (restore-test.sh) even if live moves on
#   vin_central-<stamp>.sha256        checksums of the three files; written LAST, so its presence means "set complete"
# The first set of each ISO week is also hard-linked into ~/backups/pg/weekly/. Every set is then copied to the second
# directory (D3, default ~/backups-copy2) and re-verified there. Retention (14 daily + 8 weekly) is prune.sh.
#
# Read-only on the live cluster: one SELECT-only session (the snapshot holder), pg_dump and pg_dumpall. No restart, no DDL,
# no scratch database. The dump contains password hashes and personal data: files 0600, directories 0700, never leaves
# the host. A failed run leaves no .partial file behind and writes FAIL to backup.log (exit 1).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=pg-backup
. "$HERE/lib.sh"

# Internal: runs INSIDE the psql session below, which holds the exported snapshot open while pg_dump reads it.
if [ "${1:-}" = "--dump-step" ]; then
  exec pg_dump -h "$LIVE_PGHOST" -p "$LIVE_PGPORT" -U "$DUMP_USER" -d "$LIVE_DB" -Fc -Z 6 \
       --snapshot="${PGB_SNAP:?}" -f "${PGB_OUT:?}"
fi
[ $# -eq 0 ] || die "unknown argument $1"

need_cmds pg_dump pg_dumpall pg_restore psql rsync flock sha256sum nice ionice
init_root "$BACKUP_ROOT"
mkdir -p -m 700 "$BACKUP_ROOT/pg/daily" "$BACKUP_ROOT/pg/weekly" "$BACKUP_ROOT/data" "$BACKUP_ROOT/restore-tests"
exec 9>"$BACKUP_ROOT/.locks/pg-backup.lock"
flock -n 9 || die "another pg-backup is running"
disk_guard "$BACKUP_ROOT"

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
T0=$(date +%s)
DAILY="$BACKUP_ROOT/pg/daily"
BASE="$DAILY/vin_central-$STAMP"
cleanup() { rm -f "$BASE".*.partial 2>/dev/null; }
trap cleanup EXIT

log "START stamp=$STAMP db=$LIVE_DB"
pg_isready -q -h "$LIVE_PGHOST" -p "$LIVE_PGPORT" -U "$DUMP_USER" -d "$LIVE_DB" || die "live cluster not accepting connections"

# 1. dump + manifest in one snapshot
export PGB_SELF="$HERE/pg-backup.sh" PGB_OUT="$BASE.dump.partial"
psql -X -q -v ON_ERROR_STOP=1 -h "$LIVE_PGHOST" -p "$LIVE_PGPORT" -U "$DUMP_USER" -d "$LIVE_DB" \
     -v mf="$BASE.manifest.tsv.partial" -v mansql="$HERE/manifest.sql" <<'SQL' || die "dump/manifest session failed"
SET TimeZone = 'UTC';
SET DateStyle = 'ISO, MDY';
SET statement_timeout = 0;
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot() AS snap \gset
\setenv PGB_SNAP :snap
\! "$PGB_SELF" --dump-step
\if :SHELL_ERROR
  \echo pg_dump step failed
  SELECT 1/0;
\endif
\pset tuples_only on
\pset format unaligned
\pset fieldsep '\t'
\o :mf
\i :mansql
\o
COMMIT;
SQL

# 2. globals (roles and their password hashes)
pg_dumpall -h "$LIVE_PGHOST" -p "$LIVE_PGPORT" -U "$GLOBALS_USER" --globals-only -f "$BASE.globals.sql.partial" \
  || die "pg_dumpall --globals-only failed"

# 3. validate before publishing
[ -s "$BASE.dump.partial" ] || die "dump is empty"
pg_restore -l "$BASE.dump.partial" > /dev/null || die "pg_restore --list rejects the dump"
NTAB=$(wc -l < "$BASE.manifest.tsv.partial")
[ "$NTAB" -ge 20 ] || die "manifest has only $NTAB tables"
grep -q "^CREATE ROLE $DUMP_USER;" "$BASE.globals.sql.partial" || die "globals dump has no role $DUMP_USER"

# 4. publish: atomic renames, checksum file last
for k in dump globals.sql manifest.tsv; do
  [ -e "$BASE.$k.partial" ] && mv "$BASE.$k.partial" "$BASE.$k"
done
( cd "$DAILY" && sha256sum "vin_central-$STAMP.dump" "vin_central-$STAMP.globals.sql" "vin_central-$STAMP.manifest.tsv" \
    > "vin_central-$STAMP.sha256.partial" && mv "vin_central-$STAMP.sha256.partial" "vin_central-$STAMP.sha256" ) \
  || die "checksum step failed"
chmod 600 "$BASE".dump "$BASE".globals.sql "$BASE".manifest.tsv "$BASE".sha256

# 5. weekly: first set of each ISO week is hard-linked into weekly/
WEEKLY="$BACKUP_ROOT/pg/weekly"
THIS_WEEK=$(date -u +%G-W%V)
HAVE_WEEK=0
for s in $(ls -1 "$WEEKLY" 2>/dev/null | sed -n 's/^vin_central-\([0-9]\{8\}T[0-9]\{6\}Z\)\.sha256$/\1/p'); do
  [ "$(date -u -d "${s:0:8}" +%G-W%V)" = "$THIS_WEEK" ] && HAVE_WEEK=1
done
if [ "$HAVE_WEEK" = 0 ]; then
  for k in dump globals.sql manifest.tsv sha256; do ln -f "$BASE.$k" "$WEEKLY/vin_central-$STAMP.$k"; done
  log "weekly set linked week=$THIS_WEEK"
fi

# 6. second copy (D3) and verify it
copy_set() { # $1 = destination directory
  mkdir -p -m 700 "$1"
  local k
  for k in dump globals.sql manifest.tsv sha256; do
    cp -f "$BASE.$k" "$1/vin_central-$STAMP.$k.partial" && chmod 600 "$1/vin_central-$STAMP.$k.partial" \
      && mv "$1/vin_central-$STAMP.$k.partial" "$1/vin_central-$STAMP.$k"
  done
  ( cd "$1" && sha256sum -c --quiet "vin_central-$STAMP.sha256" ) || return 1
}
init_root "$BACKUP_COPY2"
disk_guard "$BACKUP_COPY2"
mkdir -p -m 700 "$BACKUP_COPY2/pg/daily" "$BACKUP_COPY2/pg/weekly"
copy_set "$BACKUP_COPY2/pg/daily" || die "second copy failed verification"
[ "$HAVE_WEEK" = 0 ] && { copy_set "$BACKUP_COPY2/pg/weekly" || die "second weekly copy failed verification"; }

DUMP_BYTES=$(stat -c %s "$BASE.dump")
log "OK stamp=$STAMP dump_bytes=$DUMP_BYTES tables=$NTAB copy2=verified seconds=$(( $(date +%s) - T0 ))"
echo "pg-backup OK stamp=$STAMP dump=$(human "$DUMP_BYTES") tables=$NTAB"
