#!/usr/bin/env bash
# tools/stage/down.sh - take the WHOLE stage down (scaffold, P2.2 integration). RUNS ON THE HOST ONLY. Idempotent. Touches ONLY stage pieces,
# found by their own pid files / data directories; it never matches processes by name, so it cannot reach a live process.
#   down.sh            stops the application stack first (Nest, workers drain, the Python app: tools/stage/stack.sh stop), then the supervisor
#                      (and with it every stage program), the memory guard and the stage Postgres cluster
#   down.sh --keep-pg  leaves the stage Postgres cluster running
# Writes ~/platform/run/stage.down so ensure.sh does not bring things back; up.sh removes it.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=down
. "$HERE/lib.sh"

KEEP_PG=0; [ "${1:-}" = --keep-pg ] && KEEP_PG=1
mkdir -p "$RUN"
date -u +%FT%TZ > "$RUN/stage.down"
"$HERE/stack.sh" stop || log "WARN: stack.sh stop reported a problem; continuing with the scaffold"

if [ -x "$PLATFORM/venv-tools/bin/supervisord" ]; then "$HERE/supervisor.sh" stop; fi
if pidfile_alive "$RUN/memguard.pid"; then
  pid=$(cat "$RUN/memguard.pid")
  if tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -q 'memguard.sh'; then
    kill -TERM "$pid" 2>/dev/null || true
    for i in 1 2 3 4 5 6 7 8 9 10; do pid_alive "$pid" || break; sleep 0.5; done
    log "memguard stopped"
  else
    log "WARN: $RUN/memguard.pid names pid $pid which is not memguard.sh; left alone"
  fi
fi
rm -f "$RUN/memguard.pid"
if [ "$KEEP_PG" = 0 ] && [ -f "$PG_DIR/PG_VERSION" ]; then "$HERE/pg-stage.sh" stop; fi
"$HERE/status.sh" || true
