#!/usr/bin/env bash
# tools/ci/p22/integration.sh - run apps/backend/test/stage-integration.js against the RUNNING stage stack (tools/stage/up.sh). HOST ONLY.
#   integration.sh [OUTDIR]
# Reads the vin_core stage password from the 600 file into the child's environment only (never a command line, never printed).
SCRIPT=p22-integration
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
R=$(readlink -f "${STAGE_RELEASE:-$P/current-stage/platform}")
OUT=${1:-$P/logs/p22i/out}
mkdir -p "$OUT"
for p in 3101 8199; do port_bound "$p" || die "nothing listens on :$p (tools/stage/up.sh)"; done
pgpw=$(envget "$ENVDIR/stage-pg.env" STAGE_PG_VIN_CORE_PASSWORD) || exit 2
[ -f "$R/apps/backend/test/stage-integration.js" ] || die "no stage-integration.js in $R (laptop: tools/sync-stage.sh --label NAME)"
cd "$R/apps/backend" || exit 1
export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch
TEST=${2:-stage-integration.js}
[[ "$TEST" =~ ^[A-Za-z0-9._-]+\.js$ ]] && [ -f "test/$TEST" ] || die "no test/$TEST in $R"
# The review-fix test also signs forged-token probes with the STAGE secret and sends one authenticated large body with the stage worker token. Both
# are read from the 600 files into the child's environment only (never a command line, never printed); a missing key just skips those probes.
jwt_secret=$(envget "$ENVDIR/stage-api.env" JWT_SECRET 2>/dev/null) || jwt_secret=""
scrape_token=$(envget "$ENVDIR/stage-service-tokens.env" SERVICE_TOKEN_WORKER_SCRAPE 2>/dev/null) || scrape_token=""
exec env PGHOST=127.0.0.1 PGPORT=$PG_PORT PGUSER=vin_core PGDATABASE=$STAGE_DB PGPASSWORD="$pgpw" \
  STAGE_BASE=http://127.0.0.1:3101 OUT="$OUT" BASELINE_DIR="$P/baseline" BASELINE_TOOLS="$R/tools/baseline" \
  GATEWAY_MODE_SH="$P/tools/stage/gateway-mode.sh" STUB_PORT=3194 API_LOG="$LOGS/stage-api-3101.log" WEB_DIR="$R/apps/frontend-next/dist" \
  STAGE_JWT_SECRET="$jwt_secret" STAGE_SCRAPE_TOKEN="$scrape_token" EXPECT_JWT_ISSUER="${EXPECT_JWT_ISSUER:-vin-central-stage}" \
  nice -n 10 node "test/$TEST"
