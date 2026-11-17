#!/usr/bin/env bash
# tools/ci/p28/workers.sh - start and stop the STAGE workers (estimate, batch, gpu, tailer) for the P2.8 verification. RUNS ON THE GPU HOST ONLY.
#
#   workers.sh start ROLE NAME [--db DBNAME] [--lab DIR] [--data DIR] [--set KEY=VALUE]...
#         ROLE is estimate | batch | gpu | tailer. NAME is the worker name (estimate-1, batch-1 ...), also the name of its pid file and log.
#         --db     point the DSN of the role at database DBNAME on the SAME stage cluster (scratch tests); the DSN itself is never printed
#         --lab    the staged lab backend (default: the P1.4 copy); --data a data root other than ~/platform/data (a scratch copy under it, never outside)
#         --set    one of the tuning keys below (WORKER_LEASE_S ...), nothing else
#   workers.sh stop NAME [--kill]    SIGTERM (the worker drains), then SIGKILL after 90 s; --kill sends SIGKILL at once (the requeue test)
#   workers.sh stopall               every worker this script started
#   workers.sh status                one line per worker
#   workers.sh pid NAME              the pid, or nothing
#
# Behind tools/stage/can-start.sh (memory and watchdog gate) and the memory guard, like every heavy stage program. Each process carries VIN_STAGE=1 and
# VIN_PLATFORM_ROLE=<role> (the host watchdog pauses only batch and gpu; the memory guard stops batch and gpu first), runs at nice 10 on its cores
# (estimate and tailer 0-7, batch and gpu 8-39) and holds ONE database role's DSN: estimate DATABASE_URL_MODELS (stage-models.env), batch and tailer DATABASE_URL_BATCH
# (stage-batch.env), gpu DATABASE_URL_BATCH (stage-gpu.env). The environment is a WHITELIST: nothing else of the caller's reaches the process; VIN_ORACLE_URL is a closed port.
SCRIPT=p28-workers
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P28_LABEL:-p28}
SRC=$P/releases/$LABEL/platform/apps/models
LAB_DEFAULT=${P28_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
VENV=$P/venv-models
PY=$VENV/bin/python
OUT=$LOGS/p28
PKG=${PRICE_ENGINE_PACKAGE:-$HOME/price-engine-package}
ALLOWED_SET="TAILER_FILES WORKER_THREADS WORKER_LEASE_S WORKER_HEARTBEAT_S WORKER_DRAIN_S WORKER_IDLE_S WORKER_NICE PLATFORM_TEST_KINDS PROMOTE_MAX_DERIVED_AGE_DAYS PROMOTE_MAX_CENTRAL_AGE_DAYS PROMOTE_ALLOW_OLDER BACKTEST_TIMEOUT_S WARM_TIMEOUT_S VINPRICE_FIT_THREADS"
pidf() { echo "$RUN/p28-$1.pid"; }

cmd_start() {
  local role=${1:?role} name=${2:?name} dbname="" lab=$LAB_DEFAULT data=$P/data; shift 2
  local -a sets=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --db) dbname=${2:?}; shift 2;;
      --lab) lab=${2:?}; shift 2;;
      --data) data=${2:?}; shift 2;;
      --set) sets+=("${2:?}"); shift 2;;
      *) die "unknown argument $1";;
    esac
  done
  case "$role" in estimate|batch|gpu|tailer) :;; *) die "role must be estimate, batch, gpu or tailer";; esac
  [[ "$name" =~ ^[a-z0-9][a-z0-9-]{0,30}$ ]] || die "bad worker name"
  pidfile_alive "$(pidf "$name")" && die "$name is already running (pid $(cat "$(pidf "$name")"))"
  [ -d "$SRC/platform_models/worker" ] || die "no release at $SRC (laptop: tools/sync-stage.sh --label $LABEL --what platform)"
  [ -d "$lab/demandlab" ] || die "no staged library at $lab"
  assert_stage_data "$data" || die "the data root $data is not under the stage data root"
  "$STAGE_TOOLS_DIR/can-start.sh" || die "the start gate refused (memory or watchdog)"
  pidfile_alive "$RUN/memguard.pid" || die "the memory guard is not running (tools/stage/up.sh)"
  local envf dsnkey cores
  local -a args=(-m platform_models.worker.runner "$role")
  case "$role" in
    estimate) envf=$ENVDIR/stage-models.env; dsnkey=DATABASE_URL_MODELS; cores=0-7;;
    batch)    envf=$ENVDIR/stage-batch.env;  dsnkey=DATABASE_URL_BATCH;  cores=8-39;;
    gpu)      envf=$ENVDIR/stage-gpu.env;    dsnkey=DATABASE_URL_BATCH;  cores=8-39;;
    tailer)   envf=$ENVDIR/stage-batch.env;  dsnkey=DATABASE_URL_BATCH;  cores=0-7; args=(-m platform_models.worker.tailer);;
  esac
  local dsn; dsn=$(envget "$envf" "$dsnkey") || exit 2
  [ -n "$dsn" ] || die "$dsnkey is empty in $envf"
  if [ -n "$dbname" ]; then
    dsn=$(DSN_IN=$dsn "$PY" -c 'import os,sys; from psycopg.conninfo import make_conninfo; print(make_conninfo(os.environ["DSN_IN"], dbname=sys.argv[1]))' "$dbname") || die "could not rewrite the DSN"
  fi
  local s k
  for s in "${sets[@]:-}"; do
    [ -n "$s" ] || continue
    k=${s%%=*}
    case " $ALLOWED_SET " in *" $k "*) :;; *) die "--set $k is not an allowed tuning key";; esac
  done
  mkdir -p "$OUT" "$RUN/no-vin-central"
  local log=$OUT/$name.log
  : >> "$log"
  (
    cd "$SRC" || exit 1
    for v in $(compgen -e); do case $v in PATH|HOME|LANG|LC_ALL|USER) ;; *) unset "$v" 2>/dev/null;; esac; done
    export LANG=C LC_ALL=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$lab:$SRC" DEMAND_LAB_HOME="$lab" VIRTUAL_ENV="$VENV"
    export VIN_STAGE=1 VIN_PLATFORM_ROLE="$role" VINPRICE_WARM=0 VIN_ORACLE_URL=http://127.0.0.1:9 FIT_VERSION=stage-phase2
    export VIN_CENTRAL_HOME="$RUN/no-vin-central" VINCENTRAL_ENV="$RUN/no-vin-central/absent.env" DATA_ROOT="$data" PRICE_ENGINE_PACKAGE="$PKG"
    export WORKER_NAME="$name" "$dsnkey=$dsn"
    for s in "${sets[@]:-}"; do [ -n "$s" ] && export "$s"; done
    ni=$((10 - $(nice))); [ "$ni" -lt 0 ] && ni=0          # nice 10 in total, also when the caller is already niced (the tests are): nice adds
    exec setsid nice -n "$ni" taskset -c "$cores" "$PY" "${args[@]}"
  ) >> "$log" 2>&1 < /dev/null &
  local pid=$!
  dsn=""
  echo "$pid" > "$(pidf "$name")"
  sleep 1.5
  pid_alive "$pid" || { echo "$name died at start; last log lines:"; tail -5 "$log" | cut -c1-300; rm -f "$(pidf "$name")"; return 1; }
  grep -qazx "VIN_STAGE=1" "/proc/$pid/environ" && grep -qazx "VIN_PLATFORM_ROLE=$role" "/proc/$pid/environ" || { kill -KILL "$pid" 2>/dev/null; die "pid $pid lacks VIN_STAGE or VIN_PLATFORM_ROLE=$role"; }
  echo "started $name ($role) pid $pid, nice $(ps -o ni= -p "$pid" | tr -d ' '), log $log"
}

cmd_stop() {
  local name=${1:?name} kill=0
  [ "${2:-}" = --kill ] && kill=1
  if ! pidfile_alive "$(pidf "$name")"; then rm -f "$(pidf "$name")"; echo "$name: not running"; return 0; fi
  local pid; pid=$(cat "$(pidf "$name")")
  if [ "$kill" = 1 ]; then
    kill -KILL "$pid" 2>/dev/null
  else
    kill -TERM "$pid" 2>/dev/null
    local i
    for i in $(seq 1 90); do pid_alive "$pid" || break; sleep 1; done
    pid_alive "$pid" && { kill -KILL "$pid" 2>/dev/null; echo "$name: needed SIGKILL after 90 s"; }
  fi
  for _ in $(seq 1 20); do pid_alive "$pid" || break; sleep 0.25; done
  rm -f "$(pidf "$name")"
  echo "$name: stopped (pid $pid)"
}

cmd_stopall() {
  local f n
  for f in "$RUN"/p28-*.pid; do
    [ -e "$f" ] || continue
    n=$(basename "$f" .pid); n=${n#p28-}
    [ "$n" = api ] && continue
    cmd_stop "$n"
  done
}

cmd_status() {
  local f n pid any=0
  for f in "$RUN"/p28-*.pid; do
    [ -e "$f" ] || continue
    n=$(basename "$f" .pid); n=${n#p28-}
    [ "$n" = api ] && continue
    pid=$(cat "$f"); any=1
    if pid_alive "$pid"; then
      echo "$n: running pid $pid, RSS $(awk '/^VmRSS:/{printf "%d MB", $2/1024}' /proc/$pid/status), role $(tr '\0' '\n' < /proc/$pid/environ | sed -n 's/^VIN_PLATFORM_ROLE=//p'), nice $(ps -o ni= -p "$pid" | tr -d ' ')"
    else
      echo "$n: not running (stale pid file)"
    fi
  done
  [ "$any" = 0 ] && echo "no p28 workers"
  return 0
}

case "${1:-}" in
  start) shift; cmd_start "$@";;
  stop) shift; cmd_stop "$@";;
  stopall) cmd_stopall;;
  status) cmd_status;;
  pid) pidfile_alive "$(pidf "${2:?name}")" && cat "$(pidf "$2")";;
  *) sed -n '2,12p' "$0"; exit 2;;
esac
