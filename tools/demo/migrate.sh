#!/usr/bin/env bash
# tools/demo/migrate.sh - apply the platform migrations of the ACTIVE frozen release to vin_central_demo in place. HOST ONLY.
#   migrate.sh [--status]
# Use it after `freeze.sh <label> --activate` of a release that brings new migration files, when a full refresh-from-live.sh is not wanted
# (status.sh / /api/health/ready then say "migrations": false until it ran). Runs as vin_core over 127.0.0.1:5434; never prints a password.
# A copy of the database is taken first (pg_dump -Fc into ~/platform/demo/db/pre-migrate-<stamp>.dump, mode 600).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-migrate
. "$HERE/lib.sh"
need_cmds node pg_dump
REL=$(readlink -f "$DEMO_CURRENT") || die "no active demo release"
[ -f "$REL/api/dist/platform-db/cli.js" ] || die "the release has no platform-db runner"
CMD=apply; [ "${1:-}" = --status ] && CMD=status
pw=$(envget "$ENVDIR/stage-pg.env" STAGE_PG_VIN_CORE_PASSWORD) || die "no vin_core password"
if [ "$CMD" = apply ]; then
  mkdir -p "$DEMO/db"; chmod 700 "$DEMO/db"
  D=$DEMO/db/pre-migrate-$(date -u +%Y%m%dT%H%M%SZ).dump
  spw=$(envget "$ENVDIR/stage-pg.env" STAGE_PG_SUPERUSER_PASSWORD) || die "no stage superuser password"
  ( umask 077; PGPASSWORD=$spw pg_dump -Fc -h "$PG_SOCK" -p "$PG_PORT" -U postgres -d "$DEMO_DB" -f "$D" ) || die "pre-migrate dump failed"
  spw=""; log "backup: $D ($(stat -c %s "$D") bytes)"
fi
( cd "$REL/api" && unset DATABASE_URL && PGHOST=127.0.0.1 PGPORT=5434 PGUSER=vin_core PGDATABASE=$DEMO_DB PGPASSWORD=$pw node dist/platform-db/cli.js "$CMD" ) 2>&1 | tail -25
rc=${PIPESTATUS[0]}
pw=""
exit "$rc"
