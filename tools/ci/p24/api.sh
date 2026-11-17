#!/usr/bin/env bash
# tools/ci/p24/api.sh - start and stop the P2.4 test API replicas (AppModule + SchedulerModule) on the STAGE ports 3101 and 3102.
# RUNS ON THE GPU HOST ONLY. Used by tools/ci/P2.4.sh and src/scheduler/test/stage-e2e.js.
#
#   api.sh start --port 3101|3102 --db DB --scheduler true|false [--ctx DIR] [--tick-ms N]
#   api.sh stop  --port N
#
# Why this file exists: tools/stage/api.sh (P2.2) pins SCHEDULER_ENABLED=false, which is right for every other test, and runs
# `node dist/main.js`, which does not contain the scheduler module until the integration step registers it. The leader-lock test needs
# two replicas with the scheduler ENABLED, so this launcher does what api.sh does with the two differences. It never touches api.sh.
#
# Safety, same as api.sh: stage processes only (VIN_STAGE=1, VIN_PLATFORM_ROLE=api), loopback only, a stage port only, and the database
# must be the stage cluster's vin_central_stage or a scratch database named p24_*; any other DATABASE_URL is refused. The stage env file
# is PARSED line by line into the child's environment (never sourced, never printed). The paid keys of the stage env are blank, so the
# scheduler cannot spend anything; retention is off here (the tests run it on purpose, on the scratch database, themselves).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
STAGE_LIB=${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}
SCRIPT=p24-api
. "$STAGE_LIB"
set +x

CMD=${1:-}; shift || true
APIPORT=""; DB=""; SCHED=false; CTX=$PLATFORM/scratch/p24-ctx; TICK=5000
while [ $# -gt 0 ]; do
  case "$1" in
    --port) APIPORT=${2:-}; shift 2;;
    --db) DB=${2:-}; shift 2;;
    --scheduler) SCHED=${2:-}; shift 2;;
    --ctx) CTX=${2:-}; shift 2;;
    --tick-ms) TICK=${2:-}; shift 2;;
    *) die "unknown argument $1";;
  esac
done
case "$APIPORT" in 3101|3102) :;; *) die "port '$APIPORT' is not a stage API port (3101 or 3102)";; esac
case "$SCHED" in true|false) :;; *) die "--scheduler must be true or false";; esac
[[ "$TICK" =~ ^[0-9]+$ ]] || die "--tick-ms must be a number"
PIDF=$RUN/p24-api-$APIPORT.pid
LOGF=$LOGS/p24/api-$APIPORT.log

load_env_file() { # parse KEY=VALUE lines into the environment of THIS shell (a subshell of the caller); never printed
  local f=$1 line k v mode
  [ -r "$f" ] || die "cannot read $f"
  mode=$(stat -c %a "$f"); [ "$mode" = 600 ] || die "$f must be mode 600 (is $mode)"
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|\#*) continue;; esac
    k=${line%%=*}; v=${line#*=}
    [[ "$k" =~ ^[A-Z][A-Z0-9_]*$ ]] || continue
    export "$k=$v"
  done < "$f"
}

case "$CMD" in
  start)
    [ -n "$DB" ] || die "--db is required"
    [ "$DB" = "$STAGE_DB" ] || [[ "$DB" =~ ^p24_[a-z0-9_]+$ ]] || die "database $DB is neither $STAGE_DB nor a p24_* scratch database"
    pidfile_alive "$PIDF" && { log "p24 API :$APIPORT already running (pid $(cat "$PIDF"))"; exit 0; }
    [ -f "$CTX/dist/scheduler/scheduler.module.js" ] || die "no build with the scheduler module at $CTX (tools/ci/P2.4.sh builds it)"
    [ -f "$CTX/src/scheduler/test/boot-p24.js" ] || die "no boot script at $CTX/src/scheduler/test/boot-p24.js"
    bash "$STAGE_TOOLS_DIR/can-start.sh" || die "can-start refused"
    port_guard "$APIPORT" "$PIDF" || die "port guard refused port $APIPORT"
    mkdir -p "$LOGS/p24"
    (
      load_env_file "$ENVDIR/stage-api.env"
      case "${DATABASE_URL:-}" in
        *@127.0.0.1:${PG_PORT}/${STAGE_DB}|*@127.0.0.1:${PG_PORT}/${STAGE_DB}\?*|*@localhost:${PG_PORT}/${STAGE_DB}|*@localhost:${PG_PORT}/${STAGE_DB}\?*) :;;
        *) die "DATABASE_URL in stage-api.env does not target 127.0.0.1:${PG_PORT}/${STAGE_DB}; refusing to start";;
      esac
      DATABASE_URL=${DATABASE_URL/\/$STAGE_DB/\/$DB}   # same credentials, the named stage-cluster database
      export DATABASE_URL
      [ -n "${JWT_SECRET:-}" ] || die "JWT_SECRET is empty in stage-api.env"
      export VIN_STAGE=1 VIN_PLATFORM_ROLE=api HOST=127.0.0.1 PORT="$APIPORT"
      export COOKIE_NAME=${COOKIE_NAME:-vc_session_stage} COOKIE_SECURE=false
      export FRONTEND_ORIGIN="http://localhost:3101,http://localhost:3102,http://127.0.0.1:3101,http://127.0.0.1:3102"
      export SCHEDULER_ENABLED=$SCHED SCHEDULER_TICK_MS=$TICK LEADER_POLL_MS=2000 RETENTION_ENABLED=false AI_ASSESSMENT_STALE_MINUTES=20
      export DB_MIGRATE=false DB_SYNC=false
      export MODELS_URL=http://127.0.0.1:8199 WORKER_TOKEN_LEGACY=false
      export CARFAX_STORAGE_DIR=$PLATFORM/scratch/p22-storage
      # The gateway's route table: the stage's own (every family -> the Python app), never the shipped day-1 table, which names the LIVE Lab, Oracle and monitor (Phase 2 review).
      if [ ! -f "$RUN/gateway.routes.json" ]; then
        bash "$STAGE_TOOLS_DIR/gateway-mode.sh" models --base "$CTX/dist/gateway/gateway.routes.json" --out "$RUN/gateway.routes.json" > /dev/null || die "could not create the stage route table"
      fi
      export GATEWAY_ROUTES_FILE=$RUN/gateway.routes.json
      export NODE_ENV=development
      unset RAD_DIR SERVE_WEB_DIR
      mkdir -p "$CARFAX_STORAGE_DIR"
      cd "$CTX" || die "cannot cd to $CTX"
      setsid nohup node src/scheduler/test/boot-p24.js >> "$LOGF" 2>&1 < /dev/null &
      echo $! > "$PIDF"
    ) || exit 1
    ok=0
    for i in $(seq 1 60); do
      pidfile_alive "$PIDF" || break
      if curl -fsS --max-time 2 "http://127.0.0.1:$APIPORT/api/health/live" > /dev/null 2>&1; then ok=1; break; fi
      sleep 1
    done
    if [ "$ok" = 1 ]; then
      log "p24 API :$APIPORT up (pid $(cat "$PIDF"), database $DB, scheduler $SCHED, log $LOGF)"
    else
      tail -25 "$LOGF" | sed -E 's#(postgres(ql)?://[^:/@ ]+:)[^@ ]*@#\1***@#g' >&2
      rm -f "$PIDF"; die "p24 API :$APIPORT did not come up (log above, secrets masked)"
    fi
    ;;
  stop)
    if pidfile_alive "$PIDF"; then
      pid=$(cat "$PIDF"); kill "$pid" 2>/dev/null
      for i in $(seq 1 30); do pid_alive "$pid" || break; sleep 0.5; done
      pid_alive "$pid" && { kill -9 "$pid" 2>/dev/null; log "p24 API :$APIPORT killed (did not stop on SIGTERM)"; }
      rm -f "$PIDF"; log "p24 API :$APIPORT stopped"
    else
      rm -f "$PIDF"; log "p24 API :$APIPORT not running"
    fi
    ;;
  *) echo "usage: api.sh start --port 3101|3102 --db DB --scheduler true|false [--ctx DIR] [--tick-ms N] | stop --port N" >&2; exit 2;;
esac
