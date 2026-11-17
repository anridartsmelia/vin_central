#!/usr/bin/env bash
# tools/stage/api.sh - start, stop and inspect the STAGE Nest API. RUNS ON THE HOST ONLY.
#
#   tools/stage/api.sh start  [--port 3101|3102|3103] [--web DIR] [--chat-web DIR] [--legacy true|false] [--ctx DIR] [--routes FILE] [--scheduler true|false] [--migrate true|false] [--db p22i_NAME] [--assistant-engine claude|fake]
#   tools/stage/api.sh stop   [--port N]
#   tools/stage/api.sh status [--port N]
#
# What it starts: `node dist/main.js` from the backend build context (default ~/platform/scratch/p22-ctx, built by tools/ci/P2.2.sh or
# `npm run build` there from a tools/sync-stage.sh release), as a stage process:
#   VIN_STAGE=1 VIN_PLATFORM_ROLE=api  (the memory guard and the watchdog allow-list key on these; role api is never paused or killed)
#   bound to 127.0.0.1 only, on a STAGE port (3101, or 3102 for the second replica); a live port is refused (port_guard)
#   against the STAGE database only: DATABASE_URL must point at 127.0.0.1:5434/vin_central_stage or the start is refused
#   SCHEDULER_ENABLED=false (default; the leader-lock test uses --scheduler true), DB_MIGRATE=false (--migrate true on ONE instance), DB_SYNC=false
#   GATEWAY_ROUTES_FILE=~/platform/run/gateway.routes.json (--routes FILE): the stage's own route table. It is created in 'models' mode when absent
#   (tools/stage/gateway-mode.sh), so a stage API can never fall back to the shipped day-1 table, which names the LIVE services. Hot-reloaded.
# Secrets: ~/platform/env/stage-api.env is PARSED line by line into the child's environment (never sourced, never printed). Its keys are
# applied first and the ones set below (HOST, PORT, role, cookie, origins, flags) override them: the port comes from --port, not the file
# (the file says 3101, which would make a second replica collide with the first).
# The chat assistant: its engine key comes from its OWN optional file ~/platform/env/assistant-stage.env (mode 600,
# override ASSISTANT_ENV_FILE). Only the line ANTHROPIC_API_KEY=... is read, never printed, and it reaches the process as
# ASSISTANT_ANTHROPIC_API_KEY (not as ANTHROPIC_API_KEY, which the paid AI-assessment module would also pick up). No file or an
# empty value: the assistant answers "not configured" and everything else works. --assistant-engine fake: the keyword test engine
# (no network, no spend; the API accepts it only with VIN_STAGE=1). Port 3103 is the assistant's own stage door.
# Never touches a live tree, port or database.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=stage-api
. "$HERE/lib.sh"
set +x

CMD=${1:-}; shift || true
# NOT called PORT: the env file defines PORT and the parser exports it into this shell's subshell
APIPORT=$STAGE_NEST_PORT; WEB=""; CHATWEB=""; LEGACY=false; AENGINE=""; CTX=$PLATFORM/scratch/p22-ctx; ROUTES=${GATEWAY_ROUTES_FILE:-$RUN/gateway.routes.json}; SCHED=false; MIGRATE=false; DBNAME=$STAGE_DB
while [ $# -gt 0 ]; do
  case "$1" in
    --port) APIPORT=${2:-}; shift 2;;
    --web) WEB=${2:-}; shift 2;;
    --chat-web) CHATWEB=${2:-}; shift 2;;
    --legacy) LEGACY=${2:-}; shift 2;;
    --ctx) CTX=${2:-}; shift 2;;
    --routes) ROUTES=${2:-}; shift 2;;
    --scheduler) SCHED=${2:-}; shift 2;;
    --migrate) MIGRATE=${2:-}; shift 2;;
    --db) DBNAME=${2:-}; shift 2;;
    --assistant-engine) AENGINE=${2:-}; shift 2;;
    *) die "unknown argument $1";;
  esac
done
case "$APIPORT" in 3101|3102|3103) :;; *) die "port $APIPORT is not a stage API port (3101, 3102 or 3103)";; esac
case "$AENGINE" in ''|claude|fake) :;; *) die "--assistant-engine must be claude or fake";; esac
case "$LEGACY" in true|false) :;; *) die "--legacy must be true or false";; esac
case "$SCHED" in true|false) :;; *) die "--scheduler must be true or false";; esac
case "$MIGRATE" in true|false) :;; *) die "--migrate must be true or false";; esac
[ "$DBNAME" = "$STAGE_DB" ] || [[ "$DBNAME" =~ ^p22i_[a-z0-9_]+$ ]] || die "--db $DBNAME is neither $STAGE_DB nor a p22i_* scratch database"
PIDF=$RUN/api-$APIPORT.pid
LOGF=$LOGS/stage-api-$APIPORT.log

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
    pidfile_alive "$PIDF" && { log "stage API :$APIPORT already running (pid $(cat "$PIDF"))"; exit 0; }
    [ -f "$CTX/dist/main.js" ] || die "no build at $CTX/dist/main.js (run tools/ci/P2.2.sh, or npm ci and npm run build in $CTX)"
    bash "$HERE/can-start.sh" || die "can-start refused"
    port_guard "$APIPORT" "$PIDF" || die "port guard refused port $APIPORT"
    # the stage's own gateway route table (never the shipped day-1 table, which names the live services)
    # (a build without a gateway, such as the older context some CI scripts still use, has no table to create and ignores the setting)
    HAVE_ROUTES=0
    if [ -f "$ROUTES" ]; then
      HAVE_ROUTES=1
    elif [ -f "$CTX/dist/gateway/gateway.routes.json" ]; then
      bash "$HERE/gateway-mode.sh" models --base "$CTX/dist/gateway/gateway.routes.json" --out "$ROUTES" > /dev/null || die "could not create the stage route table"
      HAVE_ROUTES=1
    fi
    [ -f "$CTX/dist/gateway/gateway.routes.json" ] && [ "$HAVE_ROUTES" = 0 ] && die "no route table at $ROUTES"
    (
      load_env_file "$ENVDIR/stage-api.env"
      # the stage database and nothing else (--db NAME: a scratch database p22i_* of the SAME stage cluster, for tests that must not touch the stage data)
      case "${DATABASE_URL:-}" in
        *@127.0.0.1:${PG_PORT}/${STAGE_DB}|*@127.0.0.1:${PG_PORT}/${STAGE_DB}\?*|*@localhost:${PG_PORT}/${STAGE_DB}|*@localhost:${PG_PORT}/${STAGE_DB}\?*) :;;
        *) die "DATABASE_URL in stage-api.env does not target 127.0.0.1:${PG_PORT}/${STAGE_DB}; refusing to start";;
      esac
      if [ "$DBNAME" != "$STAGE_DB" ]; then DATABASE_URL=${DATABASE_URL/\/$STAGE_DB/\/$DBNAME}; export DATABASE_URL; fi
      [ -n "${JWT_SECRET:-}" ] || die "JWT_SECRET is empty in stage-api.env"
      export VIN_STAGE=1 VIN_PLATFORM_ROLE=api HOST=127.0.0.1 PORT="$APIPORT"
      export COOKIE_NAME=${COOKIE_NAME:-vc_session_stage} COOKIE_SECURE=false
      # the environment's name in every token it issues; a token without it or with another is refused (review: auth/jwt.strategy.ts jwtIssuer)
      export JWT_ISSUER=${JWT_ISSUER:-vin-central-stage}
      export FRONTEND_ORIGIN="http://localhost:3101,http://localhost:3102,http://localhost:3103,http://127.0.0.1:3101,http://127.0.0.1:3102,http://127.0.0.1:3103"
      export SCHEDULER_ENABLED=$SCHED DB_MIGRATE=$MIGRATE DB_SYNC=false
      export MODELS_URL=http://127.0.0.1:8199
      if [ "$HAVE_ROUTES" = 1 ]; then export GATEWAY_ROUTES_FILE=$ROUTES; fi
      export LOG_FORMAT=${STAGE_LOG_FORMAT:-text}
      export WORKER_TOKEN_LEGACY=$LEGACY
      export CARFAX_STORAGE_DIR=$PLATFORM/scratch/p22-storage
      export NODE_ENV=development
      unset RAD_DIR
      # the assistant: its key from its own file only; never from stage-api.env, never printed
      unset ASSISTANT_ANTHROPIC_API_KEY
      AFILE=${ASSISTANT_ENV_FILE:-$ENVDIR/assistant-stage.env}
      if [ -f "$AFILE" ]; then
        amode=$(stat -c %a "$AFILE"); [ "$amode" = 600 ] || die "$AFILE must be mode 600 (is $amode)"
        akey=$(sed -n 's/^ANTHROPIC_API_KEY=//p' "$AFILE" | head -1 | tr -d '\r')
        akey=${akey#\"}; akey=${akey%\"}; akey=${akey#\'}; akey=${akey%\'}
        if [ -n "$akey" ]; then export ASSISTANT_ANTHROPIC_API_KEY="$akey"; fi
        akey=""
      fi
      if [ -n "$AENGINE" ]; then export ASSISTANT_ENGINE="$AENGINE"; fi
      if [ -n "$WEB" ]; then export SERVE_WEB_DIR=$WEB; else unset SERVE_WEB_DIR; fi
      if [ -n "$CHATWEB" ]; then export SERVE_CHAT_DIR=$CHATWEB; else unset SERVE_CHAT_DIR; fi
      mkdir -p "$LOGS" "$CARFAX_STORAGE_DIR"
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
      log "stage API :$APIPORT up (pid $(cat "$PIDF"), web ${WEB:-none}, legacy worker token $LEGACY, log $LOGF)"
    else
      tail -25 "$LOGF" | sed -E 's#(postgres(ql)?://[^:/@ ]+:)[^@ ]*@#\1***@#g' >&2
      rm -f "$PIDF"; die "stage API :$APIPORT did not come up (log above, secrets masked)"
    fi
    ;;
  stop)
    if pidfile_alive "$PIDF"; then
      pid=$(cat "$PIDF"); kill "$pid" 2>/dev/null
      for i in $(seq 1 30); do pid_alive "$pid" || break; sleep 0.5; done
      pid_alive "$pid" && { kill -9 "$pid" 2>/dev/null; log "stage API :$APIPORT killed (did not stop on SIGTERM)"; }
      rm -f "$PIDF"; log "stage API :$APIPORT stopped"
    else
      rm -f "$PIDF"; log "stage API :$APIPORT not running"
    fi
    ;;
  status)
    if pidfile_alive "$PIDF"; then
      echo "stage API :$APIPORT running, pid $(cat "$PIDF"), RSS $(awk '/VmRSS/{print int($2/1024)" MB"}' /proc/"$(cat "$PIDF")"/status)"
      curl -sS --max-time 3 "http://127.0.0.1:$APIPORT/api/health/ready" || true; echo
    else
      echo "stage API :$APIPORT not running"; exit 1
    fi
    ;;
  *) echo "usage: api.sh start|stop|status [--port 3101|3102|3103] [--web DIR] [--chat-web DIR] [--legacy true|false] [--ctx DIR] [--routes FILE] [--scheduler true|false] [--migrate true|false] [--db p22i_NAME]" >&2; exit 2;;
esac
