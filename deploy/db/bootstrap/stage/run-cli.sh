#!/usr/bin/env bash
# deploy/db/bootstrap/stage/run-cli.sh - run the platform-db CLI against the STAGE database as role vin_core. HOST ONLY.
#
#   run-cli.sh [--dist DIR] <apply|status|baseline|lint|expected|gen-expected> [cli args]
#
# DIR is a built backend (a directory that holds dist/platform-db/cli.js); default: the build context ~/platform/scratch/p11-ctx.
# The vin_core password is read from ~/platform/env/stage-pg.env into a variable and handed to the child only through PGPASSWORD;
# it is never printed. The target is hard-wired to 127.0.0.1:5434 / vin_central_stage (the stage cluster), nothing else.
SCRIPT=p11-run-cli
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
DIST_DIR=$PLATFORM/scratch/p11-ctx
if [ "${1:-}" = --dist ]; then DIST_DIR=${2:?--dist needs a directory}; shift 2; fi
[ -f "$DIST_DIR/dist/platform-db/cli.js" ] || die "no built backend at $DIST_DIR (dist/platform-db/cli.js missing)"
[ "$PG_PORT" = 5434 ] && [ "$STAGE_DB" = vin_central_stage ] || die "stage target not as expected"
pw=$(envget "$ENVDIR/stage-pg.env" STAGE_PG_VIN_CORE_PASSWORD) || die "cannot read the vin_core stage password"
[ -n "$pw" ] || die "vin_core stage password is empty"
cd "$DIST_DIR" || exit 1
export PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD=$pw
unset DATABASE_URL
exec node dist/platform-db/cli.js "$@"
