#!/usr/bin/env bash
# Backup restore test. RUNS ON THE HOST ONLY. Proves a backup can be restored, with no scratch database ever created on the
# live cluster:
#   1. picks the latest complete dump set (or --dump <stamp>), verifies its sha256 and that the second copy is identical
#   2. initdb's a SCRATCH CLUSTER in ~/scratch/pg-restore-<stamp> on port 5433 (unix socket only, no TCP, trust inside the
#      0700 directory), same encoding and locale as live
#   3. restores the globals (roles) and the dump into it
#   4. computes the per-table manifest (row count, row-content hash, id hash) on the restored copy and compares it with
#        a. the manifest taken inside the dump's own snapshot   -> must be IDENTICAL (FAIL otherwise)
#        b. live right now (read-only session)                  -> differences are DRIFT: reported; FAIL with --strict-live
#      and prints the headline tables (vehicles, vehicle_attributes, users, dealer_recommendations)
#   5. destroys the scratch cluster (stop, then remove ONLY that directory) and checks the live database list is unchanged
# Report: ~/backups/restore-tests/<stamp>.report.txt (+ .result holding PASS or FAIL). Exit 0 = PASS.
#
#   nice -n 10 ionice -c3 restore-test.sh [--dump STAMP] [--strict-live] [--keep]
# Starts a postgres daemon: run it DETACHED from an ssh session (setsid nohup ... < /dev/null &).
# Port 5433 is the scratch port; the script refuses if anything listens on it. Never touches live ports other than a
# read-only SELECT session on 5432.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=restore-test
. "$HERE/lib.sh"

WANT=""; STRICT=0; KEEP=0; SCR_PORT=5433; SCR_PARENT=${SCRATCH_PARENT:-$HOME/scratch}
while [ $# -gt 0 ]; do
  case "$1" in
    --dump) WANT="$2"; shift 2;;
    --strict-live) STRICT=1; shift;;
    --keep) KEEP=1; shift;;
    *) die "unknown argument $1";;
  esac
done

# A --strict-live run is a gate or diagnostic run, not the scheduled monthly test: its lines in backup.log carry their own tag and a
# failure that is ONLY drift against live (the restore itself identical to the dump) is logged as DRIFT, not FAIL, so a log scraper
# that alarms on FAIL does not fire for a gate run.
[ "$STRICT" = 1 ] && SCRIPT=restore-test-gate
REAL_FAIL=0; DRIFT_FAIL=0

need_cmds initdb pg_ctl pg_restore psql sha256sum flock ss diff cmp
init_root "$BACKUP_ROOT"
mkdir -p -m 700 "$BACKUP_ROOT/restore-tests" "$SCR_PARENT"
exec 9>"$BACKUP_ROOT/.locks/restore-test.lock"
flock -n 9 || die "another restore-test is running"

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
T0=$(date +%s)
REPORT="$BACKUP_ROOT/restore-tests/$STAMP.report.txt"
RESULT="$BACKUP_ROOT/restore-tests/$STAMP.result"
SCR="$SCR_PARENT/pg-restore-$STAMP"
case "$SCR" in "$HOME"/scratch/pg-restore-*|"$SCR_PARENT"/pg-restore-*) :;; *) die "unsafe scratch path $SCR";; esac
FAILED=0
say() { echo "$*" | tee -a "$REPORT"; }
fail() { say "FAIL: $*"; FAILED=1; REAL_FAIL=1; }

# ---- teardown: stop the scratch server and remove only the scratch directory ----
destroy_scratch() {
  [ -n "${SCR:-}" ] && [ -d "$SCR" ] || return 0
  if [ -f "$SCR/data/postmaster.pid" ]; then
    pg_ctl -D "$SCR/data" -m immediate -w -t 60 stop >/dev/null 2>&1 < /dev/null
  fi
  if [ "$KEEP" = 1 ]; then log "scratch kept at $SCR (--keep); server stopped"; return 0; fi
  case "$SCR" in "$SCR_PARENT"/pg-restore-*) [ ! -L "$SCR" ] && rm -rf -- "$SCR";; esac
}
on_exit() {
  local rc=$?
  destroy_scratch
  [ -e "$RESULT" ] || { echo FAIL > "$RESULT"; log "FAIL restore-test aborted rc=$rc (see $REPORT)"; }
  return 0
}
trap on_exit EXIT
: > "$REPORT"

# ---- pick and verify the dump set ----
PGD="$BACKUP_ROOT/pg/daily"
SID=${WANT:-$(latest_pg_stamp "$PGD")}
[ -n "$SID" ] || die "no complete dump set in $PGD"
PFX="$PGD/vin_central-$SID"
[ -f "$PFX.sha256" ] || die "dump set $SID not found / incomplete"
say "restore-test $STAMP: dump set $SID  ($(stat -c %s "$PFX.dump") bytes)"
( cd "$PGD" && sha256sum -c --quiet "vin_central-$SID.sha256" ) || die "dump set $SID fails its checksum"
say "  checksum of dump, globals and manifest: OK"
C2="$BACKUP_COPY2/pg/daily/vin_central-$SID.sha256"
if [ -f "$C2" ] && cmp -s "$PFX.sha256" "$C2" && ( cd "$BACKUP_COPY2/pg/daily" && sha256sum -c --quiet "vin_central-$SID.sha256" ); then
  say "  second copy ($BACKUP_COPY2): present and identical"
else
  fail "second copy of set $SID missing or different"
fi

# ---- live database list before (to prove nothing is created there) ----
plive() { psql -X -At -v ON_ERROR_STOP=1 -h "$LIVE_PGHOST" -p "$LIVE_PGPORT" -U "$DUMP_USER" "$@"; }
DBS_BEFORE=$(plive -d "$LIVE_DB" -c "SELECT string_agg(datname, ',' ORDER BY datname) FROM pg_database") || die "cannot read live"
read -r ENC COLL CTYPE < <(plive -d "$LIVE_DB" -F ' ' -c "SELECT pg_encoding_to_char(encoding), datcollate, datctype FROM pg_database WHERE datname = current_database()")

# ---- scratch cluster on :5433 ----
if ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$SCR_PORT\$" || ls /tmp/.s.PGSQL.$SCR_PORT >/dev/null 2>&1; then
  die "port $SCR_PORT is in use: refusing to start the scratch cluster"
fi
mkdir -m 700 "$SCR" "$SCR/sock"
initdb -D "$SCR/data" -U restore_admin -A trust --encoding="$ENC" --lc-collate="$COLL" --lc-ctype="$CTYPE" >"$SCR/initdb.log" 2>&1 \
  || die "initdb failed (see $SCR/initdb.log)"
cat >> "$SCR/data/postgresql.conf" <<EOF
port = $SCR_PORT
listen_addresses = ''
unix_socket_directories = '$SCR/sock'
fsync = off
synchronous_commit = off
full_page_writes = off
shared_buffers = 256MB
max_connections = 20
max_wal_size = 2GB
logging_collector = off
EOF
pg_ctl -D "$SCR/data" -l "$SCR/server.log" -w -t 90 start >/dev/null 2>&1 < /dev/null || die "scratch cluster failed to start (see $SCR/server.log)"
pscr() { psql -X -At -v ON_ERROR_STOP=1 -h "$SCR/sock" -p "$SCR_PORT" -U restore_admin "$@"; }
say "  scratch cluster: $SCR (port $SCR_PORT, unix socket only), $(pscr -d postgres -c 'SHOW server_version')"

# ---- restore ----
pscr -d postgres -q -f "$PFX.globals.sql" >"$SCR/globals.log" 2>&1 || die "globals restore failed (see $SCR/globals.log)"
pscr -d postgres -c "CREATE DATABASE $LIVE_DB OWNER $DUMP_USER" >/dev/null || die "createdb failed"
T1=$(date +%s)
timeout 3600 pg_restore --exit-on-error -j 4 -h "$SCR/sock" -p "$SCR_PORT" -U restore_admin -d "$LIVE_DB" "$PFX.dump" >"$SCR/restore.log" 2>&1 \
  || die "pg_restore failed (see $SCR/restore.log): $(tail -3 "$SCR/restore.log" | tr '\n' ' ')"
say "  restored in $(( $(date +%s) - T1 )) s"

# ---- manifests ----
run_manifest() { # $1 = out file; remaining = psql connection args
  local out=$1; shift
  psql -X -q -At -F $'\t' -v ON_ERROR_STOP=1 "$@" \
       -c "SET TimeZone='UTC'" -c "SET DateStyle='ISO, MDY'" -f "$HERE/manifest.sql" > "$out"
}
run_manifest "$SCR/restored.tsv" -h "$SCR/sock" -p "$SCR_PORT" -U restore_admin -d "$LIVE_DB" || die "manifest on restored copy failed"
PGOPTIONS='-c default_transaction_read_only=on' run_manifest "$SCR/live.tsv" -h "$LIVE_PGHOST" -p "$LIVE_PGPORT" -U "$DUMP_USER" -d "$LIVE_DB" \
  || die "manifest on live failed"
NT=$(wc -l < "$SCR/restored.tsv")

# 4a. restored vs the dump's own snapshot: must be identical
if diff <(sort "$PFX.manifest.tsv") <(sort "$SCR/restored.tsv") > "$SCR/diff-dump.txt"; then
  say "  restored copy vs dump snapshot: IDENTICAL on all $NT tables (row counts, row-content hashes, id hashes)"
else
  fail "restored copy differs from the dump's snapshot manifest ($(grep -c '^[<>]' "$SCR/diff-dump.txt") lines):"
  sed 's/\t.*//' "$SCR/diff-dump.txt" | sed 's/^/    /' | tee -a "$REPORT" >/dev/null
fi

# 4b. restored vs live now
say "  headline tables (restored | live | ids identical to live | rows identical to live):"
for t in public.vehicles public.vehicle_attributes public.users public.dealer_recommendations; do
  r=$(awk -F'\t' -v t="$t" '$1==t{print $2"\t"$3"\t"$4}' "$SCR/restored.tsv")
  l=$(awk -F'\t' -v t="$t" '$1==t{print $2"\t"$3"\t"$4}' "$SCR/live.tsv")
  rn=${r%%$'\t'*}; ln=${l%%$'\t'*}
  idm=no; [ "$(echo "$r" | cut -f3)" = "$(echo "$l" | cut -f3)" ] && idm=yes
  rhm=no; [ "$(echo "$r" | cut -f2)" = "$(echo "$l" | cut -f2)" ] && rhm=yes
  say "    $(printf '%-28s' "$t") ${rn:-MISSING} | ${ln:-MISSING} | $idm | $rhm"
  [ -n "$rn" ] || fail "$t is missing from the restored database"
done
DRIFT=$(diff <(sort "$SCR/restored.tsv") <(sort "$SCR/live.tsv") | grep -c '^>' || true)
if [ "$DRIFT" = 0 ]; then
  say "  restored copy vs live now: IDENTICAL on all $NT tables"
else
  say "  restored copy vs live now: DRIFT in $DRIFT table(s) (live changed after the dump; counts shown restored|live):"
  diff <(sort "$SCR/restored.tsv") <(sort "$SCR/live.tsv") | sed -n 's/^> //p' | cut -f1 | while read -r t; do
    say "    $t  $(awk -F'\t' -v t="$t" '$1==t{print $2}' "$SCR/restored.tsv") | $(awk -F'\t' -v t="$t" '$1==t{print $2}' "$SCR/live.tsv")"
  done
  [ "$STRICT" = 1 ] && { say "FAIL: drift against live with --strict-live"; FAILED=1; DRIFT_FAIL=1; }
fi

# roles came across (names only; hashes are never printed)
ROLES=$(pscr -d postgres -c "SELECT string_agg(rolname, ',' ORDER BY rolname) FROM pg_roles WHERE rolname !~ '^pg_' AND rolname <> 'restore_admin'")
say "  roles restored: $ROLES"
case ",$ROLES," in *",$DUMP_USER,"*) :;; *) fail "role $DUMP_USER was not restored";; esac

# ---- teardown and proof ----
destroy_scratch
if [ "$KEEP" = 0 ]; then
  [ ! -e "$SCR" ] && say "  scratch cluster destroyed ($SCR removed)" || fail "scratch directory still exists"
  if ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$SCR_PORT\$"; then fail "something still listens on $SCR_PORT"; fi
fi
DBS_AFTER=$(plive -d "$LIVE_DB" -c "SELECT string_agg(datname, ',' ORDER BY datname) FROM pg_database")
if [ "$DBS_BEFORE" = "$DBS_AFTER" ]; then say "  live cluster database list unchanged: $DBS_AFTER"; else fail "live database list changed: $DBS_BEFORE -> $DBS_AFTER"; fi

SECS=$(( $(date +%s) - T0 ))
if [ "$FAILED" = 0 ]; then
  say "RESULT: PASS ($SECS s)"; echo PASS > "$RESULT"; log "OK restore-test set=$SID tables=$NT drift=$DRIFT seconds=$SECS"; exit 0
else
  say "RESULT: FAIL ($SECS s)"; echo FAIL > "$RESULT"
  if [ "$REAL_FAIL" = 0 ] && [ "$DRIFT_FAIL" = 1 ]; then
    log "DRIFT strict-live gate run: live changed after the dump (drift in $DRIFT table(s)); the restore itself matched the dump set=$SID (see $REPORT)"
  else
    log "FAIL restore-test set=$SID (see $REPORT)"
  fi
  exit 1
fi
