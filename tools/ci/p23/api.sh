#!/usr/bin/env bash
# tools/ci/p23/api.sh - start, stop and inspect a STAGE Nest API for the P2.3 verification. RUNS ON THE GPU HOST ONLY.
#
#   api.sh start --port 3141|3142 [--ctx DIR] [--models URL] [--requires-models true|false] [--backup-dir DIR]
#   api.sh stop  --port N
#   api.sh status --port N
#
# Why not tools/stage/api.sh: that launcher serves ports 3101/3102 and sets a fixed environment. Other Phase 2 packages verify through
# 3101 at the same time as this one, so P2.3 uses 3141 (and 3142 for the instance that has HEALTH_READY_REQUIRES_MODELS=true), loopback only,
# and adds the keys of this package (LOG_FORMAT, BACKUP_DIR, OPS_*, MODELS_PROBE_*). The safety rules are the same as api.sh: stage database
# only (DATABASE_URL must target 127.0.0.1:5434/vin_central_stage or the start is refused), loopback only, a live port is refused, role api,
# VIN_STAGE=1 so the memory guard and the watchdog know the process. Secrets: ~/platform/env/stage-api.env is PARSED into the child's
# environment (never sourced, never printed).
SCRIPT=p23-api
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
set +x

CMD=${1:-}; shift || true
APIPORT=3141; CTX=$PLATFORM/scratch/p23-ctx; MODELS=http://127.0.0.1:8197; REQUIRES=false; BACKUP_DIR_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --port) APIPORT=${2:-}; shift 2;;
    --ctx) CTX=${2:-}; shift 2;;
    --models) MODELS=${2:-}; shift 2;;
    --requires-models) REQUIRES=${2:-}; shift 2;;
    --backup-dir) BACKUP_DIR_ARG=${2:-}; shift 2;;
    *) die "unknown argument $1";;
  esac
done
case "$APIPORT" in 3141|3142) :;; *) die "port $APIPORT is not a P2.3 test port (3141 or 3142)";; esac
case "$REQUIRES" in true|false) :;; *) die "--requires-models must be true or false";; esac
PIDF=$RUN/p23-api-$APIPORT.pid
LOGDIR=$LOGS/p23
LOGF=$LOGDIR/api-$APIPORT.log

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
    pidfile_alive "$PIDF" && { log "p23 API :$APIPORT already running (pid $(cat "$PIDF"))"; exit 0; }
    [ -f "$CTX/dist/main.js" ] || die "no build at $CTX/dist/main.js (run tools/ci-host.sh P2.3)"
    bash "$STAGE_TOOLS_DIR/can-start.sh" || die "can-start refused"
    port_guard "$APIPORT" "$PIDF" || die "port guard refused port $APIPORT"
    mkdir -p "$LOGDIR"; : > "$LOGF"
    (
      load_env_file "$ENVDIR/stage-api.env"
      case "${DATABASE_URL:-}" in
        *@127.0.0.1:${PG_PORT}/${STAGE_DB}|*@127.0.0.1:${PG_PORT}/${STAGE_DB}\?*|*@localhost:${PG_PORT}/${STAGE_DB}|*@localhost:${PG_PORT}/${STAGE_DB}\?*) :;;
        *) die "DATABASE_URL in stage-api.env does not target 127.0.0.1:${PG_PORT}/${STAGE_DB}; refusing to start";;
      esac
      [ -n "${JWT_SECRET:-}" ] || die "JWT_SECRET is empty in stage-api.env"
      export VIN_STAGE=1 VIN_PLATFORM_ROLE=api HOST=127.0.0.1 PORT="$APIPORT"
      export COOKIE_NAME=${COOKIE_NAME:-vc_session_stage} COOKIE_SECURE=false
      export FRONTEND_ORIGIN="http://localhost:$APIPORT,http://127.0.0.1:$APIPORT"
      export SCHEDULER_ENABLED=false DB_MIGRATE=false DB_SYNC=false WORKER_TOKEN_LEGACY=false NODE_ENV=development
      export CARFAX_STORAGE_DIR=$PLATFORM/scratch/p22-storage
      # The gateway's route table: the stage's own (every family -> the Python app), never the shipped day-1 table, which names the LIVE Lab, Oracle and monitor (Phase 2 review).
      # A stage process refuses a live port in a legacy upstream by itself (VIN_STAGE=1); this keeps the harness from tripping that.
      if [ ! -f "$RUN/gateway.routes.json" ]; then
        bash "$STAGE_TOOLS_DIR/gateway-mode.sh" models --base "$CTX/dist/gateway/gateway.routes.json" --out "$RUN/gateway.routes.json" > /dev/null || die "could not create the stage route table"
      fi
      export GATEWAY_ROUTES_FILE=$RUN/gateway.routes.json
      # the P2.3 keys
      export MODELS_URL=$MODELS MODELS_PROBE_TTL_MS=500 MODELS_PROBE_TIMEOUT_MS=1000 OPS_CACHE_MS=500
      export LOG_FORMAT=json HEALTH_READY_REQUIRES_MODELS=$REQUIRES AUDIT_FAIL_CLOSED=true
      if [ -n "$BACKUP_DIR_ARG" ]; then export BACKUP_DIR=$BACKUP_DIR_ARG; else unset BACKUP_DIR; fi
      unset RAD_DIR SERVE_WEB_DIR METRICS_TOKEN METRICS_ALLOW_FORWARDED
      mkdir -p "$CARFAX_STORAGE_DIR"
      cd "$CTX" || die "cannot cd to $CTX"
      setsid nohup node dist/main.js >> "$LOGF" 2>&1 < /dev/null &
      echo $! > "$PIDF"
    ) || exit 1
    ok=0
    for i in $(seq 1 60); do
      pidfile_alive "$PIDF" || break
      if curl -fsS --max-time 2 "http://127.0.0.1:$APIPORT/api/health/live" > /dev/null 2>&1; then ok=1; break; fi
      sleep 1
    done
    if [ "$ok" = 1 ]; then
      log "p23 API :$APIPORT up (pid $(cat "$PIDF"), requires-models $REQUIRES, log $LOGF)"
    else
      tail -25 "$LOGF" | sed -E 's#(postgres(ql)?://[^:/@ ]+:)[^@ ]*@#\1***@#g' >&2
      rm -f "$PIDF"; die "p23 API :$APIPORT did not come up (log above, secrets masked)"
    fi
    ;;
  stop)
    if pidfile_alive "$PIDF"; then
      pid=$(cat "$PIDF"); kill "$pid" 2>/dev/null
      for i in $(seq 1 30); do pid_alive "$pid" || break; sleep 0.5; done
      pid_alive "$pid" && { kill -9 "$pid" 2>/dev/null; log "p23 API :$APIPORT killed (did not stop on SIGTERM)"; }
      rm -f "$PIDF"; log "p23 API :$APIPORT stopped"
    else
      rm -f "$PIDF"; log "p23 API :$APIPORT not running"
    fi
    ;;
  status)
    if pidfile_alive "$PIDF"; then
      echo "p23 API :$APIPORT running, pid $(cat "$PIDF"), RSS $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/"$(cat "$PIDF")"/status)"
      curl -sS --max-time 3 "http://127.0.0.1:$APIPORT/api/health/ready" || true; echo
    else
      echo "p23 API :$APIPORT not running"; exit 1
    fi
    ;;
  *) echo "usage: api.sh start|stop|status --port 3141|3142 [--ctx DIR] [--models URL] [--requires-models true|false] [--backup-dir DIR]" >&2; exit 2;;
esac
