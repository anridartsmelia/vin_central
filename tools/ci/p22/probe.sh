#!/usr/bin/env bash
# tools/ci/p22/probe.sh - ask the running stage API a few questions as a throw-away user (apps/backend/test/stage-probe.js). HOST ONLY.
#   [ROLE=admin|expert|superadmin] probe.sh /api/m/lab/meta /api/health/platform ...
SCRIPT=p22-probe
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
R=$(readlink -f "${STAGE_RELEASE:-$PLATFORM/current-stage/platform}")
port_bound 3101 || die "nothing listens on :3101 (tools/stage/up.sh)"
pgpw=$(envget "$ENVDIR/stage-pg.env" STAGE_PG_VIN_CORE_PASSWORD) || exit 2
cd "$R/apps/backend" || exit 1
exec env PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD="$pgpw" ROLE="${ROLE:-expert}" node test/stage-probe.js "$@"
