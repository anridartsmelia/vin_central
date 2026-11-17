#!/usr/bin/env bash
# tools/demo/memguard.sh - the DEMO memory guard; runs as the supervisor program demo-memguard (tools/demo/run.sh memguard). HOST ONLY.
#
# Order of sacrifice when the host runs short of memory: STAGE first, the demo last.
#   MemAvailable < DEMO_MEMGUARD_STAGE_MB (default 12288, the stage guard's own stop level)
#        stop STAGE processes (VIN_STAGE=1 + a stage role), one tier per check: batch gpu, then scrape tailer estimate, then api models.
#        (the stage guard tools/stage/memguard.sh does the same at the same level; doing it here too means the order holds even when the
#        stage guard is not running). Stage supervisor programs are stopped through the stage supervisorctl, the rest with SIGTERM/SIGKILL.
#   MemAvailable < DEMO_MEMGUARD_STOP_MB (default 6144) AND no stage process is left
#        stop DEMO programs through the demo supervisorctl, one tier per check: demo-batch, then demo-tailer demo-estimate.
#        demo-nest and demo-models are never stopped by this guard (the host watchdog's 4 GB level stays the last line).
# It acts only on processes of this user, never on a live tree, never on Postgres, supervisord or itself. A bash loop: the host watchdog ignores it.
#   memguard.sh            loop (every DEMO_MEMGUARD_INTERVAL s, default 10)
#   memguard.sh --once     one check (DEMO_MEMGUARD_DRY=1: log only; MEMGUARD_MEMINFO=FILE: a fake /proc/meminfo for tests)
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-memguard
. "$HERE/lib.sh"
INTERVAL=${DEMO_MEMGUARD_INTERVAL:-10}
STAGE_MB=${DEMO_MEMGUARD_STAGE_MB:-12288}
STOP_MB=${DEMO_MEMGUARD_STOP_MB:-6144}
GRACE=${DEMO_MEMGUARD_GRACE:-20}
DRY=${DEMO_MEMGUARD_DRY:-0}
STAGE_TIERS=("batch gpu" "scrape tailer estimate" "api models")
DEMO_TIERS=("demo-batch" "demo-tailer demo-estimate")
STAGE_SUPCONF=$PLATFORM/supervisor/supervisord.conf
ME=$$
mkdir -p "$DEMO_RUN"

proc_in_live() {
  local pid=$1 cwd cmd t
  cwd=$(readlink "/proc/$pid/cwd" 2>/dev/null || true)
  cmd=$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)
  for t in $LIVE_TREES; do case "$cwd/" in "$t"/*) return 0;; esac; case "$cmd" in *"$t/"*) return 0;; esac; done
  return 1
}
stage_pids() { # ROLE... -> this user's STAGE processes with one of the roles (never a demo process)
  local f pid r
  for f in $(grep -lazx 'VIN_STAGE=1' /proc/[0-9]*/environ 2>/dev/null); do
    pid=${f#/proc/}; pid=${pid%/environ}
    [ "$pid" = "$ME" ] && continue
    [ "$(stat -c %U "/proc/$pid" 2>/dev/null)" = "$USER" ] || continue
    pid_alive "$pid" || continue
    is_demo_pid "$pid" && continue
    for r in "$@"; do
      if grep -qazx "VIN_PLATFORM_ROLE=$r" "/proc/$pid/environ" 2>/dev/null; then proc_in_live "$pid" || echo "$pid"; break; fi
    done
  done
}
stop_stage_pid() {
  local pid=$1 name i role
  role=$(tr '\0' '\n' < "/proc/$pid/environ" 2>/dev/null | sed -n 's/^VIN_PLATFORM_ROLE=//p' | head -1)
  [ "$DRY" = 1 ] && { log "DRY: would stop STAGE pid $pid (role $role)"; return 0; }
  name=""
  if [ -S "$PLATFORM/run/supervisor.sock" ]; then
    name=$("$SUPCTL_BIN" -c "$STAGE_SUPCONF" status 2>/dev/null | awk -v p="$pid" '$2=="RUNNING" && $0 ~ ("pid " p ",") {print $1; exit}')
  fi
  if [ -n "$name" ]; then log "STOP stage program $name (pid $pid, role $role)"; "$SUPCTL_BIN" -c "$STAGE_SUPCONF" stop "$name" > /dev/null 2>&1 || true
  else log "STOP stage pid $pid (role $role): SIGTERM"; kill -TERM "$pid" 2>/dev/null || true; fi
  for i in $(seq 1 "$GRACE"); do pid_alive "$pid" || return 0; sleep 1; done
  log "stage pid $pid still alive after ${GRACE}s: SIGKILL"; kill -KILL "$pid" 2>/dev/null || true
}
demo_running() { # program names -> those RUNNING
  sup_running || return 0
  supctl status "$@" 2>/dev/null | awk '$2=="RUNNING"{print $1}'
}

LAST=""
check_once() {
  local avail tier pids p progs state=ok
  avail=$(mem_avail_mb); [ -n "$avail" ] || { log "cannot read MemAvailable"; return 1; }
  if [ "$avail" -lt "$STAGE_MB" ]; then
    state=low
    for tier in "${STAGE_TIERS[@]}"; do
      # shellcheck disable=SC2086
      pids=$(stage_pids $tier)
      if [ -n "$pids" ]; then
        log "LOW MEMORY ${avail} MB < ${STAGE_MB} MB: stopping STAGE tier [$tier] before any demo program"
        for p in $pids; do stop_stage_pid "$p"; done
        LAST=$state; return 0
      fi
    done
    if [ "$avail" -lt "$STOP_MB" ]; then
      for tier in "${DEMO_TIERS[@]}"; do
        # shellcheck disable=SC2086
        progs=$(demo_running $tier | tr '\n' ' ')
        if [ -n "${progs// /}" ]; then
          log "LOW MEMORY ${avail} MB < ${STOP_MB} MB and no stage process left: stopping demo programs [$progs]"
          # shellcheck disable=SC2086
          [ "$DRY" = 1 ] || supctl stop $progs > /dev/null 2>&1 || true
          LAST=$state; return 0
        fi
      done
      [ "$LAST" = critical ] || log "LOW MEMORY ${avail} MB < ${STOP_MB} MB: nothing left this guard may stop (demo-nest and demo-models are kept)"
      state=critical
    fi
  fi
  printf '{"t":"%s","mem_available_mb":%s,"stage_stop_mb":%s,"demo_stop_mb":%s,"state":"%s"}\n' "$(date -u +%FT%TZ)" "$avail" "$STAGE_MB" "$STOP_MB" "$state" > "$DEMO_RUN/memguard.state.tmp" \
    && mv -f "$DEMO_RUN/memguard.state.tmp" "$DEMO_RUN/memguard.state"
  LAST=$state
}

if [ "${1:-}" = --once ]; then check_once; exit $?; fi
exec 8>"$DEMO_RUN/memguard.lock"
flock -n 8 || { echo "demo-memguard: another instance holds $DEMO_RUN/memguard.lock" >&2; exit 1; }
log "demo memguard started (pid $$, every ${INTERVAL}s, stage stop < ${STAGE_MB} MB, demo stop < ${STOP_MB} MB)"
trap 'log "demo memguard stopped"; exit 0' TERM INT
while :; do check_once; sleep "$INTERVAL" 8>&- & wait $!; done
