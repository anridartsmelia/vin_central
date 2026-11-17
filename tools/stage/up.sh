#!/usr/bin/env bash
# tools/stage/up.sh - bring the WHOLE stage up (scaffold, P2.2 integration). RUNS ON THE HOST ONLY. Idempotent.
#   starts, in order: the stage Postgres cluster (127.0.0.1:5434), the stage supervisord (no programs, no port), the memory guard, and then the
#   application stack through tools/stage/stack.sh: the merged Python app (:8199), Nest with the web app and the gateway (:3101), the estimate
#   worker, the batch worker and the tailer. Each application is a stage process (VIN_STAGE=1 and VIN_PLATFORM_ROLE), loopback only, behind
#   can-start.sh and the port guard.
#   up.sh --infra-only   the P0.4 scaffold only (what up.sh did before the integration): no application
#   up.sh --with-gpu     also the GPU worker      up.sh --replica   also the second Nest replica on :3102 (tests)
# Port guard: every port this script binds goes through port_guard (ss first; a live port is refused unless CUTOVER=1; a port that is
# already bound by someone else is refused).
# Run detached from an ssh session:  setsid nohup tools/stage/up.sh > ~/platform/logs/stage-up.log 2>&1 < /dev/null &
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=up
. "$HERE/lib.sh"

INFRA_ONLY=0; STACK_ARGS=()
for a in "$@"; do
  case "$a" in
    --infra-only) INFRA_ONLY=1;;
    --with-gpu|--replica) STACK_ARGS+=("$a");;
    *) die "unknown argument $a (usage: up.sh [--infra-only] [--with-gpu] [--replica])";;
  esac
done

rm -f "$RUN/stage.down"
for p in $STAGE_BOOT_PORTS; do
  port_guard "$p" "$PG_DIR/postmaster.pid" || die "port guard refused port $p"
done

if [ -f "$PG_DIR/PG_VERSION" ]; then "$HERE/pg-stage.sh" start; else log "stage cluster not built yet (pg-stage.sh build)"; fi
if [ -x "$PLATFORM/venv-tools/bin/supervisord" ]; then "$HERE/supervisor.sh" start; else log "supervisord not set up yet (supervisor.sh setup)"; fi
if pidfile_alive "$RUN/memguard.pid"; then
  log "memguard already running (pid $(cat "$RUN/memguard.pid"))"
else
  # env -u: the guard must carry NO stage marker, whatever shell started it (a CI script marks itself role batch for the host watchdog; a guard that
  # inherited that would show up as a stage application and could be paused by the watchdog)
  env -u VIN_STAGE -u VIN_PLATFORM_ROLE setsid nohup "$HERE/memguard.sh" > /dev/null 2>&1 < /dev/null &
  for i in 1 2 3 4 5 6 7 8 9 10; do pidfile_alive "$RUN/memguard.pid" && break; sleep 0.5; done
  pidfile_alive "$RUN/memguard.pid" && log "memguard started (pid $(cat "$RUN/memguard.pid"))" || die "memguard did not start"
fi
if [ "$INFRA_ONLY" = 0 ]; then
  STACK_QUIET=1 "$HERE/stack.sh" start ${STACK_ARGS[@]+"${STACK_ARGS[@]}"} || die "the application stack did not start (tools/stage/stack.sh status; logs in ~/platform/logs/stack-*.log)"
fi
"$HERE/status.sh" || true
