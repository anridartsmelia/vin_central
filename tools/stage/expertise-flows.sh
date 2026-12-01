#!/usr/bin/env bash
# tools/stage/expertise-flows.sh <release label> [api port] [web port] - the expertise app's flows, end to end. RUNS ON THE HOST ONLY.
#
#   1. starts the release's Nest on 127.0.0.1:<api port> (default 3107) against the stage database, with NO paid key and the FAKE
#      expertise engine (EXPERTISE_AI_FAKE=true): canned Georgian answers, no Claude call, nothing costs money; scheduler off;
#      scrapers off (DEMO_PAID_OFF=true): a collection never queues an AutoHelperBot job, which the stage worker would run for real
#   2. starts the expertise app's server (apps/expertise-web/server.mjs) on 127.0.0.1:<web port> (default 3108) in front of it
#   3. picks a VIN whose four sources are all held on stage (or VIN=...), so the check runs without any collection call
#   4. API flows: apps/backend/test/expertise-flows.js, also with OUTCOME_VIN (a synthetic VIN, ZZEXPERTFLOW00001): with no paid
#      key and no scrapers, API Auctions / CarFax / AutoHelperBot each say why they could not check; NHTSA (free) answers.
#      Browser flows: apps/expertise-web e2e/ and apps/expert-web e2e/ (/v2/)
#   5. removes the fake checks of that VIN, the synthetic VIN's rows and the throw-away users, stops both.
#      Logs: ~/platform/logs/flows/expertise.<label>.<UTC>/
# Needs: the release built (tools/stage/stack.sh build <label>, npm run build in apps/expertise-web) and the 0400 migration applied
# to the stage database (node dist/platform-db/cli.js apply, as vin_core).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=expertise-flows
. "$HERE/lib.sh"
need_cmds node npx curl ss
LABEL=${1:-}; API_PORT=${2:-3107}; WEB_PORT=${3:-3108}
echo "$LABEL" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$' || die "usage: expertise-flows.sh <release label> [api port] [web port]"
for p in "$API_PORT" "$WEB_PORT"; do
  echo "$p" | grep -Eq '^31[0-9][0-9]$' || die "ports must be 3100-3199 (stage door range)"
  ss -Hltn | awk '{print $4}' | grep -Eq "[:.]$p\$" && die "port $p is in use"
done
R=$PLATFORM/releases/$LABEL/platform
[ -f "$R/apps/backend/dist/main.js" ] || die "no backend build in $R (tools/stage/stack.sh build $LABEL)"
[ -f "$R/apps/backend/dist/expertise/expertise.module.js" ] || die "the backend build in $R has no expertise module"
[ -f "$R/apps/expertise-web/dist/index.html" ] || die "no expertise app build in $R (npm run build in apps/expertise-web)"
[ -f "$R/apps/expert-web/dist/index.html" ] || die "no redesigned app build in $R (npm run build in apps/expert-web)"
bash "$HERE/can-start.sh" || die "can-start refused (memory or watchdog)"
OUT=$PLATFORM/logs/flows/expertise.$LABEL.$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$OUT" "$OUT/storage" "$OUT/shots"; chmod 700 "$OUT"
APIENV=$ENVDIR/stage-api.env
PGENV=$ENVDIR/stage-pg.env
CREDS=$OUT/creds.json
API_PID=""; WEB_PID=""; VIN_=""; OUTCOME_VIN=ZZEXPERTFLOW00001
PGPW=$(envget "$PGENV" STAGE_PG_VIN_CORE_PASSWORD) || die "cannot read the vin_core stage password"
pgenv() { env PGHOST=127.0.0.1 PGPORT="$PG_PORT" PGUSER=vin_core PGDATABASE="$STAGE_DB" PGPASSWORD="$PGPW" "$@"; }
dbtool() { ( cd "$R/apps/expertise-web" && pgenv P22_CTX="$R/apps/backend" node e2e/db.cjs "$@" ); }
stop() { local pid=$1; [ -n "$pid" ] && kill "$pid" 2>/dev/null && { for _ in $(seq 1 30); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done; kill -9 "$pid" 2>/dev/null; }; }
cleanup() {
  rm -f "$CREDS"
  [ -n "$VIN_" ] && dbtool cleanup "$VIN_" >> "$OUT/db.log" 2>&1
  dbtool cleanup-synthetic "$OUTCOME_VIN" >> "$OUT/db.log" 2>&1
  ( cd "$R/apps/frontend-next" && pgenv P22_CTX="$R/apps/backend" node e2e/real-door/seed.cjs cleanup ) >> "$OUT/seed.log" 2>&1
  stop "$WEB_PID"; stop "$API_PID"; PGPW=""
}
trap cleanup EXIT

dbtool ready || die "ops.expertise_* is not on the stage database: apply the 0400 migration first (node dist/platform-db/cli.js apply)"
VIN_=${VIN:-$(dbtool pick-vin 2> "$OUT/db.log")} || die "no usable VIN: $(cat "$OUT/db.log")"
echo "$VIN_" | grep -Eq '^[A-Z0-9]{6,17}$' || die "bad VIN '$VIN_'"
dbtool cleanup "$VIN_" >> "$OUT/db.log" 2>&1 || die "could not clear earlier fake checks of $VIN_"
dbtool cleanup-synthetic "$OUTCOME_VIN" >> "$OUT/db.log" 2>&1 || die "could not clear the synthetic VIN $OUTCOME_VIN"
echo "VIN for the flows: $VIN_"

# ---- 1. the API door -------------------------------------------------------------------------------------------------------------------
[ "$(stat -c %a "$APIENV")" = 600 ] || die "$APIENV must be mode 600"
(
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|\#*) continue;; esac
    k=${line%%=*}; v=${line#*=}
    [[ "$k" =~ ^[A-Z][A-Z0-9_]*$ ]] || continue
    export "$k=$v"
  done < "$APIENV"
  dsn_ok=0; case "${DATABASE_URL:-}" in *@127.0.0.1:5434/vin_central_stage|*@127.0.0.1:5434/vin_central_stage\?*) dsn_ok=1;; esac
  [ "$dsn_ok" = 1 ] || { echo "DATABASE_URL in stage-api.env is not the stage database; refusing" >&2; exit 1; }
  unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN AI_MODEL AI_EFFORT ASSISTANT_ANTHROPIC_API_KEY EXPERTISE_AI_MODEL
  unset CARFAX_BASE_URL CARFAX_USER CARFAX_PASSWORD APIAUCTIONS_BASE_URL APIAUCTIONS_API_TOKEN RAD_DIR
  export DEMO_PAID_OFF=true
  unset SERVE_WEB_DIR SERVE_CHAT_DIR
  export EXPERTISE_AI_FAKE=true
  export VIN_STAGE=1 VIN_PLATFORM_ROLE=api HOST=127.0.0.1 PORT=$API_PORT
  export COOKIE_NAME=vc_session_stage COOKIE_SECURE=false JWT_ISSUER=${JWT_ISSUER:-vin-central-stage}
  export FRONTEND_ORIGIN="http://127.0.0.1:$WEB_PORT,http://localhost:$WEB_PORT"
  export SCHEDULER_ENABLED=false DB_MIGRATE=false DB_SYNC=false REPORTS_RECOVER=false METRICS_ENABLED=false
  export MODELS_URL=http://127.0.0.1:8199 GATEWAY_ROUTES_FILE=$PLATFORM/run/gateway.routes.json
  export LOG_FORMAT=text WORKER_TOKEN_LEGACY=false NODE_ENV=development CARFAX_STORAGE_DIR=$OUT/storage
  cd "$R/apps/backend" || exit 1
  exec nice -n 10 node dist/main.js
) > "$OUT/api.log" 2>&1 < /dev/null &
API_PID=$!
up=0
for _ in $(seq 1 60); do
  kill -0 "$API_PID" 2>/dev/null || break
  curl -fsS --max-time 2 "http://127.0.0.1:$API_PORT/api/health/live" > /dev/null 2>&1 && { up=1; break; }
  sleep 1
done
[ "$up" = 1 ] || { tail -20 "$OUT/api.log" | sed -E 's#(postgres(ql)?://[^:/@ ]+:)[^@ ]*@#\1***@#g' >&2; die "the API door did not come up"; }

# ---- 2. the app's server ---------------------------------------------------------------------------------------------------------------
( cd "$R/apps/expertise-web" && PORT=$WEB_PORT HOST=127.0.0.1 API_URL="http://127.0.0.1:$API_PORT" exec node server.mjs ) \
  > "$OUT/web.log" 2>&1 < /dev/null &
WEB_PID=$!
up=0
for _ in $(seq 1 20); do
  curl -fsS --max-time 2 "http://127.0.0.1:$WEB_PORT/healthz" > /dev/null 2>&1 && { up=1; break; }
  sleep 0.5
done
[ "$up" = 1 ] || { tail -20 "$OUT/web.log" >&2; die "the expertise server did not come up"; }
log "expertise-flows: api :$API_PORT web :$WEB_PORT up (release $LABEL)"
echo "api :$API_PORT, web :$WEB_PORT up (release $LABEL); logs in $OUT"

( cd "$R/apps/frontend-next" && pgenv P22_CTX="$R/apps/backend" node e2e/real-door/seed.cjs seed "$CREDS" ) > "$OUT/seed.log" 2>&1 \
  || { cat "$OUT/seed.log" >&2; die "seeding the throw-away users failed"; }
rc_all=0

# ---- 3. API flows ----------------------------------------------------------------------------------------------------------------------
( cd "$R/apps/backend" && BASE="http://127.0.0.1:$WEB_PORT" CREDS="$CREDS" VIN="$VIN_" OUTCOME_VIN="$OUTCOME_VIN" \
    nice -n 10 node --test --test-reporter=spec test/expertise-flows.js ) > "$OUT/api-flows.log" 2>&1; rc=$?
echo "API flows: rc=$rc ($(grep -E '^ℹ (tests|pass|fail)' "$OUT/api-flows.log" | tr '\n' ' '))"
[ $rc = 0 ] || rc_all=1
dbtool cleanup "$VIN_" >> "$OUT/db.log" 2>&1

# ---- 4. browser flows ------------------------------------------------------------------------------------------------------------------
( cd "$R/apps/expertise-web" && export LD_LIBRARY_PATH="$HOME/envs/chromelibs/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
    FONTCONFIG_FILE="$HOME/envs/chromelibs/etc/fonts/fonts.conf" && \
  E2E_BASE_URL="http://127.0.0.1:$WEB_PORT" E2E_CREDS="$CREDS" E2E_VIN="$VIN_" E2E_SHOTS="$OUT/shots" nice -n 10 npx playwright test ) \
  > "$OUT/browser-flows.log" 2>&1; rc=$?
echo "browser flows: rc=$rc ($(grep -E '^\s+[0-9]+ (passed|failed|skipped|flaky)' "$OUT/browser-flows.log" | tr -s ' ' | tr '\n' ' '))"
[ $rc = 0 ] || rc_all=1
dbtool cleanup "$VIN_" >> "$OUT/db.log" 2>&1

# ---- 5. browser flows of the redesigned app (/v2/) --------------------------------------------------------------------------------
( cd "$R/apps/expert-web" && export LD_LIBRARY_PATH="$HOME/envs/chromelibs/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
    FONTCONFIG_FILE="$HOME/envs/chromelibs/etc/fonts/fonts.conf" && \
  E2E_BASE_URL="http://127.0.0.1:$WEB_PORT" E2E_CREDS="$CREDS" E2E_VIN="$VIN_" E2E_SHOTS="$OUT/shots" nice -n 10 npx playwright test ) \
  > "$OUT/browser-flows-v2.log" 2>&1; rc=$?
echo "browser flows (v2): rc=$rc ($(grep -E '^\s+[0-9]+ (passed|failed|skipped|flaky)' "$OUT/browser-flows-v2.log" | tr -s ' ' | tr '\n' ' '))"
[ $rc = 0 ] || rc_all=1

# no throw-away password may be left in a log
if [ -f "$CREDS" ]; then
  for p in $(node -e 'const c=require(process.argv[1]);for (const k of Object.keys(c)) console.log(c[k].password)' "$CREDS"); do
    hit=$(grep -rlF --exclude=creds.json -- "$p" "$OUT") && { echo "a throw-away password appears in: $hit" >&2; rc_all=1; }
  done
fi
echo "expertise flows: $([ $rc_all = 0 ] && echo ALL GREEN || echo FAILURES) - logs in $OUT"
exit $rc_all
