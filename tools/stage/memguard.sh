#!/usr/bin/env bash
# tools/stage/memguard.sh - the stage MEMORY GUARD (rule 7). RUNS ON THE HOST ONLY.
#
# Polls MemAvailable every 10 s.
#   below 20 GB (WARN)   logs a warning and raises the halt flag ~/platform/run/memguard.halt (tools/stage/can-start.sh then
#                        refuses to start heavy stage work); the flag clears again above 24 GB
#   below 12 GB (STOP)   stops STAGE processes, one tier per check: 1) roles batch and gpu, 2) scrape, tailer, estimate,
#                        3) api and models. A process in a supervisord program is stopped with `supervisorctl stop` (so it is
#                        not restarted); anything else gets SIGTERM, then SIGKILL after the grace period.
# It acts ONLY on processes that carry BOTH VIN_STAGE=1 and a stage VIN_PLATFORM_ROLE in their environment (the stage launchers
# set them), that are owned by this user, and that do not run from or inside a live tree. Live services, Postgres (live or stage),
# supervisord, the edge guard and the redirectors are never in a tier. It is a bash loop (no 'python' on its command line), so the
# host watchdog does not treat it as a job. The watchdog's 4 GB threshold stays the last line, far below these.
#
#   memguard.sh            loop in the foreground (up.sh starts it detached)
#   memguard.sh --once     one check and exit (used by the test)
# Test knobs: MEMGUARD_MEMINFO=<file with a MemAvailable line> MEMGUARD_INTERVAL MEMGUARD_GRACE MEMGUARD_WARN_MB MEMGUARD_STOP_MB
#             MEMGUARD_RUN_DIR (halt/state/pid/lock files) MEMGUARD_DRY=1 (log only)
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=memguard
. "$HERE/lib.sh"

INTERVAL=${MEMGUARD_INTERVAL:-10}
WARN_MB=${MEMGUARD_WARN_MB:-20480}
STOP_MB=${MEMGUARD_STOP_MB:-12288}
RESUME_MB=$(( WARN_MB + 4096 ))
GRACE=${MEMGUARD_GRACE:-20}
RUNDIR=${MEMGUARD_RUN_DIR:-$RUN}
HALT=$RUNDIR/memguard.halt
STATE=$RUNDIR/memguard.state
PIDF=$RUNDIR/memguard.pid
TIERS=("batch gpu" "scrape tailer estimate" "api models")
SUPCTL=$PLATFORM/venv-tools/bin/supervisorctl
SUPCONF=$PLATFORM/supervisor/supervisord.conf
ME=$$
# The stage marker the guard keys on. Production: VIN_STAGE=1 only. The test uses its OWN marker (VIN_STAGE=memguard-test) so that
# running the test can never stop a real stage program; any other marker is accepted ONLY together with a scratch MEMGUARD_RUN_DIR.
MARK=${MEMGUARD_MARK:-1}
if [ "$MARK" != 1 ] && [ -z "${MEMGUARD_RUN_DIR:-}" ]; then echo "memguard: MEMGUARD_MARK needs a scratch MEMGUARD_RUN_DIR (test mode only)" >&2; exit 2; fi

mkdir -p "$RUNDIR"
ONCE=0; [ "${1:-}" = --once ] && ONCE=1

proc_in_live() { # pid -> 0 when its cwd or command line is inside a live tree
  local pid=$1 cwd cmd t
  cwd=$(readlink "/proc/$pid/cwd" 2>/dev/null || true)
  cmd=$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)
  for t in $LIVE_TREES; do
    case "$cwd/" in "$t"/*) return 0;; esac
    case "$cmd" in *"$t/"*) return 0;; esac
  done
  return 1
}

# stage_pids ROLE...: pids of this user's stage processes with one of the roles
stage_pids() {
  local f pid r
  for f in $(grep -lazx "VIN_STAGE=$MARK" /proc/[0-9]*/environ 2>/dev/null); do
    pid=${f#/proc/}; pid=${pid%/environ}
    [ "$pid" = "$ME" ] && continue
    [ "$(stat -c %U "/proc/$pid" 2>/dev/null)" = "$USER" ] || continue
    pid_alive "$pid" || continue
    for r in "$@"; do
      if grep -qazx "VIN_PLATFORM_ROLE=$r" "/proc/$pid/environ" 2>/dev/null; then
        proc_in_live "$pid" || echo "$pid"
        break
      fi
    done
  done
}

sup_program_of() { # pid -> supervisor program name, or nothing
  [ "$MARK" = 1 ] || return 0   # test mode: never ask the real supervisor to stop anything
  [ -x "$SUPCTL" ] && [ -S "$PLATFORM/run/supervisor.sock" ] || return 0
  "$SUPCTL" -c "$SUPCONF" status 2>/dev/null | awk -v p="$1" '$2=="RUNNING" && $0 ~ ("pid " p ",") {print $1; exit}'
}

stop_stage_pid() {
  local pid=$1 name i role
  role=$(tr '\0' '\n' < "/proc/$pid/environ" 2>/dev/null | sed -n 's/^VIN_PLATFORM_ROLE=//p' | head -1)
  if [ "${MEMGUARD_DRY:-0}" = 1 ]; then log "DRY: would stop pid $pid (role $role)"; return 0; fi
  name=$(sup_program_of "$pid")
  if [ -n "$name" ]; then
    log "STOP: supervisorctl stop $name (pid $pid, role $role)"
    "$SUPCTL" -c "$SUPCONF" stop "$name" >/dev/null 2>&1 || true
  else
    log "STOP: SIGTERM pid $pid (role $role, $(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | cut -c1-80))"
    kill -TERM "$pid" 2>/dev/null || true
  fi
  for i in $(seq 1 "$GRACE"); do pid_alive "$pid" || return 0; sleep 1; done
  log "STOP: pid $pid still alive after ${GRACE}s, SIGKILL"
  kill -KILL "$pid" 2>/dev/null || true
}

LAST_STATE=""; LAST_LOG=0
check_once() {
  local avail state now tier pids p acted=0
  avail=$(mem_avail_mb)
  [ -n "$avail" ] || { log "cannot read MemAvailable"; return 1; }
  now=$(date +%s)
  if [ "$avail" -lt "$STOP_MB" ]; then
    state=stop
    for tier in "${TIERS[@]}"; do
      # shellcheck disable=SC2086
      pids=$(stage_pids $tier)
      if [ -n "$pids" ]; then
        log "LOW MEMORY: ${avail} MB available < ${STOP_MB} MB: stopping stage tier [$tier]"
        for p in $pids; do stop_stage_pid "$p"; done
        acted=1
        break
      fi
    done
    [ "$acted" = 1 ] || { [ "$LAST_STATE" = stop ] || log "LOW MEMORY: ${avail} MB available < ${STOP_MB} MB but no stage process is running (nothing to stop)"; }
  elif [ "$avail" -lt "$WARN_MB" ]; then
    state=warn
    if [ "$LAST_STATE" != warn ] || [ $(( now - LAST_LOG )) -ge 300 ]; then log "WARN: ${avail} MB available < ${WARN_MB} MB (stop level ${STOP_MB} MB)"; LAST_LOG=$now; fi
  else
    state=ok
  fi
  # halt flag with hysteresis
  if [ "$avail" -lt "$WARN_MB" ]; then
    [ -e "$HALT" ] || { printf '%s available=%sMB\n' "$(date -u +%FT%TZ)" "$avail" > "$HALT"; log "halt flag raised ($HALT)"; }
  elif [ "$avail" -ge "$RESUME_MB" ] && [ -e "$HALT" ]; then
    rm -f "$HALT"; log "halt flag cleared (${avail} MB available >= ${RESUME_MB} MB)"
  fi
  printf '{"t":"%s","mem_available_mb":%s,"warn_mb":%s,"stop_mb":%s,"state":"%s","halt":%s}\n' \
    "$(date -u +%FT%TZ)" "$avail" "$WARN_MB" "$STOP_MB" "$state" "$([ -e "$HALT" ] && echo true || echo false)" > "$STATE.tmp" && mv "$STATE.tmp" "$STATE"
  LAST_STATE=$state
  return 0
}

exec 8>"$RUNDIR/memguard.lock"
flock -n 8 || { echo "memguard: another instance holds $RUNDIR/memguard.lock" >&2; exit 1; }
if [ "$ONCE" = 1 ]; then check_once; exit $?; fi
echo $$ > "$PIDF"
trap 'rm -f "$PIDF"; log "memguard stopped"; exit 0' TERM INT
log "memguard started (pid $$, every ${INTERVAL}s, warn < ${WARN_MB} MB, stop < ${STOP_MB} MB, resume >= ${RESUME_MB} MB)"
while :; do
  check_once
  # 8>&-: the sleeping child must not inherit the lock descriptor, or after a stop the orphaned sleep keeps memguard.lock for up to INTERVAL
  # seconds and an up.sh right after a down.sh cannot start the guard ("memguard did not start"; found integration run)
  sleep "$INTERVAL" 8>&- & wait $!
done
