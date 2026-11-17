#!/usr/bin/env bash
# tools/ci/p27/app.sh - start and stop the STAGE Python API (platform_models.server.app, which now mounts /m/vin and installs the in-process resolver) on 127.0.0.1:8199
# for the P2.7 verification. RUNS ON THE GPU HOST ONLY. A copy of tools/ci/p26/app.sh with its own pid file and log so the two verifications cannot trip over each other's
# files; the PORT is shared (8199), and the port guard refuses to start while anyone else holds it.
#
#   app.sh start [--db NAME]   start; with --db the DSN of role vin_models is pointed at database NAME on the SAME stage cluster (scratch tests)
#   app.sh stop                SIGTERM, then SIGKILL after 30 s; checks that the port is free
#   app.sh status              pid, port, /readyz, RSS
#
# Started ONLY while it is tested: behind tools/stage/can-start.sh (memory and watchdog gate), with the memory guard running, through the port guard, with VIN_STAGE=1
# VIN_PLATFORM_ROLE=api, nice 10 on cores 0-7, from the release label P27_LABEL (default p27) and the staged lab copy of P1.4. VIN_ORACLE_URL is a CLOSED local port:
# any request that would have reached an Oracle fails loudly (and the in-process resolver makes none).
# The environment of the app is a WHITELIST; DATABASE_URL_MODELS and PYTHON_TRUSTED_KEYS come from the mode-600 file ~/platform/env/stage-models.env, are parsed (never sourced)
# and reach the process only through its environment. The private assertion key, JWT_SECRET and the service tokens are NOT passed.
SCRIPT=p27-app
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P27_LABEL:-p27}
R=$P/releases/$LABEL/platform
SRC=$R/apps/models
LAB=${P27_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
VENV=$P/venv-models
PY=$VENV/bin/python
PIDF=$RUN/p27-api.pid
OUT=$LOGS/p27
APPLOG=${P27_APP_LOG:-$OUT/app.log}
PKG=${PRICE_ENGINE_PACKAGE:-$HOME/price-engine-package}
# The port: 8199 (the Python API's stage port). Another stage package may be testing on it at the same time (the port guard never takes a bound port), so with P27_PORT=auto
# (the default) the first FREE one of 8199 and 8299 is used (8299 is the cutover rehearsal's port and is idle in Phase 2). P27_PORT=8199 or 8299 forces one. The choice is written
# to ~/platform/run/p27-api.port so stop, status and the tests find it.
PORTF=$RUN/p27-api.port
if [ -f "$PIDF" ] && [ -f "$PORTF" ]; then
  PYPORT=$(cat "$PORTF")
else
  PYPORT=${P27_PORT:-auto}
  if [ "$PYPORT" = auto ]; then
    PYPORT=$STAGE_PY_PORT
    port_bound "$PYPORT" && PYPORT=$STAGE_CUTOVER_PY_PORT
  fi
fi
case "$PYPORT" in "$STAGE_PY_PORT"|"$STAGE_CUTOVER_PY_PORT") :;; *) die "P27_PORT must be auto, $STAGE_PY_PORT or $STAGE_CUTOVER_PY_PORT (got $PYPORT)";; esac

cmd_start() {
  local dbname=""
  if [ "${1:-}" = --db ]; then dbname=${2:?--db needs a database name}; shift 2; fi
  pidfile_alive "$PIDF" && die "already running (pid $(cat "$PIDF"))"
  [ -d "$SRC/platform_models/server/vin" ] || die "no release at $R with platform_models/server/vin (laptop: tools/sync-stage.sh --label $LABEL --what platform)"
  [ -d "$LAB/demandlab" ] || die "no staged library at $LAB (tools/ci/models.sh stage-lab)"
  "$STAGE_TOOLS_DIR/can-start.sh" || die "the start gate refused (memory or watchdog)"
  pidfile_alive "$RUN/memguard.pid" || die "the memory guard is not running (tools/stage/up.sh)"
  port_guard "$PYPORT" "$PIDF" || die "port guard refused $PYPORT"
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
    export HOST="$host" PORT="$PYPORT" DATABASE_URL_MODELS="$dsn" PYTHON_TRUSTED_KEYS="$keys" LOG_LEVEL="${P27_LOG_LEVEL:-INFO}"
    [ -n "${P27_BID_MAX_AGE_HOURS:-}" ] && export BID_MAX_AGE_HOURS="$P27_BID_MAX_AGE_HOURS"
    # the command line of deploy/services.yaml (service models), as it is
    exec setsid nice -n 10 taskset -c 0-7 "$PY" -m uvicorn platform_models.server.app:app --host "$HOST" --port "$PORT" --workers 1 --log-level warning
  ) >> "$APPLOG" 2>&1 < /dev/null &
  dsn=""; keys=""
  local i pid=""
  for i in $(seq 1 120); do
    pid=$(port_pids "$PYPORT" | head -1)
    [ -n "$pid" ] && break
    sleep 1
  done
  [ -n "$pid" ] || { echo "the app did not bind $PYPORT within 120 s; last log lines:"; tail -8 "$APPLOG" | cut -c1-300; exit 1; }
  echo "$pid" > "$PIDF"
  echo "$PYPORT" > "$PORTF"
  grep -qazx "VIN_STAGE=1" "/proc/$pid/environ" && grep -qazx "VIN_PLATFORM_ROLE=api" "/proc/$pid/environ" || die "pid $pid lacks VIN_STAGE or VIN_PLATFORM_ROLE"
  echo "started pid $pid (listening $(ss -Hltn | awk '{print $4}' | grep ":$PYPORT\$" | tr '\n' ' '))"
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
  port_bound "$PYPORT" && die "port $PYPORT is still bound by pid $(port_pids "$PYPORT" | tr '\n' ' ')"
  rm -f "$PORTF"
  return 0
}

cmd_status() {
  if pidfile_alive "$PIDF"; then
    local pid; pid=$(cat "$PIDF")
    echo "running pid $pid, port $PYPORT, RSS $(awk '/^VmRSS:/{printf "%d MB", $2/1024}' /proc/$pid/status)"
    echo "listening: $(ss -Hltn | awk '{print $4}' | grep ":$PYPORT\$" | tr '\n' ' ')"
    echo "readyz: $(curl -s -m 5 -o - -w ' http %{http_code}' "http://127.0.0.1:$PYPORT/readyz")"
  else
    echo "not running"
  fi
}

case "${1:-}" in
  start) shift; cmd_start "$@";;
  stop) cmd_stop;;
  status) cmd_status;;
  *) sed -n '2,12p' "$0"; exit 2;;
esac
