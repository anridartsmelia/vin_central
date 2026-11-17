#!/usr/bin/env bash
# tools/stage/flows.sh <release label> [port] - every user flow, end to end, against a private door of a built release. RUNS ON THE HOST ONLY.
#
#   1. starts the release's Nest on 127.0.0.1:<port> (default 3106) against the stage database and the stage Python app (:8199), serving
#      the release's web app and chat app, with NO paid key (CarFax, API Auctions, Anthropic unset) and the fake assistant engine, the
#      scheduler off: nothing here costs money or touches live or the demo
#   2. API flows: apps/backend/test/stage-flows.js (the route contract for every role, sign-in, admin, cars, reports, gateway, chat, edge)
#   3. browser flows (headless chromium): apps/frontend-next e2e/real-browse.spec.ts and e2e/real-door.spec.ts, E2E_INTEGRATED=1
#   4. stops the door. Throw-away users are removed by each suite. Logs: ~/platform/logs/flows/<label>.<UTC stamp>/
# Build the release first: tools/stage/stack.sh build <label> (and npm run build in apps/assistant-web for the chat app).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=stage-flows
. "$HERE/lib.sh"
need_cmds node npx curl ss

LABEL=${1:-}; PORT_=${2:-3106}
echo "$LABEL" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$' || die "usage: flows.sh <release label> [port]"
echo "$PORT_" | grep -Eq '^31[0-9][0-9]$' || die "port must be 3100-3199 (stage door range)"
R=$PLATFORM/releases/$LABEL/platform
[ -f "$R/apps/backend/dist/main.js" ] || die "no backend build in $R (tools/stage/stack.sh build $LABEL)"
[ -f "$R/apps/frontend-next/dist/index.html" ] || die "no web build in $R"
[ -f "$R/apps/assistant-web/dist/index.html" ] || die "no chat build in $R (npm run build in apps/assistant-web)"
ss -Hltn | awk '{print $4}' | grep -Eq "[:.]$PORT_\$" && die "port $PORT_ is in use"
curl -fsS --max-time 3 http://127.0.0.1:8199/livez > /dev/null 2>&1 || die "the stage Python app on :8199 does not answer"
bash "$HERE/can-start.sh" || die "can-start refused (memory or watchdog)"

OUT=$PLATFORM/logs/flows/$LABEL.$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$OUT" "$OUT/storage"; chmod 700 "$OUT"
APIENV=$ENVDIR/stage-api.env
PGENV=$ENVDIR/stage-pg.env
DOOR_PID=""
CREDS=$OUT/creds.json

stop_door() { [ -n "$DOOR_PID" ] && kill "$DOOR_PID" 2>/dev/null && { for _ in $(seq 1 30); do kill -0 "$DOOR_PID" 2>/dev/null || break; sleep 0.5; done; kill -9 "$DOOR_PID" 2>/dev/null; }; DOOR_PID=""; }
cleanup() { rm -f "$CREDS"; stop_door; }
trap cleanup EXIT

# ---- 1. the door ------------------------------------------------------------------------------------------------------------------------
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
  unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN AI_MODEL AI_EFFORT ASSISTANT_ANTHROPIC_API_KEY
  unset CARFAX_BASE_URL CARFAX_USER CARFAX_PASSWORD APIAUCTIONS_BASE_URL APIAUCTIONS_API_TOKEN RAD_DIR DEMO_PAID_OFF
  export VIN_STAGE=1 VIN_PLATFORM_ROLE=api HOST=127.0.0.1 PORT=$PORT_
  export COOKIE_NAME=vc_session_stage COOKIE_SECURE=false JWT_ISSUER=${JWT_ISSUER:-vin-central-stage}
  export FRONTEND_ORIGIN="http://127.0.0.1:$PORT_,http://localhost:$PORT_"
  export SCHEDULER_ENABLED=false DB_MIGRATE=false DB_SYNC=false REPORTS_RECOVER=false METRICS_ENABLED=false
  export MODELS_URL=http://127.0.0.1:8199 GATEWAY_ROUTES_FILE=$PLATFORM/run/gateway.routes.json
  export LOG_FORMAT=text WORKER_TOKEN_LEGACY=false NODE_ENV=development CARFAX_STORAGE_DIR=$OUT/storage
  export ASSISTANT_ENGINE=fake ASSISTANT_USER_DAILY_CAP_USD=5 ASSISTANT_DAILY_CAP_USD=20
  export SERVE_WEB_DIR=$R/apps/frontend-next/dist SERVE_CHAT_DIR=$R/apps/assistant-web/dist
  cd "$R/apps/backend" || exit 1
  exec nice -n 10 node dist/main.js
) > "$OUT/door.log" 2>&1 < /dev/null &
DOOR_PID=$!
up=0
for _ in $(seq 1 60); do
  kill -0 "$DOOR_PID" 2>/dev/null || break
  curl -fsS --max-time 2 "http://127.0.0.1:$PORT_/api/health/live" > /dev/null 2>&1 && { up=1; break; }
  sleep 1
done
[ "$up" = 1 ] || { tail -20 "$OUT/door.log" | sed -E 's#(postgres(ql)?://[^:/@ ]+:)[^@ ]*@#\1***@#g' >&2; die "the door did not come up"; }
log "flows: door :$PORT_ up (pid $DOOR_PID, release $LABEL)"
echo "door :$PORT_ up (release $LABEL); logs in $OUT"

PGPW=$(envget "$PGENV" STAGE_PG_VIN_CORE_PASSWORD) || die "cannot read the vin_core stage password"
pgenv() { env PGHOST=127.0.0.1 PGPORT="$PG_PORT" PGUSER=vin_core PGDATABASE="$STAGE_DB" PGPASSWORD="$PGPW" "$@"; }
rc_all=0

# ---- 2. API flows -----------------------------------------------------------------------------------------------------------------------
( cd "$R/apps/backend" && pgenv BASE="http://127.0.0.1:$PORT_" POLICY="$R/docs/contracts/route-policy.json" \
    nice -n 10 node --test --test-reporter=spec test/stage-flows.js ) > "$OUT/api-flows.log" 2>&1; rc=$?
echo "API flows: rc=$rc ($(grep -E '^ℹ (tests|pass|fail)' "$OUT/api-flows.log" | tr '\n' ' '))"
[ $rc = 0 ] || rc_all=1

# the login throttle counts wrong passwords per address for a minute; the browser suites sign in many times
sleep 65

# ---- 3. browser flows -------------------------------------------------------------------------------------------------------------------
( cd "$R/apps/frontend-next" && pgenv P22_CTX="$R/apps/backend" node e2e/real-door/seed.cjs seed "$CREDS" ) > "$OUT/seed.log" 2>&1 \
  || { cat "$OUT/seed.log" >&2; die "seeding the browser users failed"; }
( cd "$R/apps/frontend-next" && export LD_LIBRARY_PATH="$HOME/envs/chromelibs/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
    FONTCONFIG_FILE="$HOME/envs/chromelibs/etc/fonts/fonts.conf" && \
  pgenv P22_CTX="$R/apps/backend" E2E_REAL=1 E2E_INTEGRATED=1 E2E_BASE_URL="http://127.0.0.1:$PORT_" E2E_CREDS="$CREDS" \
    nice -n 10 npx playwright test ) > "$OUT/browser-flows.log" 2>&1; rc=$?
( cd "$R/apps/frontend-next" && pgenv P22_CTX="$R/apps/backend" node e2e/real-door/seed.cjs cleanup ) >> "$OUT/seed.log" 2>&1
echo "browser flows: rc=$rc ($(grep -E '^\s+[0-9]+ (passed|failed|skipped|flaky)' "$OUT/browser-flows.log" | tr -s ' ' | tr '\n' ' '))"
[ $rc = 0 ] || rc_all=1

# no throw-away password may be left in a log
if [ -f "$CREDS" ]; then
  for p in $(node -e 'const c=require(process.argv[1]);for (const k of Object.keys(c)) console.log(c[k].password)' "$CREDS"); do
    hit=$(grep -rlF --exclude=creds.json -- "$p" "$OUT") && { echo "a throw-away password appears in: $hit" >&2; rc_all=1; }
  done
fi
PGPW=""
echo "flows: $([ $rc_all = 0 ] && echo ALL GREEN || echo FAILURES) - logs in $OUT"
exit $rc_all
