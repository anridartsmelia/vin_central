#!/usr/bin/env bash
# deploy/db/bootstrap/stage/apply-stage.sh - the STAGE bootstrap. RUNS ON THE GPU HOST ONLY, against the stage cluster
# (127.0.0.1:5434, database vin_central_stage) and nothing else.
#
#   apply-stage.sh [--backup | --no-backup]
#
# In order:  1 safety checks (stage cluster only)   2 a pg_dump of vin_central_stage into ~/platform/rollback (mode 600; rule 6: backup
# before every DB-touching step; taken by default only while the database has no ops schema yet, i.e. before the platform schemas)
# 3 roles.sql   4 schemas.sql   5 the stage passwords (pg-stage.sh passwords: from the mode-600
# env file, never printed)   6 deactivate the three @local.test development users   7 a report of roles, schemas and grants.
# Idempotent: run it as often as you like. It does NOT run the platform migrations (that is the Nest runner:
# node dist/platform-db/cli.js apply, as role vin_core) and does not start anything.
#
# It prints role names, counts and file names only. The record of the run goes to ~/platform/run/p11-bootstrap.txt.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
BOOT=$(cd "$HERE/.." && pwd)
SCRIPT=p11-bootstrap
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
need_cmds pg_dump pg_restore psql sha256sum
PGS=$STAGE_TOOLS_DIR/pg-stage.sh
PGENV=$ENVDIR/stage-pg.env
REC=$RUN/p11-bootstrap.txt

[ "$PG_PORT" = 5434 ] || die "stage cluster port must be 5434 (is $PG_PORT)"
[ "$STAGE_DB" = vin_central_stage ] || die "database must be vin_central_stage"
[ -f "$BOOT/roles.sql" ] && [ -f "$BOOT/schemas.sql" ] || die "roles.sql / schemas.sql not found next to this script ($BOOT)"
"$PGS" status > /dev/null 2>&1 || die "the stage cluster is not running (tools/stage/up.sh or pg-stage.sh start)"
# the stage database must be the stage one: its name and port are asserted and no live path is involved
[ "$("$PGS" psql -d postgres -At -c 'SHOW port')" = 5434 ] || die "connected server is not on port 5434"
[ "$("$PGS" psql -d "$STAGE_DB" -At -c 'select current_database()')" = vin_central_stage ] || die "wrong database"

# Backup policy: a dump is taken when the stage database does not have the ops schema yet (the true state before the platform schemas, the one a
# rollback needs), or on --backup; --no-backup never takes one. Re-runs on an already bootstrapped database take none.
case "${1:-}" in
  --no-backup) NOBACKUP=1;;
  --backup) NOBACKUP=0;;
  "") [ "$("$PGS" psql -d "$STAGE_DB" -At -c "select count(*) from pg_namespace where nspname = 'ops'")" = 0 ] && NOBACKUP=0 || NOBACKUP=1;;
  *) die "unknown argument $1 (use --backup or --no-backup)";;
esac
mkdir -p "$RUN" "$PLATFORM/rollback"
TS=$(date -u +%Y%m%dT%H%M%SZ)
{ echo "== P1.1 stage bootstrap $TS on $(hostname)"; } >> "$REC"
note() { echo "$*" | tee -a "$REC"; }

if [ "$NOBACKUP" = 0 ]; then
  DUMP=$PLATFORM/rollback/P1.1.stage-pre.$TS.dump
  pw=$(envget "$PGENV" STAGE_PG_SUPERUSER_PASSWORD) || die "no stage env file"
  ( umask 077; PGPASSWORD=$pw pg_dump -Fc -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$STAGE_DB" -f "$DUMP" ) || die "pg_dump failed"
  pw=""
  chmod 600 "$DUMP"
  n=$(pg_restore -l "$DUMP" | grep -c '^[0-9]*;')
  note "backup: $DUMP  $(stat -c %s "$DUMP") bytes, sha256 $(sha256sum "$DUMP" | cut -c1-16)..., $n catalog entries (pg_restore -l reads it)"
else
  note "backup: skipped (--no-backup)"
fi

note "-- roles.sql"
"$PGS" psql -d "$STAGE_DB" -v ON_ERROR_STOP=1 -f "$BOOT/roles.sql" 2>&1 | sed 's/^/   /' | tee -a "$REC" > /dev/null
[ "${PIPESTATUS[0]}" = 0 ] || die "roles.sql failed"
note "-- schemas.sql"
"$PGS" psql -d "$STAGE_DB" -v ON_ERROR_STOP=1 -f "$BOOT/schemas.sql" 2>&1 | sed 's/^/   /' | tee -a "$REC" > /dev/null
[ "${PIPESTATUS[0]}" = 0 ] || die "schemas.sql failed"
note "-- passwords (names only)"
"$PGS" passwords 2>&1 | sed 's/^/   /' | tee -a "$REC" | grep -E 'role vin_(core|models|batch|backup)|updated' || true
note "-- development users (@local.test), stage only"
"$PGS" psql -d "$STAGE_DB" -v ON_ERROR_STOP=1 -f "$BOOT/stage/deactivate-dev-users.sql" 2>&1 | sed 's/^/   /' | tee -a "$REC"
[ "${PIPESTATUS[0]}" = 0 ] || die "deactivate-dev-users.sql failed"
[ "$("$PGS" psql -d "$STAGE_DB" -At -c "select count(*) from users where lower(email) like '%@local.test' and is_active")" = 0 ] \
  || die "an @local.test user is still active on stage"

note "-- result"
"$PGS" psql -d "$STAGE_DB" -At -F ' | ' -c "select rolname, rolcanlogin, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls from pg_roles where rolname like 'vin%' order by 1" | sed 's/^/   role: /' | tee -a "$REC"
"$PGS" psql -d "$STAGE_DB" -At -F ' | ' -c "select nspname, pg_get_userbyid(nspowner) from pg_namespace where nspname in ('ops','models') order by 1" | sed 's/^/   schema: /' | tee -a "$REC"
note "OK  stage bootstrap done (record: $REC)"
log "p11 stage bootstrap done"
