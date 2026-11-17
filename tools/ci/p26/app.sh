#!/usr/bin/env bash
# tools/ci/p26/app.sh - start and stop the STAGE Python API (platform_models.server.app) on 127.0.0.1:8199 for the P2.6 verification.
# RUNS ON THE GPU HOST ONLY. The stage app is started ONLY while it is tested: behind tools/stage/can-start.sh (memory and watchdog gate),
# with the memory guard running, through the port guard, with VIN_STAGE=1 VIN_PLATFORM_ROLE=api (so the guard and the watchdog know it),
# nice 10 on cores 0-7 (the API's cores in the plan), from the release label P26_LABEL (default p26) and the staged lab copy of P1.4.
#
#   app.sh start [--db NAME]   start; with --db the DSN of role vin_models is pointed at database NAME on the SAME stage cluster (scratch tests)
#   app.sh stop                SIGTERM, then SIGKILL after 30 s; checks that the port is free
#   app.sh status              pid, port, /readyz, RSS
#
# The environment of the app is a WHITELIST (everything else is unset): PATH HOME LANG LC_ALL USER TMPDIR plus the keys listed in the
# subshell below. DATABASE_URL_MODELS and PYTHON_TRUSTED_KEYS come from the mode-600 file ~/platform/env/stage-models.env, are parsed (never
# sourced) and reach the process only through its environment (never a command line, never printed). The private assertion key, JWT_SECRET
# and the service tokens are NOT passed: the Python API never holds them.
SCRIPT=p26-app
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P26_LABEL:-p26}
R=$P/releases/$LABEL/platform
SRC=$R/apps/models
LAB=${P26_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
VENV=$P/venv-models
PY=$VENV/bin/python
PIDF=$RUN/p26-api.pid
OUT=$LOGS/p26
APPLOG=${P26_APP_LOG:-$OUT/app.log}
PKG=${PRICE_ENGINE_PACKAGE:-$HOME/price-engine-package}

cmd_start() {
  local dbname=""
  if [ "${1:-}" = --db ]; then dbname=${2:?--db needs a database name}; shift 2; fi
  pidfile_alive "$PIDF" && die "already running (pid $(cat "$PIDF"))"
  [ -d "$SRC/platform_models/server" ] || die "no release at $R (laptop: tools/sync-stage.sh --label $LABEL --what platform)"
  [ -d "$LAB/demandlab" ] || die "no staged library at $LAB (tools/ci/models.sh stage-lab)"
  "$STAGE_TOOLS_DIR/can-start.sh" || die "the start gate refused (memory or watchdog)"
  pidfile_alive "$RUN/memguard.pid" || die "the memory guard is not running (tools/stage/up.sh)"
  port_guard "$STAGE_PY_PORT" "$PIDF" || die "port guard refused $STAGE_PY_PORT"
  local envf=$ENVDIR/stage-models.env dsn keys host port
  dsn=$(envget "$envf" DATABASE_URL_MODELS) || exit 2
  keys=$(envget "$envf" PYTHON_TRUSTED_KEYS) || exit 2
  host=$(envget "$envf" HOST) || exit 2
  port=$(envget "$envf" PORT) || exit 2
  [ -n "$dsn" ] && [ -n "$keys" ] || die "DATABASE_URL_MODELS or PYTHON_TRUSTED_KEYS is empty in $envf"
  [ "$host" = 127.0.0.1 ] || die "HOST in $envf is not 127.0.0.1"
  [ "$port" = "$STAGE_PY_PORT" ] || die "PORT in $envf is not $STAGE_PY_PORT"
  mkdir -p "$OUT" "$RUN/no-vin-central"
  if [ -n "$dbname" ]; then
    dsn=$(DSN_IN=$dsn "$PY" -c 'import os,sys; from psycopg.conninfo import make_conninfo; print(make_conninfo(os.environ["DSN_IN"], dbname=sys.argv[1]))' "$dbname") || die "could not rewrite the DSN"
  fi
  : >> "$APPLOG"
  (
    cd "$SRC" || exit 1
    for v in $(compgen -e); do case $v in PATH|HOME|LANG|LC_ALL|USER|TMPDIR) ;; *) unset "$v" 2>/dev/null;; esac; done
    export LANG=C LC_ALL=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB" VIRTUAL_ENV="$VENV"
    export VIN_STAGE=1 VIN_PLATFORM_ROLE=api VINPRICE_WARM=0 VIN_ORACLE_URL=http://127.0.0.1:9 FIT_VERSION=stage-phase2
    export VIN_CENTRAL_HOME="$RUN/no-vin-central" VINCENTRAL_ENV="$RUN/no-vin-central/absent.env" DATA_ROOT="$P/data" PRICE_ENGINE_PACKAGE="$PKG"
    export HOST="$host" PORT="$port" DATABASE_URL_MODELS="$dsn" PYTHON_TRUSTED_KEYS="$keys" LOG_LEVEL="${P26_LOG_LEVEL:-INFO}"
    [ -n "${P26_LIMIT_LIGHT:-}" ] && export LIMIT_LIGHT="$P26_LIMIT_LIGHT"
    exec setsid nice -n 10 taskset -c 0-7 "$PY" -m uvicorn platform_models.server.app:app --host "$HOST" --port "$PORT" --workers 1 --log-level warning
  ) >> "$APPLOG" 2>&1 < /dev/null &
  dsn=""; keys=""
  local i pid=""
  for i in $(seq 1 120); do
    pid=$(port_pids "$STAGE_PY_PORT" | head -1)
    [ -n "$pid" ] && break
    sleep 1
  done
  [ -n "$pid" ] || { echo "the app did not bind $STAGE_PY_PORT within 120 s; last log lines:"; tail -8 "$APPLOG" | cut -c1-300; exit 1; }
  echo "$pid" > "$PIDF"
  grep -qazx "VIN_STAGE=1" "/proc/$pid/environ" && grep -qazx "VIN_PLATFORM_ROLE=api" "/proc/$pid/environ" || die "pid $pid lacks VIN_STAGE or VIN_PLATFORM_ROLE"
  echo "started pid $pid (listening $(ss -Hltn | awk '{print $4}' | grep ":$STAGE_PY_PORT\$" | tr '\n' ' '))"
}

cmd_stop() {
  if ! pidfile_alive "$PIDF"; then
    rm -f "$PIDF"; echo "not running"
  else
    local pid i; pid=$(cat "$PIDF")
    kill -TERM "$pid" 2>/dev/null
    for i in $(seq 1 30); do pid_alive "$pid" || break; sleep 1; done
    pid_alive "$pid" && { kill -KILL "$pid" 2>/dev/null; sleep 1; }
    rm -f "$PIDF"; echo "stopped pid $pid"
  fi
  port_bound "$STAGE_PY_PORT" && die "port $STAGE_PY_PORT is still bound by pid $(port_pids "$STAGE_PY_PORT" | tr '\n' ' ')"
  return 0
}

cmd_status() {
  if pidfile_alive "$PIDF"; then
    local pid; pid=$(cat "$PIDF")
    echo "running pid $pid, RSS $(awk '/^VmRSS:/{printf "%d MB", $2/1024}' /proc/$pid/status)"
    echo "listening: $(ss -Hltn | awk '{print $4}' | grep ":$STAGE_PY_PORT\$" | tr '\n' ' ')"
    echo "readyz: $(curl -s -m 5 -o - -w ' http %{http_code}' "http://127.0.0.1:$STAGE_PY_PORT/readyz")"
  else
    echo "not running"
  fi
}

case "${1:-}" in
  start) shift; cmd_start "$@";;
  stop) cmd_stop;;
  status) cmd_status;;
  *) sed -n '2,13p' "$0"; exit 2;;
esac
