#!/usr/bin/env bash
# tools/ci/p27/answers.sh - Phase 2 review (finding 9): save the fold-in's /api/m/vin/{vin} answers of the 100 baseline VINs through the RUNNING stage stack (tools/stage/up.sh),
# two variants each (no repair, repair=1500), into a directory for tools/ci/p27/answercmp.sh. HOST ONLY, STAGE ONLY. Takes a while (cold lookups cost about 5 s each in the worker).
#   answers.sh OUTDIR [LIMIT]
SCRIPT=p27-answers
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
R=$(readlink -f "${STAGE_RELEASE:-$P/current-stage/platform}")
OUT=${1:?output directory}
mkdir -p "$OUT"
for p in 3101 8199; do port_bound "$p" || die "nothing listens on :$p (tools/stage/up.sh)"; done
pgpw=$(envget "$ENVDIR/stage-pg.env" STAGE_PG_VIN_CORE_PASSWORD) || exit 2
[ -f "$R/apps/backend/test/stage-vin-answers.js" ] || die "no stage-vin-answers.js in $R (laptop: tools/sync-stage.sh --label NAME)"
cd "$R/apps/backend" || exit 1
export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch
exec env PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD="$pgpw" \
  STAGE_BASE=http://127.0.0.1:3101 OUT="$OUT" BASELINE_TOOLS="$R/tools/baseline" LIMIT="${2:-100000}" \
  nice -n 10 node test/stage-vin-answers.js
