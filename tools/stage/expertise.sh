#!/usr/bin/env bash
# tools/stage/expertise.sh - the expertise app on stage: its own API door and its web server. RUNS ON THE HOST ONLY.
#
#   tools/stage/expertise.sh start  <release label> [--api-port 3105] [--web-port 3110|8080] [--bind 10.36.0.14]
#   tools/stage/expertise.sh stop   [--api-port 3105] [--web-port 3110]
#   tools/stage/expertise.sh status [--api-port 3105] [--web-port 3110]
#
# The API door: the release's Nest on 127.0.0.1:<api port> against the STAGE database, with the stage keys of
# ~/platform/env/stage-api.env (paid sources and the AI: a search of a new VIN costs money, under the platform's spend caps),
# scheduler off, EXPERTISE_RECOVER=true (this single door finishes or closes checks a restart interrupted), its own cookie name.
# The web server: apps/expertise-web/server.mjs on <bind>:<web port>, passing only sign-in and /api/expertise to the door.
# <bind> is the address users reach (default the host's VPN address); 127.0.0.1 keeps it private.
# Logs ~/platform/logs/expertise-{api,web}.log, pid files ~/platform/run/expertise-{api,web}.pid. Never touches live.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=expertise
. "$HERE/lib.sh"
need_cmds node curl ss
CMD=${1:-}; shift || true
LABEL=""; API_PORT=3105; WEB_PORT=3110; BIND=10.36.0.14
[ "$CMD" = start ] && { LABEL=${1:-}; shift || true; }
while [ $# -gt 0 ]; do
  case "$1" in
    --api-port) API_PORT=${2:-}; shift 2;;
    --web-port) WEB_PORT=${2:-}; shift 2;;
    --bind) BIND=${2:-}; shift 2;;
    *) die "unknown option $1";;
  esac
done
echo "$API_PORT" | grep -Eq '^31[0-9][0-9]$' || die "the API port must be 3100-3199 (stage range, loopback)"
echo "$WEB_PORT" | grep -Eq '^(31[0-9][0-9]|8080)$' || die "the web port must be 3100-3199 or 8080"
echo "$BIND" | grep -Eq '^(127\.0\.0\.1|10\.36\.0\.14)$' || die "--bind must be 127.0.0.1 or 10.36.0.14"
mkdir -p "$RUN" "$LOGS"
APIPID=$RUN/expertise-api.pid; WEBPID=$RUN/expertise-web.pid
APILOG=$LOGS/expertise-api.log; WEBLOG=$LOGS/expertise-web.log

stop_pid() {
  local f=$1 name=$2 pid
  [ -f "$f" ] || { echo "$name: not running"; return 0; }
  pid=$(cat "$f")
  if kill -0 "$pid" 2>/dev/null; then
    kill "$pid"; for _ in $(seq 1 30); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
    kill -0 "$pid" 2>/dev/null && kill -9 "$pid"
    echo "$name: stopped (pid $pid)"
  else
    echo "$name: not running (stale pid file)"
  fi
  rm -f "$f"
}

case "$CMD" in
  start)
    echo "$LABEL" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$' || die "usage: expertise.sh start <release label> [options]"
    R=$PLATFORM/releases/$LABEL/platform
    [ -f "$R/apps/backend/dist/expertise/expertise.module.js" ] || die "no backend build with the expertise module in $R"
    [ -f "$R/apps/expertise-web/dist/index.html" ] || die "no expertise app build in $R"
    for p in "$API_PORT" "$WEB_PORT"; do ss -Hltn | awk '{print $4}' | grep -Eq "[:.]$p\$" && die "port $p is in use"; done
    bash "$HERE/can-start.sh" || die "can-start refused (memory or watchdog)"
    APIENV=$ENVDIR/stage-api.env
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
      unset SERVE_WEB_DIR SERVE_CHAT_DIR EXPERTISE_AI_FAKE
      export VIN_STAGE=1 VIN_PLATFORM_ROLE=api HOST=127.0.0.1 PORT=$API_PORT
      export COOKIE_NAME=vc_session_expertise COOKIE_SECURE=false JWT_ISSUER=${JWT_ISSUER:-vin-central-stage}
      export FRONTEND_ORIGIN="http://$BIND:$WEB_PORT,http://127.0.0.1:$WEB_PORT,http://localhost:$WEB_PORT"
      export SCHEDULER_ENABLED=false DB_MIGRATE=false DB_SYNC=false REPORTS_RECOVER=false EXPERTISE_RECOVER=true
      export MODELS_URL=http://127.0.0.1:8199 GATEWAY_ROUTES_FILE=$RUN/gateway.routes.json
      # As the other stage doors (tools/stage/api.sh).
      export LOG_FORMAT=${STAGE_LOG_FORMAT:-text} NODE_ENV=development
      cd "$R/apps/backend" || exit 1
      exec node dist/main.js
    ) >> "$APILOG" 2>&1 < /dev/null &
    echo $! > "$APIPID"
    up=0
    for _ in $(seq 1 60); do
      kill -0 "$(cat "$APIPID")" 2>/dev/null || break
      curl -fsS --max-time 2 "http://127.0.0.1:$API_PORT/api/health/live" > /dev/null 2>&1 && { up=1; break; }
      sleep 1
    done
    [ "$up" = 1 ] || { tail -20 "$APILOG" | sed -E 's#(postgres(ql)?://[^:/@ ]+:)[^@ ]*@#\1***@#g' >&2; rm -f "$APIPID"; die "the API door did not come up"; }
    ( cd "$R/apps/expertise-web" && VIN_STAGE=1 VIN_PLATFORM_ROLE=api PORT=$WEB_PORT HOST=$BIND API_URL="http://127.0.0.1:$API_PORT" \
        exec node server.mjs ) >> "$WEBLOG" 2>&1 < /dev/null &
    echo $! > "$WEBPID"
    up=0
    for _ in $(seq 1 20); do
      curl -fsS --max-time 2 "http://$BIND:$WEB_PORT/healthz" > /dev/null 2>&1 && { up=1; break; }
      sleep 0.5
    done
    [ "$up" = 1 ] || { tail -20 "$WEBLOG" >&2; die "the expertise web server did not come up"; }
    echo "$LABEL" > "$RUN/expertise.release"
    log "expertise: release $LABEL, api 127.0.0.1:$API_PORT, web $BIND:$WEB_PORT"
    echo "expertise app: http://$BIND:$WEB_PORT  (release $LABEL, API door 127.0.0.1:$API_PORT; logs $APILOG, $WEBLOG)"
    ;;
  stop)
    stop_pid "$WEBPID" "expertise web"
    stop_pid "$APIPID" "expertise API"
    ;;
  status)
    for f in "$APIPID:API" "$WEBPID:web"; do
      pf=${f%%:*}; n=${f#*:}
      if [ -f "$pf" ] && kill -0 "$(cat "$pf")" 2>/dev/null; then echo "expertise $n: running, pid $(cat "$pf")"; else echo "expertise $n: not running"; fi
    done
    echo "release: $(cat "$RUN/expertise.release" 2>/dev/null || echo unknown)"
    curl -sS --max-time 3 "http://127.0.0.1:$API_PORT/api/health/ready"; echo
    ss -Hltn | awk '{print $4}' | grep -E "[:.]($API_PORT|$WEB_PORT)\$" || true
    ;;
  *) die "usage: expertise.sh start <release label> [--api-port N] [--web-port N] [--bind ADDR] | stop | status";;
esac
