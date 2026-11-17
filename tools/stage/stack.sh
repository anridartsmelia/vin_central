#!/usr/bin/env bash
# tools/stage/stack.sh - the APPLICATION stack of the stage: Nest (door + web), the merged Python app, the workers.
# RUNS ON THE HOST ONLY. Normally you use tools/stage/up.sh and down.sh, which call this after (before) the database, supervisor and memory guard.
#
#   stack.sh start [--with-gpu] [--replica] [--only a,b]   start what is not running, in dependency order
#   stack.sh stop  [--only a,b]                            stop in reverse order (workers drain: SIGTERM, then SIGKILL after 90 s)
#   stack.sh status                                        one line per component, readiness, and the gateway table in force
#   stack.sh build [label]                                 npm ci + build of the backend and the web app inside the release (detach it: ~3 min)
#   components (start order): models  nest  estimate  batch  tailer  [gpu]  [nest2]
#
# Every process is a STAGE process: VIN_STAGE=1 and VIN_PLATFORM_ROLE=<api|estimate|batch|tailer|gpu> (the memory guard and the watchdog allow-list
# key on them; only batch and gpu are ever paused or killed by the watchdog), bound to 127.0.0.1 only, stage database only, stage data root only,
# nice 10, VIN_ORACLE_URL on a CLOSED local port (a leak to the live Oracle fails loudly), VINPRICE_WARM=0. Each heavy start goes through can-start.sh
# (memory, watchdog allow-list) and needs the memory guard (up.sh). The environment of every Python process is a WHITELIST. Secrets come from the
# mode-600 files in ~/platform/env, PARSED (never sourced), and reach a process only through its environment: never a command line, never printed.
#
# Which code runs: the release ~/platform/current-stage/platform (override STAGE_RELEASE), built in place by `stack.sh build` (node_modules and dist
# live inside the release and survive tools/sync-stage.sh, which never deletes excluded paths). The staged demand-lab library is STAGE_LAB (default
# the P1.4 copy ~/platform/releases/p14/lab/backend, which the startup assert pins to ~/platform/data). The web app Nest serves is
# <release>/apps/frontend-next/dist. The gateway talks to the Python app (tools/stage/gateway-mode.sh models); flip it with gateway-mode.sh.
#
# Knobs (environment): STAGE_ESTIMATE_WORKERS (default 1), STAGE_WITH_GPU=1, STAGE_FIT_VERSION (default stage-phase2; MUST be the same in every
# process that prices a car: it is part of the cache key, so this script is the only place that sets it), STAGE_RELEASE, STAGE_LAB.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=stack
. "$HERE/lib.sh"

REL=$(readlink -f "${STAGE_RELEASE:-$PLATFORM/current-stage/platform}" 2>/dev/null || echo "${STAGE_RELEASE:-$PLATFORM/current-stage/platform}")
LAB=${STAGE_LAB:-$PLATFORM/releases/p14/lab/backend}
MODELS_SRC=$REL/apps/models
VENV=$PLATFORM/venv-models
PY=$VENV/bin/python
PKG=${PRICE_ENGINE_PACKAGE:-$HOME/price-engine-package}
FIT_VERSION=${STAGE_FIT_VERSION:-stage-phase2}
NEST_PORT=$STAGE_NEST_PORT
WANT=$RUN/stack.want
ESTIMATE_N=${STAGE_ESTIMATE_WORKERS:-1}
case "$ESTIMATE_N" in 1|2|3) :;; *) die "STAGE_ESTIMATE_WORKERS must be 1, 2 or 3 (memory: the unmodified library)";; esac

pidf() { echo "$RUN/stack-$1.pid"; }
logf() { echo "$LOGS/stack-$1.log"; }
rss_of() { awk '/^VmRSS:/{printf "%d MB", $2/1024}' "/proc/$1/status" 2>/dev/null; }
# a pid we may signal: it carries VIN_STAGE=1 (stage processes only; nothing is ever matched by name)
is_stage_pid() { grep -qazx 'VIN_STAGE=1' "/proc/$1/environ" 2>/dev/null; }
role_of() { tr '\0' '\n' < "/proc/$1/environ" 2>/dev/null | sed -n 's/^VIN_PLATFORM_ROLE=//p' | head -1; }

# the DSN rewrite helpers are not needed here (the stage database is the default of every env file)
need_infra() {
  pidfile_alive "$RUN/memguard.pid" || die "the memory guard is not running (tools/stage/up.sh starts it)"
  [ -f "$PG_DIR/PG_VERSION" ] && pg_ctl -D "$PG_DIR" status >/dev/null 2>&1 || die "the stage Postgres cluster is not running (tools/stage/up.sh)"
}
need_release() {
  [ -f "$REL/apps/backend/dist/main.js" ] || die "the backend is not built in $REL/apps/backend (tools/stage/stack.sh build)"
  [ -f "$MODELS_SRC/platform_models/server/app.py" ] || die "no Python app in $MODELS_SRC (tools/sync-stage.sh --label NAME, then stack.sh build and the current-stage link)"
  [ -d "$LAB/demandlab" ] || die "no staged library at $LAB (tools/ci/models.sh stage-lab)"
}

# ------------------------------------------------------------------------------------------------------------------------------ Python processes
# py_start NAME ROLE ENVFILE DSNKEY CORES DATA(unused) -- MODULE...   (the pid file is written when the process exists)
py_launch() {
  local name=$1 role=$2 envf=$3 dsnkey=$4 cores=$5; shift 5
  local pf log dsn keys host port
  pf=$(pidf "$name"); log=$(logf "$name")
  pidfile_alive "$pf" && { log "$name already running (pid $(cat "$pf"))"; return 0; }
  "$STAGE_TOOLS_DIR/can-start.sh" > /dev/null || { "$STAGE_TOOLS_DIR/can-start.sh" >&2; die "the start gate refused $name (memory or watchdog)"; }
  dsn=$(envget "$ENVDIR/$envf" "$dsnkey") || exit 2
  [ -n "$dsn" ] || die "$dsnkey is empty in $envf"
  keys=""; host=127.0.0.1; port=""
  if [ "$role" = api ]; then
    keys=$(envget "$ENVDIR/$envf" PYTHON_TRUSTED_KEYS) || exit 2
    host=$(envget "$ENVDIR/$envf" HOST) || exit 2
    port=$(envget "$ENVDIR/$envf" PORT) || exit 2
    [ -n "$keys" ] || die "PYTHON_TRUSTED_KEYS is empty in $envf"
    [ "$host" = 127.0.0.1 ] || die "HOST in $envf is not 127.0.0.1"
    [ "$port" = "$STAGE_PY_PORT" ] || die "PORT in $envf is not $STAGE_PY_PORT"
    port_guard "$STAGE_PY_PORT" "$pf" || die "port guard refused $STAGE_PY_PORT"
  fi
  mkdir -p "$LOGS" "$RUN/no-vin-central"
  : >> "$log"
  (
    cd "$MODELS_SRC" || exit 1
    for v in $(compgen -e); do case $v in PATH|HOME|LANG|LC_ALL|USER|TMPDIR) ;; *) unset "$v" 2>/dev/null;; esac; done
    export LANG=C LC_ALL=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$MODELS_SRC" DEMAND_LAB_HOME="$LAB" VIRTUAL_ENV="$VENV"
    export VIN_STAGE=1 VIN_PLATFORM_ROLE="$role" VINPRICE_WARM=0 VIN_ORACLE_URL=http://127.0.0.1:9 FIT_VERSION="$FIT_VERSION"
    export VIN_CENTRAL_HOME="$RUN/no-vin-central" VINCENTRAL_ENV="$RUN/no-vin-central/absent.env" DATA_ROOT="$PLATFORM/data" PRICE_ENGINE_PACKAGE="$PKG"
    export WORKER_NAME="$name" "$dsnkey=$dsn"
    if [ "$role" = api ]; then export HOST="$host" PORT="$port" PYTHON_TRUSTED_KEYS="$keys" LOG_LEVEL=INFO; fi
    ni=$((10 - $(nice))); [ "$ni" -lt 0 ] && ni=0          # nice 10 in total, also when the caller is already niced
    exec setsid nice -n "$ni" taskset -c "$cores" "$PY" "$@"
  ) >> "$log" 2>&1 < /dev/null &
  local pid=$!
  dsn=""; keys=""
  echo "$pid" > "$pf"
  if [ "$role" = api ]; then
    local i p=""
    for i in $(seq 1 120); do
      pid_alive "$pid" || break
      p=$(port_pids "$STAGE_PY_PORT" | head -1); [ -n "$p" ] && break
      sleep 1
    done
    [ -n "$p" ] || { echo "$name did not bind $STAGE_PY_PORT; last log lines:"; tail -8 "$log" | cut -c1-300; rm -f "$pf"; return 1; }
    pid=$p; echo "$pid" > "$pf"
  else
    sleep 2
    pid_alive "$pid" || { echo "$name died at start; last log lines:"; tail -8 "$log" | cut -c1-300; rm -f "$pf"; return 1; }
  fi
  is_stage_pid "$pid" && [ "$(role_of "$pid")" = "$role" ] || { kill -KILL "$pid" 2>/dev/null; rm -f "$pf"; die "pid $pid lacks VIN_STAGE=1 or VIN_PLATFORM_ROLE=$role"; }
  log "$name up (role $role, pid $pid, nice $(ps -o ni= -p "$pid" | tr -d ' '), cores $cores, log $log)"
}

stop_pid_file() { # NAME [wait seconds]
  local name=$1 wait=${2:-30} pf pid i
  pf=$(pidf "$name")
  if ! pidfile_alive "$pf"; then rm -f "$pf"; return 0; fi
  pid=$(cat "$pf")
  if ! is_stage_pid "$pid"; then log "WARN: $pf names pid $pid, which is not a stage process; left alone"; rm -f "$pf"; return 0; fi
  kill -TERM "$pid" 2>/dev/null
  for i in $(seq 1 "$wait"); do pid_alive "$pid" || break; sleep 1; done
  if pid_alive "$pid"; then kill -KILL "$pid" 2>/dev/null; sleep 1; log "$name needed SIGKILL after ${wait} s"; fi
  rm -f "$pf"; log "$name stopped"
}

# ------------------------------------------------------------------------------------------------------------------------------ components
start_models() {
  py_launch models api stage-models.env DATABASE_URL_MODELS 0-7 -m uvicorn platform_models.server.app:app --host 127.0.0.1 --port "$STAGE_PY_PORT" --workers 1 --log-level warning || return 1
  local i
  for i in $(seq 1 120); do
    curl -fsS --max-time 2 "http://127.0.0.1:$STAGE_PY_PORT/readyz" > /dev/null 2>&1 && { log "models ready (/readyz)"; return 0; }
    sleep 1
  done
  log "WARN: models bound its port but /readyz is not ready after 120 s (the store is still loading? see $(logf models))"
  return 0
}
stop_models() { stop_pid_file models 30; }

start_nest() { # [port]
  local port=${1:-$NEST_PORT}
  [ "$port" = 3102 ] && { bash "$HERE/api.sh" start --port 3102 --ctx "$REL/apps/backend" --web "$REL/apps/frontend-next/dist" --legacy false; return $?; }
  STAGE_LOG_FORMAT=json bash "$HERE/api.sh" start --port 3101 --ctx "$REL/apps/backend" --web "$REL/apps/frontend-next/dist" --legacy false
}
stop_nest() { bash "$HERE/api.sh" stop --port 3101; }
start_nest2() { start_nest 3102; }
stop_nest2() { bash "$HERE/api.sh" stop --port 3102; }

start_estimate() { local i; for i in $(seq 1 "$ESTIMATE_N"); do py_launch "estimate-$i" estimate stage-models.env DATABASE_URL_MODELS 0-7 -m platform_models.worker.runner estimate || return 1; done; }
stop_estimate() { local f n; for f in "$RUN"/stack-estimate-*.pid; do [ -e "$f" ] || continue; n=$(basename "$f" .pid); stop_pid_file "${n#stack-}" 90; done; }
start_batch() { py_launch batch-1 batch stage-batch.env DATABASE_URL_BATCH 8-39 -m platform_models.worker.runner batch; }
stop_batch() { stop_pid_file batch-1 90; }
start_tailer() { py_launch tailer-1 tailer stage-batch.env DATABASE_URL_BATCH 0-7 -m platform_models.worker.tailer; }
stop_tailer() { stop_pid_file tailer-1 30; }
start_gpu() { py_launch gpu-1 gpu stage-gpu.env DATABASE_URL_BATCH 8-39 -m platform_models.worker.runner gpu; }
stop_gpu() { stop_pid_file gpu-1 90; }

ALL_START="models nest estimate batch tailer"
ALL_STOP="nest2 gpu tailer batch estimate nest models"

status_line() { # NAME PIDFILE-NAME
  local pf pid
  pf=$(pidf "$1")
  if pidfile_alive "$pf"; then
    pid=$(cat "$pf"); printf '  %-10s running  pid %-8s role %-9s RSS %-8s nice %s\n' "$1" "$pid" "$(role_of "$pid")" "$(rss_of "$pid")" "$(ps -o ni= -p "$pid" | tr -d ' ')"
  else
    printf '  %-10s not running\n' "$1"
  fi
}

cmd_status() {
  echo "== stage application stack (release $REL)"
  [ -e "$WANT" ] && echo "  stack.want: $(cat "$WANT")" || echo "  stack.want: absent (the stack was not started by up.sh/stack.sh)"
  status_line models
  local port pf pid
  for port in 3101 3102; do
    pf=$RUN/api-$port.pid
    if pidfile_alive "$pf"; then pid=$(cat "$pf"); printf '  %-10s running  pid %-8s role %-9s RSS %-8s nice %s\n' "nest:$port" "$pid" "$(role_of "$pid")" "$(rss_of "$pid")" "$(ps -o ni= -p "$pid" | tr -d ' ')"; else printf '  %-10s not running\n' "nest:$port"; fi
  done
  local f n
  for f in "$RUN"/stack-estimate-*.pid; do [ -e "$f" ] || continue; n=$(basename "$f" .pid); status_line "${n#stack-}"; done
  status_line batch-1; status_line tailer-1
  [ -e "$(pidf gpu-1)" ] && status_line gpu-1
  if port_bound "$STAGE_PY_PORT"; then echo "  models /readyz: $(curl -s -m 3 -o - "http://127.0.0.1:$STAGE_PY_PORT/readyz" | cut -c1-200)"; fi
  if port_bound "$NEST_PORT"; then
    echo "  nest /api/health/ready: $(curl -s -m 3 "http://127.0.0.1:$NEST_PORT/api/health/ready" | cut -c1-200)"
    echo "  web: $(curl -s -m 3 -o /dev/null -w 'GET / -> %{http_code}, %{size_download} bytes' "http://127.0.0.1:$NEST_PORT/")"
  fi
  echo "== gateway route table (tools/stage/gateway-mode.sh)"
  bash "$HERE/gateway-mode.sh" show 2>&1 | sed 's/^/  /'
}

cmd_start() {
  local only="" with_gpu=${STAGE_WITH_GPU:-0} replica=0 c
  while [ $# -gt 0 ]; do
    case "$1" in
      --with-gpu) with_gpu=1; shift;;
      --replica) replica=1; shift;;
      --only) only=${2:-}; shift 2;;
      *) die "unknown argument $1";;
    esac
  done
  need_infra; need_release
  local list="$ALL_START"; [ "$with_gpu" = 1 ] && list="$list gpu"; [ "$replica" = 1 ] && list="$list nest2"
  [ -n "$only" ] && list=$(echo "$only" | tr ',' ' ')
  mkdir -p "$RUN"
  # the gateway route table: the stage's own, in 'models' mode, created once (tools/stage/gateway-mode.sh changes it without a restart)
  if [ ! -f "$RUN/gateway.routes.json" ]; then
    bash "$HERE/gateway-mode.sh" models > /dev/null || die "could not create the stage route table"
  fi
  if [ -z "$only" ] || [ ! -e "$WANT" ]; then   # a partial start (--only) never narrows what the stack was started with
    date -u +%FT%TZ > "$RUN/stack.want.tmp"; echo "$list" >> "$RUN/stack.want.tmp"; mv -f "$RUN/stack.want.tmp" "$WANT"
  fi
  for c in $list; do
    case "$c" in models|nest|nest2|estimate|batch|tailer|gpu) :;; *) die "unknown component $c";; esac
    "start_$c" || die "$c did not start"
  done
  [ "${STACK_QUIET:-0}" = 1 ] || cmd_status
}

cmd_stop() {
  local only="" c
  while [ $# -gt 0 ]; do case "$1" in --only) only=${2:-}; shift 2;; *) die "unknown argument $1";; esac; done
  local list="$ALL_STOP"; [ -n "$only" ] && list=$(echo "$only" | tr ',' ' ')
  for c in $list; do
    case "$c" in models|nest|nest2|estimate|batch|tailer|gpu) :;; *) die "unknown component $c";; esac
    "stop_$c" || true
  done
  [ -z "$only" ] && rm -f "$WANT"
  return 0
}

cmd_build() { # npm ci and builds INSIDE the release (node_modules and dist are excluded from sync-stage, so they survive a re-sync)
  local label=${1:-} t
  [ -n "$label" ] && REL=$PLATFORM/releases/$label/platform
  [ -f "$REL/apps/backend/package.json" ] || die "no release at $REL (laptop: tools/sync-stage.sh --label NAME)"
  export VIN_STAGE=1 VIN_PLATFORM_ROLE=batch
  local job=(nice -n 10); command -v taskset >/dev/null 2>&1 && [ "$(nproc --all)" -ge 40 ] && job=(nice -n 10 taskset -c 8-39)
  log "build: backend in $REL/apps/backend"
  ( cd "$REL/apps/backend" && t=$(date +%s) && "${job[@]}" npm ci --no-audit --no-fund --loglevel=error && "${job[@]}" npm run build && echo "backend built in $(( $(date +%s) - t )) s" ) > "$LOGS/stack-build-backend.log" 2>&1 \
    || { tail -25 "$LOGS/stack-build-backend.log"; die "backend build failed (log $LOGS/stack-build-backend.log)"; }
  tail -1 "$LOGS/stack-build-backend.log"
  log "build: web app in $REL/apps/frontend-next"
  ( cd "$REL/apps/frontend-next" && t=$(date +%s) && "${job[@]}" npm ci --no-audit --no-fund --loglevel=error && "${job[@]}" npm run build && echo "web built in $(( $(date +%s) - t )) s" ) > "$LOGS/stack-build-web.log" 2>&1 \
    || { tail -25 "$LOGS/stack-build-web.log"; die "web build failed (log $LOGS/stack-build-web.log)"; }
  tail -1 "$LOGS/stack-build-web.log"
  [ -f "$REL/apps/frontend-next/dist/index.html" ] || die "no dist/index.html after the web build"
  log "build: done ($REL)"
}

case "${1:-}" in
  start) shift; cmd_start "$@";;
  stop) shift; cmd_stop "$@";;
  status) cmd_status;;
  build) shift; cmd_build "$@";;
  *) sed -n '2,12p' "${BASH_SOURCE[0]}"; exit 2;;
esac
