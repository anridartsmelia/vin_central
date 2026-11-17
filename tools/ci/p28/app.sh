#!/usr/bin/env bash
# tools/ci/p28/app.sh - start and stop the STAGE Python API WITH the compute path (platform_models.server.compute.asgi) on a loopback port for the P2.8 verification.
# RUNS ON THE GPU HOST ONLY. Same rules as tools/ci/p26/app.sh (which starts the API without the compute path): behind tools/stage/can-start.sh and the memory guard,
# through the port guard, VIN_STAGE=1 VIN_PLATFORM_ROLE=api, nice 10 on cores 0-7, a WHITELISTED environment, DSN and trusted keys read from the mode-600 env file and
# never printed, no private assertion key, no JWT secret, no service token.
#
# PORT: P28_PORT, default 8198 (127.0.0.1). The product's stage port is 8199 (ports.env); another work package of the same phase runs its own app there while this one
# is verified, and two programs cannot share a port, so this verification uses the next free loopback port. Nothing in the code depends on the number; the port guard
# still refuses every live port and any port that is already bound.
#
#   app.sh start [--db NAME] [--lab DIR] [--set KEY=VALUE]...   --db: the DSN of role vin_models points at database NAME of the SAME stage cluster
#   app.sh stop | status
# --set keys: LIMIT_LIGHT LIMIT_HEAVY LIMIT_OPS COMPUTE_WAIT_S LOG_LEVEL
SCRIPT=p28-app
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P28_LABEL:-p28}
SRC=$P/releases/$LABEL/platform/apps/models
LAB_DEFAULT=${P28_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
VENV=$P/venv-models
PY=$VENV/bin/python
PIDF=$RUN/p28-api.pid
OUT=$LOGS/p28
APPLOG=${P28_APP_LOG:-$OUT/app.log}
PKG=${PRICE_ENGINE_PACKAGE:-$HOME/price-engine-package}
APORT=${P28_PORT:-8198}
ALLOWED_SET="LIMIT_LIGHT LIMIT_HEAVY LIMIT_OPS COMPUTE_WAIT_S LOG_LEVEL"

cmd_start() {
  local dbname="" lab=$LAB_DEFAULT
  local -a sets=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --db) dbname=${2:?}; shift 2;;
      --lab) lab=${2:?}; shift 2;;
      --set) sets+=("${2:?}"); shift 2;;
      *) die "unknown argument $1";;
    esac
  done
  pidfile_alive "$PIDF" && die "already running (pid $(cat "$PIDF"))"
  [ -d "$SRC/platform_models/server/compute" ] || die "no release at $SRC (laptop: tools/ci/p28/sync.sh)"
  [ -d "$lab/demandlab" ] || die "no staged library at $lab"
  "$STAGE_TOOLS_DIR/can-start.sh" || die "the start gate refused (memory or watchdog)"
  pidfile_alive "$RUN/memguard.pid" || die "the memory guard is not running (tools/stage/up.sh)"
  port_guard "$APORT" "$PIDF" || die "port guard refused $APORT"
  local envf=$ENVDIR/stage-models.env dsn keys host s k
  dsn=$(envget "$envf" DATABASE_URL_MODELS) || exit 2
  keys=$(envget "$envf" PYTHON_TRUSTED_KEYS) || exit 2
  host=$(envget "$envf" HOST) || exit 2
  [ -n "$dsn" ] && [ -n "$keys" ] || die "DATABASE_URL_MODELS or PYTHON_TRUSTED_KEYS is empty in $envf"
  [ "$host" = 127.0.0.1 ] || die "HOST in $envf is not 127.0.0.1"
  for s in "${sets[@]:-}"; do
    [ -n "$s" ] || continue
    k=${s%%=*}
    case " $ALLOWED_SET " in *" $k "*) :;; *) die "--set $k is not an allowed key";; esac
  done
  mkdir -p "$OUT" "$RUN/no-vin-central"
  if [ -n "$dbname" ]; then
    dsn=$(DSN_IN=$dsn "$PY" -c 'import os,sys; from psycopg.conninfo import make_conninfo; print(make_conninfo(os.environ["DSN_IN"], dbname=sys.argv[1]))' "$dbname") || die "could not rewrite the DSN"
  fi
  : >> "$APPLOG"
  (
    cd "$SRC" || exit 1
    for v in $(compgen -e); do case $v in PATH|HOME|LANG|LC_ALL|USER|TMPDIR) ;; *) unset "$v" 2>/dev/null;; esac; done
    export LANG=C LC_ALL=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$lab:$SRC" DEMAND_LAB_HOME="$lab" VIRTUAL_ENV="$VENV"
    export VIN_STAGE=1 VIN_PLATFORM_ROLE=api VINPRICE_WARM=0 VIN_ORACLE_URL=http://127.0.0.1:9 FIT_VERSION=stage-phase2
    export VIN_CENTRAL_HOME="$RUN/no-vin-central" VINCENTRAL_ENV="$RUN/no-vin-central/absent.env" DATA_ROOT="$P/data" PRICE_ENGINE_PACKAGE="$PKG"
    export HOST="$host" PORT="$APORT" DATABASE_URL_MODELS="$dsn" PYTHON_TRUSTED_KEYS="$keys" LOG_LEVEL=INFO
    for s in "${sets[@]:-}"; do [ -n "$s" ] && export "$s"; done
    ni=$((10 - $(nice))); [ "$ni" -lt 0 ] && ni=0          # nice 10 in total, also when the caller is already niced
    exec setsid nice -n "$ni" taskset -c 0-7 "$PY" -m uvicorn platform_models.server.compute.asgi:app --host "$HOST" --port "$PORT" --workers 1 --log-level warning
  ) >> "$APPLOG" 2>&1 < /dev/null &
  dsn=""; keys=""
  local i pid=""
  for i in $(seq 1 120); do
    pid=$(port_pids "$APORT" | head -1)
    [ -n "$pid" ] && break
    sleep 1
  done
  [ -n "$pid" ] || { echo "the app did not bind $APORT within 120 s; last log lines:"; tail -8 "$APPLOG" | cut -c1-300; exit 1; }
  echo "$pid" > "$PIDF"
  grep -qazx "VIN_STAGE=1" "/proc/$pid/environ" && grep -qazx "VIN_PLATFORM_ROLE=api" "/proc/$pid/environ" || die "pid $pid lacks VIN_STAGE or VIN_PLATFORM_ROLE"
  echo "started pid $pid (listening $(ss -Hltn | awk '{print $4}' | grep ":$APORT\$" | tr '\n' ' '))"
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
  port_bound "$APORT" && die "port $APORT is still bound by pid $(port_pids "$APORT" | tr '\n' ' ')"
  return 0
}

cmd_status() {
  if pidfile_alive "$PIDF"; then
    local pid; pid=$(cat "$PIDF")
    echo "running pid $pid on port $APORT, RSS $(awk '/^VmRSS:/{printf "%d MB", $2/1024}' /proc/$pid/status)"
    echo "readyz: $(curl -s -m 5 -o - -w ' http %{http_code}' "http://127.0.0.1:$APORT/readyz")"
  else
    echo "not running"
  fi
}

case "${1:-}" in
  start) shift; cmd_start "$@";;
  stop) cmd_stop;;
  status) cmd_status;;
  *) sed -n '2,15p' "$0"; exit 2;;
esac
