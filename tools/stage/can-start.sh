#!/usr/bin/env bash
# tools/stage/can-start.sh - exit 0 when it is safe to start HEAVY stage work, 1 otherwise. RUNS ON THE HOST ONLY.
# Used by up.sh/ensure.sh and, later, by the generated launchers of the batch, gpu and estimate programs.
# Refuses while the memguard halt flag is up, or MemAvailable is under the WARN level (default 20 GB), or the stage was taken down
# on purpose (~/platform/run/stage.down, written by down.sh).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=can-start
. "$HERE/lib.sh"
RUNDIR=${MEMGUARD_RUN_DIR:-$RUN}
WARN_MB=${MEMGUARD_WARN_MB:-20480}
if [ -e "$RUNDIR/memguard.halt" ]; then echo "can-start: refused: memguard halt flag is up ($(cat "$RUNDIR/memguard.halt"))" >&2; exit 1; fi
avail=$(mem_avail_mb)
if [ "${avail:-0}" -lt "$WARN_MB" ]; then echo "can-start: refused: ${avail} MB available < ${WARN_MB} MB" >&2; exit 1; fi
if [ -e "$RUN/stage.down" ] && [ -z "${MEMGUARD_RUN_DIR:-}" ]; then echo "can-start: refused: the stage was taken down on purpose ($RUN/stage.down; up.sh removes it)" >&2; exit 1; fi
# The host watchdog must be running the role allow-list BEFORE any stage python program starts (review: until then the
# watchdog treats any python process without a literal 'uvicorn' on its command line as a job and may SIGSTOP/SIGTERM it). Checked: the
# watchdog script holds the allow-list, a watchdog process runs, and that process executes the CURRENT file (same inode as its open
# script descriptor), i.e. it was restarted after the install. Skipped in the memguard test (MEMGUARD_RUN_DIR set) and with
# CANSTART_SKIP_WATCHDOG=1 (not for real programs). Test knobs: WATCHDOG_FILE, WATCHDOG_PIDFILE.
if [ -z "${MEMGUARD_RUN_DIR:-}" ] && [ "${CANSTART_SKIP_WATCHDOG:-0}" != 1 ]; then
  WDF=${WATCHDOG_FILE:-$HOME/watchdog.sh}; WDP=${WATCHDOG_PIDFILE:-$HOME/logs/watchdog.pid}
  if ! grep -q 'role allow-list on' "$WDF" 2>/dev/null; then
    echo "can-start: refused: the host watchdog ($WDF) has no role allow-list (P0.8 is not installed). Install it first: tools/watchdog/install-p08.sh (needs the user's go-ahead)" >&2; exit 1
  fi
  wdpid=$(cat "$WDP" 2>/dev/null)
  if [ -z "$wdpid" ] || ! pid_alive "$wdpid"; then echo "can-start: refused: no watchdog process is running ($WDP)" >&2; exit 1; fi
  if [ "$(stat -L -c %i "/proc/$wdpid/fd/255" 2>/dev/null)" != "$(stat -c %i "$WDF")" ]; then
    echo "can-start: refused: the running watchdog (pid $wdpid) is not executing the installed allow-list script; restart it (tools/watchdog/install-p08.sh)" >&2; exit 1
  fi
fi
echo "can-start: ok (${avail} MB available)"
exit 0
